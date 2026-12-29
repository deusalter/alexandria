/**
 * Shared Scholar CSL citation bridge for all manuscript exporters (Word, EPUB 3, Print PDF, Markdown).
 * Routes built-in styles and user-added `<archive>/scholar/styles/*.csl` files through `server/scholar`
 * so Studio and every exported file produce identical citation and bibliography wording.
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import { displayBook } from '../book-title.mjs';
import { safeResolve } from '../fs-atomic.mjs';
import { registerFallbackSourcesHook } from '../runtime-hooks.mjs';
import { pictureIn } from '../../ui/studio/picture.js';
import { parseAuthorField } from './markdown-ast.mjs';
import {
  orderClustersInReadingOrder,
  parseCitations,
  renderManuscriptCitationsSync,
} from '../scholar/citations.mjs';
import { createCslProcessor } from '../scholar/csl-engine.mjs';
import { getStyleXml } from '../scholar/styles.mjs';

export const CITE_TOKEN_OPEN = '\uE000AXCITE:';
export const CITE_TOKEN_CLOSE = '\uE001';

const STYLE_ALIASES = new Map([
  ['chicago-notes', 'chicago-note-bibliography'],
  ['chicago', 'chicago-note-bibliography'],
]);

export function normalizeCitationStyleId(requestedStyle, manuscriptStyle = '') {
  const raw =
    typeof requestedStyle === 'string' && requestedStyle.trim()
      ? requestedStyle.trim()
      : typeof manuscriptStyle === 'string' && manuscriptStyle.trim()
        ? manuscriptStyle.trim()
        : 'chicago-note-bibliography';
  return STYLE_ALIASES.get(raw.toLowerCase()) || raw;
}

/** Whether a citation written hard against what is shown before it would be read as part of it. */
export const runsInto = (shown) => {
  const before = shown.replace(/[\u00AD\u2060]/g, '').replace(/["']$/, ''); // a straight mark that closes, after what it closes
  return /[\p{L}\p{N}%\u2026.,;:!?\u201D\u2019)\]}]$/u.test(before) && !/[\p{sc=Han}\p{sc=Hiragana}\p{sc=Katakana}]$/u.test(before);
};

/**
 * Heading for the bibliography / works list matching Scholar & Studio conventions:
 * - MLA -> "Works Cited"
 * - APA, Chicago author-date, or any other in-text style -> "References"
 * - Note styles (Chicago notes & bibliography, custom note CSL) -> "Bibliography"
 */
export function bibliographyHeadingForStyle(styleId, styleClass = 'note') {
  const low = String(styleId || '').toLowerCase();
  if (low === 'mla' || low.startsWith('mla-')) return 'Works Cited';
  if (low === 'apa' || low.startsWith('apa-') || low === 'chicago-author-date' || styleClass === 'in-text') {
    return 'References';
  }
  return 'Bibliography';
}

/**
 * Convert Scholar CSL structured runs (`[{ text, italic?, bold?, smallCaps?, superscript? }]`)
 * directly into export Markdown AST inline nodes without HTML round-tripping.
 */
export function cslRunsToInlines(runs, { trimTrailingPeriod = false } = {}) {
  const list = Array.isArray(runs) ? runs.map((r) => ({ ...r })) : [];
  if (trimTrailingPeriod && list.length > 0) {
    for (let i = list.length - 1; i >= 0; i--) {
      const t = String(list[i].text ?? '');
      if (!t) continue;
      if (t.endsWith('.')) {
        list[i].text = t.slice(0, -1);
      }
      break;
    }
  }

  const out = [];
  for (const run of list) {
    const text = String(run?.text ?? '');
    if (!text) continue;
    let node = { type: 'text', text };
    if (run.italic && run.bold) {
      node = { type: 'strongEm', children: [node] };
    } else if (run.italic) {
      node = { type: 'em', children: [node] };
    } else if (run.bold) {
      node = { type: 'strong', children: [node] };
    }
    if (run.smallCaps) {
      node = { type: 'smallCaps', children: [node] };
    }
    if (run.superscript) {
      node = { type: 'superscript', children: [node] };
    }
    out.push(node);
  }
  return out;
}

async function readJsonBomSafe(filePath) {
  try {
    const raw = await fs.readFile(filePath, 'utf8');
    return JSON.parse(raw.replace(/^\uFEFF/, ''));
  } catch (err) {
    if (err && err.code === 'ENOENT') return null;
    throw err;
  }
}

function addSourceRecord(map, record, fallbackId = '', { overwrite = true, tier = 0 } = {}) {
  if (!record || typeof record !== 'object' || Array.isArray(record)) return;
  const id = String(record.id || record['citation-key'] || record.citationKey || record.key || fallbackId || '').trim();
  if (!id) return;
  const normalized = { ...record, id };
  const usePrecedence = map instanceof CaseInsensitiveSourceMap;
  if (usePrecedence) {
    map.setWithPrecedence(id, normalized, { tier, primary: true, overwrite });
  } else if (overwrite || !map.has(id)) {
    map.set(id, normalized);
  }
  const idLower = id.toLowerCase();
  for (const alias of [record['citation-key'], record.citationKey, record.key]) {
    if (typeof alias === 'string' && alias.trim()) {
      const ck = alias.trim();
      if (ck.toLowerCase() === idLower) continue;
      if (usePrecedence) {
        map.setWithPrecedence(ck, normalized, { tier, primary: false, overwrite: false });
      } else if (!map.has(ck)) {
        map.set(ck, normalized);
      }
    }
  }
  if (id.startsWith('w-') && id.length > 2) {
    const bare = id.slice(2);
    if (usePrecedence) {
      map.setWithPrecedence(bare, normalized, { tier, primary: false, overwrite: false });
    } else if (!map.has(bare)) {
      map.set(bare, normalized);
    }
  }
}

