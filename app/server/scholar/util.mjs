import { wrote } from '../writers.mjs';
import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import { ensureDir, safeResolve, slugify } from '../fs-atomic.mjs';
import { peopleIn } from '../../ui/desk/names.js';

export function httpError(statusCode, message) {
  const err = new Error(message);
  err.statusCode = statusCode;
  return err;
}

export function assertObject(value, label = 'Input') {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw httpError(400, `${label} must be a JSON object.`);
  }
}

export function isSafeId(value) {
  return (
    typeof value === 'string' &&
    value.length >= 1 &&
    value.length <= 128 &&
    /^[a-zA-Z0-9][a-zA-Z0-9._-]*$/.test(value) &&
    !value.includes('..')
  );
}

export function assertSafeId(value, label = 'id') {
  if (!isSafeId(value)) {
    throw httpError(400, `Invalid ${label}.`);
  }
  return value;
}

/** Whether a book says of its author only that nobody knows who it was. In print it then begins with its title. */
export const isNameless = (author) => /^unknown(?: author)?$/i.test(String(author ?? '').trim());

export function nowIso() {
  return new Date().toISOString();
}

const NATURAL_COLLATOR = new Intl.Collator(undefined, {
  numeric: true,
  sensitivity: 'base',
});

export function naturalSort(a, b) {
  return NATURAL_COLLATOR.compare(String(a), String(b));
}

export function foldText(str) {
  return String(str || '')
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();
}

export async function pathExists(filePath) {
  try {
    await fs.access(filePath);
    return true;
  } catch {
    return false;
  }
}

export async function safeReadDir(dirPath) {
  try {
    return await fs.readdir(dirPath, { withFileTypes: true });
  } catch (err) {
    if (err && err.code === 'ENOENT') return [];
    throw err;
  }
}

// Per-archive async mutex so concurrent creates/updates/deletes never race on IDs or disk writes.
const ARCHIVE_LOCKS = new Map();

export async function withArchiveLock(archiveDir, fn) {
  const key = path.resolve(archiveDir).toLowerCase();
  const prev = ARCHIVE_LOCKS.get(key) || Promise.resolve();
  let release;
  const gate = new Promise((r) => { release = r; });
  const tail = prev.then(() => gate);
  ARCHIVE_LOCKS.set(key, tail);
  await prev;
  try {
    return await fn();
  } finally {
    release();
    if (ARCHIVE_LOCKS.get(key) === tail) {
      ARCHIVE_LOCKS.delete(key);
    }
  }
}

/**
 * Move a file or directory inside the archive into <archive>/trash/scholar/<category>/.
 * Never permanently deletes a person's file.
 */
export async function moveToTrash(archiveDir, targetPath, category = 'general') {
  const resolvedTarget = path.resolve(targetPath);
  const resolvedArchive = path.resolve(archiveDir);
  const rel = path.relative(resolvedArchive, resolvedTarget);
  if (rel.startsWith('..') || path.isAbsolute(rel) || rel === '') {
    throw httpError(403, 'Path escapes allowed directory.');
  }

  const trashDir = safeResolve(resolvedArchive, 'trash', 'scholar', slugify(category, 'general'));
  await ensureDir(trashDir);

  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const suffix = crypto.randomBytes(3).toString('hex');
  const baseName = path.basename(resolvedTarget);
  const destPath = safeResolve(trashDir, `${stamp}-${suffix}-${baseName}`);

  let lastErr = null;
  for (let attempt = 0; attempt < 6; attempt++) {
    try {
      wrote(resolvedTarget);
      await fs.rename(resolvedTarget, destPath);
      return path.relative(resolvedArchive, destPath).replaceAll('\\', '/');
    } catch (err) {
      lastErr = err;
      if (err && err.code === 'ENOENT') {
        return null;
      }
      if (err && (err.code === 'EPERM' || err.code === 'EACCES' || err.code === 'EBUSY')) {
        await new Promise((r) => setTimeout(r, 25 * (attempt + 1)));
        continue;
      }
      if (err && err.code === 'EXDEV') {
        await fs.cp(resolvedTarget, destPath, { recursive: true });
        await fs.rm(resolvedTarget, { recursive: true, force: true });
        return path.relative(resolvedArchive, destPath).replaceAll('\\', '/');
      }
      throw err;
    }
  }
  throw lastErr;
}

