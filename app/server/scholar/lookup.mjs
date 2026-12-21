const USER_AGENT = 'Alexandria/0.1 (local desktop scholar tool)';

function httpError(statusCode, message) {
  const err = new Error(message);
  err.statusCode = statusCode;
  return err;
}

// ---------------------------------------------------------------------------
// Identifier normalization & validation (strictly offline)
// ---------------------------------------------------------------------------

export function normalizeDoi(raw) {
  if (typeof raw !== 'string') throw httpError(400, 'DOI must be a string.');
  let s = raw
    .trim()
    .replace(/^https?:\/\/(?:dx\.)?doi\.org\//i, '')
    .replace(/^doi:\s*/i, '')
    .trim();
  if (!/^10\.\d{4,9}\/[^\s]+$/.test(s)) {
    throw httpError(400, `Invalid DOI format: "${raw.trim()}". Expected something like 10.1000/xyz123.`);
  }
  return s;
}

export function isValidIsbn10(digits) {
  if (!/^\d{9}[\dX]$/.test(digits)) return false;
  let sum = 0;
  for (let i = 0; i < 10; i++) {
    const v = digits[i] === 'X' ? 10 : Number(digits[i]);
    sum += v * (10 - i);
  }
  return sum % 11 === 0;
}

export function isValidIsbn13(digits) {
  if (!/^(?:978|979)\d{10}$/.test(digits)) return false;
  let sum = 0;
  for (let i = 0; i < 12; i++) {
    sum += Number(digits[i]) * (i % 2 === 0 ? 1 : 3);
  }
  const check = (10 - (sum % 10)) % 10;
  return check === Number(digits[12]);
}

export function normalizeIsbn(raw) {
  if (typeof raw !== 'string' && typeof raw !== 'number') {
    throw httpError(400, 'ISBN must be a string.');
  }
  const cleaned = String(raw)
    .trim()
    .replace(/^isbn(?:-?1[03])?:?\s*/i, '')
    .replace(/[-\s]/g, '')
    .toUpperCase();

  if (cleaned.length === 10) {
    if (!isValidIsbn10(cleaned)) {
      throw httpError(400, `Invalid ISBN-10 checksum: "${String(raw).trim()}".`);
    }
    return cleaned;
  }
  if (cleaned.length === 13) {
    if (!isValidIsbn13(cleaned)) {
      throw httpError(400, `Invalid ISBN-13 checksum: "${String(raw).trim()}".`);
    }
    return cleaned;
  }
  throw httpError(400, `Invalid ISBN: "${String(raw).trim()}". Expected a valid 10- or 13-digit ISBN.`);
}

/**
 * Offline disclosure: validates the DOI or ISBN and tells you the exact external service and URL
 * that will be contacted if you choose to proceed. Makes zero network calls.
 */
export function describeLookup({ doi = null, isbn = null } = {}) {
  const hasDoi = doi != null && String(doi).trim() !== '';
  const hasIsbn = isbn != null && String(isbn).trim() !== '';
  if (hasDoi && hasIsbn) {
    throw httpError(400, 'Provide either a DOI or an ISBN, not both.');
  }
  if (!hasDoi && !hasIsbn) {
    throw httpError(400, 'Provide a DOI or an ISBN to look up.');
  }

  if (hasDoi) {
    const normalized = normalizeDoi(String(doi));
    const url = `https://api.crossref.org/works/${encodeURIComponent(normalized)}`;
    return {
      kind: 'doi',
      normalized,
      service: {
        id: 'crossref',
        name: 'Crossref',
        host: 'api.crossref.org',
        url,
        purpose: 'Contacts the public Crossref REST API (api.crossref.org) to retrieve bibliographic metadata for this DOI.',
      },
    };
  }

  const normalized = normalizeIsbn(String(isbn));
  const url = `https://openlibrary.org/api/books?bibkeys=${encodeURIComponent(`ISBN:${normalized}`)}&format=json&jscmd=data`;
  return {
    kind: 'isbn',
    normalized,
    service: {
      id: 'openlibrary',
      name: 'Open Library',
      host: 'openlibrary.org',
      url,
      purpose: 'Contacts the public Open Library Books API (openlibrary.org) to retrieve bibliographic metadata for this ISBN.',
    },
  };
}

// ---------------------------------------------------------------------------
// Upstream response mappers (Crossref -> CSL-JSON, Open Library -> CSL-JSON)
// ---------------------------------------------------------------------------

const CROSSREF_TYPE_MAP = {
  'journal-article': 'article-journal',
  'book': 'book',
  'monograph': 'book',
  'edited-book': 'book',
  'reference-book': 'book',
  'book-chapter': 'chapter',
  'book-section': 'chapter',
  'book-part': 'chapter',
  'proceedings-article': 'paper-conference',
  'dissertation': 'thesis',
  'report': 'report',
  'dataset': 'dataset',
  'posted-content': 'manuscript',
  'reference-entry': 'entry-encyclopedia',
};

function stripJatsXml(str) {
  return String(str || '')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&(#x?[0-9a-fA-F]+|amp|lt|gt|quot|apos|nbsp);/gi, (m, code) => {
      if (code.startsWith('#x') || code.startsWith('#X')) {
        const cp = parseInt(code.slice(2), 16);
        return Number.isFinite(cp) ? String.fromCodePoint(cp) : m;
      }
      if (code.startsWith('#')) {
        const cp = parseInt(code.slice(1), 10);
        return Number.isFinite(cp) ? String.fromCodePoint(cp) : m;
      }
      const map = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };
      return map[code.toLowerCase()] ?? m;
    })
    .replace(/\s+/g, ' ')
    .trim();
}