export class CaseInsensitiveSourceMap extends Map {
  constructor(entries = null) {
    super();
    this._lower = new Map();
    this._keyByLower = new Map();
    this._meta = new Map();
    this.__axCanonicalMap = true;
    if (entries instanceof CaseInsensitiveSourceMap) {
      for (const [k, v] of entries.entries()) {
        const meta = typeof k === 'string' ? entries._meta.get(k.toLowerCase()) : null;
        this.set(k, v, meta || undefined);
      }
    } else if (entries) {
      for (const [k, v] of entries) this.set(k, v);
    }
  }

  set(key, value, { tier = 0, primary = true } = {}) {
    if (typeof key === 'string') {
      const lower = key.toLowerCase();
      const prevKey = this._keyByLower.get(lower);
      if (prevKey !== undefined && prevKey !== key) {
        super.delete(prevKey);
      }
      this._keyByLower.set(lower, key);
      this._lower.set(lower, value);
      this._meta.set(lower, { tier, primary });
    }
    super.set(key, value);
    return this;
  }

  setWithPrecedence(key, value, { tier = 0, primary = true, overwrite = true } = {}) {
    if (typeof key !== 'string') {
      super.set(key, value);
      return true;
    }
    const lower = key.toLowerCase();
    const prev = this._meta.get(lower);
    if (!prev) {
      this.set(key, value, { tier, primary });
      return true;
    }
    if (tier < prev.tier) return false;
    if (tier > prev.tier) {
      this.set(key, value, { tier, primary });
      return true;
    }
    if (primary && !prev.primary) {
      this.set(key, value, { tier, primary: true });
      return true;
    }
    if (!primary && prev.primary) return false;
    if (primary && prev.primary && overwrite) {
      this.set(key, value, { tier, primary: true });
      return true;
    }
    return false;
  }

  has(key) {
    if (super.has(key)) return true;
    return typeof key === 'string' && this._lower.has(key.toLowerCase());
  }

  get(key) {
    const exact = super.get(key);
    if (exact !== undefined) return exact;
    return typeof key === 'string' ? this._lower.get(key.toLowerCase()) : undefined;
  }

  delete(key) {
    if (typeof key === 'string') {
      const lower = key.toLowerCase();
      const canonical = this._keyByLower.get(lower);
      this._lower.delete(lower);
      this._keyByLower.delete(lower);
      this._meta.delete(lower);
      if (canonical !== undefined && canonical !== key) {
        super.delete(canonical);
      }
    }
    return super.delete(key);
  }

  clear() {
    this._lower.clear();
    this._keyByLower.clear();
    this._meta.clear();
    super.clear();
  }
}

// The date as the book says it: "c. 370 BC" and "1850s" as written, though a year is kept beside them for sorting.
export function issuedFrom(year, yearLabel) {
  const numbered = year !== null && year !== '' && Number.isFinite(Number(year));
  const label = String(yearLabel || (numbered ? '' : year) || '').trim(), bare = /^(-?\d{1,4})\s*(BCE?)?$/i.exec(label);
  if (label && !bare) return { literal: label };
  if (numbered) return { 'date-parts': [[Number(year)]] };
  return bare ? { 'date-parts': [[bare[2] ? -Number(bare[1]) : Number(bare[1])]] } : undefined;
}

function buildBookCslRecord(meta, fallbackWorkId) {
  meta = displayBook(meta);
  const workId = String(meta.id || fallbackWorkId || '').trim();
  if (!workId) return null;
  const rec = {
    id: workId,
    type: 'book',
    title: String(meta.title || fallbackWorkId || workId),
  };
  const authors = parseAuthorField(meta.author);
  if (authors.length) rec.author = authors;
  if (String(meta.translator || '').trim()) {
    rec.translator = parseAuthorField(meta.translator);
  }
  const issued = issuedFrom(meta.year, typeof meta.yearLabel === 'string' ? meta.yearLabel : '');
  if (issued) rec.issued = issued;
  if (meta.publisher) rec.publisher = String(meta.publisher);
  if (meta.edition) rec.edition = String(meta.edition);
  return rec;
}

const MAX_FALLBACK_CACHES = 16;
const READ_CONCURRENCY = 24;
const INLINE_STAT_LIMIT = 64;
const SWEEP_INTERVAL_MS = 2000;
const SWEEP_CHUNK_SIZE = 64;
const FALLBACK_CACHE = new Map();

function fallbackCacheKey(archiveDir) {
  const resolved = path.resolve(String(archiveDir || ''));
  return process.platform === 'win32' ? resolved.toLowerCase() : resolved;
}

async function safeStat(filePath) {
  try {
    return await fs.stat(filePath);
  } catch {
    return null;
  }
}

function dirStatSnapshot(st) {
  if (!st) return { exists: false, mtimeMs: 0, ctimeMs: 0, ino: 0, birthtimeMs: 0 };
  return {
    exists: true,
    mtimeMs: st.mtimeMs || 0,
    ctimeMs: st.ctimeMs || 0,
    ino: st.ino || 0,
    birthtimeMs: st.birthtimeMs || 0,
  };
}

function dirStatEqual(a, b) {
  if (!a || !b) return false;
  if (a.exists !== b.exists) return false;
  if (!a.exists) return true;
  return a.mtimeMs === b.mtimeMs && a.ctimeMs === b.ctimeMs && a.ino === b.ino && a.birthtimeMs === b.birthtimeMs;
}

async function runPool(items, worker, concurrency = READ_CONCURRENCY) {
  let cursor = 0;
  const count = Math.min(concurrency, Math.max(items.length, 1));
  await Promise.all(
    Array.from({ length: count }, async () => {
      while (cursor < items.length) {
        const i = cursor++;
        await worker(items[i], i);
      }
    })
  );
}

