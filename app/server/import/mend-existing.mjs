// Repair stored chapters only, keeping the prior text in .trash/ and beside the source for Step back.
import fs from 'node:fs/promises';
import path from 'node:path';
import zlib from 'node:zlib';
import { promisify } from 'node:util';
import {
  atomicWriteFile,
  atomicWriteJson,
  copyToTrash,
  readJsonIfExists,
  safeResolve,
} from '../fs-atomic.mjs';
import { notifyArchiveChanged } from '../archive.mjs';
import { isOnlineOnly, isSyncedFolder } from '../check/files.mjs';
import { computeSourceHash, withWorkLock } from './common.mjs';
import { mendScanFaultsInBookAsync } from './mend-scan.mjs';
import { buildBookVocabularyAsync, mendBrokenWordsInBookAsync } from './mend-words.mjs';
import {
  buildChapterReplay,
  mapSpanByDiff,
  replayFurtherOnChapter,
  replayOffsetOnChapter,
  replaySpanOnChapter,
  reverseNoteOnChapter,
  reverseSpanByEdits,
} from './mend-places.mjs';
import {
  editJsonlLines,
  makeProposalPlacer,
  makeQuotationPlacer,
  makeWordPlacer,
  placeStoryEntries,
  proposalAlreadyMatchesNew,
  quotationAlreadyMatchesNew,
  undoProposalLines,
  undoStoryJson,
  undoWordsLines,
  wordAlreadyMatchesNew,
} from './mend-refs.mjs';
import { archiveQueueKey, enqueueWrite, getState, putState } from '../writes.mjs';
import { withArchiveLock } from '../memory/lock.mjs';
import { getExclusions, setExclusion } from '../memory/privacy.mjs';
import { ranges } from '../../ui/reader/annotation-ranges.js';

const gzipAsync = promisify(zlib.gzip);
const gunzipAsync = promisify(zlib.gunzip);

const BACKUP_FILE = 'as-it-was.json.gz';
const PLAN_FILE = '.mend-plan.json';
const LEGACY_JOURNAL_FILE = '.mend-journal.json';
const CLEAN_CACHE_REL = '.alexandria/mend-clean.json';
const CACHE_VERSION = 1;
const LOCK_CODES = new Set(['EBUSY', 'EPERM', 'EACCES', 'EAGAIN']);

// Per-archive cache of books already verified clean (keyed by meta + chapter stat stamp).
// Stored in .alexandria/mend-clean.json (deletable cache; never touches any user book file).
const cleanCaches = new Map();

async function loadCleanCache(base) {
  let entry = cleanCaches.get(base);
  if (entry?.loaded) return entry;
  if (!entry) {
    entry = { loaded: false, dirty: false, timer: null, books: Object.create(null) };
    cleanCaches.set(base, entry);
  }
  const data = await readJsonIfExists(safeResolve(base, CLEAN_CACHE_REL), null).catch(() => null);
  if (data && data.version === CACHE_VERSION && data.books && typeof data.books === 'object') {
    for (const [k, v] of Object.entries(data.books)) {
      if (typeof v === 'string' && !(k in entry.books)) entry.books[k] = v;
    }
  }
  entry.loaded = true;
  return entry;
}

async function flushCleanCache(base) {
  const entry = cleanCaches.get(base);
  if (!entry || !entry.dirty) return;
  if (entry.timer) { clearTimeout(entry.timer); entry.timer = null; }
  entry.dirty = false;
  const target = safeResolve(base, CLEAN_CACHE_REL);
  await fs.mkdir(path.dirname(target), { recursive: true }).catch(() => {});
  await atomicWriteJson(target, { version: CACHE_VERSION, books: entry.books }).catch(() => {});
}

function noteCleanBook(base, workId, stamp) {
  if (!stamp) return;
  let entry = cleanCaches.get(base);
  if (!entry) {
    entry = { loaded: true, dirty: false, timer: null, books: Object.create(null) };
    cleanCaches.set(base, entry);
  }
  if (entry.books[workId] === stamp) return;
  entry.books[workId] = stamp;
  entry.dirty = true;
  if (!entry.timer) {
    entry.timer = setTimeout(() => { entry.timer = null; void flushCleanCache(base); }, 1000);
    if (typeof entry.timer.unref === 'function') entry.timer.unref();
  }
}

function clearCleanBook(base, workId) {
  const entry = cleanCaches.get(base);
  if (!entry || !(workId in entry.books)) return;
  delete entry.books[workId];
  entry.dirty = true;
}

function dropCleanCache(base) {
  const entry = cleanCaches.get(base);
  if (!entry) return;
  if (entry.timer) { clearTimeout(entry.timer); entry.timer = null; }
  cleanCaches.delete(base);
}

const QUICK_LOOK_RE = /[\u00AC\u00AD\uFB00-\uFB06^]|[-\u2010\u2011][ \t]+|[ \t]{2,}|[ \t]+[,;?!:]|\b(?:tlie|tliat|witli|liis|liad|liave|tliis|tlien|tliere|wliich|wlien|wliere)\b/i;
const BARE_NUM_RE = /^\s*(?:[-—–[\]().]*\s*\d{1,4}\s*[-—–[\]().]*|(?:page|p\.)\s*\d{1,4})\s*$/i;
const KNOWN_BOOK_FILES = new Set(['meta.json', 'story.json', 'knows-left-out.json', BACKUP_FILE, PLAN_FILE, LEGACY_JOURNAL_FILE]);

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const yieldTurn = () => new Promise((r) => setImmediate(r));

/** Deterministic gzip bytes across platforms and clocks (zeroed mtime and neutral OS byte). */
async function deterministicGzip(buf) {
  const out = Buffer.from(await gzipAsync(buf, { level: 9 }));
  if (out.length >= 10) {
    out[4] = 0; out[5] = 0; out[6] = 0; out[7] = 0;
    out[9] = 255;
  }
  return out;
}

async function withLockRetry(fn, { attempts = 4, baseMs = 80 } = {}) {
  for (let i = 0; i < attempts; i++) {
    try {
      return await fn();
    } catch (err) {
      if (!err || !LOCK_CODES.has(err.code) || i === attempts - 1) {
        if (err && LOCK_CODES.has(err.code)) {
          const locked = new Error('File is locked by another program.');
          locked.code = 'MEND_LOCKED';
          throw locked;
        }
        throw err;
      }
      await sleep(baseMs * (i + 1));
    }
  }
}

export function ineligibleReason(meta, { force = false } = {}) {
  if (!meta || typeof meta !== 'object' || typeof meta.id !== 'string') return 'unreadable';
  if (meta.guide) return 'guide';
  if (!['epub', 'pdf', 'txt', 'text', 'html'].includes(meta.sourceFormat?.toLowerCase())) return 'format';

  const kind = String(meta.kind || '').toLowerCase();
  if (meta.edited || meta.editedAt || meta.written || meta.userEdited || kind === 'manuscript') return 'edited';
  if (['poetry', 'verse', 'play', 'drama', 'code'].includes(kind)) return kind;
  if (meta.scanMended) return 'already-mended';
  if (!force && meta.scanMendedDeclined) return 'declined';
  return null;
}

