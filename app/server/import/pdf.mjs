import fs from 'node:fs/promises';
import path from 'node:path';
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';
import * as pdfjsLib from 'pdfjs-dist/legacy/build/pdf.mjs';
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
  normalizeRanges,
  writeImportedWork,
  safeResolve,
  todayIso,
} from './common.mjs';

const require = createRequire(import.meta.url);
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
const BULLET_START_RE = /^(?:[•◦▪▫‣⁃–—*-]\s+|\(?[a-z0-9]{1,3}[.)]\s+)/i;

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

  m = /^(\d{1,5})\s*(?:\/|of)\s*\d{1,5}$/i.exec(clean);
  if (m) return m[1];

  m = /^[-–—\s]*([ivxlcdm]{1,8})[-–—\s]*$/i.exec(clean);
  if (m && isValidRoman(m[1])) return m[1];

  return null;
}

function extractEdgePageNumber(text) {
  const clean = collapseProseWhitespace(text);
  if (!clean) return null;
  const standalone = extractStandalonePageNumber(clean);
  if (standalone) return standalone;

  const lead = /^(\d{1,5})\s+\S/.exec(clean);
  if (lead) return lead[1];
  const trail = /\S\s+(\d{1,5})$/.exec(clean);
  if (trail) return trail[1];
  return null;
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

  let rawTitle = collapseProseWhitespace(info.Title || xmpStr(getXmp('dc:title', 'pdf:title')) || '');
  // Ignore generic placeholder titles or raw filenames with extensions so page-1 heading can shine.
  if (
    !rawTitle ||
    /^(?:untitled|document|microsoft word|latex|slide\s*\d*|presentation)$/i.test(rawTitle) ||
    /\.(?:pdf|tex|dvi|docx?|rtf|ps)$/i.test(rawTitle)
  ) {
    rawTitle = '';
  }

  const rawAuthor = collapseProseWhitespace(info.Author || xmpStr(getXmp('dc:creator', 'pdf:author')) || '');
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
      // Split across gutters (> 1.6 * font height, at least 11pt). Normal word spaces are ~0.2..0.6 * font height.
      if (gap > Math.max(11, refH * 1.6)) {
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

// Detect 2-column or 3-column layout by finding clear vertical whitespace gutters in body bands.
function detectColumnGutters(bands, pageW, pageH) {
  const bodyBands = bands.filter((b) => b.y > pageH * 0.095 && b.y < pageH * 0.905);
  if (bodyBands.length < 6) return [];

  const evalSplit = (gx) => {
    let dual = 0;
    let crossing = 0;
    let leftWidthMax = 0;
    let rightWidthMax = 0;

    for (const band of bodyBands) {
      let hasLeft = false;
      let hasRight = false;
      let crosses = false;
      let lx0 = Infinity, lx1 = -Infinity, rx0 = Infinity, rx1 = -Infinity;

      for (const seg of band.segments) {
        if (seg.x0 < gx - 4 && seg.x1 > gx + 4) {
          crosses = true;
          break;
        }
        if (seg.x1 <= gx + 4) {
          hasLeft = true;
          if (seg.x0 < lx0) lx0 = seg.x0;
          if (seg.x1 > lx1) lx1 = seg.x1;
        } else if (seg.x0 >= gx - 4) {
          hasRight = true;
          if (seg.x0 < rx0) rx0 = seg.x0;
          if (seg.x1 > rx1) rx1 = seg.x1;
        }
      }

      if (crosses) {
        crossing++;
      } else if (hasLeft && hasRight) {
        dual++;
        leftWidthMax = Math.max(leftWidthMax, lx1 - lx0);
        rightWidthMax = Math.max(rightWidthMax, rx1 - rx0);
      }
    }
    return { dual, crossing, leftWidthMax, rightWidthMax };
  };

  // First check 3-column layout: two gutters near 1/3 and 2/3 of page width.
  const findBestGutterInRange = (minX, maxX) => {
    let best = null;
    const step = 3;
    for (let gx = Math.round(minX); gx <= Math.round(maxX); gx += step) {
      const st = evalSplit(gx);
      if (st.dual < 4) continue;
      const score = st.dual * 2 - st.crossing * 1.5;
      if (!best || score > best.score || (score === best.score && Math.abs(gx - (minX + maxX) / 2) < Math.abs(best.gx - (minX + maxX) / 2))) {
        best = { gx, ...st, score };
      }
    }
    return best;
  };

  // Verify 3-column candidate
  const g3a = findBestGutterInRange(pageW * 0.27, pageW * 0.41);
  const g3b = findBestGutterInRange(pageW * 0.59, pageW * 0.73);
  if (g3a && g3b && g3b.gx - g3a.gx >= pageW * 0.22) {
    let tripleRows = 0;
    let crossingAny = 0;
    for (const band of bodyBands) {
      let c0 = false, c1 = false, c2 = false, crosses = false;
      for (const seg of band.segments) {
        if ((seg.x0 < g3a.gx - 4 && seg.x1 > g3a.gx + 4) || (seg.x0 < g3b.gx - 4 && seg.x1 > g3b.gx + 4)) {
          crosses = true;
          break;
        }
        if (seg.x1 <= g3a.gx + 4) c0 = true;
        else if (seg.x0 >= g3a.gx - 4 && seg.x1 <= g3b.gx + 4) c1 = true;
        else if (seg.x0 >= g3b.gx - 4) c2 = true;
      }
      if (crosses) crossingAny++;
      else if (c0 && c1 && c2) tripleRows++;
    }
    if (tripleRows >= 4 && tripleRows / bodyBands.length >= 0.25 && crossingAny / bodyBands.length <= 0.45) {
      return [g3a.gx, g3b.gx];
    }
  }

  // Check 2-column candidate near center [0.34W, 0.66W]
  const g2 = findBestGutterInRange(pageW * 0.34, pageW * 0.66);
  if (
    g2 &&
    g2.dual >= 4 &&
    g2.dual / bodyBands.length >= 0.25 &&
    g2.leftWidthMax >= pageW * 0.16 &&
    g2.rightWidthMax >= pageW * 0.16
  ) {
    // Refine gutter center to the midpoint of the clearest whitespace corridor around g2.gx.
    let bestStart = g2.gx;
    let bestEnd = g2.gx;
    for (let x = g2.gx - 12; x <= g2.gx + 12; x += 1) {
      const st = evalSplit(x);
      if (st.dual >= g2.dual - 1 && st.crossing <= g2.crossing) {
        if (x < bestStart) bestStart = x;
        if (x > bestEnd) bestEnd = x;
      }
    }
    const center = (bestStart + bestEnd) / 2;
    // Measure actual minimum whitespace gap across dual rows to ensure a real column gutter exists.
    const gaps = [];
    for (const band of bodyBands) {
      let maxL = -Infinity;
      let minR = Infinity;
      let crosses = false;
      for (const seg of band.segments) {
        if (seg.x0 < center - 4 && seg.x1 > center + 4) { crosses = true; break; }
        if (seg.x1 <= center + 4) maxL = Math.max(maxL, seg.x1);
        else if (seg.x0 >= center - 4) minR = Math.min(minR, seg.x0);
      }
      if (!crosses && maxL > -Infinity && minR < Infinity) {
        gaps.push(minR - maxL);
      }
    }
    const medGap = median(gaps, 0);
    if (medGap >= 8) {
      return [center];
    }
  }

  return [];
}

// Convert a list of sorted items on one visual line into clean text + inline em/strong spans + superscript markers.
function buildLineFromItems(items, fontStyles, pageNum, colIndex, colBounds) {
  const sorted = items.slice().sort((a, b) => a.x - b.x);
  let text = '';
  const emRanges = [];
  const strongRanges = [];
  const superMarks = [];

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

  for (const it of sorted) {
    const rawStr = stripSoftHyphens(it.str);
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
      const gap = it.x - prevItem.x1;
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

  const fontSize = heightPairs.length ? weightedMedian(heightPairs) : (mainHeight || sorted[0]?.height || 10);
  const y = baseYWeight > 0 ? baseY / baseYWeight : (sorted[0]?.y || 0);
  const endsWithSoftHyphen = Boolean(sorted[sorted.length - 1] && /\u00AD\s*$/.test(sorted[sorted.length - 1].str));

  return {
    page: pageNum,
    col: colIndex,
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

// Segment a page into ordered visual lines respecting full-width top/bottom zones and multi-column reading order.
function extractOrderedPageLines(rawItems, fontStyles, pageNum, pageW, pageH) {
  const bands = buildPageSegments(rawItems);
  if (!bands.length) return { lines: [], gutters: [] };

  const gutters = detectColumnGutters(bands, pageW, pageH);
  if (!gutters.length) {
    const lines = [];
    for (const band of bands) {
      const allItems = band.segments.flatMap((s) => s.items);
      const line = buildLineFromItems(allItems, fontStyles, pageNum, 0, [0, pageW]);
      if (line.text) lines.push(line);
    }
    return { lines, gutters };
  }

  const colEdges = [0, ...gutters, pageW];
  const colCount = gutters.length + 1;

  // Partition bands into sequential vertical zones:
  // - 'full' zone: bands that contain any segment crossing a gutter (title, abstract, wide figure/table, centered footer)
  // - 'multi' zone: contiguous bands where segments stay within individual columns
  const zones = [];
  let curMulti = null;

  for (const band of bands) {
    let crossesGutter = false;
    for (const seg of band.segments) {
      for (const g of gutters) {
        if (seg.x0 < g - 6 && seg.x1 > g + 6) {
          crossesGutter = true;
          break;
        }
      }
      if (crossesGutter) break;
    }

    // Top/bottom header/footer bands (top 9% / bottom 9%) stay full-width so running heads & centered page numbers stay intact.
    const isEdgeBand = band.y <= pageH * 0.095 || band.y >= pageH * 0.905;

    if (crossesGutter || isEdgeBand) {
      curMulti = null;
      zones.push({ kind: 'full', bands: [band] });
    } else {
      if (!curMulti) {
        curMulti = { kind: 'multi', cols: Array.from({ length: colCount }, () => []) };
        zones.push(curMulti);
      }
      // Group segments in this band by column index.
      const colBuckets = Array.from({ length: colCount }, () => []);
      for (const seg of band.segments) {
        const cx = (seg.x0 + seg.x1) / 2;
        let ci = colCount - 1;
        for (let k = 0; k < gutters.length; k++) {
          if (cx <= gutters[k]) { ci = k; break; }
        }
        colBuckets[ci].push(...seg.items);
      }
      for (let ci = 0; ci < colCount; ci++) {
        if (colBuckets[ci].length) {
          curMulti.cols[ci].push({ y: band.y, items: colBuckets[ci] });
        }
      }
    }
  }

  const lines = [];
  for (const zone of zones) {
    if (zone.kind === 'full') {
      for (const band of zone.bands) {
        const allItems = band.segments.flatMap((s) => s.items);
        const line = buildLineFromItems(allItems, fontStyles, pageNum, -1, [0, pageW]);
        if (line.text) lines.push(line);
      }
    } else {
      for (let ci = 0; ci < colCount; ci++) {
        const colBands = zone.cols[ci];
        const bounds = [colEdges[ci], colEdges[ci + 1]];
        for (const cb of colBands) {
          const line = buildLineFromItems(cb.items, fontStyles, pageNum, ci, bounds);
          if (line.text) lines.push(line);
        }
      }
    }
  }

  return { lines, gutters };
}

// Detect repeated running headers/footers and standalone page numbers across all pages.
function stripRunningHeadsAndDetectLabels(pages, pdfPageLabels) {
  const topCounts = new Map();
  const botCounts = new Map();

  for (const pg of pages) {
    const topSeen = new Set();
    const botSeen = new Set();
    for (const line of pg.lines) {
      if (line.y <= pg.height * 0.095) {
        const key = normalizeRunningHeaderKey(line.text);
        if (key && key.length <= 120 && !topSeen.has(key)) {
          topSeen.add(key);
          topCounts.set(key, (topCounts.get(key) || 0) + 1);
        }
      } else if (line.y >= pg.height * 0.905) {
        const key = normalizeRunningHeaderKey(line.text);
        if (key && key.length <= 120 && !botSeen.has(key)) {
          botSeen.add(key);
          botCounts.set(key, (botCounts.get(key) || 0) + 1);
        }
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

  for (let i = 0; i < pages.length; i++) {
    const pg = pages[i];
    let detectedNum = null;
    const kept = [];

    for (const line of pg.lines) {
      const inTop = line.y <= pg.height * 0.095;
      const inBot = line.y >= pg.height * 0.905;

      if (inTop || inBot) {
        const standaloneNum = extractStandalonePageNumber(line.text);
        if (standaloneNum) {
          if (!detectedNum || inBot) detectedNum = standaloneNum;
          continue;
        }
        const key = normalizeRunningHeaderKey(line.text);
        const isRepeated = (inTop && repeatedTop.has(key)) || (inBot && repeatedBot.has(key));
        if (isRepeated) {
          const edgeNum = extractEdgePageNumber(line.text);
          if (edgeNum && !detectedNum) detectedNum = edgeNum;
          continue;
        }
      }
      kept.push(line);
    }

    const pdfLabel =
      Array.isArray(pdfPageLabels) && typeof pdfPageLabels[i] === 'string' && pdfPageLabels[i].trim()
        ? pdfPageLabels[i].trim()
        : null;
    pg.pageLabel = pdfLabel || detectedNum || String(pg.page);
    pg.lines = kept;
  }
}

// Extract bottom-of-page smaller-font footnotes from each page.
function extractFootnotesFromPage(pg, bodyFontSize, documentHyphenWords) {
  const lowerY = pg.height * 0.72;
  const maxFnSize = bodyFontSize * 0.88;
  const maxSupFnSize = bodyFontSize * 0.92;

  const isFootnoteStartLine = (line) => {
    if (line.y < lowerY) return null;
    if (CAPTION_START_RE.test(line.text)) return null;
    // Case 1: Leading superscript marker (e.g. LaTeX `†Work performed...` or `1Note text...`)
    if (line.supers.length > 0 && line.supers[0].atStart && line.height <= maxSupFnSize) {
      const sup = line.supers[0];
      const rest = line.text.slice(sup.end).trim();
      if (rest.length >= 4) {
        return { mark: sup.mark, bodyStartOffset: line.text.indexOf(rest, sup.end) };
      }
    }
    // Case 2: Smaller font (>= 12% smaller than median body font) starting with marker + whitespace
    if (line.height <= maxFnSize) {
      const m = FOOTNOTE_LINE_RE.exec(line.text);
      if (m && m[2].trim().length >= 3) {
        return { mark: m[1], bodyStartOffset: line.text.indexOf(m[2], m[1].length) };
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

  for (let i = 0; i < pg.lines.length; i++) {
    const line = pg.lines[i];
    const fnStart = isFootnoteStartLine(line);

    if (fnStart) {
      const bodyText = line.text.slice(fnStart.bodyStartOffset).trim();
      const shift = fnStart.bodyStartOffset;
      activeFn = {
        mark: fnStart.mark,
        page: pg.page,
        pageLabel: pg.pageLabel,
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

    if (
      activeFn &&
      line.col === activeCol &&
      line.y >= lowerY &&
      line.height <= maxSupFnSize &&
      !CAPTION_START_RE.test(line.text) &&
      line.y - activeFn.lines[activeFn.lines.length - 1].y <= bodyFontSize * 2.2
    ) {
      activeFn.lines.push(line);
      continue;
    }

    activeFn = null;
    activeCol = null;
    bodyLines.push(line);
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
    };
  });

  pg.lines = bodyLines;
  pg.footnotes = builtFootnotes;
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
  return set;
}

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
  return { join: true, stripHyphen: true };
}

function joinLinesIntoParagraph(lines, documentHyphenWords, trackPageBreaks = true) {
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
      const hy = shouldDeHyphenate(text, lineText, prevEndedSoftHyphen, documentHyphenWords);
      if (hy.join) {
        if (hy.stripHyphen) {
          text = text.slice(0, -1);
          // Clamp any ranges that ended on the stripped hyphen.
          for (const r of em) { if (r[1] > text.length) r[1] = text.length; }
          for (const r of strong) { if (r[1] > text.length) r[1] = text.length; }
        }
        offset = text.length;
        text += lineText;
      } else {
        text += ' ';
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
  };
}

function classifyHeadingsAndAssembleBlocks(pages, bodyFontSize, documentHyphenWords) {
  // Compute normal line leading across body lines.
  const leadings = [];
  for (const pg of pages) {
    for (let i = 1; i < pg.lines.length; i++) {
      const prev = pg.lines[i - 1];
      const cur = pg.lines[i];
      if (cur.col !== prev.col) continue;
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
      if (line.height >= headingSizeThreshold && line.text.length <= 220) {
        const rounded = Math.round(line.height * 2) / 2;
        if (!headingBuckets.some((b) => Math.abs(b - rounded) <= 0.6)) {
          headingBuckets.push(rounded);
        }
      }
    }
  }
  headingBuckets.sort((a, b) => b - a);

  const headingLevelForLine = (line, prevLine) => {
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

    // Secondary rule: standalone short bold numbered/named section heading (e.g. "2 Related Work", "2.1 Encoder", "Abstract").
    if (
      line.allBold &&
      text.length <= 100 &&
      line.height >= bodyFontSize * 0.98 &&
      !/[.!?,;]$/.test(text) &&
      (line.height >= bodyFontSize * 1.07 ||
        !prevLine ||
        prevLine.col !== line.col ||
        line.y - prevLine.y > normalLeading * 1.18)
    ) {
      const secNum = /^(\d+(?:\.\d+)*|[A-Z])\.?\s+[A-Z]/.exec(text);
      if (secNum) {
        const depth = secNum[1].includes('.') ? secNum[1].split('.').length : 1;
        return Math.min(6, depth + 1);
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
      if (Math.abs(line.height - bodyFontSize) > bodyFontSize * 0.2) continue;
      if (!byCol.has(line.col)) byCol.set(line.col, { xs: [], x1s: [] });
      byCol.get(line.col).xs.push(line.x0);
      byCol.get(line.col).x1s.push(line.x1);
    }
    for (const [col, data] of byCol) {
      data.xs.sort((a, b) => a - b);
      data.x1s.sort((a, b) => a - b);
      const left = data.xs[Math.floor(data.xs.length * 0.15)] ?? 0;
      const right = data.x1s[Math.floor(data.x1s.length * 0.85)] ?? pg.width;
      colMargins.set(`${pg.page}:${col}`, { left, right, width: Math.max(40, right - left) });
    }
  }

  // Build ordered stream of lines with heading levels attached.
  const allLines = [];
  for (const pg of pages) {
    for (let i = 0; i < pg.lines.length; i++) {
      const line = pg.lines[i];
      const prev = i > 0 ? pg.lines[i - 1] : null;
      line.pageLabel = pg.pageLabel;
      line.headingLevel = headingLevelForLine(line, prev);
      allLines.push(line);
    }
  }

  const rawBlocks = [];
  let curBlock = null;

  const flushBlock = () => {
    if (!curBlock || !curBlock.lines.length) {
      curBlock = null;
      return;
    }
    const joined = joinLinesIntoParagraph(curBlock.lines, documentHyphenWords, true);
    if (joined.text) {
      rawBlocks.push({
        kind: curBlock.kind,
        level: curBlock.level,
        ...joined,
      });
    }
    curBlock = null;
  };

  for (let i = 0; i < allLines.length; i++) {
    const line = allLines[i];
    const margin = colMargins.get(`${line.page}:${line.col}`) || {
      left: line.colX0,
      right: line.colX1,
      width: Math.max(40, line.colX1 - line.colX0),
    };

    if (line.headingLevel > 0) {
      // Merge consecutive lines of the same multi-line heading (same page, same col, same size/level, tight leading).
      if (
        curBlock &&
        curBlock.kind === 'h' &&
        curBlock.level === line.headingLevel &&
        curBlock.lines[curBlock.lines.length - 1].page === line.page &&
        curBlock.lines[curBlock.lines.length - 1].col === line.col &&
        Math.abs(curBlock.lines[curBlock.lines.length - 1].height - line.height) <= 0.8 &&
        line.y - curBlock.lines[curBlock.lines.length - 1].y <= line.height * 1.55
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
    const isBullet = BULLET_START_RE.test(line.text);
    const isCaption = CAPTION_START_RE.test(line.text);
    const isIndented = line.x0 - margin.left >= Math.max(8, bodyFontSize * 0.7) &&
      line.x0 - margin.left <= margin.width * 0.35;
    const prevEndedHyphen = prev.endsWithSoftHyphen || (/\p{L}[-\u2010\u2011]$/u.test(prev.text) && !/--$/.test(prev.text));
    const prevEndedTerminal = /[.!?]["'”’)\]]*$/.test(prev.text);
    const startsLower = /^\p{Ll}/u.test(line.text);

    let startNewParagraph = false;

    if (isBullet || isCaption) {
      startNewParagraph = true;
    } else if (samePageAndCol) {
      const dy = line.y - prev.y;
      const gapBreak = dy > normalLeading * 1.35 || dy < -bodyFontSize * 0.5;
      const prevShort = prevMargin.right - prev.x1 > Math.max(bodyFontSize * 2.5, prevMargin.width * 0.22);
      if (gapBreak) {
        startNewParagraph = true;
      } else if (isIndented && !prevEndedHyphen && (prevEndedTerminal || !startsLower)) {
        startNewParagraph = true;
      } else if (prevShort && prevEndedTerminal && !startsLower) {
        startNewParagraph = true;
      }
    } else {
      // Column break or page break: merge seamlessly when prose flows across the boundary,
      // but never merge into a figure/table/diagram in a different font size or full-width zone.
      const prevWidthRatio = (prev.x1 - prevMargin.left) / Math.max(1, prevMargin.width);
      const fontSizeJump = Math.abs(line.height - prev.height) > bodyFontSize * 0.14;
      const zoneChangedToFull = prev.col >= 0 && line.col === -1;
      if (fontSizeJump || zoneChangedToFull) {
        startNewParagraph = true;
      } else if (prevEndedHyphen || !prevEndedTerminal || startsLower) {
        startNewParagraph = false;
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
        const proseCount = sliceSoFar.filter((b) => b.kind === 'p').length;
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
function attachFootnotesToChapter(chapterBlocks, chapterId, footnotesByPage) {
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
    footnotesByPage.delete(pgNum);

    // Candidate blocks that contain text from this page (prefer prose blocks).
    const pageBlocks = chapterBlocks.filter(
      (b) =>
        b.page === pgNum ||
        (Array.isArray(b.pages) && b.pages[0] <= pgNum && b.pages[1] >= pgNum)
    );
    const proseBlocks = pageBlocks.filter((b) => b.kind === 'p');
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
  return collapseProseWhitespace(titleLines.map((l) => l.text).join(' '));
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
    throw httpError(400, 'File is not a valid PDF document.');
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
    throw httpError(400, 'File is not a valid PDF document.');
  }

  try {
    const pageCount = doc.numPages || 0;
    if (pageCount < 1) {
      throw httpError(400, 'File is not a valid PDF document.');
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
      for (const item of tc.items || []) {
        if (!item || typeof item.str !== 'string') continue;
        const cleanCheck = item.str.replace(/[\s\u00AD]+/g, '');
        if (!cleanCheck) continue;
        totalNonWsChars += cleanCheck.length;

        const tx = pdfjsLib.Util.transform(vp.transform, item.transform);
        const x = tx[4];
        const y = tx[5];
        if (isRotatedMarginItem(tx, x, y, width, height)) continue;

        const itemH = Math.hypot(tx[2], tx[3]) || item.height || Math.hypot(tx[0], tx[1]) || 10;
        const itemW = typeof item.width === 'number' && item.width >= 0 ? item.width : Math.abs(tx[0]) * item.str.length * 0.5;

        rawItems.push({
          str: item.str,
          x,
          x1: x + itemW,
          width: itemW,
          y,
          height: itemH,
          fontName: item.fontName || '',
        });
      }

      const { lines } = extractOrderedPageLines(rawItems, fontStyles, pageNum, width, height);
      pages.push({ page: pageNum, width, height, pageLabel: String(pageNum), lines, footnotes: [] });
    }

    // Determine running headers/footers and page labels.
    stripRunningHeadsAndDetectLabels(pages, pdfPageLabels);

    const avgCharsPerPage = totalNonWsChars / Math.max(1, pageCount);
    const scanned = avgCharsPerPage < 15;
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
    const { author, authorSort, rawLang, language, subjects, year, yearLabel } = parsedMeta;

    // Collision-safe workId (never overwrite a different book).
    let workSlug = options.workSlugOverride || makeWorkSlug(short, title, filename, sourceHash);
    let workId = options.workIdOverride || `w-${workSlug}`;

    if (!options.workIdOverride && !options.replaceWorkId) {
      let candidateSlug = workSlug;
      let candidateId = workId;
      let suffix = 2;
      while (true) {
        const existingMetaPath = safeResolve(archiveDir, 'books', candidateId, 'meta.json');
        let existingMeta = null;
        try {
          existingMeta = JSON.parse(await fs.readFile(existingMetaPath, 'utf8'));
        } catch {
          break;
        }
        if (existingMeta && existingMeta.sourceHash === sourceHash) {
          break;
        }
        candidateSlug = `${workSlug}-${suffix}`;
        candidateId = `w-${candidateSlug}`;
        suffix++;
      }
      workSlug = candidateSlug;
      workId = candidateId;
    }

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
      for (const pg of pages) {
        extractFootnotesFromPage(pg, bodyFontSize, documentHyphenWords);
        if (pg.footnotes.length) {
          footnotesByPage.set(pg.page, pg.footnotes);
        }
      }

      const rawBlocks = classifyHeadingsAndAssembleBlocks(pages, bodyFontSize, documentHyphenWords);
      const outlineTree = await resolveOutlineTree(doc, rawOutline);
      const sections = splitBlocksIntoSections(rawBlocks, outlineTree, pageCount, pages, short);

      // Map outline nodes to their resolved chapter textId.
      const outlineNodeToTextId = new Map();
      const pageToFirstTextId = new Map();

      for (let si = 0; si < sections.length; si++) {
        const sec = sections[si];
        const textId = `t-${workSlug}-${si + 1}`;
        const fileStem = String(si + 1).padStart(3, '0');

        const chapterBlocks = sec.blocks.map((rb, bi) => {
          const n = bi + 1;
          const blk = {
            id: `${textId}:${n}`,
            n,
            type: rb.kind === 'h' ? 'heading' : 'para',
            kind: rb.kind,
            ...(rb.kind === 'h' ? { level: rb.level || 2 } : {}),
            page: rb.page,
            pageLabel: rb.pageLabel,
            ...(rb.endPage && rb.endPage !== rb.page ? { pages: [rb.page, rb.endPage] } : {}),
            ...(rb.pageBreaks && rb.pageBreaks.length ? { pageBreaks: rb.pageBreaks } : {}),
            text: rb.text,
            ...(rb.em && rb.em.length ? { em: rb.em } : {}),
            ...(rb.strong && rb.strong.length ? { strong: rb.strong } : {}),
            _supers: rb.supers || [],
          };
          if (!pageToFirstTextId.has(rb.page)) pageToFirstTextId.set(rb.page, textId);
          return blk;
        });

        const footnotes = attachFootnotesToChapter(chapterBlocks, textId, footnotesByPage);

        const chapterWords =
          chapterBlocks.reduce((sum, b) => sum + countTextWords(b.text), 0) +
          footnotes.reduce((sum, f) => sum + countTextWords(f.paragraphs), 0);
        const chapterChars =
          chapterBlocks.reduce((sum, b) => sum + (b.text ? b.text.length : 0), 0) +
          footnotes.reduce((sum, f) => sum + f.paragraphs.reduce((ps, p) => ps + p.length, 0), 0);
        totalWords += chapterWords;

        const sampleText = chapterBlocks.slice(0, 6).map((b) => b.text).join(' ');
        const chapDir = detectDirection(sampleText, '', rawLang);

        builtTexts.push({
          filename: `${fileStem}.json`,
          data: {
            id: textId,
            workId,
            n: si + 1,
            title: sec.title,
            short: sec.title,
            matter: 'body',
            depth: sec.depth || 0,
            tocPath: sec.tocPath,
            ...(chapDir === 'rtl' ? { dir: 'rtl' } : {}),
            form: 'prose',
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
    const sampleDocText = builtTexts[0]?.data.blocks.slice(0, 6).map((b) => b.text).join(' ') || title;
    const workDir = detectDirection(sampleDocText, '', rawLang);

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
