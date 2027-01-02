import fs from 'node:fs/promises';
import path from 'node:path';
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';
import hyphenEnUs from 'hyphen/en-us/index.js';
import * as pdfjsLib from 'pdfjs-dist/legacy/build/pdf.mjs';
import { extractPdfDescription } from './description.mjs';
import {
  httpError,
  stripSoftHyphens,
  collapseProseWhitespace,
  normalizeLanguage,
  detectDirection,
  countTextWords,
  parseAuthor,
  parseShortTitle,
  inferKind,
  deterministicShelfStyle,
  computeSourceHash,
  computeFingerprint,
  makeWorkSlug,
  resolveAvailableWorkId,
  normalizeRanges,
  writeImportedWork,
  safeResolve,
  todayIso,
} from './common.mjs';
import { isScan, readScan, partsOfScan } from './pdf-scan.mjs';
import { drawnOn } from './pdf-drawn.mjs';
import { findTables, goOnOverPages, mayHoldTable, partedByLines, raised, ruler, wordsOf as wordsOfTable } from './pdf-tables.mjs';
import { findFigures, isFigureCaption } from './pdf-figures.mjs';
import { promotePlainChapterHeadings } from './plain-chapters.mjs';

const require = createRequire(import.meta.url);
const { hyphenateSync } = hyphenEnUs;
const PDFJS_ROOT = path.dirname(require.resolve('pdfjs-dist/package.json'));
const STANDARD_FONT_DATA_URL = pathToFileURL(path.join(PDFJS_ROOT, 'standard_fonts')).href.replace(/\/?$/, '/');
const CMAP_URL = pathToFileURL(path.join(PDFJS_ROOT, 'cmaps')).href.replace(/\/?$/, '/');

const SCANNED_NOTICE =
  'This PDF appears to be scanned pages with no text layer. View the original pages alongside to read it.';

// Prefixes that stay hyphenated unconditionally when broken across lines.
const KEEP_HYPHEN_PREFIXES = new Set([
  'self', 'well', 'non', 'multi', 'anti', 'semi', 'quasi', 'vice', 'cross',
]);

// Ambiguous short prefixes (co-, re-, pre-, post-) that stay hyphenated only before
// specific roots or when the compound also appears mid-line in the document.
const CONDITIONAL_HYPHEN_PREFIXES = new Set(['co', 're', 'pre', 'post']);
const CONDITIONAL_HYPHEN_ROOTS = {
  co: /^(?:author|authors|authored|operate|operation|operative|occur|occurrence|training|trained|exist|ordinate|working|worker|design|evolution|opt|own)/i,
  re: /^(?:enter|entering|use|used|using|train|training|trained|evaluate|evaluation|order|ordering|read|reading|write|writing|run|running|index|encode|examine|establish|enact|emerge|educate|align|apply|assign|attach|create|cycle)/i,
  pre: /^(?:train|training|trained|process|processing|processed|exist|existing|order|compute|computed|computed|condition|defined|determine|eminent|empt|face|fill|fix|heat|load|pack|paid|print|release|requisite|school|set|test|trial|war)/i,
  post: /^(?:process|processing|processed|train|training|trained|modern|war|doctoral|doc|graduate|script|hoc|mortem|industrial|colonial|structural|operative|partum|test|trial|fix)/i,
};

const BOLD_FONT_RE =
  /(?:bold|black|heavy|demi|semibold|extrabold|ultrabold|medi(?:um)?|cmbx|ptmb|phvb|utmr?b|nimbusrom.*medi|sfbx|lmbx|bx\d{2,4}|[-_]b$|[-_]bd$)/i;
const ITALIC_FONT_RE =
  /(?:italic|oblique|slant|ital|cmti|cmsl|sfti|sfsl|lmti|ptmri|phvro|nimbusrom.*ital|[-_]it$|[-_]i$|ti\d{2,4}$)/i;

const FOOTNOTE_MARK_RE = /^(?:\d{1,3}|[*∗†‡§¶])$/;
const FOOTNOTE_LINE_RE = /^(\d{1,3}|[*∗†‡§¶])(?:[.)]?\s+)(.+)$/;
const CAPTION_START_RE = /^(?:figure|fig\.|table|algorithm|listing|plate|chart|box)\s+\d/i;
const BULLET_START_RE = /^[•◦▪▫‣⁃]\s+/;
// What stands before a point of a list, but may as well be the end of a sentence ("… the last of the\n12. He") or a dash in one.
const LIST_MARK_RE = /^(?:[–—*-]\s+|\(?(?:\d{1,3}|[a-z]|[ivxl]{2,5})[.)]\s+)/i;

function classifyFontStyle(fontName, fontObj, styleObj) {
  const rawName = String(fontObj?.name || fontName || '').replace(/^[A-Z]{6}\+/, '');
  const bold = Boolean(fontObj?.bold || fontObj?.black || BOLD_FONT_RE.test(rawName));
  const italic = Boolean(fontObj?.italic || ITALIC_FONT_RE.test(rawName));
  const mono = Boolean(
    styleObj?.fontFamily === 'monospace' ||
    /(?:mono|courier|consolas|menlo|cmtt|sftt|lmtt|typewriter|code)/i.test(rawName)
  );
  return { name: rawName, bold, italic, mono };
}

function weightedMedian(pairs) {
  if (!pairs.length) return 10;
  const sorted = pairs.slice().sort((a, b) => a[0] - b[0]);
  let total = 0;
  for (const [, w] of sorted) total += w;
  if (total <= 0) return sorted[Math.floor(sorted.length / 2)][0];
  let acc = 0;
  const half = total / 2;
  for (const [val, w] of sorted) {
    acc += w;
    if (acc >= half) return val;
  }
  return sorted[sorted.length - 1][0];
}

function median(values, fallback = 0) {
  if (!values.length) return fallback;
  const s = values.slice().sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 === 0 ? (s[mid - 1] + s[mid]) / 2 : s[mid];
}

function isValidRoman(s) {
  const lower = String(s || '').toLowerCase();
  if (!lower || lower.length > 9) return false;
  return /^m{0,3}(?:cm|cd|d?c{0,3})(?:xc|xl|l?x{0,3})(?:ix|iv|v?i{0,3})$/.test(lower);
}

function extractStandalonePageNumber(text) {
  const clean = collapseProseWhitespace(text);
  if (!clean || clean.length > 24) return null;

  let m = /^(\d{1,5})$/.exec(clean);
  if (m) return m[1];

  m = /^[-–—·•\[(\s]+(\d{1,5})[-–—·•\])\s]+$/.exec(clean);
  if (m) return m[1];

  m = /^(?:page|p\.?)\s*(\d{1,5}|[ivxlcdm]{1,8})$/i.exec(clean);
  if (m && (/^\d+$/.test(m[1]) || isValidRoman(m[1]))) return m[1];

  m = /^(?:(?:page|p\.?)\s*)?(\d{1,5})\s*(?:\/|of)\s*\d{1,5}$/i.exec(clean);
  if (m) return m[1];

  m = /^[-–—\s]*([ivxlcdm]{1,8})[-–—\s]*$/i.exec(clean);
  if (m && isValidRoman(m[1])) return m[1];

  return null;
}

/** The numbers at the ends of a running head that could be the page's: "Page 3 of 12" names 3, "2 Methods 45" both. */
function edgePageNumbers(text) {
  const clean = collapseProseWhitespace(text);
  const ofAll = /(?:^|[^\d/.])(\d{1,5})\s?(?:\/|of)\s?(\d{1,5})$/i.exec(clean) || /^(?:page\s+)?(\d{1,5})\s?(?:\/|of)\s?(\d{1,5})(?![\d/.])/i.exec(clean);
  if (ofAll && Number(ofAll[1]) <= Number(ofAll[2])) return [ofAll[1]];
  return [/^(\d{1,5})\s+\S/.exec(clean)?.[1], /\S\s+(\d{1,5})$/.exec(clean)?.[1]].filter(Boolean);
}

function normalizeRunningHeaderKey(text) {
  return collapseProseWhitespace(text)
    .replace(/\b\d+\b/g, '')
    .replace(/^(?:page|p\.?)\s*[ivxlcdm]*\b/i, '')
    .replace(/[-–—·•|]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
}

function parsePdfMetadata(metaObj, filename) {
  const info = metaObj?.info || {};
  const xmp = metaObj?.metadata || null;
  const xmpAll = xmp && typeof xmp.getAll === 'function' ? xmp.getAll() : {};

  const getXmp = (...keys) => {
    for (const k of keys) {
      const val = xmp && typeof xmp.get === 'function' ? xmp.get(k) : xmpAll[k];
      if (val !== undefined && val !== null && val !== '') return val;
      const alt = xmpAll[k];
      if (alt !== undefined && alt !== null && alt !== '') return alt;
    }
    return null;
  };

  const xmpStr = (val) => {
    if (val === undefined || val === null) return '';
    if (Array.isArray(val)) return val.map((v) => String(v || '').trim()).filter(Boolean).join(', ');
    return String(val).trim();
  };

  const xmpList = (val) => {
    if (val === undefined || val === null) return [];
    if (Array.isArray(val)) return val.map((v) => collapseProseWhitespace(String(v || ''))).filter(Boolean);
    return String(val)
      .split(/[;,]/)
      .map((v) => collapseProseWhitespace(v))
      .filter(Boolean);
  };

  const INTERNAL_CODE_RE = /^[A-Z0-9]{1,6}(?:[:/_-][A-Z0-9]{1,6}){2,}$/;
  const STANDARD_TITLE_RE = /^(?:ISO|IEC|IEEE|RFC|ANSI|ASTM|DIN|NIST|FIPS|BS|EN|JIS)-\d/i;
  const isInternalCode = (s) => INTERNAL_CODE_RE.test(s) && /[0-9:/_]/.test(s) && !STANDARD_TITLE_RE.test(s);
  const NOISY_PDF_TITLE_RE = /^(?:\(?untitled\)?(?:[\s_-]*\d+)?|\(?anonymous\)?|document\d*|about:\S*|microsoft\s+(?:word|powerpoint|excel)(?:\s+-\s+.*)?|adobe\s+\w+|latex|slide\s*\d*|presentation|print\s+job|arXiv:\s*\d{4}\.\d{4,5}(?:v\d+)?(?:\s+\[[^\]]+\])?(?:\s+.*)?|\d{4}\.\d{4,5}(?:v\d+)?|https?:\/\/\S+)$/i;
  const NOISY_PDF_AUTHOR_GENERIC_RE = /^(?:user|admin|administrator|owner|author|default|unknown|\(?anonymous\)?|\(?unspecified\)?|microsoft|adobe|hp|dell|lenovo|apple|pc|macbook|desktop-[a-z0-9]+|laptop-[a-z0-9]+)$/i;
  const NOISY_PDF_AUTHOR_HANDLE_RE = /^[a-z][a-z0-9._-]*\d+[a-z0-9._-]*$/;

  let rawTitle = collapseProseWhitespace(info.Title || xmpStr(getXmp('dc:title', 'pdf:title')) || '');
  // Ignore generic placeholder titles, arXiv identifiers, internal production codes (e.g. W:CAR:MP:FP), or raw filenames with extensions so page-1 heading can shine.
  if (
    !rawTitle ||
    NOISY_PDF_TITLE_RE.test(rawTitle) ||
    isInternalCode(rawTitle) ||
    /\.(?:pdf|tex|dvi|docx?|rtf|ps)$/i.test(rawTitle)
  ) {
    rawTitle = '';
  }

  let rawAuthor = collapseProseWhitespace(info.Author || xmpStr(getXmp('dc:creator', 'pdf:author')) || '');
  if (
    rawAuthor &&
    (NOISY_PDF_AUTHOR_GENERIC_RE.test(rawAuthor) ||
      NOISY_PDF_AUTHOR_HANDLE_RE.test(rawAuthor) ||
      isInternalCode(rawAuthor))
  ) {
    rawAuthor = '';
  }
  const rawLang = collapseProseWhitespace(info.Language || xmpStr(getXmp('dc:language')) || '');

  const subjectSet = new Set();
  const addSubjects = (val) => {
    for (const s of xmpList(val)) {
      if (s && s.length <= 120) subjectSet.add(s);
    }
  };
  if (info.Subject) {
    const subj = collapseProseWhitespace(info.Subject);
    if (subj && subj.length <= 120) subjectSet.add(subj);
  }
  if (info.Keywords) addSubjects(info.Keywords);
  addSubjects(getXmp('dc:subject', 'pdf:keywords'));
  const description = extractPdfDescription(info, getXmp);

  // Never fabricate a publication year from CreationDate or ModDate!
  // Only accept an explicitly marked original publication year/date in Custom or XMP.
  let year = null;
  let yearLabel = '';
  const custom = info.Custom && typeof info.Custom === 'object' ? info.Custom : {};
  const explicitDateCandidates = [
    custom.OriginalPublicationYear,
    custom.OriginalYear,
    custom.PublicationYear,
    custom.Year,
    xmpStr(getXmp('prism:publicationDate', 'dcterms:issued', 'prism:coverDate')),
  ];
  for (const cand of explicitDateCandidates) {
    if (!cand) continue;
    const m = /\b(1[0-9]{3}|20[0-9]{2})\b/.exec(String(cand));
    if (m) {
      year = parseInt(m[1], 10);
      yearLabel = String(year);
      break;
    }
  }

  let author = 'Unknown';
  let authorSort = 'Unknown';
  if (rawAuthor) {
    if (/[;]|\band\b/i.test(rawAuthor)) {
      const parts = rawAuthor
        .split(/\s*;\s*|\s+\band\b\s+/i)
        .map((p) => collapseProseWhitespace(p))
        .filter(Boolean);
      const parsedFirst = parseAuthor(parts[0] || rawAuthor);
      author = parts.map((p) => parseAuthor(p).author).join(', ');
      authorSort = parsedFirst.authorSort;
    } else {
      const parsed = parseAuthor(rawAuthor);
      author = parsed.author;
      authorSort = parsed.authorSort;
    }
  }

  const fallbackFilenameTitle = collapseProseWhitespace(
    path.basename(filename || 'document.pdf', path.extname(filename || 'document.pdf')).replace(/[_-]+/g, ' ')
  );

  return {
    rawTitle,
    fallbackFilenameTitle: fallbackFilenameTitle || 'Untitled PDF',
    author,
    authorSort,
    rawLang,
    language: normalizeLanguage(rawLang),
    subjects: [...subjectSet],
    description,
    year,
    yearLabel,
  };
}

function isRotatedMarginItem(tx, x, y, pageW, pageH) {
  const horiz = Math.abs(tx[0]);
  const vert = Math.abs(tx[1]);
  const isVertical = vert > horiz * 1.5 && vert > 0.5;
  if (!isVertical) return false;
  // Filter rotated margin stamps (e.g. arXiv identifier along outer left/right edge).
  return x < pageW * 0.1 || x > pageW * 0.9 || y < pageH * 0.08 || y > pageH * 0.92;
}

// Group raw items on a page into visual segments (y-bands split horizontally across wide gaps).
function buildPageSegments(items) {
  if (!items.length) return [];

  // Sort by y ascending (top to bottom), then x ascending (left to right).
  const sorted = items.slice().sort((a, b) => a.y - b.y || a.x - b.x);
  const yBands = [];

  for (const it of sorted) {
    let targetBand = null;
    let bestDy = Infinity;
    for (let i = yBands.length - 1; i >= Math.max(0, yBands.length - 6); i--) {
      const band = yBands[i];
      const tol = Math.max(2.0, 0.35 * Math.min(it.height, band.height));
      const dy = Math.abs(it.y - band.y);
      if (dy <= tol && dy < bestDy) {
        bestDy = dy;
        targetBand = band;
      }
    }
    if (!targetBand) {
      yBands.push({ y: it.y, height: it.height, items: [it] });
    } else {
      targetBand.items.push(it);
      // Keep representative baseline weighted toward larger body items on the band.
      if (it.height > targetBand.height) {
        targetBand.height = it.height;
        targetBand.y = it.y;
      }
    }
  }

  // Also absorb small raised superscript items into the nearest body band right below them
  // (per-item so multiple superscripts on one author/prose row each attach to their own host).
  for (let i = 0; i < yBands.length; i++) {
    const b = yBands[i];
    const remaining = [];
    for (const it of b.items) {
      const cleanStr = it.str.trim();
      const isCandidateSup =
        cleanStr.length > 0 &&
        cleanStr.length <= 5 &&
        (FOOTNOTE_MARK_RE.test(cleanStr) || /^[(\[]?(?:\d{1,3}|[*∗†‡§¶])[)\]]?$/.test(cleanStr));

      if (!isCandidateSup) {
        remaining.push(it);
        continue;
      }

      // In columns whose lines do not stand level it is in one band with its own line already.
      const own = b.items.find((h) => h !== it && h.height * 0.85 >= it.height && h.y - it.y > 0.1 * h.height && h.y - it.y <= 0.75 * h.height && Math.abs(it.x - h.x1) <= h.height * 0.3);
      if (own) {
        it.isSuper = true;
        remaining.push(it);
        continue;
      }

      let bestHost = null;
      let bestScore = Infinity;
      for (let j = i + 1; j < Math.min(yBands.length, i + 4); j++) {
        const host = yBands[j];
        const dy = host.y - it.y;
        if (dy <= 0.1 * host.height || dy > 0.75 * host.height) continue;
        if (it.height > host.height * 0.85) continue;
        for (const hit of host.items) {
          const dx = Math.min(
            Math.abs(it.x - hit.x1),
            Math.abs(it.x1 - hit.x),
            it.x >= hit.x && it.x1 <= hit.x1 ? 0 : Infinity
          );
          if (dx <= host.height * 1.4 && dy + dx * 0.1 < bestScore) {
            bestScore = dy + dx * 0.1;
            bestHost = host;
          }
        }
      }

      if (bestHost) {
        it.isSuper = true;
        bestHost.items.push(it);
      } else {
        remaining.push(it);
      }
    }
    b.items = remaining;
  }

  const cleanBands = [];
  for (let i = 0; i < yBands.length; i++) {
    const band = yBands[i];
    if (!band.items.length) continue;
    band.items.sort((a, b) => a.x - b.x);
    // Split band into horizontal segments whenever there is a large gap (potential column gutter).
    const segments = [];
    let cur = null;
    for (const it of band.items) {
      if (!cur) {
        cur = { x0: it.x, x1: it.x1, y: band.y, height: it.height, items: [it] };
        segments.push(cur);
        continue;
      }
      const gap = it.x - cur.x1;
      const refH = Math.max(cur.height, it.height, 8);
      // Split across wide horizontal gaps (column gutters / tabular columns > 0.9 * font height, at least 7.5pt).
      // Normal word spaces are ~0.2..0.55 * font height (1.6..5.5pt).
      if (gap > Math.max(7.5, refH * 0.9)) {
        cur = { x0: it.x, x1: it.x1, y: band.y, height: it.height, items: [it] };
        segments.push(cur);
      } else {
        cur.items.push(it);
        if (it.x1 > cur.x1) cur.x1 = it.x1;
        if (it.x < cur.x0) cur.x0 = it.x;
        if (!it.isSuper && it.height > cur.height) cur.height = it.height;
      }
    }
    cleanBands.push({ y: band.y, height: band.height, segments });
  }

  cleanBands.sort((a, b) => a.y - b.y);
  return cleanBands;
}

function segmentTextLength(seg) {
  let n = 0;
  for (const it of seg.items || []) {
    if (it.str) n += it.str.trim().length;
  }
  return n;
}

function detectColumnGuttersInSubset(bodyBands, pageW) {
  if (bodyBands.length < 5) return [];

  const bodySegs = [];
  for (const b of bodyBands) {
    for (const seg of b.segments) {
      if (seg.x1 > seg.x0 + 1) bodySegs.push(seg);
    }
  }
  if (bodySegs.length < 8) return [];

  const evalGutterX = (gx) => {
    let leftCount = 0;
    let rightCount = 0;
    let leftChars = 0;
    let rightChars = 0;
    let leftProseBands = 0;
    let rightProseBands = 0;
    let crossing = 0;
    let crossingBands = 0;
    let leftWidthMax = 0;
    let rightWidthMax = 0;
    let leftMinY = Infinity, leftMaxY = -Infinity;
    let rightMinY = Infinity, rightMaxY = -Infinity;
    let maxLeftX1 = -Infinity;
    let minRightX0 = Infinity;

    for (const b of bodyBands) {
      let bandCrosses = false;
      let bandLeftChars = 0;
      let bandRightChars = 0;
      for (const seg of b.segments) {
        if (seg.x1 <= seg.x0 + 1) continue;
        if (seg.x0 < gx - 2 && seg.x1 > gx + 2) {
          crossing++;
          bandCrosses = true;
        } else if (seg.x1 <= gx + 2) {
          leftCount++;
          const c = segmentTextLength(seg);
          leftChars += c;
          bandLeftChars += c;
          leftWidthMax = Math.max(leftWidthMax, seg.x1 - seg.x0);
          if (seg.y < leftMinY) leftMinY = seg.y;
          if (seg.y > leftMaxY) leftMaxY = seg.y;
          if (seg.x1 > maxLeftX1) maxLeftX1 = seg.x1;
        } else if (seg.x0 >= gx - 2) {
          rightCount++;
          const c = segmentTextLength(seg);
          rightChars += c;
          bandRightChars += c;
          rightWidthMax = Math.max(rightWidthMax, seg.x1 - seg.x0);
          if (seg.y < rightMinY) rightMinY = seg.y;
          if (seg.y > rightMaxY) rightMaxY = seg.y;
          if (seg.x0 < minRightX0) minRightX0 = seg.x0;
        }
      }
      if (bandCrosses) crossingBands++;
      else {
        if (bandLeftChars >= 16) leftProseBands++;
        if (bandRightChars >= 16) rightProseBands++;
      }
    }

    const overlapY = Math.max(0, Math.min(leftMaxY, rightMaxY) - Math.max(leftMinY, rightMinY));
    const spanY = Math.max(1, Math.max(leftMaxY, rightMaxY) - Math.min(leftMinY, rightMinY));
    const overlapRatio = leftCount > 0 && rightCount > 0 ? overlapY / spanY : 0;
    const gapWidth = maxLeftX1 > -Infinity && minRightX0 < Infinity ? minRightX0 - maxLeftX1 : 0;

    return { leftCount, rightCount, leftChars, rightChars, leftProseBands, rightProseBands, crossing, crossingBands, leftWidthMax, rightWidthMax, overlapRatio, gapWidth };
  };

  const findBestGutter = (minX, maxX) => {
    let best = null;
    for (let gx = Math.round(minX); gx <= Math.round(maxX); gx += 2) {
      const st = evalGutterX(gx);
      if (st.leftCount < 4 || st.rightCount < 4) continue;
      if (st.overlapRatio < 0.25) continue;
      const sideMin = Math.min(st.leftCount, st.rightCount);
      const score = sideMin * 2 - st.crossing * 3;
      if (
        !best ||
        score > best.score ||
        (score === best.score && st.gapWidth > best.gapWidth)
      ) {
        best = { gx, ...st, score };
      }
    }
    if (!best) return null;
    let start = best.gx;
    let end = best.gx;
    for (let x = best.gx - 10; x <= best.gx + 10; x += 1) {
      const st = evalGutterX(x);
      if (st.crossing <= best.crossing && Math.min(st.leftCount, st.rightCount) >= Math.min(best.leftCount, best.rightCount) - 1) {
        if (x < start) start = x;
        if (x > end) end = x;
      }
    }
    const center = (start + end) / 2;
    return { gx: center, ...evalGutterX(center), corridorW: end - start };
  };

  // 1. Check 3-column layout: two gutters near 1/3 and 2/3 of page width
  const g3a = findBestGutter(pageW * 0.27, pageW * 0.42);
  const g3b = findBestGutter(pageW * 0.58, pageW * 0.73);
  if (g3a && g3b && g3b.gx - g3a.gx >= pageW * 0.20) {
    let c0 = 0, c1 = 0, c2 = 0, crossingAny = 0;
    let c0Chars = 0, c1Chars = 0, c2Chars = 0;
    let c0ProseBands = 0, c1ProseBands = 0, c2ProseBands = 0, crossingBands3 = 0;
    let c0MinY = Infinity, c0MaxY = -Infinity;
    let c1MinY = Infinity, c1MaxY = -Infinity;
    let c2MinY = Infinity, c2MaxY = -Infinity;
    let c0MaxX = -Infinity, c1MinX = Infinity, c1MaxX = -Infinity, c2MinX = Infinity;

    for (const b of bodyBands) {
      let bCross = false;
      let b0 = 0, b1 = 0, b2 = 0;
      for (const seg of b.segments) {
        if (seg.x1 <= seg.x0 + 1) continue;
        const crossA = seg.x0 < g3a.gx - 2 && seg.x1 > g3a.gx + 2;
        const crossB = seg.x0 < g3b.gx - 2 && seg.x1 > g3b.gx + 2;
        const chars = segmentTextLength(seg);
        if (crossA || crossB) {
          crossingAny++;
          bCross = true;
        } else if (seg.x1 <= g3a.gx + 2) {
          c0++; c0Chars += chars; b0 += chars;
          if (seg.y < c0MinY) c0MinY = seg.y;
          if (seg.y > c0MaxY) c0MaxY = seg.y;
          if (seg.x1 > c0MaxX) c0MaxX = seg.x1;
        } else if (seg.x0 >= g3a.gx - 2 && seg.x1 <= g3b.gx + 2) {
          c1++; c1Chars += chars; b1 += chars;
          if (seg.y < c1MinY) c1MinY = seg.y;
          if (seg.y > c1MaxY) c1MaxY = seg.y;
          if (seg.x0 < c1MinX) c1MinX = seg.x0;
          if (seg.x1 > c1MaxX) c1MaxX = seg.x1;
        } else if (seg.x0 >= g3b.gx - 2) {
          c2++; c2Chars += chars; b2 += chars;
          if (seg.y < c2MinY) c2MinY = seg.y;
          if (seg.y > c2MaxY) c2MaxY = seg.y;
          if (seg.x0 < c2MinX) c2MinX = seg.x0;
        }
      }
      if (bCross) crossingBands3++;
      else {
        if (b0 >= 14) c0ProseBands++;
        if (b1 >= 14) c1ProseBands++;
        if (b2 >= 14) c2ProseBands++;
      }
    }

    const totalNonCross = c0 + c1 + c2;
    const crossRatio = crossingAny / Math.max(1, bodySegs.length);
    const crossBandRatio = crossingBands3 / Math.max(1, bodyBands.length);
    const gapA = c0MaxX > -Infinity && c1MinX < Infinity ? c1MinX - c0MaxX : 0;
    const gapB = c1MaxX > -Infinity && c2MinX < Infinity ? c2MinX - c1MaxX : 0;
    const yOv01 = Math.max(0, Math.min(c0MaxY, c1MaxY) - Math.max(c0MinY, c1MinY));
    const yOv12 = Math.max(0, Math.min(c1MaxY, c2MaxY) - Math.max(c1MinY, c2MinY));
    const ySpan = Math.max(1, Math.max(c0MaxY, c1MaxY, c2MaxY) - Math.min(c0MinY, c1MinY, c2MinY));
    // Require real prose lines in all three columns (never split short chart/table numbers or author blocks)
    const minColChars = Math.min(c0Chars, c1Chars, c2Chars);

    if (
      c0 >= 4 && c1 >= 4 && c2 >= 4 &&
      c0ProseBands >= 4 && c1ProseBands >= 4 && c2ProseBands >= 4 &&
      totalNonCross >= 14 &&
      minColChars >= 65 &&
      crossRatio <= 0.40 &&
      crossBandRatio <= 0.45 &&
      (gapA >= 5 || g3a.corridorW >= 6) &&
      (gapB >= 5 || g3b.corridorW >= 6) &&
      yOv01 / ySpan >= 0.25 &&
      yOv12 / ySpan >= 0.25
    ) {
      return [g3a.gx, g3b.gx];
    }
  }

  // 2. Check 2-column layout near center [0.34W, 0.68W]
  const g2 = findBestGutter(pageW * 0.34, pageW * 0.68);
  if (
    g2 &&
    g2.leftCount >= 4 &&
    g2.rightCount >= 4 &&
    g2.leftProseBands >= 4 &&
    g2.rightProseBands >= 4 &&
    g2.leftChars >= 80 &&
    g2.rightChars >= 80 &&
    g2.crossing / Math.max(1, bodySegs.length) <= 0.30 &&
    g2.crossingBands / Math.max(1, bodyBands.length) <= 0.45 &&
    g2.leftWidthMax >= pageW * 0.16 &&
    g2.rightWidthMax >= pageW * 0.16 &&
    g2.overlapRatio >= 0.25
  ) {
    const gaps = [];
    for (const band of bodyBands) {
      let maxL = -Infinity;
      let minR = Infinity;
      let crosses = false;
      for (const seg of band.segments) {
        if (seg.x0 < g2.gx - 3 && seg.x1 > g2.gx + 3) { crosses = true; break; }
        if (seg.x1 <= g2.gx + 3) maxL = Math.max(maxL, seg.x1);
        else if (seg.x0 >= g2.gx - 3) minR = Math.min(minR, seg.x0);
      }
      if (!crosses && maxL > -Infinity && minR < Infinity) {
        gaps.push(minR - maxL);
      }
    }
    const medGap = gaps.length ? median(gaps, 0) : g2.gapWidth;
    if (medGap >= 7 || g2.corridorW >= 7) {
      return [g2.gx];
    }
  }

  return [];
}

