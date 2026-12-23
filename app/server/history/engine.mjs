import crypto from 'node:crypto';
import fsSync from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';
import {
  atomicWriteFile,
  atomicWriteJson,
  contentRevision,
  copyToTrash,
  ensureDir,
  readJsonIfExists,
  safeResolve,
  todayIso,
  trashNameReadsTwoWays,
  wordCount,
} from '../fs-atomic.mjs';
import { httpError } from '../http.mjs';
import { createVersionSnapshot, listVersions as listManuscriptVersions, loadVersionFull } from '../manuscripts/versions.mjs';
import { manuscriptMetaPath, withManuscriptLock } from '../manuscripts/paths.mjs';

export const HISTORY_DIR_NAME = 'history';
export const DEFAULT_KEEP_DAILY = 30;
export const DEFAULT_KEEP_WEEKLY = 12;
export const DEFAULT_KEEP_MONTHLY = 24;
export const DEFAULT_MAX_HISTORY_BYTES = 256 * 1024 * 1024; // 256 MB
const MAX_SINGLE_OBJECT_BYTES = 10 * 1024 * 1024; // 10 MB cap per binary attachment object
const MAX_DIFF_TEXT_BYTES = 2 * 1024 * 1024;
const STRICT_UTF8 = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });
const SCHEDULER_INITIAL_DELAY_MS = 60_000;
const SCHEDULER_INTERVAL_MS = 60 * 60 * 1000; // 1 hour
const IDLE_QUIET_MS = 10_000; // wait until at least 10 s after last write

const TRACKED_ROOTS = [
  'manuscripts',
  'memory/yours',
  'memory/notes',
  'notes',
  'memory/agents',
  'proposals',
  'privacy',
  'discoveries',
  'scholar',
  'summons',
  'templates',
];

const TEXT_EXTS = new Set([
  '.md',
  '.markdown',
  '.txt',
  '.json',
  '.jsonl',
  '.csv',
  '.tsv',
  '.yaml',
  '.yml',
  '.xml',
  '.csl',
  '.bib',
  '.ris',
]);

const SKIP_FILE_RE = /^(?:\..*|.*\.tmp|~.*|\$RECYCLE\.BIN|Thumbs\.db|desktop\.ini)$/i;

const historySchedulers = new Map();
const lastActivityByArchive = new Map();
const cachedMachineTags = new Map();
const historyOpLocks = new Map();

function archiveKey(archiveDir) {
  const resolved = path.resolve(archiveDir);
  return process.platform === 'win32' ? resolved.toLowerCase() : resolved;
}

export async function withHistoryLock(archiveDir, fn) {
  const key = archiveKey(archiveDir);
  const prev = historyOpLocks.get(key) || Promise.resolve();
  let release;
  const current = new Promise((resolve) => {
    release = resolve;
  });
  const chained = prev.then(() => current);
  historyOpLocks.set(key, chained);
  await prev;
  try {
    return await fn();
  } finally {
    release();
    if (historyOpLocks.get(key) === chained) {
      historyOpLocks.delete(key);
    }
  }
}

export function recordHistoryActivity(archiveDir, now = Date.now()) {
  lastActivityByArchive.set(archiveKey(archiveDir), now);
}

function normalizePosix(relPath) {
  return String(relPath || '').replace(/\\/g, '/').replace(/^\/+|\/+$/g, '').normalize('NFC');
}

function hasPathTraversal(relPath) {
  return String(relPath || '')
    .replace(/\\/g, '/')
    .split('/')
    .some((seg) => seg === '..' || seg === '.');
}

const formerFilesOf = (ch) => (Array.isArray(ch.formerFiles) ? ch.formerFiles : [])
  .filter((name) => typeof name === 'string' && /^[^\\/]+\.md$/i.test(name));

const chapterPath = (msId, name) => normalizePosix(`manuscripts/${msId}/${name}`);
const chaptersOf = (meta) => (Array.isArray(meta?.chapters) ? meta.chapters : []).filter(
  (c) => c && typeof c.file === 'string' && Number.isFinite(Number(c.n))
);

const namesOf = (ch) => [...formerFilesOf(ch), normalizePosix(ch.file)];
const chapterInfo = (msId, ch, now, manifests) => ({ msId, chNum: Number(ch.n), file: normalizePosix(ch.file), formerFiles: formerFilesOf(ch), now, manifests });

/** Which chapter this file is (`now`) or was, or null for a file that is no chapter. */
async function getDeclaredChapterInfo(archiveDir, relPath, manifests = null) {
  const parts = normalizePosix(relPath).split('/');
  if (parts.length !== 3 || parts[0] !== 'manuscripts' || !parts[2].toLowerCase().endsWith('.md')) {
    return null;
  }
  const msId = parts[1];
  const named = (c) => normalizePosix(c.file) === parts[2];
  const here = chaptersOf(await readJsonIfExists(manuscriptMetaPath(archiveDir, msId), null));
  const ch = here.find(named);
  if (ch) return chapterInfo(msId, ch, true, manifests);
  // Gone from the manuscript: the newest day that has a chapter of this name knows which one it was, or else the newest
  // with one that had this name before.
  const days = manifests || (await readAllSnapshotManifests(archiveDir));
  for (const had of [named, (c) => formerFilesOf(c).includes(parts[2])]) {
    for (const m of days) {
      const was = chaptersOf(await manuscriptOnDay(archiveDir, m, msId)).find(had);
      if (!was) continue;
      // A chapter that is there still has another name now, and this file is only one of yours.
      const cur = here.find((c) => Number(c.n) === Number(was.n));
      if (cur && (await chapterPathOnDay(archiveDir, m, chapterInfo(msId, cur, true, days))) === chapterPath(msId, was.file)) return null;
      const info = { ...chapterInfo(msId, was, false, days), others: cur ? namesOf(cur) : [] };
      return had === named || !(await wasAnotherFile(archiveDir, days, chapterPath(msId, parts[2]), info)) ? info : null;
    }
  }
  return null;
}

/** Whether a file of this name is yours beside the chapter, now or on some day. */
async function wasAnotherFile(archiveDir, manifests, relPath, chapter) {
  if (await safeStat(safeResolve(archiveDir, ...relPath.split('/')))) return true;
  for (const m of manifests) {
    if (m.files.some((f) => normalizePosix(f.path) === relPath) && (await chapterPathOnDay(archiveDir, m, chapter)) !== relPath) return true;
  }
  return false;
}

/** `manuscript.json` as it was on a day. A day is read once for each request, so this is too. */
const manuscriptsOnDay = new WeakMap();
async function manuscriptOnDay(archiveDir, manifest, msId) {
  if (!manuscriptsOnDay.has(manifest)) manuscriptsOnDay.set(manifest, new Map());
  const known = manuscriptsOnDay.get(manifest);
  if (!known.has(msId)) {
    const metaRel = chapterPath(msId, 'manuscript.json');
    const entry = manifest.files.find((f) => normalizePosix(f.path) === metaRel);
    const raw = entry?.obj ? tryDecodeUtf8(await readHistoryObject(archiveDir, entry.obj, entry.sha256)) : null;
    let meta = null;
    try {
      meta = raw ? JSON.parse(raw) : null;
    } catch {}
    known.set(msId, meta);
  }
  return known.get(msId);
}

const fileOfDay = (m) => m._fileName || `${m.id}.json`;

/**
 * The file a chapter was on each day that has it (`files`), every name it had (`names`), and those of
 * other chapters that had its number (`others`). Its number stays with it, but once a chapter is removed, a file that you
 * add by hand may get its number. So days count back (and on) from the chapter as long as it was there. Behind a day of the
 * same computer without it, only those count that have a name of this chapter.
 */
async function chapterDays(archiveDir, { msId, chNum, file, formerFiles, now, manifests, others: later = [] }) {
  const days = manifests || (await readAllSnapshotManifests(archiveDir)); // newest first
  const rows = [];
  for (const m of days) {
    const meta = await manuscriptOnDay(archiveDir, m, msId);
    const list = chaptersOf(meta);
    rows.push({ m, meta, list, ch: list.find((c) => Number(c.n) === chNum) });
  }
  const names = new Set([...formerFiles, file]);
  const others = new Set(later);
  const out = new Map();
  const walk = (from, step, computer) => {
    let gone = false;
    for (let i = from; rows[i]; i += step) {
      const { m, meta, ch } = rows[i];
      if (!ch) {
        if (meta && (computer === undefined || computer === m.machineTag)) gone = true;
        continue;
      }
      const its = namesOf(ch);
      if (gone && !its.some((name) => names.has(name))) {
        for (const name of its) others.add(name);
        continue;
      }
      gone = false;
      computer = m.machineTag;
      for (const name of its) names.add(name);
      out.set(fileOfDay(m), chapterPath(msId, ch.file));
    }
  };
  const start = now ? 0 : Math.max(0, rows.findIndex((r) => r.ch && normalizePosix(r.ch.file) === file));
  walk(start, 1);
  walk(start - 1, -1, rows[start]?.m.machineTag);

  // A file that you added by hand is a chapter before `manuscript.json` says so. Its name then is a former one now.
  const first = rows.findLastIndex((r) => out.has(fileOfDay(r.m)));
  for (const { m, list } of rows.slice(first + 1)) {
    const others = new Set(list.map((c) => chapterPath(msId, c.file)));
    const there = new Set(m.files.map((f) => normalizePosix(f.path)));
    const was = [...names].reverse().map((name) => chapterPath(msId, name)).find((p) => there.has(p) && !others.has(p));
    if (was) out.set(fileOfDay(m), was);
  }
  return { files: out, names, others };
}
const daysOf = (archiveDir, chapter) => (chapter.days ??= chapterDays(archiveDir, chapter));

/** The file this chapter was on a day, or null when it was not there. */
async function chapterPathOnDay(archiveDir, manifest, chapter) {
  return (await daysOf(archiveDir, chapter)).files.get(fileOfDay(manifest)) ?? null;
}

async function findSnapshotEntryForPath(archiveDir, manifest, relPath, declaredChapter) {
  const at = (p) => manifest.files.find((f) => normalizePosix(f.path) === p) || null;
  // The chapter first: a file of yours may have had, on that day, the name that the chapter has now.
  const histDeclared = declaredChapter && (await chapterPathOnDay(archiveDir, manifest, declaredChapter));
  return (histDeclared && at(histDeclared)) || at(normalizePosix(relPath));
}

async function collectHistoricalChapterPaths(archiveDir, manifests, declaredChapter) {
  if (!declaredChapter) return [];
  const paths = new Set();
  const onDay = new Map();
  for (const m of manifests) {
    const p = await chapterPathOnDay(archiveDir, m, declaredChapter);
    onDay.set(m, p);
    if (p) paths.add(p);
  }
  // Names it had between two days, unless another file has that name, now or on a day.
  for (const name of (await daysOf(archiveDir, declaredChapter)).names) {
    const p = chapterPath(declaredChapter.msId, name);
    if (manifests.some((m) => onDay.get(m) !== p && m.files.some((f) => normalizePosix(f.path) === p))) paths.delete(p);
    else if (!(await safeStat(safeResolve(archiveDir, ...p.split('/'))))) paths.add(p);
  }
  return [...paths];
}

function sha256Buf(buf) {
  return crypto.createHash('sha256').update(buf).digest('hex');
}

function sha256FileStreaming(filePath) {
  return new Promise((resolve, reject) => {
    const hash = crypto.createHash('sha256');
    const stream = fsSync.createReadStream(filePath, { highWaterMark: 64 * 1024 });
    stream.on('data', (chunk) => hash.update(chunk));
    stream.on('end', () => resolve(hash.digest('hex')));
    stream.on('error', reject);
  });
}