const PARTICLES = new Set([
  'da', 'de', 'del', 'della', 'di', 'du', 'la', 'le', 'van', 'von',
  'der', 'den', 'ten', 'ter', 'dos', 'das', 'al', 'el', 'bin', 'ibn',
]);

function isWrappedInSingleBracePair(str) {
  if (!str.startsWith('{') || !str.endsWith('}')) return false;
  let depth = 0;
  for (let i = 0; i < str.length; i++) {
    if (str[i] === '{') depth += 1;
    else if (str[i] === '}') {
      depth -= 1;
      if (depth === 0 && i < str.length - 1) return false;
      if (depth < 0) return false;
    }
  }
  return depth === 0;
}

function stripProtectiveBraces(str) {
  return String(str || '').replace(/[{}]/g, '').trim();
}

/**
 * Parse a single person or corporate name into a CSL-JSON name object.
 *
 * When `bibtexOrder` is false (default, used for RIS and general human input):
 *   3 comma-separated parts are interpreted as "Family, Given, Suffix" (e.g. "King, Martin Luther, Jr.").
 * When `bibtexOrder` is true (BibTeX convention):
 *   3 comma-separated parts are interpreted as "von Family, Suffix, Given" (e.g. "King, Jr., Martin Luther").
 */
export function normalizeName(input, { bibtexOrder = false } = {}) {
  if (!input) return null;
  if (typeof input === 'object' && !Array.isArray(input)) {
    const out = {};
    if (typeof input.literal === 'string' && input.literal.trim()) {
      out.literal = input.literal.trim();
      return out;
    }
    if (typeof input.family === 'string' && input.family.trim()) out.family = input.family.trim();
    if (typeof input.given === 'string' && input.given.trim()) out.given = input.given.trim();
    if (typeof input['non-dropping-particle'] === 'string' && input['non-dropping-particle'].trim()) {
      out['non-dropping-particle'] = input['non-dropping-particle'].trim();
    }
    if (typeof input['dropping-particle'] === 'string' && input['dropping-particle'].trim()) {
      out['dropping-particle'] = input['dropping-particle'].trim();
    }
    if (typeof input.suffix === 'string' && input.suffix.trim()) out.suffix = input.suffix.trim();
    if (typeof input.name === 'string' && input.name.trim() && !out.family && !out.given) {
      return normalizeName(input.name, { bibtexOrder });
    }
    return Object.keys(out).length ? out : null;
  }

  let raw = String(input).trim();
  if (!raw) return null;

  // Braced literal corporate/institutional name, including nested braces like
  // {National Aeronautics and Space Administration ({NASA})} or {The {RAND} Corporation}
  if (isWrappedInSingleBracePair(raw)) {
    const inner = stripProtectiveBraces(raw.slice(1, -1));
    return inner ? { literal: inner } : null;
  }

  if (raw.includes(',')) {
    const parts = raw.split(',').map((p) => p.trim()).filter(Boolean);
    if (parts.length === 1) {
      return { family: stripProtectiveBraces(parts[0]) };
    }
    if (parts.length === 2) {
      const [familyPart, given] = parts;
      return splitParticleFromFamily(familyPart, stripProtectiveBraces(given), null);
    }
    if (bibtexOrder) {
      // BibTeX "von Last, Jr., First"
      const [familyPart, suffix, given] = parts;
      return splitParticleFromFamily(familyPart, stripProtectiveBraces(given), stripProtectiveBraces(suffix));
    }
    // RIS / standard "Last, First, Suffix"
    const [familyPart, given, suffix] = parts;
    return splitParticleFromFamily(familyPart, stripProtectiveBraces(given), stripProtectiveBraces(suffix));
  }

  const tokens = raw.split(/\s+/).filter(Boolean);
  if (tokens.length === 1) {
    return { family: stripProtectiveBraces(tokens[0]) };
  }

  const lastToken = stripProtectiveBraces(tokens[tokens.length - 1]);
  let familyStart = tokens.length - 1;
  while (familyStart > 1 && PARTICLES.has(stripProtectiveBraces(tokens[familyStart - 1]).toLowerCase())) {
    familyStart -= 1;
  }
  const given = stripProtectiveBraces(tokens.slice(0, familyStart).join(' '));
  const familyTokens = tokens.slice(familyStart).map(stripProtectiveBraces);
  if (familyTokens.length > 1) {
    const particle = familyTokens.slice(0, -1).join(' ');
    return {
      given,
      'non-dropping-particle': particle,
      family: lastToken,
    };
  }
  return { given, family: lastToken };
}

