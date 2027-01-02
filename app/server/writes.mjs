import { ranges, span } from '../ui/reader/annotation-ranges.js';
import { given } from '../ui/desk/withheld.js'; // an id goes to agents, so it is made of the title as they are given it
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import {
  safeResolve,
  ensureDir,
  atomicWriteFile,
  atomicWriteJson,
  areSameFile,
  copyToTrash,
  moveToTrash,
  trashNameStart,
  renameWithRetry,
  annotationRevision,
  contentRevision,
  readJsonIfExists,
  slugify,
  todayIso,
  wordCount,
  stillHolds,
  untilKept,
} from './fs-atomic.mjs';
import { getActiveArchiveIndex } from './archive.mjs';
import { cleanClientKey, lookupClientKey, rememberClientKey } from './idempotency.mjs';
import { idBeside, noteIds } from './note-ids.mjs';
import { formerFiles } from './manuscripts/former-files.mjs';
import { chapterNameBeside, fileOwners, formatChapterId, formatChapterKey, lastNumberIn, numberInName } from './manuscripts/paths.mjs';
import { markUids } from './sync/merge.mjs';
import { isSyncTempFile, parseConflictFilename } from './sync/names.mjs';
import { bringingBack, removedMarkName } from './sync/removed.mjs';
import { isKeptFromObsidian } from './sync/pages.mjs';
import { acknowledgeLocalFileChange } from './sync/identical-hold.mjs';
import { wordsIn } from '../ui/studio/count.js';
import { getExclusions, loadArchiveExclusionMap, matchExclusion, setExclusion, takenEntryIds } from './memory/privacy.mjs';
import { withArchiveLock } from './memory/lock.mjs';
import { areDeeds, laid } from '../ui/js/laid.js';

const ALLOWED_ANNOTATION_KINDS = new Set([
  'mark',
  'note',
  'highlight',
  'crossref',
  'objection',
  'question',
]);

const ALLOWED_MANUSCRIPT_KINDS = new Set(['novel', 'essay', 'essays', 'film', 'screenplay', 'paper', 'stories', 'book']);
const FORBIDDEN_STATE_KEYS = new Set(['__proto__', 'constructor', 'prototype', '_rev']);

const writeQueues = new Map();

/**
 * Serialize async write operations sharing a resource key so concurrent
 * read-modify-write sequences never interleave or drop updates.
 */
export function enqueueWrite(key, fn) {
  const k = String(key).toLowerCase();
  const prev = writeQueues.get(k) || Promise.resolve();
  const run = prev.then(() => fn());
  const tail = run
    .then(
      () => {},
      () => {}
    )
    .finally(() => {
      if (writeQueues.get(k) === tail) {
        writeQueues.delete(k);
      }
    });
  writeQueues.set(k, tail);
  return run;
}

export function archiveQueueKey(archiveDir, scope) {
  const resolved = path.resolve(archiveDir);
  return `${resolved.toLowerCase()}::${String(scope).toLowerCase()}`;
}

function httpError(statusCode, message) {
  const err = new Error(message);
  err.statusCode = statusCode;
  return err;
}

function conflictError(currentRevision, currentText, message = 'This chapter changed since you opened it.') {
  const err = httpError(409, message);
  err.conflict = true;
  err.currentRevision = currentRevision;
  err.currentText = currentText;
  return err;
}

function annotationConflictError(currentObj, currentRev, message = 'This note changed since you opened it.') {
  const err = httpError(409, message);
  err.conflict = true;
  err.currentRev = currentRev;
  err.annotation = { ...currentObj, rev: currentRev };
  return err;
}

async function trashAnnotationLine(archiveDir, workId, id, rawLine, { removed = false } = {}) {
  const trashDir = safeResolve(archiveDir, '.trash');
  const { start, end } = removedMarkName(workId, id);
  const trashPath = safeResolve(trashDir, `${trashNameStart(!removed)}${start}${removed ? end : end.replace('__removed', '')}`);
  await atomicWriteFile(trashPath, `${rawLine}\n`, 'utf8');
  return trashPath;
}

async function readTextIfExists(filePath) {
  try {
    return await fs.readFile(filePath, 'utf8');
  } catch (err) {
    if (err && err.code === 'ENOENT') return null;
    throw err;
  }
}

async function safeUnlink(filePath) {
  if (!filePath) return;
  try {
    await fs.unlink(filePath);
  } catch {}
}

function assertObject(value, label = 'Request body') {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw httpError(400, `${label} must be a JSON object.`);
  }
}

function splitParagraphs(text) {
  return String(text || '')
    .replace(/\r\n/g, '\n')
    .split(/\n{2,}/)
    .map((p) => p.trim())
    .filter(Boolean);
}

async function pathExists(filePath) {
  try {
    await fs.access(filePath);
    return true;
  } catch {
    return false;
  }
}

async function listDirEntries(dirPath) {
  try {
    return await fs.readdir(dirPath, { withFileTypes: true });
  } catch (err) {
    if (err && err.code === 'ENOENT') return [];
    throw err;
  }
}

function isSafeIdSegment(value) {
  return typeof value === 'string' && /^[a-z0-9][a-z0-9._-]*$/i.test(value) && !value.includes('..');
}

function isValidIsoDate(str) {
  if (typeof str !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(str)) return false;
  const [y, m, d] = str.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  return (
    dt.getUTCFullYear() === y &&
    dt.getUTCMonth() === m - 1 &&
    dt.getUTCDate() === d
  );
}