function isTextFileName(name) {
  return TEXT_EXTS.has(path.posix.extname(String(name || '')).toLowerCase());
}

async function safeReadDir(dirPath) {
  try {
    return await fs.readdir(dirPath, { withFileTypes: true });
  } catch (err) {
    if (err && (err.code === 'ENOENT' || err.code === 'ENOTDIR')) return [];
    throw err;
  }
}

async function safeStat(filePath) {
  try {
    return await fs.stat(filePath);
  } catch {
    return null;
  }
}

async function safeReadBuf(filePath) {
  try {
    return await fs.readFile(filePath);
  } catch (err) {
    if (err && err.code === 'ENOENT') return null;
    throw err;
  }
}

function tryDecodeUtf8(buf) {
  if (!buf) return null;
  try {
    return STRICT_UTF8.decode(buf);
  } catch {
    return null;
  }
}

function extractMemoryId(text) {
  if (typeof text !== 'string') return null;
  const fm = /^\uFEFF?---\r?\n([\s\S]*?)\r?\n---/.exec(text);
  if (!fm) return null;
  const m = /^id:\s*(.+)$/m.exec(fm[1]);
  if (!m) return null;
  let val = m[1].trim();
  if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
    val = val.slice(1, -1);
  }
  return val || null;
}

/**
 * Return a stable, anonymous per-computer tag (`<platform>-<6hex>`) persisted inside machine-local
 * `.alexandria/machine-id` so two synced computers never overwrite each other's day manifest.
 */
export async function getMachineHistoryTag(archiveDir, explicitTag = null) {
  if (typeof explicitTag === 'string' && /^[a-z0-9][a-z0-9_-]{1,31}$/i.test(explicitTag.trim())) {
    return explicitTag.trim().toLowerCase();
  }
  const key = archiveKey(archiveDir);
  if (cachedMachineTags.has(key)) return cachedMachineTags.get(key);

  const idFile = path.join(path.resolve(archiveDir), '.alexandria', 'machine-id');
  try {
    const raw = (await fs.readFile(idFile, 'utf8')).trim();
    if (/^[a-z0-9][a-z0-9_-]{1,31}$/i.test(raw)) {
      cachedMachineTags.set(key, raw.toLowerCase());
      return raw.toLowerCase();
    }
  } catch {}

  const fresh = `${process.platform}-${crypto.randomBytes(3).toString('hex')}`;
  try {
    await ensureDir(path.dirname(idFile));
    await atomicWriteFile(idFile, `${fresh}\n`, 'utf8');
  } catch {
    // Non-fatal if `.alexandria` is read-only; keep ephemeral tag in memory.
  }
  cachedMachineTags.set(key, fresh);
  return fresh;
}

export function classifyHistoryPath(relPath, sampleText = null) {
  const rel = normalizePosix(relPath);
  const parts = rel.split('/');
  const top = parts[0] || '';
  const base = path.posix.basename(rel);
  const stem = base.replace(/\.[^.]+$/, '');

  if (top === 'manuscripts' && parts.length >= 3) {
    const msId = parts[1];
    if (base.toLowerCase() === 'manuscript.json') {
      return { domain: 'manuscript', title: `${msId} · order`, openRoute: `#studio/${msId}` };
    }
    const chM = /^(\d+)/.exec(base);
    const chKey = chM ? String(parseInt(chM[1], 10)).padStart(2, '0') : null;
    return {
      domain: 'manuscript',
      title: `${msId} · ${stem}`,
      openRoute: chKey ? `#studio/${msId}/${chKey}` : `#studio/${msId}`,
    };
  }
  if (top === 'memory' && parts[1] === 'notes' && parts.length >= 3) {
    const noteRel = parts.slice(2).join('/');
    const enc = noteRel.split('/').map(encodeURIComponent).join('/');
    return { domain: 'note', title: noteRel.replace(/\.md$/i, ''), openRoute: `#human-memory/n/${enc}` };
  }
  if (top === 'memory' && parts[1] === 'yours' && parts.length >= 3) {
    const fmId = extractMemoryId(sampleText);
    const dateM = /^(\d{4}-\d{2}-\d{2})/.exec(base);
    const id = fmId || (dateM ? `h-${dateM[1]}` : null);
    return {
      domain: 'memory',
      title: stem,
      openRoute: id ? `#human-memory/${encodeURIComponent(id)}` : '#human-memory',
    };
  }
  if (top === 'notes' && base.toLowerCase().endsWith('.jsonl')) {
    return { domain: 'annotations', title: `Notes on ${stem}`, openRoute: `#reader/${stem}` };
  }
  if (top === 'books' && parts.length >= 3) {
    const isSource = /^source\./i.test(base);
    return {
      domain: isSource ? 'book-source' : 'book',
      title: `${parts[1]} · ${base}`,
      openRoute: `#reader/${parts[1]}`,
    };
  }
  if (top === 'memory' && parts[1] === 'agents' && parts.length >= 3) {
    return { domain: 'agent-memory', title: `${parts[2]} · ${stem}`, openRoute: `#agent-memory/${encodeURIComponent(parts[2])}` };
  }
  if (top === 'discoveries') {
    const isDisc = base.toLowerCase().endsWith('.json') && base.toLowerCase() !== 'settings.json';
    return {
      domain: 'discovery',
      title: stem,
      openRoute: isDisc ? `#discovery/${encodeURIComponent(stem)}` : '#discovery',
    };
  }
  if (top === 'proposals') {
    return { domain: 'proposals', title: stem, openRoute: '#human-memory' };
  }
  if (top === 'privacy') {
    return { domain: 'privacy', title: stem, openRoute: '#settings' };
  }
  if (top === 'scholar') {
    return { domain: 'scholar', title: rel, openRoute: '#sources' };
  }
  if (top === 'summons') {
    return { domain: 'summon', title: stem, openRoute: '#human-memory' };
  }
  if (rel.toLowerCase() === 'state.json') {
    return { domain: 'state', title: 'Saved places & settings', openRoute: null };
  }
  return { domain: 'other', title: rel, openRoute: null };
}

export function computeLineDiff(currentText, otherText, { maxLcsLines = 400 } = {}) {
  const a = String(currentText ?? '').replace(/\r\n/g, '\n').split('\n');
  const b = String(otherText ?? '').replace(/\r\n/g, '\n').split('\n');
  if (a.length === b.length && a.every((l, i) => l === b[i])) {
    return a.map((text) => ({ type: 'same', text }));
  }

  let start = 0;
  while (start < a.length && start < b.length && a[start] === b[start]) start++;
  let endA = a.length - 1;
  let endB = b.length - 1;
  while (endA >= start && endB >= start && a[endA] === b[endB]) {
    endA--;
    endB--;
  }

  const out = [];
  for (let i = 0; i < start; i++) out.push({ type: 'same', text: a[i] });
  const midA = a.slice(start, endA + 1);
  const midB = b.slice(start, endB + 1);

  if (midA.length === 0) {
    for (const text of midB) out.push({ type: 'added', text });
  } else if (midB.length === 0) {
    for (const text of midA) out.push({ type: 'removed', text });
  } else if (midA.length <= maxLcsLines && midB.length <= maxLcsLines) {
    const m = midA.length;
    const n = midB.length;
    const dp = new Uint32Array((m + 1) * (n + 1));
    const stride = n + 1;
    for (let i = m - 1; i >= 0; i--) {
      for (let j = n - 1; j >= 0; j--) {
        if (midA[i] === midB[j]) {
          dp[i * stride + j] = dp[(i + 1) * stride + (j + 1)] + 1;
        } else {
          const down = dp[(i + 1) * stride + j];
          const right = dp[i * stride + (j + 1)];
          dp[i * stride + j] = down >= right ? down : right;
        }
      }
    }
    let i = 0;
    let j = 0;
    while (i < m && j < n) {
      if (midA[i] === midB[j]) {
        out.push({ type: 'same', text: midA[i] });
        i++;
        j++;
      } else if (dp[(i + 1) * stride + j] >= dp[i * stride + (j + 1)]) {
        out.push({ type: 'removed', text: midA[i++] });
      } else {
        out.push({ type: 'added', text: midB[j++] });
      }
    }
    while (i < m) out.push({ type: 'removed', text: midA[i++] });
    while (j < n) out.push({ type: 'added', text: midB[j++] });
  } else {
    for (const text of midA) out.push({ type: 'removed', text });
    for (const text of midB) out.push({ type: 'added', text });
  }

  for (let i = endA + 1; i < a.length; i++) out.push({ type: 'same', text: a[i] });
  return out;
}

function historyDaysDir(archiveDir) {
  return safeResolve(archiveDir, HISTORY_DIR_NAME, 'days');
}

function historyObjectsDir(archiveDir) {
  return safeResolve(archiveDir, HISTORY_DIR_NAME, 'objects');
}

function safeExtForObject(relPath) {
  const raw = path.posix.extname(String(relPath || '')).toLowerCase();
  return /^\.[a-z0-9]{1,10}$/.test(raw) ? raw : '.bin';
}

function objectRelPath(sha256, ext) {
  return `${sha256.slice(0, 2)}/${sha256}${ext}`;
}

/**
 * Run `fn(item, index)` for every item, a few at once: a safe write waits for the disk, and thousands
 * one after another would keep you waiting. After a failure no new item is begun, and the error is
 * thrown only once everything already begun has ended.
 */