function mapCrossrefPersonList(list) {
  if (!Array.isArray(list)) return [];
  return list
    .map((p) => {
      if (!p || typeof p !== 'object') return null;
      if (p.name && !p.family && !p.given) return { literal: stripJatsXml(p.name) };
      const out = {};
      if (p.family) out.family = stripJatsXml(p.family);
      if (p.given) out.given = stripJatsXml(p.given);
      if (p.suffix) out.suffix = stripJatsXml(p.suffix);
      return Object.keys(out).length ? out : null;
    })
    .filter(Boolean);
}

function extractCrossrefDate(obj) {
  const parts = obj?.['date-parts']?.[0];
  if (!Array.isArray(parts) || !parts.length) return null;
  const cleaned = [];
  for (const p of parts) {
    if (p === null || p === undefined || p === '') break;
    const n = Number(p);
    if (!Number.isFinite(n)) break;
    cleaned.push(n);
  }
  return cleaned.length ? { 'date-parts': [cleaned] } : null;
}

export function mapCrossrefToCsl(message, normalizedDoi) {
  if (!message || typeof message !== 'object') {
    throw httpError(502, 'Crossref returned an unexpected response.');
  }

  const rawTitle = stripJatsXml(Array.isArray(message.title) ? message.title[0] : (message.title || ''));
  const rawSub = stripJatsXml(Array.isArray(message.subtitle) ? message.subtitle[0] : (message.subtitle || ''));
  const title = rawSub && rawTitle && !rawTitle.includes(rawSub)
    ? `${rawTitle}: ${rawSub}`
    : rawTitle;

  if (!title) {
    throw httpError(502, 'Crossref record did not contain a title.');
  }

  const csl = {
    type: CROSSREF_TYPE_MAP[String(message.type || '').toLowerCase()] || 'document',
    title,
    DOI: message.DOI ? String(message.DOI).trim() : normalizedDoi,
  };

  const authors = mapCrossrefPersonList(message.author);
  if (authors.length) csl.author = authors;
  const editors = mapCrossrefPersonList(message.editor);
  if (editors.length) csl.editor = editors;
  const translators = mapCrossrefPersonList(message.translator);
  if (translators.length) csl.translator = translators;

  const container = stripJatsXml(Array.isArray(message['container-title']) ? message['container-title'][0] : (message['container-title'] || ''));
  if (container) csl['container-title'] = container;
  const shortContainer = stripJatsXml(Array.isArray(message['short-container-title']) ? message['short-container-title'][0] : (message['short-container-title'] || ''));
  if (shortContainer) csl['container-title-short'] = shortContainer;

  if (message.volume) csl.volume = String(message.volume).trim();
  if (message.issue) csl.issue = String(message.issue).trim();
  if (message.page) csl.page = String(message.page).trim().replace(/-/g, '–');
  if (message.publisher) csl.publisher = stripJatsXml(message.publisher);
  if (message['publisher-location']) csl['publisher-place'] = stripJatsXml(message['publisher-location']);
  if (message['edition-number']) csl.edition = String(message['edition-number']).trim();
  if (Array.isArray(message.ISSN) && message.ISSN[0]) csl.ISSN = String(message.ISSN[0]).trim();
  if (Array.isArray(message.ISBN) && message.ISBN[0]) csl.ISBN = String(message.ISBN[0]).trim();
  if (message.URL) csl.URL = String(message.URL).trim();
  if (message.language) csl.language = String(message.language).trim();
  if (message.abstract) csl.abstract = stripJatsXml(message.abstract);

  const issued =
    extractCrossrefDate(message['published-print']) ||
    extractCrossrefDate(message['published-online']) ||
    extractCrossrefDate(message.issued) ||
    extractCrossrefDate(message.created);
  if (issued) csl.issued = issued;

  return csl;
}

function splitOpenLibraryAuthorName(name) {
  const s = String(name || '').trim();
  if (!s) return null;
  if (s.includes(',')) {
    const [family, given] = s.split(',').map((x) => x.trim());
    return given ? { family, given } : { family };
  }
  const parts = s.split(/\s+/);
  if (parts.length === 1) return { family: parts[0] };
  return { given: parts.slice(0, -1).join(' '), family: parts[parts.length - 1] };
}

