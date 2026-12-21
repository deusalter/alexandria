import path from 'node:path';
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
  'container-title',
  'container-title-short',
  'collection-title',
  'collection-number',
  'volume',
  'issue',
  'page',
  'page-first',
  'number-of-pages',
  'number-of-volumes',
  'chapter-number',
  'section',
  'edition',
  'publisher',
  'publisher-place',
  'event',
  'event-title',
  'event-place',
  'genre',
  'medium',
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
  'call-number',
  'citation-label',
  'keyword',
  'number',
  'source',
  'status',
  'version',
  'jurisdiction',
  'authority',
];

const NAME_FIELDS = [
  'author',
  'editor',
  'translator',
  'container-author',
  'collection-editor',
  'composer',
  'director',
  'interviewer',
  'illustrator',
  'original-author',
  'recipient',
  'reviewed-author',
];

const DATE_FIELDS = [
  'issued',
  'original-date',
  'accessed',
  'event-date',
  'submitted',
];

const FIELD_ALIASES = {
  authors: 'author',
  editors: 'editor',
  translators: 'translator',
  titleShort: 'title-short',
  shortTitle: 'title-short',
  containerTitle: 'container-title',
  container: 'container-title',
  journal: 'container-title',
  collectionTitle: 'collection-title',
  pages: 'page',
  publisherPlace: 'publisher-place',
  place: 'publisher-place',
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

function normalizeAttachments(list) {
  if (!Array.isArray(list)) return [];
  const out = [];
  for (const item of list) {
    if (!item || typeof item !== 'object') continue;
    const relPath = typeof item.path === 'string' ? item.path.trim() : '';
    const filename = typeof item.filename === 'string' && item.filename.trim()
      ? item.filename.trim()
      : (relPath ? path.basename(relPath) : '');
    if (!filename && !relPath) continue;
    out.push({
      filename,
      path: relPath,
      ...(typeof item.mimeType === 'string' && item.mimeType.trim() ? { mimeType: item.mimeType.trim() } : {}),
      ...(typeof item.title === 'string' && item.title.trim() ? { title: item.title.trim() } : {}),
      ...(typeof item.size === 'number' && Number.isFinite(item.size) ? { size: item.size } : {}),
    });
  }
  return out;
}

/**
 * Normalize an arbitrary source input object into canonical CSL-JSON + x-alexandria metadata.
 */
export function normalizeSource(input, { existingId = null, existingIds = new Set(), existing = null } = {}) {
  assertObject(input, 'Source');

  // Map camelCase / convenient aliases to canonical CSL-JSON keys
  const raw = {};
  for (const [k, v] of Object.entries(input)) {
    if (k === '__proto__' || k === 'constructor' || k === 'prototype') continue;
    const mapped = FIELD_ALIASES[k] || k;
    if (raw[mapped] === undefined || mapped === k) {
      raw[mapped] = v;
    }
  }

  const base = existing ? structuredClone(existing) : {};

  // Type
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

  // String fields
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

  // Name fields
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

  // Date fields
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

  // Title is required on a valid source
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
      }
    } else {
      id = generateCitationKey(out, existingIds);
    }
  }
  assertSafeId(id, 'source id');
  out.id = id;

  // Alexandria-specific metadata (library link, imported attachments, timestamps)
  const prevMeta = (base['x-alexandria'] && typeof base['x-alexandria'] === 'object') ? base['x-alexandria'] : {};
  const inputMeta = (raw['x-alexandria'] && typeof raw['x-alexandria'] === 'object') ? raw['x-alexandria'] : {};
  const now = nowIso();

  const workId =
    raw.workId !== undefined
      ? (raw.workId ? String(raw.workId).trim() : null)
      : (inputMeta.workId !== undefined ? (inputMeta.workId ? String(inputMeta.workId).trim() : null) : (prevMeta.workId ?? null));

  const attachments =
    raw.attachments !== undefined
      ? normalizeAttachments(raw.attachments)
      : (inputMeta.attachments !== undefined
        ? normalizeAttachments(inputMeta.attachments)
        : normalizeAttachments(prevMeta.attachments));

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
  const needle = String(q || '').trim().toLowerCase();
  if (!needle) return 1;

  const id = String(source.id || '').toLowerCase();
  const title = String(source.title || '').toLowerCase();
  const shortTitle = String(source['title-short'] || '').toLowerCase();
  const authors = (source.author || []).map(formatNamePlain).join(' ').toLowerCase();
  const otherContributors = [
    ...(source.editor || []).map(formatNamePlain),
    ...(source.translator || []).map(formatNamePlain),
  ].join(' ').toLowerCase();

  if (id === needle) return 100;
  if (title === needle || shortTitle === needle) return 95;
  if (id.startsWith(needle)) return 90;
  if (title.startsWith(needle) || shortTitle.startsWith(needle)) return 85;
  if (authors.startsWith(needle)) return 80;
  if (title.includes(needle) || shortTitle.includes(needle)) return 70;
  if (authors.includes(needle)) return 65;
  if (id.includes(needle)) return 60;
  if (otherContributors.includes(needle)) return 50;

  const rest = [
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
    .join(' ')
    .toLowerCase();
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

export async function getSource(archiveDir, id) {
  assertSafeId(id, 'source id');
  const filePath = sourceFilePath(archiveDir, id);
  const data = await readJsonIfExists(filePath, null);
  if (!data || typeof data !== 'object' || Array.isArray(data)) return null;
  if (!data.id) data.id = id;
  return data;
}

export async function getSourceIds(archiveDir) {
  const dir = sourcesDir(archiveDir);
  const entries = await safeReadDir(dir);
  const ids = new Set();
  for (const d of entries) {
    if (d.isFile() && d.name.toLowerCase().endsWith('.json')) {
      ids.add(path.basename(d.name, '.json'));
    }
  }
  return ids;
}

export async function createSource(archiveDir, input, { overwrite = false, renameOnDuplicate = false } = {}) {
  const existingIds = await getSourceIds(archiveDir);
  let normalized = normalizeSource(input, { existingIds });

  if (existingIds.has(normalized.id)) {
    if (renameOnDuplicate) {
      const base = normalized.id;
      let n = 2;
      while (existingIds.has(`${base}-${n}`)) n += 1;
      normalized.id = `${base}-${n}`;
    } else if (!overwrite) {
      throw httpError(409, `A source with id "${normalized.id}" already exists.`);
    }
  }

  await ensureDir(sourcesDir(archiveDir));
  const filePath = sourceFilePath(archiveDir, normalized.id);
  await atomicWriteJson(filePath, normalized);
  return normalized;
}

export async function updateSource(archiveDir, id, patch) {
  assertSafeId(id, 'source id');
  assertObject(patch, 'Source update');
  if (patch.id !== undefined && patch.id !== id) {
    throw httpError(400, 'Source id cannot be changed.');
  }

  const existing = await getSource(archiveDir, id);
  if (!existing) {
    throw httpError(404, `Source "${id}" not found.`);
  }

  const updated = normalizeSource(patch, { existingId: id, existing });
  const filePath = sourceFilePath(archiveDir, id);
  await atomicWriteJson(filePath, updated);
  return updated;
}

export async function deleteSource(archiveDir, id) {
  assertSafeId(id, 'source id');
  const filePath = sourceFilePath(archiveDir, id);
  if (!(await pathExists(filePath))) {
    throw httpError(404, `Source "${id}" not found.`);
  }

  const trashedTo = await moveToTrash(archiveDir, filePath, 'sources');
  const filesDir = safeResolve(archiveDir, 'scholar', 'files', id);
  let trashedFilesTo = null;
  if (await pathExists(filesDir)) {
    trashedFilesTo = await moveToTrash(archiveDir, filesDir, 'files');
  }

  return { ok: true, id, trashedTo, ...(trashedFilesTo ? { trashedFilesTo } : {}) };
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

  // If a source already links to this work, return it unless save is false
  const existingSources = await listSources(archiveDir, { workId });
  if (existingSources.length > 0 && save) {
    return { source: existingSources[0], created: false };
  }

  const cslInput = {
    type: meta.kind === 'article' ? 'article-journal' : 'book',
    title: meta.title || workId,
    ...(meta.short && meta.short !== meta.title ? { 'title-short': meta.short } : {}),
    ...(meta.author ? { author: meta.author } : {}),
    ...(meta.translator ? { translator: meta.translator } : {}),
    ...(meta.editor ? { editor: meta.editor } : {}),
    ...(meta.language ? { language: meta.language } : {}),
    ...(meta.edition && meta.edition !== 'EPUB' ? { edition: meta.edition } : {}),
    ...(meta.publisher ? { publisher: meta.publisher } : {}),
    ...(meta.publisherPlace ? { 'publisher-place': meta.publisherPlace } : {}),
    ...(meta.pages ? { 'number-of-pages': String(meta.pages) } : {}),
    ...(meta.isbn || meta.ISBN ? { ISBN: meta.isbn || meta.ISBN } : {}),
    ...(meta.doi || meta.DOI ? { DOI: meta.doi || meta.DOI } : {}),
    ...(meta.note ? { note: meta.note } : {}),
    workId,
  };

  if (meta.translationYear != null && meta.year != null) {
    cslInput.issued = meta.translationYear;
    cslInput['original-date'] = meta.year;
  } else if (meta.year != null) {
    cslInput.issued = meta.year;
  } else if (meta.yearLabel) {
    cslInput.issued = meta.yearLabel;
  }

  if (!save) {
    const existingIds = await getSourceIds(archiveDir);
    return { source: normalizeSource(cslInput, { existingIds }), created: false };
  }

  const created = await createSource(archiveDir, cslInput, { renameOnDuplicate: true });
  return { source: created, created: true };
}