function rebuildFallbackSourceMap(cache) {
  const map = new CaseInsensitiveSourceMap();
  // 1. Shelf books (tier 1 — lowest precedence)
  const bookNames = [...cache.bookFiles.keys()].sort((a, b) => a.localeCompare(b));
  for (const name of bookNames) {
    const entry = cache.bookFiles.get(name);
    if (entry?.rec) addSourceRecord(map, entry.rec, name, { overwrite: false, tier: 1 });
  }
  // 2. Legacy `<archive>/sources/*.json` (tier 2)
  const legacyNames = [...cache.legacyFiles.keys()].sort((a, b) => a.localeCompare(b));
  for (const name of legacyNames) {
    const entry = cache.legacyFiles.get(name);
    if (!entry?.records) continue;
    for (const { rec, fallbackId } of entry.records) {
      addSourceRecord(map, rec, fallbackId, { overwrite: true, tier: 2 });
    }
  }
  cache.sourceMap = map;
  cache.version += 1;
}

async function readBookEntryIfChanged(booksDir, dirName, prev, { forceRead = false } = {}) {
  const metaPath = safeResolve(booksDir, dirName, 'meta.json');
  const st = await safeStat(metaPath);
  if (!st || !st.isFile()) {
    const wasPresent = Boolean(prev && prev.mtimeMs !== -1);
    return {
      changed: wasPresent,
      entry: { mtimeMs: -1, size: -1, rec: null },
      missingMeta: true,
    };
  }
  if (!forceRead && prev && prev.mtimeMs === st.mtimeMs && prev.size === st.size) {
    return { changed: false, entry: prev, missingMeta: false };
  }
  try {
    const meta = await readJsonBomSafe(metaPath);
    const rec = meta && typeof meta === 'object' && !Array.isArray(meta)
      ? buildBookCslRecord(meta, dirName)
      : null;
    return { changed: true, entry: { mtimeMs: st.mtimeMs, size: st.size, rec }, missingMeta: false };
  } catch {
    return { changed: true, entry: { mtimeMs: st.mtimeMs, size: st.size, rec: null }, missingMeta: false };
  }
}

async function readLegacyEntryIfChanged(legacyDir, fileName, prev) {
  const filePath = safeResolve(legacyDir, fileName);
  const st = await safeStat(filePath);
  if (!st || !st.isFile()) {
    return { changed: Boolean(prev), entry: null };
  }
  if (prev && prev.mtimeMs === st.mtimeMs && prev.size === st.size) {
    return { changed: false, entry: prev };
  }
  try {
    const data = await readJsonBomSafe(filePath);
    const records = [];
    if (Array.isArray(data)) {
      for (const item of data) records.push({ rec: item, fallbackId: '' });
    } else if (data && typeof data === 'object') {
      if (Array.isArray(data.items)) {
        for (const item of data.items) records.push({ rec: item, fallbackId: '' });
      } else {
        records.push({ rec: data, fallbackId: path.basename(fileName, '.json') });
      }
    }
    return { changed: true, entry: { mtimeMs: st.mtimeMs, size: st.size, records } };
  } catch {
    return { changed: true, entry: { mtimeMs: st.mtimeMs, size: st.size, records: [] } };
  }
}

function getOrCreateFallbackCache(archiveDir) {
  const key = fallbackCacheKey(archiveDir);
  let cache = FALLBACK_CACHE.get(key);
  if (cache) {
    FALLBACK_CACHE.delete(key);
    FALLBACK_CACHE.set(key, cache);
    return cache;
  }
  if (FALLBACK_CACHE.size >= MAX_FALLBACK_CACHES) {
    const oldestKey = FALLBACK_CACHE.keys().next().value;
    const oldest = FALLBACK_CACHE.get(oldestKey);
    if (oldest) oldest.closed = true;
    FALLBACK_CACHE.delete(oldestKey);
  }
  cache = {
    key,
    archiveDir,
    booksDir: safeResolve(archiveDir, 'books'),
    legacyDir: safeResolve(archiveDir, 'sources'),
    closed: false,
    initialized: false,
    forceRefresh: false,
    booksDirStat: null,
    legacyDirStat: null,
    bookFiles: new Map(),
    missingMetaDirs: new Set(),
    dirtyBookDirs: new Set(),
    legacyFiles: new Map(),
    sourceMap: new CaseInsensitiveSourceMap(),
    version: 0,
    loadPromise: null,
    sweepRunning: false,
    lastSweepAt: 0,
  };
  FALLBACK_CACHE.set(key, cache);
  return cache;
}

/**
 * Invalidate cached shelf-book / legacy fallback metadata after an in-app metadata write or book removal.
 * Pass `bookDirName` to re-read only that book on the next citation/export request.
 */
export function invalidateFallbackSourcesCache(archiveDir, bookDirName = null) {
  if (!archiveDir) return;
  const cache = FALLBACK_CACHE.get(fallbackCacheKey(archiveDir));
  if (!cache) return;
  if (typeof bookDirName === 'string' && bookDirName.trim()) {
    cache.dirtyBookDirs.add(bookDirName.trim());
  } else {
    cache.forceRefresh = true;
  }
}
registerFallbackSourcesHook(invalidateFallbackSourcesCache);

