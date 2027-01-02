// Pure plain-text citation formatting for chapter excerpts shown outside the editor
// (Studio, All projects, Days, Versions, Search, Morning). Zero DOM dependencies.
// Only formats keys that match a real source on file; never invents an author name from a key.

const LOCATOR_LABEL_PATTERNS = [
  [/^(pp\.|pages)\s*/i, 'page'],
  [/^(p\.|page)\s*/i, 'page'],
  [/^(chs\.|chap(?:ter)?s\.?)\s*/i, 'ch.'],
  [/^(ch\.|chap(?:ter)?\.?)\s*/i, 'ch.'],
  [/^(secs\.|sect(?:ion)?s\.?|§§)\s*/i, 'sec.'],
  [/^(sec\.|sect(?:ion)?\.?|§)\s*/i, 'sec.'],
  [/^(paras\.|paragraphs\.?|¶¶)\s*/i, 'para.'],
  [/^(para\.|paragraph\.?|¶)\s*/i, 'para.'],
  [/^(ll\.|lines)\s*/i, 'l.'],
  [/^(l\.|line)\s*/i, 'l.'],
  [/^(bks\.|books)\s*/i, 'bk.'],
  [/^(bk\.|book)\s*/i, 'bk.'],
  [/^(pts\.|parts)\s*/i, 'pt.'],
  [/^(pt\.|part)\s*/i, 'pt.'],
  [/^(vols\.|volumes)\s*/i, 'vol.'],
  [/^(vol\.|volume)\s*/i, 'vol.'],
  [/^(nn\.|notes)\s*/i, 'n.'],
  [/^(n\.|note)\s*/i, 'n.'],
  [/^(fols\.|folios)\s*/i, 'fol.'],
  [/^(fol\.|folio)\s*/i, 'fol.'],
  [/^(vv\.|verses)\s*/i, 'v.'],
  [/^(v\.|verse)\s*/i, 'v.'],
  [/^(figs\.|figures)\s*/i, 'fig.'],
  [/^(fig\.|figure)\s*/i, 'fig.'],
  [/^(cols\.|columns)\s*/i, 'col.'],
  [/^(col\.|column)\s*/i, 'col.'],
  [/^(nos\.|numbers)\s*/i, 'no.'],
  [/^(no\.|number)\s*/i, 'no.'],
  [/^(s\.vv\.|sub\s+verbis)\s*/i, 's.v.'],
  [/^(s\.v\.|sub\s+verbo)\s*/i, 's.v.'],
];

const LOCATOR_UNIT_SRC =
  '(?:[AB][0-9]+(?:/[AB][0-9]+)?(?:\\s*[-–—]\\s*[AB]?[0-9]+)?|[0-9]+(?:[a-zA-Z][0-9]*|n\\.?[0-9]+|(?:\\.[0-9a-zA-Z]+)*)?(?:\\s*[-–—]\\s*(?:[0-9]+(?:[a-zA-Z][0-9]*|n\\.?[0-9]+|(?:\\.[0-9a-zA-Z]+)*)?|[a-zA-Z][0-9]*))?(?:\\s*ff\\.?)?|[ivxlcdmIVXLCDM]+(?:\\.[ivxlcdmIVXLCDM0-9]+)*(?:\\s*[-–—]\\s*[ivxlcdmIVXLCDM]+(?:\\.[ivxlcdmIVXLCDM0-9]+)*)?)';

