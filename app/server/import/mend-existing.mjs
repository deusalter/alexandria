// Repair stored chapters only, keeping the prior text beside the source.
import fs from 'node:fs/promises';
import path from 'node:path';
import zlib from 'node:zlib';
import { promisify } from 'node:util';
import {
  atomicWriteFile,
  atomicWriteJson,
  readJsonIfExists,
  safeResolve,
} from '../fs-atomic.mjs';
import { notifyArchiveChanged } from '../archive.mjs';
import { isOnlineOnly, isSyncedFolder } from '../check/files.mjs';
import { computeSourceHash, withWorkLock } from './common.mjs';
import { mendScanFaultsInBook } from './mend-scan.mjs';
import { mendBrokenWordsInBook } from './mend-words.mjs';
import { wordsOfBook } from './same-words.mjs';
import { replaySpanOnChapter } from './mend-places.mjs';
import { archiveQueueKey, enqueueWrite, getState, putState } from '../writes.mjs';
import { getExclusions, setExclusion } from '../memory/privacy.mjs';

const gzipAsync = promisify(zlib.gzip);
const gunzipAsync = promisify(zlib.gunzip);

const BACKUP_FILE = 'as-it-was.json.gz';
const JOURNAL_FILE = '.mend-journal.json';
const CACHE_VERSION = 1;
const LOCK_CODES = new Set(['EBUSY', 'EPERM', 'EACCES', 'EAGAIN']);

const QUICK_LOOK_RE = /[\u00AC\u00AD\uFB00-\uFB06^]|[-\u2010\u2011][ \t]+|[ \t]{2,}|[ \t]+[,;?!:]|\b(?:tlie|tliat|witli|liis|liad|liave|tliis|tlien|tliere|wliich|wlien|wliere)\b/i;
const BARE_NUM_RE = /^\s*(?:[-—–[\]().]*\s*\d{1,4}\s*[-—–[\]().]*|(?:page|p\.)\s*\d{1,4})\s*$/i;
const KNOWN_BOOK_FILES = new Set(['meta.json', 'story.json', 'knows-left-out.json', BACKUP_FILE, JOURNAL_FILE]);

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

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
      if (b.kind === 'verse' || b.kind === 'code' || b.kind === 'table' || b.kind === 'image' || b.kind === 'break') continue;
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
      if (!updateStatePlaces({ [key]: value }, workId, new Map([[id, '']]))) refuseJoinTarget.add(id);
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
  // No whole-file rewrites of shared stores to move a single reference.
  const external = [
    path.join(bookDir, 'story.json'), path.join(bookDir, 'knows-left-out.json'),
    safeResolve(base, 'memory', 'yours', 'words.jsonl'), safeResolve(base, 'proposals', 'notes.jsonl'),
    ...await listJsonFiles(safeResolve(base, 'scholar', 'quotations')),
  ];
  for (const file of external) {
    const found = new Set();
    if (blockRe) collectBlockRefsInString(await readTextOrNull(file), blockRe, found);
    for (const id of found) protectedChapters.add(id.split(':')[0]);
  }

  if (meta?.moved && typeof meta.moved === 'object') {
    for (const v of Object.values(meta.moved)) {
      if (typeof v === 'string' && v.includes(':')) refuseRemove.add(v);
    }
  }

  const readOnlyFiles = await listJsonFiles(safeResolve(base, 'reading', 'sessions'), '.jsonl');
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
    notesPath, notesRaw, noteRecords, state, protectedChapters };
}
function updateStatePlaces(state, workId, mergedMap) {
  const next = {};
  const map = p => typeof p === 'string' ? mergedMap.get(p) ?? p
    : mergedMap.has(p?.block) ? { ...p, block: mergedMap.get(p.block) } : p;
  for (const key of ['place.' + workId, 'last.' + workId, 'bookmarks.' + workId, 'last.reader', 'visiting']) {
    if (!(key in state)) continue;
    const value = state[key], mapped = Array.isArray(value) ? value.map(map) : map(value);
    if (JSON.stringify(mapped) !== JSON.stringify(value)) next[key] = mapped;
  }
  return Object.keys(next).length ? next : null;
}

