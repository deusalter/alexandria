import fs from 'node:fs';
import { filed, filedTarget, readFiled } from './filed-links.mjs';
import { stopReader } from '../read-jobs.mjs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { isMainThread, Worker } from 'node:worker_threads';
import { anyForm, apart, bare, bareWithPlaces, forIndex, nearForIndex, plain, withJoined } from '../bare.mjs';
import { asPrinted, dotted, enough, fold, GOES_ON, hasLast, holds, HOW, inHebrew, isPhrase, isSmall, leads, loosely, nearly, spelled, telltale, termsOf, unbroken, UNSPACED, WORD } from '../../ui/js/match.js';
import { safeResolve, ensureDir } from '../fs-atomic.mjs';
import { drawnWords, isDrawing, sayings, wordsOnly } from '../../ui/js/mind/drawing-read.js';
import { parseFrontMatter, parseMarkdown, normalizeHeading, slugifyHeading, extractOpening } from './markdown.mjs';
import { safePath } from './safe-names.mjs';
import { farFrom, nameWords } from './near.mjs';
import { noticeRenames } from './renamed-outside.mjs';
import { watchFolder, watchTree } from '../watch-tree.mjs';
import { wordCount } from '../fs-atomic.mjs';
import { buildSiblingLookup, canonicalPathKey, detectCloudPlaceholder, isSyncTempFile } from '../sync/names.mjs';
import { clearUnreadableFile, isUnreadableFileError, noteUnreadableFile } from '../sync/unreadable.mjs';
import { copyOfNote, copyOfNoteOnDisk, knownComputerNames } from '../sync/pages.mjs';
import { isWaitingIdenticalCopy } from '../sync/identical-hold.mjs';
import { lookForYours } from '../written-over.mjs';

const SCHEMA_VERSION = 16;
const MAX_FTS_TEXT_BYTES = 8 * 1024 * 1024; // Safety guard per single file for FTS
const MAX_INDEX_TEXT_BYTES = 16 * 1024 * 1024; // Skip in-memory parsing for huge text/markdown files
const MAX_READ_CONCURRENCY = 32;
const APART = 200; // more files than this are read by a worker
const SLICE_MS = 150; // how long one stretch of writing lasts, before everybody else has their turn
const BUSY_MS = 3000; // how long a write waits for the other one that writes here
const OPEN_MS = 30_000; // and how long the opening does

const IMAGE_EXTS = new Set(['.png', '.jpg', '.jpeg', '.gif', '.webp', '.svg', '.avif', '.bmp', '.ico']);
const AUDIO_EXTS = new Set(['.mp3', '.wav', '.ogg', '.m4a', '.flac', '.aac']);
const VIDEO_EXTS = new Set(['.mp4', '.webm', '.mov', '.mkv']);
const WORD_EXTS = new Set(['.docx', '.doc']);
const TABLE_EXTS = new Set(['.csv', '.tsv']);

const dbCache = new Map(); // resolvedArchiveDir -> { db, dbPath, lastSyncMs, bgSync }
const openings = new Map(); // resolvedArchiveDir -> the opening that is under way
const archiveQueues = new Map(); // resolvedArchiveDir -> Promise chain (shared with store.mjs)
const lookQueues = new Map(); // the same for those that look through all notes: they do not stand in the way of a write
const archiveWriteGen = new Map(); // resolvedArchiveDir -> monotonic mutation counter

/**
 * Serialize archive note index and filesystem mutations per archive so background
 * syncs and concurrent writes can never race or drop newly created notes.
 */
export function enqueueArchiveOp(archiveDir, fn, line = archiveQueues) {
  const key = path.resolve(archiveDir);
  const prev = line.get(key) || Promise.resolve();
  const next = prev.then(fn, fn);
  line.set(key, next.catch(() => {}));
  return next;
}

export function bumpArchiveWriteGen(archiveDir) {
  const key = path.resolve(archiveDir);
  const next = (archiveWriteGen.get(key) || 0) + 1;
  archiveWriteGen.set(key, next);
  return next;
}

export function getArchiveWriteGen(archiveDir) {
  return archiveWriteGen.get(path.resolve(archiveDir)) || 0;
}

export function escapeSqlLike(str) {
  return String(str || '').replace(/[\\%_]/g, '\\$&');
}

export function classifyExtension(ext) {
  const e = String(ext || '').toLowerCase();
  if (e === '.md' || e === '.markdown') return 'markdown';
  if (e === '.txt') return 'text';
  if (e === '.canvas') return 'canvas';
  if (e === '.pdf') return 'pdf';
  if (WORD_EXTS.has(e)) return 'word';
  if (TABLE_EXTS.has(e)) return 'table';
  if (IMAGE_EXTS.has(e)) return 'image';
  if (AUDIO_EXTS.has(e)) return 'audio';
  if (VIDEO_EXTS.has(e)) return 'video';
  return 'attachment';
}

export function notesRootDir(archiveDir) {
  return safeResolve(archiveDir, 'memory', 'notes');
}

export function noteIndexDbPath(archiveDir) {
  return safeResolve(archiveDir, '.alexandria', 'notes.db');
}

function initSchema(db, version) {
  db.exec(`
    PRAGMA journal_mode = WAL;
    PRAGMA synchronous = NORMAL;
    PRAGMA temp_store = MEMORY;
    PRAGMA foreign_keys = OFF;

    CREATE TABLE IF NOT EXISTS meta (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS folders (
      path TEXT PRIMARY KEY
    );

    CREATE TABLE IF NOT EXISTS files (
      path TEXT PRIMARY KEY,
      folder TEXT NOT NULL,
      name TEXT NOT NULL,
      stem TEXT NOT NULL,
      stem_lower TEXT NOT NULL,
      name_lower TEXT NOT NULL,
      ext TEXT NOT NULL,
      kind TEXT NOT NULL,
      title TEXT NOT NULL,
      opening TEXT NOT NULL DEFAULT '',
      mtime_ms REAL NOT NULL,
      size INTEGER NOT NULL,
      words INTEGER NOT NULL DEFAULT 0,
      has_frontmatter INTEGER NOT NULL DEFAULT 0,
      aliases_json TEXT NOT NULL DEFAULT '[]',
      tags_json TEXT NOT NULL DEFAULT '[]',
      headings_json TEXT NOT NULL DEFAULT '[]',
      blocks_json TEXT NOT NULL DEFAULT '[]',
      tasks_json TEXT NOT NULL DEFAULT '[]',
      features_json TEXT NOT NULL DEFAULT '{}',
      frontmatter_json TEXT NOT NULL DEFAULT '{}'
    );

    CREATE TABLE IF NOT EXISTS links (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      source_path TEXT NOT NULL,
      raw_target TEXT NOT NULL,
      target_path_raw TEXT NOT NULL,
      target_leaf_lower TEXT NOT NULL DEFAULT '',
      subpath TEXT,
      heading TEXT,
      block_id TEXT,
      alias TEXT,
      kind TEXT NOT NULL,
      line INTEGER NOT NULL,
      snippet TEXT NOT NULL DEFAULT '',
      sentence TEXT NOT NULL DEFAULT '',
      link_start INTEGER NOT NULL DEFAULT 0,
      link_end INTEGER NOT NULL DEFAULT 0,
      resolved_path TEXT,
      matched_by TEXT,
      status TEXT NOT NULL DEFAULT 'unresolved'
    );

    CREATE TABLE IF NOT EXISTS tags (
      tag_lower TEXT NOT NULL,
      tag TEXT NOT NULL,
      source_path TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS tasks (
      source_path TEXT NOT NULL,
      line INTEGER NOT NULL,
      status TEXT NOT NULL,
      done INTEGER NOT NULL,
      text TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS fts_map (
      path TEXT PRIMARY KEY,
      fts_rowid INTEGER NOT NULL
    );

    CREATE VIRTUAL TABLE IF NOT EXISTS notes_fts USING fts5(
      path UNINDEXED,
      title,
      tags,
      body,
      said UNINDEXED,
      tokenize="unicode61 remove_diacritics 2 categories 'L* N* Co Mn Mc'",
      prefix='1 2'
    );

    CREATE INDEX IF NOT EXISTS idx_files_folder ON files(folder);
    CREATE INDEX IF NOT EXISTS idx_files_stem_lower ON files(stem_lower);
    CREATE INDEX IF NOT EXISTS idx_files_name_lower ON files(name_lower);
    CREATE INDEX IF NOT EXISTS idx_files_kind ON files(kind);
    CREATE INDEX IF NOT EXISTS idx_links_source ON links(source_path);
    CREATE INDEX IF NOT EXISTS idx_links_resolved ON links(resolved_path);
    CREATE INDEX IF NOT EXISTS idx_links_leaf_lower ON links(target_leaf_lower);
    CREATE INDEX IF NOT EXISTS idx_links_status ON links(status);
    CREATE INDEX IF NOT EXISTS idx_tags_lower ON tags(tag_lower);
    CREATE INDEX IF NOT EXISTS idx_tags_source ON tags(source_path);
    CREATE INDEX IF NOT EXISTS idx_tasks_source ON tasks(source_path);
    CREATE INDEX IF NOT EXISTS idx_tasks_done ON tasks(done);
  `);

  // Nothing is written when nothing is new: while somebody else writes, that would have to wait.
  if (version === SCHEMA_VERSION) return;
  db.prepare('INSERT OR REPLACE INTO meta (key, value) VALUES (?, ?)').run(
    'schema_version',
    String(SCHEMA_VERSION)
  );
}

/** The worker has the same file open, and writes in it just now. That passes; the file is whole. */
const isBusy = (err) => (err?.errcode & 0xff) === 5 || (err?.errcode & 0xff) === 6; // SQLITE_BUSY, SQLITE_LOCKED

/** One try at opening the file, with an index from another version made anew. */
async function openFile(dbPath) {
  let db;
  try {
    db = new DatabaseSync(dbPath);
    db.exec('PRAGMA busy_timeout = 100');
    let version = null;
    try {
      version = Number(db.prepare('SELECT value FROM meta WHERE key = ?').get('schema_version')?.value) || null;
    } catch (err) {
      if (isBusy(err)) throw err; // not an empty file, only one that says nothing yet
    }
    if (version && version !== SCHEMA_VERSION) {
      db.close();
      let removed = true;
      try {
        await fsp.rm(dbPath, { force: true });
        await fsp.rm(`${dbPath}-wal`, { force: true });
        await fsp.rm(`${dbPath}-shm`, { force: true });
      } catch {
        removed = false;
      }
      db = new DatabaseSync(dbPath);
      db.exec('PRAGMA busy_timeout = 100');
      if (!removed) {
        // Another handle held the old file open on Windows; reset schema cleanly in-place
        db.exec(`
          DROP TABLE IF EXISTS notes_fts;
          DROP TABLE IF EXISTS fts_map;
          DROP TABLE IF EXISTS files;
          DROP TABLE IF EXISTS folders;
          DROP TABLE IF EXISTS links;
          DROP TABLE IF EXISTS tags;
          DROP TABLE IF EXISTS tasks;
          DROP TABLE IF EXISTS meta;
        `);
      }
    }
    initSchema(db, version);
    db.exec(`PRAGMA busy_timeout = ${BUSY_MS}`);
    return db;
  } catch (err) {
    try { db?.close(); } catch {}
    throw err;
  }
}

/**
 * Open or reuse the disposable SQLite cache at `<archive>/.alexandria/notes.db`.
 * If the database file was deleted on disk, transparently recreates it.
 */
export async function openNoteIndex(archiveDir) {
  const key = path.resolve(archiveDir);
  if (openings.has(key)) return openings.get(key);
  const dbPath = noteIndexDbPath(archiveDir);
  const cached = dbCache.get(key);

  if (cached) {
    if (fs.existsSync(dbPath)) {
      return cached.db;
    }
    try {
      cached.db.close();
    } catch {}
    dbCache.delete(key);
  }

  // Whoever asks meanwhile waits for the same handle.
  const opening = openAnew(archiveDir, key, dbPath).finally(() => openings.delete(key));
  openings.set(key, opening);
  return opening;
}

async function openAnew(archiveDir, key, dbPath) {
  await ensureDir(path.dirname(dbPath));

  let db;
  for (const until = Date.now() + OPEN_MS; !db; ) {
    try {
      db = await openFile(dbPath);
    } catch (err) {
      if (isBusy(err)) {
        if (Date.now() > until) throw err;
        await new Promise((done) => setTimeout(done, 100));
        continue;
      }
      // Corrupted cache: recreate cleanly because cache is strictly disposable.
      // Set aside, not deleted: the archive check removes the copy once the new cache is whole.
      for (const suffix of ['', '-wal', '-shm']) await fsp.rename(dbPath + suffix, `${dbPath}${suffix}.aside`).catch(() => {});
      db = await openFile(dbPath);
    }
  }

  const entry = {
    db,
    dbPath,
    lastSyncMs: 0,
    bgSync: null,
    watcher: null,
    watchTimer: null,
    watchDirty: false,
    awaited: null,
    restUntil: 0, // see lookSoon
    pendingWatchFiles: new Set(),
    pendingWatchUnknown: false,
    lookup: null,
    apart: new Set(), // the workers that read many notes now: { worker, meanwhile }
  };
  dbCache.set(key, entry);
  await readFiled(archiveDir, db);
  attachNotesWatcher(archiveDir, entry);
  return db;
}

export function invalidateCachedLookup(archiveDir) {
  const entry = dbCache.get(path.resolve(archiveDir));
  if (entry) entry.lookup = null;
}

export function getCachedLookup(archiveDir, db) {
  const entry = dbCache.get(path.resolve(archiveDir));
  if (entry && entry.db === db) {
    // Another number means that the worker has written in the file since.
    entry.version ??= db.prepare('PRAGMA data_version');
    const { data_version: version } = entry.version.get();
    if (!entry.lookup || entry.lookupVersion !== version) {
      entry.lookup = buildLookupFromDb(db);
      entry.lookupVersion = version;
    }
    return entry.lookup;
  }
  return buildLookupFromDb(db);
}

/**
 * Whether the index holds these files as they are on the disk: then there is nothing to look for, as after each save in
 * the app. Runs in the line of the writes, so no save is caught half done. What changes inside a folder is told under
 * its own name; of the folder itself only its names are compared.
 */
async function isTakenIn(archiveDir, entry, pendingFiles) {
  const root = notesRootDir(archiveDir);
  const byPath = entry.db.prepare('SELECT mtime_ms, size FROM files WHERE path = ?');
  const names = entry.db.prepare('SELECT name FROM files WHERE folder = ?');
  const isFolder = entry.db.prepare('SELECT 1 FROM folders WHERE path = ?');
  for (const rel of pendingFiles) {
    const row = byPath.get(rel);
    let st = null;
    try {
      st = await fsp.lstat(safeResolve(root, rel));
    } catch (err) {
      if (err?.code !== 'ENOENT') return false;
    }
    if (!st) {
      if (row || isFolder.get(rel)) return false;
    } else if (st.isDirectory()) {
      if (rel && !isFolder.get(rel)) return false;
      const known = new Set(names.all(rel).map((x) => x.name));
      for (const ent of await fsp.readdir(safeResolve(root, rel), { withFileTypes: true })) {
        if (ent.name.startsWith('.') || ent.name.endsWith('.tmp')) continue;
        if (ent.isDirectory() ? !isFolder.get(rel ? `${rel}/${ent.name}` : ent.name) : ent.isFile() && !known.delete(ent.name)) return false;
    }
      if (known.size > 0) return false;
    } else if (!row || Math.round(st.mtimeMs) !== row.mtime_ms || st.size !== row.size) return false;
  }
  return true;
}

/**
 * Return already-indexed sibling names in `sortedIndexed` whose name begins with `name`'s stem
 * followed by a conflict separator (`-`, ` `, `(`, `.`, `_`). Every conflict copy starts with
 * the original's stem, so binary searching a per-folder sorted list avoids O(N*M) scans on large arrivals.
 */
function indexedPrefixNeighbors(sortedIndexed, name) {
  if (!sortedIndexed.length) return [];
  const ext = path.posix.extname(name);
  const stemLow = (ext ? name.slice(0, -ext.length) : name).normalize('NFC').toLowerCase();
  if (!stemLow) return [];
  let lo = 0;
  let hi = sortedIndexed.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (sortedIndexed[mid].low < stemLow) lo = mid + 1;
    else hi = mid;
  }
  const out = [];
  for (let i = lo; i < sortedIndexed.length; i += 1) {
    const item = sortedIndexed[i];
    if (!item.low.startsWith(stemLow)) break;
    if (item.sib === name) continue;
    const sep = item.low[stemLow.length];
    if (sep === '-' || sep === ' ' || sep === '(' || sep === '.' || sep === '_') {
      out.push(item.sib);
    }
  }
  return out;
}

