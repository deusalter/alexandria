import fs from 'node:fs/promises';
import path from 'node:path';
import { displayBook } from '../book-title.mjs';
import crypto from 'node:crypto';
import { EventEmitter } from 'node:events';
import {
  httpError,
  computeSourceHash,
  safeResolve,
  ensureDir,
  atomicWriteFile,
  atomicWriteJson,
} from './common.mjs';
import { enterArchiveRequest, keepArchiveRequest } from '../archive-gate.mjs';
import { readJsonIfExists } from '../fs-atomic.mjs';
import { notifyArchiveChanged } from '../archive.mjs';
import { registerArchiveHook } from '../runtime-hooks.mjs';
import { findDuplicateWork, buildDuplicateWorkIndex } from './works.mjs';
import {
  SUPPORTED_IMPORT_EXTENSIONS,
  detectImportFormat,
  formatImportError,
  importBuffer,
} from './index.mjs';
import {
  importWebPage,
  validateWebUrlSyntax,
  urlDisplayName,
} from './web.mjs';
import { isHighlightFormat } from './highlights.mjs';
import { isSavedPageAssetsDir } from './folder.mjs';
import { belongsInFolder, orderInFolder } from './readers.mjs';
import { heldIn, isWithin, sealFor, standsIn } from './own-queue.mjs';

const SUPPORTED_EXT_SET = new Set(SUPPORTED_IMPORT_EXTENSIONS);
const HTML_SAVED_PAGE_EXTS = new Set(['.html', '.htm', '.xhtml']);
const SKIP_DIRS = new Set(['node_modules', '.git', '__MACOSX']);
const SKIP_FILES = new Set(['thumbs.db', '.ds_store', 'desktop.ini']);
const QUEUE_REL = path.join('.alexandria', 'import-queue.json');
const STAGING_REL = path.join('.alexandria', 'import-staging');

class DuplicateWorkError extends Error {
  constructor(existingWorkId) {
    super('Duplicate work found.');
    this.name = 'DuplicateWorkError';
    this.existingWorkId = existingWorkId;
  }
}

function makeAbortError() {
  const err = new Error('Import was cancelled.');
  err.name = 'AbortError';
  return err;
}

const AWAY_LOOK_MS = 5000;
/** A folder that cannot be reached at all: its disk is not plugged in, or the computer it is on does not answer. */
async function isAway(dir) {
  try {
    await fs.stat(dir);
    return false;
  } catch (err) {
    return err?.code !== 'EACCES' && err?.code !== 'EPERM';
  }
}
/** The folder or library an item is read from, when it is read from where it lies. */
const rootOf = (rec) => (rec.sourcePath && !rec.stagedPath ? rec.sourceRoot || rec.sourceDir : null);

/** What can only be a book, by its name. A text or a page may be a list of highlights: that is known once it is read. */
const isBook = (rec) => Boolean(rec.calibreMeta) || /\.(?:epub|mobi|azw3?|prc|pdf|docx|md|markdown)$/i.test(rec.filename);

/** A disk that falters is asked twice. */
async function readBook(file) {
  try {
    return await fs.readFile(file);
  } catch (err) {
    if (err?.code === 'ENOENT') throw err;
    await new Promise((resolve) => setTimeout(resolve, 1000));
    return fs.readFile(file);
  }
}

function yieldTurn() {
  return new Promise((resolve) => setImmediate(resolve));
}

function compactWorkSummary(work) {
  if (!work || typeof work !== 'object') return undefined;
  const { toc, textIds, description, ...rest } = work;
  return rest;
}

/** Whether a failed file cannot be read at all, so retrying the same bytes can never succeed. */
function isPermanentFileError(rec, err) {
  if (rec.sourceUrl) return false;
  const code = err && typeof err.statusCode === 'number' ? err.statusCode : 0;
  return code === 400 || code === 413 || code === 415 || code === 422;
}

function toPublicItem(rec) {
  const out = {
    id: rec.id,
    filename: rec.filename,
    state: rec.state,
  };
  if (rec.sourceUrl) out.sourceUrl = rec.sourceUrl;
  if (rec.work) out.work = displayBook(rec.work);
  if (rec.highlights) out.highlights = rec.highlights;
  if (rec.marks) out.marks = rec.marks;
  if (rec.same) out.same = rec.same;
  if (rec.same && rec.sameReason) out.sameReason = rec.sameReason;
  if (rec.error) out.error = rec.error;
  if (rec.state === 'failed' && rec.retryable === false) out.retryable = false;
  return out;
}

async function safeUnlink(filePath) {
  if (!filePath) return;
  try {
    await fs.unlink(filePath);
  } catch (err) {
    if (!err || err.code !== 'ENOENT') {
      // ignore cleanup failures
    }
  }
}

async function fileExists(filePath) {
  if (!filePath) return false;
  try {
    const st = await fs.stat(filePath);
    return st.isFile();
  } catch {
    return false;
  }
}

function isInsideRealRoot(realRoot, realTarget) {
  const rel = path.relative(realRoot, realTarget);
  return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel));
}

async function assertInsideArchiveRealpath(archiveDir, targetPath, allowOutsideArchive) {
  if (allowOutsideArchive) return;
  let archiveRealRoot;
  let targetReal;
  try {
    archiveRealRoot = await fs.realpath(archiveDir);
    targetReal = await fs.realpath(targetPath);
  } catch {
    throw httpError(403, 'Import path escapes the archive directory.');
  }
  if (!isInsideRealRoot(archiveRealRoot, targetReal)) {
    throw httpError(403, 'Import path escapes the archive directory.');
  }
}

