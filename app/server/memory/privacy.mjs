import fs from 'node:fs/promises';
import path from 'node:path';
import {
  safeResolve,
  ensureDir,
  atomicWriteFile,
  atomicWriteJson,
  readJsonIfExists,
  todayIso,
} from '../fs-atomic.mjs';

const EXCLUSIONS_REL = ['privacy', 'exclusions.json'];
const OUTBOUND_REL = ['privacy', 'outbound.jsonl'];
const VALID_SCOPES = new Set(['all:memory', 'all:manuscripts', 'all:notes']);
const MAX_EXCERPT_CHARS = 320;

const privacyQueues = new Map();

function enqueuePrivacy(archiveDir, fn) {
  const key = path.resolve(archiveDir);
  const prev = privacyQueues.get(key) || Promise.resolve();
  const next = prev.then(fn, fn);
  privacyQueues.set(key, next.catch(() => {}));
  return next;
}

function httpError(statusCode, message) {
  const err = new Error(message);
  err.statusCode = statusCode;
  return err;
}

function normalizeRef(raw) {
  if (typeof raw !== 'string') return '';
  return raw.trim();
}

function inferKindFromRef(ref) {
  if (VALID_SCOPES.has(ref)) return 'scope';
  if (ref.startsWith('w-')) return 'work';
  if (ref.startsWith('t-')) return ref.includes(':') ? 'block' : 'text';
  if (ref.startsWith('ms-')) return ref.includes('/') ? 'chapter' : 'manuscript';
  if (ref.startsWith('h-')) return 'memory';
  if (ref.startsWith('a-')) return 'note';
  return 'item';
}

function parentRefsOf(ref, meta = {}) {
  const parents = new Set();
  if (typeof meta.workId === 'string' && meta.workId.trim()) {
    parents.add(meta.workId.trim());
  }
  if (typeof meta.textId === 'string' && meta.textId.trim()) {
    parents.add(meta.textId.trim());
  }
  if (typeof meta.manuscriptId === 'string' && meta.manuscriptId.trim()) {
    parents.add(meta.manuscriptId.trim());
  }

  if (typeof ref === 'string' && ref.trim()) {
    const r = ref.trim();
    const colonIdx = r.indexOf(':');
    if (colonIdx > 0) {
      parents.add(r.slice(0, colonIdx));
    }
    const slashIdx = r.indexOf('/');
    if (slashIdx > 0 && r.startsWith('ms-')) {
      parents.add(r.slice(0, slashIdx));
    }
    // Derive work ID for standard text IDs like t-moby-dick-42 -> w-moby-dick
    const baseText = colonIdx > 0 ? r.slice(0, colonIdx) : r;
    const textWorkMatch = /^t-(.+)-\d+$/.exec(baseText);
    if (textWorkMatch) {
      parents.add(`w-${textWorkMatch[1]}`);
    }
  }
  return parents;
}

function clipExcerpt(text, maxChars = MAX_EXCERPT_CHARS) {
  const s = String(text || '').replace(/\s+/g, ' ').trim();
  if (s.length <= maxChars) return s;
  return s.slice(0, maxChars - 1).trimEnd() + '…';
}

/**
 * Load all items marked as never to be sent to agents.
 */
export async function getExclusions(archiveDir) {
  const filePath = safeResolve(archiveDir, ...EXCLUSIONS_REL);
  const raw = await readJsonIfExists(filePath, null);
  const items = Array.isArray(raw?.items)
    ? raw.items.filter((x) => x && typeof x.ref === 'string' && x.ref.trim())
    : [];
  return {
    version: 1,
    updated: typeof raw?.updated === 'string' ? raw.updated : null,
    items: items.map((x) => ({
      ref: x.ref.trim(),
      kind: typeof x.kind === 'string' && x.kind ? x.kind : inferKindFromRef(x.ref.trim()),
      label: typeof x.label === 'string' ? x.label : '',
      added: typeof x.added === 'string' ? x.added : todayIso(),
    })),
  };
}

/**
 * Mark or unmark a book, text, manuscript, memory, note, or scope as never to be sent.
 */
export async function setExclusion(archiveDir, rawRef, excluded = true, { label = '', kind = null } = {}) {
  const ref = normalizeRef(rawRef);
  if (!ref) {
    throw httpError(400, 'A non-empty ref is required.');
  }
  if (ref.includes('\0') || ref.includes('..') || ref.includes('\\')) {
    throw httpError(400, 'Invalid ref.');
  }

  return enqueuePrivacy(archiveDir, async () => {
    const current = await getExclusions(archiveDir);
    const items = current.items.filter((x) => x.ref !== ref);
    if (excluded) {
      items.push({
        ref,
        kind: typeof kind === 'string' && kind.trim() ? kind.trim() : inferKindFromRef(ref),
        label: typeof label === 'string' ? label.trim() : '',
        added: todayIso(),
      });
    }
    items.sort((a, b) => a.ref.localeCompare(b.ref));
    const next = {
      version: 1,
      updated: new Date().toISOString(),
      items,
    };
    const filePath = safeResolve(archiveDir, ...EXCLUSIONS_REL);
    await atomicWriteJson(filePath, next);
    return next;
  });
}

