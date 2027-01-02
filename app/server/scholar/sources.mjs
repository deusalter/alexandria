import { displayBook } from '../book-title.mjs';
import { registerSourceFileHook } from '../runtime-hooks.mjs';
import { authorShortFromSource } from '../../ui/js/cite-plain.js';
import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import {
  atomicWriteJson,
  ensureDir,
  readJsonIfExists,
  safeResolve,
  slugify,
} from '../fs-atomic.mjs';
import {
  assertObject,
  assertSafeId,
  extractYear,
  foldText,
  formatNamePlain,
  generateCitationKey,
  httpError,
  isSafeId,
  moveToTrash,
  naturalSort,
  normalizeDate,
  normalizeNameList,
  authorsOf,
  peopleOf,
  nowIso,
  pathExists,
  safeReadDir,
  withArchiveLock,
  shortTitleAlone,
} from './util.mjs';

export const CSL_TYPES = new Set([
  'article',
  'article-journal',
  'article-magazine',
  'article-newspaper',
  'bill',
  'book',
  'broadcast',
  'chapter',
  'classic',
  'collection',
  'dataset',
  'document',
  'entry',
  'entry-dictionary',
  'entry-encyclopedia',
  'event',
  'figure',
  'graphic',
  'hearing',
  'interview',
  'legal_case',
  'legislation',
  'manuscript',
  'map',
  'motion_picture',
  'musical_score',
  'pamphlet',
  'paper-conference',
  'patent',
  'performance',
  'periodical',
  'personal_communication',
  'post',
  'post-weblog',
  'regulation',
  'report',
  'review',
  'review-book',
  'software',
  'song',
  'speech',
  'standard',
  'thesis',
  'treaty',
  'webpage',
]);

const STRING_FIELDS = [
  'title',
  'title-short',
  'original-title',
  'reviewed-title',
  'container-title',
  'container-title-short',
  'collection-title',
  'collection-number',
  'volume',
  'volume-title',
  'volume-title-short',
  'issue',
  'part',
  'part-title',
  'page',
  'page-first',
  'number-of-pages',
  'number-of-volumes',
  'chapter-number',
  'section',
  'edition',
  'publisher',
  'publisher-place',
  'original-publisher',
  'original-publisher-place',
  'event',
  'event-title',
  'event-place',
  'genre',
  'medium',
  'dimensions',
  'scale',
  'DOI',
  'ISBN',
  'ISSN',
  'URL',
  'PMID',
  'PMCID',
  'language',
  'abstract',
  'note',
  'annote',
  'archive',
  'archive_location',
  'archive-place',
  'archive-collection',
  'call-number',
  'citation-key',
  'citation-label',
  'citation-number',
  'first-reference-note-number',
  'keyword',
  'number',
  'printing',
  'references',
  'source',
  'status',
  'supplement',
  'version',
  'jurisdiction',
  'authority',
  'division',
  'license',
];

const NAME_FIELDS = [
  'author',
  'editor',
  'translator',
  'container-author',
  'collection-editor',
  'chair',
  'compiler',
  'composer',
  'contributor',
  'curator',
  'director',
  'editorial-director',
  'executive-producer',
  'guest',
  'host',
  'illustrator',
  'interviewer',
  'narrator',
  'organizer',
  'original-author',
  'performer',
  'producer',
  'recipient',
  'reviewed-author',
  'script-writer',
  'series-creator',
];

const DATE_FIELDS = [
  'issued',
  'original-date',
  'accessed',
  'available-date',
  'event-date',
  'reviewed-date',
  'submitted',
];

const FIELD_ALIASES = {
  authors: 'author',
  editors: 'editor',
  translators: 'translator',
  titleShort: 'title-short',
  shortTitle: 'title-short',
  originalTitle: 'original-title',
  containerTitle: 'container-title',
  container: 'container-title',
  journal: 'container-title',
  collectionTitle: 'collection-title',
  pages: 'page',
  publisherPlace: 'publisher-place',
  place: 'publisher-place',
  originalPublisher: 'original-publisher',
  originalPublisherPlace: 'original-publisher-place',
  originalDate: 'original-date',
  originalYear: 'original-date',
  year: 'issued',
  doi: 'DOI',
  isbn: 'ISBN',
  issn: 'ISSN',
  url: 'URL',
  keywords: 'keyword',
  callNumber: 'call-number',
  archiveLocation: 'archive_location',
};

const FORBIDDEN_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

function sanitizePlainObject(obj) {
  if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return null;
  const out = {};
  for (const [k, v] of Object.entries(obj)) {
    if (FORBIDDEN_KEYS.has(k)) continue;
    if (v && typeof v === 'object' && !Array.isArray(v)) {
      out[k] = sanitizePlainObject(v);
    } else {
      out[k] = v;
    }
  }
  return out;
}