async function collectFolderFiles(rootDir, { recursive = true, archiveRealRoot = null } = {}) {
  const discovered = [];
  const visitedDirs = new Set();

  async function walk(dir, relPrefix, insideSavedAssets = false) {
    let realDir;
    try {
      realDir = await fs.realpath(dir);
    } catch {
      return;
    }
    if (archiveRealRoot && !isInsideRealRoot(archiveRealRoot, realDir)) return;
    if (visitedDirs.has(realDir)) return;
    visitedDirs.add(realDir);

    let entries;
    try {
      entries = await fs.readdir(dir, { withFileTypes: true });
    } catch {
      return;
    }
    entries.sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' }));

    const resolved = [];
    const siblingHtmlStems = new Set();
    for (const entry of entries) {
      const name = entry.name;
      if (!name || name.startsWith('.')) continue;
      const lower = name.toLowerCase();
      const fullPath = path.join(dir, name);
      const relPath = relPrefix ? `${relPrefix}/${name}` : name;

      let isDir = entry.isDirectory();
      let isFile = entry.isFile();
      if (entry.isSymbolicLink()) {
        try {
          const realEntry = await fs.realpath(fullPath);
          if (archiveRealRoot && !isInsideRealRoot(archiveRealRoot, realEntry)) continue;
          const st = await fs.stat(realEntry);
          isDir = st.isDirectory();
          isFile = st.isFile();
        } catch {
          continue;
        }
      }

      if (isFile) {
        const ext = path.extname(lower);
        if (HTML_SAVED_PAGE_EXTS.has(ext)) {
          siblingHtmlStems.add(lower.slice(0, -ext.length));
        }
      }
      resolved.push({ name, lower, fullPath, relPath, isDir, isFile });
    }

    for (const { name, lower, fullPath, relPath, isDir, isFile } of resolved) {
      if (isDir) {
        if (SKIP_DIRS.has(name) || SKIP_DIRS.has(lower)) continue;
        const childSavedAssets = insideSavedAssets || isSavedPageAssetsDir(name, siblingHtmlStems);
        if (recursive) await walk(fullPath, relPath, childSavedAssets);
        continue;
      }
      if (!isFile) continue;
      if (SKIP_FILES.has(lower)) continue;

      const ext = path.extname(lower);
      if (insideSavedAssets && HTML_SAVED_PAGE_EXTS.has(ext)) continue;
      if (!SUPPORTED_EXT_SET.has(ext) || !(await belongsInFolder(fullPath))) continue;
      discovered.push({ fullPath, relPath, filename: name, ext });
    }
  }

  await walk(rootDir, '');
  return discovered.sort((a, b) => orderInFolder(a.filename) - orderInFolder(b.filename));
}

/** Where a book that came is, for the index. Its marks too: read in again, they go along with their words, or wait for them. */
export const placesOf = (work) => (work?.id ? [`books/${work.id}`, `notes/${work.id}.jsonl`] : ['books', 'notes']);

export class ImportQueue extends EventEmitter {
  constructor(archiveDir) {
    super();
    this.stoppedUploads = new Set();
    this.setMaxListeners(100);
    this.archiveDir = path.resolve(archiveDir);
    this.queueFile = path.join(this.archiveDir, QUEUE_REL);
    this.stagingDir = path.join(this.archiveDir, STAGING_REL);
    this.records = [];
    this.loaded = false;
    this.notOurs = new Set();
    this.loadPromise = null;
    this.processing = false;
    this.activeAbort = null;
    this.activeItemId = null;
    this.activeCommitted = false;
    this.activeDonePromise = null;
    this.closed = false;
    this.saveChain = Promise.resolve();
    this.persistTimer = null;
    this.persistDirtyCount = 0;
    this.pendingUnlinks = [];
    this.preservedStaging = new Set();
    this.dupIndex = null;
    this.seq = 0;
    this.awayRoots = new Set();
    this.awayTimer = null;
    this.awayLookMs = AWAY_LOOK_MS;
  }

  async ensureLoaded() {
    if (this.loaded) return;
    if (!this.loadPromise) {
      this.loadPromise = this._loadFromDisk();
    }
    await this.loadPromise;
  }

  _toStoredPath(p) {
    if (!p || typeof p !== 'string') return null;
    const abs = path.resolve(p);
    const rel = path.relative(this.archiveDir, abs);
    if (rel && !rel.startsWith('..') && !path.isAbsolute(rel)) {
      return rel.split(path.sep).join('/');
    }
    return abs;
  }

  _fromStoredPath(p) {
    if (!p || typeof p !== 'string') return null;
    return path.isAbsolute(p) ? p : path.resolve(this.archiveDir, p);
  }

  async _loadFromDisk() {
    let raw = null;
    let queueFileTrusted = false;
    let queueFileCorrupt = false;
    try {
      const txt = await fs.readFile(this.queueFile, 'utf8');
      const parsed = JSON.parse(txt);
      if (parsed && typeof parsed === 'object' && Array.isArray(parsed.items)) {
        raw = parsed;
        queueFileTrusted = true;
      } else {
        queueFileCorrupt = true;
      }
    } catch (err) {
      if (err && err.code === 'ENOENT') {
        queueFileTrusted = true;
      } else {
        queueFileCorrupt = true;
      }
    }
    if (queueFileCorrupt) {
      // Preserve a copy of the unreadable queue file in .trash/ and remember every existing
      // staged file so a later enqueue + restart never sweeps uploads from the damaged queue.
      try {
        const trashDir = safeResolve(this.archiveDir, '.trash');
        await ensureDir(trashDir);
        const backupPath = path.join(trashDir, `import-queue.corrupt-${Date.now()}.json`);
        await fs.copyFile(this.queueFile, backupPath);
      } catch {
        // best-effort backup
      }
      try {
        const stagedEntries = await fs.readdir(this.stagingDir, { withFileTypes: true });
        for (const e of stagedEntries) {
          if (e.isFile()) this.preservedStaging.add(e.name.toLowerCase());
        }
      } catch {
        // staging dir may not exist
      }
    }
    if (raw && Array.isArray(raw.preservedStaging)) {
      for (const name of raw.preservedStaging) {
        if (typeof name === 'string' && name.trim()) {
          this.preservedStaging.add(name.trim().toLowerCase());
        }
      }
    }
    await ensureDir(this.archiveDir); // a folder that is made only later could not be told from another one
    this.sealOf = await sealFor(this.archiveDir);
    const items = raw && Array.isArray(raw.items) ? raw.items : [];
    const validStates = new Set(['waiting', 'reading', 'done', 'same', 'failed', 'cancelled']);
    let dirty = false;

    for (const r of items) {
      if (!r || typeof r !== 'object' || typeof r.id !== 'string' || typeof r.filename !== 'string') {
        continue;
      }
      const rec = {
        id: r.id,
        filename: r.filename,
        ...(typeof r.filenameHint === 'string' && r.filenameHint ? { filenameHint: r.filenameHint } : {}),
        state: validStates.has(r.state) ? r.state : 'failed',
        work: r.work || undefined,
        same: typeof r.same === 'string' ? r.same : undefined,
        sameReason: typeof r.sameReason === 'string' ? r.sameReason : undefined,
        error: typeof r.error === 'string' ? r.error : undefined,
        retryable: r.retryable === false ? false : undefined,
        stagedPath: await heldIn(this.stagingDir, this._fromStoredPath(r.stagedPath)),
        sourcePath: this._fromStoredPath(r.sourcePath),
        sourceDir: this._fromStoredPath(r.sourceDir),
        sourceRoot: this._fromStoredPath(r.sourceRoot),
        otherFormats: r.otherFormats && Array.isArray(r.otherFormats.formats) ? r.otherFormats : undefined,
        sourceUrl: typeof r.sourceUrl === 'string' ? r.sourceUrl : null,
        fetchedFinalUrl: typeof r.fetchedFinalUrl === 'string' ? r.fetchedFinalUrl : null,
        collections: Array.isArray(r.collections) ? r.collections : [],
        calibreMeta: r.calibreMeta && typeof r.calibreMeta === 'object' ? r.calibreMeta : null,
        mode: r.mode || 'normal',
        replaceWorkId: typeof r.replaceWorkId === 'string' ? r.replaceWorkId : null,
      };
      if (!(typeof r.seal === 'string' && r.seal === this.sealOf(rec)) && !(await isWithin(this.archiveDir, rec))) {
        Object.assign(rec, { sourcePath: null, sourceDir: null, sourceRoot: null, otherFormats: undefined });
        if (rec.calibreMeta) rec.calibreMeta = { ...rec.calibreMeta, coverPath: null };
        if (!rec.stagedPath) this.notOurs.add(rec.id); // said when its turn comes: its book may be here already
        dirty = true;
      }
      // Never auto-fetch a web URL on restart: a web fetch only starts when the person asks.
      if (rec.sourceUrl && (rec.state === 'reading' || rec.state === 'waiting')) {
        rec.state = 'failed';
        rec.error = 'Saving this web page stopped before finishing. Try again if you still want it.';
        dirty = true;
      } else if (rec.state === 'reading') {
        // Always route back through 'waiting' so _processOne can check _findExistingByQueueId
        // even if the staged upload file was already unlinked after the book committed.
        rec.state = 'waiting';
        dirty = true;
      }
      this.records.push(rec);
    }

    // Sweep orphaned staging files/stale build folders ONLY when import-queue.json was absent or parsed cleanly,
    // and mark `loaded = true` strictly AFTER sweeping so no concurrent enqueueBuffer can race with the sweep.
    if (queueFileTrusted) {
      await this._sweepOrphanedStaging().catch(() => {});
    }
    this.loaded = true;
    if (dirty) await this._persist();
    if (this.records.some((r) => r.state === 'waiting')) {
      this._kickWorker();
    }
  }

