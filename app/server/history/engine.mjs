import crypto from 'node:crypto';
import fsSync from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';
import {
  atomicWriteFile,
  atomicWriteJson,
  bytesNow,
  contentRevision,
  copyToTrash,
  ensureDir,
  moveToTrash,
  readJsonIfExists,
  safeResolve,
  todayIso,
  trashNameReadsTwoWays,
  wordCount,
} from '../fs-atomic.mjs';
import { httpError } from '../http.mjs';
import { numberingOf } from '../manuscripts/chapter-numbers.mjs';
import { computeLineDiff } from '../line-diff.mjs';
import { bringChapterBack } from '../manuscripts/draft.mjs';
import { createVersionSnapshot, listVersions as listManuscriptVersions, loadVersionFull } from '../manuscripts/versions.mjs';
import { asPutBack, chapterFilesOf, formatChapterId, formatChapterKey, isManuscriptId, manuscriptMetaPath, numberInName, stemBesideChapter, withManuscriptLock } from '../manuscripts/paths.mjs';
import { copiesInOrder, daysOfCopies, draftsFromObsidian, namesWithoutNumber, printOf } from './first-days.mjs';
import { livesOf, nameThen } from './lives.mjs';
import { forgetRenames, isNote, leftSince, readLines, under, wasRenamed } from './renamed.mjs';
import { renamedOutside } from '../notes/renamed-outside.mjs';
import { localComputerKey, localHistoryTag } from '../sync/archive-meta.mjs';
import { noteOwnAppFile } from '../sync/folder-arrival.mjs';
import { enqueueArchiveOp } from '../notes/index-db.mjs';
import { closeAsThen as closeChaptersAsThen, setEntityAgentAccess, wasChapterClosed } from '../notes/privacy.mjs';
import { bringingBack, forgettableMarks, hasForgettableMarks } from '../sync/removed.mjs';
import { archiveQueueKey, enqueueWrite } from '../writes.mjs';
import { wentTo } from '../written-over.mjs';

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
const PATIENCE_MS = 5 * 60_000; // but not longer than this for somebody who writes without a pause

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

function rawPosix(relPath) {
  return String(relPath || '').replace(/\\/g, '/').replace(/^\/+|\/+$/g, '');
}

/** Where the file of this page is. History writes é as one sign; a Mac and some sync programs write it as two in the name of a file. */
async function onDisk(base, relPath) {
  let at = path.resolve(base);
  for (const part of relPath.split('/')) {
    const next = safeResolve(at, part);
    at = part === part.normalize('NFD') || (await safeStat(next)) ? next : path.join(at, (await safeReadDir(at)).find((e) => e.name.normalize('NFC') === part)?.name || part);
  }
  return safeResolve(base, path.relative(base, at));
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

/** What `manuscript.json` says. Broken, or without its list, it says nothing of the chapters: null. */
function manuscriptIn(raw) {
  try {
    const meta = JSON.parse(raw);
    return Array.isArray(meta?.chapters) ? meta : null;
  } catch {
    return null;
  }
}

/** The draft as it is now. While its `manuscript.json` is broken or gone, what the newest day says that has it whole. */
async function manuscriptNow(archiveDir, msId, days, there) {
  const raw = await fs.readFile(manuscriptMetaPath(archiveDir, msId), 'utf8').catch((err) => {
    if (err.code === 'ENOENT') return null;
    throw err;
  });
  const meta = raw === null ? null : manuscriptIn(raw);
  if (meta || (raw === null && !there)) return meta;
  for (const m of days) {
    const then = await manuscriptOnDay(archiveDir, m, msId);
    if (then) return then;
  }
  return null;
}

const namesOf = (ch) => [...formerFilesOf(ch), normalizePosix(ch.file)];
const chapterInfo = (msId, ch, now, manifests) => ({ msId, chNum: Number(ch.n), title: ch.title, file: normalizePosix(ch.file), formerFiles: formerFilesOf(ch), now, manifests });

/**
 * The page a path stands for: `{ relPath, chapter, others }`. A chapter keeps its days under every name it had, and a file
 * of yours beside the chapters may have one of these names before or after it. A file that is there and that no chapter has
 * is itself. For a name that is gone, the newest of them that had it is the one that is meant. `chapter` is null for any
 * other page, and `others` are the chapters that had its name. A note has `names`, with the time of each, unless it is known of no
 * other time or note, and `lines`, the prints of the lines in `history/renamed/` that name it.
 */
async function pageOf(archiveDir, relPath, manifests = null) {
  const clean = normalizePosix(relPath);
  const [area, msId, name, ...more] = clean.split('/');
  const page = { relPath: clean, chapter: null, others: [] };
  if (isNote(clean)) {
    const days = manifests || (await readAllSnapshotManifests(archiveDir));
    return { ...page, ...namesIn(await (await livesIn(archiveDir, days)).of(clean)) };
  }
  if (area !== 'manuscripts' || !isManuscriptId(msId) || !name?.toLowerCase().endsWith('.md') || more.length) return page;
  const key = pageKey(clean);
  const isIt = (file) => lower(file) === lower(name); // the Studio changes capitals, and says nothing of it
  const days = manifests || (await readAllSnapshotManifests(archiveDir)); // newest first
  const there = await safeStat(safeResolve(archiveDir, ...clean.split('/')));
  const live = chaptersOf(await manuscriptNow(archiveDir, msId, days, there)).map((c) => ({ c, info: chapterInfo(msId, c, true, days) }));
  const now = live.find(({ c }) => pageKey(chapterPath(msId, c.file)) === key) || (!there && live.find(({ c }) => isIt(c.file)));
  if (now) return { ...page, chapter: now.info };

  // Every chapter that had this name, those that are there first, then the newest.
  const had = live.filter(({ c }) => namesOf(c).some(isIt)).map(({ info }) => info);
  for (const m of days) {
    for (const c of chaptersOf(await manuscriptOnDay(archiveDir, m, msId))) {
      if (!namesOf(c).some(isIt)) continue;
      const cur = live.find((x) => Number(x.c.n) === Number(c.n));
      let known = false;
      for (const info of [...had, ...(cur ? [cur.info] : [])]) {
        if (!(await wasOnDay(archiveDir, m, info, chapterPath(msId, c.file)))) continue;
        if (!had.includes(info)) had.push(info);
        known = true;
        break;
      }
      if (!known) had.push({ ...chapterInfo(msId, c, false, days), others: cur ? namesOf(cur.c) : [] });
    }
  }
  if (!had.length) return page;
  const own = { ...page, others: had };
  if (there) return own;
  // Also when that day has given the chapter up: it was the chapter's name then.
  for (const m of days) {
    for (const info of had) if (await wasOnDay(archiveDir, m, info, clean)) return { ...page, chapter: info };
    if (m.files.some((x) => pageKey(x.path) === key)) return own;
  }
  return { ...page, chapter: had[0] };
}

/** A note that was gone is there again, as it was at this time: its days are its own still. to: when it has another name now. as: the name it had then. */
export async function isThereAgain(archiveDir, relPath, at, { to = relPath, as = relPath } = {}) {
  if (!/^memory\/notes\//i.test(relPath)) return;
  await getMachineHistoryTag(archiveDir).then((tag) => wasRenamed(archiveDir, tag, relPath, to, { day: String(at || ''), ...(as === relPath ? {} : { as }) })).catch(() => {});
}

/** Whether what is at `relPath` among your notes had this name before, both as paths in the archive. */
export async function hadName(archiveDir, relPath, name) {
  const base = path.resolve(archiveDir), its = normalizePosix(name);
  return (await (await livesIn(base, await readAllSnapshotManifests(base))).of(normalizePosix(relPath))).names.some((n) => n.name === its);
}

/** Whose words a day has (`lives.mjs`): what the archive knows of it, read once for these days. */
const livesKnown = new WeakMap();
function livesIn(archiveDir, days) {
  if (!livesKnown.has(days)) livesKnown.set(days, readLives(archiveDir, days));
  return livesKnown.get(days);
}
async function readLives(archiveDir, days) {
  const { listTrash } = await import('../notes/store.mjs');
  const restores = [], dir = safeResolve(archiveDir, HISTORY_DIR_NAME, 'restores');
  const recs = [];
  for (const e of await safeReadDir(dir)) {
    const rec = e.isFile() && e.name.endsWith('.json') ? await readJsonIfExists(path.join(dir, e.name), null).catch(() => null) : null;
    if (typeof rec?.at === 'string') recs.push(rec);
  }
  recs.sort((a, b) => (a.at < b.at ? -1 : 1));
  recs.forEach((rec, i) => {
    // The copy made just before says what that restore wrote.
    const last = recs.slice(0, i).findLast((r) => r.machineTag === rec.machineTag)?.at ?? '';
    const checkpoint = days.find((m) => m.at <= rec.at && m.at >= last && Array.isArray(m.changedByRestore) && m.machineTag === rec.machineTag) || null;
    restores.push({ at: rec.at, day: days.find((m) => m.id === rec.snapshotId) || null, checkpoint });
  });
  const records = await readForgotten(archiveDir), forgetting = forgettingOf(records);
  // Until when the one that was forgotten had a name: what is told of that name from before is of another.
  const forgotten = records.flatMap((r) => [{ at: r.at, prints: r.pages }, ...r.parts.map((x) => ({ at: x.until, prints: [x.page] }))])
    .map(({ at, prints }) => ({ at, is: (name) => pagePrints(name).some((p) => prints.includes(p)) }));
  return livesOf({
    lines: await readLines(archiveDir),
    trash: (await listTrash(archiveDir)).items.filter((t) => t?.trashedAt && t.originalPath).map((t) => ({ at: t.trashedAt, from: `memory/notes/${t.originalPath}` })),
    restores,
    forgotten,
    gone: (m, name) => forgetting(m, name).length > 0,
    days,
    there: async (name) => Boolean(await safeStat(await onDisk(archiveDir, name))),
    print: async (name) => { const buf = await safeReadBuf(await onDisk(archiveDir, name)).catch(() => null); return buf && sha256Buf(buf); },
  });
}
/** Of a note that always had this name, which no other one had, the name alone says enough. */
const namesIn = ({ names, lines, restored }) => ({ lines, restored, ...(names.length === 1 && !names[0].since && names[0].until === null && !names[0].shared ? {} : { names }) });

/** Map(path -> names, each with its time) for those of the notes `rels` that a rename, or a name another one left, has to do with. */
export async function namesOverTime(archiveDir, rels, manifests = null) {
  const out = new Map(), base = path.resolve(archiveDir), lines = await readLines(base);
  const told = [...rels].filter((rel) => isNote(rel) && lines.some((l) => under(rel, l.from) !== null || under(rel, l.to) !== null));
  if (!told.length) return out;
  const lives = await livesIn(base, manifests || (await readAllSnapshotManifests(base)));
  for (const rel of told) out.set(rel, (await lives.of(rel)).names);
  return out;
}

/**
 * The page that is asked for: `{ path, page, on }`. on: the id of a day, when it is the note that had this name on that day,
 * and that is not the one that the name leads to now. What is there under its path is then another's (`page.apart`).
 * sure: when that day has none of this name, no other one will do.
 */
async function pageAsked(archiveDir, { relPath, ref, on = null, versionId = null, sure = false }, manifests) {
  const known = await resolveRefToArchivePath(archiveDir, { relPath, ref });
  const page = await pageOf(archiveDir, known, manifests);
  const name = typeof relPath === 'string' ? normalizePosix(relPath) : '', id = String(on || versionId || '').replace(/^snap:/, '');
  const day = isNote(name) && id ? manifests.find((m) => m.id === id) : null;
  if (!day?.files.some((f) => pageKey(f.path) === pageKey(name))) {
    if (sure && on && isNote(name)) throw httpError(404, 'That page was not in the archive on that day.');
    return { path: known, page, on: null };
  }
  const has = await entryOnDay(archiveDir, day, page);
  if (has && (!on || pageKey(has.path) === pageKey(name))) return { path: known, page, on: null };
  const { relPath: its, until, ...then } = await (await livesIn(archiveDir, manifests)).on(name, day.at);
  if (until === null && (await safeStat(await onDisk(archiveDir, its)))) return { path: its, page: await pageOf(archiveDir, its, manifests), on: null };
  return { path: its, page: { relPath: its, chapter: null, others: [], ...namesIn(then), apart: true }, on: `snap:${day.id}` };
}

/** The file a page was on a day. For a page that was not there it is null, or a path that this day does not have. */
async function pathOnDay(archiveDir, manifest, { relPath, chapter, others, names }) {
  if (names) return nameThen(names, manifest.at);
  if (chapter) return chapterPathOnDay(archiveDir, manifest, chapter);
  for (const info of others) if (await wasOnDay(archiveDir, manifest, info, relPath)) return null;
  return relPath;
}

async function entryOnDay(archiveDir, manifest, page) {
  const at = await pathOnDay(archiveDir, manifest, page);
  return (at && manifest.files.find((f) => pageKey(f.path) === pageKey(at))) || null;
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
    known.set(msId, manuscriptIn(raw));
  }
  return known.get(msId);
}

const fileOfDay = (m) => m._fileName || `${m.id}.json`;

const lower = (name) => normalizePosix(name).toLowerCase();
const among = (names, name) => [...names].some((x) => lower(x) === lower(name));

/**
 * The file a chapter was on each day that has it (`files`), every name it had (`names`), and those of other chapters that
 * had its number (`others`). Its number stays with it, but once a chapter is removed, a file that you add by hand may get
 * its number. So days count back (and on) from the chapter as long as it was there. Behind a day of the same computer
 * without it, only those count that have a name of this chapter.
 *
 * What `manuscript.json` lists on a day is what counts. A file it does not list is yours, with two exceptions: one that you
 * added by hand is the chapter from before the first day that lists it, as long as it was there until then. And a day that
 * has no `manuscript.json` has the chapter when it has a file of its name.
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
  const add = (row, its) => {
    for (const name of its) names.add(name);
    out.set(fileOfDay(row.m), chapterPath(msId, its.at(-1)));
  };
  const walk = (from, step, computer) => {
    let gone = false;
    for (let i = from; rows[i]; i += step) {
      const { m, meta, ch } = rows[i];
      const its = ch ? namesOf(ch) : [];
      if (ch && (!gone || its.some((name) => among(names, name)))) {
        gone = false;
        computer = m.machineTag;
        add(rows[i], its);
        continue;
      }
      for (const name of its) others.add(name);
      if (meta && (computer === undefined || computer === m.machineTag)) gone = true;
    }
  };
  const start = now ? 0 : Math.max(0, rows.findIndex((r) => r.ch && lower(r.ch.file) === lower(file)));
  walk(start, 1);
  walk(start - 1, -1, rows[start]?.m.machineTag);

  /** A file that no chapter has on a day, the last of these names first. */
  const loose = (row, wanted) => {
    row.loose ??= row.m.files.filter((f) => f.path.includes(msId)).map((f) => normalizePosix(f.path).split('/')).filter((at) => at.length === 3 && at[0] === 'manuscripts'
      && at[1] === msId && !row.list.some((c) => lower(c.file) === lower(at[2]))).map((at) => at[2]);
    return [...wanted].reverse().flatMap((name) => [row.loose.find((x) => x === name), row.loose.find((x) => lower(x) === lower(name))]).find(Boolean);
  };
  const first = rows.findLastIndex((r) => out.has(fileOfDay(r.m)));
  const early = first < 0 ? [...names] : namesOf(rows[first].ch);
  const computer = rows[first]?.m.machineTag;
  for (let i = first + 1, until = false; rows[i]; i += 1) {
    const { m, meta } = rows[i];
    const there = !until || !meta ? loose(rows[i], early) : null;
    if (there) add(rows[i], [there]);
    else if (meta && (computer === undefined || computer === m.machineTag)) until = true;
  }
  for (const row of rows.slice(0, Math.max(0, first))) {
    const there = row.meta || out.has(fileOfDay(row.m)) ? null : loose(row, names);
    if (there) add(row, [there]);
  }
  return { files: out, names, others };
}
const daysOf = (archiveDir, chapter) => (chapter.days ??= chapterDays(archiveDir, chapter));