/**
 * Fast incremental watcher sync for a small batch of externally modified/created
 * regular files when the index is already fully synced. Falls back to false (full
 * syncNoteIndex) for directories, deletions/renames, symlinks, new folders, or any
 * case/concurrency ambiguity.
 */
async function syncWatchedFiles(archiveDir, entry, pendingFiles) {
  const key = path.resolve(archiveDir);
  const db = entry.db;
  if (!db || !entry.lastSyncMs || !isFullSyncDone(db)) return false;
  if (db.prepare("SELECT 1 FROM meta WHERE key = 'links_due'").get()) return false;

  const root = notesRootDir(archiveDir);
  const byPath = db.prepare(
    'SELECT mtime_ms, size, stem_lower, name_lower, ext, kind, aliases_json, headings_json, blocks_json FROM files WHERE path = ?'
  );
  const isFolder = db.prepare('SELECT 1 FROM folders WHERE path = ?');
  const indexedInDir = db.prepare('SELECT name FROM files WHERE folder = ?');

  const toParse = [];
  const newFiles = [];
  const siblingCache = new Map();
  const indexedCache = new Map();
  let peers = null;

  for (const rel of pendingFiles) {
    if (!rel || rel.split('/').some((seg) => !seg || seg.startsWith('.')) || rel.endsWith('.tmp')) return false;
    let abs;
    try {
      abs = safeResolve(root, rel);
    } catch {
      return false;
    }
    if (isFolder.get(rel)) return false;
    const prev = byPath.get(rel);
    let st = null;
    try {
      st = await fsp.lstat(abs);
    } catch (err) {
      if (err?.code === 'ENOENT') {
        if (prev) return false;
        continue;
      }
      return false;
    }
    if (st.isDirectory() || st.isSymbolicLink() || !st.isFile()) return false;

    const mtimeMs = Math.round(st.mtimeMs);
    if (prev && prev.mtime_ms === mtimeMs && prev.size === st.size) continue;

    const real = await fsp.realpath(abs).catch(() => '');
    if (!isCalled(real, rel)) return false;

    const dir = path.posix.dirname(rel) === '.' ? '' : path.posix.dirname(rel);
    if (dir && !isFolder.get(dir)) return false;

    const name = path.posix.basename(rel);
    if (isSyncTempFile(name) || detectCloudPlaceholder(name, st)) continue;
    const parentAbs = path.dirname(abs);
    let sibs = siblingCache.get(parentAbs);
    if (!sibs) {
      try {
        sibs = (await fsp.readdir(parentAbs, { withFileTypes: true })).filter((e) => e.isFile()).map((e) => e.name);
      } catch {
        return false;
      }
      siblingCache.set(parentAbs, sibs);
    }
    if (await isWaitingIdenticalCopy(archiveDir, `memory/notes/${rel}`, { siblingNames: sibs })) {
      if (prev) return false;
      continue;
    }
    if (!prev) {
      peers ??= await knownComputerNames(archiveDir);
      if (await copyOfNoteOnDisk(archiveDir, parentAbs, name, sibs, { peers, relPrefix: dir })) continue;
      // If a sibling already indexed alone is now an unambiguous sync copy of this newly arrived
      // file (copy-first sync arrival), fall back to a full sync so the copy leaves the note list.
      // Ambiguous names already in the list before their partner arrived stay notes of their own.
      let sortedIndexed = indexedCache.get(parentAbs);
      if (!sortedIndexed) {
        const indexedNames = new Set(indexedInDir.all(dir).map((r) => r.name));
        sortedIndexed = sibs
          .filter((sib) => indexedNames.has(sib))
          .map((sib) => ({ sib, low: sib.normalize('NFC').toLowerCase() }))
          .sort((a, b) => (a.low < b.low ? -1 : a.low > b.low ? 1 : 0));
        indexedCache.set(parentAbs, sortedIndexed);
      }
      for (const sib of indexedPrefixNeighbors(sortedIndexed, name)) {
        const match = copyOfNote(sib, sibs);
        if (match?.matchedSibling === name) return false;
      }
      newFiles.push({ path: rel, absPath: abs, mtimeMs, size: st.size });
    }
    toParse.push({ path: rel, absPath: abs, mtimeMs, size: st.size, prev: prev || null });
  }

  if (toParse.length === 0) return true;

  if (isMainThread && newFiles.length > 0) {
    const ok = await enqueueArchiveOp(archiveDir, async () => {
      if (dbCache.get(key) !== entry || entry.db !== db) return false;
      await lookForYours(archiveDir, root, newFiles);
      return true;
    });
    if (!ok) return false;
  }

  const parsed = await parseAll(toParse, Math.min(4, toParse.length), archiveDir);
  if (parsed.length !== toParse.length) return false;

  const prevByPath = new Map(toParse.map((f) => [f.path, f.prev]));
  const gen = getArchiveWriteGen(archiveDir);
  return enqueueArchiveOp(archiveDir, async () => {
    if (dbCache.get(key) !== entry || entry.db !== db) return false;
    const still = [];
    for (const rec of parsed) {
      const now = byPath.get(rec.path);
      const was = prevByPath.get(rec.path);
      if (now?.mtime_ms !== was?.mtime_ms || now?.size !== was?.size) continue;
      if (gen !== getArchiveWriteGen(archiveDir)) {
        const st = await fsp.lstat(safeResolve(root, rec.path)).catch(() => null);
        if (!st || !st.isFile() || Math.round(st.mtimeMs) !== rec.mtime_ms || st.size !== rec.size) return false;
      }
      still.push(rec);
    }
    if (still.length > 0) {
      takeIn(archiveDir, db, { recs: still, gone: [], every: false });
    }
    entry.lastSyncMs = Date.now();
    return true;
  });
}

/** Looks through all notes, or, given a few `files`, only when one of them is not in the index yet. */
function triggerWatcherSync(archiveDir, key, entry, files = null) {
  const latest = dbCache.get(key);
  if (!latest || latest !== entry) return;
  if (latest.bgSync) {
    latest.watchDirty = true;
    return;
  }
  latest.watchDirty = false;
  latest.bgSync = (async () => {
    if (files && latest.lastSyncMs) {
      if (await enqueueArchiveOp(archiveDir, () => isTakenIn(archiveDir, latest, files)).catch(() => false)) return null;
      if (await enqueueArchiveOp(archiveDir, () => syncWatchedFiles(archiveDir, latest, files), lookQueues).catch(() => false)) return null;
    }
    const began = Date.now();
    try {
      return await syncNoteIndex(archiveDir);
    } finally {
      latest.restUntil = Date.now() + Math.min((Date.now() - began) * 4, 5_000);
    }
  })()
    .catch(() => {})
    .finally(() => {
      entry.bgSync = null; // also when the index was closed meanwhile: somebody may be waiting for this
      if (dbCache.get(key) !== entry) return;
      if (entry.watchDirty) {
        entry.watchDirty = false;
        triggerWatcherSync(archiveDir, key, entry);
      }
    });
}

const MANY_FILES = 20;
const cameByTheDozen = (entry) => entry.pendingWatchUnknown || entry.pendingWatchFiles.size > MANY_FILES;

/**
 * What the watcher told of is looked at when no more has come for a moment. For many files all are looked through, with a
 * rest between while they go on coming.
 */
function lookSoon(archiveDir, key, entry) {
  if (entry.watchTimer) clearTimeout(entry.watchTimer);
  const soon = cameByTheDozen(entry) ? Math.max(120, entry.restUntil - Date.now()) : 120;
  entry.watchTimer = setTimeout(() => {
    const latest = dbCache.get(key);
    if (!latest || latest !== entry) return;
    latest.watchTimer = null;
    if (latest.bgSync) {
      latest.bgSync.finally(() => lookSoon(archiveDir, key, entry));
      return;
    }
    const files = cameByTheDozen(latest) ? null : [...latest.pendingWatchFiles];
    latest.pendingWatchFiles.clear();
    latest.pendingWatchUnknown = false;
    triggerWatcherSync(archiveDir, key, entry, files);
  }, soon);
  if (typeof entry.watchTimer.unref === 'function') entry.watchTimer.unref();
}

/** There are no notes yet, and no folder for them: the folder above is watched until somebody puts one there. */
function awaitNotesRoot(archiveDir, key, entry) {
  if (entry.awaited) return;
  const root = notesRootDir(archiveDir);
  let above = path.dirname(root);
  while (!fs.existsSync(above) && path.dirname(above) !== above && above !== key) above = path.dirname(above);
  const done = () => {
    try { entry.awaited?.close(); } catch {}
    entry.awaited = null;
  };
  const look = () => {
    if (dbCache.get(key) !== entry) return done();
    // Closer by a folder, or there.
    if (!fs.existsSync(root) && !(above !== path.dirname(root) && fs.existsSync(path.dirname(root)))) return;
    done();
    attachNotesWatcher(archiveDir, entry);
    if (entry.watcher) triggerWatcherSync(archiveDir, key, entry); // what came with it
  };
  try {
    const w = (entry.awaited = watchFolder(above, { persistent: false }, look));
    w.unref?.();
    w.on('error', () => {
      done();
      // That folder went too: the next one above it is watched.
      setTimeout(() => {
        if (dbCache.get(key) !== entry) return;
        attachNotesWatcher(archiveDir, entry);
        if (entry.watcher) triggerWatcherSync(archiveDir, key, entry);
      }, 500).unref();
    });
    if (fs.existsSync(root)) look(); // it came while we began
  } catch {
    // Non-fatal: the next look at the notes finds them
  }
}

function attachNotesWatcher(archiveDir, entry) {
  if (!entry || entry.watcher || !isMainThread) return; // a worker reads once, and the app is told of what comes
  const root = notesRootDir(archiveDir);
  const key = path.resolve(archiveDir);
  if (!fs.existsSync(root)) return awaitNotesRoot(archiveDir, key, entry);
  try { entry.awaited?.close(); } catch {}
  entry.awaited = null;
  const onWatchEvent = (_eventType, filename) => {
    const cur = dbCache.get(key);
    if (!cur || cur !== entry) return;
    if (filename) {
      const normFile = String(filename).replace(/\\/g, '/').replace(/^\/+/, '');
      const base = path.posix.basename(normFile);
      if (base.startsWith('.') || base.endsWith('.tmp')) return;
      cur.pendingWatchFiles.add(normFile);
    } else {
      cur.pendingWatchUnknown = true;
    }
    lookSoon(archiveDir, key, cur);
  };

  try {
    let watcher;
    try {
      watcher = watchTree(root, onWatchEvent, { skip: (rel) => path.basename(rel).startsWith('.') });
    } catch (err) {
      if (err && (err.code === 'ERR_FEATURE_UNAVAILABLE_ON_PLATFORM' || err.code === 'ENOSYS')) {
        watcher = watchFolder(root, { recursive: false, persistent: false }, onWatchEvent);
      } else {
        throw err;
      }
    }
    if (typeof watcher.unref === 'function') watcher.unref();
    watcher.on('error', () => {
      try { watcher.close(); } catch {}
      if (entry.watcher === watcher) entry.watcher = null;
      const latest = dbCache.get(key);
      if (!latest || latest !== entry) return;
      triggerWatcherSync(archiveDir, key, entry);
      if (!entry.watchRestartTimer) {
        entry.watchRestartTimer = setTimeout(() => {
          entry.watchRestartTimer = null;
          const cur = dbCache.get(key);
          if (!cur || cur !== entry) return;
          attachNotesWatcher(archiveDir, entry);
          // Nobody was watching since the error: scan once more for files written in that gap.
          triggerWatcherSync(archiveDir, key, entry);
        }, 500);
        if (typeof entry.watchRestartTimer.unref === 'function') {
          entry.watchRestartTimer.unref();
        }
      }
    });
    entry.watcher = watcher;
  } catch {
    // Non-fatal on platforms without fs.watch support
  }
}

export function closeNoteIndex(archiveDir) {
  const stopped = stopReader(archiveDir);
  const key = path.resolve(archiveDir);
  const cached = dbCache.get(key);
  if (!cached) return stopped;
  if (cached.watchTimer) clearTimeout(cached.watchTimer);
  if (cached.watchRestartTimer) clearTimeout(cached.watchRestartTimer);
  try {
    cached.watcher?.close();
    cached.awaited?.close();
  } catch {}
  for (const { worker } of cached.apart) worker.terminate();
  try {
    cached.db.close();
  } catch {}
  dbCache.delete(key);
  return stopped;
}

export async function flushAndCloseNoteIndex(archiveDir) {
  const key = path.resolve(archiveDir);
  for (let round = 0; round < 3; round++) {
    const cached = dbCache.get(key);
    const pendingBg = cached?.bgSync;
    const pendingQueue = archiveQueues.get(key);
    if (!pendingBg && !pendingQueue) break;
    if (pendingBg) await pendingBg.catch(() => {});
    if (pendingQueue) await pendingQueue.catch(() => {});
  }
  await closeNoteIndex(archiveDir);
}

export function closeAllNoteIndexes() {
  for (const key of [...dbCache.keys()]) closeNoteIndex(key);
}

process.once('beforeExit', closeAllNoteIndexes);

/** Canonical paths of notes already indexed as notes of their own in `.alexandria/notes.db`. */
export function knownIndexedNotePaths(archiveDir) {
  const out = new Set();
  if (!archiveDir) return out;
  const key = path.resolve(archiveDir);
  const cached = dbCache.get(key);
  if (cached && fs.existsSync(cached.dbPath)) {
    try {
      for (const r of cached.db.prepare('SELECT path FROM files').all()) {
        if (typeof r?.path === 'string' && r.path) out.add(canonicalPathKey(r.path));
      }
      return out;
    } catch {}
  }
  const dbPath = noteIndexDbPath(archiveDir);
  if (!fs.existsSync(dbPath)) return out;
  let db = null;
  try {
    db = new DatabaseSync(dbPath, { readOnly: true });
    db.exec('PRAGMA busy_timeout = 100');
    for (const r of db.prepare('SELECT path FROM files').all()) {
      if (typeof r?.path === 'string' && r.path) out.add(canonicalPathKey(r.path));
    }
  } catch {
    // Disposable index absent or busy: return empty set.
  } finally {
    try { db?.close(); } catch {}
  }
  return out;
}

/**
 * Walk `<archive>/memory/notes/` collecting all files and folders (POSIX paths).
 * Skips dot-files/tmp artifacts and symlinks escaping the notes root.
 */
export async function walkNotesRoot(archiveDir, { seenNotes = null } = {}) {
  const root = notesRootDir(archiveDir);
  const peers = await knownComputerNames(archiveDir);
  const knownSeen = seenNotes || knownIndexedNotePaths(archiveDir);
  const rawFiles = [];
  const folders = new Set();

  async function walk(absDir, relPrefix) {
    let entries;
    try {
      entries = await fsp.readdir(absDir, { withFileTypes: true });
    } catch (err) {
      if (err && err.code === 'ENOENT') return;
      throw err;
    }

    const siblingFileNames = entries.filter((e) => e.isFile()).map((e) => e.name);
    const siblingLookup = buildSiblingLookup(siblingFileNames);
    const subdirs = [];
    for (const entry of entries) {
      const name = entry.name;
      if (name.startsWith('.')) continue;
      if (entry.isSymbolicLink()) continue; // Never follow symlinks inside archive notes
      const absChild = path.join(absDir, name);
      const relChild = relPrefix ? `${relPrefix}/${name}` : name;
      if (
        entry.isFile() &&
        (isSyncTempFile(name) ||
          detectCloudPlaceholder(name) ||
          (await copyOfNoteOnDisk(archiveDir, absDir, name, siblingLookup, { peers, seenNotes: knownSeen, relPrefix })) ||
          (await isWaitingIdenticalCopy(archiveDir, `memory/notes/${relChild}`, { siblingNames: siblingFileNames })))
      ) {
        continue;
      }

      if (entry.isDirectory()) {
        folders.add(relChild);
        subdirs.push({ absChild, relChild });
      } else if (entry.isFile()) {
        rawFiles.push({ path: relChild, absPath: absChild });
      }
    }

    if (subdirs.length > 0) {
      await mapConcurrent(subdirs, 16, ({ absChild, relChild }) => walk(absChild, relChild));
    }
  }

  await walk(root, '');
  const statted = await mapConcurrent(rawFiles, MAX_READ_CONCURRENCY, async (f) => {
    try {
      const st = await fsp.stat(f.absPath);
      return {
        path: f.path,
        absPath: f.absPath,
        mtimeMs: Math.round(st.mtimeMs),
        size: st.size,
      };
    } catch (err) {
      if (err && err.code === 'ENOENT') return null;
      throw err;
    }
  });
  return { files: statted.filter(Boolean), folders: [...folders].sort() };
}