  async _sweepOrphanedStaging() {
    if (!(await standsIn(path.dirname(this.stagingDir), this.stagingDir))) return;
    let entries;
    try {
      entries = await fs.readdir(this.stagingDir, { withFileTypes: true });
    } catch {
      return;
    }
    const referenced = new Set();
    for (const r of this.records) {
      if (r.stagedPath) referenced.add(path.resolve(r.stagedPath).toLowerCase());
    }
    const now = Date.now();
    for (const e of entries) {
      const full = path.resolve(this.stagingDir, e.name);
      if (e.isFile()) {
        if (this.preservedStaging.has(e.name.toLowerCase())) continue;
        if (!referenced.has(full.toLowerCase())) {
          await safeUnlink(full);
        }
      } else if (e.isDirectory() && e.name.startsWith('build-')) {
        const st = await fs.stat(full).catch(() => null);
        if (st && now - st.mtimeMs > 60_000) {
          await fs.rm(full, { recursive: true, force: true }).catch(() => {});
        }
      }
    }
  }

  _nextId() {
    this.seq += 1;
    return `imp-${Date.now()}-${this.seq}-${crypto.randomBytes(2).toString('hex')}`;
  }

  _persist({ allowWhenClosed = false } = {}) {
    if (this.persistTimer) {
      clearTimeout(this.persistTimer);
      this.persistTimer = null;
    }
    this.persistDirtyCount = 0;
    const toUnlink = this.pendingUnlinks.length > 0 ? this.pendingUnlinks.splice(0) : [];
    const snapshot = {
      version: 1,
      ...(this.preservedStaging.size > 0 ? { preservedStaging: [...this.preservedStaging] } : {}),
      items: this.records.map((r) => ({
        ...r,
        stagedPath: this._toStoredPath(r.stagedPath),
        sourcePath: this._toStoredPath(r.sourcePath),
        sourceDir: this._toStoredPath(r.sourceDir),
        sourceRoot: this._toStoredPath(r.sourceRoot),
        seal: this.sealOf?.(r) ?? undefined,
      })),
    };
    const write = async () => {
      if (this.closed && !allowWhenClosed) return;
      await ensureDir(path.dirname(this.queueFile));
      await atomicWriteJson(this.queueFile, snapshot);
      // Unlink staged files strictly AFTER the updated queue state is safely on disk
      for (const p of toUnlink) await safeUnlink(p);
    };
    const next = this.saveChain.then(write, write);
    this.saveChain = next.catch(() => {});
    return next;
  }

  _queueStagedUnlink(stagedPath) {
    if (stagedPath) this.pendingUnlinks.push(stagedPath);
  }

  _schedulePersist() {
    // The whole list is written each time, and a book that came is known by its own folder too: a long one is written less often.
    const many = this.records.length > 200;
    this.persistDirtyCount += 1;
    if (this.persistDirtyCount >= (many ? 50 : 10)) {
      return this._persist();
    }
    if (!this.persistTimer) {
      this.persistTimer = setTimeout(() => {
        this.persistTimer = null;
        if (!this.closed && this.persistDirtyCount > 0) {
          this._persist().catch(() => {});
        }
      }, many ? 3000 : 250);
      this.persistTimer.unref();
    }
    return Promise.resolve();
  }

  async _booksDirNames() {
    const booksDir = safeResolve(this.archiveDir, 'books');
    try {
      const entries = await fs.readdir(booksDir, { withFileTypes: true });
      const names = [];
      for (const e of entries) {
        if (e.isDirectory() && !e.name.startsWith('.')) names.push(e.name);
      }
      names.sort();
      return names;
    } catch {
      return [];
    }
  }

  async _ensureDupIndex() {
    const names = await this._booksDirNames();
    const dirSig = names.join('\n');
    if (!this.dupIndex || this.dupIndex.dirSig !== dirSig) {
      this.dupIndex = await buildDuplicateWorkIndex(this.archiveDir);
      this.dupIndex.dirSet = new Set(names);
      this.dupIndex.dirSig = dirSig;
    }
    return this.dupIndex;
  }

  _recordWorkInDupIndex(work, { isNewDir }) {
    if (!work || !work.id || !this.dupIndex) return;
    this.dupIndex.add(work, { isNewDir });
    if (this.dupIndex.dirSet) {
      this.dupIndex.dirSet.add(work.id);
      this.dupIndex.dirSig = [...this.dupIndex.dirSet].sort().join('\n');
    }
  }

  async _findDuplicateFast(query) {
    const idx = await this._ensureDupIndex();
    const hit = idx.find(query);
    if (!hit || !hit.match) return null;
    const metaPath = safeResolve(this.archiveDir, 'books', hit.match.id, 'meta.json');
    if (await fileExists(metaPath)) return hit;
    this.dupIndex = null;
    return findDuplicateWork(this.archiveDir, query);
  }