/**
 * Check whether a ref (and optional parent metadata) is excluded by a loaded exclusion set.
 */
export function matchExclusion(exclusionsData, ref, meta = {}) {
  const items = Array.isArray(exclusionsData?.items) ? exclusionsData.items : [];
  if (items.length === 0) return null;

  const byRef = new Map(items.map((x) => [x.ref, x]));
  const cleanRef = normalizeRef(ref);
  const kind = (meta && typeof meta.kind === 'string' ? meta.kind : '') || inferKindFromRef(cleanRef);

  if (cleanRef && byRef.has(cleanRef)) {
    return byRef.get(cleanRef);
  }

  for (const parent of parentRefsOf(cleanRef, meta)) {
    if (byRef.has(parent)) {
      return byRef.get(parent);
    }
  }

  if ((kind === 'memory' || cleanRef.startsWith('h-')) && byRef.has('all:memory')) {
    return byRef.get('all:memory');
  }
  if ((kind === 'manuscript' || kind === 'chapter' || cleanRef.startsWith('ms-')) && byRef.has('all:manuscripts')) {
    return byRef.get('all:manuscripts');
  }
  if ((kind === 'note' || kind === 'annotation' || cleanRef.startsWith('a-')) && byRef.has('all:notes')) {
    return byRef.get('all:notes');
  }

  return null;
}

export async function isExcluded(archiveDir, ref, meta = {}) {
  const exclusions = await getExclusions(archiveDir);
  return Boolean(matchExclusion(exclusions, ref, meta));
}

/**
 * Partition candidate outbound items into { allowed, excluded } using privacy/exclusions.json.
 */
export async function filterOutboundItems(archiveDir, items = []) {
  const exclusions = await getExclusions(archiveDir);
  const allowed = [];
  const excluded = [];

  for (const item of Array.isArray(items) ? items : []) {
    if (!item || typeof item !== 'object') continue;
    const hit = matchExclusion(exclusions, item.ref || '', {
      workId: item.workId,
      textId: item.textId,
      manuscriptId: item.manuscriptId,
      kind: item.kind,
    });
    if (hit) {
      excluded.push({
        ref: item.ref || hit.ref,
        matchedExclusion: hit.ref,
        title: item.title || hit.label || item.ref || '',
        reason: `Marked never to be sent (${hit.label || hit.ref}).`,
      });
    } else {
      allowed.push(item);
    }
  }

  return { allowed, excluded, exclusions };
}

/**
 * Build a dry-run disclosure preview of exactly what passages and memory items
 * would leave the machine before any agent call is made.
 */
export async function previewOutbound(
  archiveDir,
  {
    agent = null,
    prompt = '',
    place = '',
    anchor = null,
    contextItems = [],
    memoryEntries = [],
  } = {}
) {
  const exclusions = await getExclusions(archiveDir);
  const willSend = [];
  const excluded = [];
  let allowed = true;
  let blockedReason = null;

  if (anchor && typeof anchor === 'object') {
    const anchorRef = normalizeRef(anchor.ref || anchor.block || anchor.textId || anchor.workId || '');
    const anchorHit = matchExclusion(exclusions, anchorRef, {
      workId: anchor.workId,
      textId: anchor.textId,
      manuscriptId: anchor.manuscriptId,
      kind: anchor.kind,
    });
    if (anchorHit) {
      allowed = false;
      const targetName = anchor.title || anchorHit.label || anchorHit.ref;
      blockedReason = `Marked never to be sent: ${targetName}. Remove it from private items to ask an agent about it.`;
      excluded.push({
        ref: anchorRef || anchorHit.ref,
        matchedExclusion: anchorHit.ref,
        title: targetName,
        reason: blockedReason,
      });
    } else if (anchorRef || anchor.quote) {
      const text = String(anchor.quote || '');
      willSend.push({
        ref: anchorRef || null,
        workId: anchor.workId || null,
        kind: anchor.kind || inferKindFromRef(anchorRef),
        title: anchor.title || anchorRef || 'Anchored passage',
        excerpt: clipExcerpt(text),
        chars: text.length,
      });
    }
  }

  for (const item of Array.isArray(contextItems) ? contextItems : []) {
    if (!item || typeof item !== 'object') continue;
    const ref = normalizeRef(item.ref || '');
    const hit = matchExclusion(exclusions, ref, {
      workId: item.workId,
      textId: item.textId,
      manuscriptId: item.manuscriptId,
      kind: item.kind,
    });
    if (hit) {
      excluded.push({
        ref: ref || hit.ref,
        matchedExclusion: hit.ref,
        title: item.title || hit.label || ref,
        reason: `Marked never to be sent (${hit.label || hit.ref}).`,
      });
      continue;
    }
    const body = String(item.text || item.excerpt || '');
    willSend.push({
      ref: ref || null,
      workId: item.workId || null,
      kind: item.kind || inferKindFromRef(ref),
      title: item.title || ref || 'Passage',
      excerpt: clipExcerpt(body),
      chars: body.length,
    });
  }

  for (const mem of Array.isArray(memoryEntries) ? memoryEntries : []) {
    if (!mem || typeof mem !== 'object') continue;
    const body = String(mem.text || mem.claim || mem.summary || '');
    willSend.push({
      ref: mem.id || null,
      workId: null,
      kind: `agent-memory:${mem.kind || 'entry'}`,
      title: mem.title || mem.claim || mem.question || mem.id || 'Agent memory',
      excerpt: clipExcerpt(body),
      chars: body.length,
    });
  }

  const promptStr = String(prompt || '');
  const itemChars = willSend.reduce((acc, x) => acc + (x.chars || 0), 0);

  return {
    allowed,
    blockedReason,
    agent,
    place: String(place || ''),
    willSend,
    excluded,
    promptChars: promptStr.length,
    totalChars: promptStr.length + itemChars,
  };
}