async function syncDirEntries(cache, booksSt, legacySt, { refreshBooksDir, refreshLegacyDir }) {
  let dirty = !cache.initialized;

  if (refreshBooksDir) {
    const nextBookDirs = new Set();
    if (booksSt) {
      let entries = [];
      try {
        entries = await fs.readdir(cache.booksDir, { withFileTypes: true });
      } catch {
        entries = [];
      }
      for (const d of entries) {
        if (d.isDirectory()) nextBookDirs.add(d.name);
      }
    }
    for (const existing of [...cache.bookFiles.keys()]) {
      if (!nextBookDirs.has(existing)) {
        const prev = cache.bookFiles.get(existing);
        cache.bookFiles.delete(existing);
        cache.missingMetaDirs.delete(existing);
        cache.dirtyBookDirs.delete(existing);
        if (prev?.rec) dirty = true;
      }
    }
    const dirList = [...nextBookDirs];
    await runPool(dirList, async (dirName) => {
      const forceRead = cache.dirtyBookDirs.delete(dirName);
      const { changed, entry, missingMeta } = await readBookEntryIfChanged(
        cache.booksDir,
        dirName,
        cache.bookFiles.get(dirName),
        { forceRead }
      );
      if (changed) dirty = true;
      cache.bookFiles.set(dirName, entry);
      if (missingMeta) cache.missingMetaDirs.add(dirName);
      else cache.missingMetaDirs.delete(dirName);
    });
    const postBooksSt = await safeStat(cache.booksDir);
    cache.booksDirStat = dirStatSnapshot(postBooksSt || booksSt);
  }

  if (refreshLegacyDir) {
    const nextLegacyFiles = new Set();
    if (legacySt) {
      let entries = [];
      try {
        entries = await fs.readdir(cache.legacyDir, { withFileTypes: true });
      } catch {
        entries = [];
      }
      for (const d of entries) {
        if (d.isFile() && d.name.toLowerCase().endsWith('.json')) nextLegacyFiles.add(d.name);
      }
    }
    for (const existing of [...cache.legacyFiles.keys()]) {
      if (!nextLegacyFiles.has(existing)) {
        cache.legacyFiles.delete(existing);
        dirty = true;
      }
    }
    const fileList = [...nextLegacyFiles];
    await runPool(fileList, async (fileName) => {
      const { changed, entry } = await readLegacyEntryIfChanged(cache.legacyDir, fileName, cache.legacyFiles.get(fileName));
      if (changed) dirty = true;
      if (entry) cache.legacyFiles.set(fileName, entry);
      else cache.legacyFiles.delete(fileName);
    });
    const postLegacySt = await safeStat(cache.legacyDir);
    cache.legacyDirStat = dirStatSnapshot(postLegacySt || legacySt);
  }

  cache.initialized = true;
  cache.forceRefresh = false;
  cache.lastSweepAt = Date.now();
  if (dirty) rebuildFallbackSourceMap(cache);
}

function scheduleFallbackStatSweep(cache) {
  if (cache.closed || cache.sweepRunning || cache.loadPromise) return;
  if (Date.now() - cache.lastSweepAt < SWEEP_INTERVAL_MS) return;
  if (cache.bookFiles.size === 0 && cache.legacyFiles.size === 0) return;

  cache.sweepRunning = true;
  (async () => {
    try {
      let dirty = false;
      const bookNames = [...cache.bookFiles.keys()];
      for (let i = 0; i < bookNames.length; i += SWEEP_CHUNK_SIZE) {
        if (cache.closed) return;
        const chunk = bookNames.slice(i, i + SWEEP_CHUNK_SIZE);
        await runPool(chunk, async (dirName) => {
          const prev = cache.bookFiles.get(dirName);
          if (!prev) return;
          const { changed, entry, missingMeta } = await readBookEntryIfChanged(cache.booksDir, dirName, prev);
          if (changed) {
            dirty = true;
            cache.bookFiles.set(dirName, entry);
          }
          if (missingMeta) cache.missingMetaDirs.add(dirName);
          else cache.missingMetaDirs.delete(dirName);
        });
        await new Promise((resolve) => setImmediate(resolve));
      }
      const legacyNames = [...cache.legacyFiles.keys()];
      for (let i = 0; i < legacyNames.length; i += SWEEP_CHUNK_SIZE) {
        if (cache.closed) return;
        const chunk = legacyNames.slice(i, i + SWEEP_CHUNK_SIZE);
        await runPool(chunk, async (fileName) => {
          const prev = cache.legacyFiles.get(fileName);
          if (!prev) return;
          const { changed, entry } = await readLegacyEntryIfChanged(cache.legacyDir, fileName, prev);
          if (changed) {
            dirty = true;
            if (entry) cache.legacyFiles.set(fileName, entry);
            else cache.legacyFiles.delete(fileName);
          }
        });
        await new Promise((resolve) => setImmediate(resolve));
      }
      if (dirty && !cache.closed) rebuildFallbackSourceMap(cache);
    } finally {
      cache.sweepRunning = false;
      cache.lastSweepAt = Date.now();
    }
  })().catch(() => {
    cache.sweepRunning = false;
  });
}

/**
 * Return cached `{ sourceMap, version }` for shelf books (`<archive>/books/<id>/meta.json`) and
 * legacy `<archive>/sources/*.json`. Callers must treat `sourceMap` as read-only.
 * Pass `{ verifyFiles: true }` (used by exports) to stat all tracked files before returning.
 */