function cleanIdentifier(key, val) {
  let s = String(val).trim();
  if (!s) return '';
  if (key === 'DOI') {
    s = s
      .replace(/^https?:\/\/(?:dx\.)?doi\.org\//i, '')
      .replace(/^doi:\s*/i, '')
      .trim();
  }
  return s;
}

/**
 * Only allow attachment paths strictly under scholar/files/<sourceId>/<filename>.
 * Rejects any path traversal, absolute path, or reference outside that directory.
 */
function normalizeAttachments(list, sourceId) {
  if (!Array.isArray(list) || !sourceId) return [];
  const expectedPrefix = `scholar/files/${sourceId}/`;
  const out = [];
  for (const item of list) {
    if (!item || typeof item !== 'object') continue;
    const rawRel = typeof item.path === 'string' ? item.path.trim().replace(/\\/g, '/') : '';
    if (!rawRel || rawRel.includes('\0') || rawRel.startsWith('/')) continue;
    const parts = rawRel.split('/');
    if (parts.some((p) => p === '' || p === '.' || p === '..')) continue;
    const normalizedPath = parts.join('/');
    if (!normalizedPath.startsWith(expectedPrefix)) continue;
    const relUnderSource = normalizedPath.slice(expectedPrefix.length);
    if (!relUnderSource || relUnderSource.includes('/')) continue;

    const filename = typeof item.filename === 'string' && item.filename.trim()
      ? path.basename(item.filename.trim())
      : relUnderSource;
    if (!filename) continue;

    out.push({
      filename,
      path: normalizedPath,
      ...(typeof item.mimeType === 'string' && item.mimeType.trim() ? { mimeType: item.mimeType.trim() } : {}),
      ...(typeof item.title === 'string' && item.title.trim() ? { title: item.title.trim() } : {}),
      ...(typeof item.size === 'number' && Number.isFinite(item.size) && item.size >= 0 ? { size: item.size } : {}),
    });
  }
  return out;
}

/**
 * Normalize an arbitrary source input object into canonical CSL-JSON + x-alexandria metadata.
 */
/**
 * Whether it is known which parts of a source were emptied here: `emptied` says so, and one that was never saved again
 * has none. Of a source changed before this was written down nobody can tell.
 */
function knowsEmptied(source) {
  const meta = source?.['x-alexandria'];
  return Boolean(meta) && (Array.isArray(meta.emptied) || Boolean(meta.created && meta.created === meta.updated));
}

export function normalizeSource(input, { existingId = null, existingIds = new Set(), existing = null } = {}) {
  assertObject(input, 'Source');

  const raw = {};
  for (const [k, v] of Object.entries(input)) {
    if (FORBIDDEN_KEYS.has(k)) continue;
    const mapped = FIELD_ALIASES[k] || k;
    if (raw[mapped] === undefined || mapped === k) {
      raw[mapped] = v;
    }
  }

  const base = existing ? structuredClone(existing) : {};

  let type = raw.type !== undefined ? String(raw.type).trim().toLowerCase() : (base.type || 'book');
  if (!CSL_TYPES.has(type)) {
    if (type === 'journal' || type === 'journal-article') type = 'article-journal';
    else if (type === 'incollection' || type === 'book-section') type = 'chapter';
    else if (type === 'conference' || type === 'conference-paper') type = 'paper-conference';
    else if (type === 'web' || type === 'website') type = 'webpage';
    else if (type === 'other' || type === 'misc') type = 'document';
    else if (raw.type !== undefined) {
      throw httpError(400, `Unsupported CSL source type: ${raw.type}`);
    } else {
      type = 'book';
    }
  }

  const out = {
    ...base,
    type,
  };

  for (const field of STRING_FIELDS) {
    if (raw[field] === undefined) continue;
    if (raw[field] === null || raw[field] === '') {
      delete out[field];
      continue;
    }
    if (field === 'keyword' && Array.isArray(raw[field])) {
      const joined = raw[field].map((x) => String(x).trim()).filter(Boolean).join(', ');
      if (joined) out[field] = joined;
      else delete out[field];
      continue;
    }
    const cleaned = cleanIdentifier(field, raw[field]);
    if (cleaned) out[field] = cleaned;
    else delete out[field];
  }

  for (const field of NAME_FIELDS) {
    if (raw[field] === undefined) continue;
    if (raw[field] === null || raw[field] === '') {
      delete out[field];
      continue;
    }
    const list = normalizeNameList(raw[field]);
    if (list.length) out[field] = list;
    else delete out[field];
  }

  for (const field of DATE_FIELDS) {
    if (raw[field] === undefined) continue;
    if (raw[field] === null || raw[field] === '') {
      delete out[field];
      continue;
    }
    const normalized = normalizeDate(raw[field]);
    if (normalized) out[field] = normalized;
    else delete out[field];
  }

  // Standard CSL-JSON `custom` extension object
  if (raw.custom !== undefined) {
    if (raw.custom === null) {
      delete out.custom;
    } else if (typeof raw.custom === 'object' && !Array.isArray(raw.custom)) {
      const cleanCustom = sanitizePlainObject(raw.custom);
      if (cleanCustom && Object.keys(cleanCustom).length) out.custom = cleanCustom;
      else delete out.custom;
    }
  }

  if (!out.title || !String(out.title).trim()) {
    throw httpError(400, 'Source title is required.');
  }

  // ID / citation key
  let id = existingId || null;
  if (!id) {
    const requestedId = raw.id ?? raw['citation-key'] ?? base.id ?? null;
    if (requestedId != null && String(requestedId).trim() !== '') {
      const candidate = String(requestedId).trim();
      if (isSafeId(candidate)) {
        id = candidate;
      } else {
        id = slugify(candidate, 'source');
        // Preserve the original non-filename-safe key (e.g. DBLP:smith/2000) so manuscript citations still resolve it.
        if (!out['citation-key']) {
          out['citation-key'] = candidate;
        }
      }
    } else {
      id = generateCitationKey(out, existingIds);
    }
  }
  assertSafeId(id, 'source id');
  out.id = id;

  const prevMeta = (base['x-alexandria'] && typeof base['x-alexandria'] === 'object') ? base['x-alexandria'] : {};
  const inputMeta = (raw['x-alexandria'] && typeof raw['x-alexandria'] === 'object') ? raw['x-alexandria'] : {};
  const now = nowIso();

  const workId =
    raw.workId !== undefined
      ? (raw.workId ? String(raw.workId).trim() : null)
      : (inputMeta.workId !== undefined ? (inputMeta.workId ? String(inputMeta.workId).trim() : null) : (prevMeta.workId ?? null));

  const attachments =
    raw.attachments !== undefined
      ? normalizeAttachments(raw.attachments, id)
      : (inputMeta.attachments !== undefined
        ? normalizeAttachments(inputMeta.attachments, id)
        : normalizeAttachments(prevMeta.attachments, id));

  const meta = {
    created: prevMeta.created || inputMeta.created || now,
    updated: now,
  };
  // What was emptied by hand stays empty: no list fills it again. What is written again is no longer among them.
  const source = existing || { 'x-alexandria': inputMeta }, known = knowsEmptied(source), before = source['x-alexandria']?.emptied;
  const emptied = new Set(Array.isArray(before) ? before.filter((f) => typeof f === 'string') : []);
  for (const f of [...STRING_FIELDS, ...NAME_FIELDS, ...DATE_FIELDS]) {
    if (out[f] !== undefined) emptied.delete(f);
    else if (raw[f] !== undefined && !inputMeta.importedFrom) emptied.add(f);
  }
  if (known || (!existing && emptied.size)) meta.emptied = [...emptied].sort();
  if (workId) {
    assertSafeId(workId, 'workId');
    meta.workId = workId;
  }
  if (attachments.length) {
    meta.attachments = attachments;
  }
  if (typeof inputMeta.importedFrom === 'string' && inputMeta.importedFrom.trim()) {
    meta.importedFrom = inputMeta.importedFrom.trim();
  } else if (prevMeta.importedFrom) {
    meta.importedFrom = prevMeta.importedFrom;
  }

  out['x-alexandria'] = meta;
  return out;
}

/**
 * Strip Alexandria-internal metadata so exported CSL-JSON conforms strictly to CSL-JSON.
 */
export function stripInternalFields(source) {
  const copy = structuredClone(source);
  delete copy['x-alexandria'];
  return copy;
}

export function sourcesDir(archiveDir) {
  return safeResolve(archiveDir, 'scholar', 'sources');
}

export function sourceFilePath(archiveDir, id) {
  assertSafeId(id, 'source id');
  return safeResolve(archiveDir, 'scholar', 'sources', `${id}.json`);
}

function entryQueryScore(entry, needle) {
  if (!needle) return 1;

  if (entry.foldedId === needle || (entry.foldedKey && entry.foldedKey === needle)) return 100;
  if (entry.foldedTitle === needle || entry.foldedShortTitle === needle) return 95;
  if (entry.foldedId.startsWith(needle) || (entry.foldedKey && entry.foldedKey.startsWith(needle))) return 90;
  if (entry.foldedTitle.startsWith(needle) || entry.foldedShortTitle.startsWith(needle)) return 85;
  if (entry.foldedAuthors.startsWith(needle)) return 80;
  if (entry.foldedTitle.includes(needle) || entry.foldedShortTitle.includes(needle)) return 70;
  if (entry.foldedAuthors.includes(needle)) return 65;
  if (entry.foldedId.includes(needle) || (entry.foldedKey && entry.foldedKey.includes(needle))) return 60;
  if (entry.foldedContrib.includes(needle)) return 50;
  return entry.foldedRest.includes(needle) ? 30 : 0;
}

// What the Reader can open, and which of several is opened first.
const READS = ['.pdf', '.epub', '.docx', '.md', '.txt', '.html', '.htm'];
/** The files that came with a source and can be read, the best first. */
export const readableFiles = (source) => (source?.['x-alexandria']?.attachments || [])
  .map((file) => ({ file, at: READS.indexOf(path.extname(String(file?.filename || '')).toLowerCase()) }))
  .filter((x) => x.at >= 0).sort((a, b) => a.at - b.at).map((x) => x.file);

/**
 * Concise picker row for Studio citation autocomplete: { key, id, author, year, title, type }.
 */
export function formatSourcePickerRow(source) {
  const people = source.author?.length
    ? source.author
    : (source.editor?.length ? source.editor : (source.translator || []));
  const authorStr = people.map(formatNamePlain).filter(Boolean).join(', ');
  const y = extractYear(source.issued) ?? extractYear(source['original-date']);
  const year = y != null ? (y < 0 ? `${-y} BC` : String(y)) : (source.issued?.literal || '');
  return {
    key: source.id,
    id: source.id,
    author: authorStr,
    authorShort: authorShortFromSource(source),
    year,
    title: source.title || '',
    type: source.type || 'document',
    workId: source['x-alexandria']?.workId || null,
    ...(readableFiles(source).length ? { file: true } : {}), // it came with one that can be read
  };
}

// ---------------------------------------------------------------------------
// Per-archive pre-indexed in-memory source cache (plain files remain the source of truth)
// ---------------------------------------------------------------------------

const SOURCE_CACHE = new Map();
const MAX_SOURCE_CACHES = 16;
const READ_BATCH_CONCURRENCY = 64;
const STAT_SWEEP_MIN_INTERVAL_MS = 1000;
const STAT_SWEEP_CHUNK_SIZE = 16;

function buildIndexedEntry(data, diskId, fileStat = null) {
  const id = data.id || diskId;
  const rawKey = typeof data['citation-key'] === 'string' ? data['citation-key'].trim() : '';
  const workId = data['x-alexandria']?.workId || null;
  const hasAttach = Array.isArray(data['x-alexandria']?.attachments) && data['x-alexandria'].attachments.length > 0;
  const rawPicker = formatSourcePickerRow(data);
  if (rawKey) rawPicker.key = rawKey;
  const finalPickerRow = Object.freeze(rawPicker);
  return {
    id,
    diskId,
    lowerDiskId: diskId.toLowerCase(),
    rawKey,
    data,
    pickerRow: finalPickerRow,
    type: data.type || 'document',
    workId,
    hasFile: Boolean(workId || hasAttach),
    mtimeMs: fileStat?.mtimeMs ?? 0,
    size: fileStat?.size ?? 0,
    sortRank: 0,
    foldedId: foldText(id),
    foldedKey: rawKey ? foldText(rawKey) : '',
    foldedTitle: foldText(data.title),
    foldedShortTitle: foldText(data['title-short']),
    foldedAuthors: foldText((data.author || []).map(formatNamePlain).join(' ')),
    foldedContrib: foldText([
      ...(data.editor || []).map(formatNamePlain),
      ...(data.translator || []).map(formatNamePlain),
    ].join(' ')),
    foldedRest: foldText([
      data['container-title'],
      data['collection-title'],
      data.publisher,
      data.DOI,
      data.ISBN,
      data.ISSN,
      data.note,
      data.keyword,
    ].filter(Boolean).join(' ')),
  };
}

async function safeStatPath(p) {
  try {
    return await fs.stat(p);
  } catch (err) {
    if (err && err.code === 'ENOENT') return null;
    throw err;
  }
}

function dirStatMatches(cache, st) {
  if (!st) return !cache.dirExists;
  return (
    cache.dirExists &&
    st.mtimeMs === cache.dirMtimeMs &&
    st.ctimeMs === cache.dirCtimeMs &&
    st.ino === cache.dirIno &&
    st.birthtimeMs === cache.dirBirthtimeMs
  );
}

function setDirStat(cache, st) {
  if (!st) {
    cache.dirExists = false;
    cache.dirMtimeMs = 0;
    cache.dirCtimeMs = 0;
    cache.dirIno = 0;
    cache.dirBirthtimeMs = 0;
    return;
  }
  cache.dirExists = true;
  cache.dirMtimeMs = st.mtimeMs;
  cache.dirCtimeMs = st.ctimeMs;
  cache.dirIno = st.ino;
  cache.dirBirthtimeMs = st.birthtimeMs;
}

export function closeSourceCache(archiveDir = null) {
  if (archiveDir == null) {
    for (const cache of SOURCE_CACHE.values()) cache.closed = true;
    SOURCE_CACHE.clear();
    return;
  }
  const key = archiveGenKey(archiveDir);
  const cache = SOURCE_CACHE.get(key);
  if (cache) {
    cache.closed = true;
    SOURCE_CACHE.delete(key);
  }
}

async function readSourceEntryFileWithStatus(dir, fileName) {
  const filePath = safeResolve(dir, fileName);
  const diskId = path.basename(fileName, path.extname(fileName));
  let st;
  let raw;
  try {
    st = await fs.stat(filePath);
    if (!st.isFile()) return { status: 'missing', diskId, lowerDiskId: diskId.toLowerCase() };
    raw = await fs.readFile(filePath, 'utf8');
  } catch {
    return { status: 'missing', diskId, lowerDiskId: diskId.toLowerCase() };
  }
  let data;
  try {
    data = JSON.parse(raw.replace(/^\uFEFF/, ''));
  } catch {
    return { status: 'unreadable', diskId, lowerDiskId: diskId.toLowerCase(), mtimeMs: st.mtimeMs, size: st.size };
  }
  if (!data || typeof data !== 'object' || Array.isArray(data)) {
    return { status: 'unreadable', diskId, lowerDiskId: diskId.toLowerCase(), mtimeMs: st.mtimeMs, size: st.size };
  }
  if (!data.id) data.id = diskId;
  return { status: 'ok', entry: buildIndexedEntry(data, diskId, st) };
}

function rebuildDerivedMaps(cache) {
  const entries = cache.entries;
  for (let i = 0; i < entries.length; i++) {
    entries[i].sortRank = i;
  }
  cache.sourceMap = new Map();
  cache.byWorkId = new Map();
  for (const e of entries) {
    cache.sourceMap.set(e.id, e.data);
    if (e.rawKey && !cache.sourceMap.has(e.rawKey)) {
      cache.sourceMap.set(e.rawKey, e.data);
    }
    if (e.workId) {
      let bucket = cache.byWorkId.get(e.workId);
      if (!bucket) {
        bucket = [];
        cache.byWorkId.set(e.workId, bucket);
      }
      bucket.push(e);
    }
  }
}

function binaryInsertIndex(entries, entry) {
  let lo = 0;
  let hi = entries.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    const cmp = naturalSort(entries[mid].id, entry.id);
    if (cmp < 0 || (cmp === 0 && naturalSort(entries[mid].diskId, entry.diskId) < 0)) {
      lo = mid + 1;
    } else {
      hi = mid;
    }
  }
  return lo;
}

