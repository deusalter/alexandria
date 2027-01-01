import { withoutPlace } from '../notes/same-name.mjs';
import fs from 'node:fs/promises';
import { wordCount } from '../fs-atomic.mjs';
import path from 'node:path';
import { bare, plain } from '../bare.mjs';
import {
  ensureNoteIndexReady,
  notesRootDir,
  openNoteIndex,
  buildLookupFromDb,
  resolveLinkTarget,
} from '../notes/index-db.mjs';
import {
  listNotes,
  getNote,
  validateRelPath,
} from '../notes/store.mjs';
import { parseMarkdown } from '../notes/markdown.mjs';
import { drawnWords, withOwnWords, wordsOnly } from '../../ui/js/mind/drawing-read.js';
import { given } from '../../ui/desk/withheld.js';
import {
  readPrivacyDoc,
  evaluateAgentAccess,
} from '../notes/privacy.mjs';
import { filesOf } from '../notes/moved-outside.mjs';
import { isSyncTempFile } from '../sync/names.mjs';
import { CJK_RE, askedFor, rowsAsSeen } from '../search.mjs';
import { humanPrivacyLabel, matchExclusion } from './privacy.mjs';
import { closedNames, hiddenLink, mayName, namesClosed, withoutNames } from './closed-names.mjs';

export const TEXT_NOTE_KINDS = new Set(['markdown', 'text', 'table', 'canvas']);

async function hasNotesRoot(archiveDir) {
  try {
    const st = await fs.stat(notesRootDir(archiveDir));
    return st.isDirectory();
  } catch {
    return false;
  }
}

/**
 * Parse a `note:<relPath>` ref (stripping any optional `#heading` or `^block` anchor suffix)
 * and validate the relative path inside `memory/notes/`.
 */
export function parseLinkedNoteRef(rawRef) {
  if (typeof rawRef !== 'string') return null;
  const trimmed = rawRef.trim();
  if (!trimmed.startsWith('note:')) return null;
  let rel = trimmed.slice('note:'.length).replace(/\\/g, '/').replace(/^\/+|\/+$/g, '');
  rel = withoutPlace(rel);
  if (!rel) return null;
  try {
    const clean = validateRelPath(rel);
    return { ref: `note:${clean}`, relPath: clean };
  } catch {
    return null;
  }
}

function checkNoteExcluded(exclusions, privacyDoc, archiveMap, relPath, { isFolder = false } = {}) {
  const ref = isFolder
    ? (relPath ? `note-folder:${relPath}` : 'note-folder:.')
    : `note:${relPath}`;
  const kind = isFolder ? 'note-folder' : 'linked-note';
  const exHit = matchExclusion(exclusions, ref, { kind }, archiveMap);
  if (exHit) return exHit;
  if (privacyDoc) {
    const evalRes = evaluateAgentAccess(privacyDoc, relPath, { isFolder });
    if (!evalRes.allowed) {
      const label = humanPrivacyLabel(relPath ? (isFolder ? `note-folder:${relPath}` : `note:${relPath}`) : 'note-folder:.');
      const ruleLabel = humanPrivacyLabel(evalRes.matchedRule || ref);
      return {
        ref: evalRes.matchedRule || ref,
        kind,
        label: label || 'Notes root',
        reason: `Marked never to be sent (${ruleLabel || label}).`,
      };
    }
  }
  return null;
}

/**
 * Which notes may be asked about at all: the same decision `readAllowedLinkedNote` makes before it reads.
 * Ask it before anything is counted or cut to "the first N", so that what is kept back has no place there.
 */
export async function notesThatMayBeAsked(archiveDir, exclusions, archiveMap) {
  const privacyDoc = await readPrivacyDoc(archiveDir);
  return (relPath) => !isSyncTempFile(path.posix.basename(relPath)) && !checkNoteExcluded(exclusions, privacyDoc, archiveMap, relPath);
}

/** What was left out for this book, written down as kept back. */
const leftOutRecord = (ref, hit) => ({ ref, matchedExclusion: hit.ref || ref, reason: `${hit.label || ref} is left out for this book.` });

