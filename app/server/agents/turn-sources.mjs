// Flat source-provenance tracking and single unified gate for earlier conversation turns.
//
// Every turn carries the flat list (`sources`) of every archive address whose words went into
// its prompt — direct items (anchor, passages, every block of a multi-paragraph mark, notes,
// day entries, chapters, manuscript parts, rules, agent memories) unioned with the full flat
// `sources` lists of every earlier turn whose words went into that prompt (follow-ups and
// excerpts included).
//
// Checking whether a turn may go along now (`mayTurnGoAlong`) requires NO cross-conversation
// walking: it checks every address on the turn's flat list against current privacy exclusions
// and per-work leave-outs, following note and folder renames/moves made by the app or by
// another program.
//
// Legacy turns created before `sources` existed build their flat list once from their outbound
// record if that record is whole (`Array.isArray(rec.items)`); otherwise they are treated as
// unknown and stay out as soon as anything has been closed or left out since they were given.
import crypto from 'node:crypto';
import { readFileSync, statSync } from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';

import { getTextById } from '../archive.mjs';
import { safeResolve } from '../fs-atomic.mjs';
import { notePlace } from '../passage-blocks.mjs';
import { readLines as readRenameLines, under as underRename } from '../history/renamed.mjs';
import { loadAllBookAllowances } from '../memory/book-left-out.mjs';
import {
  exclusionsForAgents,
  listOutbound,
  loadArchiveExclusionMap,
  matchExclusion,
} from '../memory/privacy.mjs';
import { filesOf, formerNames, noteFileIds, saysMuch } from '../notes/moved-outside.mjs';
import { renamedOutside } from '../notes/renamed-outside.mjs';
import { sameName, withoutPlace } from '../notes/same-name.mjs';
import { novelOfNote } from '../team/novel.mjs';