export async function eachAtOnce(items, fn, limit = 16) {
  let next = 0;
  let failure = null;
  const work = async () => {
    while (next < items.length && !failure) {
      const i = next++;
      try {
        await fn(items[i], i);
      } catch (err) {
        failure = failure || { err };
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, work));
  if (failure) throw failure.err;
}

const objectsBeingWritten = new Map(); // absolute path -> promise, so two equal pages write one object

async function storeHistoryObject(archiveDir, relPath, buf) {
  const sha256 = sha256Buf(buf);
  const ext = safeExtForObject(relPath);
  const objRel = objectRelPath(sha256, ext);
  const objAbs = safeResolve(historyObjectsDir(archiveDir), ...objRel.split('/'));

  const existing = await safeStat(objAbs);
  if (existing && existing.isFile() && existing.size === buf.length) {
    return { sha256, objRel, written: false };
  }
  const underway = objectsBeingWritten.get(objAbs);
  if (underway) {
    await underway;
    return { sha256, objRel, written: false };
  }
  const writing = ensureDir(path.dirname(objAbs)).then(() => atomicWriteFile(objAbs, buf));
  objectsBeingWritten.set(objAbs, writing);
  try {
    await writing;
  } finally {
    objectsBeingWritten.delete(objAbs);
  }
  return { sha256, objRel, written: true };
}

export async function readHistoryObject(archiveDir, objRel, expectedSha256 = null) {
  if (!objRel || typeof objRel !== 'string' || hasPathTraversal(objRel)) return null;
  const objAbs = safeResolve(historyObjectsDir(archiveDir), ...objRel.split('/'));
  const buf = await safeReadBuf(objAbs);
  if (!buf) return null;
  if (expectedSha256 && sha256Buf(buf) !== expectedSha256) return null;
  return buf;
}

/**
 * Collect every tracked user-authored archive file, plus `books/<id>/meta.json` and
 * reference-only `books/<id>/source.<ext>` entries (EPUBs/PDFs are hashed by path and never copied).
 */
export async function collectTrackedArchiveFiles(archiveDir) {
  const base = path.resolve(archiveDir);
  const found = [];

  async function walk(absDir, relPrefix) {
    const entries = await safeReadDir(absDir);
    for (const ent of entries) {
      if (SKIP_FILE_RE.test(ent.name)) continue;
      if (ent.isSymbolicLink()) continue;
      const abs = path.join(absDir, ent.name);
      const rel = relPrefix ? `${relPrefix}/${ent.name}` : ent.name;
      if (ent.isDirectory()) {
        // Versions keep their own past, and the days of writing are numbers, not pages to go back to.
        if (['versions', 'days'].includes(ent.name) && /^manuscripts\/[^/]+$/.test(relPrefix)) continue;
        await walk(abs, rel);
      } else if (ent.isFile()) {
        found.push({ path: normalizePosix(rel), abs, referenceOnly: false });
      }
    }
  }

  for (const rootRel of TRACKED_ROOTS) {
    const abs = path.join(base, ...rootRel.split('/'));
    const st = await safeStat(abs);
    if (st && st.isDirectory()) {
      await walk(abs, rootRel);
    }
  }

  // Books: include `meta.json` (copied into history objects) and `source.*` (hash & path only, never copied).
  const booksBase = path.join(base, 'books');
  const bookDirs = await safeReadDir(booksBase);
  for (const d of bookDirs) {
    if (!d.isDirectory() || d.name.startsWith('.')) continue;
    const bookAbs = path.join(booksBase, d.name);
    const bEntries = await safeReadDir(bookAbs);
    for (const be of bEntries) {
      if (!be.isFile() || be.name.startsWith('.')) continue;
      if (be.name.toLowerCase() === 'meta.json') {
        found.push({ path: normalizePosix(`books/${d.name}/${be.name}`), abs: path.join(bookAbs, be.name), referenceOnly: false });
      } else if (/^source\./i.test(be.name)) {
        found.push({ path: normalizePosix(`books/${d.name}/${be.name}`), abs: path.join(bookAbs, be.name), referenceOnly: true });
      }
    }
  }

  const stateAbs = path.join(base, 'state.json');
  const stateSt = await safeStat(stateAbs);
  if (stateSt && stateSt.isFile()) {
    found.push({ path: 'state.json', abs: stateAbs, referenceOnly: false });
  }

  found.sort((a, b) => a.path.localeCompare(b.path, 'en'));
  return found;
}

export function assertValidSnapshotId(id) {
  if (
    typeof id !== 'string' ||
    !/^[0-9]{4}-[0-9]{2}-[0-9]{2}(?:-[a-z0-9][a-z0-9_-]{0,40}|T[0-9]{2}-[0-9]{2}-[0-9]{2}Z(?:-[a-z0-9_-]{1,40})?)?$/i.test(id)
  ) {
    throw httpError(400, 'Invalid history snapshot id.');
  }
  return id;
}

async function allocateCheckpointId(daysDir, nowMs, machineTag) {
  const baseId = new Date(nowMs)
    .toISOString()
    .replace(/\.\d{3}Z$/, 'Z')
    .replace(/:/g, '-');
  let candidate = machineTag ? `${baseId}-${machineTag}` : baseId;
  let seq = 0;
  while (await safeStat(safeResolve(daysDir, `${candidate}.json`))) {
    seq += 1;
    candidate = `${baseId}-${machineTag || 'cp'}-${String(seq).padStart(2, '0')}`;
  }
  return candidate;
}

function computeSnapshotCounts(files) {
  const counts = {
    manuscripts: 0,
    notes: 0,
    memories: 0,
    annotations: 0,
    books: 0,
    totalFiles: 0,
  };
  let totalBytes = 0;
  for (const f of files) {
    if (!f) continue;
    counts.totalFiles += 1;
    if (!f.referenceOnly) totalBytes += typeof f.size === 'number' ? f.size : 0;
    if (f.domain === 'manuscript' && String(f.path || '').endsWith('.md')) counts.manuscripts += 1;
    else if (f.domain === 'note') counts.notes += 1;
    else if (f.domain === 'memory') counts.memories += 1;
    else if (f.domain === 'annotations') counts.annotations += 1;
    else if (f.domain === 'book') counts.books += 1;
  }
  return { counts, totalBytes };
}

function summarizeSnapshot(record) {
  return {
    id: record.id,
    day: record.day,
    at: record.at,
    name: record.name ?? null,
    auto: Boolean(record.auto),
    machineTag: record.machineTag ?? null,
    source: 'snapshot',
    counts: record.counts || { manuscripts: 0, notes: 0, memories: 0, annotations: 0, books: 0, totalFiles: 0 },
    totalBytes: typeof record.totalBytes === 'number' ? record.totalBytes : 0,
    changed: Number.isInteger(record.changed) ? record.changed : null,
  };
}

/** Pages of words by path: not settings, privacy, logs, book files or the order of a draft's chapters. */
function wordPages(files) {
  const pages = new Map();
  for (const f of files) {
    if (!f || !f.words || f.referenceOnly) continue;
    const base = path.posix.basename(String(f.path || '')).toLowerCase();
    const isPage =
      ['note', 'memory', 'annotations', 'agent-memory', 'summon', 'scholar', 'proposals'].includes(f.domain) ||
      (f.domain === 'manuscript' && base.endsWith('.md')) ||
      (f.domain === 'discovery' && /^d-.+\.json$/.test(base));
    if (isPage) pages.set(f.path, f.sha256);
  }
  return pages;
}

/** How many pages were added, changed or taken away since the newest copy of an earlier day; null without one. */
function countChangedPages(files, dayStr, manifests) {
  const before = manifests.find((m) => typeof m.day === 'string' && m.day < dayStr);
  if (!before) return null;
  const then = wordPages(before.files);
  let changed = 0;
  for (const [p, sha] of wordPages(files)) {
    if (then.get(p) !== sha) changed += 1;
    then.delete(p);
  }
  return changed + then.size;
}

export async function readAllSnapshotManifests(archiveDir) {
  const daysDir = historyDaysDir(archiveDir);
  const entries = await safeReadDir(daysDir);
  const manifests = [];
  const unreadable = [];
  for (const e of entries) {
    if (!e.isFile() || !e.name.endsWith('.json') || e.name.startsWith('.')) continue;
    let rec = null;
    try {
      rec = await readJsonIfExists(safeResolve(daysDir, e.name), null);
    } catch {
      // Skip truncated or half-synced manifest files rather than failing all history routes.
      unreadable.push(e.name);
      continue;
    }
    if (rec && typeof rec === 'object' && typeof rec.id === 'string' && Array.isArray(rec.files)) {
      rec.files = rec.files.filter((f) => f && typeof f === 'object' && typeof f.path === 'string');
      Object.defineProperty(rec, '_fileName', { value: e.name, enumerable: false, configurable: true });
      manifests.push(rec);
    } else {
      unreadable.push(e.name);
    }
  }
  manifests.sort((a, b) => {
    if (a.at !== b.at) return a.at < b.at ? 1 : -1;
    if (a.id !== b.id) return a.id < b.id ? 1 : -1;
    return String(a._fileName || '').localeCompare(String(b._fileName || ''));
  });
  Object.defineProperty(manifests, '_unreadableCount', {
    value: unreadable.length,
    enumerable: false,
    configurable: true,
  });
  Object.defineProperty(manifests, '_unreadable', { value: unreadable, enumerable: false, configurable: true });
  return manifests;
}

/**
 * What the days that cannot be read still say: the pages they name for each object, as far as their text goes. A page is
 * null where its name is lost. The whole day may be back tomorrow, when the rest of it has arrived. `closed`: a day cannot
 * even be opened, so it says nothing.
 */
async function pagesInUnreadableDays(archiveDir, names) {
  const pages = new Map();
  let closed = false;
  for (const name of names) {
    let raw = '';
    try {
      raw = (await safeReadBuf(safeResolve(historyDaysDir(archiveDir), name)))?.toString('utf8') || '';
    } catch {
      closed = true;
    }
    let page = null;
    for (const [, key, value] of raw.matchAll(/"(path|obj)"\s*:\s*("(?:[^"\\]|\\.)*")/g)) {
      let text = null;
      try {
        text = JSON.parse(value);
      } catch {}
      if (key === 'path') page = text;
      else {
        if (!pages.has(text)) pages.set(text, new Set());
        pages.get(text).add(page);
        page = null;
      }
    }
  }
  return { pages, closed };
}

const foldCase = process.platform === 'win32' || process.platform === 'darwin';
const pageKey = (p) => (foldCase ? normalizePosix(p).toLowerCase() : normalizePosix(p));
const pagePrint = (p) => sha256Buf(Buffer.from(pageKey(p), 'utf8'));

/** A day without some pages: { day, objs, entries }, or null when it has none of them. */
function withoutPages(m, isGone) {
  const files = m.files.filter((f) => !isGone(f.path));
  // A checkpoint made before a restore also names the files that restore changed, brought back or made private.
  const named = {};
  let unnamed = false;
  for (const key of ['changedByRestore', 'addedByRestore', 'madePrivateByRestore']) {
    if (!Array.isArray(m[key])) continue;
    named[key] = m[key].filter((x) => x && !isGone(x.path ?? x));
    if (named[key].length !== m[key].length) unnamed = true;
  }
  const entries = m.files.length - files.length;
  if (!entries && !unnamed) return null;
  const { counts, totalBytes } = computeSnapshotCounts(files);
  const objs = m.files.filter((f) => f.obj && isGone(f.path)).map((f) => f.obj);
  return { day: { ...m, counts, totalBytes, ...named, files }, objs, entries };
}

/**
 * A forgetting that is not finished, in a file of its own: `history/forgotten/<id>.json`, { at, pages, files, days }.
 * pages: the prints of every name the page had. files: kept copies that are still to be removed; a file may be locked, or
 * the app stopped halfway, and no day names them any more. days: those that could not be read, and may still have the page.
 * Nothing can make such a record again, so it is no cache.
 */
const forgottenDir = (archiveDir) => safeResolve(archiveDir, 'history', 'forgotten');
async function readForgotten(archiveDir) {
  const out = [];
  for (const e of await safeReadDir(forgottenDir(archiveDir))) {
    if (!e.isFile() || !e.name.endsWith('.json') || e.name.startsWith('.')) continue;
    // One that has not arrived whole is read another time.
    const rec = await readJsonIfExists(safeResolve(forgottenDir(archiveDir), e.name), null).catch(() => null);
    const list = (key, ok) => (Array.isArray(rec?.[key]) ? rec[key] : []).filter((x) => typeof x === 'string' && ok(x));
    const pages = list('pages', Boolean);
    if (!pages.length) continue;
    out.push({
      name: e.name,
      at: String(rec.at || ''),
      pages,
      files: list('files', (x) => /^(?:history\/objects\/[^/\\]+|\.trash)\/[^/\\]+$/.test(x) && !hasPathTraversal(x)),
      days: list('days', (x) => /^[^./\\][^/\\]*\.json$/.test(x)),
    });
  }
  return out;
}
async function writeForgotten(archiveDir, { name, ...rec }) {
  const file = safeResolve(forgottenDir(archiveDir), name);
  if (rec.files.length || rec.days.length) await atomicWriteJson(file, rec);
  else await fs.unlink(file).catch(() => {});
}

/**
 * Goes on with what was forgotten. A day that can be read by now gives the page up too, unless it was kept since: then you
 * have written the page again. An object that a day names is kept, and so is one that a day which cannot be read names for
 * another page: that one is looked at again later. `stuck` is what could not be removed, also because a day is locked.
 */
async function finishForgetting(archiveDir, records, manifests, unreadable = []) {
  const done = { removedObjects: 0, removedCopies: 0, freedBytes: 0, stuck: [] };
  if (!records.length) return done;
  for (const r of records) {
    const pages = new Set(r.pages);
    const waiting = [];
    for (const name of r.days) {
      const m = manifests.find((x) => x._fileName === name);
      if (!m) {
        if (unreadable.includes(name)) waiting.push(name);
        continue;
      }
      const left = String(m.at) > r.at ? null : withoutPages(m, (p) => pages.has(pagePrint(p)));
      if (!left) continue;
      r.files = [...new Set([...r.files, ...left.objs.map((obj) => `history/objects/${obj}`)])];
      await writeForgotten(archiveDir, r); // before the day lets go of them
      try {
        await atomicWriteJson(safeResolve(historyDaysDir(archiveDir), name), left.day);
        m.files = left.day.files;
      } catch {
        waiting.push(name);
      }
    }
    r.days = waiting;
  }

  const named = new Set(manifests.flatMap((m) => m.files.map((f) => f.obj)));
  const doubtful = await pagesInUnreadableDays(archiveDir, unreadable);
  const owners = new Map(); // two pages with the same words may both be forgotten
  for (const r of records) for (const file of r.files) owners.set(file, new Set([...(owners.get(file) || []), ...r.pages]));
  for (const r of records) {
    const left = [];
    for (const file of r.files) {
      const copy = file.startsWith('.trash/');
      const obj = file.slice('history/objects/'.length);
      if (!copy && named.has(obj)) continue;
      if (!copy && [...(doubtful.pages.get(obj) || [])].some((page) => page === null || !owners.get(file).has(pagePrint(page)))) {
        left.push(file);
        continue;
      }
      const abs = safeResolve(archiveDir, ...file.split('/'));
      const st = await safeStat(abs);
      if (!copy && doubtful.closed && st) {
        left.push(file);
        done.stuck.push({ file, pages: r.pages });
        continue;
      }
      try {
        await fs.unlink(abs);
        done[copy ? 'removedCopies' : 'removedObjects'] += 1;
        done.freedBytes += st?.size || 0;
      } catch (err) {
        if (err.code === 'ENOENT') continue;
        left.push(file);
        done.stuck.push({ file, pages: r.pages });
      }
    }
    await writeForgotten(archiveDir, { ...r, files: left });
  }
  return done;
}

/**
 * For each path, the newest day whose copy `sound` accepts, with the days read once for all of them. `here` says
 * whether a stored copy may be opened (one that is only in the cloud is not).
 */
export async function findSoundVersions(archiveDir, relPaths, { sound, here }) {
  const base = path.resolve(archiveDir);
  const manifests = await readAllSnapshotManifests(base);
  const found = new Map();
  for (const relPath of relPaths) {
    // A folder or a name the history does not know must not lose the offer for every other file.
    const declared = await getDeclaredChapterInfo(base, relPath, manifests).catch(() => null);
    for (const m of manifests) {
      const entry = await findSnapshotEntryForPath(base, m, relPath, declared);
      if (!entry?.obj || !entry.sha256) continue;
      if (!(await here(safeResolve(historyObjectsDir(base), ...entry.obj.split('/'))))) continue;
      const buf = await readHistoryObject(base, entry.obj, entry.sha256);
      if (!buf || !sound(relPath, buf)) continue;
      found.set(relPath, { versionId: `snap:${m.id}`, day: m.day });
      break;
    }
  }
  return found;
}

/**
 * Capture an incremental plain-file content-addressed snapshot of the archive.
 * - Reuses `sha256`, `obj`, and `words` from the previous snapshot whenever `size` and `mtimeMs`
 *   are unchanged (zero file reads for unchanged files!).
 * - Book source binaries (`books/<id>/source.*`) are recorded by path & streaming SHA-256 only
 *   and are never copied into `history/objects/`.
 * - Auto day snapshots are named `<YYYY-MM-DD>-<machineTag>.json` so two synced computers never
 *   overwrite each other's day manifest while sharing immutable content-addressed objects.
 */
export async function captureArchiveSnapshot(
  archiveDir,
  opts = {}
) {
  return withHistoryLock(archiveDir, () => captureArchiveSnapshotUnlocked(archiveDir, opts));
}

export async function captureArchiveSnapshotUnlocked(
  archiveDir,
  {
    name = null,
    auto = false,
    checkpoint = false,
    day = null,
    machineTag = null,
    now = Date.now(),
    prune = true,
    pruneOpts = {},
  } = {}
) {
  const t0 = performance.now();
  const base = path.resolve(archiveDir);
  const daysDir = historyDaysDir(base);
  await ensureDir(daysDir);

  const tag = await getMachineHistoryTag(base, machineTag);
  const atDate = new Date(now);
  const dayStr =
    typeof day === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(day)
      ? day
      : atDate.toISOString().slice(0, 10);
  const cleanName = typeof name === 'string' && name.trim() ? name.trim().slice(0, 120) : null;
  const isCheckpoint = Boolean(checkpoint || cleanName || !auto);
  const id = isCheckpoint ? await allocateCheckpointId(daysDir, now, tag) : `${dayStr}-${tag}`;

  // Load most recent snapshot for this machine (falling back to newest overall) to skip
  // re-reading unchanged files via size + mtimeMs (avoids mtime churn across synced machines).
  const prevManifests = await readAllSnapshotManifests(base);
  const prevByPath = new Map();
  const prevBase = prevManifests.find((m) => m.machineTag === tag) || prevManifests[0] || null;
  if (prevBase) {
    for (const pf of prevBase.files) {
      if (pf && typeof pf.path === 'string') {
        prevByPath.set(normalizePosix(pf.path), pf);
      }
    }
  }

  const tracked = await collectTrackedArchiveFiles(base);
  const found = new Array(tracked.length);
  let filesReused = 0;
  let filesHashed = 0;
  let bytesRead = 0;

  await eachAtOnce(tracked, async (item, i) => {
    const st = await safeStat(item.abs);
    if (!st || !st.isFile()) return;
    const mtimeRounded = Math.round(st.mtimeMs);
    const prev = prevByPath.get(item.path);

    // Fast incremental reuse when size and mtimeMs match the previous snapshot.
    if (prev && prev.size === st.size && prev.mtimeMs === mtimeRounded && prev.sha256) {
      let reusable = Boolean(item.referenceOnly === Boolean(prev.referenceOnly));
      if (reusable && prev.obj) {
        const objAbs = safeResolve(historyObjectsDir(base), ...prev.obj.split('/'));
        const objSt = await safeStat(objAbs);
        if (!objSt || !objSt.isFile()) reusable = false;
      }
      if (reusable) {
        found[i] = { ...prev };
        filesReused += 1;
        return;
      }
    }

    // Book source files (EPUB/PDF): hash by stream, record path & hash only, never copy bytes!
    if (item.referenceOnly) {
      const sha256 = await sha256FileStreaming(item.abs);
      filesHashed += 1;
      bytesRead += st.size;
      const cls = classifyHistoryPath(item.path);
      found[i] = {
        path: item.path,
        domain: cls.domain,
        title: cls.title,
        openRoute: cls.openRoute,
        size: st.size,
        mtimeMs: mtimeRounded,
        words: 0,
        sha256,
        obj: null,
        referenceOnly: true,
      };
      return;
    }

    if (st.size > MAX_SINGLE_OBJECT_BYTES && !isTextFileName(item.path)) {
      const sha256 = await sha256FileStreaming(item.abs);
      filesHashed += 1;
      bytesRead += st.size;
      const cls = classifyHistoryPath(item.path);
      found[i] = {
        path: item.path,
        domain: cls.domain,
        title: cls.title,
        openRoute: cls.openRoute,
        size: st.size,
        mtimeMs: mtimeRounded,
        words: 0,
        sha256,
        obj: null,
        referenceOnly: true,
      };
      return;
    }

    const buf = await safeReadBuf(item.abs);
    if (!buf) return;
    filesHashed += 1;
    bytesRead += buf.length;
    const { sha256, objRel } = await storeHistoryObject(base, item.path, buf);
    const decoded = isTextFileName(item.path) ? tryDecodeUtf8(buf) : null;
    const cls = classifyHistoryPath(item.path, decoded);
    const words = decoded != null ? wordCount(decoded) : 0;

    found[i] = {
      path: item.path,
      domain: cls.domain,
      title: cls.title,
      openRoute: cls.openRoute,
      size: buf.length,
      mtimeMs: mtimeRounded,
      words,
      sha256,
      obj: objRel,
    };
  });
  const files = found.filter(Boolean);

  const { counts, totalBytes } = computeSnapshotCounts(files);

  const record = {
    format: 'alexandria-day-snapshot',
    version: 1,
    id,
    day: dayStr,
    at: atDate.toISOString(),
    name: cleanName,
    auto: Boolean(auto && !cleanName && !checkpoint),
    machineTag: tag,
    counts,
    totalBytes,
    changed: countChangedPages(files, dayStr, prevManifests),
    files,
  };

  await atomicWriteJson(safeResolve(daysDir, `${id}.json`), record);

  if (prune) {
    await pruneHistoryUnlocked(base, pruneOpts).catch(() => {});
  }

  const tookMs = Math.round((performance.now() - t0) * 100) / 100;
  return {
    ...summarizeSnapshot(record),
    captureStats: { filesReused, filesHashed, bytesRead, tookMs },
  };
}

function isoWeekKey(dayStr) {
  const d = new Date(`${dayStr}T00:00:00Z`);
  if (Number.isNaN(d.getTime())) return dayStr;
  const target = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));
  const dayNum = (target.getUTCDay() + 6) % 7;
  target.setUTCDate(target.getUTCDate() - dayNum + 3);
  const firstThursday = new Date(Date.UTC(target.getUTCFullYear(), 0, 4));
  const week = 1 + Math.round(((target - firstThursday) / 86400000 - 3 + ((firstThursday.getUTCDay() + 6) % 7)) / 7);
  return `${target.getUTCFullYear()}-W${String(week).padStart(2, '0')}`;
}