export async function getCachedFallbackSourcesMap(archiveDir, { verifyFiles = false } = {}) {
  if (!archiveDir) {
    return { sourceMap: new CaseInsensitiveSourceMap(), version: 0 };
  }
  const cache = getOrCreateFallbackCache(archiveDir);
  if (cache.loadPromise) {
    await cache.loadPromise;
  }

  const [booksSt, legacySt] = await Promise.all([
    safeStat(cache.booksDir),
    safeStat(cache.legacyDir),
  ]);
  const booksSnap = dirStatSnapshot(booksSt);
  const legacySnap = dirStatSnapshot(legacySt);

  const booksDirChanged = !cache.initialized || cache.forceRefresh || !dirStatEqual(cache.booksDirStat, booksSnap);
  const legacyDirChanged = !cache.initialized || cache.forceRefresh || !dirStatEqual(cache.legacyDirStat, legacySnap);
  const inlineBookCheck = !booksDirChanged && cache.bookFiles.size > 0 && (verifyFiles || cache.bookFiles.size <= INLINE_STAT_LIMIT);
  const inlineLegacyCheck = !legacyDirChanged && cache.legacyFiles.size > 0 && (verifyFiles || cache.legacyFiles.size <= INLINE_STAT_LIMIT);
  const targetedBookCheck = !booksDirChanged && !inlineBookCheck && (cache.dirtyBookDirs.size > 0 || cache.missingMetaDirs.size > 0);

  if (booksDirChanged || legacyDirChanged || inlineBookCheck || inlineLegacyCheck || targetedBookCheck) {
    if (cache.loadPromise) {
      await cache.loadPromise;
      return getCachedFallbackSourcesMap(archiveDir, { verifyFiles });
    }
    const p = (async () => {
      const refreshTargetedBooks = async () => {
        let dirty = false;
        const targets = new Set([...cache.dirtyBookDirs, ...cache.missingMetaDirs]);
        await runPool([...targets], async (dirName) => {
          const forceRead = cache.dirtyBookDirs.delete(dirName);
          const { changed, entry, missingMeta } = await readBookEntryIfChanged(
            cache.booksDir,
            dirName,
            cache.bookFiles.get(dirName),
            { forceRead }
          );
          if (changed) {
            dirty = true;
            cache.bookFiles.set(dirName, entry);
          }
          if (missingMeta) cache.missingMetaDirs.add(dirName);
          else cache.missingMetaDirs.delete(dirName);
        });
        return dirty;
      };

      if (booksDirChanged || legacyDirChanged) {
        await syncDirEntries(cache, booksSt, legacySt, {
          refreshBooksDir: booksDirChanged || inlineBookCheck,
          refreshLegacyDir: legacyDirChanged || inlineLegacyCheck,
        });
        if (targetedBookCheck && !booksDirChanged && !inlineBookCheck) {
          if (await refreshTargetedBooks()) rebuildFallbackSourceMap(cache);
        }
      } else {
        let dirty = false;
        if (inlineBookCheck) {
          await runPool([...cache.bookFiles.keys()], async (dirName) => {
            const forceRead = cache.dirtyBookDirs.delete(dirName);
            const { changed, entry, missingMeta } = await readBookEntryIfChanged(
              cache.booksDir,
              dirName,
              cache.bookFiles.get(dirName),
              { forceRead }
            );
            if (changed) {
              dirty = true;
              cache.bookFiles.set(dirName, entry);
            }
            if (missingMeta) cache.missingMetaDirs.add(dirName);
            else cache.missingMetaDirs.delete(dirName);
          });
        } else if (targetedBookCheck) {
          if (await refreshTargetedBooks()) dirty = true;
        }
        if (inlineLegacyCheck) {
          await runPool([...cache.legacyFiles.keys()], async (fileName) => {
            const { changed, entry } = await readLegacyEntryIfChanged(cache.legacyDir, fileName, cache.legacyFiles.get(fileName));
            if (changed) {
              dirty = true;
              if (entry) cache.legacyFiles.set(fileName, entry);
              else cache.legacyFiles.delete(fileName);
            }
          });
        }
        if (dirty) rebuildFallbackSourceMap(cache);
      }
    })().finally(() => {
      if (cache.loadPromise === p) cache.loadPromise = null;
    });
    cache.loadPromise = p;
    await p;
  } else {
    scheduleFallbackStatSweep(cache);
  }

  return { sourceMap: cache.sourceMap, version: cache.version };
}

/**
 * Load shelf books (`<archive>/books/<id>/meta.json`) and legacy `<archive>/sources/*.json`
 * (single object, top-level array, or `{ items: [...] }`) into a fresh case-insensitive map.
 * Used as fallback behind `<archive>/scholar/sources/` by exports (always verifies file stats).
 */
export async function loadFallbackSourcesMap(archiveDir) {
  if (!archiveDir) return new CaseInsensitiveSourceMap();
  const { sourceMap } = await getCachedFallbackSourcesMap(archiveDir, { verifyFiles: true });
  return new CaseInsensitiveSourceMap(sourceMap);
}

/**
 * Load CSL-JSON sources from shelf books, legacy `<archive>/sources/`, `<archive>/scholar/sources/`,
 * plus any caller-supplied `extraSources` (Array or Map), with case-insensitive key fallback.
 */
export async function loadScholarSourcesMap(archiveDir, extraSources = null) {
  const map = await loadFallbackSourcesMap(archiveDir);
  if (archiveDir) {
    const dir = safeResolve(archiveDir, 'scholar', 'sources');
    let entries = [];
    try {
      entries = await fs.readdir(dir, { withFileTypes: true });
    } catch {
      entries = [];
    }
    const jsonFiles = entries
      .filter((d) => d.isFile() && d.name.toLowerCase().endsWith('.json'))
      .map((d) => d.name)
      .sort((a, b) => a.localeCompare(b));
    for (const fileName of jsonFiles) {
      try {
        const data = await readJsonBomSafe(safeResolve(dir, fileName));
        if (data && typeof data === 'object' && !Array.isArray(data)) {
          addSourceRecord(map, data, path.basename(fileName, '.json'), { overwrite: true, tier: 3 });
        }
      } catch {
        // Ignore malformed JSON source files
      }
    }
  }

  if (extraSources instanceof Map) {
    for (const [k, v] of extraSources.entries()) {
      if (v && typeof v === 'object') {
        addSourceRecord(map, v, k, { overwrite: true, tier: 4 });
        if (!map.has(k)) map.setWithPrecedence(k, v, { tier: 4, primary: false, overwrite: false });
      }
    }
  } else if (Array.isArray(extraSources)) {
    for (const rec of extraSources) addSourceRecord(map, rec, '', { overwrite: true, tier: 4 });
  }

  return map;
}

/** Where the caption ends when the line at `pos` holds a picture: what follows it is the picture's own sign. */
function captionEnd(text, pos) {
  const from = text.lastIndexOf('\n', pos - 1) + 1, to = text.indexOf('\n', pos), line = text.slice(from, to < 0 ? text.length : to);
  const quoted = /^(?:\s*>)+\s?/.exec(line)?.[0].length || 0, picture = pictureIn(line.slice(quoted));
  return picture ? from + quoted + picture.b : Infinity;
}