/** The file this chapter was on a day, or null when it was not there. */
async function chapterPathOnDay(archiveDir, manifest, chapter) {
  return (await daysOf(archiveDir, chapter)).files.get(fileOfDay(manifest)) ?? null;
}
const wasOnDay = async (archiveDir, manifest, chapter, relPath) =>
  pageKey((await chapterPathOnDay(archiveDir, manifest, chapter)) ?? '') === pageKey(relPath);

/**
 * The names under which copies of a page may be in the trash, its path first (`paths`), those of them that another page had
 * too, now or on a day (`shared`), and the words that the days have of this page (`own`) and of others (`theirs`) under these.
 */
async function copiesOf(archiveDir, manifests, page) {
  const { relPath, chapter, others } = page;
  if (!chapter && !others.length && !page.names) return { paths: [relPath], shared: new Set(), own: new Set(), theirs: new Set() };
  const [, folder] = relPath.split('/');
  const names = chapter ? [...(await daysOf(archiveDir, chapter)).names].map((name) => chapterPath(chapter.msId, name)) : (page.names || []).map((n) => n.name);
  const here = chapter?.now ? pageKey(chapterPath(chapter.msId, chapter.file)) : page.names && !page.apart ? pageKey(relPath) : null;
  const paths = [...new Set([relPath, ...names])];
  const keys = new Set(paths.map(pageKey));
  const shared = new Set(others.length ? [pageKey(relPath)] : []);
  const own = new Set();
  const theirs = new Set();
  for (const n of page.names || []) if (n.shared) shared.add(pageKey(n.name)); // a day of the other one may still come
  for (const m of manifests) {
    const at = pageKey((await pathOnDay(archiveDir, m, page)) ?? '');
    for (const f of m.files) {
      const p = f.path.includes(folder) ? pageKey(f.path) : '';
      if (!keys.has(p)) continue;
      if (p !== at) shared.add(p);
      (p === at ? own : theirs).add(f.sha256);
    }
  }
  for (const p of names) {
    if (pageKey(p) !== here && (await safeStat(await onDisk(archiveDir, p)))) shared.add(pageKey(p));
  }
  return { paths, shared, own, theirs, ...(page.names ? { names: page.names } : {}) };
}

/** Whether a copy in the trash is one of this page: true, false, or null when another page had the name and no day its words. */
function isCopyOf({ paths, shared, own, theirs }, trashName, sha256) {
  if (paths.some((p) => !shared.has(pageKey(p)) && trashFilenameMatchesRelPath(trashName, p))) return true;
  return own.has(sha256) ? true : theirs.has(sha256) ? false : null;
}

export function sha256Buf(buf) {
  return crypto.createHash('sha256').update(buf).digest('hex');
}