async function measureHistoryObjects(archiveDir) {
  const objRoot = historyObjectsDir(archiveDir);
  const objects = new Map();
  let totalBytes = 0;

  const buckets = await safeReadDir(objRoot);
  for (const b of buckets) {
    if (!b.isDirectory() || b.name.startsWith('.')) continue;
    const bAbs = path.join(objRoot, b.name);
    const items = await safeReadDir(bAbs);
    for (const it of items) {
      if (!it.isFile() || it.name.startsWith('.')) continue;
      const abs = path.join(bAbs, it.name);
      const st = await safeStat(abs);
      if (!st || !st.isFile()) continue;
      const rel = `${b.name}/${it.name}`;
      objects.set(rel, { abs, size: st.size, mtimeMs: st.mtimeMs });
      totalBytes += st.size;
    }
  }
  return { objects, totalBytes };
}

/**
 * Enforce GFS retention (daily / weekly / monthly) and a hard byte cap (`maxBytes`, counting
 * shared objects across computers ONCE), then garbage-collect unreferenced `history/objects/`.
 */
export async function pruneHistory(archiveDir, opts = {}) {
  return withHistoryLock(archiveDir, () => pruneHistoryUnlocked(archiveDir, opts));
}

async function pruneHistoryUnlocked(
  archiveDir,
  {
    keepDaily = DEFAULT_KEEP_DAILY,
    keepWeekly = DEFAULT_KEEP_WEEKLY,
    keepMonthly = DEFAULT_KEEP_MONTHLY,
    maxBytes = DEFAULT_MAX_HISTORY_BYTES,
  } = {}
) {
  const base = path.resolve(archiveDir);
  const daysDir = historyDaysDir(base);
  const manifests = await readAllSnapshotManifests(base); // newest first
  if (manifests.length === 0) {
    return { kept: 0, prunedSnapshots: 0, removedObjects: 0, objectBytes: 0 };
  }

  const keepSet = new Set();
  const seenDays = new Set();
  const seenWeeks = new Set();
  const seenMonths = new Set();

  for (let i = 0; i < manifests.length; i++) {
    const m = manifests[i];
    const mKey = m._fileName || `${m.id}.json`;
    if (i === 0 || !m.auto || m.name) {
      keepSet.add(mKey);
      seenDays.add(`${m.day}|${m.machineTag || ''}`);
      seenWeeks.add(isoWeekKey(m.day));
      seenMonths.add(m.day.slice(0, 7));
      continue;
    }
    const dayKey = `${m.day}|${m.machineTag || ''}`;
    const weekKey = isoWeekKey(m.day);
    const monthKey = m.day.slice(0, 7);

    // Keep per-computer day snapshots within the daily window; thin by ISO week and month beyond that.
    const uniqueDayDates = new Set([...seenDays].map((k) => k.split('|')[0]));
    if (uniqueDayDates.size < keepDaily || uniqueDayDates.has(m.day)) {
      if (!seenDays.has(dayKey)) {
        seenDays.add(dayKey);
        seenWeeks.add(weekKey);
        seenMonths.add(monthKey);
        keepSet.add(mKey);
      }
    } else if (seenWeeks.size < keepWeekly && !seenWeeks.has(weekKey)) {
      seenWeeks.add(weekKey);
      seenMonths.add(monthKey);
      keepSet.add(mKey);
    } else if (seenMonths.size < keepMonthly && !seenMonths.has(monthKey)) {
      seenMonths.add(monthKey);
      keepSet.add(mKey);
    }
  }

  let keptManifests = manifests.filter((m) => keepSet.has(m._fileName || `${m.id}.json`));
  const toDelete = manifests.filter((m) => !keepSet.has(m._fileName || `${m.id}.json`));

  const { objects } = await measureHistoryObjects(base);

  const computeReferencedBytes = (list) => {
    const refs = new Set();
    let bytes = 0;
    for (const m of list) {
      for (const f of m.files) {
        if (f.obj && !refs.has(f.obj)) {
          refs.add(f.obj);
          const o = objects.get(f.obj);
          bytes += o ? o.size : (f.size || 0);
        }
      }
    }
    return { refs, bytes };
  };

  let refInfo = computeReferencedBytes(keptManifests);
  const pinnedManifests = keptManifests.filter((m, idx) => idx === 0 || !m.auto || Boolean(m.name));
  const pinnedBytes = computeReferencedBytes(pinnedManifests).bytes;
  // If pinned snapshots (the newest snapshot plus named/manual checkpoints) alone already exceed
  // `maxBytes` (e.g. large attachments in the current archive or in a named checkpoint), keep a
  // rolling historical delta budget above `pinnedBytes` so daily history is never wiped.
  const effectiveCap =
    typeof maxBytes === 'number' && maxBytes > 0
      ? pinnedBytes >= maxBytes
        ? pinnedBytes + Math.max(1024 * 1024, Math.round(maxBytes * 0.25))
        : maxBytes
      : 0;

  if (effectiveCap > 0 && refInfo.bytes > effectiveCap && keptManifests.length > 1) {
    while (refInfo.bytes > effectiveCap && keptManifests.length > 1) {
      let dropIdx = -1;
      for (let i = keptManifests.length - 1; i >= 1; i--) {
        if (keptManifests[i].auto && !keptManifests[i].name) {
          dropIdx = i;
          break;
        }
      }
      // Never delete named/manual/pre-restore checkpoints to satisfy automatic byte cap.
      if (dropIdx === -1) break;
      const [dropped] = keptManifests.splice(dropIdx, 1);
      toDelete.push(dropped);
      refInfo = computeReferencedBytes(keptManifests);
    }
  }

  const droppedObjRefs = new Set();
  let prunedSnapshots = 0;
  for (const m of toDelete) {
    for (const f of m.files) {
      if (f && f.obj) droppedObjRefs.add(f.obj);
    }
    const fname = m._fileName || `${m.id}.json`;
    try {
      await fs.unlink(safeResolve(daysDir, fname));
      prunedSnapshots += 1;
    } catch {
      // Ignore if already removed or locked.
    }
  }

  // What was forgotten and could not be removed then goes now.
  let { removedObjects } = await finishForgetting(base, await readForgotten(base), keptManifests, manifests._unreadable);

  // If any day manifest in `history/days/` was unreadable (e.g. half-synced or damaged), skip
  // object garbage collection so we never delete objects that manifest still references.
  if (!(manifests._unreadableCount > 0)) {
    const GRACE_MS = 60 * 60 * 1000;
    const nowMs = Date.now();
    for (const [objRel, info] of objects) {
      if (refInfo.refs.has(objRel)) continue;
      const isFreshSynced = !droppedObjRefs.has(objRel) && nowMs - (info.mtimeMs || 0) < GRACE_MS;
      if (isFreshSynced) continue;
      try {
        await fs.unlink(info.abs);
        removedObjects += 1;
      } catch {
        // Ignore locked files; will be cleaned on a later pass.
      }
    }
  }

  const after = await measureHistoryObjects(base);
  return {
    kept: keptManifests.length,
    prunedSnapshots,
    removedObjects,
    objectBytes: after.totalBytes,
  };
}