function splitParticleFromFamily(familyPart, given, suffix) {
  const tokens = familyPart.split(/\s+/).filter(Boolean);
  let splitIdx = 0;
  while (splitIdx < tokens.length - 1 && !tokens[splitIdx].startsWith('{') && PARTICLES.has(tokens[splitIdx].toLowerCase())) {
    splitIdx += 1;
  }
  const out = {};
  if (splitIdx > 0) {
    out['non-dropping-particle'] = tokens.slice(0, splitIdx).map(stripProtectiveBraces).join(' ');
    out.family = tokens.slice(splitIdx).map(stripProtectiveBraces).join(' ');
  } else {
    out.family = stripProtectiveBraces(familyPart);
  }
  if (given) out.given = given;
  if (suffix) out.suffix = suffix;
  return out;
}

/**
 * Split a string or array of names into an array of CSL-JSON name objects.
 */
export function normalizeNameList(input, { bibtexOrder = false } = {}) {
  if (!input) return [];
  if (Array.isArray(input)) {
    return input
      .filter((x) => !(bibtexOrder && typeof x === 'string' && x.trim().toLowerCase() === 'others'))
      .map((x) => normalizeName(x, { bibtexOrder }))
      .filter(Boolean);
  }
  if (typeof input === 'object') {
    const one = normalizeName(input, { bibtexOrder });
    return one ? [one] : [];
  }
  const raw = String(input).trim();
  if (!raw) return [];

  const parts = splitTopLevelNames(raw).filter(
    (p) => !(bibtexOrder && p.trim().toLowerCase() === 'others')
  );
  return parts.map((x) => normalizeName(x, { bibtexOrder })).filter(Boolean);
}

/** The people a book of the Library names in one line, as CSL-JSON names. Nobody, where it only says that nobody knows. */
export const peopleOf = (line) => (isNameless(line) ? [] : peopleIn(line).map((x) => normalizeName(x)).filter(Boolean));

/**
 * Who wrote a book of the Library. How it is sorted says where the family name begins: "García Márquez, Gabriel".
 */
export function authorsOf(meta) {
  const people = peopleOf(meta?.author), first = people[0];
  const said = !first?.literal && /^[^,;&]+,[^,;&]+$/.test(meta?.authorSort || '') ? normalizeName(meta.authorSort) : null;
  // "Le Guin, Ursula K.": with a capital the small word is part of the name; "van Gogh, Vincent" keeps it apart.
  const small = said?.['non-dropping-particle'];
  if (small && /^\p{Lu}/u.test(small)) { said.family = `${small} ${said.family}`; delete said['non-dropping-particle']; }
  const whole = (p) => foldText([p.given, p['non-dropping-particle'], p.family, p.suffix].filter(Boolean).join(' ')).trim();
  const family = (p) => [p['non-dropping-particle'], p.family].filter(Boolean).join(' ').length;
  return said && whole(said) === whole(first) && (family(said) > family(first) || said.family.length > first.family.length) ? [said, ...people.slice(1)] : people;
}