function extractCanvasText(raw) {
  try {
    const data = JSON.parse(raw);
    const nodes = Array.isArray(data?.nodes) ? data.nodes : [];
    const parts = [];
    for (const n of nodes) {
      if (typeof n?.text === 'string' && n.text.trim()) parts.push(n.text.trim());
      else if (typeof n?.label === 'string' && n.label.trim()) parts.push(n.label.trim());
      else if (typeof n?.file === 'string' && n.file.trim()) parts.push(n.file.trim());
    }
    return {
      text: parts.join('\n'),
      nodeCount: nodes.length,
      edgeCount: Array.isArray(data?.edges) ? data.edges.length : 0,
      valid: true,
    };
  } catch {
    return { text: '', nodeCount: 0, edgeCount: 0, valid: false };
  }
}

async function parseFileForIndex(relPath, absPath, mtimeMs, size) {
  const folder = path.posix.dirname(relPath) === '.' ? '' : path.posix.dirname(relPath);
  const name = path.posix.basename(relPath);
  const ext = path.posix.extname(name).toLowerCase();
  const stem = ext ? name.slice(0, -ext.length) : name;
  const kind = classifyExtension(ext);

  const titleFromName = (stem || name).normalize('NFC');
  const baseRecord = {
    path: relPath,
    folder,
    name,
    stem,
    stem_lower: asKey(stem),
    name_lower: asKey(name),
    ext,
    kind,
    title: titleFromName,
    opening: '',
    mtime_ms: mtimeMs,
    size,
    words: 0,
    has_frontmatter: 0,
    aliases: [],
    tags: [],
    headings: [],
    blocks: [],
    tasks: [],
    links: [],
    features: {},
    frontmatter: {},
    ftsBody: '',
  };

  if (kind === 'markdown' && size <= MAX_INDEX_TEXT_BYTES) {
    const raw = await fsp.readFile(absPath, 'utf8');
    const isUntitledEmpty = /^Untitled(?: \d+)?$/i.test(stem) && raw.trim() === '';
    const names = { fallbackTitle: isUntitledEmpty ? '' : titleFromName, fileName: stem.normalize('NFC') };
    const parsed = parseMarkdown(raw, names);
    if (isDrawing(raw)) {
      // Of a drawing only its words are read; what it leads to and shows stands in the rest of it.
      const { title, words, headings, tasks, tags, features } = parseMarkdown(wordsOnly(raw), names);
      const said = sayings(raw).filter((s) => s !== title).map((s) => s.replace(/\s+/g, ' ')).join(' · ');
      const leads = parseMarkdown(wordsOnly(raw, { links: true }), names).links, // said in the words that stand there, and once
        alone = (l) => /^!?\[\[[^\]]*\]\]$/.test(l.sentence.trim());
      const links = leads.filter((l, i) => !alone(l) || !leads.some((x, k) => x.target === l.target && (!alone(x) || k < i)));
      Object.assign(parsed, { title, words, headings, tasks, tags, features, links, opening: said.length > 140 ? said.slice(0, 140) : said });
    }
    baseRecord.title = parsed.title;
    baseRecord.opening = parsed.opening || '';
    baseRecord.words = parsed.words;
    baseRecord.has_frontmatter = parsed.frontMatter.hasFrontMatter ? 1 : 0;
    baseRecord.aliases = parsed.aliases;
    baseRecord.tags = parsed.tags;
    baseRecord.headings = parsed.headings;
    baseRecord.blocks = parsed.blocks;
    baseRecord.tasks = parsed.tasks;
    baseRecord.links = parsed.links;
    baseRecord.features = parsed.features;
    baseRecord.frontmatter = parsed.frontMatter.data;
    baseRecord.ftsBody = drawnWords(raw).slice(0, MAX_FTS_TEXT_BYTES);
    return baseRecord;
  }

  if (kind === 'text' && size <= MAX_INDEX_TEXT_BYTES) {
    const raw = await fsp.readFile(absPath, 'utf8');
    const words = wordCount(raw);
    baseRecord.words = words;
    baseRecord.opening = extractOpening(raw, 0, 140);
    baseRecord.ftsBody = raw.length <= MAX_FTS_TEXT_BYTES ? raw : raw.slice(0, MAX_FTS_TEXT_BYTES);
    return baseRecord;
  }

  if (kind === 'canvas' && size <= MAX_INDEX_TEXT_BYTES) {
    const raw = await fsp.readFile(absPath, 'utf8');
    const info = extractCanvasText(raw);
    baseRecord.words = wordCount(info.text);
    baseRecord.features = { canvas: true, nodes: info.nodeCount, edges: info.edgeCount, valid: info.valid };
    baseRecord.ftsBody = info.text.slice(0, MAX_FTS_TEXT_BYTES);
    return baseRecord;
  }

  if (kind === 'table' && size <= 512 * 1024) {
    const raw = await fsp.readFile(absPath, 'utf8');
    baseRecord.words = wordCount(raw);
    baseRecord.ftsBody = raw.slice(0, 256 * 1024);
    return baseRecord;
  }

  return baseRecord;
}

/**
 * Build in-memory lookup maps from the `files` table for O(1) Obsidian link resolution.
 */
const LOOKUP_ROWS = 'SELECT path, folder, name, name_lower, stem_lower, ext, kind, aliases_json, headings_json, blocks_json FROM files';

export function buildLookupFromDb(db) {
  return lookupOf(db.prepare(LOOKUP_ROWS).all(), db);
}

/** What a link can lead to. A row is one of the index, or a file as parseFileForIndex() reads it. */
function lookupOf(rows, db, maps = {}) {
  const {
    byPath = new Map(), byPathLower = new Map(), byPathNoExtLower = new Map(),
    byStemLower = new Map(), byNameLower = new Map(), byAliasLower = new Map(),
  } = maps;

  for (const r of rows) {
    const info = {
      path: r.path,
      folder: r.folder,
      name: r.name,
      ext: r.ext,
      kind: r.kind,
      headings: r.headings || null,
      blocks: r.blocks || null,
      _headingsJson: r.headings_json,
      _blocksJson: r.blocks_json,
    };
    byPath.set(r.path, info);
    byPathLower.set(asKey(r.path), r.path);

    if (r.kind === 'markdown') {
      const noExt = r.ext ? r.path.slice(0, -r.ext.length) : r.path;
      if (r.ext === '.md' || !byPathNoExtLower.has(asKey(noExt))) byPathNoExtLower.set(asKey(noExt), r.path); // Plan.md goes before Plan.markdown

      if (!byStemLower.has(r.stem_lower)) byStemLower.set(r.stem_lower, []);
      byStemLower.get(r.stem_lower).push(r.path);

      if (r.aliases?.length || (r.aliases_json && r.aliases_json !== '[]')) {
        try {
          const aliases = r.aliases || JSON.parse(r.aliases_json);
          for (const a of aliases) {
            const al = asKey(String(a).trim());
            if (!al) continue;
            if (!byAliasLower.has(al)) byAliasLower.set(al, []);
            byAliasLower.get(al).push(r.path);
          }
        } catch {}
      }
    }

    if (!byNameLower.has(r.name_lower)) byNameLower.set(r.name_lower, []);
    byNameLower.get(r.name_lower).push(r.path);
  }

  return {
    filed: filed(db),
    byPath,
    byPathLower,
    byPathNoExtLower,
    byStemLower,
    byNameLower,
    byAliasLower,
    getHeadings(relPath) {
      const info = byPath.get(relPath);
      if (!info) return [];
      if (!info.headings) {
        try { info.headings = JSON.parse(info._headingsJson || '[]'); } catch { info.headings = []; }
      }
      return info.headings;
    },
    getBlocks(relPath) {
      const info = byPath.get(relPath);
      if (!info) return [];
      if (!info.blocks) {
        try { info.blocks = JSON.parse(info._blocksJson || '[]'); } catch { info.blocks = []; }
      }
      return info.blocks;
    },
  };
}

/** One spelling for a name: a Mac may keep an é in two parts, and a link has it in one. */
export const asKey = (name) => name.normalize('NFC').toLowerCase();

function commonPrefixDepth(folderA, folderB) {
  if (!folderA && !folderB) return 1;
  const a = folderA ? folderA.split('/') : [];
  const b = folderB ? folderB.split('/') : [];
  let i = 0;
  while (i < a.length && i < b.length && asKey(a[i]) === asKey(b[i])) i++;
  return i;
}

const MD_END = /\.(?:md|markdown)$/i;
/** The file at exactly this path, with or without the ending of a note. */
const named = (lookup, rel) => (lookup.byPath.get(rel) || lookup.byPath.get(`${rel}.md`))?.path;
/** Where two names in one folder differ only in their capitals, a link means the one that is written like it. */
function inTheseLetters(paths, name, end) {
  if (paths.length < 2) return paths;
  const { dirname, basename } = path.posix;
  const want = name.normalize('NFC');
  const own = paths.filter((p) => basename(p).replace(end, '').normalize('NFC') === want);
  return paths.filter((p) => own.includes(p) || !own.some((o) => asKey(dirname(o)) === asKey(dirname(p))));
}

function disambiguateCandidates(candidates, sourcePath) {
  if (!candidates || candidates.length === 0) return { path: null, ambiguous: false, candidates: [] };
  if (candidates.length === 1) return { path: candidates[0], ambiguous: false, candidates };

  const srcFolder = path.posix.dirname(sourcePath) === '.' ? '' : path.posix.dirname(sourcePath);

  // 1. Exact same folder wins
  const sameFolder = candidates.filter((c) => {
    const f = path.posix.dirname(c) === '.' ? '' : path.posix.dirname(c);
    return asKey(f) === asKey(srcFolder);
  });
  if (sameFolder.length === 1) {
    return { path: sameFolder[0], ambiguous: false, candidates };
  }

  // 2. Deepest common ancestor prefix
  let bestDepth = -1;
  let best = [];
  for (const c of candidates) {
    const f = path.posix.dirname(c) === '.' ? '' : path.posix.dirname(c);
    const d = commonPrefixDepth(srcFolder, f);
    if (d > bestDepth) {
      bestDepth = d;
      best = [c];
    } else if (d === bestDepth) {
      best.push(c);
    }
  }
  if (best.length === 1) {
    return { path: best[0], ambiguous: false, candidates };
  }

  return { path: null, ambiguous: true, candidates: [...candidates].sort() };
}

function verifySubpath(lookup, resolvedPath, heading, blockId) {
  const info = lookup.byPath.get(resolvedPath);
  if (!info || info.kind !== 'markdown') return { ok: true, status: 'resolved' };

  if (blockId) {
    const blocks = lookup.getBlocks(resolvedPath);
    if (!blocks.some((b) => b.id === blockId)) {
      return { ok: false, status: 'missing-block' };
    }
    return { ok: true, status: 'resolved' };
  }

  if (heading) {
    const headings = lookup.getHeadings(resolvedPath);
    // Support nested `H1#H2` heading paths by matching either full or leaf segment
    const parts = heading.split('#').map((s) => s.trim()).filter(Boolean);
    const leaf = parts[parts.length - 1] || heading;
    const normTarget = normalizeHeading(leaf);
    const slugTarget = slugifyHeading(leaf);
    const found = headings.some(
      (h) => h.norm === normTarget || h.slug === slugTarget
    );
    if (!found) {
      return { ok: false, status: 'missing-heading' };
    }
  }

  return { ok: true, status: 'resolved' };
}

/**
 * Resolve a raw Obsidian wiki-link or local Markdown link target against the lookup table.
 */
/** Where a link leads. A name as it is written goes first, then the nearest one that every computer takes, as notes from Obsidian are called here. */
export function resolveLinkTarget(lookup, link, sourcePath) {
  const now = !link.external && filedTarget(lookup, link.target, sourcePath);
  if (now) return { resolvedPath: now, status: verifySubpath(lookup, now, link.heading, link.blockId).status, matchedBy: 'path', candidates: [now] };
  const found = namedOrWhole(lookup, link, sourcePath);
  if (found.status !== 'unresolved' || !link.target) return found;
  // [[What is time?]]: there is no file of that name, and the note is called What is time.
  const raw = link.target.replace(/\\/g, '/').trim(), whole = link.heading ? `${raw}#${link.heading}` : raw;
  return safePath(raw) === raw && safePath(whole) === whole ? found : namedOrWhole(lookup, link, sourcePath, safePath);
}

/** `as`: how the name is spelled. */
function namedOrWhole(lookup, link, sourcePath, as = (name) => name) {
  const found = leadsTo(lookup, { ...link, target: link.target && as(link.target.replace(/\\/g, '/').trim()) }, sourcePath);
  if (found.status !== 'unresolved' || !link.target || !link.heading) return found;
  // There is no such note. A note may have a `#` in its name: then what looks like a heading is the rest of it.
  // The spaces beside the `#` are not in the link any more.
  for (const sign of ['#', ' #', '# ', ' # ']) {
    const whole = leadsTo(lookup, { target: as(link.target.replace(/\\/g, '/') + sign + link.heading) }, sourcePath);
    if (whole.resolvedPath) return { ...whole, matchedBy: 'whole' };
  }
  return found;
}

function leadsTo(lookup, { target, heading = null, blockId = null, external = false }, sourcePath) {
  if (external) {
    return { resolvedPath: null, status: 'external', matchedBy: null, candidates: [] };
  }

  const clean = String(target || '').replace(/\\/g, '/').trim();

  // 1. Self-link `[[#Heading]]` or `[[#^block-id]]`
  if (!clean) {
    if (heading || blockId) {
      const check = verifySubpath(lookup, sourcePath, heading, blockId);
      return { resolvedPath: sourcePath, status: check.status, matchedBy: 'self', candidates: [sourcePath] };
    }
    return { resolvedPath: null, status: 'unresolved', matchedBy: null, candidates: [] };
  }

  const srcFolder = path.posix.dirname(sourcePath) === '.' ? '' : path.posix.dirname(sourcePath);

  // 2. Explicit relative path (`./...` or `../...`)
  if (clean.startsWith('./') || clean.startsWith('../')) {
    const joined = path.posix.normalize(srcFolder ? `${srcFolder}/${clean}` : clean);
    if (!joined.startsWith('..')) {
      const exact = named(lookup, joined)
        || lookup.byPathLower.get(asKey(joined))
        || lookup.byPathNoExtLower.get(asKey(joined));
      if (exact) {
        const check = verifySubpath(lookup, exact, heading, blockId);
        return { resolvedPath: exact, status: check.status, matchedBy: 'relative', candidates: [exact] };
      }
    }
    return { resolvedPath: null, status: 'unresolved', matchedBy: null, candidates: [] };
  }

  const noLead = clean.replace(/^\/+/, '');
  const lower = asKey(noLead);

  // 3. Exact or case-insensitive path from notes root
  const directPath =
    named(lookup, noLead) ||
    lookup.byPathLower.get(lower) ||
    lookup.byPathNoExtLower.get(lower);
  if (directPath) {
    const check = verifySubpath(lookup, directPath, heading, blockId);
    return { resolvedPath: directPath, status: check.status, matchedBy: 'path', candidates: [directPath] };
  }

  // 4. Relative to source note's folder (for Markdown links like `[x](sub/Note.md)` without `./`)
  if (srcFolder) {
    const relJoined = `${srcFolder}/${noLead}`;
    const relLower = asKey(relJoined);
    const relPath =
      named(lookup, relJoined) ||
      lookup.byPathLower.get(relLower) ||
      lookup.byPathNoExtLower.get(relLower);
    if (relPath) {
      const check = verifySubpath(lookup, relPath, heading, blockId);
      return { resolvedPath: relPath, status: check.status, matchedBy: 'relative', candidates: [relPath] };
    }
  }

  // 5. Shortest-path / basename match (only when target has no `/`)
  if (!noLead.includes('/')) {
    const extMatch = /\.(?:md|markdown)$/i.exec(lower);
    const stemKey = extMatch ? lower.slice(0, -extMatch[0].length) : lower;

    // Try exact filename first (covers attachments like `photo.png`, `doc.pdf`, `board.canvas`, and `Note.md`)
    const byName = lookup.byNameLower.get(lower);
    if (byName && byName.length > 0) {
      const pick = disambiguateCandidates(inTheseLetters(byName, noLead, /$/), sourcePath);
      if (pick.ambiguous) {
        return { resolvedPath: null, status: 'ambiguous', matchedBy: 'name', candidates: pick.candidates };
      }
      const check = verifySubpath(lookup, pick.path, heading, blockId);
      return { resolvedPath: pick.path, status: check.status, matchedBy: 'name', candidates: [pick.path] };
    }

    // Try Markdown note stem
    const byStem = lookup.byStemLower.get(stemKey);
    if (byStem && byStem.length > 0) {
      const pick = disambiguateCandidates(inTheseLetters(byStem, noLead.replace(MD_END, ''), MD_END), sourcePath);
      if (pick.ambiguous) {
        return { resolvedPath: null, status: 'ambiguous', matchedBy: 'stem', candidates: pick.candidates };
      }
      const check = verifySubpath(lookup, pick.path, heading, blockId);
      return { resolvedPath: pick.path, status: check.status, matchedBy: 'stem', candidates: [pick.path] };
    }

    // 6. Front-matter alias match
    const byAlias = lookup.byAliasLower.get(lower);
    if (byAlias && byAlias.length > 0) {
      const pick = disambiguateCandidates(byAlias, sourcePath);
      if (pick.ambiguous) {
        return { resolvedPath: null, status: 'ambiguous', matchedBy: 'alias', candidates: pick.candidates };
      }
      const check = verifySubpath(lookup, pick.path, heading, blockId);
      return { resolvedPath: pick.path, status: check.status, matchedBy: 'alias', candidates: [pick.path] };
    }
  }

  return { resolvedPath: null, status: 'unresolved', matchedBy: null, candidates: [] };
}