/**
 * Remove one or more pages from EVERY snapshot manifest in `history/days/` and garbage-collect
 * every object in `history/objects/` that is no longer referenced, so destroyed material is
 * genuinely forgotten across all earlier days.
 */
export async function forgetHistoryPaths(archiveDir, { relPath = null, ref = null, paths = null } = {}) {
  return withHistoryLock(archiveDir, async () => {
    const base = path.resolve(archiveDir);
    const targets = new Set();

    if (Array.isArray(paths)) {
      for (const p of paths) {
        if (typeof p === 'string' && p.trim()) {
          targets.add(await resolveRefToArchivePath(base, { relPath: p }));
        }
      }
    }
    if (relPath || ref) {
      targets.add(await resolveRefToArchivePath(base, { relPath, ref }));
    }
    if (targets.size === 0) {
      throw httpError(400, 'path, ref, or paths is required.');
    }

    const targetList = [...targets];
    const targetKeys = new Set(targetList.map(pageKey));
    const daysDir = historyDaysDir(base);
    const manifests = await readAllSnapshotManifests(base);

    // If a target is a declared manuscript chapter, also forget earlier declared filenames of
    // that chapter from snapshots (never touching undeclared sibling files like sync copies).
    const chapters = new Map();
    const trashed = [];
    const ownKeys = new Set(targetKeys); // every name these pages had
    for (const t of targetList) {
      const chInfo = await getDeclaredChapterInfo(base, t, manifests);
      if (chInfo) chapters.set(t, chInfo);
      const alternates = await collectHistoricalChapterPaths(base, manifests, chInfo);
      for (const p of alternates) ownKeys.add(pageKey(p));
      trashed.push(...(await listForgettableTrashCopies(base, t, alternates, manifests)));
    }

    let updatedSnapshots = 0;
    let removedEntries = 0;
    const removedObjRefs = new Set();
    const changed = [];

    for (const m of manifests) {
      // What its history lists of that day. A file of yours that had the chapter's name of today is not in it.
      const snapTargetKeys = new Set(targetKeys);
      for (const [t, chapter] of chapters) {
        const there = await findSnapshotEntryForPath(base, m, t, chapter);
        if (!there || pageKey(there.path) === pageKey(t)) continue;
        snapTargetKeys.delete(pageKey(t));
        snapTargetKeys.add(pageKey(there.path));
      }
      const left = withoutPages(m, (p) => snapTargetKeys.has(pageKey(p)));
      if (!left) continue;
      removedEntries += left.entries;
      for (const obj of left.objs) removedObjRefs.add(obj);
      changed.push([m._fileName || `${m.id}.json`, left.day]);
      m.files = left.day.files;
    }

    // Copies of the page in `.trash/` are listed among its earlier days, so they go with them. What is to go is written down
    // before the days let go of it.
    const rec = {
      name: `${new Date().toISOString().replace(/[-:.]/g, '')}-${crypto.randomBytes(4).toString('hex')}.json`,
      at: new Date().toISOString(),
      pages: [...ownKeys].map(pagePrint),
      files: [...trashed.map((name) => `.trash/${name}`), ...[...removedObjRefs].map((obj) => `history/objects/${obj}`)],
      days: [...manifests._unreadable],
    };
    const ours = (pages) => pages.some((p) => rec.pages.includes(p));
    const earlier = await readForgotten(base);
    for (const e of earlier) {
      if (!e.pages.every((p) => rec.pages.includes(p))) continue;
      rec.files = [...new Set([...rec.files, ...e.files])]; // the same page once more: one record is enough
      e.files = [];
      e.days = [];
    }
    if (rec.files.length || rec.days.length) await writeForgotten(base, rec);
    for (const [fname, updated] of changed) {
      await atomicWriteJson(safeResolve(daysDir, fname), updated);
      updatedSnapshots += 1;
    }
    // stuck: kept copies of what was forgotten that are still on the disk
    const gone = await finishForgetting(base, [rec, ...earlier], manifests, manifests._unreadable);
    let { removedObjects, freedBytes } = gone;
    const { removedCopies } = gone;
    const stuck = new Set(gone.stuck.filter((x) => ours(x.pages)).map((x) => x.file)).size;

    // A damaged day may hold objects nothing else names, so other orphans stay while one exists, and so do fresh ones, which
    // may belong to a day that is still syncing from another computer.
    const unreadableDays = manifests._unreadableCount || 0;
    if (!unreadableDays) {
      const stillReferenced = new Set(manifests.flatMap((m) => m.files.map((f) => f.obj)));
      const { objects } = await measureHistoryObjects(base);
      for (const [objRel, info] of objects) {
        if (stillReferenced.has(objRel) || removedObjRefs.has(objRel)) continue;
        if (Date.now() - (info.mtimeMs || 0) < 60 * 60 * 1000) continue;
        try {
          await fs.unlink(info.abs);
          removedObjects += 1;
          freedBytes += info.size;
        } catch {
          // Locked: the next pass removes it.
        }
      }
    }

    return {
      ok: true,
      paths: targetList,
      updatedSnapshots,
      removedEntries,
      removedObjects,
      removedCopies,
      freedBytes,
      stuck,
      // Days that could not be read, so may still name what was forgotten.
      unreadableDays,
    };
  });
}

/**
 * List all available days and checkpoints in `<archive>/history/`, plus summary storage stats.
 */
export async function listHistoryDays(archiveDir, { maxBytes = DEFAULT_MAX_HISTORY_BYTES } = {}) {
  const base = path.resolve(archiveDir);
  const manifests = await readAllSnapshotManifests(base);
  const days = manifests.map(summarizeSnapshot);
  const { totalBytes } = await measureHistoryObjects(base);

  return {
    days,
    stats: {
      totalDays: days.length,
      objectBytes: totalBytes,
      maxBytes,
    },
  };
}

/**
 * Inspect the archive as it stood on one snapshot day/checkpoint, comparing against the current archive.
 */