const WINDOWS = process.platform === 'win32';
const EXACT = { bigint: true };
const MAX_HASH_BYTES = 4 * 1024 * 1024;
const ARCHIVE_REF_IN_TEXT_RE = /\b(?:w-[a-z0-9._-]+|ms-[a-z0-9._-]+(?:\/\d+(?::\d+)?)?|t-[a-z0-9._-]+(?::\d+|#fn[a-z0-9._-]*)?|h-\d{4}-\d{2}-\d{2}(?:-[a-z0-9._-]+)?|a-[a-z0-9._-]+|am-[a-z0-9._-]+|note:[^\s\]"'`<>()]+)\b/gi;
const CONVERSATION_REF_RE = /^(s-[a-z0-9._-]+)(?::([a-z0-9._-]+))?$/i;
const NOTE_PREFIX = 'note:';
const FOLDER_PREFIX = 'note-folder:';
const NOTES_ROOT_PREFIX = 'memory/notes/';

function sha256Buf(buf) {
  return crypto.createHash('sha256').update(buf).digest('hex');
}

function fileIdOfStat(st) {
  if (!st || !st.ino) return '';
  if (WINDOWS) return String(st.ino);
  if (st.birthtimeNs && st.birthtimeNs > 0n) return `${st.ino} ${st.birthtimeNs}`;
  return '';
}

function dirIdOfStat(st) {
  if (!st || !st.ino) return '';
  if (WINDOWS) return String(st.ino);
  if (st.birthtimeNs && st.birthtimeNs > 0n) return `${st.ino} ${st.birthtimeNs}`;
  return String(st.ino);
}

function normalizeNoteRel(raw) {
  const clean = withoutPlace(String(raw || '').trim())
    .replace(/\\/g, '/')
    .replace(/^\/+|\/+$/g, '')
    .normalize('NFC');
  if (!clean || clean.split('/').some((seg) => seg === '..' || seg === '.')) return '';
  return clean;
}

/**
 * Capture file identity, content digest, and ancestor folder identities for a linked note
 * at the moment its words are sent, so renames/moves made by the app or another program
 * can be followed even while the note was open at send time.
 */
export function describeNoteIdentity(archiveDir, rawRel, cache = null) {
  const rel = normalizeNoteRel(rawRel);
  if (!rel) return {};
  if (cache?.has(rel)) return cache.get(rel);
  const top = safeResolve(archiveDir, 'memory', 'notes');
  let fileId = '';
  let hash = '';
  let says = false;
  try {
    const abs = safeResolve(top, rel);
    const st = statSync(abs, { throwIfNoEntry: false, ...EXACT });
    if (st && st.isFile()) {
      fileId = fileIdOfStat(st);
      if (st.size <= BigInt(MAX_HASH_BYTES)) {
        const buf = readFileSync(abs);
        hash = sha256Buf(buf);
        says = saysMuch(buf);
      } else {
        const fd = readFileSync(abs).subarray(0, 65536);
        hash = sha256Buf(fd);
        says = true;
      }
    }
  } catch {
    // Non-fatal: note may not exist on disk or may be unreadable.
  }

  const folderIds = [];
  const segs = rel.split('/');
  for (let i = 1; i < segs.length; i++) {
    const folder = segs.slice(0, i).join('/');
    try {
      const st = statSync(safeResolve(top, folder), { throwIfNoEntry: false, ...EXACT });
      const did = st && st.isDirectory() ? dirIdOfStat(st) : '';
      if (did) folderIds.push([folder, did]);
    } catch {}
  }

  const out = {
    ...(fileId ? { fileId } : {}),
    ...(hash ? { hash, says } : {}),
    ...(folderIds.length ? { folderIds } : {}),
  };
  if (cache) cache.set(rel, out);
  return out;
}

function cleanSourceEntry(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const ref = typeof raw.ref === 'string' ? raw.ref.trim() : '';
  if (!ref) return null;
  if (ref === 'archive-context' || ref === 'state') return null;
  const out = { ref };
  if (typeof raw.kind === 'string' && raw.kind.trim()) out.kind = raw.kind.trim();
  if (typeof raw.workId === 'string' && raw.workId.trim()) out.workId = raw.workId.trim();
  if (typeof raw.textId === 'string' && raw.textId.trim()) out.textId = raw.textId.trim();
  if (typeof raw.fileId === 'string' && raw.fileId) out.fileId = raw.fileId;
  if (typeof raw.hash === 'string' && raw.hash) {
    out.hash = raw.hash;
    out.says = Boolean(raw.says);
  }
  if (Array.isArray(raw.folderIds) && raw.folderIds.length > 0) {
    const fids = raw.folderIds
      .filter((pair) => Array.isArray(pair) && typeof pair[0] === 'string' && typeof pair[1] === 'string' && pair[0] && pair[1])
      .map(([p, id]) => [p, id]);
    if (fids.length) out.folderIds = fids;
  }
  return out;
}

function sourceKey(src) {
  const ref = src.ref.startsWith(NOTE_PREFIX) || src.ref.startsWith(FOLDER_PREFIX)
    ? sameName(src.ref)
    : src.ref;
  return `${ref}\0${src.workId || ''}\0${src.kind || ''}`;
}

/**
 * Deduplicate and merge any number of flat source arrays, preserving the richest
 * identity metadata (fileId, hash, says, folderIds, workId, textId).
 */
export function mergeSources(...lists) {
  const byKey = new Map();
  const byRef = new Map();
  for (const list of lists) {
    if (!Array.isArray(list)) continue;
    for (const raw of list) {
      const entry = cleanSourceEntry(raw);
      if (!entry) continue;
      const key = sourceKey(entry);
      const existing = byKey.get(key);
      if (!existing) {
        // Also collapse duplicate refs when one carries workId/kind and another is bare.
        const refNorm = entry.ref.startsWith(NOTE_PREFIX) || entry.ref.startsWith(FOLDER_PREFIX)
          ? sameName(entry.ref)
          : entry.ref;
        const sameRefEntry = byRef.get(refNorm);
        if (sameRefEntry && (!entry.workId || !sameRefEntry.workId || entry.workId === sameRefEntry.workId) && (!entry.kind || !sameRefEntry.kind || entry.kind === sameRefEntry.kind)) {
          if (!sameRefEntry.workId && entry.workId) sameRefEntry.workId = entry.workId;
          if (!sameRefEntry.textId && entry.textId) sameRefEntry.textId = entry.textId;
          if (!sameRefEntry.kind && entry.kind) sameRefEntry.kind = entry.kind;
          if (!sameRefEntry.fileId && entry.fileId) sameRefEntry.fileId = entry.fileId;
          if (!sameRefEntry.hash && entry.hash) {
            sameRefEntry.hash = entry.hash;
            sameRefEntry.says = Boolean(entry.says);
          }
          if (!sameRefEntry.folderIds && entry.folderIds) sameRefEntry.folderIds = entry.folderIds;
          continue;
        }
        const copy = { ...entry };
        byKey.set(key, copy);
        if (!byRef.has(refNorm)) byRef.set(refNorm, copy);
      } else {
        if (!existing.textId && entry.textId) existing.textId = entry.textId;
        if (!existing.fileId && entry.fileId) existing.fileId = entry.fileId;
        if (!existing.hash && entry.hash) {
          existing.hash = entry.hash;
          existing.says = Boolean(entry.says);
        }
        if (!existing.folderIds && entry.folderIds) existing.folderIds = entry.folderIds;
      }
    }
  }
  return [...byKey.values()];
}

function inferSourceKind(ref, explicitKind = '') {
  const k = typeof explicitKind === 'string' ? explicitKind.trim() : '';
  if (k && k !== 'anchor' && k !== 'item') return k;
  if (ref.startsWith(NOTE_PREFIX)) return 'linked-note';
  if (ref.startsWith(FOLDER_PREFIX)) return 'note-folder';
  if (ref.startsWith('h-')) return 'memory';
  if (ref.startsWith('a-')) return 'note';
  if (ref.startsWith('w-')) return 'work';
  if (ref.startsWith('ms-')) return ref.includes('/') ? 'chapter' : 'manuscript';
  if (ref.startsWith('t-')) return ref.includes(':') || ref.includes('#') ? 'block' : 'text';
  if (ref.startsWith('am-')) return 'agent-memory';
  if (ref.startsWith('s-')) return 'question';
  if (ref === 'kind:story') return 'story';
  if (ref === 'kind:plan') return 'plan';
  return k || 'item';
}

function addRefSource(out, archiveDir, rawRef, meta = {}, noteIdCache = null) {
  const ref = typeof rawRef === 'string' ? rawRef.trim() : '';
  if (!ref || ref === 'archive-context' || ref === 'state') return;
  const kind = inferSourceKind(ref, meta.kind);
  const workId = typeof meta.workId === 'string' && meta.workId.trim()
    ? meta.workId.trim()
    : (typeof meta.manuscriptId === 'string' && meta.manuscriptId.trim()
        ? meta.manuscriptId.trim()
        : (/^(?:w|ms)-[a-z0-9._-]+/i.test(ref) ? ref.split(/[/:]/)[0] : undefined));
  const textId = typeof meta.textId === 'string' && meta.textId.trim()
    ? meta.textId.trim()
    : (ref.startsWith('t-') ? ref.split(/[:#]/)[0] : undefined);

  if (ref.startsWith(NOTE_PREFIX)) {
    const rel = normalizeNoteRel(ref.slice(NOTE_PREFIX.length));
    if (!rel) return;
    const identity = describeNoteIdentity(archiveDir, rel, noteIdCache);
    out.push({
      ref: `${NOTE_PREFIX}${rel}`,
      kind: kind === 'project-rule' || kind === 'skill' ? kind : 'linked-note',
      ...(workId ? { workId } : {}),
      ...identity,
    });
    return;
  }

  out.push({
    ref,
    kind,
    ...(workId ? { workId } : {}),
    ...(textId ? { textId } : {}),
  });

  // For block / footnote refs, also ensure the containing chapter is represented if known.
  if (ref.startsWith('t-') && textId && textId !== ref) {
    out.push({
      ref: textId,
      kind: 'text',
      ...(workId ? { workId } : {}),
      textId,
    });
  }
  if (ref.startsWith('ms-') && ref.includes(':')) {
    const chap = ref.split(/[:#]/)[0];
    if (chap && chap !== ref) {
      out.push({ ref: chap, kind: 'chapter', ...(workId ? { workId } : {}) });
    }
  }
}

/**
 * Extract the flat source list for an anchor (what a human question is about).
 */
export function collectAnchorSources(archiveDir, anchor, extraRefs = [], noteIdCache = null) {
  const out = [];
  const cache = noteIdCache || new Map();
  if (anchor && typeof anchor === 'object') {
    const baseMeta = {
      workId: anchor.workId || undefined,
      textId: anchor.textId || undefined,
      manuscriptId: anchor.manuscriptId || undefined,
    };
    const refs = new Set();
    if (typeof anchor.ref === 'string' && anchor.ref.trim()) refs.add(anchor.ref.trim());
    if (typeof anchor.textId === 'string' && anchor.textId.trim()) refs.add(anchor.textId.trim());
    if (typeof anchor.block === 'string' && anchor.block.trim()) refs.add(anchor.block.trim());
    if (Array.isArray(anchor.refs)) {
      for (const r of anchor.refs) if (typeof r === 'string' && r.trim()) refs.add(r.trim());
    }
    if (Array.isArray(anchor.blockRefs)) {
      for (const r of anchor.blockRefs) if (typeof r === 'string' && r.trim()) refs.add(r.trim());
    }
    for (const r of refs) {
      addRefSource(out, archiveDir, r, baseMeta, cache);
    }
    if (typeof anchor.workId === 'string' && anchor.workId.trim()) {
      addRefSource(out, archiveDir, anchor.workId.trim(), { workId: anchor.workId.trim(), kind: 'work' }, cache);
    }
  }
  for (const r of Array.isArray(extraRefs) ? extraRefs : []) {
    if (typeof r === 'string' && r.trim()) addRefSource(out, archiveDir, r.trim(), {}, cache);
    else if (r && typeof r === 'object' && r.ref) addRefSource(out, archiveDir, r.ref, r, cache);
  }
  return mergeSources(out);
}

/**
 * Extract explicit archive addresses from an archive-context text snippet.
 */
function extractArchiveRefsFromText(text) {
  if (typeof text !== 'string' || !text) return [];
  const found = [];
  ARCHIVE_REF_IN_TEXT_RE.lastIndex = 0;
  for (const m of text.matchAll(ARCHIVE_REF_IN_TEXT_RE)) {
    const raw = m[0].replace(/[.,;:!?)\]]+$/, '');
    if (raw) found.push(raw);
  }
  return found;
}

/**
 * Build the complete flat source list for an outgoing prompt.
 * Union of:
 * (a) every archive address whose words stand in the prompt (anchor, items, every block of a
 *     multi-paragraph mark, notes with file/folder identity, day entries, chapters, passages,
 *     manuscript parts, rules, agent memories, archive-context refs), and
 * (b) the whole flat `sources` lists of every earlier turn whose words stand in the prompt
 *     (current-thread follow-ups and earlier-thread excerpts alike).
 */
export function collectFlatSources(
  archiveDir,
  {
    items = [],
    anchor = null,
    priorTurns = [],
    priorSourcesByTurnId = null,
    archiveContext = '',
    extraSources = [],
  } = {}
) {
  const resolved = path.resolve(archiveDir);
  const noteIdCache = new Map();
  const out = [];
  let unknownSince = null;

  const noteUnknown = (iso) => {
    const s = typeof iso === 'string' && iso.trim() ? iso.trim() : 'unknown';
    if (!unknownSince || s === 'unknown' || (unknownSince !== 'unknown' && s < unknownSince)) unknownSince = s;
  };

  if (anchor) {
    out.push(...collectAnchorSources(resolved, anchor, [], noteIdCache));
  }

  for (const it of Array.isArray(items) ? items : []) {
    if (!it || typeof it !== 'object') continue;
    // Earlier-conversation excerpts carry the flat union of every contributing turn's sources.
    if (Array.isArray(it.sources) && it.sources.length > 0) {
      out.push(...it.sources);
    }
    if (it.unknownSince) {
      noteUnknown(it.unknownSince);
    }

    const ref = typeof it.ref === 'string' ? it.ref.trim() : '';
    const isConvKind = (
      it.kind === 'conversation-turn' ||
      it.kind === 'conversation-question' ||
      it.kind === 'prior-question' ||
      it.kind === 'prior-question-title'
    );
    if (isConvKind) {
      const m = CONVERSATION_REF_RE.exec(ref);
      // Record cross-conversation ID (not `s-xxx:turn-n` self-turn refs) so closing/leaving out
      // that earlier conversation directly keeps derived answers out too.
      if (m && (it.kind === 'prior-question' || it.kind === 'prior-question-title')) {
        addRefSource(out, resolved, m[1].toLowerCase(), { kind: 'question', workId: it.workId }, noteIdCache);
      }
      continue;
    }

    if (it.kind === 'archive-context') {
      for (const r of extractArchiveRefsFromText(it.text || '')) {
        addRefSource(out, resolved, r, {}, noteIdCache);
      }
      continue;
    }

    if (it.kind === 'state') continue;

    if (ref) {
      addRefSource(out, resolved, ref, {
        kind: it.kind,
        workId: it.workId,
        textId: it.textId,
        manuscriptId: it.manuscriptId,
      }, noteIdCache);
    } else if (it.workId) {
      addRefSource(out, resolved, it.workId, { kind: 'work', workId: it.workId }, noteIdCache);
    }

    // Book marks (`a-...`): record target block, chapter, work, AND every additional block
    // spanned by a multi-paragraph mark (`extraTargets` / `further`) so the provenance stays
    // intact even if the mark is later deleted before one of its paragraphs is left out.
    if (typeof it.target === 'string' && it.target.trim()) {
      addRefSource(out, resolved, it.target.trim(), {
        kind: 'block',
        workId: it.workId,
        textId: it.textId,
      }, noteIdCache);
    }
    if (typeof it.textId === 'string' && it.textId.trim() && it.textId.trim() !== ref) {
      addRefSource(out, resolved, it.textId.trim(), {
        kind: it.textId.trim().startsWith('ms-') ? 'chapter' : 'text',
        workId: it.workId,
        textId: it.textId.trim(),
      }, noteIdCache);
    }
    if (Array.isArray(it.extraTargets)) {
      for (const t of it.extraTargets) {
        const blk = typeof t === 'string' ? t.trim() : (typeof t?.block === 'string' ? t.block.trim() : '');
        if (!blk) continue;
        const ch = blk.startsWith('t-') ? blk.split(/[:#]/)[0] : it.textId;
        addRefSource(out, resolved, blk, { kind: 'block', workId: it.workId, textId: ch }, noteIdCache);
      }
    }
    if (Array.isArray(it.evidenceRefs)) {
      for (const evRef of it.evidenceRefs) {
        if (typeof evRef === 'string' && evRef.trim()) {
          addRefSource(out, resolved, evRef.trim(), { workId: it.workId }, noteIdCache);
        }
      }
    }
  }

  if (archiveContext) {
    for (const r of extractArchiveRefsFromText(archiveContext)) {
      addRefSource(out, resolved, r, {}, noteIdCache);
    }
  }

  for (const pt of Array.isArray(priorTurns) ? priorTurns : []) {
    if (!pt || typeof pt !== 'object') continue;
    const mapped = priorSourcesByTurnId && pt.id ? priorSourcesByTurnId.get(pt.id) : null;
    if (Array.isArray(mapped) && mapped.length > 0) {
      out.push(...mapped);
    } else if (Array.isArray(pt.sources) && pt.sources.length > 0) {
      out.push(...pt.sources);
    } else if (pt.anchor) {
      out.push(...collectAnchorSources(resolved, pt.anchor, [], noteIdCache));
    }
    if (pt.read && Array.isArray(pt.read.sources) && pt.read.sources.length > 0) {
      out.push(...pt.read.sources);
    }
    if (pt.unknownSince) {
      noteUnknown(pt.unknownSince);
    }
  }

  if (Array.isArray(extraSources) && extraSources.length > 0) {
    out.push(...extraSources);
  }

  return {
    sources: mergeSources(out),
    ...(unknownSince ? { unknownSince } : {}),
  };
}

/**
 * Collect any sources read via MCP tools by `agent` during the turn that started with
 * `afterOutboundId`. Folded into `turn.sources` when the turn finishes or stops.
 */
export async function collectMcpReadSources(archiveDir, agent, afterOutboundId) {
  if (!afterOutboundId || !agent) return [];
  const resolved = path.resolve(archiveDir);
  const records = await listOutbound(resolved, { all: true }).catch(() => []);
  // `listOutbound` returns newest first: stop once we reach `afterOutboundId`.
  const mcpItems = [];
  for (const rec of records) {
    if (!rec) continue;
    if (rec.id === afterOutboundId) break;
    if (rec.agent !== agent || !String(rec.purpose || '').startsWith('mcp:')) continue;
    if (Array.isArray(rec.sources) && rec.sources.length > 0) {
      mcpItems.push({ sources: rec.sources });
    }
    if (Array.isArray(rec.items)) {
      mcpItems.push(...rec.items);
    }
  }
  if (!mcpItems.length) return [];
  return collectFlatSources(resolved, { items: mcpItems }).sources;
}

// =========================================================================
// Single unified gate: `mayTurnGoAlong`
// =========================================================================

async function readAnnotationMetaMap(archiveDir) {
  const map = new Map();
  const notesDir = safeResolve(archiveDir, 'notes');
  const files = await fs.readdir(notesDir).catch(() => []);
  for (const f of files) {
    if (!f.endsWith('.jsonl')) continue;
    const fileWorkId = f.slice(0, -'.jsonl'.length);
    const raw = await fs.readFile(path.join(notesDir, f), 'utf8').catch(() => '');
    for (const line of raw.split(/\r?\n/)) {
      const trimmed = line.trim();
      if (!trimmed) continue;
      let a;
      try { a = JSON.parse(trimmed); } catch { continue; }
      const id = typeof a?.id === 'string' ? a.id.trim() : '';
      if (!id) continue;
      const target = typeof a.target === 'string' && a.target.trim()
        ? a.target.trim()
        : (typeof a.block === 'string' && a.block.trim() ? a.block.trim() : null);
      const textId = typeof a.textId === 'string' && a.textId.trim()
        ? a.textId.trim()
        : (target && target.startsWith('t-') ? target.split(/[:#]/)[0] : null);
      const workId = (typeof a.workId === 'string' && a.workId.trim())
        || (/^(?:w|ms)-[a-z0-9._-]+$/i.test(fileWorkId) ? fileWorkId : null);
      const placed = notePlace(a);
      const further = Array.isArray(placed?.further)
        ? placed.further.map((x) => (typeof x?.block === 'string' ? x.block.trim() : '')).filter(Boolean)
        : [];
      map.set(id, { id, workId, textId, target, further });
    }
  }
  return map;
}

async function readConversationStrict(archiveDir, id) {
  const cleanId = typeof id === 'string' ? id.trim().toLowerCase() : '';
  if (!/^s-[a-z0-9._-]+$/i.test(cleanId) || cleanId.includes('..')) return null;
  const filePath = safeResolve(archiveDir, 'summons', `${cleanId}.json`);
  try {
    const raw = await fs.readFile(filePath, 'utf8');
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object') return null;
    if (!Array.isArray(parsed.turns) || parsed.turns.length === 0) {
      const at = parsed.createdAt || parsed.updatedAt || (parsed.date ? `${parsed.date}T00:00:00.000Z` : new Date().toISOString());
      const turns = [];
      if (parsed.prompt) turns.push({ id: 'turn-1', by: 'you', text: parsed.prompt, at, status: 'done' });
      const respText = Array.isArray(parsed.response) ? parsed.response.join('\n\n') : (parsed.response || '');
      if (respText) turns.push({ id: 'turn-2', by: parsed.agent || 'claude', text: respText, at, status: 'done' });
      return { ...parsed, turns };
    }
    return parsed;
  } catch {
    return null;
  }
}

/**
 * Reusable per-request context for `mayTurnGoAlong` / `filterPriorTurnsForPrivacy`.
 */
export async function createTurnGateContext(archiveDir) {
  const resolved = path.resolve(archiveDir);
  const [exclusions, allAllowances] = await Promise.all([
    exclusionsForAgents(resolved),
    loadAllBookAllowances(resolved),
  ]);
  const hasExclusions = exclusions.items.length > 0;
  const hasAnyLeftOut = allAllowances.size > 0;

  let archiveMapPromise = null;
  let outboundPromise = null;
  let annotationMapPromise = null;
  let noteScanPromise = null;
  const statCache = new Map();
  const textWorkCache = new Map();
  const noteOwnerCache = new Map();
  const threadCache = new Map();

  const buildNoteScan = async () => {
    const [all, renameLines, former] = await Promise.all([
      filesOf(resolved).catch(() => ({ names: [], folders: [] })),
      readRenameLines(resolved).catch(() => []),
      formerNames(resolved).catch(() => ({ former: [], folders: [], last: [] })),
    ]);
    const top = safeResolve(resolved, 'memory', 'notes');
    const byFileId = new Map();
    const byDirId = new Map();
    const byLowName = new Map();
    const byLowDir = new Map();
    for (const rel of all.names) {
      const low = sameName(rel);
      if (!byLowName.has(low)) byLowName.set(low, rel);
    }
    for (const folder of all.folders) {
      const low = sameName(folder);
      if (!byLowDir.has(low)) byLowDir.set(low, folder);
    }
    const fileIds = noteFileIds(resolved, all.names);
    for (const [rel, id] of fileIds) {
      if (!id) continue;
      const list = byFileId.get(id);
      if (list) list.push(rel);
      else byFileId.set(id, [rel]);
    }
    for (const folder of all.folders) {
      try {
        const st = statSync(safeResolve(top, folder), { throwIfNoEntry: false, ...EXACT });
        const did = st && st.isDirectory() ? dirIdOfStat(st) : '';
        if (!did) continue;
        const list = byDirId.get(did);
        if (list) list.push(folder);
        else byDirId.set(did, [folder]);
      } catch {}
    }

    const formerByLow = new Map();
    for (const f of former.former || []) {
      if (f?.was && Array.isArray(f.now) && f.now.length) {
        formerByLow.set(sameName(f.was), { now: f.now, here: Boolean(f.here), at: f.at || null });
      }
    }

    let hashMapPromise = null;
    const findByHash = async (targetHash) => {
      if (!targetHash) return [];
      if (!hashMapPromise) {
        hashMapPromise = (async () => {
          const map = new Map();
          for (const rel of all.names) {
            try {
              const abs = safeResolve(top, rel);
              const st = statSync(abs, { throwIfNoEntry: false, ...EXACT });
              if (!st || !st.isFile() || st.size > BigInt(MAX_HASH_BYTES)) continue;
              const buf = await fs.readFile(abs);
              const h = sha256Buf(buf);
              const list = map.get(h);
              if (list) list.push(rel);
              else map.set(h, [rel]);
            } catch {}
          }
          return map;
        })();
      }
      const map = await hashMapPromise;
      return map.get(targetHash) || [];
    };

    return {
      names: all.names,
      folders: all.folders,
      byFileId,
      byDirId,
      byLowName,
      byLowDir,
      renameLines,
      formerByLow,
      findByHash,
    };
  };

  return {
    archiveDir: resolved,
    exclusions,
    hasExclusions,
    allAllowances,
    hasAnyLeftOut,
    getArchiveMap() {
      if (!hasExclusions) return Promise.resolve(null);
      if (!archiveMapPromise) archiveMapPromise = loadArchiveExclusionMap(resolved);
      return archiveMapPromise;
    },
    getOutbound() {
      if (!outboundPromise) {
        outboundPromise = listOutbound(resolved, { all: true })
          .then((records) => ({
            unreadable: false,
            records,
            byId: new Map(records.map((r) => [r.id, r])),
            indexById: new Map(records.map((r, i) => [r.id, i])),
          }))
          .catch(() => ({
            unreadable: true,
            records: [],
            byId: new Map(),
            indexById: new Map(),
          }));
      }
      return outboundPromise;
    },
    getAnnotationMap() {
      if (!annotationMapPromise) annotationMapPromise = readAnnotationMetaMap(resolved);
      return annotationMapPromise;
    },
    getNoteScan() {
      if (!noteScanPromise) noteScanPromise = buildNoteScan();
      return noteScanPromise;
    },
    statNote(rel) {
      if (statCache.has(rel)) return statCache.get(rel);
      let out = null;
      try {
        const abs = safeResolve(resolved, 'memory', 'notes', rel);
        const st = statSync(abs, { throwIfNoEntry: false, ...EXACT });
        if (st) {
          out = {
            isFile: st.isFile(),
            isDir: st.isDirectory(),
            fileId: st.isFile() ? fileIdOfStat(st) : '',
            dirId: st.isDirectory() ? dirIdOfStat(st) : '',
          };
        }
      } catch {}
      statCache.set(rel, out);
      return out;
    },
    async getThread(id) {
      const clean = typeof id === 'string' ? id.trim().toLowerCase() : '';
      if (!clean) return null;
      if (!threadCache.has(clean)) {
        threadCache.set(clean, await readConversationStrict(resolved, clean));
      }
      return threadCache.get(clean);
    },
    textWorkCache,
    noteOwnerCache,
    threadCache,
  };
}

/**
 * Follow `history/renamed/` lines forward from a note path (`memory/notes/...`) at or after `sinceAt`.
 */
function followRenameLog(renameLines, rel, sinceAt = null) {
  if (!Array.isArray(renameLines) || renameLines.length === 0) return null;
  let cur = `${NOTES_ROOT_PREFIX}${rel}`;
  let moved = false;
  const sinceStr = typeof sinceAt === 'string' && sinceAt ? sinceAt : '';
  for (const r of renameLines) {
    if (!r || r.since !== undefined) continue;
    if (sinceStr && r.at && r.at < sinceStr) continue;
    const rest = underRename(cur, r.from);
    if (rest !== null) {
      cur = `${r.to}${rest}`;
      moved = true;
    }
  }
  if (!moved) return null;
  const afterRoot = underRename(cur, 'memory/notes');
  if (!afterRoot || !afterRoot.startsWith('/')) return null;
  return afterRoot.slice(1);
}

/**
 * Resolve the current archive ref(s) of a `note:<rel>` or `note-folder:<rel>` source entry,
 * following moves and renames made by the app or by another program.
 *
 * Returns `{ refs: string[], unknown: boolean }`:
 * - As long as a file/folder still stands at the recorded path, that recorded path is ALWAYS
 *   included in `refs`; any other place found by file identity, rename records, or content
 *   hash is an ADDITIONAL address, never a replacement.
 * - A move is concluded only when the old place is empty and another live file/folder is found.
 * - When the old place is empty and neither identity, rename records, nor content hash leads
 *   to any live file/folder on disk, returns `{ refs: [original], unknown: true }`.
 */
async function resolveNoteSourceRefs(ctx, src, turnAt) {
  const ref = src.ref;
  const isFolder = ref.startsWith(FOLDER_PREFIX);
  const prefix = isFolder ? FOLDER_PREFIX : NOTE_PREFIX;
  const rel = normalizeNoteRel(ref.slice(prefix.length));
  if (!rel) return { refs: [ref], unknown: false };

  const st = ctx.statNote(rel);
  const existsHere = isFolder ? Boolean(st?.isDir) : Boolean(st?.isFile);
  if (!isFolder && st?.isFile && src.fileId && st.fileId && st.fileId === src.fileId) {
    return { refs: [`${NOTE_PREFIX}${rel}`], unknown: false };
  }
  if (isFolder && st?.isDir && !src.fileId) {
    return { refs: [`${FOLDER_PREFIX}${rel}`], unknown: false };
  }

  // Note/folder moved, renamed, replaced by an atomic save, or gone from its old path — scan once per request.
  const scan = await ctx.getNoteScan();
  const resolved = new Set();
  const liveAt = (p) => {
    const s = ctx.statNote(p);
    return isFolder ? Boolean(s?.isDir) : Boolean(s?.isFile);
  };
  let hereNow = existsHere;
  let hereRel = rel;
  if (!hereNow) {
    const ci = isFolder ? scan.byLowDir.get(sameName(rel)) : scan.byLowName.get(sameName(rel));
    if (ci && liveAt(ci)) {
      hereNow = true;
      hereRel = ci;
    }
  }

  // While a file/folder still stands at the recorded address, always check that recorded address too.
  if (hereNow) {
    resolved.add(`${prefix}${hereRel}`);
  }

  // 1. Exact OS file identity (`fileId`) — works across single-note rename, folder rename,
  //    edits after move, and server restarts.
  if (!isFolder && src.fileId && scan.byFileId.has(src.fileId)) {
    for (const p of scan.byFileId.get(src.fileId)) {
      if (liveAt(p)) resolved.add(`${NOTE_PREFIX}${p}`);
    }
  }

  // 2. Ancestor folder identity (`folderIds`) — catches external folder renames even when
  //    the note itself was rewritten atomically with a new inode.
  if (!isFolder && Array.isArray(src.folderIds) && src.folderIds.length > 0) {
    const deepestFirst = [...src.folderIds].sort((a, b) => b[0].length - a[0].length);
    for (const [oldFolder, dirId] of deepestFirst) {
      const movedDirs = (scan.byDirId.get(dirId) || []).filter((d) => sameName(d) !== sameName(oldFolder));
      if (movedDirs.length === 0) continue;
      const oldPrefix = `${sameName(oldFolder)}/`;
      if (sameName(rel).startsWith(oldPrefix)) {
        const suffix = rel.slice(oldFolder.length + 1);
        let added = false;
        for (const newDir of movedDirs) {
          const cand = `${newDir}/${suffix}`;
          if (liveAt(cand)) {
            resolved.add(`${NOTE_PREFIX}${cand}`);
            added = true;
          }
        }
        if (added) break;
      }
    }
  }

  // 3. In-app rename log (`history/renamed/`).
  const followed = followRenameLog(scan.renameLines, rel, turnAt);
  if (followed && liveAt(followed)) {
    resolved.add(`${prefix}${followed}`);
  } else if (!hereNow) {
    // Also check without timestamp filter when the file is gone from disk (e.g. clock skew).
    const followedAny = followRenameLog(scan.renameLines, rel, null);
    if (followedAny && liveAt(followedAny)) resolved.add(`${prefix}${followedAny}`);
  }

  // 4. In-memory external rename watcher (`renamed-outside.mjs`).
  if (!isFolder) {
    const outside = renamedOutside(ctx.archiveDir, rel);
    if (outside?.to && liveAt(outside.to)) resolved.add(`${NOTE_PREFIX}${outside.to}`);
  }

  // 5. Former paths recorded by `moved-outside.mjs`.
  //    When a new open file has since taken this name (`fEntry.here`), only follow the
  //    former-name link for turns recorded at or before the move (`turnAt <= fEntry.at`).
  const fEntry = scan.formerByLow.get(sameName(rel));
  if (fEntry) {
    const turnMs = typeof turnAt === 'string' && turnAt ? Date.parse(turnAt) : NaN;
    const gaveUpMs = typeof fEntry.at === 'number'
      ? fEntry.at
      : (typeof fEntry.at === 'string' && fEntry.at ? Date.parse(fEntry.at) : NaN);
    const afterNewPage = hereNow && fEntry.here && Number.isFinite(turnMs) && Number.isFinite(gaveUpMs) && turnMs > gaveUpMs;
    if (!afterNewPage) {
      for (const p of fEntry.now) {
        if (liveAt(p)) resolved.add(`${prefix}${p}`);
      }
    }
  }

  // 6. Content hash fallback (always additional when `hereNow`; concludes a move only when `!hereNow`).
  if (!isFolder && src.hash && src.says && (hereNow || resolved.size === 0)) {
    const byContent = await scan.findByHash(src.hash);
    for (const p of byContent) {
      if (liveAt(p)) resolved.add(`${NOTE_PREFIX}${p}`);
    }
  }

  // 7. Old place is empty and neither identity, rename records, nor content hash led anywhere live:
  //    provenance is unknown (not open).
  if (!hereNow && resolved.size === 0) {
    return { refs: [`${prefix}${rel}`], unknown: true };
  }

  return { refs: [...resolved], unknown: false };
}

/**
 * Check whether anything at all has been closed or left out since `sinceAt`.
 * Used ONLY for unknown turns (pre-change turns whose outbound record is missing,
 * unreadable, or lacks `items`).
 */
export function anythingClosedOrLeftOutSince(sinceAt, exclusions, allAllowances) {
  const hasExclusions = Boolean(exclusions?.items?.length);
  const hasAnyLeftOut = Boolean(allAllowances?.size);
  if (!hasExclusions && !hasAnyLeftOut) return false;

  const turnMs = typeof sinceAt === 'string' && sinceAt ? Date.parse(sinceAt) : NaN;
  if (!Number.isFinite(turnMs)) return true;

  if (hasExclusions) {
    const updMs = typeof exclusions.updated === 'string' && exclusions.updated ? Date.parse(exclusions.updated) : NaN;
    if (Number.isFinite(updMs)) {
      if (updMs >= turnMs - 1000) return true;
    } else {
      const turnDay = new Date(turnMs).toISOString().slice(0, 10);
      for (const item of exclusions.items) {
        if (!item?.added || String(item.added) >= turnDay) return true;
      }
    }
  }

  if (hasAnyLeftOut) {
    for (const allow of allAllowances.values()) {
      for (const item of allow.leftOutList || []) {
        const addMs = item?.addedAt ? Date.parse(item.addedAt) : NaN;
        if (!Number.isFinite(addMs) || addMs >= turnMs - 1000) return true;
      }
    }
  }

  return false;
}

/**
 * Build a flat source list once from a legacy pre-change turn's outbound record.
 * Returns `{ unknown: true }` when the outbound record is missing, unreadable,
 * lacks its `items` array, or references another legacy turn that is missing/unreadable/unknown.
 */
async function buildLegacySourcesFromTurn(ctx, thread, turn, seenTurnKeys = new Set()) {
  const out = [];
  const recIds = [turn.outboundId, turn.read?.outboundId].filter(Boolean);
  if (recIds.length === 0) {
    return { unknown: true, sources: [] };
  }
  const outbound = await ctx.getOutbound();
  if (outbound.unreadable) {
    return { unknown: true, sources: [] };
  }

  let annMap = null;
  const getAnn = async () => {
    if (!annMap) annMap = await ctx.getAnnotationMap();
    return annMap;
  };

  const collectFromRec = async (rec) => {
    if (!rec || !Array.isArray(rec.items)) {
      return false;
    }
    if (Array.isArray(rec.sources)) {
      out.push(...rec.sources);
      return true;
    }
    for (const it of rec.items) {
      if (!it || typeof it !== 'object') continue;
      const refStr = typeof it.ref === 'string' ? it.ref.trim() : '';
      const isConvKind = (
        it.kind === 'conversation-turn' ||
        it.kind === 'conversation-question' ||
        it.kind === 'prior-question' ||
        it.kind === 'prior-question-title'
      );
      const convMatch = refStr ? CONVERSATION_REF_RE.exec(refStr) : null;
      if (isConvKind || convMatch) {
        if (!convMatch) continue;
        const targetTid = convMatch[1].toLowerCase();
        const targetTurnId = convMatch[2] || null;
        if (it.kind === 'prior-question' || it.kind === 'prior-question-title') {
          out.push({ ref: targetTid, kind: 'question', ...(it.workId ? { workId: it.workId } : {}) });
        }
        const refThread = targetTid === String(thread?.id || '').toLowerCase()
          ? thread
          : await ctx.getThread(targetTid);
        if (!refThread) return false;
        const turns = Array.isArray(refThread.turns) ? refThread.turns : [];
        let refTurns = [];
        if (targetTurnId === 'question') {
          refTurns = turns.filter((t) => t?.by === 'you');
        } else if (targetTurnId) {
          const found = turns.find((t) => t?.id === targetTurnId);
          if (!found) return false;
          refTurns = [found];
        } else if (Array.isArray(it.turnIds) && it.turnIds.length > 0) {
          const seenIds = new Set();
          for (const tid of it.turnIds) {
            const found = turns.find((t) => t?.id === tid);
            if (!found) return false;
            seenIds.add(found.id);
            refTurns.push(found);
          }
          // Legacy `turnIds` lists could omit follow-up turns included in an excerpt: include
          // every turn of the referenced conversation recorded up to `rec.at` as well.
          const recMs = rec.at ? Date.parse(rec.at) : NaN;
          for (const t of turns) {
            if (!t || (t.id && seenIds.has(t.id))) continue;
            if (Number.isFinite(recMs) && t.at) {
              const tMs = Date.parse(t.at);
              if (Number.isFinite(tMs) && tMs > recMs + 1000) continue;
            }
            refTurns.push(t);
          }
        } else {
          const recMs = rec.at ? Date.parse(rec.at) : NaN;
          refTurns = turns.filter((t) => {
            if (!t) return false;
            if (!Number.isFinite(recMs) || !t.at) return true;
            const tMs = Date.parse(t.at);
            return !Number.isFinite(tMs) || tMs <= recMs + 1000;
          });
        }
        for (const rt of refTurns) {
          const tKey = `${targetTid}:${rt.id || ''}`;
          if (seenTurnKeys.has(tKey)) continue;
          seenTurnKeys.add(tKey);
          if (Array.isArray(rt.sources)) {
            out.push(...rt.sources);
          } else if (rt.by === 'you') {
            out.push(...collectAnchorSources(ctx.archiveDir, rt.anchor || refThread.anchor));
          } else {
            const sub = await buildLegacySourcesFromTurn(ctx, refThread, rt, seenTurnKeys);
            if (sub.unknown) return false;
            out.push(...sub.sources);
          }
        }
        continue;
      }
      if (it.kind === 'archive-context') {
        for (const r of extractArchiveRefsFromText(it.text || '')) {
          addRefSource(out, ctx.archiveDir, r, {});
        }
        continue;
      }
      if (it.kind === 'state') continue;
      if (it.kind === 'story-so-far') {
        if (Array.isArray(it.sources) && it.sources.length > 0) {
          out.push(...it.sources);
        } else {
          // Legacy story item without recorded chapter/source addresses: cannot be placed.
          return false;
        }
      }
      if (refStr) {
        addRefSource(out, ctx.archiveDir, refStr, {
          kind: it.kind,
          workId: it.workId,
          textId: it.textId,
          manuscriptId: it.manuscriptId,
        });
        if (refStr.startsWith('a-')) {
          const ann = (await getAnn()).get(refStr);
          if (ann) {
            if (ann.target) addRefSource(out, ctx.archiveDir, ann.target, { kind: 'block', workId: ann.workId || it.workId, textId: ann.textId || it.textId });
            if (ann.textId) addRefSource(out, ctx.archiveDir, ann.textId, { kind: 'text', workId: ann.workId || it.workId, textId: ann.textId });
            for (const f of ann.further || []) {
              addRefSource(out, ctx.archiveDir, f, { kind: 'block', workId: ann.workId || it.workId, textId: f.split(/[:#]/)[0] });
            }
          } else if (!Array.isArray(it.extraTargets)) {
            // Mark is no longer on disk and this legacy ledger entry did not record its full target list.
            return false;
          }
        }
      }
      if (typeof it.target === 'string' && it.target.trim()) {
        addRefSource(out, ctx.archiveDir, it.target.trim(), { kind: 'block', workId: it.workId, textId: it.textId });
      }
      if (typeof it.textId === 'string' && it.textId.trim()) {
        addRefSource(out, ctx.archiveDir, it.textId.trim(), { kind: 'text', workId: it.workId, textId: it.textId });
      }
      if (Array.isArray(it.extraTargets)) {
        for (const t of it.extraTargets) {
          const blk = typeof t === 'string' ? t.trim() : '';
          if (blk) addRefSource(out, ctx.archiveDir, blk, { kind: 'block', workId: it.workId, textId: blk.split(/[:#]/)[0] });
        }
      }
    }
    return true;
  };

  for (const rid of recIds) {
    const rec = outbound.byId.get(rid);
    if (!(await collectFromRec(rec))) {
      return { unknown: true, sources: [] };
    }
  }

  // Also check any MCP reads performed during this legacy turn's window.
  const primaryRec = outbound.byId.get(turn.outboundId);
  if (primaryRec && turn.by && turn.by !== 'you') {
    const ownIdx = outbound.indexById.get(primaryRec.id);
    const startMs = primaryRec.at ? Date.parse(primaryRec.at) : 0;
    const endMs = turn.at ? Date.parse(turn.at) + 50 : 0;
    if (startMs && endMs && endMs >= startMs) {
      for (let rIdx = 0; rIdx < outbound.records.length; rIdx++) {
        if (ownIdx !== undefined && rIdx >= ownIdx) break;
        const rec = outbound.records[rIdx];
        if (!rec || rec.agent !== turn.by || !String(rec.purpose || '').startsWith('mcp:')) continue;
        const recMs = Date.parse(rec.at || '');
        if (Number.isFinite(recMs) && recMs >= startMs && recMs <= endMs) {
          if (!(await collectFromRec(rec))) return { unknown: true, sources: [] };
        }
      }
    }
  }

  if (turn.anchor || thread?.anchor) {
    out.push(...collectAnchorSources(ctx.archiveDir, turn.anchor || thread?.anchor));
  }
  if (Array.isArray(turn.claims)) {
    for (const c of turn.claims) {
      const evs = [...(c?.evidence || []), ...(Array.isArray(c?.words) ? c.words.flatMap((w) => w?.evidence || []) : [])];
      for (const ev of evs) {
        const r = ev?.ref || ev?.textId;
        if (r) addRefSource(out, ctx.archiveDir, r, { workId: ev.workId, textId: ev.textId });
      }
    }
  }

  return { unknown: false, sources: mergeSources(out) };
}

function mapLeftOutKind(rawRef, rawKind = '') {
  const ref = typeof rawRef === 'string' ? rawRef.trim() : '';
  const k = typeof rawKind === 'string' ? rawKind.trim() : '';
  if (k === 'note' || k === 'linked-note' || ref.startsWith(NOTE_PREFIX) || ref.startsWith('a-')) return 'note';
  if (k === 'plan' || k === 'chapter-plan' || ref.endsWith(':plan')) return 'plan';
  if (k === 'story' || k === 'book-story' || k === 'story-so-far' || ref === 'kind:story') return 'story';
  if (k === 'question' || k === 'prior-question' || k === 'prior-question-title' || ref.startsWith('s-')) return 'question';
  if (k === 'book' || k === 'work') return 'book';
  if (k === 'manuscript') return 'manuscript';
  return 'chapter';
}

async function resolveWorkIdForSource(ctx, archiveMap, rawRef, explicitWorkId = null) {
  if (typeof explicitWorkId === 'string' && /^(?:w|ms)-[a-z0-9._-]+$/i.test(explicitWorkId.trim())) {
    return explicitWorkId.trim();
  }
  const clean = typeof rawRef === 'string' ? rawRef.trim() : '';
  if (!clean) return null;
  if (clean.startsWith(NOTE_PREFIX)) {
    const rel = normalizeNoteRel(clean.slice(NOTE_PREFIX.length));
    if (!rel) return null;
    if (!ctx.noteOwnerCache.has(rel)) {
      const owner = await novelOfNote(ctx.archiveDir, rel).then((r) => r?.novel?.id || null).catch(() => null);
      ctx.noteOwnerCache.set(rel, owner);
    }
    return ctx.noteOwnerCache.get(rel);
  }
  if (clean.startsWith('a-')) {
    const annMap = await ctx.getAnnotationMap();
    const ann = annMap.get(clean);
    if (ann?.workId) return ann.workId;
    if (ann?.textId) return resolveWorkIdForSource(ctx, archiveMap, ann.textId, null);
    return null;
  }
  const direct = /^(w-[a-z0-9._-]+|ms-[a-z0-9._-]+)/i.exec(clean);
  if (direct) return direct[1];
  const base = clean.split(/[:#]/)[0];
  if (base.startsWith('t-')) {
    if (archiveMap?.textToWork?.has(base)) return archiveMap.textToWork.get(base);
    if (!ctx.textWorkCache.has(base)) {
      const t = await getTextById(ctx.archiveDir, base).catch(() => null);
      ctx.textWorkCache.set(base, t?.workId || null);
    }
    return ctx.textWorkCache.get(base);
  }
  return null;
}

/**
 * Check a flat list of source addresses against current exclusions and per-work leave-outs.
 * Used both by `mayTurnGoAlong` and by saved book stories (`story.json`).
 */
export async function maySourcesGoAlong(
  ctx,
  sources,
  { turnAt = null, matchKeptFn = null } = {}
) {
  const { exclusions, hasExclusions, allAllowances, hasAnyLeftOut } = ctx;
  if (!hasExclusions && !hasAnyLeftOut) return { allowed: true };
  const archiveMap = hasExclusions ? await ctx.getArchiveMap() : null;
  const matchEx = (ref, meta) => (matchKeptFn
    ? matchKeptFn(exclusions, ref, meta, archiveMap)
    : matchExclusion(exclusions, ref, meta, archiveMap));

  for (const src of Array.isArray(sources) ? sources : []) {
    if (!src || !src.ref) continue;
    const isNoteLike = src.ref.startsWith(NOTE_PREFIX) || src.ref.startsWith(FOLDER_PREFIX);
    let currentRefs = [src.ref];
    if (isNoteLike) {
      const resolved = await resolveNoteSourceRefs(ctx, src, turnAt);
      if (resolved.unknown) {
        return {
          allowed: false,
          ref: src.ref,
          matchedExclusion: src.ref,
          reason: 'Earlier turn draws on a note that can no longer be placed.',
        };
      }
      currentRefs = resolved.refs;
    }

    for (const curRef of currentRefs) {
      const workId = await resolveWorkIdForSource(ctx, archiveMap, curRef, src.workId);
      const textId = src.textId || (curRef.startsWith('t-') ? curRef.split(/[:#]/)[0] : undefined);

      if (hasExclusions) {
        const hit = matchEx(curRef, {
          workId: workId || undefined,
          textId: textId || undefined,
          kind: src.kind,
          at: turnAt,
        });
        if (hit) {
          return {
            allowed: false,
            ref: curRef,
            matchedExclusion: hit.ref,
            reason: hit.reason || `Earlier turn draws on private item (${hit.label || hit.ref}).`,
          };
        }
        // Legacy mark fallback: if a live mark still exists on disk and has `further` blocks not
        // yet flattened onto a legacy source list, check them too.
        if (curRef.startsWith('a-')) {
          const annMap = await ctx.getAnnotationMap();
          const ann = annMap.get(curRef);
          if (ann) {
            for (const extra of [ann.textId, ann.target, ...(ann.further || [])]) {
              if (!extra || extra === curRef) continue;
              const eHit = matchEx(extra, {
                workId: ann.workId || workId || undefined,
                textId: extra.startsWith('t-') ? extra.split(/[:#]/)[0] : ann.textId || undefined,
                at: turnAt,
              });
              if (eHit) {
                return {
                  allowed: false,
                  ref: extra,
                  matchedExclusion: eHit.ref,
                  reason: eHit.reason || `Earlier turn draws on private item (${eHit.label || eHit.ref}).`,
                };
              }
            }
          }
        }
      }

      if (hasAnyLeftOut && !String(src.kind || '').startsWith('agent-memory')) {
        const allow = workId ? allAllowances.get(workId) : null;
        if (allow && allow.leftOutList.length > 0) {
          const kind = mapLeftOutKind(curRef, src.kind);
          let lo = null;
          if (src.kind === 'project-rule' || src.kind === 'skill') {
            // Rules/skills only drop on explicit ref leave-out (not `kind:notes`).
            if (allow.refs.has(curRef)) lo = allow.leftOutInfo(curRef, 'note');
          } else {
            lo = allow.leftOutInfo(curRef, kind);
            if (!lo && kind === 'story') lo = allow.leftOutInfo('kind:story', 'story');
            if (!lo && textId && textId !== curRef) lo = allow.leftOutInfo(textId, 'chapter');
            if (!lo && (kind === 'note' || kind === 'book' || kind === 'manuscript' || curRef.startsWith('a-'))) {
              lo = allow.leftOutInfo(workId, 'book');
            }
            if (!lo && curRef.startsWith('a-')) {
              const annMap = await ctx.getAnnotationMap();
              const ann = annMap.get(curRef);
              if (ann) {
                for (const extra of [ann.textId, ann.target, ...(ann.further || [])]) {
                  if (!extra) continue;
                  lo = allow.leftOutInfo(extra, 'chapter');
                  if (lo) break;
                }
              }
            }
          }
          if (lo) {
            return {
              allowed: false,
              ref: curRef,
              matchedExclusion: lo.ref,
              leftOut: lo,
              reason: `${lo.label} is left out for this book.`,
            };
          }
        }
      }
    }
  }
  return { allowed: true };
}

/**
 * The single function that answers "may this turn go along now?" for every place in the app.
 *
 * Returns:
 *   { allowed: true, sources: SourceEntry[], unknownSince?: string }
 * or:
 *   { allowed: false, ref: string, matchedExclusion: string, reason: string, leftOut?: object }
 */
export async function mayTurnGoAlong(
  ctx,
  thread,
  turn,
  { asEarlierThread = false, matchKeptFn = null, findRefInTextFn = null, findRefInValueFn = null } = {}
) {
  if (!turn || typeof turn !== 'object') {
    return { allowed: false, ref: 'turn', matchedExclusion: 'turn', reason: 'Earlier turn could not be read.' };
  }

  const { exclusions, hasExclusions, allAllowances, hasAnyLeftOut } = ctx;
  const archiveMap = hasExclusions ? await ctx.getArchiveMap() : null;
  const matchEx = (ref, meta) => (matchKeptFn
    ? matchKeptFn(exclusions, ref, meta, archiveMap)
    : matchExclusion(exclusions, ref, meta, archiveMap));
  const turnAt = turn.at || thread?.createdAt || null;

  // 0. When checking an earlier conversation to pull into another prompt, check whether
  //    that conversation itself (or all earlier questions of its work) is closed or left out.
  if (asEarlierThread && thread?.id) {
    const cleanThreadId = String(thread.id).trim().toLowerCase();
    const threadWorkId = await resolveWorkIdForSource(ctx, archiveMap, thread.anchor?.ref || thread.anchor?.textId, thread.anchor?.workId);
    if (hasExclusions) {
      const selfEx = matchEx(cleanThreadId, { workId: threadWorkId || undefined, kind: 'question', at: thread.createdAt });
      if (selfEx) {
        return {
          allowed: false,
          ref: cleanThreadId,
          matchedExclusion: selfEx.ref,
          reason: selfEx.reason || `Earlier turn draws on private item (${selfEx.label || selfEx.ref}).`,
        };
      }
    }
    if (hasAnyLeftOut && threadWorkId) {
      const allow = allAllowances.get(threadWorkId);
      const qLo = allow ? allow.leftOutInfo(cleanThreadId, 'question') : null;
      if (qLo) {
        return {
          allowed: false,
          ref: cleanThreadId,
          matchedExclusion: qLo.ref,
          leftOut: qLo,
          reason: `${qLo.label} is left out for this book.`,
        };
      }
    }
  }

  // 1. Obtain the turn's flat source list (ZERO cross-conversation walking for new turns!).
  let sources = [];
  let unknownSince = turn.unknownSince || null;

  if (Array.isArray(turn.sources)) {
    sources = turn.read && Array.isArray(turn.read.sources)
      ? mergeSources(turn.sources, turn.read.sources)
      : turn.sources;
    if (turn.read?.outboundId && !Array.isArray(turn.read.sources)) {
      const readBuilt = await buildLegacySourcesFromTurn(
        ctx,
        thread,
        { id: `${turn.id || ''}:read`, by: turn.by, outboundId: turn.read.outboundId, at: turn.at },
        new Set([`${String(thread?.id || '').toLowerCase()}:${turn.id || ''}:read`])
      );
      if (readBuilt.unknown) {
        unknownSince = unknownSince || turnAt || 'unknown';
      } else {
        sources = mergeSources(sources, readBuilt.sources);
      }
    }
  } else if (turn.by === 'you' || (!turn.by && turn.role === 'you')) {
    const extra = Array.isArray(turn.passages)
      ? turn.passages.map((p) => (typeof p?.ref === 'string' ? p.ref : '')).filter(Boolean)
      : [];
    sources = collectAnchorSources(ctx.archiveDir, turn.anchor || thread?.anchor || null, extra);
  } else {
    // Legacy pre-change agent turn with no `turn.sources`: build once from its outbound record
    // if whole; otherwise treat as unknown.
    const built = await buildLegacySourcesFromTurn(ctx, thread, turn, new Set([`${String(thread?.id || '').toLowerCase()}:${turn.id || ''}`]));
    if (built.unknown) {
      unknownSince = turnAt || 'unknown';
      sources = collectAnchorSources(ctx.archiveDir, turn.anchor || thread?.anchor || null);
    } else {
      sources = built.sources;
    }
  }

  // Unknown provenance stays out as soon as anything at all has been closed or left out since it was given.
  if (unknownSince && anythingClosedOrLeftOutSince(unknownSince, exclusions, allAllowances)) {
    return {
      allowed: false,
      ref: turn.outboundId || turn.id || 'turn',
      matchedExclusion: turn.outboundId || turn.id || 'turn',
      reason: 'Earlier answer cannot be checked against current privacy settings.',
    };
  }

  // 2. Check EVERY address on the flat list against current exclusions and per-work leave-outs.
  const srcVerdict = await maySourcesGoAlong(ctx, sources, { turnAt, matchKeptFn });
  if (!srcVerdict.allowed) {
    return srcVerdict;
  }

  // 3. Check directives, agent memory updates, and explicit archive refs written in the turn text.
  if (hasExclusions) {
    if (Array.isArray(turn.memoryUpdates)) {
      for (const mu of turn.memoryUpdates) {
        if (mu?.id) {
          const hit = matchExclusion(exclusions, mu.id, { kind: 'agent-memory' }, archiveMap);
          if (hit) {
            return {
              allowed: false,
              ref: mu.id,
              matchedExclusion: hit.ref,
              reason: hit.reason || `Earlier turn draws on private item (${hit.label || hit.ref}).`,
            };
          }
        }
      }
    }
    if (findRefInValueFn && Array.isArray(turn.directives)) {
      for (const d of turn.directives) {
        const found = findRefInValueFn(d?.target, exclusions, archiveMap, turnAt)
          || findRefInValueFn(d?.params, exclusions, archiveMap, turnAt);
        if (found) {
          return {
            allowed: false,
            ref: found.ref,
            matchedExclusion: found.hit?.ref || found.ref,
            reason: found.hit?.reason || `Earlier turn draws on private item (${found.hit?.label || found.ref}).`,
          };
        }
      }
    }
    if (findRefInTextFn && turn.text) {
      const found = findRefInTextFn(turn.text, exclusions, archiveMap, turnAt);
      if (found) {
        return {
          allowed: false,
          ref: found.ref,
          matchedExclusion: found.hit?.ref || found.ref,
          reason: found.hit?.reason || `Earlier turn draws on private item (${found.hit?.label || found.ref}).`,
        };
      }
    }
  }

  return {
    allowed: true,
    sources,
    ...(unknownSince ? { unknownSince } : {}),
  };
}