export async function recoverPendingMends(archiveDir) {
  const booksDir = safeResolve(archiveDir, 'books');
  const entries = await fs.readdir(booksDir, { withFileTypes: true });
  let recovered = 0;
  for (const ent of entries) {
    if (!ent.isDirectory() || ent.name.startsWith('.')) continue;
    const bookDir = path.join(booksDir, ent.name);
    const journalPath = path.join(bookDir, JOURNAL_FILE);
    const journal = await readJsonIfExists(journalPath, null);
    if (!journal) continue;
    await withWorkLock(path.resolve(bookDir), async () => {
      const stillThere = await readJsonIfExists(journalPath, null);
      if (!stillThere) return;
      const backupPath = path.join(bookDir, BACKUP_FILE);
      const gz = await fs.readFile(backupPath);
      const backup = JSON.parse((await gunzipAsync(gz)).toString('utf8'));
      await applyBackupRestore(archiveDir, ent.name, bookDir, backup, { markDeclined: stillThere.phase === 'undo' });
      await fs.rm(journalPath, { force: true });
      recovered++;
    });
  }
  return recovered;
}

const anchorKeys = ['target', 'block', 'start', 'end', 'quote', 'to', 'until', 'was'];
const conflict = () => Object.assign(new Error('A mark or chapter changed. The book was left alone.'), { statusCode: 409 });

// Keep later annotations and edits to their commentary. Restore only the old
// coordinates of unchanged marks. New selections must be unique in the old text.
function undoNotes(current, backup) {
  if (!current || current === backup.notesRawBefore) return current;
  if (current === backup.notesAfter) return backup.notesRawBefore ?? current;
  const byId = raw => new Map((raw || '').split('\n').filter(Boolean).map(line => {
    const note = JSON.parse(line);
    return [note.id, note];
  }));
  const before = byId(backup.notesRawBefore), after = byId(backup.notesAfter);
  const chapters = new Map(Object.values(backup.chaptersBefore).map(raw => {
    const ch = JSON.parse(raw);
    return [ch.id, ch.blocks.map(b => ({ id: b.id, textId: ch.id, words: b.text || '' }))];
  }));
  return current.split('\n').map(line => {
    if (!line.trim()) return line;
    const n = JSON.parse(line), prev = before.get(n.id), moved = after.get(n.id);
    const id = n.target || n.block, parts = chapters.get(id?.split(':')[0]);
    if (!parts) return line;
    if (prev && moved && anchorKeys.every(k => JSON.stringify(n[k]) === JSON.stringify(moved[k]))) {
      for (const k of anchorKeys) {
        if (k in prev) n[k] = prev[k];
        else delete n[k];
      }
    } else {
      if (!n.quote || n.to) throw conflict();
      const index = wordsOfBook(parts);
      if (!index.once(n.quote)) throw conflict();
      const hit = index.find(n.quote, id);
      if (!hit || hit.why || !hit.target) throw conflict();
      n[n.target ? 'target' : 'block'] = hit.target;
      n.start = hit.start; n.end = hit.end; n.quote = hit.quote;
    }
    return JSON.stringify(n);
  }).join('\n');
}