/** Fast pre-check over stored chapters so clean books do zero dictionary/reference work. */
export function chaptersNeedMendLook(chapters) {
  for (const ch of chapters) {
    if (!ch || ch.form === 'verse') continue;
    const blocks = ch.blocks || [];
    for (let i = 0; i < blocks.length; i++) {
      const b = blocks[i];
      if (!b || !b.text) continue;
      if (b.kind === 'verse' || b.kind === 'code' || b.kind === 'math' || b.kind === 'formula' || b.kind === 'table' || b.kind === 'image' || b.kind === 'break') continue;
      if (QUICK_LOOK_RE.test(b.text) || /[-\u2010]$/.test(b.text) || (b.text.length < 40 && BARE_NUM_RE.test(b.text))) return true;
      if (i > 0 && b.kind === 'p' && blocks[i - 1]?.kind === 'p' && blocks[i - 1].text?.length >= 30) {
        if (/(?:\p{L}|[,;]["”’]?)$/u.test(blocks[i - 1].text.trimEnd()) && /^\p{Ll}/u.test(b.text.trimStart())) return true;
      }
      if (b.text.length <= 72 && /\p{Lu}{3,}/u.test(b.text.replace(/\s+/g, '')) && b.text === b.text.toUpperCase()) return true;
    }
    for (const fn of ch.footnotes || []) {
      if ((fn.paragraphs || []).some((p) => QUICK_LOOK_RE.test(p))) return true;
    }
  }
  return false;
}

function escapeRe(s) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function collectBlockRefsInString(str, re, outSet) {
  if (!str || typeof str !== 'string') return;
  re.lastIndex = 0;
  let m;
  while ((m = re.exec(str)) !== null) outSet.add(m[0]);
}

async function readTextOrNull(file) {
  try {
    return await withLockRetry(() => fs.readFile(file, 'utf8'));
  } catch (err) {
    if (err && err.code === 'ENOENT') return null;
    throw err;
  }
}

async function listJsonFiles(dir, suffix = '.json') {
  try {
    const entries = await fs.readdir(dir, { withFileTypes: true });
    return entries.filter((e) => e.isFile() && e.name.endsWith(suffix)).map((e) => path.join(dir, e.name));
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
    return [];
  }
}

const STATE_KEYS_FOR = (workId) => [`place.${workId}`, `last.${workId}`, `bookmarks.${workId}`, 'last.reader', 'visiting'];

function mapStatePlaceEntry(entry, mapPoint) {
  if (typeof entry === 'string') {
    const mapped = mapPoint(entry, null);
    return mapped ? mapped.block : entry;
  }
  if (!entry || typeof entry !== 'object') return entry;
  let next = entry;
  if (typeof entry.block === 'string') {
    const mapped = mapPoint(entry.block, Number.isInteger(entry.at) ? entry.at : null);
    if (mapped && (mapped.block !== entry.block || (Number.isInteger(entry.at) && mapped.at !== entry.at))) {
      next = { ...next, block: mapped.block, ...(Number.isInteger(entry.at) ? { at: mapped.at } : {}) };
    }
  }
  if (entry.mid && typeof entry.mid === 'object' && typeof entry.mid.block === 'string') {
    const mappedMid = mapPoint(entry.mid.block, Number.isInteger(entry.mid.at) ? entry.mid.at : null);
    if (mappedMid && (mappedMid.block !== entry.mid.block || (Number.isInteger(entry.mid.at) && mappedMid.at !== entry.mid.at))) {
      next = {
        ...next,
        mid: { ...entry.mid, block: mappedMid.block, ...(Number.isInteger(entry.mid.at) ? { at: mappedMid.at } : {}) },
      };
    }
  }
  return next;
}

function updateStatePlaces(state, workId, mapPoint) {
  const next = {};
  for (const key of STATE_KEYS_FOR(workId)) {
    if (!(key in state)) continue;
    const value = state[key];
    const mapped = Array.isArray(value)
      ? value.map((item) => mapStatePlaceEntry(item, mapPoint))
      : mapStatePlaceEntry(value, mapPoint);
    if (JSON.stringify(mapped) !== JSON.stringify(value)) next[key] = mapped;
  }
  return Object.keys(next).length ? next : null;
}

/**
 * Single reference table across the entire archive for one book's block IDs.
 * Every known store is classified as either remappable (updated atomically and backed up for
 * "As it was") or read-only/external (refuses any cut-paragraph join or block removal that
 * would drop that block ID). Unknown JSON files inside the book folder also refuse joins.
 */
export async function scanArchiveBlockReferences(archiveDir, workId, textIds, meta) {
  const base = path.resolve(archiveDir);
  const textIdSet = new Set(textIds);
  const blockRe = new RegExp('(?:' + textIds.map(escapeRe).join('|') + '):[A-Za-z0-9_-]+', 'g');

  const refuseRemove = new Set();
  const refuseJoinTarget = new Set();
  const excludedBlocks = new Set();
  const allowedBlocks = new Set();
  const excludedContainers = new Set();

  const notesPath = safeResolve(base, 'notes', `${workId}.jsonl`);
  const notesRaw = await readTextOrNull(notesPath);
  const noteRecords = [];
  if (notesRaw) {
    const lines = notesRaw.split('\n');
    for (let li = 0; li < lines.length; li++) {
      const line = lines[li];
      if (!line.trim()) continue;
      const obj = JSON.parse(line);
      const target = String(obj.target || obj.block || '');
      if (!target || !textIdSet.has(target.split(':')[0])) throw conflict();
      if (typeof obj.to === 'string' && obj.to.split(':')[0] !== target.split(':')[0]) throw conflict();
      if (Array.isArray(obj.further)) {
        for (const p of obj.further) {
          if (typeof p?.block === 'string' && p.block.includes(':')) refuseRemove.add(p.block);
        }
      }
      if (target && target.includes(':')) {
        refuseRemove.add(target);
        if (typeof obj.to === 'string' && obj.to.includes(':')) refuseRemove.add(obj.to);
        noteRecords.push({ lineIdx: li, obj });
      }
    }
  }

  const state = (await withLockRetry(() => getState(base)))?.state || {};
  for (const [key, value] of Object.entries(state)) {
    const ids = new Set();
    collectBlockRefsInString(JSON.stringify(value), blockRe, ids);
    for (const id of ids) {
      refuseRemove.add(id);
      const probe = (blk) => (blk === id ? { block: '', at: 0 } : null);
      if (!updateStatePlaces({ [key]: value }, workId, probe)) refuseJoinTarget.add(id);
    }
  }

  const priv = await withLockRetry(() => getExclusions(base));
  for (const entry of priv.items || []) {
    const ref = String(entry?.ref || '');
    if (ref === workId || textIdSet.has(ref)) excludedContainers.add(ref);
    if (blockRe && blockRe.test(ref)) {
      blockRe.lastIndex = 0;
      excludedBlocks.add(ref);
      refuseRemove.add(ref);
    }
  }
  for (const entry of priv.allow || []) {
    const ref = String(entry?.ref || '');
    if (blockRe && blockRe.test(ref)) {
      blockRe.lastIndex = 0;
      allowedBlocks.add(ref);
      refuseRemove.add(ref);
    }
  }

  const bookDir = safeResolve(base, 'books', workId);
  const protectedChapters = new Set();

  // Remappable non-note stores: moved line-by-line (or per-record) within the same hashed plan.
  const wordsPath = safeResolve(base, 'memory', 'yours', 'words.jsonl');
  const wordsRaw = await readTextOrNull(wordsPath);
  const wordRecords = [];
  if (wordsRaw) {
    const lines = wordsRaw.split('\n');
    for (let li = 0; li < lines.length; li++) {
      const line = lines[li].replace(/\r$/, '');
      if (!line.trim()) continue;
      let obj;
      try { obj = JSON.parse(line); } catch { continue; }
      const target = String(obj?.target || obj?.block || '');
      if (target.includes(':') && textIdSet.has(target.split(':')[0])) {
        refuseRemove.add(target);
        wordRecords.push({ lineIdx: li, obj });
      }
    }
  }

  const proposalsPath = safeResolve(base, 'proposals', 'notes.jsonl');
  const proposalsRaw = await readTextOrNull(proposalsPath);
  const proposalRecords = [];
  if (proposalsRaw) {
    const lines = proposalsRaw.split('\n');
    for (let li = 0; li < lines.length; li++) {
      const line = lines[li].replace(/\r$/, '');
      if (!line.trim()) continue;
      let obj;
      try { obj = JSON.parse(line); } catch { continue; }
      const target = String(obj?.target || '');
      if (target.includes(':') && textIdSet.has(target.split(':')[0])) {
        refuseRemove.add(target);
        proposalRecords.push({ lineIdx: li, obj });
      }
    }
  }

  const quotationRecords = [];
  const quotFiles = await listJsonFiles(safeResolve(base, 'scholar', 'quotations'));
  for (const file of quotFiles) {
    const raw = await readTextOrNull(file);
    if (!raw) continue;
    const found = new Set();
    collectBlockRefsInString(raw, blockRe, found);
    if (!found.size) continue;
    let obj;
    try { obj = JSON.parse(raw); } catch {
      for (const id of found) protectedChapters.add(id.split(':')[0]);
      continue;
    }
    const chId = typeof obj?.blockId === 'string' && obj.blockId.includes(':') ? obj.blockId.split(':')[0] : obj?.textId;
    if (chId && textIdSet.has(chId)) {
      if (typeof obj.blockId === 'string' && obj.blockId.includes(':')) refuseRemove.add(obj.blockId);
      if (typeof obj.endBlockId === 'string' && obj.endBlockId.includes(':')) refuseRemove.add(obj.endBlockId);
      const relPath = path.relative(base, file).replaceAll('\\', '/');
      quotationRecords.push({ file, relPath, raw, obj });
    } else {
      for (const id of found) protectedChapters.add(id.split(':')[0]);
    }
  }

  const storyPath = path.join(bookDir, 'story.json');
  const storyRaw = await readTextOrNull(storyPath);
  let storyObj = null;
  if (storyRaw) {
    try {
      storyObj = JSON.parse(storyRaw);
      for (const entry of Array.isArray(storyObj?.entries) ? storyObj.entries : []) {
        const bid = entry?.horizon?.blockId;
        if (typeof bid === 'string' && bid.includes(':') && textIdSet.has(bid.split(':')[0])) {
          refuseRemove.add(bid);
        }
      }
    } catch {
      const found = new Set();
      collectBlockRefsInString(storyRaw, blockRe, found);
      for (const id of found) protectedChapters.add(id.split(':')[0]);
    }
  }

  if (meta?.moved && typeof meta.moved === 'object') {
    for (const v of Object.values(meta.moved)) {
      if (typeof v === 'string' && v.includes(':')) refuseRemove.add(v);
    }
  }

  const readOnlyFiles = [
    path.join(bookDir, 'knows-left-out.json'),
    ...await listJsonFiles(safeResolve(base, 'reading', 'sessions'), '.jsonl'),
  ];
  for (const dir of ['discoveries', 'summons', 'errands', 'mornings', 'cards']) {
    readOnlyFiles.push(...await listJsonFiles(safeResolve(base, dir)));
  }
  const agentsDir = safeResolve(base, 'memory', 'agents');
  const agentSubs = await fs.readdir(agentsDir, { withFileTypes: true }).catch(e => { if (e.code !== 'ENOENT') throw e; return []; });
  for (const sub of agentSubs) {
    if (!sub.isDirectory()) continue;
    readOnlyFiles.push(...(await listJsonFiles(path.join(agentsDir, sub.name), '.jsonl')));
  }
  // Any unknown JSON/JSONL file inside `books/<workId>/` also refuses joins on blocks it names.
  const bookEntries = await fs.readdir(bookDir, { withFileTypes: true });
  for (const ent of bookEntries) {
    if (ent.isFile() && /\.(?:json|jsonl)$/i.test(ent.name) && !KNOWN_BOOK_FILES.has(ent.name)) {
      readOnlyFiles.push(path.join(bookDir, ent.name));
    }
  }

  for (const file of readOnlyFiles) {
    const found = new Set();
    collectBlockRefsInString(await readTextOrNull(file), blockRe, found);
    for (const id of found) { refuseRemove.add(id); refuseJoinTarget.add(id); }
  }

  return { refuseRemove, refuseJoinTarget, excludedBlocks, allowedBlocks, excludedContainers,
    notesPath, notesRaw, noteRecords,
    wordsPath, wordsRaw, wordRecords,
    proposalsPath, proposalsRaw, proposalRecords,
    quotationRecords, storyPath, storyRaw, storyObj,
    state, protectedChapters };
}

function makeNotePlacer(opsByChapter, oldBlocksByChapter, newBlocksByChapter, unplaceableChapters = null) {
  return (obj) => {
    const target = String(obj.target || obj.block || '');
    const chId = target.split(':')[0];
    if (unplaceableChapters?.has(chId)) return { unchanged: true };
    const chOps = opsByChapter.get(chId);
    if (!chOps || !chOps.length) return { unchanged: true };
    if (/:fn\d+$/.test(target)) return { unchanged: true };
    const ctx = {
      oldBlocksById: oldBlocksByChapter.get(chId),
      newBlocksById: newBlocksByChapter.get(chId),
      ops: chOps,
    };
    if (!ctx.oldBlocksById || !ctx.newBlocksById) return { unchanged: true };
    // Paragraph-level note without quoted words: keep on its block, or follow the block if joined into an earlier paragraph.
    if (typeof obj.quote !== 'string' || !obj.quote.trim()) {
      const mapped = replayOffsetOnChapter(target, 0, ctx);
      if (!mapped) return null;
      if (mapped.block === target) return { unchanged: true };
      const nextObj = { ...obj };
      if (obj.target) nextObj.target = mapped.block;
      if (obj.block) nextObj.block = mapped.block;
      nextObj.was = obj.was || { textId: obj.textId || chId, target };
      return { obj: nextObj };
    }
    const placed = Array.isArray(obj.further) && obj.further.length
      ? replayFurtherOnChapter(obj, ctx)
      : replaySpanOnChapter(target, obj.start, obj.end, obj.quote, {
          ...ctx,
          toId: typeof obj.to === 'string' && obj.to.startsWith(`${chId}:`) ? obj.to : null,
          until: Number.isInteger(obj.until) ? obj.until : null,
        });
    if (!placed) return null;
    const nextObj = { ...obj };
    const prevPlace = obj.was || {
      textId: obj.textId || chId,
      target,
      start: obj.start,
      end: obj.end,
      ...(Array.isArray(obj.further) && obj.further.length ? { further: obj.further } : {}),
      ...(obj.quote !== placed.quote ? { quote: obj.quote } : {}),
    };
    if (obj.target) nextObj.target = placed.target;
    if (obj.block) nextObj.block = placed.target;
    nextObj.start = placed.start;
    nextObj.end = placed.end;
    nextObj.quote = placed.quote;
    if (placed.clearTo) { delete nextObj.to; delete nextObj.until; }
    else if (placed.to) { nextObj.to = placed.to; nextObj.until = placed.until; }
    if (placed.clearFurther) delete nextObj.further;
    else if (placed.further) nextObj.further = placed.further;
    const changed =
      nextObj.target !== obj.target ||
      nextObj.block !== obj.block ||
      nextObj.start !== obj.start ||
      nextObj.end !== obj.end ||
      nextObj.to !== obj.to ||
      nextObj.until !== obj.until ||
      JSON.stringify(nextObj.further || null) !== JSON.stringify(obj.further || null) ||
      nextObj.quote !== obj.quote;
    if (!changed) return { unchanged: true };
    nextObj.was = prevPlace;
    return { obj: nextObj };
  };
}

function noteAlreadyMatchesNew(obj, newBlocksByChapter) {
  const target = String(obj.target || obj.block || '');
  const chId = target.split(':')[0];
  const blocks = newBlocksByChapter.get(chId);
  if (!blocks) return true;
  if (Array.isArray(obj.further) && obj.further.length) {
    const parts = ranges(obj);
    return Boolean(parts && parts.every((p) => blocks.get(p.block)?.text?.slice(p.start, p.end) === p.quote));
  }
  const blk = blocks.get(target);
  return Boolean(blk && Number.isInteger(obj.start) && Number.isInteger(obj.end) && blk.text.slice(obj.start, obj.end) === obj.quote);
}

function makeOffsetMapper(opsByChapter, oldBlocksByChapter, newBlocksByChapter, unplaceableChapters = null) {
  return (blockId, at) => {
    if (typeof blockId !== 'string' || !blockId.includes(':')) return null;
    const chId = blockId.split(':')[0];
    if (unplaceableChapters?.has(chId)) return null;
    const chOps = opsByChapter.get(chId);
    if (!chOps || !chOps.length) return null;
    return replayOffsetOnChapter(blockId, at, {
      oldBlocksById: oldBlocksByChapter.get(chId),
      newBlocksById: newBlocksByChapter.get(chId),
      ops: chOps,
    });
  };
}

function applyMetaMerge(curMeta, metaChanges) {
  const nextMoved = { ...(curMeta.moved || {}) };
  for (const [k, v] of Object.entries(nextMoved)) {
    if (metaChanges.moved && metaChanges.moved[v]) nextMoved[k] = metaChanges.moved[v];
  }
  for (const [k, v] of Object.entries(metaChanges.moved || {})) nextMoved[k] = v;
  const nextToc = Array.isArray(curMeta.toc) ? structuredClone(curMeta.toc) : curMeta.toc;
  const syncToc = (nodes) => {
    if (!Array.isArray(nodes)) return;
    for (const n of nodes) {
      if (n?.textId && metaChanges.tocChars && n.textId in metaChanges.tocChars) n.chars = metaChanges.tocChars[n.textId];
      if (Array.isArray(n?.children)) syncToc(n.children);
    }
  };
  syncToc(nextToc);
  const out = {
    ...curMeta,
    ...(nextToc ? { toc: nextToc } : {}),
    ...(Object.keys(nextMoved).length ? { moved: nextMoved } : {}),
    scanMended: {
      count: metaChanges.count,
      ...(Number.isInteger(metaChanges.brokenWords) ? { brokenWords: metaChanges.brokenWords } : {}),
      version: metaChanges.version,
      planHash: metaChanges.planHash,
    },
  };
  delete out.scanMendedDeclined;
  return out;
}

/**
 * Finish a planned mend idempotently from any interrupted point.
 * Each file is checked by SHA-256 before writing: already-finished files are skipped, matching-before
 * files receive deterministic bytes after copying the old text/marks to `.trash/`, and concurrently
 * changed notes/state/meta files have their pointers recomputed from what is currently on disk.
 */
async function finishPlannedMend(base, workId, bookDir, plan, backup, { onBeforeStep = null } = {}) {
  const textDir = path.join(bookDir, 'text');
  const metaPath = path.join(bookDir, 'meta.json');
  const notesPath = safeResolve(base, 'notes', `${workId}.jsonl`);
  const planPath = path.join(bookDir, PLAN_FILE);

  const opsByChapter = new Map(Object.entries(plan.opsByChapter || {}));
  const textIdSet = new Set(opsByChapter.keys());
  const oldChaptersById = new Map();
  const newChaptersById = new Map();
  const oldBlocksByChapter = new Map();
  const newBlocksByChapter = new Map();
  for (const f of plan.files || []) {
    if (f.role !== 'chapter') continue;
    const oldRaw = backup.chaptersBefore?.[f.filename];
    if (oldRaw) {
      const ch = JSON.parse(oldRaw);
      oldChaptersById.set(ch.id, ch);
      oldBlocksByChapter.set(ch.id, new Map((ch.blocks || []).map((b) => [b.id, b])));
    }
    if (f.newRaw) {
      const ch = JSON.parse(f.newRaw);
      newChaptersById.set(ch.id, ch);
      newBlocksByChapter.set(ch.id, new Map((ch.blocks || []).map((b) => [b.id, b])));
    }
    await yieldTurn();
  }

  for (const intoId of plan.exclusionsToAdd || []) {
    await withLockRetry(() => setExclusion(base, intoId, true, { kind: 'block' }));
  }

  // 1. Chapter text files (copy prior text to .trash/ before replacing).
  for (const f of plan.files || []) {
    if (f.role !== 'chapter') continue;
    const absPath = safeResolve(textDir, f.filename);
    const curRaw = await readTextOrNull(absPath);
    const curHash = curRaw !== null ? computeSourceHash(curRaw) : null;
    if (curHash === f.afterHash) continue;
    if (curHash !== f.beforeHash) continue; // chapter changed elsewhere: never overwrite newer text
    if (onBeforeStep) await onBeforeStep(`chapter:${f.filename}`);
    await withLockRetry(() => copyToTrash(base, absPath));
    await withLockRetry(() => atomicWriteFile(absPath, f.newRaw, 'utf8'));
    await yieldTurn();
  }

  // 2. Book marks (`notes/<workId>.jsonl`): recompute from current file if changed meanwhile; never touch user `note`.
  const notesEntry = (plan.files || []).find((f) => f.role === 'notes');
  let notesUpdated = false;
  await enqueueWrite(archiveQueueKey(base, 'notes'), async () => {
    const curRaw = await readTextOrNull(notesPath);
    if (curRaw === null) return;
    const curHash = computeSourceHash(curRaw);
    if (notesEntry && curHash === notesEntry.afterHash) return;
    if (notesEntry && curHash === notesEntry.beforeHash) {
      if (notesEntry.newRaw === curRaw) return;
      if (onBeforeStep) await onBeforeStep('notes');
      await withLockRetry(() => copyToTrash(base, notesPath));
      await withLockRetry(() => atomicWriteFile(notesPath, notesEntry.newRaw, 'utf8'));
      notesUpdated = true;
      return;
    }
    // Notes file changed meanwhile (fits neither hash): recompute pointers on current lines without overwriting user edits.
    const placeNote = makeNotePlacer(opsByChapter, oldBlocksByChapter, newBlocksByChapter);
    const lines = curRaw.split('\n');
    let any = false;
    for (let i = 0; i < lines.length; i++) {
      if (!lines[i].trim()) continue;
      let obj;
      try { obj = JSON.parse(lines[i]); } catch { continue; }
      if (noteAlreadyMatchesNew(obj, newBlocksByChapter)) continue;
      const res = placeNote(obj);
      if (res && res.obj) {
        lines[i] = JSON.stringify(res.obj);
        any = true;
      }
    }
    if (any) {
      const recomputed = lines.join('\n');
      if (onBeforeStep) await onBeforeStep('notes');
      await withLockRetry(() => copyToTrash(base, notesPath));
      await withLockRetry(() => atomicWriteFile(notesPath, recomputed, 'utf8'));
      notesUpdated = true;
    }
  });

  // 4. Looked-up words (`memory/yours/words.jsonl`): line-by-line, other books byte-for-byte untouched.
  const wordsEntry = (plan.files || []).find((f) => f.role === 'words');
  let wordsUpdated = false;
  if (wordsEntry) {
    const wordsPath = safeResolve(base, 'memory', 'yours', 'words.jsonl');
    await enqueueWrite(archiveQueueKey(base, 'memory::yours'), async () => {
      const curRaw = await readTextOrNull(wordsPath);
      if (curRaw === null) return;
      const curHash = computeSourceHash(curRaw);
      if (curHash === wordsEntry.afterHash) return;
      if (curHash === wordsEntry.beforeHash) {
        if (wordsEntry.newRaw === curRaw) return;
        if (onBeforeStep) await onBeforeStep('words');
        await withLockRetry(() => copyToTrash(base, wordsPath));
        await withLockRetry(() => atomicWriteFile(wordsPath, wordsEntry.newRaw, 'utf8'));
        wordsUpdated = true;
        return;
      }
      const placeWord = makeWordPlacer(opsByChapter, oldBlocksByChapter, newBlocksByChapter, { textIdSet, workId, newChaptersById });
      const edited = editJsonlLines(curRaw, (obj) => (wordAlreadyMatchesNew(obj, newBlocksByChapter) ? { unchanged: true } : placeWord(obj)));
      if (edited.changed) {
        if (onBeforeStep) await onBeforeStep('words');
        await withLockRetry(() => copyToTrash(base, wordsPath));
        await withLockRetry(() => atomicWriteFile(wordsPath, edited.raw, 'utf8'));
        wordsUpdated = true;
      }
    });
  }

  // 5. Proposed notes (`proposals/notes.jsonl`): line-by-line, other books byte-for-byte untouched.
  const proposalsEntry = (plan.files || []).find((f) => f.role === 'proposals');
  let proposalsUpdated = false;
  if (proposalsEntry) {
    const proposalsPath = safeResolve(base, 'proposals', 'notes.jsonl');
    await withArchiveLock(base, 'proposals', async () => {
      const curRaw = await readTextOrNull(proposalsPath);
      if (curRaw === null) return;
      const curHash = computeSourceHash(curRaw);
      if (curHash === proposalsEntry.afterHash) return;
      if (curHash === proposalsEntry.beforeHash) {
        if (proposalsEntry.newRaw === curRaw) return;
        if (onBeforeStep) await onBeforeStep('proposals');
        await withLockRetry(() => copyToTrash(base, proposalsPath));
        await withLockRetry(() => atomicWriteFile(proposalsPath, proposalsEntry.newRaw, 'utf8'));
        proposalsUpdated = true;
        return;
      }
      const placeProposal = makeProposalPlacer(opsByChapter, oldBlocksByChapter, newBlocksByChapter, {
        textIdSet, workId, oldChaptersById, newChaptersById,
      });
      const edited = editJsonlLines(curRaw, (obj) => (proposalAlreadyMatchesNew(obj, newBlocksByChapter) ? { unchanged: true } : placeProposal(obj)));
      if (edited.changed) {
        if (onBeforeStep) await onBeforeStep('proposals');
        await withLockRetry(() => copyToTrash(base, proposalsPath));
        await withLockRetry(() => atomicWriteFile(proposalsPath, edited.raw, 'utf8'));
        proposalsUpdated = true;
      }
    });
  }

  // 6. Scholar quotations (`scholar/quotations/*.json`).
  const quotationEntries = (plan.files || []).filter((f) => f.role === 'quotation');
  let quotationsUpdated = false;
  if (quotationEntries.length) {
    const placeQuotation = makeQuotationPlacer(opsByChapter, oldChaptersById, newChaptersById, oldBlocksByChapter, newBlocksByChapter, { textIdSet });
    await withArchiveLock(base, 'scholar:quotations', async () => {
      for (const qEntry of quotationEntries) {
        const absPath = safeResolve(base, ...qEntry.relPath.split('/'));
        const curRaw = await readTextOrNull(absPath);
        if (curRaw === null) continue;
        const curHash = computeSourceHash(curRaw);
        if (curHash === qEntry.afterHash) continue;
        if (curHash === qEntry.beforeHash) {
          if (qEntry.newRaw === curRaw) continue;
          if (onBeforeStep) await onBeforeStep(`quotation:${qEntry.relPath}`);
          await withLockRetry(() => copyToTrash(base, absPath));
          await withLockRetry(() => atomicWriteFile(absPath, qEntry.newRaw, 'utf8'));
          quotationsUpdated = true;
          continue;
        }
        let curObj;
        try { curObj = JSON.parse(curRaw); } catch { continue; }
        if (quotationAlreadyMatchesNew(curObj, newChaptersById, newBlocksByChapter)) continue;
        const placed = placeQuotation(curObj);
        if (placed && placed.obj) {
          if (onBeforeStep) await onBeforeStep(`quotation:${qEntry.relPath}`);
          await withLockRetry(() => copyToTrash(base, absPath));
          await withLockRetry(() => atomicWriteFile(absPath, JSON.stringify(placed.obj, null, 2) + '\n', 'utf8'));
          quotationsUpdated = true;
        }
      }
    });
  }

  // 7. Book story (`books/<workId>/story.json`).
  const storyEntry = (plan.files || []).find((f) => f.role === 'story');
  if (storyEntry) {
    const storyPath = path.join(bookDir, 'story.json');
    await withArchiveLock(base, `story:${workId}`, async () => {
      const curRaw = await readTextOrNull(storyPath);
      if (curRaw === null) return;
      const curHash = computeSourceHash(curRaw);
      if (curHash === storyEntry.afterHash) return;
      if (curHash === storyEntry.beforeHash) {
        if (storyEntry.newRaw === curRaw) return;
        if (onBeforeStep) await onBeforeStep('story');
        await withLockRetry(() => copyToTrash(base, storyPath));
        await withLockRetry(() => atomicWriteFile(storyPath, storyEntry.newRaw, 'utf8'));
        return;
      }
      let curObj;
      try { curObj = JSON.parse(curRaw); } catch { return; }
      const placed = placeStoryEntries(curObj, {
        opsByChapter, oldChaptersById, newChaptersById, oldBlocksByChapter, newBlocksByChapter, textIdSet,
      });
      if (!placed.unchanged && placed.obj) {
        if (onBeforeStep) await onBeforeStep('story');
        await withLockRetry(() => copyToTrash(base, storyPath));
        await withLockRetry(() => atomicWriteFile(storyPath, JSON.stringify(placed.obj, null, 2) + '\n', 'utf8'));
      }
    });
  }

  // 8. State places & bookmarks (`state.json`): recompute from current state if changed meanwhile, never shifting twice.
  const stateEntry = (plan.files || []).find((f) => f.role === 'state');
  const mapPoint = makeOffsetMapper(opsByChapter, oldBlocksByChapter, newBlocksByChapter);
  const { state: curState } = await withLockRetry(() => getState(base));
  const stateBefore = stateEntry?.stateBefore || {};
  const stateAfter = { ...(stateEntry?.stateAfter || {}) };
  let planMutated = false;

  for (const key of STATE_KEYS_FOR(workId)) {
    if (!(key in curState)) continue;
    const curJson = JSON.stringify(curState[key]);
    if (key in stateAfter && curJson === JSON.stringify(stateAfter[key])) continue;
    let targetVal = null;
    if (key in stateBefore && curJson === JSON.stringify(stateBefore[key]) && key in stateAfter) {
      targetVal = stateAfter[key];
    } else {
      const recomputed = updateStatePlaces({ [key]: curState[key] }, workId, mapPoint);
      if (recomputed && key in recomputed) {
        targetVal = recomputed[key];
        // Record the recomputed target in the plan before writing state.json so a second stop never shifts it twice.
        stateAfter[key] = targetVal;
        if (stateEntry) stateEntry.stateAfter = stateAfter;
        else plan.files.push({ role: 'state', relPath: 'state.json', stateBefore: {}, stateAfter });
        planMutated = true;
      }
    }
    if (targetVal !== null) {
      if (planMutated) {
        await withLockRetry(() => atomicWriteJson(planPath, plan));
        planMutated = false;
      }
      if (onBeforeStep) await onBeforeStep(`state:${key}`);
      await withLockRetry(() => putState(base, { key, value: targetVal }));
    }
  }

  // 8. Book meta.json (written last, once chapters and all moved references are on disk).
  const metaEntry = (plan.files || []).find((f) => f.role === 'meta');
  if (metaEntry) {
    const curRaw = await readTextOrNull(metaPath);
    const curHash = curRaw !== null ? computeSourceHash(curRaw) : null;
    if (curHash !== metaEntry.afterHash) {
      if (onBeforeStep) await onBeforeStep('meta');
      if (curHash === metaEntry.beforeHash) {
        await withLockRetry(() => atomicWriteFile(metaPath, metaEntry.newRaw, 'utf8'));
      } else {
        const curMeta = (await withLockRetry(() => readJsonIfExists(metaPath, null))) || {};
        const mergedMeta = applyMetaMerge(curMeta, plan.metaChanges);
        await withLockRetry(() => atomicWriteJson(metaPath, mergedMeta));
      }
    }
  }

  if (onBeforeStep) await onBeforeStep('remove-plan');
  await fs.rm(planPath, { force: true });
  await notifyArchiveChanged(base, [
    `books/${workId}`,
    ...(notesUpdated || notesEntry ? ['notes'] : []),
    ...(wordsUpdated || wordsEntry ? ['memory/yours'] : []),
    ...(proposalsUpdated || proposalsEntry ? ['proposals'] : []),
    ...(quotationsUpdated || quotationEntries.length ? ['scholar/quotations'] : []),
    'state.json',
  ]).catch(() => {});
}

export async function recoverPendingMends(archiveDir, { onBeforeStep = null } = {}) {
  const base = path.resolve(archiveDir);
  const booksDir = safeResolve(base, 'books');
  const entries = await fs.readdir(booksDir, { withFileTypes: true }).catch((e) => { if (e.code === 'ENOENT') return []; throw e; });
  let recovered = 0;
  for (const ent of entries) {
    if (!ent.isDirectory() || ent.name.startsWith('.')) continue;
    const bookDir = path.join(booksDir, ent.name);
    const planPath = path.join(bookDir, PLAN_FILE);
    const legacyPath = path.join(bookDir, LEGACY_JOURNAL_FILE);
    const plan = await readJsonIfExists(planPath, null);
    const legacy = !plan ? await readJsonIfExists(legacyPath, null) : null;
    if (!plan && !legacy) continue;

    await withWorkLock(path.resolve(bookDir), async () => {
      const livePlan = await readJsonIfExists(planPath, null);
      const liveLegacy = !livePlan ? await readJsonIfExists(legacyPath, null) : null;
      if (!livePlan && !liveLegacy) return;
      const backupPath = path.join(bookDir, BACKUP_FILE);
      const gz = await fs.readFile(backupPath);
      const backup = JSON.parse((await gunzipAsync(gz)).toString('utf8'));
      if (livePlan && livePlan.phase === 'apply' && Array.isArray(livePlan.files)) {
        await finishPlannedMend(base, ent.name, bookDir, livePlan, backup, { onBeforeStep });
      } else {
        const activeJournal = livePlan || liveLegacy;
        const isUndo = activeJournal.phase === 'undo';
        await applyBackupRestore(base, ent.name, bookDir, backup, {
          markDeclined: isUndo,
          undoPlan: isUndo ? activeJournal : null,
          onBeforeStep,
        });
        await fs.rm(livePlan ? planPath : legacyPath, { force: true });
        if (isUndo) await fs.rm(backupPath, { force: true }).catch(() => {});
      }
      recovered++;
    });
  }
  return recovered;
}

const anchorKeys = ['target', 'block', 'start', 'end', 'quote', 'to', 'until', 'further', 'was'];
const conflict = () => Object.assign(new Error('A mark or chapter changed. The book was left alone.'), { statusCode: 409 });

function noteMatchesBlocks(n, blocksById) {
  if (!blocksById || typeof n?.quote !== 'string' || !n.quote.trim()) return false;
  const target = n.target || n.block;
  if (!target) return false;
  const chId = target.split(':')[0];
  if (Array.isArray(n.further) && n.further.length) {
    const parts = ranges({ ...n, target, textId: n.textId || chId });
    return Boolean(parts && parts.every((p) => blocksById.get(p.block)?.text?.slice(p.start, p.end) === p.quote));
  }
  if (typeof n.to === 'string' && Number.isInteger(n.start) && Number.isInteger(n.until)) {
    const a = blocksById.get(target)?.text;
    const b = blocksById.get(n.to)?.text;
    if (typeof a !== 'string' || typeof b !== 'string') return false;
    return n.start >= 0 && n.start <= a.length && n.until >= 0 && n.until <= b.length
      && n.quote.startsWith(a.slice(n.start)) && n.quote.endsWith(b.slice(0, n.until));
  }
  const blk = blocksById.get(target);
  return Boolean(blk && Number.isInteger(n.start) && Number.isInteger(n.end) && blk.text.slice(n.start, n.end) === n.quote);
}

/**
 * Carry all annotations back to the pre-mend book without losing a single mark or word:
 * - Pre-mend marks whose anchor still matches the mended anchor restore their exact prior coordinates (keeping note edits).
 * - Marks in untouched paragraphs stay exactly as they are.
 * - Marks in changed paragraphs are carried back by their exact position in the text, not by searching for words.
 * - Only when placing an inline span is genuinely impossible is that one mark kept as a note on its paragraph with its words.
 */
function undoNotes(current, backup, { chaptersAfterByFile = null } = {}) {
  if (!current || current === backup.notesRawBefore) return current;
  if (backup.notesAfter !== null && backup.notesAfter !== undefined && current === backup.notesAfter) {
    return backup.notesRawBefore ?? current;
  }
  const byId = (raw) => new Map((raw || '').split('\n').filter(Boolean).flatMap((line) => {
    try { const note = JSON.parse(line); return note?.id ? [[note.id, note]] : []; } catch { return []; }
  }));
  const before = byId(backup.notesRawBefore);
  const after = byId(backup.notesAfter);

  const chapterCtx = new Map();
  for (const [filename, raw] of Object.entries(backup.chaptersBefore || {})) {
    const oldCh = JSON.parse(raw);
    const oldBlocksById = new Map((oldCh.blocks || []).map((b) => [b.id, b]));
    const oldFootnotes = new Map((oldCh.footnotes || []).map((f) => [f.id, (f.paragraphs || []).join('\n')]));
    const ops = backup.opsByChapter?.[oldCh.id] || null;
    const replay = ops ? buildChapterReplay(oldBlocksById, ops) : null;
    const afterRaw = chaptersAfterByFile?.[filename] || null;
    const afterCh = afterRaw ? JSON.parse(afterRaw) : null;
    const newBlocksById = replay?.newBlocksById
      || (afterCh ? new Map((afterCh.blocks || []).map((b) => [b.id, b])) : null);
    const fnAfterMap = backup.footnotesAfter?.[oldCh.id]
      ? new Map(Object.entries(backup.footnotesAfter[oldCh.id]))
      : (afterCh ? new Map((afterCh.footnotes || []).map((f) => [f.id, (f.paragraphs || []).join('\n')])) : oldFootnotes);
    const fnOpsMap = backup.fnOpsByChapter?.[oldCh.id]
      ? new Map(Object.entries(backup.fnOpsByChapter[oldCh.id]))
      : null;
    chapterCtx.set(oldCh.id, {
      oldBlocksById,
      newBlocksById,
      steps: replay?.steps || null,
      oldFootnotes,
      newFootnotes: fnAfterMap,
      fnOps: fnOpsMap,
    });
  }

  const keepAsParagraphNote = (n) => {
    delete n.start;
    delete n.end;
    delete n.to;
    delete n.until;
    delete n.further;
    delete n.was;
    if (n.kind === 'mark' && !n.note) n.kind = 'note';
    return JSON.stringify(n);
  };

  return current.split('\n').map((line) => {
    if (!line.trim()) return line;
    let n;
    try { n = JSON.parse(line); } catch { return line; }
    const key = n.target ? 'target' : 'block';
    const id = n[key];
    const chId = typeof id === 'string' && id.includes(':') ? id.split(':')[0] : null;
    const ctx = chId ? chapterCtx.get(chId) : null;
    if (!ctx) return line;

    const prev = n.id ? before.get(n.id) : null;
    const moved = n.id ? after.get(n.id) : null;
    if (prev && moved && anchorKeys.every((k) => JSON.stringify(n[k]) === JSON.stringify(moved[k]))) {
      for (const k of anchorKeys) {
        if (k in prev) n[k] = prev[k];
        else delete n[k];
      }
      return JSON.stringify(n);
    }
    if (prev && anchorKeys.every((k) => JSON.stringify(n[k]) === JSON.stringify(prev[k]))) {
      return line;
    }

    // Footnote marks/notes.
    if (/:fn\d+$/.test(id)) {
      const oldText = ctx.oldFootnotes.get(id);
      const newText = ctx.newFootnotes.get(id);
      if (typeof oldText !== 'string' || oldText === newText) return line;
      if (typeof n.quote !== 'string' || !n.quote.trim()) return line;
      if (Number.isInteger(n.start) && Number.isInteger(n.end)) {
        if (oldText.slice(n.start, n.end) === n.quote && newText?.slice(n.start, n.end) !== n.quote) return line;
        const fnEdits = ctx.fnOps?.get(id) || null;
        const mapped = fnEdits
          ? reverseSpanByEdits(oldText, fnEdits, n.start, n.end)
          : (typeof newText === 'string' ? mapSpanByDiff(newText, oldText, n.start, n.end) : null);
        if (mapped) {
          n.start = mapped.start;
          n.end = mapped.end;
          n.quote = mapped.quote;
          delete n.was;
          return JSON.stringify(n);
        }
      }
      return keepAsParagraphNote(n);
    }

    // Paragraph-level notes without quoted words or inline offsets stay on their paragraph.
    const hasInlineOffsets = Number.isInteger(n.start) && Number.isInteger(n.end);
    if ((typeof n.quote !== 'string' || !n.quote.trim()) && !hasInlineOffsets) return line;

    // Idempotency on crash recovery: if a post-mend mark was already carried back to old coordinates, leave it alone.
    if (ctx.newBlocksById && noteMatchesBlocks(n, ctx.oldBlocksById) && !noteMatchesBlocks(n, ctx.newBlocksById)) {
      return line;
    }

    const res = reverseNoteOnChapter(n, ctx);
    if (res?.unchanged) return line;
    if (res?.placed) {
      const p = res.placed;
      n[p.key] = p.target;
      if (p.textId && !n.textId) n.textId = p.textId;
      n.start = p.start;
      n.end = p.end;
      n.quote = p.quote;
      if (p.clearTo) { delete n.to; delete n.until; }
      else if (p.to) { n.to = p.to; n.until = p.until; }
      if (p.clearFurther) delete n.further;
      else if (p.further) n.further = p.further;
      delete n.was;
      return JSON.stringify(n);
    }
    return keepAsParagraphNote(n);
  }).join('\n');
}

async function applyBackupRestore(archiveDir, workId, bookDir, backup, { markDeclined = true, undoPlan = null, chaptersAfterByFile = null, onBeforeStep = null } = {}) {
  if (backup.workId !== workId || backup.version !== CACHE_VERSION) throw new Error('The backup does not match this book.');
  const textDir = path.join(bookDir, 'text');
  for (const [filename, rawText] of Object.entries(backup.chaptersBefore || {})) {
    if (path.basename(filename) !== filename || !filename.endsWith('.json')) throw new Error('Invalid chapter.');
    const abs = safeResolve(textDir, filename);
    const cur = await readTextOrNull(abs);
    if (cur !== rawText) {
      if (onBeforeStep) await onBeforeStep(`undo:chapter:${filename}`);
      await withLockRetry(() => atomicWriteFile(abs, rawText, 'utf8'));
    }
  }

  const metaPath = path.join(bookDir, 'meta.json');
  const curMeta = (await readJsonIfExists(metaPath, null)) || {};
  const restoredMeta = { ...curMeta, ...(backup.metaBefore || {}) };
  delete restoredMeta.scanMended;
  if (markDeclined) restoredMeta.scanMendedDeclined = true;
  if (!backup.metaBefore?.moved) delete restoredMeta.moved;
  if (JSON.stringify(curMeta) !== JSON.stringify(restoredMeta)) {
    if (onBeforeStep) await onBeforeStep('undo:meta');
    await withLockRetry(() => atomicWriteJson(metaPath, restoredMeta));
  }

  const notesPath = safeResolve(archiveDir, 'notes', workId + '.jsonl');
  await enqueueWrite(archiveQueueKey(archiveDir, 'notes'), async () => {
    const current = await readTextOrNull(notesPath);
    if (current === null) return;
    const curHash = computeSourceHash(current);
    if (undoPlan?.notesAfterHash && curHash === undoPlan.notesAfterHash) return;
    let restored;
    if (undoPlan?.notesBeforeHash && curHash === undoPlan.notesBeforeHash && typeof undoPlan.notesRestoredRaw === 'string') {
      restored = undoPlan.notesRestoredRaw;
    } else {
      restored = undoNotes(current, backup, { chaptersAfterByFile });
    }
    if (current !== restored) {
      if (onBeforeStep) await onBeforeStep('undo:notes');
      await withLockRetry(() => atomicWriteFile(notesPath, restored, 'utf8'));
    }
  });

  if (backup.wordsLines && Object.keys(backup.wordsLines).length) {
    const wordsPath = safeResolve(archiveDir, 'memory', 'yours', 'words.jsonl');
    await enqueueWrite(archiveQueueKey(archiveDir, 'memory::yours'), async () => {
      const current = await readTextOrNull(wordsPath);
      const restored = undoWordsLines(current, backup);
      if (current !== restored) await withLockRetry(() => atomicWriteFile(wordsPath, restored, 'utf8'));
    });
  }

  if (backup.proposalsLines && Object.keys(backup.proposalsLines).length) {
    const proposalsPath = safeResolve(archiveDir, 'proposals', 'notes.jsonl');
    await withArchiveLock(archiveDir, 'proposals', async () => {
      const current = await readTextOrNull(proposalsPath);
      const restored = undoProposalLines(current, backup);
      if (current !== restored) await withLockRetry(() => atomicWriteFile(proposalsPath, restored, 'utf8'));
    });
  }

  if (backup.quotationsBefore && Object.keys(backup.quotationsBefore).length) {
    await withArchiveLock(archiveDir, 'scholar:quotations', async () => {
      for (const [relPath, entry] of Object.entries(backup.quotationsBefore)) {
        const absPath = safeResolve(archiveDir, ...relPath.split('/'));
        const current = await readTextOrNull(absPath);
        if (current !== null && current === entry.afterRaw) {
          await withLockRetry(() => atomicWriteFile(absPath, entry.beforeRaw, 'utf8'));
        }
      }
    });
  }

  if (backup.storyBefore) {
    const storyPath = path.join(bookDir, 'story.json');
    await withArchiveLock(archiveDir, `story:${workId}`, async () => {
      const current = await readTextOrNull(storyPath);
      const restored = undoStoryJson(current, backup.storyBefore);
      if (current !== restored) await withLockRetry(() => atomicWriteFile(storyPath, restored, 'utf8'));
    });
  }

  if (backup.stateBefore) {
    for (const [key, value] of Object.entries(backup.stateBefore)) {
      const { state } = await getState(archiveDir);
      if (JSON.stringify(state[key]) === JSON.stringify(backup.stateAfter?.[key])) {
        await withLockRetry(() => putState(archiveDir, { key, value }));
      }
    }
  }

  for (const ref of backup.exclusionsAdded || []) {
    await withLockRetry(() => setExclusion(archiveDir, ref, false));
  }
}

/**
 * Mend one existing book on disk in place (or dry-run without writing).
 * Returns `{ status: 'mended'|'skipped', why?, count, chaptersMended, notesMoved, notesNotPlaceable }`.
 */
export async function mendExistingBook(archiveDir, workId, { dryRun = false, force = false, cancelled = () => false, onBeforeStep = null } = {}) {
  const base = path.resolve(archiveDir);
  const booksRoot = safeResolve(base, 'books');
  const bookDir = safeResolve(booksRoot, String(workId || ''));
  if (path.dirname(bookDir) !== booksRoot) throw Object.assign(new Error('Invalid work id.'), { statusCode: 400 });

  return withWorkLock(path.resolve(bookDir), async () => {
    const planPath = path.join(bookDir, PLAN_FILE);
    if (await readJsonIfExists(planPath, null) || await readJsonIfExists(path.join(bookDir, LEGACY_JOURNAL_FILE), null)) {
      return { status: 'skipped', why: 'pending' };
    }

    const metaPath = path.join(bookDir, 'meta.json');
    const metaSt = await fs.lstat(metaPath).catch(() => null);
    const metaRaw = await readTextOrNull(metaPath);
    if (metaRaw === null) return { status: 'skipped', why: 'unreadable', count: 0, chaptersMended: 0, notesMoved: 0, notesNotPlaceable: 0 };
    let meta;
    try { meta = JSON.parse(metaRaw.replace(/^\uFEFF/, '')); } catch { return { status: 'skipped', why: 'unreadable', count: 0, chaptersMended: 0, notesMoved: 0, notesNotPlaceable: 0 }; }
    const why = ineligibleReason(meta, { force });
    if (why) return { status: 'skipped', why, count: 0, chaptersMended: 0, notesMoved: 0, notesNotPlaceable: 0 };

    const textDir = path.join(bookDir, 'text');
    const inCloud = isSyncedFolder(base);
    const names = (await fs.readdir(textDir)).filter((f) => f.endsWith('.json')).sort((a, b) => a.localeCompare(b, 'en', { numeric: true }));
    if (meta.id !== workId || !names.length) return { status: 'skipped', why: 'empty', count: 0, chaptersMended: 0, notesMoved: 0, notesNotPlaceable: 0 };

    // Never force cloud download of online-only chapter files; build stat stamp at the same time.
    const stampParts = metaSt ? [`m:${metaSt.size}:${Math.round(metaSt.mtimeMs)}`] : [];
    for (const name of names) {
      const st = await fs.lstat(path.join(textDir, name)).catch(() => null);
      if (!st?.isFile() || isOnlineOnly(st, inCloud)) {
        return { status: 'skipped', why: 'online-only', count: 0, chaptersMended: 0, notesMoved: 0, notesNotPlaceable: 0 };
      }
      if (stampParts.length) stampParts.push(`${name}:${st.size}:${Math.round(st.mtimeMs)}`);
    }
    const bookStamp = stampParts.length ? stampParts.join('|') : '';
    if (!force && !dryRun && bookStamp) {
      const cleanCache = await loadCleanCache(base);
      if (cleanCache.books[workId] === bookStamp) {
        return { status: 'skipped', why: 'clean', count: 0, chaptersMended: 0, notesMoved: 0, notesNotPlaceable: 0 };
      }
    }

    const origFiles = [];
    for (const name of names) {
      const raw = await withLockRetry(() => fs.readFile(path.join(textDir, name), 'utf8'));
      let data;
      try { data = JSON.parse(raw.replace(/^\uFEFF/, '')); } catch { return { status: 'skipped', why: 'unreadable', count: 0, chaptersMended: 0, notesMoved: 0, notesNotPlaceable: 0 }; }
      origFiles.push({ filename: name, raw, data });
      await yieldTurn();
    }

    // Quick-look filter: books with no candidate faults do zero dictionary/reference work.
    if (!chaptersNeedMendLook(origFiles.map((f) => f.data))) {
      if (!dryRun && bookStamp) noteCleanBook(base, workId, bookStamp);
      return { status: 'skipped', why: 'clean', count: 0, chaptersMended: 0, notesMoved: 0, notesNotPlaceable: 0 };
    }

    if (origFiles.some(({ data }) => data.edited || data.editedAt || data.userEdited)) return { status: 'skipped', why: 'edited' };
    const textIds = origFiles.map((f) => f.data.id).filter(Boolean);
    const ids = new Set();
    for (const { data } of origFiles) {
      if (!data.id || ids.has(data.id)) return { status: 'skipped', why: 'invalid' };
      ids.add(data.id);
      for (const b of data.blocks) {
        if (!b.id?.startsWith(data.id + ':') || ids.has(b.id)) return { status: 'skipped', why: 'invalid' };
        ids.add(b.id);
      }
    }
    const refs = await scanArchiveBlockReferences(base, workId, textIds, meta);

    // Clone chapters & meta into memory and run the two menders with strict block-ID preservation, yielding between chapters.
    const metaCopy = structuredClone(meta);
    const builtTexts = [];
    for (const f of origFiles) {
      builtTexts.push({ filename: f.filename, data: structuredClone(f.data) });
      await yieldTurn();
    }
    const report = { removed: new Set(), ops: [] };

    const canRemoveBlock = (b) => !refs.refuseRemove.has(b.id);
    const canMergeBlocks = (_prev, next) => !refs.refuseJoinTarget.has(next.id);

    const vocab = await buildBookVocabularyAsync(builtTexts.map((t) => t.data), yieldTurn);
    const scanRes = await mendScanFaultsInBookAsync(metaCopy, builtTexts, {
      preserveBlockIds: true, canRemoveBlock, canMergeBlocks, report, keepCodeRanges: true, vocab, yieldTurn,
    });
    const wordRes = await mendBrokenWordsInBookAsync(metaCopy, builtTexts, {
      preserveBlockIds: true, canRemoveBlock, canMergeBlocks, report, vocab, yieldTurn,
    });
    const rawCount = scanRes.count + wordRes.count;

    if (rawCount === 0) {
      if (!dryRun && bookStamp) noteCleanBook(base, workId, bookStamp);
      return { status: 'skipped', why: 'clean', count: 0, chaptersMended: 0, notesMoved: 0, notesNotPlaceable: 0 };
    }
    if (!dryRun) clearCleanBook(base, workId);

    const opsByChapter = new Map();
    for (const op of report.ops) {
      if (!opsByChapter.has(op.chId)) opsByChapter.set(op.chId, []);
      opsByChapter.get(op.chId).push(op);
    }

    const blocksByChapter = files => new Map(files.map(({ data }) => [data.id, new Map(data.blocks.map(b => [b.id, b]))]));
    const chaptersById = files => new Map(files.map(({ data }) => [data.id, data]));
    const oldChaptersById = chaptersById(origFiles), newChaptersById = chaptersById(builtTexts);
    const oldBlocksByChapter = blocksByChapter(origFiles), newBlocksByChapter = blocksByChapter(builtTexts);
    const textIdSet = new Set(textIds);
    const unplaceableChapters = new Set(refs.protectedChapters);
    let notesNotPlaceable = 0;

    const placeNote = makeNotePlacer(opsByChapter, oldBlocksByChapter, newBlocksByChapter);
    const plannedNoteUpdates = new Map(); // lineIdx -> { chId, obj }
    for (const { lineIdx, obj } of refs.noteRecords) {
      const target = String(obj.target || obj.block || '');
      const chId = target.split(':')[0];
      if (/:fn\d+$/.test(target)) {
        if (opsByChapter.has(chId)) {
          const ch = builtTexts.find((t) => t.data.id === chId)?.data;
          const fn = ch?.footnotes?.find((f) => f.id === target);
          if (!fn || (typeof obj.quote === 'string' && obj.quote.trim() && !(fn.paragraphs || []).join('\n').includes(obj.quote))) {
            unplaceableChapters.add(chId);
            notesNotPlaceable++;
          }
        }
        continue;
      }
      const placed = placeNote(obj);
      if (!placed) {
        unplaceableChapters.add(chId);
        notesNotPlaceable++;
      } else if (placed.obj) {
        plannedNoteUpdates.set(lineIdx, { chId, obj: placed.obj });
      }
    }

    // Verify looked-up words, proposed notes, scholar quotations, and book story can all be placed;
    // leave out a chapter only if a pointer truly cannot be placed.
    const trialWordPlacer = makeWordPlacer(opsByChapter, oldBlocksByChapter, newBlocksByChapter, { textIdSet, workId, newChaptersById });
    for (const { obj } of refs.wordRecords) {
      const chId = String(obj.target || obj.block || '').split(':')[0];
      if (!trialWordPlacer(obj)) unplaceableChapters.add(chId);
    }

    const trialProposalPlacer = makeProposalPlacer(opsByChapter, oldBlocksByChapter, newBlocksByChapter, {
      textIdSet, workId, oldChaptersById, newChaptersById,
    });
    for (const { obj } of refs.proposalRecords) {
      const chId = String(obj.target || '').split(':')[0];
      if (!trialProposalPlacer(obj)) unplaceableChapters.add(chId);
    }

    const trialQuotationPlacer = makeQuotationPlacer(opsByChapter, oldChaptersById, newChaptersById, oldBlocksByChapter, newBlocksByChapter, { textIdSet });
    for (const qRec of refs.quotationRecords) {
      const chId = typeof qRec.obj?.blockId === 'string' && qRec.obj.blockId.includes(':') ? qRec.obj.blockId.split(':')[0] : qRec.obj?.textId;
      if (!trialQuotationPlacer(qRec.obj)) unplaceableChapters.add(chId);
    }

    if (refs.storyObj) {
      const trialStory = placeStoryEntries(refs.storyObj, {
        opsByChapter, oldChaptersById, newChaptersById, oldBlocksByChapter, newBlocksByChapter, textIdSet,
      });
      for (const chId of trialStory.unplaceable) unplaceableChapters.add(chId);
    }

    // Roll back any chapter that had even one unplaceable mark or reference.
    const changedChapters = [];
    const safeOpsByChapter = {};
    const safeFootnotesAfter = {};
    const safeFnOpsByChapter = {};
    let safeMendCount = 0;
    let safeBrokenWords = 0;
    const safeMergedMap = new Map(); // fromId -> final intoId
    for (let i = 0; i < origFiles.length; i++) {
      const chId = origFiles[i].data.id;
      if (unplaceableChapters.has(chId)) {
        builtTexts[i].data = origFiles[i].data;
        continue;
      }
      const chOps = opsByChapter.get(chId) || [];
      const extraBw = report.extraBrokenWords?.get(chId) || 0;
      const newRaw = JSON.stringify(builtTexts[i].data, null, 2) + '\n';
      if (newRaw !== origFiles[i].raw && (chOps.length > 0 || extraBw > 0)) {
        changedChapters.push({ filename: origFiles[i].filename, chId, oldRaw: origFiles[i].raw, newRaw, chars: builtTexts[i].data.chars });
        safeOpsByChapter[chId] = chOps;
        if (JSON.stringify(origFiles[i].data.footnotes || []) !== JSON.stringify(builtTexts[i].data.footnotes || [])) {
          safeFootnotesAfter[chId] = Object.fromEntries((builtTexts[i].data.footnotes || []).map((f) => [f.id, (f.paragraphs || []).join('\n')]));
          const fnOps = report.fnOpsByChapter?.get(chId);
          if (fnOps && Object.keys(fnOps).length) safeFnOpsByChapter[chId] = fnOps;
        }
        for (const op of chOps) {
          safeMendCount += op.type === 'edit' ? op.edits.length : 1;
          if (op.brokenWords) safeBrokenWords += op.brokenWords;
          if (op.type === 'merge') safeMergedMap.set(op.fromId, op.intoId);
        }
        safeBrokenWords += extraBw;
        if (chOps.length === 0 && extraBw > 0) safeMendCount += extraBw;
      }
      await yieldTurn();
    }
    for (const [k, v] of safeMergedMap) {
      let cur = v;
      while (safeMergedMap.has(cur)) cur = safeMergedMap.get(cur);
      safeMergedMap.set(k, cur);
    }

    if (!changedChapters.length) {
      const whySkipped = notesNotPlaceable ? 'unplaceable' : refs.protectedChapters.size ? 'referenced' : 'clean';
      return { status: 'skipped', why: whySkipped, count: 0, brokenWords: 0, chaptersMended: 0, notesMoved: 0, notesNotPlaceable };
    }

    const safeNoteLines = refs.notesRaw !== null ? refs.notesRaw.split('\n') : null;
    let notesMoved = 0;
    if (safeNoteLines) {
      for (const [lineIdx, entry] of plannedNoteUpdates) {
        if (unplaceableChapters.has(entry.chId)) continue;
        safeNoteLines[lineIdx] = JSON.stringify(entry.obj);
        notesMoved++;
      }
    }

    const result = { status: 'mended', count: safeMendCount, brokenWords: safeBrokenWords, chaptersMended: changedChapters.length, notesMoved, notesNotPlaceable };
    if (dryRun) return result;

    // Privacy closure: if either half of a joined paragraph is closed, the surviving joined paragraph MUST be closed.
    const isClosedBlock = (id) => {
      if (refs.excludedBlocks.has(id)) return true;
      const chId = id.split(':')[0];
      if ((refs.excludedContainers.has(workId) || refs.excludedContainers.has(chId)) && !refs.allowedBlocks.has(id)) return true;
      return false;
    };
    const exclusionsToAdd = [...new Set([...safeMergedMap]
      .filter(([from, into]) => isClosedBlock(from) && !isClosedBlock(into)).map(([, into]) => into))].sort();

    const chapterHashes = Object.fromEntries(changedChapters.map((c) => [c.filename, computeSourceHash(c.newRaw)]));
    const planHash = computeSourceHash(JSON.stringify(chapterHashes));
    const movedObj = Object.fromEntries([...safeMergedMap].sort(([a], [b]) => a.localeCompare(b)));
    const tocCharsObj = Object.fromEntries(changedChapters.map((c) => [c.chId, c.chars]));
    const metaChanges = { count: safeMendCount, brokenWords: safeBrokenWords, version: CACHE_VERSION, planHash, moved: movedObj, tocChars: tocCharsObj };
    const nextMeta = applyMetaMerge(meta, metaChanges);
    const nextMetaRaw = JSON.stringify(nextMeta, null, 2) + '\n';

    const safeOpsMap = new Map(Object.entries(safeOpsByChapter));
    const safeNewChapters = chaptersById(builtTexts);
    const safeNewBlocks = blocksByChapter(builtTexts);
    const mapPoint = makeOffsetMapper(safeOpsMap, oldBlocksByChapter, safeNewBlocks, unplaceableChapters);
    const statePatch = updateStatePlaces(refs.state, workId, mapPoint);
    const stateBefore = statePatch ? Object.fromEntries(Object.keys(statePatch).map((k) => [k, refs.state[k]])) : null;

    const finalWordPlacer = makeWordPlacer(safeOpsMap, oldBlocksByChapter, safeNewBlocks, {
      unplaceableChapters, textIdSet, workId, newChaptersById: safeNewChapters,
    });
    const wordsEdit = refs.wordsRaw !== null ? editJsonlLines(refs.wordsRaw, finalWordPlacer) : { raw: null, changed: false, changedLines: {} };

    const finalProposalPlacer = makeProposalPlacer(safeOpsMap, oldBlocksByChapter, safeNewBlocks, {
      unplaceableChapters, textIdSet, workId, oldChaptersById, newChaptersById: safeNewChapters,
    });
    const proposalsEdit = refs.proposalsRaw !== null ? editJsonlLines(refs.proposalsRaw, finalProposalPlacer) : { raw: null, changed: false, changedLines: {} };

    const finalQuotationPlacer = makeQuotationPlacer(safeOpsMap, oldChaptersById, safeNewChapters, oldBlocksByChapter, safeNewBlocks, {
      unplaceableChapters, textIdSet,
    });
    const changedQuotations = [];
    for (const qRec of refs.quotationRecords) {
      const placed = finalQuotationPlacer(qRec.obj);
      if (placed && placed.obj) {
        const newRaw = JSON.stringify(placed.obj, null, 2) + '\n';
        if (newRaw !== qRec.raw) changedQuotations.push({ relPath: qRec.relPath, oldRaw: qRec.raw, newRaw });
      }
    }

    let storyEditRaw = null;
    if (refs.storyObj && refs.storyRaw !== null) {
      const placedStory = placeStoryEntries(refs.storyObj, {
        opsByChapter: safeOpsMap, oldChaptersById, newChaptersById: safeNewChapters,
        oldBlocksByChapter, newBlocksByChapter: safeNewBlocks, unplaceableChapters, textIdSet,
      });
      if (!placedStory.unchanged && placedStory.obj) {
        const candidate = JSON.stringify(placedStory.obj, null, 2) + '\n';
        if (candidate !== refs.storyRaw) storyEditRaw = candidate;
      }
    }

    const notesAfterRaw = safeNoteLines !== null ? safeNoteLines.join('\n') : null;
    const backupPayload = {
      version: CACHE_VERSION,
      workId,
      planHash,
      metaBefore: {
        ...(Array.isArray(meta.toc) ? { toc: meta.toc } : {}),
        ...(meta.moved ? { moved: meta.moved } : {}),
      },
      chaptersBefore: Object.fromEntries(changedChapters.map((c) => [c.filename, c.oldRaw])),
      chapterHashes,
      opsByChapter: safeOpsByChapter,
      ...(Object.keys(safeFootnotesAfter).length ? { footnotesAfter: safeFootnotesAfter } : {}),
      ...(Object.keys(safeFnOpsByChapter).length ? { fnOpsByChapter: safeFnOpsByChapter } : {}),
      notesRawBefore: refs.notesRaw,
      notesAfter: notesAfterRaw,
      ...(wordsEdit.changed ? { wordsLines: wordsEdit.changedLines } : {}),
      ...(proposalsEdit.changed ? { proposalsLines: proposalsEdit.changedLines } : {}),
      ...(changedQuotations.length ? { quotationsBefore: Object.fromEntries(changedQuotations.map((q) => [q.relPath, { beforeRaw: q.oldRaw, afterRaw: q.newRaw }])) } : {}),
      ...(storyEditRaw ? { storyBefore: { beforeRaw: refs.storyRaw, afterRaw: storyEditRaw } } : {}),
      ...(stateBefore ? { stateBefore, stateAfter: statePatch } : {}),
      ...(exclusionsToAdd.length ? { exclusionsAdded: exclusionsToAdd } : {}),
    };

    const planFiles = [
      ...changedChapters.map((c) => ({
        role: 'chapter',
        relPath: `books/${workId}/text/${c.filename}`,
        filename: c.filename,
        chId: c.chId,
        beforeHash: computeSourceHash(c.oldRaw),
        afterHash: chapterHashes[c.filename],
        newRaw: c.newRaw,
      })),
      {
        role: 'meta',
        relPath: `books/${workId}/meta.json`,
        beforeHash: computeSourceHash(metaRaw),
        afterHash: computeSourceHash(nextMetaRaw),
        newRaw: nextMetaRaw,
      },
    ];
    if (notesMoved > 0 && refs.notesRaw !== null && notesAfterRaw !== null) {
      planFiles.push({
        role: 'notes',
        relPath: `notes/${workId}.jsonl`,
        beforeHash: computeSourceHash(refs.notesRaw),
        afterHash: computeSourceHash(notesAfterRaw),
        newRaw: notesAfterRaw,
      });
    }
    if (wordsEdit.changed) {
      planFiles.push({
        role: 'words',
        relPath: 'memory/yours/words.jsonl',
        beforeHash: computeSourceHash(refs.wordsRaw),
        afterHash: computeSourceHash(wordsEdit.raw),
        newRaw: wordsEdit.raw,
      });
    }
    if (proposalsEdit.changed) {
      planFiles.push({
        role: 'proposals',
        relPath: 'proposals/notes.jsonl',
        beforeHash: computeSourceHash(refs.proposalsRaw),
        afterHash: computeSourceHash(proposalsEdit.raw),
        newRaw: proposalsEdit.raw,
      });
    }
    for (const q of changedQuotations) {
      planFiles.push({
        role: 'quotation',
        relPath: q.relPath,
        beforeHash: computeSourceHash(q.oldRaw),
        afterHash: computeSourceHash(q.newRaw),
        newRaw: q.newRaw,
      });
    }
    if (storyEditRaw) {
      planFiles.push({
        role: 'story',
        relPath: `books/${workId}/story.json`,
        beforeHash: computeSourceHash(refs.storyRaw),
        afterHash: computeSourceHash(storyEditRaw),
        newRaw: storyEditRaw,
      });
    }
    if (statePatch) {
      const stateRawBefore = await readTextOrNull(safeResolve(base, 'state.json'));
      planFiles.push({
        role: 'state',
        relPath: 'state.json',
        beforeHash: stateRawBefore !== null ? computeSourceHash(stateRawBefore) : null,
        afterHash: null,
        stateBefore,
        stateAfter: statePatch,
      });
    }

    const plan = {
      version: CACHE_VERSION,
      phase: 'apply',
      workId,
      planHash,
      files: planFiles,
      opsByChapter: safeOpsByChapter,
      metaChanges,
      exclusionsToAdd,
    };

    if (cancelled()) return { status: 'skipped', why: 'busy' };
    const gzBuf = await deterministicGzip(Buffer.from(JSON.stringify(backupPayload), 'utf8'));
    await withLockRetry(() => atomicWriteFile(path.join(bookDir, BACKUP_FILE), gzBuf));

    if (cancelled()) return { status: 'skipped', why: 'busy' };
    // Write the whole plan first (book id, edits, before/after hashes) beside the book.
    await withLockRetry(() => atomicWriteJson(planPath, plan));

    try {
      await finishPlannedMend(base, workId, bookDir, plan, backupPayload, { onBeforeStep });
    } catch (err) {
      if (err?.code === 'MEND_LOCKED') {
        await applyBackupRestore(base, workId, bookDir, backupPayload, { markDeclined: false });
        await fs.rm(planPath, { force: true });
        return { status: 'skipped', why: 'locked', count: 0, chaptersMended: 0, notesMoved: 0, notesNotPlaceable: 0 };
      }
      throw err;
    }

    return result;
  });
}

/** One Step back ("As it was"): restores exact prior chapters, metadata, notes, and places from `as-it-was.json.gz`. */
export async function restoreBookAsItWas(archiveDir, workId, { onBeforeStep = null } = {}) {
  const base = path.resolve(archiveDir);
  const booksRoot = safeResolve(base, 'books');
  const bookDir = safeResolve(booksRoot, String(workId || ''));
  if (path.dirname(bookDir) !== booksRoot) throw Object.assign(new Error('Invalid work id.'), { statusCode: 400 });
  return withWorkLock(path.resolve(bookDir), async () => {
    const backupPath = path.join(bookDir, BACKUP_FILE);
    let gz;
    try { gz = await withLockRetry(() => fs.readFile(backupPath)); } catch {
      const err = new Error('The text from before is not here.');
      err.statusCode = 404;
      throw err;
    }
    const backup = JSON.parse((await gunzipAsync(gz)).toString('utf8'));
    const planPath = path.join(bookDir, PLAN_FILE);
    const meta = await readJsonIfExists(path.join(bookDir, 'meta.json'), null);
    const matches = backup.planHash
      ? meta?.scanMended?.planHash === backup.planHash
      : meta?.scanMended?.at === backup.at;
    if (!meta?.scanMended || !matches || backup.workId !== workId) throw conflict();
    const chaptersAfterByFile = {};
    for (const [name, hash] of Object.entries(backup.chapterHashes)) {
      const raw = await readTextOrNull(safeResolve(bookDir, 'text', name));
      if (raw === null || computeSourceHash(raw) !== hash) throw conflict();
      chaptersAfterByFile[name] = raw;
    }
    const notesPath = safeResolve(base, 'notes', workId + '.jsonl');
    const notesBeforeUndo = await readTextOrNull(notesPath);
    const notesRestoredRaw = undoNotes(notesBeforeUndo, backup, { chaptersAfterByFile });
    const undoPlan = {
      phase: 'undo',
      workId,
      ...(notesBeforeUndo !== null && notesBeforeUndo !== notesRestoredRaw
        ? {
            notesBeforeHash: computeSourceHash(notesBeforeUndo),
            notesAfterHash: computeSourceHash(notesRestoredRaw),
            notesRestoredRaw,
          }
        : {}),
    };
    await atomicWriteJson(planPath, undoPlan);
    await applyBackupRestore(base, workId, bookDir, backup, {
      markDeclined: true,
      undoPlan,
      chaptersAfterByFile,
      onBeforeStep,
    });
    if (onBeforeStep) await onBeforeStep('undo:remove-plan');
    await fs.rm(planPath, { force: true });
    await fs.rm(backupPath, { force: true }).catch(() => {});
    await notifyArchiveChanged(base, [
      `books/${workId}`,
      'notes',
      ...(backup.wordsLines ? ['memory/yours'] : []),
      ...(backup.proposalsLines ? ['proposals'] : []),
      ...(backup.quotationsBefore ? ['scholar/quotations'] : []),
      'state.json',
    ]).catch(() => {});
    return { ok: true, restored: true };
  });
}

/**
 * Background scheduler: after startup settles and cold indexing finishes, walks stored books
 * one at a time, skipping any book currently open in a Reader until it is closed.
 * Never re-mends books the person stepped back (`scanMendedDeclined`).
 */
export function startBookMendScheduler(archiveDir, {
  isBusy = () => false,
  isBookOpen = () => false,
  subscribeBookClosed = null,
  initialDelayMs = Number.isFinite(Number(process.env.ALEXANDRIA_MEND_DELAY_MS)) ? Number(process.env.ALEXANDRIA_MEND_DELAY_MS) : 15_000,
  betweenBooksMs = Number.isFinite(Number(process.env.ALEXANDRIA_MEND_STEP_MS)) ? Number(process.env.ALEXANDRIA_MEND_STEP_MS) : 200,
} = {}) {
  const base = path.resolve(archiveDir);
  let stopped = false;
  let running = false;
  let timer = null;
  const deferred = new Set();

  const schedule = (ms, fn) => {
    if (stopped) return;
    clearTimeout(timer);
    timer = setTimeout(() => { timer = null; if (!stopped) void fn(); }, ms);
    if (typeof timer.unref === 'function') timer.unref();
  };

  const mendOne = async (workId) => {
    if (stopped) return;
    if (isBookOpen(workId)) {
      deferred.add(workId);
      return;
    }
    try {
      const res = await mendExistingBook(base, workId, {
        cancelled: () => stopped || isBusy() || isBookOpen(workId),
      });
      if (res?.why === 'busy' && isBookOpen(workId)) deferred.add(workId);
    } catch {
      // Non-fatal background mend failure; leave the book untouched.
    }
  };

  const runQueue = async (list) => {
    if (stopped || running) return;
    if (isBusy()) { schedule(500, () => runQueue(list)); return; }
    running = true;
    try {
      const targets = list || (await fs.readdir(safeResolve(base, 'books'), { withFileTypes: true }).catch(() => []))
        .filter((e) => e.isDirectory() && !e.name.startsWith('.'))
        .map((e) => e.name)
        .sort((a, b) => a.localeCompare(b));
      for (let i = 0; i < targets.length; i++) {
        const workId = targets[i];
        if (stopped) break;
        if (isBusy()) {
          for (let j = i; j < targets.length; j++) deferred.add(targets[j]);
          schedule(500, flushDeferred);
          break;
        }
        await mendOne(workId);
        if (!stopped && betweenBooksMs > 0) await sleep(betweenBooksMs);
      }
    } finally {
      running = false;
      await flushCleanCache(base);
      if (!stopped && [...deferred].some((id) => !isBookOpen(id))) schedule(50, flushDeferred);
    }
  };

  const flushDeferred = async () => {
    if (stopped || !deferred.size) return;
    if (running || isBusy()) { schedule(500, flushDeferred); return; }
    const ready = [...deferred].filter((id) => !isBookOpen(id));
    if (!ready.length) return;
    for (const id of ready) deferred.delete(id);
    await runQueue(ready);
  };

  const unsub = typeof subscribeBookClosed === 'function'
    ? subscribeBookClosed((workId) => {
        if (stopped || !deferred.has(workId)) return;
        schedule(Math.min(400, Math.max(50, initialDelayMs)), flushDeferred);
      })
    : () => {};

  schedule(Math.max(0, initialDelayMs), () => runQueue(null));

  return {
    stop() {
      stopped = true;
      clearTimeout(timer);
      timer = null;
      deferred.clear();
      dropCleanCache(base);
      unsub();
    },
  };
}

