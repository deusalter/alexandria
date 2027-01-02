import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import zlib from 'node:zlib';
import { parseDocument } from 'htmlparser2';
import {
  safeResolve,
  ensureDir,
  atomicWriteFile,
  atomicWriteJson,
  readJsonIfExists,
  slugify,
  todayIso,
  wordCount,
} from '../fs-atomic.mjs';
import { wrote } from '../writers.mjs';
import {
  IMPORT_LIMITS,
  decodeXmlBuffer,
  looksLikeSvgBuffer,
  assertSafeXml,
  assertSafeDomDepth,
} from '../import-guard.mjs';
import { keepNumbers } from './keep-numbers.mjs';
import { placeMarks } from './place-marks.mjs';
import {
  demotePrintedTocHeadings,
  promotePlainChapterHeadings,
} from './plain-chapters.mjs';
import { mendScanFaultsInBook } from './mend-scan.mjs';
import { buildBookVocabulary, mendBrokenWordsInBook } from './mend-words.mjs';

// 24 distinct bookcloth hues for title-hashed spines when no cover image is available.
export const BOOKCLOTH_PALETTE = [
  '#3c4f5c', // slate blue
  '#6e2e32', // oxblood
  '#354d3e', // forest green
  '#8c6a32', // ochre gold
  '#2b3a55', // admiralty navy
  '#5a4334', // raw umber
  '#5c6b57', // sage linen
  '#4e374b', // damson plum
  '#3b3b3d', // charcoal cloth
  '#7c432e', // burnt sienna
  '#465446', // moss green
  '#61483b', // dark walnut
  '#2f525c', // deep teal
  '#7a3b47', // claret
  '#6e5d38', // antique brass
  '#3d4563', // indigo buckram
  '#5c3d31', // mahogany
  '#475c55', // verdigris slate
  '#70485c', // mulberry
  '#855a34', // russet tan
  '#354659', // prussian slate
  '#545c3c', // olive cloth
  '#69382e', // terracotta red
  '#494559', // aubergine grey
];

export const LANG_MAP = {
  en: 'English',
  fr: 'French',
  de: 'German',
  it: 'Italian',
  es: 'Spanish',
  pt: 'Portuguese',
  la: 'Latin',
  el: 'Greek',
  grc: 'Ancient Greek',
  ru: 'Russian',
  nl: 'Dutch',
  ar: 'Arabic',
  he: 'Hebrew',
  iw: 'Hebrew',
  fa: 'Persian',
  ur: 'Urdu',
  yi: 'Yiddish',
  ps: 'Pashto',
  sd: 'Sindhi',
  ug: 'Uyghur',
  syr: 'Syriac',
  ja: 'Japanese',
  zh: 'Chinese',
  ko: 'Korean',
  hi: 'Hindi',
  sa: 'Sanskrit',
  bn: 'Bengali',
  ta: 'Tamil',
  tr: 'Turkish',
  pl: 'Polish',
  cs: 'Czech',
  sv: 'Swedish',
  da: 'Danish',
  no: 'Norwegian',
  nb: 'Norwegian',
  nn: 'Norwegian',
  fi: 'Finnish',
  hu: 'Hungarian',
  ro: 'Romanian',
  uk: 'Ukrainian',
  bg: 'Bulgarian',
  sr: 'Serbian',
  hr: 'Croatian',
  vi: 'Vietnamese',
  th: 'Thai',
  id: 'Indonesian',
  ms: 'Malay',
  sw: 'Swahili',
  ga: 'Irish',
  cy: 'Welsh',
  gd: 'Scottish Gaelic',
};

export const RTL_LANG_CODES = new Set([
  'ar', 'he', 'iw', 'fa', 'ur', 'yi', 'ps', 'sd', 'ug', 'syr', 'dv', 'ckb', 'arc',
]);

export function httpError(statusCode, message) {
  const err = new Error(message);
  err.statusCode = statusCode;
  return err;
}

export function stripSoftHyphens(text) {
  return String(text || '')
    .replace(/\uFEFF/g, '')
    .replace(/(?<=\p{L})\u00AD[ \t]*(?:\r\n|\r|\n)[ \t]*(?=\p{L})/gu, '')
    .replace(/(?<=\p{L})\u00AD[ \t]+(?=\p{Ll})/gu, '')
    .replace(/(?<=\p{Lu}{2})\u00AD[ \t]+(?=\p{Lu})/gu, '')
    .replace(/\u00AD/g, '');
}

// Chinese and Japanese are written without spaces: where a source file only broke its line between two of their
// characters (including Extension B+ ideographs and adjacent quotes/dashes/ellipses), the words go on with none.
// (Korean is not among them: it has spaces.)
const EAST_CORE = '[\\p{Script=Han}\\p{Script=Hiragana}\\p{Script=Katakana}\\u3000-\\u303F\\uFF01-\\uFF60]';
const EAST_PUNCT = '[“”‘’—―…]';
const EAST_WRAP_RE = new RegExp(
  `(?:(?<=${EAST_CORE})[ \\t]*(?:\\r\\n|\\r|\\n)[ \\t\\r\\n]*(?=${EAST_CORE}|${EAST_PUNCT})|(?<=${EAST_PUNCT})[ \\t]*(?:\\r\\n|\\r|\\n)[ \\t\\r\\n]*(?=${EAST_CORE}))`,
  'gu'
);
export const unwrapEast = (text) => text.replace(EAST_WRAP_RE, '');
export const joinWrappedLines = (lines) => unwrapEast(lines.join('\n')).replace(/\n/g, ' ');

export function collapseProseWhitespace(text) {
  return stripSoftHyphens(text)
    .replace(/\u00A0/g, ' ')
    .replace(/[\r\n\t]+/g, ' ')
    .replace(/ {2,}/g, ' ')
    .trim();
}

export function normalizeVerseWhitespace(text) {
  const lines = stripSoftHyphens(text)
    .replace(/\r\n?/g, '\n')
    .replace(/\u00A0/g, ' ')
    .split('\n')
    .map((line) => line.replace(/[ \t]+/g, ' ').trim());
  while (lines.length && !lines[0]) lines.shift();
  while (lines.length && !lines[lines.length - 1]) lines.pop();
  const compacted = [];
  let blankRun = 0;
  for (const line of lines) {
    if (!line) {
      blankRun++;
      if (blankRun <= 1) compacted.push('');
    } else {
      blankRun = 0;
      compacted.push(line);
    }
  }
  return compacted.join('\n').trim();
}

export function normalizeLanguage(rawLang) {
  const clean = collapseProseWhitespace(rawLang || '').toLowerCase();
  if (!clean) return 'English';
  const base = clean.split(/[-_]/)[0];
  return LANG_MAP[base] || collapseProseWhitespace(rawLang);
}

export function languageBaseCode(rawLang) {
  const clean = collapseProseWhitespace(rawLang || '').toLowerCase();
  if (!clean) return '';
  return clean.split(/[-_]/)[0];
}

export function detectDirection(text, explicitDir = '', rawLang = '') {
  const d = String(explicitDir || '').trim().toLowerCase();
  if (d === 'rtl' || d === 'ltr') return d;
  const code = languageBaseCode(rawLang);
  if (RTL_LANG_CODES.has(code)) return 'rtl';
  const s = String(text || '');
  if (!s) return 'ltr';
  let rtlCount = 0;
  let ltrCount = 0;
  for (let i = 0; i < s.length && i < 4000; i++) {
    const cp = s.charCodeAt(i);
    if (
      (cp >= 0x0590 && cp <= 0x08ff) ||
      (cp >= 0xfb50 && cp <= 0xfdff) ||
      (cp >= 0xfe70 && cp <= 0xfeff)
    ) {
      rtlCount++;
    } else if (
      (cp >= 0x0041 && cp <= 0x005a) ||
      (cp >= 0x0061 && cp <= 0x007a) ||
      (cp >= 0x00c0 && cp <= 0x024f) ||
      (cp >= 0x0370 && cp <= 0x052f)
    ) {
      ltrCount++;
    }
  }
  if (rtlCount >= 4 && rtlCount / Math.max(1, rtlCount + ltrCount) >= 0.35) {
    return 'rtl';
  }
  return 'ltr';
}

export function countTextWords(textOrArr) {
  const s = Array.isArray(textOrArr) ? textOrArr.join(' ') : String(textOrArr || '');
  if (!s.trim()) return 0;
  const cjk = s.match(/[\u3040-\u30ff\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff\uac00-\ud7af]/g);
  const cjkCount = cjk ? cjk.length : 0;
  const withoutCjk = cjkCount > 0
    ? s.replace(/[\u3040-\u30ff\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff\uac00-\ud7af]+/g, ' ')
    : s;
  const latinWords = wordCount(withoutCjk);
  return latinWords + Math.ceil(cjkCount / 2);
}

const MARC_DATE_PART_RE = /^(?:\(?\d{3,4}\??\s*[-–—]\s*\d{0,4}\??\)?\.?|(?:active|fl\.?|b\.|d\.|born|died|ca?\.|approximately|circa)\s+(?:\d{1,4}(?:st|nd|rd|th)?\s+century|\d{3,4}(?:\??\s*[-–—]\s*\d{0,4}\??)?|approximately\s+\d{3,4}).*)$/i;
const MARC_LOWER_TITLE_RE = /^(?:graf|freiherr|fürst|baron|comte|duc|marquis|kniaz|knyaz|conte|conde)$/;
const MEDIEVAL_EPITHET_RE = /^(?:of|de|von|da|di|del|della|van|af)\s+/i;

export function parseAuthor(rawCreator, explicitSort = '') {
  const rawClean = collapseProseWhitespace(rawCreator || '');
  if (!rawClean) return { author: 'Unknown', authorSort: 'Unknown' };
  const sortOverride = collapseProseWhitespace(explicitSort || '');

  // Project Gutenberg's ebookmaker reverses comma-separated MARC `file-as` headings into `<dc:creator>`
  // (e.g. "Tolstoy, Leo, graf" -> "graf Leo Tolstoy"; "Gautier, of Metz, active 1245" -> "active 1245 of Metz Gautier").
  // When `rawCreator` is the exact reverse of a multi-part `file-as` containing a MARC date or lowercase
  // nobiliary qualifier, reconstruct from `file-as` instead.
  let clean = rawClean;
  if (sortOverride && sortOverride.includes(',')) {
    const sortParts = sortOverride.split(/\s*,\s*/).filter(Boolean);
    if (
      sortParts.length >= 3 &&
      sortParts.slice().reverse().join(' ').toLowerCase() === rawClean.toLowerCase() &&
      sortParts.some((p) => MARC_DATE_PART_RE.test(p) || MARC_LOWER_TITLE_RE.test(p))
    ) {
      clean = sortOverride;
    }
  }

  clean = clean
    .replace(/,?\s*\(?\b\d{3,4}\??\s*[-–—]\s*\d{0,4}\??\)?\s*\.?$/g, '')
    .replace(/,?\s*\b(?:active|fl\.?|b\.|d\.|born|died|ca?\.|approximately|circa)\s+(?:\d{1,4}(?:st|nd|rd|th)?\s+century|\d{3,4}(?:\??\s*[-–—]\s*\d{0,4}\??)?|approximately\s+\d{3,4}).*$/i, '')
    .replace(/^(?:active|fl\.?)\s+(?:\d{1,4}(?:st|nd|rd|th)?\s+century|\d{3,4}(?:\s*[-–—]\s*\d{0,4})?)\s+/i, '')
    .replace(/,\s*$/, '')
    .trim();

  if (clean.includes(',')) {
    const parts = clean.split(/\s*,\s*/).filter(Boolean);
    while (parts.length > 1 && (MARC_DATE_PART_RE.test(parts[parts.length - 1]) || MARC_LOWER_TITLE_RE.test(parts[parts.length - 1]))) {
      parts.pop();
    }
    if (parts.length === 1) {
      clean = parts[0];
    } else if (parts.length >= 2) {
      const last = parts[0];
      const rest = parts.slice(1).join(', ');
      if (MEDIEVAL_EPITHET_RE.test(rest)) {
        return {
          author: `${last} ${rest}`.replace(/\s+/g, ' ').trim(),
          authorSort: `${last}, ${rest}`,
        };
      }
      if (rest && !/^(Jr\.?|Sr\.?|II|III|IV|Esq\.?)$/i.test(rest)) {
        const cleanSort = sortOverride && !sortOverride.split(/\s*,\s*/).some((p) => MARC_DATE_PART_RE.test(p) || MARC_LOWER_TITLE_RE.test(p))
          ? sortOverride
          : `${last}, ${rest}`;
        return {
          author: `${rest} ${last}`.replace(/\s+/g, ' ').trim(),
          authorSort: cleanSort,
        };
      }
    }
  }

  const parts = clean.split(/\s+/);
  if (parts.length >= 2) {
    const last = parts[parts.length - 1];
    const first = parts.slice(0, -1).join(' ');
    return { author: clean, authorSort: sortOverride || `${last}, ${first}` };
  }
  return { author: clean, authorSort: sortOverride || clean };
}

export function parseShortTitle(fullTitle) {
  const clean = collapseProseWhitespace(fullTitle || '');
  if (!clean) return 'Untitled';
  let short = clean;
  const slashIdx = short.indexOf(' / ');
  if (slashIdx > 3) short = short.slice(0, slashIdx);
  const idx = short.search(/[;:]/);
  if (idx > 2) short = short.slice(0, idx);
  const orIdx = short.search(/,\s+or\b/i);
  if (orIdx > 3) short = short.slice(0, orIdx);
  short = short.replace(/[\s,;:–—-]+$/, '').trim();
  return short || clean;
}

export function inferKind(title, subjects, texts) {
  const hay = [title, ...(subjects || [])].join(' ').toLowerCase();
  const verseCount = (texts || []).filter((t) => t.form === 'verse').length;
  if (texts && texts.length > 0 && verseCount / texts.length >= 0.5) return 'poetry';
  if (/\b(poetry|poems|verse|epic poetry|divine comedy|inferno|leaves of grass|sonnets)\b/.test(hay)) {
    return 'poetry';
  }
  if (/\b(drama|plays?|traged(?:y|ies)|comed(?:y|ies)|shakespeare)\b/.test(hay)) {
    return 'drama';
  }
  if (/\b(essays?|addresses|lectures|urn-burial|hydriotaphia)\b/.test(hay)) {
    return 'essays';
  }
  if (/\b(philosophy|dialogues?|phaedrus|confessions|theology|metaphysics|ethics)\b/.test(hay)) {
    return 'philosophy';
  }
  if (/\b(natural history|evolution|origin of species|biology|botany|zoology|natural selection|walden|nature)\b/.test(hay)) {
    return 'natural history';
  }
  if (/\b(article|journal|paper|proceedings|thesis|dissertation|report)\b/.test(hay)) {
    return 'article';
  }
  return 'novel';
}

export function deterministicShelfStyle(id, title, pages, coverColor = null) {
  const hash = crypto.createHash('sha256').update(`${title || id}`).digest();
  const spineColor = coverColor || BOOKCLOTH_PALETTE[hash[0] % BOOKCLOTH_PALETTE.length];
  const heightMm = 190 + (hash[1] % 51); // 190..240
  const spineMm = Math.max(8, Math.min(68, Math.round(pages * 0.055 + 4)));
  return { spineColor, heightMm, spineMm };
}

export function computeSourceHash(buffer) {
  return crypto.createHash('sha256').update(buffer).digest('hex');
}

export function computeFingerprint(title, author) {
  const norm = (s) =>
    String(s || '')
      .normalize('NFKD')
      .replace(/[\u0300-\u036f]/g, '')
      .toLowerCase()
      .replace(/[^\p{L}\p{N}]+/gu, ' ')
      .trim();
  return `${norm(title)}::${norm(author)}`;
}

export function makeWorkSlug(shortTitle, fullTitle, filename, sourceHash = '') {
  const fromTitle = slugify(shortTitle || fullTitle || '', '');
  if (fromTitle) return fromTitle;
  const baseName = filename ? path.basename(filename, path.extname(filename)) : '';
  const fromFile = slugify(baseName, '');
  if (fromFile && fromFile !== 'book') return fromFile;
  const hashSource = sourceHash || crypto.createHash('sha256').update(`${shortTitle}:${fullTitle}:${filename}`).digest('hex');
  return `book-${hashSource.slice(0, 8)}`;
}