  async _findExistingByQueueId(queueId) {
    const idx = await this._ensureDupIndex();
    const hit = idx.findByQueueId(queueId);
    if (!hit) return null;
    const metaPath = safeResolve(this.archiveDir, 'books', hit.id, 'meta.json');
    const fresh = await readJsonIfExists(metaPath, null).catch(() => null);
    if (fresh && fresh.importQueueId === queueId) return fresh;
    this.dupIndex = null;
    return null;
  }

  _emitItem(rec) {
    this.emit('change', { type: 'item', item: toPublicItem(rec) });
    if (this.awayRoots.size) this._emitAway();
  }

  _emitRemoved(id) {
    this.emit('change', { type: 'removed', id });
    if (this.awayRoots.size) this._emitAway();
  }

  _emitSnapshot() {
    this.emit('change', { type: 'snapshot', items: this.records.map(toPublicItem), away: this._away() });
  }

  async list() {
    await this.ensureLoaded();
    return { items: this.records.map(toPublicItem), away: this._away() };
  }

  /** The folders that are not there now, by name, each with how many items wait for it, and whether all of those are books. */
  _away() {
    return [...this.awayRoots]
      .map((root) => {
        const waiting = this.records.filter((r) => r.state === 'waiting' && rootOf(r) === root);
        return { name: path.basename(root) || root, count: waiting.length, books: waiting.every(isBook) };
      })
      .filter((a) => a.count > 0);
  }

  _emitAway() {
    this.emit('change', { type: 'away', away: this._away() });
  }

  /** A folder that was read just now is there: what waited for it goes on. */
  _isThere(root) {
    if (this.awayRoots.delete(root)) this._emitAway();
  }

  /** When the disk of an item is gone, the item waits for it, with all the others from there. */
  async _waitsForDisk(rec) {
    const root = rootOf(rec);
    if (!root || !(await isAway(root))) return false;
    this.awayRoots.add(root);
    this._lookForDisks();
    return true;
  }

  /** The book is here, with its details. Only its cover is still to come. */
  async _coverWaits(rec) {
    if (!(await this._waitsForDisk(rec))) return false;
    rec.calibreMeta = { coverPath: rec.calibreMeta.coverPath, onlyCover: true };
    return true;
  }

  _lookForDisks() {
    if (this.awayTimer || this.closed || !this.awayRoots.size) return;
    this.awayTimer = setTimeout(async () => {
      const before = this.awayRoots.size;
      for (const root of [...this.awayRoots]) {
        const asked = this.records.some((r) => r.state === 'waiting' && rootOf(r) === root);
        if (!asked || !(await isAway(root))) this.awayRoots.delete(root);
      }
      this.awayTimer = null;
      if (this.closed) return;
      if (this.awayRoots.size !== before) {
        this._emitAway();
        if (this._next()) this._kickWorker();
      }
      this._lookForDisks();
    }, this.awayLookMs);
    this.awayTimer.unref();
  }

  _next() {
    return this.records.find((r) => r.state === 'waiting' && !this.awayRoots.has(rootOf(r)));
  }

  /** When the best format of a book in Calibre cannot be read, the next one is taken. The first error is the one that is said. */
  async _takeNextFormat(rec, err) {
    if (!rec.otherFormats || this.activeCommitted) return false;
    const { relPath, at = 0, first, formats, said } = rec.otherFormats;
    const { locateFormat } = await import('./calibre.mjs');
    for (let i = at; i < formats.length; i++) {
      const file = await locateFormat(rec.sourceRoot, relPath, formats[i]).catch(() => null);
      if (!file) continue;
      rec.otherFormats = { relPath, formats, at: i + 1, first: first || { filePath: rec.sourcePath, filename: rec.filename }, said: said || formatImportError(err, rec.filename) };
      rec.sourcePath = file.filePath;
      rec.filename = file.importFilename;
      return true;
    }
    if (first) {
      rec.sourcePath = first.filePath;
      rec.filename = first.filename;
      rec.otherFormats = { relPath, formats };
      rec.error = said;
    }
    return false;
  }

  async _hasSource(rec) {
    if (rec.sourceUrl || (await fileExists(rec.stagedPath))) return true;
    if (!(await fileExists(rec.sourcePath))) return this._waitsForDisk(rec);
    this._isThere(rootOf(rec));
    return true;
  }

  async enqueueBuffer(buffer, filename, { collections = [], upload, relPath = null } = {}) {
    await this.ensureLoaded();
    const buf = Buffer.isBuffer(buffer) ? buffer : Buffer.from(buffer || '');
    const rawName = String(filename || 'book.epub').trim() || 'book.epub';
    const cleanName = path.basename(rawName);
    const rawHint = typeof relPath === 'string' && relPath.trim() ? relPath.trim() : (/[\\/]/.test(rawName) ? rawName : '');
    const filenameHint = rawHint && !rawHint.includes('\0') ? rawHint.replace(/^[\\/]+/, '').slice(0, 512) : null;
    const id = this._nextId();

    await ensureDir(this.stagingDir);
    const ext = path.extname(cleanName).toLowerCase().replace(/[^a-z0-9.]/g, '') || '.bin';
    const stagedPath = path.join(this.stagingDir, `${id}${ext}`);
    if (upload && this.stoppedUploads.has(upload)) return null;
    await atomicWriteFile(stagedPath, buf);
    // Stop can arrive while these bytes are being staged. Nothing has been published yet.
    if (upload && this.stoppedUploads.has(upload)) {
      await fs.rm(stagedPath, { force: true });
      return null;
    }

    const rec = {
      id,
      filename: cleanName,
      ...(filenameHint ? { filenameHint } : {}),
      state: 'waiting',
      stagedPath,
      sourcePath: null,
      sourceDir: null,
      collections: Array.isArray(collections)
        ? collections.map((c) => String(c || '').trim()).filter(Boolean)
        : [],
      mode: 'normal',
      replaceWorkId: null,
    };

    this.records.push(rec);
    await this._persist();
    this._emitItem(rec);
    this._kickWorker();
    return toPublicItem(rec);
  }