function yamlScalar(value) {
  const s = String(value ?? '');
  if (
    s === '' ||
    /^\s|\s$/.test(s) ||
    /[:#\r\n"'{}[\],&*!?|>%@`\\]/.test(s) ||
    /^[-?]\s/.test(s) ||
    /^(true|false|yes|no|on|off|null|~|[+-]?\d+(\.\d+)?)$/i.test(s)
  ) {
    return JSON.stringify(s);
  }
  return s;
}

function readJsonlLines(raw) {
  const lines = String(raw || '')
    .replace(/\r\n/g, '\n')
    .split('\n')
    .filter((line) => line.trim().length > 0);
  const items = [];
  for (const line of lines) {
    try {
      items.push({ raw: line, obj: JSON.parse(line) });
    } catch {
      // Preserve unreadable lines rather than silently discarding user data.
      items.push({ raw: line, obj: null });
    }
  }
  return items;
}

async function resolveWorkIdForAnnotation(archiveDir, textId, explicitWorkId) {
  if (explicitWorkId !== undefined && explicitWorkId !== null && explicitWorkId !== '') {
    if (typeof explicitWorkId !== 'string' || !isSafeIdSegment(explicitWorkId)) {
      throw httpError(400, 'Invalid workId.');
    }
    const metaPath = safeResolve(archiveDir, 'books', explicitWorkId, 'meta.json');
    if (await pathExists(metaPath)) {
      return explicitWorkId;
    }
    if (!textId) {
      throw httpError(404, 'Work not found.');
    }
  }

  if (!textId) {
    throw httpError(400, 'textId or workId is required.');
  }
  if (typeof textId !== 'string' || !textId.trim()) {
    throw httpError(400, 'Invalid textId.');
  }

  // Fast path 1: check active SQLite index (O(1) lookup)
  try {
    const idx = getActiveArchiveIndex(archiveDir);
    if (idx && !idx.closed && idx.db) {
      const row = idx.db.prepare('SELECT work_id FROM texts WHERE id = ? LIMIT 1').get(textId);
      if (row && typeof row.work_id === 'string' && isSafeIdSegment(row.work_id)) {
        return row.work_id;
      }
    }
  } catch {
    // Fall through to disk lookup if index is unavailable
  }

  const booksDir = safeResolve(archiveDir, 'books');
  const checkBookDir = async (workDirName) => {
    if (!isSafeIdSegment(workDirName)) return null;
    const workDir = safeResolve(booksDir, workDirName);
    const meta = await readJsonIfExists(safeResolve(workDir, 'meta.json'), null);
    if (meta) {
      const textLists = [meta.textIds, meta.anchorTexts];
      for (const list of textLists) {
        if (Array.isArray(list) && list.includes(textId)) {
          return isSafeIdSegment(meta.id) ? meta.id : workDirName;
        }
      }
    }
    const textDir = safeResolve(workDir, 'text');
    const numMatch = /-(\d+)$/.exec(textId);
    if (numMatch) {
      const guessFile = `${String(Number(numMatch[1])).padStart(3, '0')}.json`;
      const guessJson = await readJsonIfExists(safeResolve(textDir, guessFile), null);
      if (guessJson && guessJson.id === textId) {
        return meta && isSafeIdSegment(meta.id) ? meta.id : workDirName;
      }
    }
    const textFiles = await listDirEntries(textDir);
    const textSiblings = textFiles.filter((e) => e.isFile()).map((e) => e.name);
    for (const tf of textFiles) {
      if (!tf.isFile() || !tf.name.endsWith('.json')) continue;
      if (isSyncTempFile(tf.name) || parseConflictFilename(tf.name, textSiblings, { allowAmbiguous: true }) !== null) {
        continue;
      }
      const tJson = await readJsonIfExists(safeResolve(textDir, tf.name), null);
      if (tJson && tJson.id === textId) {
        return meta && isSafeIdSegment(meta.id) ? meta.id : workDirName;
      }
    }
    return null;
  };

  // Fast path 2: check direct candidate book folder from `t-<slug>-<n>` before scanning every book
  const checkedDirs = new Set();
  if (textId.startsWith('t-')) {
    const noT = textId.slice(2);
    const lastDash = noT.lastIndexOf('-');
    const stem = lastDash > 0 ? noT.slice(0, lastDash) : noT;
    for (const cand of [`w-${stem}`, stem]) {
      if (!isSafeIdSegment(cand) || checkedDirs.has(cand)) continue;
      checkedDirs.add(cand);
      const found = await checkBookDir(cand);
      if (found) return found;
    }
  }

  const entries = await listDirEntries(booksDir);
  for (const entry of entries) {
    if (!entry.isDirectory()) continue;
    const workDirName = entry.name;
    if (checkedDirs.has(workDirName)) continue;
    const found = await checkBookDir(workDirName);
    if (found) return found;
  }

  throw httpError(404, 'Text not found.');
}

const restoredTrash = new Map();

async function nextAnnotationId(archiveDir) {
  const notesDir = safeResolve(archiveDir, 'notes');
  const entries = await listDirEntries(notesDir);
  const used = [];

  for (const entry of entries) {
    if (!entry.isFile() || !entry.name.endsWith('.jsonl')) continue;
    const filePath = safeResolve(notesDir, entry.name);
    let raw = '';
    try {
      raw = await fs.readFile(filePath, 'utf8');
    } catch (err) {
      if (err && err.code === 'ENOENT') continue;
      throw err;
    }
    for (const { raw: line, obj } of readJsonlLines(raw)) {
      // A line that is torn keeps its number as well.
      if (obj) used.push(obj.id);
      else used.push(...[...line.matchAll(/"id"\s*:\s*"(a-[a-z0-9-]+)"/gi)].map((found) => found[1]));
    }
  }
  return noteIds(used)();
}

async function findAnnotationFile(archiveDir, id) {
  const notesDir = safeResolve(archiveDir, 'notes');
  const entries = await listDirEntries(notesDir);
  const allFileNames = entries.filter((e) => e.isFile()).map((e) => e.name);
  const files = entries
    .filter(
      (e) =>
        e.isFile() &&
        e.name.endsWith('.jsonl') &&
        !isSyncTempFile(e.name) &&
        parseConflictFilename(e.name, allFileNames, { allowAmbiguous: true }) === null
    )
    .map((e) => e.name)
    .sort();

  for (const fileName of files) {
    const filePath = safeResolve(notesDir, fileName);
    let raw = '';
    try {
      raw = await fs.readFile(filePath, 'utf8');
    } catch (err) {
      if (err && err.code === 'ENOENT') continue;
      throw err;
    }
    const items = readJsonlLines(raw);
    const index = items.findIndex((x) => x.obj && x.obj.id === id);
    if (index !== -1) {
      return { filePath, raw, items, index };
    }
  }
  return null;
}

// Notes that named themselves when they were sent, so that one whose answer was lost is not made twice: key -> { id, note },
// the words as this sender last wrote them. One that has others is somebody's by now, and what is sent again is then a note
// of its own beside it.
const madeNotes = new Map();
const MADE_NOTES_KEPT = 1000;
const madeKeyOf = (archiveDir, { key }) => (typeof key === 'string' && key && key.length <= 128 ? `${path.resolve(archiveDir)}\n${key}` : null);

/**
 * The note that some words were in when they were sent the first time, when nobody remembers under which name: one on the
 * very same words of the book. Of several, a private one, for it may have been that: first one that has a rule of its own,
 * since this stays when the book is opened to agents again.
 */
async function sentAs(archiveDir, { workId, textId, target, start, end }, lines) {
  const there = [];
  for (const line of lines) {
    try {
      const a = JSON.parse(line);
      if (/^a-[a-z0-9-]{1,120}$/i.test(a?.id) && (a.textId || null) === textId && (a.target ?? a.block) === target && a.start === start && a.end === end) there.push(a.id);
    } catch {}
  }
  if (there.length < 2) return there[0] || null;
  const exclusions = await getExclusions(archiveDir);
  const own = { ...exclusions, items: exclusions.items.filter((x) => /^a-/i.test(x.ref)) };
  const shut = (rules) => there.find((id) => matchExclusion(rules, id, { workId, textId, kind: 'note' }));
  return shut(own) || shut(exclusions) || there[0];
}

export async function createAnnotation(archiveDir, body) {
  assertObject(body);
  const madeKey = madeKeyOf(archiveDir, body);

  const textId = body.textId !== undefined && body.textId !== null && body.textId !== ''
    ? String(body.textId).trim()
    : null;
  if (typeof body.quote !== 'string') {
    throw httpError(400, 'quote must be a string.');
  }

  const rawKind = body.kind === undefined || body.kind === null || body.kind === ''
    ? 'note'
    : body.kind;
  if (typeof rawKind !== 'string' || !ALLOWED_ANNOTATION_KINDS.has(rawKind)) {
    throw httpError(400, 'Invalid annotation kind.');
  }

  return enqueueWrite(archiveQueueKey(archiveDir, 'notes'), () => withArchiveLock(archiveDir, 'notes', () => untilKept(async () => {
    const made = madeKey && madeNotes.get(madeKey);
    const already = made ? await findAnnotationFile(archiveDir, made.id) : null;
    const existing = already?.items[already.index].obj;
    if (existing && [made.note, String(body.note ?? '')].includes(String(existing.note ?? ''))) {
      const fallbackWork = path.basename(already.filePath, '.jsonl');
      return { annotation: { ...existing, rev: annotationRevision(existing, fallbackWork) } };
    }

    const workId = await resolveWorkIdForAnnotation(archiveDir, textId, body.workId);

    let target;
    if (body.block !== undefined && body.block !== null && String(body.block).trim() !== '') {
      const blockStr = String(body.block).trim();
      if (blockStr.includes(':')) {
        target = blockStr;
      } else if (textId) {
        target = `${textId}:${blockStr}`;
      } else {
        target = `${workId}:${blockStr}`;
      }
    } else {
      target = textId || workId;
    }

    const quote = String(body.quote);
    const start = typeof body.start === 'number' && Number.isFinite(body.start) ? body.start : 0;
    const end = typeof body.end === 'number' && Number.isFinite(body.end) ? body.end : quote.length;
    const annotation = {
      id: await nextAnnotationId(archiveDir),
      date: todayIso(),
      kind: rawKind,
      workId,
      textId: textId || null,
      target,
      targetType: target.includes(':') ? 'block' : 'text',
      quote,
      start,
      end,
      note: body.note != null ? String(body.note) : '',
      motifs: Array.isArray(body.motifs) ? body.motifs.map(String) : [],
      links: Array.isArray(body.links) ? body.links.map(String) : [],
      // The id may change in a sync. This never does.
      uids: [crypto.randomUUID()],
    };

    if (body.further !== undefined) {
      const parts = ranges({ ...annotation, further: body.further });
      if (!parts || parts.length < 2) throw httpError(400, 'The ranges do not match the passage.');
      annotation.further = parts.slice(1).map(span);
    }

    const notesPath = safeResolve(archiveDir, 'notes', `${workId}.jsonl`);
    const raw = await readTextIfExists(notesPath);
    const existingLines = (raw || '')
      .replace(/\r\n/g, '\n')
      .split('\n')
      .filter((line) => line.trim().length > 0);

    // Beside a note that these words were in, it is named after that one, so that it is private when that is.
    const beside = made?.id || (body.again === true ? await sentAs(archiveDir, annotation, existingLines) : null);
    if (beside) do annotation.id = idBeside(beside, crypto.randomUUID()); while (await findAnnotationFile(archiveDir, annotation.id));
    existingLines.push(JSON.stringify(annotation));
    await atomicWriteFile(notesPath, existingLines.join('\n') + '\n', 'utf8', { beforeRename: () => stillHolds(notesPath, raw) });
    await acknowledgeLocalFileChange(archiveDir, `notes/${workId}.jsonl`).catch(() => {});
    if (madeKey) {
      madeNotes.set(madeKey, { id: annotation.id, note: annotation.note });
      if (madeNotes.size > MADE_NOTES_KEPT) madeNotes.delete(madeNotes.keys().next().value);
    }

    return { annotation: { ...annotation, rev: annotationRevision(annotation) } };
  })));
}

export async function updateAnnotation(archiveDir, id, body) {
  if (typeof id !== 'string' || !/^a-[a-z0-9-]+$/i.test(id)) {
    throw httpError(400, 'Invalid annotation id.');
  }
  assertObject(body);

  if (body.kind !== undefined) {
    if (typeof body.kind !== 'string' || !ALLOWED_ANNOTATION_KINDS.has(body.kind)) {
      throw httpError(400, 'Invalid annotation kind.');
    }
  }

  const rawExpected =
    body.rev !== undefined
      ? body.rev
      : body.expectedRev !== undefined
        ? body.expectedRev
        : body.baseRevision;
  let checkRev = false;
  let expectedRev = null;
  if (rawExpected !== undefined) {
    if (typeof rawExpected !== 'string' || !rawExpected.trim()) {
      throw httpError(400, 'Annotation revision must be a non-empty string.');
    }
    checkRev = true;
    expectedRev = rawExpected.trim();
  }

  return enqueueWrite(archiveQueueKey(archiveDir, 'notes'), () => withArchiveLock(archiveDir, 'notes', () => untilKept(async () => {
    const found = await findAnnotationFile(archiveDir, id);
    if (!found) {
      throw httpError(404, 'Annotation not found.');
    }

    const { filePath, raw, items, index } = found;
    const workKey = path.basename(filePath, '.jsonl');
    const current = items[index].obj;
    const currentRev = annotationRevision(current, workKey);
    if (checkRev && expectedRev !== currentRev) {
      throw annotationConflictError(current, currentRev);
    }

    const updated = { ...current };
    delete updated.rev;
    if (body.note !== undefined) {
      updated.note = body.note === null ? '' : String(body.note);
    }
    if (body.kind !== undefined) {
      updated.kind = body.kind;
    }

    const nextRaw = JSON.stringify(updated);
    const prevRaw = items[index].raw;
    let trashBackupPath = null;
    if (!checkRev && nextRaw !== prevRaw) {
      trashBackupPath = await trashAnnotationLine(archiveDir, workKey, id, prevRaw);
    }

    items[index] = { raw: nextRaw, obj: updated };
    const output = items.map((x) => x.raw).join('\n') + '\n';
    try {
      await atomicWriteFile(filePath, output, 'utf8', { beforeRename: () => stillHolds(filePath, raw) });
    } catch (writeErr) {
      await safeUnlink(trashBackupPath);
      throw writeErr;
    }
    await acknowledgeLocalFileChange(archiveDir, `notes/${workKey}.jsonl`).catch(() => {});
    const made = madeNotes.get(madeKeyOf(archiveDir, body));
    if (made?.id === id) made.note = String(updated.note ?? '');

    return { annotation: { ...updated, rev: annotationRevision(updated, workKey) } };
  })));
}

export async function deleteAnnotation(archiveDir, id, opts = {}) {
  if (typeof id !== 'string' || !/^a-[a-z0-9-]+$/i.test(id)) {
    throw httpError(400, 'Invalid annotation id.');
  }

  const rawExpected =
    opts && typeof opts === 'object'
      ? (opts.rev !== undefined
          ? opts.rev
          : opts.expectedRev !== undefined
            ? opts.expectedRev
            : opts.baseRevision)
      : undefined;
  let checkRev = false;
  let expectedRev = null;
  if (rawExpected !== undefined) {
    if (typeof rawExpected !== 'string' || !rawExpected.trim()) {
      throw httpError(400, 'Annotation revision must be a non-empty string.');
    }
    checkRev = true;
    expectedRev = rawExpected.trim();
  }

  return enqueueWrite(archiveQueueKey(archiveDir, 'notes'), () => withArchiveLock(archiveDir, 'notes', () => untilKept(async () => {
    const found = await findAnnotationFile(archiveDir, id);
    if (!found) {
      throw httpError(404, 'Annotation not found.');
    }

    const { filePath, raw, items, index } = found;
    const workKey = path.basename(filePath, '.jsonl');
    const current = items[index].obj;
    const currentRev = annotationRevision(current, workKey);
    if (checkRev && expectedRev !== currentRev) {
      throw annotationConflictError(current, currentRev);
    }

    const removedRaw = items[index].raw;
    items.splice(index, 1);

    const linePath = await trashAnnotationLine(archiveDir, workKey, id, removedRaw, { removed: true });
    let trashPath = linePath;
    try {
      if (items.length === 0) {
        await stillHolds(filePath, raw);
        trashPath = (await moveToTrash(archiveDir, filePath)) || linePath;
      } else await atomicWriteFile(filePath, items.map((x) => x.raw).join('\n') + '\n', 'utf8', { beforeRename: () => stillHolds(filePath, raw) });
    } catch (writeErr) {
      await safeUnlink(linePath);
      throw writeErr;
    }
    await acknowledgeLocalFileChange(archiveDir, `notes/${workKey}.jsonl`).catch(() => {});

    return {
      ok: true,
      trash: trashPath ? path.basename(trashPath) : null,
      workId: workKey,
    };
  })));
}

export async function restoreAnnotation(archiveDir, id, opts = {}) {
  if (typeof id !== 'string' || !id.trim()) {
    throw httpError(400, 'Annotation id is required.');
  }
  assertObject(opts);
  const trashName = typeof opts.trash === 'string' ? opts.trash.trim() : '';
  if (!trashName || trashName.includes('/') || trashName.includes('\\') || trashName === '.' || trashName === '..') {
    throw httpError(400, 'Valid trash filename is required.');
  }
  const trashPath = safeResolve(archiveDir, '.trash', trashName);
  const rawWorkId = opts.workId !== undefined && opts.workId !== null && opts.workId !== ''
    ? String(opts.workId).trim()
    : null;
  if (rawWorkId && (!/^[A-Za-z0-9._-]+$/.test(rawWorkId) || rawWorkId === '.' || rawWorkId === '..')) {
    throw httpError(400, 'Invalid work id.');
  }

  const restoreKey = `${path.resolve(archiveDir)}\n${trashName}`;
  const rememberRestore = (restoredId) => {
    restoredTrash.set(restoreKey, restoredId);
    if (restoredTrash.size > MADE_NOTES_KEPT) {
      restoredTrash.delete(restoredTrash.keys().next().value);
    }
  };

  return enqueueWrite(archiveQueueKey(archiveDir, 'notes'), () => withArchiveLock(archiveDir, 'notes', () => untilKept(async () => {
    const prevId = restoredTrash.get(restoreKey);
    if (prevId) {
      const prev = await findAnnotationFile(archiveDir, prevId);
      if (prev) {
        const prevWork = path.basename(prev.filePath, '.jsonl');
        const cur = prev.items[prev.index].obj;
        return { annotation: { ...cur, workId: cur.workId || prevWork, rev: annotationRevision(cur, prevWork) } };
      }
    }

    let trashRaw;
    try {
      trashRaw = await fs.readFile(trashPath, 'utf8');
    } catch (err) {
      if (err && err.code === 'ENOENT') {
        throw httpError(404, 'Removed note could not be found in trash.');
      }
      throw err;
    }

    const trashItems = readJsonlLines(trashRaw);
    const entry = trashItems.find((x) => x.obj && x.obj.id === id);
    if (!entry) {
      throw httpError(404, 'Removed note could not be found in trash.');
    }

    const parsed = entry.obj;
    const existing = await findAnnotationFile(archiveDir, id);
    if (existing && existing.items[existing.index].raw === entry.raw) {
      await bringingBack(archiveDir, parsed); // another program put it back: it is yours again all the same, and a sync leaves it
      const existingWork = path.basename(existing.filePath, '.jsonl');
      const cur = existing.items[existing.index].obj;
      rememberRestore(id);
      return { annotation: { ...cur, workId: cur.workId || existingWork, rev: annotationRevision(cur, existingWork) } };
    }

    const objWorkId = typeof parsed.workId === 'string' && /^[A-Za-z0-9._-]+$/.test(parsed.workId) ? parsed.workId : null;
    const workKey = rawWorkId || objWorkId || await resolveWorkIdForAnnotation(archiveDir, parsed.textId || null, null);
    const notesDir = safeResolve(archiveDir, 'notes');
    await ensureDir(notesDir);
    const filePath = safeResolve(notesDir, `${workKey}.jsonl`);

    const curRaw = await readTextIfExists(filePath);
    const existingItems = readJsonlLines(curRaw || '');
    const lines = existingItems.map((x) => x.raw);

    let restoredObj = parsed;
    let restoredRaw = entry.raw;
    const its = idBeside(id, entry.raw);
    // Its old id may have been opened to agents for another note since, which is gone now.
    const marked = !existing && (await getExclusions(archiveDir).catch(() => ({ items: [] }))).items.some((x) => x.ref === its);
    if (existing || marked) {
      // It is named after the id it had, so that it stays private when it was.
      let freshId = its;
      while (await findAnnotationFile(archiveDir, freshId)) freshId = `${its}-${crypto.randomBytes(3).toString('hex')}`;
      restoredObj = { ...parsed, id: freshId, uids: markUids(parsed) };
      restoredRaw = JSON.stringify(restoredObj);
    }
    lines.push(restoredRaw);
    const said = await bringingBack(archiveDir, restoredObj); // or a sync would take the line for one still removed
    try {
      await atomicWriteFile(filePath, lines.join('\n') + '\n', 'utf8', { beforeRename: () => stillHolds(filePath, curRaw) });
    } catch (writeErr) {
      await safeUnlink(said);
      throw writeErr;
    }
    await acknowledgeLocalFileChange(archiveDir, `notes/${workKey}.jsonl`).catch(() => {});
    rememberRestore(restoredObj.id);

    return {
      annotation: {
        ...restoredObj,
        workId: restoredObj.workId || workKey,
        rev: annotationRevision(restoredObj, workKey),
      },
    };
  })));
}

export async function createManuscript(archiveDir, body) {
  assertObject(body);

  if (typeof body.title !== 'string' || !body.title.trim()) {
    throw httpError(400, 'Manuscript title is required.');
  }
  const title = body.title.trim();

  const rawKind = body.kind === undefined || body.kind === null || body.kind === ''
    ? 'novel'
    : body.kind;
  if (typeof rawKind !== 'string' || !ALLOWED_MANUSCRIPT_KINDS.has(rawKind)) {
    throw httpError(400, 'Manuscript kind must be novel, essay, film, screenplay, paper, stories, or book.');
  }

  return enqueueWrite(archiveQueueKey(archiveDir, 'manuscripts'), async () => {
    const baseSlug = slugify(given(title), 'manuscript');
    let id = `ms-${baseSlug}`;
    let suffix = 2;
    while (await pathExists(safeResolve(archiveDir, 'manuscripts', id))) {
      id = `ms-${baseSlug}-${suffix}`;
      suffix += 1;
    }

    const manuscript = {
      id,
      title,
      kind: rawKind,
      status: 'drafting',
      started: todayIso(),
      words: 0,
      targetWords: null,
      dayTarget: null,
      premise: body.premise != null ? String(body.premise) : '',
      synopsis: [],
      parts: [],
      characters: [],
      motifs: [],
      chapters: [],
    };

    const metaPath = safeResolve(archiveDir, 'manuscripts', id, 'manuscript.json');
    await atomicWriteJson(metaPath, manuscript);

    return { manuscript };
  });
}

/** `anothers` says of a file whether it belongs to another chapter. */
async function readExistingChapterOnDisk(msDir, chNum, oldFile, newFile, anothers) {
  if (oldFile) {
    const oldPath = safeResolve(msDir, oldFile);
    try {
      const text = await fs.readFile(oldPath, 'utf8');
      return { existingPath: oldPath, existingFile: oldFile, currentText: text };
    } catch (err) {
      if (!err || err.code !== 'ENOENT') throw err;
    }
  }

  const newPath = safeResolve(msDir, newFile);
  if (!oldFile || newPath !== safeResolve(msDir, oldFile)) {
    try {
      const text = await fs.readFile(newPath, 'utf8');
      return { existingPath: newPath, existingFile: newFile, currentText: text };
    } catch (err) {
      if (!err || err.code !== 'ENOENT') throw err;
    }
  }

  const entries = await listDirEntries(msDir);
  const msFileNames = entries.filter((e) => e.isFile()).map((e) => e.name);
  const mdFiles = entries
    .filter(
      (e) =>
        e.isFile() &&
        e.name.toLowerCase().endsWith('.md') &&
        !isSyncTempFile(e.name) &&
        !isKeptFromObsidian(e.name) &&
        parseConflictFilename(e.name, msFileNames, { allowAmbiguous: true }) === null
    )
    .map((e) => e.name)
    .sort();
  for (const name of mdFiles) {
    if (numberInName(name) === chNum && !anothers(name)) {
      const candidatePath = safeResolve(msDir, name);
      try {
        const text = await fs.readFile(candidatePath, 'utf8');
        return { existingPath: candidatePath, existingFile: name, currentText: text };
      } catch (err) {
        if (!err || err.code !== 'ENOENT') throw err;
      }
    }
  }

  return { existingPath: null, existingFile: null, currentText: null };
}

export async function saveManuscriptChapter(archiveDir, msId, n, body) {
  if (typeof msId !== 'string' || !/^ms-[a-z0-9-]+$/i.test(msId)) {
    throw httpError(400, 'Invalid manuscript id.');
  }

  const nStr = String(n ?? '').trim();
  const chNum = /^\d+$/.test(nStr) ? Number(nStr) : NaN;
  if (!Number.isInteger(chNum) || chNum < 1 || chNum > 999) {
    throw httpError(400, 'Chapter number must be an integer between 1 and 999.');
  }

  assertObject(body);
  if (typeof body.text !== 'string') {
    throw httpError(400, 'Chapter text must be a string.');
  }
  if (!body.text.isWellFormed()) {
    throw httpError(400, 'Chapter text contains invalid Unicode (lone surrogate).');
  }
  if (body.title !== undefined && body.title !== null && typeof body.title !== 'string') {
    throw httpError(400, 'Chapter title must be a string.');
  }

  let checkRevision = false;
  let expectedRev = null;
  if (body.baseRevision !== undefined) {
    if (body.baseRevision !== null && typeof body.baseRevision !== 'string') {
      throw httpError(400, 'baseRevision must be a string or null.');
    }
    checkRevision = true;
    expectedRev = body.baseRevision;
  } else if (body.expectedRevision !== undefined) {
    if (body.expectedRevision !== null && typeof body.expectedRevision !== 'string') {
      throw httpError(400, 'expectedRevision must be a string or null.');
    }
    checkRevision = true;
    expectedRev = body.expectedRevision;
  }

  return enqueueWrite(archiveQueueKey(archiveDir, `manuscript::${msId}`), async () => {
    // Require exact-case directory and meta.id so case-differing ids (e.g. MS-BOOK vs ms-book)
    // never split state or mix non-canonical ids into manuscript.json.
    const manuscriptsRoot = safeResolve(archiveDir, 'manuscripts');
    const msDirs = await listDirEntries(manuscriptsRoot);
    const hasExactDir = msDirs.some((e) => e.isDirectory() && e.name === msId);
    if (!hasExactDir) {
      throw httpError(404, 'Manuscript not found.');
    }

    const msDir = safeResolve(manuscriptsRoot, msId);
    const metaPath = safeResolve(msDir, 'manuscript.json');
    const meta = await readJsonIfExists(metaPath, null);
    if (!meta) {
      throw httpError(404, 'Manuscript not found.');
    }
    if (typeof meta.id === 'string' && meta.id && meta.id !== msId) {
      throw httpError(404, 'Manuscript not found.');
    }

    const nn = formatChapterKey(chNum);
    const chId = formatChapterId(msId, chNum);
    const chapters = Array.isArray(meta.chapters) ? [...meta.chapters] : [];
    const existingIdx = chapters.findIndex((c) => c && (c.n === chNum || c.id === chId));
    const existing = existingIdx !== -1 ? chapters[existingIdx] : null;

    // Who says no title saves the words alone: a chapter that is there keeps its title, also when it has none, and its file.
    const said = typeof body.title === 'string' ? body.title.trim() : '';
    const title = said || (typeof existing?.title === 'string' ? existing.title : `Chapter ${chNum}`);

    const owners = fileOwners(chapters), theirs = (name) => owners.another(name, chNum), anothers = (name) => owners.anothers(name, chNum);
    const oldFile = existing && typeof existing.file === 'string' ? existing.file : null;
    const wanted = !said && oldFile ? oldFile : `${nn}-${slugify(title, 'chapter')}.md`;
    const newFile = theirs(wanted) ? await chapterNameBeside(msDir, wanted, oldFile, { theirs }) : wanted;
    const chapterPath = safeResolve(msDir, newFile);

    const { existingPath, existingFile, currentText: currentDiskText } = await readExistingChapterOnDisk(
      msDir,
      chNum,
      oldFile,
      newFile,
      anothers
    );
    const currentRevision = currentDiskText !== null ? contentRevision(currentDiskText) : null;

    if (checkRevision && expectedRev !== currentRevision) {
      throw conflictError(currentRevision, currentDiskText);
    }

    const isSameAsExisting = existingPath ? await areSameFile(existingPath, chapterPath) : false;
    const isRename = Boolean(existingPath && !isSameAsExisting);

    // Keep the existing on-disk filename when the target is a case-only match on
    // a case-insensitive filesystem (e.g. 01-Door.md vs 01-door.md on Windows/macOS).
    const targetFile = isSameAsExisting && existingFile ? existingFile : newFile;
    const targetPath = safeResolve(msDir, targetFile);

    // If renaming to a distinct filename, check whether the destination already exists on disk
    // (for instance, synced from another machine via OneDrive or iCloud).
    let destDiskText = null;
    if (isRename) {
      destDiskText = await readTextIfExists(targetPath);
      if (destDiskText !== null && checkRevision) {
        throw conflictError(contentRevision(destDiskText), destDiskText);
      }
    }

    const newRevision = contentRevision(body.text);
    const words = wordsIn(body.text);
    const chapterEntry = {
      ...(existing || {}),
      id: chId,
      manuscriptId: msId,
      n: chNum,
      title,
      file: targetFile,
      ...formerFiles(existing || { file: existingFile }, targetFile),
      part: existing && existing.part !== undefined ? existing.part : 1,
      words,
      rev: newRevision,
      status: existing && existing.status && existing.status !== 'unwritten' ? existing.status : 'drafted',
      lastEdited: todayIso(),
      summary: (existing && existing.summary) || '',
      motifs: existing && Array.isArray(existing.motifs) ? existing.motifs : [],
    };
    delete chapterEntry.text;
    delete chapterEntry.hasFullText;

    if (existingIdx !== -1) {
      chapters[existingIdx] = chapterEntry;
    } else {
      chapters.push(chapterEntry);
    }

    const updatedMeta = {
      ...meta,
      chapters,
      ...(typeof meta.nextN === 'number' ? { nextN: Math.max(lastNumberIn(meta), chNum) + 1 } : {}),
      words: chapters.reduce((sum, c) => sum + (Number(c.words) || 0), 0),
    };

    if (!isRename) {
      // Same-file update or new chapter creation.
      // When no baseRevision was provided and content differs, preserve a backup in .trash/
      // so another window's work is never silently lost.
      let trashBackupPath = null;
      if (!checkRevision && currentDiskText !== null && currentDiskText !== body.text) {
        trashBackupPath = await copyToTrash(archiveDir, targetPath);
      }

      const beforeWriteRename = checkRevision
        ? async () => {
            const latest = await readExistingChapterOnDisk(msDir, chNum, oldFile, newFile, anothers);
            const latestRev = latest.currentText !== null ? contentRevision(latest.currentText) : null;
            if (expectedRev !== latestRev) {
              throw conflictError(latestRev, latest.currentText);
            }
          }
        : undefined;

      // Write the author's words verbatim, atomically.
      try {
        await atomicWriteFile(targetPath, body.text, 'utf8', { beforeRename: beforeWriteRename });
      } catch (writeErr) {
        await safeUnlink(trashBackupPath);
        throw writeErr;
      }

      try {
        await atomicWriteJson(metaPath, updatedMeta);
      } catch (metaErr) {
        let rolledBack = false;
        try {
          if (currentDiskText === null) {
            await fs.unlink(targetPath);
            rolledBack = true;
          } else if (currentDiskText === body.text) {
            rolledBack = true;
          } else {
            await atomicWriteFile(targetPath, currentDiskText, 'utf8');
            rolledBack = true;
          }
        } catch {
          rolledBack = false;
        }

        if (rolledBack) {
          await safeUnlink(trashBackupPath);
          throw metaErr;
        }

        const partialErr = httpError(
          typeof metaErr?.statusCode === 'number' ? metaErr.statusCode : 500,
          `Chapter text was saved, but manuscript metadata could not be updated: ${metaErr?.message || 'write failed.'}`
        );
        partialErr.code = metaErr?.code;
        partialErr.cause = metaErr;
        throw partialErr;
      }
    } else {
      // Crash-safe chapter rename:
      // 1. Back up existing destination (if any, only when !checkRevision) and source to .trash/.
      // 2. Atomically write new text into existingPath in place (if changed).
      // 3. Atomically rename existingPath -> targetPath (so two <nn>-*.md files never coexist).
      // 4. Atomically update manuscript.json pointing to targetFile.
      // Any crash leaves at most one chapter file on disk; any write/rename failure rolls back cleanly.
      let destBackupPath = null;
      let srcBackupPath = null;
      try {
        if (destDiskText !== null) {
          destBackupPath = await copyToTrash(archiveDir, targetPath);
        }
        srcBackupPath = await copyToTrash(archiveDir, existingPath);
      } catch (backupErr) {
        await safeUnlink(destBackupPath);
        await safeUnlink(srcBackupPath);
        throw backupErr;
      }

      const beforeSourceWriteRename = checkRevision
        ? async () => {
            const latestSrc = await readTextIfExists(existingPath);
            const latestRev = latestSrc !== null ? contentRevision(latestSrc) : null;
            if (expectedRev !== latestRev) {
              throw conflictError(latestRev, latestSrc);
            }
            const latestDest = await readTextIfExists(targetPath);
            if (latestDest !== null) {
              throw conflictError(contentRevision(latestDest), latestDest);
            }
          }
        : undefined;

      const textChanged = currentDiskText !== body.text;
      if (textChanged) {
        try {
          await atomicWriteFile(existingPath, body.text, 'utf8', { beforeRename: beforeSourceWriteRename });
        } catch (writeErr) {
          await safeUnlink(destBackupPath);
          await safeUnlink(srcBackupPath);
          throw writeErr;
        }
      }

      const beforeMoveRename = checkRevision
        ? async () => {
            const latestSrc = await readTextIfExists(existingPath);
            const latestRev = latestSrc !== null ? contentRevision(latestSrc) : null;
            const expectedSrcRev = textChanged ? newRevision : expectedRev;
            if (latestRev !== expectedSrcRev) {
              throw conflictError(latestRev, latestSrc);
            }
            const latestDest = await readTextIfExists(targetPath);
            if (latestDest !== null) {
              throw conflictError(contentRevision(latestDest), latestDest);
            }
          }
        : undefined;

      try {
        await renameWithRetry(existingPath, targetPath, { beforeRename: beforeMoveRename });
      } catch (renameErr) {
        let rolledBack = !textChanged;
        if (textChanged) {
          const isExternalConflict = renameErr && renameErr.statusCode === 409 && renameErr.conflict;
          if (isExternalConflict) {
            const currentSrc = await readTextIfExists(existingPath);
            if (currentSrc !== null && contentRevision(currentSrc) === newRevision) {
              try {
                await atomicWriteFile(existingPath, currentDiskText, 'utf8');
                rolledBack = true;
              } catch {
                rolledBack = false;
              }
            } else {
              rolledBack = true;
            }
          } else {
            try {
              await atomicWriteFile(existingPath, currentDiskText, 'utf8');
              rolledBack = true;
            } catch {
              rolledBack = false;
            }
          }
        }

        if (rolledBack) {
          await safeUnlink(destBackupPath);
          await safeUnlink(srcBackupPath);
          throw renameErr;
        }

        const partialErr = httpError(
          typeof renameErr?.statusCode === 'number' ? renameErr.statusCode : 500,
          `Chapter text was updated, but renaming the chapter file failed: ${renameErr?.message || 'rename failed.'}`
        );
        partialErr.code = renameErr?.code;
        partialErr.cause = renameErr;
        throw partialErr;
      }

      try {
        await atomicWriteJson(metaPath, updatedMeta);
      } catch (metaErr) {
        let rolledBack = false;
        try {
          await renameWithRetry(targetPath, existingPath);
          if (textChanged) {
            await atomicWriteFile(existingPath, currentDiskText, 'utf8');
          }
          if (destDiskText !== null) {
            await atomicWriteFile(targetPath, destDiskText, 'utf8');
          }
          rolledBack = true;
        } catch {
          rolledBack = false;
        }

        if (rolledBack) {
          await safeUnlink(destBackupPath);
          await safeUnlink(srcBackupPath);
          throw metaErr;
        }

        const partialErr = httpError(
          typeof metaErr?.statusCode === 'number' ? metaErr.statusCode : 500,
          `Chapter text was saved to ${targetFile}, but manuscript metadata could not be updated: ${metaErr?.message || 'write failed.'}`
        );
        partialErr.code = metaErr?.code;
        partialErr.cause = metaErr;
        throw partialErr;
      }
    }

    await acknowledgeLocalFileChange(archiveDir, `manuscripts/${msId}`, { prefix: true }).catch(() => {});

    const paragraphs = splitParagraphs(body.text);
    return {
      chapter: {
        ...chapterEntry,
        hasFullText: true,
        text: paragraphs,
        revision: newRevision,
      },
      words,
      revision: newRevision,
    };
  });
}

async function scanExistingMemoryIds(archiveDir, yourDir) {
  const existingFiles = new Set((await listDirEntries(yourDir)).filter((e) => e.isFile() && e.name.endsWith('.md')).map((e) => e.name));
  return { existingIds: await takenEntryIds(archiveDir), existingFiles };
}

/** `beside`: the entry you wrote these words in, when its file changed or went away. They are as private as it is. */
export async function createMemoryEntry(archiveDir, body) {
  assertObject(body);

  if (typeof body.title !== 'string' || !body.title.trim()) {
    throw httpError(400, 'Memory title is required.');
  }
  if (typeof body.body !== 'string') {
    throw httpError(400, 'Memory body must be a string.');
  }

  const title = body.title.trim();
  const date =
    body.date !== undefined && body.date !== null && String(body.date).trim() !== ''
      ? String(body.date).trim()
      : todayIso();

  if (!isValidIsoDate(date)) {
    throw httpError(400, 'Date must be a valid YYYY-MM-DD date.');
  }

  const kind =
    typeof body.kind === 'string' && body.kind.trim()
      ? body.kind.trim()
      : 'journal';
  const links = Array.isArray(body.links) ? body.links.map(String) : [];
  const motifs = Array.isArray(body.motifs) ? body.motifs.map(String) : [];

  const cKey = cleanClientKey(body.clientKey);
  return enqueueWrite(archiveQueueKey(archiveDir, 'memory::yours'), async () => {
    const yourDir = safeResolve(archiveDir, 'memory', 'yours');
    if (cKey) {
      const prev = lookupClientKey(archiveDir, 'memory', cKey);
      if (prev?.filePath) {
        const prevRaw = await fs.readFile(prev.filePath, 'utf8').catch(() => null);
        if (prevRaw !== null) {
          const sep = prevRaw.indexOf('\n---\n');
          const fm = sep >= 0 ? prevRaw.slice(0, sep + 5) + '\n' : '';
          const curBody = sep >= 0 ? prevRaw.slice(sep + 5).replace(/^\r?\n/, '') : prevRaw;
          const nextBody = body.body && body.body.length >= curBody.length ? body.body : curBody;
          if (nextBody !== curBody) {
            await atomicWriteFile(prev.filePath, fm + nextBody, 'utf8');
          }
          return {
            entry: {
              id: prev.id,
              date: prev.date,
              kind: prev.kind,
              title: prev.title,
              text: splitParagraphs(nextBody),
              source: prev.filename,
              voice: 'human',
              links,
              motifs,
              words: wordCount(nextBody),
            },
          };
        }
      }
    }
    const { existingIds, existingFiles } = await scanExistingMemoryIds(archiveDir, yourDir);

    const slug = slugify(given(title), 'entry');

    let id = `h-${date}`;
    if (existingIds.has(id)) {
      const slugId = `h-${date}-${slug}`;
      if (!existingIds.has(slugId)) {
        id = slugId;
      } else {
        let suffix = 2;
        while (existingIds.has(`h-${date}-${suffix}`)) {
          suffix += 1;
        }
        id = `h-${date}-${suffix}`;
      }
    }

    let filename = `${date}-${slug}.md`;
    if (existingFiles.has(filename)) {
      let suffix = 2;
      while (existingFiles.has(`${date}-${slug}-${suffix}.md`)) {
        suffix += 1;
      }
      filename = `${date}-${slug}-${suffix}.md`;
    }

    const filePath = safeResolve(yourDir, filename);
    const frontMatter = [
      '---',
      `id: ${yamlScalar(id)}`,
      `date: ${date}`,
      `title: ${yamlScalar(title)}`,
      `kind: ${yamlScalar(kind)}`,
      ...(links.length ? ['links:', ...links.map((x) => `  - ${JSON.stringify(x)}`)] : []),
      ...(motifs.length ? ['motifs:', ...motifs.map((x) => `  - ${JSON.stringify(x)}`)] : []),
      '---',
      '',
      '',
    ].join('\n');

    // Before anybody can read it. A rule for all entries holds for this one by itself.
    const rules = (typeof body.beside === 'string' || body.startClosed) && (await getExclusions(archiveDir).catch(() => null)); // rules that cannot be read open nothing
    const map = rules && (await loadArchiveExclusionMap(archiveDir));
    const closedBy = rules && typeof body.beside === 'string' && matchExclusion(rules, body.beside, { kind: 'memory' }, map);
    const alreadyAll = rules && matchExclusion(rules, id, { kind: 'memory' }, map)?.ref?.startsWith('all:');
    if ((body.startClosed || (closedBy && !closedBy.ref.startsWith('all:'))) && !alreadyAll) {
      await setExclusion(archiveDir, id, true, { kind: 'memory', label: title });
    }

    // Preserve the user's body verbatim.
    await atomicWriteFile(filePath, frontMatter + body.body, 'utf8');
    await acknowledgeLocalFileChange(archiveDir, `memory/yours/${filename}`).catch(() => {});
    if (cKey) rememberClientKey(archiveDir, 'memory', cKey, { id, date, title, kind, filename, filePath });

    const paragraphs = splitParagraphs(body.body);
    const words = wordCount(body.body);

    const entry = {
      id,
      date,
      kind,
      title,
      text: paragraphs,
      source: filename,
      voice: 'human',
      links,
      motifs,
      words,
    };

    return { entry };
  });
}

function archiveStateId(archiveDir) {
  const resolved = path.resolve(archiveDir);
  const norm = process.platform === 'win32' ? resolved.toLowerCase() : resolved;
  return crypto.createHash('sha256').update(norm).digest('hex').slice(0, 16);
}

function splitStateAndRev(raw) {
  const state = Object.create(null);
  const rev = Object.create(null);
  let maxSeq = 0;

  if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
    for (const [k, v] of Object.entries(raw)) {
      if (!FORBIDDEN_STATE_KEYS.has(k)) {
        state[k] = v;
      }
    }
    if (raw._rev && typeof raw._rev === 'object' && !Array.isArray(raw._rev)) {
      for (const [k, entry] of Object.entries(raw._rev)) {
        if (FORBIDDEN_STATE_KEYS.has(k) || !entry || typeof entry !== 'object' || Array.isArray(entry)) continue;
        const seq = Number.isSafeInteger(entry.seq) && entry.seq >= 0 ? entry.seq : 0;
        const at = typeof entry.at === 'number' && Number.isFinite(entry.at) && entry.at >= 0 ? Math.trunc(entry.at) : 0;
        const clean = { seq, at };
        if (entry.deleted === true) clean.deleted = true;
        if (entry.last && typeof entry.last === 'object' && !Array.isArray(entry.last)) clean.last = entry.last;   // of a list several windows change
        rev[k] = clean;
        if (seq > maxSeq) maxSeq = seq;
      }
    }
  }

  return { state, rev, maxSeq };
}