async function hashSourceFileInDir(dirPath) {
  let entries;
  try {
    entries = await fs.readdir(dirPath, { withFileTypes: true });
  } catch {
    return null;
  }
  const src = entries.find((e) => e.isFile() && /^source(\.[^.]+)?$/i.test(e.name));
  if (!src) return null;
  try {
    const buf = await fs.readFile(safeResolve(dirPath, src.name));
    return crypto.createHash('sha256').update(buf).digest('hex');
  } catch {
    return null;
  }
}

async function readBookSourceHash(bookDir, meta = null) {
  if (meta && typeof meta.sourceHash === 'string' && meta.sourceHash.trim()) {
    return meta.sourceHash.trim().toLowerCase();
  }
  return hashSourceFileInDir(bookDir);
}

async function pathExistsQuiet(targetPath) {
  try {
    await fs.access(targetPath);
    return true;
  } catch {
    return false;
  }
}

async function scanTrashedOriginalIds(archiveDir) {
  // Map<originalId, Set<sourceHash | null>>
  const map = new Map();
  const trashBooksDir = safeResolve(archiveDir, 'trash', 'books');
  let entries;
  try {
    entries = await fs.readdir(trashBooksDir, { withFileTypes: true });
  } catch {
    return map;
  }
  for (const entry of entries) {
    if (!entry.isDirectory()) continue;
    const trashDir = safeResolve(trashBooksDir, entry.name);
    let trashMeta = null;
    try {
      trashMeta = await readJsonIfExists(safeResolve(trashDir, 'trash-meta.json'), null);
    } catch {
      trashMeta = null;
    }
    let meta = null;
    try {
      meta = await readJsonIfExists(safeResolve(trashDir, 'meta.json'), null);
    } catch {
      meta = null;
    }
    const origId =
      (trashMeta && typeof trashMeta.originalId === 'string' && trashMeta.originalId) ||
      (meta && typeof meta.id === 'string' && meta.id) ||
      null;
    if (!origId) continue;
    let hash =
      (trashMeta && typeof trashMeta.sourceHash === 'string' && trashMeta.sourceHash.trim().toLowerCase()) ||
      (await readBookSourceHash(trashDir, meta));
    if (!map.has(origId)) map.set(origId, new Set());
    map.get(origId).add(hash || null);
  }
  return map;
}

/**
 * Pick a safe work id/slug that:
 * - reuses an existing book's id when the exact same file (`sourceHash`) is re-imported (unless `forceNewId`),
 * - never overwrites a different existing book sharing the same short title,
 * - never takes the id of a trashed different book (so Restore keeps its id and notes),
 * - never claims an orphaned `notes/<id>.jsonl` file belonging to another book.
 */
export async function resolveAvailableWorkId(archiveDir, baseSlug, sourceHash, options = {}) {
  const cleanHash = typeof sourceHash === 'string' && sourceHash.trim() ? sourceHash.trim().toLowerCase() : null;
  if (options.workIdOverride || options.replaceWorkId) {
    const id = String(options.workIdOverride || options.replaceWorkId);
    const slug = options.workSlugOverride || id.replace(/^w-/, '');
    return { workId: id, workSlug: slug };
  }

  const booksDir = safeResolve(archiveDir, 'books');

  // 1. If exact same source file is already in books/, reuse its workId (unless forceNewId is requested). Whoever has
  // just asked an index of all books says so (`sourceIsNew`): each is read here, and that for every book that is added.
  if (cleanHash && !options.forceNewId && !options.sourceIsNew) {
    let entries = [];
    try {
      entries = (await fs.readdir(booksDir, { withFileTypes: true }))
        .filter((d) => d.isDirectory())
        .sort((a, b) => a.name.localeCompare(b.name, 'en'));
    } catch {
      entries = [];
    }
    for (const entry of entries) {
      const bookDir = safeResolve(booksDir, entry.name);
      let meta = null;
      try {
        meta = await readJsonIfExists(safeResolve(bookDir, 'meta.json'), null);
      } catch {
        meta = null;
      }
      const existingHash = await readBookSourceHash(bookDir, meta);
      if (existingHash && existingHash === cleanHash) {
        const workId = (meta && typeof meta.id === 'string' && meta.id) || entry.name;
        return { workId, workSlug: workId.replace(/^w-/, '') };
      }
    }
  }

  // 2. Scan trash/books so we never steal a trashed book's originalId (unless exact same file is re-imported).
  const trashedIds = await scanTrashedOriginalIds(archiveDir);

  let candidateSlug = baseSlug;
  let candidateId = `w-${candidateSlug}`;
  let suffix = 2;

  while (true) {
    const candidateBookDir = safeResolve(booksDir, candidateId);
    const bookExists = await pathExistsQuiet(candidateBookDir);
    if (bookExists) {
      candidateSlug = `${baseSlug}-${suffix}`;
      candidateId = `w-${candidateSlug}`;
      suffix += 1;
      continue;
    }

    const trashedHashes = trashedIds.get(candidateId);
    const matchesTrashedSameFile =
      Boolean(cleanHash && !options.forceNewId && trashedHashes && trashedHashes.has(cleanHash));

    if (trashedHashes && !matchesTrashedSameFile) {
      candidateSlug = `${baseSlug}-${suffix}`;
      candidateId = `w-${candidateSlug}`;
      suffix += 1;
      continue;
    }

    // Never claim an existing notes/<candidateId>.jsonl unless we matched the exact same trashed file.
    if (!matchesTrashedSameFile) {
      const notesPath = safeResolve(archiveDir, 'notes', `${candidateId}.jsonl`);
      if (await pathExistsQuiet(notesPath)) {
        candidateSlug = `${baseSlug}-${suffix}`;
        candidateId = `w-${candidateSlug}`;
        suffix += 1;
        continue;
      }
    }

    return { workId: candidateId, workSlug: candidateSlug };
  }
}

const PRESERVED_USER_SCALAR_FIELDS = [
  'title',
  'titleEdited',
  'short',
  'shortEdited',
  'subtitle',
  'author',
  'authorSort',
  'translator',
  'translationYear',
  'year',
  'yearLabel',
  'language',
  'originalLanguage',
  'kind',
  'edition',
  'note',
  'status',
  'progress',
  'timesRead',
  'lastOpened',
  'acquired',
  'addedAt',
  'spineColor',
  'spineColorEdited',
  'chosenSpineColor',
  'coverSpineColor',
  'binding',
  'coverCustom',
  'format',
  'rights',
  'quotable',
  'series',
  'seriesIndex',
  'publisher',
  'isbn',
  'calibreId',
  'calibreKey',
];

const PRESERVED_USER_LIST_FIELDS = ['subjects', 'tags', 'collections', 'motifs', 'calibreTags'];

export function mergePreservedUserMeta(existingMeta, freshMeta) {
  if (!existingMeta || typeof existingMeta !== 'object' || Array.isArray(existingMeta)) {
    return freshMeta;
  }
  const merged = { ...freshMeta };
  const hasOwn = (obj, k) => Object.prototype.hasOwnProperty.call(obj, k) && obj[k] !== undefined;

  for (const field of PRESERVED_USER_SCALAR_FIELDS) {
    if (hasOwn(existingMeta, field)) {
      merged[field] = existingMeta[field];
    }
  }

  for (const field of PRESERVED_USER_LIST_FIELDS) {
    if (Array.isArray(existingMeta[field])) {
      if (field === 'collections' && Array.isArray(freshMeta[field]) && freshMeta[field].length > 0) {
        merged[field] = [...new Set([...existingMeta[field], ...freshMeta[field]])];
      } else {
        merged[field] = [...existingMeta[field]];
      }
    }
  }

  if (!merged.description && typeof existingMeta.description === 'string' && existingMeta.description.trim()) {
    merged.description = existingMeta.description;
  }
  if (!hasOwn(existingMeta, 'addedAt')) delete merged.addedAt; // it came before moments were kept, and has only its day
  merged.fingerprint = computeFingerprint(merged.title, merged.author);
  return merged;
}

// ---------- Image Validation, Dimensions & Dominant Cover Colour (zero dependencies) ----------

const SVG_ALLOWED_TAGS = new Set([
  'svg', 'g', 'defs', 'title', 'desc', 'symbol', 'use', 'clippath', 'mask', 'pattern',
  'path', 'rect', 'circle', 'ellipse', 'line', 'polyline', 'polygon',
  'text', 'tspan', 'textpath',
  'lineargradient', 'radialgradient', 'stop',
  'filter', 'fegaussianblur', 'feoffset', 'feblend', 'femerge', 'femergenode', 'fecolormatrix',
  'image',
]);

const SVG_ALLOWED_ATTRS = new Set([
  'xmlns', 'xmlns:xlink', 'version', 'viewbox', 'preserveaspectratio',
  'id', 'class', 'x', 'y', 'x1', 'y1', 'x2', 'y2', 'cx', 'cy', 'r', 'rx', 'ry',
  'dx', 'dy', 'width', 'height', 'd', 'points', 'transform', 'fill', 'fill-opacity',
  'fill-rule', 'stroke', 'stroke-width', 'stroke-opacity', 'stroke-linecap',
  'stroke-linejoin', 'stroke-dasharray', 'stroke-dashoffset', 'stroke-miterlimit',
  'opacity', 'color', 'stop-color', 'stop-opacity', 'offset', 'gradientunits',
  'gradienttransform', 'spreadmethod', 'patternunits', 'clip-path', 'clip-rule',
  'mask', 'filter', 'font-family', 'font-size', 'font-weight', 'font-style',
  'text-anchor', 'dominant-baseline', 'letter-spacing', 'word-spacing',
  'aria-label', 'aria-hidden', 'role', 'href', 'xlink:href', 'style',
  'stddeviation', 'in', 'in2', 'mode', 'result', 'type', 'values',
]);