export function extractTargetLeafLower(targetRaw) {
  const clean = String(targetRaw || '').replace(/\\/g, '/').trim();
  if (!clean) return '';
  const lastSlash = clean.lastIndexOf('/');
  const leaf = asKey(safePath(lastSlash === -1 ? clean : clean.slice(lastSlash + 1)));
  return leaf.replace(/\.(?:md|markdown)$/i, '');
}

function collectLeafKeysForRow(row, targetSet) {
  if (!row) return;
  if (row.stem_lower) {
    targetSet.add(row.stem_lower);
    targetSet.add(extractTargetLeafLower(row.stem_lower)); // as it is kept of a link to it
    if (row.stem_lower.includes('#')) targetSet.add(extractTargetLeafLower(row.stem_lower.split('#')[0])); // [[Week #1]] is kept as a link to Week
  }
  if (row.name_lower) {
    targetSet.add(row.name_lower);
    const stripped = row.name_lower.replace(/\.(?:md|markdown)$/i, '');
    if (stripped) targetSet.add(stripped);
  }
  const aliases = Array.isArray(row.aliases)
    ? row.aliases
    : (() => {
        if (!row.aliases_json || row.aliases_json === '[]') return [];
        try { return JSON.parse(row.aliases_json); } catch { return []; }
      })();
  for (const a of aliases) {
    const al = asKey(String(a || '').trim());
    if (!al) continue;
    targetSet.add(al);
    const leaf = extractTargetLeafLower(al);
    if (leaf) targetSet.add(leaf);
  }
}

function recordAncestorsInDb(stmts, folderPath) {
  if (!folderPath) return;
  const parts = folderPath.split('/');
  for (let i = 1; i <= parts.length; i++) {
    stmts.upsertFolder.run(parts.slice(0, i).join('/'));
  }
}

/** leads: where a link of it leads, when that is known already. */
function writeFileRecordToDb(db, stmts, rec, leads = null) {
  recordAncestorsInDb(stmts, rec.folder);

  stmts.upsertFile.run(
    rec.path,
    rec.folder,
    rec.name,
    rec.stem,
    rec.stem_lower,
    rec.name_lower,
    rec.ext,
    rec.kind,
    rec.title,
    rec.opening || '',
    rec.mtime_ms,
    rec.size,
    rec.words,
    rec.has_frontmatter,
    JSON.stringify(rec.aliases),
    JSON.stringify(rec.tags),
    JSON.stringify(rec.headings),
    JSON.stringify(rec.blocks),
    JSON.stringify(rec.tasks),
    JSON.stringify(rec.features),
    JSON.stringify(rec.frontmatter)
  );

  stmts.deleteLinksForSource.run(rec.path);
  for (const link of rec.links) {
    const to = leads?.(link);
    stmts.insertLink.run(
      rec.path,
      link.raw,
      link.target,
      link.external ? '' : extractTargetLeafLower(link.target),
      link.subpath,
      link.heading,
      link.blockId,
      link.alias,
      link.kind,
      link.line,
      link.snippet,
      link.sentence || link.snippet || '',
      typeof link.sentenceStart === 'number' ? link.sentenceStart : 0,
      typeof link.sentenceEnd === 'number' ? link.sentenceEnd : 0,
      to?.resolvedPath ?? null,
      to?.matchedBy ?? null,
      to?.status ?? (link.external ? 'external' : 'unresolved')
    );
  }

  stmts.deleteTagsForSource.run(rec.path);
  for (const tag of rec.tags) {
    stmts.insertTag.run(asKey(tag), tag, rec.path);
  }

  stmts.deleteTasksForSource.run(rec.path);
  for (const task of rec.tasks) {
    stmts.insertTask.run(rec.path, task.line, task.status, task.done ? 1 : 0, task.text);
  }

  const mapped = stmts.getFtsRowid.get(rec.path);
  if (mapped) {
    stmts.deleteFtsByRowid.run(mapped.fts_rowid);
    stmts.deleteFtsMap.run(rec.path);
  }
  if (rec.ftsBody || rec.title) {
    // The words as they are stand beside those that are searched, only where the two differ.
    const body = withJoined(bare(rec.ftsBody));
    const res = stmts.insertFts.run(rec.path, withJoined(bare(rec.title)), bare(rec.tags.join(' ')), body, body === rec.ftsBody ? null : rec.ftsBody);
    stmts.upsertFtsMap.run(rec.path, Number(res.lastInsertRowid));
  }
}

function prepareStatements(db) {
  return {
    upsertFolder: db.prepare('INSERT OR IGNORE INTO folders (path) VALUES (?)'),
    clearFolders: db.prepare('DELETE FROM folders'),
    upsertFile: db.prepare(`
      INSERT OR REPLACE INTO files (
        path, folder, name, stem, stem_lower, name_lower, ext, kind, title, opening,
        mtime_ms, size, words, has_frontmatter,
        aliases_json, tags_json, headings_json, blocks_json, tasks_json, features_json, frontmatter_json
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `),
    deleteFile: db.prepare('DELETE FROM files WHERE path = ?'),
    deleteLinksForSource: db.prepare('DELETE FROM links WHERE source_path = ?'),
    insertLink: db.prepare(`
      INSERT INTO links (
        source_path, raw_target, target_path_raw, target_leaf_lower, subpath, heading, block_id,
        alias, kind, line, snippet, sentence, link_start, link_end, resolved_path, matched_by, status
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `),
    updateLinkResolution: db.prepare(
      'UPDATE links SET resolved_path = ?, matched_by = ?, status = ? WHERE id = ?'
    ),
    deleteTagsForSource: db.prepare('DELETE FROM tags WHERE source_path = ?'),
    insertTag: db.prepare('INSERT INTO tags (tag_lower, tag, source_path) VALUES (?, ?, ?)'),
    deleteTasksForSource: db.prepare('DELETE FROM tasks WHERE source_path = ?'),
    insertTask: db.prepare('INSERT INTO tasks (source_path, line, status, done, text) VALUES (?, ?, ?, ?, ?)'),
    getFtsRowid: db.prepare('SELECT fts_rowid FROM fts_map WHERE path = ?'),
    upsertFtsMap: db.prepare('INSERT OR REPLACE INTO fts_map (path, fts_rowid) VALUES (?, ?)'),
    deleteFtsMap: db.prepare('DELETE FROM fts_map WHERE path = ?'),
    deleteFtsByRowid: db.prepare('DELETE FROM notes_fts WHERE rowid = ?'),
    insertFts: db.prepare('INSERT INTO notes_fts (path, title, tags, body, said) VALUES (?, ?, ?, ?, ?)'),
  };
}

/** What the app writes while a worker reads: the worker does not know of it, and the links it touches are looked at again after that. */
function meanwhile(archiveDir, what) {
  for (const x of dbCache.get(path.resolve(archiveDir))?.apart || []) x.meanwhile.push(what);
}

function resolveLinksInDb(archiveDir, db, stmts, onlySources = null, lookup = getCachedLookup(archiveDir, db)) {
  meanwhile(archiveDir, onlySources ? { sourcePaths: onlySources } : { all: true });
  const linkRows = onlySources
    ? onlySources.flatMap((src) =>
        db.prepare(
          'SELECT id, source_path, target_path_raw, heading, block_id, resolved_path, matched_by, status FROM links WHERE source_path = ?'
        ).all(src)
      )
    : db.prepare(
        'SELECT id, source_path, target_path_raw, heading, block_id, resolved_path, matched_by, status FROM links'
      ).all();

  for (const row of linkRows) {
    if (row.status === 'external') continue;
    const res = resolveLinkTarget(
      lookup,
      { target: row.target_path_raw, heading: row.heading, blockId: row.block_id, external: false },
      row.source_path
    );
    if (res.resolvedPath !== row.resolved_path || res.matchedBy !== row.matched_by || res.status !== row.status) {
      stmts.updateLinkResolution.run(res.resolvedPath, res.matchedBy, res.status, row.id);
    }
  }
}

/**
 * Re-resolve ONLY the exact subset of links that could possibly be affected by
 * creating, modifying, renaming, or deleting a small set of notes.
 */
function resolveLinksForAffected(archiveDir, db, stmts, { sourcePaths = [], resolvedPaths = [], leafKeys = [] } = {}) {
  meanwhile(archiveDir, { sourcePaths, resolvedPaths, leafKeys });
  const lookup = getCachedLookup(archiveDir, db);
  const seen = new Map();
  const addRows = (rows) => {
    for (const r of rows) {
      if (r.status !== 'external' && !seen.has(r.id)) seen.set(r.id, r);
    }
  };

  if (sourcePaths.length > 0) {
    const stmt = db.prepare(
      'SELECT id, source_path, target_path_raw, heading, block_id, resolved_path, matched_by, status FROM links WHERE source_path = ?'
    );
    for (const s of sourcePaths) addRows(stmt.all(s));
  }
  if (resolvedPaths.length > 0) {
    const stmt = db.prepare(
      'SELECT id, source_path, target_path_raw, heading, block_id, resolved_path, matched_by, status FROM links WHERE resolved_path = ?'
    );
    for (const rp of resolvedPaths) addRows(stmt.all(rp));
  }
  if (leafKeys.length > 0) {
    const stmt = db.prepare(
      'SELECT id, source_path, target_path_raw, heading, block_id, resolved_path, matched_by, status FROM links WHERE target_leaf_lower = ?'
    );
    for (const k of leafKeys) {
      if (k) addRows(stmt.all(k));
    }
  }

  for (const row of seen.values()) {
    const res = resolveLinkTarget(
      lookup,
      { target: row.target_path_raw, heading: row.heading, blockId: row.block_id, external: false },
      row.source_path
    );
    if (res.resolvedPath !== row.resolved_path || res.matchedBy !== row.matched_by || res.status !== row.status) {
      stmts.updateLinkResolution.run(res.resolvedPath, res.matchedBy, res.status, row.id);
    }
  }
}

/** Writes one after the other in short stretches, each when it is its `turn`: what you save comes in between. */
async function inSlices(db, items, turn, write) {
  for (let i = 0; i < items.length; )
    await turn(() => {
    const until = performance.now() + SLICE_MS;
    db.exec('BEGIN IMMEDIATE');
    try {
      do write(items[i++]);
      while (i < items.length && performance.now() < until);
      db.exec('COMMIT');
    } catch (err) {
      try { db.exec('ROLLBACK'); } catch {}
      throw err;
    }
    });
}

function deleteFileFromDb(stmts, relPath) {
  stmts.deleteFile.run(relPath);
  stmts.deleteLinksForSource.run(relPath);
  stmts.deleteTagsForSource.run(relPath);
  stmts.deleteTasksForSource.run(relPath);
  const mapped = stmts.getFtsRowid.get(relPath);
  if (mapped) {
    stmts.deleteFtsByRowid.run(mapped.fts_rowid);
    stmts.deleteFtsMap.run(relPath);
  }
}

/**
 * In the worker (read-many.mjs): everything that is new or changed is read, and written in short stretches. `turn` gives
 * each of them its place in the line of the writes. What each link leads to is worked out from all files before the first is
 * written, so that every file stands there with its links right. Then the files that were here before are asked whether
 * theirs lead elsewhere now. `links_due` stands in the index until the app has taken it up: if this is cut short, the next
 * reading does it all again.
 */
export async function readMany(archiveDir, turn) {
  const db = await openNoteIndex(archiveDir);
  const { existing, folders, foldersCame, foldersWent, toParse, toDelete } = await compare(archiveDir, db);
  const parsed = await parseAll(toParse, MAX_READ_CONCURRENCY, archiveDir);
  const stmts = prepareStatements(db);
  const replaced = new Set([...toDelete, ...parsed.map((rec) => rec.path)]);
  const staying = db.prepare(LOOKUP_ROWS).all().filter((row) => !replaced.has(row.path));
  const lookup = lookupOf([...staying, ...parsed], db);

  const root = notesRootDir(archiveDir);
  const onDisk = (rel, known) => {
  try {
      const at = safeResolve(root, rel);
      const st = fs.lstatSync(at);
      return known || isCalled(fs.realpathSync.native(at), rel) ? st : null;
    } catch {
      return null;
  }
  };
  const rowOf = db.prepare('SELECT mtime_ms, size FROM files WHERE path = ?');
  const left = { resolvedPaths: [], leafKeys: new Set() };
  /** What was written, moved or removed since it was read stays as it is in the index, and what leads to it is asked again. */
  const isStill = (rel, rec) => {
    const now = rowOf.get(rel);
    const was = existing.get(rel);
    if (now?.mtime_ms === was?.mtimeMs && now?.size === was?.size) {
      const st = onDisk(rel, rec);
      if (rec ? st && Math.round(st.mtimeMs) === rec.mtime_ms && st.size === rec.size : !st) return true;
    }
    left.resolvedPaths.push(rel);
    if (rec) collectLeafKeysForRow(rec, left.leafKeys);
    return false;
  };
  let addedOrUpdated = 0;
  let deleted = 0;
  await inSlices(db, [folders], turn, () => {
    db.prepare("INSERT OR REPLACE INTO meta (key, value) VALUES ('links_due', '1')").run();
    for (const p of foldersWent) if (!onDisk(p)?.isDirectory()) db.prepare('DELETE FROM folders WHERE path = ?').run(p);
    for (const p of foldersCame) if (onDisk(p)?.isDirectory()) stmts.upsertFolder.run(p);
  });
  await inSlices(db, toDelete, turn, (p) => {
    if (!isStill(p)) return;
    deleteFileFromDb(stmts, p);
    deleted++;
  });
  await inSlices(db, parsed, turn, (rec) => {
    if (!isStill(rec.path, rec)) return;
    writeFileRecordToDb(db, stmts, rec, (link) =>
      resolveLinkTarget(lookup, { target: link.target, heading: link.heading, blockId: link.blockId, external: link.external }, rec.path));
    addedOrUpdated++;
  });
  await inSlices(db, staying, turn, (row) => resolveLinksInDb(archiveDir, db, stmts, [row.path], lookup));
  return { folders, addedOrUpdated, deleted, left: { resolvedPaths: left.resolvedPaths, leafKeys: [...left.leafKeys] } };
}