  async enqueuePath(filePath, { collections = [], allowOutsideArchive = false } = {}) {
    await this.ensureLoaded();
    if (!filePath || typeof filePath !== 'string' || !filePath.trim() || filePath.includes('\0')) {
      throw httpError(400, 'Import path must be a non-empty string.');
    }
    const resolved = allowOutsideArchive ? path.resolve(filePath) : safeResolve(this.archiveDir, filePath);
    let stat;
    try {
      stat = await fs.stat(resolved);
    } catch (err) {
      if (err && err.code === 'ENOENT') {
        throw httpError(404, 'File could not be found. Check that it was not moved.');
      }
      throw err;
    }

    if (stat.isDirectory()) {
      const folderRes = await this.enqueueFolder(filePath, { collections, allowOutsideArchive });
      return folderRes.items;
    }
    if (!stat.isFile()) {
      throw httpError(400, 'Path does not point to a readable file.');
    }
    await assertInsideArchiveRealpath(this.archiveDir, resolved, allowOutsideArchive);

    const cleanName = path.basename(resolved);
    const id = this._nextId();
    const rec = {
      id,
      filename: cleanName,
      state: 'waiting',
      stagedPath: null,
      sourcePath: resolved,
      sourceDir: path.dirname(resolved),
      sourceRoot: path.dirname(resolved),
      collections: Array.isArray(collections)
        ? collections.map((c) => String(c || '').trim()).filter(Boolean)
        : [],
      mode: 'normal',
      replaceWorkId: null,
    };

    this.records.push(rec);
    this._isThere(rec.sourceRoot);
    await this._persist();
    this._emitItem(rec);
    this._kickWorker();
    return [toPublicItem(rec)];
  }

  async enqueueFolder(folderPath, { collections = null, recursive = true, allowOutsideArchive = false } = {}) {
    await this.ensureLoaded();
    if (!folderPath || typeof folderPath !== 'string' || !folderPath.trim() || folderPath.includes('\0')) {
      throw httpError(400, 'Folder path must be a non-empty string.');
    }
    const resolvedFolder = allowOutsideArchive
      ? path.resolve(folderPath)
      : safeResolve(this.archiveDir, folderPath);
    let stat;
    try {
      stat = await fs.stat(resolvedFolder);
    } catch (err) {
      if (err && err.code === 'ENOENT') {
        throw httpError(404, 'Folder could not be found.');
      }
      throw err;
    }
    if (!stat.isDirectory()) {
      throw httpError(400, 'Path is not a folder.');
    }
    await assertInsideArchiveRealpath(this.archiveDir, resolvedFolder, allowOutsideArchive);
    const archiveRealRoot = allowOutsideArchive ? null : await fs.realpath(this.archiveDir);

    const folderName = path.basename(resolvedFolder);
    const resolvedCollections = Array.isArray(collections)
      ? collections.map((c) => String(c || '').trim()).filter(Boolean)
      : (folderName ? [folderName] : []);
    const collection = resolvedCollections[0] || folderName || '';

    const files = await collectFolderFiles(resolvedFolder, {
      recursive: recursive !== false,
      archiveRealRoot,
    });
    const added = [];
    for (const file of files) {
      const id = this._nextId();
      const rec = {
        id,
        filename: file.filename,
        state: 'waiting',
        stagedPath: null,
        sourcePath: file.fullPath,
        sourceDir: path.dirname(file.fullPath),
        sourceRoot: resolvedFolder,
        collections: [...resolvedCollections],
        mode: 'normal',
        replaceWorkId: null,
      };
      this.records.push(rec);
      added.push(rec);
    }
    this._isThere(resolvedFolder);

    await this._persist();
    for (const rec of added) {
      this._emitItem(rec);
    }
    if (this._next()) this._kickWorker(); // also when nothing new was in it: others may have waited for it

    return {
      collection,
      total: added.length,
      items: added.map(toPublicItem),
    };
  }

  async enqueueUrl(rawUrl, { collections = [], _testNetwork = null } = {}) {
    await this.ensureLoaded();
    const { parsed } = validateWebUrlSyntax(rawUrl, { _testNetwork });
    const id = this._nextId();
    const rec = {
      id,
      filename: urlDisplayName(parsed.href),
      state: 'waiting',
      stagedPath: null,
      sourcePath: null,
      sourceDir: null,
      sourceUrl: parsed.href,
      fetchedFinalUrl: null,
      collections: Array.isArray(collections) ? collections.filter(Boolean) : [],
      mode: 'normal',
      replaceWorkId: null,
    };
    if (_testNetwork) {
      // Kept only in memory on the queue instance (never serialized to disk)
      if (!this._testNetworks) this._testNetworks = new Map();
      this._testNetworks.set(id, _testNetwork);
    }
    this.records.push(rec);
    await this._persist();
    this._emitItem(rec);
    this._kickWorker();
    return toPublicItem(rec);
  }

  /** The Calibre books that wait here or are being read, by their keys. */
  async comingFromCalibre() {
    await this.ensureLoaded();
    return new Set(this.records.filter((r) => (r.state === 'waiting' || r.state === 'reading') && r.calibreMeta?.calibreKey).map((r) => r.calibreMeta.calibreKey));
  }

  async enqueueCalibreEntries(entries) {
    await this.ensureLoaded();
    if (!Array.isArray(entries) || entries.length === 0) return [];
    const added = [];
    for (const entry of entries) {
      if (!entry || typeof entry.filePath !== 'string' || !entry.filePath) continue;
      const id = this._nextId();
      const rec = {
        id,
        filename: String(entry.filename || path.basename(entry.filePath)),
        state: 'waiting',
        stagedPath: null,
        sourcePath: entry.filePath,
        sourceDir: path.dirname(entry.filePath),
        sourceRoot: entry.root || path.dirname(entry.filePath),
        otherFormats: entry.root && entry.otherFormats?.length ? { relPath: entry.relPath, formats: entry.otherFormats } : undefined,
        collections: Array.isArray(entry.collections)
          ? entry.collections.map((c) => String(c || '').trim()).filter(Boolean)
          : [],
        calibreMeta: entry.calibreMeta || null,
        mode: 'normal',
        replaceWorkId: null,
      };
      this.records.push(rec);
      added.push(rec);
    }
    for (const rec of added) this._isThere(rec.sourceRoot);
    if (added.length > 0) {
      await this._persist();
      for (const rec of added) this._emitItem(rec);
      this._kickWorker();
    }
    return added.map(toPublicItem);
  }