export function splitTopLevelNames(raw) {
  const s = String(raw || '').trim();
  if (!s) return [];
  const out = [];
  let depth = 0;
  let current = '';

  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    if (ch === '{') {
      depth += 1;
      current += ch;
      continue;
    }
    if (ch === '}') {
      depth = Math.max(0, depth - 1);
      current += ch;
      continue;
    }
    if (depth === 0) {
      if (ch === ';') {
        if (current.trim()) out.push(current.trim());
        current = '';
        continue;
      }
      if (/\s/.test(ch)) {
        const match = /^\s+and\s+/i.exec(s.slice(i));
        if (match && current.trim()) {
          out.push(current.trim());
          current = '';
          i += match[0].length - 1;
          continue;
        }
      }
    }
    current += ch;
  }
  if (current.trim()) out.push(current.trim());
  return out;
}

const MONTH_MAP = {
  jan: 1, january: 1,
  feb: 2, february: 2,
  mar: 3, march: 3,
  apr: 4, april: 4,
  may: 5,
  jun: 6, june: 6,
  jul: 7, july: 7,
  aug: 8, august: 8,
  sep: 9, sept: 9, september: 9,
  oct: 10, october: 10,
  nov: 11, november: 11,
  dec: 12, december: 12,
};

export function parseMonthNumber(raw) {
  if (raw == null || raw === '') return null;
  if (typeof raw === 'number' && Number.isInteger(raw) && raw >= 1 && raw <= 12) return raw;
  const s = String(raw).trim().toLowerCase().replace(/\.$/, '');
  if (/^\d{1,2}$/.test(s)) {
    const n = Number(s);
    return n >= 1 && n <= 12 ? n : null;
  }
  return MONTH_MAP[s] ?? null;
}

/**
 * Normalize a date input into a CSL-JSON date object:
 * { 'date-parts': [[Y, M?, D?], ...], literal?, raw?, circa? }
 */
export function normalizeDate(input) {
  if (input == null || input === '') return null;

  if (typeof input === 'number' && Number.isFinite(input)) {
    return { 'date-parts': [[Math.trunc(input)]] };
  }

  if (typeof input === 'object' && !Array.isArray(input)) {
    if (Array.isArray(input['date-parts']) && input['date-parts'].length) {
      const parts = input['date-parts']
        .map((tuple) =>
          Array.isArray(tuple)
            ? tuple.map((n) => Number(n)).filter((n) => Number.isFinite(n))
            : []
        )
        .filter((tuple) => tuple.length > 0);
      if (parts.length) {
        const out = { 'date-parts': parts };
        if (input.circa) out.circa = true;
        if (input.season != null) out.season = input.season;
        if (typeof input.literal === 'string' && input.literal.trim()) out.literal = input.literal.trim();
        return out;
      }
    }
    if (typeof input.raw === 'string' && input.raw.trim()) {
      return normalizeDate(input.raw.trim());
    }
    if (typeof input.literal === 'string' && input.literal.trim()) {
      const parsed = parseDateString(input.literal.trim());
      if (parsed && parsed['date-parts']) return { ...parsed, literal: input.literal.trim() };
      return { literal: input.literal.trim() };
    }
    return null;
  }

  const str = String(input).trim();
  if (!str) return null;
  return parseDateString(str);
}