function materializeCache(cache) {
  if (!cache.entriesDirty) return;
  if (cache.pendingDeltas && cache.pendingDeltas.length <= 16) {
    for (const { lowerDiskId, prevEntry, nextEntry } of cache.pendingDeltas) {
      if (prevEntry) {
        const idx = cache.entries.indexOf(prevEntry);
        if (idx !== -1) cache.entries.splice(idx, 1);
      } else {
        const idx = cache.entries.findIndex((e) => e.lowerDiskId === lowerDiskId);
        if (idx !== -1) cache.entries.splice(idx, 1);
      }
      if (nextEntry) {
        const insertAt = binaryInsertIndex(cache.entries, nextEntry);
        cache.entries.splice(insertAt, 0, nextEntry);
      }
    }
  } else {
    const all = [...cache.byDiskId.values()];
    all.sort((a, b) => naturalSort(a.id, b.id) || naturalSort(a.diskId, b.diskId));
    cache.entries = all;
  }
  cache.pendingDeltas = [];
  rebuildDerivedMaps(cache);
  cache.entriesDirty = false;
}

function getOrCreateCache(archiveDir) {
  const key = archiveGenKey(archiveDir);
  let cache = SOURCE_CACHE.get(key);
  if (cache) {
    SOURCE_CACHE.delete(key);
    SOURCE_CACHE.set(key, cache);
    return cache;
  }
  if (SOURCE_CACHE.size >= MAX_SOURCE_CACHES) {
    const oldestKey = SOURCE_CACHE.keys().next().value;
    const oldest = SOURCE_CACHE.get(oldestKey);
    if (oldest) oldest.closed = true;
    SOURCE_CACHE.delete(oldestKey);
  }
  cache = {
    key,
    archiveDir,
    dir: sourcesDir(archiveDir),
    closed: false,
    dirExists: false,
    dirMtimeMs: 0,
    dirCtimeMs: 0,
    dirIno: 0,
    dirBirthtimeMs: 0,
    loadedGen: -1,
    fullDirty: true,
    entriesDirty: false,
    pendingDeltas: [],
    activeReload: null,
    sweepRunning: false,
    lastSweepAt: 0,
    entries: [],
    byDiskId: new Map(),
    unreadableFiles: new Map(),
    byWorkId: new Map(),
    sourceMap: new Map(),
    version: 0,
    loadPromise: null,
  };
  SOURCE_CACHE.set(key, cache);
  return cache;
}

function applyDeltaToCache(cache, lowerDiskId, nextEntry) {
  const prevEntry = cache.byDiskId.get(lowerDiskId) || null;
  if (nextEntry) {
    cache.byDiskId.set(lowerDiskId, nextEntry);
    cache.unreadableFiles.delete(lowerDiskId);
  } else {
    cache.byDiskId.delete(lowerDiskId);
  }
  if (cache.pendingDeltas && cache.pendingDeltas.length <= 16) {
    cache.pendingDeltas.push({ lowerDiskId, prevEntry, nextEntry });
  } else {
    cache.pendingDeltas = null;
  }
  cache.entriesDirty = true;
  cache.version += 1;
}

async function fullReloadCache(cache) {
  const st = await safeStatPath(cache.dir);
  if (!st) {
    setDirStat(cache, null);
    cache.entries = [];
    cache.byDiskId.clear();
    cache.unreadableFiles.clear();
    cache.byWorkId.clear();
    cache.sourceMap = new Map();
    cache.pendingDeltas = [];
    cache.entriesDirty = false;
    cache.loadedGen = getArchiveGeneration(cache.archiveDir);
    cache.fullDirty = false;
    cache.lastSweepAt = Date.now();
    cache.version += 1;
    return;
  }

  // Capture any internal writes that finish while this scan is running so we never discard the snapshot
  // or return an empty list under continuous writes.
  const overlay = new Map();
  cache.activeReload = overlay;

  try {
    const fileNames = (await safeReadDir(cache.dir))
      .filter((d) => d.isFile() && d.name.toLowerCase().endsWith('.json'))
      .map((d) => d.name);

    const loaded = new Array(fileNames.length);
    let cursor = 0;
    const workers = Math.min(READ_BATCH_CONCURRENCY, Math.max(fileNames.length, 1));
    await Promise.all(
      Array.from({ length: workers }, async () => {
        while (cursor < fileNames.length) {
          const i = cursor++;
          loaded[i] = await readSourceEntryFileWithStatus(cache.dir, fileNames[i]);
        }
      })
    );

    const postSt = await safeStatPath(cache.dir);
    const endGen = getArchiveGeneration(cache.archiveDir);
    const byDiskId = new Map();
    const unreadableFiles = new Map();
    for (const res of loaded) {
      if (!res || res.status === 'missing') continue;
      if (res.status === 'unreadable') {
        unreadableFiles.set(res.lowerDiskId, {
          lowerDiskId: res.lowerDiskId,
          diskId: res.diskId,
          mtimeMs: res.mtimeMs,
          size: res.size,
        });
      } else {
        byDiskId.set(res.entry.lowerDiskId, res.entry);
      }
    }
    for (const [lowerDiskId, overlaid] of overlay.entries()) {
      unreadableFiles.delete(lowerDiskId);
      if (overlaid) byDiskId.set(lowerDiskId, overlaid);
      else byDiskId.delete(lowerDiskId);
    }

    cache.byDiskId = byDiskId;
    cache.unreadableFiles = unreadableFiles;
    cache.pendingDeltas = null;
    cache.entriesDirty = true;
    materializeCache(cache);
    setDirStat(cache, postSt || st);
    cache.loadedGen = endGen;
    cache.fullDirty = false;
    cache.lastSweepAt = Date.now();
    cache.version += 1;
  } finally {
    if (cache.activeReload === overlay) {
      cache.activeReload = null;
    }
  }
}