/** Has a worker read what is new, while the app goes on. Resolves to what it did, or to null when it could not. */
async function readApart(archiveDir, inLine, signal) {
  const { apart } = indexOf(archiveDir);
  const told = [];
  const did = await new Promise((resolve) => {
    let worker;
    try {
      worker = new Worker(new URL('./read-many.mjs', import.meta.url), { execArgv: ['--no-warnings'], workerData: archiveDir });
    } catch {
      return resolve(null);
    }
    const one = { worker, meanwhile: told };
    const stop = () => worker.terminate();
    signal?.addEventListener('abort', stop, { once: true });
    let result = null;
    let gone = false;
    let ends = () => {}; // of the stretch it writes just now
    apart.add(one);
    worker.on('message', (m) => {
      if (m === 'done') ends();
      else if (m !== 'turn') result = m;
      else
        inLine(() => new Promise((done) => {
          if (gone) return done();
          ends = done;
          worker.postMessage('go');
        }));
    });
      worker.on('error', (err) => console.error('The notes are read here, for the worker could not:', err.message));
      worker.on('exit', () => {
      signal?.removeEventListener('abort', stop);
      gone = true;
      apart.delete(one);
      for (const other of apart) other.meanwhile.push({ all: true }); // one that reads beside the line does not know what this one wrote in it
      ends();
      resolve(result);
      });
  });
  if (!did) return null;
  await inLine(async () => {
    const entry = indexOf(archiveDir), { db } = entry;
    const stmts = prepareStatements(db);
    const all = [...told, did.left];
    const each = (key) => [...new Set(all.flatMap((x) => x[key] || []))];
    // The next link or new note would otherwise rebuild a large map in one turn.
    // Nobody writes in this queue until the worker's results have been taken up.
    const next = db.prepare(LOOKUP_ROWS + ' WHERE path > ? ORDER BY path LIMIT 512');
    const lookup = lookupOf([], db);
    let after = '';
    for (;;) {
      const rows = next.all(after);
      lookupOf(rows, db, lookup);
      if (rows.length < 512) break;
      after = rows.at(-1).path;
      await new Promise(resolve => setImmediate(resolve));
    }
    entry.lookup = lookup;
    entry.lookupVersion = db.prepare('PRAGMA data_version').get().data_version;
    db.exec('BEGIN IMMEDIATE');
    try {
      if (all.some((x) => x.all)) resolveLinksInDb(archiveDir, db, stmts);
      else resolveLinksForAffected(archiveDir, db, stmts, { sourcePaths: each('sourcePaths'), resolvedPaths: each('resolvedPaths'), leafKeys: each('leafKeys') });
      linksDone(db);
      db.exec('COMMIT');
    } catch (err) {
      try { db.exec('ROLLBACK'); } catch {}
      throw err;
    }
  });
  return did;
}

/** The index is whole. */
function linksDone(db) {
  db.exec("INSERT OR REPLACE INTO meta (key, value) VALUES ('full_sync_done', '1'); DELETE FROM meta WHERE key = 'links_due'");
}

async function mapConcurrent(items, limit, fn) {
  const results = new Array(items.length);
  let idx = 0;
  async function worker() {
    while (idx < items.length) {
      const cur = idx++;
      results[cur] = await fn(items[cur], cur);
    }
  }
  const workers = Array.from({ length: Math.min(limit, items.length) }, worker);
  await Promise.all(workers);
  return results;
}

/**
 * Incrementally sync `<archive>/.alexandria/notes.db` with `<archive>/memory/notes/`.
 * Only reads & parses files whose `(mtimeMs, size)` changed since the last sync.
 * The folder is looked through and read beside the writes, which wait only while a few files are taken in; a great many
 * files are read by a worker. Whatever was written meanwhile is left as it is in the index, so that a create or save is
 * never deleted or overwritten by a stale walk.
 */
export async function syncNoteIndex(archiveDir, { alreadyQueued = false, signal } = {}) {
  return alreadyQueued ? lookThrough(archiveDir, true) : enqueueArchiveOp(archiveDir, () => lookThrough(archiveDir, false, isMainThread, signal), lookQueues);
}

/** What the folder has and the index has not, and the other way round. */
async function compare(archiveDir, db) {
    const existing = new Map();
  for (const r of db.prepare('SELECT path, mtime_ms, size FROM files').all()) existing.set(r.path, { mtimeMs: r.mtime_ms, size: r.size });
  const foldersBefore = new Set(db.prepare('SELECT path FROM folders').all().map((r) => r.path));
  const seenNotes = new Set([...existing.keys()].map(canonicalPathKey));
  const { files, folders } = await walkNotesRoot(archiveDir, { seenNotes });
    const seenPaths = new Set();
    const toParse = [];
    for (const f of files) {
      seenPaths.add(f.path);
      const prev = existing.get(f.path);
    if (!prev || prev.mtimeMs !== f.mtimeMs || prev.size !== f.size) toParse.push(f);
      }
  const onDisk = new Set(folders);
  return {
    existing,
    files,
    folders,
    foldersCame: folders.filter((p) => !foldersBefore.has(p)),
    foldersWent: [...foldersBefore].filter((p) => !onDisk.has(p)),
    toParse,
    toDelete: [...existing.keys()].filter((p) => !seenPaths.has(p)),
    };
}

/** Reads these files, so many at a time. One that has just gone, or cannot be read now, is left out. */
async function parseAll(files, readers, archiveDir = null) {
  const parsed = await mapConcurrent(files, readers, async (f) => {
    try {
      const rec = await parseFileForIndex(f.path, f.absPath, f.mtimeMs, f.size);
      if (archiveDir) clearUnreadableFile(archiveDir, `memory/notes/${f.path}`);
      return rec;
    } catch (err) {
      if (isUnreadableFileError(err)) {
        if (archiveDir) noteUnreadableFile(archiveDir, `memory/notes/${f.path}`, err);
        return null;
      }
      if (err && ['ENOENT', 'ERR_FS_FILE_TOO_LARGE'].includes(err.code)) return null;
      throw err;
    }
  });
  return parsed.filter(Boolean);
}

/** Whether the file or folder found there has exactly this name: Windows and macOS find `Town` under `town` too. */
const isCalled = (real, rel) => real.split(path.sep).join('/').normalize('NFC').endsWith('/' + rel.normalize('NFC'));

/**
 * What other programs did to the files since the last look: a copy of your words is kept where one wrote over them, and a note
 * that one renamed is known by both names. In the line of the writes, so that no save is caught half done, and in the app
 * itself before a worker is sent out: what a worker notices stays with it. What the app moved, made or removed since the look
 * is in the index already, and nobody else did it.
 */
async function whatOthersDid(archiveDir, db, { existing, files, toParse, toDelete }) {
  await lookForYours(archiveDir, notesRootDir(archiveDir), toParse.filter((f) => !existing.has(f.path)));
  if (toDelete.length === 0) return;
  const inIndex = db.prepare('SELECT 1 FROM files WHERE path = ?');
  const byUs = new Set(toDelete.filter((p) => !inIndex.get(p)));
  const before = byUs.size ? new Map([...existing].filter(([p]) => !byUs.has(p))) : existing;
  noticeRenames(archiveDir, before, files.filter((f) => existing.has(f.path) || !inIndex.get(f.path)));
}

async function lookThrough(archiveDir, alreadyQueued, mayApart = isMainThread, signal) {
  signal?.throwIfAborted();
  const inLine = alreadyQueued ? async (act) => act() : (act) => enqueueArchiveOp(archiveDir, act);
  const db = await openNoteIndex(archiveDir);
  const gen = getArchiveWriteGen(archiveDir);
  const { existing, files, folders, foldersCame, foldersWent, toParse, toDelete } = await compare(archiveDir, db);
  if (isMainThread) {
    const same = await inLine(async () => indexOf(archiveDir).db === db && (await whatOthersDid(archiveDir, db, { existing, files, toParse, toDelete }), true));
    if (!same) return lookThrough(archiveDir, alreadyQueued, mayApart, signal); // another index was opened meanwhile
  }
  const linksDue = Boolean(db.prepare("SELECT 1 FROM meta WHERE key = 'links_due'").get());
  if (mayApart && (linksDue || toParse.length + toDelete.length > APART)) {
    signal?.throwIfAborted();
    const did = await readApart(archiveDir, inLine, signal);
    signal?.throwIfAborted();
    const entry = indexOf(archiveDir);
    if (!did || entry.db !== db) return lookThrough(archiveDir, alreadyQueued, Boolean(did), signal); // it could not, or another index was opened meanwhile
    entry.lastSyncMs = Date.now();
    attachNotesWatcher(archiveDir, entry);
    return { db, folders: did.folders, addedOrUpdated: did.addedOrUpdated, deleted: did.deleted };
    }

  // Beside what you do, a few at a time are read; nobody writes yet when the index is made.
  const parsed = await parseAll(toParse, alreadyQueued || existing.size === 0 ? MAX_READ_CONCURRENCY : 4, archiveDir);

  const root = notesRootDir(archiveDir);
  const rowOf = (path) => db.prepare('SELECT mtime_ms, size FROM files WHERE path = ?').get(path);
  const onDisk = async (rel, known) => {
    const at = safeResolve(root, rel);
    const st = await fsp.lstat(at).catch(() => null);
    return st && (known || isCalled(await fsp.realpath(at).catch(() => ''), rel)) ? st : null;
  };
  /** What the app wrote, moved or removed since the look is in the index already, and stays as it is there. */
  const isStill = async (rel, rec) => {
    const now = rowOf(rel);
    const was = existing.get(rel);
    if (now?.mtime_ms !== was?.mtimeMs || now?.size !== was?.size) return false;
    if (gen === getArchiveWriteGen(archiveDir)) return true;
    const st = await onDisk(rel, rec);
    return rec ? Boolean(st) && Math.round(st.mtimeMs) === rec.mtime_ms && st.size === rec.size : !st;
  };
  const all = existing.size === 0 ? parsed.length || 1 : TAKEN_AT_ONCE;
  const todo = [...toDelete.map((path) => ({ path })), ...parsed.map((rec) => ({ path: rec.path, rec }))];
  let addedOrUpdated = 0;
  let deleted = 0;
  for (let i = 0; i < todo.length; i += all) {
    const some = todo.slice(i, i + all);
    const taken = await inLine(async () => {
      if (indexOf(archiveDir).db !== db) return null;
      const still = await mapConcurrent(some, MAX_READ_CONCURRENCY, ({ path, rec }) => isStill(path, rec));
      const now = some.filter((_, k) => still[k]);
      takeIn(archiveDir, db, { recs: now.filter((x) => x.rec).map((x) => x.rec), gone: now.filter((x) => !x.rec).map((x) => x.path), every: existing.size === 0 });
      return now;
    });
    if (!taken) return lookThrough(archiveDir, alreadyQueued, mayApart, signal); // another index was opened meanwhile
    for (const x of taken) x.rec ? addedOrUpdated++ : deleted++;
    }

  const seen = new Set(folders);
  const done = await inLine(async () => {
    const entry = indexOf(archiveDir);
    if (entry.db !== db) return false;
    const isFolder = async (p) => gen === getArchiveWriteGen(archiveDir) ? seen.has(p) : Boolean((await onDisk(p))?.isDirectory());
    const came = [];
    const went = [];
    for (const p of foldersCame) if (await isFolder(p)) came.push(p);
    for (const p of foldersWent) if (!(await isFolder(p))) went.push(p);
    if (came.length || went.length || linksDue || !isFullSyncDone(db)) {
    const stmts = prepareStatements(db);
    db.exec('BEGIN IMMEDIATE');
    try {
        for (const p of went) db.prepare('DELETE FROM folders WHERE path = ?').run(p);
        for (const p of came) stmts.upsertFolder.run(p);
        if (linksDue) resolveLinksInDb(archiveDir, db, stmts);
        linksDone(db);
        db.exec('COMMIT');
      } catch (err) {
        try { db.exec('ROLLBACK'); } catch {}
        throw err;
      }
    }
    entry.lastSyncMs = Date.now();
    attachNotesWatcher(archiveDir, entry);
    return true;
      });
  return done ? { db, folders, addedOrUpdated, deleted } : lookThrough(archiveDir, alreadyQueued, mayApart, signal);
}

function indexOf(archiveDir) {
  const entry = dbCache.get(path.resolve(archiveDir));
  if (!entry) throw new Error('The index of the notes was closed.');
  return entry;
}

const TAKEN_AT_ONCE = 50; // so many files at a time, and what you write comes in between

/** Takes files that were read into the index, and those that are gone out of it. `every`: all links are looked at. */
function takeIn(archiveDir, db, { recs, gone, every }) {
  if (recs.length === 0 && gone.length === 0) return;
  const leafKeys = new Set();
  const prevMetaStmt = db.prepare('SELECT stem_lower, name_lower, ext, kind, aliases_json, headings_json, blocks_json FROM files WHERE path = ?');
  const prevRows = !every && gone.length === 0 && recs.length <= MANY_FILES ? new Map() : null;
  if (!every) {
    for (const p of gone) collectLeafKeysForRow(prevMetaStmt.get(p), leafKeys);
    for (const rec of recs) {
      const prev = prevMetaStmt.get(rec.path);
      if (prevRows) prevRows.set(rec.path, prev || null);
      collectLeafKeysForRow(prev, leafKeys);
      collectLeafKeysForRow(rec, leafKeys);
    }
  }
  const stmts = prepareStatements(db);
  db.exec('BEGIN IMMEDIATE');
  try {
    for (const p of gone) deleteFileFromDb(stmts, p);
    for (const rec of recs) writeFileRecordToDb(db, stmts, rec);
    if (prevRows) {
      for (const rec of recs) patchCachedLookup(archiveDir, prevRows.get(rec.path), rec);
    } else {
      invalidateCachedLookup(archiveDir);
    }
    if (every) resolveLinksInDb(archiveDir, db, stmts, null);
    else {
      const sources = recs.map((rec) => rec.path);
      resolveLinksForAffected(archiveDir, db, stmts, { sourcePaths: sources, resolvedPaths: [...gone, ...sources], leafKeys: [...leafKeys] });
    }
      db.exec('COMMIT');
    } catch (err) {
      invalidateCachedLookup(archiveDir);
      try { db.exec('ROLLBACK'); } catch {}
      throw err;
    }
}

export function isFullSyncDone(db) {
  const row = db.prepare('SELECT value FROM meta WHERE key = ?').get('full_sync_done');
  return row?.value === '1';
}

/**
 * Return the ready SQLite handle immediately when a warm cache already exists,
 * avoiding a full filesystem walk on every folder open or search keystroke.
 * On first open of an existing saved index after startup, triggers one coalesced
 * background sync so external edits are picked up without blocking the first screen.
 * The first answers wait for it, but not longer than PATIENCE_MS: with very many notes they are as of the last time, and
 * the pages are told once the rest is known.
 * `upToDate` waits for that sync, and for one that is due: for what must know every note, not only those of the last time.
 */
export async function ensureNoteIndexReady(archiveDir, { force = false, upToDate = false } = {}) {
  const db = await openNoteIndex(archiveDir);
  if (force || !isFullSyncDone(db)) {
    const res = await syncNoteIndex(archiveDir);
    return { db: res.db, folders: res.folders };
  }

  const key = path.resolve(archiveDir);
  const cached = dbCache.get(key);
  if (cached && cached.lastSyncMs === 0) {
    if (!cached.bgSync) triggerWatcherSync(archiveDir, key, cached);
    if (cached.bgSync) cached.firstLook ||= firstLook(archiveDir, cached.bgSync);
    if (!upToDate) await cached.firstLook;
  }
  if (upToDate && cached) {
    if (cached.watchTimer || cached.pendingWatchFiles.size || cached.pendingWatchUnknown) {
      // Files were written a moment ago: they are read now, and not when all has been quiet for a while.
      clearTimeout(cached.watchTimer);
      cached.watchTimer = null;
      cached.pendingWatchFiles.clear();
      cached.pendingWatchUnknown = false;
      triggerWatcherSync(archiveDir, key, cached);
    }
    while (cached.bgSync) await cached.bgSync;
  }

  const folders = db.prepare('SELECT path FROM folders ORDER BY path ASC').all().map((r) => r.path);
  return { db, folders };
}

/**
 * Before something that looks through all notes in the line of the writes: when many files are just coming, they are read
 * here first, beside the line, and little is left to read there.
 */
export async function settleNotes(archiveDir) {
  const key = path.resolve(archiveDir);
  await lookQueues.get(key);
  const entry = dbCache.get(key);
  if (!entry?.lastSyncMs || entry.bgSync || cameByTheDozen(entry)) await ensureNoteIndexReady(archiveDir, { upToDate: true }).catch(() => {});
}