function parseDateString(str) {
  const s = str.trim();
  if (!s) return null;

  let circa = false;
  let cleaned = s;
  if (/^(?:c\.|ca\.?|circa)\s*/i.test(cleaned)) {
    circa = true;
    cleaned = cleaned.replace(/^(?:c\.|ca\.?|circa)\s*/i, '').trim();
  }

  const bcMatch = /^(\d{1,5})\s*(?:b\.?c\.?e?\.?)$/i.exec(cleaned);
  if (bcMatch) {
    const yr = -Number(bcMatch[1]);
    return { 'date-parts': [[yr]], ...(circa ? { circa: true } : {}) };
  }

  const rangeMatch = /^(-?\d{1,4})\s*(?:\/|–|—|-)\s*(-?\d{4})$/.exec(cleaned);
  if (rangeMatch && Math.abs(Number(rangeMatch[1])) >= 100) {
    return {
      'date-parts': [[Number(rangeMatch[1])], [Number(rangeMatch[2])]],
      ...(circa ? { circa: true } : {}),
    };
  }

  const isoMatch = /^(-?\d{1,4})(?:[-/](\d{1,2})(?:[-/](\d{1,2}))?)?$/.exec(cleaned);
  if (isoMatch) {
    const tuple = [Number(isoMatch[1])];
    if (isoMatch[2]) {
      const m = Number(isoMatch[2]);
      if (m >= 1 && m <= 12) tuple.push(m);
    }
    if (isoMatch[3] && tuple.length === 2) {
      const d = Number(isoMatch[3]);
      if (d >= 1 && d <= 31) tuple.push(d);
    }
    return { 'date-parts': [tuple], ...(circa ? { circa: true } : {}) };
  }

  const mdyMatch = /^([A-Za-z]+)\.?\s+(\d{1,2}),?\s+(\d{4})$/.exec(cleaned);
  if (mdyMatch) {
    const m = parseMonthNumber(mdyMatch[1]);
    if (m) {
      return {
        'date-parts': [[Number(mdyMatch[3]), m, Number(mdyMatch[2])]],
        ...(circa ? { circa: true } : {}),
      };
    }
  }
  const dmyMatch = /^(\d{1,2})\s+([A-Za-z]+)\.?,?\s+(\d{4})$/.exec(cleaned);
  if (dmyMatch) {
    const m = parseMonthNumber(dmyMatch[2]);
    if (m) {
      return {
        'date-parts': [[Number(dmyMatch[3]), m, Number(dmyMatch[1])]],
        ...(circa ? { circa: true } : {}),
      };
    }
  }
  const myMatch = /^([A-Za-z]+)\.?,?\s+(\d{4})$/.exec(cleaned);
  if (myMatch) {
    const m = parseMonthNumber(myMatch[1]);
    if (m) {
      return {
        'date-parts': [[Number(myMatch[2]), m]],
        ...(circa ? { circa: true } : {}),
      };
    }
  }

  const yearFallback = /\b(\d{4})\b/.exec(cleaned);
  if (yearFallback) {
    return {
      'date-parts': [[Number(yearFallback[1])]],
      literal: s,
      ...(circa ? { circa: true } : {}),
    };
  }

  return { literal: s };
}

export function extractYear(dateObj) {
  if (!dateObj || typeof dateObj !== 'object') return null;
  if (Array.isArray(dateObj['date-parts']) && Array.isArray(dateObj['date-parts'][0])) {
    const y = Number(dateObj['date-parts'][0][0]);
    if (Number.isFinite(y)) return y;
  }
  if (typeof dateObj.literal === 'string') {
    const m = /(-?\d{3,4})/.exec(dateObj.literal);
    if (m) return Number(m[1]);
  }
  return null;
}

export function formatIsoDate(dateObj) {
  if (!dateObj || typeof dateObj !== 'object') return '';
  if (Array.isArray(dateObj['date-parts']) && Array.isArray(dateObj['date-parts'][0])) {
    const formatTuple = (t) => {
      const [y, m, d] = t;
      if (y == null) return '';
      const yStr = y < 0 ? `-${String(-y).padStart(4, '0')}` : String(y).padStart(4, '0');
      if (m == null) return y < 0 ? String(y) : String(y);
      const mStr = String(m).padStart(2, '0');
      if (d == null) return `${yStr}-${mStr}`;
      return `${yStr}-${mStr}-${String(d).padStart(2, '0')}`;
    };
    if (dateObj['date-parts'].length >= 2) {
      return `${formatTuple(dateObj['date-parts'][0])}/${formatTuple(dateObj['date-parts'][1])}`;
    }
    return formatTuple(dateObj['date-parts'][0]);
  }
  return typeof dateObj.literal === 'string' ? dateObj.literal : '';
}