/**
 * Non-blocking chunked stat sweep that detects external in-place edits to existing source files
 * (including previously unreadable files fixed in place) without holding any OS directory watch handles.
 */
function scheduleBackgroundStatSweep(cache) {
  if (
    cache.closed ||
    cache.sweepRunning ||
    cache.fullDirty ||
    !cache.dirExists ||
    (!cache.entries.length && !cache.unreadableFiles.size)
  ) {
    return;
  }
  const now = Date.now();
  if (now - cache.lastSweepAt < STAT_SWEEP_MIN_INTERVAL_MS) return;

  cache.sweepRunning = true;
  cache.lastSweepAt = now;
  const startIno = cache.dirIno;
  const snapshot = [
    ...cache.entries.map((e) => ({
      lowerDiskId: e.lowerDiskId,
      diskId: e.diskId,
      mtimeMs: e.mtimeMs,
      size: e.size,
      wasUnreadable: false,
    })),
    ...[...cache.unreadableFiles.values()].map((u) => ({
      lowerDiskId: u.lowerDiskId,
      diskId: u.diskId,
      mtimeMs: u.mtimeMs,
      size: u.size,
      wasUnreadable: true,
    })),
  ];

  (async () => {
    try {
      for (let i = 0; i < snapshot.length; i += STAT_SWEEP_CHUNK_SIZE) {
        if (cache.closed || cache.fullDirty || !cache.dirExists || cache.dirIno !== startIno) return;
        const chunk = snapshot.slice(i, i + STAT_SWEEP_CHUNK_SIZE);
        await Promise.all(
          chunk.map(async (item) => {
            if (cache.closed || cache.fullDirty) return;
            const current = item.wasUnreadable
              ? cache.unreadableFiles.get(item.lowerDiskId)
              : cache.byDiskId.get(item.lowerDiskId);
            if (!current || current.mtimeMs !== item.mtimeMs || current.size !== item.size) return;
            const fileName = `${item.diskId}.json`;
            const filePath = safeResolve(cache.dir, fileName);
            const st = await safeStatPath(filePath).catch(() => null);
            if (cache.closed || cache.fullDirty) return;
            const latest = item.wasUnreadable
              ? cache.unreadableFiles.get(item.lowerDiskId)
              : cache.byDiskId.get(item.lowerDiskId);
            if (latest !== current) return;
            if (!st || !st.isFile()) {
              cache.unreadableFiles.delete(item.lowerDiskId);
              if (!item.wasUnreadable) applyDeltaToCache(cache, item.lowerDiskId, null);
              return;
            }
            if (st.mtimeMs !== item.mtimeMs || st.size !== item.size) {
              const refreshed = await readSourceEntryFileWithStatus(cache.dir, fileName);
              if (cache.closed || cache.fullDirty) return;
              const checkLatest = item.wasUnreadable
                ? cache.unreadableFiles.get(item.lowerDiskId)
                : cache.byDiskId.get(item.lowerDiskId);
              if (checkLatest !== current) return;
              if (refreshed.status === 'ok') {
                cache.unreadableFiles.delete(item.lowerDiskId);
                applyDeltaToCache(cache, item.lowerDiskId, refreshed.entry);
              } else if (refreshed.status === 'unreadable') {
                cache.unreadableFiles.set(item.lowerDiskId, {
                  lowerDiskId: item.lowerDiskId,
                  diskId: item.diskId,
                  mtimeMs: refreshed.mtimeMs,
                  size: refreshed.size,
                });
                if (!item.wasUnreadable) applyDeltaToCache(cache, item.lowerDiskId, null);
              } else {
                cache.unreadableFiles.delete(item.lowerDiskId);
                if (!item.wasUnreadable) applyDeltaToCache(cache, item.lowerDiskId, null);
              }
            }
          })
        );
        if (i + STAT_SWEEP_CHUNK_SIZE < snapshot.length) {
          await new Promise((r) => setImmediate(r));
        }
      }
    } finally {
      cache.sweepRunning = false;
      cache.lastSweepAt = Date.now();
    }
  })().catch(() => {
    cache.sweepRunning = false;
  });
}

async function ensureSourceCache(archiveDir) {
  const cache = getOrCreateCache(archiveDir);
  if (cache.loadPromise) {
    await cache.loadPromise;
  }

  const currentGen = getArchiveGeneration(archiveDir);
  if (cache.loadedGen !== currentGen) {
    cache.fullDirty = true;
  }

  const st = await safeStatPath(cache.dir);
  if (cache.loadPromise) {
    await cache.loadPromise;
    return ensureSourceCache(archiveDir);
  }
  if (!st) {
    if (cache.dirExists || cache.fullDirty) {
      setDirStat(cache, null);
      cache.entries = [];
      cache.byDiskId.clear();
      cache.unreadableFiles.clear();
      cache.byWorkId.clear();
      cache.sourceMap = new Map();
      cache.pendingDeltas = [];
      cache.entriesDirty = false;
      cache.loadedGen = currentGen;
      cache.fullDirty = false;
      cache.version += 1;
    }
    return cache;
  }

  if (!dirStatMatches(cache, st)) {
    cache.fullDirty = true;
  }

  if (cache.fullDirty) {
    if (cache.loadPromise) {
      await cache.loadPromise;
      return ensureSourceCache(archiveDir);
    }
    const p = fullReloadCache(cache).finally(() => {
      if (cache.loadPromise === p) cache.loadPromise = null;
    });
    cache.loadPromise = p;
    await p;
    return cache;
  }

  if (cache.entriesDirty) {
    materializeCache(cache);
  }

  scheduleBackgroundStatSweep(cache);
  return cache;
}

async function syncCacheAfterWrite(
  archiveDir,
  { saved = null, removedDiskId = null, newGen = null, preDirStat = undefined } = {}
) {
  const key = archiveGenKey(archiveDir);
  const cache = SOURCE_CACHE.get(key);
  if (!cache) return;

  // Build entry synchronously BEFORE any await so an in-flight fullReloadCache overlay
  // always receives the write even if fullReloadCache finishes on the next microtask.
  const savedEntry = saved ? buildIndexedEntry(saved, saved.id, null) : null;
  if (cache.activeReload) {
    if (removedDiskId) cache.activeReload.set(removedDiskId.toLowerCase(), null);
    if (savedEntry) cache.activeReload.set(savedEntry.lowerDiskId, savedEntry);
  }

  if (savedEntry) {
    const fileStat = await safeStatPath(sourceFilePath(archiveDir, saved.id)).catch(() => null);
    if (fileStat) {
      savedEntry.mtimeMs = fileStat.mtimeMs;
      savedEntry.size = fileStat.size;
    }
  }

  if (cache.fullDirty) return;

  // If the directory changed externally BEFORE our write, do not mask it by overwriting cached dir stats.
  if (
    preDirStat !== undefined &&
    cache.dirExists &&
    (!preDirStat ||
      preDirStat.ino !== cache.dirIno ||
      preDirStat.birthtimeMs !== cache.dirBirthtimeMs ||
      preDirStat.mtimeMs > cache.dirMtimeMs ||
      preDirStat.ctimeMs > cache.dirCtimeMs)
  ) {
    cache.fullDirty = true;
    return;
  }

  if (newGen == null || cache.loadedGen + 1 !== newGen) {
    cache.fullDirty = true;
    return;
  }

  if (removedDiskId) {
    applyDeltaToCache(cache, removedDiskId.toLowerCase(), null);
  }
  if (savedEntry) {
    applyDeltaToCache(cache, savedEntry.lowerDiskId, savedEntry);
  }
  cache.loadedGen = newGen;

  const postSt = await safeStatPath(cache.dir).catch(() => null);
  if (postSt) {
    setDirStat(cache, postSt);
  }
}

/** The file of a source is another now, or gone. When it was not written here, all of them are read again with the next question; so they are without a name, when nobody knows which files changed. */
export async function sourceFileChanged(archiveDir, fileName = null) {
  if (fileName === null) return void bumpArchiveGeneration(archiveDir);
  const cache = SOURCE_CACHE.get(archiveGenKey(archiveDir));
  if (!cache || cache.fullDirty || !/^[^/]+\.json$/i.test(fileName)) return;
  const id = fileName.slice(0, -'.json'.length).toLowerCase();
  const st = await safeStatPath(safeResolve(cache.dir, fileName)).catch(() => null);
  const held = cache.byDiskId.get(id) || cache.unreadableFiles.get(id);
  if (held?.mtimeMs !== st?.mtimeMs || held?.size !== st?.size) bumpArchiveGeneration(archiveDir);
}
registerSourceFileHook(sourceFileChanged);

