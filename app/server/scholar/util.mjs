import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import { ensureDir, safeResolve, slugify } from '../fs-atomic.mjs';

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

export function nowIso() {
  return new Date().toISOString();
}

export function naturalSort(a, b) {
  return String(a).localeCompare(String(b), undefined, {
    numeric: true,
    sensitivity: 'base',
  });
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

/**
 * Parse a single person or corporate name into a CSL-JSON name object.
 */
export function normalizeName(input) {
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
      return normalizeName(input.name);
    }
    return Object.keys(out).length ? out : null;
  }

  let raw = String(input).trim();
  if (!raw) return null;

  // Braced literal corporate/institutional name, e.g. {World Health Organization}
  if (raw.startsWith('{') && raw.endsWith('}') && raw.indexOf('}', 1) === raw.length - 1) {
    const inner = raw.slice(1, -1).trim();
    return inner ? { literal: inner } : null;
  }

  if (raw.includes(',')) {
    const parts = raw.split(',').map((p) => p.trim()).filter(Boolean);
    if (parts.length === 1) {
      return { family: parts[0] };
    }
    if (parts.length === 2) {
      const [familyPart, given] = parts;
      return splitParticleFromFamily(familyPart, given, null);
    }
    // BibTeX "von Last, Jr., First"
    const [familyPart, suffix, given] = parts;
    return splitParticleFromFamily(familyPart, given, suffix);
  }

  const tokens = raw.split(/\s+/).filter(Boolean);
  if (tokens.length === 1) {
    // Single-name authors like Plato, Aristotle, Homer
    return { family: tokens[0] };
  }

  // Handle "First von Last"
  const lastToken = tokens[tokens.length - 1];
  let familyStart = tokens.length - 1;
  while (familyStart > 1 && PARTICLES.has(tokens[familyStart - 1].toLowerCase())) {
    familyStart -= 1;
  }
  const given = tokens.slice(0, familyStart).join(' ');
  const familyTokens = tokens.slice(familyStart);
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
  while (splitIdx < tokens.length - 1 && PARTICLES.has(tokens[splitIdx].toLowerCase())) {
    splitIdx += 1;
  }
  const out = {};
  if (splitIdx > 0) {
    out['non-dropping-particle'] = tokens.slice(0, splitIdx).join(' ');
    out.family = tokens.slice(splitIdx).join(' ');
  } else {
    out.family = familyPart;
  }
  if (given) out.given = given;
  if (suffix) out.suffix = suffix;
  return out;
}

/**
 * Split a string or array of names into an array of CSL-JSON name objects.
 */
export function normalizeNameList(input) {
  if (!input) return [];
  if (Array.isArray(input)) {
    return input.map(normalizeName).filter(Boolean);
  }
  if (typeof input === 'object') {
    const one = normalizeName(input);
    return one ? [one] : [];
  }
  const raw = String(input).trim();
  if (!raw) return [];

  // Split on top-level " and " (respecting braces) or "; "
  const parts = splitTopLevelNames(raw);
  return parts.map(normalizeName).filter(Boolean);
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
      // Check for word-bounded " and " (case-insensitive)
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

  // BC / BCE years: e.g. "370 BC", "370 BCE"
  const bcMatch = /^(\d{1,5})\s*(?:b\.?c\.?e?\.?)$/i.exec(cleaned);
  if (bcMatch) {
    const yr = -Number(bcMatch[1]);
    return { 'date-parts': [[yr]], ...(circa ? { circa: true } : {}) };
  }

  // ISO range "1837/1861" or "1837–1861" or "1837-1861" (only when both look like 4-digit years)
  const rangeMatch = /^(-?\d{1,4})\s*(?:\/|–|—|-)\s*(-?\d{4})$/.exec(cleaned);
  if (rangeMatch && Math.abs(Number(rangeMatch[1])) >= 100) {
    return {
      'date-parts': [[Number(rangeMatch[1])], [Number(rangeMatch[2])]],
      ...(circa ? { circa: true } : {}),
    };
  }

  // ISO date: YYYY, YYYY-MM, YYYY-MM-DD (also supports negative years like -0370)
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

  // "Month YYYY" or "DD Month YYYY" or "Month DD, YYYY"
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

  // Extract a 4-digit year if embedded, while keeping literal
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

const TITLE_STOPWORDS = new Set(['a', 'an', 'the', 'of', 'in', 'on', 'to', 'for', 'and', 'de', 'la', 'le', 'les', 'der', 'die', 'das']);

/**
 * Generate a readable, stable citation key such as "plato-phaedrus" or "melville-moby-dick-1851".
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

  let candidate = base;
  let n = 2;
  while (existingIds.has(candidate)) {
    candidate = `${base}-${n}`;
    n += 1;
  }
  return candidate;
}