async function applyBackupRestore(archiveDir, workId, bookDir, backup, { markDeclined = true } = {}) {
  if (backup.workId !== workId || backup.version !== CACHE_VERSION) throw new Error('The backup does not match this book.');
  const textDir = path.join(bookDir, 'text');
  for (const [filename, rawText] of Object.entries(backup.chaptersBefore || {})) {
    if (path.basename(filename) !== filename || !filename.endsWith('.json')) throw new Error('Invalid chapter.');
    await withLockRetry(() => atomicWriteFile(safeResolve(textDir, filename), rawText, 'utf8'));
  }

  const metaPath = path.join(bookDir, 'meta.json');
  const curMeta = (await readJsonIfExists(metaPath, null)) || {};
  const restoredMeta = { ...curMeta, ...(backup.metaBefore || {}) };
  delete restoredMeta.scanMended;
  if (markDeclined) restoredMeta.scanMendedDeclined = true;
  if (!backup.metaBefore?.moved) delete restoredMeta.moved;
  await withLockRetry(() => atomicWriteJson(metaPath, restoredMeta));

  const notesPath = safeResolve(archiveDir, 'notes', workId + '.jsonl');
  await enqueueWrite(archiveQueueKey(archiveDir, 'notes'), async () => {
    const current = await readTextOrNull(notesPath);
    const restored = undoNotes(current, backup);
    if (current !== restored) await withLockRetry(() => atomicWriteFile(notesPath, restored, 'utf8'));
  });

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
export async function mendExistingBook(archiveDir, workId, { dryRun = false, force = false, cancelled = () => false } = {}) {
  const base = path.resolve(archiveDir);
  const booksRoot = safeResolve(base, 'books');
  const bookDir = safeResolve(booksRoot, String(workId || ''));
  if (path.dirname(bookDir) !== booksRoot) throw Object.assign(new Error('Invalid work id.'), { statusCode: 400 });

  return withWorkLock(path.resolve(bookDir), async () => {
    const journalPath = path.join(bookDir, JOURNAL_FILE);
    if (await readJsonIfExists(journalPath, null)) {
      return { status: 'skipped', why: 'pending' };
    }

    const metaPath = path.join(bookDir, 'meta.json');
    const meta = await withLockRetry(() => readJsonIfExists(metaPath, null));
    const why = ineligibleReason(meta, { force });
    if (why) return { status: 'skipped', why, count: 0, chaptersMended: 0, notesMoved: 0, notesNotPlaceable: 0 };

    const textDir = path.join(bookDir, 'text');
    const inCloud = isSyncedFolder(base);
    const names = (await fs.readdir(textDir)).filter((f) => f.endsWith('.json')).sort((a, b) => a.localeCompare(b, 'en', { numeric: true }));
    if (meta.id !== workId || !names.length) return { status: 'skipped', why: 'empty', count: 0, chaptersMended: 0, notesMoved: 0, notesNotPlaceable: 0 };

    // Never force cloud download of online-only chapter files.
    for (const name of names) {
      const st = await fs.lstat(path.join(textDir, name)).catch(() => null);
      if (!st?.isFile() || isOnlineOnly(st, inCloud)) {
        return { status: 'skipped', why: 'online-only', count: 0, chaptersMended: 0, notesMoved: 0, notesNotPlaceable: 0 };
      }
    }

    const origFiles = [];
    for (const name of names) {
      const raw = await withLockRetry(() => fs.readFile(path.join(textDir, name), 'utf8'));
      let data;
      try { data = JSON.parse(raw.replace(/^\uFEFF/, '')); } catch { return { status: 'skipped', why: 'unreadable', count: 0, chaptersMended: 0, notesMoved: 0, notesNotPlaceable: 0 }; }
      origFiles.push({ filename: name, raw, data });
    }

    // Quick-look filter: books with no candidate faults are only remembered as looked at.
    if (!chaptersNeedMendLook(origFiles.map((f) => f.data))) {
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

    // Clone chapters & meta into memory and run the two menders with strict block-ID preservation and reference guards.
    const metaCopy = structuredClone(meta);
    const builtTexts = origFiles.map((f) => ({ filename: f.filename, data: structuredClone(f.data) }));
    const report = { removed: new Set(), ops: [] };

    const canRemoveBlock = (b) => !refs.refuseRemove.has(b.id);
    const canMergeBlocks = (_prev, next) => !refs.refuseJoinTarget.has(next.id);

    const scanRes = mendScanFaultsInBook(metaCopy, builtTexts, { preserveBlockIds: true, canRemoveBlock, canMergeBlocks, report });
    const wordRes = mendBrokenWordsInBook(metaCopy, builtTexts, { preserveBlockIds: true, canRemoveBlock, canMergeBlocks, report });
    const rawCount = scanRes.count + wordRes.count;

    if (rawCount === 0) {
      return { status: 'skipped', why: 'clean', count: 0, chaptersMended: 0, notesMoved: 0, notesNotPlaceable: 0 };
    }

    // Group ops by chapter and dry-run EVERY note/mark/word/proposal/quotation placement!
    const opsByChapter = new Map();
    for (const op of report.ops) {
      if (!opsByChapter.has(op.chId)) opsByChapter.set(op.chId, []);
      opsByChapter.get(op.chId).push(op);
    }

    const blocksByChapter = files => new Map(files.map(({ data }) => [data.id, new Map(data.blocks.map(b => [b.id, b]))]));
    const oldBlocksByChapter = blocksByChapter(origFiles), newBlocksByChapter = blocksByChapter(builtTexts);
    const unplaceableChapters = new Set(refs.protectedChapters);
    let notesNotPlaceable = 0;

    // Helper: check & remap any single record `{ target, start, end, quote, to, until }`.
    const testPlacement = (rec) => {
      const target = String(rec.target || rec.block || '');
      const chId = target.split(':')[0];
      const chOps = opsByChapter.get(chId);
      if (!chOps || !chOps.length) return { unchanged: true };
      const placed = replaySpanOnChapter(target, rec.start, rec.end, rec.quote, {
        oldBlocksById: oldBlocksByChapter.get(chId),
        newBlocksById: newBlocksByChapter.get(chId),
        ops: chOps,
        toId: typeof rec.to === 'string' && rec.to.startsWith(`${chId}:`) ? rec.to : null,
        until: Number.isInteger(rec.until) ? rec.until : null,
      });
      if (!placed) {
        unplaceableChapters.add(chId);
        notesNotPlaceable++;
        return null;
      }
      return placed;
    };

    // Dry-run notes (`notes/<workId>.jsonl`)
    const plannedNoteUpdates = new Map(); // lineIdx -> updatedObj
    for (const { lineIdx, obj } of refs.noteRecords) {
      const target = String(obj.target || obj.block || '');
      if (/:fn\d+$/.test(target)) {
        // Footnote mark: verify footnote paragraph still holds quote or skip chapter.
        const chId = target.split(':')[0];
        if (opsByChapter.has(chId)) {
          const ch = builtTexts.find((t) => t.data.id === chId)?.data;
          const fn = ch?.footnotes?.find((f) => f.id === target);
          if (!fn || !(fn.paragraphs || []).join('\n').includes(obj.quote)) {
            unplaceableChapters.add(chId);
            notesNotPlaceable++;
          }
        }
        continue;
      }
      const placed = testPlacement(obj);
      if (placed && !placed.unchanged) {
        const nextObj = { ...obj };
        const prevPlace = obj.was || {
          textId: obj.textId || target.split(':')[0],
          target,
          start: obj.start,
          end: obj.end,
          ...(obj.quote !== placed.quote ? { quote: obj.quote } : {}),
        };
        if (obj.target) nextObj.target = placed.target;
        if (obj.block) nextObj.block = placed.target;
        nextObj.start = placed.start;
        nextObj.end = placed.end;
        nextObj.quote = placed.quote;
        if (placed.clearTo) { delete nextObj.to; delete nextObj.until; }
        else if (placed.to) { nextObj.to = placed.to; nextObj.until = placed.until; }
        if (
          nextObj.target !== obj.target ||
          nextObj.block !== obj.block ||
          nextObj.start !== obj.start ||
          nextObj.end !== obj.end ||
          nextObj.to !== obj.to || nextObj.until !== obj.until || nextObj.quote !== obj.quote
        ) {
          nextObj.was = prevPlace;
          plannedNoteUpdates.set(lineIdx, { chId: target.split(':')[0], obj: nextObj });
        }
      }

    }
    // Roll back any chapter that had even one unplaceable mark/note!
    const changedChapters = [];
    let safeMendCount = 0;
    const safeMergedMap = new Map(); // fromId -> final intoId
    for (let i = 0; i < origFiles.length; i++) {
      const chId = origFiles[i].data.id;
      if (unplaceableChapters.has(chId)) {
        builtTexts[i].data = origFiles[i].data;
        continue;
      }
      const chOps = opsByChapter.get(chId) || [];
      const newRaw = JSON.stringify(builtTexts[i].data, null, 2) + '\n';
      if (newRaw !== origFiles[i].raw && chOps.length > 0) {
        changedChapters.push({ filename: origFiles[i].filename, chId, oldRaw: origFiles[i].raw, newRaw, chars: builtTexts[i].data.chars });
        for (const op of chOps) {
          safeMendCount += op.type === 'edit' ? op.edits.length : 1;
          if (op.type === 'merge') safeMergedMap.set(op.fromId, op.intoId);
        }
      }
    }
    // Resolve chained merges (A <- B <- C => B->A, C->A)
    for (const [k, v] of safeMergedMap) {
      let cur = v;
      while (safeMergedMap.has(cur)) cur = safeMergedMap.get(cur);
      safeMergedMap.set(k, cur);
    }

    if (!changedChapters.length) {
      const why = notesNotPlaceable ? 'unplaceable' : refs.protectedChapters.size ? 'referenced' : 'clean';
      return { status: 'skipped', why, count: 0, chaptersMended: 0, notesMoved: 0, notesNotPlaceable };
    }

    // Count safe note updates (excluding rolled-back chapters).
    const safeNoteLines = refs.notesRaw ? refs.notesRaw.split('\n') : null;
    let notesMoved = 0;
    if (safeNoteLines) {
      for (const [lineIdx, entry] of plannedNoteUpdates) {
        if (unplaceableChapters.has(entry.chId)) continue;
        safeNoteLines[lineIdx] = JSON.stringify(entry.obj);
        notesMoved++;
      }
    }

    const result = { status: 'mended', count: safeMendCount, chaptersMended: changedChapters.length, notesMoved, notesNotPlaceable };
    if (dryRun) return result;

    // Privacy closure: if either half of a joined paragraph is closed, the surviving joined paragraph MUST be closed!
    const isClosedBlock = (id) => {
      if (refs.excludedBlocks.has(id)) return true;
      const chId = id.split(':')[0];
      if ((refs.excludedContainers.has(workId) || refs.excludedContainers.has(chId)) && !refs.allowedBlocks.has(id)) return true;
      return false;
    };
    const exclusionsToAdd = [...new Set([...safeMergedMap]
      .filter(([from, into]) => isClosedBlock(from) && !isClosedBlock(into)).map(([, into]) => into))];

    // Prepare updated meta, state, story, knows-left-out.
    const nextMoved = { ...(meta.moved || {}) };
    for (const [k, v] of Object.entries(nextMoved)) {
      if (safeMergedMap.has(v)) nextMoved[k] = safeMergedMap.get(v);
    }
    for (const [fromId, intoId] of safeMergedMap) nextMoved[fromId] = intoId;

    const changedCharsById = new Map(changedChapters.map((c) => [c.chId, c.chars]));
    const nextToc = Array.isArray(meta.toc) ? structuredClone(meta.toc) : meta.toc;
    const syncToc = (nodes) => {
      if (!Array.isArray(nodes)) return;
      for (const n of nodes) {
        if (n?.textId && changedCharsById.has(n.textId)) n.chars = changedCharsById.get(n.textId);
        if (Array.isArray(n?.children)) syncToc(n.children);
      }
    };
    syncToc(nextToc);

    const nextMeta = {
      ...meta,
      ...(nextToc ? { toc: nextToc } : {}),
      ...(Object.keys(nextMoved).length ? { moved: nextMoved } : {}),
      scanMended: { count: safeMendCount, at: new Date().toISOString(), version: CACHE_VERSION },
    };
    delete nextMeta.scanMendedDeclined;

    const statePatch = safeMergedMap.size ? updateStatePlaces(refs.state, workId, safeMergedMap) : null;
    const stateBefore = statePatch ? Object.fromEntries(Object.keys(statePatch).map((k) => [k, refs.state[k]])) : null;

      const backupPayload = {
      version: CACHE_VERSION,
      workId,
      at: nextMeta.scanMended.at,
      metaBefore: {
        ...(Array.isArray(meta.toc) ? { toc: meta.toc } : {}),
        ...(meta.moved ? { moved: meta.moved } : {}),
      },
      chaptersBefore: Object.fromEntries(changedChapters.map((c) => [c.filename, c.oldRaw])),
      chapterHashes: Object.fromEntries(changedChapters.map(c => [c.filename, computeSourceHash(c.newRaw)])),
      notesRawBefore: refs.notesRaw,
      ...(stateBefore ? { stateBefore } : {}),
      ...(exclusionsToAdd.length ? { exclusionsAdded: exclusionsToAdd } : {}),
    };
    backupPayload.notesAfter = safeNoteLines?.join('\n') ?? null;
    backupPayload.stateAfter = statePatch;
    if (cancelled()) return { status: 'skipped', why: 'busy' };
    const gzBuf = await gzipAsync(Buffer.from(JSON.stringify(backupPayload), 'utf8'));
    await withLockRetry(() => atomicWriteFile(path.join(bookDir, BACKUP_FILE), gzBuf));

    if (JSON.stringify(await readJsonIfExists(metaPath, null)) !== JSON.stringify(meta)) throw conflict();
    if (await readTextOrNull(refs.notesPath) !== refs.notesRaw) throw conflict();
    for (const ch of changedChapters) {
      if (await readTextOrNull(safeResolve(textDir, ch.filename)) !== ch.oldRaw) throw conflict();
    }
    if (cancelled()) return { status: 'skipped', why: 'busy' };
    await withLockRetry(() => atomicWriteJson(journalPath, { phase: 'swapping', workId, at: nextMeta.scanMended.at }));

    try {
      for (const intoId of exclusionsToAdd) {
        await withLockRetry(() => setExclusion(base, intoId, true, { kind: 'block' }));
      }
      for (const ch of changedChapters) {
        await withLockRetry(() => atomicWriteFile(safeResolve(textDir, ch.filename), ch.newRaw, 'utf8'));
      }
      await withLockRetry(() => atomicWriteJson(metaPath, nextMeta));

      if (notesMoved > 0 && safeNoteLines) {
        await enqueueWrite(archiveQueueKey(base, 'notes'), async () => {
          if (await readTextOrNull(refs.notesPath) !== refs.notesRaw) throw conflict();
          await withLockRetry(() => atomicWriteFile(refs.notesPath, safeNoteLines.join('\n'), 'utf8'));
        });
      }
      if (statePatch) {
        for (const [key, value] of Object.entries(statePatch)) {
          const { state } = await getState(base);
          if (JSON.stringify(state[key]) !== JSON.stringify(stateBefore[key])) throw conflict();
          await withLockRetry(() => putState(base, { key, value }));
        }
      }
    } catch (err) {
      // Roll back completely on any failure during swap so book is never half-mended!
      await applyBackupRestore(base, workId, bookDir, backupPayload, { markDeclined: false });
      await fs.rm(journalPath, { force: true });
      if (err?.code === 'MEND_LOCKED') {
        return { status: 'skipped', why: 'locked', count: 0, chaptersMended: 0, notesMoved: 0, notesNotPlaceable: 0 };
      }
      throw err;
    }

    await fs.rm(journalPath, { force: true });
    await notifyArchiveChanged(base, [`books/${workId}`, ...(notesMoved > 0 ? ['notes'] : [])]).catch(() => {});

    return result;
  });
}

/** One Step back ("As it was"): restores exact prior chapters, metadata, notes, and places from `as-it-was.json.gz`. */
export async function restoreBookAsItWas(archiveDir, workId) {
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
    const journalPath = path.join(bookDir, JOURNAL_FILE);
    const meta = await readJsonIfExists(path.join(bookDir, 'meta.json'), null);
    if (!meta?.scanMended || backup.at !== meta.scanMended.at || backup.workId !== workId) throw conflict();
    for (const [name, hash] of Object.entries(backup.chapterHashes)) {
      const raw = await readTextOrNull(safeResolve(bookDir, 'text', name));
      if (raw === null || computeSourceHash(raw) !== hash) throw conflict();
    }
    undoNotes(await readTextOrNull(safeResolve(base, 'notes', workId + '.jsonl')), backup);
    await atomicWriteJson(journalPath, { phase: 'undo', workId });
    await applyBackupRestore(base, workId, bookDir, backup, { markDeclined: true });
    await fs.rm(journalPath, { force: true });
    await fs.rm(backupPath, { force: true }).catch(() => {});
    await notifyArchiveChanged(base, [`books/${workId}`, 'notes']).catch(() => {});
    return { ok: true, restored: true };
  });
}