function queryCacheEntries(cache, filter = {}) {
  const hasQuery = Boolean(filter.q && String(filter.q).trim());
  const needle = hasQuery ? foldText(filter.q).trim() : '';
  const hasType = Boolean(filter.type);
  const hasWorkId = Boolean(filter.workId);
  const wantHasFile = filter.hasFile === true;

  // Fast path: filter by workId uses O(1) index
  const baseList = hasWorkId ? (cache.byWorkId.get(filter.workId) || []) : cache.entries;

  if (!hasQuery && !hasType && !wantHasFile) {
    return baseList;
  }

  if (!hasQuery) {
    const out = [];
    for (let i = 0; i < baseList.length; i++) {
      const e = baseList[i];
      if (hasType && e.type !== filter.type) continue;
      if (wantHasFile && !e.hasFile) continue;
      out.push(e);
    }
    return out;
  }

  const scored = [];
  for (let i = 0; i < baseList.length; i++) {
    const e = baseList[i];
    if (hasType && e.type !== filter.type) continue;
    if (wantHasFile && !e.hasFile) continue;
    const score = entryQueryScore(e, needle);
    if (score === 0) continue;
    scored.push({ entry: e, score });
  }
  scored.sort((a, b) => b.score - a.score || a.entry.sortRank - b.entry.sortRank);
  return scored.map((s) => s.entry);
}

export async function listSources(archiveDir, filter = {}) {
  const cache = await ensureSourceCache(archiveDir);
  const entries = queryCacheEntries(cache, filter);
  return entries.map((e) => e.data);
}

export async function listSourcePickerRows(archiveDir, filter = {}) {
  const cache = await ensureSourceCache(archiveDir);
  const entries = queryCacheEntries(cache, filter);
  return entries.map((e) => e.pickerRow);
}

export async function listSourcesWithPicker(archiveDir, filter = {}) {
  const cache = await ensureSourceCache(archiveDir);
  const entries = queryCacheEntries(cache, filter);
  return {
    sources: entries.map((e) => e.data),
    picker: entries.map((e) => e.pickerRow),
  };
}

export async function getCachedSourcesMap(archiveDir) {
  const cache = await ensureSourceCache(archiveDir);
  return { sourceMap: cache.sourceMap, version: cache.version };
}

/**
 * Returns Map<lowercaseId, actualIdOnDisk> for case-insensitive collision safety across OSes.
 */
async function getSourceIdMap(archiveDir) {
  const dir = sourcesDir(archiveDir);
  const entries = await safeReadDir(dir);
  const map = new Map();
  for (const d of entries) {
    if (d.isFile() && d.name.toLowerCase().endsWith('.json')) {
      const id = path.basename(d.name, '.json');
      map.set(id.toLowerCase(), id);
    }
  }
  return map;
}

export async function getSourceIds(archiveDir) {
  const map = await getSourceIdMap(archiveDir);
  return new Set(map.values());
}

export async function getSource(archiveDir, id) {
  assertSafeId(id, 'source id');
  const idMap = await getSourceIdMap(archiveDir);
  const actualId = idMap.get(id.toLowerCase());
  if (!actualId || actualId !== id) return null;
  const filePath = sourceFilePath(archiveDir, actualId);
  const data = await readJsonIfExists(filePath, null);
  if (!data || typeof data !== 'object' || Array.isArray(data)) return null;
  if (!data.id) data.id = actualId;
  return data;
}

function normDoiForMatch(doi) {
  return String(doi || '').trim().toLowerCase();
}

function normIsbnForMatch(isbn) {
  return String(isbn || '').replace(/[^0-9xX]/g, '').toLowerCase();
}

function firstAuthorKey(src) {
  const person = src?.author?.[0] || src?.editor?.[0] || src?.translator?.[0] || null;
  if (!person) return '';
  return foldText(person.family || person.literal || person.given || '').trim();
}

function translatorsKey(src) {
  return (src?.translator || [])
    .map((n) => foldText(n.family || n.literal || n.given || '').trim())
    .filter(Boolean)
    .sort()
    .join('|');
}

function normField(val) {
  return foldText(val || '').trim();
}

function isSameWork(existing, candidate) {
  const eDoi = normDoiForMatch(existing.DOI);
  const cDoi = normDoiForMatch(candidate.DOI);
  if (eDoi && cDoi) {
    if (eDoi !== cDoi) return false;
    // Different chapters in a book can share a book DOI; require matching title for chapters
    if (existing.type === 'chapter' || candidate.type === 'chapter') {
      if (normField(existing.title) !== normField(candidate.title)) return false;
    }
    if (normField(existing.volume) !== normField(candidate.volume)) return false;
    if (normField(existing.edition) !== normField(candidate.edition)) return false;
    const ePage = normField(existing.page);
    const cPage = normField(candidate.page);
    if (ePage && cPage && ePage !== cPage) return false;
    return true;
  }

  const eTitle = normField(existing.title);
  const cTitle = normField(candidate.title);
  if (!eTitle || eTitle !== cTitle) return false;

  if (existing.type !== candidate.type) return false;
  if (translatorsKey(existing) !== translatorsKey(candidate)) return false;
  if (normField(existing['container-title']) !== normField(candidate['container-title'])) return false;
  if (normField(existing.volume) !== normField(candidate.volume)) return false;
  if (normField(existing.issue) !== normField(candidate.issue)) return false;
  if (normField(existing.edition) !== normField(candidate.edition)) return false;
  const ePage = normField(existing.page);
  const cPage = normField(candidate.page);
  if (ePage && cPage && ePage !== cPage) return false;

  const eIsbn = normIsbnForMatch(existing.ISBN);
  const cIsbn = normIsbnForMatch(candidate.ISBN);
  if (eIsbn && cIsbn) {
    if (eIsbn !== cIsbn) return false;
    if (existing.type !== 'chapter') return true;
  }

  if (firstAuthorKey(existing) !== firstAuthorKey(candidate)) return false;

  const eYear = extractYear(existing.issued) ?? extractYear(existing['original-date']);
  const cYear = extractYear(candidate.issued) ?? extractYear(candidate['original-date']);
  return eYear === cYear;
}

const everyName = (src) => (src.author || []).map((n) => foldText(formatNamePlain(n)).split(/\s+/).sort().join(' ')).sort().join('|');
/** Whether two entries for one file say the same of it, as far as both say something. */
function agree(a, b) {
  const years = [a, b].map((s) => extractYear(s.issued) ?? extractYear(s['original-date']));
  return normField(a.title) !== '' && normField(a.title) === normField(b.title) && everyName(a) === everyName(b) && (years.includes(undefined) || years.includes(null) || years[0] === years[1])
    && translatorsKey(a) === translatorsKey(b) && !(a.edition && b.edition && normField(a.edition) !== normField(b.edition));
}
/** A paper often says nothing of its year or its journal: then its title and everybody who wrote it tell what it is. */
const saysNoYearOf = (existing, candidate) => !candidate.issued && !candidate['original-date'] && everyName(candidate) !== '' && agree(existing, candidate);

/** Whether one of the files that came with a source is this book's own. */
async function cameWithFile(archiveDir, source, meta) {
  if (source.type === 'chapter' && normField(source.title) !== normField(meta.title)) return false; // the file may be the whole volume
  const print = typeof meta.sourceHash === 'string' && meta.sourceHash.trim().toLowerCase();
  if (!print) return false;
  const own = (await safeReadDir(safeResolve(archiveDir, 'books', meta.id))).find((e) => e.isFile() && /^source\.[^.]+$/i.test(e.name));
  const size = own && (await safeStatPath(safeResolve(archiveDir, 'books', meta.id, own.name)))?.size;
  for (const file of readableFiles(source)) {
    if (size && file.size && file.size !== size) continue;
    try {
      if (crypto.createHash('sha256').update(await fs.readFile(safeResolve(archiveDir, 'scholar', 'files', source.id, file.filename))).digest('hex') === print) return true;
    } catch { /* it is not here any more */ }
  }
  return false;
}

async function renameDirCaseSafe(oldDir, newDir) {
  if (oldDir === newDir) return;
  const parent = path.dirname(newDir);
  const tmpDir = path.join(parent, `.tmp-case-${crypto.randomBytes(6).toString('hex')}`);
  for (let attempt = 0; attempt < 6; attempt++) {
    try {
      await fs.rename(oldDir, tmpDir);
      await fs.rename(tmpDir, newDir);
      return;
    } catch (err) {
      if (err && (err.code === 'EPERM' || err.code === 'EACCES' || err.code === 'EBUSY') && attempt < 5) {
        await new Promise((r) => setTimeout(r, 25 * (attempt + 1)));
        continue;
      }
      throw err;
    }
  }
}

const ARCHIVE_GENERATIONS = new Map();

function archiveGenKey(archiveDir) {
  return path.resolve(archiveDir).toLowerCase();
}

function getArchiveGeneration(archiveDir) {
  return ARCHIVE_GENERATIONS.get(archiveGenKey(archiveDir)) || 0;
}

function bumpArchiveGeneration(archiveDir) {
  const key = archiveGenKey(archiveDir);
  const next = (ARCHIVE_GENERATIONS.get(key) || 0) + 1;
  ARCHIVE_GENERATIONS.set(key, next);
  return next;
}