  async act(id, action) {
    await this.ensureLoaded();
    const idx = this.records.findIndex((r) => r.id === id);
    if (idx === -1) {
      throw httpError(404, 'Import item not found.');
    }
    const rec = this.records[idx];
    const cleanAction = String(action || '').trim().toLowerCase();

    if (cleanAction === 'cancel') {
      if (rec.state === 'waiting') {
        rec.state = 'cancelled';
        rec.error = undefined;
        await this._persist();
        this._emitItem(rec);
      } else if (rec.state === 'reading') {
        if (this.activeItemId === rec.id) {
          if (!this.activeCommitted && this.activeAbort) {
            this.activeAbort.abort();
          }
          if (this.activeDonePromise) {
            await this.activeDonePromise;
          }
        } else {
          rec.state = 'cancelled';
          rec.error = undefined;
          await this._persist();
          this._emitItem(rec);
        }
      }
      return { item: toPublicItem(rec) };
    }

    if (cleanAction === 'retry') {
      if (rec.state !== 'failed' && rec.state !== 'cancelled') {
        throw httpError(400, 'Only failed or cancelled imports can be retried.');
      }
      if (!(await this._hasSource(rec))) {
        throw httpError(400, 'The original file is no longer available. Add it again.');
      }
      rec.state = 'waiting';
      rec.error = undefined;
      rec.retryable = undefined;
      rec.same = undefined;
      rec.sameReason = undefined;
      await this._persist();
      this._emitItem(rec);
      this._kickWorker();
      return { item: toPublicItem(rec) };
    }

    if (cleanAction === 'replace') {
      if (rec.state !== 'same' || !rec.same) {
        throw httpError(400, 'Only duplicate items can replace an existing book.');
      }
      if (!(await this._hasSource(rec))) {
        throw httpError(400, 'The file is no longer available. Add it again.');
      }
      rec.mode = 'replace';
      rec.replaceWorkId = rec.same;
      rec.same = undefined;
      rec.sameReason = undefined;
      rec.error = undefined;
      rec.state = 'waiting';
      await this._persist();
      this._emitItem(rec);
      this._kickWorker();
      return { item: toPublicItem(rec) };
    }

    if (cleanAction === 'keep-both') {
      if (rec.state !== 'same') {
        throw httpError(400, 'Only duplicate items can be kept alongside the existing book.');
      }
      if (!(await this._hasSource(rec))) {
        throw httpError(400, 'The file is no longer available. Add it again.');
      }
      rec.mode = 'keep-both';
      rec.replaceWorkId = null;
      rec.same = undefined;
      rec.sameReason = undefined;
      rec.error = undefined;
      rec.state = 'waiting';
      await this._persist();
      this._emitItem(rec);
      this._kickWorker();
      return { item: toPublicItem(rec) };
    }

    if (cleanAction === 'dismiss') {
      if (rec.state === 'reading' && this.activeItemId === rec.id) {
        if (!this.activeCommitted && this.activeAbort) {
          this.activeAbort.abort();
        }
        if (this.activeDonePromise) {
          await this.activeDonePromise;
        }
      }
      const wasDone = rec.state === 'done';
      const curIdx = this.records.findIndex((r) => r.id === rec.id);
      if (curIdx !== -1) this.records.splice(curIdx, 1);
      this._queueStagedUnlink(rec.stagedPath);
      const hasMoreWaiting = this.processing && this.records.some((r) => r.state === 'waiting');
      if (wasDone && hasMoreWaiting) {
        await this._schedulePersist();
      } else {
        await this._persist();
      }
      this._emitRemoved(rec.id);
      return { ok: true, id: rec.id };
    }

    throw httpError(400, 'Action must be cancel, retry, replace, keep-both, or dismiss.');
  }

  async cancelAllWaiting({ includeReading = false, dismiss = false, upload } = {}) {
    if (typeof upload === 'string' && upload.length > 0 && upload.length <= 64) {
      this.stoppedUploads.add(upload);
      if (this.stoppedUploads.size > 1024) this.stoppedUploads.delete(this.stoppedUploads.values().next().value);
    }
    await this.ensureLoaded();
    let cancelled = 0;
    let dismissed = 0;
    const touched = [];

    let waitReading = null;
    const remaining = [];
    for (const rec of this.records) {
      if (rec.state === 'waiting') {
        rec.state = 'cancelled';
        rec.error = undefined;
        cancelled += 1;
        if (dismiss) {
          dismissed += 1;
          this._queueStagedUnlink(rec.stagedPath);
          continue;
        }
        touched.push(rec);
      } else if (dismiss && rec.state === 'cancelled') {
        dismissed += 1;
        this._queueStagedUnlink(rec.stagedPath);
        continue;
      } else if (includeReading && rec.state === 'reading') {
        if (this.activeItemId === rec.id && !this.activeCommitted && this.activeAbort) {
          this.activeAbort.abort();
          waitReading = { rec, done: this.activeDonePromise };
        }
      }
      remaining.push(rec);
    }
    if (this.awayRoots.size) { // nothing waits for them now
      this.awayRoots.clear();
      this._emitAway();
    }

    if (dismiss && dismissed > 0) {
      this.records = remaining;
      await this._persist();
      this._emitSnapshot();
    } else if (touched.length > 0) {
      await this._persist();
      if (touched.length > 50) {
        this._emitSnapshot();
      } else {
        for (const rec of touched) {
          this._emitItem(rec);
        }
      }
    }

    if (waitReading && waitReading.done) {
      await waitReading.done;
      if (waitReading.rec.state === 'cancelled') {
        cancelled += 1;
        if (dismiss) {
          const idx = this.records.indexOf(waitReading.rec);
          if (idx !== -1) {
            this.records.splice(idx, 1);
            dismissed += 1;
            this._queueStagedUnlink(waitReading.rec.stagedPath);
            await this._persist();
            this._emitSnapshot();
          }
        }
      }
    }

    return { cancelled, dismissed, items: this.records.map(toPublicItem) };
  }

  _kickWorker() {
    if (this.processing || this.closed) return;
    this.processing = true;
    // Held while books come in, so the archive is not restored under them. Taken at once when the request that
    // queued the book is still open, so a restore asked for during an upload does not slip in between.
    const kept = keepArchiveRequest(this.archiveDir);
    setImmediate(async () => {
      const leave = kept || await enterArchiveRequest(this.archiveDir);
      this._drain().finally(async () => {
        this.dupIndex = null;
        if (!this.closed && this.persistDirtyCount > 0) {
          await this._persist().catch(() => {});
        }
        this.processing = false;
        if (!this.closed && this._next()) {
          this._kickWorker();
        }
        leave();
      });
    });
  }

  async _drain() {
    while (!this.closed) {
      const rec = this._next();
      if (!rec) break;
      await yieldTurn();
      if (this.closed || rec.state !== 'waiting') continue;
      await this._processOne(rec);
      await yieldTurn();
    }
  }