function jsonValueEqual(a, b) {
  if (a === b) return true;
  try {
    return JSON.stringify(a) === JSON.stringify(b);
  } catch {
    return false;
  }
}

async function waitForPendingStateWrite(archiveDir) {
  const pending = writeQueues.get(archiveQueueKey(archiveDir, 'state').toLowerCase());
  if (pending) await pending;
}

async function readStateJson(statePath) {
  const raw = await readTextIfExists(statePath);
  if (raw === null) return { raw: null, data: {}, corrupt: false };
  try {
    const data = JSON.parse(raw.replace(/^\uFEFF/, ''));
    if (!data || typeof data !== 'object' || Array.isArray(data)) {
      return { raw, data: {}, corrupt: true };
    }
    return { raw, data, corrupt: false };
  } catch (err) {
    if (err instanceof SyntaxError) return { raw, data: {}, corrupt: true };
    throw err;
  }
}

export async function getStateWithMeta(archiveDir) {
  await waitForPendingStateWrite(archiveDir);
  const statePath = safeResolve(archiveDir, 'state.json');
  const { data } = await readStateJson(statePath);
  const { state, rev, maxSeq } = splitStateAndRev(data);
  const keys = Object.create(null), lists = {};
  for (const [k, entry] of Object.entries(rev)) {
    if (entry.seq > 0) keys[k] = entry.seq;
    if (entry.last) lists[k] = entry.last;
  }
  return {
    state: Object.fromEntries(Object.entries(state)),
    meta: {
      archive: archiveStateId(archiveDir),
      seq: maxSeq,
      keys: Object.fromEntries(Object.entries(keys)),
      lists,
    },
  };
}