function parseOpenLibraryYear(raw) {
  const m = /\b(\d{4})\b/.exec(String(raw || ''));
  return m ? { 'date-parts': [[Number(m[1])]] } : null;
}

export function mapOpenLibraryToCsl(payload, normalizedIsbn) {
  if (!payload || typeof payload !== 'object') {
    throw httpError(502, 'Open Library returned an unexpected response.');
  }
  const entry = payload[`ISBN:${normalizedIsbn}`] || Object.values(payload)[0];
  if (!entry || typeof entry !== 'object') {
    throw httpError(404, `No book found on Open Library for ISBN ${normalizedIsbn}.`);
  }

  const rawTitle = String(entry.title || '').trim();
  const rawSub = String(entry.subtitle || '').trim();
  const title = rawSub && rawTitle && !rawTitle.includes(rawSub) ? `${rawTitle}: ${rawSub}` : rawTitle;
  if (!title) {
    throw httpError(502, 'Open Library record did not contain a title.');
  }

  const csl = {
    type: 'book',
    title,
    ISBN: normalizedIsbn,
  };

  if (Array.isArray(entry.authors) && entry.authors.length) {
    const authors = entry.authors
      .map((a) => splitOpenLibraryAuthorName(typeof a === 'string' ? a : a?.name))
      .filter(Boolean);
    if (authors.length) csl.author = authors;
  }

  if (Array.isArray(entry.publishers) && entry.publishers[0]) {
    const pub = typeof entry.publishers[0] === 'string' ? entry.publishers[0] : entry.publishers[0]?.name;
    if (pub) csl.publisher = String(pub).trim();
  }
  if (Array.isArray(entry.publish_places) && entry.publish_places[0]) {
    const place = typeof entry.publish_places[0] === 'string' ? entry.publish_places[0] : entry.publish_places[0]?.name;
    if (place) csl['publisher-place'] = String(place).trim();
  }
  if (entry.publish_date) {
    const issued = parseOpenLibraryYear(entry.publish_date);
    if (issued) csl.issued = issued;
  }
  if (entry.number_of_pages && Number.isFinite(Number(entry.number_of_pages))) {
    csl['number-of-pages'] = String(entry.number_of_pages);
  }
  if (entry.url) csl.URL = String(entry.url).trim();
  if (Array.isArray(entry.subjects) && entry.subjects.length) {
    const kws = entry.subjects
      .map((s) => (typeof s === 'string' ? s : s?.name))
      .filter(Boolean)
      .slice(0, 10);
    if (kws.length) csl.keyword = kws.join(', ');
  }

  return csl;
}

/**
 * Perform an explicit, opt-in DOI or ISBN lookup.
 * Refuses to make any network request unless `confirm === true`.
 * Always returns the exact `service` contacted alongside the mapped CSL-JSON `source`.
 */
export async function lookupSource({
  doi = null,
  isbn = null,
  confirm = false,
  fetchImpl = globalThis.fetch,
  timeoutMs = 10000,
} = {}) {
  const info = describeLookup({ doi, isbn });

  if (confirm !== true) {
    throw httpError(
      400,
      `Lookup will contact ${info.service.name} (${info.service.host}). Pass confirm: true to proceed.`
    );
  }
  if (typeof fetchImpl !== 'function') {
    throw httpError(500, 'Fetch implementation is not available.');
  }

  let res;
  try {
    const signal = typeof AbortSignal?.timeout === 'function' ? AbortSignal.timeout(timeoutMs) : undefined;
    res = await fetchImpl(info.service.url, {
      method: 'GET',
      headers: {
        Accept: 'application/json',
        'User-Agent': USER_AGENT,
      },
      ...(signal ? { signal } : {}),
    });
  } catch (err) {
    if (err && (err.name === 'TimeoutError' || err.name === 'AbortError')) {
      throw httpError(504, `Timed out waiting for ${info.service.name} (${info.service.host}).`);
    }
    throw httpError(502, `Could not reach ${info.service.name} (${info.service.host}): ${err?.message || 'network error'}.`);
  }

  if (res.status === 404) {
    throw httpError(404, `No record found on ${info.service.name} for ${info.kind.toUpperCase()} ${info.normalized}.`);
  }
  if (res.status === 429) {
    throw httpError(429, `${info.service.name} rate-limited the request. Try again in a moment.`);
  }
  if (!res.ok) {
    throw httpError(502, `${info.service.name} returned HTTP ${res.status}.`);
  }

  let json;
  try {
    json = await res.json();
  } catch {
    throw httpError(502, `${info.service.name} returned invalid JSON.`);
  }

  const source = info.kind === 'doi'
    ? mapCrossrefToCsl(json?.message || json, info.normalized)
    : mapOpenLibraryToCsl(json, info.normalized);

  return {
    kind: info.kind,
    normalized: info.normalized,
    service: info.service,
    source,
  };
}