// What a note mark goes after: a closing quote, then stops, with whatever closes behind them.
// The "!" that opens a picture is not one of them.
const NOTE_AFTER = /^(?:["'\u201D\u2019]+(?=$|[\s.,;:!?)\]\u2014\u2013\uE000]))?(?:(?:[.,;:?]|!(?!\[))+["'\u201D\u2019)\]]*)?/;

// In a note of yours a citation stands by itself at the start of the note or after a full stop, and after "See", a comma or
// a bracket it is part of what you say. After any other word of yours it is an aside, and takes brackets.
const ALONE = /(?:^[*_]*|[.!?\u2026]["'\u201D\u2019)\]*_]*)\s*$/;
const LED_TO = /(?:[,;:([\u2014\u2013]|--|(?<![\p{L}\p{N}])(?:see|also|cf\.?|compare|consult|e\.g\.|i\.e\.|viz\.|in|from|by|and|or|but|as|than|per|via|unlike|between|while|whereas|if|because|the|an|my|your|our|their|its|cites?|quotes?|quoting|citing|following))[*_]*\s*$/iu;
// "to" and "of" can also end what you say ("what the mind is made of"): they lead on after words that wait for a name.
const WAITS = /(?<![\p{L}\p{N}])(?:(?:according|thanks|owing|prior|similar|contrary|compared|introduction|preface|foreword|afterword|appendix|reply|response|answer|guide|companion) to|(?:the|an?|\p{L}+['\u2019]s) (?:\p{L}+ (?=\p{L}+(?:ing|ion|ment|sis|ism|ure|nce|ity|ter|iew|ary|ory) ))?\p{L}+ of)[*_]*\s*$/iu;
const SENT_TO = /(?:^|[.;:!?] )["'\u201C\u2018(*_]*(?:but )?(?:see|cf\.|compare|consult|read) [^.;:!?()[\]]*(?<!\p{L})(?:of|to|with|on|at|for|about|under|against|through|within)[*_]*\s*$/iu;
function inNote(before) {
  const said = before.split(/\n[ \t]*\n/).at(-1).split(/^[ \t]*\[\^[^\]\s]+\]:/m).at(-1).replace(/^[ \t]*(?:>[ \t]*)+/gm, '').split(/^[ \t]*(?:[-+*]|\d{1,3}[.)])[ \t]+/m).at(-1).replace(/\s+/g, ' ').trimStart();
  return LED_TO.test(said) || WAITS.test(said) || SENT_TO.test(said) ? 'led' : ALONE.test(said) ? 'alone' : 'aside';
}
// What stands between two citations side by side, and between two of which each is said by itself.
const BESIDE = /^[*_]*[ \t]*(;?)[ \t]*(?:\r?\n[ \t>]*)?[*_]*$/, EACH = /^[*_]*\s*(?:,|,?\s*(?:and|or|&))[\s>]*[*_]*$/i;
/** How each citation in a note of yours stands. One beside an aside stands in the same brackets ("(Ames, 1; ibid., 2)"). */
function standing(text, citations) {
  const how = new Map(); let last = null;
  for (const c of citations.filter((x) => x.inFootnote).sort((a, b) => a.start - b.start)) {
    const printed = (c.items || []).some((it) => !it.missing), before = last && how.get(last), between = last ? text.slice(last.end, c.start).replace(/<!--[\s\S]*?-->/g, '') : null;
    const me = { as: c.inText ? 'alone' : inNote(text.slice(0, c.start)), printed, opens: true, closes: true, joins: false };
    if (before && !last.inText && !c.inText) {
      const beside = BESIDE.exec(between);
      if (beside && before.as === 'aside') {
        me.as = 'aside';
        if (printed && before.printed && !/[*_]/.test(between)) { before.closes = false; me.opens = false; me.joins = !beside[1]; }
      } else if (beside && !beside[1]) me.as = 'alone';
      else if (before.as === 'aside' && EACH.test(between)) me.as = 'aside';
    }
    how.set(c, me); last = c;
  }
  return how;
}
// An address keeps its own brackets; one that only closes after it is not its own.
const ADDRESS = /((?:https?:\/\/|www\.|doi:\s?|\b10\.\d{4,}\/)(?:[^\s()]|\([^\s()]*\))+)/i;
function asAside(from, { opens, closes, joins }) {
  const runs = quoteEnds(from, '') || from, all = runs.map((x) => ({ ...x, text: String(x.text ?? '').split(ADDRESS).map((t, i) => (i % 2 ? t : t.replace(/\(/g, '[').replace(/\)/g, ']'))).join('') }));
  const last = all.findLast((x) => x.text); if (last && !SHORTENED.test(all.map((x) => x.text).join('').trimEnd())) last.text = last.text.replace(/\.$/, '');
  return [...(opens ? [{ text: '(' }] : joins ? [{ text: '; ' }] : []), ...all, ...(closes ? [{ text: ')' }] : [])];
}
/** The same words with `mark` for the full stop inside their last quotation marks (“On Tides.”), or null when they do not end so. */
function quoteEnds(runs, mark) {
  const all = runs.map((x) => ({ ...x, text: String(x.text ?? '') })); let quoted = false;
  for (const x of all.reverse()) {
    const [, words, marks] = /^([\s\S]*?)(["'\u201D\u2019]*)$/.exec(x.text); quoted ||= Boolean(marks);
    if (!words) continue;
    if (!quoted || !words.endsWith('.')) return null;
    x.text = (mark === '.' ? words : (SHORTENED.test(words) ? words : words.slice(0, -1)) + mark) + marks; return all.reverse();
  }
  return null;
}

const GOES_ON = /^(?:[,;:!?\])\u201D\u2019"']|[ \t]*(?:\r?\n[ \t]*)?(?:[\u2014\u2013(]|--|[*_]*\p{Ll}))/u;
const SHORTENED = /(?:^|[^\p{L}])(?:ibid|id|al|n\.d|n\.p|etc|jr|sr|inc|ltd|co)\.$/iu;

/**
 * Splice private-use citation tokens (`\uE000AXCITE:<index>\uE001`) into a chapter's raw Markdown.
 * - For note styles in body text (`!inFootnote && !inText`), applies Pandoc-style note-mark
 *   placement: removes preceding space and moves the note mark after immediately following
 *   closing punctuation (e.g. `themselves [@plato, 275a].` -> `themselves.\uE000AXCITE:0\uE001`).
 * - For in-text styles (APA, MLA, author-date) and citations inside user footnotes, keeps the
 *   exact original position and surrounding space.
 * - Unresolved citations (where every key is missing) are left untouched as literal Markdown.
 */
function spliceChapterCitations(rawText, citations, { isNoteStyle }) {
  if (!citations.length) {
    return { splicedMarkdown: rawText, citationMap: new Map() };
  }

  const citationMap = new Map();
  let out = String(rawText || '');
  const how = isNoteStyle ? standing(out, citations) : new Map();

  // Process from end to start so UTF-16 offsets remain exact.
  const orderedDesc = [...citations].sort((a, b) => b.start - a.start);
  for (const c of orderedDesc) {
    const items = Array.isArray(c.items) ? c.items : [];
    const hasResolved = items.some((it) => !it.missing);
    if (!hasResolved) continue;

    const token = `${CITE_TOKEN_OPEN}${c.index}${CITE_TOKEN_CLOSE}`;
    const entry = {
      ...c,
      isNoteStyle,
      trimTrailingPeriod: false,
    };

    if (isNoteStyle && !c.inFootnote && !c.inText) {
      // Trim horizontal space immediately before `[...]`, and collapse a soft line break
      // (including matching blockquote `>` prefixes) onto the previous prose line so
      // `> Long words\n> [@plato, 3]` attaches the note mark directly without a space.
      let leftEnd = c.start;
      let joinedUp = false;
      let scan = leftEnd;
      while (scan > 0 && (out[scan - 1] === ' ' || out[scan - 1] === '\t')) {
        scan--;
      }
      const lineStart = scan > 0 ? out.lastIndexOf('\n', scan - 1) + 1 : 0;
      const linePrefix = out.slice(lineStart, c.start);
      const isLineStartOrQuotePrefix = /^[ \t]*(?:>[ \t]*)*$/.test(linePrefix);
      if (!isLineStartOrQuotePrefix) {
        leftEnd = scan;
      } else if (lineStart > 0) {
        const prevBreakEnd = out[lineStart - 1] === '\n' && out[lineStart - 2] === '\r' ? lineStart - 2 : lineStart - 1;
        const prevLineStart = out.lastIndexOf('\n', prevBreakEnd - 1) + 1;
        const prevLine = out.slice(prevLineStart, prevBreakEnd);
        const curQuotes = (linePrefix.match(/>/g) || []).length;
        const prevQuoteMatch = /^([ \t]*(?:>[ \t]*)*)(.*)$/.exec(prevLine);
        const prevQuotes = prevQuoteMatch ? (prevQuoteMatch[1].match(/>/g) || []).length : 0;
        const prevBody = prevQuoteMatch ? prevQuoteMatch[2] : '';
        if (
          prevQuotes === curQuotes &&
          prevBody.trim() &&
          !pictureIn(prevBody) &&
          !/^#{1,6}\s/.test(prevBody) &&
          !/^(`{3,}|~{3,})/.test(prevBody) &&
          !/^\s*(\*\s*\*\s*\*|-\s*-\s*-|_\s*_\s*_)\s*$/.test(prevBody) &&
          !/^\s*(=+|-+)\s*$/.test(prevBody) &&
          !/\\$|  $/.test(prevBody)
        ) {
          leftEnd = prevLineStart + prevLine.replace(/[ \t]+$/, '').length;
          joinedUp = true;
        }
      }

      // Move note mark after immediately following closing quotes and punctuation (looking past any
      // inline HTML comment such as `<!-- ax-quote ... -->` placed right after the citation).
      const after = out.slice(c.end);
      const commentPrefixMatch = /^((?:<!--[\s\S]*?-->)+)/.exec(after);
      const commentPrefix = commentPrefixMatch ? commentPrefixMatch[1] : '';
      const afterComments = after.slice(commentPrefix.length);
      const punctMatch = NOTE_AFTER.exec(afterComments);
      // In a picture's caption the mark stays inside it: the bracket after the caption is the picture's own.
      // A sentence already ended on the line above takes no second stop.
      const stays = joinedUp && /[.;:!?]["'\u201D\u2019)\]]*$/.test(out.slice(0, leftEnd));
      const punct = (stays ? '' : punctMatch[0]).slice(0, Math.max(0, captionEnd(out, c.start) - c.end - commentPrefix.length));
      out = out.slice(0, leftEnd) + punct + token + commentPrefix + afterComments.slice(punct.length);
    } else if (isNoteStyle && !c.inFootnote && c.inText) {
      // Narrative note citation (e.g. `@plato-phaedrus [275a]` -> `Plato¹`)
      const authorPrefix = String(c.label || '').replace(/[⁰¹²³⁴⁵⁶⁷⁸⁹]+$/, '');
      const punct = NOTE_AFTER.exec(out.slice(c.end))[0];
      out = out.slice(0, c.start) + authorPrefix + punct + token + out.slice(c.end + punct.length);
    } else {
      // In-text style or citation inside a user footnote: keep exact position & space.
      // Trim a note style's trailing period when followed by punctuation or mid-sentence words.
      let before = out.slice(0, c.start), rest = out.slice(c.end);
      if (isNoteStyle && c.inFootnote) {
        const next = out.slice(c.end).replace(/^(?:<!--[\s\S]*?-->)+/, '');
        const shown = (c.runs || []).map((r) => r.text || '').join('').trimEnd();
        // Before a stop the citation's own always goes; before more of your sentence it stays on "Ibid." and its like.
        entry.trimTrailingPeriod = next.startsWith('.') || (GOES_ON.test(next) && !SHORTENED.test(shown));
        const me = how.get(c), stands = me.as;
        // A style that sets its stop inside the quotation marks takes your own stop or comma in with it.
        const yours = /^[.,](?![.,])/.test(next) ? next[0] : '', quoted = stands !== 'aside' && entry.trimTrailingPeriod && quoteEnds(c.runs || [], yours);
        if (quoted) { entry.runs = quoted; entry.trimTrailingPeriod = false; if (yours) rest = rest.replace(/^((?:<!--[\s\S]*?-->)*)[.,]/, '$1'); }
        if (stands !== 'alone' && /^Ibid\b/.test(shown)) entry.runs = entry.runs.map((x, i) => (i === c.runs.findIndex((y) => y.text) ? { ...x, text: x.text.replace(/^Ibid/, 'ibid') } : x));
        if (stands === 'aside') { entry.runs = asAside(entry.runs || [], me); entry.trimTrailingPeriod = false; }
        if (me.joins) before = before.replace(/(?:[ \t]|\r?\n[ \t>]*)+$/, '');
      }
      // A citation that reads as words may want a space before it on the page. Numbers set up high and asides that join do
      // not. Whether it does is seen when the words around it are drawn, with your italics and quotation marks already read.
      entry.takesSpace = !how.get(c)?.joins && !c.inText && /^[\p{L}([\u201C\u2018"]/u.test((entry.runs || []).map((r) => r.text || '').join(''));
      out = before + token + rest;
    }

    citationMap.set(c.index, entry);
  }

  return { splicedMarkdown: out, citationMap };
}

/**
 * Prepare all Scholar-formatted citations and the bibliography list for a manuscript across
 * all chapters, using built-in styles or any user-added `<archive>/scholar/styles/<id>.csl`.
 */
export async function prepareManuscriptCitations(archiveDir, ms, options = {}) {
  const requestedExplicit = typeof options.citationStyle === 'string' && options.citationStyle.trim().length > 0;
  const msDefaultStyle = normalizeCitationStyleId('', ms?.style);
  let styleId = normalizeCitationStyleId(options.citationStyle, ms?.style);
  let styleXml;
  const warnings = [];
  try {
    ({ xml: styleXml } = await getStyleXml(archiveDir, styleId));
  } catch (err) {
    const isManuscriptStyle = !requestedExplicit || styleId === msDefaultStyle;
    if (isManuscriptStyle && err?.statusCode === 404 && styleId !== 'chicago-note-bibliography') {
      warnings.push(
        `Citation style "${styleId}" could not be found; fell back to Chicago (notes & bibliography).`
      );
      styleId = 'chicago-note-bibliography';
      ({ xml: styleXml } = await getStyleXml(archiveDir, styleId));
    } else {
      throw err;
    }
  }
  const sources = await loadScholarSourcesMap(archiveDir, options.sources);

  const chaptersList = Array.isArray(ms?.chapters) ? ms.chapters : [];

  // Pass 1: collect all cited source IDs across the manuscript for consistent bibliography & disambiguation.
  const allManuscriptCitedIds = new Set();
  for (const ch of chaptersList) {
    const raw = String(ch.rawText || '');
    if (!raw) continue;
    const clusters = parseCitations(raw, { knownKeys: sources });
    for (const cl of clusters) {
      for (const it of cl.items) {
        const src = sources.get(it.key);
        if (src) allManuscriptCitedIds.add(src.id);
      }
    }
  }

  // Pass 2: render chapters sequentially carrying priorClusters for Ibid. / subsequent-note state,
  // while resetting note numbers to 1 at the start of each chapter, unless the notes are numbered through.
  const priorClusters = [];
  let notesBefore = 0;
  const chapterPlans = new Map();
  let styleMeta = null;
  let works = [];
  const missingSet = new Set();

  for (const ch of chaptersList) {
    const raw = String(ch.rawText || '');
    const rendered = renderManuscriptCitationsSync(raw, {
      sources,
      styleId,
      styleXml,
      firstNote: notesBefore + 1,
      notesBefore: options.notesThrough ? notesBefore : null,
      onlyKnown: true,
      priorClusters,
      allManuscriptCitedIds: allManuscriptCitedIds.size > 0 ? allManuscriptCitedIds : null,
    });
    if (!styleMeta) styleMeta = rendered.style;
    if (rendered.manuscriptBibliography?.length) {
      works = rendered.manuscriptBibliography;
    }
    for (const m of rendered.missing || []) missingSet.add(m);

    const { ordered, noteCount } = orderClustersInReadingOrder(raw, rendered.citations, { prints: (c) => c.items.some((it) => !it.missing) });
    for (const { cluster: c, inFootnote, unread, noteInChapter } of ordered) {
      if (!unread) priorClusters.push({ items: c.items, inText: c.inText, inFootnote, noteNumber: notesBefore + noteInChapter });
    }
    if (options.notesThrough) notesBefore += noteCount;

    const isNoteStyle = Boolean(rendered.style?.isNoteStyle);
    const { splicedMarkdown, citationMap } = spliceChapterCitations(raw, rendered.citations, {
      isNoteStyle,
    });
    chapterPlans.set(ch, {
      splicedMarkdown,
      citationMap,
      citations: rendered.citations,
      notes: rendered.notes,
    });
  }

  if (!styleMeta) {
    const proc = createCslProcessor({ styleXml, sources });
    styleMeta = proc.style;
  }
  if (!works.length && allManuscriptCitedIds.size > 0) {
    const proc = createCslProcessor({ styleXml, sources });
    works = proc.formatBibliography([...allManuscriptCitedIds]);
  }

  const missing = [...missingSet];
  if (missing.length > 0) {
    const list = missing.map((k) => `@${k}`).join(', ');
    warnings.push(`Unresolved citation key${missing.length === 1 ? '' : 's'} left as written: ${list}.`);
  }

  const styleClass = styleMeta?.class || (styleMeta?.isNoteStyle ? 'note' : 'in-text');
  const isNoteStyle = Boolean(styleMeta?.isNoteStyle ?? styleClass === 'note');

  return {
    styleId,
    style: styleMeta,
    styleClass,
    isNoteStyle,
    bibliographyHeading: bibliographyHeadingForStyle(styleId, styleClass),
    works,
    missing,
    warnings,
    chapterPlans,
  };
}