function isLinkTargetExcluded(exclusions, privacyDoc, archiveMap, link, sourcePath = '') {
  if (!link || typeof link !== 'object') return false;
  if (link.resolvedPath) {
    if (checkNoteExcluded(exclusions, privacyDoc, archiveMap, link.resolvedPath, { isFolder: false })) {
      return true;
    }
  }
  if (Array.isArray(link.candidates)) {
    for (const cand of link.candidates) {
      if (cand && checkNoteExcluded(exclusions, privacyDoc, archiveMap, cand, { isFolder: false })) {
        return true;
      }
    }
  }
  const rawTarget = typeof link.target === 'string' ? link.target.replace(/\\/g, '/').trim() : '';
  if (rawTarget && !/^[a-z]+:/i.test(rawTarget)) {
    let candidate = rawTarget.replace(/^\/+/, '').replace(/^\.\//, '');
    if (rawTarget.startsWith('../') || rawTarget.startsWith('./')) {
      const srcFolder = sourcePath && path.posix.dirname(sourcePath) !== '.' ? path.posix.dirname(sourcePath) : '';
      const joined = path.posix.normalize(srcFolder ? `${srcFolder}/${rawTarget}` : rawTarget);
      if (!joined.startsWith('..')) candidate = joined.replace(/^\/+/, '');
    }
    if (candidate && !candidate.startsWith('..')) {
      try {
        const valid = validateRelPath(candidate);
        // A name alone says no folder. When it leads to an open note, a rule for all does not make a private one of it.
        const known = Boolean(link.resolvedPath) && !valid.includes('/');
        const shut = (isFolder) => {
          const hit = checkNoteExcluded(exclusions, privacyDoc, archiveMap, valid, { isFolder });
          return hit && !(known && (hit.ref.startsWith('all:') || hit.ref === 'note-folder:.'));
        };
        if (shut(false) || shut(true)) return true;
      } catch {}
    }
  }
  return false;
}

function scrubExcludedLinksInText(text, links, exclusions, privacyDoc, archiveMap, sourcePath = '') {
  if (typeof text !== 'string' || !text || !Array.isArray(links) || links.length === 0) {
    return text;
  }
  const toRedact = [];
  for (const l of links) {
    if (l && typeof l.raw === 'string' && l.raw && isLinkTargetExcluded(exclusions, privacyDoc, archiveMap, l, sourcePath)) {
      toRedact.push(l.raw);
    }
  }
  if (toRedact.length === 0) return text;
  // Longest raw tokens first so embeds `![[...]]` are replaced before inner `[[...]]`.
  toRedact.sort((a, b) => b.length - a.length);
  let out = text;
  for (const raw of toRedact) {
    out = out.split(raw).join(hiddenLink(raw));
  }
  return out;
}

async function scrubLinksInText(
  archiveDir,
  rawText,
  sourcePath,
  allOutgoing,
  exclusions,
  privacyDoc,
  archiveMap,
  lookupCtx = null
) {
  const str = String(rawText || '');
  if (!str || !str.includes('[')) return str;
  let out = scrubExcludedLinksInText(str, allOutgoing, exclusions, privacyDoc, archiveMap, sourcePath);
  if (!out.includes('[')) return out;
  try {
    let lookup = lookupCtx?.lookup || null;
    if (!lookup) {
      const db = await openNoteIndex(archiveDir);
      lookup = buildLookupFromDb(db);
      if (lookupCtx) lookupCtx.lookup = lookup;
    }
    // First handle any multi-line wiki-links or Markdown links (e.g. folded YAML `title: >`).
    if (/[\r\n]/.test(out)) {
      if (out.includes('[[')) {
        out = out.replace(/!?\[\[[^\[\]]*[\r\n][^\[\]]*\]\]/g, (rawMatch) => {
          const singleLine = rawMatch
            .replace(/\/\r?\n[ \t]*/g, '/')
            .replace(/\r?\n[ \t]*/g, ' ');
          const parsedOne = parseMarkdown(singleLine);
          for (const l of parsedOne.links || []) {
            const resolved = resolveLinkTarget(lookup, l, sourcePath || '');
            const enriched = { ...l, resolvedPath: resolved.resolvedPath, candidates: resolved.candidates };
            if (isLinkTargetExcluded(exclusions, privacyDoc, archiveMap, enriched, sourcePath)) {
              return hiddenLink(rawMatch);
            }
          }
          return rawMatch;
        });
      }
      if (out.includes('](')) {
        out = out.replace(/!?\[[^\[\]]*[\r\n][^\[\]]*\]\([^)\r\n]+\)/g, (rawMatch) => {
          const singleLine = rawMatch.replace(/\r?\n[ \t]*/g, ' ');
          const parsedOne = parseMarkdown(singleLine);
          for (const l of parsedOne.links || []) {
            const resolved = resolveLinkTarget(lookup, l, sourcePath || '');
            const enriched = { ...l, resolvedPath: resolved.resolvedPath, candidates: resolved.candidates };
            if (isLinkTargetExcluded(exclusions, privacyDoc, archiveMap, enriched, sourcePath)) {
              return hiddenLink(rawMatch);
            }
          }
          return rawMatch;
        });
      }
    }
    const parsed = parseMarkdown(out);
    if (parsed.links && parsed.links.length > 0) {
      const resolvedLinks = parsed.links.map((l) => {
        const resolved = resolveLinkTarget(lookup, l, sourcePath || '');
        return {
          ...l,
          resolvedPath: resolved.resolvedPath,
          candidates: resolved.candidates,
        };
      });
      out = scrubExcludedLinksInText(out, resolvedLinks, exclusions, privacyDoc, archiveMap, sourcePath);
    }
  } catch {
    // Keep already-scrubbed text
  }
  return out;
}