  async _processOne(rec) {
    const controller = new AbortController();
    let resolveDone;
    const donePromise = new Promise((resolve) => { resolveDone = resolve; });
    this.activeAbort = controller;
    this.activeItemId = rec.id;
    this.activeCommitted = false;
    this.activeDonePromise = donePromise;

    rec.state = 'reading';
    rec.error = undefined;
    rec.retryable = undefined;
    this._emitItem(rec);

    try {
      await yieldTurn();
      if (controller.signal.aborted || rec.state !== 'reading') {
        throw makeAbortError();
      }

      // Crash-after-write recovery: if this exact queue item already committed its book before
      // a shutdown/restart (prior to queue persistence), finish as 'done' instead of asking 'same'.
      const alreadyCommitted = await this._findExistingByQueueId(rec.id);
      if (alreadyCommitted) {
        this.activeCommitted = true;
        let finalWork = alreadyCommitted;
        if (rec.calibreMeta && (rec.calibreMeta.onlyCover || !alreadyCommitted.calibreKey)) {
          const { applyCalibreMetadata } = await import('./calibre.mjs');
          const updated = await applyCalibreMetadata(this.archiveDir, alreadyCommitted.id, rec.calibreMeta, {
            preserveExisting: rec.mode === 'replace',
            coverLost: () => this._coverWaits(rec),
          });
          if (updated) finalWork = updated;
        }
        this._recordWorkInDupIndex(finalWork, { isNewDir: false });
        await notifyArchiveChanged(this.archiveDir, placesOf(finalWork)).catch(() => {});
        const oldStaged = rec.stagedPath;
        rec.state = 'done';
        rec.work = compactWorkSummary(finalWork);
        rec.highlights = undefined;
        rec.calibreMeta = null;
        rec.same = undefined;
        rec.sameReason = undefined;
        rec.error = undefined;
        rec.stagedPath = null;
        this._queueStagedUnlink(oldStaged);
        const hasMoreWaiting = this.records.some((r) => r.state === 'waiting');
        if (hasMoreWaiting) await this._schedulePersist();
        else await this._persist();
        if (this.records.includes(rec)) this._emitItem(rec);
        return;
      }

      // Only its cover was to come, and you have deleted the book meanwhile. It is not added again.
      if (rec.calibreMeta?.onlyCover) {
        this.records = this.records.filter((r) => r !== rec);
        await this._persist();
        this._emitRemoved(rec.id);
        return;
      }

      if (rec.sourceUrl) {
        let prefetchedHtmlBuffer = null;
        if (rec.stagedPath && (await fileExists(rec.stagedPath))) {
          prefetchedHtmlBuffer = await fs.readFile(rec.stagedPath).catch(() => null);
        }
        const testNet = this._testNetworks ? this._testNetworks.get(rec.id) || null : null;
        const webRes = await importWebPage(this.archiveDir, rec.sourceUrl, {
          signal: controller.signal,
          collections: rec.collections,
          ...(rec.mode === 'replace' && rec.replaceWorkId ? { replaceWorkId: rec.replaceWorkId } : {}),
          ...(rec.mode === 'keep-both' ? { forceNewId: true } : {}),
          ...(prefetchedHtmlBuffer && rec.fetchedFinalUrl
            ? { _prefetchedHtmlBuffer: prefetchedHtmlBuffer, _prefetchedFinalUrl: rec.fetchedFinalUrl }
            : {}),
          ...(testNet ? { _testNetwork: testNet } : {}),
          onCommit: () => {
            this.activeCommitted = true;
          },
        });

        if (webRes && webRes.duplicate && webRes.existing) {
          // Stage the fetched HTML snapshot so Replace / Keep both uses what was just fetched without re-fetching.
          if (webRes.htmlBuffer && !rec.stagedPath) {
            await ensureDir(this.stagingDir);
            const stageFile = safeResolve(this.stagingDir, `${rec.id}.html`);
            await atomicWriteFile(stageFile, webRes.htmlBuffer);
            rec.stagedPath = stageFile;
          }
          rec.fetchedFinalUrl = webRes.finalUrl || rec.fetchedFinalUrl;
          rec.state = 'same';
          rec.same = webRes.existing.id;
          rec.sameReason = webRes.reason || 'changed';
          rec.error = undefined;
          await this._persist();
          this._emitItem(rec);
          return;
        }

        if (webRes && webRes.work && webRes.work.id) {
          this._recordWorkInDupIndex(webRes.work, { isNewDir: rec.mode !== 'replace' });
        }
        await notifyArchiveChanged(this.archiveDir, placesOf(webRes?.work)).catch(() => {});
        const oldStaged = rec.stagedPath;
        rec.state = 'done';
        rec.work = compactWorkSummary(webRes.work);
        rec.same = undefined;
        rec.sameReason = undefined;
        rec.error = undefined;
        rec.stagedPath = null;
        this._queueStagedUnlink(oldStaged);
        if (this._testNetworks) this._testNetworks.delete(rec.id);

        await this._persist();
        if (this.records.includes(rec)) {
          this._emitItem(rec);
        }
        return;
      }

      const readTarget = rec.stagedPath || rec.sourcePath;
      if (!readTarget) {
        if (this.notOurs.has(rec.id)) throw httpError(404, 'This file is not in your archive. Add it again if you still want it.');
        throw httpError(404, 'File could not be found. Check that it was not moved.');
      }
      let buf;
      try {
        buf = await readBook(readTarget);
      } catch (err) {
        if (err && err.code === 'ENOENT') {
          throw httpError(404, 'File could not be found. Check that it was not moved.');
        }
        throw err;
      }

      if (controller.signal.aborted || rec.state !== 'reading') {
        throw makeAbortError();
      }

      if (buf.length === 0) {
        throw httpError(400, 'This file is empty. Choose a file with readable text.');
      }

      const fmt = detectImportFormat(rec.filename, buf);
      const isHighlights = isHighlightFormat(fmt);

      // Fast O(1) exact-file duplicate check before expensive parsing (never blocks the queue!)
      // Highlight files deduplicate per highlight inside importHighlightsBuffer.
      const sourceHash = computeSourceHash(buf);
      if (fmt && !isHighlights && rec.mode === 'normal') {
        const exactDup = await this._findDuplicateFast({ sourceHash });
        if (exactDup && exactDup.match) {
          throw new DuplicateWorkError(exactDup.match.id);
        }
      }

      const importOptions = {
        signal: controller.signal,
        collections: rec.collections,
        sourceDir: rec.sourceDir || undefined,
        _sourceDir: rec.sourceDir || undefined,
        ...(isHighlights && rec.sourcePath ? { sourcePath: rec.sourcePath } : {}),
        ...(isHighlights && rec.filenameHint ? { filenameHint: rec.filenameHint } : {}),
        ...(rec.mode === 'replace' && rec.replaceWorkId ? { replaceWorkId: rec.replaceWorkId } : {}),
        ...(rec.mode === 'keep-both' ? { forceNewId: true } : {}),
        ...(rec.mode === 'normal' ? { sourceIsNew: true } : {}), // asked above, and once more before it is written
        onBeforeWrite: async (workMeta) => {
          if (controller.signal.aborted || rec.state !== 'reading') {
            throw makeAbortError();
          }
          if (rec.mode === 'normal') {
            const dup = await this._findDuplicateFast({
              sourceHash: workMeta.sourceHash,
              title: workMeta.title,
              author: workMeta.author,
              fingerprint: workMeta.fingerprint,
            });
            if (dup && dup.match) {
              throw new DuplicateWorkError(dup.match.id);
            }
          }
          workMeta.importQueueId = rec.id;
        },
        onCommit: () => {
          this.activeCommitted = true;
        },
      };

      const res = await importBuffer(this.archiveDir, buf, rec.filename, importOptions);

      // Apply Calibre library metadata & cover when enqueued from a Calibre library
      let finalWork = res.work;
      if (rec.calibreMeta && finalWork && finalWork.id) {
        const { applyCalibreMetadata } = await import('./calibre.mjs');
        const updated = await applyCalibreMetadata(this.archiveDir, finalWork.id, rec.calibreMeta, {
          preserveExisting: rec.mode === 'replace',
          coverLost: () => this._coverWaits(rec),
        });
        if (updated) {
          finalWork = updated;
          // Reconcile waiting highlights again now that Calibre's title, author, and calibreKey are on meta.json.
          try {
            const { reconcileWaitingHighlights } = await import('./highlights.mjs');
            await reconcileWaitingHighlights(this.archiveDir, { workId: finalWork.id });
          } catch {
            // Never fail a book import because of waiting-highlight reconciliation
          }
        }
      }

      // A paper that came with a list of sources before is one with its entry there.
      if (finalWork?.id && rec.mode !== 'replace' && res?.kind !== 'highlights') {
        const { sourceFromWork } = await import('../scholar/sources.mjs');
        await sourceFromWork(this.archiveDir, finalWork.id, { create: false }).catch(() => {});
      }

      // Update in-memory duplicate index incrementally without masking concurrent imports from other routes
      if (finalWork && finalWork.id) {
        this._recordWorkInDupIndex(finalWork, { isNewDir: rec.mode !== 'replace' });
      }

      // Once committed, notify the index, mark 'done', persist, and unlink staged file ONLY after persist succeeds.
      // Only this book is named: to look through all of them for each one that comes takes longer the more there are.
      await notifyArchiveChanged(this.archiveDir, res?.kind === 'highlights' ? ['notes'] : placesOf(finalWork)).catch(() => {});

      const oldStaged = rec.stagedPath;
      rec.state = 'done';
      if (res && res.kind === 'highlights') {
        rec.work = undefined;
        rec.highlights = {
          source: res.source,
          total: res.total,
          placed: res.placed,
          waiting: res.waiting,
          duplicates: res.duplicates,
          ...Object.fromEntries(['names', 'named', 'fromWaiting', 'noted', 'removed'].filter((k) => res[k]).map((k) => [k, res[k]])),
          works: res.works || [],
        };
      } else {
        rec.work = compactWorkSummary(finalWork);
        rec.highlights = undefined;
        rec.marks = res?.marks; // of yours, when it was read in again: { moved, waiting }
      }
      rec.calibreMeta = null;
      rec.same = undefined;
      rec.error = undefined;
      rec.stagedPath = null;
      this._queueStagedUnlink(oldStaged);

      const hasMoreWaiting = this.records.some((r) => r.state === 'waiting');
      if (hasMoreWaiting) {
        await this._schedulePersist();
      } else {
        await this._persist();
      }
      if (this.records.includes(rec)) {
        this._emitItem(rec);
      }
    } catch (err) {
      const stillPresent = this.records.includes(rec);
      if (err instanceof DuplicateWorkError && stillPresent) {
        rec.state = 'same';
        rec.same = err.existingWorkId;
        rec.error = undefined;
        // Keep stagedPath intact so the person can later choose Replace or Keep both
        await this._persist();
        this._emitItem(rec);
      } else if ((err && err.name === 'AbortError') || controller.signal.aborted || rec.state === 'cancelled' || !stillPresent) {
        if (!stillPresent) {
          await safeUnlink(rec.stagedPath);
          rec.stagedPath = null;
        } else {
          rec.state = 'cancelled';
          rec.error = undefined;
          await this._persist();
          this._emitItem(rec);
        }
      } else if (await this._waitsForDisk(rec)) {
        rec.state = 'waiting';
        await this._persist().catch(() => {});
        this._emitItem(rec);
      } else if (await this._takeNextFormat(rec, err)) {
        rec.state = 'waiting';
        await this._persist();
        this._emitItem(rec);
      } else {
        rec.state = 'failed';
        rec.error = rec.error || formatImportError(err, rec.filename);
        rec.retryable = this.notOurs.has(rec.id) || isPermanentFileError(rec, err) ? false : undefined;
        await this._persist();
        this._emitItem(rec);
      }
    } finally {
      if (this.activeItemId === rec.id) {
        this.activeAbort = null;
        this.activeItemId = null;
        this.activeCommitted = false;
        this.activeDonePromise = null;
      }
      resolveDone();
    }
  }