const PATIENCE_MS = 400;
/** Resolves when what changed while nothing ran is known, or when that takes too long for somebody who waits. */
async function firstLook(archiveDir, sync) {
  let timer = null, late = false;
  const patience = new Promise((done) => { timer = setTimeout(() => { late = true; done(); }, PATIENCE_MS); });
  const known = sync.then(async (found) => {
    clearTimeout(timer);
    if (!late || !(found?.addedOrUpdated || found?.deleted)) return;
    const { broadcastArchiveChange } = await import('../events.mjs');
    broadcastArchiveChange(archiveDir, [{ kind: 'note-doc', action: 'updated', id: '' }]);
  }).catch(() => {});
  await Promise.race([known, patience]);
}

export async function recordIndexedFolder(archiveDir, folderPath) {
  if (!folderPath) return;
  const db = await openNoteIndex(archiveDir);
  const stmts = prepareStatements(db);
  db.exec('BEGIN IMMEDIATE');
  try {
    recordAncestorsInDb(stmts, folderPath);
    db.exec('COMMIT');
  } catch (err) {
    try { db.exec('ROLLBACK'); } catch {}
    throw err;
  }
}

/**
 * Incrementally index a single created or modified file without walking the entire folder tree.
 * Re-resolves incoming links automatically whenever aliases, headings, or block IDs changed,
 * or when the file is newly created.
 */
function removeFromLookupMap(map, key, relPath) {
  const arr = map.get(key);
  if (!arr) return;
  const next = arr.filter((p) => p !== relPath);
  if (next.length === 0) map.delete(key);
  else map.set(key, next);
}

function addToLookupMap(map, key, relPath) {
  let arr = map.get(key);
  if (!arr) {
    arr = [];
    map.set(key, arr);
  }
  if (!arr.includes(relPath)) arr.push(relPath);
}

/**
 * Incrementally update the in-memory lookup cache for a single created/updated file
 * in O(1) instead of reloading 10,000+ rows from SQLite.
 */
function patchCachedLookup(archiveDir, prevRow, rec) {
  const entry = dbCache.get(path.resolve(archiveDir));
  if (!entry || !entry.lookup) return;
  const lookup = entry.lookup;

  if (prevRow) {
    const oldPath = rec.path;
    lookup.byPath.delete(oldPath);
    lookup.byPathLower.delete(asKey(oldPath));
    if (prevRow.kind === 'markdown') {
      const oldNoExt = prevRow.ext ? oldPath.slice(0, -prevRow.ext.length) : oldPath;
      lookup.byPathNoExtLower.delete(asKey(oldNoExt));
      removeFromLookupMap(lookup.byStemLower, prevRow.stem_lower, oldPath);
      if (prevRow.aliases_json && prevRow.aliases_json !== '[]') {
        try {
          for (const a of JSON.parse(prevRow.aliases_json)) {
            const al = asKey(String(a || '').trim());
            if (al) removeFromLookupMap(lookup.byAliasLower, al, oldPath);
          }
        } catch {}
      }
    }
    removeFromLookupMap(lookup.byNameLower, prevRow.name_lower, oldPath);
  }

  const info = {
    path: rec.path,
    folder: rec.folder,
    name: rec.name,
    ext: rec.ext,
    kind: rec.kind,
    headings: rec.headings,
    blocks: rec.blocks,
    _headingsJson: null,
    _blocksJson: null,
  };
  lookup.byPath.set(rec.path, info);
  lookup.byPathLower.set(asKey(rec.path), rec.path);
  if (rec.kind === 'markdown') {
    const noExt = rec.ext ? rec.path.slice(0, -rec.ext.length) : rec.path;
    if (rec.ext === '.md' || !lookup.byPathNoExtLower.has(asKey(noExt))) {
      lookup.byPathNoExtLower.set(asKey(noExt), rec.path);
    }
    addToLookupMap(lookup.byStemLower, rec.stem_lower, rec.path);
    for (const a of rec.aliases || []) {
      const al = asKey(String(a || '').trim());
      if (al) addToLookupMap(lookup.byAliasLower, al, rec.path);
    }
  }
  addToLookupMap(lookup.byNameLower, rec.name_lower, rec.path);
}

export async function indexSingleFile(archiveDir, relPath, { reResolveAll = false } = {}) {
  const db = await openNoteIndex(archiveDir);
  const absPath = safeResolve(notesRootDir(archiveDir), relPath);
  let st;
  let rec;
  try {
    st = await fsp.stat(absPath);
    rec = await parseFileForIndex(relPath, absPath, Math.round(st.mtimeMs), st.size);
    clearUnreadableFile(archiveDir, `memory/notes/${relPath}`);
  } catch (err) {
    if (isUnreadableFileError(err)) {
      noteUnreadableFile(archiveDir, `memory/notes/${relPath}`, err);
      return;
    }
    throw err;
  }

  const prev = db.prepare(
    'SELECT stem_lower, name_lower, ext, kind, aliases_json, headings_json, blocks_json FROM files WHERE path = ?'
  ).get(relPath);

  const targetsChanged =
    !prev ||
    prev.aliases_json !== JSON.stringify(rec.aliases) ||
    prev.headings_json !== JSON.stringify(rec.headings) ||
    prev.blocks_json !== JSON.stringify(rec.blocks);

  const leafKeys = new Set();
  if (reResolveAll || targetsChanged) {
    collectLeafKeysForRow(prev, leafKeys);
    collectLeafKeysForRow(rec, leafKeys);
  }

  const stmts = prepareStatements(db);

  db.exec('BEGIN IMMEDIATE');
  try {
    writeFileRecordToDb(db, stmts, rec);
    if (targetsChanged) patchCachedLookup(archiveDir, prev, rec);
    if (reResolveAll || targetsChanged) {
      resolveLinksForAffected(archiveDir, db, stmts, {
        sourcePaths: [relPath],
        resolvedPaths: [relPath],
        leafKeys: [...leafKeys],
      });
    } else {
      resolveLinksInDb(archiveDir, db, stmts, [relPath]);
    }
    db.exec('COMMIT');
  } catch (err) {
    invalidateCachedLookup(archiveDir);
    try { db.exec('ROLLBACK'); } catch {}
    throw err;
  }
  return rec;
}

/**
 * Incrementally apply a rename/move and rewritten source files to the cache
 * without walking the entire folder tree.
 */
export async function applyMoveIndexUpdate(
  archiveDir,
  {
    deletedPaths = [],
    updatedPaths = [],
    removedFolderPrefix = null,
    renamedFolderTo = null,
    addedFolders = [],
  } = {}
) {
  const db = await openNoteIndex(archiveDir);

  const root = notesRootDir(archiveDir);
  const uniqueUpdated = [...new Set(updatedPaths)];
  const parsedRaw = await mapConcurrent(uniqueUpdated, MAX_READ_CONCURRENCY, async (rel) => {
    try {
      const abs = safeResolve(root, rel);
      const st = await fsp.stat(abs);
      const rec = await parseFileForIndex(rel, abs, Math.round(st.mtimeMs), st.size);
      clearUnreadableFile(archiveDir, `memory/notes/${rel}`);
      return rec;
    } catch (err) {
      if (isUnreadableFileError(err)) {
        noteUnreadableFile(archiveDir, `memory/notes/${rel}`, err);
        return null;
      }
      if (err && err.code === 'ENOENT') return null;
      throw err;
    }
  });
  const parsed = parsedRaw.filter(Boolean);

  const prevMetaStmt = db.prepare('SELECT stem_lower, name_lower, aliases_json FROM files WHERE path = ?');
  const leafKeys = new Set();
  const resolvedSet = new Set();
  const sourceSet = new Set();

  for (const p of deletedPaths) {
    resolvedSet.add(p);
    collectLeafKeysForRow(prevMetaStmt.get(p), leafKeys);
  }
  for (const rec of parsed) {
    sourceSet.add(rec.path);
    resolvedSet.add(rec.path);
    collectLeafKeysForRow(prevMetaStmt.get(rec.path), leafKeys);
    collectLeafKeysForRow(rec, leafKeys);
  }

  const stmts = prepareStatements(db);
  db.exec('BEGIN IMMEDIATE');
  try {
    const carriedFolders = [];
    if (removedFolderPrefix) {
      // Exact case-sensitive prefix match (`'/'` = ASCII 47, `'0'` = ASCII 48) so on case-sensitive
      // filesystems a sibling folder differing only in case is never deleted or rewritten.
      const prefixSlash = `${removedFolderPrefix}/`;
      const prefixEnd = `${removedFolderPrefix}0`;
      if (renamedFolderTo) {
        const movedFolderRows = db
          .prepare('SELECT path FROM folders WHERE path = ? OR (path >= ? AND path < ?)')
          .all(removedFolderPrefix, prefixSlash, prefixEnd);
        for (const row of movedFolderRows) {
          if (row.path === removedFolderPrefix) {
            carriedFolders.push(renamedFolderTo);
          } else if (row.path.startsWith(prefixSlash)) {
            carriedFolders.push(`${renamedFolderTo}/${row.path.slice(prefixSlash.length)}`);
          }
        }
      }
      db.prepare('DELETE FROM folders WHERE path = ? OR (path >= ? AND path < ?)').run(
        removedFolderPrefix,
        prefixSlash,
        prefixEnd
      );
    }
    for (const fl of carriedFolders) {
      recordAncestorsInDb(stmts, fl);
    }
    for (const fl of addedFolders) {
      recordAncestorsInDb(stmts, fl);
    }
    for (const p of deletedPaths) {
      stmts.deleteFile.run(p);
      stmts.deleteLinksForSource.run(p);
      stmts.deleteTagsForSource.run(p);
      stmts.deleteTasksForSource.run(p);
      const mapped = stmts.getFtsRowid.get(p);
      if (mapped) {
        stmts.deleteFtsByRowid.run(mapped.fts_rowid);
        stmts.deleteFtsMap.run(p);
      }
    }
    for (const rec of parsed) {
      writeFileRecordToDb(db, stmts, rec);
    }

    invalidateCachedLookup(archiveDir);
    resolveLinksForAffected(archiveDir, db, stmts, {
      sourcePaths: [...sourceSet],
      resolvedPaths: [...resolvedSet],
      leafKeys: [...leafKeys],
    });
    db.exec('COMMIT');
  } catch (err) {
    invalidateCachedLookup(archiveDir);
    try { db.exec('ROLLBACK'); } catch {}
    throw err;
  }
}

/**
 * Remove a deleted/trashed file (or folder prefix) from the cache without full walk.
 */
export async function removeIndexedPaths(archiveDir, relPaths) {
  const db = await openNoteIndex(archiveDir);
  const prevMetaStmt = db.prepare('SELECT stem_lower, name_lower, aliases_json FROM files WHERE path = ?');
  const leafKeys = new Set();
  for (const p of relPaths) {
    collectLeafKeysForRow(prevMetaStmt.get(p), leafKeys);
  }
  const stmts = prepareStatements(db);
  db.exec('BEGIN IMMEDIATE');
  try {
    for (const p of relPaths) {
      stmts.deleteFile.run(p);
      stmts.deleteLinksForSource.run(p);
      stmts.deleteTagsForSource.run(p);
      stmts.deleteTasksForSource.run(p);
      const mapped = stmts.getFtsRowid.get(p);
      if (mapped) {
        stmts.deleteFtsByRowid.run(mapped.fts_rowid);
        stmts.deleteFtsMap.run(p);
      }
    }
    invalidateCachedLookup(archiveDir);
    if (relPaths.length <= 50) {
      resolveLinksForAffected(archiveDir, db, stmts, {
        resolvedPaths: relPaths,
        leafKeys: [...leafKeys],
      });
    } else {
      resolveLinksInDb(archiveDir, db, stmts, null);
    }
    db.exec('COMMIT');
  } catch (err) {
    invalidateCachedLookup(archiveDir);
    try { db.exec('ROLLBACK'); } catch {}
    throw err;
  }
}

/** Resolves a caller's relative path to the indexed path in SQLite, matching NFC and NFD forms transparently. */
function indexedPath(db, relPath) {
  if (!relPath) return relPath;
  const exact = db.prepare('SELECT path FROM files WHERE path = ?').get(relPath);
  if (exact) return exact.path;
  for (const alt of [relPath.normalize('NFC'), relPath.normalize('NFD')]) {
    if (alt === relPath) continue;
    const hit = db.prepare('SELECT path FROM files WHERE path = ?').get(alt);
    if (hit) return hit.path;
  }
  const want = asKey(relPath);
  const nameKey = asKey(path.posix.basename(relPath));
  const cand = db.prepare('SELECT path FROM files WHERE name_lower = ?').all(nameKey);
  const found = cand.find((r) => asKey(r.path) === want);
  return found ? found.path : relPath;
}

/**
 * Query backlinks pointing at `relPath`, including the full sentence (or list item)
 * holding the link and exact `[start, end]` character offsets of the link inside `text`.
 */
export function queryBacklinks(db, relPath) {
  const target = indexedPath(db, relPath);
  const rows = db.prepare(`
    SELECT
      l.source_path AS path,
      l.source_path AS sourcePath,
      f.title AS title,
      f.title AS sourceTitle,
      f.folder AS folder,
      f.folder AS sourceFolder,
      l.raw_target AS raw,
      l.kind,
      l.subpath,
      l.heading,
      l.block_id AS blockId,
      l.alias,
      l.line,
      l.snippet,
      l.sentence,
      l.link_start AS start,
      l.link_end AS end,
      l.status
    FROM links l
    JOIN files f ON f.path = l.source_path
    WHERE l.resolved_path = ?
    ORDER BY l.source_path ASC, l.line ASC
  `).all(target);

  return rows.map((r) => ({
    path: r.path,
    sourcePath: r.sourcePath,
    title: r.title,
    sourceTitle: r.sourceTitle,
    folder: r.folder,
    sourceFolder: r.sourceFolder,
    text: r.sentence || r.snippet || '',
    start: r.start,
    end: r.end,
    line: r.line,
    raw: r.raw,
    kind: r.kind,
    subpath: r.subpath,
    heading: r.heading,
    blockId: r.blockId,
    alias: r.alias,
    snippet: r.snippet,
    status: r.status,
  }));
}

/**
 * Query outgoing links from `relPath`.
 */
export function queryOutgoingLinks(db, relPath) {
  const source = indexedPath(db, relPath);
  return db.prepare(`
    SELECT
      l.raw_target AS raw,
      l.target_path_raw AS target,
      l.subpath,
      l.heading,
      l.block_id AS blockId,
      l.alias,
      l.line,
      l.snippet,
      l.resolved_path AS resolvedPath,
      l.matched_by AS matchedBy,
      l.status,
      f.title AS targetTitle,
      f.kind AS targetKind
    FROM links l
    LEFT JOIN files f ON f.path = l.resolved_path
    WHERE l.source_path = ?
    ORDER BY l.line ASC, l.id ASC
  `).all(source);
}

/**
 * Query unresolved / broken / ambiguous links across the archive or inside a folder.
 */
export function queryUnresolvedLinks(db, { folder = null, limit = 5000 } = {}) {
  const cap = Math.max(1, Math.min(50000, Number(limit) || 5000));
  if (folder) {
    const prefix = `${escapeSqlLike(folder)}/%`;
    return db.prepare(`
      SELECT
        source_path AS sourcePath,
        raw_target AS raw,
        target_path_raw AS target,
        subpath,
        kind,
        line,
        status
      FROM links
      WHERE status IN ('unresolved', 'ambiguous', 'missing-heading', 'missing-block')
        AND (source_path LIKE ? ESCAPE '\\' OR source_path = ?)
      ORDER BY source_path ASC, line ASC
      LIMIT ?
    `).all(prefix, folder, cap);
  }
  return db.prepare(`
    SELECT
      source_path AS sourcePath,
      raw_target AS raw,
      target_path_raw AS target,
      subpath,
      kind,
      line,
      status
    FROM links
    WHERE status IN ('unresolved', 'ambiguous', 'missing-heading', 'missing-block')
    ORDER BY source_path ASC, line ASC
    LIMIT ?
  `).all(cap);
}