const LOCATOR_LIST_RE = new RegExp(`^(${LOCATOR_UNIT_SRC}(?:\\s*,\\s*${LOCATOR_UNIT_SRC})*)(?:\\s*,\\s*(.*))?$`);
const BRACKET_KEY_RE = /^([\s\S]*?)(?:^|(?<=[\s(\[]))(-?)@(?:([\p{L}\p{N}_][\p{L}\p{M}\p{N}_.:+#$%&*/<>?~-]*[\p{L}\p{M}\p{N}_]|[\p{L}\p{N}_])|\{([^}\r\n]+)\})([\s\S]*)$/u;
// Skip inline code spans (`...`), escaped brackets (\[), and wikilinks ([[...]]) before matching bracketed citations.
const CITE_SCAN_RE = /(`+)[\s\S]*?\1|\\\[|\[\[[^\]]*\]\]|\[(?:[^\[\]\n]*?\s)?-?@[^\[\]\n]+\]/g;
const PARTICLES = new Set(['de', 'del', 'della', 'di', 'da', 'la', 'le', 'du', 'des', 'van', 'von', 'der', 'den', 'ter', 'ten', 'al', 'el', 'ibn', 'bin']);

let cachedSourcesIndex = null;
let sourcesInflight = null;

/** Return the in-memory cached source index loaded from /api/sources, or null if not yet loaded. */
export function getCachedSourcesIndex() {
  return cachedSourcesIndex;
}

/** Seed or replace the shared cached source index. */
export function setCachedSourcesIndex(sources) {
  cachedSourcesIndex = buildSourceIndex(sources);
  return cachedSourcesIndex;
}

/** Clear the cached source index (e.g. when sources or the archive change). */
export function invalidateSourcesIndex() {
  cachedSourcesIndex = null;
  sourcesInflight = null;
}

/** Load /api/sources once and cache the lookup index for all screens outside the editor. */
export function loadSourcesIndex(apiFn) {
  if (cachedSourcesIndex) return Promise.resolve(cachedSourcesIndex);
  if (typeof apiFn !== 'function') return Promise.resolve(null);
  if (!sourcesInflight) {
    sourcesInflight = Promise.resolve(apiFn('GET', '/api/sources'))
      .then((res) => {
        cachedSourcesIndex = buildSourceIndex(res);
        return cachedSourcesIndex;
      })
      .catch(() => null)
      .finally(() => { sourcesInflight = null; });
  }
  return sourcesInflight;
}

function parseLocatorAndSuffix(afterKeyRaw) {
  let rest = String(afterKeyRaw || '').trim();
  if (!rest) return { locator: '', label: 'page', suffix: '' };
  if (rest.startsWith(',')) rest = rest.slice(1).trim();
  if (!rest) return { locator: '', label: 'page', suffix: '' };

  for (const [regex, label] of LOCATOR_LABEL_PATTERNS) {
    const m = regex.exec(rest);
    if (m) {
      const afterLabel = rest.slice(m[0].length).trim();
      const listMatch = LOCATOR_LIST_RE.exec(afterLabel);
      if (listMatch && listMatch[1]) {
        return { locator: listMatch[1].trim(), label, suffix: (listMatch[2] || '').trim() };
      }
      const fallback = /^([^,;]+?)(?:\s*,\s*(.*))?$/.exec(afterLabel);
      if (fallback && fallback[1].trim()) {
        return { locator: fallback[1].trim(), label, suffix: (fallback[2] || '').trim() };
      }
      return { locator: afterLabel, label, suffix: '' };
    }
  }

  const bareMatch = LOCATOR_LIST_RE.exec(rest);
  if (bareMatch && bareMatch[1]) {
    return { locator: bareMatch[1].trim(), label: 'page', suffix: (bareMatch[2] || '').trim() };
  }
  return { locator: '', label: 'page', suffix: rest };
}

function parseClusterSegment(segment) {
  const s = String(segment || '').trim();
  if (!s) return null;
  const m = BRACKET_KEY_RE.exec(s);
  if (!m) return null;
  const prefix = m[1].trim();
  const suppressAuthor = m[2] === '-';
  const key = (m[3] || m[4] || '').trim();
  if (!key) return null;
  const { locator, label, suffix } = parseLocatorAndSuffix(m[5] || '');
  return { key, prefix, suffix, locator, label, suppressAuthor, rawSegment: s };
}

/** Build a case-insensitive lookup map from a list/map/API response of CSL sources. */
export function buildSourceIndex(sources) {
  if (!sources) return null;
  if (sources instanceof Map && sources._citePlainIndex) return sources;
  const list = sources instanceof Map
    ? [...sources.values()]
    : Array.isArray(sources)
      ? sources
      : Array.isArray(sources.sources)
        ? sources.sources
        : [];
  const map = new Map();
  const add = (k, src) => {
    const key = String(k || '').trim().toLowerCase();
    if (key && !map.has(key)) map.set(key, src);
  };
  for (const src of list) {
    if (!src || typeof src !== 'object') continue;
    add(src['citation-key'], src);
    add(src.key, src);
    add(src.id, src);
  }
  map._citePlainIndex = true;
  return map;
}

function surnameOfPlain(name) {
  const parts = String(name || '').trim().split(/\s+/).filter(Boolean);
  if (!parts.length) return '';
  let i = parts.length - 1;
  while (i > 0 && PARTICLES.has(parts[i - 1].toLowerCase())) i--;
  return parts.slice(i).join(' ');
}

function familyOf(person) {
  if (!person) return '';
  if (typeof person === 'string') {
    const s = person.trim();
    if (!s) return '';
    if (s.includes(',')) return s.split(',')[0].trim();
    return surnameOfPlain(s);
  }
  if (person.literal) return String(person.literal).trim();
  const fam = [person['non-dropping-particle'], person.family].filter(Boolean).join(' ').trim();
  if (fam) return fam;
  return String(person.given || '').trim();
}

function authorFromSource(src) {
  let names = [];
  if (typeof src.author === 'string' && src.author.trim()) {
    names = src.author.split(',').map(surnameOfPlain).filter(Boolean);
  } else {
    const people = Array.isArray(src.author) && src.author.length ? src.author
      : Array.isArray(src.editor) && src.editor.length ? src.editor
        : Array.isArray(src.translator) && src.translator.length ? src.translator
          : Array.isArray(src['container-author']) && src['container-author'].length ? src['container-author']
            : [];
    names = people.map(familyOf).filter(Boolean);
  }
  if (names.length === 1) return names[0];
  if (names.length === 2) return `${names[0]} and ${names[1]}`;
  if (names.length > 2) return `${names[0]} et al.`;
  const title = String(src['title-short'] || src.title || '').trim();
  return title.length > 42 ? title.slice(0, 40).replace(/\s+\S*$/, '').trim() + '…' : title;
}

function yearFromSource(src) {
  const part = src.issued?.['date-parts']?.[0]?.[0];
  if (part != null && String(part).trim()) return String(part).trim();
  const raw = String(src.issued?.literal || src.issued?.raw || src.year || '').trim();
  if (!raw) return '';
  const m = /\b(\d{4}[a-z]?)\b/i.exec(raw);
  return m ? m[1] : raw;
}

function formatKnownItem(item, src) {
  const author = authorFromSource(src);
  const year = yearFromSource(src);
  const parts = [];
  if (!item.suppressAuthor && author) parts.push(author);
  if (year) parts.push(year);
  if (!parts.length && author) parts.push(author);
  if (!parts.length) return null;
  if (item.locator) {
    parts.push(item.label && item.label !== 'page' ? `${item.label} ${item.locator}` : item.locator);
  }
  if (item.suffix) parts.push(item.suffix);

  const body = parts.join(', ');
  return item.prefix ? `${item.prefix} ${body}` : body;
}

/**
 * Format a single bracketed Pandoc citation (e.g. "[@thoreau-walden-1854, 31]") as it reads on the page:
 * "(Thoreau, 1854, 31)". Only formats items whose key matches a real source on file; unknown keys or
 * unloaded sources are left as they were written and never guessed from the key.
 */
export function formatCitationText(raw, sources = null) {
  const s = String(raw || '');
  if (!s.startsWith('[') || !s.endsWith(']') || !s.includes('@')) return s;
  const index = buildSourceIndex(sources || cachedSourcesIndex);
  if (!index || !index.size) return s;
  const inner = s.slice(1, -1).trim();
  if (!inner) return s;
  const segments = inner.split(';').map((seg) => seg.trim()).filter(Boolean);
  if (!segments.length) return s;
  const parsed = segments.map(parseClusterSegment);
  if (parsed.some((p) => !p)) return s;
  let matchedAny = false;
  const formatted = parsed.map((item) => {
    const src = index.get(item.key.toLowerCase()) || null;
    if (!src) return item.rawSegment;
    const text = formatKnownItem(item, src);
    if (!text) return item.rawSegment;
    matchedAny = true;
    return text;
  });
  return matchedAny ? `(${formatted.join('; ')})` : s;
}

/**
 * Replace bracketed Pandoc citations inside plain text with their readable form "(Author, year, page)"
 * whenever the key matches a real source on file. Leaves markdown links "[...](...)", inline code
 * "`...`", escaped brackets "\[@...]", wikilinks "[[...]]", and unknown keys untouched.
 */
export function replaceCitationsInText(text, sources = null) {
  const s = String(text || '');
  if (!s || !s.includes('@') || !s.includes('[')) return s;
  const index = buildSourceIndex(sources || cachedSourcesIndex);
  if (!index || !index.size) return s;
  return s.replace(CITE_SCAN_RE, (match, _ticks, offset, full) => {
    if (match[0] === '`' || match[0] === '\\' || match.startsWith('[[')) return match;
    if (full[offset + match.length] === '(') return match;
    return formatCitationText(match, index);
  });
}