  close() {
    if (!this.closed && this.persistDirtyCount > 0) {
      // Flush any debounced state changes from already-completed items before closing
      this._persist({ allowWhenClosed: true }).catch(() => {});
    }
    this.closed = true;
    if (this.persistTimer) {
      clearTimeout(this.persistTimer);
      this.persistTimer = null;
    }
    clearTimeout(this.awayTimer);
    this.awayTimer = null;
    this.dupIndex = null;
    if (this.activeAbort) {
      this.activeAbort.abort();
    }
    this.removeAllListeners();
    const pending = [this.activeDonePromise, this.saveChain].filter(Boolean);
    return pending.length > 0 ? Promise.allSettled(pending).then(() => {}) : Promise.resolve();
  }
}

const activeQueues = new Map();

export function getImportQueue(archiveDir) {
  const key = path.resolve(archiveDir);
  let q = activeQueues.get(key);
  if (!q || q.closed) {
    q = new ImportQueue(key);
    activeQueues.set(key, q);
  }
  return q;
}

/** Books are being read in. */
export const isImporting = (archiveDir) => Boolean(activeQueues.get(path.resolve(archiveDir))?.processing);

/**
 * Resume persisted waiting/interrupted items in `.alexandria/import-queue.json` on server boot
 * without instantiating a queue when no pending work exists on disk.
 */
export async function resumeImportQueueIfPending(archiveDir) {
  const key = path.resolve(archiveDir);
  const queueFile = path.join(key, QUEUE_REL);
  if (!(await fileExists(queueFile))) return false;
  let needsLoad = false;
  try {
    const parsed = JSON.parse(await fs.readFile(queueFile, 'utf8'));
    const items = parsed && Array.isArray(parsed.items) ? parsed.items : null;
    if (!items) {
      needsLoad = true;
    } else {
      needsLoad = items.some((r) => r && (r.state === 'waiting' || r.state === 'reading'));
    }
  } catch {
    needsLoad = true;
  }
  if (!needsLoad) return false;
  const q = getImportQueue(key);
  await q.ensureLoaded();
  return true;
}

export function closeImportQueue(archiveDir) {
  const key = path.resolve(archiveDir);
  const q = activeQueues.get(key);
  if (q) {
    activeQueues.delete(key);
    return q.close();
  }
  return Promise.resolve();
}
registerArchiveHook('import-queue', { close: closeImportQueue });