export function formatNamePlain(name) {
  if (!name || typeof name !== 'object') return '';
  if (name.literal) return name.literal;
  const parts = [];
  if (name.given) parts.push(name.given);
  if (name['dropping-particle']) parts.push(name['dropping-particle']);
  if (name['non-dropping-particle']) parts.push(name['non-dropping-particle']);
  if (name.family) parts.push(name.family);
  if (name.suffix) parts.push(name.suffix);
  return parts.join(' ').trim();
}

/**
 * Format name in RIS / standard order: "Family, Given, Suffix".
 */
export function formatNameFamilyFirst(name) {
  if (!name || typeof name !== 'object') return '';
  if (name.literal) return name.literal;
  const family = [name['non-dropping-particle'], name.family].filter(Boolean).join(' ').trim();
  const given = [name.given, name['dropping-particle']].filter(Boolean).join(' ').trim();
  if (family && given) {
    return name.suffix ? `${family}, ${given}, ${name.suffix}` : `${family}, ${given}`;
  }
  return family || given || '';
}

/**
 * Format name in BibTeX order: "von Family, Suffix, Given".
 */
export function formatNameForBibtex(name) {
  if (!name || typeof name !== 'object') return '';
  if (name.literal) return `{${name.literal}}`;
  const family = [name['non-dropping-particle'], name.family].filter(Boolean).join(' ').trim();
  const given = [name.given, name['dropping-particle']].filter(Boolean).join(' ').trim();
  if (family && given) {
    return name.suffix ? `${family}, ${name.suffix}, ${given}` : `${family}, ${given}`;
  }
  return family || given || '';
}

const TITLE_STOPWORDS = new Set(['a', 'an', 'the', 'of', 'in', 'on', 'to', 'for', 'and', 'de', 'la', 'le', 'les', 'der', 'die', 'das']);

/**
 * The short title of a book without its author: a shelf calls Emerson's *Essays* "Emerson, Essays", and a citation
 * names the author itself. A title that really begins with the name keeps it.
 */
export function shortTitleAlone(short, title, names) {
  const s = String(short || '').trim();
  for (const n of Array.isArray(names) ? names : []) {
    for (const name of [formatNamePlain(n), n?.family, n?.literal]) {
      if (!name || !s.toLowerCase().startsWith(`${name.toLowerCase()}, `)) continue;
      const rest = s.slice(name.length + 2).trim();
      if (rest && foldText(title).startsWith(foldText(rest))) return rest;
    }
  }
  return s;
}

/**
 * Generate a readable, stable citation key such as "plato-phaedrus" or "melville-moby-dick-1851".
 * Collision checks are case-insensitive for cross-platform filesystem safety.
 */
export function generateCitationKey(item, existingIds = new Set()) {
  const firstPerson =
    (Array.isArray(item.author) && item.author[0]) ||
    (Array.isArray(item.editor) && item.editor[0]) ||
    (Array.isArray(item.translator) && item.translator[0]) ||
    null;

  const authorToken = firstPerson
    ? slugify(firstPerson.family || firstPerson.literal || firstPerson.given || '', '')
    : '';

  const titleWords = String(item['title-short'] || item.title || '')
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9\s]+/g, ' ')
    .split(/\s+/)
    .filter(Boolean);

  const significantWord =
    titleWords.find((w) => !TITLE_STOPWORDS.has(w)) || titleWords[0] || '';

  const year = extractYear(item.issued) ?? extractYear(item['original-date']);
  const yearToken = year != null && year > 0 ? String(year) : '';

  const parts = [authorToken, significantWord, yearToken].filter(Boolean);
  let base = slugify(parts.join('-'), 'source');
  if (!base) base = 'source';

  const existingLower = new Set([...existingIds].map((x) => String(x).toLowerCase()));
  let candidate = base;
  let n = 2;
  while (existingLower.has(candidate.toLowerCase())) {
    candidate = `${base}-${n}`;
    n += 1;
  }
  return candidate;
}