async function readOutboundLines(filePath) {
  try {
    const raw = await fs.readFile(filePath, 'utf8');
    return raw
      .replace(/\r\n/g, '\n')
      .split('\n')
      .filter((l) => l.trim().length > 0);
  } catch (err) {
    if (err && err.code === 'ENOENT') return [];
    throw err;
  }
}

/**
 * Record an outbound transmission in <archive>/privacy/outbound.jsonl.
 */
export async function recordOutbound(
  archiveDir,
  {
    agent,
    purpose = 'conversation',
    threadId = null,
    place = '',
    items = [],
    excluded = [],
    promptChars = 0,
  } = {}
) {
  return enqueuePrivacy(archiveDir, async () => {
    const filePath = safeResolve(archiveDir, ...OUTBOUND_REL);
    const lines = await readOutboundLines(filePath);
    let maxNum = 0;
    for (const line of lines) {
      try {
        const obj = JSON.parse(line);
        const m = typeof obj?.id === 'string' ? /^out-(\d+)$/.exec(obj.id) : null;
        if (m) {
          const n = Number(m[1]);
          if (n > maxNum) maxNum = n;
        }
      } catch {}
    }

    const id = `out-${String(maxNum + 1).padStart(4, '0')}`;
    const cleanItems = (Array.isArray(items) ? items : []).map((it) => {
      const text = typeof it.text === 'string' ? it.text : (typeof it.excerpt === 'string' ? it.excerpt : '');
      const chars = typeof it.chars === 'number' && Number.isFinite(it.chars) ? it.chars : text.length;
      return {
        ref: it.ref || null,
        ...(it.workId ? { workId: it.workId } : {}),
        kind: it.kind || inferKindFromRef(it.ref || ''),
        title: typeof it.title === 'string' ? it.title : (it.ref || ''),
        excerpt: clipExcerpt(text),
        chars,
      };
    });

    const cleanExcluded = (Array.isArray(excluded) ? excluded : []).map((ex) => ({
      ref: ex.ref || null,
      matchedExclusion: ex.matchedExclusion || null,
      reason: typeof ex.reason === 'string' ? ex.reason : 'Marked never to be sent.',
    }));

    const itemChars = cleanItems.reduce((acc, x) => acc + x.chars, 0);
    const pChars = typeof promptChars === 'number' && Number.isFinite(promptChars) ? promptChars : 0;

    const record = {
      id,
      at: new Date().toISOString(),
      date: todayIso(),
      agent: String(agent || 'unknown'),
      purpose: String(purpose || 'conversation'),
      ...(threadId ? { threadId } : {}),
      place: String(place || ''),
      items: cleanItems,
      excluded: cleanExcluded,
      promptChars: pChars,
      totalChars: pChars + itemChars,
    };

    await ensureDir(path.dirname(filePath));
    lines.push(JSON.stringify(record));
    await atomicWriteFile(filePath, lines.join('\n') + '\n', 'utf8');
    return record;
  });
}

/**
 * List outbound transmission records, newest first.
 */
export async function listOutbound(archiveDir, { agent = null, threadId = null, limit = 100 } = {}) {
  const filePath = safeResolve(archiveDir, ...OUTBOUND_REL);
  const lines = await readOutboundLines(filePath);
  const records = [];
  for (const line of lines) {
    try {
      const obj = JSON.parse(line);
      if (!obj || typeof obj !== 'object') continue;
      if (agent && obj.agent !== agent) continue;
      if (threadId && obj.threadId !== threadId) continue;
      records.push(obj);
    } catch {
      // Skip malformed line without breaking ledger inspection.
    }
  }
  records.reverse();
  const cap = Math.max(1, Math.min(1000, Number(limit) || 100));
  return records.slice(0, cap);
}