export function sha256FileStreaming(filePath) {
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
 * Derived from `<appDataDir>/computer-id` when no tag exists yet so restoring a backup or
 * rebuilding `.alexandria/` on the same computer keeps the same tag.
 */
export async function getMachineHistoryTag(archiveDir, explicitTag = null) {
  if (typeof explicitTag === 'string' && /^[a-z0-9][a-z0-9_-]{1,31}$/i.test(explicitTag.trim())) {
    return explicitTag.trim().toLowerCase();
  }
  const key = `${archiveKey(archiveDir)}|${localComputerKey()}`;
  const idFile = path.join(path.resolve(archiveDir), '.alexandria', 'machine-id');
  try {
    const raw = (await fs.readFile(idFile, 'utf8')).trim();
    if (/^[a-z0-9][a-z0-9_-]{1,31}$/i.test(raw)) {
      const tag = raw.toLowerCase();
      cachedMachineTags.set(key, tag);
      return tag;
    }
  } catch {}
  if (cachedMachineTags.has(key)) return cachedMachineTags.get(key);

  const fresh = localHistoryTag() || `${process.platform}-${crypto.randomBytes(3).toString('hex')}`;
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
    if (parts[2] === 'plans' && parts.length === 4) {
      const n = numberInName(base);
      return {
        domain: 'manuscript',
        title: `${msId} · ${stem} (plan)`,
        openRoute: n === null ? `#studio/${msId}/home` : `#studio/${msId}/home?ch=${n}`,
      };
    }
    const n = numberInName(base);
    return {
      domain: 'manuscript',
      title: `${msId} · ${stem}`,
      openRoute: n === null ? `#studio/${msId}` : `#studio/${msId}/${String(n).padStart(2, '0')}`,
    };
  }
  if (top === 'memory' && parts[1] === 'notes' && parts.length >= 3) {
    const noteRel = parts.slice(2).join('/');
    const enc = noteRel.split('/').map(encodeURIComponent).join('/');
    return { domain: 'note', title: noteRel.replace(/\.md$/i, ''), openRoute: `#human-memory/n/${enc}` };
  }
  if (rel === 'memory/yours/words.jsonl') return { domain: 'words', title: 'Words you looked up', openRoute: '#human-memory/words' };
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
    return { domain: 'agent-memory', title: `${parts[2]} · ${stem}`, openRoute: null };
  }
  if (top === 'discoveries') {
    return {
      domain: 'discovery',
      title: stem,
      openRoute: null,
    };
  }
  if (top === 'proposals') {
    return { domain: 'proposals', title: stem, openRoute: '#proposed' };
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
        found.push({ path: normalizePosix(rel), diskPath: rawPosix(rel), abs, referenceOnly: false });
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
        const rel = `books/${d.name}/${be.name}`;
        found.push({ path: normalizePosix(rel), diskPath: rawPosix(rel), abs: path.join(bookAbs, be.name), referenceOnly: false });
      } else if (/^source\./i.test(be.name)) {
        const rel = `books/${d.name}/${be.name}`;
        found.push({ path: normalizePosix(rel), diskPath: rawPosix(rel), abs: path.join(bookAbs, be.name), referenceOnly: true });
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
      ['note', 'memory', 'annotations', 'summon', 'scholar', 'proposals'].includes(f.domain) ||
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

const alike = (a, b) => Object.keys(a).length === Object.keys(b).length && Object.keys(b).every((k) => a[k] === b[k]);

/** Every day and checkpoint, the newest first, without the pages that were forgotten since (`withoutForgotten`). */
export async function readAllSnapshotManifests(archiveDir) {
  const daysDir = historyDaysDir(archiveDir);
  const entries = await safeReadDir(daysDir);
  const forgetting = forgettingOf(await readForgotten(archiveDir));
  const manifests = [];
  const unreadable = [];
  // The days are nearly all alike, so an entry that two of them agree on is held once: without this an archive of some
  // thousand pages takes hundreds of megabytes to read them all. Nobody may change an entry in place.
  // Looked up by what it says, not by the day read before: the copies of two computers take turns, with other times.
  const seen = new Map();
  const once = (f) => {
    const key = `${f.path}\0${f.sha256}\0${f.obj}\0${f.mtimeMs}\0${f.since}`;
    const was = seen.get(key);
    if (was && alike(was, f)) return was;
    seen.set(key, Object.freeze(f));
    return f;
  };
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
      rec = withoutForgotten(rec, forgetting);
      rec.files = rec.files.map(once);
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
// How a forgotten page is written down: the hash of its name, or `any:` and that of its name in small letters where capitals
// make no difference. A record goes from one system to another, so it is the record that says which.
const namePrint = { exact: (p) => sha256Buf(Buffer.from(normalizePosix(p), 'utf8')), any: (p) => `any:${sha256Buf(Buffer.from(normalizePosix(p).toLowerCase(), 'utf8'))}` };
const pagePrint = (p) => (foldCase ? namePrint.any(p) : namePrint.exact(p));
const pagePrints = (p) => [namePrint.exact(p), namePrint.any(p)];

/**
 * What a day is called that was kept before one page came back, when that page `isGone`; else null. An earlier version of the
 * app wrote only the name of the file: no page that is left in `files` has it then.
 */
function nameWithout(m, files, isGone) {
  if (typeof m.name !== 'string') return null;
  const day = / came back( from \d{1,2} [A-Z][a-z]+ \d{4})?$/.exec(m.name);
  if (m.namedAfter) return isGone(m.namedAfter) ? `Before a page came back${day?.[1] || ''}` : null;
  const file = /^Before restoring (?!archive to \d)(.+)$/.exec(m.name)?.[1];
  const has = (f) => { const its = `${path.posix.basename(f.path)} (`; return file.startsWith(its) || (m.name.length >= 119 && its.startsWith(file)); }; // it was cut at 120
  return file && !files.some(has) ? 'Before a page came back' : null;
}

/** A day without some pages: { day, objs, entries }, or null when it has none of them. unsaid: of these only what a restore did to them. */
function withoutPages(m, isGone, unsaid = () => false) {
  const files = m.files.filter((f) => !isGone(f.path));
  // A checkpoint made before a restore also names the files that restore changed, brought back or made private.
  const named = {};
  let unnamed = false;
  for (const key of ['changedByRestore', 'addedByRestore', 'madePrivateByRestore']) {
    if (!Array.isArray(m[key])) continue;
    named[key] = m[key].filter((x) => x && !isGone(x.path ?? x) && !unsaid(x.path ?? x));
    if (named[key].length !== m[key].length) unnamed = true;
  }
  const entries = m.files.length - files.length, name = nameWithout(m, files, isGone);
  if (!entries && !unnamed && !name) return null;
  const { counts, totalBytes } = computeSnapshotCounts(files);
  const objs = m.files.filter((f) => f.obj && isGone(f.path)).map((f) => f.obj);
  const day = { ...m, counts, totalBytes, ...named, files };
  if (name) Object.assign(day, { name, namedAfter: undefined }); // what is undefined is not written
  return { day, objs, entries };
}

/**
 * What was forgotten, each time in a file of its own: `history/forgotten/<id>.json`, { at, pages, files, parts, renames }.
 * pages: the prints of every name the page had. parts: a name that another note had too, and from when until when it was the
 * name of this one, `{ page, after, until }`. renames: the prints of the lines that name it (`renamed.mjs`). A day from before `at` gives it up whenever it is there: it may have been
 * unreadable then, or come later from another computer. files: kept copies that are still to be removed; a file may be
 * locked, or the app stopped halfway, and no day names them any more. Nothing can make such a record again, so it is no cache.
 */
const forgottenDir = (archiveDir) => safeResolve(archiveDir, 'history', 'forgotten');
async function readForgotten(archiveDir) {
  const out = [];
  const names = (await safeReadDir(forgottenDir(archiveDir))).filter((e) => e.isFile() && e.name.endsWith('.json') && !e.name.startsWith('.'));
  await eachAtOnce(names, async (e) => {
    // One that has not arrived whole is read another time.
    const rec = await readJsonIfExists(safeResolve(forgottenDir(archiveDir), e.name), null).catch(() => null);
    const list = (key, ok) => (Array.isArray(rec?.[key]) ? rec[key] : []).filter((x) => typeof x === 'string' && ok(x));
    // A record that lists days is from before it said whether capitals count: they did as they do on this computer.
    const pages = list('pages', Boolean).map((p) => (Array.isArray(rec.days) && foldCase && p !== SHARED ? `any:${p}` : p));
    if (!pages.length) return;
    out.push({
      name: e.name,
      at: String(rec.at || ''),
      pages,
      files: list('files', (x) => /^(?:history\/objects\/[^/\\]+|\.trash)\/[^/\\]+$/.test(x) && !hasPathTraversal(x)),
      parts: (Array.isArray(rec.parts) ? rec.parts : []).filter((x) => x && ['page', 'after', 'until'].every((k) => typeof x[k] === 'string')),
      renames: list('renames', Boolean),
      written: JSON.stringify(rec),
    });
  });
  return out.sort((a, b) => (a.name < b.name ? -1 : 1));
}

/** `(day, path)` gives the records that take this page out of this day: it was forgotten then or later. */
function forgettingOf(records) {
  const byPrint = new Map(); // the print of a page -> the records that forget it, and of which days
  const add = (p, x) => byPrint.set(p, [...(byPrint.get(p) || []), x]);
  for (const r of records) {
    for (const p of r.pages) add(p, { r, after: null, until: r.at });
    for (const { page, after, until } of r.parts || []) add(page, { r, after, until });
  }
  const known = new Map();
  return (m, p) => {
    if (!byPrint.size) return [];
    if (!known.has(p)) known.set(p, pagePrints(p).flatMap((print) => byPrint.get(print) || []));
    return known.get(p).filter((x) => String(m.at) <= x.until && (x.after === null || String(m.at) > x.after)).map((x) => x.r);
  };
}

/**
 * A day without the pages that were forgotten since. It may have come only after that, from another computer, and is changed
 * on the disk later (`finishForgetting`): until then `_whole` is the day as it is there.
 */
function withoutForgotten(rec, forgetting) {
  rec.files = rec.files.filter((f) => f && typeof f === 'object' && typeof f.path === 'string');
  const left = withoutPages(rec, (p) => forgetting(rec, p).length > 0);
  if (!left) return rec;
  Object.defineProperty(left.day, '_whole', { value: rec, enumerable: false, configurable: true });
  return left.day;
}

/** `(day, path)`: whether this page was forgotten on that day or later. And `changed()`: whether anything was since. */
export async function whatWasForgotten(archiveDir) {
  const names = async () => String((await safeReadDir(forgottenDir(archiveDir))).map((e) => e.name).sort());
  const then = await names();
  const forgetting = forgettingOf(await readForgotten(archiveDir));
  return { is: (day, p) => forgetting(day, p).length > 0, changed: async () => (await names()) !== then };
}

/** For those who read the days by themselves: gives a day as it is to be read, without what was forgotten since. */
export async function dayReader(archiveDir) {
  const forgetting = forgettingOf(await readForgotten(path.resolve(archiveDir)));
  return (day) => withoutForgotten(day, forgetting);
}

/** One day or checkpoint, as `readAllSnapshotManifests` reads them, or null. */
export async function readDay(archiveDir, snapshotId) {
  const rec = await readJsonIfExists(safeResolve(historyDaysDir(archiveDir), `${snapshotId}.json`), null);
  if (!rec || !Array.isArray(rec.files)) return null;
  return withoutForgotten(rec, forgettingOf(await readForgotten(archiveDir)));
}
const SHARED = 'shared'; // instead of names that other pages had too: no day can tell from them whose words it has
async function writeForgotten(archiveDir, r) {
  const file = safeResolve(forgottenDir(archiveDir), r.name);
  const rec = { at: r.at, pages: r.pages, files: r.files, ...(r.parts?.length ? { parts: r.parts } : {}), ...(r.renames?.length ? { renames: r.renames } : {}) };
  if (!r.files.length && !r.parts?.length && !r.pages.some((p) => p !== SHARED)) await fs.unlink(file).catch(() => {});
  else if (JSON.stringify(rec) !== r.written) await atomicWriteJson(file, rec);
  r.written = JSON.stringify(rec);
}

const ASIDE_RE = /^pre-history-restore-(\d{4}-\d{2}-\d{2})T(\d{2})-(\d{2})-(\d{2})(?:-(\d{3}))?Z-/;
/**
 * Removes the forgotten pages among what was put aside when you went back to a whole day (`.trash/pre-history-restore-…/`,
 * where each lies under its own path). What an interrupted going back may still put back stays until that has ended.
 */
async function forgetPutAside(archiveDir, records, done) {
  const forgetting = forgettingOf(records), trash = safeResolve(archiveDir, '.trash'), there = await safeReadDir(trash);
  const underway = there.filter((e) => e.isFile() && e.name.startsWith('.history-restore-in-progress-'));
  const needed = String(await Promise.all(underway.map((e) => fs.readFile(path.join(trash, e.name), 'utf8').catch(() => ''))));
  for (const e of there) {
    const [, day, h, m, s, ms = '000'] = (e.isDirectory() && ASIDE_RE.exec(e.name)) || [];
    if (!day) continue;
    const dir = path.join(trash, e.name), at = `${day}T${h}:${m}:${s}.${ms}Z`;
    for (const f of await fs.readdir(dir, { recursive: true, withFileTypes: true }).catch(() => [])) {
      const abs = path.join(f.parentPath, f.name), page = normalizePosix(path.relative(dir, abs)), its = f.isFile() ? forgetting({ at }, page) : [];
      if (!its.length) continue;
      const st = await safeStat(abs);
      try {
        if (needed.includes(e.name)) throw new Error('It may still be put back.');
        await fs.unlink(abs);
        done.removedCopies += 1;
        done.freedBytes += st?.size || 0;
        for (let up = f.parentPath; up !== trash; up = path.dirname(up)) await fs.rmdir(up); // until one is not empty
      } catch (err) {
        if (err.code !== 'ENOENT' && await safeStat(abs)) done.stuck.push({ file: `.trash/${e.name}/${page}`, pages: its.flatMap((r) => r.pages) });
      }
    }
  }
}

/**
 * Takes what was forgotten out of days from before that have it still, or again, and removes kept copies that could not be
 * removed then. manifests: the days that are on the disk now. unreadable: the names of those that cannot be read.
 */
async function finishForgetting(archiveDir, records, manifests, unreadable = []) {
  const done = { removedObjects: 0, removedCopies: 0, freedBytes: 0, stuck: [] };
  if (!records.length) return done;
  const forgetting = forgettingOf(records);
  const renames = new Set(records.flatMap((r) => r.renames || []));
  if (renames.size) await forgetRenames(archiveDir, await getMachineHistoryTag(archiveDir), renames).catch(() => {}); // or the next time
  for (const m of manifests) {
    const day = m._whole || m;
    const left = withoutPages(day, (p) => forgetting(m, p).length > 0);
    if (!left) continue;
    const told = new Set();
    for (const f of day.files) {
      for (const r of f.obj ? forgetting(m, f.path) : []) {
        r.files = [...new Set([...r.files, `history/objects/${f.obj}`])];
        told.add(r);
      }
    }
    for (const r of told) await writeForgotten(archiveDir, r); // before the day lets go of them
    try {
      await atomicWriteJson(safeResolve(historyDaysDir(archiveDir), m._fileName || `${m.id}.json`), left.day);
      m.files = left.day.files;
    } catch {
      m.files = day.files; // Open in another program: it keeps what it names, and gives it up the next time.
    }
    delete m._whole;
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
      if (!copy && [...(doubtful.pages.get(obj) || [])].some((page) => page === null || !pagePrints(page).some((p) => owners.get(file).has(p)))) {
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
    r.files = left;
    await writeForgotten(archiveDir, r);
  }
  await forgetPutAside(archiveDir, records, done);
  return done;
}

/**
 * For each path, the newest day whose copy `sound` accepts, with the days read once for all of them. `here` says
 * whether a stored copy may be opened (one that is only in the cloud is not). A chapter that no day has whole is looked
 * for in the versions of its draft. `held` is given every path that some day has, whole or not.
 */
export async function findSoundVersions(archiveDir, relPaths, { sound, here, held = new Set() }) {
  const base = path.resolve(archiveDir);
  const manifests = await readAllSnapshotManifests(base);
  const found = new Map();
  for (const relPath of relPaths) {
    // A folder or a name the history does not know must not lose the offer for every other file.
    const page = await pageOf(base, relPath, manifests).catch(() => null);
    for (const m of page ? manifests : []) {
      const entry = await entryOnDay(base, m, page);
      if (!entry?.obj || !entry.sha256) continue;
      held.add(relPath);
      if (!(await here(safeResolve(historyObjectsDir(base), ...entry.obj.split('/'))))) continue;
      const buf = await readHistoryObject(base, entry.obj, entry.sha256);
      if (!buf || !sound(relPath, buf)) continue;
      found.set(relPath, { versionId: `snap:${m.id}`, day: m.day, at: m.at });
      break;
    }
    if (found.has(relPath) || !page?.chapter) continue;
    const kept = (await listManuscriptChapterVersions(base, page.chapter)).sort((a, b) => (a.at < b.at ? 1 : -1));
    if (kept.length) held.add(relPath);
    for (const v of kept) {
      const { buf } = await loadPageVersionBytes(base, relPath, v.id).catch(() => ({}));
      if (!buf || !sound(relPath, buf)) continue;
      found.set(relPath, { versionId: v.id, day: v.day, at: v.at });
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
/** The day a moment falls on where you are. It is written down in Greenwich time, where an evening can be the next day already. */
function dayOf(at) {
  const when = new Date(at || NaN);
  return Number.isNaN(when.getTime()) ? String(at || '').slice(0, 10) : todayIso(when);
}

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
    namedAfter = null, // the page that `name` speaks of
    auto = false,
    checkpoint = false,
    day = null,
    machineTag = null,
    now = Date.now(),
    prune = true,
    pruneOpts = {},
    shouldStop = null,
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
      : todayIso(atDate);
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
  let writtenObjects = 0;
  const gentle = Boolean(auto && !isCheckpoint);
  const concurrency = gentle ? 2 : 16;

  await eachAtOnce(tracked, async (item, i) => {
    if (shouldStop && shouldStop()) return;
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

    if (st.size > MAX_SINGLE_OBJECT_BYTES && (!isTextFileName(item.path) || st.size > 32 * 1024 * 1024)) {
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
    const { sha256, objRel, written } = await storeHistoryObject(base, item.path, buf);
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
    // Background daily snapshots keep libuv I/O headroom free so live API requests never stall.
    if (gentle && written) {
      writtenObjects += 1;
      if (writtenObjects % 4 === 0) {
        await new Promise((r) => setImmediate(r));
      }
    }
  }, concurrency);
  if (shouldStop && shouldStop()) return null;
  const files = found.filter(Boolean);
  await noteFirstDays(base, files, prevManifests, dayStr, id);

  const { counts, totalBytes } = computeSnapshotCounts(files);

  const record = {
    format: 'alexandria-day-snapshot',
    version: 1,
    id,
    day: dayStr,
    at: atDate.toISOString(),
    name: cleanName,
    ...(cleanName && namedAfter ? { namedAfter } : {}),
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

/** Every file of a new copy says since when it is there, so that thinning out the older copies loses no day. */
async function noteFirstDays(archiveDir, files, manifests, day, name) {
  const names = await namesOverTime(archiveDir, files.map((f) => normalizePosix(f.path)), manifests);
  const days = daysOfCopies(await draftsFromObsidian(archiveDir), names);
  const copies = new Map([...manifests.map((m) => [m._fileName, m]), ...manifests._unreadable.map((name) => [name, null])]);
  for await (const [name, rec] of copiesInOrder([...copies.keys()], (name) => copies.get(name))) days.copy(name, rec);
  const former = await namesWithoutNumber(archiveDir, new Set(files.map((f) => normalizePosix(f.path))));
  const since = days.now(new Map(files.map((f) => [normalizePosix(f.path), printOf(f)])), { day, name, former });
  for (const f of files) f.since = since.get(normalizePosix(f.path));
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

/** What may make way before a day of words does: pictures, sound, film and PDFs. A board or a screenplay is words. */
const MAKES_WAY = /\.(png|jpe?g|gif|webp|avif|bmp|ico|tiff?|heic|heif|mp3|m4a|wav|ogg|oga|opus|flac|aac|mp4|m4v|mov|webm|mkv|avi|ogv|pdf)$/i;

/** The fewest of `loose` (`{ size, last }`) that free `over` bytes: the largest first, and once one is enough, the one gone longest. */
function filesToLetGo(loose, over) {
  const bySize = [...loose].sort((a, b) => b.size - a.size || b.last - a.last);
  const out = [];
  while (over > 0 && bySize.length) {
    let pick = 0;
    for (let i = 1; i < bySize.length && bySize[i].size >= over; i++) if (bySize[i].last >= bySize[pick].last) pick = i;
    const [file] = bySize.splice(pick, 1);
    out.push(file);
    over -= file.size;
  }
  return out;
}

/**
 * Enforce GFS retention (daily / weekly / monthly) and a byte cap (`maxBytes`, counting shared
 * objects across computers ONCE), then garbage-collect unreferenced `history/objects/`. Over the cap,
 * pictures, recordings and PDFs that are in no checkpoint and not in the newest day make way first (their
 * days keep the name and hash), and whole days, the oldest first, only when that is not enough.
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
  // What was forgotten and is there still, or again, goes first: a day that is thinned out below cannot say what it had.
  let { removedObjects } = await finishForgetting(base, await readForgotten(base), manifests, manifests._unreadable);
  if (manifests.length === 0) {
    return { kept: 0, prunedSnapshots: 0, removedObjects: 0, objectBytes: 0 };
  }

  const keepSet = new Set();
  const seenDays = new Set(); // as many as are kept one by one
  const seenCopies = new Set(); // whose own copy is kept: a day you saved in the evening does not have what its morning had
  const seenWeeks = new Set();
  const seenMonths = new Set();

  for (let i = 0; i < manifests.length; i++) {
    const m = manifests[i];
    const mKey = m._fileName || `${m.id}.json`;
    const dayKey = `${m.day}|${m.machineTag || ''}`;
    if (i === 0 || !m.auto || m.name) {
      keepSet.add(mKey);
      if (i === 0 || seenDays.size < keepDaily) seenDays.add(m.day);
      if (m.auto && !m.name) seenCopies.add(dayKey);
      seenWeeks.add(isoWeekKey(m.day));
      seenMonths.add(m.day.slice(0, 7));
      continue;
    }
    const weekKey = isoWeekKey(m.day);
    const monthKey = m.day.slice(0, 7);

    // Keep per-computer day snapshots within the daily window; thin by ISO week and month beyond that.
    if (seenDays.size < keepDaily || seenDays.has(m.day)) {
      if (!seenCopies.has(dayKey)) {
        seenCopies.add(dayKey);
        seenDays.add(m.day);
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

  const kept = manifests.filter((m) => keepSet.has(m._fileName || `${m.id}.json`)).map((m) => ({ m, files: m.files }));
  const toDelete = manifests.filter((m) => !keepSet.has(m._fileName || `${m.id}.json`));

  const { objects } = await measureHistoryObjects(base);
  const sizeOf = (f) => objects.get(f.obj)?.size ?? (f.size || 0);

  const computeReferencedBytes = (list) => {
    const refs = new Set();
    let bytes = 0;
    for (const { files } of list) {
      for (const f of files) {
        if (f.obj && !refs.has(f.obj)) {
          refs.add(f.obj);
          bytes += sizeOf(f);
        }
      }
    }
    return { refs, bytes };
  };

  let refInfo = computeReferencedBytes(kept);
  const pinned = computeReferencedBytes(kept.filter(({ m }, idx) => idx === 0 || !m.auto || Boolean(m.name)));
  // The newest snapshot and the named or manual checkpoints always stay. Whatever they take (large
  // attachments, often), earlier days have a quarter of `maxBytes` above it, so that words written
  // on them are never squeezed out by files.
  const cap = typeof maxBytes === 'number' && maxBytes > 0 ? maxBytes : 0;
  const quarter = Math.round(cap * 0.25);
  const effectiveCap = cap && Math.max(cap, pinned.bytes + (pinned.bytes >= cap ? Math.max(1024 * 1024, quarter) : quarter));

  const droppedObjRefs = new Set();
  // While a day cannot be read nothing is deleted from `objects/` (below): giving up files or days would gain no room.
  if (effectiveCap > 0 && refInfo.bytes > effectiveCap && !(manifests._unreadableCount > 0)) {
    const loose = new Map();
    kept.forEach(({ files }, last) => {
      for (const f of files) {
        if (!f.obj || pinned.refs.has(f.obj) || !MAKES_WAY.test(f.obj)) continue;
        if (!loose.has(f.obj)) loose.set(f.obj, { obj: f.obj, size: sizeOf(f), last });
      }
    });
    for (const { obj } of filesToLetGo(loose.values(), refInfo.bytes - effectiveCap)) droppedObjRefs.add(obj);
    for (const k of kept) {
      if (k.files.some((f) => droppedObjRefs.has(f.obj))) {
        k.files = k.files.map((f) => (droppedObjRefs.has(f.obj) ? { ...f, obj: null, referenceOnly: true } : f));
      }
    }
    refInfo = computeReferencedBytes(kept);

    while (refInfo.bytes > effectiveCap && kept.length > 1) {
      let dropIdx = -1;
      for (let i = kept.length - 1; i >= 1; i--) {
        if (kept[i].m.auto && !kept[i].m.name) {
          dropIdx = i;
          break;
        }
      }
      // Never delete named/manual/pre-restore checkpoints to satisfy automatic byte cap.
      if (dropIdx === -1) break;
      const [dropped] = kept.splice(dropIdx, 1);
      toDelete.push(dropped.m);
      refInfo = computeReferencedBytes(kept);
    }
  }

  // The records go first and what they name after them. A record that cannot be changed just now (open in
  // another program) keeps everything it names, or that day could never be brought back.
  let prunedSnapshots = 0;
  for (const m of toDelete) {
    for (const f of m.files) {
      if (f && f.obj) droppedObjRefs.add(f.obj);
    }
    const fname = m._fileName || `${m.id}.json`;
    try {
      await fs.unlink(safeResolve(daysDir, fname));
      prunedSnapshots += 1;
    } catch (err) {
      if (err.code === 'ENOENT') continue;
      for (const f of m.files) if (f.obj) refInfo.refs.add(f.obj);
    }
  }
  for (const { m, files } of kept) {
    if (files === m.files) continue;
    try {
      await atomicWriteJson(safeResolve(daysDir, m._fileName || `${m.id}.json`), { ...m, ...computeSnapshotCounts(files), files });
      m.files = files;
    } catch {
      for (const f of m.files) if (f.obj) refInfo.refs.add(f.obj);
    }
  }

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
    kept: kept.length,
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
export async function forgetHistoryPaths(archiveDir, { relPath = null, ref = null, paths = null, on = null } = {}) {
  return withHistoryLock(archiveDir, async () => {
    const base = path.resolve(archiveDir);
    const targets = new Map(); // path → the page, when it is not the one that the path stands for now

    if (Array.isArray(paths)) {
      for (const p of paths) {
        if (typeof p === 'string' && p.trim()) {
          targets.set(await resolveRefToArchivePath(base, { relPath: p }), null);
        }
      }
    }
    if (relPath || ref) {
      const asked = await pageAsked(base, { relPath, ref, on, sure: true }, await readAllSnapshotManifests(base));
      targets.set(asked.path, asked.on && asked.page);
    }
    if (targets.size === 0) {
      throw httpError(400, 'path, ref, or paths is required.');
    }

    const targetList = [...targets.keys()];
    for (const t of targetList) {
      const file = await onDisk(base, t);
      if (!targets.get(t) || !(await safeStat(file))) wentTo(file); // nor may a copy be made from what is remembered of it; of another that has its name now, it may
    }
    const daysDir = historyDaysDir(base);
    const manifests = await readAllSnapshotManifests(base);
    await finishForgetting(base, await readForgotten(base), manifests, manifests._unreadable);

    // A chapter goes under every name it had, and never a file beside it, like a sync copy.
    const pages = [];
    const trashed = [];
    const ownKeys = new Set(); // every name these pages had, and no other page
    const at = new Date().toISOString();
    const parts = []; // and those that another note had before or after
    for (const t of targetList) {
      const page = targets.get(t) || (await pageOf(base, t, manifests));
      const copies = await copiesOf(base, manifests, page);
      pages.push(page);
      for (const p of copies.paths) if (!copies.shared.has(pageKey(p))) ownKeys.add(pageKey(p));
      for (const { name, since, until } of page.names || []) {
        if (copies.shared.has(pageKey(name))) parts.push({ page: pagePrint(name), after: since, until: until ?? at });
      }
      trashed.push(...(await listForgettableTrashCopies(base, t, copies, manifests)), ...(await forgettableMarks(base, t)));
    }

    let updatedSnapshots = 0;
    let removedEntries = 0;
    const removedObjRefs = new Set();
    const changed = [];

    for (const m of manifests) {
      // What its history lists of that day.
      const there = new Set();
      for (const page of pages) {
        const at = await pathOnDay(base, m, page);
        if (at) there.add(pageKey(at));
      }
      const back = new Set(pages.flatMap((page) => (page.restored || []).filter((x) => x.id === m.id).map((x) => pageKey(x.name))));
      const left = withoutPages(m, (p) => there.has(pageKey(p)), (p) => back.has(pageKey(p)));
      if (!left) continue;
      removedEntries += left.entries;
      for (const obj of left.objs) removedObjRefs.add(obj);
      changed.push([m._fileName || `${m.id}.json`, left.day]);
      m.files = left.day.files;
    }

    // Copies of the page in `.trash/` are listed among its earlier days, so they go with them. What is to go is written down
    // before the days let go of it.
    const rec = {
      name: `${at.replace(/[-:.]/g, '')}-${crypto.randomBytes(4).toString('hex')}.json`,
      at,
      // Of a chapter's name that another page had too, a day that cannot be read does not say whose words it has. It gives up nothing.
      pages: ownKeys.size ? [...ownKeys].map(pagePrint) : [SHARED],
      files: [...trashed.map((name) => `.trash/${name}`), ...[...removedObjRefs].map((obj) => `history/objects/${obj}`)],
      parts,
      renames: [...new Set(pages.flatMap((page) => page.lines || []))],
    };
    const ours = (pages) => pages.some((p) => rec.pages.includes(p));
    const earlier = await readForgotten(base);
    for (const e of earlier) {
      if (!e.pages.every((p) => rec.pages.includes(p))) continue;
      rec.files = [...new Set([...rec.files, ...e.files])]; // the same page once more: one record is enough
      rec.parts.push(...e.parts);
      rec.renames = [...new Set([...rec.renames, ...e.renames])];
      if (e.at > rec.at) rec.at = e.at; // by the clock of another computer
      e.files = [];
      e.pages = [SHARED];
      e.parts = [];
      e.renames = [];
    }
    await writeForgotten(base, rec);
    for (const [fname, updated] of changed) {
      await atomicWriteJson(safeResolve(daysDir, fname), updated);
      updatedSnapshots += 1;
    }
    // stuck: kept copies of what was forgotten that are still on the disk
    const gone = await finishForgetting(base, [rec, ...earlier], manifests, manifests._unreadable);
    const noteTargets = targetList.filter((t) => t.startsWith('memory/notes/')).map((t) => t.slice('memory/notes/'.length));
    const chapterTargets = targetList
      .map((t) => /^manuscripts\/([^/]+)\/(\d+)-[^/]+\.md$/i.exec(t))
      .filter(Boolean)
      .map((m) => ({ msId: m[1], chapterN: Number(m[2]) }));
    if (noteTargets.length || chapterTargets.length) {
      const { purgeNoteTracesInAsked } = await import('../team/asked.mjs');
      for (const rel of noteTargets) await purgeNoteTracesInAsked(base, { path: rel, isFolder: false }).catch(() => {});
      for (const ch of chapterTargets) await purgeNoteTracesInAsked(base, ch).catch(() => {});
    }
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
  const record = await readDay(base, snapshotId);
  if (!record) {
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

  const record = await readDay(base, snapshotId);
  if (!record) {
    throw httpError(404, 'That day snapshot was not found.');
  }
  const entry = record.files.find((f) => normalizePosix(f.path) === relPath);
  if (!entry) {
    throw httpError(404, 'That page was not in the archive on that day.');
  }
  if (entry.referenceOnly || !entry.obj) {
    throw httpError(415, 'Of that file only its name was kept on that day.');
  }

  const histBuf = await readHistoryObject(base, entry.obj, entry.sha256);
  if (!histBuf) {
    throw httpError(404, 'Historical file content is unavailable.');
  }
  const text = tryDecodeUtf8(histBuf);
  if (text === null) {
    throw httpError(415, 'That historical file is binary and cannot be shown as text.');
  }

  const currentAbs = await onDisk(base, relPath);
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
    // A former name of a chapter leads to the chapter, unless a file of yours has it or had it last. The number in a name
    // proves nothing: `01-research.md` may be a file of yours beside chapter 1.
    if (isNote(clean)) return noteNow(base, clean);
    const { chapter } = await pageOf(base, clean);
    if (chapter?.now) return chapterPath(chapter.msId, chapter.file);
    return clean;
  }
  if (typeof ref !== 'string' || !ref.trim()) {
    throw httpError(400, 'path or ref is required.');
  }
  const r = ref.trim();

  if (r.startsWith('note:')) {
    return noteNow(base, normalizePosix(`memory/notes/${r.slice(5)}`));
  }
  if (r.startsWith('ms-') && r.includes('/')) {
    const [msId, chStr] = r.split('/');
    const chNum = parseInt(chStr, 10);
    const meta = await manuscriptNow(base, msId, [], false);
    const ch = chaptersOf(meta).find((c) => Number(c.n) === chNum);
    if (ch) return chapterPath(msId, ch.file);
    // A file that you added has the number that the Studio shows, whatever it is called.
    const yours = (await chapterFilesOf(base, msId, meta)).find((c) => c.n === chNum && c.file);
    if (yours) return chapterPath(msId, yours.file);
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

/** A name that a note had leads to the note, unless another has it or had it after that one. */
async function noteNow(archiveDir, relPath) {
  if (!isNote(relPath) || (await safeStat(await onDisk(archiveDir, relPath)))) return relPath;
  return (await livesIn(archiveDir, await readAllSnapshotManifests(archiveDir))).leadsTo(relPath);
}

/** When a note of this name, or a folder it was in, was thrown away: of those that are still in the trash. */
async function timesThrownAway(archiveDir, relPath) {
  const { listTrash } = await import('../notes/store.mjs');
  return (await listTrash(archiveDir)).items.filter((t) => `${pageKey(relPath)}/`.startsWith(`${pageKey(`memory/notes/${t.originalPath}`)}/`)).map((t) => t.trashedAt);
}
const thrownAway = async (archiveDir, relPath, since) => (await timesThrownAway(archiveDir, relPath)).some((at) => at > since);

/** Where the note is that was called so among your notes, by its path there. Null when none is, or the last one of that name is gone. */
export async function noteThatWas(archiveDir, notePath) {
  const base = path.resolve(archiveDir), top = 'memory/notes/', was = normalizePosix(top + notePath);
  const out = renamedOutside(base, was.slice(top.length)), left = await leftSince(base, was);
  // Many notes begin with the same name. The last one that had it is meant, whoever renamed it.
  if (!out || (left && left > (out.to ? out.at : out.wrote))) {
    const now = await noteNow(base, was);
    return now === was ? null : now.slice(top.length);
  }
  if (!out.to || (await thrownAway(base, was, out.at))) return null;
  const last = await noteNow(base, top + out.to); // the app may have renamed it since
  return (await safeStat(await onDisk(base, last))) ? last.slice(top.length) : null;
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
  const fold = (name) => (foldCase ? name.toLowerCase() : name);
  const flatExact = fold(relPath.replace(/\//g, '__'));
  const flatNeedle = `__${flatExact}`;
  return (
    fold(suffix) === flatExact ||
    fold(suffix).endsWith(flatNeedle) ||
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

/** When this copy in `.trash/` was made, if by its name it is one of this page; else null. */
export function trashStampFor(trashName, relPath) {
  const ts = trashFilenameMatchesRelPath(trashName, relPath);
  return ts && parseTrashTimestampIso(ts);
}

async function listTrashVersionsForPath(archiveDir, copies) {
  const [relPath, ...alternateRelPaths] = copies.paths;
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
    const then = copies.names && nameThen(copies.names, tsIso); // of a note it is known what it was called when the copy was made
    const its = copies.names ? Boolean(then && trashFilenameMatchesRelPath(e.name, then)) : isCopyOf(copies, e.name, sha256Buf(buf));
    if (its === false || (its === null && !trashFilenameMatchesRelPath(e.name, relPath))) continue; // listed under its own name
    items.push({
      id: `trash:${e.name}`,
      ...hashed,
      ...(its ? {} : { unsure: true }),
      source: 'trash',
      day: dayOf(tsIso),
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
 * as `__`, so `a/b.md` and an `a__b.md` from before had one name: where both pages are known, neither is touched. Nor is one
 * of a name that a chapter and a file of yours both had, unless a day has its words of this page. While a
 * day cannot be read such a page may be unknown, and `a__b.md` has had a hash since: then only copies go whose words a
 * readable day has of this page.
 */
async function listForgettableTrashCopies(archiveDir, relPath, copies, manifests) {
  const flat = (p) => p.replace(/\//g, '__').toLowerCase();
  const own = new Set(copies.paths.map((p) => p.toLowerCase()));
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
  return (await listTrashVersionsForPath(archiveDir, copies))
    .filter((v) => !v.unsure && (v.hashed || (!shared && (!doubtful || words.has(v.sha256)))))
    .map((v) => v.id.slice('trash:'.length));
}

/** The chapter in a version of the draft, or null: another may have had its number then. */
function ofChapter(full, { chNum, names, others }) {
  const file = full.entries.find((e) => Number(e?.n) === chNum)?.file;
  return among(others, file) && !among(names, file) ? null : full.buffersByN.get(chNum) ?? null;
}
const chapterInVersion = async (archiveDir, full, chapter) => ofChapter(full, { ...(await daysOf(archiveDir, chapter)), chNum: chapter.chNum });

async function listManuscriptChapterVersions(archiveDir, ch) {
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
        day: dayOf(s.at),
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
export async function listPageHistory(archiveDir, { relPath = null, ref = null, on: asked = null } = {}) {
  const base = path.resolve(archiveDir);
  const manifests = await readAllSnapshotManifests(base);
  const { path: resolvedPath, page, on } = await pageAsked(base, { relPath, ref, on: asked }, manifests);
  const currentAbs = await onDisk(base, resolvedPath);
  const currentBuf = page.apart ? null : await safeReadBuf(currentAbs);
  const currentText = currentBuf ? tryDecodeUtf8(currentBuf) : null;
  const currentSha = currentBuf ? sha256Buf(currentBuf) : null;
  const currentRev = currentBuf ? contentRevision(currentBuf) : null;
  const cls = classifyHistoryPath(resolvedPath, currentText);

  const versions = [];
  for (const m of manifests) {
    const entry = await entryOnDay(base, m, page);
    if (!entry || !entry.obj || !entry.sha256) continue;
    versions.push({
      id: `snap:${m.id}`,
      source: 'snapshot',
      day: m.auto ? m.day : dayOf(m.at),
      at: m.at,
      name: m.name || null,
      words: entry.words ?? 0,
      sha256: entry.sha256,
      sameAsCurrent: Boolean(currentSha && entry.sha256 === currentSha),
    });
  }

  const msVersions = await listManuscriptChapterVersions(base, page.chapter);
  for (const v of msVersions) {
    versions.push({
      ...v,
      sameAsCurrent: Boolean(currentSha && v.sha256 === currentSha),
    });
  }

  const trashVersions = (await listTrashVersionsForPath(base, await copiesOf(base, manifests, page))).filter((v) => !v.locked);
  for (const { unsure, ...v } of trashVersions) {
    versions.push({
      ...v,
      sameAsCurrent: Boolean(currentSha && v.sha256 === currentSha),
    });
  }

  versions.sort((a, b) => (a.at < b.at ? 1 : a.at > b.at ? -1 : a.id.localeCompare(b.id)));

  const hasRemovedMarks = cls.domain === 'annotations' ? await hasForgettableMarks(base, resolvedPath) : false;

  return {
    path: resolvedPath,
    ...(on ? { on } : {}),
    domain: cls.domain,
    title: cls.title,
    openRoute: cls.openRoute,
    currentExists: Boolean(currentBuf),
    currentWords: currentText != null ? wordCount(currentText) : 0,
    currentRev,
    ...(hasRemovedMarks ? { hasRemovedMarks: true } : {}),
    versions,
  };
}

export async function loadPageVersionBytes(archiveDir, relPath, versionId, asked = null) {
  const base = path.resolve(archiveDir);
  if (typeof versionId !== 'string' || !versionId.trim()) {
    throw httpError(400, 'versionId is required.');
  }

  const manifests = await readAllSnapshotManifests(base);
  const page = asked || (await pageOf(base, relPath, manifests));

  if (versionId.startsWith('snap:')) {
    const snapId = versionId.slice(5);
    assertValidSnapshotId(snapId);
    const rec = await readDay(base, snapId);
    if (!rec) throw httpError(404, 'Snapshot not found.');
    const entry = await entryOnDay(base, rec, page);
    if (!entry || !entry.obj) throw httpError(404, 'Page not found in that snapshot.');
    const buf = await readHistoryObject(base, entry.obj, entry.sha256);
    if (!buf) throw httpError(404, 'Historical file content is missing.');
    return {
      buf,
      meta: {
        id: versionId,
        source: 'snapshot',
        day: rec.auto ? rec.day : dayOf(rec.at),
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
    if (!page.chapter || page.chapter.msId !== msId || page.chapter.chNum !== chNum) {
      throw httpError(400, 'That manuscript version belongs to a different chapter.');
    }
    const full = await loadVersionFull(base, msId, msVerId);
    const buf = await chapterInVersion(base, full, page.chapter);
    if (!buf) throw httpError(404, 'Chapter not found in that manuscript version.');
    return {
      buf,
      meta: {
        id: versionId,
        source: 'manuscript-version',
        day: dayOf(full.version.at),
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
    const copies = await copiesOf(base, manifests, page);
    const rawTs = trashFilenameMatchesRelPath(trashName, page.relPath, copies.paths);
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
        day: at ? dayOf(at) : null,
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
export async function getPageVersionDetail(archiveDir, { relPath = null, ref = null, versionId, on = null } = {}) {
  const base = path.resolve(archiveDir);
  const { path: resolvedPath, page } = await pageAsked(base, { relPath, ref, on, versionId }, await readAllSnapshotManifests(base));
  const loaded = await loadPageVersionBytes(base, resolvedPath, versionId, page);
  const text = tryDecodeUtf8(loaded.buf);
  if (text === null) {
    throw httpError(415, 'That version is binary and cannot be shown as text.');
  }

  const currentAbs = await onDisk(base, resolvedPath);
  const currentSt = page.apart ? null : await safeStat(currentAbs);
  const currentBuf = page.apart ? null : await safeReadBuf(currentAbs);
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
    stem = stemBesideChapter(stem, 'earlier');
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

/** The id that an entry of the daybook goes by, or null. */
async function idOfEntry(archiveDir, relPath) {
  const { idsOfEntries } = await import('../sync/pages.mjs');
  const { given } = await idsOfEntries(safeResolve(archiveDir, 'memory', 'yours'));
  return [...given].find(([, x]) => x.file === path.posix.basename(relPath))?.[0] ?? null;
}
/** What closes the entry of this id, when the one at `relPath` is private; else null. */
async function closeEntryBeside(archiveDir, relPath, buf) {
  const { isExcluded, setExclusion } = await import('../memory/privacy.mjs');
  for (const id of new Set([extractMemoryId(tryDecodeUtf8(buf)), await idOfEntry(archiveDir, relPath)])) {
    if (id && (await isExcluded(archiveDir, id))) return async (to) => { if (to) await setExclusion(archiveDir, to, true); };
  }
  return null;
}

/** Before a note that is gone comes back by a day: it is as private as when it was thrown away, by itself or with its folder, and as its name is now. */
async function closeAsThen(archiveDir, page, from, to) {
  if (!isNote(from)) return;
  const [{ closeAsBefore, evaluateAgentAccess, folderRef, noteRef }, { listTrash }] = await Promise.all([import('../notes/privacy.mjs'), import('../notes/store.mjs')]);
  const [was, goes] = [from, to].map((p) => p.slice('memory/notes/'.length)), until = page.names?.[0]?.until;
  const its = (await listTrash(archiveDir)).items.filter((t) => t.originalPath && `${pageKey(was)}/`.startsWith(`${pageKey(t.originalPath)}/`)); // the newest first
  // When nothing says which of them it is, it is private if one of them was.
  const known = its.filter((t) => t.trashedAt === until), rules = (known.length ? known : its).map((t) => t.rules && {
    allow: t.rules.allow || [],
    items: [...(t.rules.items || []), ...(t.rules.closed ? [t.isDir ? folderRef(t.originalPath) : noteRef(t.originalPath)] : [])],
  });
  const refs = (list) => (list || []).map((ref) => ({ ref })), own = noteRef(was).toLowerCase();
  const closed = rules.some((r) => r && !evaluateAgentAccess({ items: refs(r.items), allow: refs(r.allow) }, was).allowed);
  const allow = closed ? [] : rules.flatMap((r) => r?.allow || []).filter((ref) => ref.toLowerCase() === own);
  await closeAsBefore(archiveDir, was, goes, false, closed ? { closed, items: [], allow } : null);
}

/**
 * Bring back a single page from an earlier day/version.
 * NEVER overwrites what is there now without keeping it (in `.trash/`, manuscript versions, and a checkpoint).
 */
export async function restorePageVersion(archiveDir, { noted = true, ...opts } = {}) {
  const done = await withHistoryLock(archiveDir, () => restorePageVersionUnlocked(archiveDir, opts));
  // Whoever holds the turn of the marks notes it afterwards (`noted`): what the check puts back waits for that turn.
  if (noted) await import('../check/index.mjs').then(({ keepWritten }) => keepWritten(archiveDir)).catch(() => {});
  return done;
}

/**
 * A removed chapter that you bring back is listed in its draft again, under its number and at its place. Its file alone would
 * be one of yours, that has no part in the chapter's days, and the Studio does not show a file whose words are in the trash.
 */
async function relist(archiveDir, manifests, { relPath, chapter }, versionId) {
  const { files, names } = await daysOf(archiveDir, chapter);
  const its = manifests.filter((m) => files.has(fileOfDay(m)));
  const file = path.posix.basename(relPath);
  let from = null;
  for (const m of [...its.filter((x) => versionId === `snap:${x.id}`), ...its]) {
    const order = chaptersOf(await manuscriptOnDay(archiveDir, m, chapter.msId));
    const was = order.find((c) => Number(c.n) === chapter.chNum && among(names, c.file));
    if (!was) continue;
    // Its title is one that it had under this name: the Studio names a file after its title, and would soon name it anew.
    const same = lower(was.file) === lower(file);
    if (same || !from) from = { was, order };
    if (same) break;
  }
  return from ? bringChapterBack(archiveDir, chapter.msId, { ...from, names: [...names], file }) : false;
}

/** What was closed to agents on that day, or in that version, is closed before its words come back into a chapter that may have another number now. */
async function closeAsOn(archiveDir, manifests, { chapter }, versionId) {
  if (!chapter) return;
  const { numbering, was, now } = await numberThen(archiveDir, manifests, chapter, versionId);
  await closeChaptersAsThen(archiveDir, chapter.msId, numbering, [{ was, now, label: chapter.title }]);
}

/** The number that a chapter has now, and the one it had on that day or in that version, under the `numbering` of then: null when nobody knows. */
async function numberThen(archiveDir, manifests, chapter, versionId) {
  const { msId, chNum } = chapter, now = formatChapterKey(chNum), [kind, of, version] = versionId.split(':');
  let numbering = null, was = now; // of a copy in the trash nobody knows
  if (kind === 'msver') numbering = numberingOf((await loadVersionFull(archiveDir, of, version)).record);
  const day = kind === 'snap' && manifests.find((m) => m.id === of);
  if (day) {
    const list = await manuscriptOnDay(archiveDir, day, msId), file = path.posix.basename((await chapterPathOnDay(archiveDir, day, chapter)) || '');
    const its = chaptersOf(list).find((c) => lower(c.file) === lower(file));
    if (its) [numbering, was] = [numberingOf(list), formatChapterKey(Number(its.n))];
  }
  return { numbering, was, now };
}

/**
 * Before an earlier page of a chapter is kept beside it, as a chapter of its own: the number for the name of its file, when
 * the one that it comes from is closed to agents, or was under the number of then. That number is closed already. Else null.
 */
async function closeChapterBeside(archiveDir, manifests, relPath, page, versionId) {
  const [area, msId, name, ...more] = relPath.split('/');
  if (area !== 'manuscripts' || !isManuscriptId(msId) || !name?.toLowerCase().endsWith('.md') || more.length) return null;
  const [{ isChapterClosed }, { chaptersShown, computeNextN }] = await Promise.all([import('./restore-privacy.mjs'), import('../manuscripts/draft.mjs')]);
  const shown = (await chaptersShown(archiveDir, msId)).find((c) => lower(c.file) === lower(name)), title = shown?.title || page.chapter?.title;
  const then = page.chapter && (await numberThen(archiveDir, manifests, page.chapter, versionId));
  if (!(shown && (await isChapterClosed(archiveDir, msId, shown.n))) && !(then && (await wasChapterClosed(archiveDir, msId, then.numbering, then.was)))) return null;
  const meta = await readJsonIfExists(manuscriptMetaPath(archiveDir, msId), null).catch(() => null);
  const nextN = await computeNextN(archiveDir, msId, meta || {});
  const nn = formatChapterKey(nextN);
  const chRef = formatChapterId(msId, nextN);
  await setEntityAgentAccess(archiveDir, [{ ref: chRef, kind: 'chapter', label: title || chRef, allowAgents: false }]);
  return nn;
}

/** In turn with whatever else writes this page. Marks in a book wait before that already (`routes/history.mjs`). */
function inTurnOf(base, relPath, fn) {
  const low = relPath.toLowerCase(), second = relPath.split('/')[1]; // the same file in other letters, on most computers
  if (low.startsWith('manuscripts/') && isManuscriptId(second)) return withManuscriptLock(base, second, fn);
  if (low.startsWith('memory/yours/')) return enqueueWrite(archiveQueueKey(base, 'memory::yours'), fn);
  if (low.startsWith('memory/notes/')) return enqueueArchiveOp(base, fn);
  return fn();
}

async function restorePageVersionUnlocked(
  archiveDir,
  {
    relPath = null,
    ref = null,
    versionId,
    on = null,
    mode = 'replace',
    expectedCurrentRev = undefined,
    keepBothName = null,
  } = {}
) {
  const base = path.resolve(archiveDir);
  if (!['replace', 'keep-both'].includes(mode)) {
    throw httpError(400, 'mode must be replace or keep-both.');
  }

  const asked = await pageAsked(base, { relPath, ref, on, versionId: versionId === 'absent' ? null : versionId, sure: true }, await readAllSnapshotManifests(base));
  const { path: itsPath } = asked;
  if (versionId === 'absent') {
    if (mode !== 'replace' || typeof expectedCurrentRev !== 'string' || !expectedCurrentRev) {
      throw httpError(400, 'Undoing a restore requires mode=replace and expectedCurrentRev.');
    }
    const targetAbs = await onDisk(base, itsPath);
    const currentBuf = await safeReadBuf(targetAbs);
    const currentRev = currentBuf ? contentRevision(currentBuf) : null;
    if (currentRev !== expectedCurrentRev) {
      const err = httpError(409, 'This page changed since you opened its history.');
      err.currentRev = currentRev;
      throw err;
    }
    let trashedPath = null;
    await inTurnOf(base, itsPath, async () => {
      const now = bytesNow(targetAbs);
      if (!now || !currentBuf.equals(now)) {
        const err = httpError(409, 'This page changed while an earlier day of it was undone.');
        err.currentRev = now ? contentRevision(now) : null;
        throw err;
      }
      const tPath = await moveToTrash(base, targetAbs);
      if (tPath) trashedPath = path.relative(base, tPath).replace(/\\/g, '/');
    });
    return {
      ok: true,
      mode: 'replace',
      path: itsPath,
      versionId: 'absent',
      checkpointId: null,
      trashedPath,
      newRev: null,
    };
  }
  const loaded = await loadPageVersionBytes(base, itsPath, versionId, asked.page);
  let resolvedPath = itsPath, targetAbs = await onDisk(base, itsPath);
  if (asked.page.apart && mode === 'replace' && (await safeStat(targetAbs))) { // another has its name: it comes back beside that one, as from the trash
    const { dir, name, ext } = path.posix.parse(itsPath);
    for (let n = 2; await safeStat(targetAbs); n += 1) {
      resolvedPath = `${dir}/${name} ${n}${ext}`;
      targetAbs = await onDisk(base, resolvedPath);
    }
  }
  const currentBuf = asked.page.apart ? null : await safeReadBuf(targetAbs);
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
    const besideName = await allocateRestoredSibling(dirAbs, path.basename(targetAbs), loaded.meta.day, {
      domain: cls.domain,
      requestedName: keepBothName,
    });
    const nn = await closeChapterBeside(base, await readAllSnapshotManifests(base), itsPath, asked.page, versionId);
    const siblingName = nn ? `${nn}-${besideName.replace(/^\d{1,3}(?:[\s._-]+|(?=\.md$))/i, '')}` : besideName;
    const siblingAbs = path.join(dirAbs, siblingName);
    const outBuf =
      cls.domain === 'memory'
        ? await assignFreshMemoryFrontmatterId(base, loaded.buf, loaded.meta.day)
        : loaded.buf;
    const createdPath = path.relative(base, siblingAbs).replace(/\\/g, '/');
    // Before its words are there: beside a note that is there it has the rules of that one, and else those it went with.
    if (!currentBuf) await closeAsThen(base, asked.page, itsPath, createdPath);
    else if (isNote(itsPath)) {
      const { closeAsBefore } = await import('../notes/privacy.mjs');
      const [from, to] = [itsPath, createdPath].map((p) => p.slice('memory/notes/'.length));
      await closeAsBefore(base, from, to, false, null);
    }
    const nowClosed = cls.domain === 'memory' ? await closeEntryBeside(base, resolvedPath, loaded.buf) : null;
    await nowClosed?.(extractMemoryId(tryDecodeUtf8(outBuf)));
    await atomicWriteFile(siblingAbs, outBuf);
    if (createdPath.startsWith('memory/notes/')) {
      await noteOwnAppFile(base, createdPath.slice('memory/notes/'.length)).catch(() => {});
    }
    // Those that say no id of their own may have another now, both of them; and the rules learn the files.
    for (const p of [createdPath, resolvedPath]) await nowClosed?.(await idOfEntry(base, p));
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
    const { nameOfCopyBefore } = await import('./page-names.mjs');
    const cp = await captureArchiveSnapshotUnlocked(base, {
      name: await nameOfCopyBefore(base, loaded.meta.day, resolvedPath),
      namedAfter: resolvedPath,
      checkpoint: true,
      prune: false,
    });
    checkpointId = cp.id;
    await snapshotManuscriptIfApplicable(base, resolvedPath, await nameOfCopyBefore(base, loaded.meta.day));
    const tPath = await copyToTrash(base, targetAbs);
    if (tPath) trashedPath = path.relative(base, tPath).replace(/\\/g, '/');
  }

  const manifests = await readAllSnapshotManifests(base);
  const page = await pageOf(base, itsPath, manifests);
  await ensureDir(path.dirname(targetAbs));
  if (/\.jsonl$/i.test(resolvedPath)) await bringingBack(base);
  const back = asPutBack(resolvedPath, loaded.buf, currentBuf);
  await closeAsOn(base, manifests, page, versionId);
  if (!currentBuf) await closeAsThen(base, asked.page, itsPath, resolvedPath);
  const put = () => inTurnOf(base, resolvedPath, async () => {
    // What was saved while the page as it was then was looked for stays: it is newer than what you looked at.
    const still = () => {
      const now = bytesNow(targetAbs);
      if (now ? currentBuf?.equals(now) : !currentBuf) return;
      const err = httpError(409, 'This page changed while an earlier day of it was brought back.');
      err.currentRev = now ? contentRevision(now) : null;
      throw err;
    };
    still();
    await atomicWriteFile(targetAbs, back, 'utf8', { lastLook: still });
  });
  if (/^manuscripts\/[^/]+\/manuscript\.json$/i.test(resolvedPath)) await (await import('./restore-privacy.mjs')).withChaptersClosed(base, resolvedPath, back, put);
  else await put();
  if (resolvedPath.startsWith('memory/notes/')) {
    await noteOwnAppFile(base, resolvedPath.slice('memory/notes/'.length)).catch(() => {});
  }
  if (!currentBuf) await isThereAgain(base, itsPath, loaded.meta.at, { to: resolvedPath, as: (asked.page.names && nameThen(asked.page.names, loaded.meta.at)) || itsPath });
  if (page.chapter && !page.chapter.now) {
    try {
      await relist(base, manifests, page, versionId);
    } catch (err) {
      await fs.unlink(targetAbs).catch(() => {}); // it was not there before, so you can try again
      throw err;
    }
  }

  return {
    ok: true,
    mode: 'replace',
    path: resolvedPath,
    ...(resolvedPath === itsPath ? {} : { openRoute: classifyHistoryPath(resolvedPath).openRoute }),
    versionId,
    checkpointId,
    ...(!currentBuf && !(page.chapter && !page.chapter.now) ? { wasAbsent: true } : {}),
    trashedPath,
    newRev: contentRevision(back),
  };
}

/**
 * What was forgotten goes on the disk too, without waiting for tomorrow's day: out of days that have arrived since today's
 * was made, and kept copies that could not be removed then, because another program had them open.
 */
export async function finishForgettingNow(archiveDir) {
  const base = path.resolve(archiveDir);
  if (!(await readForgotten(base)).length) return;
  await withHistoryLock(base, async () => {
    const manifests = await readAllSnapshotManifests(base), records = await readForgotten(base);
    if (manifests.some((m) => m._whole) || records.some((r) => r.files.length)) await finishForgetting(base, records, manifests, manifests._unreadable);
    else await forgetPutAside(base, records, { removedCopies: 0, freedBytes: 0, stuck: [] });
  });
}

/**
 * Start a gentle, idle-aware, unref'd daily snapshot scheduler for `archiveDir`.
 * Never runs during cold indexing. While you are writing it waits for 10 s without a save and looks again soon, for the
 * day's copy is wanted most when you began with writing; after five minutes it does not wait for that any longer.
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
    soonTimer: null,
    intervalTimer: null,
    since: null, // when it was wanted first, while it has to wait
  };
  historySchedulers.set(key, state);

  const soon = (ms) => {
    clearTimeout(state.soonTimer);
    if (state.stopped) return;
    state.soonTimer = setTimeout(() => {
      state.soonTimer = null;
      maybeSnapshotToday().catch(() => {});
    }, ms);
    state.soonTimer.unref?.();
  };
  const maybeSnapshotToday = async () => {
    if (state.stopped) return;
    if (typeof isBusy === 'function' && isBusy()) return soon(IDLE_QUIET_MS);
    try {
      const today = todayIso();
      const tag = await getMachineHistoryTag(base);
      const todayManifest = safeResolve(historyDaysDir(base), `${today}-${tag}.json`);
      const there = await safeStat(todayManifest);
      if (state.stopped) return;
      const wait = Math.min(IDLE_QUIET_MS, IDLE_QUIET_MS - (Date.now() - (lastActivityByArchive.get(key) || 0)));
      if (wait > 0) {
        if (there) return;
        state.since ??= Date.now();
        if (Date.now() - state.since < PATIENCE_MS) return soon(wait);
      }
      state.since = null;
      if (there) {
        await finishForgettingNow(base);
        return;
      }
      const tracked = await collectTrackedArchiveFiles(base);
      if (tracked.length === 0) return;
      await captureArchiveSnapshot(base, { auto: true, day: today, machineTag: tag, prune: true, shouldStop: () => state.stopped });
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
  clearTimeout(state.soonTimer);
  if (state.intervalTimer) {
    clearInterval(state.intervalTimer);
    state.intervalTimer = null;
  }
  historySchedulers.delete(key);
}