// Detect 2-column or 3-column layout across body segments.
// Also checks contiguous narrow-segment prose sub-regions so pages mixing a full-width table with
// 3-column prose detect all 3 columns, without misclassifying single-column papers or 2-column papers with charts.
function detectColumnGutters(bands, pageW, pageH) {
  const bodyBands = bands.filter((b) => b.y > pageH * 0.055 && b.y < pageH * 0.945);
  if (bodyBands.length < 6) return [];

  const whole = detectColumnGuttersInSubset(bodyBands, pageW);
  if (whole.length === 2) return whole;

  // Check ONLY contiguous vertical blocks of narrow prose bands
  // so tables, author blocks, or figure labels on single-column / 2-column pages never trigger false splits.
  const findContiguousNarrowRegion = (maxSegWidthRatio, wantCols, minBands) => {
    const isWide = (b) => b.segments.some((s) => s.x1 - s.x0 > pageW * maxSegWidthRatio);
    let bestG = [];
    let bestBands = [];
    let cur = [];

    const flush = () => {
      if (cur.length >= minBands) {
        const g = detectColumnGuttersInSubset(cur, pageW);
        if (g.length === wantCols - 1 && cur.length > bestBands.length) {
          bestG = g;
          bestBands = cur.slice();
        }
      }
      cur = [];
    };

    for (const b of bodyBands) {
      if (isWide(b)) flush();
      else cur.push(b);
    }
    flush();
    return { gutters: bestG, bandCount: bestBands.length, bands: bestBands };
  };

  // Prefer 3-column prose if a substantial contiguous region (>= 7 bands) clearly has 3 dense prose columns
  // (handles IRS p501 p.5 & p.12 where a 2-column table sits above 3-column prose, without overriding BERT p.16 charts).
  const r3 = findContiguousNarrowRegion(0.36, 3, 7);
  if (r3.gutters.length === 2) {
    // Verify it isn't just a short chart/figure on a dominant 2-column paper (like BERT p.16)
    const isDominantCenteredTwoCol =
      whole.length === 1 &&
      whole[0] >= pageW * 0.44 &&
      whole[0] <= pageW * 0.56 &&
      r3.bandCount < 10;
    if (!isDominantCenteredTwoCol) return r3.gutters;
  }

  if (whole.length) return whole;

  // Fall back to a contiguous 2-column prose sub-region (e.g. BERT p.15 with Figure 4 in top 60% + 2-col prose below)
  // requiring dense prose in both columns so tables/author blocks on single-column papers never trigger false splits.
  const r2 = findContiguousNarrowRegion(0.50, 2, 6);
  if (r2.gutters.length === 1) {
    const gx = r2.gutters[0];
    let lc = 0, rc = 0, lch = 0, rch = 0;
    for (const b of r2.bands) {
      for (const s of b.segments) {
        if (s.x1 <= gx + 2) { lc++; lch += segmentTextLength(s); }
        else if (s.x0 >= gx - 2) { rc++; rch += segmentTextLength(s); }
      }
    }
    if (lc >= 5 && rc >= 5 && lch >= 150 && rch >= 150 && lch / lc >= 20 && rch / rc >= 20) {
      return r2.gutters;
    }
  }

  const itemGutter = detectItemLevelTwoColGutter(bodyBands, pageW);
  if (itemGutter.length) return itemGutter;

  return [];
}

// Fallback for compact or scanned two-column pages where the center gutter is narrower than
// the 7.5pt coarse segment gap (e.g. octavo scans at 5pt type with a 4.5-6pt gutter, or pages
// with a thin vertical column rule that OCR turns into microscopic single-character specks).
// Requires a straight vertical corridor across body items and a consistent right-column margin
// so single-column justified pages never trigger.
function isGutterRuleSpeck(it, bodyH) {
  const s = (it.str || '').trim();
  return s.length <= 1 && it.height < bodyH * 0.35 && (it.x1 - it.x) < Math.max(2, bodyH * 0.35);
}