/**
 * In-memory index of existing sources for O(1) duplicate matching across large batch imports.
 * Tracks disk filenames (including unreadable files) and archive write generations so concurrent
 * writes or hand-edited files are never silently overwritten.
 */
export async function createImportBatchIndex(archiveDir) {
  const idMap = new Map();
  const byId = new Map();
  const byKey = new Map();
  const byDoi = new Map();
  const byTitle = new Map();
  const batchCreatedIds = new Set();
  let generation = -1;

  function clearMaps() {
    idMap.clear();
    byId.clear();
    byKey.clear();
    byDoi.clear();
    byTitle.clear();
  }

  function indexSource(src, diskId = null) {
    if (!src || !src.id) return;
    const fileId = diskId || src.id;
    const lowerFileId = fileId.toLowerCase();
    idMap.set(lowerFileId, fileId);
    byId.set(lowerFileId, src);

    const key = String(src['citation-key'] || src.id).trim().toLowerCase();
    if (key) byKey.set(key, src);

    const doi = normDoiForMatch(src.DOI);
    if (doi) {
      let bucket = byDoi.get(doi);
      if (!bucket) { bucket = new Set(); byDoi.set(doi, bucket); }
      bucket.add(src);
    }

    const title = normField(src.title);
    if (title) {
      let bucket = byTitle.get(title);
      if (!bucket) { bucket = new Set(); byTitle.set(title, bucket); }
      bucket.add(src);
    }
  }

  function removeSourceById(id) {
    if (!id) return;
    const lowerId = id.toLowerCase();
    const prev = byId.get(lowerId);
    idMap.delete(lowerId);
    byId.delete(lowerId);
    if (!prev) return;

    const prevKey = String(prev['citation-key'] || prev.id).trim().toLowerCase();
    if (prevKey && byKey.get(prevKey) === prev) byKey.delete(prevKey);

    const prevDoi = normDoiForMatch(prev.DOI);
    if (prevDoi) {
      const bucket = byDoi.get(prevDoi);
      if (bucket) {
        bucket.delete(prev);
        if (bucket.size === 0) byDoi.delete(prevDoi);
      }
    }

    const prevTitle = normField(prev.title);
    if (prevTitle) {
      const bucket = byTitle.get(prevTitle);
      if (bucket) {
        bucket.delete(prev);
        if (bucket.size === 0) byTitle.delete(prevTitle);
      }
    }
  }

  async function reloadFromDisk() {
    // Capture generation BEFORE reading disk so any concurrent write during the scan keeps generation stale.
    const startGen = getArchiveGeneration(archiveDir);
    clearMaps();
    const dir = sourcesDir(archiveDir);
    const entries = (await safeReadDir(dir))
      .filter((d) => d.isFile() && d.name.toLowerCase().endsWith('.json'))
      .map((d) => d.name)
      .sort(naturalSort);

    for (const name of entries) {
      const fileId = path.basename(name, '.json');
      // Always reserve the on-disk filename even if the JSON cannot be parsed or its inner id differs.
      idMap.set(fileId.toLowerCase(), fileId);
      let data;
      try {
        data = await readJsonIfExists(safeResolve(dir, name), null);
      } catch {
        continue;
      }
      if (!data || typeof data !== 'object' || Array.isArray(data)) continue;
      if (!data.id) data.id = fileId;
      // Only treat as an addressable record under its filename when inner id agrees with filename.
      if (data.id.toLowerCase() === fileId.toLowerCase()) {
        indexSource(data, fileId);
      }
    }
    generation = startGen;
  }

  await reloadFromDisk();

  return {
    idMap,
    batchCreatedIds,
    async ensureFresh() {
      if (generation !== getArchiveGeneration(archiveDir)) {
        await reloadFromDisk();
      }
    },
    findByExplicitKey(rawKey, rawCitationKey = '', extraExcluded = null) {
      const lookupKey = String(rawCitationKey || rawKey || '').trim().toLowerCase();
      if (!lookupKey) return null;
      let found = byKey.get(lookupKey) || null;
      if (!found && rawCitationKey && rawKey) {
        const idCand = byId.get(String(rawKey).trim().toLowerCase()) || null;
        // Match an existing record by id when a citation-key is being added to a record that previously had none
        if (idCand && !idCand['citation-key']) {
          found = idCand;
        }
      }
      if (!found) return null;
      const fid = found.id.toLowerCase();
      if (batchCreatedIds.has(fid)) return null;
      if (extraExcluded && extraExcluded.has(fid)) return null;
      return found;
    },
    findSameWork(candidate, extraExcluded = null, { only = false } = {}) {
      const candidates = new Set();
      const doi = normDoiForMatch(candidate.DOI);
      if (doi && byDoi.has(doi)) {
        for (const s of byDoi.get(doi)) candidates.add(s);
      }
      const title = normField(candidate.title);
      if (title && byTitle.has(title)) {
        for (const s of byTitle.get(title)) candidates.add(s);
      }
      const same = [...candidates].filter((s) => {
        const sid = s.id.toLowerCase();
        return !batchCreatedIds.has(sid) && !extraExcluded?.has(sid) && isSameWork(s, candidate);
      });
      return only && same.length > 1 ? null : same[0] || null; // only: where two fit equally well, neither
    },
    recordWrite(saved, replacedId = null, newGeneration = null) {
      if (replacedId) removeSourceById(replacedId);
      removeSourceById(saved.id);
      indexSource(saved, saved.id);
      batchCreatedIds.add(saved.id.toLowerCase());
      if (newGeneration != null) generation = newGeneration;
    },
    update(saved, newGeneration = null) {
      removeSourceById(saved.id);
      indexSource(saved, saved.id);
      const currentGen = newGeneration != null ? newGeneration : getArchiveGeneration(archiveDir);
      // Only advance generation when our own updateSource was the sole write since the last item;
      // if any concurrent write happened in between, leave generation stale so ensureFresh() reloads.
      if (currentGen === generation + 1) {
        generation = currentGen;
      }
    },
  };
}

async function createSourceUnlocked(archiveDir, input, { overwrite = false, renameOnDuplicate = false } = {}) {
  const preDirStat = await safeStatPath(sourcesDir(archiveDir));
  const idMap = await getSourceIdMap(archiveDir);
  const hasExplicitId = Boolean(
    (input?.id != null && String(input.id).trim() !== '') ||
    (input?.['citation-key'] != null && String(input['citation-key']).trim() !== '')
  );

  const normalized = normalizeSource(input, { existingIds: new Set() });
  const collisionActualId = idMap.get(normalized.id.toLowerCase()) || null;

  if (collisionActualId) {
    if (renameOnDuplicate) {
      const base = normalized.id;
      let n = 2;
      while (idMap.has(`${base}-${n}`.toLowerCase())) n += 1;
      normalized.id = `${base}-${n}`;
      if (normalized['x-alexandria']?.attachments) {
        const valid = normalizeAttachments(normalized['x-alexandria'].attachments, normalized.id);
        if (valid.length) normalized['x-alexandria'].attachments = valid;
        else delete normalized['x-alexandria'].attachments;
      }
    } else if (overwrite) {
      const oldPath = sourceFilePath(archiveDir, collisionActualId);
      if (await pathExists(oldPath)) {
        await moveToTrash(archiveDir, oldPath, 'sources');
      }
    } else if (!hasExplicitId) {
      const base = normalized.id;
      let n = 2;
      while (idMap.has(`${base}-${n}`.toLowerCase())) n += 1;
      normalized.id = `${base}-${n}`;
    } else {
      throw httpError(409, `A source with id "${collisionActualId}" already exists.`);
    }
  }

  await ensureDir(sourcesDir(archiveDir));
  const filePath = sourceFilePath(archiveDir, normalized.id);
  await atomicWriteJson(filePath, normalized);
  const nextGen = bumpArchiveGeneration(archiveDir);
  await syncCacheAfterWrite(archiveDir, {
    saved: normalized,
    removedDiskId: overwrite ? collisionActualId : null,
    newGen: nextGen,
    preDirStat,
  });
  return normalized;
}

export async function createSource(archiveDir, input, options = {}) {
  return withArchiveLock(archiveDir, () => createSourceUnlocked(archiveDir, input, options));
}

/**
 * Create a source during batch import where `onDuplicate` ('rename' | 'skip' | 'overwrite')
 * matches explicit IDs case-insensitively, and for items without an explicit ID matches by work
 * identity (DOI, ISBN, or full title + first author + year) rather than colliding unrelated works
 * that happen to share a generated key. Items in `batchCreatedIds` never overwrite each other.
 */
// What tells how a source is found and printed. Your own notes on it, its keywords and its abstract are left as they are.
const NOT_COMPLETED = new Set(['title', 'title-short', 'citation-key', 'note', 'annote', 'abstract', 'keyword', 'language', 'accessed']);

const samePerson = (a, b) => {
  const [x, y] = [a, b].map((n) => ({ all: foldText(n.literal || [n.given, n.family].filter(Boolean).join(' ')).trim(), family: foldText(n.family || '').trim(), first: foldText(n.given || '').trim()[0] }));
  return x.all === y.all || Boolean(x.family && x.family === y.family && x.first === y.first);
};

