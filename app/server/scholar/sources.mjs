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
  nowIso,
  pathExists,
  safeReadDir,
  withArchiveLock,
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

function sourceQueryScore(source, q) {
  const needle = foldText(q).trim();
  if (!needle) return 1;

  const id = foldText(source.id);
  const title = foldText(source.title);
  const shortTitle = foldText(source['title-short']);
  const authors = foldText((source.author || []).map(formatNamePlain).join(' '));
  const otherContributors = foldText([
    ...(source.editor || []).map(formatNamePlain),
    ...(source.translator || []).map(formatNamePlain),
  ].join(' '));

  if (id === needle) return 100;
  if (title === needle || shortTitle === needle) return 95;
  if (id.startsWith(needle)) return 90;
  if (title.startsWith(needle) || shortTitle.startsWith(needle)) return 85;
  if (authors.startsWith(needle)) return 80;
  if (title.includes(needle) || shortTitle.includes(needle)) return 70;
  if (authors.includes(needle)) return 65;
  if (id.includes(needle)) return 60;
  if (otherContributors.includes(needle)) return 50;

  const rest = foldText([
    source['container-title'],
    source['collection-title'],
    source.publisher,
    source.DOI,
    source.ISBN,
    source.ISSN,
    source.note,
    source.keyword,
  ]
    .filter(Boolean)
    .join(' '));
  return rest.includes(needle) ? 30 : 0;
}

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
    year,
    title: source.title || '',
    type: source.type || 'document',
    workId: source['x-alexandria']?.workId || null,
  };
}

export async function listSources(archiveDir, filter = {}) {
  const dir = sourcesDir(archiveDir);
  const entries = (await safeReadDir(dir))
    .filter((d) => d.isFile() && d.name.toLowerCase().endsWith('.json'))
    .map((d) => d.name)
    .sort(naturalSort);

  const scored = [];
  const hasQuery = Boolean(filter.q && String(filter.q).trim());
  for (const name of entries) {
    let data;
    try {
      data = await readJsonIfExists(safeResolve(dir, name), null);
    } catch {
      continue;
    }
    if (!data || typeof data !== 'object' || Array.isArray(data)) continue;
    if (!data.id) data.id = path.basename(name, '.json');

    if (filter.type && data.type !== filter.type) continue;
    if (filter.workId && data['x-alexandria']?.workId !== filter.workId) continue;
    if (filter.hasFile === true) {
      const hasWork = Boolean(data['x-alexandria']?.workId);
      const hasAttach = Array.isArray(data['x-alexandria']?.attachments) && data['x-alexandria'].attachments.length > 0;
      if (!hasWork && !hasAttach) continue;
    }
    const score = hasQuery ? sourceQueryScore(data, filter.q) : 0;
    if (hasQuery && score === 0) continue;
    scored.push({ data, score });
  }

  if (hasQuery) {
    scored.sort((a, b) => b.score - a.score || naturalSort(a.data.id, b.data.id));
  } else {
    scored.sort((a, b) => naturalSort(a.data.id, b.data.id));
  }
  return scored.map((s) => s.data);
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
    findSameWork(candidate, extraExcluded = null) {
      const candidates = new Set();
      const doi = normDoiForMatch(candidate.DOI);
      if (doi && byDoi.has(doi)) {
        for (const s of byDoi.get(doi)) candidates.add(s);
      }
      const title = normField(candidate.title);
      if (title && byTitle.has(title)) {
        for (const s of byTitle.get(title)) candidates.add(s);
      }
      for (const s of candidates) {
        const sid = s.id.toLowerCase();
        if (batchCreatedIds.has(sid)) continue;
        if (extraExcluded && extraExcluded.has(sid)) continue;
        if (isSameWork(s, candidate)) return s;
      }
      return null;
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
  bumpArchiveGeneration(archiveDir);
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
export async function importSingleSource(
  archiveDir,
  input,
  { onDuplicate = 'rename', batchCreatedIds = null, batchIndex = null, replaceAttachments = false } = {}
) {
  return withArchiveLock(archiveDir, async () => {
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

    if (matchedExisting) {
      if (onDuplicate === 'skip') {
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

  return withArchiveLock(archiveDir, async () => {
    const existing = await getSource(archiveDir, id);
    if (!existing) {
      throw httpError(404, `Source "${id}" not found.`);
    }

    const updated = normalizeSource(patch, { existingId: id, existing });
    const filePath = sourceFilePath(archiveDir, id);
    await atomicWriteJson(filePath, updated);
    bumpArchiveGeneration(archiveDir);
    return updated;
  });
}

export async function deleteSource(archiveDir, id) {
  assertSafeId(id, 'source id');
  return withArchiveLock(archiveDir, async () => {
    const existing = await getSource(archiveDir, id);
    if (!existing) {
      throw httpError(404, `Source "${id}" not found.`);
    }

    const filePath = sourceFilePath(archiveDir, id);
    const trashedTo = await moveToTrash(archiveDir, filePath, 'sources');
    bumpArchiveGeneration(archiveDir);
    const filesDir = safeResolve(archiveDir, 'scholar', 'files', id);
    let trashedFilesTo = null;
    if (await pathExists(filesDir)) {
      trashedFilesTo = await moveToTrash(archiveDir, filesDir, 'files');
    }

    return { ok: true, id, trashedTo, ...(trashedFilesTo ? { trashedFilesTo } : {}) };
  });
}

function isSyntheticEditionLabel(edition) {
  if (!edition || typeof edition !== 'string') return true;
  const s = edition.trim();
  if (!s) return true;
  return /\b(?:epub|project gutenberg)\b/i.test(s);
}

/**
 * Create (or return existing) CSL-JSON source linked to a book in the Library (<archive>/books/<workId>/meta.json).
 */
export async function sourceFromWork(archiveDir, workId, { save = true } = {}) {
  assertSafeId(workId, 'workId');
  const metaPath = safeResolve(archiveDir, 'books', workId, 'meta.json');
  const meta = await readJsonIfExists(metaPath, null);
  if (!meta || typeof meta !== 'object') {
    throw httpError(404, `Work "${workId}" not found in the library.`);
  }

  const buildInput = () => {
    const cslInput = {
      type: meta.kind === 'article' ? 'article-journal' : 'book',
      title: meta.title || workId,
      ...(meta.short && meta.short !== meta.title ? { 'title-short': meta.short } : {}),
      ...(meta.author ? { author: meta.author } : {}),
      ...(meta.translator ? { translator: meta.translator } : {}),
      ...(meta.editor ? { editor: meta.editor } : {}),
      ...(meta.language ? { language: meta.language } : {}),
      ...(!isSyntheticEditionLabel(meta.edition) ? { edition: meta.edition } : {}),
      ...(meta.publisher ? { publisher: meta.publisher } : {}),
      ...(meta.publisherPlace ? { 'publisher-place': meta.publisherPlace } : {}),
      ...(meta.isbn || meta.ISBN ? { ISBN: meta.isbn || meta.ISBN } : {}),
      ...(meta.doi || meta.DOI ? { DOI: meta.doi || meta.DOI } : {}),
      ...(meta.note ? { note: meta.note } : {}),
      workId,
    };

    const hasTranslator = Boolean(meta.translator && String(meta.translator).trim());
    const yearNum = meta.year != null && meta.year !== '' ? Number(meta.year) : null;
    const transYearNum = meta.translationYear != null && meta.translationYear !== '' ? Number(meta.translationYear) : null;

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
    const created = await createSourceUnlocked(archiveDir, buildInput(), { renameOnDuplicate: true });
    return { source: created, created: true };
  });
}
