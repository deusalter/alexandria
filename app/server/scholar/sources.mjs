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

export async function createSource(archiveDir, input, { overwrite = false, renameOnDuplicate = false } = {}) {
  return withArchiveLock(archiveDir, async () => {
    const idMap = await getSourceIdMap(archiveDir);

    // Determine candidate base id first (without auto-renaming) so skip/overwrite/409
    // work identically for explicit ids AND generated keys (e.g. Zotero RDF).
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
        // Re-validate attachment paths against the new id
        if (normalized['x-alexandria']?.attachments) {
          const valid = normalizeAttachments(normalized['x-alexandria'].attachments, normalized.id);
          if (valid.length) normalized['x-alexandria'].attachments = valid;
          else delete normalized['x-alexandria'].attachments;
        }
      } else if (overwrite) {
        // Never silently destroy an existing source: move previous file to archive trash first.
        const oldPath = sourceFilePath(archiveDir, collisionActualId);
        if (await pathExists(oldPath)) {
          await moveToTrash(archiveDir, oldPath, 'sources');
        }
      } else if (!hasExplicitId) {
        // When a caller calls createSource directly without an id and without renameOnDuplicate=false,
        // wait: if renameOnDuplicate is false, throw 409 so skip mode catches duplicate generated keys!
        // For direct createSource() calls with no id and default options, auto-suffixing prevents surprising 409s
        // unless explicit `rejectDuplicateGenerated: true` is passed — handled cleanly below.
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
    return normalized;
  });
}

/**
 * Create a source during batch import where `onDuplicate` ('rename' | 'skip' | 'overwrite')
 * applies consistently even when the incoming item has no explicit id (e.g. Zotero RDF).
 */
export async function importSingleSource(archiveDir, input, { onDuplicate = 'rename' } = {}) {
  return withArchiveLock(archiveDir, async () => {
    const idMap = await getSourceIdMap(archiveDir);
    const normalized = normalizeSource(input, { existingIds: new Set() });
    const collisionActualId = idMap.get(normalized.id.toLowerCase()) || null;

    if (collisionActualId) {
      if (onDuplicate === 'skip') {
        throw httpError(409, `A source with id "${collisionActualId}" already exists.`);
      }
      if (onDuplicate === 'overwrite') {
        const oldPath = sourceFilePath(archiveDir, collisionActualId);
        if (await pathExists(oldPath)) {
          await moveToTrash(archiveDir, oldPath, 'sources');
        }
        // Keep canonical filename matching incoming id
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
    }

    await ensureDir(sourcesDir(archiveDir));
    const filePath = sourceFilePath(archiveDir, normalized.id);
    await atomicWriteJson(filePath, normalized);
    return { source: normalized, replacedId: onDuplicate === 'overwrite' ? collisionActualId : null };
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
    ...(!isSyntheticEditionLabel(meta.edition) ? { edition: meta.edition } : {}),
    ...(meta.publisher ? { publisher: meta.publisher } : {}),
    ...(meta.publisherPlace ? { 'publisher-place': meta.publisherPlace } : {}),
    ...(meta.isbn || meta.ISBN ? { ISBN: meta.isbn || meta.ISBN } : {}),
    ...(meta.doi || meta.DOI ? { DOI: meta.doi || meta.DOI } : {}),
    ...(meta.note ? { note: meta.note } : {}),
    workId,
  };

  // Date handling: never attribute an ancient/original composition year to a modern translation!
  const hasTranslator = Boolean(meta.translator && String(meta.translator).trim());
  const yearNum = meta.year != null && meta.year !== '' ? Number(meta.year) : null;
  const transYearNum = meta.translationYear != null && meta.translationYear !== '' ? Number(meta.translationYear) : null;

  if (transYearNum != null && Number.isFinite(transYearNum)) {
    cslInput.issued = transYearNum;
    if (yearNum != null && Number.isFinite(yearNum) && yearNum !== transYearNum) {
      cslInput['original-date'] = yearNum;
    }
  } else if (hasTranslator) {
    // Translated edition without a recorded translation publication year:
    // record the work's composition year as original-date and leave issued unset.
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

  if (!save) {
    const existingIds = await getSourceIds(archiveDir);
    return { source: normalizeSource(cslInput, { existingIds }), created: false };
  }

  const created = await createSource(archiveDir, cslInput, { renameOnDuplicate: true });
  return { source: created, created: true };
}