export async function getState(archiveDir) {
  const { state } = await getStateWithMeta(archiveDir);
  return { state };
}

export async function putState(archiveDir, body) {
  assertObject(body);

  if (Array.isArray(body.entries)) {
    if (body.entries.length === 0 || body.entries.length > 64) {
      throw httpError(400, 'State entries must contain between 1 and 64 items.');
    }
    const items = [];
    for (const entry of body.entries) {
      assertObject(entry);
      if (typeof entry.key !== 'string' || entry.key.length === 0) {
        throw httpError(400, 'State key must be a non-empty string.');
      }
      if (FORBIDDEN_STATE_KEYS.has(entry.key)) {
        throw httpError(400, 'Invalid state key.');
      }
      let clientSeq = null;
      if (entry.seq !== undefined && entry.seq !== null) {
        if (!Number.isSafeInteger(entry.seq) || entry.seq <= 0) {
          throw httpError(400, 'State seq must be a positive integer.');
        }
        clientSeq = entry.seq;
      }
      items.push({ key: entry.key, value: entry.value, clientSeq });
    }
    return enqueueWrite(archiveQueueKey(archiveDir, 'state'), () => withArchiveLock(archiveDir, 'state', () => untilKept(async () => {
      const statePath = safeResolve(archiveDir, 'state.json');
      const { raw, data: existing, corrupt } = await readStateJson(statePath);
      const { state: nextState, rev, maxSeq } = splitStateAndRev(existing);
      let changed = false;
      let runningMaxSeq = maxSeq;
      const nowMs = Date.now();
      for (const item of items) {
        const prevEntry = rev[item.key] || null;
        const prevSeq = prevEntry ? prevEntry.seq : 0;
        const prevAt = prevEntry ? prevEntry.at : 0;
        if (item.clientSeq !== null) {
          if (item.clientSeq < prevSeq) continue;
          const sameVal =
            item.value === undefined
              ? !(item.key in nextState)
              : item.key in nextState && jsonValueEqual(nextState[item.key], item.value);
          if (item.clientSeq === prevSeq && sameVal) continue;
        }
        const nextSeq = item.clientSeq !== null ? item.clientSeq : Math.max(nowMs * 1000, runningMaxSeq + 1);
        runningMaxSeq = Math.max(runningMaxSeq, nextSeq);
        const nextAt = Math.max(nowMs, prevAt);
        if (item.value === undefined) {
          delete nextState[item.key];
          rev[item.key] = { seq: nextSeq, at: nextAt, deleted: true };
        } else {
          nextState[item.key] = item.value;
          rev[item.key] = { seq: nextSeq, at: nextAt };
        }
        changed = true;
      }
      const plainState = Object.fromEntries(Object.entries(nextState));
      if (!changed) return { state: plainState };
      const diskState = { ...plainState, _rev: Object.fromEntries(Object.entries(rev)) };
      let corruptBackupPath = null;
      if (corrupt) corruptBackupPath = await copyToTrash(archiveDir, statePath);
      try {
        await atomicWriteJson(statePath, diskState, { beforeRename: () => stillHolds(statePath, raw) });
      } catch (writeErr) {
        await safeUnlink(corruptBackupPath);
        throw writeErr;
      }
      await acknowledgeLocalFileChange(archiveDir, 'state.json').catch(() => {});
      return { state: plainState };
    })));
  }

  if (typeof body.key !== 'string' || body.key.length === 0) {
    throw httpError(400, 'State key must be a non-empty string.');
  }
  if (FORBIDDEN_STATE_KEYS.has(body.key)) {
    throw httpError(400, 'Invalid state key.');
  }

  let clientSeq = null;
  if (body.seq !== undefined && body.seq !== null) {
    if (!Number.isSafeInteger(body.seq) || body.seq <= 0) {
      throw httpError(400, 'State seq must be a positive integer.');
    }
    clientSeq = body.seq;
  }
  if (body.did !== undefined && !areDeeds(body.did)) {
    throw httpError(400, 'What was done to a list must be a list of { s, put } or { s, out }.');
  }

  return enqueueWrite(archiveQueueKey(archiveDir, 'state'), () => withArchiveLock(archiveDir, 'state', () => untilKept(async () => {
    const statePath = safeResolve(archiveDir, 'state.json');
    const { raw, data: existing, corrupt } = await readStateJson(statePath);
    const { state: nextState, rev, maxSeq } = splitStateAndRev(existing);

    const prevEntry = rev[body.key] || null;
    const prevSeq = prevEntry ? prevEntry.seq : 0;
    const prevAt = prevEntry ? prevEntry.at : 0;
    let value = body.value, last = prevEntry?.last;
    if (body.did) {
      // It is never too late for these: each counts unless something later was done to the same thing.
      if (body.key in nextState && !Array.isArray(nextState[body.key])) throw httpError(400, 'This is not a list.');
      const now = laid(nextState[body.key], last, body.did);
      if (jsonValueEqual(now.last, last) && jsonValueEqual(now.list, nextState[body.key] || [])) return { state: Object.fromEntries(Object.entries(nextState)), seq: prevSeq };
      value = now.list; last = now.last;
      clientSeq = Math.max(prevSeq + 1, ...body.did.map((d) => d.s));
    }

    if (clientSeq !== null) {
      if (clientSeq < prevSeq) {
        return { state: Object.fromEntries(Object.entries(nextState)) };
      }
      const sameVal =
        value === undefined
          ? !(body.key in nextState)
          : body.key in nextState && jsonValueEqual(nextState[body.key], value);
      if (clientSeq === prevSeq && sameVal) {
        return { state: Object.fromEntries(Object.entries(nextState)) };
      }
    }

    const nowMs = Date.now();
    const nextSeq = clientSeq !== null ? clientSeq : Math.max(nowMs * 1000, maxSeq + 1);
    const nextAt = Math.max(nowMs, prevAt);

    if (value === undefined) {
      delete nextState[body.key];
      rev[body.key] = { seq: nextSeq, at: nextAt, deleted: true };
    } else {
      nextState[body.key] = value;
      rev[body.key] = { seq: nextSeq, at: nextAt, ...(last && { last }) };
    }

    const plainState = Object.fromEntries(Object.entries(nextState));
    const diskState = {
      ...plainState,
      _rev: Object.fromEntries(Object.entries(rev)),
    };

    // Preserve an unreadable state.json verbatim in .trash/ before replacing it.
    let corruptBackupPath = null;
    if (corrupt) {
      corruptBackupPath = await copyToTrash(archiveDir, statePath);
    }
    try {
      await atomicWriteJson(statePath, diskState, { beforeRename: () => stillHolds(statePath, raw) });
    } catch (writeErr) {
      await safeUnlink(corruptBackupPath);
      throw writeErr;
    }
    await acknowledgeLocalFileChange(archiveDir, 'state.json').catch(() => {});

    return { state: plainState, ...(body.did && { seq: nextSeq }) };
  })));
}

