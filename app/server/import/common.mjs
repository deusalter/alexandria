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
import {
  IMPORT_LIMITS,
  decodeXmlBuffer,
  looksLikeSvgBuffer,
  assertSafeXml,
  assertSafeDomDepth,
} from '../import-guard.mjs';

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
  return String(text || '').replace(/\u00AD/g, '');
}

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

export function parseAuthor(rawCreator, explicitSort = '') {
  let clean = collapseProseWhitespace(rawCreator || '');
  if (!clean) return { author: 'Unknown', authorSort: 'Unknown' };
  clean = clean
    .replace(/,?\s*\(?\b\d{3,4}\??\s*[-–—]\s*\d{0,4}\??\)?\s*\.?$/g, '')
    .replace(/,?\s*\b(?:fl\.|b\.|d\.|ca?\.)\s*\d{3,4}.*$/i, '')
    .replace(/,\s*$/, '')
    .trim();

  const sortOverride = collapseProseWhitespace(explicitSort || '');
  const commaIdx = clean.indexOf(',');
  if (commaIdx > 0) {
    const last = clean.slice(0, commaIdx).trim();
    const rest = clean.slice(commaIdx + 1).trim();
    if (rest && !/^(Jr\.?|Sr\.?|II|III|IV|Esq\.?)$/i.test(rest)) {
      return {
        author: `${rest} ${last}`.replace(/\s+/g, ' ').trim(),
        authorSort: sortOverride || `${last}, ${rest}`,
      };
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

  // 1. If exact same source file is already in books/, reuse its workId (unless forceNewId is requested).
  if (cleanHash && !options.forceNewId) {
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
  'short',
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
  'spineColor',
  'format',
  'rights',
  'quotable',
];

const PRESERVED_USER_LIST_FIELDS = ['subjects', 'tags', 'collections', 'motifs'];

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

export async function writeImportedWork(archiveDir, {
  workMeta,
  sourceBuffer,
  sourceExt = '.epub',
  cover = null, // { ext, buffer, width?, height? }
  assets = [],  // [{ filename, buffer }]
  builtTexts = [], // [{ filename, data }]
}) {
  const workId = workMeta.id;
  const bookDir = safeResolve(archiveDir, 'books', workId);
  const textDir = safeResolve(bookDir, 'text');
  await ensureDir(textDir);

  if (sourceBuffer && sourceBuffer.length > 0) {
    const cleanExt = sourceExt.startsWith('.') ? sourceExt.toLowerCase() : `.${sourceExt.toLowerCase()}`;
    await atomicWriteFile(safeResolve(bookDir, `source${cleanExt}`), sourceBuffer);
  }

  if (cover && cover.buffer && cover.ext) {
    const coverFile = `cover${cover.ext.startsWith('.') ? cover.ext : `.${cover.ext}`}`;
    await atomicWriteFile(safeResolve(bookDir, coverFile), cover.buffer);
    workMeta.cover = {
      file: coverFile,
      width: cover.width ?? null,
      height: cover.height ?? null,
    };
  }

  const writtenAssets = new Set();
  if (assets.length > 0) {
    const assetsDir = safeResolve(bookDir, 'assets');
    await ensureDir(assetsDir);
    for (const a of assets) {
      writtenAssets.add(a.filename);
      await atomicWriteFile(safeResolve(assetsDir, a.filename), a.buffer);
    }
    try {
      const existingAssets = await fs.readdir(assetsDir);
      for (const f of existingAssets) {
        if (!writtenAssets.has(f)) {
          await fs.unlink(safeResolve(assetsDir, f));
        }
      }
    } catch {
      // ignore cleanup errors
    }
  }

  const writtenFiles = new Set();
  for (const t of builtTexts) {
    writtenFiles.add(t.filename);
    await atomicWriteJson(safeResolve(textDir, t.filename), t.data);
  }

  try {
    const existing = await fs.readdir(textDir);
    for (const f of existing) {
      if (f.endsWith('.json') && !writtenFiles.has(f)) {
        await fs.unlink(safeResolve(textDir, f));
      }
    }
  } catch {
    // ignore cleanup errors
  }

  const metaPath = safeResolve(bookDir, 'meta.json');
  let existingMeta = null;
  try {
    existingMeta = await readJsonIfExists(metaPath, null);
  } catch {
    existingMeta = null;
  }
  const finalMeta = existingMeta ? mergePreservedUserMeta(existingMeta, workMeta) : workMeta;

  await atomicWriteJson(metaPath, finalMeta);
  return { work: finalMeta, texts: builtTexts.map((t) => t.data.id) };
}

export { safeResolve, ensureDir, atomicWriteFile, atomicWriteJson, slugify, todayIso, wordCount };