function escapeXmlAttr(str) {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function escapeXmlText(str) {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function isSafeSvgHref(rawVal, lowerTag = '') {
  // Decode numeric/named entities & strip control chars/whitespace before checking scheme
  const decoded = String(rawVal || '')
    .replace(/&#x([0-9a-f]+);?/gi, (_, h) => String.fromCodePoint(parseInt(h, 16) || 0))
    .replace(/&#(\d+);?/g, (_, d) => String.fromCodePoint(parseInt(d, 10) || 0))
    .replace(/[\u0000-\u0020]+/g, '')
    .trim();
  if (!decoded) return false;
  // Allow only internal fragment references (#id) or (for non-<use> elements) safe raster data URIs
  if (decoded.startsWith('#')) return /^#[a-zA-Z0-9_.:-]+$/.test(decoded);
  if (lowerTag === 'use') return false;
  if (/^data:image\/(?:png|jpeg|jpg|gif|webp);base64,[a-zA-Z0-9+/=]+$/i.test(decoded)) return true;
  return false;
}

function isSafeSvgStyle(rawVal) {
  const decoded = String(rawVal || '')
    .replace(/&#x([0-9a-f]+);?/gi, (_, h) => String.fromCodePoint(parseInt(h, 16) || 0))
    .replace(/&#(\d+);?/g, (_, d) => String.fromCodePoint(parseInt(d, 10) || 0))
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/\\+/g, '');
  if (/(?:javascript|vbscript|expression|@import|behavior|binding|-moz-binding|data:text\/html)/i.test(decoded)) {
    return false;
  }
  // Allow url(#id) only, never external/script url(...)
  const urls = decoded.match(/url\s*\(([^)]*)\)/gi) || [];
  for (const u of urls) {
    const inner = u.replace(/^url\s*\(/i, '').replace(/\)$/, '').trim().replace(/^['"]|['"]$/g, '');
    if (!inner.startsWith('#')) return false;
  }
  return true;
}

// Strict DOM allowlist SVG sanitizer: strips namespace-prefixed scripts (<svg:script>),
// event handlers (<svg/onload=...>), unquoted or entity-encoded javascript: URIs, and foreignObject.
export function sanitizeSvg(svgInput) {
  const svgText =
    Buffer.isBuffer(svgInput) || svgInput instanceof Uint8Array
      ? decodeXmlBuffer(svgInput)
      : String(svgInput || '');
  const doc = parseDocument(svgText, { xmlMode: true, decodeEntities: true });
  assertSafeDomDepth(doc, IMPORT_LIMITS.maxDomDepth, 'SVG');

  function serialize(node) {
    if (!node) return '';
    if (node.type === 'text') return escapeXmlText(node.data || '');
    if (node.type === 'root') return (node.children || []).map(serialize).join('');
    if (node.type !== 'tag') return '';

    const rawName = String(node.name || '');
    // Strip any XML namespace prefix (e.g. svg:script -> script) before checking allowlist
    const localName = rawName.includes(':') ? rawName.split(':').pop() : rawName;
    const lowerName = localName.toLowerCase();
    if (!SVG_ALLOWED_TAGS.has(lowerName)) return '';

    const attrs = [];
    for (const [rawK, rawV] of Object.entries(node.attribs || {})) {
      const k = String(rawK || '').trim();
      const kl = k.toLowerCase();
      if (!kl || kl.startsWith('on')) continue;
      if (!SVG_ALLOWED_ATTRS.has(kl)) continue;
      if (kl === 'href' || kl === 'xlink:href') {
        if (!isSafeSvgHref(rawV, lowerName)) continue;
      } else if (kl === 'style') {
        if (!isSafeSvgStyle(rawV)) continue;
      }
      attrs.push(`${k}="${escapeXmlAttr(rawV)}"`);
    }

    const attrStr = attrs.length ? ' ' + attrs.join(' ') : '';
    const inner = (node.children || []).map(serialize).join('');
    if (!inner) return `<${localName}${attrStr}/>`;
    return `<${localName}${attrStr}>${inner}</${localName}>`;
  }

  return serialize(doc).trim();
}

export function readImageDimensions(buffer, ext) {
  if (!Buffer.isBuffer(buffer) || buffer.length < 12) return { width: null, height: null };
  try {
    if (ext === '.png' && buffer.length >= 24) {
      const width = buffer.readUInt32BE(16);
      const height = buffer.readUInt32BE(20);
      if (width > 0 && height > 0) return { width, height };
    }
    if (ext === '.gif' && buffer.length >= 10) {
      const width = buffer.readUInt16LE(6);
      const height = buffer.readUInt16LE(8);
      if (width > 0 && height > 0) return { width, height };
    }
    if (ext === '.jpg' || ext === '.jpeg') {
      let off = 2;
      while (off + 8 < buffer.length) {
        if (buffer[off] !== 0xff) { off++; continue; }
        while (off < buffer.length && buffer[off] === 0xff) off++;
        if (off >= buffer.length) break;
        const marker = buffer[off++];
        if (marker === 0xd8 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) continue;
        if (marker === 0xd9 || marker === 0xda) break;
        if (off + 2 > buffer.length) break;
        const len = buffer.readUInt16BE(off);
        if (len < 2 || off + len > buffer.length) break;
        // SOF0..SOF3, SOF5..SOF7, SOF9..SOF11, SOF13..SOF15
        if (
          (marker >= 0xc0 && marker <= 0xc3) ||
          (marker >= 0xc5 && marker <= 0xc7) ||
          (marker >= 0xc9 && marker <= 0xcb) ||
          (marker >= 0xcd && marker <= 0xcf)
        ) {
          if (off + 7 <= buffer.length) {
            const height = buffer.readUInt16BE(off + 3);
            const width = buffer.readUInt16BE(off + 5);
            if (width > 0 && height > 0) return { width, height };
          }
          break;
        }
        off += len;
      }
    }
    if (ext === '.webp' && buffer.length >= 30) {
      const chunk = buffer.subarray(12, 16).toString('ascii');
      if (chunk === 'VP8 ' && buffer.length >= 30) {
        const width = buffer.readUInt16LE(26) & 0x3fff;
        const height = buffer.readUInt16LE(28) & 0x3fff;
        if (width > 0 && height > 0) return { width, height };
      } else if (chunk === 'VP8L' && buffer.length >= 25) {
        const bits = buffer.readUInt32LE(21);
        const width = (bits & 0x3fff) + 1;
        const height = ((bits >> 14) & 0x3fff) + 1;
        if (width > 0 && height > 0) return { width, height };
      } else if (chunk === 'VP8X' && buffer.length >= 30) {
        const width = (buffer[24] | (buffer[25] << 8) | (buffer[26] << 16)) + 1;
        const height = (buffer[27] | (buffer[28] << 8) | (buffer[29] << 16)) + 1;
        if (width > 0 && height > 0) return { width, height };
      }
    }
    if (ext === '.svg') {
      const head = buffer.subarray(0, Math.min(buffer.length, 2048)).toString('utf8');
      const vb = head.match(/viewBox\s*=\s*["']\s*[\d.-]+\s+[\d.-]+\s+([\d.]+)\s+([\d.]+)\s*["']/i);
      if (vb) {
        const width = Math.round(parseFloat(vb[1]));
        const height = Math.round(parseFloat(vb[2]));
        if (width > 0 && height > 0) return { width, height };
      }
      const wm = head.match(/\bwidth\s*=\s*["']\s*([\d.]+)(?:px)?\s*["']/i);
      const hm = head.match(/\bheight\s*=\s*["']\s*([\d.]+)(?:px)?\s*["']/i);
      if (wm && hm) {
        const width = Math.round(parseFloat(wm[1]));
        const height = Math.round(parseFloat(hm[1]));
        if (width > 0 && height > 0) return { width, height };
      }
    }
  } catch {
    // ignore malformed headers
  }
  return { width: null, height: null };
}

function rgbToHex(r, g, b) {
  const clamp = (v) => Math.max(0, Math.min(255, Math.round(v)));
  return '#' + [clamp(r), clamp(g), clamp(b)].map((v) => v.toString(16).padStart(2, '0')).join('');
}

// Ensure a spine colour is readable on a shelf (never near-white, never pure black).
function clampSpineColor(r, g, b) {
  // Relative luminance (0..1)
  let nr = r / 255;
  let ng = g / 255;
  let nb = b / 255;
  const max = Math.max(nr, ng, nb);
  const min = Math.min(nr, ng, nb);
  let l = (max + min) / 2;
  const d = max - min;
  let s = d === 0 ? 0 : d / (1 - Math.abs(2 * l - 1));
  let h = 0;
  if (d !== 0) {
    if (max === nr) h = ((ng - nb) / d + (ng < nb ? 6 : 0)) / 6;
    else if (max === ng) h = ((nb - nr) / d + 2) / 6;
    else h = ((nr - ng) / d + 4) / 6;
  }

  // Keep bookcloth richness: luminance between 0.18 and 0.46 (never near-white!), gentle saturation cap
  if (l > 0.46) l = 0.44;
  if (l < 0.16) l = 0.20;
  if (s > 0.58) s = 0.54;

  // HSL -> RGB
  if (s === 0) {
    const v = Math.round(l * 255);
    return rgbToHex(v, v, v);
  }
  const q = l < 0.5 ? l * (1 + s) : l + s - l * s;
  const p = 2 * l - q;
  const hue2rgb = (t) => {
    let tt = t;
    if (tt < 0) tt += 1;
    if (tt > 1) tt -= 1;
    if (tt < 1 / 6) return p + (q - p) * 6 * tt;
    if (tt < 1 / 2) return q;
    if (tt < 2 / 3) return p + (q - p) * (2 / 3 - tt) * 6;
    return p;
  };
  return rgbToHex(hue2rgb(h + 1 / 3) * 255, hue2rgb(h) * 255, hue2rgb(h - 1 / 3) * 255);
}

// Quantized histogram winner (preferring non-white, non-black saturated bins).
function pickDominantFromSamples(rgbList) {
  if (!rgbList || !rgbList.length) return null;
  const bins = new Map();
  let sumR = 0, sumG = 0, sumB = 0, count = 0;

  for (let i = 0; i < rgbList.length; i += 3) {
    const r = rgbList[i], g = rgbList[i + 1], b = rgbList[i + 2];
    const max = Math.max(r, g, b);
    const min = Math.min(r, g, b);
    const lum = (max + min) / 510; // 0..1
    const sat = max === 0 ? 0 : (max - min) / max;
    // Skip near-white background margins (paper/white borders) and pitch-black text
    if (lum > 0.86 || lum < 0.05) continue;
    sumR += r; sumG += g; sumB += b; count++;
    const key = ((r >> 4) << 8) | ((g >> 4) << 4) | (b >> 4);
    const weight = 1 + sat * 2.5;
    const prev = bins.get(key);
    if (prev) {
      prev.w += weight;
      prev.r += r;
      prev.g += g;
      prev.b += b;
      prev.n += 1;
    } else {
      bins.set(key, { w: weight, r, g, b, n: 1 });
    }
  }

  let best = null;
  for (const bin of bins.values()) {
    if (!best || bin.w > best.w) best = bin;
  }
  if (best && best.n > 0) {
    const r = best.r / best.n;
    const g = best.g / best.n;
    const b = best.b / best.n;
    const max = Math.max(r, g, b);
    const min = Math.min(r, g, b);
    const sat = max === 0 ? 0 : (max - min) / max;
    // If cover is purely monochrome/greyscale, let the rich bookcloth palette colour the spine.
    if (sat < 0.1) return null;
    return clampSpineColor(r, g, b);
  }
  if (count > 0) {
    const r = sumR / count;
    const g = sumG / count;
    const b = sumB / count;
    const max = Math.max(r, g, b);
    const min = Math.min(r, g, b);
    const sat = max === 0 ? 0 : (max - min) / max;
    if (sat < 0.1) return null;
    return clampSpineColor(r, g, b);
  }
  return null;
}

function samplePngColors(buffer) {
  if (buffer.length < 33) return null;
  const width = buffer.readUInt32BE(16);
  const height = buffer.readUInt32BE(20);
  const bitDepth = buffer[24];
  const colorType = buffer[25];
  const interlace = buffer[28];
  if (bitDepth !== 8 || interlace !== 0 || width > 8000 || height > 8000) return null;

  let palette = null;
  const idatChunks = [];
  let off = 8;
  while (off + 8 <= buffer.length) {
    const len = buffer.readUInt32BE(off);
    const type = buffer.subarray(off + 4, off + 8).toString('ascii');
    const dataStart = off + 8;
    const dataEnd = dataStart + len;
    if (dataEnd > buffer.length) break;
    if (type === 'PLTE') palette = buffer.subarray(dataStart, dataEnd);
    else if (type === 'IDAT') idatChunks.push(buffer.subarray(dataStart, dataEnd));
    else if (type === 'IEND') break;
    off = dataEnd + 4;
  }
  if (!idatChunks.length) return null;
  const raw = zlib.inflateSync(Buffer.concat(idatChunks));
  const bpp = colorType === 2 ? 3 : colorType === 6 ? 4 : colorType === 3 ? 1 : colorType === 0 ? 1 : 0;
  if (!bpp) return null;
  const stride = width * bpp;
  if (raw.length < height * (stride + 1)) return null;

  const samples = [];
  const stepY = Math.max(1, Math.floor(height / 32));
  const stepX = Math.max(1, Math.floor(width / 32));
  let prevRow = new Uint8Array(stride);
  let curRow = new Uint8Array(stride);

  for (let y = 0; y < height; y++) {
    const rowOff = y * (stride + 1);
    const filter = raw[rowOff];
    for (let x = 0; x < stride; x++) {
      const byte = raw[rowOff + 1 + x];
      const a = x >= bpp ? curRow[x - bpp] : 0;
      const b = prevRow[x];
      const c = x >= bpp ? prevRow[x - bpp] : 0;
      let val = byte;
      if (filter === 1) val = (byte + a) & 0xff;
      else if (filter === 2) val = (byte + b) & 0xff;
      else if (filter === 3) val = (byte + ((a + b) >> 1)) & 0xff;
      else if (filter === 4) {
        const p = a + b - c;
        const pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c);
        val = (byte + (pa <= pb && pa <= pc ? a : pb <= pc ? b : c)) & 0xff;
      }
      curRow[x] = val;
    }
    if (y % stepY === 0) {
      for (let px = 0; px < width; px += stepX) {
        const i = px * bpp;
        if (colorType === 2 || colorType === 6) {
          if (colorType === 6 && curRow[i + 3] < 128) continue;
          samples.push(curRow[i], curRow[i + 1], curRow[i + 2]);
        } else if (colorType === 3 && palette) {
          const idx = curRow[i] * 3;
          if (idx + 2 < palette.length) samples.push(palette[idx], palette[idx + 1], palette[idx + 2]);
        } else if (colorType === 0) {
          samples.push(curRow[i], curRow[i], curRow[i]);
        }
      }
    }
    const tmp = prevRow; prevRow = curRow; curRow = tmp;
  }
  return pickDominantFromSamples(samples);
}

function sampleGifColors(buffer) {
  if (buffer.length < 13) return null;
  const packed = buffer[10];
  if (!(packed & 0x80)) return null;
  const tableSize = 3 * (1 << ((packed & 0x07) + 1));
  if (13 + tableSize > buffer.length) return null;
  const samples = [];
  for (let i = 13; i < 13 + tableSize; i += 3) {
    samples.push(buffer[i], buffer[i + 1], buffer[i + 2]);
  }
  return pickDominantFromSamples(samples);
}

function sampleSvgColors(buffer) {
  const txt = buffer.subarray(0, Math.min(buffer.length, 32768)).toString('utf8');
  const hexes = txt.match(/#([0-9a-fA-F]{6})\b/g) || [];
  const samples = [];
  for (const h of hexes) {
    samples.push(parseInt(h.slice(1, 3), 16), parseInt(h.slice(3, 5), 16), parseInt(h.slice(5, 7), 16));
  }
  return pickDominantFromSamples(samples);
}

// Fast baseline JPEG DC-coefficient sampler: reads 8x8 MCU DC values (block average YCbCr) directly!
function sampleJpegColors(buffer) {
  if (buffer.length < 64) return null;
  const quantTables = new Map();
  const huffTables = { dc: new Map(), ac: new Map() };
  let sof = null;
  let scanComps = null;
  let scanStart = -1;
  let restartInterval = 0;

  let off = 2;
  while (off + 4 < buffer.length) {
    if (buffer[off] !== 0xff) { off++; continue; }
    while (off < buffer.length && buffer[off] === 0xff) off++;
    if (off >= buffer.length) break;
    const marker = buffer[off++];
    if (marker === 0xd8 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) continue;
    if (marker === 0xd9) break;
    if (off + 2 > buffer.length) break;
    const len = buffer.readUInt16BE(off);
    if (len < 2 || off + len > buffer.length) break;
    const segEnd = off + len;

    if (marker === 0xdb) { // DQT
      let p = off + 2;
      while (p < segEnd) {
        const pqTq = buffer[p++];
        const prec = pqTq >> 4;
        const tq = pqTq & 0x0f;
        const dcQuant = prec === 0 ? buffer[p] : buffer.readUInt16BE(p);
        quantTables.set(tq, dcQuant);
        p += prec === 0 ? 64 : 128;
      }
    } else if (marker === 0xc4) { // DHT
      let p = off + 2;
      while (p < segEnd) {
        const tcTh = buffer[p++];
        const tc = tcTh >> 4;
        const th = tcTh & 0x0f;
        const counts = buffer.subarray(p, p + 16);
        p += 16;
        const syms = [];
        let total = 0;
        for (let i = 0; i < 16; i++) total += counts[i];
        const table = new Map();
        let code = 0;
        for (let bits = 1; bits <= 16; bits++) {
          for (let j = 0; j < counts[bits - 1]; j++) {
            const sym = buffer[p++];
            syms.push(sym);
            table.set((bits << 16) | code, sym);
            code++;
          }
          code <<= 1;
        }
        (tc === 0 ? huffTables.dc : huffTables.ac).set(th, table);
      }
    } else if (marker === 0xdd) { // DRI
      if (off + 4 <= segEnd) restartInterval = buffer.readUInt16BE(off + 2);
    } else if (marker === 0xc0) { // Baseline SOF0 only
      const height = buffer.readUInt16BE(off + 3);
      const width = buffer.readUInt16BE(off + 5);
      const nComp = buffer[off + 7];
      const comps = [];
      let maxH = 1, maxV = 1;
      for (let i = 0; i < nComp; i++) {
        const id = buffer[off + 8 + i * 3];
        const hv = buffer[off + 9 + i * 3];
        const h = hv >> 4, v = hv & 0x0f;
        const qt = buffer[off + 10 + i * 3];
        if (h > maxH) maxH = h;
        if (v > maxV) maxV = v;
        comps.push({ id, h, v, qt });
      }
      sof = { width, height, comps, maxH, maxV };
    } else if (marker === 0xda) { // SOS
      const ns = buffer[off + 2];
      scanComps = [];
      for (let i = 0; i < ns; i++) {
        const id = buffer[off + 3 + i * 2];
        const tdTa = buffer[off + 4 + i * 2];
        scanComps.push({ id, dcTable: tdTa >> 4, acTable: tdTa & 0x0f });
      }
      scanStart = segEnd;
      break;
    }
    off = segEnd;
  }

  if (!sof || !scanComps || scanStart < 0 || sof.comps.length !== 3 || scanComps.length !== 3) {
    return null;
  }

  // Bit reader with JPEG 0xFF00 byte-unstuffing
  let pos = scanStart;
  let bitBuf = 0;
  let bitCount = 0;
  let eof = false;

  const nextBit = () => {
    if (bitCount === 0) {
      if (pos >= buffer.length) { eof = true; return 0; }
      let b = buffer[pos++];
      if (b === 0xff) {
        if (pos >= buffer.length) { eof = true; return 0; }
        const next = buffer[pos++];
        if (next === 0x00) {
          // stuffed 0xFF data byte
        } else if (next >= 0xd0 && next <= 0xd7) {
          // RST marker — caller resets predictors
          return nextBit();
        } else {
          eof = true;
          return 0;
        }
      }
      bitBuf = b;
      bitCount = 8;
    }
    bitCount--;
    return (bitBuf >> bitCount) & 1;
  };

  const readBits = (n) => {
    let val = 0;
    for (let i = 0; i < n; i++) val = (val << 1) | nextBit();
    return val;
  };

  const decodeSigned = (len) => {
    if (len === 0) return 0;
    const v = readBits(len);
    const half = 1 << (len - 1);
    return v < half ? v - (1 << len) + 1 : v;
  };

  const decodeHuff = (table) => {
    let code = 0;
    for (let bits = 1; bits <= 16; bits++) {
      code = (code << 1) | nextBit();
      if (eof) return -1;
      const sym = table.get((bits << 16) | code);
      if (sym !== undefined) return sym;
    }
    return -1;
  };

  const compMeta = scanComps.map((sc) => {
    const c = sof.comps.find((x) => x.id === sc.id) || sof.comps[0];
    return {
      h: c.h,
      v: c.v,
      dcQuant: quantTables.get(c.qt) || 1,
      dcTable: huffTables.dc.get(sc.dcTable),
      acTable: huffTables.ac.get(sc.acTable),
      pred: 0,
    };
  });
  if (compMeta.some((c) => !c.dcTable || !c.acTable)) return null;

  const mcuW = Math.ceil(sof.width / (sof.maxH * 8));
  const mcuH = Math.ceil(sof.height / (sof.maxV * 8));
  const totalMcus = Math.min(mcuW * mcuH, 4096); // sample up to 4096 MCUs (plenty for dominant cover colour)
  const samples = [];

  for (let mcu = 0; mcu < totalMcus && !eof; mcu++) {
    if (restartInterval > 0 && mcu > 0 && mcu % restartInterval === 0) {
      for (const cm of compMeta) cm.pred = 0;
      bitCount = 0;
    }
    const dcVals = [0, 0, 0];
    for (let ci = 0; ci < 3; ci++) {
      const cm = compMeta[ci];
      let sum = 0;
      const blocks = cm.h * cm.v;
      for (let bi = 0; bi < blocks; bi++) {
        const s = decodeHuff(cm.dcTable);
        if (s < 0 || s > 15 || eof) { eof = true; break; }
        cm.pred += decodeSigned(s);
        sum += cm.pred;
        // Skip AC coefficients
        let k = 1;
        while (k < 64 && !eof) {
          const rs = decodeHuff(cm.acTable);
          if (rs < 0) { eof = true; break; }
          if (rs === 0x00) break; // EOB
          const run = rs >> 4;
          const size = rs & 0x0f;
          if (size === 0 && run === 15) { k += 16; continue; }
          if (size > 0) readBits(size);
          k += run + 1;
        }
      }
      // DC coefficient divided by 8 + 128 gives average channel level (0..255)
      dcVals[ci] = (sum / blocks) * cm.dcQuant / 8 + 128;
    }
    if (eof) break;
    const Y = dcVals[0];
    const Cb = dcVals[1] - 128;
    const Cr = dcVals[2] - 128;
    const r = Math.max(0, Math.min(255, Y + 1.402 * Cr));
    const g = Math.max(0, Math.min(255, Y - 0.344136 * Cb - 0.714136 * Cr));
    const b = Math.max(0, Math.min(255, Y + 1.772 * Cb));
    samples.push(r, g, b);
  }
  return pickDominantFromSamples(samples);
}

const COVER_HEX_RE = /^#[0-9a-f]{6}$/i;

export function isMetaSpineChosen(meta) {
  if (!meta || typeof meta !== 'object') return false;
  const edited = Boolean(meta.spineColorEdited || meta.fieldEdits?.spineColor);
  if (!edited) return false;
  const cur = typeof meta.spineColor === 'string' && COVER_HEX_RE.test(meta.spineColor.trim())
    ? meta.spineColor.trim().toLowerCase()
    : null;
  if (!cur) return false;
  if (typeof meta.chosenSpineColor === 'string' && COVER_HEX_RE.test(meta.chosenSpineColor.trim())) {
    return meta.chosenSpineColor.trim().toLowerCase() === cur;
  }
  return true;
}

export function hashCoverBuffer(buffer) {
  if (!Buffer.isBuffer(buffer) || !buffer.length) return null;
  return crypto.createHash('sha256').update(buffer).digest('hex').slice(0, 10);
}

function pickEdgeColorFromRing(ring, nonWhite, totalSlots) {
  if (!ring.length || (totalSlots > 0 && ring.length < totalSlots * 0.35)) return null;
  const pool = nonWhite.length >= ring.length * 0.35 ? nonWhite : ring;
  if (!pool.length) return null;
  const med = (ch) => {
    const a = pool.map((p) => p[ch]).sort((x, y) => x - y);
    return Math.max(0, Math.min(255, Math.round(a[a.length >> 1])));
  };
  return `#${[med(0), med(1), med(2)].map((v) => v.toString(16).padStart(2, '0')).join('')}`;
}

function samplePngEdge(buffer) {
  if (buffer.length < 33) return { decoded: false, color: null };
  if (buffer[0] !== 0x89 || buffer[1] !== 0x50 || buffer[2] !== 0x4e || buffer[3] !== 0x47) {
    return { decoded: true, color: null };
  }
  const width = buffer.readUInt32BE(16);
  const height = buffer.readUInt32BE(20);
  const bitDepth = buffer[24];
  const colorType = buffer[25];
  const interlace = buffer[28];
  if ((bitDepth !== 8 && bitDepth !== 16) || interlace !== 0 || width < 1 || height < 1 || width > 8000 || height > 8000) {
    return { decoded: false, color: null };
  }

  let palette = null;
  let trns = null;
  const idatChunks = [];
  let off = 8;
  while (off + 8 <= buffer.length) {
    const len = buffer.readUInt32BE(off);
    const type = buffer.subarray(off + 4, off + 8).toString('ascii');
    const dataStart = off + 8;
    const dataEnd = dataStart + len;
    if (dataEnd > buffer.length) break;
    if (type === 'PLTE') palette = buffer.subarray(dataStart, dataEnd);
    else if (type === 'tRNS') trns = buffer.subarray(dataStart, dataEnd);
    else if (type === 'IDAT') idatChunks.push(buffer.subarray(dataStart, dataEnd));
    else if (type === 'IEND') break;
    off = dataEnd + 4;
  }
  if (!idatChunks.length) return { decoded: false, color: null };
  const raw = zlib.inflateSync(Buffer.concat(idatChunks));
  const chanCount = colorType === 2 ? 3 : colorType === 6 ? 4 : colorType === 3 ? 1 : colorType === 0 ? 1 : colorType === 4 ? 2 : 0;
  if (!chanCount) return { decoded: false, color: null };
  const bytesPerChan = bitDepth === 16 ? 2 : 1;
  const bpp = chanCount * bytesPerChan;
  const stride = width * bpp;
  if (raw.length < height * (stride + 1)) return { decoded: false, color: null };

  // Sample an outer ring inset ~2% (skipping 1-2px stray scanner borders) across 32x48 perimeter slots.
  const insetX = width >= 40 ? Math.max(1, Math.min(4, Math.floor(width * 0.02))) : 0;
  const insetY = height >= 40 ? Math.max(1, Math.min(4, Math.floor(height * 0.02))) : 0;
  const xMin = insetX, xMax = Math.max(xMin, width - 1 - insetX);
  const yMin = insetY, yMax = Math.max(yMin, height - 1 - insetY);
  const cols = Math.min(32, Math.max(2, xMax - xMin + 1));
  const rows = Math.min(48, Math.max(2, yMax - yMin + 1));
  const xs = Array.from({ length: cols }, (_, i) => xMin + Math.round((xMax - xMin) * i / Math.max(1, cols - 1)));
  const ys = Array.from({ length: rows }, (_, i) => yMin + Math.round((yMax - yMin) * i / Math.max(1, rows - 1)));
  const sampleYs = new Map();
  for (let ri = 0; ri < rows; ri++) {
    const y = ys[ri];
    const isEdgeRow = ri === 0 || ri === rows - 1;
    let set = sampleYs.get(y);
    if (!set) { set = new Set(); sampleYs.set(y, set); }
    if (isEdgeRow) {
      for (const x of xs) set.add(x);
    } else {
      set.add(xs[0]);
      set.add(xs[cols - 1]);
    }
  }
  const lastY = ys[rows - 1];
  const trnsGray = colorType === 0 && trns && trns.length >= 2 ? (bitDepth === 16 ? trns[0] : trns[1]) : -1;
  const trnsRgb = colorType === 2 && trns && trns.length >= 6
    ? (bitDepth === 16 ? [trns[0], trns[2], trns[4]] : [trns[1], trns[3], trns[5]])
    : null;

  const ring = [];
  const nonWhite = [];
  let totalSlots = 0;
  let prevRow = new Uint8Array(stride);
  let curRow = new Uint8Array(stride);

  for (let y = 0; y <= lastY; y++) {
    const rowOff = y * (stride + 1);
    const filter = raw[rowOff];
    for (let x = 0; x < stride; x++) {
      const byte = raw[rowOff + 1 + x];
      const a = x >= bpp ? curRow[x - bpp] : 0;
      const b = prevRow[x];
      const c = x >= bpp ? prevRow[x - bpp] : 0;
      let val = byte;
      if (filter === 1) val = (byte + a) & 0xff;
      else if (filter === 2) val = (byte + b) & 0xff;
      else if (filter === 3) val = (byte + ((a + b) >> 1)) & 0xff;
      else if (filter === 4) {
        const p = a + b - c;
        const pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c);
        val = (byte + (pa <= pb && pa <= pc ? a : pb <= pc ? b : c)) & 0xff;
      }
      curRow[x] = val;
    }
    const wantXs = sampleYs.get(y);
    if (wantXs) {
      for (const px of wantXs) {
        totalSlots++;
        const i = px * bpp;
        let r = 0, g = 0, b = 0, alpha = 255;
        if (colorType === 2 || colorType === 6) {
          r = curRow[i];
          g = curRow[i + bytesPerChan];
          b = curRow[i + 2 * bytesPerChan];
          if (colorType === 6) alpha = curRow[i + 3 * bytesPerChan];
          else if (trnsRgb && r === trnsRgb[0] && g === trnsRgb[1] && b === trnsRgb[2]) alpha = 0;
        } else if (colorType === 3 && palette) {
          const idx = curRow[i];
          if (trns && idx < trns.length) alpha = trns[idx];
          if (idx * 3 + 2 < palette.length) {
            r = palette[idx * 3];
            g = palette[idx * 3 + 1];
            b = palette[idx * 3 + 2];
          }
        } else if (colorType === 0 || colorType === 4) {
          r = g = b = curRow[i];
          if (colorType === 4) alpha = curRow[i + bytesPerChan];
          else if (trnsGray >= 0 && r === trnsGray) alpha = 0;
        }
        if (alpha < 128) continue;
        ring.push([r, g, b]);
        const l = (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255;
        if (l < 0.92) nonWhite.push([r, g, b]);
      }
    }
    const tmp = prevRow; prevRow = curRow; curRow = tmp;
  }
  return { decoded: true, color: pickEdgeColorFromRing(ring, nonWhite, totalSlots) };
}

function sampleJpegEdge(buffer) {
  if (buffer.length < 64) return { decoded: false, color: null };
  if (buffer[0] !== 0xff || buffer[1] !== 0xd8) return { decoded: true, color: null };
  const quantTables = new Map();
  const huffTables = { dc: new Map(), ac: new Map() };
  let sof = null;
  let scanComps = null;
  let scanStart = -1;
  let restartInterval = 0;

  let off = 2;
  while (off + 4 < buffer.length) {
    if (buffer[off] !== 0xff) { off++; continue; }
    while (off < buffer.length && buffer[off] === 0xff) off++;
    if (off >= buffer.length) break;
    const marker = buffer[off++];
    if (marker === 0xd8 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) continue;
    if (marker === 0xd9) break;
    if (off + 2 > buffer.length) break;
    const len = buffer.readUInt16BE(off);
    if (len < 2 || off + len > buffer.length) break;
    const segEnd = off + len;

    if (marker === 0xdb) {
      let p = off + 2;
      while (p < segEnd) {
        const pqTq = buffer[p++];
        const prec = pqTq >> 4;
        const tq = pqTq & 0x0f;
        const dcQuant = prec === 0 ? buffer[p] : buffer.readUInt16BE(p);
        quantTables.set(tq, dcQuant);
        p += prec === 0 ? 64 : 128;
      }
    } else if (marker === 0xc4) {
      let p = off + 2;
      while (p < segEnd) {
        const tcTh = buffer[p++];
        const tc = tcTh >> 4;
        const th = tcTh & 0x0f;
        const counts = buffer.subarray(p, p + 16);
        p += 16;
        const table = new Map();
        let code = 0;
        for (let bits = 1; bits <= 16; bits++) {
          for (let j = 0; j < counts[bits - 1]; j++) {
            const sym = buffer[p++];
            table.set((bits << 16) | code, sym);
            code++;
          }
          code <<= 1;
        }
        (tc === 0 ? huffTables.dc : huffTables.ac).set(th, table);
      }
    } else if (marker === 0xdd) {
      if (off + 4 <= segEnd) restartInterval = buffer.readUInt16BE(off + 2);
    } else if (marker === 0xc0) {
      const height = buffer.readUInt16BE(off + 3);
      const width = buffer.readUInt16BE(off + 5);
      const nComp = buffer[off + 7];
      const comps = [];
      let maxH = 1, maxV = 1;
      for (let i = 0; i < nComp; i++) {
        const id = buffer[off + 8 + i * 3];
        const hv = buffer[off + 9 + i * 3];
        const h = hv >> 4, v = hv & 0x0f;
        const qt = buffer[off + 10 + i * 3];
        if (h > maxH) maxH = h;
        if (v > maxV) maxV = v;
        comps.push({ id, h, v, qt });
      }
      sof = { width, height, comps, maxH, maxV };
    } else if (marker === 0xda) {
      const ns = buffer[off + 2];
      scanComps = [];
      for (let i = 0; i < ns; i++) {
        const id = buffer[off + 3 + i * 2];
        const tdTa = buffer[off + 4 + i * 2];
        scanComps.push({ id, dcTable: tdTa >> 4, acTable: tdTa & 0x0f });
      }
      scanStart = segEnd;
      break;
    }
    off = segEnd;
  }

  if (!sof || !scanComps || scanStart < 0 || (sof.comps.length !== 3 && sof.comps.length !== 1) || scanComps.length !== sof.comps.length) {
    return { decoded: false, color: null };
  }

  let pos = scanStart;
  let bitBuf = 0;
  let bitCount = 0;
  let eof = false;

  const nextBit = () => {
    if (bitCount === 0) {
      if (pos >= buffer.length) { eof = true; return 0; }
      const b = buffer[pos++];
      if (b === 0xff) {
        if (pos >= buffer.length) { eof = true; return 0; }
        const next = buffer[pos++];
        if (next === 0x00) {
          // stuffed 0xFF data byte
        } else if (next >= 0xd0 && next <= 0xd7) {
          return nextBit();
        } else {
          eof = true;
          return 0;
        }
      }
      bitBuf = b;
      bitCount = 8;
    }
    bitCount--;
    return (bitBuf >> bitCount) & 1;
  };
  const readBits = (n) => { let val = 0; for (let i = 0; i < n; i++) val = (val << 1) | nextBit(); return val; };
  const decodeSigned = (len) => { if (len === 0) return 0; const v = readBits(len); const half = 1 << (len - 1); return v < half ? v - (1 << len) + 1 : v; };
  const decodeHuff = (table) => {
    let code = 0;
    for (let bits = 1; bits <= 16; bits++) {
      code = (code << 1) | nextBit();
      if (eof) return -1;
      const sym = table.get((bits << 16) | code);
      if (sym !== undefined) return sym;
    }
    return -1;
  };

  const compMeta = scanComps.map((sc) => {
    const c = sof.comps.find((x) => x.id === sc.id) || sof.comps[0];
    return {
      h: c.h,
      v: c.v,
      dcQuant: quantTables.get(c.qt) || 1,
      dcTable: huffTables.dc.get(sc.dcTable),
      acTable: huffTables.ac.get(sc.acTable),
      pred: 0,
    };
  });
  if (compMeta.some((c) => !c.dcTable || !c.acTable)) return { decoded: false, color: null };

  const mcuW = Math.ceil(sof.width / (sof.maxH * 8));
  const mcuH = Math.ceil(sof.height / (sof.maxV * 8));
  const totalMcus = mcuW * mcuH;
  if (totalMcus <= 0 || totalMcus > 65536) return { decoded: false, color: null };

  const ring = [];
  const nonWhite = [];
  let totalSlots = 0;

  for (let mcu = 0; mcu < totalMcus && !eof; mcu++) {
    if (restartInterval > 0 && mcu > 0 && mcu % restartInterval === 0) {
      for (const cm of compMeta) cm.pred = 0;
      bitCount = 0;
    }
    const dcVals = [0, 128, 128];
    for (let ci = 0; ci < compMeta.length; ci++) {
      const cm = compMeta[ci];
      let sum = 0;
      const blocks = cm.h * cm.v;
      for (let bi = 0; bi < blocks; bi++) {
        const s = decodeHuff(cm.dcTable);
        if (s < 0 || s > 15 || eof) { eof = true; break; }
        cm.pred += decodeSigned(s);
        sum += cm.pred;
        let k = 1;
        while (k < 64 && !eof) {
          const rs = decodeHuff(cm.acTable);
          if (rs < 0) { eof = true; break; }
          if (rs === 0x00) break;
          const run = rs >> 4;
          const size = rs & 0x0f;
          if (size === 0 && run === 15) { k += 16; continue; }
          if (size > 0) readBits(size);
          k += run + 1;
        }
      }
      dcVals[ci] = (sum / blocks) * cm.dcQuant / 8 + 128;
    }
    if (eof) break;
    const mx = mcu % mcuW;
    const my = Math.floor(mcu / mcuW);
    if (mx === 0 || mx === mcuW - 1 || my === 0 || my === mcuH - 1) {
      totalSlots++;
      const Y = dcVals[0];
      const Cb = compMeta.length === 3 ? dcVals[1] - 128 : 0;
      const Cr = compMeta.length === 3 ? dcVals[2] - 128 : 0;
      const r = Math.max(0, Math.min(255, Y + 1.402 * Cr));
      const g = Math.max(0, Math.min(255, Y - 0.344136 * Cb - 0.714136 * Cr));
      const b = Math.max(0, Math.min(255, Y + 1.772 * Cb));
      ring.push([r, g, b]);
      const l = (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255;
      if (l < 0.92) nonWhite.push([r, g, b]);
    }
  }
  if (!totalSlots) return { decoded: false, color: null };
  return { decoded: true, color: pickEdgeColorFromRing(ring, nonWhite, totalSlots) };
}

function sampleSvgEdge(buffer) {
  const txt = buffer.subarray(0, Math.min(buffer.length, 32768)).toString('utf8');
  if (!/<svg\b/i.test(txt)) return { decoded: true, color: null };
  const vb = /viewBox\s*=\s*["']\s*([-\d.]+)[,\s]+([-\d.]+)[,\s]+([\d.]+)[,\s]+([\d.]+)/i.exec(txt);
  const wAttr = /\bwidth\s*=\s*["']\s*([\d.]+)/i.exec(txt);
  const hAttr = /\bheight\s*=\s*["']\s*([\d.]+)/i.exec(txt);
  const svgW = vb ? Number(vb[3]) : (wAttr ? Number(wAttr[1]) : 0);
  const svgH = vb ? Number(vb[4]) : (hAttr ? Number(hAttr[1]) : 0);
  const rectRe = /<rect\b([^>]*)\/?>/gi;
  let m;
  while ((m = rectRe.exec(txt))) {
    const attrs = m[1];
    const xM = /\bx\s*=\s*["']\s*([-\d.]+)/i.exec(attrs);
    const yM = /\by\s*=\s*["']\s*([-\d.]+)/i.exec(attrs);
    const rwM = /\bwidth\s*=\s*["']\s*([\d.]+)(%?)/i.exec(attrs);
    const rhM = /\bheight\s*=\s*["']\s*([\d.]+)(%?)/i.exec(attrs);
    const x = xM ? Number(xM[1]) : 0;
    const y = yM ? Number(yM[1]) : 0;
    const coversW = rwM && (rwM[2] === '%' ? Number(rwM[1]) >= 95 : (svgW > 0 && Number(rwM[1]) >= svgW * 0.95));
    const coversH = rhM && (rhM[2] === '%' ? Number(rhM[1]) >= 95 : (svgH > 0 && Number(rhM[1]) >= svgH * 0.95));
    if (x > 2 || y > 2 || !coversW || !coversH) continue;
    const opM = /\bfill-opacity\s*=\s*["']\s*([\d.]+)/i.exec(attrs);
    if (opM && Number(opM[1]) < 0.5) return { decoded: true, color: null };
    const fillM = /\bfill\s*=\s*["']\s*([^"']+)/i.exec(attrs);
    const fill = fillM ? fillM[1].trim().toLowerCase() : '#000000';
    if (fill === 'none' || fill === 'transparent') return { decoded: true, color: null };
    if (/^#[0-9a-f]{6}$/i.test(fill)) return { decoded: true, color: fill };
    if (/^#[0-9a-f]{3}$/i.test(fill)) {
      return { decoded: true, color: `#${fill[1]}${fill[1]}${fill[2]}${fill[2]}${fill[3]}${fill[3]}` };
    }
    if (fill === 'white') return { decoded: true, color: '#ffffff' };
    if (fill === 'black') return { decoded: true, color: '#000000' };
    return { decoded: false, color: null };
  }
  return { decoded: true, color: null };
}

export function extractCoverEdgeColor(buffer, ext = '') {
  if (!Buffer.isBuffer(buffer) || buffer.length < 12) return { decoded: true, color: null };
  const e = String(ext || '').toLowerCase();
  const isPng = buffer[0] === 0x89 && buffer[1] === 0x50 && buffer[2] === 0x4e && buffer[3] === 0x47;
  const isJpg = buffer[0] === 0xff && buffer[1] === 0xd8;
  const isWebp = buffer.length >= 12 && buffer.subarray(0, 4).toString('ascii') === 'RIFF' && buffer.subarray(8, 12).toString('ascii') === 'WEBP';
  const isGif = buffer.length >= 6 && (buffer.subarray(0, 6).toString('ascii') === 'GIF87a' || buffer.subarray(0, 6).toString('ascii') === 'GIF89a');
  const isSvg = e === '.svg' || looksLikeSvgBuffer(buffer);
  try {
    if (isPng) return samplePngEdge(buffer);
    if (isJpg) return sampleJpegEdge(buffer);
    if (isSvg) return sampleSvgEdge(buffer);
    if (isWebp || isGif) return { decoded: false, color: null };
    // Non-picture bytes on disk: no edge colour, fall back to theme dye.
    return { decoded: true, color: null };
  } catch {
    return { decoded: false, color: null };
  }
}

export async function inspectCoverOnDisk(bookDir, coverField) {
  const file = typeof coverField === 'string'
    ? coverField
    : (coverField && typeof coverField.file === 'string' ? coverField.file : null);
  if (!file || file.includes('/') || file.includes('\\')) return null;
  let fullPath;
  try {
    fullPath = safeResolve(bookDir, file);
  } catch {
    return null;
  }
  try {
    const st = await fs.stat(fullPath);
    if (!st.isFile() || st.size <= 0 || st.size > 32 * 1024 * 1024) {
      return { relFile: file, missing: true, stat: null, hash: null, decoded: true, edgeColor: null };
    }
    const buf = await fs.readFile(fullPath);
    const ext = path.extname(file).toLowerCase();
    const hash = hashCoverBuffer(buf);
    const edge = extractCoverEdgeColor(buf, ext);
    return { relFile: file, missing: false, stat: st, hash, decoded: edge.decoded, edgeColor: edge.color };
  } catch (err) {
    if (err && (err.code === 'ENOENT' || err.code === 'ENOTDIR')) {
      return { relFile: file, missing: true, stat: null, hash: null, decoded: true, edgeColor: null };
    }
    return null;
  }
}

export function extractDominantSpineColor(buffer, ext) {
  if (!Buffer.isBuffer(buffer) || buffer.length < 12) return null;
  try {
    if (ext === '.png') return samplePngColors(buffer);
    if (ext === '.jpg' || ext === '.jpeg') return sampleJpegColors(buffer);
    if (ext === '.gif') return sampleGifColors(buffer);
    if (ext === '.svg') return sampleSvgColors(buffer);
  } catch {
    // Fall back to deterministic title-hash palette on unusual encodings (progressive JPEG, etc.)
  }
  return null;
}

export function inspectAndSanitizeImage(buffer, hintMime = '', hintHref = '') {
  if (!Buffer.isBuffer(buffer) || buffer.length < 12) return null;

  let ext = null;
  let mime = null;
  let outBuf = buffer;

  if (
    buffer[0] === 0x89 && buffer[1] === 0x50 && buffer[2] === 0x4e && buffer[3] === 0x47 &&
    buffer[4] === 0x0d && buffer[5] === 0x0a && buffer[6] === 0x1a && buffer[7] === 0x0a
  ) {
    ext = '.png';
    mime = 'image/png';
  } else if (buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) {
    ext = '.jpg';
    mime = 'image/jpeg';
  } else {
    const head6 = buffer.subarray(0, 6).toString('ascii');
    if (head6 === 'GIF87a' || head6 === 'GIF89a') {
      ext = '.gif';
      mime = 'image/gif';
    } else if (
      buffer.subarray(0, 4).toString('ascii') === 'RIFF' &&
      buffer.subarray(8, 12).toString('ascii') === 'WEBP'
    ) {
      ext = '.webp';
      mime = 'image/webp';
    } else {
      if (looksLikeSvgBuffer(buffer, hintHref, hintMime)) {
        const raw = decodeXmlBuffer(buffer);
        if (/<(?:[a-zA-Z_][\w.-]*:)?svg\b/i.test(raw)) {
          assertSafeXml(raw, hintHref || 'SVG');
          const sanitized = sanitizeSvg(raw);
          if (sanitized && /<svg\b/i.test(sanitized)) {
            ext = '.svg';
            mime = 'image/svg+xml';
            outBuf = Buffer.from(sanitized, 'utf8');
          }
        }
      }
    }
  }

  if (!ext) return null;
  const { width, height } = readImageDimensions(outBuf, ext);
  return { ext, mime, buffer: outBuf, width, height };
}

export function sanitizeAssetFilename(rawName, index, ext) {
  const base = path.posix.basename(String(rawName || '').replace(/\\/g, '/'));
  const stem = slugify(base.replace(/\.[^.]+$/, ''), `img-${index}`);
  const cleanExt = ext.startsWith('.') ? ext.toLowerCase() : `.${ext.toLowerCase()}`;
  return `${String(index).padStart(3, '0')}-${stem.slice(0, 40)}${cleanExt}`;
}

export function normalizeRanges(ranges, maxLen) {
  if (!Array.isArray(ranges) || !ranges.length) return [];
  const valid = [];
  for (const r of ranges) {
    if (!Array.isArray(r) || r.length < 2) continue;
    const s = Math.max(0, Math.min(maxLen, Number(r[0]) || 0));
    const e = Math.max(0, Math.min(maxLen, Number(r[1]) || 0));
    if (e > s) valid.push([s, e]);
  }
  if (!valid.length) return [];
  valid.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const merged = [valid[0]];
  for (let i = 1; i < valid.length; i++) {
    const prev = merged[merged.length - 1];
    const cur = valid[i];
    if (cur[0] <= prev[1]) {
      if (cur[1] > prev[1]) prev[1] = cur[1];
    } else {
      merged.push(cur);
    }
  }
  return merged;
}

/**
 * Readings printed over words (`<ruby>`: furigana, pinyin, zhuyin): `[start, end, reading]`, in order and never overlapping.
 */
export function normalizeReadings(list, maxLen) {
  const out = [];
  for (const r of Array.isArray(list) ? [...list].sort((a, b) => a[0] - b[0] || a[1] - b[1]) : []) {
    const s = Math.max(0, Math.min(maxLen, Number(r[0]) || 0));
    const e = Math.max(0, Math.min(maxLen, Number(r[1]) || 0));
    const reading = String(r[2] || '').replace(/\s+/g, ' ').trim();
    if (e > s && reading && s >= (out.at(-1)?.[1] ?? 0)) out.push([s, e, reading]);
  }
  return out;
}

function makeWriteAbortError() {
  const err = new Error('Import was cancelled.');
  err.name = 'AbortError';
  return err;
}

async function renameDirWithRetry(src, dest) {
  let lastErr;
  for (let attempt = 0; attempt < 6; attempt++) {
    try {
      wrote(src, dest);
      await fs.rename(src, dest);
      return;
    } catch (err) {
      lastErr = err;
      if (err && (err.code === 'EPERM' || err.code === 'EACCES' || err.code === 'EBUSY')) {
        await new Promise((r) => setTimeout(r, 25 * (attempt + 1)));
        continue;
      }
      throw err;
    }
  }
  throw lastErr;
}

async function pathExists(p) {
  try {
    await fs.stat(p);
    return true;
  } catch {
    return false;
  }
}

/**
 * Empties the folder a replaced book left behind of what the new one holds byte for byte, or what is in trash/
 * already. What is left, your own files among it, is moved to `keepAt`; nothing of it is deleted.
 */
async function keepWhatDiffers(oldDir, newDir, saved, keepAt) {
  const sweep = async (rel) => {
    let left = 0;
    for (const entry of await fs.readdir(path.join(oldDir, rel), { withFileTypes: true })) {
      const at = path.join(rel, entry.name);
      if (entry.isDirectory()) {
        if (await sweep(at)) left++;
        else await fs.rmdir(path.join(oldDir, at));
        continue;
      }
      let gone = saved.has(at);
      if (!gone && entry.isFile()) {
        const now = await fs.readFile(path.join(newDir, at)).catch(() => null);
        gone = Boolean(now && now.equals(await fs.readFile(path.join(oldDir, at))));
      }
      if (gone) await fs.rm(path.join(oldDir, at));
      else left++;
    }
    return left;
  };
  if (await sweep('')) {
    await ensureDir(path.dirname(keepAt));
    await renameDirWithRetry(oldDir, keepAt);
  } else {
    await fs.rmdir(oldDir);
  }
}

const workLocks = new Map();

/** One change at a time to a book's folder. */
export function withWorkLock(lockKey, fn) {
  const prev = workLocks.get(lockKey) || Promise.resolve();
  const next = prev.then(fn, fn);
  const tail = next.then(
    () => {
      if (workLocks.get(lockKey) === tail) workLocks.delete(lockKey);
    },
    () => {
      if (workLocks.get(lockKey) === tail) workLocks.delete(lockKey);
    }
  );
  workLocks.set(lockKey, tail);
  return next;
}

/**
 * Puts right what a replace that stopped half way left in .alexandria/import-staging: the old book goes back when
 * books/ has none, and otherwise what the new one does not hold goes to trash/replaced/. Only for a time when
 * no book is being written: before the server listens, and before a restore.
 */
export async function recoverInterruptedReplaces(archiveDir) {
  const stagingRoot = safeResolve(archiveDir, '.alexandria', 'import-staging');
  const entries = await fs.readdir(stagingRoot, { withFileTypes: true }).catch(() => []);
  for (const entry of entries) {
    const stamp = entry.isDirectory() && /^prev-((.+)-\d+-[0-9a-f]{4})$/.exec(entry.name);
    if (!stamp) continue;
    try {
      const oldDir = safeResolve(stagingRoot, entry.name);
      // A long id is cut short in the folder's name; the book's own details have it whole.
      let id = stamp[2];
      const meta = await readJsonIfExists(safeResolve(oldDir, 'meta.json'), null).catch(() => null);
      if (typeof meta?.id === 'string' && meta.id.slice(0, 100) === id) id = meta.id;
      const bookDir = safeResolve(archiveDir, 'books', id);
      if (await pathExists(bookDir)) {
        await keepWhatDiffers(oldDir, bookDir, new Set(), safeResolve(archiveDir, 'trash', 'replaced', stamp[1]));
      } else {
        await ensureDir(safeResolve(archiveDir, 'books'));
        await renameDirWithRetry(oldDir, bookDir);
      }
    } catch {
      // It stays where it is, to be tried again.
    }
  }
}

function assertWithinImportLimits(builtTexts) {
  let blocks = 0;
  let chars = 0;
  for (const t of builtTexts || []) {
    const ch = t?.data;
    if (!ch) continue;
    for (const b of ch.blocks || []) {
      blocks++;
      if (b.text) chars += b.text.length;
    }
    if (blocks > IMPORT_LIMITS.maxExtractedBlocks) {
      throw httpError(413, 'Document exceeds the maximum allowed number of blocks.');
    }
    if (chars > IMPORT_LIMITS.maxExtractedChars) {
      throw httpError(413, 'Document exceeds the maximum allowed extracted text size.');
    }
  }
}

function mendImportedTexts(workMeta, builtTexts) {
  assertWithinImportLimits(builtTexts);
  let cachedVocab = null;
  const getVocab = () => {
    if (!cachedVocab) cachedVocab = buildBookVocabulary(builtTexts.map((t) => t.data));
    return cachedVocab;
  };
  mendScanFaultsInBook(workMeta, builtTexts, { getVocab, keepCodeRanges: true });
  mendBrokenWordsInBook(workMeta, builtTexts, { getVocab });
}

export async function writeImportedWork(archiveDir, {
  workMeta,
  sourceBuffer,
  sourceExt = '.epub',
  cover = null, // { ext, buffer, width?, height? }
  assets = [],  // [{ filename, buffer }]
  builtTexts = [], // [{ filename, data }]
  onBeforeWrite = null,
  onCommit = null,
  signal = null,
  builtOnly = false, // read the source and hand back its chapters, cover and pictures; nothing is written
}) {
  if (builtOnly) {
    mendImportedTexts(workMeta, builtTexts);
    return { workMeta, builtTexts, cover, assets };
  }
  const checkAbort = () => {
    if (signal && signal.aborted) throw makeWriteAbortError();
  };

  checkAbort();
  if (typeof onBeforeWrite === 'function') {
    await onBeforeWrite(workMeta);
  }
  workMeta.addedAt = new Date().toISOString(); // `acquired` is only a day: this keeps the order in which the books of one day came
  checkAbort();

  const workId = workMeta.id;
  const bookDir = safeResolve(archiveDir, 'books', workId);
  const existedBefore = await pathExists(bookDir);
  mendImportedTexts(workMeta, builtTexts);
  const kept = await keepNumbers(archiveDir, workMeta, builtTexts); // null for a book that is new here
  if (kept) ({ meta: workMeta, texts: builtTexts } = kept);
  const metaPath = safeResolve(bookDir, 'meta.json');

  // Stage all files in a temporary directory inside .alexandria/import-staging so cancellation
  // during large writes never leaves partial or overwritten files in books/.
  const stagingRoot = safeResolve(archiveDir, '.alexandria', 'import-staging');
  await ensureDir(stagingRoot);
  const stageDir = safeResolve(
    stagingRoot,
    `build-${workId.slice(0, 60)}-${Date.now()}-${crypto.randomBytes(3).toString('hex')}`
  );
  const stageTextDir = safeResolve(stageDir, 'text');

  try {
    checkAbort();
    await ensureDir(stageTextDir);

    const cleanExt = sourceExt.startsWith('.') ? sourceExt.toLowerCase() : `.${sourceExt.toLowerCase()}`;
    if (sourceBuffer && sourceBuffer.length > 0) {
      checkAbort();
      await atomicWriteFile(safeResolve(stageDir, `source${cleanExt}`), sourceBuffer);
    }

    if (assets.length > 0) {
      const stageAssetsDir = safeResolve(stageDir, 'assets');
      await ensureDir(stageAssetsDir);
      for (let i = 0; i < assets.length; i++) {
        checkAbort();
        if (i > 0 && i % 20 === 0) await new Promise((r) => setImmediate(r));
        const a = assets[i];
        await atomicWriteFile(safeResolve(stageAssetsDir, a.filename), a.buffer);
      }
    }

    for (let i = 0; i < builtTexts.length; i++) {
      checkAbort();
      if (i > 0 && i % 25 === 0) await new Promise((r) => setImmediate(r));
      const t = builtTexts[i];
      await atomicWriteJson(safeResolve(stageTextDir, t.filename), t.data);
    }

    // The details and the cover are read only now, under the lock that changing them takes: what you changed
    // while the book was being built is kept, and a change that comes during the swap waits for the new book.
    let finalMeta;
    await withWorkLock(path.resolve(bookDir), async () => {
      const existsNow = await pathExists(bookDir);
      if (existedBefore && !existsNow) {
        throw httpError(409, 'This book was moved to the trash while it was being replaced, so it was not replaced.');
      }
      let existingMeta = null;
      if (existsNow) {
        try {
          existingMeta = await readJsonIfExists(metaPath, null);
        } catch {
          existingMeta = null;
        }
      }

      const existingCoverFile =
        existingMeta && existingMeta.cover
          ? typeof existingMeta.cover === 'string'
            ? existingMeta.cover
            : typeof existingMeta.cover.file === 'string'
              ? existingMeta.cover.file
              : null
          : null;
      const existingCoverSafe =
        existingCoverFile && !existingCoverFile.includes('/') && !existingCoverFile.includes('\\')
          ? safeResolve(bookDir, existingCoverFile)
          : null;
      const existingCoverExists = existingCoverSafe ? await pathExists(existingCoverSafe) : false;

      // Preserve the person's chosen cover across re-imports and Replace, and keep an existing
      // cover when replacing with a format that has no cover of its own.
      const preserveExistingCover = Boolean(
        existingMeta &&
          existingMeta.cover &&
          existingCoverExists &&
          (existingMeta.coverCustom === true || !(cover && cover.buffer && cover.ext))
      );

      if (preserveExistingCover && existingCoverSafe && existingCoverFile) {
        checkAbort();
        const existingCoverBuf = await fs.readFile(existingCoverSafe);
        await atomicWriteFile(safeResolve(stageDir, existingCoverFile), existingCoverBuf);
      } else if (cover && cover.buffer && cover.ext) {
        checkAbort();
        const coverFile = `cover${cover.ext.startsWith('.') ? cover.ext : `.${cover.ext}`}`;
        await atomicWriteFile(safeResolve(stageDir, coverFile), cover.buffer);
        workMeta.cover = {
          file: coverFile,
          width: cover.width ?? null,
          height: cover.height ?? null,
          hash: hashCoverBuffer(cover.buffer),
        };
      }

      finalMeta = existingMeta ? mergePreservedUserMeta(existingMeta, workMeta) : workMeta;
      if (preserveExistingCover && existingMeta && existingMeta.cover) {
        finalMeta.cover = existingMeta.cover;
        if (existingMeta.coverCustom === true) finalMeta.coverCustom = true;
      }

      checkAbort();
      await atomicWriteJson(safeResolve(stageDir, 'meta.json'), finalMeta);

      // Synchronous commit gate: once past this check, the book commits atomically and cancel cannot undo it.
      checkAbort();
      if (typeof onCommit === 'function') {
        onCommit();
      }

      await ensureDir(safeResolve(archiveDir, 'books'));

      if (!existsNow) {
        await renameDirWithRetry(stageDir, bookDir);
      } else {
        // Never delete a person's files: what the new book does not hold as it was goes to trash/.
        const saved = new Set();
        const stamp = `${workId.slice(0, 100)}-${Date.now()}-${crypto.randomBytes(2).toString('hex')}`;
        try {
          const entries = await fs.readdir(bookDir);
          const incomingSourceName = `source${cleanExt}`;
          for (const entry of entries) {
            if (!/^source\.[a-z0-9]+$/i.test(entry)) continue;
            const oldSrcPath = safeResolve(bookDir, entry);
            let shouldTrash = entry.toLowerCase() !== incomingSourceName;
            if (!shouldTrash && sourceBuffer && sourceBuffer.length > 0) {
              try {
                const oldBuf = await fs.readFile(oldSrcPath);
                shouldTrash = !oldBuf.equals(sourceBuffer);
              } catch {
                shouldTrash = true;
              }
            }
            if (shouldTrash) {
              const trashReplacedDir = safeResolve(archiveDir, 'trash', 'replaced');
              await ensureDir(trashReplacedDir);
              await fs.copyFile(oldSrcPath, safeResolve(trashReplacedDir, `${stamp}-${entry}`));
              saved.add(entry);
            }
          }
        } catch {
          // ignore trash-copy failures on unreadable legacy directories
        }

        if (!preserveExistingCover && existingCoverExists && existingCoverSafe && existingCoverFile && cover && cover.buffer) {
          try {
            const oldCoverBuf = await fs.readFile(existingCoverSafe);
            if (!oldCoverBuf.equals(cover.buffer)) {
              const trashCoversDir = safeResolve(archiveDir, 'trash', 'covers');
              await ensureDir(trashCoversDir);
              await fs.copyFile(existingCoverSafe, safeResolve(trashCoversDir, `${stamp}-${path.basename(existingCoverFile)}`));
              saved.add(existingCoverFile);
            }
          } catch {
            // ignore
          }
        }

        const backupDir = safeResolve(stagingRoot, `prev-${stamp}`);
        await renameDirWithRetry(bookDir, backupDir);
        try {
          await renameDirWithRetry(stageDir, bookDir);
        } catch (swapErr) {
          await renameDirWithRetry(backupDir, bookDir).catch(() => {});
          throw swapErr;
        }
        // The new book is in place by now. If the old files cannot be moved, they stay where they are.
        await keepWhatDiffers(backupDir, bookDir, saved, safeResolve(archiveDir, 'trash', 'replaced', stamp)).catch(() => {});
      }
    });

    // The book is in place by now, so a file of marks that cannot be written does not undo it. The guide takes its own along.
    const marks = kept && !finalMeta.guide ? await placeMarks(archiveDir, workId, builtTexts.map((t) => t.data), { moved: finalMeta.moved, before: kept.was }).catch(() => null) : null;

    // Auto-place any waiting highlights that belong to this book.
    try {
      const { reconcileWaitingHighlights } = await import('./highlights.mjs');
      await reconcileWaitingHighlights(archiveDir, { workId: finalMeta.id });
    } catch {
      // Never fail a book import because of waiting-highlight reconciliation
    }

    return { work: finalMeta, texts: builtTexts.map((t) => t.data.id), ...(marks && (marks.moved || marks.waiting) ? { marks } : {}) };
  } catch (err) {
    await fs.rm(stageDir, { recursive: true, force: true }).catch(() => {});
    throw err;
  }
}

// ---------- Shared Document Import Helpers (decoding, workId collisions, chapter labels, TOC & finalization) ----------

/** How many bytes the UTF-8 character that starts at `at` takes, or 0 when the bytes there are not one. */
function utf8Length(buf, at) {
  const lead = buf[at];
  const n = lead >= 0xc2 && lead <= 0xdf ? 2 : lead >= 0xe0 && lead <= 0xef ? 3 : lead >= 0xf0 && lead <= 0xf4 ? 4 : 0;
  for (let k = 1; k < n; k++) {
    const low = k === 1 && lead === 0xe0 ? 0xa0 : k === 1 && lead === 0xf0 ? 0x90 : 0x80;
    const high = k === 1 && lead === 0xed ? 0x9f : k === 1 && lead === 0xf4 ? 0x8f : 0xbf;
    if (!(buf[at + k] >= low && buf[at + k] <= high)) return 0;
  }
  return n;
}

/**
 * Text that is not valid UTF-8. One stray byte must not turn every accented letter into two wrong ones: where
 * valid UTF-8 characters outnumber or match stray bytes with unmistakable UTF-8 sequences, only the stray bytes
 * are read as Windows-1252.
 */
export function decodeBrokenUtf8(buf) {
  const strays = [];
  let good = 0;
  let strongUtf8 = 0;
  for (let i = 0; i < buf.length;) {
    if (buf[i] < 0x80) { i++; continue; }
    const n = utf8Length(buf, i);
    if (n) {
      good++;
      // 3/4-byte UTF-8 or Latin-1 Supplement (0xC3 lead or 0xC2+0xA0..0xBF).
      // Excludes 0xC4..0xDF so short CP1252 texts with capital accented letters before symbols/NBSP (`ÉTÉ\u00a0?`, `SOUTÉ®`, `Ö\u00a0?`) stay CP1252.
      if (n >= 3 || buf[i] === 0xc3 || (buf[i] === 0xc2 && buf[i + 1] >= 0xa0)) {
        strongUtf8++;
      }
    } else {
      strays.push(i);
    }
    i += n || 1;
  }
  const old = new TextDecoder('windows-1252');
  const repairUtf8 =
    (good >= 3 && good >= strays.length * 4) ||
    (good >= 1 && strongUtf8 >= 1 && good >= strays.length);
  if (!repairUtf8) return old.decode(buf);
  const parts = [];
  let from = 0;
  for (const at of strays) {
    parts.push(buf.subarray(from, at).toString('utf8'), old.decode(buf.subarray(at, at + 1)));
    from = at + 1;
  }
  return parts.join('') + buf.subarray(from).toString('utf8');
}

export function decodeTextBuffer(buf) {
  if (!buf || !buf.length) return '';
  // UTF-16 LE BOM
  if (buf.length >= 2 && buf[0] === 0xff && buf[1] === 0xfe) {
    return new TextDecoder('utf-16le').decode(buf.subarray(2));
  }
  // UTF-16 BE BOM
  if (buf.length >= 2 && buf[0] === 0xfe && buf[1] === 0xff) {
    return new TextDecoder('utf-16be').decode(buf.subarray(2));
  }
  // UTF-8 BOM
  if (buf.length >= 3 && buf[0] === 0xef && buf[1] === 0xbb && buf[2] === 0xbf) {
    return buf.subarray(3).toString('utf8');
  }
  // Heuristic UTF-16 without BOM (many alternating NUL bytes in first 256 bytes)
  const sampleLen = Math.min(buf.length, 256);
  let evenNuls = 0;
  let oddNuls = 0;
  for (let i = 0; i < sampleLen; i++) {
    if (buf[i] === 0) {
      if (i % 2 === 0) evenNuls++;
      else oddNuls++;
    }
  }
  if (sampleLen >= 16 && oddNuls > sampleLen / 4 && evenNuls < 4) {
    return new TextDecoder('utf-16le').decode(buf);
  }
  if (sampleLen >= 16 && evenNuls > sampleLen / 4 && oddNuls < 4) {
    return new TextDecoder('utf-16be').decode(buf);
  }
  // Inspect ASCII header for explicit XML/HTML charset declaration
  const headAscii = buf.subarray(0, Math.min(buf.length, 1024)).toString('latin1');
  const encMatch =
    headAscii.match(/<\?xml[^>]+encoding\s*=\s*["']([^"']+)["']/i) ||
    headAscii.match(/<meta[^>]+charset\s*=\s*["']?([a-z0-9_-]+)/i);
  if (encMatch) {
    const enc = encMatch[1].trim().toLowerCase();
    if (/^(?:iso-?8859-?1|latin-?1|windows-?1252|cp1252)$/.test(enc)) {
      return new TextDecoder('windows-1252').decode(buf);
    }
    if (enc === 'utf-16' || enc === 'utf-16le') {
      return new TextDecoder('utf-16le').decode(buf);
    }
    if (enc === 'utf-16be') {
      return new TextDecoder('utf-16be').decode(buf);
    }
  }
  // Bytes that are not UTF-8 mean Windows-1252, unless nearly all the file is UTF-8 after all.
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(buf);
  } catch {
    return decodeBrokenUtf8(buf);
  }
}

export async function resolveCollisionSafeWorkId(archiveDir, baseSlug, sourceHash, options = {}) {
  return resolveAvailableWorkId(archiveDir, baseSlug, sourceHash, options);
}

export function romanToInt(roman) {
  if (!roman || typeof roman !== 'string') return null;
  const s = roman.toUpperCase().trim();
  if (!/^[IVXLCDM]+$/.test(s)) return null;
  const map = { I: 1, V: 5, X: 10, L: 50, C: 100, D: 500, M: 1000 };
  let total = 0;
  for (let i = 0; i < s.length; i++) {
    const cur = map[s[i]];
    const next = map[s[i + 1]] || 0;
    if (cur < next) total -= cur;
    else total += cur;
  }
  return total > 0 && total < 1000 ? total : null;
}

const NUMBER_WORDS = {
  one: 1, first: 1,
  two: 2, second: 2,
  three: 3, third: 3,
  four: 4, fourth: 4,
  five: 5, fifth: 5,
  six: 6, sixth: 6,
  seven: 7, seventh: 7,
  eight: 8, eighth: 8,
  nine: 9, ninth: 9,
  ten: 10, tenth: 10,
  eleven: 11, eleventh: 11,
  twelve: 12, twelfth: 12,
  thirteen: 13, thirteenth: 13,
  fourteen: 14, fourteenth: 14,
  fifteen: 15, fifteenth: 15,
  sixteen: 16, sixteenth: 16,
  seventeen: 17, seventeenth: 17,
  eighteen: 18, eighteenth: 18,
  nineteen: 19, nineteenth: 19,
  twenty: 20, twentieth: 20,
  thirty: 30, thirtieth: 30,
  forty: 40, fiftieth: 50, fifty: 50,
  sixty: 60, seventy: 70, eighty: 80, ninety: 90,
};

export function wordNumberToInt(raw) {
  if (!raw || typeof raw !== 'string') return null;
  const clean = raw.toLowerCase().trim().replace(/\.$/, '');
  if (NUMBER_WORDS[clean] !== undefined) return NUMBER_WORDS[clean];
  const parts = clean.split(/[-\s]+/);
  if (parts.length === 2 && NUMBER_WORDS[parts[0]] >= 20 && NUMBER_WORDS[parts[1]] >= 1 && NUMBER_WORDS[parts[1]] <= 9) {
    return NUMBER_WORDS[parts[0]] + NUMBER_WORDS[parts[1]];
  }
  return null;
}

export function cleanHeadingTitle(raw) {
  return collapseProseWhitespace(raw || '')
    .replace(/\s*\[\d+\]\s*$/, '')
    .replace(/[\s.;:]+$/, '')
    .trim();
}

export function parseExplicitChapterInfo(headingText) {
  const s = collapseProseWhitespace(headingText || '').replace(/\s*\[\d+\]\s*$/, '').trim();
  if (!s) return null;

  let m = s.match(
    /^(chapter|chap\.?|canto|book|letter|part|section|stave|fytte|discourse|act)\s+(\d+|[IVXLCDM]+|[A-Za-z]+(?:-[A-Za-z]+)?)\b[\s.:—–-]*(.*)$/i
  );
  if (m) {
    const unitRaw = m[1].toLowerCase().replace(/\.$/, '');
    const unit = unitRaw === 'chap' ? 'Chapter' : unitRaw[0].toUpperCase() + unitRaw.slice(1);
    const numStr = m[2];
    const num = /^\d+$/.test(numStr)
      ? parseInt(numStr, 10)
      : (romanToInt(numStr) ?? wordNumberToInt(numStr));
    const rest = m[3].replace(/^[\s.:—–-]+/, '').replace(/\.$/, '').trim();
    if (num !== null) {
      // "Chapter One" stays "Chapter One": a number written as a word is a word of the book.
      const worded = !/^\d+$/.test(numStr) && romanToInt(numStr) === null;
      const word = numStr === numStr.toUpperCase() || numStr === numStr.toLowerCase() ? numStr[0].toUpperCase() + numStr.slice(1).toLowerCase() : numStr;
      return { unit, number: num, label: `${unit} ${worded ? word : num}`, rest };
    }
  }

  m = s.match(/^(\d+|[IVXLCDM]+)\.\s+(.+)$/);
  if (m) {
    const numStr = m[1];
    const num = /^\d+$/.test(numStr) ? parseInt(numStr, 10) : romanToInt(numStr);
    const rest = m[2].replace(/\.$/, '').trim();
    if (num !== null && num <= 300) {
      return { unit: 'Chapter', number: num, label: `Chapter ${num}`, rest };
    }
  }

  if (/^[IVXLCDM]+\.?$/.test(s)) {
    const num = romanToInt(s.replace(/\.$/, ''));
    if (num !== null && num <= 200) {
      return { unit: 'Section', number: num, label: `Section ${num}`, rest: '' };
    }
  }

  return null;
}

export function parseYearValue(raw) {
  if (raw === null || raw === undefined || raw === '') return { year: null, yearLabel: '' };
  if (typeof raw === 'number' && Number.isFinite(raw) && raw > -5000 && raw < 2100) {
    const y = Math.trunc(raw);
    return { year: y, yearLabel: y < 0 ? `${Math.abs(y)} BC` : String(y) };
  }
  const s = String(raw).trim();
  if (!s) return { year: null, yearLabel: '' };
  const bcMatch = s.match(/\b(\d{1,4})\s*(?:B\.?C\.?E?\.?)\b/i);
  if (bcMatch) {
    const y = -parseInt(bcMatch[1], 10);
    if (Number.isFinite(y) && y > -5000 && y < 0) {
      return { year: y, yearLabel: `${Math.abs(y)} BC` };
    }
  }
  const m = s.match(/(?:^|[^\d])(-?\d{3,4})(?:[^\d]|$)/);
  if (m) {
    const y = parseInt(m[1], 10);
    if (Number.isFinite(y) && y > -5000 && y < 2100) {
      return { year: y, yearLabel: y < 0 ? `${Math.abs(y)} BC` : String(y) };
    }
  }
  return { year: null, yearLabel: '' };
}

export const SCENE_BREAK_TEXT_RE =
  /^(?:\*(?:\s*\*){2,}|⁂|•(?:\s*•){2,}|—(?:\s*—){2,}|~(?:\s*~){2,}|§|\.(?:\s*\.){2,}|-{3,}|_{3,})$/;

/**
 * Split a flat stream of blocks (including `{ kind: 'h', level, text }`) into chapters
 * with clean nesting metadata for building a nested TOC.
 *
 * Rules:
 * - A lone leading H1 (when `h1Count === 1` and before real body content) is treated as
 *   the document title (not a chapter split) if there are multiple H2s after it.
 * - Multiple H1s -> split on H1 (depth 0) and H2 (depth 1). Empty H1 containers become
 *   grouping TOC parents over their H2 children without creating empty chapters!
 * - Else multiple H2s -> split on H2 (depth 0); if H2s act as empty part dividers over
 *   multiple H3s, split on H2 (depth 0) and H3 (depth 1). Otherwise H3s stay as subheading
 *   blocks inside their H2 chapter.
 * - Else -> single chapter.
 */
export function splitBlocksIntoChapters(items, { fallbackTitle = 'Untitled', explicitTitle = '', author = '', kind = '' } = {}) {
  const nonEmpty = items.filter((it) => {
    if (!it) return false;
    if (it.kind === 'break' || it.kind === 'image' || it.kind === 'table' || it.kind === 'fn-inline') return true;
    return Boolean(it.text && it.text.trim());
  });
  if (nonEmpty.length > IMPORT_LIMITS.maxExtractedBlocks) {
    throw httpError(413, 'Document exceeds the maximum allowed number of blocks.');
  }
  let totalChars = 0;
  for (const it of nonEmpty) {
    if (it.text) totalChars += it.text.length;
    if (totalChars > IMPORT_LIMITS.maxExtractedChars) {
      throw httpError(413, 'Document exceeds the maximum allowed extracted text size.');
    }
  }

  // Extract optional leading document title H1 if there is only one H1 in the whole document
  let detectedDocTitle = '';
  let working = nonEmpty;
  demotePrintedTocHeadings(working);
  const h1Indices = [];
  for (let i = 0; i < working.length; i++) {
    if (working[i].kind === 'h' && working[i].level === 1) h1Indices.push(i);
  }
  const h2Count = working.filter((it) => it.kind === 'h' && it.level === 2).length;
  const h3Count = working.filter((it) => it.kind === 'h' && it.level === 3).length;

  let firstContentIdx = working.findIndex((it) => it.kind !== 'h' && it.kind !== 'break' && it.kind !== 'fn-inline');
  if (firstContentIdx < 0) firstContentIdx = working.length;

  if (h1Indices.length === 1 && h1Indices[0] <= firstContentIdx) {
    const h1Text = working[h1Indices[0]].text;
    const isExplicitDivision = Boolean(parseExplicitChapterInfo(h1Text));
    if (!isExplicitDivision) {
      const cleanH1 = cleanHeadingTitle(h1Text);
      const cleanExplicit = cleanHeadingTitle(explicitTitle || '');
      const repeatsExplicitTitle = Boolean(cleanExplicit && cleanH1.toLowerCase() === cleanExplicit.toLowerCase());
      detectedDocTitle = cleanH1;
      // Only strip the lone H1 as a document title when no different explicit title exists (so a Word Title
      // "My Thesis" + H1 "Introduction" + two H2s never drops "Introduction"!)
      if (h2Count >= 1 && (!cleanExplicit || repeatsExplicitTitle)) {
        working = working.filter((_, idx) => idx !== h1Indices[0]);
      }
    }
  }

  const remainingH1 = working.filter((it) => it.kind === 'h' && it.level === 1).length;
  const remainingH2 = working.filter((it) => it.kind === 'h' && it.level === 2).length;

  let topLevel = 0;
  let subLevel = 0;
  if (remainingH1 >= 2 || (remainingH1 === 1 && remainingH2 >= 1)) {
    topLevel = 1;
    subLevel = remainingH2 >= 1 ? 2 : 0;
  } else if (remainingH2 >= 2) {
    topLevel = 2;
    // Check if any H2 is directly followed by an H3 with no content in between (part divider pattern)
    let hasDividerH2 = false;
    for (let i = 0; i < working.length - 1; i++) {
      if (working[i].kind === 'h' && working[i].level === 2) {
        let j = i + 1;
        while (j < working.length && working[j].kind === 'break') j++;
        if (j < working.length && working[j].kind === 'h' && working[j].level === 3) {
          hasDividerH2 = true;
          break;
        }
      }
    }
    subLevel = hasDividerH2 && h3Count >= 2 ? 3 : 0;
  } else if (remainingH1 === 1 && remainingH2 === 0 && h3Count >= 2) {
    topLevel = 1;
    subLevel = 3;
  }

  // If no explicit multi-section heading split applies, try plain-paragraph chapter detection
  // (printed TOC witness, repeated speaker/voice names in capitals, sequential numbered lines, or ALL-CAPS titles).
  if (!topLevel) {
    const promoted = promotePlainChapterHeadings(working, {
      title: explicitTitle || detectedDocTitle || fallbackTitle,
      author,
      kind,
      level: 2,
    });
    if (promoted) {
      topLevel = 2;
      subLevel = 0;
    }
  }

  // If no multi-section heading split applies, return a single chapter
  if (!topLevel) {
    let bodyStart = 0;
    let firstHeading = '';
    if (working.length > 0 && working[0].kind === 'h') {
      firstHeading = working[0].text;
      // Only remove the first heading when body content follows; never drop subsequent headings!
      if (working.length > 1) bodyStart = 1;
    }
    const bodyItems = working.slice(bodyStart);
    const finalBody = bodyItems.length > 0 ? bodyItems : working;
    const rawTitle = firstHeading || detectedDocTitle || fallbackTitle;
    const explicit = parseExplicitChapterInfo(rawTitle);
    const title = explicit ? (explicit.rest || explicit.label) : (cleanHeadingTitle(rawTitle) || fallbackTitle);
    const label = explicit ? explicit.label : '';
    return {
      detectedDocTitle: detectedDocTitle || cleanHeadingTitle(firstHeading || ''),
      sections: [
        {
          title,
          label,
          explicitNumber: explicit ? explicit.number : null,
          depth: 0,
          tocAncestors: [],
          tocParentGroup: null,
          bodyItems: finalBody,
          matter: 'body',
        },
      ],
    };
  }

  // Split stream on topLevel and subLevel headings
  const rawChunks = [];
  let current = null;
  let currentTopGroup = null;

  const ensureCurrent = () => {
    if (!current) {
      current = {
        headingText: '',
        headingLevel: topLevel,
        depth: 0,
        tocAncestors: [],
        tocParentGroup: null,
        items: [],
        hasContent: false,
      };
    }
  };

  for (const it of working) {
    const isSplitTop = it.kind === 'h' && it.level === topLevel;
    const isSplitSub = subLevel > 0 && it.kind === 'h' && it.level === subLevel;

    if (isSplitTop) {
      if (current && (current.hasContent || current.headingText)) {
        rawChunks.push(current);
      } else if (current) {
        rawChunks.push({ ...current, headingsOnly: true });
      }
      const hClean = cleanHeadingTitle(it.text);
      currentTopGroup = subLevel > 0 ? { label: hClean || 'Section', level: topLevel } : null;
      current = {
        headingText: it.text,
        headingLevel: topLevel,
        depth: 0,
        tocAncestors: [],
        tocParentGroup: currentTopGroup,
        isGroupHeader: subLevel > 0,
        items: [],
        hasContent: false,
      };
      continue;
    }

    if (isSplitSub) {
      if (current && current.hasContent) {
        rawChunks.push(current);
      } else if (current && current.isGroupHeader && !current.hasContent) {
        // Empty parent H1/H2 container before its first child -> keep it as a group header only (no empty chapter!)
        rawChunks.push({ ...current, emptyGroupOnly: true });
      } else if (current && current.headingText) {
        // Heading with no body under it before next sibling heading: keep it so no text is ever dropped!
        rawChunks.push(current);
      }
      current = {
        headingText: it.text,
        headingLevel: subLevel,
        depth: currentTopGroup ? 1 : 0,
        tocAncestors: currentTopGroup ? [currentTopGroup.label] : [],
        tocParentGroup: currentTopGroup,
        isGroupHeader: false,
        items: [],
        hasContent: false,
      };
      continue;
    }

    ensureCurrent();
    current.items.push(it);
    if (it.kind !== 'h' && it.kind !== 'break' && it.kind !== 'fn-inline') {
      current.hasContent = true;
    }
  }
  if (current && (current.hasContent || current.headingText || current.items.length > 0)) {
    rawChunks.push(current);
  }

  // Convert chunks into sections while remembering empty group headers for nested TOC (never drop headings!)
  const sections = [];
  let pendingEmptyGroup = null;
  let held = [];   // what stood under a part's heading before its first chapter, all of it headings: it opens that chapter
  for (const ch of rawChunks) {
    if (ch.emptyGroupOnly) {
      pendingEmptyGroup = ch.tocParentGroup;
      held.push(...ch.items.filter((it) => it.text));
      continue;
    }
    if (ch.headingsOnly) {   // a line under the book's title, before its first chapter
      held.push(...ch.items.filter((it) => it.text));
      continue;
    }
    if (held.length) { ch.items = [...held, ...ch.items]; held = []; }
    if (!ch.hasContent && !ch.headingText && ch.items.length === 0) continue;
    const explicit = parseExplicitChapterInfo(ch.headingText);
    const cleanH = cleanHeadingTitle(ch.headingText);
    const title = explicit
      ? (explicit.rest || explicit.label)
      : (cleanH || (sections.length === 0 ? (detectedDocTitle || fallbackTitle) : `Section ${sections.length + 1}`));
    const label = explicit ? explicit.label : '';
    const bodyItems = ch.items.length > 0
      ? ch.items
      : (ch.headingText ? [{ kind: 'h', level: ch.headingLevel || topLevel || 2, text: ch.headingText }] : []);
    if (bodyItems.length === 0) continue;
    sections.push({
      title,
      label,
      explicitNumber: explicit ? explicit.number : null,
      depth: ch.depth || 0,
      tocAncestors: ch.tocAncestors || [],
      tocParentGroup: ch.tocParentGroup || pendingEmptyGroup || null,
      isGroupHeader: Boolean(ch.isGroupHeader),
      bodyItems,
      matter: 'body',
    });
    pendingEmptyGroup = null;
  }

  if (sections.length === 0 && working.length > 0) {
    sections.push({
      title: detectedDocTitle || fallbackTitle,
      label: '',
      explicitNumber: null,
      depth: 0,
      tocAncestors: [],
      tocParentGroup: null,
      bodyItems: working,
      matter: 'body',
    });
  }

  return { detectedDocTitle, sections };
}

/**
 * Assemble chapter JSON objects, nested TOC with `chars`, work metadata, and write atomically to disk.
 * Each section in `sections` should have:
 *   { title, label, explicitNumber?, matter?, depth?, tocAncestors?, tocParentGroup?, isGroupHeader?,
 *     docDir?, docLang?, blocks (raw block items), resolveBlockFootnotes?: fn }
 */
export async function finalizeDocumentWork(archiveDir, {
  title,
  subtitle = '',
  author = 'Unknown',
  authorSort = '',
  translator = null,
  year = null,
  yearLabel = '',
  rawLang = '',
  subjects = [],
  tags = [],
  collections = [],
  note = '',
  edition,
  sourceFormat,
  sourceExt,
  filename,
  sourceBuffer,
  sourceHash,
  rights = 'personal copy',
  cover = null,
  assets = [],
  extraMeta = null,
  sections = [],
  options = {},
}) {
  const cleanTitle = collapseProseWhitespace(title || '') || 'Untitled';
  const short = parseShortTitle(cleanTitle);
  const parsedAuthor = authorSort
    ? { author: collapseProseWhitespace(author || 'Unknown') || 'Unknown', authorSort: collapseProseWhitespace(authorSort) }
    : parseAuthor(author || '');
  const language = normalizeLanguage(rawLang);
  const baseSlug = makeWorkSlug(short, cleanTitle, filename, sourceHash);
  const { workSlug, workId } = await resolveCollisionSafeWorkId(archiveDir, baseSlug, sourceHash, options);

  const builtTexts = [];
  let totalWords = 0;
  let overallRtlBlocks = 0;
  let overallTotalBlocks = 0;
  let bodySeq = 0;
  let backSeq = 0;
  const usedIds = new Set();

  for (let i = 0; i < sections.length; i++) {
    const sec = sections[i];
    const isBack = sec.matter === 'back';
    let textId;
    if (isBack) {
      backSeq++;
      textId = `t-${workSlug}-end-${backSeq}`;
    } else {
      bodySeq++;
      textId = `t-${workSlug}-${bodySeq}`;
    }
    let idSuffix = 2;
    const baseId = textId;
    while (usedIds.has(textId)) textId = `${baseId}-${idSuffix++}`;
    usedIds.add(textId);

    const fileStem = String(i + 1).padStart(3, '0');

    // Trim leading/trailing empty breaks and collapse consecutive breaks BEFORE numbering blocks
    const rawItems = (sec.bodyItems || []).slice();
    while (rawItems.length && rawItems[0].kind === 'break' && !rawItems[0].text) rawItems.shift();
    while (rawItems.length && rawItems[rawItems.length - 1].kind === 'break' && !rawItems[rawItems.length - 1].text) {
      rawItems.pop();
    }
    const compactedItems = [];
    for (const it of rawItems) {
      if (it.kind === 'break' && compactedItems.length > 0 && compactedItems[compactedItems.length - 1].kind === 'break') {
        continue;
      }
      compactedItems.push(it);
    }

    const blocks = [];
    const footnotes = [];
    const fnKeyToId = new Map();
    let poemLineNum = 0;

    const registerFootnote = (fnKey, fnData, callingBlockId) => {
      if (fnKeyToId.has(fnKey)) return fnKeyToId.get(fnKey);
      const fnId = `${textId}:fn${footnotes.length + 1}`;
      fnKeyToId.set(fnKey, fnId);
      footnotes.push({
        id: fnId,
        mark: fnData.mark || String(footnotes.length + 1),
        block: callingBlockId,
        paragraphs: fnData.paragraphs,
        ...(fnData.em && fnData.em.some((r) => r.length > 0) ? { em: fnData.em } : {}),
        ...(fnData.strong && fnData.strong.some((r) => r.length > 0) ? { strong: fnData.strong } : {}),
        ...(fnData.sc && fnData.sc.some((r) => r.length > 0) ? { sc: fnData.sc } : {}),
        ...(fnData.u && fnData.u.some((r) => r.length > 0) ? { u: fnData.u } : {}),
        ...(fnData.sup && fnData.sup.some((r) => r.length > 0) ? { sup: fnData.sup } : {}),
        ...(fnData.sub && fnData.sub.some((r) => r.length > 0) ? { sub: fnData.sub } : {}),
        ...(fnData.strike && fnData.strike.some((r) => r.length > 0) ? { strike: fnData.strike } : {}),
        ...(fnData._code && fnData._code.some((r) => r.length > 0) ? { _code: fnData._code } : {}),
        ...(fnData.ruby && fnData.ruby.some((r) => r.length > 0) ? { ruby: fnData.ruby } : {}),
      });
      return fnId;
    };

    for (let bi = 0; bi < compactedItems.length; bi++) {
      const item = compactedItems[bi];
      const blockNum = blocks.length + 1;
      const blockId = `${textId}:${blockNum}`;
      const block = {
        id: blockId,
        n: blockNum,
        kind: item.kind || 'p',
        text: stripSoftHyphens(item.text || ''),
      };

      if (block.kind === 'h') {
        block.type = 'heading';
        block.level = item.level || 2;
        poemLineNum = 0;
      } else if (block.kind === 'break') {
        block.type = 'break';
        poemLineNum = 0;
      } else if (block.kind === 'verse') {
        block.type = 'stanza';
        const lineObjs = item.lines || block.text.split('\n').map((t) => ({ text: t, indent: 0 }));
        block.lines = lineObjs.map((l) => {
          poemLineNum++;
          return {
            n: poemLineNum,
            text: stripSoftHyphens(l.text || ''),
            ...(l.indent ? { indent: l.indent } : {}),
          };
        });
      } else if (block.kind === 'image') {
        block.type = 'image';
        block.src = item.src;
        if (item.width) block.width = item.width;
        if (item.height) block.height = item.height;
        if (item.alt) block.alt = stripSoftHyphens(item.alt);
        if (item.caption) block.caption = stripSoftHyphens(item.caption);
        poemLineNum = 0;
      } else if (block.kind === 'table') {
        block.type = 'table';
        if (item.caption) block.caption = stripSoftHyphens(item.caption);
        block.headers = item.headers || [];
        block.rows = item.rows || [];
        poemLineNum = 0;
      } else if (block.kind === 'letter') {
        block.type = 'letter';
        if (item.dateline) block.dateline = item.dateline;
        if (item.salutation) block.salutation = item.salutation;
        if (item.paragraphs) block.paragraphs = item.paragraphs;
        if (item.signature) block.signature = item.signature;
        if (item.postscript) block.postscript = item.postscript;
        poemLineNum = 0;
      } else if (block.kind === 'quote') {
        block.type = 'quote';
        if (item.attribution) block.attribution = stripSoftHyphens(item.attribution);
        poemLineNum = 0;
      } else {
        block.type = 'para';
        poemLineNum = 0;
      }

      if (item.em && item.em.length) block.em = normalizeRanges(item.em, block.text.length);
      if (item.strong && item.strong.length) block.strong = normalizeRanges(item.strong, block.text.length);
      if (item.sc && item.sc.length) block.sc = normalizeRanges(item.sc, block.text.length);
      if (item.u && item.u.length) block.u = normalizeRanges(item.u, block.text.length);
      if (item.breaks) block.breaks = true;
      for (const k of ['sup', 'sub']) if (item[k]?.length) { const r = normalizeRanges(item[k], block.text.length); if (r.length) block[k] = r; }
      if (item.strike && item.strike.length) block.strike = normalizeRanges(item.strike, block.text.length);
      if (item._code && item._code.length) block._code = normalizeRanges(item._code, block.text.length);
      if (block.em && !block.em.length) delete block.em;
      if (block.strong && !block.strong.length) delete block.strong;
      if (block.sc && !block.sc.length) delete block.sc;
      if (block.u && !block.u.length) delete block.u;
      if (block.strike && !block.strike.length) delete block.strike;
      if (block._code && !block._code.length) delete block._code;
      const readings = normalizeReadings(item.ruby, block.text.length);
      if (readings.length) block.ruby = readings;
      if (item.dropcap) block.dropcap = item.dropcap;
      if (item.dir) block.dir = item.dir;
      if (item.lang) block.lang = item.lang;
      if (item.pageLabel) block.pageLabel = item.pageLabel;
      if (item.endsSoftHyphen) block._endsSoftHyphen = true;
      if (item.lineHyphenAt && item.lineHyphenAt.length) block._lineHyphenAt = item.lineHyphenAt;

      // Resolve footnote references attached to this item (either direct `refMarks` or custom callback)
      if (typeof sec.resolveBlockFootnotes === 'function') {
        sec.resolveBlockFootnotes(item, block, registerFootnote);
      } else if (Array.isArray(item.resolvedRefSpecs) && item.resolvedRefSpecs.length > 0) {
        const refs = [];
        const fnIds = [];
        for (const rs of item.resolvedRefSpecs) {
          const fnId = registerFootnote(rs.key, rs.fnData, blockId);
          refs.push({
            at: Math.max(0, Math.min(block.text.length, rs.at)),
            id: fnId,
            mark: rs.mark || rs.fnData.mark || String(footnotes.length),
          });
          if (!fnIds.includes(fnId)) fnIds.push(fnId);
        }
        if (refs.length) {
          block.refs = refs;
          block.fn = fnIds;
        }
      }

      // Auto-detect block RTL direction if not explicitly set
      if (!block.dir && block.text) {
        const detected = detectDirection(block.text, sec.docDir || '', item.lang || sec.docLang || rawLang);
        if (detected === 'rtl') block.dir = 'rtl';
      }

      if (block.dir === 'rtl') overallRtlBlocks++;
      overallTotalBlocks++;
      blocks.push(block);
    }

    // Attach any unreferenced section-level footnotes so no note is lost
    if (Array.isArray(sec.extraFootnotes)) {
      for (const ef of sec.extraFootnotes) {
        if (!fnKeyToId.has(ef.key)) {
          const caller = blocks.length > 0 ? blocks[blocks.length - 1] : null;
          const fnId = registerFootnote(ef.key, ef.fnData, caller ? caller.id : `${textId}:1`);
          if (caller) {
            if (!caller.fn) caller.fn = [];
            if (!caller.fn.includes(fnId)) caller.fn.push(fnId);
            if (!caller.refs) caller.refs = [];
            caller.refs.push({ at: caller.text.length, id: fnId, mark: ef.fnData.mark || '*' });
          }
        }
      }
    }

    const verseBlocks = blocks.filter((b) => b.kind === 'verse').length;
    const textBlocks = blocks.filter((b) => b.kind !== 'image' && b.kind !== 'break').length;
    const form = textBlocks > 0 && verseBlocks / textBlocks > 0.5 ? 'verse' : 'prose';

    const chapterWords =
      blocks.reduce((sum, b) => sum + countTextWords(b.text), 0) +
      footnotes.reduce((sum, f) => sum + countTextWords(f.paragraphs), 0);
    const chapterChars =
      blocks.reduce((sum, b) => sum + (b.text ? b.text.length : 0), 0) +
      footnotes.reduce((sum, f) => sum + f.paragraphs.reduce((ps, p) => ps + p.length, 0), 0);
    totalWords += chapterWords;

    const sampleText = blocks.slice(0, 6).map((b) => b.text).join(' ');
    const chapDir = detectDirection(sampleText, sec.docDir || '', sec.docLang || rawLang);
    const chapLabel = sec.label || '';
    const chapTitle = cleanHeadingTitle(sec.title) || (isBack ? 'Edition & Licence' : `Section ${i + 1}`);
    const tocPath = [...(sec.tocAncestors || []), chapTitle].filter(Boolean);

    const textObj = {
      id: textId,
      workId,
      n: i + 1,
      title: chapTitle,
      short: chapLabel || chapTitle,
      ...(chapLabel ? { label: chapLabel } : {}),
      matter: isBack ? 'back' : 'body',
      depth: sec.depth || 0,
      ...(tocPath.length ? { tocPath } : {}),
      ...(chapDir === 'rtl' ? { dir: 'rtl' } : {}),
      ...(sec.docLang && sec.docLang !== rawLang ? { lang: sec.docLang } : {}),
      form,
      words: chapterWords,
      chars: chapterChars,
      blocks,
      footnotes,
    };

    builtTexts.push({ filename: `${fileStem}.json`, data: textObj, sec });
  }

  // Build nested TOC tree with exact `chars` on every node
  const tocTree = [];
  const groupNodeMap = new Map(); // tocParentGroup object -> tocNode

  for (const bt of builtTexts) {
    const { data, sec } = bt;
    const entryLabel = data.label && data.title && data.label !== data.title
      ? `${data.label}. ${data.title}`
      : data.title;

    // Collect in-chapter H3+ subheadings as child TOC entries if this chapter is top-level (depth 0)
    // and not already nested under a parent group with sibling chapters
    const subNodes = [];
    if ((data.depth || 0) === 0 && !sec.tocParentGroup) {
      const headingIdxs = [];
      for (let bi = 0; bi < data.blocks.length; bi++) {
        if (data.blocks[bi].kind === 'h') headingIdxs.push(bi);
      }
      for (let hi = 0; hi < headingIdxs.length; hi++) {
        const startBi = headingIdxs[hi];
        const endBi = hi + 1 < headingIdxs.length ? headingIdxs[hi + 1] : data.blocks.length;
        let subChars = 0;
        for (let k = startBi; k < endBi; k++) {
          subChars += data.blocks[k].text ? data.blocks[k].text.length : 0;
        }
        subNodes.push({
          label: cleanHeadingTitle(data.blocks[startBi].text) || 'Section',
          textId: data.id,
          depth: 1,
          chars: Math.max(subChars, 1),
        });
      }
    }

    const node = {
      label: entryLabel,
      textId: data.id,
      depth: data.depth || 0,
      chars: data.chars,
      ...(subNodes.length ? { children: subNodes } : {}),
    };

    if (sec.isGroupHeader && sec.tocParentGroup) {
      groupNodeMap.set(sec.tocParentGroup, node);
      tocTree.push(node);
    } else if (data.depth > 0 && sec.tocParentGroup) {
      let parentNode = groupNodeMap.get(sec.tocParentGroup);
      if (!parentNode) {
        parentNode = {
          label: sec.tocParentGroup.label,
          textId: data.id,
          depth: 0,
          chars: 0,
          children: [],
          _syntheticChars: true,
        };
        groupNodeMap.set(sec.tocParentGroup, parentNode);
        tocTree.push(parentNode);
      }
      if (!parentNode.children) parentNode.children = [];
      parentNode.children.push(node);
      if (parentNode._syntheticChars) {
        parentNode.chars += data.chars;
      }
    } else {
      tocTree.push(node);
    }
  }
  for (const n of tocTree) {
    if ('_syntheticChars' in n) delete n._syntheticChars;
  }

  const firstBody = builtTexts.find((t) => t.data.matter === 'body') || builtTexts[0];
  const startTextId = firstBody ? firstBody.data.id : null;

  const pages = Math.max(20, Math.round(totalWords / 275));
  const format = pages < 120 ? 'slim paperback' : pages > 450 ? 'hardback' : 'trade paperback';
  const cleanSubjects = [...new Set((subjects || []).map(collapseProseWhitespace).filter(Boolean))];
  const cleanTags = [...new Set((tags || []).map(collapseProseWhitespace).filter(Boolean))];
  const optCollections = Array.isArray(options.collections) ? options.collections : [];
  const cleanCollections = [...new Set([...collections, ...optCollections].map(collapseProseWhitespace).filter(Boolean))];
  const kind = inferKind(cleanTitle, cleanSubjects, builtTexts.map((t) => t.data));
  const coverEdge = cover ? extractCoverEdgeColor(cover.buffer, cover.ext) : null;
  const coverSpineColor = coverEdge?.color || (cover && !coverEdge?.decoded ? extractDominantSpineColor(cover.buffer, cover.ext) : null);
  const { spineColor, heightMm, spineMm } = deterministicShelfStyle(workId, cleanTitle, pages, coverSpineColor);
  const textIds = builtTexts.map((t) => t.data.id);
  const workDir =
    (overallTotalBlocks > 0 && overallRtlBlocks / overallTotalBlocks >= 0.5) ||
    detectDirection(cleanTitle, '', rawLang) === 'rtl'
      ? 'rtl'
      : 'ltr';

  const workMeta = {
    id: workId,
    title: cleanTitle,
    short,
    ...(subtitle ? { subtitle: collapseProseWhitespace(subtitle) } : {}),
    author: parsedAuthor.author,
    authorSort: parsedAuthor.authorSort,
    ...(translator ? { translator: parseAuthor(translator).author } : {}),
    year: typeof year === 'number' && Number.isFinite(year) ? year : null,
    yearLabel: yearLabel || (typeof year === 'number' && Number.isFinite(year) ? (year < 0 ? `${Math.abs(year)} BC` : String(year)) : ''),
    language,
    originalLanguage: language,
    dir: workDir,
    kind,
    subjects: cleanSubjects,
    tags: cleanTags,
    collections: cleanCollections,
    motifs: [],
    acquired: todayIso(),
    lastOpened: null,
    status: 'unread',
    progress: 0,
    timesRead: 0,
    note: collapseProseWhitespace(note || ''),
    edition,
    sourceFormat,
    sourceFilename: filename,
    sourceHash,
    fingerprint: computeFingerprint(cleanTitle, parsedAuthor.author),
    pages,
    format,
    spineColor,
    ...(coverEdge?.decoded ? { coverEdgeColor: coverEdge.color } : {}),
    heightMm,
    spineMm,
    rights,
    quotable: true,
    startTextId,
    toc: tocTree,
    textIds,
    ...(extraMeta && typeof extraMeta === 'object' ? extraMeta : {}),
  };

  return writeImportedWork(archiveDir, {
    workMeta,
    sourceBuffer,
    sourceExt,
    cover,
    assets,
    builtTexts: builtTexts.map(({ filename: fn, data }) => ({ filename: fn, data })),
    onBeforeWrite: options.onBeforeWrite,
    onCommit: options.onCommit,
    signal: options.signal,
    builtOnly: options.builtOnly,
  });
}

export { safeResolve, ensureDir, atomicWriteFile, atomicWriteJson, slugify, todayIso, wordCount };