function buildFtsMatchExpr(rawQuery) {
  rawQuery = bare(inHebrew(rawQuery));
  const tokens = [];
  const phraseRe = /"([^"]+)"|(\S+)/g;
  let m;
  while ((m = phraseRe.exec(rawQuery)) !== null) {
    if (m[1]) {
      const clean = m[1].replace(/"/g, '""').trim();
      if (clean) tokens.push(forIndex(clean));
    } else if (m[2]) {
      const clean = m[2].replace(/["*():^]/g, '').trim();
      if (clean) tokens.push(forIndex(clean, true));
    }
  }
  return tokens.join(' AND ');
}

/** Chinese, Japanese and Thai have no spaces between words, so the index does not know them one by one: the notes that have them all, the last written first. */
function unspacedRows(db, q, scopeSql, scopeParams) {
  const asked = UNSPACED.test(q) ? [...bare(inHebrew(q)).matchAll(/"([^"]+)"|([^\s"]+)/g)].map((m) => (m[1] || m[2]).match(/[\p{L}\p{N}\p{M}]+/gu)).filter(Boolean) : [];
  if (!asked.length) return [];
  const words = asked.flat(), all = "(b.title || ' ' || b.tags || ' ' || b.body)";
  const together = asked.filter((some) => some.length > 1).map((some) => new RegExp(some.join('[^\\p{L}\\p{N}\\p{M}]*'), 'iu')); // in quotation marks, or with a comma between
  const found = [];
  for (const r of db.prepare(`SELECT b.rowid AS fts_rowid, b.path AS path${together.length ? `, ${all} AS text` : ''} FROM notes_fts b JOIN files f ON f.path = b.path WHERE ${words.map(() => `${all} LIKE ? ESCAPE '\\'`).join(' AND ')} ${scopeSql} ORDER BY f.mtime_ms DESC`)
    .iterate(...words.map((w) => `%${escapeSqlLike(w)}%`), ...scopeParams)) {
    if (together.every((rx) => rx.test(r.text))) found.push(r);
    if (found.length >= 500) break;
  }
  return found;
}

/** What FTS5 is asked for a query, what answers it best first: { expr, how }, how as HOW of match.js counts it. The words to
 *  the letter, one after another, close together, or anywhere; and then the same where they are still growing.
 *  What says no more than one before it is left out. In a row is without the small words that Korean, Arabic and Hebrew set against a word: those come after. */
function exprsOf(rawQuery) {
  const asked = [...bare(inHebrew(rawQuery)).matchAll(/"([^"]+)"|(\S+)/g)].map((m) => [((m[1] || m[2]).match(/[\p{L}\p{N}][\p{L}\p{N}\p{M}]*(?:[-\u2010\u2011](?=\p{L}))?/gu) || []).join(' ').replace(/([-\u2010\u2011]) /g, '$1'), !m[1]]).filter(([words]) => words);
  if (!asked.length) return [];
  const words = asked.map(([w]) => w.toLowerCase()), tell = asked.filter((x, i) => !isSmall(words[i])), last = asked.at(-1)[1];
  const row = (grows) => forIndex(words.join(' '), grows && last, true), sought = tell.length > 1 ? tell : asked;
  const near = (grows) => { // the small words may stand anywhere, and are there. Null where the others can be printed in too many ways to ask for
    const close = nearForIndex(sought.map(([w, open]) => [w, grows && open]), CLOSE);
    return close && [close, ...asked.filter((x) => !sought.includes(x)).map(([w, open]) => forIndex(w, grows && open))].join(' AND ');
  };
  const all = [[row(false), HOW.row], [isPhrase(words) && row(true), HOW.phrase], [near(false), HOW.near], [asked.map(([w]) => forIndex(w)).join(' AND '), HOW.apart],
    [row(true), HOW.rowGrows], [near(true), HOW.nearGrows], [buildFtsMatchExpr(rawQuery), HOW.apartGrows]];
  return all.filter(([expr], i) => expr && all.findIndex((x) => x[0] === expr) === i).map(([expr, how]) => ({ expr, how }));
}

const WORDS = new RegExp(`[${WORD}]+`, 'gu');

/** Where a letter of plain(said) stands in what was written: [from, to]. Knowing it of every letter is slow, so only the piece that holds it is gone through that way. */
function placeIn(said, index) {
  for (const m of said.matchAll(/[\s\S]{1,4000}(?:\s|$)|\S+|\s/g)) { // every letter is in one of them, or those after it would be counted wrong
    const long = plain(m[0]).length;
    if (index < long) { const { at, end } = bareWithPlaces(m[0]); return [m.index + at[index], m.index + end[index]]; }
    index -= long;
  }
  return [said.length, said.length];
}

const AROUND = 160; // letters of a note that are shown
const CLOSE = 15, NEAR = 100, MANY = 300; // so many words or letters apart at most, words stand together: words so close stand together; of a word that is everywhere only so many are looked at

/** What a note says where the words asked for stand as typed, or else where most of those that tell are together ("the" and its like say nothing of a place), from the text as it was written. */
function saidAround(all, rawQuery) {
  const said = all.slice(0, 200_000), text = plain(said);
  const asked = [...dotted(inHebrew(plain(rawQuery))).matchAll(/"([^"]+)"|(\S+)/g)].map((m) => { const words = (m[1] || m[2]).match(WORDS); return words && Object.assign(words, { open: !m[1], one: !/\s/.test(m[1] || m[2]) && words.join('-') === (m[1] || m[2]).replace(/[\u2010\u2011]/g, '-').replace(/^-+|-+$/g, '') && words.join('-') }); }).filter(Boolean);
  const spaced = (words) => !words.some((w) => UNSPACED.test(w)), before = (words) => (leads(words.join(' ')).length ? `(?:${leads(words.join(' ')).join('|')})?` : '');
  const as = (words, grows) => {
    const say = words.one && spaced(words) ? [asPrinted(words.one, grows)] : words.map((w, i) => spelled(w, grows && i === words.length - 1)), open = grows || GOES_ON.test(words.at(-1));
    return new RegExp(spaced(words) ? `(?<![${WORD}])${before(words)}${say.join(`[^${WORD}]+`)}${open ? '' : `(?![${WORD}])`}` : say.join(`[^${WORD}]*`), 'gu');
  };
  // A word that stands whole in it is not looked for in longer ones. One that does not may still be growing, if it is not in quotation marks.
  const grown = new Map(asked.map((words) => [words, words.open && text.search(as(words, false)) < 0])), where = (words) => as(words, grown.get(words));
  const row = asked.flat(); let first = asked.length > 1 ? as(row, false).exec(text) || ((grown.get(asked.at(-1)) || (asked.at(-1).open && isPhrase(row))) && as(row, true).exec(text)) : null;
  if (!first) {
    const tell = asked.filter((words) => words.length > 1 || !isSmall(words[0])), sought = tell.length ? tell : asked;
    const all = sought.map((words, which) => { const some = []; for (const m of text.matchAll(where(words))) { m.which = which; some.push(m); if (some.length >= MANY) break; } return some; }), found = all.flat();
    // Where a word is everywhere, those beside the rarer ones count, however far down they stand.
    const rare = all.filter((some) => some.length < MANY).flat().sort((a, b) => a.index - b.index);
    all.forEach((some, which) => {
      if (some.length < MANY) return;
      const rx = where(sought[which]); let next = null;
      for (const m of rare) {
        if (next && next.index > m.index + NEAR) continue;
        rx.lastIndex = Math.max(0, m.index - NEAR);
        while ((next = rx.exec(text)) && next.index < m.index + NEAR) { next.which = which; found.push(next); }
        if (!next) break;
      }
    });
    found.sort((a, b) => a.index - b.index);
    let most = 0, apart = 0; // the most of the words, and among those places the one where they are closest, or one alone that is rarer here
    for (let i = 0; i < found.length && (most < sought.length || apart); i++) {
      const near = new Set(); let to = 0;
      for (let j = i; j < found.length && found[j].index - found[i].index < NEAR; j++) if (!near.has(found[j].which)) { near.add(found[j].which); to = found[j].index - found[i].index; }
      if (near.size > most || (near.size === most && (to < apart || (most === 1 && all[found[i].which].length < all[first.which].length)))) { most = near.size; apart = to; first = found[i]; }
    }
  }
  if (!first) return { text: said.slice(0, AROUND).trim(), start: 0, end: 0 };
  const [from] = placeIn(said, first.index), [, to] = placeIn(said, first.index + first[0].length - 1);
  let a = Math.max(0, from - 60), b = Math.min(said.length, to + 100);
  if (UNSPACED.test(said[from])) a = Math.max(a, from - 24); // as wide as the words of other scripts
  // Not from the paragraph before: it may be in another language, and read the other way.
  const begins = a + (/^[^]*\n[^\S\n]*\n\s*/.exec(said.slice(a, from))?.[0].length || 0), whole = begins > a;
  if (whole) a = begins; else if (a && !UNSPACED.test(said[a])) a = Math.min(from, said.slice(a, from).search(/\s/) + a + 1);
  if (b < said.length) b = Math.max(to, to + said.slice(to, b).search(/\s\S*$/));
  const lead = a && !whole ? '…' : '';
  return { text: lead + said.slice(a, b) + (b < said.length ? '…' : ''), start: lead.length + from - a, end: lead.length + to - a };
}

/** The same for a note that begins with front matter. What it says itself comes first, and is never cut out together with
    a piece of that; where the words stand in the front matter only, the line they stand in is shown. */
function saidInside(all, rawQuery) {
  const { bodyOffset } = parseFrontMatter(all), own = saidAround(all.slice(bodyOffset), rawQuery);
  if (own.end > own.start) return own;
  for (const line of all.slice(0, bodyOffset).split('\n')) {
    const there = saidAround(line.trim(), rawQuery);
    if (there.end > there.start) return there;
  }
  return own;
}

/** The notes at these paths, those that are gone left out; shared says another file has the same name. */
export function queryNamed(db, paths) {
  const row = db.prepare('SELECT path, folder, name, ext, kind, title, stem_lower, opening, words, mtime_ms, size, has_frontmatter, tags_json, aliases_json FROM files WHERE path = ?');
  const alike = db.prepare('SELECT COUNT(*) AS c FROM files WHERE stem_lower = ?');
  const rows = paths.slice(0, 50).map((p) => row.get(indexedPath(db, p))).filter(Boolean).map((r) => ({ ...r, shared: alike.get(r.stem_lower).c > 1 }));
  return { total: rows.length, rows };
}

/** The names near what was typed that are not found yet: the nearest first, then the last written on. */
function nearRows(db, q, scopeSql, scopeParams, seen) {
  const typed = q.includes('"') ? [] : nameWords(q);
  if (!typed.some((w) => w.length >= 3)) return [];
  const found = [];
  for (const r of db.prepare(`SELECT f.path, f.title, f.stem_lower, f.mtime_ms FROM files f WHERE 1 ${scopeSql}`).all(...scopeParams)) {
    if (seen.has(r.path)) continue;
    const far = Math.min(farFrom(typed, r.title), farFrom(typed, r.stem_lower));
    if (far <= 2) found.push({ path: r.path, at: r.mtime_ms, far, over: nameWords(r.title).length });
  }
  found.sort((a, b) => a.far - b.far || a.over - b.over || b.at - a.at); // then the shortest name: the nearest is never crowded out
  const row = db.prepare(`SELECT path, folder, name, ext, kind, title, opening, words, mtime_ms, size, has_frontmatter, tags_json, aliases_json FROM files WHERE path = ?`);
  return found.slice(0, 20).map(({ path: p, far }) => ({ ...row.get(p), far }));
}

/** The notes that answer what was typed as a question, though they have not all its words: best first, as rows of the list. */
function nearlyRows(db, q, scopeSql, scopeParams, seen) {
  const words = loosely(q);
  if (!words) return [];
  const having = db.prepare('SELECT rowid AS id FROM notes_fts WHERE notes_fts MATCH ?'), sets = words.map((w) => new Set(having.all(anyForm(w.forms)).map((r) => r.id)));
  const tale = telltale(words, sets.map((s) => s.size || 1), db.prepare('SELECT COUNT(*) AS n FROM fts_map').get().n);
  if (!tale) return [];
  // A word that no note has counts as the rarest: without it a note must be called what was typed.
  const held = new Map();
  sets.forEach((s, i) => { for (const id of s) held.set(id, (held.get(id) || 0) + tale.weight[i]); });
  const file = db.prepare(`SELECT n.rowid AS id, f.path, f.folder, f.name, f.ext, f.kind, f.title, f.opening, f.words, f.mtime_ms, f.size, f.has_frontmatter, f.tags_json, f.aliases_json
    FROM notes_fts n JOIN files f ON f.path = n.path WHERE n.rowid = ? ${scopeSql}`), text = db.prepare('SELECT coalesce(said, body) AS body FROM notes_fts WHERE rowid = ?'), found = [];
  // The index has Wi-Fi as two words: who typed wifi means them too.
  const inTwo = words.map((w) => new Set(w.s.length > 3 && w.s.length < 9 && /^\p{L}+$/u.test(w.s) ? having.all(Array.from({ length: w.s.length - 1 }, (_, i) => forIndex(`${w.s.slice(0, i + 1)} ${w.s.slice(i + 1)}`, true)).join(' OR ')).map((r) => r.id) : []));
  inTwo.forEach((s, i) => { for (const id of s) if (!sets[i].has(id)) held.set(id, (held.get(id) || 0) + tale.weight[i]); });
  // A long note takes time to read: only those are that can be an answer, by the words they have and by their name and folder.
  const may = [...held].sort((a, b) => b[1] - a[1] || a[0] - b[0]).slice(0, 80).map(([id]) => file.get(id, ...scopeParams)).filter((r) => r && !seen.has(r.path)).filter((r) => {
    const name = fold(`${r.title} ${r.folder} ${r.tags_json}`);
    return nearly(tale, name, [], fold(r.title)) || enough(tale, words.map((w, i) => { w.rx.lastIndex = 0; return sets[i].has(r.id) || inTwo[i].has(r.id) || w.rx.test(name); }));
  }).sort((a, b) => a.size - b.size); // the short ones first: a few long ones do not keep them from being read
  let letters = 0;
  for (const r of may) {
    if (letters > 600_000) break;
    const { id, ...row } = r, said = String(text.get(id)?.body || '').slice(0, 200_000), paragraphs = said.slice(r.has_frontmatter ? parseFrontMatter(said).bodyOffset : 0).split(/\n\s*\n/);
    letters += said.length;
    const best = nearly(tale, fold(`${r.title} ${r.folder} ${r.tags_json}`), paragraphs.map(fold), fold(r.title));
    if (!best) continue;
    const p = paragraphs[best.at] || '', first = p ? words.map((w) => { w.rx.lastIndex = 0; return w.rx.exec(fold(p)); }).filter(Boolean).sort((a, b) => a.index - b.index)[0] : null;
    let from = first ? Math.max(0, first.index - 60) : 0; if (from) from = Math.min(first.index, from + p.slice(from).search(/\s/) + 1);
    const shown = p.slice(from, from + AROUND + 60).trimEnd(), lead = from ? '…' : '', at = first ? lead.length + first.index - from : 0;
    found.push({ row: { ...row, near: true, match: first ? { text: lead + shown + (from + shown.length < p.trimEnd().length ? '…' : ''), start: at, end: at + first[0].length } : null }, score: best.score });
  }
  return found.sort((a, b) => b.score - a.score || b.row.mtime_ms - a.row.mtime_ms).slice(0, 20).map((x) => x.row);
}

/**
 * The files `f` that have each of these tags, or one under it, as { sql, params }: the last of them may still be typed, so where no
 * note has it, those that begin so. Null when no note has them; then they are words like any other.
 */
export function filesTagged(db, tags) {
  const one = (tag, begins) => {
    const k = asKey(tag);
    return { sql: "EXISTS (SELECT 1 FROM tags t WHERE t.source_path = f.path AND (t.tag_lower = ? OR t.tag_lower LIKE ? ESCAPE '\\'))", params: [k, `${escapeSqlLike(k)}${begins ? '' : '/'}%`] };
  };
  for (const begins of [false, true]) {
    const all = tags.map((t, i) => one(t, begins && i === tags.length - 1)), sql = all.map((x) => x.sql).join(' AND '), params = all.flatMap((x) => x.params);
    if (db.prepare(`SELECT 1 FROM files f WHERE ${sql} LIMIT 1`).get(...params)) return { sql, params };
  }
  return null;
}

/**
 * Fast title-first then body-words search for `GET /api/notes/list?q=...`.
 * Returns `{ total, rows }` where body-only matches include `match: { text, start, end }`.
 */