/** Atomically read-modify-write one key of `state.json` under the state write queue. No-op when `updater` returns the same reference. */
export async function updateStateKey(archiveDir, key, updater) {
  if (typeof key !== 'string' || key.length === 0 || FORBIDDEN_STATE_KEYS.has(key)) {
    throw httpError(400, 'Invalid state key.');
  }
  return enqueueWrite(archiveQueueKey(archiveDir, 'state'), () => withArchiveLock(archiveDir, 'state', () => untilKept(async () => {
    const statePath = safeResolve(archiveDir, 'state.json');
    const { raw, data: existing, corrupt } = await readStateJson(statePath);
    const { state: nextState, rev, maxSeq } = splitStateAndRev(existing);
    const prevVal = nextState[key];
    const nextVal = updater(prevVal);
    if (nextVal === prevVal) {
      return { changed: false, state: Object.fromEntries(Object.entries(nextState)) };
    }
    const prevEntry = rev[key] || null;
    const prevAt = prevEntry ? prevEntry.at : 0;
    const nowMs = Date.now();
    const nextSeq = Math.max(nowMs * 1000, maxSeq + 1);
    const nextAt = Math.max(nowMs, prevAt);
    if (nextVal === undefined) {
      delete nextState[key];
      rev[key] = { seq: nextSeq, at: nextAt, deleted: true };
    } else {
      nextState[key] = nextVal;
      rev[key] = { seq: nextSeq, at: nextAt };
    }
    const plainState = Object.fromEntries(Object.entries(nextState));
    const diskState = {
      ...plainState,
      _rev: Object.fromEntries(Object.entries(rev)),
    };
    let corruptBackupPath = null;
    if (corrupt) corruptBackupPath = await copyToTrash(archiveDir, statePath);
    try {
      await atomicWriteJson(statePath, diskState, { beforeRename: () => stillHolds(statePath, raw) });
    } catch (writeErr) {
      await safeUnlink(corruptBackupPath);
      throw writeErr;
    }
    await acknowledgeLocalFileChange(archiveDir, 'state.json').catch(() => {});
    return { changed: true, state: plainState };
  })));
}