/**
 * What the same work says in a list that `existing` lacks. Nothing that stands there is changed, nothing comes back that
 * was emptied here, and nobody is named a second time in another role.
 */
function whatIsMissing(existing, candidate) {
  if (!knowsEmptied(existing)) return {};
  const emptied = new Set(existing['x-alexandria'].emptied || []), people = NAME_FIELDS.flatMap((k) => existing[k] || []);
  if (existing.type !== candidate.type || normField(existing.title) !== normField(candidate.title)) return {};
  if (existing.author?.length && candidate.author?.length && firstAuthorKey(existing) !== firstAuthorKey(candidate)) return {};
  const before = extractYear(existing.issued), now = extractYear(candidate.issued);
  if (before != null && now != null && before !== now) return {};
  const numbers = ['issue', 'number', 'collection-number'], told = new Set(numbers.map((k) => normField(existing[k])).filter(Boolean));
  return Object.fromEntries([...STRING_FIELDS, ...NAME_FIELDS, ...DATE_FIELDS].filter((k) => !NOT_COMPLETED.has(k) && !emptied.has(k)
    && !(NAME_FIELDS.includes(k) && candidate[k]?.some((n) => people.some((m) => samePerson(n, m))))
    && candidate[k] != null && candidate[k].length !== 0 && (existing[k] == null || existing[k].length === 0)
    && !(numbers.includes(k) && told.has(normField(candidate[k])))).map((k) => [k, candidate[k]]));
}

export async function importSingleSource(
  archiveDir,
  input,
  { onDuplicate = 'rename', batchCreatedIds = null, batchIndex = null, replaceAttachments = false, withFiles = false, book = null } = {}
) {
  return withArchiveLock(archiveDir, async () => {
    const preDirStat = await safeStatPath(sourcesDir(archiveDir));
    const idx = batchIndex || (await createImportBatchIndex(archiveDir));
    await idx.ensureFresh();
    const idMap = idx.idMap;
    const rawId = String(input?.id ?? '').trim();
    const rawCitationKey = String(input?.['citation-key'] ?? '').trim();
    const rawKey = rawId || rawCitationKey;
    const hasExplicitId = rawKey !== '';

    const normalized = normalizeSource(input, { existingIds: new Set() });
    const wasSlugified = Boolean(normalized['citation-key'] && normalized['citation-key'] === rawKey);
    let matchedExisting = null;

    if (hasExplicitId) {
      matchedExisting = idx.findByExplicitKey(rawKey, rawCitationKey, batchCreatedIds);
    } else {
      matchedExisting = idx.findSameWork(normalized, batchCreatedIds);
    }

    let replacedId = null;

    // The file it brings is a book of your Library that you have cited already, under the same name: it is that source, under
    // the key your drafts use, and is given what it lacks. Nothing that stands there is changed but how a name is parted
    // ("Echeverría Ruiz, Marta") and what kind of work it is, as long as you have not set them yourself; and where the two say different things they stay two.
    if (!matchedExisting && book) {
      const [cited, ...others] = await listSources(archiveDir, { workId: book });
      if (cited && !others.length && !cited['citation-key'] && !cited['x-alexandria']?.importedFrom && agree(cited, normalized)) {
        const asBook = (await sourceFromWork(archiveDir, book, { save: false })).source, untouched = (k) => JSON.stringify(cited[k]) === JSON.stringify(asBook[k]);
        const emptied = new Set(cited['x-alexandria']?.emptied || []), given = ['type', 'author', ...STRING_FIELDS, ...NAME_FIELDS, ...DATE_FIELDS].filter((k) => normalized[k] != null && !emptied.has(k) && (cited[k] == null || cited[k].length === 0 || (((k === 'type' && normalized.type !== 'document') || k === 'author') && untouched(k))));
        const saved = normalizeSource({ ...Object.fromEntries(given.map((k) => [k, normalized[k]])), ...(hasExplicitId && rawKey !== cited.id ? { 'citation-key': rawKey } : {}), 'x-alexandria': { ...cited['x-alexandria'], importedFrom: input?.['x-alexandria']?.importedFrom } }, { existingId: cited.id, existing: cited });
        await atomicWriteJson(sourceFilePath(archiveDir, saved.id), saved);
        const newGen = bumpArchiveGeneration(archiveDir);
        idx.update(saved, newGen);
        await syncCacheAfterWrite(archiveDir, { saved, newGen, preDirStat });
        return { source: saved, replacedId: null };
      }
      if (!cited && !(normalized.type === 'chapter' && normField(normalized.title) !== normField((await readJsonIfExists(safeResolve(archiveDir, 'books', book, 'meta.json'), null).catch(() => null))?.title))) normalized['x-alexandria'].workId = book;
    }

    // A book of your Library, cited before this list came: the list's entry is that source, which takes its key and what
    // else it says. One that brings files stays by itself, so that none of them is left behind.
    if (!matchedExisting && hasExplicitId && onDuplicate === 'complete' && !withFiles) {
      const book = idx.findSameWork(normalized, batchCreatedIds, { only: true });
      if (book?.['x-alexandria']?.workId && !book['citation-key']) {
        const own = Object.fromEntries(['note', 'annote', 'abstract', 'keyword'].filter((k) => normalized[k] && !book[k]).map((k) => [k, normalized[k]]));
        const more = { ...whatIsMissing(book, normalized), ...own, 'citation-key': rawCitationKey || rawKey };
        const saved = normalizeSource(more, { existingId: book.id, existing: book });
        await atomicWriteJson(sourceFilePath(archiveDir, saved.id), saved);
        const newGen = bumpArchiveGeneration(archiveDir);
        idx.update(saved, newGen);
        await syncCacheAfterWrite(archiveDir, { saved, newGen, preDirStat });
        return { source: saved, replacedId: null, added: Object.fromEntries(Object.keys(more).map((k) => [k, saved[k]])) };
      }
    }

    if (matchedExisting) {
      if (onDuplicate === 'complete') {
        const more = whatIsMissing(matchedExisting, normalized);
        if (Object.keys(more).length) {
          const saved = normalizeSource(more, { existingId: matchedExisting.id, existing: matchedExisting });
          await atomicWriteJson(sourceFilePath(archiveDir, saved.id), saved);
          const newGen = bumpArchiveGeneration(archiveDir);
          idx.update(saved, newGen); // not a new one: the same entry further down in the list is this source too
          await syncCacheAfterWrite(archiveDir, { saved, newGen, preDirStat });
          return { source: saved, replacedId: null, added: Object.fromEntries(Object.keys(more).map((k) => [k, saved[k]])) };
        }
      }
      if (onDuplicate === 'skip' || onDuplicate === 'complete') {
        throw httpError(409, `A source matching "${matchedExisting.id}" already exists.`);
      }
      if (onDuplicate === 'overwrite') {
        const isCaseOnlyRename =
          hasExplicitId &&
          !wasSlugified &&
          matchedExisting.id.toLowerCase() === normalized.id.toLowerCase() &&
          matchedExisting.id !== normalized.id;
        const targetId = isCaseOnlyRename ? normalized.id : matchedExisting.id;
        normalized.id = targetId;
        replacedId = matchedExisting.id;

        // Preserve original citation-key if the stored record lived under a suffixed filename
        if (hasExplicitId && !normalized['citation-key'] && targetId.toLowerCase() !== rawKey.toLowerCase()) {
          normalized['citation-key'] = rawKey;
        }

        // Preserve existing Library link and attachments unless explicitly replaced
        if (!normalized['x-alexandria'].workId && matchedExisting['x-alexandria']?.workId) {
          normalized['x-alexandria'].workId = matchedExisting['x-alexandria'].workId;
        }
        if (!replaceAttachments && !normalized['x-alexandria'].attachments && matchedExisting['x-alexandria']?.attachments?.length) {
          if (isCaseOnlyRename) {
            const oldFilesDir = safeResolve(archiveDir, 'scholar', 'files', matchedExisting.id);
            const newFilesDir = safeResolve(archiveDir, 'scholar', 'files', targetId);
            if (await pathExists(oldFilesDir)) {
              await renameDirCaseSafe(oldFilesDir, newFilesDir);
            }
          }
          const oldPrefix = `scholar/files/${matchedExisting.id}/`;
          const newPrefix = `scholar/files/${targetId}/`;
          const rebased = matchedExisting['x-alexandria'].attachments.map((att) => ({
            ...att,
            path: typeof att.path === 'string' && att.path.startsWith(oldPrefix)
              ? newPrefix + att.path.slice(oldPrefix.length)
              : att.path,
          }));
          const valid = normalizeAttachments(rebased, targetId);
          if (valid.length) normalized['x-alexandria'].attachments = valid;
        }

        const oldPath = sourceFilePath(archiveDir, matchedExisting.id);
        if (await pathExists(oldPath)) {
          await moveToTrash(archiveDir, oldPath, 'sources');
        }
      } else {
        // 'rename'
        const base = normalized.id;
        let n = 2;
        while (idMap.has(`${base}-${n}`.toLowerCase())) n += 1;
        normalized.id = `${base}-${n}`;
        if (normalized['x-alexandria']?.attachments) {
          const valid = normalizeAttachments(normalized['x-alexandria'].attachments, normalized.id);
          if (valid.length) normalized['x-alexandria'].attachments = valid;
          else delete normalized['x-alexandria'].attachments;
        }
      }
    } else if (idMap.has(normalized.id.toLowerCase())) {
      // Distinct work whose generated or safe key collides with another record's filename:
      // assign the next free suffixed id and preserve the explicit citation-key so it stays addressable.
      const base = normalized.id;
      let n = 2;
      while (idMap.has(`${base}-${n}`.toLowerCase())) n += 1;
      normalized.id = `${base}-${n}`;
      if (hasExplicitId && !normalized['citation-key']) {
        normalized['citation-key'] = rawKey;
      }
      if (normalized['x-alexandria']?.attachments) {
        const valid = normalizeAttachments(normalized['x-alexandria'].attachments, normalized.id);
        if (valid.length) normalized['x-alexandria'].attachments = valid;
        else delete normalized['x-alexandria'].attachments;
      }
    }

    await ensureDir(sourcesDir(archiveDir));
    const filePath = sourceFilePath(archiveDir, normalized.id);
    await atomicWriteJson(filePath, normalized);
    const nextGen = bumpArchiveGeneration(archiveDir);
    idx.recordWrite(normalized, replacedId, nextGen);
    await syncCacheAfterWrite(archiveDir, {
      saved: normalized,
      removedDiskId: replacedId,
      newGen: nextGen,
      preDirStat,
    });
    if (batchCreatedIds) batchCreatedIds.add(normalized.id.toLowerCase());
    return { source: normalized, replacedId };
  });
}