/** The folder a note lies in: '' for one that lies in none. */
const folderOf = (rel) => String(rel || '').split('/').slice(0, -1).join('/');

/** The closed names, worked out once for all the notes one answer reads. */
async function namesFor(archiveDir, sharedLookup) {
  if (sharedLookup.closed === undefined) sharedLookup.closed = await closedNames(archiveDir);
  return sharedLookup.closed;
}

/** The words on a canvas as an agent is given them: each card and label is a text of its own. */
function givenCanvas(content) {
  const own = (list, ...keys) => (Array.isArray(list) ? list.map((x) => (x && typeof x === 'object' ? { ...x, ...Object.fromEntries(keys.filter((k) => typeof x[k] === 'string').map((k) => [k, given(x[k])])) } : x)) : list);
  try {
    const all = JSON.parse(content.replace(/^\uFEFF/, ''));
    if (!all || typeof all !== 'object' || !Array.isArray(all.nodes)) return given(content);
    return JSON.stringify({ ...all, nodes: own(all.nodes, 'text', 'label'), ...(all.edges ? { edges: own(all.edges, 'label') } : {}) }, null, 2);
  } catch { return given(content); }
}

/** Whether a text may hold a note to yourself. */
const mayHide = (text) => text.includes('<!--') || text.includes('%%');

/**
 * A note as an agent is given it: its text, without your notes to yourself. What was read from the whole of it (its name, its tags,
 * what it leads to) is then read again from that. leads: what it still leads to, or null when nothing was taken out.
 */
function asGiven(loaded) {
  const { content, kind } = loaded;
  if (kind === 'canvas') return { ...loaded, content: givenCanvas(content), leads: null }; // its marks may be written as \u0025
  if (kind === 'table' || !mayHide(content)) return { ...loaded, leads: null };
  if (kind !== 'markdown') return { ...loaded, content: given(content), leads: null };
  const left = withOwnWords(content, given), words = given(drawnWords(left));
  if (left === content && words === drawnWords(content)) return { ...loaded, leads: null };
  const stem = path.posix.basename(loaded.name, path.posix.extname(loaded.name));
  const names = { fallbackTitle: stem || loaded.name, fileName: stem }, parsed = parseMarkdown(words, names);
  const leads = new Set(parseMarkdown(given(wordsOnly(left, { links: true })), names).links.map((l) => l.target));
  return { ...loaded, content: words, title: parsed.title, tags: parsed.tags, leads };
}