function hasWrappedProseColumn(colLines, bodyH) {
  if (colLines.length < 5) return false;
  const x1s = colLines.map((l) => l.x1).sort((a, b) => a - b);
  const colRightEdge = x1s[Math.min(x1s.length - 1, Math.floor(x1s.length * 0.85))];
  const maxStep = Math.max(bodyH * 2.5, 16);
  let pairs = 0;
  let wraps = 0;
  for (let i = 0; i + 1 < colLines.length; i++) {
    const a = colLines[i];
    const b = colLines[i + 1];
    if (b.y - a.y <= 0 || b.y - a.y > maxStep) continue;
    pairs++;
    if (/[.!?:;]["'”’)\]]*$/.test(a.text)) continue;
    const continues = /\p{L}[-\u00AD\u2010\u2011]$/u.test(a.text) || /^\p{Ll}/u.test(b.text);
    if (!continues) continue;
    // Genuine wrapped prose: the next line's first word would not fit at the end of this line.
    if (a.x1 + bodyH * 0.3 + b.firstWordW > colRightEdge - bodyH * 0.5) {
      wraps++;
    }
  }
  return pairs >= 4 && wraps >= Math.max(2, Math.ceil(pairs * 0.15));
}

function summarizeColumnLine(items, y) {
  const ordered = items.slice().sort((a, b) => a.x - b.x);
  const text = ordered.map((it) => (it.str || '').trim()).filter(Boolean).join(' ');
  const x0 = ordered[0].x;
  const x1 = Math.max(...ordered.map((it) => it.x1));
  const firstWord = text.split(/\s+/)[0] || '';
  const firstItem = ordered[0];
  const firstItemStr = (firstItem.str || '').trim();
  const firstWordW = firstItemStr === firstWord
    ? Math.max(0, firstItem.x1 - firstItem.x)
    : firstWord.length * ((x1 - x0) / Math.max(1, text.length));
  return { y, x0, x1, text, firstWordW };
}

function detectItemLevelTwoColGutter(bodyBands, pageW) {
  if (bodyBands.length < 10) return [];
  const heights = [];
  for (const b of bodyBands) {
    for (const seg of b.segments) {
      for (const it of seg.items || []) {
        if ((it.str || '').trim().length >= 2 && it.height > 1) heights.push(it.height);
      }
    }
  }
  const bodyH = median(heights, 10);

  const rows = bodyBands.map((b) => ({
    y: b.y,
    items: b.segments.flatMap((s) => s.items || []).filter((it) => !isGutterRuleSpeck(it, bodyH)),
  })).filter((r) => r.items.length >= 2);
  if (rows.length < 10) return [];

  let best = null;
  for (let gx = Math.round(pageW * 0.38); gx <= Math.round(pageW * 0.62); gx += 1) {
    let both = 0;
    let cross = 0;
    const gaps = [];
    const rightStarts = [];
    for (const row of rows) {
      let lChars = 0;
      let rChars = 0;
      let maxL = -Infinity;
      let minR = Infinity;
      let crosses = false;
      for (const it of row.items) {
        if (it.x < gx - 1 && it.x1 > gx + 1) { crosses = true; break; }
        if (it.x1 <= gx + 1) {
          lChars += (it.str || '').trim().length;
          if (it.x1 > maxL) maxL = it.x1;
        } else if (it.x >= gx - 1) {
          rChars += (it.str || '').trim().length;
          if (it.x < minR) minR = it.x;
        }
      }
      if (crosses) { cross++; continue; }
      if (lChars >= 10 && rChars >= 10 && maxL > -Infinity && minR < Infinity) {
        both++;
        gaps.push(minR - maxL);
        rightStarts.push(minR);
      }
    }
    if (both < 8 || cross / rows.length > 0.15) continue;
    const score = both * 2 - cross * 4;
    if (!best || score > best.score) {
      best = { gx, both, cross, total: rows.length, medGap: median(gaps, 0), rightStarts, score };
    }
  }
  if (!best) return [];

  const rMed = median(best.rightStarts, 0);
  const rAligned = best.rightStarts.filter((x) => Math.abs(x - rMed) <= Math.max(8, bodyH * 1.8)).length / best.rightStarts.length;
  if (
    best.medGap >= Math.max(2.5, bodyH * 0.55) &&
    rAligned >= 0.65 &&
    best.both / best.total >= 0.45
  ) {
    const leftEnds = [];
    const leftLines = [];
    const rightLines = [];
    const wordGaps = [];
    for (const row of rows) {
      const lItems = [];
      const rItems = [];
      let crosses = false;
      for (const it of row.items) {
        if (it.x < best.gx - 1 && it.x1 > best.gx + 1) { crosses = true; break; }
        if (it.x1 <= best.gx + 1) lItems.push(it);
        else if (it.x >= best.gx - 1) rItems.push(it);
      }
      if (crosses) continue;
      const collectGaps = (list) => {
        if (list.length < 2) return;
        const ord = list.slice().sort((a, b) => a.x - b.x);
        for (let k = 1; k < ord.length; k++) {
          const d = ord[k].x - ord[k - 1].x1;
          if (d > 0.3 && d < bodyH * 1.2) wordGaps.push(d);
        }
      };
      collectGaps(lItems);
      collectGaps(rItems);
      if (lItems.length) {
        const s = summarizeColumnLine(lItems, row.y);
        leftLines.push(s);
        leftEnds.push(s.x1);
      }
      if (rItems.length) {
        rightLines.push(summarizeColumnLine(rItems, row.y));
      }
    }
    // A real column gutter must be strictly wider than the page's normal word space
    // (rejects accidental vertical rivers of spaces in repeated single-column lines).
    const medWordGap = wordGaps.length ? median(wordGaps, 0) : 0;
    if (medWordGap > 0 && best.medGap < medWordGap * 1.25) {
      return [];
    }
    // Require wrapped prose in both columns so term/meaning tables, filled-in forms,
    // and verse with a narrow caesura stay row by row.
    if (!hasWrappedProseColumn(leftLines, bodyH) || !hasWrappedProseColumn(rightLines, bodyH)) {
      return [];
    }
    const lMed = median(leftEnds, best.gx);
    const out = [(lMed + rMed) / 2];
    out.itemLevelGap = best.medGap;
    return out;
  }
  return [];
}

function splitSegmentsAtGutters(bands, gutters) {
  if (!gutters.length || !gutters.itemLevelGap) return;
  const minGutterGap = Math.max(2.5, gutters.itemLevelGap * 0.68);
  const heights = [];
  for (const b of bands) {
    for (const seg of b.segments) {
      for (const it of seg.items || []) {
        if ((it.str || '').trim().length >= 2 && it.height > 1) heights.push(it.height);
      }
    }
  }
  const bodyH = median(heights, 10);

  for (const band of bands) {
    const nextSegs = [];
    for (const seg of band.segments) {
      const spanned = gutters.filter((g) => seg.x0 < g - 1 && seg.x1 > g + 1);
      if (!spanned.length) {
        nextSegs.push(seg);
        continue;
      }
      const items = seg.items || [];
      const nonSpecks = items.filter((it) => !isGutterRuleSpeck(it, bodyH)).sort((a, b) => a.x - b.x);
      const realCrosses = spanned.some((g) =>
        nonSpecks.some((it) => it.x < g - 1.5 && it.x1 > g + 1.5)
      );
      if (realCrosses) {
        nextSegs.push(seg);
        continue;
      }
      // Split only where this band's own space at the gutter is about as wide as the gutter
      // and wider than a normal word space on the same line, so full-width lines whose word
      // space happens to fall on the gutter stay whole.
      const g = spanned[0];
      let maxL = -Infinity;
      let minR = Infinity;
      const sideGaps = [];
      let prev = null;
      for (const it of nonSpecks) {
        if (it.x1 <= g + 1.5) {
          if (prev && prev.x1 <= g + 1.5 && it.x > prev.x1 + 0.3) sideGaps.push(it.x - prev.x1);
          if (it.x1 > maxL) maxL = it.x1;
        } else if (it.x >= g - 1.5) {
          if (prev && prev.x >= g - 1.5 && it.x > prev.x1 + 0.3) sideGaps.push(it.x - prev.x1);
          if (it.x < minR) minR = it.x;
        }
        prev = it;
      }
      const bandGap = maxL > -Infinity && minR < Infinity ? minR - maxL : 0;
      const medWordGap = sideGaps.length ? median(sideGaps, 0) : 0;
      if (bandGap < minGutterGap || (medWordGap > 0 && bandGap < medWordGap * 1.05)) {
        nextSegs.push(seg);
        continue;
      }
      const buckets = Array.from({ length: gutters.length + 1 }, () => []);
      for (const it of items) {
        const cx = (it.x + it.x1) / 2;
        if (isGutterRuleSpeck(it, bodyH) && spanned.some((gx) => Math.abs(cx - gx) <= Math.max(3, bodyH * 0.6))) {
          continue;
        }
        let ci = gutters.length;
        for (let k = 0; k < gutters.length; k++) {
          if (cx <= gutters[k]) { ci = k; break; }
        }
        buckets[ci].push(it);
      }
      for (const bItems of buckets) {
        if (!bItems.length) continue;
        bItems.sort((a, b) => a.x - b.x);
        const x0 = Math.min(...bItems.map((it) => it.x));
        const x1 = Math.max(...bItems.map((it) => it.x1));
        const height = Math.max(...bItems.map((it) => it.height));
        nextSegs.push({ x0, x1, y: band.y, height, items: bItems });
      }
    }
    band.segments = nextSegs;
  }
}

const RTL_ITEM_CHAR_RE = /[\u0590-\u08FF\uFB50-\uFDFF\uFE70-\uFEFF]/;
const ARABIC_PRES_FORMS_RE = /[\uFB50-\uFDFF\uFE70-\uFEFF]+/g;
function normalizeArabicPresentationForms(str) {
  if (!ARABIC_PRES_FORMS_RE.test(str)) return str;
  ARABIC_PRES_FORMS_RE.lastIndex = 0;
  return str.replace(ARABIC_PRES_FORMS_RE, (m) => m.normalize('NFKC'));
}

// On a line that runs from the right a bracket is drawn with the sign of the other one, and the PDF names the sign it
// drew: "(" is read back as ")". Each is turned into its partner again.
const PARTNER = { '(': ')', ')': '(', '[': ']', ']': '[', '{': '}', '}': '{', '<': '>', '>': '<', '«': '»', '»': '«', '‹': '›', '›': '‹' };
const turnBrackets = (str) => str.replace(/[()[\]{}<>«»‹›]/g, (c) => PARTNER[c]);

/** How much speaks for a line as it is: brackets with their partner after them, and above all a mark like "א)" before it. */
function bracketsInPlace(str) {
  const open = [];
  let points = /^\s*[\p{L}\p{N}]{1,3}\)/u.test(str) ? 2 : 0;
  for (const c of str) {
    if ('([{<«‹'.includes(c)) open.push(PARTNER[c]);
    else if (PARTNER[c] && open.at(-1) === c) {
      open.pop();
      points++;
    }
  }
  return points;
}

const ARABIC_LETTER_RE = /[\u0620-\u064A\u066E-\u06D3\u06D5]/g;
const PERSIAN_RE = /[پچژگ]/g;
// Letters that neither Arabic nor Persian writes: Urdu, Kurdish, Uyghur, Pashto, Sindhi and others have them.
const OTHER_ARABIC_SCRIPT_RE = /[\u0671-\u067D\u067F-\u0685\u0687-\u0697\u0699-\u06A8\u06AA-\u06AE\u06B0-\u06BD\u06BF\u06C1-\u06CB\u06CD-\u06D3\u06D5]/g;

/**
 * The figures of Persian and Urdu that look like the Arabic ones are named as those by some fonts, and only ۴, ۵ and ۶
 * come in as themselves: "١٣٩۵". Then all of them are Persian. Where a book has the Arabic ٤, ٥ or ٦ too, those are that
 * stand in one number with a Persian one, and a number that could be either goes with by far the most.
 */
function figuresOfOneScript(lines) {
  const all = lines.map((l) => l.text || '').join('\n');
  if (!/[۴-۶]/.test(all) || !/[٠-٩]/.test(all)) return;
  const persian = (t) => t.replace(/[٠-٩]/g, (c) => String.fromCharCode(c.charCodeAt(0) + 0x90));
  const count = (re) => (all.match(re) || []).length;
  const arabic = count(/[٤-٦]/g);
  const most = count(/[۴-۶]/g) >= arabic * 4;
  for (const l of lines) if (l.text) l.text = arabic ? l.text.replace(/\p{Nd}(?:[٫٬.,:/–—-]?\p{Nd})*/gu, (n) => ((most || /[۴-۶]/.test(n)) && !/[٤-٦]/.test(n) ? persian(n) : n)) : persian(l.text);
}

/**
 * Some fonts draw Arabic letters with the signs of Urdu and Persian ones that look the same, and the PDF then names
 * those, so that a word is not found by what you type (ھ for ه, ک for ك, ی for ي). They are put right in Arabic, and ھ
 * in Persian. Urdu, Kurdish and others write these letters themselves: there nothing is changed. A few foreign names in
 * a book do not count. A last ی is left alone, so that على ("on") does not become علي. One letter stands for one.
 * Where a book mostly has the Arabic ك or ي its font names them rightly, and a ک or ی is what somebody wrote.
 */
export function normalizeArabicLookalikesInPages(pages, language) {
  const lines = pages.flatMap((p) => p.lines);
  figuresOfOneScript(lines);
  if (/^(?:ur|ps|sd|ckb|ku|ug|pa)$/i.test(language || '')) return;
  const all = lines.map((l) => l.text || '').join('\n');
  const count = (re) => (all.match(re) || []).length;
  const letters = count(ARABIC_LETTER_RE);
  if (!letters || !/[ھیک]/.test(all) || count(OTHER_ARABIC_SCRIPT_RE) > letters * 0.01) return;
  const arabic = !/^fa$/i.test(language || '') && count(PERSIAN_RE) <= letters * 0.005 && /[ةيكأإ]/.test(all);
  const inside = '(?=[\\u064B-\\u065F]*[\\u0621-\\u064Aیک])';
  const yeh = new RegExp('ی' + inside, 'g');
  const turnYeh = arabic && count(yeh) >= count(new RegExp('ي' + inside, 'g'));
  const turnKaf = arabic && count(/ک/g) >= count(/ك/g);
  for (const l of lines) {
    if (!l.text) continue;
    l.text = l.text.replace(/ھ/g, 'ه');
    if (turnYeh) l.text = l.text.replace(yeh, 'ي');
    if (turnKaf) l.text = l.text.replace(/ک/g, 'ك');
  }
}

const RTL_MARKS_RE = /^[\u0591-\u05BD\u05BF\u05C1\u05C2\u05C4\u05C5\u05C7\u0610-\u061A\u064B-\u065F\u0670\u06D6-\u06DC\u06DF-\u06E4\u06E7\u06E8\u06EA-\u06ED]+$/;
/** The order they are written in: what makes the letter (a dot of ש, a dagesh, a shadda, a hamza) before its vowel. */
const markRank = (c) => (/[\u05C1\u05C2]/.test(c) ? 0 : /[\u05BC\u0651\u0654\u0655]/.test(c) ? 1 : 2);

/**
 * The signs over and under Arabic and Hebrew letters (vowels, shadda, dagesh, the hamza of ۀ) are drawn by themselves,
 * without a width, a little higher or lower than the line. Each is written after the letter it is drawn on, and does not
 * stand among the words as a piece of its own. It begins at the left end of its letter, or a hair before it. One that
 * lies on no letter is left where it was. blanks: the spaces the page draws, which say where a word ends.
 */
export function marksOnLetters(items, blanks = []) {
  const out = [];
  const marks = [];
  const loose = new Set();
  for (const it of items) {
    const str = normalizeArabicPresentationForms(it.str).replace(/\s+/g, '');
    if (RTL_MARKS_RE.test(str) && it.width < it.height * 0.1) marks.push({ it, str, next: out.length });
    else {
      // A letter named together with its sign is turned round with it: the sign then stands before the letter.
      const turned = isRtlItem(it) && (/[\u0591-\u05C7]/.test(it.str) || /^\p{M}/u.test(str));
      out.push({ ...it, str: turned ? lettersFirst(it.str) : normalizeArabicPresentationForms(it.str).replace(/ (?=[\u064B-\u0652])/g, '') }); // ﻻ is two letters, and either can have a sign
      // One letter that is drawn after its sign is measured from the sign. A word is not, though a sign may end it.
      if (isRtlItem(it) && /^\p{M}*\p{L}\p{M}+$/u.test(str)) loose.add(out.at(-1));
    }
  }
  const letters = out.filter((it) => hasLetter(it) && RTL_ITEM_CHAR_RE.test(it.str));
  const rows = new Map();
  const put = (it) => {
    const y = Math.round(it.y);
    if (!rows.has(y)) rows.set(y, []);
    rows.get(y).push(it);
  };
  letters.forEach(put);
  const spaces = new Set(blanks.map((it) => ({ ...it })));
  spaces.forEach(put);
  const near = (it) => {
    const found = [];
    const reach = Math.ceil(it.height * 0.6);
    for (let y = Math.round(it.y) - reach; y <= Math.round(it.y) + reach; y++) for (const h of rows.get(y) || []) if (h !== it) found.push(h);
    return found;
  };
  // Such a letter lies too far to one side, and too high or too low. Its line is that of what stands beside it. Where a
  // page draws its spaces, it stands against the letter or the space before it, or against the letter after it.
  const middle = (o) => (o.x + o.x1) / 2;
  const beside = (it) => {
    const all = near(it).filter((o) => Math.abs(middle(o) - middle(it)) < it.height * 0.6 + (o.x1 - o.x + it.x1 - it.x) / 2);
    const right = all.filter((o) => middle(o) > middle(it)).sort((p, q) => p.x - q.x)[0];
    const left = all.filter((o) => middle(o) < middle(it)).sort((p, q) => q.x1 - p.x1)[0];
    return { right, left, over: right ? it.x1 - right.x : -Infinity, room: left ? it.x - left.x1 : Infinity };
  };
  const settle = (it, by) => {
    if (by < it.height * 0.6) Object.assign(it, { x: it.x - by, x1: it.x1 - by });
    loose.delete(it);
  };
  const inTurn = [...loose].sort((p, q) => q.x - p.x);
  for (const it of inTurn) {
    const { right, left } = beside(it);
    const firm = [right, left].find((o) => o && !loose.has(o));
    if (!firm || firm.y === it.y) continue;
    const y = Math.round(it.y);
    rows.set(y, rows.get(y).filter((o) => o !== it));
    it.y = firm.y;
    put(it);
  }
  for (const it of inTurn) {
    const { right, over } = beside(it);
    if (!right || loose.has(right)) continue;
    if (spaces.size ? Math.abs(over) < it.height * 0.34 : over > -0.3) settle(it, spaces.size || over > 0.5 ? over : 0);
  }
  for (const it of inTurn.reverse()) {
    if (!loose.has(it)) continue;
    const { left, room } = beside(it);
    // Where no space is drawn, room may be one between two words.
    settle(it, spaces.size && left && !spaces.has(left) && !loose.has(left) && Math.abs(room) < it.height * 0.34 ? room : 0);
  }
  if (!marks.length) return out;
  const under = (it, h, hair = it.height * 0.08) => it.x >= h.x - hair && it.x < h.x1 - it.height * 0.08;
  for (const m of marks) {
    for (const h of near(m.it)) {
      if (!spaces.has(h) && under(m.it, h) && (!m.host || Math.abs(h.y - m.it.y) < Math.abs(m.host.y - m.it.y))) m.host = h;
    }
  }
  // Most pages draw a sign right before its letter. There the order tells more than the place: Tahoma sets the signs of
  // narrow letters to the left of them.
  const before = marks.filter((m) => m.host && m.host === out[m.next]).length > marks.filter((m) => m.host && m.host === out[m.next - 1]).length * 2;
  const on = new Map();
  for (const { it, str, next, host: at } of marks) {
    const drawn = before && near(it).includes(out[next]) && under(it, out[next], it.height * 0.25);
    const host = drawn ? out[next] : at;
    if (!host) {
      out.push(it);
      continue;
    }
    const count = host.str.match(/\P{M}\p{M}*/gu).length;
    const fromLeft = Math.min(count - 1, Math.max(0, Math.floor(((it.x - host.x) / Math.max(0.1, host.x1 - host.x)) * count)));
    if (!on.has(host)) on.set(host, []);
    on.get(host).push({ str, n: isRtlItem(host) ? count - 1 - fromLeft : fromLeft });
  }
  return out.map((it) => {
    if (!on.has(it)) return it;
    const own = it.str.match(/\P{M}\p{M}*/gu);
    for (const { str, n } of on.get(it)) own[n] += str;
    return { ...it, str: own.map((l) => l[0] + [...l.slice(1)].sort((a, b) => markRank(a) - markRank(b)).join('')).join('') };
  });
}

function lettersFirst(str) {
  const turn = (_, signs, letter) => letter + [...signs].reverse().join('');
  if (/^\s*\p{M}/u.test(str)) return str.replace(/(\p{M}+)(\p{L})/gu, turn);
  // Inside a word only these are sure: the dot of a ש after another letter, and the vowel of וֹ.
  return str.replace(/(?<!ש\p{M}*)(\p{M}*[\u05C1\u05C2]\p{M}*)(ש)/gu, turn).replace(/(\u05B9)(ו)(?!\p{M})/gu, turn);
}

function isRtlItem(it) {
  if (it.dir === 'rtl') return true;
  if (it.dir === 'ltr') return false;
  return RTL_ITEM_CHAR_RE.test(it.str || '');
}

// A page that is read from the right is laid out mirrored (mirrorPage), so that its columns, margins and indents are
// found as on any other page. Where a thing really stands is kept as at and at1.
const leftOf = (it) => it.at ?? it.x;
const rightOf = (it) => it.at1 ?? it.x1;

/** Mirrors the items of a page that has more right-to-left letters than others. */
export function mirrorPage(items, pageW) {
  let right = 0;
  let left = 0;
  for (const it of items) {
    const letters = (it.str.match(/\p{L}/gu) || []).length;
    if (isRtlItem(it)) right += letters;
    else left += letters;
  }
  if (right <= left) return items;
  return items.map((it) => ({ ...it, at: it.x, at1: it.x1, x: pageW - it.x1, x1: pageW - it.x }));
}

const hasWord = (it) => /[\p{L}\p{N}]/u.test(it.str || '');
const hasLetter = (it) => /\p{L}/u.test(it.str || '');
const NUMBER_SIGN_RE = /^[.,:/%+\-٫٬]+$/;
const ARABIC_RE = /[\u0600-\u06FF\u0750-\u077F\u08A0-\u08FF\uFB50-\uFDFF\uFE70-\uFEFF]/;
const NUMBERS_ONLY_RE = /^[\p{Nd}.,:;!…/%+\-–—٪٫٬،؛؟۔ ]*\p{Nd}[\p{Nd}.,:;!…/%+\-–—٪٫٬،؛؟۔ ]*$/u;
/** Runs from the right: what is written so, but no number, whose figures stand from the left in every script. */
const runsRight = (it) => isRtlItem(it) && !NUMBERS_ONLY_RE.test(it.str || '') && !/^[٫٬]$/.test(it.str);

/** Whether two things on a line stand next to each other without a space between them. */
const touching = (a, b) => leftOf(b) - rightOf(a) < Math.max(1.2, Math.max(a.height, b.height) * 0.15);

/**
 * Numbers and Latin words on a line that is read from the right, as the page has them from left to right. What ends the
 * sentence stands before them there, and numbers with a dash or a space between them stand in turn from the right:
 * ".1918–1914" is "1914–1918." After Arabic letters a hyphen does the same; after Hebrew ones "12-15" stays together.
 * Arabic figures the PDF's reader has put in order already, but for those with a long dash right between them.
 */
function asRead(run, arabic) {
  const out = run.map((it) => ({ ...it }));
  const [, ending, rest] = /^\s*([.,:;!?…،؛؟۔]+)(?=[\p{L}\p{N}٪])(.*)$/su.exec(out[0].str) || [];
  if (ending) out[0].str = rest;
  for (const it of out) {
    if (!NUMBERS_ONLY_RE.test(it.str)) continue;
    const [, numbers, after] = /^(.*?)([.,:;!?…،؛؟۔]*\s*)$/su.exec(it.str);
    const between = isRtlItem(it) ? /(?<=[\p{Nd}%٪])([–—])(?=\p{Nd})/u : arabic ? /( *[–—] *| +[-+] +| +[،؛]| +|(?<=[\p{Nd}%٪])[-+](?=[\p{Nd}٪]))/u : /( *[–—] *| +[-+] +| +)/;
    const parts = numbers.split(between).map((part, i) => (i % 2 ? [...part].reverse().join('') : part));
    it.str = parts.reverse().join('') + after;
  }
  if (ending) out.at(-1).str += ending;
  return out;
}

/**
 * A number that comes in pieces, as one. Arial draws Persian figures with the signs of the Arabic ones, but for ۴, ۵ and
 * ۶, and the PDF then names some of a number's figures Arabic and some Persian: "۵–" stands between "١٣٩" and "١٣٩٠".
 * Put together as they stand on the page they are read like any other number. One of another size is a note's mark.
 */
function oneNumber(run) {
  if (run.length < 2 || !run.every((it) => !it.isSuper && Math.abs(it.height - run[0].height) < run[0].height * 0.1)) return run;
  // The PDF's reader has turned what is named Arabic, but for a long dash: here it is as it was drawn.
  const drawn = (it) => {
    if (!isRtlItem(it)) return it.str;
    const [, numbers, after] = /^(.*?)([.,:;!?…،؛؟۔]*)\s*$/su.exec(it.str);
    return after + numbers.split(/([-+])/).reverse().join('');
  };
  const [first, last] = [run[0], run.at(-1)];
  const whole = { ...first, str: run.map(drawn).join(''), dir: 'ltr', x: Math.min(first.x, last.x), x1: Math.max(first.x1, last.x1) };
  if (first.at !== undefined) Object.assign(whole, { at: first.at, at1: last.at1 });
  return [{ ...whole, width: whole.x1 - whole.x }];
}

/** Joins laid groups in reading order. Each item is told the room before it: { it, gap, right }. */
function inOrder(groups, right) {
  const out = [];
  groups.forEach((g, i) => {
    const prev = groups[i - 1];
    const gap = !prev ? 0 : right ? prev.x0 - g.x1 : g.x0 - prev.x1;
    g.items.forEach((e, k) => out.push(k ? e : { ...e, gap }));
  });
  return out;
}
const group = (run, items) => ({ x0: Math.min(...run.map(leftOf)), x1: Math.max(...run.map(rightOf)), items });
const alone = (it, right) => group([it], [{ it, gap: 0, right }]);

/** Whether a bracket of that kind is left without its partner in a run, read as it stands on the page. */
const lacks = (run, open) => {
  let n = 0;
  for (const c of run.map((it) => it.str).join('')) n += c === '(' ? 1 : c === ')' ? -1 : 0;
  return open ? n > 0 : n < 0;
};

/** Lays items that are read from the right. Latin words and numbers among them stay as they are. */
function layRight(asc) {
  const groups = [];
  for (let i = asc.length - 1; i >= 0; ) {
    if (runsRight(asc[i]) || !hasWord(asc[i])) {
      groups.push(alone(asc[i--], true));
      continue;
    }
    // The words stand together across spaces and signs; numbers alone only across what is written inside a number.
    let last = i;
    let letters = hasLetter(asc[i]);
    const near = asc.slice(i + 1).find(runsRight) || asc.findLast(runsRight);
    const arabic = ARABIC_RE.test(near?.str || '');
    for (let k = i - 1; k >= 0 && !runsRight(asc[k]); k--) {
      if (hasWord(asc[k])) {
        const signs = asc.slice(k + 1, last);
        const goesOn = () =>
          signs.every((it) => NUMBER_SIGN_RE.test(it.str) && !(arabic && /[-+]/.test(it.str))) &&
          asc.slice(k, last).every((it, n) => touching(it, asc[k + n + 1]));
        if (letters || hasLetter(asc[k]) || goesOn()) {
          last = k;
          letters ||= hasLetter(asc[k]);
        } else break;
      }
    }
    const run = letters ? asc.slice(last, i + 1) : oneNumber(asc.slice(last, i + 1));
    if (lacks(run, true) && asc[i + 1]?.str.trim() === ')') {
      run.push(asc[i + 1]);
      groups.pop();
    }
    groups.push(group(run, inOrder(asRead(run, arabic).map((it) => alone(it, false)), false)));
    i = last - 1;
  }
  return inOrder(groups, true);
}

/** Lays items that are read from the left. Arabic or Hebrew words among them run from the right. */
function layLeft(asc) {
  const groups = [];
  for (let i = 0; i < asc.length; ) {
    if (!isRtlItem(asc[i])) {
      groups.push(alone(asc[i++], false));
      continue;
    }
    let last = i;
    for (let k = i + 1; k < asc.length && (isRtlItem(asc[k]) || !hasLetter(asc[k])); k++) if (isRtlItem(asc[k])) last = k;
    const run = asc.slice(i, last + 1);
    if (lacks(run, false) && asc[i - 1]?.str.trim() === '(') {
      run.unshift(asc[i - 1]);
      groups.pop();
    }
    groups.push(group(run, layRight(run)));
    i = last + 1;
  }
  return inOrder(groups, false);
}

/** Speaks for a line from the right. Persian figures do, though the PDF's reader says that they run from the left. */
const ofRight = (it) => isRtlItem(it) || (/[۰-۹]/.test(it.str) && !hasLetter(it));

/** How many letters and figures of a line run from the right, how many from the left, and how many of its ends do. */
function weigh(items) {
  const words = items.filter(hasWord).sort((p, q) => leftOf(p) - leftOf(q));
  const w = { right: 0, left: 0, ends: words.length ? [words[0], words.at(-1)].filter(ofRight).length : 0 };
  for (const it of words) w[ofRight(it) ? 'right' : 'left'] += it.str.replace(/\s+/g, '').length;
  return w;
}

/** The side a line is set against in its column: 'right', 'left', or null where it fills it or stands in its middle. */
function sideOf(items, room) {
  const atLeft = Math.min(...items.map(leftOf)) - room.x0;
  const atRight = room.x1 - Math.max(...items.map(rightOf));
  const height = Math.max(...items.map((it) => it.height || 0), 8);
  if (Math.abs(atLeft - atRight) > height * 4) return atLeft > atRight ? 'right' : 'left';
  return null;
}

/** Which way a line runs where its own words leave no doubt. */
function surely(items, room) {
  const w = weigh(items);
  if (!w.right && !w.left) return null;
  const side = sideOf(items, room); // a short last line stands where its paragraph begins, whatever its words are
  if (side) return side;
  if (!w.right) return 'left';
  if (w.right >= w.left || w.ends === 2) return 'right';
  return w.ends ? null : 'left';
}

const tall = (items) => Math.max(...items.map((it) => it.height || 0), 8);
/** How far in a line begins, when it runs that way. */
const inset = (items, way, room) => (way === 'right' ? room.x1 - Math.max(...items.map(rightOf)) : Math.min(...items.map(leftOf)) - room.x0);

/** Whether two lines in turn stand as close as lines of one paragraph do. from is the one that is asked about. */
function close(rows, from, to) {
  if (!rows[from]?.length || !rows[to]?.length) return false;
  const apart = Math.abs(rows[to][0].y - rows[from][0].y);
  const height = tall(rows[from]);
  if (apart < height * 1.75) return true;
  // Double spacing, unless the lines beyond stand closer: then this is the room between two paragraphs.
  const beyond = rows[to + to - from];
  return apart < height * 2.4 && !(beyond?.length && Math.abs(beyond[0].y - rows[to][0].y) < apart * 0.9);
}

/**
 * Whether a line that is mostly Latin, with one word from the right at one end, belongs to a paragraph that runs from the
 * right: "The word is שמים", or "הספר Moby Dick"? The side it is set against tells, and so does a full stop at its right
 * end. Where it fills its column, the lines of its own paragraph do: those after it, until one is set in, or those before
 * it that fill the column too. A line alone goes by the edge it touches, and then by its many words.
 */
function standsRight(asc, room) {
  if (!room) return !/\p{L}.*[.!?…]\s*$/u.test(asc.at(-1).str);
  const side = sideOf(asc, room);
  if (side) return side === 'right';
  const last = asc.findLast((it) => it.str.trim());
  if (!runsRight(last) && /[\p{L}\p{M}\p{N}"'”’)\]][.,:;!?…]+["'”’)\]]*\s*$/u.test(asc.map((it) => it.str).join(''))) return false;
  const { rows, i } = room;
  const height = tall(asc);
  for (const step of [1, -1]) {
    for (let k = i + step; rows && close(rows, k - step, k); k += step) {
      if (step < 0 && sideOf(rows[k], room)) break;
      const way = surely(rows[k], room);
      if (!way) continue;
      const own = inset(asc, way, room);
      const its = inset(rows[k], way, room);
      if (step < 0 ? own > its + height * 0.8 : its > height * 0.8 && Math.abs(its - own) > height * 0.5 && !(close(rows, k, k + 1) && Math.abs(inset(rows[k + 1], way, room) - its) < height * 0.5)) break;
      return way === 'right';
    }
  }
  const atLeft = leftOf(asc[0]) - room.x0;
  const atRight = room.x1 - rightOf(asc.at(-1));
  if (atLeft < 2 !== atRight < 2) return atRight < 2;
  return /^\s*[.!?…،؛؟۔](?!\S)/.test(asc[0].str);
}

/** The room the words of a column take, from its left to its right as it stands on the page, and the lines in it. */
function roomOf(items, [from, to], rows) {
  const inside = items.filter((it) => hasWord(it) && it.x >= from - 2 && it.x1 <= to + 2);
  return { x0: Math.min(...inside.map(leftOf)), x1: Math.max(...inside.map(rightOf)), rows, i: 0 };
}

function orderLineItems(items, room) {
  const asc = items.slice().sort((a, b) => leftOf(a) - leftOf(b));
  const words = asc.filter(hasWord);
  // Persian figures alone, on a page that is read from the right.
  if (asc[0]?.at !== undefined && words.length && words.every(ofRight)) return layRight(asc);
  if (!words.some(isRtlItem)) return layLeft(asc);
  // A line that begins and ends with such words runs their way, however much Latin stands between.
  const { right, left, ends } = weigh(asc);
  const fromRight = right >= left || ends === 2 || (ends === 1 && asc[0].at !== undefined && standsRight(asc, room));
  return fromRight ? layRight(asc) : layLeft(asc);
}

// Convert a list of items on one visual line into clean text + inline em/strong spans + superscript markers.
export function buildLineFromItems(items, fontStyles, pageNum, colIndex, colBounds, room = null) {
  const table = items.find((it) => it.table)?.table;
  if (table) return { page: pageNum, col: colIndex, colX0: colBounds[0], colX1: colBounds[1], x0: table.x0, x1: table.x1, y: items[0].y, height: table.height, text: '\uE000', em: [], strong: [], supers: [], table, mixed: items.some((it) => !it.table) };
  const sorted = orderLineItems(items, room);
  let text = '';
  const emRanges = [];
  const strongRanges = [];
  const superMarks = [];
  const turned = []; // where brackets were turned into their partners

  let x0 = Infinity;
  let x1 = -Infinity;
  let baseY = 0;
  let baseYWeight = 0;
  let mainHeight = 0;
  let maxCharWeight = 0;
  const heightPairs = [];
  let boldChars = 0;
  let totalChars = 0;

  let prevItem = null;

  for (const { it, gap, right } of sorted) {
    const drawn = normalizeArabicPresentationForms(stripSoftHyphens(it.str));
    const rawStr = right && (isRtlItem(it) || !hasWord(it)) ? turnBrackets(drawn) : drawn;
    const hadTrailingSoftHyphen = /\u00AD\s*$/.test(it.str);
    if (!rawStr) continue;

    const style = fontStyles.get(it.fontName) || { name: '', bold: false, italic: false, mono: false };
    const isSuper = Boolean(it.isSuper);

    if (it.x < x0) x0 = it.x;
    if (it.x1 > x1) x1 = it.x1;
    if (!isSuper) {
      const w = Math.max(1, rawStr.trim().length);
      baseY += it.y * w;
      baseYWeight += w;
      heightPairs.push([it.height, w]);
      if (w > maxCharWeight) {
        maxCharWeight = w;
        mainHeight = it.height;
      }
    }

    // Insert inter-item space when horizontal gap indicates a word boundary.
    if (prevItem && text.length > 0 && !text.endsWith(' ') && !rawStr.startsWith(' ')) {
      const refH = Math.max(prevItem.height, it.height, 8);
      const avgCharW = prevItem.str.length > 0 && prevItem.width > 0
        ? prevItem.width / prevItem.str.length
        : refH * 0.45;
      const spaceThreshold = isSuper ? Math.max(2.5, refH * 0.35) : Math.max(1.2, Math.min(refH * 0.22, avgCharW * 0.35));
      if (gap > spaceThreshold) {
        text += ' ';
      }
    }

    const start = text.length;
    text += rawStr;
    const end = text.length;
    if (rawStr !== drawn) turned.push([start, end]);

    const nonWs = rawStr.replace(/\s+/g, '').length;
    totalChars += nonWs;
    if (style.bold) boldChars += nonWs;

    if (isSuper) {
      const cleanMark = rawStr.trim().replace(/^[(\[]|[)\]]$/g, '');
      if (FOOTNOTE_MARK_RE.test(cleanMark)) {
        superMarks.push({ start, end, mark: cleanMark, atStart: start === 0 });
      }
    } else {
      if (style.italic && nonWs > 0) emRanges.push([start, end]);
      if (style.bold && nonWs > 0) strongRanges.push([start, end]);
    }

    prevItem = { ...it, hadTrailingSoftHyphen };
  }

  // A few PDFs name the bracket that was meant: there each had its partner already.
  if (turned.length) {
    const asDrawn = turned.reduce((t, [s, e]) => t.slice(0, s) + turnBrackets(t.slice(s, e)) + t.slice(e), text);
    if (bracketsInPlace(asDrawn) > bracketsInPlace(text)) text = asDrawn;
  }

  // Trim leading/trailing spaces and adjust offsets cleanly.
  let leadTrim = 0;
  while (leadTrim < text.length && text[leadTrim] === ' ') leadTrim++;
  let trailTrim = text.length;
  while (trailTrim > leadTrim && text[trailTrim - 1] === ' ') trailTrim--;

  const trimmed = text.slice(leadTrim, trailTrim);
  const shiftRange = ([s, e]) => [Math.max(0, s - leadTrim), Math.min(trimmed.length, e - leadTrim)];
  const em = normalizeRanges(emRanges.map(shiftRange), trimmed.length);
  const strong = normalizeRanges(strongRanges.map(shiftRange), trimmed.length);
  const supers = superMarks
    .map((m) => ({
      start: Math.max(0, m.start - leadTrim),
      end: Math.min(trimmed.length, m.end - leadTrim),
      mark: m.mark,
      atStart: m.start === leadTrim,
    }))
    .filter((m) => m.end > m.start);

  const fontSize = heightPairs.length ? weightedMedian(heightPairs) : (mainHeight || sorted[0]?.it.height || 10);
  const y = baseYWeight > 0 ? baseY / baseYWeight : (sorted[0]?.it.y || 0);
  const endsWithSoftHyphen = Boolean(sorted.length && /\u00AD\s*$/.test(sorted.at(-1).it.str));

  const start = sorted[0]?.it;
  return {
    page: pageNum,
    col: colIndex,
    ...(start?.initial && text.startsWith(start.str) ? { initial: start.str.length } : {}),
    colX0: colBounds[0],
    colX1: colBounds[1],
    x0: Number.isFinite(x0) ? x0 : 0,
    x1: Number.isFinite(x1) ? x1 : 0,
    y,
    height: fontSize,
    text: trimmed,
    em,
    strong,
    supers,
    allBold: totalChars > 0 && boldChars / totalChars >= 0.85,
    endsWithSoftHyphen,
  };
}

/**
 * A large first letter that reaches down over two lines or more stands on the foot of the last of them, but belongs before
 * the first. It is laid there, in that line's size; what stands beside it is told where its lines would begin without it.
 */
function initialsInPlace(items) {
  const size = weightedMedian(items.map((it) => [it.height, it.str.trim().length]));
  const beside = new Map();
  const out = items.slice();
  items.forEach((it, i) => {
    if (it.height < size * 1.7 || !/^["'“‘«„]?\p{Lu}["'’]?$/u.test(it.str.trim()) || isRtlItem(it)) return;
    const next = items.filter((o) => o !== it && o.height < it.height * 0.65 && o.x > it.x + 1 && o.x >= it.x1 - size * 0.4 && o.x <= it.x1 + size * 1.3 && o.y > it.y - it.height * 0.75 && o.y < it.y + size * 0.5).sort((a, b) => a.y - b.y);
    if (next.length < 2 || next.at(-1).y - next[0].y < size * 0.8) return;
    const first = next[0];
    out[i] = { ...it, str: it.str.trim(), y: first.y, height: first.height, x1: first.x, initial: true };
    for (const o of next) beside.set(o, it.x);
  });
  return { items: out, beside };
}

// Segment a page into ordered visual lines respecting full-width top/bottom zones and multi-column reading order.
function extractOrderedPageLines(pageItems, fontStyles, pageNum, pageW, pageH) {
  const { items: rawItems, beside } = initialsInPlace(pageItems);
  const besideInitial = (line, items) => {
    for (const it of items) if (beside.has(it)) line.x0 = Math.min(line.x0, beside.get(it));
    return line;
  };
  const bands = buildPageSegments(rawItems);
  if (!bands.length) return { lines: [], gutters: [] };

  const gutters = detectColumnGutters(bands, pageW, pageH);
  if (gutters.itemLevelGap) splitSegmentsAtGutters(bands, gutters);
  const whole = roomOf(rawItems, [0, pageW], bands.map((band) => band.segments.flatMap((s) => s.items)));
  if (!gutters.length) {
    const lines = [];
    for (const band of bands) {
      const allItems = whole.rows[(whole.i = bands.indexOf(band))];
      const line = buildLineFromItems(allItems, fontStyles, pageNum, 0, [0, pageW], whole);
      if (line.text) lines.push(besideInitial(line, allItems));
    }
    return { lines, gutters };
  }

  const colEdges = [0, ...gutters, pageW];
  const colCount = gutters.length + 1;

  // Classify each band against gutters. On 3-column pages, a 2-column-wide table/box beside a 3rd column
  // (crossing only gutter 0 or only gutter 1) forms a 2-column zone rather than chopping the 3rd column row-by-row!
  const classifyBand = (band) => {
    const isEdgeBand = band.y <= pageH * 0.055 || band.y >= pageH * 0.945;
    if (isEdgeBand) return 'full';
    const crossed = gutters.map((g) => band.segments.some((seg) => seg.x0 < g - 6 && seg.x1 > g + 6));
    if (gutters.length === 1) {
      return crossed[0] ? 'full' : 'multi';
    }
    if (crossed[0] && crossed[1]) return 'full';
    if (crossed[0]) return 'multi2R'; // spans cols 0+1 on left [0..g1], col 2 on right [g1..pageW]
    if (crossed[1]) return 'multi2L'; // col 0 on left [0..g0], spans cols 1+2 on right [g0..pageW]
    return 'multi';
  };

  const baseKinds = bands.map(classifyBand);
  const rawKinds = baseKinds.slice();

  // Smooth isolated non-crossing short lines inside or immediately trailing a spanning table/box (multi2R/multi2L):
  // Always inspect `baseKinds` (genuine gutter-crossing bands) so trailing lines never chain down the page.
  if (gutters.length === 2) {
    const hasMiddleColSeg = (band) =>
      band.segments.some((seg) => {
        const cx = (seg.x0 + seg.x1) / 2;
        return cx > gutters[0] && cx < gutters[1];
      });
    const hasLeftColSeg = (band) =>
      band.segments.some((seg) => (seg.x0 + seg.x1) / 2 <= gutters[0]);
    const hasRightColSeg = (band) =>
      band.segments.some((seg) => (seg.x0 + seg.x1) / 2 >= gutters[1]);

    const yGaps = [];
    for (let k = 1; k < bands.length; k++) {
      const dy = bands[k].y - bands[k - 1].y;
      if (dy > 2 && dy < 40) yGaps.push(dy);
    }
    const medianStep = yGaps.length ? median(yGaps) : 12;
    const maxWrapGap = Math.max(medianStep * 1.7, 16);

    for (let i = 0; i < baseKinds.length; i++) {
      if (baseKinds[i] !== 'multi') continue;
      let prevSpan = null;
      let prevSpanIdx = -1;
      for (let j = i - 1; j >= Math.max(0, i - 3); j--) {
        if (baseKinds[j] === 'multi2R' || baseKinds[j] === 'multi2L') {
          prevSpan = baseKinds[j];
          prevSpanIdx = j;
          break;
        }
        if (baseKinds[j] === 'full') break;
      }
      if (!prevSpan) continue;
      let nextSpan = null;
      for (let j = i + 1; j <= Math.min(baseKinds.length - 1, i + 3); j++) {
        if (baseKinds[j] === 'multi2R' || baseKinds[j] === 'multi2L') { nextSpan = baseKinds[j]; break; }
        if (baseKinds[j] === 'full') break;
      }
      if (nextSpan === prevSpan) {
        // Interior short line bracketed on both sides by genuine crossing bands of the same spanning table/box
        rawKinds[i] = prevSpan;
      } else if (i - prevSpanIdx <= 2) {
        // At most 2 tightly-spaced trailing wrap-up lines directly below a genuine multi-line spanning table
        let tightlySpaced = true;
        for (let k = prevSpanIdx + 1; k <= i; k++) {
          if (bands[k].y - bands[k - 1].y > maxWrapGap) {
            tightlySpaced = false;
            break;
          }
        }
        if (!tightlySpaced) continue;
        let spanSupport = 0;
        for (let k = Math.max(0, prevSpanIdx - 5); k <= prevSpanIdx; k++) {
          if (baseKinds[k] === prevSpan) spanSupport++;
        }
        if (spanSupport < 2) continue;

        if (prevSpan === 'multi2R' && hasLeftColSeg(bands[i]) && !hasMiddleColSeg(bands[i])) {
          let cleanGap = true;
          for (let k = prevSpanIdx + 1; k < i; k++) {
            if (hasMiddleColSeg(bands[k])) { cleanGap = false; break; }
          }
          if (cleanGap) {
            for (let k = prevSpanIdx + 1; k <= i; k++) rawKinds[k] = 'multi2R';
          }
        } else if (prevSpan === 'multi2L' && hasMiddleColSeg(bands[i]) && !hasRightColSeg(bands[i])) {
          let cleanGap = true;
          for (let k = prevSpanIdx + 1; k < i; k++) {
            if (hasLeftColSeg(bands[k]) && hasRightColSeg(bands[k])) { cleanGap = false; break; }
          }
          if (cleanGap) {
            for (let k = prevSpanIdx + 1; k <= i; k++) rawKinds[k] = 'multi2L';
          }
        }
      }
    }
  }

  const zones = [];
  let curZone = null;

  for (let bi = 0; bi < bands.length; bi++) {
    const band = bands[bi];
    const kind = rawKinds[bi];

    if (kind === 'full') {
      curZone = null;
      zones.push({ kind: 'full', bands: [band] });
      continue;
    }

    const activeGutters =
      kind === 'multi2R' ? [gutters[1]] :
      kind === 'multi2L' ? [gutters[0]] :
      gutters;
    const activeEdges = [0, ...activeGutters, pageW];
    const activeCols = activeGutters.length + 1;

    if (!curZone || curZone.kind !== kind) {
      curZone = {
        kind,
        edges: activeEdges,
        cols: Array.from({ length: activeCols }, () => []),
      };
      zones.push(curZone);
    }

    const colBuckets = Array.from({ length: activeCols }, () => []);
    for (const seg of band.segments) {
      const cx = (seg.x0 + seg.x1) / 2;
      let ci = activeCols - 1;
      for (let k = 0; k < activeGutters.length; k++) {
        if (cx <= activeGutters[k]) { ci = k; break; }
      }
      colBuckets[ci].push(...seg.items);
    }
    for (let ci = 0; ci < activeCols; ci++) {
      if (colBuckets[ci].length) {
        curZone.cols[ci].push({ y: band.y, items: colBuckets[ci] });
      }
    }
  }

  const lines = [];
  for (const zone of zones) {
    if (zone.kind === 'full') {
      for (const band of zone.bands) {
        const allItems = whole.rows[(whole.i = bands.indexOf(band))];
        const line = buildLineFromItems(allItems, fontStyles, pageNum, -1, [0, pageW], whole);
        if (line.text) lines.push(besideInitial(line, allItems));
      }
    } else {
      for (let ci = 0; ci < zone.cols.length; ci++) {
        const colBands = zone.cols[ci];
        const bounds = [zone.edges[ci], zone.edges[ci + 1]];
        const room = roomOf(rawItems, bounds, colBands.map((cb) => cb.items));
        for (const [i, cb] of colBands.entries()) {
          room.i = i;
          const line = buildLineFromItems(cb.items, fontStyles, pageNum, ci, bounds, room);
          if (line.text) lines.push(besideInitial(line, cb.items));
        }
      }
    }
  }

  return { lines, gutters };
}

/**
 * The lines of a page, each of its tables and pictures as one. mixed: those that cannot be parted from words that stand level with them,
 * and so have to stay lines.
 */
function linesWithTables(items, tables, fontStyles, pg) {
  const held = new Set(tables.flatMap((t) => [...t.items, ...(t.left || [])]));
  const edge = (t) => (t.figure ? 8 : 0);   // a picture may be as wide as its column: it does not touch the next one
  const rows = tables.filter((t) => !t.gone).flatMap((t) => t.bands.map((b) => ({ str: '\uE000', x: t.x0 + edge(t), x1: t.x1 - edge(t), width: t.x1 - t.x0 - 2 * edge(t), y: b.y, height: t.height, fontName: '', dir: 'ltr', table: t })));
  const { lines } = extractOrderedPageLines([...items.filter((it) => !held.has(it)), ...rows], fontStyles, pg.page, pg.width, pg.height);
  const mixed = tables.filter((t) => !t.gone && (lines.some((l) => l.table === t && l.mixed) || new Set(lines.filter((l) => l.table === t).map((l) => l.col)).size !== 1));
  const seen = new Set();
  return { lines: lines.filter((l) => !l.table || (!seen.has(l.table) && seen.add(l.table))), mixed };
}

function romanToIntSmall(s) {
  const vals = { i: 1, v: 5, x: 10, l: 50, c: 100, d: 500, m: 1000 };
  const low = String(s || '').toLowerCase();
  let total = 0;
  let prev = 0;
  for (let i = low.length - 1; i >= 0; i--) {
    const v = vals[low[i]] || 0;
    if (!v) return null;
    total += v < prev ? -v : v;
    prev = v;
  }
  return total > 0 ? total : null;
}

function isPlausiblePageNumber(numStr, pageNum, totalPages, pdfLabel) {
  if (!numStr) return false;
  if (pdfLabel && numStr.toLowerCase() === pdfLabel.toLowerCase()) return true;
  if (/^\d+$/.test(numStr)) {
    const n = parseInt(numStr, 10);
    // Reject years like "1984" on short documents; allow offset numbering (e.g. journal articles p. 412-430)
    if (n >= 1000 && totalPages < 500) return false;
    return n >= 1 && n <= Math.max(totalPages + 80, 300);
  }
  // Only treat lowercase Roman numerals (i, ii, iii, iv...) as standalone page numbers unless PDF page label matches;
  // uppercase "II" / "IV" near top of a page is often a section/chapter heading!
  if (/^[ivxlcdm]+$/.test(numStr)) {
    const v = romanToIntSmall(numStr);
    return Boolean(v && v <= Math.max(totalPages + 20, 60));
  }
  return false;
}

const EXPLICIT_RUNNING_HEAD_RE = /^(?:cite\s+as:|page\s+\d+|p\.\s*\d+|\d+\s+u\.\s*s\.|appendix\b)/i;

// Detect repeated running headers/footers and standalone page numbers across all pages.
// Handles generous top margins (e.g. Supreme Court "Cite as:" at ~15-19% from top) while
// refusing to delete repeated body prose on narrow-margin pages!
function stripRunningHeadsAndDetectLabels(pages, pdfPageLabels, within = null) { // within: { from, to }, the pages of its journal, where they are known
  // Compute typical body line spacing & font size across pages
  const allSteps = [];
  const allSizes = [];
  for (const pg of pages) {
    const byY = pg.lines.slice().sort((a, b) => a.y - b.y);
    for (let k = 0; k < byY.length; k++) {
      const w = byY[k].text.replace(/\s+/g, '').length;
      if (w > 0) allSizes.push([byY[k].height, w]);
      if (k > 0) {
        const dy = byY[k].y - byY[k - 1].y;
        if (dy > 4 && dy < 35) allSteps.push(dy);
      }
    }
  }
  const medBodySize = allSizes.length ? weightedMedian(allSizes) : 10;
  const medLineStep = allSteps.length ? median(allSteps, medBodySize * 1.2) : medBodySize * 1.2;

  // Identify top/bottom header/footer candidates on each page:
  // A line is a running-head candidate only if it sits in the top 20% (top 1-2 lines) or bottom 15% (bottom 1-2 lines)
  // AND is separated from body text OR visually distinct (smaller font, centered, or explicit header pattern).
  const getEdgeCandidates = (pg) => {
    const byY = pg.lines.slice().sort((a, b) => a.y - b.y);
    const topCands = new Set();
    const botCands = new Set();
    if (!byY.length) return { topCands, botCands };

    // Top 1..2 lines within top 20% of page
    const topSlice = byY.slice(0, 2).filter((l) => l.y <= pg.height * 0.205);
    if (topSlice.length > 0) {
      const afterTopIdx = topSlice.length;
      const nextBody = byY[afterTopIdx] || null;
      const gapAfterBlock = nextBody ? nextBody.y - topSlice[topSlice.length - 1].y : Infinity;
      const topGap0 = byY[1] ? byY[1].y - topSlice[0].y : Infinity;

      for (let ti = 0; ti < topSlice.length; ti++) {
        // A second top line can only be a running head if the first top line is also a running head
        if (ti > 0 && !topCands.has(topSlice[0])) break;
        const l = topSlice[ti];
        if (l.table || l.y > pg.held) break;   // what stands under a table is not over the page
        const gapBelow = ti === 0 ? topGap0 : gapAfterBlock;
        const isSeparated = gapBelow >= medLineStep * 1.42;
        const isSmaller = l.height <= medBodySize * 0.94;
        const isCentered = Math.abs((l.x0 + l.x1) / 2 - pg.width / 2) <= pg.width * 0.08 && (l.x1 - l.x0) < pg.width * 0.65;
        const isExplicit = EXPLICIT_RUNNING_HEAD_RE.test(l.text);
        const isVeryEdge = l.y <= pg.height * 0.095;
        const isStandaloneNum = Boolean(extractStandalonePageNumber(l.text));
        // On narrow margins (unseparated, left-aligned, not a page number or explicit running head),
        // never strip a larger or bold heading via the isVeryEdge fallback.
        const isNarrowMarginHeading =
          !isStandaloneNum &&
          !isExplicit &&
          !isSeparated &&
          !isCentered &&
          !isSmaller &&
          (l.height >= medBodySize * 1.15 || (l.allBold && l.height >= medBodySize * 0.98));
        // Reject prose dialogue/sentences at normal body size & normal line spacing on narrow margins!
        const looksLikeBodyProse =
          !isSeparated && !isSmaller && !isCentered && !isExplicit && !isStandaloneNum &&
          (l.text.length >= 25 || /["“”‘’?!]/.test(l.text));

        if (
          !isNarrowMarginHeading &&
          !looksLikeBodyProse &&
          (isStandaloneNum || isSeparated || isSmaller || isCentered || isExplicit || (isVeryEdge && l.text.length <= 80 && !/["“”]/.test(l.text)))
        ) {
          topCands.add(l);
        }
      }
    }

    // Bottom 1..2 lines within bottom 15% of page
    const botSlice = byY.slice(-2).filter((l) => l.y >= pg.height * 0.85);
    if (botSlice.length > 0) {
      const beforeBotIdx = byY.length - botSlice.length - 1;
      const prevBody = beforeBotIdx >= 0 ? byY[beforeBotIdx] : null;
      const gapBeforeBlock = prevBody ? botSlice[0].y - prevBody.y : Infinity;
      const lastLine = botSlice[botSlice.length - 1];
      const gapBeforeLast = byY.length >= 2 ? lastLine.y - byY[byY.length - 2].y : Infinity;

      for (let bi = botSlice.length - 1; bi >= 0; bi--) {
        // A second-from-bottom line can only be a running footer if the bottom-most line is also a running footer
        if (bi < botSlice.length - 1 && !botCands.has(botSlice[botSlice.length - 1])) break;
        const l = botSlice[bi];
        if (l.table) break;
        const gapAbove = bi === botSlice.length - 1 ? gapBeforeLast : gapBeforeBlock;
        const isSeparated = gapAbove >= medLineStep * 1.42;
        const isSmaller = l.height <= medBodySize * 0.94;
        const isCentered = Math.abs((l.x0 + l.x1) / 2 - pg.width / 2) <= pg.width * 0.08 && (l.x1 - l.x0) < pg.width * 0.65;
        const isExplicit = EXPLICIT_RUNNING_HEAD_RE.test(l.text);
        const isVeryEdge = l.y >= pg.height * 0.905;
        const isTableNote = !isExplicit && /^(?:notes?\s*[:.—–-]|source\s*[:.—–-]|[*†‡§]\s*[A-Z])/i.test(l.text);
        const looksLikeBodyProse =
          !isSeparated && !isSmaller && !isCentered && !isExplicit &&
          (l.text.length >= 25 || /["“”‘’?!]/.test(l.text));

        if (!isTableNote && !looksLikeBodyProse && (isSeparated || isSmaller || isCentered || isExplicit || (isVeryEdge && l.text.length <= 80 && !/["“”]/.test(l.text)))) {
          botCands.add(l);
        }
      }
    }

    return { topCands, botCands };
  };

  const pageCands = pages.map((pg) => getEdgeCandidates(pg));
  const topCounts = new Map();
  const botCounts = new Map();

  for (let i = 0; i < pages.length; i++) {
    const { topCands, botCands } = pageCands[i];
    const topSeen = new Set();
    const botSeen = new Set();
    for (const line of topCands) {
      const key = normalizeRunningHeaderKey(line.text);
      if (key && key.length <= 120 && !topSeen.has(key)) {
        topSeen.add(key);
        topCounts.set(key, (topCounts.get(key) || 0) + 1);
      }
    }
    for (const line of botCands) {
      const key = normalizeRunningHeaderKey(line.text);
      if (key && key.length <= 120 && !botSeen.has(key)) {
        botSeen.add(key);
        botCounts.set(key, (botCounts.get(key) || 0) + 1);
      }
    }
  }

  const repeatedTop = new Set();
  const repeatedBot = new Set();
  const minRepeat = pages.length >= 2 ? 2 : Infinity;
  for (const [key, count] of topCounts) {
    if (count >= minRepeat) repeatedTop.add(key);
  }
  for (const [key, count] of botCounts) {
    if (count >= minRepeat) repeatedBot.add(key);
  }

  const edges = [];
  let printed = false;
  const steps = new Map(); // how far a page's number is from its place in the file -> on how many pages
  const counted = (pg, n) => steps.set(pg.page - n, (steps.get(pg.page - n) || 0) + 1);

  for (let i = 0; i < pages.length; i++) {
    const pg = pages[i];
    const { topCands, botCands } = pageCands[i];
    const pdfLabel =
      Array.isArray(pdfPageLabels) && typeof pdfPageLabels[i] === 'string' && pdfPageLabels[i].trim()
        ? pdfPageLabels[i].trim()
        : null;
    let detectedNum = null;
    const atEdge = [];
    const kept = [];

    for (const line of pg.lines) {
      const inTop = topCands.has(line);
      const inBot = botCands.has(line);

      if (inTop || inBot) {
        const standaloneNum = extractStandalonePageNumber(line.text);
        if (standaloneNum && isPlausiblePageNumber(standaloneNum, pg.page, pages.length, pdfLabel)) {
          if (!detectedNum || inBot) detectedNum = standaloneNum;
          continue;
        }
        const key = normalizeRunningHeaderKey(line.text);
        const isRepeated = (inTop && repeatedTop.has(key)) || (inBot && repeatedBot.has(key));
        if (isRepeated) {
          atEdge.push(...edgePageNumbers(line.text).filter((n) => isPlausiblePageNumber(n, pg.page, pages.length, pdfLabel)));
          continue;
        }
      }
      kept.push(line);
    }

    pg.pageLabel = pdfLabel || detectedNum || '';
    printed ||= Boolean(detectedNum || (pdfLabel && pdfLabel !== String(pg.page)));
    pg.lines = kept;
    if (!pg.pageLabel) edges.push({ pg, atEdge });
    else if (/^\d+$/.test(pg.pageLabel)) counted(pg, pg.pageLabel);
  }

  // A page's number goes up with the pages. One that stays the same ("Chapter 3", "Draft 2", the 12 of "3 of 12") does not.
  for (const { pg, atEdge } of edges) for (const n of new Set(atEdge)) counted(pg, n);
  for (const { pg, atEdge } of edges) {
    const best = atEdge.sort((a, b) => steps.get(pg.page - b) - steps.get(pg.page - a))[0];
    const found = best && steps.get(pg.page - best) > 1;
    pg.pageLabel = found ? best : String(pg.page);
    printed ||= Boolean(found);
  }
  // Numbers at the edges that go up with the pages count for more than the entry, also where they stand in heads that are not alike.
  const other = new Map();
  if (within) pages.forEach((pg, i) => {
    const off = new Set([...pageCands[i].topCands, ...pageCands[i].botCands].flatMap((l) => edgePageNumbers(l.text)).filter((n) => /^\d+$/.test(n)).map((n) => Number(n) - pg.page));
    for (const n of off) if (n > 0 && n !== within.from - 1) other.set(n, (other.get(n) || 0) + 1);
  });
  printed ||= [...other.values()].some((n) => n > 1);
  // No page says its number, and there are as many as the paper has in its journal: they are those.
  if (!printed && within && within.to - within.from + 1 === pages.length) for (const pg of pages) pg.pageLabel = String(within.from + pg.page - 1);
}

const LEGAL_CITE_RE = /^\d+\s+U\.\s*S\.\s+\d|^\d+\s+F\.\s*(?:2d|3d|4th|Supp)/i;
const STREET_ADDR_RE = /^\d+\s+[A-Z][\w.-]+(?:\s+[A-Z][\w.-]+)?\s+(?:Drive|Dr\.?|Street|St\.?|Avenue|Ave\.?|Road|Rd\.?|Boulevard|Blvd\.?|Lane|Ln\.?|Way|Place|Pl\.?|Court|Ct\.?|Parkway|Pkwy\.?)\b/;

function looksLikeNonFootnoteContent(fullText, restText) {
  if (LEGAL_CITE_RE.test(fullText) || STREET_ADDR_RE.test(fullText)) return true;
  // Reject table rows and chart axes that start with a number or are mostly digits/numbers
  const trimmedRest = restText.trim();
  if (/^\d/.test(trimmedRest)) return true;
  const nonWs = trimmedRest.replace(/\s+/g, '');
  if (!nonWs.length) return true;
  const digits = (nonWs.match(/\d/g) || []).length;
  const letters = (nonWs.match(/\p{L}/gu) || []).length;
  if (letters < 4 || digits / nonWs.length > 0.35) return true;
  return false;
}

const RAISED = /^\d{1,3}$/;
/** The raised numbers within a line, which may call for notes. */
const callsIn = (line) => line.supers.filter((s) => !s.atStart && RAISED.test(s.mark)).map((s) => s.mark);

/**
 * The notes of a document that are set as large as its text: line -> how it begins. A paper has a note for nearly every raised
 * number and begins no other line with one. A Bible or a psalter has hundreds of them and here and there a line at the foot of
 * a page that looks like a note: there, and wherever it is not clear, everything stays in the text.
 */
function largeNotes(pages, bodyFontSize) {
  const found = new Map(); let owed = new Set(), calls = 0, begun = 0;
  for (const pg of pages) {
    const here = notesAsLarge(pg, bodyFontSize, owed), said = pg.lines.flatMap(callsIn), noted = [...here.values()].map((n) => n.mark);
    for (const [line, how] of here) found.set(line, how);
    calls += said.length;
    begun += pg.lines.filter((l) => l.height > bodyFontSize * 0.92 && l.supers[0]?.atStart && RAISED.test(l.supers[0].mark)).length;
    owed = new Set(said.filter((mark) => !noted.includes(mark)));
  }
  return found.size >= Math.max(calls, begun) * 0.8 ? found : new Map();
}

/**
 * Notes set as large as the text, at the foot of a column: line -> how it begins. Only the raised number tells them from the
 * text, so all has to agree: they stand apart from what is above them, follow one another without a gap in their numbers down
 * to the foot, and each is called. Otherwise everything stays in the text, where it can be read.
 */
function notesAsLarge(pg, bodyFontSize, owed) {
  const found = new Map(), calls = new Set([...owed, ...pg.lines.flatMap(callsIn)].map(Number));
  for (const col of new Set(pg.lines.map((l) => l.col))) {
    const lines = pg.lines.filter((l) => l.col === col);
    const starts = lines.filter((l) => l.supers[0]?.atStart && /^\d{1,3}$/.test(l.supers[0].mark) && l.text.slice(l.supers[0].end).trim().length > 1);
    const first = starts[0], i = lines.indexOf(first), marks = starts.map((l) => Number(l.supers[0].mark));
    if (!first || first.y <= pg.height * 0.45 || marks.some((n, k) => !calls.has(n) || (k && n !== marks[k - 1] + 1)) ) continue;
    if (lines.slice(i).some((l) => l.height > bodyFontSize * 1.05 || l.height <= bodyFontSize * 0.92)) continue;
    const steps = lines.slice(1, i).map((l, k) => l.y - lines[k].y).filter((d) => d > 0).sort((a, b) => a - b), usual = steps[steps.length >> 1] || bodyFontSize * 1.25;
    if (i > 0 && first.y - lines[i - 1].y < usual * 1.25) continue;
    for (const l of starts) { const [sup] = l.supers, rest = l.text.slice(sup.end).trim(); found.set(l, { mark: sup.mark, bodyStartOffset: l.text.indexOf(rest, sup.end), hasLeadingSuper: true }); }
  }
  return found;
}

// Extract bottom-of-page smaller-font footnotes from each page.
// Requires either a matching superscript reference in body text on the page, a symbol/small leading superscript,
// or a clear vertical footnote separation with prose text (never extracts citations, addresses, table rows, or chart axes).
function extractFootnotesFromPage(pg, bodyFontSize, documentHyphenWords, prevPageLastFn = null, asLarge = new Map()) { // asLarge: from largeNotes
  const lowerY = pg.height * 0.72;
  const maxFnSize = bodyFontSize * 0.88;
  const maxSupFnSize = bodyFontSize * 0.92;

  const prevFnText = prevPageLastFn && prevPageLastFn.paragraphs?.length
    ? prevPageLastFn.paragraphs[prevPageLastFn.paragraphs.length - 1]
    : '';
  const prevRawLines = Array.isArray(prevPageLastFn?._rawLines) ? prevPageLastFn._rawLines : [];
  const prevFirstLine = prevRawLines[0] || null;
  const prevLastLine = prevRawLines.length ? prevRawLines[prevRawLines.length - 1] : null;
  const prevFnEndedHyphen = Boolean(prevFnText && /\p{L}[-\u2010\u2011]$/u.test(prevFnText) && !/--$/.test(prevFnText));
  const prevLastColW = prevLastLine ? Math.max(1, (prevLastLine.colX1 || pg.width) - (prevLastLine.colX0 || 0)) : pg.width;
  const prevLastFill = prevLastLine ? (prevLastLine.x1 - (prevLastLine.colX0 || 0)) / prevLastColW : 0;
  const prevEndsInUrlOrNum = /(?:https?:\/\/\S+|www\.\S+|[\d)\]])$/i.test(prevFnText);
  // Only consider a footnote unfinished across a page break when its last line ends hyphenated OR
  // fills most of its column width and ends mid-sentence on a word/comma/semicolon (never a short citation or URL).
  const prevFnUnfinished = Boolean(
    prevPageLastFn &&
      prevLastLine &&
      prevFnText &&
      !prevEndsInUrlOrNum &&
      (prevFnEndedHyphen || (prevLastFill >= 0.72 && /[\p{L},;]$/u.test(prevFnText)))
  );

  // Collect all superscript marks appearing mid-line in body text on this page
  const pageBodyMarks = new Set();
  for (const line of pg.lines) {
    for (const sup of line.supers || []) {
      if (!sup.atStart || line.y < lowerY) {
        pageBodyMarks.add(sup.mark);
      }
    }
  }

  // Nothing in the size of the text comes after it: a list in small print within the page is no note.
  const smallToTheFoot = (i) => pg.lines.slice(i).every((l) => l.col !== pg.lines[i].col || l.height <= maxSupFnSize);
  const calledAbove = (mark, line) => pg.lines.some((l) => l !== line && l.height > line.height * 1.08 && (l.supers || []).some((s) => s.mark === mark && !s.atStart));

  const isFootnoteStartLine = (line, prevLine, inActiveFnBlock) => {
    if (CAPTION_START_RE.test(line.text)) return null;

    // Case 0: a number the text above calls for, right before the words of a smaller line ("1See the first letter"), as
    // LibreOffice writes them. A long note begins well above the foot of the page.
    const close = line.height <= maxSupFnSize && line.y > pg.height * 0.3 && /^(\d{1,3})[.)]?\s*(?=["“”‘’«„(\p{L}])/u.exec(line.text);
    if (close && !/^\d+(?:st|nd|rd|th)\b/.test(line.text) && smallToTheFoot(pg.lines.indexOf(line)) && calledAbove(close[1], line)) return { mark: close[1], bodyStartOffset: close[0].length, hasLeadingSuper: false };

    // Case 0b: notes as large as the text, as pandoc and some Word files have them.
    if (asLarge.has(line)) return asLarge.get(line);

    if (line.y < lowerY) return null;

    // Case 1: Leading superscript marker (e.g. LaTeX `†Work performed...` or `1Note text...`)
    if (line.supers.length > 0 && line.supers[0].atStart && line.height <= maxSupFnSize) {
      const sup = line.supers[0];
      const rest = line.text.slice(sup.end).trim();
      const mark = sup.mark;
      const isSym = /^[*∗†‡§¶]$/.test(mark);
      const numVal = /^\d+$/.test(mark) ? parseInt(mark, 10) : null;
      const plausibleMark = isSym || pageBodyMarks.has(mark) || (numVal !== null && numVal >= 1 && numVal <= 60);
      if (plausibleMark && rest.length >= 4 && !looksLikeNonFootnoteContent(line.text, rest)) {
        return { mark, bodyStartOffset: line.text.indexOf(rest, sup.end), hasLeadingSuper: true };
      }
    }

    // Case 2: Smaller font (>= 12% smaller than median body font) starting with marker + whitespace
    if (line.height <= maxFnSize) {
      const m = FOOTNOTE_LINE_RE.exec(line.text);
      if (m && m[2].trim().length >= 4 && !looksLikeNonFootnoteContent(line.text, m[2])) {
        const mark = m[1];
        const isSym = /^[*∗†‡§¶]$/.test(mark);
        const numVal = /^\d+$/.test(mark) ? parseInt(mark, 10) : null;
        const matchedInBody = pageBodyMarks.has(mark);
        const hasVerticalGap =
          !prevLine ||
          prevLine.col !== line.col ||
          line.y - prevLine.y >= bodyFontSize * 1.45;
        const startsLikeProse = /^[A-Z\u00C0-\u024F"'(\u2018\u201C]/.test(m[2].trim());

        // Require EITHER a matching superscript in the body text on this page,
        // OR (symbol / small integer 1..40 starting like prose AND separated from body text or continuing a footnote block)
        if (
          matchedInBody ||
          ((isSym || (numVal !== null && numVal >= 1 && numVal <= 40)) &&
            startsLikeProse &&
            (hasVerticalGap || inActiveFnBlock))
        ) {
          return { mark, bodyStartOffset: line.text.indexOf(m[2], m[1].length), hasLeadingSuper: false };
        }
      }
    }
    return null;
  };

  // Scan within each column group in pg.lines; once a footnote starts in the lower band of a column,
  // capture it and any immediately following smaller-font footnote/continuation lines in that column.
  const bodyLines = [];
  const footnotes = [];
  let activeFn = null;
  let activeCol = null;
  let crossPageContActive = false;
  let crossPageContCol = null;
  let crossPageContLines = [];
  let crossPageUsed = false;

  for (let i = 0; i < pg.lines.length; i++) {
    const line = pg.lines[i];
    const prevLine = i > 0 ? pg.lines[i - 1] : null;
    if (line.table) {
      activeFn = null;
      crossPageContActive = false;
      bodyLines.push(line);
      continue;
    }
    const fnStart = isFootnoteStartLine(line, prevLine, Boolean(activeFn && activeCol === line.col));

    if (fnStart) {
      crossPageContActive = false;
      crossPageContCol = null;
      const bodyText = line.text.slice(fnStart.bodyStartOffset).trim();
      const shift = fnStart.bodyStartOffset;
      activeFn = {
        mark: fnStart.mark,
        page: pg.page,
        pageLabel: pg.pageLabel,
        hasLeadingSuper: fnStart.hasLeadingSuper,
        lines: [{
          ...line,
          text: bodyText,
          em: normalizeRanges(line.em.map(([s, e]) => [s - shift, e - shift]), bodyText.length),
          strong: normalizeRanges(line.strong.map(([s, e]) => [s - shift, e - shift]), bodyText.length),
          supers: [],
        }],
      };
      footnotes.push(activeFn);
      activeCol = line.col;
      continue;
    }

    // Cross-page footnote continuation: if the previous page's last footnote ended mid-sentence or hyphenated,
    // attach leading smaller-font continuation lines in the bottom footnote band of this page back onto it,
    // requiring matching footnote font size and left margin (never stealing indented verse, code, or contact lines).
    if (
      prevFnUnfinished &&
      !activeFn &&
      !crossPageUsed &&
      (line.y >= lowerY || (line.y > pg.height * 0.3 && smallToTheFoot(i))) &&
      line.height <= maxSupFnSize &&
      (!prevFirstLine || Math.abs(line.height - prevFirstLine.height) <= bodyFontSize * 0.14) &&
      (!prevLastLine || line.x0 <= prevLastLine.x0 + bodyFontSize * 2) &&
      !CAPTION_START_RE.test(line.text) &&
      !looksLikeNonFootnoteContent(line.text, line.text) &&
      !/^\s*(?:def\s+\w+\(|function\s+\w+\(|return\s+|contact\s*:|email\s*:)/i.test(line.text)
    ) {
      const hasVerticalGap = !prevLine || prevLine.col !== line.col || line.y - prevLine.y >= bodyFontSize * 1.45;
      if (hasVerticalGap && (/^\p{Ll}/u.test(line.text) || prevFnEndedHyphen)) {
        crossPageContActive = true;
        crossPageContCol = line.col;
        crossPageUsed = true;
        crossPageContLines.push({ ...line, supers: [] });
        continue;
      }
    }

    if (
      crossPageContActive &&
      line.col === crossPageContCol &&
      line.y >= Math.min(lowerY, crossPageContLines[0].y) &&
      line.height <= Math.min(bodyFontSize * 1.05, Math.max(maxSupFnSize, crossPageContLines[0].height * 1.15)) &&
      !CAPTION_START_RE.test(line.text) &&
      line.y - crossPageContLines[crossPageContLines.length - 1].y <= bodyFontSize * 2.5
    ) {
      crossPageContLines.push({ ...line, supers: [] });
      continue;
    }
    crossPageContActive = false;
    crossPageContCol = null;

    const maxContHeight = activeFn
      ? Math.min(bodyFontSize * 1.05, Math.max(maxSupFnSize, activeFn.lines[0].height * 1.15))
      : maxSupFnSize;
    if (
      activeFn &&
      line.col === activeCol &&
      line.y >= Math.min(lowerY, activeFn.lines[0].y) &&
      line.height <= maxContHeight &&
      !CAPTION_START_RE.test(line.text) &&
      line.y - activeFn.lines[activeFn.lines.length - 1].y <= bodyFontSize * 2.5
    ) {
      activeFn.lines.push(line);
      continue;
    }

    activeFn = null;
    activeCol = null;
    bodyLines.push(line);
  }

  if (crossPageContLines.length > 0 && prevPageLastFn && Array.isArray(prevPageLastFn._rawLines)) {
    prevPageLastFn._rawLines.push(...crossPageContLines);
    const rejoined = joinLinesIntoParagraph(prevPageLastFn._rawLines, documentHyphenWords, false);
    prevPageLastFn.paragraphs = [rejoined.text];
    if (rejoined.em.length) prevPageLastFn.em = rejoined.em;
    else delete prevPageLastFn.em;
    if (rejoined.strong.length) prevPageLastFn.strong = rejoined.strong;
    else delete prevPageLastFn.strong;
  }

  // Join lines inside each extracted footnote with proper hyphenation handling.
  const builtFootnotes = footnotes.map((fn) => {
    const joined = joinLinesIntoParagraph(fn.lines, documentHyphenWords, false);
    return {
      mark: fn.mark,
      page: fn.page,
      pageLabel: fn.pageLabel,
      paragraphs: [joined.text],
      ...(joined.em.length ? { em: joined.em } : {}),
      ...(joined.strong.length ? { strong: joined.strong } : {}),
      _rawLines: fn.lines,
    };
  });

  pg.lines = bodyLines;
  pg.footnotes = builtFootnotes;
}

const NOTES_HEADING_RE = /^(?:end ?|foot ?)?notes(?: and references)?\.?$/i;

/**
 * Notes gathered at the end of a chapter or of the book: a row of lines that begin with 1, 2, 3 and so on, for which the
 * text before them has the raised numbers. They are taken out of the text and stand at the word that calls for them. A
 * numbered list has no such numbers, and is neither in small print nor under "Notes": it stays. So does any row of which it
 * is not sure whose notes it has. Where the numbers begin anew in each chapter, each row goes with its own.
 */
function takeEndnotes(pages, bodyFontSize, documentHyphenWords) {
  const lines = pages.flatMap((pg) => pg.lines.map((line) => ({ line, page: pg })));
  const calls = [];
  lines.forEach(({ line, page }, at) => {
    for (const s of line.supers || []) if (!s.atStart && /^\d+$/.test(s.mark) && !page.footnotes.some((f) => f.mark === s.mark)) calls.push({ n: Number(s.mark), at, page: page.page });
  });
  if (calls.length < 2) return [];
  const chapters = [];
  for (const c of calls) {
    const own = chapters.at(-1);
    if (own && c.n > own.at(-1).n && c.n - own.at(-1).n < 10) own.push(c);
    else chapters.push([c]);
  }

  const beginsAs = (line, n) => {
    if (line.table) return 0;
    const s = line.supers?.[0];
    if (s?.atStart && s.mark === String(n)) return s.end + /^\s*/.exec(line.text.slice(s.end))[0].length;
    // Within a row a note may begin with a small letter right after its number; the first may not.
    const m = (n > 1 ? /^(\d{1,3})[.)]?\s*(?=["“”‘«(\p{L}])/u : /^(\d{1,3})(?:[.)]\s*|\s+|(?=["“‘«(\p{Lu}]))(?=["“”‘«(\p{L}])/u).exec(line.text);
    return m && Number(m[1]) === n && !/^\d+(?:st|nd|rd|th)\b/.test(line.text) ? m[0].length : 0;
  };
  const goesOn = (from, n, same) => {
    for (let k = from; k < lines.length && same(lines[k].line) && !beginsAs(lines[k].line, 1); k++) if (beginsAs(lines[k].line, n)) return true;
    return false;
  };
  const rows = [];
  for (let i = 0; i < lines.length; i++) {
    if (i <= calls[0].at || !beginsAs(lines[i].line, 1)) continue;
    const size = lines[i].line.height;
    // "Notes" stands over the first row; the next ones may have a chapter's name between them and the row before.
    const headed = lines.slice(Math.max(0, i - 3), i).some(({ line }) => NOTES_HEADING_RE.test(line.text)) || (rows.length > 0 && rows.at(-1).headed && i - rows.at(-1).end <= 3);
    if (size > bodyFontSize * 0.93 && !headed) continue;
    const small = size < bodyFontSize * 0.96;
    const same = (l) => !l.table && Math.abs(l.height - size) <= size * 0.12 && !(small && Math.abs(l.height - bodyFontSize) <= Math.abs(l.height - size));
    const row = [{ n: 1, from: i, own: [i] }];
    let k = i + 1;
    let step = size * 1.3;
    for (; k < lines.length; k++) {
      const { line } = lines[k];
      const last = lines[k - 1].line;
      if (!same(line)) break;
      const ended = /[.!?…]["'”’)\]»]*$/.test(last.text);
      // After a full stop at the foot of a page the text may begin again, unless the next note is still to come.
      if (line.page !== last.page && ended && !goesOn(k, row.length + 1, same)) break;
      const close = line.page !== last.page || line.col !== last.col || line.y - last.y < Math.max(step, size * 1.3) * 1.7;
      if (beginsAs(line, row.length + 1)) row.push({ n: row.length + 1, from: k, own: [k] });
      else if (close && !beginsAs(line, 1)) row.at(-1).own.push(k);
      else break;
      if (line.page === last.page && line.y > last.y) step = Math.min(step, line.y - last.y);
    }
    // The name of the next chapter, right over its row, is not the end of the last note.
    const own = row.at(-1).own;
    if (k < lines.length && beginsAs(lines[k].line, 1) && own.length > 1 && /[.!?…]["'”’)\]»]*$/.test(lines[own.at(-2)].line.text) && !/[.!?…]["'”’)\]»]*$/.test(lines[own.at(-1)].line.text)) own.pop();
    if (row.length > 1) {
      rows.push(Object.assign(row, { headed, end: k }));
      i = k - 1;
    }
  }

  // A row and a chapter belong together when the text calls for nearly all of the row, and it stands before it.
  const fits = (row, own) => own && own[0].at < row[0].from && row.filter(({ n }) => own.some((c) => c.n === n && c.at < row[0].from)).length >= row.length * 0.8 && own.at(-1).n <= row.length + 1;
  const inTurn = rows.length === chapters.length;
  const taken = [];
  const gone = new Set();
  const owners = rows.map((row, i) => {
    // Else a row goes with the one chapter it can belong to, or with the one it stands right after.
    const could = chapters.filter((c) => fits(row, c));
    const next = chapters[chapters.indexOf(could.at(-1)) + 1];
    const alone = could.length === 1 || (next && next[0].at > row[0].from && !rows.some((o) => o !== row && o[0].from > could.at(-1)[0].at && o[0].from < next[0].at));
    const own = inTurn ? chapters[i] : alone ? could.at(-1) : null;
    return fits(row, own) ? own : null;
  });
  rows.forEach((row, i) => {
    const own = owners[i];
    // Of two rows for one chapter the one under "Notes" has them, or else the later.
    const rivals = rows.filter((_, j) => owners[j] === own);
    if (!own || row !== (rivals.findLast((o) => o.headed) || rivals.at(-1))) return;
    for (const { n, from, own: at } of row) {
      const call = own.find((c) => c.n === n) || own.findLast((c) => c.n < n) || own[0];
      const { line, page } = lines[from];
      const cut = beginsAs(line, n);
      const shift = (ranges, length) => normalizeRanges(ranges.map(([s, e]) => [s - cut, e - cut]), length);
      const text = line.text.slice(cut);
      const first = { ...line, text, em: shift(line.em, text.length), strong: shift(line.strong, text.length), supers: [] };
      const joined = joinLinesIntoParagraph([first, ...at.slice(1).map((k) => lines[k].line)], documentHyphenWords, false);
      taken.push({ calledOn: call.page, mark: String(n), page: page.page, pageLabel: page.pageLabel, paragraphs: [joined.text], ...(joined.em.length ? { em: joined.em } : {}), ...(joined.strong.length ? { strong: joined.strong } : {}) });
      for (const k of at) gone.add(lines[k].line);
    }
    const head = lines[row[0].from - 1]?.line;
    if (head && NOTES_HEADING_RE.test(head.text)) gone.add(head);
  });
  if (gone.size) for (const pg of pages) pg.lines = pg.lines.filter((l) => !gone.has(l));
  return taken;
}

// Collect mid-line hyphenated compounds appearing across the document (e.g. "pre-training", "self-attention")
// so line-break hyphenation joining preserves genuine compounds automatically.
function collectDocumentHyphenWords(pages) {
  const set = new Set();
  const re = /\b([a-z]{2,14}-[a-z]{2,18})\b/gi;
  for (const pg of pages) {
    for (const line of pg.lines) {
      let m;
      while ((m = re.exec(line.text)) !== null) {
        set.add(m[1].toLowerCase());
      }
    }
  }
  const { words, english } = wordsOf(pages);
  set.words = english ? words : null;
  for (const line of pages.flatMap((pg) => pg.lines)) if (line.initial) spaceAfterInitial(line, words);
  return set;
}

/** "I" and "read" are two words, "T" and "hese" are one: what the rest of the document writes tells. */
function spaceAfterInitial(line, words) {
  const at = line.initial;
  const own = line.text.slice(0, at).toLowerCase().replace(/[^\p{L}]/gu, '');
  const rest = /^\p{L}+/u.exec(line.text.slice(at))?.[0].toLowerCase();
  if (!rest || words.has(own + rest) || !words.has(rest) || (words.get(own) || 0) < 2) return;
  line.text = `${line.text.slice(0, at)} ${line.text.slice(at)}`;
  const on = (n) => (n > at ? n + 1 : n);
  for (const kind of ['em', 'strong']) line[kind] = line[kind].map(([s, e]) => [s === at ? s + 1 : on(s), on(e)]);
  for (const mark of line.supers) Object.assign(mark, { start: on(mark.start), end: on(mark.end) });
}

/** The words of a document and how often each stands in it, without the halves a line's end has cut, and whether it is English. */
function wordsOf(pages) {
  const words = new Map();
  let all = 0;
  for (const pg of pages) {
    let cut = false;
    for (const { text, initial } of pg.lines) {
      const own = text.slice(initial || 0).toLowerCase().match(/\p{L}+(?:['’-]\p{L}+)*-?/gu) || [];
      const cuts = /\p{L}[-\u00AD\u2010\u2011]$/u.test(text);
      own.forEach((w, i) => {
        if (((cut || initial) && !i) || (cuts && i === own.length - 1)) return;
        all++;
        for (const part of [w, ...(/-/.test(w) ? w.split('-') : [])]) words.set(part, (words.get(part) || 0) + 1);
      });
      cut = cuts;
    }
  }
  const small = ['the', 'of', 'and', 'to', 'in'].map((w) => words.get(w) || 0);
  return { words, english: small.every(Boolean) && small.reduce((a, b) => a + b, 0) > all * 0.08 };
}

// Beginnings and ends of words written as one, though each half is a word too: "with-out", "some-thing", "friend-ship".
const WRITTEN_AS_ONE_START = new Set(
  'a an any as after be back but can car every fore gentle grand hand hood house how in it may mid my never no not off on our out over per some step sun super them there to un under up where what when who whom with your'.split(' ')
);
const WRITTEN_AS_ONE_END = new Set(
  'able ably age al ance ant ate body day days dom ed en ence ent er ers ever ful hood hold in ing ings ion ions ish ism ist less light like ly man men ment ments mother father ness one or ors out room self selves ship ships side sides sion some ted ten ter thing things time times ting tion tions ty ward wards way ways where wife wise work works'.split(' ')
);

/** Whether an English word that a line's end cut in two has its hyphen of its own: "long-lived", and not "com-pare". */
function hyphenOfItsOwn(first, second, words) {
  if (!words || words.has(first + second) || first.length < 2 || second.length < 2) return false;
  if (words.has(first) && words.has(second) && second.length > 2 && !BOUND_HYPHEN_PREFIXES.has(first) && !WRITTEN_AS_ONE_START.has(first) && !WRITTEN_AS_ONE_END.has(second)) return true;
  // Nobody cuts a word there: "proo-fsheets" could be cut, "proof-sheets" could not.
  if (!words.has(first) && !words.has(second)) return false;
  let at = 0;
  return !hyphenateSync(first + second).split('\u00AD').some((part) => (at += part.length) === first.length);
}

const KEEP_HYPHEN_SUFFIXES = new Set([
  'aligned', 'based', 'driven', 'aware', 'specific', 'oriented', 'level',
  'tuned', 'trained', 'weighted', 'dimensional', 'scale',
  'encoded', 'decoded', 'mapped', 'agnostic', 'invariant', 'preserving',
]);
const BOUND_HYPHEN_PREFIXES = new Set([
  'un', 'in', 'im', 'ir', 'il', 're', 'de', 'ex', 'en', 'em', 'be', 'al', 'ad', 'ab', 'at',
  'co', 'con', 'com', 'dis', 'mis', 'mal', 'non', 'per', 'pre', 'pro', 'sub', 'sup', 'tra', 'trans',
  'int', 'inter', 'intra', 'over', 'under', 'out', 'fore', 'for', 'up', 'down', 'mid', 'ec', 'multi',
]);
const CJK_NO_SPACE_END_RE = /[\u3000-\u303F\u3040-\u30FF\u3400-\u4DBF\u4E00-\u9FFF\uF900-\uFAFF\uFF01-\uFF60]$/;
const CJK_NO_SPACE_START_RE = /^[\u3000-\u303F\u3040-\u30FF\u3400-\u4DBF\u4E00-\u9FFF\uF900-\uFAFF\uFF01-\uFF60]/;

function shouldDeHyphenate(prevText, nextText, prevEndedSoftHyphen, documentHyphenWords) {
  if (prevEndedSoftHyphen) return { join: true, stripHyphen: false };
  if (!prevText || !nextText) return { join: false, stripHyphen: false };
  // Only consider a single trailing hyphen (`-`, `\u2010`, `\u2011`), never `--`, `—`, `–`, or ` -`.
  if (!/\p{L}[-\u2010\u2011]$/u.test(prevText)) return { join: false, stripHyphen: false };
  if (/--$/.test(prevText)) return { join: false, stripHyphen: false };
  // Capitalized second half (e.g. non-Euclidean, Trans-Atlantic): join directly while keeping the hyphen.
  if (/^\p{Lu}/u.test(nextText)) return { join: true, stripHyphen: false };
  // Next line must begin with a lowercase letter to join/de-hyphenate.
  if (!/^\p{Ll}/u.test(nextText)) return { join: false, stripHyphen: false };

  const prefixMatch = /([\p{L}]+)[-\u2010\u2011]$/u.exec(prevText);
  const nextWordMatch = /^([\p{L}]+)/u.exec(nextText);
  if (!prefixMatch || !nextWordMatch) return { join: false, stripHyphen: false };

  const prefix = prefixMatch[1].toLowerCase();
  const nextWord = nextWordMatch[1].toLowerCase();
  const compound = `${prefix}-${nextWord}`;

  // If the hyphenated compound appears mid-line in this document, keep the hyphen (no space!).
  if (documentHyphenWords && documentHyphenWords.has(compound)) {
    return { join: true, stripHyphen: false };
  }
  if (KEEP_HYPHEN_PREFIXES.has(prefix)) {
    return { join: true, stripHyphen: false };
  }
  if (CONDITIONAL_HYPHEN_PREFIXES.has(prefix)) {
    const rootRe = CONDITIONAL_HYPHEN_ROOTS[prefix];
    if (rootRe && rootRe.test(nextWord)) {
      return { join: true, stripHyphen: false };
    }
  }
  if (prefix.length >= 3 && !BOUND_HYPHEN_PREFIXES.has(prefix) && KEEP_HYPHEN_SUFFIXES.has(nextWord)) {
    return { join: true, stripHyphen: false };
  }
  if (hyphenOfItsOwn(prefix, nextWord, documentHyphenWords?.words)) return { join: true, stripHyphen: false };
  return { join: true, stripHyphen: true };
}

/** Whether a dash at a line's end or beginning stands right against the words, as in "them—the": there no space comes in. */
function dashHolds(before, after) {
  return /[^\s—―–-](?:[—―–]|--)$/u.test(before) || (/^(?:[—―]|--)[^\s—―-]/u.test(after) && !/[.!?…:]["'”’)\]»]*$/.test(before));
}

export function joinLinesIntoParagraph(lines, documentHyphenWords, trackPageBreaks = true, verse = false) {
  let text = '';
  const em = [];
  const strong = [];
  const supers = [];
  const pageBreaks = [];
  let startPage = lines[0]?.page || 1;
  let startPageLabel = lines[0]?.pageLabel || String(startPage);
  let lastPage = startPage;
  let prevEndedSoftHyphen = false;

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const lineText = line.text;
    if (!lineText) continue;

    let offset;
    if (text.length === 0) {
      offset = 0;
      text = lineText;
    } else {
      const hy = verse ? {} : shouldDeHyphenate(text, lineText, prevEndedSoftHyphen, documentHyphenWords);
      if (verse) {
        text += '\n';
        offset = text.length;
        text += lineText;
      } else if (hy.join) {
        if (hy.stripHyphen) {
          text = text.slice(0, -1);
          // Clamp any ranges that ended on the stripped hyphen.
          for (const r of em) { if (r[1] > text.length) r[1] = text.length; }
          for (const r of strong) { if (r[1] > text.length) r[1] = text.length; }
        }
        offset = text.length;
        text += lineText;
      } else if (CJK_NO_SPACE_END_RE.test(text) && CJK_NO_SPACE_START_RE.test(lineText)) {
        offset = text.length;
        text += lineText;
      } else {
        if (!dashHolds(text, lineText)) text += ' ';
        offset = text.length;
        text += lineText;
      }
    }

    if (trackPageBreaks && line.page !== lastPage) {
      pageBreaks.push({ offset, page: line.page, pageLabel: line.pageLabel });
      lastPage = line.page;
    }

    for (const [s, e] of line.em || []) {
      em.push([s + offset, e + offset]);
    }
    for (const [s, e] of line.strong || []) {
      strong.push([s + offset, e + offset]);
    }
    for (const sup of line.supers || []) {
      supers.push({
        start: sup.start + offset,
        end: sup.end + offset,
        mark: sup.mark,
        page: line.page,
      });
    }

    prevEndedSoftHyphen = Boolean(line.endsWithSoftHyphen);
  }

  return {
    text,
    em: normalizeRanges(em, text.length),
    strong: normalizeRanges(strong, text.length),
    supers,
    page: startPage,
    pageLabel: startPageLabel,
    endPage: lastPage,
    pageBreaks,
    ...(prevEndedSoftHyphen ? { _endsSoftHyphen: true } : {}),
  };
}

/** Whether a line of a cell was ended where the next word still had room. */
const endedInCell = (line, next, room) => !/\p{L}[-\u00AD\u2010\u2011]$/u.test(line.text) && !line.endsWithSoftHyphen &&
  line.x1 - line.x0 + ((CJK_NO_SPACE_START_RE.test(next.text) ? 1 : next.text.search(/\s|$/)) + 1.5) * ((next.x1 - next.x0) / Math.max(1, next.text.length)) < room;

/** A picture among the words: the part of the printed page where it stands. The words drawn into it are found, and not read as text. */
const figureBlock = ({ table: { x0, y0, x1, y1, words }, page, pageLabel }) => ({ kind: 'pdf-page', page, pageLabel, crop: [x0, y0, x1, y1].map((v) => Math.round(v * 10) / 10), width: Math.round(x1 - x0), height: Math.round(y1 - y0), text: '', ...(words ? { alt: words } : {}) });

/** A table as it is kept: its cells are text, and a line that was ended by hand stays a line. */
function tableBlock({ table, page, pageLabel }, pages, documentHyphenWords) {
  const words = wordsOfTable(table, (lines, room) => {
    const parts = [];
    for (const line of lines) if (parts.length && !endedInCell(parts.at(-1).at(-1), line, room)) parts.at(-1).push(line); else parts.push([line]);
    return parts.map((part) => joinLinesIntoParagraph(part, documentHyphenWords, false).text).join('\n');
  });
  const pageBreaks = words.breaks.map((b) => ({ ...b, pageLabel: pages[b.page - 1].pageLabel }));
  return { kind: 'table', ...words, breaks: undefined, page, pageLabel, endPage: pageBreaks.at(-1)?.page ?? page, pageBreaks, em: [], strong: [], supers: [] };
}

function classifyHeadingsAndAssembleBlocks(pages, bodyFontSize, documentHyphenWords) {
  // Compute normal line leading across body lines.
  const leadings = [];
  for (const pg of pages) {
    for (let i = 1; i < pg.lines.length; i++) {
      const prev = pg.lines[i - 1];
      const cur = pg.lines[i];
      if (cur.col !== prev.col || cur.table || prev.table) continue;
      if (Math.abs(cur.height - bodyFontSize) > bodyFontSize * 0.15) continue;
      const dy = cur.y - prev.y;
      if (dy > bodyFontSize * 0.8 && dy < bodyFontSize * 2.2) {
        leadings.push(dy);
      }
    }
  }
  const normalLeading = median(leadings, bodyFontSize * 1.25);

  // Compute distinct heading font-size tiers (>= 1.18 * bodyFontSize) to assign heading levels 1..6.
  const headingSizeThreshold = bodyFontSize * 1.18;
  const headingBuckets = [];
  for (const pg of pages) {
    for (const line of pg.lines) {
      if (line.height >= headingSizeThreshold && line.text.length <= 220 && !line.table) {
        const rounded = Math.round(line.height * 2) / 2;
        if (!headingBuckets.some((b) => Math.abs(b - rounded) <= 0.6)) {
          headingBuckets.push(rounded);
        }
      }
    }
  }
  headingBuckets.sort((a, b) => b - a);

  const TOC_DOT_LEADER_RE = /\.{3,}|\.\s+\.\s+\./;
  const EXPLICIT_CHAPTER_HEADING_RE =
    /^(?:(?:chapter|part|book|section|act|scene)\s+(?:\d+|[ivxlcdm]+|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen|twenty)(?:\s*[:.\-–—]\s*\S.*)?|(?:prologue|epilogue|preface|foreword|afterword|interlude|appendix(?:\s+[a-z0-9]+)?)(?:\s*[:.\-–—]\s*\S.*)?)$/i;

  // Whether a page's last line is where a paragraph stops, so that a heading over the next page is not its sentence going on:
  // it ends in a stop (a note's number may follow), or it stops well short of the measure, as a signature or a source does.
  const endsAParagraph = (line) => {
    if (line.table) return true;
    const text = line.text;
    if (/[.!?:]["'”’)\]]*$/.test(text)) return true;
    if (/(?:(?<!\d)|\b(?:1[4-9]\d\d|20\d\d))[.!?]["'”’)\]]*(?:\d{1,3}| ?\[\d{1,3}(?:[,–-] ?\d{1,3})*\]|[¹²³⁰⁴-⁹*†‡]+)$/.test(text)) return true;
    if (/(?:(?:\b(?:1[4-9]\d\d|20\d\d)|(?<!\b(?:pp|ch|cf|eq|pt|bk|vs|dr|mr|ms|st|no|ed|id|op|vol|fig|sec|art|par|nos|mrs|eds|ser|rev|num|jan|feb|mar|apr|jun|jul|aug|sep|oct|nov|dec|al))\b\p{L}{2,})[.!?]["'”’)\]]*|[!?]["'”’)\]]*) \d{1,3}$/u.test(text)) return true;
    const margin = colMargins.get(`${line.page}:${line.col}`);
    if (!margin) return false;
    const shortFromLeft = line.x1 - margin.left < margin.width * 0.6;
    const shortShifted = line.x0 - margin.left > margin.width * 0.15 && line.x1 - line.x0 < margin.width * 0.6;
    return (shortFromLeft || shortShifted) && !/[,;\-—–]$/.test(text) && !/\b(?:a|an|and|as|at|by|for|from|in|of|on|or|see|the|to|with)$/i.test(text);
  };

  // A heading set like the text but wholly in bold, as in a thesis: short, without a stop, between the end of a paragraph
  // and a full line of plain text. It may run on to a second line.
  const plainText = pages.flatMap((pg) => pg.lines).filter((l) => l.allBold).length < pages.reduce((n, pg) => n + pg.lines.length, 0) * 0.3;
  const boldHeading = (line, prevLine, nextLine, thirdLine, prevPageLastLine) => {
    const margin = colMargins.get(`${line.page}:${line.col}`);
    if (!plainText || !margin || !line.allBold || line.height < bodyFontSize * 0.95 || line.text.length < 3 || line.text.length > 100) return false;
    if (!/^["'“‘«(]*[\p{Lu}\p{Lo}\d]/u.test(line.text) || !/\p{L}/u.test(line.text) || /[.,;:]$/.test(line.text)) return false;
    if (CAPTION_START_RE.test(line.text) || BULLET_START_RE.test(line.text) || TOC_DOT_LEADER_RE.test(line.text)) return false;
    const above = prevLine && prevLine.col === line.col ? prevLine : !prevLine ? prevPageLastLine : null;
    if (above && above.headingLevel === 0 && (above.allBold || !endsAParagraph(above))) return false;
    const runsOn = nextLine?.allBold && nextLine.col === line.col && line.x1 - line.x0 > margin.width * 0.6 && nextLine.x1 - nextLine.x0 < margin.width * 0.85;
    const text = runsOn ? thirdLine : nextLine;
    if (!text || text.table || text.allBold || text.col !== line.col || (!runsOn && line.x1 - line.x0 > margin.width * 0.85)) return false;
    return text.x1 - text.x0 > margin.width * 0.6 && /^["'“‘«(\[]*[\p{Lu}\p{Lo}\d]/u.test(text.text);
  };

  const headingLevelForLine = (line, prevLine, nextLine, prevPageLastLine = null, thirdLine = null) => {
    if (line.table) return 0;
    if (line.scanLevel !== undefined) return line.scanLevel;   // the sizes of a scan are guesses
    const text = line.text;
    if (!text || text.length > 160) return 0;
    if (CAPTION_START_RE.test(text)) return 0;
    if (/^\d+$/.test(text)) return 0;
    // Reject long prose sentences that happen to be set in a slightly larger font (e.g. permission notices).
    if (text.length > 60 && /[.!?]$/.test(text)) return 0;

    // Primary rule: font size >= 1.18 * median body font size.
    if (line.height >= headingSizeThreshold && !/[,;]$/.test(text)) {
      const idx = headingBuckets.findIndex((b) => Math.abs(b - line.height) <= 0.75);
      return Math.min(6, Math.max(1, (idx === -1 ? 1 : idx + 1)));
    }

    const prevPageEndedClean = !prevPageLastLine || endsAParagraph(prevPageLastLine);
    const separatedAbove =
      (!prevLine && prevPageEndedClean) ||
      (prevLine && (prevLine.col !== line.col || line.y - prevLine.y > normalLeading * 1.18));
    const wrapsLowerNext = Boolean(
      nextLine &&
        nextLine.col === line.col &&
        nextLine.y - line.y <= normalLeading * 1.35 &&
        /^\p{Ll}/u.test(nextLine.text)
    );

    // Secondary rule: standalone chapter/part/section heading (e.g. "Chapter 2: Gears and Counterweights" at top of page)
    // Never trigger mid-sentence across a page break, on TOC dot-leader rows (or wrapped lines above them), or on long non-bold prose sentences.
    const nextIsTocDots = Boolean(
      nextLine &&
        nextLine.col === line.col &&
        nextLine.y - line.y <= normalLeading * 1.6 &&
        TOC_DOT_LEADER_RE.test(nextLine.text)
    );
    const endsDanglingWord = /\b(?:and|or|of|for|the|to|in|with)$/.test(text);
    if (
      text.length <= (line.allBold ? 120 : 70) &&
      line.height >= bodyFontSize * 0.95 &&
      !/[.!,;]$/.test(text) &&
      !TOC_DOT_LEADER_RE.test(text) &&
      !nextIsTocDots &&
      !endsDanglingWord &&
      (line.allBold || separatedAbove) &&
      !wrapsLowerNext &&
      EXPLICIT_CHAPTER_HEADING_RE.test(text)
    ) {
      return headingBuckets.length > 0 ? 2 : 1;
    }

    // Tertiary rule: standalone short bold numbered/named section heading (e.g. "2 Related Work", "2.1 Encoder", "Abstract").
    // Never promote 3+-line bold paragraphs or huge numbered items/records (e.g. "433. Narrated...").
    const wrapsMultiBoldPara = Boolean(
      nextLine &&
        nextLine.allBold &&
        nextLine.col === line.col &&
        nextLine.y - line.y <= normalLeading * 1.4 &&
        (wrapsLowerNext ||
          (thirdLine && thirdLine.allBold && thirdLine.col === line.col && thirdLine.y - nextLine.y <= normalLeading * 1.4))
    );
    if (
      line.allBold &&
      text.length <= 100 &&
      line.height >= bodyFontSize * 0.98 &&
      !/[.!,;]$/.test(text) &&
      !wrapsMultiBoldPara &&
      (line.height >= bodyFontSize * 1.07 || separatedAbove)
    ) {
      const secNum = /^(\d+(?:\.\d+)*|[A-Z])\.?\s+[A-Z]/.exec(text);
      if (secNum) {
        const leadNum = /^\d+/.exec(secNum[1]);
        if (!leadNum || parseInt(leadNum[0], 10) <= 50) {
          const depth = secNum[1].includes('.') ? secNum[1].split('.').length : 1;
          line.byBoldNum = true;
          return Math.min(6, depth + 1);
        }
      }
      if (/^(?:abstract|introduction|background|related work|method|methods|methodology|experiments|results|discussion|conclusion|conclusions|acknowledgments?|references|appendix|bibliography|preface|foreword|epilogue)$/i.test(text)) {
        return 2;
      }
    }

    return 0;
  };

  // Compute per-column left & right margins per page for indent & short-line paragraph break detection.
  const colMargins = new Map();
  for (const pg of pages) {
    const byCol = new Map();
    for (const line of pg.lines) {
      if (line.table || Math.abs(line.height - bodyFontSize) > bodyFontSize * 0.2) continue;
      if (!byCol.has(line.col)) byCol.set(line.col, { xs: [], x1s: [] });
      byCol.get(line.col).xs.push(line.x0);
      byCol.get(line.col).x1s.push(line.x1);
    }
    for (const [col, data] of byCol) {
      data.xs.sort((a, b) => a - b);
      data.x1s.sort((a, b) => a - b);
      const left = data.xs[Math.floor(data.xs.length * 0.15)] ?? 0;
      const right = data.x1s[Math.floor(data.x1s.length * 0.85)] ?? pg.width;
      colMargins.set(`${pg.page}:${col}`, { left, right, width: Math.max(40, right - left), end: data.x1s.at(-1) });
    }
  }

  // Prose goes to a new line only where the next word has no room. A line that ends sooner, and not with its sentence, was
  // ended by whoever wrote it. The room is that of the lines around it: beside a picture, and in a quotation set in from
  // both sides, prose has less of it than the page.
  const roomNeeded = (line, next, spare) => {
    const letter = (next.x1 - next.x0) / Math.max(1, next.text.length);
    const word = CJK_NO_SPACE_START_RE.test(next.text) ? 2 : next.text.search(/\s|$/);
    return line.x1 - line.x0 + (word < 0 ? next.text.length : word + spare) * letter;
  };
  const widest = (lines) => Math.max(...lines.map((l) => l.x1 - l.x0));
  const endedByHand = (lines, i, spare = 1.5) => {
    const line = lines[i];
    if (/\p{L}[-\u00AD\u2010\u2011]$/u.test(line.text) || line.endsWithSoftHyphen) return false;
    const before = lines.slice(Math.max(0, i - 5), i);
    const after = lines.slice(i + 1, i + 6);
    const room = before.length > 1 ? Math.min(widest([...before, line]), widest(after)) : widest([...lines.slice(0, i + 1), ...after.slice(0, 3)]);
    return roomNeeded(line, lines[i + 1], spare) < room;
  };
  const headed = (line) => /^["'“‘«(\[]*\p{Lu}/u.test(line.text) && /\p{Ll}/u.test(line.text);
  const onPages = [];
  for (const pg of pages) {
    const groups = [];
    let last = null;
    for (const line of pg.lines) {
      if (line.table || Math.abs(line.height - bodyFontSize) > bodyFontSize * 0.2) { last = null; continue; }
      if (last && last.col === line.col && line.y > last.y && line.y - last.y <= normalLeading * 1.35) groups.at(-1).push(line);
      else groups.push([line]);
      last = line;
    }
    const counts = groups.map((lines) => {
      const asked = lines.slice(1).map((_, i) => i).filter((i) => !/[.!?:…؟۔।。！？：]["'”’)\]»」』）]*$/.test(lines[i].text) && !TOC_DOT_LEADER_RE.test(lines[i].text));
      return { lines, asked, byHand: asked.filter((i) => endedByHand(lines, i, 4)).length, capitals: asked.filter((i) => headed(lines[i + 1])).length };
    });
    // Older verse begins each line with a capital, in the middle of a sentence too. Eight such lines tell; three do where
    // the page had room for more words on them.
    const mostly = (list) => sum(list, (c) => c.capitals) >= sum(list, (c) => c.asked.length) * 0.8;
    const sum = (list, of) => list.reduce((n, c) => n + of(c), 0);
    const roomLeft = (c) => {
      const margin = colMargins.get(`${pg.page}:${c.lines[0].col}`);
      return margin && c.asked.every((i) => c.lines[i].x0 + roomNeeded(c.lines[i], c.lines[i + 1], 4) < margin.end);
    };
    const together = counts.filter((c) => c.asked.length && mostly([c]));
    const manyCapitals = sum(together, (c) => c.asked.length) >= 8 && mostly(counts);
    const capital = (c) => (c.asked.length ? mostly([c]) && (c.asked.length >= 8 || manyCapitals || (c.asked.length >= 3 && roomLeft(c))) : manyCapitals && c.lines.length > 1);
    // Three lines tell little alone. Stanzas do together: most of them have a line that ends well before the longest line of
    // all, and some one that ends before the longest of its own. Paragraphs, quotations and text beside a picture do not.
    const small = counts.filter((c) => c.asked.length && c.asked.length < 6);
    const longest = Math.max(0, ...small.map((c) => widest(c.lines)));
    for (const c of small) c.free = c.asked.some((i) => roomNeeded(c.lines[i], c.lines[i + 1], 2) < longest);
    const free = small.filter((c) => c.free);
    const stanzas = free.length > 1 && free.length >= small.length * 0.6 && sum(free, (c) => c.asked.filter((i) => endedByHand(c.lines, i)).length) >= sum(free, (c) => c.asked.length) * 0.2;
    for (const c of counts) {
      const old = capital(c);
      const verse = old || (c.asked.length >= 6 ? c.byHand >= Math.max(3, c.asked.length * 0.4) : stanzas && (c.free || !c.asked.length));
      for (const line of c.lines) line.verse = verse && (old ? 'capitals' : c.asked.length >= 6 ? 'long' : 'stanza');
      const margin = colMargins.get(`${pg.page}:${c.lines[0].col}`);
      if (margin && verse) margin.verse = true;
    }
    if (counts.length) onPages.push(counts);
  }
  // A few lines of such a poem at the head or the foot of a page tell too little by themselves: they go with the rest of it.
  const goesWith = (c, other) => {
    if (other.lines[0].verse !== 'capitals' || c.lines[0].verse || Math.abs(c.lines[0].height - other.lines[0].height) > 0.6) return;
    if (c.lines.filter(headed).length >= c.lines.length * 0.8) for (const line of c.lines) line.verse = 'capitals';
  };
  for (let i = 1; i < onPages.length; i++) goesWith(onPages[i][0], onPages[i - 1].at(-1));
  for (let i = onPages.length - 1; i > 0; i--) goesWith(onPages[i - 1].at(-1), onPages[i][0]);
  const foot = Math.max(0, ...pages.map((pg) => pg.lines.at(-1)?.y || 0));

  const asMargins = [...colMargins.values()];
  const poems = asMargins.length > 2 && asMargins.filter((m) => m.verse).length > asMargins.length * 0.8; // a book of them

  // Build ordered stream of lines with heading levels attached.
  const allLines = [];
  let prevPageLastLine = null;
  for (const pg of pages) {
    for (let i = 0; i < pg.lines.length; i++) {
      const line = pg.lines[i];
      const prev = i > 0 ? pg.lines[i - 1] : null;
      const next = i + 1 < pg.lines.length ? pg.lines[i + 1] : null;
      line.pageLabel = pg.pageLabel;
      line.headingLevel = headingLevelForLine(line, prev, next, i === 0 ? prevPageLastLine : null, pg.lines[i + 2] || null);
      if (!line.headingLevel && line.scanLevel === undefined) {
        if (prev?.boldHeading === 'runs on') Object.assign(line, { headingLevel: prev.headingLevel, boldHeading: 'ends', byBold: prev.byBold });
        else if (boldHeading(line, prev, next, pg.lines[i + 2], i === 0 ? prevPageLastLine : null)) Object.assign(line, { headingLevel: 2, boldHeading: next.allBold ? 'runs on' : 'ends', byBold: true });
      }
      // "1.2 What the Books Show About the Boats on the River" may need a second line too
      if (line.headingLevel && !line.boldHeading && line.allBold && line.height < headingSizeThreshold && next?.allBold && next.col === line.col && !/^\d/.test(next.text) &&
        next.y - line.y <= normalLeading * 1.18 && line.x1 - line.x0 > (colMargins.get(`${line.page}:${line.col}`)?.width ?? Infinity) * 0.6 && !pg.lines[i + 2]?.allBold) line.boldHeading = 'runs on';
      allLines.push(line);
    }
    if (pg.lines.length > 0) prevPageLastLine = pg.lines[pg.lines.length - 1];
  }

  // The questions of an interview, the names over what is said, the words of a glossary: they stand alone, but they are no
  // chapters. There are many of them for the text between, or the same come again and again, or they ask something.
  const inBold = allLines.filter((l, i) => l.byBold && allLines[i - 1]?.boldHeading !== 'runs on');
  const texts = new Set(inBold.map((l) => l.text));
  if (texts.size < inBold.length * 0.75 || inBold.filter((l) => /\?["'”’)]*$/.test(l.text)).length * 3 > inBold.length || (inBold.length > 3 && allLines.length < inBold.length * 9)) {
    for (const line of allLines) if (line.byBold) Object.assign(line, { headingLevel: 0, standsAlone: true });
  }

  // A dense run of body-sized bold numbered lines (e.g. "1. To lead...", "2. To teach...", ..., "20. ...")
  // with only a few lines of text between items is an enumerated list, not chapters.
  const boldNumIdx = [];
  for (let i = 0; i < allLines.length; i++) {
    if (allLines[i].byBoldNum && allLines[i].headingLevel > 0) boldNumIdx.push(i);
  }
  for (let k = 0; k < boldNumIdx.length;) {
    let end = k;
    while (end + 1 < boldNumIdx.length && boldNumIdx[end + 1] - boldNumIdx[end] <= 18) end++;
    if (end - k + 1 >= 4) {
      const gaps = [];
      for (let j = k; j < end; j++) gaps.push(boldNumIdx[j + 1] - boldNumIdx[j]);
      if (median(gaps, 99) <= 10) {
        for (let j = k; j <= end; j++) {
          const idx = boldNumIdx[j];
          Object.assign(allLines[idx], { headingLevel: 0, standsAlone: true });
          if (allLines[idx].boldHeading === 'runs on' && allLines[idx + 1]) {
            Object.assign(allLines[idx + 1], { headingLevel: 0, standsAlone: true });
          }
        }
      }
    }
    k = end + 1;
  }

  const rawBlocks = [];
  let curBlock = null;

  const flushBlock = () => {
    if (!curBlock || !curBlock.lines.length) {
      curBlock = null;
      return;
    }
    const { lines, kind } = curBlock;
    const breaks = lines.length - 1;
    const free = lines.slice(1).filter((_, i) => endedByHand(lines, i, 2)).length;
    const byHand = kind === 'p' && breaks > 0 && lines[0].scanLevel === undefined && !lines.some((l) => TOC_DOT_LEADER_RE.test(l.text)) && (
      (lines.every((l) => l.verse || poems) && (poems || lines[0].verse !== 'long' || free >= breaks * 0.25)) || (breaks > 1 && free >= breaks * 0.6 && lines.slice(1).filter((l) => /^\p{Ll}/u.test(l.text)).length < breaks * 0.5));
    const joined = joinLinesIntoParagraph(lines, documentHyphenWords, true, byHand);
    if (joined.text) {
      const left = Math.min(...lines.map((l) => l.x0));
      rawBlocks.push({
        kind: byHand ? 'verse' : kind,
        ...(byHand ? { indents: lines.map((l) => Math.min(6, Math.round((l.x0 - left) / bodyFontSize))) } : {}),
        level: curBlock.level,
        ...(curBlock.lines[0].opens ? { opens: curBlock.lines[0].opens } : {}),
        ...joined,
      });
    }
    curBlock = null;
  };

  // A heading set like the text at the top of a page: a short line without a stop, and the next one begins anew.
  const standsOverPage = (line, next, margin) => next && next.page === line.page && next.col === line.col &&
    line.x1 - line.x0 < margin.width * 0.75 && !/[.!?,;:]["'”’)\]»]*$/.test(line.text) && /^["'“‘«(\[]*[\p{Lu}\p{Lo}]/u.test(next.text) &&
    (next.y - line.y > normalLeading * 1.2 || next.x0 - margin.left >= bodyFontSize * 0.7);

  // Works cited, an index, the parts of a play: each entry begins at the edge, and what has no room in its line goes on
  // further in. There the lines that stand in go on, and those at the edge begin, the other way about than in prose.
  const hangs = new Map(); // line -> whether an entry begins with it
  for (let from = 0, to; from < allLines.length; from = to) {
    const first = allLines[from];
    to = from + 1;
    if (first.headingLevel > 0) continue;
    while (to < allLines.length && !(allLines[to].headingLevel > 0) && allLines[to].page === first.page && allLines[to].col === first.col
      && Math.abs(allLines[to].height - first.height) <= bodyFontSize * 0.14 && allLines[to].y - allLines[to - 1].y < normalLeading * 2.6) to++;
    const run = allLines.slice(from, to), edge = Math.min(...run.map((l) => l.x0)), step = bodyFontSize * 0.7;
    const inner = run.map((l) => l.x0 - edge).filter((x) => x > 1.5), further = inner.length ? Math.min(...inner) : 0;
    if (run.length < 3 || further < step || inner.some((x) => x - further > 1.5) || run.length - inner.length < 2 || run.some((l) => l.verse)) continue;
    const end = Math.max(...run.map((l) => l.x1)), full = (i) => run[i - 1].x0 + roomNeeded(run[i - 1], run[i], 1) > end - bodyFontSize * 0.2;
    const at = run.map((l, i) => i).slice(1), goOn = at.filter((i) => run[i].x0 - edge > 1.5), begin = at.filter((i) => run[i].x0 - edge <= 1.5);
    if (goOn.filter(full).length < goOn.length * 0.85 || begin.filter((i) => !full(i)).length < begin.length * 0.5) continue;
    const entries = run.filter((l) => l.x0 - edge <= 1.5);
    if (entries.filter((l) => /^[\p{Lu}\p{N}\p{Pd}["'“‘«(*_]/u.test(l.text)).length < entries.length * 0.6) continue; // "de Vries" begins small
    for (const l of run) hangs.set(l, l.x0 - edge <= 1.5);
  }

  for (let i = 0; i < allLines.length; i++) {
    const line = allLines[i];
    const margin = colMargins.get(`${line.page}:${line.col}`) || {
      left: line.colX0,
      right: line.colX1,
      width: Math.max(40, line.colX1 - line.colX0),
    };

    if (line.table) {
      flushBlock();
      rawBlocks.push(line.table.figure ? figureBlock(line) : tableBlock(line, pages, documentHyphenWords));
      continue;
    }

    if (line.headingLevel > 0) {
      // Merge consecutive lines of the same multi-line heading (same page, same col, same size/level, tight leading).
      if (
        curBlock &&
        curBlock.kind === 'h' &&
        curBlock.level === line.headingLevel &&
        curBlock.lines[curBlock.lines.length - 1].page === line.page &&
        (line.scanGroup
          ? curBlock.lines[curBlock.lines.length - 1].scanGroup === line.scanGroup
          : curBlock.lines[curBlock.lines.length - 1].col === line.col &&
            Math.abs(curBlock.lines[curBlock.lines.length - 1].height - line.height) <= 0.8 &&
            (line.y - curBlock.lines[curBlock.lines.length - 1].y <= line.height * 1.55 || curBlock.lines[curBlock.lines.length - 1].boldHeading === 'runs on'))
      ) {
        curBlock.lines.push(line);
        continue;
      }
      flushBlock();
      curBlock = { kind: 'h', level: line.headingLevel, lines: [line] };
      continue;
    }

    // Current line is prose.
    if (!curBlock || curBlock.kind !== 'p') {
      flushBlock();
      curBlock = { kind: 'p', level: 0, lines: [line] };
      continue;
    }

    const prev = curBlock.lines[curBlock.lines.length - 1];
    const prevMargin = colMargins.get(`${prev.page}:${prev.col}`) || margin;
    const samePageAndCol = line.page === prev.page && line.col === prev.col;
    const isCaption = CAPTION_START_RE.test(line.text);
    const isIndented = line.x0 - margin.left >= Math.max(8, bodyFontSize * 0.7) &&
      line.x0 - margin.left <= margin.width * 0.35;
    const prevEndedHyphen = prev.endsWithSoftHyphen || (/\p{L}[-\u2010\u2011]$/u.test(prev.text) && !/--$/.test(prev.text));
    const prevEndedTerminal = (RTL_ITEM_CHAR_RE.test(prev.text) ? /[.!?؟۔]["'”’)\]»]*$/ : /[.!?]["'”’)\]]*$/).test(prev.text);
    const startsLower = /^\p{Ll}/u.test(line.text);
    const isBullet = BULLET_START_RE.test(line.text) || (LIST_MARK_RE.test(line.text) && (
      (/[.!?:;؟۔]["'”’)\]»]*$/.test(prev.text) && !/(?:^|[^\p{L}])(?:\p{Lu}|mrs?|ms|dr|st|nos?|vols?|pp?|cf|jr|sr|prof|rev|capt|gen|col)\.$/iu.test(prev.text)) ||
      prevMargin.right - prev.x1 > prevMargin.width * 0.12 ||
      (samePageAndCol && (line.x0 < prev.x0 - bodyFontSize * 0.5 || line.x0 > prev.x0 + bodyFontSize * 0.5 || line.y - prev.y > normalLeading * 1.35))
    ));

    let startNewParagraph = false;

    if (line.standsAlone || prev.standsAlone) {
      startNewParagraph = !(line.standsAlone && prev.boldHeading === 'runs on');
    } else if (samePageAndCol && hangs.has(line) && hangs.has(prev)) {
      startNewParagraph = hangs.get(line);
    } else if (isBullet || isCaption) {
      startNewParagraph = true;
    } else if (samePageAndCol) {
      const dy = line.y - prev.y;
      const gapBreak = dy > normalLeading * 1.35 || dy < -bodyFontSize * 0.5;
      const prevShort = prevMargin.right - prev.x1 > Math.max(bodyFontSize * 2.5, prevMargin.width * 0.22);
      if (gapBreak) {
        startNewParagraph = true;
      } else if (line.verse && (line.verse === 'capitals' || endedByHand([prev, line], 0))) {
        startNewParagraph = false;
      } else if (isIndented && !prevEndedHyphen && (prevEndedTerminal || !startsLower)) {
        startNewParagraph = true;
      } else if (prevShort && prevEndedTerminal && !startsLower) {
        startNewParagraph = true;
      }
    } else if (line.verse === 'capitals' && prev.verse === 'capitals' && line.page !== prev.page) {
      startNewParagraph = prev.y < foot - normalLeading * 4; // the page was not full: another poem
    } else {
      // Column break or page break: merge seamlessly when prose flows across the boundary,
      // but never merge into a figure/table/diagram in a different font size or full-width zone.
      const prevWidthRatio = (prev.x1 - prevMargin.left) / Math.max(1, prevMargin.width);
      const fontSizeJump = Math.abs(line.height - prev.height) > bodyFontSize * 0.14;
      const zoneChangedToFull = prev.col >= 0 && line.col === -1;
      const backwardSamePageCol =
        line.page === prev.page && prev.col > line.col && line.y >= prev.y - bodyFontSize;
      if (fontSizeJump || zoneChangedToFull || backwardSamePageCol) {
        startNewParagraph = true;
      } else if (
        line.page !== prev.page &&
        prevEndedTerminal &&
        ((line.allBold && line.text.length >= 4 && !/^\d+[a-z]?\.?$/i.test(line.text)) ||
          (!TOC_DOT_LEADER_RE.test(line.text) && EXPLICIT_CHAPTER_HEADING_RE.test(line.text)))
      ) {
        startNewParagraph = true;
      } else if (prevEndedHyphen || !prevEndedTerminal || startsLower) {
        startNewParagraph = false;
      } else if (line.page !== prev.page && standsOverPage(line, allLines[i + 1], margin)) {
        startNewParagraph = true;
      } else if (isIndented || prevWidthRatio < 0.78) {
        startNewParagraph = true;
      } else {
        startNewParagraph = false;
      }
    }

    if (startNewParagraph) {
      flushBlock();
      curBlock = { kind: 'p', level: 0, lines: [line] };
    } else {
      curBlock.lines.push(line);
    }
  }
  flushBlock();

  return rawBlocks;
}

// Resolve a PDF outline tree (from doc.getOutline()) into a clean tree with 1-based page numbers.
async function resolveOutlineTree(doc, items, depth = 0) {
  if (!Array.isArray(items) || !items.length) return [];
  const out = [];
  for (const item of items) {
    const label = collapseProseWhitespace(item?.title || '');
    let page = null;
    try {
      let dest = item?.dest;
      if (typeof dest === 'string') {
        dest = await doc.getDestination(dest);
      }
      if (Array.isArray(dest) && dest.length > 0) {
        if (typeof dest[0] === 'number') {
          page = dest[0] + 1;
        } else if (dest[0] && typeof dest[0] === 'object') {
          const idx = await doc.getPageIndex(dest[0]);
          if (Number.isInteger(idx) && idx >= 0) page = idx + 1;
        }
      }
    } catch {
      // Unresolvable outline destination; keep children if any.
    }
    const children = await resolveOutlineTree(doc, item?.items || [], depth + 1);
    if (label || children.length) {
      out.push({
        label: label || 'Section',
        page,
        depth,
        children,
      });
    }
  }
  return out;
}

function normHeadingForMatch(s) {
  return collapseProseWhitespace(s || '')
    .toLowerCase()
    .replace(/^\d+(?:\.\d+)*\.?\s*/, '')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
}

function findBlockIndexForOutlineEntry(blocks, entry, minIdx) {
  if (!entry.page) return -1;
  const targetNorm = normHeadingForMatch(entry.label);

  // First look for a matching heading on entry.page at or after minIdx.
  if (targetNorm) {
    for (let i = minIdx; i < blocks.length; i++) {
      const b = blocks[i];
      if (b.page > entry.page) break;
      if (b.page < entry.page) continue;
      if (b.kind === 'h') {
        const bn = normHeadingForMatch(b.text);
        if (bn && (bn === targetNorm || bn.includes(targetNorm) || targetNorm.includes(bn))) {
          return i;
        }
      }
    }
  }

  // Fallback: first block on or after entry.page.
  for (let i = minIdx; i < blocks.length; i++) {
    if (blocks[i].page >= entry.page) return i;
  }
  return -1;
}

function flattenOutline(tree, out = []) {
  for (const node of tree) {
    out.push(node);
    if (node.children?.length) flattenOutline(node.children, out);
  }
  return out;
}

function splitBlocksIntoSections(rawBlocks, outlineTree, pageCount, pages, shortTitle) {
  const sections = [];

  if (outlineTree && outlineTree.length > 0) {
    const flatAll = flattenOutline(outlineTree);
    // Avoid creating 100 tiny chapters from deeply nested outlines: pick split depth cleanly.
    let splitCandidates = flatAll.filter((n) => n.page !== null);
    if (splitCandidates.length > 60) {
      const shallow = splitCandidates.filter((n) => n.depth <= 1);
      splitCandidates = shallow.length >= 2 && shallow.length <= 60
        ? shallow
        : splitCandidates.filter((n) => n.depth === 0);
    }

    // Resolve start block indices monotonically.
    let cursor = 0;
    const resolved = [];
    for (const node of splitCandidates) {
      const idx = findBlockIndexForOutlineEntry(rawBlocks, node, cursor);
      if (idx !== -1) {
        resolved.push({ node, startIdx: idx });
        cursor = idx;
      }
    }

    // Group entries that land on the exact same startIdx (e.g. Part -> Chapter 1 at same block).
    const deduped = [];
    for (const r of resolved) {
      if (deduped.length > 0 && deduped[deduped.length - 1].startIdx === r.startIdx) {
        deduped[deduped.length - 1].aliases.push(r.node);
      } else {
        deduped.push({ primary: r.node, startIdx: r.startIdx, aliases: [r.node] });
      }
    }

    if (deduped.length > 0) {
      if (deduped[0].startIdx > 0) {
        sections.push({
          title: shortTitle || 'Opening',
          depth: 0,
          tocPath: [shortTitle || 'Opening'],
          blocks: rawBlocks.slice(0, deduped[0].startIdx),
          outlineNodes: [],
        });
      }
      for (let i = 0; i < deduped.length; i++) {
        const start = deduped[i].startIdx;
        const end = i + 1 < deduped.length ? deduped[i + 1].startIdx : rawBlocks.length;
        const slice = rawBlocks.slice(start, end);
        if (!slice.length) continue;
        sections.push({
          title: deduped[i].primary.label,
          depth: deduped[i].primary.depth || 0,
          tocPath: [deduped[i].primary.label],
          blocks: slice,
          outlineNodes: deduped[i].aliases,
        });
      }
    }
  }

  // Fallback 1: split on detected major headings (level <= 2) when no outline produced sections.
  if (sections.length === 0) {
    const majorIndices = [];
    for (let i = 0; i < rawBlocks.length; i++) {
      if (rawBlocks[i].kind === 'h' && rawBlocks[i].level <= 2) {
        if (i === 0) continue;
        // Require at least one prose paragraph (or substantial text) since the previous split so
        // title/author/affiliation headers never splinter into tiny empty chapters.
        const prevStart = majorIndices.length > 0 ? majorIndices[majorIndices.length - 1] : 0;
        const sliceSoFar = rawBlocks.slice(prevStart, i);
        const proseCount = sliceSoFar.filter((b) => b.kind === 'p' || b.kind === 'verse').length;
        const charsSoFar = sliceSoFar.reduce((s, b) => s + b.text.length, 0);
        if (proseCount === 0 && charsSoFar < 200) continue;
        majorIndices.push(i);
      }
    }

    if (majorIndices.length >= 2 && majorIndices.length <= 40) {
      if (majorIndices[0] > 0) {
        sections.push({
          title: shortTitle || 'Opening',
          depth: 0,
          tocPath: [shortTitle || 'Opening'],
          blocks: rawBlocks.slice(0, majorIndices[0]),
          outlineNodes: [],
        });
      }
      for (let i = 0; i < majorIndices.length; i++) {
        const start = majorIndices[i];
        const end = i + 1 < majorIndices.length ? majorIndices[i + 1] : rawBlocks.length;
        const slice = rawBlocks.slice(start, end);
        if (!slice.length) continue;
        const title = collapseProseWhitespace(rawBlocks[start].text).slice(0, 120) || `Section ${i + 1}`;
        sections.push({
          title,
          depth: Math.max(0, (rawBlocks[start].level || 1) - 1),
          tocPath: [title],
          blocks: slice,
          outlineNodes: [],
        });
      }
    }
  }

  // Fallback 1b: plain-paragraph chapter headings (repeated speaker names, printed TOC witness, numbered plain lines).
  if (sections.length === 0) {
    const promoted = promotePlainChapterHeadings(rawBlocks, { title: shortTitle || '', level: 2 });
    if (promoted) {
      const plainIndices = [];
      for (let i = 0; i < rawBlocks.length; i++) {
        if (rawBlocks[i].plain && rawBlocks[i].begins) plainIndices.push(i);
      }
      if (plainIndices.length >= 3 && plainIndices.length <= 250) {
        if (plainIndices[0] > 0) {
          sections.push({
            title: shortTitle || 'Opening',
            depth: 0,
            tocPath: [shortTitle || 'Opening'],
            blocks: rawBlocks.slice(0, plainIndices[0]),
            outlineNodes: [],
          });
        }
        for (let i = 0; i < plainIndices.length; i++) {
          const start = plainIndices[i];
          const end = i + 1 < plainIndices.length ? plainIndices[i + 1] : rawBlocks.length;
          const slice = rawBlocks.slice(start, end);
          if (!slice.length) continue;
          const title = collapseProseWhitespace(rawBlocks[start].text).slice(0, 120) || `Section ${i + 1}`;
          sections.push({
            title,
            depth: 0,
            tocPath: [title],
            blocks: slice,
            outlineNodes: [],
          });
        }
      }
    }
  }

  // Fallback 2: clean ~15-page sections (or a single section for <= 15 pages).
  if (sections.length === 0) {
    const chunkSize = 15;
    if (pageCount <= chunkSize) {
      sections.push({
        title: shortTitle || 'Document',
        depth: 0,
        tocPath: [shortTitle || 'Document'],
        blocks: rawBlocks,
        outlineNodes: [],
      });
    } else {
      for (let startPage = 1; startPage <= pageCount; startPage += chunkSize) {
        const endPage = Math.min(pageCount, startPage + chunkSize - 1);
        const slice = rawBlocks.filter((b) => b.page >= startPage && b.page <= endPage);
        if (!slice.length) continue;
        const startLabel = pages[startPage - 1]?.pageLabel || String(startPage);
        const endLabel = pages[endPage - 1]?.pageLabel || String(endPage);
        const title = startPage === endPage ? `Page ${startLabel}` : `Pages ${startLabel}–${endLabel}`;
        sections.push({
          title,
          depth: 0,
          tocPath: [title],
          blocks: slice,
          outlineNodes: [],
        });
      }
    }
  }

  return sections;
}

// Attach page footnotes to body blocks inside the chapter that owns that page.
// calledLater(page, mark): whether a chapter after this one, which begins on the same page, calls for that note.
function attachFootnotesToChapter(chapterBlocks, chapterId, footnotesByPage, calledLater) {
  const chapterFootnotes = [];
  const pagesInChapter = new Set();
  for (const b of chapterBlocks) {
    pagesInChapter.add(b.page);
    if (Array.isArray(b.pages) && b.pages.length === 2) {
      for (let p = b.pages[0]; p <= b.pages[1]; p++) pagesInChapter.add(p);
    }
  }

  const orderedPages = [...pagesInChapter].sort((a, b) => a - b);

  for (const pgNum of orderedPages) {
    const fns = footnotesByPage.get(pgNum);
    if (!fns || !fns.length) continue;
    const left = [];

    // Candidate blocks that contain text from this page (prefer prose blocks).
    const pageBlocks = chapterBlocks.filter(
      (b) =>
        b.page === pgNum ||
        (Array.isArray(b.pages) && b.pages[0] <= pgNum && b.pages[1] >= pgNum)
    );
    const proseBlocks = pageBlocks.filter((b) => b.kind === 'p' || b.kind === 'verse');
    const fallbackBlock = proseBlocks[proseBlocks.length - 1] || pageBlocks[pageBlocks.length - 1];
    if (!fallbackBlock) continue;

    for (const fn of fns) {
      const fnId = `${chapterId}:fn${chapterFootnotes.length + 1}`;
      let matchedBlock = null;
      let matchedSuper = null;

      // Look for a matching superscript marker on this page.
      for (const blk of pageBlocks) {
        if (!blk._supers || !blk._supers.length) continue;
        const supIdx = blk._supers.findIndex(
          (s) => !s.used && s.page === pgNum && s.mark === fn.mark
        );
        if (supIdx !== -1) {
          matchedBlock = blk;
          matchedSuper = blk._supers[supIdx];
          matchedSuper.used = true;
          break;
        }
      }

      if (!matchedBlock && calledLater(pgNum, fn.mark)) {
        left.push(fn);
        continue;
      }

      const caller = matchedBlock || fallbackBlock;
      if (!caller._pendingRefs) caller._pendingRefs = [];
      caller._pendingRefs.push({
        fnId,
        mark: fn.mark,
        sup: matchedSuper,
      });

      chapterFootnotes.push({
        id: fnId,
        mark: fn.mark,
        block: caller.id,
        page: fn.page,
        pageLabel: fn.pageLabel,
        paragraphs: fn.paragraphs,
        ...(fn.em ? { em: fn.em } : {}),
        ...(fn.strong ? { strong: fn.strong } : {}),
      });
    }
    if (left.length) footnotesByPage.set(pgNum, left);
    else footnotesByPage.delete(pgNum);
  }

  // Strip matched superscript markers from block.text and compute exact UTF-16 refs/ranges/pageBreaks.
  for (const blk of chapterBlocks) {
    const pending = blk._pendingRefs || [];
    delete blk._pendingRefs;
    delete blk._supers;
    if (!pending.length) continue;

    // Sort deletions from highest offset to lowest so earlier offsets stay valid,
    // while tracking exact final ref positions.
    const matched = pending.filter((p) => p.sup).sort((a, b) => a.sup.start - b.sup.start);
    const unmatched = pending.filter((p) => !p.sup);

    const refs = [];
    let removedSoFar = 0;

    for (const item of matched) {
      const s = item.sup.start - removedSoFar;
      const e = item.sup.end - removedSoFar;
      const len = e - s;
      if (s >= 0 && e <= blk.text.length && len > 0) {
        blk.text = blk.text.slice(0, s) + blk.text.slice(e);
        const shiftPos = (pos) => (pos <= s ? pos : pos >= e ? pos - len : s);
        if (blk.em) blk.em = normalizeRanges(blk.em.map(([a, b]) => [shiftPos(a), shiftPos(b)]), blk.text.length);
        if (blk.strong) blk.strong = normalizeRanges(blk.strong.map(([a, b]) => [shiftPos(a), shiftPos(b)]), blk.text.length);
        if (blk.pageBreaks) {
          for (const pb of blk.pageBreaks) pb.offset = shiftPos(pb.offset);
        }
        removedSoFar += len;
        refs.push({ at: s, id: item.fnId, mark: item.mark });
      } else {
        refs.push({ at: blk.text.length, id: item.fnId, mark: item.mark });
      }
    }

    for (const item of unmatched) {
      refs.push({ at: blk.text.length, id: item.fnId, mark: item.mark });
    }

    if (blk.em && !blk.em.length) delete blk.em;
    if (blk.strong && !blk.strong.length) delete blk.strong;

    refs.sort((a, b) => a.at - b.at);
    blk.refs = refs;
    blk.fn = [...new Set(refs.map((r) => r.id))];
  }

  return chapterFootnotes;
}

// The name of a part, not of the document that begins with it.
const PART_NAME_RE = /^(?:(?:table of )?contents|abstract|summary|foreword|preface|introduction|prologue|(?:chapter|part|section|lecture|unit)\s+(?:\d+|[ivxlcdm]+|one|two|three|four|five|six|seven|eight|nine|ten)\b.{0,3}|\d{1,3}(?:\.\d*)*|[ivx]+\.?)$/i;

function inferPageOneTitle(pages, bodyFontSize) {
  if (!pages.length) return '';
  const p1 = pages[0];
  const topLines = p1.lines.filter(
    (l) => l.y <= p1.height * 0.42 && l.height >= bodyFontSize * 1.18 && l.text.length >= 3 && l.text.length <= 200
  );
  if (!topLines.length) return '';

  let maxH = 0;
  for (const l of topLines) {
    if (l.height > maxH) maxH = l.height;
  }
  const titleLines = [];
  for (const l of topLines) {
    if (Math.abs(l.height - maxH) <= 0.8) {
      if (titleLines.length > 0 && l.y - titleLines[titleLines.length - 1].y > maxH * 2.2) {
        break;
      }
      titleLines.push(l);
    } else if (titleLines.length > 0) {
      break;
    }
  }
  const title = collapseProseWhitespace(titleLines.map((l) => l.text).join(' '));
  return PART_NAME_RE.test(title) ? '' : title;
}

/** Puts what is written on the pages into lines, and its tables into tables. */
async function putLines(pages, doc, fontStyles, tables) {
  const found = [];
  // A raised letter or star is on the line it belongs to, as a raised number is
  const bandsOf = (items) => {
    const bands = buildPageSegments(items), itemsIn = (b) => b.segments.flatMap((s) => s.items);
    return bands.filter((b, i) => {
      const own = itemsIn(b), host = bands[i + 1], dy = host && host.y - b.y;
      if (!host || dy > host.height * 0.75 || !own.every((it) => it.height < host.height * 0.85 && it.str.trim().length < 6 && itemsIn(host).some((h) => Math.abs(it.x - h.x1) < h.height * 0.3))) return true;
      host.segments[0].items.push(...own);
      return false;
    });
  };
  const lookAt = async (pg) => {
    const page = await doc.getPage(pg.page), drawn = await drawnOn(page, pdfjsLib);
    page.cleanup();
    const over = pg.items.some((it) => it.at !== undefined);   // a page that is read from the right is laid out mirrored
    if (over) for (const box of [...drawn.grounds, ...drawn.shapes, ...drawn.images]) [box.x0, box.x1] = [pg.width - box.x1, pg.width - box.x0];
    if (over) for (const l of drawn.across) [l.from, l.to] = [pg.width - l.to, pg.width - l.from];
    if (over) for (const l of drawn.down) l.at = pg.width - l.at;
    if (!over) pg.items = partedByLines(pg.items, drawn.down);
    const textOf = (items) => {
      const line = buildLineFromItems(items, fontStyles, pg.page, 0, [0, pg.width]);
      for (const s of line.supers.sort((a, b) => b.start - a.start)) if (!s.atStart) line.text = line.text.slice(0, s.start).trimEnd() + raised(line.text.slice(s.start, s.end)) + line.text.slice(s.end);
      return { ...line, em: [], strong: [], supers: [], bold: line.allBold };
    };
    const o = { drawn, bandsOf, textOf, gutters: (bands) => detectColumnGutters(bands, pg.width, pg.height), sameHand: endedInCell, height: pg.height, apart: (all) => !linesWithTables(pg.items, [...all, ...found[pg.page].figures], fontStyles, pg).mixed.length };
    const supers = pg.items.map((it) => it.isSuper);
    const size = median(pg.items.map((it) => it.height), 10), asked = { ...o, width: pg.width, runsOf: (items) => bandsOf(items).map((b) => ruler(b, size)).filter((b) => b.runs.length).map((b) => ({ ...b, runs: b.runs.map((r) => ({ ...r, y: b.y, height: Math.max(...r.items.map((it) => it.height)) })) })) };
    let figures = findFigures(pg.items, asked, { size });
    let own = findTables(pg.items.filter((it) => !figures.some((f) => f.items.includes(it))), o);
    figures.push(...findFigures(pg.items, asked, { size, rulesToo: true, not: [...own, ...figures] }));
    for (const f of figures) {
      f.bands = Array.from({ length: Math.ceil((f.y1 - f.y0) / 40) }, (_, i) => ({ y: Math.min(f.y1 - 1, f.y0 + size + i * 40) }));
      if (over) [f.x0, f.x1] = [pg.width - f.x1, pg.width - f.x0];
    }
    pg.items.forEach((it, i) => { it.isSuper = supers[i]; });   // what is raised was told by the whole page
    const alone = (t) => !mixed.includes(t);
    let mixed = own.concat(figures);
    while (mixed.length && own.length + figures.length) { ({ mixed } = linesWithTables(pg.items, [...own, ...figures], fontStyles, pg)); own = own.filter(alone); figures = figures.filter(alone); }
    found[pg.page] = { o, items: pg.items, tables: own, figures };
  };
  if (tables) {
    for (const pg of pages) { const bands = bandsOf(pg.items); if (mayHoldTable(bands) || bands.some((b) => b.segments.some((s) => isFigureCaption(s.items.map((it) => it.str).join('').trim())))) await lookAt(pg); }
    // One row of a table may stand alone on the page before or after it
    for (const pg of pages) if (!found[pg.page] && [pg.page - 1, pg.page + 1].some((p) => found[p]?.tables.length)) await lookAt(pg);
  }
  goOnOverPages(found);
  const read = pages.map((pg) => linesWithTables(pg.items, [...(found[pg.page]?.tables || []), ...(found[pg.page]?.figures || [])], fontStyles, pg));
  if (read.some((r) => r.mixed.length)) return putLines(pages, doc, fontStyles, false);   // no word may be lost with a part of a table
  for (const [i, pg] of pages.entries()) {
    pg.lines = read[i].lines;
    pg.held = Math.min(...(found[pg.page]?.tables || []).filter((t) => t.gone).map((t) => t.y0), Infinity);   // from here on it is told with the page before
    if (pg.held === Infinity) delete pg.held;
    delete pg.items;
  }
}

/** Whether a page is a picture: an image, or a drawing of more than a rule or a frame. A page left blank is not. */
async function isPicture(doc, page) {
  const pg = await doc.getPage(page.page);
  const { fnArray, argsArray } = await pg.getOperatorList().catch(() => ({ fnArray: [], argsArray: [] }));
  const { OPS, Util } = pdfjsLib;
  const images = new Set([OPS.paintImageXObject, OPS.paintImageMaskXObject, OPS.paintInlineImageXObject]);
  let m = [1, 0, 0, 1, 0, 0];
  let covered = 0;
  let paths = 0;
  let points = 0;
  const stack = [];
  fnArray.forEach((fn, i) => {
    if (fn === OPS.save) stack.push(m);
    else if (fn === OPS.restore) m = stack.pop() || m;
    else if (fn === OPS.transform) m = Util.transform(m, argsArray[i]);
    else if (fn === OPS.constructPath) {
      paths++;
      points += argsArray[i]?.[1]?.[0]?.length || 0;
    }
    else if (images.has(fn)) covered += Math.abs(m[0] * m[3] - m[1] * m[2]);
  });
  pg.cleanup();
  return covered >= page.width * page.height * 0.03 || paths >= 5 || points >= 60;
}

/** Pages with a picture and no words, as a scan among typed pages or a plate, each in its place between the words. */
async function putPicturePages(rawBlocks, pages, doc) {
  for (const pg of pages) {
    if (pg.held || pg.lines.length || pg.footnotes.length || !(await isPicture(doc, pg))) continue;
    const next = rawBlocks.findIndex((b) => b.page > pg.page);
    rawBlocks.splice(next < 0 ? rawBlocks.length : next, 0, { kind: 'pdf-page', page: pg.page, pageLabel: pg.pageLabel, width: pg.width, height: pg.height, text: '' });
  }
}

export async function importPdfBuffer(archiveDir, buffer, filename = 'document.pdf', options = {}) {
  if (!archiveDir || typeof archiveDir !== 'string') {
    throw httpError(400, 'Archive directory is required.');
  }
  if (!Buffer.isBuffer(buffer) && !(buffer instanceof Uint8Array)) {
    throw httpError(400, 'PDF buffer is required.');
  }
  const buf = Buffer.isBuffer(buffer) ? buffer : Buffer.from(buffer);
  if (buf.length === 0) {
    throw httpError(400, 'PDF file is empty.');
  }

  // Validate %PDF- magic bytes within the first 1024 bytes (per PDF spec).
  const headSlice = buf.subarray(0, Math.min(buf.length, 1024));
  if (headSlice.indexOf(Buffer.from('%PDF-')) === -1) {
    throw httpError(400, 'This file is damaged, or is not really a PDF.');
  }

  // Compute sourceHash before handing a copy to pdfjs-dist (pdfjs transfers data.buffer and detaches it).
  const sourceHash = computeSourceHash(buf);

  let loadingTask = null;
  let doc = null;

  try {
    loadingTask = pdfjsLib.getDocument({
      data: new Uint8Array(buf),
      disableWorker: true,
      useSystemFonts: false,
      disableFontFace: true,
      fontExtraProperties: true,
      isEvalSupported: false,
      standardFontDataUrl: STANDARD_FONT_DATA_URL,
      cMapUrl: CMAP_URL,
      cMapPacked: true,
      verbosity: 0,
    });
    doc = await loadingTask.promise;
  } catch (err) {
    if (loadingTask) {
      await loadingTask.destroy().catch(() => {});
    }
    if (
      err &&
      (err.name === 'PasswordException' ||
        /password/i.test(String(err.name || '')) ||
        err.code === pdfjsLib.PasswordResponses?.NEED_PASSWORD ||
        err.code === pdfjsLib.PasswordResponses?.INCORRECT_PASSWORD)
    ) {
      throw httpError(400, 'This PDF is password-protected and cannot be read.');
    }
    throw httpError(400, 'This file is damaged, or is not really a PDF.');
  }

  try {
    const pageCount = doc.numPages || 0;
    if (pageCount < 1) {
      throw httpError(400, 'This file is damaged, or is not really a PDF.');
    }

    const [metaObj, pdfPageLabels, rawOutline] = await Promise.all([
      doc.getMetadata().catch(() => null),
      doc.getPageLabels().catch(() => null),
      doc.getOutline().catch(() => null),
    ]);

    const parsedMeta = parsePdfMetadata(metaObj, filename);
    const fontStyles = new Map();
    const pageSizes = [];
    const pages = [];
    let totalNonWsChars = 0;

    for (let pageNum = 1; pageNum <= pageCount; pageNum++) {
      const page = await doc.getPage(pageNum);
      const vp = page.getViewport({ scale: 1 });
      const width = Math.round(vp.width * 100) / 100;
      const height = Math.round(vp.height * 100) / 100;
      pageSizes.push({ page: pageNum, width, height });

      const tc = await page.getTextContent();

      // Resolve real embedded font names lazily (calling getOperatorList only when unseen fonts appear).
      let needOpList = false;
      for (const fn of Object.keys(tc.styles || {})) {
        if (fontStyles.has(fn)) continue;
        if (page.commonObjs.has(fn)) {
          fontStyles.set(fn, classifyFontStyle(fn, page.commonObjs.get(fn), tc.styles[fn]));
        } else {
          needOpList = true;
        }
      }
      if (needOpList) {
        await page.getOperatorList().catch(() => {});
        for (const fn of Object.keys(tc.styles || {})) {
          if (fontStyles.has(fn)) continue;
          const fobj = page.commonObjs.has(fn) ? page.commonObjs.get(fn) : null;
          fontStyles.set(fn, classifyFontStyle(fn, fobj, tc.styles[fn]));
        }
      }

      const rawItems = [];
      const blanks = [];
      for (const item of tc.items || []) {
        if (!item || typeof item.str !== 'string') continue;
        const cleanCheck = item.str.replace(/[\s\u00AD]+/g, '');
        if (!cleanCheck && !(item.width > 0 && /^\s+$/.test(item.str))) continue;
        totalNonWsChars += cleanCheck.length;

        const tx = pdfjsLib.Util.transform(vp.transform, item.transform);
        const x = tx[4];
        const y = tx[5];
        if (isRotatedMarginItem(tx, x, y, width, height)) continue;

        const itemH = Math.hypot(tx[2], tx[3]) || item.height || Math.hypot(tx[0], tx[1]) || 10;
        const itemW = typeof item.width === 'number' && item.width >= 0 ? item.width : Math.abs(tx[0]) * item.str.length * 0.5;

        (cleanCheck ? rawItems : blanks).push({
          str: item.str,
          x,
          x1: x + itemW,
          width: itemW,
          y,
          height: itemH,
          fontName: item.fontName || '',
          dir: item.dir || '',
          ...(Math.abs(tx[1]) > Math.abs(tx[0]) ? { turned: true } : {}),
        });
      }

      pages.push({ page: pageNum, width, height, pageLabel: String(pageNum), items: mirrorPage(marksOnLetters(rawItems, blanks), width), lines: [], footnotes: [] });
    }

    const scan = await isScan(doc, pdfjsLib);
    await putLines(pages, doc, fontStyles, !scan);

    const cellsOf = (l) => (l.table.rows || []).flatMap((r) => r.cells.flat());
    // Normalize Windows ToUnicode Arabic look-alike glyphs (ھ/ی/ک -> ه/ي/ك) on pure Arabic documents
    normalizeArabicLookalikesInPages(pages.map((pg) => ({ lines: pg.lines.flatMap((l) => (l.table ? cellsOf(l) : [l])) })), parsedMeta.language);
    for (const l of pages.flatMap((pg) => pg.lines)) if (l.table) l.text = l.table.words ?? cellsOf(l).map((c) => c.text).join(' ');

    // Determine running headers/footers and page labels.
    const scanSpecks = [];
    const scanParts = scan ? readScan(pages, pdfPageLabels, scanSpecks) : null;
    if (!scanParts) stripRunningHeadsAndDetectLabels(pages, pdfPageLabels, options.within);

    const avgCharsPerPage = totalNonWsChars / Math.max(1, pageCount);
    const emptyTextPages = pages.filter(
      (p) => !p.held && p.lines.reduce((s, l) => s + l.text.replace(/\s+/g, '').length, 0) < 10
    ).length;
    const scanned = avgCharsPerPage < 15 || (pageCount >= 3 && emptyTextPages / pageCount >= 0.75);
    const hasTextLayer = !scanned;

    // Compute median body font size across non-header/non-footer lines.
    const fontSizeSamples = [];
    for (const pg of pages) {
      for (const l of pg.lines) {
        const w = l.text.replace(/\s+/g, '').length;
        if (w > 0) fontSizeSamples.push([l.height, w]);
      }
    }
    const bodyFontSize = fontSizeSamples.length ? weightedMedian(fontSizeSamples) : 10;

    // Finalize title (PDF metadata -> page 1 title heading -> filename stem).
    const pageOneTitle = !scanned ? inferPageOneTitle(pages, bodyFontSize) : '';
    const title = parsedMeta.rawTitle || pageOneTitle || parsedMeta.fallbackFilenameTitle;
    const short = parseShortTitle(title);
    const { author, authorSort, rawLang, language, subjects, description, year, yearLabel } = parsedMeta;

    // Collision-safe workId (never overwrite a different book or steal a trashed book's id/notes).
    const baseSlug = options.workSlugOverride || makeWorkSlug(short, title, filename, sourceHash);
    const { workSlug, workId } = await resolveAvailableWorkId(archiveDir, baseSlug, sourceHash, options);

    const builtTexts = [];
    let tocTree = [];
    let totalWords = 0;

    if (scanned) {
      const textId = `t-${workSlug}-1`;
      const blocks = [
        {
          id: `${textId}:1`,
          n: 1,
          type: 'para',
          kind: 'p',
          page: 1,
          pageLabel: pages[0]?.pageLabel || '1',
          text: SCANNED_NOTICE,
        },
      ];
      for (let i = 0; i < pageSizes.length; i++) {
        const ps = pageSizes[i];
        const blockN = blocks.length + 1;
        blocks.push({
          id: `${textId}:${blockN}`,
          n: blockN,
          type: 'pdf-page',
          kind: 'pdf-page',
          page: ps.page,
          pageLabel: pages[i]?.pageLabel || String(ps.page),
          width: ps.width,
          height: ps.height,
          text: '',
        });
      }
      const words = countTextWords(SCANNED_NOTICE);
      const chars = SCANNED_NOTICE.length;
      totalWords = words;

      builtTexts.push({
        filename: '001.json',
        data: {
          id: textId,
          workId,
          n: 1,
          title: short || title,
          short: short || title,
          matter: 'body',
          depth: 0,
          tocPath: [short || title],
          form: 'prose',
          words,
          chars,
          blocks,
          footnotes: [],
        },
      });
      tocTree = [
        {
          label: short || title,
          textId,
          depth: 0,
          chars,
          page: 1,
          pageLabel: pages[0]?.pageLabel || '1',
        },
      ];
    } else {
      const documentHyphenWords = collectDocumentHyphenWords(pages);
      const footnotesByPage = new Map();
      let prevPageLastFn = null, owed = new Set(), before = null;
      const asLarge = largeNotes(pages, bodyFontSize);
      for (const pg of pages) {
        const called = pg.lines.flatMap((l) => l.supers.filter((s) => !s.atStart).map((s) => s.mark));
        extractFootnotesFromPage(pg, bodyFontSize, documentHyphenWords, prevPageLastFn, asLarge);
        const late = pg.footnotes.filter((f) => owed.has(f.mark) && !called.includes(f.mark)), here = pg.footnotes.filter((f) => !late.includes(f)); // these belong to the page before
        if (late.length) footnotesByPage.set(before, [...(footnotesByPage.get(before) || []), ...late]);
        owed = new Set(called.filter((mark) => !here.some((f) => f.mark === mark)));
        before = pg.page;
        if (pg.footnotes.length) {
          if (here.length) footnotesByPage.set(pg.page, here);
          prevPageLastFn = pg.footnotes[pg.footnotes.length - 1];
        } else {
          prevPageLastFn = null;
        }
      }
      for (const { calledOn, ...note } of takeEndnotes(pages, bodyFontSize, documentHyphenWords)) {
        if (!footnotesByPage.has(calledOn)) footnotesByPage.set(calledOn, []);
        footnotesByPage.get(calledOn).push(note);
      }
      for (const fns of footnotesByPage.values()) {
        for (const fn of fns) delete fn._rawLines;
      }

      const rawBlocks = classifyHeadingsAndAssembleBlocks(pages, bodyFontSize, documentHyphenWords);
      if (!scanParts) await putPicturePages(rawBlocks, pages, doc);
      const outlineTree = await resolveOutlineTree(doc, rawOutline);
      const sections = scanParts && !outlineTree.length
        ? partsOfScan(rawBlocks, scanParts, pages, short)
        : splitBlocksIntoSections(rawBlocks, outlineTree, pageCount, pages, short);

      // Map outline nodes to their resolved chapter textId.
      const outlineNodeToTextId = new Map();
      const pageToFirstTextId = new Map();

      for (let si = 0; si < sections.length; si++) {
        const sec = sections[si];
        const textId = `t-${workSlug}-${si + 1}`;
        const fileStem = String(si + 1).padStart(3, '0');
        const secTitleNorm = normHeadingForMatch(sec.title);
        const firstRepeatsTitle =
          sec.blocks.length > 1 &&
          sec.blocks[0].kind === 'h' &&
          Boolean(secTitleNorm) &&
          normHeadingForMatch(sec.blocks[0].text) === secTitleNorm &&
          !(sec.blocks[0].supers && sec.blocks[0].supers.length);

        // Keep block 0 in place so block IDs (:1, :2, ...) NEVER shift across Replace,
        // remove+re-import, bookmarks, or repeated paragraphs; flag duplicateTitle so Reader
        // and Discoveries hide it unless a mark, note, or footnote is anchored to it.
        const chapterBlocks = sec.blocks.map((rb, bi) => {
          const n = bi + 1;
          const blk = {
            id: `${textId}:${n}`,
            n,
            type: rb.kind === 'h' ? 'heading' : rb.kind === 'verse' ? 'stanza' : rb.kind === 'table' ? 'table' : 'para',
            kind: rb.kind,
            ...(rb.kind === 'h' ? { level: rb.level || 2 } : {}),
            ...(bi === 0 && (firstRepeatsTitle || (sec.opens && rb.opens === sec.opens && rb.kind === 'h')) ? { duplicateTitle: true } : {}),
            page: rb.page,
            pageLabel: rb.pageLabel,
            ...(rb.endPage && rb.endPage !== rb.page ? { pages: [rb.page, rb.endPage] } : {}),
            ...(rb.pageBreaks && rb.pageBreaks.length ? { pageBreaks: rb.pageBreaks } : {}),
            ...(rb.kind === 'pdf-page' ? { type: 'pdf-page', picture: true, width: rb.width, height: rb.height, ...(rb.crop ? { crop: rb.crop } : {}), ...(rb.alt ? { alt: rb.alt } : {}) } : {}),
            ...(rb.kind === 'table' ? { headers: rb.headers, rows: rb.rows } : {}),
            text: rb.text,
            ...(rb.em && rb.em.length ? { em: rb.em } : {}),
            ...(rb.strong && rb.strong.length ? { strong: rb.strong } : {}),
            _supers: rb.supers || [],
            ...(rb.indents ? { _indents: rb.indents } : {}),
            ...(rb._endsSoftHyphen ? { _endsSoftHyphen: true } : {}),
          };
          if (!pageToFirstTextId.has(rb.page)) pageToFirstTextId.set(rb.page, textId);
          return blk;
        });

        const footnotes = attachFootnotesToChapter(chapterBlocks, textId, footnotesByPage, (page, mark) =>
          sections.slice(si + 1).some((later) => later.blocks.some((b) => (b.supers || []).some((s) => s.page === page && s.mark === mark))));

        for (const blk of chapterBlocks) {
          if (!blk._indents) continue;
          blk.lines = blk.text.split('\n').map((text, i) => (blk._indents[i] ? { text, indent: blk._indents[i] } : text));
          delete blk._indents;
        }

        const chapterWords =
          chapterBlocks.reduce((sum, b) => sum + countTextWords(b.text), 0) +
          footnotes.reduce((sum, f) => sum + countTextWords(f.paragraphs), 0);
        const chapterChars =
          chapterBlocks.reduce((sum, b) => sum + (b.text ? b.text.length : 0), 0) +
          footnotes.reduce((sum, f) => sum + f.paragraphs.reduce((ps, p) => ps + p.length, 0), 0);
        totalWords += chapterWords;

        let sampleText = '';
        for (const blk of chapterBlocks) {
          if (!blk.text) continue;
          sampleText += (sampleText ? ' ' : '') + blk.text;
          if (sampleText.length >= 4000) break;
        }
        const chapDir = detectDirection(sampleText, '', rawLang);

        builtTexts.push({
          filename: `${fileStem}.json`,
          data: {
            id: textId,
            workId,
            n: si + 1,
            title: sec.title,
            short: sec.title,
            ...(sec.label ? { label: sec.label } : {}),
            matter: 'body',
            depth: sec.depth || 0,
            tocPath: sec.tocPath,
            ...(chapDir === 'rtl' ? { dir: 'rtl' } : {}),
            form: chapterBlocks.filter((b) => b.kind === 'verse').length > chapterBlocks.length / 2 ? 'verse' : 'prose',
            words: chapterWords,
            chars: chapterChars,
            blocks: chapterBlocks,
            footnotes,
          },
        });

        for (const onode of sec.outlineNodes || []) {
          outlineNodeToTextId.set(onode, textId);
        }
      }

      // If any footnote page had no body blocks (rare), attach to the nearest chapter cleanly.
      if (footnotesByPage.size > 0 && builtTexts.length > 0) {
        const lastChap = builtTexts[builtTexts.length - 1].data;
        const lastBlock = lastChap.blocks[lastChap.blocks.length - 1];
        for (const [, fns] of [...footnotesByPage.entries()].sort((a, b) => a[0] - b[0])) {
          for (const fn of fns) {
            const fnId = `${lastChap.id}:fn${lastChap.footnotes.length + 1}`;
            lastChap.footnotes.push({
              id: fnId,
              mark: fn.mark,
              block: lastBlock ? lastBlock.id : null,
              page: fn.page,
              pageLabel: fn.pageLabel,
              paragraphs: fn.paragraphs,
              ...(fn.em ? { em: fn.em } : {}),
              ...(fn.strong ? { strong: fn.strong } : {}),
            });
            if (lastBlock) {
              if (!lastBlock.refs) lastBlock.refs = [];
              if (!lastBlock.fn) lastBlock.fn = [];
              lastBlock.refs.push({ at: lastBlock.text.length, id: fnId, mark: fn.mark });
              if (!lastBlock.fn.includes(fnId)) lastBlock.fn.push(fnId);
            }
          }
        }
      }

      // Build nested TOC tree with textId and chars per entry.
      const charsByTextId = new Map(builtTexts.map((t) => [t.data.id, t.data.chars]));
      const fallbackTextIdForPage = (p) => {
        if (!p) return builtTexts[0]?.data.id || null;
        if (pageToFirstTextId.has(p)) return pageToFirstTextId.get(p);
        for (let k = p; k >= 1; k--) {
          if (pageToFirstTextId.has(k)) return pageToFirstTextId.get(k);
        }
        return builtTexts[0]?.data.id || null;
      };

      const mapOutlineToToc = (node) => {
        const resolvedId = outlineNodeToTextId.get(node) || fallbackTextIdForPage(node.page);
        const children = (node.children || []).map(mapOutlineToToc).filter(Boolean);
        if (!resolvedId && !children.length) return null;
        return {
          label: node.label,
          ...(resolvedId ? { textId: resolvedId, chars: charsByTextId.get(resolvedId) ?? 0 } : {}),
          depth: node.depth || 0,
          ...(node.page ? { page: node.page, pageLabel: pages[node.page - 1]?.pageLabel || String(node.page) } : {}),
          ...(children.length ? { children } : {}),
        };
      };

      if (outlineTree.length > 0) {
        tocTree = outlineTree.map(mapOutlineToToc).filter(Boolean);
      }
      if (!tocTree.length) {
        tocTree = builtTexts.map((t) => ({
          label: t.data.title,
          textId: t.data.id,
          depth: t.data.depth || 0,
          chars: t.data.chars,
          ...(t.data.blocks[0]?.page ? { page: t.data.blocks[0].page, pageLabel: t.data.blocks[0].pageLabel } : {}),
        }));
      }
    }

    const startTextId = builtTexts[0]?.data.id || null;
    const textIds = builtTexts.map((t) => t.data.id);
    const kind = inferKind(title, subjects, builtTexts.map((t) => t.data));
    const shelfPages = Math.max(1, pageCount);
    const format = scanned ? 'scans' : (shelfPages < 60 ? 'article' : shelfPages > 300 ? 'hardback' : 'trade paperback');
    const { spineColor, heightMm, spineMm } = deterministicShelfStyle(workId, title, shelfPages, null);
    let sampleDocText = '';
    for (const t of builtTexts) {
      for (const blk of t.data.blocks || []) {
        if (!blk.text) continue;
        sampleDocText += (sampleDocText ? ' ' : '') + blk.text;
        if (sampleDocText.length >= 4000) break;
      }
      if (sampleDocText.length >= 4000) break;
    }
    const workDir = detectDirection(sampleDocText || title, '', rawLang);

    const workMeta = {
      id: workId,
      title,
      short,
      author,
      authorSort,
      year,
      yearLabel,
      language,
      originalLanguage: language,
      dir: workDir,
      kind,
      subjects,
      ...(description ? { description } : {}),
      descriptionChecked: true,
      tags: [],
      collections: Array.isArray(options.collections) ? [...options.collections] : [],
      motifs: [],
      acquired: todayIso(),
      lastOpened: null,
      status: 'unread',
      progress: 0,
      timesRead: 0,
      note: '',
      edition: 'PDF',
      sourceFormat: 'pdf',
      sourceFilename: filename,
      sourceHash,
      fingerprint: computeFingerprint(title, author),
      pages: pageCount,
      pageCount,
      pageSizes,
      scanned,
      hasTextLayer,
      ...(scanSpecks.length ? { scanSpecks } : {}),
      format,
      spineColor,
      heightMm,
      spineMm,
      rights: 'unknown',
      quotable: !scanned,
      startTextId,
      toc: tocTree,
      textIds,
    };

    return writeImportedWork(archiveDir, {
      workMeta,
      sourceBuffer: buf,
      sourceExt: '.pdf',
      builtTexts,
      onBeforeWrite: options.onBeforeWrite,
      onCommit: options.onCommit,
      signal: options.signal,
      builtOnly: options.builtOnly,
    });
  } finally {
    if (loadingTask) {
      await loadingTask.destroy().catch(() => {});
    }
  }
}

export async function importPdfFile(archiveDir, filePath, options = {}) {
  if (!archiveDir || typeof archiveDir !== 'string') {
    throw httpError(400, 'Archive directory is required.');
  }
  if (!filePath || typeof filePath !== 'string') {
    throw httpError(400, 'PDF file path is required.');
  }
  const resolved = options.allowOutsideArchive ? path.resolve(filePath) : safeResolve(archiveDir, filePath);
  let buf;
  try {
    buf = await fs.readFile(resolved);
  } catch (err) {
    if (err && err.code === 'ENOENT') {
      throw httpError(404, 'PDF file was not found.');
    }
    if (err && err.code === 'EISDIR') {
      throw httpError(400, 'Path points to a folder, not a PDF file.');
    }
    throw err;
  }
  return importPdfBuffer(archiveDir, buf, path.basename(resolved), options);
}