export function queryListSearch(
  db,
  rawQuery,
  { folder = '', recursive = true, tag = null, tagged = null, kind = null, limit = 100, offset = 0, nearlyToo = false, finder = null } = {}
) {
  const q = String(rawQuery || '').trim();
  const qLower = apart(asKey(q));
  const cap = Math.max(1, Math.min(500, Number(limit) || 100));
  const off = Math.max(0, Number(offset) || 0);

  const scopeConds = [];
  const scopeParams = [];
  if (folder) {
    if (recursive) {
      scopeConds.push("(f.folder = ? OR f.folder LIKE ? ESCAPE '\\')");
      scopeParams.push(folder, `${escapeSqlLike(folder)}/%`);
    } else {
      scopeConds.push('f.folder = ?');
      scopeParams.push(folder);
    }
  } else if (!recursive) {
    scopeConds.push("f.folder = ''");
  }
  if (kind) {
    scopeConds.push('f.kind = ?');
    scopeParams.push(String(kind));
  }
  if (tag) {
    const tLower = asKey(String(tag).trim().replace(/^#/, ''));
    scopeConds.push('EXISTS (SELECT 1 FROM tags t WHERE t.source_path = f.path AND t.tag_lower = ?)');
    scopeParams.push(tLower);
  }
  if (tagged) {
    scopeConds.push(tagged.sql);
    scopeParams.push(...tagged.params);
  }
  const scopeSql = scopeConds.length ? `AND ${scopeConds.join(' AND ')}` : '';

  // 1. Title matches first (exact, prefix, then substring)
  const likeSub = `%${qLower.replace(/[%_\\]/g, '\\$&')}%`;
  const likePre = `${qLower.replace(/[%_\\]/g, '\\$&')}%`;
  // As apart() has it; lower() of SQLite knows only a to z.
  const named = (column) => [['æ', 'ae'], ['Æ', 'ae'], ['œ', 'oe'], ['Œ', 'oe'], ['ß', 'ss']].reduce((x, [one, two]) => `replace(${x}, '${one}', '${two}')`, `lower(${column})`);
  const pages = "(f.kind IN ('markdown','text','canvas') OR f.ext = '.base')";
  const names = `(${named('f.title')} LIKE ? ESCAPE '\\' OR ${named('f.stem_lower')} LIKE ? ESCAPE '\\')`;
  // The finder opens matching files separately. Even a thousand plates must not displace one written page.
  const fileCount = finder && (!off || finder === 'files') ? db.prepare(`SELECT COUNT(*) AS n FROM files f WHERE NOT ${pages} AND ${names} ${scopeSql}`).get(likeSub, likeSub, ...scopeParams).n : 0;
  const where = scopeSql + (finder ? ' AND ' + (finder === 'files' ? 'NOT ' : '') + pages : '');
  const titleRows = db.prepare(`
    SELECT f.path,
      CASE
        WHEN ${named('f.title')} = ? THEN 0
        WHEN ${named('f.title')} LIKE ? ESCAPE '\\' THEN 1
        ELSE 2
      END AS title_rank
    FROM files f
    WHERE ${names} ${where}
    ORDER BY title_rank ASC, f.mtime_ms DESC, f.path ASC
    LIMIT ? OFFSET ?
  `).all(qLower, likePre, likeSub, likeSub, ...scopeParams, finder === 'files' ? cap : finder ? -1 : 500, finder === 'files' ? off : 0);
  const byPath = db.prepare('SELECT path, folder, name, ext, kind, title, opening, words, mtime_ms, size, has_frontmatter, tags_json, aliases_json FROM files WHERE path = ?');
  if (finder === 'files') return { rows: titleRows.map(r => byPath.get(r.path)), total: fileCount };

  const seen = new Set(titleRows.map((r) => r.path));
  const combined = titleRows.map((r) => ({ ...r, match: null }));

  // Then names that have it with letters left out, or by their first letters: before the words in notes.
  const near = nearRows(db, q, where, scopeParams, seen);
  const add = (rows) => {
    for (const r of rows) {
      seen.add(r.path);
      combined.push({ ...r, match: null });
    }
  };
  add(near.filter((r) => r.far < 2));

  // 2. Words (body/tags) matches via FTS5 (rank without snippet first; compute snippets only for the returned page)
  // Those that say it as it was typed come before those that have the words somewhere, and a whole word before the beginning of a longer one.
  const matchExpr = buildFtsMatchExpr(q);
  if (matchExpr) {
    try {
      const ranked = db.prepare(`
        SELECT notes_fts.rowid AS fts_rowid, notes_fts.path AS path
        FROM notes_fts
        ${where ? 'JOIN files f ON f.path = notes_fts.path' : ''}
        WHERE notes_fts MATCH ? AND rank MATCH 'bm25(0.0, 10.0, 5.0, 1.0)'
          ${where}
        ORDER BY rank
        LIMIT ${finder ? -1 : 500}
      `);
      const most = finder ? Infinity : combined.length + 500;
      for (const { expr, how } of exprsOf(q)) {
        if (combined.length >= most) break;
        let rows = []; try { rows = ranked.all(expr, ...scopeParams); } catch { /* one that cannot be asked for does not take the others with it */ }
        for (const r of rows) { // one that is in two of them counts once
        if (seen.has(r.path) || combined.length >= most) continue;
        seen.add(r.path);
          combined.push({ path: r.path, _ftsRowid: r.fts_rowid, _how: how });
        }
      }
    } catch {
      // Malformed FTS syntax falls back cleanly to title matches
    }
  }

  for (const r of unspacedRows(db, q, where, scopeParams)) {
    if (seen.has(r.path)) continue;
    seen.add(r.path);
    combined.push({ path: r.path, _ftsRowid: r.fts_rowid });
  }

  if (nearlyToo) for (const r of nearlyRows(db, q, where, scopeParams, seen)) { seen.add(r.path); combined.push(r); }

  // A slip is forgiven only when nothing is called what you typed, or says it.
  if (!combined.length) add(near);

  const page = combined.slice(off, off + cap);
  for (const r of page) if (r.title_rank !== undefined || r._ftsRowid !== undefined) Object.assign(r, byPath.get(r.path));
  const ftsPageRows = page.filter((r) => r._ftsRowid !== undefined);
  if (matchExpr && ftsPageRows.length > 0) {
    // SQLite's snippet() takes a second or more for a hundred long notes and a word of one letter; reading them does not.
    const body = db.prepare('SELECT coalesce(said, body) AS text FROM notes_fts WHERE rowid = ?');
    const terms = termsOf(q);
    for (const r of ftsPageRows) {
      const id = r._ftsRowid, how = r._how;
      delete r._ftsRowid; delete r._how;
      r.match = { text: '', start: 0, end: 0, how };
      const said = body.get(id)?.text || ''; if (how >= HOW.rowGrows && terms.length && !hasLast(fold(unbroken(said.slice(0, 200_000))), terms)) r.match.longer = true;
      try { Object.assign(r.match, (r.has_frontmatter ? saidInside : saidAround)(said, q)); } catch {}
    }
  }

  return {
    total: combined.length,
    ...(finder ? { fileCount } : {}),
    rows: page,
  };
}

/**
 * Name-only search for `[[` wikilink completion: matches title, file stem, aliases, and folder only,
 * never note bodies. An exact name always stands first.
 */
export function queryNameMatches(db, rawQuery, { limit = 40 } = {}) {
  const q = String(rawQuery || '').trim();
  if (!q) return { total: 0, rows: [] };
  const norm = s => fold(String(s || '').normalize('NFC'));
  const qf = norm(q);
  if (!qf) return { total: 0, rows: [] };
  const hasSlash = qf.includes('/');
  const terms = termsOf(q).map(t => norm(t.s)).filter(Boolean);
  const words = terms.length ? terms : qf.split(/\s+/).filter(Boolean);
  const cap = Math.max(1, Math.min(200, Number(limit) || 40));

  const all = db.prepare(`
    SELECT path, folder, name, ext, kind, title, opening, words, mtime_ms, size, has_frontmatter, tags_json, aliases_json, stem_lower
    FROM files
    WHERE kind IN ('markdown', 'text')
  `).all();

  const stemCounts = new Map();
  for (const r of all) {
    const k = String(r.stem_lower || '');
    stemCounts.set(k, (stemCounts.get(k) || 0) + 1);
  }

  const hits = [];
  for (const r of all) {
    const stemName = String(r.name || '').replace(/\.(md|markdown|txt)$/i, '');
    const title = r.title || stemName;
    const tf = norm(title);
    const sf = norm(stemName);
    const ff = norm(r.folder || '');
    const pf = ff ? `${ff}/${sf}` : sf;
    const ptf = ff ? `${ff}/${tf}` : tf;
    let aliases = [];
    if (r.aliases_json && r.aliases_json !== '[]') {
      try { aliases = JSON.parse(r.aliases_json); } catch { aliases = []; }
    }
    const afs = Array.isArray(aliases) ? aliases.map(a => norm(a)).filter(Boolean) : [];
    const inOwnName = w => tf.includes(w) || sf.includes(w) || afs.some(a => a.includes(w));

    let rank = -1;
    let folderOnly = false;
    if (tf === qf || sf === qf || (hasSlash && (pf === qf || ptf === qf))) rank = 0;
    else if (afs.some(a => a === qf)) rank = 1;
    else if (tf.startsWith(qf) || sf.startsWith(qf) || (hasSlash && (pf.startsWith(qf) || ptf.startsWith(qf)))) rank = 2;
    else if (afs.some(a => a.startsWith(qf))) rank = 3;
    else if (tf.includes(qf) || sf.includes(qf) || afs.some(a => a.includes(qf)) || (hasSlash && (pf.includes(qf) || ptf.includes(qf)))) rank = 4;
    else if (words.length > 1 && words.every(w => inOwnName(w) || ff.includes(w))) {
      if (words.some(inOwnName)) rank = 5;
      else { rank = 6; folderOnly = true; }
    } else if (ff && ff.includes(qf)) {
      rank = 6;
      folderOnly = true;
    }
    if (rank < 0) continue;

    hits.push({ r, rank, folderOnly });
  }

  hits.sort((a, b) => a.rank - b.rank || (b.r.mtime_ms || 0) - (a.r.mtime_ms || 0) || a.r.path.localeCompare(b.r.path));
  const rows = hits.slice(0, cap).map(({ r, folderOnly }) => ({
    ...r,
    shared: (stemCounts.get(String(r.stem_lower || '')) || 0) > 1,
    ...(folderOnly ? { folderOnly: true } : {}),
  }));
  return { total: hits.length, rows };
}

/**
 * Notes that contain open checkboxes (`- [ ]`), optionally filtered by extra words in `rest`.
 */
export function queryOpenTaskNotes(
  db,
  rest = '',
  { folder = '', recursive = true, tag = null, tagged = null, kind = null, limit = 100, offset = 0 } = {}
) {
  const cap = Math.max(1, Math.min(500, Number(limit) || 100));
  const off = Math.max(0, Number(offset) || 0);
  const scopeConds = ['t.done = 0', "t.status = ' '"];
  const scopeParams = [];
  if (folder) {
    if (recursive) {
      scopeConds.push("(f.folder = ? OR f.folder LIKE ? ESCAPE '\\')");
      scopeParams.push(folder, `${escapeSqlLike(folder)}/%`);
    } else {
      scopeConds.push('f.folder = ?');
      scopeParams.push(folder);
    }
  } else if (!recursive) {
    scopeConds.push("f.folder = ''");
  }
  if (kind === 'note') {
    scopeConds.push("f.kind IN ('markdown', 'text')");
  } else if (kind) {
    scopeConds.push('f.kind = ?');
    scopeParams.push(String(kind));
  }
  if (tag) {
    const tLower = String(tag).trim().replace(/^#/, '').toLowerCase();
    scopeConds.push('EXISTS (SELECT 1 FROM tags tg WHERE tg.source_path = f.path AND tg.tag_lower = ?)');
    scopeParams.push(tLower);
  }
  if (tagged) {
    scopeConds.push(tagged.sql);
    scopeParams.push(...tagged.params);
  }
  const extraTerms = rest ? termsOf(rest) : [];
  const rawRows = db.prepare(`
    SELECT f.path, f.folder, f.name, f.ext, f.kind, f.title, f.opening, f.words, f.mtime_ms, f.size,
           f.has_frontmatter, f.tags_json, f.aliases_json,
           t.line AS task_line, t.text AS task_text
    FROM tasks t
    JOIN files f ON f.path = t.source_path
    WHERE ${scopeConds.join(' AND ')}
    ORDER BY f.mtime_ms DESC, f.path ASC, t.line ASC
  `).all(...scopeParams);

  const byPath = new Map();
  for (const r of rawRows) {
    if (extraTerms.length) {
      const hay = fold(`${r.title || ''} \n ${r.task_text || ''}`);
      if (!holds(hay, extraTerms)) continue;
    }
    const existing = byPath.get(r.path);
    if (!existing) byPath.set(r.path, { ...r, _tasks: [r.task_text] });
    else existing._tasks.push(r.task_text);
  }

  const all = [...byPath.values()].map((r) => {
    const first = r._tasks[0] || '';
    const extra = r._tasks.length > 1 ? ` (+${r._tasks.length - 1})` : '';
    const matchText = first ? `${first}${extra}` : '- [ ]';
    delete r._tasks;
    delete r.task_line;
    delete r.task_text;
    return { ...r, match: { text: matchText, start: 0, end: 0 } };
  });

  return { total: all.length, rows: all.slice(off, off + cap) };
}

/**
 * Full-text search over indexed notes using FTS5 (local fallback & direct notes search).
 */
export function querySearchNotes(db, rawQuery, { folder = null, tag = null, limit = 50 } = {}) {
  const q = String(rawQuery || '').trim();
  if (!q) return [];
  const cap = Math.max(1, Math.min(200, Number(limit) || 50));
  const matchExpr = buildFtsMatchExpr(q);
  if (!matchExpr) return [];

  const conditions = ['notes_fts MATCH ?'];
  const params = [matchExpr];

  if (folder) {
    conditions.push("(f.folder = ? OR f.folder LIKE ? ESCAPE '\\')");
    params.push(folder, `${escapeSqlLike(folder)}/%`);
  }
  if (tag) {
    const tLower = String(tag).trim().replace(/^#/, '').toLowerCase();
    conditions.push('EXISTS (SELECT 1 FROM tags t WHERE t.source_path = f.path AND t.tag_lower = ?)');
    params.push(tLower);
  }
  params.push(cap);

  try {
    const rows = db.prepare(`
      SELECT
        f.path,
        f.folder,
        f.name,
        f.ext,
        f.kind,
        f.title,
        f.opening,
        f.words,
        f.mtime_ms AS mtimeMs,
        f.has_frontmatter AS front,
        CASE WHEN f.has_frontmatter THEN coalesce(notes_fts.said, notes_fts.body) ELSE notes_fts.said END AS said,
        CASE WHEN notes_fts.said IS NULL AND NOT f.has_frontmatter THEN snippet(notes_fts, 3, '[[', ']]', '…', 24) END AS snippet,
        bm25(notes_fts, 0.0, 10.0, 5.0, 1.0) AS rank
      FROM notes_fts
      JOIN files f ON f.path = notes_fts.path
      WHERE ${conditions.join(' AND ')}
      ORDER BY rank ASC
      LIMIT ?
    `).all(...params);
    return rows.map(({ said, front, ...r }) => {
      if (!said) return r;
      const m = (front ? saidInside : saidAround)(said, q);
      return { ...r, snippet: m.end > m.start ? `${m.text.slice(0, m.start)}[[${m.text.slice(m.start, m.end)}]]${m.text.slice(m.end)}` : m.text };
    });
  } catch {
    return [];
  }
}

// Filing changes addresses even for sources whose words stay the same.
// Rebuild large lookups off the main thread, in the same write turn as the move.
export async function indexFiling(dir, moves, removed) {
  const db = await openNoteIndex(dir);
  await readFiled(dir, db);
  invalidateCachedLookup(dir);
  if (moves.length > 100 || db.prepare('SELECT 1 FROM files LIMIT 1 OFFSET 2000').get()) {
    if (await readApart(dir, work => work())) return;
  }
  for (const folder of removed) db.prepare('DELETE FROM folders WHERE path = ?').run(folder);
  await applyMoveIndexUpdate(dir, {
    deletedPaths: moves.map(m => m.from), updatedPaths: moves.map(m => m.to),
    addedFolders: [...new Set(moves.map(m => path.posix.dirname(m.to)))],
  });
}