/** Whether another note leads here in what an agent is given of it, and not only in a note to yourself. */
async function leadsOpenly(archiveDir, bodyOf, { sourcePath, raw }, read) {
  if (!read.has(sourcePath)) {
    const body = bodyOf.get(sourcePath)?.body || '';
    read.set(sourcePath, { open: mayHide(body) ? given(body) : null, drawing: body.includes('excalidraw-plugin') }); // of a drawing the index has the words only
  }
  const its = read.get(sourcePath);
  if (its.open === null && !its.drawing) return true;
  // A link that says itself where it leads stands in the text or it does not. For one that says it elsewhere the note is read, once.
  if (!its.drawing && /\[\[|\]\(/.test(raw || '')) return its.open.includes(raw);
  try {
    its.source ||= await getNote(archiveDir, sourcePath).then((source) => ({ links: source.outgoingLinks, leads: asGiven(source).leads }));
    return !its.source.leads || its.source.links.some((l) => l.raw === raw && its.source.leads.has(l.target));
  } catch { return false; }
}

async function scrubCanvasContent(
  archiveDir,
  rawContent,
  sourcePath,
  exclusions,
  privacyDoc,
  archiveMap,
  lookupCtx = null
) {
  const sharedLookup = lookupCtx || { lookup: null };
  const names = await namesFor(archiveDir, sharedLookup), folder = folderOf(sourcePath);
  /** A text of its own, as it may leave: by name first, for what a definition in it says. */
  const sent = (text) => scrubLinksInText(archiveDir, withoutNames(names, text, { whole: true, folder }), sourcePath, [], exclusions, privacyDoc, archiveMap, sharedLookup);
  const hasBom = rawContent.startsWith('\uFEFF');
  const clean = hasBom ? rawContent.slice(1) : rawContent;
  let parsed;
  try {
    parsed = JSON.parse(clean);
  } catch {
    return sent(rawContent);
  }
  if (!parsed || typeof parsed !== 'object' || !Array.isArray(parsed.nodes)) {
    return sent(rawContent);
  }

  // A canvas names a file from the root of its vault, which may lie deeper here, or by its name alone.
  const closed = (file) => {
    if (!names) return false;
    // A page that is there, counted from here or from any folder above, decides it. Only then the name alone does.
    const from = String(sourcePath || '').split('/').slice(0, -1);
    const there = from.concat('').map((_, i) => names.page([...from.slice(0, from.length - i), file].join('/')));
    if (there.includes('closed')) return true;
    return !there.includes('open') && namesClosed(names, file, folder);
  };


  const droppedIds = new Set();
  const safeNodes = [];
  for (const node of parsed.nodes) {
    if (!node || typeof node !== 'object') {
      safeNodes.push(node);
      continue;
    }
    if (node.type === 'file' && typeof node.file === 'string') {
      const normFile = node.file.replace(/\\/g, '/').replace(/^\/+|\/+$/g, '').trim();
      let isEx = closed(normFile);
      if (normFile && !isEx) {
        try {
          const valid = validateRelPath(normFile);
          if (
            checkNoteExcluded(exclusions, privacyDoc, archiveMap, valid, { isFolder: false }) ||
            checkNoteExcluded(exclusions, privacyDoc, archiveMap, valid, { isFolder: true })
          ) {
            isEx = true;
          }
        } catch {
          isEx = true;
        }
      }
      if (isEx) {
        if (typeof node.id === 'string') droppedIds.add(node.id);
        continue;
      }
      safeNodes.push(node);
      continue;
    }
    let nextNode = node;
    if (typeof node.background === 'string' && closed(node.background)) {
      const { background: _hidden, ...rest } = node;
      nextNode = rest;
    }
    if (typeof node.url === 'string' && names && namesClosed(names, node.url, folder)) nextNode = { ...nextNode, url: '…' };
    if (node.type === 'text' && typeof node.text === 'string') nextNode = { ...nextNode, text: await sent(node.text) };
    if (typeof nextNode.label === 'string') nextNode = { ...nextNode, label: await sent(nextNode.label) };
    safeNodes.push(nextNode);
  }

  const next = { ...parsed, nodes: safeNodes };
  if (Array.isArray(parsed.edges)) {
    const safeEdges = [];
    for (const edge of parsed.edges) {
      if (edge && (droppedIds.has(edge.fromNode) || droppedIds.has(edge.toNode))) continue;
      safeEdges.push(edge && typeof edge.label === 'string' ? { ...edge, label: await sent(edge.label) } : edge);
    }
    next.edges = safeEdges;
  }

  return JSON.stringify(next, null, 2);
}

/**
 * List non-excluded text-readable linked notes under `memory/notes/**`.
 * Never leaks excluded folder names, titles, counts, or metadata.
 */
export async function listAllowedLinkedNotes(
  archiveDir,
  exclusions,
  archiveMap,
  { folder = '', limit = 500, textOnly = true, leftOut = null } = {}
) {
  if (!(await hasNotesRoot(archiveDir))) {
    return { notes: [], excluded: [] };
  }

  let folderNorm = '';
  if (typeof folder === 'string' && folder.trim()) {
    try {
      folderNorm = validateRelPath(folder.trim(), { allowEmpty: true });
    } catch {
      return { notes: [], excluded: [] };
    }
  }

  const privacyDoc = await readPrivacyDoc(archiveDir);
  if (folderNorm) {
    const folderEx = checkNoteExcluded(exclusions, privacyDoc, archiveMap, folderNorm, { isFolder: true });
    if (folderEx) {
      return {
        notes: [],
        excluded: [{
          ref: `note-folder:${folderNorm}`,
          matchedExclusion: folderEx.ref,
          reason: folderEx.reason || `Marked never to be sent (${folderEx.label || folderEx.ref}).`,
        }],
      };
    }
  }

  const files = await filesOf(archiveDir).catch(() => null);
  if (!files) return { notes: [], excluded: [] };
  const res = await listNotes(archiveDir, {
    folder: folderNorm,
    recursive: true,
    limit: 5000,
  });

  // The index may still have a note under the name it had a moment ago, and the rule for it has gone along to the new one.
  const there = new Set(files.names);
  const allowed = [];
  const excluded = [];
  const cap = Math.max(1, Math.min(5000, Number(limit) || 500));
  const lookupCtx = { lookup: null };
  const { db } = await ensureNoteIndexReady(archiveDir);
  const hides = db.prepare(`SELECT 1 FROM notes_fts WHERE rowid = (SELECT fts_rowid FROM fts_map WHERE path = ?)
    AND (instr(body, '<!--') OR instr(body, '%%') OR instr(body, 'excalidraw-plugin'))`);

  for (const n of res.notes || []) {
    if (textOnly && !TEXT_NOTE_KINDS.has(n.kind)) continue;
    if (!there.has(n.path)) continue;
    const exHit = checkNoteExcluded(exclusions, privacyDoc, archiveMap, n.path, { isFolder: false });
    if (exHit || n.allowAgents === false) {
      excluded.push({
        ref: `note:${n.path}`,
        matchedExclusion: exHit?.ref || `note:${n.path}`,
        reason: exHit?.reason || 'Marked never to be sent.',
      });
      continue;
    }
    // What is left out takes no place among the first `limit`.
    const out = leftOut?.(`note:${n.path}`);
    if (out) {
      excluded.push(leftOutRecord(`note:${n.path}`, out));
      continue;
    }
    if (allowed.length < cap) {
      let safeTitle = n.title || n.name;
      let safeOpening = n.opening || '';
      let safeTags = Array.isArray(n.tags) ? n.tags : [];
      let words = n.words || 0;
      const hidden = n.kind !== 'table' && Boolean(hides.get(n.path));
      // The index cuts an opening short, also in the middle of a name.
      if (mayName(safeTitle) || mayName(safeOpening) || safeTags.some((tag) => mayName(String(tag))) || n.kind === 'canvas' || hidden) {
        const full = await readAllowedLinkedNote(archiveDir, n.path, exclusions, archiveMap, { lookupCtx });
        if (full.excluded) continue;
        if (full.note) {
          safeTitle = full.note.title;
          safeOpening = full.note.opening;
          safeTags = full.note.tags;
          if (hidden) words = wordCount(full.note.content);
        }
      }
      allowed.push({
        id: `note:${n.path}`,
        ref: `note:${n.path}`,
        path: n.path,
        folder: n.folder || '',
        name: n.name,
        kind: n.kind,
        title: safeTitle,
        opening: safeOpening,
        words,
        updated: n.updated || null,
        tags: safeTags,
      });
    }
  }

  return { notes: allowed, excluded };
}

/**
 * Read a single linked note (`note:<relPath>` or `<relPath>`), enforcing exclusions
 * BEFORE and AFTER canonical on-disk path resolution, and scrubbing any outgoing links
 * or backlinks that point to excluded notes or excluded folders.
 */
export async function readAllowedLinkedNote(archiveDir, rawRefOrPath, exclusions, archiveMap, { lookupCtx = null } = {}) {
  if (!(await hasNotesRoot(archiveDir))) {
    return { notFound: true, excluded: null, note: null };
  }

  let relPath;
  if (typeof rawRefOrPath === 'string' && rawRefOrPath.trim().startsWith('note:')) {
    const parsed = parseLinkedNoteRef(rawRefOrPath);
    if (!parsed) return { notFound: true, excluded: null, note: null };
    relPath = parsed.relPath;
  } else {
    try {
      relPath = validateRelPath(String(rawRefOrPath || ''));
    } catch {
      return { notFound: true, excluded: null, note: null };
    }
  }

  // What another program has on its way is no note yet, and nobody knows whose words it holds.
  if (isSyncTempFile(path.posix.basename(relPath))) return { notFound: true, excluded: null, note: null };

  const privacyDoc = await readPrivacyDoc(archiveDir);
  const preEx = checkNoteExcluded(exclusions, privacyDoc, archiveMap, relPath, { isFolder: false });
  if (preEx) {
    return { notFound: false, excluded: preEx, note: null };
  }

  let loaded;
  try {
    loaded = await getNote(archiveDir, relPath);
  } catch (err) {
    if (err && (err.statusCode === 404 || err.code === 'ENOENT')) {
      return { notFound: true, excluded: null, note: null };
    }
    if (err && err.statusCode === 403) {
      return {
        notFound: false,
        excluded: { ref: `note:${relPath}`, reason: err.message || 'Not allowed.' },
        note: null,
      };
    }
    throw err;
  }

  // Re-check against canonical on-disk path so casing differences can never bypass exclusions.
  const postEx = checkNoteExcluded(exclusions, privacyDoc, archiveMap, loaded.path, { isFolder: false });
  if (postEx || loaded.allowAgents === false) {
    return {
      notFound: false,
      excluded: postEx || { ref: `note:${loaded.path}`, reason: 'Marked never to be sent.' },
      note: null,
    };
  }

  if (!TEXT_NOTE_KINDS.has(loaded.kind) || typeof loaded.content !== 'string') {
    return { notFound: false, excluded: null, unreadable: true, note: null };
  }

  loaded = asGiven(loaded);
  if (loaded.kind === 'markdown' && !loaded.leads) loaded = { ...loaded, content: drawnWords(loaded.content) }; // of a drawing its words, and not its lines

  // Scrub outgoing links, backlinks, and inline links pointing to any excluded note or folder.
  const allOutgoing = (Array.isArray(loaded.outgoingLinks) ? loaded.outgoingLinks : []).filter((l) => !loaded.leads || !l || loaded.leads.has(l.target));
  const safeOutgoing = allOutgoing
    .filter((l) => l && l.resolvedPath && !isLinkTargetExcluded(exclusions, privacyDoc, archiveMap, l))
    .map((l) => ({
      ref: `note:${l.resolvedPath}`,
      target: l.resolvedPath,
      ...(l.alias && given(l.alias) ? { alias: given(l.alias) } : {}),
    }));

  const openBacklinks = [], read = new Map(), bodyOf = (await openNoteIndex(archiveDir)).prepare('SELECT coalesce(said, body) AS body FROM notes_fts WHERE rowid = (SELECT fts_rowid FROM fts_map WHERE path = ?)');
  for (const bl of Array.isArray(loaded.backlinks) ? loaded.backlinks : []) {
    if (!bl?.sourcePath || checkNoteExcluded(exclusions, privacyDoc, archiveMap, bl.sourcePath, { isFolder: false })) continue;
    if (await leadsOpenly(archiveDir, bodyOf, bl, read)) openBacklinks.push(bl);
  }
  const safeBacklinks = openBacklinks
    .map((bl) => ({
      ref: `note:${bl.sourcePath}`,
      sourcePath: bl.sourcePath,
      title: given(bl.sourceTitle) || bl.sourcePath,
    }));

  const sharedLookup = lookupCtx || { lookup: null };
  // By name first: a definition says there what its label is called, and where it is used.
  const names = await namesFor(archiveDir, sharedLookup), folder = folderOf(loaded.path);
  let safeContent;
  if (loaded.kind === 'canvas') {
    safeContent = await scrubCanvasContent(
      archiveDir,
      loaded.content,
      loaded.path,
      exclusions,
      privacyDoc,
      archiveMap,
      sharedLookup
    );
  } else if (loaded.kind === 'markdown') {
    safeContent = scrubExcludedLinksInText(withoutNames(names, loaded.content, { whole: true, folder }), allOutgoing, exclusions, privacyDoc, archiveMap, loaded.path);
    // Also scrub any wrapped multi-line wiki/Markdown links in the body (parseMarkdown only matches single-line links).
    if (safeContent.includes('](') && /[\r\n]/.test(safeContent)) {
      safeContent = await scrubLinksInText(
        archiveDir,
        safeContent,
        loaded.path,
        allOutgoing,
        exclusions,
        privacyDoc,
        archiveMap,
        sharedLookup
      );
    }
    // Also scrub any wiki or Markdown links inside YAML front matter (strip leading `---` so parseMarkdown scans it).
    const fmMatch = /^(\uFEFF?---[ \t]*\r?\n)([\s\S]*?)(\r?\n---[ \t]*(?:\r?\n|$))/.exec(safeContent);
    if (fmMatch && fmMatch[2].includes('[')) {
      const inner = fmMatch[2];
      const scrubbedInner = await scrubLinksInText(
        archiveDir,
        inner,
        loaded.path,
        allOutgoing,
        exclusions,
        privacyDoc,
        archiveMap,
        sharedLookup
      );
      safeContent = fmMatch[1] + scrubbedInner + fmMatch[3] + safeContent.slice(fmMatch[0].length);
    }
  } else {
    // `.txt`, `.csv`, `.tsv`
    safeContent = await scrubLinksInText(
      archiveDir,
      withoutNames(names, loaded.content, { whole: true, folder }),
      loaded.path,
      allOutgoing,
      exclusions,
      privacyDoc,
      archiveMap,
      sharedLookup
    );
  }

  // The gate hides what is left of a closed name when the answer leaves. Hidden here already, a search does not find it.
  safeContent = withoutNames(names, safeContent, { whole: true, folder });

  // Derive opening AFTER scrubbing links from the full content so a link cut off at 140 chars can never leak.
  const safeOpening = loaded.kind === 'markdown'
    ? (parseMarkdown(safeContent).opening || '')
    : safeContent.replace(/\s+/g, ' ').trim().slice(0, 140);
  const safeTags = (Array.isArray(loaded.tags) ? loaded.tags : []).map((tag) => withoutNames(names, tag, { beside: loaded.content, whole: true, folder }));
  const safeTitle = given(withoutNames(names, await scrubLinksInText(
    archiveDir,
    withoutNames(names, loaded.title || loaded.name, { beside: loaded.content, whole: true, folder }),
    loaded.path,
    allOutgoing,
    exclusions,
    privacyDoc,
    archiveMap,
    sharedLookup
  ), { whole: true })) || loaded.name;

  const displayTitle = loaded.folder
    ? `${loaded.folder} · ${safeTitle}`
    : safeTitle;

  return {
    notFound: false,
    excluded: null,
    note: {
      id: `note:${loaded.path}`,
      ref: `note:${loaded.path}`,
      path: loaded.path,
      rev: loaded.rev,
      folder: loaded.folder || '',
      name: loaded.name,
      kind: loaded.kind,
      title: safeTitle,
      displayTitle,
      opening: safeOpening,
      updated: loaded.updated || null,
      tags: safeTags,
      content: safeContent,
      outgoingLinks: safeOutgoing,
      backlinks: safeBacklinks,
    },
  };
}

/** How many pages one search reads. */
const NOTES_READ = 80;

/** The words as the index is asked for them: a short word stands for itself, a longer one also for what
 *  begins with it, and so does one in a script without spaces. */
function buildOrFtsExpr(words) {
  const unique = new Map();
  for (const { word, prefix } of words) {
    for (const t of bare(word).normalize('NFKC').toLowerCase().match(/[\p{L}\p{N}][\p{L}\p{N}\p{M}]*/gu) || []) {
      if (t.length >= 2 && unique.size < 12) unique.set(t, prefix || CJK_RE.test(t));
    }
  }
  return [...unique].map(([t, begins]) => `"${t}"${begins ? '*' : ''}`).join(' OR ');
}

/**
 * Search non-excluded linked notes under `memory/notes/**` using the SQLite notes index
 * and exact scoring on allowed files only. Excluded notes are never read or exposed
 * (neither titles, folder names, counts, links, nor snippets).
 */
export async function searchAllowedLinkedNotes(
  archiveDir,
  rawQuery,
  exclusions,
  archiveMap,
  { words = null, closed = undefined, scoreText, makeSnippet, limit = 25, leftOut = null } = {}
) {
  if (!(await hasNotesRoot(archiveDir))) {
    return { hits: [], excluded: [] };
  }
  const query = String(rawQuery || '').trim();
  if (!query) return { hits: [], excluded: [] };

  const [{ db }, privacyDoc] = await Promise.all([
    ensureNoteIndexReady(archiveDir),
    readPrivacyDoc(archiveDir),
  ]);

  const excludedRecords = [];
  const excludedSeen = new Set();
  const lookupCtx = { lookup: null, closed }; // closed: what `closedNames` answered, when the caller has asked already
  const notes = new Map(); // a page is read once: what of it leaves, or null

  /** Whether you closed it, or left it out. What is kept back takes no place from the others. */
  const isPrivate = (relPath) => {
    const out = leftOut?.(`note:${relPath}`);
    if (out) {
      if (!excludedSeen.has(relPath)) excludedRecords.push(leftOutRecord(`note:${relPath}`, out));
      excludedSeen.add(relPath);
      return true;
    }
    const exHit = checkNoteExcluded(exclusions, privacyDoc, archiveMap, relPath, { isFolder: false });
    if (exHit && !excludedSeen.has(relPath)) {
      excludedSeen.add(relPath);
      excludedRecords.push({
        ref: `note:${relPath}`,
        matchedExclusion: exHit.ref,
        reason: exHit.reason || `Marked never to be sent (${exHit.label || exHit.ref}).`,
      });
    }
    return Boolean(exHit);
  };
  const readOnce = async (relPath) => {
    if (!notes.has(relPath)) notes.set(relPath, await readAllowedLinkedNote(archiveDir, relPath, exclusions, archiveMap, { lookupCtx }));
    return notes.get(relPath);
  };
  const searched = (n) => `${n.folder} ${n.title} ${(n.tags || []).join(' ')} ${n.content}`;

  // 1. The index, by title, tags and words
  const inIndex = db.prepare('SELECT title, tags, body FROM notes_fts WHERE rowid = (SELECT fts_rowid FROM fts_map WHERE path = ?)');
  const ranked = db.prepare(`
    SELECT notes_fts.path AS path, f.kind AS kind
    FROM notes_fts
    JOIN files f ON f.path = notes_fts.path
    WHERE notes_fts MATCH ?
    ORDER BY rank, notes_fts.path
    LIMIT ? OFFSET ?
  `);
  const asked = words || askedFor(query).words;
  const candidatePaths = new Set(await rowsAsSeen(asked, {
    most: NOTES_READ,
    * rowsFor(some) {
      const ftsExpr = buildOrFtsExpr(some);
      for (let at = 0, n = 250; ftsExpr; at += n, n *= 4) {
        let rows;
        try { rows = ranked.all(ftsExpr, n, at); } catch { return; } // not a question the index understands
        for (const r of rows) if (TEXT_NOTE_KINDS.has(r.kind)) yield r.path;
        if (rows.length < n) return;
      }
    },
    async read(relPath) {
      if (isPrivate(relPath)) return null;
      const { note } = await readOnce(relPath);
      const file = note && inIndex.get(relPath);
      return file ? { key: relPath, raw: `${file.title} ${file.tags} ${file.body}`, sent: searched(note) } : null;
    },
  }));

  // 2. Also match folder/path/title tokens via files table (e.g., querying folder name "garden" + "code word")
  const queryTokens = plain(query)
    .split(/\s+/)
    .filter((t) => t.length >= 2)
    .slice(0, 8);
  if (queryTokens.length > 0) {
    const fileRows = db.prepare(`
      SELECT path, folder, title, kind, tags_json
      FROM files
      WHERE kind IN ('markdown', 'text', 'table', 'canvas')
      ORDER BY path
    `).all();
    for (const r of fileRows) {
      if (candidatePaths.size >= NOTES_READ) break;
      const metaHay = plain(`${r.folder || ''} ${r.title || ''} ${r.path || ''} ${r.tags_json || ''}`);
      if (queryTokens.some((tok) => metaHay.includes(tok)) && !isPrivate(r.path)) candidatePaths.add(r.path);
    }
  }

  // Score what may leave of them.
  const hits = [];
  const normQuery = plain(query);
  const scoreTokens = normQuery.split(/\s+/).filter((t) => t.length >= 2);

  for (const relPath of candidatePaths) {
    const res = await readOnce(relPath);
    if (res.excluded) {
      if (!excludedSeen.has(relPath)) {
        excludedSeen.add(relPath);
        excludedRecords.push({
          ref: `note:${relPath}`,
          matchedExclusion: res.excluded.ref,
          reason: res.excluded.reason || 'Marked never to be sent.',
        });
      }
      continue;
    }
    if (!res.note) continue;
    const n = res.note;
    const haystack = searched(n);
    const score = typeof scoreText === 'function'
      ? scoreText(haystack, normQuery, scoreTokens)
      : (plain(haystack).includes(normQuery) ? 10 : 0);
    if (score <= 0) continue;

    const snippet = typeof makeSnippet === 'function'
      ? makeSnippet(n.content, normQuery)
      : n.content.slice(0, 260);

    hits.push({
      ref: n.ref,
      kind: 'linked-note',
      provenance: 'human',
      title: n.displayTitle,
      folder: n.folder,
      score: score + 1,
      snippet,
      fullText: n.content,
    });
  }

  hits.sort((a, b) => b.score - a.score || a.ref.localeCompare(b.ref));
  return {
    hits: hits.slice(0, Math.max(1, Math.min(50, Number(limit) || 25))),
    excluded: excludedRecords,
  };
}