export async function updateSource(archiveDir, id, patch) {
  assertSafeId(id, 'source id');
  assertObject(patch, 'Source update');
  if (patch.id !== undefined && patch.id !== id) {
    throw httpError(400, 'Source id cannot be changed.');
  }

  return withArchiveLock(archiveDir, () => updateSourceUnlocked(archiveDir, id, patch));
}

async function updateSourceUnlocked(archiveDir, id, patch) {
  const preDirStat = await safeStatPath(sourcesDir(archiveDir));
  const existing = await getSource(archiveDir, id);
  if (!existing) {
    throw httpError(404, `Source "${id}" not found.`);
  }

  const updated = normalizeSource(patch, { existingId: id, existing });
  const filePath = sourceFilePath(archiveDir, id);
  await atomicWriteJson(filePath, updated);
  const nextGen = bumpArchiveGeneration(archiveDir);
  await syncCacheAfterWrite(archiveDir, { saved: updated, newGen: nextGen, preDirStat });
  return updated;
}

export async function deleteSource(archiveDir, id) {
  assertSafeId(id, 'source id');
  return withArchiveLock(archiveDir, async () => {
    const preDirStat = await safeStatPath(sourcesDir(archiveDir));
    const existing = await getSource(archiveDir, id);
    if (!existing) {
      throw httpError(404, `Source "${id}" not found.`);
    }

    const filePath = sourceFilePath(archiveDir, id);
    const trashedTo = await moveToTrash(archiveDir, filePath, 'sources');
    const nextGen = bumpArchiveGeneration(archiveDir);
    await syncCacheAfterWrite(archiveDir, { removedDiskId: id, newGen: nextGen, preDirStat });
    const filesDir = safeResolve(archiveDir, 'scholar', 'files', id);
    let trashedFilesTo = null;
    if (await pathExists(filesDir)) {
      trashedFilesTo = await moveToTrash(archiveDir, filesDir, 'files');
    }

    return { ok: true, id, trashedTo, ...(trashedFilesTo ? { trashedFilesTo } : {}) };
  });
}

const SYNTHETIC_EDITION_RE = /^(?:pdf|word|docx?|html?|xhtml|markdown|md|plain\s*text|txt|rtf|odt|epub|mobi|azw3?|e-?book|web(?:\s+page)?)(?:\s+(?:file|format|version|edition|ed\.?))?$/i;

function isSyntheticEditionLabel(edition) {
  if (!edition || typeof edition !== 'string') return true;
  const s = edition.trim();
  if (!s) return true;
  return SYNTHETIC_EDITION_RE.test(s) || /\b(?:epub|project gutenberg)\b/i.test(s);
}

/**
 * Create (or return existing) CSL-JSON source linked to a book in the Library (<archive>/books/<workId>/meta.json).
 * Without `create` it is only tied to the source that it is already, and `source` is null when there is none.
 */
export async function sourceFromWork(archiveDir, workId, { save = true, create = true } = {}) {
  assertSafeId(workId, 'workId');
  const metaPath = safeResolve(archiveDir, 'books', workId, 'meta.json');
  const meta = displayBook(await readJsonIfExists(metaPath, null));
  if (!meta || typeof meta !== 'object') {
    throw httpError(404, `Work "${workId}" not found in the library.`);
  }

  const buildInput = () => {
    const isWeb = meta.sourceFormat === 'web';
    const short = shortTitleAlone(meta.short, meta.title, authorsOf(meta));
    const cslInput = {
      type: isWeb ? 'webpage' : (meta.kind === 'article' ? 'article-journal' : 'book'),
      title: meta.title || workId,
      ...(short && short !== meta.title ? { 'title-short': short } : {}),
      // A book whose author nobody named has none: in print it begins with its title.
      ...Object.fromEntries([['author', authorsOf(meta)], ...['translator', 'editor'].map((who) => [who, peopleOf(meta[who])])].filter(([, people]) => people.length)),
      ...(meta.language ? { language: meta.language } : {}),
      ...(!isSyntheticEditionLabel(meta.edition) ? { edition: meta.edition } : {}),
      ...(meta.publisher ? { publisher: meta.publisher } : {}),
      ...(meta.publisherPlace ? { 'publisher-place': meta.publisherPlace } : {}),
      ...(isWeb && meta.siteName ? { 'container-title': meta.siteName } : {}),
      ...(meta.sourceUrl ? { URL: meta.sourceUrl } : {}),
      ...(meta.isbn || meta.ISBN ? { ISBN: meta.isbn || meta.ISBN } : {}),
      ...(meta.doi || meta.DOI ? { DOI: meta.doi || meta.DOI } : {}),
      ...(meta.note ? { note: meta.note } : {}),
      workId,
    };

    const hasTranslator = Boolean(meta.translator && String(meta.translator).trim());
    const yearNum = meta.year != null && meta.year !== '' ? Number(meta.year) : null;
    const transYearNum = meta.translationYear != null && meta.translationYear !== '' ? Number(meta.translationYear) : null;
    const publishedIso = typeof meta.published === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(meta.published)
      ? meta.published.split('-').map(Number)
      : null;

    if (transYearNum != null && Number.isFinite(transYearNum)) {
      cslInput.issued = transYearNum;
      if (yearNum != null && Number.isFinite(yearNum) && yearNum !== transYearNum) {
        cslInput['original-date'] = yearNum;
      }
    } else if (hasTranslator) {
      if (yearNum != null && Number.isFinite(yearNum)) {
        cslInput['original-date'] = yearNum;
      } else if (meta.yearLabel) {
        cslInput['original-date'] = meta.yearLabel;
      }
    } else if (publishedIso) {
      cslInput.issued = { 'date-parts': [publishedIso] };
    } else if (yearNum != null && Number.isFinite(yearNum)) {
      cslInput.issued = yearNum;
    } else if (meta.yearLabel) {
      cslInput.issued = meta.yearLabel;
    }
    return cslInput;
  };

  if (!save) {
    const existingIds = await getSourceIds(archiveDir);
    return { source: normalizeSource(buildInput(), { existingIds }), created: false };
  }

  return withArchiveLock(archiveDir, async () => {
    const existingSources = await listSources(archiveDir, { workId });
    if (existingSources.length > 0) {
      return { source: existingSources[0], created: false };
    }
    // The same book may stand here already, from a list you brought in: then it is that one, and there is no second.
    const input = buildInput();
    const asSource = normalizeSource(input, { existingIds: new Set() });
    const all = await listSources(archiveDir), free = all.filter((s) => !s['x-alexandria']?.workId);
    let same = [];
    for (const s of free) if (await cameWithFile(archiveDir, s, { ...meta, id: workId })) same.push(s);
    if (same.length !== 1) same = all.filter((s) => isSameWork(s, asSource));
    if (!same.length) same = all.filter((s) => saysNoYearOf(s, asSource));
    if (same.length === 1 && !same[0]['x-alexandria']?.workId) {
      return { source: await updateSourceUnlocked(archiveDir, same[0].id, { workId }), created: false };
    }
    if (!create) return { source: null, created: false };
    const created = await createSourceUnlocked(archiveDir, input, { renameOnDuplicate: true });
    return { source: created, created: true };
  });
}