export async function getHistoryDay(archiveDir, snapshotId, { q = null, domain = null } = {}) {
  const base = path.resolve(archiveDir);
  assertValidSnapshotId(snapshotId);
  const record = await readJsonIfExists(safeResolve(historyDaysDir(base), `${snapshotId}.json`), null);
  if (!record || !Array.isArray(record.files)) {
    throw httpError(404, 'That day snapshot was not found.');
  }

  const currentTracked = await collectTrackedArchiveFiles(base);
  const currentByPath = new Map();
  for (const cur of currentTracked) {
    const st = await safeStat(cur.abs);
    if (!st || !st.isFile()) continue;
    currentByPath.set(cur.path, {
      abs: cur.abs,
      size: st.size,
      mtimeMs: Math.round(st.mtimeMs),
      referenceOnly: Boolean(cur.referenceOnly),
    });
  }

  const snapshotPathSet = new Set();
  const files = [];
  const diffSummary = { changed: 0, addedSince: 0, removedSince: 0, same: 0 };

  for (const f of record.files) {
    snapshotPathSet.add(f.path);
    const cur = currentByPath.get(f.path);
    let status;
    if (!cur) {
      status = 'removed-since';
      diffSummary.removedSince += 1;
    } else if (cur.size === f.size && cur.mtimeMs === f.mtimeMs) {
      status = 'same';
      diffSummary.same += 1;
    } else if (cur.size !== f.size) {
      status = 'changed';
      diffSummary.changed += 1;
    } else if (f.referenceOnly) {
      const sha = await sha256FileStreaming(cur.abs).catch(() => null);
      if (sha && f.sha256 && sha === f.sha256) {
        status = 'same';
        diffSummary.same += 1;
      } else {
        status = 'changed';
        diffSummary.changed += 1;
      }
    } else {
      const buf = await safeReadBuf(cur.abs);
      if (buf && f.sha256 && sha256Buf(buf) === f.sha256) {
        status = 'same';
        diffSummary.same += 1;
      } else {
        status = 'changed';
        diffSummary.changed += 1;
      }
    }
    files.push({
      path: f.path,
      domain: f.domain,
      title: f.title,
      openRoute: f.openRoute ?? null,
      size: f.size,
      words: f.words ?? 0,
      sha256: f.sha256,
      referenceOnly: Boolean(f.referenceOnly),
      status,
    });
  }

  for (const cur of currentTracked) {
    if (snapshotPathSet.has(cur.path)) continue;
    diffSummary.addedSince += 1;
    const cls = classifyHistoryPath(cur.path);
    const info = currentByPath.get(cur.path);
    files.push({
      path: cur.path,
      domain: cls.domain,
      title: cls.title,
      openRoute: cls.openRoute,
      size: info ? info.size : 0,
      words: 0,
      sha256: info?.sha256 || null,
      referenceOnly: Boolean(cur.referenceOnly),
      status: 'added-since',
    });
  }

  let filtered = files;
  if (typeof domain === 'string' && domain.trim()) {
    const dom = domain.trim().toLowerCase();
    filtered = filtered.filter((f) => f.domain === dom);
  }
  if (typeof q === 'string' && q.trim()) {
    const needle = q.trim().toLowerCase();
    filtered = filtered.filter(
      (f) => f.path.toLowerCase().includes(needle) || String(f.title || '').toLowerCase().includes(needle)
    );
  }

  return {
    snapshot: summarizeSnapshot(record),
    files: filtered,
    diffSummary,
  };
}

/**
 * Read one file verbatim as it stood in snapshot `snapshotId`, returning the same
 * two-version `current`/`other`/`diff` shape used by `/api/sync/conflicts/:id`.
 */
export async function getHistoryDayFile(archiveDir, snapshotId, rawRelPath) {
  const base = path.resolve(archiveDir);
  assertValidSnapshotId(snapshotId);
  const relPath = normalizePosix(rawRelPath);
  if (!relPath || hasPathTraversal(relPath)) {
    throw httpError(400, 'path is required.');
  }

  const record = await readJsonIfExists(safeResolve(historyDaysDir(base), `${snapshotId}.json`), null);
  if (!record || !Array.isArray(record.files)) {
    throw httpError(404, 'That day snapshot was not found.');
  }
  const entry = record.files.find((f) => normalizePosix(f.path) === relPath);
  if (!entry) {
    throw httpError(404, 'That page was not in the archive on that day.');
  }
  if (entry.referenceOnly || !entry.obj) {
    throw httpError(415, 'That book source file is recorded by hash only and cannot be shown as text.');
  }

  const histBuf = await readHistoryObject(base, entry.obj, entry.sha256);
  if (!histBuf) {
    throw httpError(404, 'Historical file content is unavailable.');
  }
  const text = tryDecodeUtf8(histBuf);
  if (text === null) {
    throw httpError(415, 'That historical file is binary and cannot be shown as text.');
  }

  const currentAbs = safeResolve(base, ...relPath.split('/'));
  const currentSt = await safeStat(currentAbs);
  const currentBuf = await safeReadBuf(currentAbs);
  const currentText = currentBuf ? tryDecodeUtf8(currentBuf) : null;
  const currentRev = currentBuf ? contentRevision(currentBuf) : null;
  const currentMtime = currentSt ? new Date(currentSt.mtimeMs).toISOString() : null;

  const diff =
    histBuf.length <= MAX_DIFF_TEXT_BYTES && (!currentBuf || currentBuf.length <= MAX_DIFF_TEXT_BYTES)
      ? computeLineDiff(currentText ?? '', text)
      : [];

  return {
    snapshotId: record.id,
    day: record.day,
    at: record.at,
    path: relPath,
    domain: entry.domain,
    title: entry.title,
    openRoute: entry.openRoute ?? null,
    current: {
      by: null,
      relPath,
      mtime: currentMtime,
      rev: currentRev,
      words: currentText != null ? wordCount(currentText) : 0,
      text: currentText ?? '',
    },
    other: {
      by: null,
      relPath,
      mtime: record.at,
      rev: entry.sha256,
      words: wordCount(text),
      text,
    },
    text,
    words: wordCount(text),
    sha256: entry.sha256,
    currentExists: Boolean(currentBuf),
    currentWords: currentText != null ? wordCount(currentText) : 0,
    currentRev,
    currentText: currentText ?? '',
    diff,
  };
}

/**
 * Resolve a user-facing archive `ref` (`ms-novel/01`, `note:Research/Harbour.md`, `h-2026-12-22`, `w-moby`)
 * into its archive-relative POSIX file path.
 */
export async function resolveRefToArchivePath(archiveDir, { relPath = null, ref = null } = {}) {
  const base = path.resolve(archiveDir);
  if (typeof relPath === 'string' && relPath.trim()) {
    const clean = normalizePosix(relPath);
    if (!clean || hasPathTraversal(clean) || clean.startsWith('.alexandria') || clean.startsWith('history/')) {
      throw httpError(400, 'Invalid archive path.');
    }
    // Only redirect a missing manuscript chapter file if a historical snapshot's manuscript.json
    // actually declared that exact filename as chapter `n` and current manuscript.json retitled it.
    // Never redirect an existing file or an undeclared sibling such as a sync conflict copy.
    // A name it had only between two days is in none of them, but in the chapter's entry. The number in a name proves
    // nothing: `01-research.md` may be a file of yours beside chapter 1.
    const parts = clean.split('/');
    if (parts.length === 3 && parts[0] === 'manuscripts' && parts[2].toLowerCase().endsWith('.md')) {
      const liveSt = await safeStat(safeResolve(base, ...parts));
      if (!liveSt || !liveSt.isFile()) {
        const msId = parts[1];
        const meta = await readJsonIfExists(manuscriptMetaPath(base, msId), null);
        if (meta && Array.isArray(meta.chapters)) {
          const manifests = await readAllSnapshotManifests(base);
          const infos = new Map(chaptersOf(meta).map((c) => [Number(c.n), chapterInfo(msId, c, true, manifests)]));
          for (const m of manifests) {
            const oldCh = chaptersOf(await manuscriptOnDay(base, m, msId)).find((c) => normalizePosix(c.file) === parts[2]);
            const cur = oldCh && infos.get(Number(oldCh.n));
            if (cur && (await chapterPathOnDay(base, m, cur)) === clean) return (await wasAnotherFile(base, manifests, clean, cur)) ? clean : chapterPath(msId, cur.file);
          }
          const cur = chaptersOf(meta).find((c) => formerFilesOf(c).includes(parts[2]));
          if (cur && !(await wasAnotherFile(base, manifests, clean, infos.get(Number(cur.n))))) return chapterPath(msId, cur.file);
        }
      }
    }
    return clean;
  }
  if (typeof ref !== 'string' || !ref.trim()) {
    throw httpError(400, 'path or ref is required.');
  }
  const r = ref.trim();

  if (r.startsWith('note:')) {
    return normalizePosix(`memory/notes/${r.slice(5)}`);
  }
  if (r.startsWith('ms-') && r.includes('/')) {
    const [msId, chStr] = r.split('/');
    const chNum = parseInt(chStr, 10);
    const meta = await readJsonIfExists(manuscriptMetaPath(base, msId), null);
    if (meta && Array.isArray(meta.chapters)) {
      const ch = chaptersOf(meta).find((c) => Number(c.n) === chNum);
      if (ch) return chapterPath(msId, ch.file);
    }
    const msDir = safeResolve(base, 'manuscripts', msId);
    const entries = await safeReadDir(msDir);
    const match = entries.find((e) => e.isFile() && new RegExp(`^0*${chNum}(?:-.*)?\\.md$`, 'i').test(e.name));
    if (match) return normalizePosix(`manuscripts/${msId}/${match.name}`);
    throw httpError(404, 'Manuscript chapter not found.');
  }
  if (r.startsWith('h-')) {
    const memDir = safeResolve(base, 'memory', 'yours');
    const entries = await safeReadDir(memDir);
    for (const e of entries) {
      if (!e.isFile() || !e.name.endsWith('.md')) continue;
      const buf = await safeReadBuf(path.join(memDir, e.name));
      const txt = tryDecodeUtf8(buf);
      if (extractMemoryId(txt) === r) return normalizePosix(`memory/yours/${e.name}`);
    }
    const datePart = r.slice(2);
    const byName = entries.find((e) => e.isFile() && e.name.startsWith(datePart));
    if (byName) return normalizePosix(`memory/yours/${byName.name}`);
    throw httpError(404, 'Memory entry not found.');
  }
  if (r.startsWith('w-')) {
    return normalizePosix(`notes/${r}.jsonl`);
  }
  throw httpError(400, `Unsupported ref "${r}". Pass ?path= instead.`);
}

function parseTrashTimestampIso(tsStr) {
  // Compact format from buildTrashFileName(): YYYYMMDDTHHMMSSmmmZ
  const compact = /^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})(\d{3})Z$/i.exec(tsStr);
  if (compact) {
    return `${compact[1]}-${compact[2]}-${compact[3]}T${compact[4]}:${compact[5]}:${compact[6]}.${compact[7]}Z`;
  }
  // Hyphenated format: YYYY-MM-DDTHH-MM-SSZ
  const hyph = /^(\d{4}-\d{2}-\d{2})T(\d{2})-(\d{2})-(\d{2})Z$/i.exec(tsStr);
  if (hyph) {
    return `${hyph[1]}T${hyph[2]}:${hyph[3]}:${hyph[4]}Z`;
  }
  return null;
}

const pathHashes = (relPath) => [relPath, relPath.replace(/\//g, '\\')]
  .map((p) => crypto.createHash('sha256').update(p, 'utf8').digest('hex').slice(0, 10));

function trashFilenameMatchesSinglePath(suffix, relPath) {
  const flatExact = relPath.replace(/\//g, '__');
  const flatNeedle = `__${flatExact}`;
  return (
    suffix === flatExact ||
    suffix.endsWith(flatNeedle) ||
    pathHashes(relPath).some((hash) => suffix.startsWith(`${hash}-`))
  );
}

/** Whether the name carries the hash of one of these paths: then it is a copy of that page and of no other. */
function trashNameHasHashOf(trashName, relPaths) {
  const suffix = trashName.replace(/^(?:\d{8}T\d{9}Z|\d{4}-\d{2}-\d{2}T\d{2}-\d{2}-\d{2}Z)-[a-z0-9]+-/i, '');
  return relPaths.some((p) => p && pathHashes(p).some((hash) => suffix.startsWith(`${hash}-`)));
}

function trashFilenameMatchesRelPath(trashName, relPath, alternateRelPaths = []) {
  const m = /^(\d{8}T\d{9}Z|\d{4}-\d{2}-\d{2}T\d{2}-\d{2}-\d{2}Z)-[a-z0-9]+-(.+)$/i.exec(trashName);
  if (!m) return null;
  const suffix = m[2];
  if (trashFilenameMatchesSinglePath(suffix, relPath)) return m[1];
  for (const alt of alternateRelPaths) {
    if (alt && trashFilenameMatchesSinglePath(suffix, alt)) return m[1];
  }
  return null;
}

async function listTrashVersionsForPath(archiveDir, relPath, alternateRelPaths = []) {
  const base = path.resolve(archiveDir);
  const trashDir = safeResolve(base, '.trash');
  const entries = await safeReadDir(trashDir);
  const items = [];

  for (const e of entries) {
    if (!e.isFile()) continue;
    const rawTs = trashFilenameMatchesRelPath(e.name, relPath, alternateRelPaths);
    if (!rawTs) continue;
    const hashed = trashNameHasHashOf(e.name, [relPath, ...alternateRelPaths]) ? { hashed: true } : {};
    let buf;
    try {
      buf = await safeReadBuf(path.join(trashDir, e.name));
    } catch {
      items.push({ id: `trash:${e.name}`, ...hashed, locked: true });
      continue;
    }
    if (!buf) continue;
    const text = tryDecodeUtf8(buf);
    if (text === null) continue;
    const tsIso = parseTrashTimestampIso(rawTs);
    if (!tsIso) continue;
    items.push({
      id: `trash:${e.name}`,
      ...hashed,
      source: 'trash',
      day: tsIso.slice(0, 10),
      at: tsIso,
      name: 'Earlier saved copy (trash)',
      words: wordCount(text),
      sha256: sha256Buf(buf),
    });
  }
  return items;
}

/**
 * Names in `.trash/` that are certainly copies of this page. One that carries the hash of its path is. Another writes `/`
 * as `__`, so `a/b.md` and an `a__b.md` from before had one name: where both pages are known, neither is touched. While a
 * day cannot be read such a page may be unknown, and `a__b.md` has had a hash since: then only copies go whose words a
 * readable day has of this page.
 */
async function listForgettableTrashCopies(archiveDir, relPath, alternateRelPaths, manifests) {
  const flat = (p) => p.replace(/\//g, '__').toLowerCase();
  const own = new Set([relPath, ...alternateRelPaths].map((p) => p.toLowerCase()));
  const ownFlat = new Set([...own].map(flat));
  const known = [
    ...manifests.flatMap((m) => m.files.map((f) => f.path)),
    ...(await collectTrackedArchiveFiles(archiveDir)).map((f) => f.path),
  ];
  const shared = known.some((p) => !own.has(p.toLowerCase()) && ownFlat.has(flat(p)));
  const doubtful = manifests._unreadableCount > 0 || trashNameReadsTwoWays(relPath);
  const words = new Set(
    manifests.flatMap((m) => m.files.filter((f) => own.has(f.path.toLowerCase())).map((f) => f.sha256))
  );
  return (await listTrashVersionsForPath(archiveDir, relPath, alternateRelPaths))
    .filter((v) => v.hashed || (!shared && (!doubtful || words.has(v.sha256))))
    .map((v) => v.id.slice('trash:'.length));
}

/** The chapter in a version of the draft, or null: another may have had its number then. */
async function chapterInVersion(archiveDir, full, chapter) {
  const { names, others } = await daysOf(archiveDir, chapter);
  const file = normalizePosix(full.entries.find((e) => Number(e?.n) === chapter.chNum)?.file);
  return others.has(file) && !names.has(file) ? null : full.buffersByN.get(chapter.chNum) ?? null;
}

async function listManuscriptChapterVersions(archiveDir, relPath, declaredChapter = null) {
  const ch = declaredChapter || (await getDeclaredChapterInfo(archiveDir, relPath));
  if (!ch) return [];
  const { msId, chNum } = ch;

  let summaries;
  try {
    summaries = await listManuscriptVersions(archiveDir, msId);
  } catch {
    return [];
  }

  const out = [];
  for (const s of summaries) {
    try {
      const full = await loadVersionFull(archiveDir, msId, s.id);
      const buf = await chapterInVersion(archiveDir, full, ch);
      if (!buf) continue;
      const text = tryDecodeUtf8(buf);
      if (text === null) continue;
      out.push({
        id: `msver:${msId}:${s.id}:${chNum}`,
        source: 'manuscript-version',
        day: String(s.at || '').slice(0, 10),
        at: s.at,
        name: s.name || (s.auto ? 'Automatic manuscript version' : 'Manuscript version'),
        words: wordCount(text),
        sha256: sha256Buf(buf),
      });
    } catch {
      // Skip unreadable manuscript version
    }
  }
  return out;
}

/**
 * Unified timeline of every historical version of one page across `history/days/`,
 * `manuscripts/<ms>/versions/`, and `.trash/`.
 */
export async function listPageHistory(archiveDir, { relPath = null, ref = null } = {}) {
  const base = path.resolve(archiveDir);
  const resolvedPath = await resolveRefToArchivePath(base, { relPath, ref });
  const currentAbs = safeResolve(base, ...resolvedPath.split('/'));
  const currentBuf = await safeReadBuf(currentAbs);
  const currentText = currentBuf ? tryDecodeUtf8(currentBuf) : null;
  const currentSha = currentBuf ? sha256Buf(currentBuf) : null;
  const currentRev = currentBuf ? contentRevision(currentBuf) : null;
  const cls = classifyHistoryPath(resolvedPath, currentText);

  const versions = [];
  const manifests = await readAllSnapshotManifests(base);
  const declaredChapter = await getDeclaredChapterInfo(base, resolvedPath, manifests);
  for (const m of manifests) {
    const entry = await findSnapshotEntryForPath(base, m, resolvedPath, declaredChapter);
    if (!entry || !entry.obj || !entry.sha256) continue;
    versions.push({
      id: `snap:${m.id}`,
      source: 'snapshot',
      day: m.day,
      at: m.at,
      name: m.name || null,
      words: entry.words ?? 0,
      sha256: entry.sha256,
      sameAsCurrent: Boolean(currentSha && entry.sha256 === currentSha),
    });
  }

  const msVersions = await listManuscriptChapterVersions(base, resolvedPath, declaredChapter);
  for (const v of msVersions) {
    versions.push({
      ...v,
      sameAsCurrent: Boolean(currentSha && v.sha256 === currentSha),
    });
  }

  const histChapterPaths = await collectHistoricalChapterPaths(base, manifests, declaredChapter);
  const trashVersions = (await listTrashVersionsForPath(base, resolvedPath, histChapterPaths)).filter((v) => !v.locked);
  for (const v of trashVersions) {
    versions.push({
      ...v,
      sameAsCurrent: Boolean(currentSha && v.sha256 === currentSha),
    });
  }

  versions.sort((a, b) => (a.at < b.at ? 1 : a.at > b.at ? -1 : a.id.localeCompare(b.id)));

  return {
    path: resolvedPath,
    domain: cls.domain,
    title: cls.title,
    openRoute: cls.openRoute,
    currentExists: Boolean(currentBuf),
    currentWords: currentText != null ? wordCount(currentText) : 0,
    currentRev,
    versions,
  };
}

export async function loadPageVersionBytes(archiveDir, relPath, versionId) {
  const base = path.resolve(archiveDir);
  if (typeof versionId !== 'string' || !versionId.trim()) {
    throw httpError(400, 'versionId is required.');
  }

  const declaredChapter = await getDeclaredChapterInfo(base, relPath).catch(() => null);

  if (versionId.startsWith('snap:')) {
    const snapId = versionId.slice(5);
    assertValidSnapshotId(snapId);
    const rec = await readJsonIfExists(safeResolve(historyDaysDir(base), `${snapId}.json`), null);
    if (!rec || !Array.isArray(rec.files)) throw httpError(404, 'Snapshot not found.');
    const entry = await findSnapshotEntryForPath(base, rec, relPath, declaredChapter);
    if (!entry || !entry.obj) throw httpError(404, 'Page not found in that snapshot.');
    const buf = await readHistoryObject(base, entry.obj, entry.sha256);
    if (!buf) throw httpError(404, 'Historical file content is missing.');
    return {
      buf,
      meta: {
        id: versionId,
        source: 'snapshot',
        day: rec.day,
        at: rec.at,
        name: rec.name || null,
        sha256: entry.sha256,
      },
    };
  }

  if (versionId.startsWith('msver:')) {
    const parts = versionId.slice(6).split(':');
    if (parts.length !== 3) throw httpError(400, 'Invalid manuscript versionId.');
    const [msId, msVerId, chStr] = parts;
    const chNum = parseInt(chStr, 10);
    if (!declaredChapter || declaredChapter.msId !== msId || declaredChapter.chNum !== chNum) {
      throw httpError(400, 'That manuscript version belongs to a different chapter.');
    }
    const full = await loadVersionFull(base, msId, msVerId);
    const buf = await chapterInVersion(base, full, declaredChapter);
    if (!buf) throw httpError(404, 'Chapter not found in that manuscript version.');
    return {
      buf,
      meta: {
        id: versionId,
        source: 'manuscript-version',
        day: String(full.version.at || '').slice(0, 10),
        at: full.version.at,
        name: full.version.name || null,
        sha256: sha256Buf(buf),
      },
    };
  }

  if (versionId.startsWith('trash:')) {
    const rawTrash = versionId.slice(6);
    const trashName = path.posix.basename(rawTrash);
    if (!trashName || trashName !== rawTrash || trashName === '..' || trashName === '.' || trashName.includes('\\')) {
      throw httpError(400, 'Invalid trash versionId.');
    }
    const manifests = declaredChapter ? await readAllSnapshotManifests(base) : [];
    const histChapterPaths = await collectHistoricalChapterPaths(base, manifests, declaredChapter);
    const rawTs = trashFilenameMatchesRelPath(trashName, relPath, histChapterPaths);
    if (!rawTs) {
      throw httpError(400, 'That trashed copy belongs to a different page.');
    }
    const trashAbs = safeResolve(base, '.trash', trashName);
    const buf = await safeReadBuf(trashAbs);
    if (!buf) throw httpError(404, 'Trashed version not found.');
    const at = parseTrashTimestampIso(rawTs);
    return {
      buf,
      meta: {
        id: versionId,
        source: 'trash',
        day: at ? at.slice(0, 10) : null,
        at,
        name: 'Earlier saved copy (trash)',
        sha256: sha256Buf(buf),
      },
    };
  }

  throw httpError(400, 'Unknown versionId format.');
}

/**
 * Load one historical version of a single page using the exact same `current` / `other` / `diff`
 * shape as `/api/sync/conflicts/:id` so the UI reuses its two-version view directly.
 */
export async function getPageVersionDetail(archiveDir, { relPath = null, ref = null, versionId } = {}) {
  const base = path.resolve(archiveDir);
  const resolvedPath = await resolveRefToArchivePath(base, { relPath, ref });
  const loaded = await loadPageVersionBytes(base, resolvedPath, versionId);
  const text = tryDecodeUtf8(loaded.buf);
  if (text === null) {
    throw httpError(415, 'That version is binary and cannot be shown as text.');
  }

  const currentAbs = safeResolve(base, ...resolvedPath.split('/'));
  const currentSt = await safeStat(currentAbs);
  const currentBuf = await safeReadBuf(currentAbs);
  const currentText = currentBuf ? tryDecodeUtf8(currentBuf) : null;
  const currentRev = currentBuf ? contentRevision(currentBuf) : null;
  const currentMtime = currentSt ? new Date(currentSt.mtimeMs).toISOString() : null;
  const cls = classifyHistoryPath(resolvedPath, currentText ?? text);

  const diff =
    loaded.buf.length <= MAX_DIFF_TEXT_BYTES && (!currentBuf || currentBuf.length <= MAX_DIFF_TEXT_BYTES)
      ? computeLineDiff(currentText ?? '', text)
      : [];

  return {
    path: resolvedPath,
    domain: cls.domain,
    title: cls.title,
    openRoute: cls.openRoute,
    version: {
      ...loaded.meta,
      words: wordCount(text),
    },
    current: {
      by: null,
      relPath: resolvedPath,
      mtime: currentMtime,
      rev: currentRev,
      words: currentText != null ? wordCount(currentText) : 0,
      text: currentText ?? '',
    },
    other: {
      by: null,
      relPath: resolvedPath,
      mtime: loaded.meta.at,
      rev: loaded.meta.sha256,
      words: wordCount(text),
      text,
    },
    text,
    currentExists: Boolean(currentBuf),
    currentText: currentText ?? '',
    currentRev,
    diff,
  };
}

async function allocateRestoredSibling(dirAbs, baseName, dayTag, { domain = 'other', requestedName = null } = {}) {
  const entries = await safeReadDir(dirAbs);
  const existing = new Set(entries.map((e) => e.name.normalize('NFC').toLowerCase()));

  if (typeof requestedName === 'string' && requestedName.trim()) {
    const clean = path.posix.basename(requestedName.trim().replace(/\\/g, '/')).normalize('NFC');
    if (!clean || clean.startsWith('.') || /[<>:"|?*\x00-\x1f]/.test(clean)) {
      throw httpError(400, 'Invalid keepBothName.');
    }
    if (existing.has(clean.toLowerCase())) {
      throw httpError(409, `A file named "${clean}" already exists.`);
    }
    return clean;
  }

  const ext = path.posix.extname(baseName);
  let stem = (ext ? baseName.slice(0, -ext.length) : baseName).normalize('NFC');
  if (domain === 'manuscript') {
    const stripped = stem.replace(/^\d+[-_\s]*/, '').trim();
    stem = stripped || 'chapter';
  }
  const tag = dayTag && /^\d{4}-\d{2}-\d{2}$/.test(dayTag) ? dayTag : 'restored';
  for (let n = 1; n <= 999; n++) {
    const candidate = n === 1 ? `${stem}-${tag}${ext}` : `${stem}-${tag}-${n}${ext}`;
    if (!existing.has(candidate.toLowerCase())) return candidate;
  }
  throw httpError(500, 'Could not choose a file name for the restored copy.');
}

async function snapshotManuscriptIfApplicable(archiveDir, relPath, reasonName) {
  const parts = relPath.split('/');
  if (parts[0] !== 'manuscripts' || parts.length < 3) return;
  const msId = parts[1];
  try {
    await withManuscriptLock(archiveDir, msId, async () => {
      const meta = await readJsonIfExists(manuscriptMetaPath(archiveDir, msId), null);
      if (!meta) return;
      await createVersionSnapshot(archiveDir, msId, {
        meta,
        name: reasonName,
        auto: true,
      });
    });
  } catch {
    // Non-fatal: copyToTrash and history checkpoint still preserve current content.
  }
}

async function assignFreshMemoryFrontmatterId(archiveDir, buf, dayTag) {
  const text = tryDecodeUtf8(buf);
  if (text === null) return buf;
  const fm = /^(\uFEFF?---\r?\n)([\s\S]*?)(\r?\n---)/.exec(text);
  if (!fm) return buf;
  const oldId = extractMemoryId(text);
  if (!oldId) return buf;

  const memDir = safeResolve(archiveDir, 'memory', 'yours');
  const existingIds = new Set([oldId]);
  const entries = await safeReadDir(memDir);
  for (const e of entries) {
    if (!e.isFile() || !e.name.endsWith('.md')) continue;
    const eb = await safeReadBuf(path.join(memDir, e.name));
    const eid = extractMemoryId(tryDecodeUtf8(eb));
    if (eid) existingIds.add(eid);
  }

  const suffixBase = dayTag && /^\d{4}-\d{2}-\d{2}$/.test(dayTag) ? `restored-${dayTag}` : 'restored';
  let freshId = `${oldId}-${suffixBase}`;
  let seq = 2;
  while (existingIds.has(freshId)) {
    freshId = `${oldId}-${suffixBase}-${seq}`;
    seq += 1;
  }

  const updatedFmBody = fm[2].replace(/^(id:\s*)(.+)$/m, `$1${freshId}`);
  const updatedText = `${fm[1]}${updatedFmBody}${fm[3]}${text.slice(fm[0].length)}`;
  return Buffer.from(updatedText, 'utf8');
}

/**
 * Bring back a single page from an earlier day/version.
 * NEVER overwrites what is there now without keeping it (in `.trash/`, manuscript versions, and a checkpoint).
 */
export async function restorePageVersion(archiveDir, opts = {}) {
  return withHistoryLock(archiveDir, () => restorePageVersionUnlocked(archiveDir, opts));
}

async function restorePageVersionUnlocked(
  archiveDir,
  {
    relPath = null,
    ref = null,
    versionId,
    mode = 'replace',
    expectedCurrentRev = undefined,
    keepBothName = null,
  } = {}
) {
  const base = path.resolve(archiveDir);
  if (!['replace', 'keep-both'].includes(mode)) {
    throw httpError(400, 'mode must be replace or keep-both.');
  }

  const resolvedPath = await resolveRefToArchivePath(base, { relPath, ref });
  const loaded = await loadPageVersionBytes(base, resolvedPath, versionId);
  const targetAbs = safeResolve(base, ...resolvedPath.split('/'));
  const currentBuf = await safeReadBuf(targetAbs);
  const currentRev = currentBuf ? contentRevision(currentBuf) : null;

  if (expectedCurrentRev !== undefined && expectedCurrentRev !== currentRev) {
    const err = httpError(409, 'This page changed since you opened its history.');
    err.currentRev = currentRev;
    throw err;
  }

  const cls = classifyHistoryPath(resolvedPath, tryDecodeUtf8(loaded.buf));

  if (mode === 'keep-both') {
    const dirAbs = path.dirname(targetAbs);
    await ensureDir(dirAbs);
    const siblingName = await allocateRestoredSibling(dirAbs, path.basename(targetAbs), loaded.meta.day, {
      domain: cls.domain,
      requestedName: keepBothName,
    });
    const siblingAbs = path.join(dirAbs, siblingName);
    const outBuf =
      cls.domain === 'memory'
        ? await assignFreshMemoryFrontmatterId(base, loaded.buf, loaded.meta.day)
        : loaded.buf;
    await atomicWriteFile(siblingAbs, outBuf);
    const createdPath = path.relative(base, siblingAbs).replace(/\\/g, '/');
    return {
      ok: true,
      mode: 'keep-both',
      path: resolvedPath,
      versionId,
      createdPath,
    };
  }

  let checkpointId = null;
  let trashedPath = null;
  if (currentBuf && sha256Buf(currentBuf) !== loaded.meta.sha256) {
    const cp = await captureArchiveSnapshotUnlocked(base, {
      name: `Before restoring ${path.posix.basename(resolvedPath)} (${loaded.meta.day || 'earlier'})`,
      checkpoint: true,
      prune: false,
    });
    checkpointId = cp.id;
    await snapshotManuscriptIfApplicable(base, resolvedPath, `Before restoring to ${loaded.meta.day || 'earlier'}`);
    const tPath = await copyToTrash(base, targetAbs);
    if (tPath) trashedPath = path.relative(base, tPath).replace(/\\/g, '/');
  }

  await ensureDir(path.dirname(targetAbs));
  await atomicWriteFile(targetAbs, loaded.buf);

  return {
    ok: true,
    mode: 'replace',
    path: resolvedPath,
    versionId,
    checkpointId,
    trashedPath,
    newRev: contentRevision(loaded.buf),
  };
}

/**
 * Start a gentle, idle-aware, unref'd daily snapshot scheduler for `archiveDir`.
 * Never runs during cold indexing or within 10 s of a save.
 */
export function startHistoryScheduler(archiveDir, { isBusy = null } = {}) {
  const base = path.resolve(archiveDir);
  const key = archiveKey(base);
  const existing = historySchedulers.get(key);
  if (existing && !existing.stopped) {
    existing.refCount += 1;
    return existing;
  }

  const state = {
    archiveDir: base,
    refCount: 1,
    stopped: false,
    initTimer: null,
    intervalTimer: null,
  };
  historySchedulers.set(key, state);

  const maybeSnapshotToday = async () => {
    if (state.stopped) return;
    if (typeof isBusy === 'function' && isBusy()) return;
    const lastAct = lastActivityByArchive.get(key) || 0;
    if (Date.now() - lastAct < IDLE_QUIET_MS) return;
    try {
      const today = todayIso();
      const tag = await getMachineHistoryTag(base);
      const todayManifest = safeResolve(historyDaysDir(base), `${today}-${tag}.json`);
      if (await safeStat(todayManifest)) return;
      const tracked = await collectTrackedArchiveFiles(base);
      if (tracked.length === 0) return;
      await captureArchiveSnapshot(base, { auto: true, day: today, machineTag: tag, prune: true });
    } catch {
      // Non-fatal: next tick or explicit snapshot will retry.
    }
  };

  state.initTimer = setTimeout(() => {
    state.initTimer = null;
    maybeSnapshotToday().catch(() => {});
  }, SCHEDULER_INITIAL_DELAY_MS);
  if (typeof state.initTimer.unref === 'function') state.initTimer.unref();

  state.intervalTimer = setInterval(() => {
    maybeSnapshotToday().catch(() => {});
  }, SCHEDULER_INTERVAL_MS);
  if (typeof state.intervalTimer.unref === 'function') state.intervalTimer.unref();

  return state;
}

export function stopHistoryScheduler(archiveDir) {
  const base = path.resolve(archiveDir);
  const key = archiveKey(base);
  const state = historySchedulers.get(key);
  if (!state) return;

  state.refCount -= 1;
  if (state.refCount > 0) return;

  state.stopped = true;
  if (state.initTimer) {
    clearTimeout(state.initTimer);
    state.initTimer = null;
  }
  if (state.intervalTimer) {
    clearInterval(state.intervalTimer);
    state.intervalTimer = null;
  }
  historySchedulers.delete(key);
}
