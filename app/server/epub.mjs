import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import AdmZip from 'adm-zip';
import { XMLParser } from 'fast-xml-parser';
import { parseDocument } from 'htmlparser2';
import {
  safeResolve,
  ensureDir,
  atomicWriteFile,
  atomicWriteJson,
  slugify,
  todayIso,
  wordCount,
} from './fs-atomic.mjs';
import {
  IMPORT_LIMITS,
  hasZipMagic,
  assertSafeZipEntryPath,
  resolveSafeZipPath,
  resolveSafeImportPath,
  validateEpubZip,
  safeReadZipText,
  assertSafeXml,
  assertSafeDomDepth,
  validateEpubImages,
} from './import-guard.mjs';
import { httpError } from './http.mjs';

const FORBIDDEN_TAGS = new Set([
  'script',
  'style',
  'noscript',
  'svg',
  'iframe',
  'object',
  'embed',
  'link',
  'meta',
  'head',
  'template',
  'audio',
  'video',
  'canvas',
  'form',
  'input',
  'button',
  'select',
  'textarea',
  'math',
]);

const BLOCK_DESCENDANT_TAGS = new Set([
  'p',
  'div',
  'section',
  'article',
  'main',
  'aside',
  'header',
  'footer',
  'nav',
  'h1',
  'h2',
  'h3',
  'h4',
  'h5',
  'h6',
  'blockquote',
  'pre',
  'ul',
  'ol',
  'dl',
  'table',
  'figure',
  'hr',
]);

const HEADING_TAGS = new Set(['h1', 'h2', 'h3', 'h4', 'h5', 'h6']);

const BOOKCLOTH_PALETTE = [
  '#3c4f5c', // slate
  '#6e2e32', // oxblood
  '#354d3e', // forest
  '#8c6a32', // ochre
  '#2b3a55', // navy
  '#5a4334', // umber
  '#5c6b57', // sage
  '#4e374b', // plum
  '#3b3b3d', // charcoal
  '#7c432e', // rust
  '#465446', // moss
  '#61483b', // walnut
];

const LANG_MAP = {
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
};

const xmlParser = new XMLParser({
  ignoreAttributes: false,
  attributeNamePrefix: '@_',
  textNodeName: '#text',
  trimValues: true,
  parseTagValue: false,
  parseAttributeValue: false,
  maxNestedTags: 100,
  processEntities: {
    enabled: true,
    maxEntitySize: 1024,
    maxExpansionDepth: 1,
    maxTotalExpansions: 10000,
    maxExpandedLength: 100000,
    maxEntityCount: 1,
  },
});

function toArray(v) {
  if (v === undefined || v === null) return [];
  return Array.isArray(v) ? v : [v];
}

function extractXmlText(val) {
  if (val === undefined || val === null) return '';
  if (typeof val === 'string' || typeof val === 'number') return String(val).trim();
  if (Array.isArray(val)) {
    for (const item of val) {
      const t = extractXmlText(item);
      if (t) return t;
    }
    return '';
  }
  if (typeof val === 'object') {
    if (val['#text'] !== undefined) return String(val['#text']).trim();
  }
  return '';
}

function extractXmlTextList(val) {
  const out = [];
  for (const item of toArray(val)) {
    const t = extractXmlText(item);
    if (t) out.push(t);
  }
  return out;
}

function getMetadataField(meta, name) {
  if (!meta || typeof meta !== 'object') return undefined;
  return meta[`dc:${name}`] ?? meta[name] ?? meta[`DC:${name}`];
}

function normalizeZipPath(p) {
  let s = String(p || '').replace(/\\/g, '/').replace(/^\/+/, '');
  try {
    s = decodeURIComponent(s);
  } catch {
    // keep raw if malformed percent encoding
  }
  return path.posix.normalize(s).replace(/^\/+/, '');
}

function getZipEntry(zip, entryPath) {
  const norm = normalizeZipPath(entryPath);
  const direct = zip.getEntry(norm);
  if (direct) return direct;
  const lower = norm.toLowerCase();
  for (const e of zip.getEntries()) {
    if (normalizeZipPath(e.entryName).toLowerCase() === lower) {
      return e;
    }
  }
  return null;
}

function readZipText(zip, entryPath) {
  return safeReadZipText(zip, entryPath, IMPORT_LIMITS.maxEntryBytes);
}

function resolveRelativePath(baseDir, href, opts) {
  return resolveSafeZipPath(baseDir, href, opts);
}

function isIgnoredExternalUri(raw) {
  const trimmed = String(raw || '').trim();
  if (!trimmed) return false;
  // Match multi-character URI schemes (http:, https:, mailto:, tel:, ftp:, urn:, etc.)
  // while leaving single-letter Windows drive prefixes (C:\...) to be rejected.
  if (!/^[a-zA-Z][a-zA-Z0-9+.-]+:/.test(trimmed)) return false;
  // Never silently ignore file: URIs.
  if (/^file:/i.test(trimmed)) return false;
  return true;
}

function collapseProseWhitespace(text) {
  return String(text || '')
    .replace(/\u00A0/g, ' ')
    .replace(/[\r\n\t]+/g, ' ')
    .replace(/ {2,}/g, ' ')
    .trim();
}

function normalizeVerseWhitespace(text) {
  const lines = String(text || '')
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

function parseAuthor(rawCreator) {
  let clean = collapseProseWhitespace(rawCreator || '');
  if (!clean) return { author: 'Unknown', authorSort: 'Unknown' };
  // Remove trailing lifespan dates like ", 1819-1891" or "(1819-1891)"
  clean = clean
    .replace(/,?\s*\(?\b\d{3,4}\??\s*[-–—]\s*\d{0,4}\??\)?\s*\.?$/g, '')
    .replace(/,?\s*\b(?:fl\.|b\.|d\.|ca?\.)\s*\d{3,4}.*$/i, '')
    .replace(/,\s*$/, '')
    .trim();

  const commaIdx = clean.indexOf(',');
  if (commaIdx > 0) {
    const last = clean.slice(0, commaIdx).trim();
    const rest = clean.slice(commaIdx + 1).trim();
    if (rest && !/^(Jr\.?|Sr\.?|II|III|IV|Esq\.?)$/i.test(rest)) {
      return {
        author: `${rest} ${last}`.replace(/\s+/g, ' ').trim(),
        authorSort: `${last}, ${rest}`,
      };
    }
  }

  const parts = clean.split(/\s+/);
  if (parts.length >= 2) {
    const last = parts[parts.length - 1];
    const first = parts.slice(0, -1).join(' ');
    return { author: clean, authorSort: `${last}, ${first}` };
  }
  return { author: clean, authorSort: clean };
}

function parseShortTitle(fullTitle) {
  const clean = collapseProseWhitespace(fullTitle || '');
  if (!clean) return 'Untitled';
  // Strip subtitle after ";", ":", or " / "
  let short = clean;
  const slashIdx = short.indexOf(' / ');
  if (slashIdx > 3) short = short.slice(0, slashIdx);
  const idx = short.search(/[;:]/);
  if (idx > 2) short = short.slice(0, idx);
  // Also strip trailing ", or, ..." if very long
  const orIdx = short.search(/,\s+or\b/i);
  if (orIdx > 3) short = short.slice(0, orIdx);
  short = short.replace(/[\s,;:–—-]+$/, '').trim();
  return short || clean;
}

function parseOriginalPublicationYear(metaNode) {
  const parseYearString = (raw) => {
    const s = String(raw || '').trim();
    if (!s) return null;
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
    return null;
  };

  // Never trust a bare <dc:date>, distributor release date, or dcterms:modified as the work's year.
  // Only use a date explicitly marked as the original publication date.
  const ORIG_EVENT_RE = /^(original[-_\s]?publication|first[-_\s]?published|original)$/i;
  const dateNodes = toArray(getMetadataField(metaNode, 'date'));
  for (const node of dateNodes) {
    if (!node || typeof node !== 'object') continue;
    const ev = String(node['@_opf:event'] || node['@_event'] || '').trim();
    if (!ev || !ORIG_EVENT_RE.test(ev)) continue;
    const parsed = parseYearString(extractXmlText(node));
    if (parsed) return parsed;
  }

  const ORIG_PROP_RE = /^(original[-_\s]?publication|first[-_\s]?published|dc:date\.original|dcterms:date\.original)$/i;
  const metaNodes = toArray(metaNode?.meta).concat(toArray(metaNode?.['opf:meta']));
  for (const node of metaNodes) {
    if (!node || typeof node !== 'object') continue;
    const prop = String(node['@_property'] || node['@_name'] || '').trim();
    if (!prop || !ORIG_PROP_RE.test(prop)) continue;
    const val = node['@_content'] || extractXmlText(node);
    const parsed = parseYearString(val);
    if (parsed) return parsed;
  }

  return { year: null, yearLabel: '' };
}

function normalizeLanguage(rawLang) {
  const clean = collapseProseWhitespace(rawLang || '').toLowerCase();
  if (!clean) return 'English';
  const base = clean.split(/[-_]/)[0];
  return LANG_MAP[base] || rawLang.trim();
}

function inferKind(title, subjects, texts) {
  const hay = [title, ...subjects].join(' ').toLowerCase();
  const verseCount = texts.filter((t) => t.form === 'verse').length;
  if (texts.length > 0 && verseCount / texts.length >= 0.5) return 'poetry';
  if (/\b(poetry|poems|verse|epic poetry|divine comedy|inferno|leaves of grass|sonnets)\b/.test(hay)) {
    return 'poetry';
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
  return 'novel';
}

function deterministicShelfStyle(id, title, pages) {
  const hash = crypto.createHash('sha256').update(`${id}:${title}`).digest();
  const spineColor = BOOKCLOTH_PALETTE[hash[0] % BOOKCLOTH_PALETTE.length];
  const heightMm = 190 + (hash[1] % 51); // 190..240
  const spineMm = Math.max(8, Math.min(68, Math.round(pages * 0.055 + 4)));
  return { spineColor, heightMm, spineMm };
}

function romanToInt(roman) {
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

function parseExplicitChapterInfo(headingText) {
  const s = collapseProseWhitespace(headingText || '');
  if (!s) return null;

  // Pattern 1: "CHAPTER 42. The Whiteness of the Whale." / "Chapter XLII — ..." / "Canto I" / "Letter 1"
  let m = s.match(
    /^(chapter|chap\.?|canto|book|letter|part|section|stave|fytte|discourse)\s+(\d+|[IVXLCDM]+)\b[\s.:—–-]*(.*)$/i
  );
  if (m) {
    const unitRaw = m[1].toLowerCase().replace(/\.$/, '');
    const unit = unitRaw === 'chap' ? 'Chapter' : unitRaw[0].toUpperCase() + unitRaw.slice(1);
    const numStr = m[2];
    const num = /^\d+$/.test(numStr) ? parseInt(numStr, 10) : romanToInt(numStr);
    const rest = m[3].replace(/^[\s.:—–-]+/, '').replace(/\.$/, '').trim();
    if (num !== null) {
      return { unit, number: num, label: `${unit} ${num}`, rest };
    }
  }

  // Pattern 2: "XLII. The Whiteness..." or "42. Title"
  m = s.match(/^(\d+|[IVXLCDM]+)\.\s+(.+)$/);
  if (m) {
    const numStr = m[1];
    const num = /^\d+$/.test(numStr) ? parseInt(numStr, 10) : romanToInt(numStr);
    const rest = m[2].replace(/\.$/, '').trim();
    if (num !== null && num <= 300) {
      return { unit: 'Chapter', number: num, label: `Chapter ${num}`, rest };
    }
  }

  // Pattern 3: standalone Roman numeral heading "I" or "XLII"
  if (/^[IVXLCDM]+\.?$/.test(s)) {
    const num = romanToInt(s.replace(/\.$/, ''));
    if (num !== null && num <= 200) {
      return { unit: 'Section', number: num, label: `Section ${num}`, rest: '' };
    }
  }

  return null;
}

// ---------- DOM Helpers (htmlparser2 nodes) ----------

function isElement(node) {
  return node && (node.type === 'tag' || node.type === 'script' || node.type === 'style');
}

function tagName(node) {
  if (!isElement(node)) return '';
  const raw = String(node.name || '').toLowerCase();
  const colon = raw.lastIndexOf(':');
  return colon >= 0 ? raw.slice(colon + 1) : raw;
}

function getAttr(node, name) {
  if (!node || !node.attribs) return '';
  const target = name.toLowerCase();
  for (const [k, v] of Object.entries(node.attribs)) {
    if (k.toLowerCase() === target) return String(v || '');
  }
  return '';
}

function getClasses(node) {
  const cls = getAttr(node, 'class');
  return cls ? cls.toLowerCase().split(/\s+/).filter(Boolean) : [];
}

function getEpubType(node) {
  return getAttr(node, 'epub:type').toLowerCase().split(/\s+/).filter(Boolean);
}

function isPgBoilerplateNode(node) {
  if (!isElement(node)) return false;
  const id = getAttr(node, 'id').toLowerCase();
  const classes = getClasses(node);
  if (
    id === 'pg-header' ||
    id === 'pg-footer' ||
    id === 'pg-machine-header' ||
    id === 'pg-start-separator' ||
    id === 'pg-end-separator' ||
    id === 'pg-boilerplate'
  ) {
    return true;
  }
  if (
    classes.includes('pg-boilerplate') ||
    classes.includes('pgheader') ||
    classes.includes('pgfooter') ||
    classes.includes('x-ebookmaker-cover') ||
    classes.includes('x-ebookmaker-drop')
  ) {
    return true;
  }
  return false;
}

function isFootnoteContainerNode(node) {
  if (!isElement(node)) return false;
  const tag = tagName(node);
  const id = getAttr(node, 'id').toLowerCase();
  const classes = getClasses(node);
  const epubTypes = getEpubType(node);
  const role = getAttr(node, 'role').toLowerCase();

  if (epubTypes.includes('footnote') || epubTypes.includes('endnote') || epubTypes.includes('rearnote')) {
    return true;
  }
  if (role === 'doc-footnote' || role === 'doc-endnote') {
    return true;
  }
  if (classes.includes('footnote') || classes.includes('endnote') || classes.includes('fn')) {
    return true;
  }
  if (
    (tag === 'div' || tag === 'aside' || tag === 'p' || tag === 'li') &&
    (/^(fn|footnote|endnote)[-_]?\d+/i.test(id) || /^footnote_/i.test(id))
  ) {
    return true;
  }
  return false;
}

function isFootnotesWrapperNode(node) {
  if (!isElement(node)) return false;
  const classes = getClasses(node);
  const epubTypes = getEpubType(node);
  const role = getAttr(node, 'role').toLowerCase();
  return (
    classes.includes('footnotes') ||
    classes.includes('endnotes') ||
    epubTypes.includes('footnotes') ||
    epubTypes.includes('endnotes') ||
    role === 'doc-endnotes'
  );
}

function isVerseElement(node) {
  if (!isElement(node)) return false;
  const tag = tagName(node);
  if (tag === 'pre') return true;
  const classes = getClasses(node);
  const joined = classes.join(' ');
  if (/\b(poetry|poem|verse|stanza|lg|linegroup|canto-stanza|poetic)\b/.test(joined)) {
    return true;
  }
  if (classes.includes('pgmonospaced') && countElements(node, (el) => tagName(el) === 'br') >= 2) {
    return true;
  }
  return false;
}

function isStanzaContainer(node) {
  if (!isElement(node)) return false;
  const classes = getClasses(node);
  return classes.some((c) => /^(stanza|lg|linegroup|verse-stanza)$/.test(c));
}

function isTocNavNode(node) {
  if (!isElement(node)) return false;
  const tag = tagName(node);
  const epubTypes = getEpubType(node);
  const role = getAttr(node, 'role').toLowerCase();
  const classes = getClasses(node);
  const id = getAttr(node, 'id').toLowerCase();
  if (tag === 'nav') return true;
  if (epubTypes.includes('toc') || epubTypes.includes('landmarks') || epubTypes.includes('page-list')) {
    return true;
  }
  if (role === 'doc-toc') return true;
  if (classes.includes('toc') || id === 'toc' || id === 'table-of-contents') {
    if (tag === 'p' || tag === 'li') return true;
    // Only skip container if it looks predominantly like links/table
    const links = countElements(node, (el) => tagName(el) === 'a');
    if (links >= 3) return true;
  }
  return false;
}

function countElements(node, pred) {
  let c = 0;
  if (!node) return 0;
  if (isElement(node)) {
    if (FORBIDDEN_TAGS.has(tagName(node))) return 0;
    if (pred(node)) c++;
  }
  if (node.children) {
    for (const ch of node.children) c += countElements(ch, pred);
  }
  return c;
}

function hasBlockDescendant(node, skipSet) {
  if (!node || !node.children) return false;
  for (const ch of node.children) {
    if (!isElement(ch)) continue;
    if (FORBIDDEN_TAGS.has(tagName(ch)) || (skipSet && skipSet.has(ch))) continue;
    const t = tagName(ch);
    if (BLOCK_DESCENDANT_TAGS.has(t)) return true;
    if (hasBlockDescendant(ch, skipSet)) return true;
  }
  return false;
}

function findFirstTag(node, targetTag) {
  if (!node) return null;
  if (isElement(node) && tagName(node) === targetTag) return node;
  if (node.children) {
    for (const ch of node.children) {
      const found = findFirstTag(ch, targetTag);
      if (found) return found;
    }
  }
  return null;
}

function collectAnchorIds(node, out = new Set()) {
  if (!node) return out;
  if (isElement(node)) {
    if (FORBIDDEN_TAGS.has(tagName(node))) return out;
    const id = getAttr(node, 'id').trim();
    if (id) out.add(id);
    if (tagName(node) === 'a') {
      const name = getAttr(node, 'name').trim();
      if (name) out.add(name);
    }
  }
  if (node.children) {
    for (const ch of node.children) collectAnchorIds(ch, out);
  }
  return out;
}

function extractInlineText(node, opts = {}) {
  const {
    preserveBreaks = false,
    isPreformatted = false,
    skipNodeSet = null,
    fnHrefs = null,
    stripBacklinks = false,
  } = opts;
  const parts = [];

  function walk(n) {
    if (!n) return;
    if (n.type === 'text') {
      const raw = n.data || '';
      // Outside <pre>, raw source newlines in HTML are layout whitespace, not verse breaks;
      // actual line breaks come from <br> or line-level elements.
      parts.push(preserveBreaks && !isPreformatted ? raw.replace(/[\r\n]+/g, ' ') : raw);
      return;
    }
    if (!isElement(n)) return;
    const tag = tagName(n);
    if (FORBIDDEN_TAGS.has(tag)) return;
    if (skipNodeSet && skipNodeSet.has(n)) return;
    if (isPgBoilerplateNode(n)) return;

    // Skip page numbers in Gutenberg / EPUBs
    const classes = getClasses(n);
    const epubTypes = getEpubType(n);
    if (
      classes.includes('pagenum') ||
      classes.includes('pagebreak') ||
      epubTypes.includes('pagebreak')
    ) {
      return;
    }

    if (tag === 'br') {
      parts.push(preserveBreaks ? '\n' : ' ');
      return;
    }

    if (tag === 'a') {
      const href = getAttr(n, 'href');
      const isNoteRef =
        epubTypes.includes('noteref') ||
        getAttr(n, 'role').toLowerCase() === 'doc-noteref' ||
        classes.includes('fnanchor') ||
        classes.includes('noteref') ||
        classes.includes('footnote-ref');

      if (href && fnHrefs) {
        const hashIdx = href.indexOf('#');
        if (hashIdx >= 0) {
          const frag = href.slice(hashIdx + 1).trim();
          if (frag) {
            fnHrefs.push({ frag, isNoteRef, href });
          }
        }
      }

      if (stripBacklinks) {
        const inner = extractPlainTextSimple(n).trim();
        if (
          classes.includes('fnanchor') ||
          classes.includes('footnote-back') ||
          classes.includes('pginternal') ||
          /^(?:↑|↩|\[?return\]?|\[?back\]?)$/i.test(inner)
        ) {
          // If it's a pure return/backlink icon at the end of a footnote, skip it
          if (/^(?:↑|↩|\[?return\]?|\[?back\]?)$/i.test(inner)) return;
        }
      }
    }

    const isLineBlock =
      preserveBreaks &&
      (tag === 'div' || tag === 'p' || tag === 'li' || classes.includes('line') || classes.includes('l') || classes.includes('i0') || classes.includes('i2') || classes.includes('i4'));

    if (isLineBlock && parts.length > 0 && !parts[parts.length - 1].endsWith('\n')) {
      parts.push('\n');
    }

    if (n.children) {
      for (const ch of n.children) walk(ch);
    }

    if (isLineBlock && parts.length > 0 && !parts[parts.length - 1].endsWith('\n')) {
      parts.push('\n');
    }
  }

  walk(node);
  const raw = parts.join('');
  return preserveBreaks ? normalizeVerseWhitespace(raw) : collapseProseWhitespace(raw);
}

function extractPlainTextSimple(node) {
  if (!node) return '';
  if (node.type === 'text') return node.data || '';
  if (!isElement(node)) return '';
  if (FORBIDDEN_TAGS.has(tagName(node))) return '';
  return (node.children || []).map(extractPlainTextSimple).join('');
}

function looksLikeVerseParagraph(pNode) {
  // Count direct/nested <br> tags
  const brCount = countElements(pNode, (el) => tagName(el) === 'br');
  if (brCount < 2) return false;
  const textWithBreaks = extractInlineText(pNode, { preserveBreaks: true });
  const lines = textWithBreaks.split('\n').map((l) => l.trim()).filter(Boolean);
  if (lines.length < 3) return false;
  const avgLen = lines.reduce((sum, l) => sum + l.length, 0) / lines.length;
  let maxLen = 0;
  for (const l of lines) {
    if (l.length > maxLen) maxLen = l.length;
  }
  // Verse lines are typically short (< 95 chars avg, < 160 max)
  return avgLen < 95 && maxLen < 160;
}

function extractFootnoteEntry(fnNode) {
  const ids = [...collectAnchorIds(fnNode)];
  const primaryId = getAttr(fnNode, 'id').trim() || ids[0] || '';
  const paragraphs = [];

  // Collect child <p> elements if present, else treat the whole node as one paragraph
  const childPs = [];
  function findPs(n) {
    if (!n || !n.children) return;
    for (const ch of n.children) {
      if (!isElement(ch)) continue;
      if (FORBIDDEN_TAGS.has(tagName(ch))) continue;
      if (tagName(ch) === 'p') childPs.push(ch);
      else if (tagName(ch) === 'div' || tagName(ch) === 'section' || tagName(ch) === 'blockquote') {
        findPs(ch);
      }
    }
  }
  if (tagName(fnNode) === 'p') {
    childPs.push(fnNode);
  } else {
    findPs(fnNode);
  }

  if (childPs.length > 0) {
    for (const p of childPs) {
      const t = extractInlineText(p, { stripBacklinks: true });
      if (t) paragraphs.push(t);
    }
  } else {
    const t = extractInlineText(fnNode, { stripBacklinks: true });
    if (t) paragraphs.push(t);
  }

  if (!paragraphs.length) return null;

  // Detect leading footnote mark like "*", "†", "[1]", "1.", "(1)", "Footnote 1:"
  let mark = '*';
  const first = paragraphs[0];
  let m = first.match(/^(\*+|†|‡|§|\[\d+\]|\[\*+\]|\(\d+\)|Footnote\s+\d+:?|\d+[.)])\s+([\s\S]+)$/i);
  if (m) {
    mark = m[1].replace(/^Footnote\s+/i, '').replace(/[:.)]+$/, '').replace(/^\[(.*)\]$/, '$1').trim() || '*';
    paragraphs[0] = m[2].trim();
  } else if (paragraphs.length > 1 && /^(\*+|†|‡|\[\d+\]|\d+[.)]?|Footnote\s+\d+:?)$/i.test(first)) {
    mark = first.replace(/^Footnote\s+/i, '').replace(/[:.)]+$/, '').replace(/^\[(.*)\]$/, '$1').trim() || '*';
    paragraphs.shift();
  }

  // Strip trailing return links like "[1]" or "↑"
  if (paragraphs.length) {
    paragraphs[paragraphs.length - 1] = paragraphs[paragraphs.length - 1]
      .replace(/\s*(?:↑|↩|\[return\]|\[back\])$/i, '')
      .trim();
  }

  const cleaned = paragraphs.filter(Boolean);
  if (!cleaned.length) return null;

  return {
    htmlId: primaryId,
    allIds: ids,
    mark,
    paragraphs: cleaned,
  };
}

// ---------- TOC Parsing (NCX + EPUB3 Nav) ----------

function parseNcxToc(zip, ncxPath) {
  const xml = readZipText(zip, ncxPath);
  if (!xml) return [];
  assertSafeXml(xml, ncxPath);
  const baseDir = path.posix.dirname(ncxPath);
  const dir = baseDir === '.' ? '' : baseDir;
  let parsed;
  try {
    parsed = xmlParser.parse(xml);
  } catch {
    return [];
  }
  const navMap = parsed?.ncx?.navMap;
  if (!navMap) return [];
  const entries = [];

  function walkNavPoint(np, depth) {
    if (!np || typeof np !== 'object') return;
    if (depth > IMPORT_LIMITS.maxDomDepth) {
      throw httpError(
        400,
        `${ncxPath} exceeds the maximum allowed navigation nesting depth (${IMPORT_LIMITS.maxDomDepth}).`
      );
    }
    const label = collapseProseWhitespace(extractXmlText(np.navLabel?.text));
    const src = np.content?.['@_src'];
    if (src && !isIgnoredExternalUri(src)) {
      const { fullPath, fragment } = resolveRelativePath(dir, src);
      entries.push({ label, fullPath, fragment, depth });
    }
    for (const child of toArray(np.navPoint)) {
      walkNavPoint(child, depth + 1);
    }
  }

  for (const np of toArray(navMap.navPoint)) {
    walkNavPoint(np, 0);
  }
  return entries;
}

function parseEpub3NavToc(zip, navPath) {
  const html = readZipText(zip, navPath);
  if (!html) return [];
  assertSafeXml(html, navPath);
  const baseDir = path.posix.dirname(navPath);
  const dir = baseDir === '.' ? '' : baseDir;
  const doc = parseDocument(html, { recognizeSelfClosing: true, decodeEntities: true });
  assertSafeDomDepth(doc, IMPORT_LIMITS.maxDomDepth, navPath);

  // Find <nav epub:type="toc"> or first <nav>
  let tocNav = null;
  function findNav(n) {
    if (!n || tocNav) return;
    if (isElement(n) && tagName(n) === 'nav') {
      if (getEpubType(n).includes('toc') || getAttr(n, 'role').toLowerCase() === 'doc-toc') {
        tocNav = n;
        return;
      }
    }
    if (n.children) for (const ch of n.children) findNav(ch);
  }
  findNav(doc);
  if (!tocNav) tocNav = findFirstTag(doc, 'nav');
  if (!tocNav) return [];

  const entries = [];
  function walkLinks(n, depth) {
    if (!n) return;
    if (isElement(n)) {
      if (FORBIDDEN_TAGS.has(tagName(n))) return;
      if (tagName(n) === 'a') {
        const href = getAttr(n, 'href').trim();
        const label = extractInlineText(n);
        if (href && !isIgnoredExternalUri(href)) {
          const { fullPath, fragment } = resolveRelativePath(dir, href);
          entries.push({ label, fullPath, fragment, depth });
        }
        return;
      }
    }
    const nextDepth = isElement(n) && (tagName(n) === 'ol' || tagName(n) === 'ul') ? depth + 1 : depth;
    if (n.children) for (const ch of n.children) walkLinks(ch, nextDepth);
  }
  walkLinks(tocNav, 0);
  return entries;
}

// ---------- Spine Document Extraction ----------

function isPgLicenseText(text) {
  const t = text.toLowerCase();
  return (
    t.includes('project gutenberg license') ||
    t.includes('project gutenberg™ license') ||
    t.includes('start of the project gutenberg ebook') ||
    t.includes('end of the project gutenberg ebook') ||
    t.includes('project gutenberg literary archive foundation') ||
    t.includes('donations to the project gutenberg') ||
    t.includes('this ebook is for the use of anyone anywhere')
  );
}

function isFrontmatterBoilerplateDoc(fullPath, items, tocLabel) {
  const pathLower = fullPath.toLowerCase();
  const labelLower = (tocLabel || '').toLowerCase();
  const contentBlocks = items.filter((it) => it.kind !== 'h' && it.kind !== 'chapter-marker');
  if (contentBlocks.length === 0) return true;

  const totalWords = contentBlocks.reduce((s, b) => s + wordCount(b.text), 0);
  const combinedText = contentBlocks.map((b) => b.text).join(' ');

  if (isPgLicenseText(combinedText) && totalWords < 4500 && /\blicense\b|\bcolophon\b|\bimprint\b/.test(pathLower + ' ' + labelLower + ' ' + combinedText.slice(0, 300).toLowerCase())) {
    return true;
  }
  if (/(^|\/)(cover|wrap|titlepage|nav|toc|copyright|colophon)\b/.test(pathLower) && totalWords < 80) {
    return true;
  }
  if (totalWords < 15 && /^(cover|title page|contents|table of contents|copyright)$/i.test(labelLower.trim())) {
    return true;
  }
  const headingItems = items.filter((it) => it.kind === 'h');
  const firstHeading = (headingItems[0]?.text || labelLower || '').trim().toLowerCase();
  if (/^(contents|table of contents)$/.test(firstHeading) && contentBlocks.every((b) => wordCount(b.text) < 25)) {
    return true;
  }
  return false;
}

function extractDocumentItems(html, fullPath, tocByFrag, budget = null) {
  const doc = parseDocument(html, { recognizeSelfClosing: true, decodeEntities: true });
  assertSafeDomDepth(doc, IMPORT_LIMITS.maxDomDepth, fullPath);
  const body = findFirstTag(doc, 'body') || doc;

  function chargeBudget(blocksDelta, charsDelta) {
    if (!budget) return;
    budget.blocks += blocksDelta;
    budget.chars += charsDelta;
    if (budget.blocks > budget.maxBlocks) {
      throw httpError(
        413,
        `EPUB exceeds maximum extracted block count (${budget.maxBlocks}).`
      );
    }
    if (budget.chars > budget.maxChars) {
      throw httpError(
        413,
        `EPUB exceeds maximum extracted text size (${budget.maxChars} characters).`
      );
    }
  }

  // Step 1: Collect all footnote nodes in the document so we never duplicate them inline
  const footnoteNodeSet = new Set();
  const footnoteEntries = []; // { htmlId, allIds, mark, paragraphs, domOrder }
  const footnoteById = new Map();
  let domCounter = 0;

  function recordFootnoteEntry(entry) {
    if (!entry) return;
    const fnChars = entry.paragraphs.reduce((sum, p) => sum + p.length, 0);
    chargeBudget(entry.paragraphs.length, fnChars);
    entry.domOrder = ++domCounter;
    footnoteEntries.push(entry);
    for (const aid of entry.allIds) {
      footnoteById.set(aid, entry);
    }
  }

  function collectFootnotes(n) {
    if (!n) return;
    if (isElement(n)) {
      const tag = tagName(n);
      if (FORBIDDEN_TAGS.has(tag) || isPgBoilerplateNode(n)) return;

      if (isFootnoteContainerNode(n)) {
        footnoteNodeSet.add(n);
        recordFootnoteEntry(extractFootnoteEntry(n));
        return;
      }

      if (isFootnotesWrapperNode(n)) {
        footnoteNodeSet.add(n);
        // Extract individual footnote children (li, div, p, aside)
        const kids = (n.children || []).filter(isElement);
        for (const kid of kids) {
          const kt = tagName(kid);
          if (kt === 'h1' || kt === 'h2' || kt === 'h3' || kt === 'h4' || kt === 'hr') continue;
          if (kt === 'ol' || kt === 'ul') {
            for (const li of (kid.children || []).filter((c) => isElement(c) && tagName(c) === 'li')) {
              recordFootnoteEntry(extractFootnoteEntry(li));
            }
          } else {
            recordFootnoteEntry(extractFootnoteEntry(kid));
          }
        }
        return;
      }
    }
    if (n.children) {
      for (const ch of n.children) collectFootnotes(ch);
    }
  }
  collectFootnotes(body);

  // Step 2: Walk DOM in document order to emit blocks + inline footnote order markers
  const items = []; // { kind: 'h'|'p'|'verse'|'quote'|'fn-inline'|'chapter-marker', text, tag?, ids?, fnRefs?, fnEntry? }
  let pendingIds = new Set();

  function pushItem(item) {
    if (item.kind !== 'chapter-marker' && item.kind !== 'fn-inline') {
      chargeBudget(1, item.text ? item.text.length : 0);
    }
    items.push(item);
  }

  function flushPendingIds(extraIds) {
    const out = new Set(pendingIds);
    pendingIds = new Set();
    if (extraIds) {
      for (const id of extraIds) out.add(id);
    }
    return [...out];
  }

  function emitVerseContainer(node) {
    const isPre = tagName(node) === 'pre';
    // If this verse container contains explicit stanza divs, emit one verse block per stanza
    const stanzas = [];
    function findStanzas(n) {
      if (!n || !n.children) return;
      for (const ch of n.children) {
        if (!isElement(ch)) continue;
        if (FORBIDDEN_TAGS.has(tagName(ch)) || footnoteNodeSet.has(ch) || isPgBoilerplateNode(ch)) continue;
        if (isStanzaContainer(ch)) {
          stanzas.push(ch);
        } else if (tagName(ch) === 'div' || tagName(ch) === 'section') {
          findStanzas(ch);
        }
      }
    }
    if (!isStanzaContainer(node) && !isPre) {
      findStanzas(node);
    }

    if (stanzas.length > 0) {
      for (const st of stanzas) {
        const fnHrefs = [];
        const text = extractInlineText(st, { preserveBreaks: true, isPreformatted: false, skipNodeSet: footnoteNodeSet, fnHrefs });
        const ids = flushPendingIds(collectAnchorIds(st));
        if (text && !isPgLicenseText(text)) {
          pushItem({ kind: 'verse', text, ids, fnHrefs });
        }
      }
      return;
    }

    const fnHrefs = [];
    const text = extractInlineText(node, { preserveBreaks: true, isPreformatted: isPre, skipNodeSet: footnoteNodeSet, fnHrefs });
    const ids = flushPendingIds(collectAnchorIds(node));
    if (text && !isPgLicenseText(text)) {
      const parts = text.split(/\n{2,}/).map((s) => s.trim()).filter(Boolean);
      parts.forEach((part, idx) => {
        pushItem({ kind: 'verse', text: part, ids: idx === 0 ? ids : [], fnHrefs: idx === 0 ? fnHrefs : [] });
      });
    }
  }

  function emitBlockquote(node) {
    const ownIds = collectAnchorIds(node);
    // Check if blockquote contains child <p> or verse blocks
    const childBlocks = [];
    function gather(n) {
      if (!n || !n.children) return;
      for (const ch of n.children) {
        if (!isElement(ch)) continue;
        const ct = tagName(ch);
        if (FORBIDDEN_TAGS.has(ct) || footnoteNodeSet.has(ch) || isPgBoilerplateNode(ch) || isTocNavNode(ch)) continue;
        if (isVerseElement(ch)) {
          childBlocks.push({ type: 'verse', node: ch });
        } else if (ct === 'p') {
          childBlocks.push({ type: looksLikeVerseParagraph(ch) ? 'verse' : 'quote', node: ch });
        } else if (ct === 'blockquote' || ct === 'div' || ct === 'section') {
          if (hasBlockDescendant(ch, footnoteNodeSet)) gather(ch);
          else childBlocks.push({ type: 'quote', node: ch });
        }
      }
    }
    gather(node);

    // If blockquote had toc children stripped leaving nothing, do not emit the raw TOC text
    const hadTocChildren = countElements(node, (el) => isTocNavNode(el)) > 0;
    if (hadTocChildren && childBlocks.length === 0) return;

    if (childBlocks.length > 0) {
      let first = true;
      for (const cb of childBlocks) {
        const fnHrefs = [];
        const preserveBreaks = cb.type === 'verse';
        const text = extractInlineText(cb.node, { preserveBreaks, isPreformatted: tagName(cb.node) === 'pre', skipNodeSet: footnoteNodeSet, fnHrefs });
        const ids = flushPendingIds(first ? ownIds : collectAnchorIds(cb.node));
        first = false;
        if (text && !isPgLicenseText(text)) {
          pushItem({ kind: cb.type, text, ids, fnHrefs });
        }
      }
      return;
    }

    const fnHrefs = [];
    const text = extractInlineText(node, { preserveBreaks: false, skipNodeSet: footnoteNodeSet, fnHrefs });
    const ids = flushPendingIds(ownIds);
    if (text && !isPgLicenseText(text)) {
      pushItem({ kind: 'quote', text, ids, fnHrefs });
    }
  }

  function walk(node) {
    if (!node) return;
    if (!isElement(node)) return;
    const tag = tagName(node);
    if (FORBIDDEN_TAGS.has(tag)) return;
    if (isPgBoilerplateNode(node)) return;
    if (isTocNavNode(node)) return;

    if (footnoteNodeSet.has(node)) {
      // Record inline position for unreferenced footnotes (e.g. inline <div class="footnote"> in PG)
      const id = getAttr(node, 'id').trim();
      const entry = id ? footnoteById.get(id) : footnoteEntries.find((e) => e.allIds.some((x) => collectAnchorIds(node).has(x)));
      if (entry) {
        pushItem({ kind: 'fn-inline', fnEntry: entry });
      }
      return;
    }

    const nodeId = getAttr(node, 'id').trim();
    if (nodeId) pendingIds.add(nodeId);
    if (tag === 'a') {
      const name = getAttr(node, 'name').trim();
      if (name) pendingIds.add(name);
    }

    const classes = getClasses(node);
    if ((tag === 'div' || tag === 'section') && classes.includes('chapter')) {
      pushItem({ kind: 'chapter-marker', ids: flushPendingIds(nodeId ? [nodeId] : []) });
      if (node.children) for (const ch of node.children) walk(ch);
      return;
    }

    if (HEADING_TAGS.has(tag)) {
      const fnHrefs = [];
      const text = extractInlineText(node, { skipNodeSet: footnoteNodeSet, fnHrefs });
      const ids = flushPendingIds(collectAnchorIds(node));
      if (text) {
        pushItem({ kind: 'h', tag, text, ids, fnHrefs });
      }
      return;
    }

    if (isVerseElement(node)) {
      emitVerseContainer(node);
      return;
    }

    if (tag === 'blockquote') {
      emitBlockquote(node);
      return;
    }

    if (tag === 'p') {
      const fnHrefs = [];
      const isVerse = looksLikeVerseParagraph(node);
      const text = extractInlineText(node, {
        preserveBreaks: isVerse,
        skipNodeSet: footnoteNodeSet,
        fnHrefs,
      });
      const ids = flushPendingIds(collectAnchorIds(node));
      if (text && !isPgLicenseText(text)) {
        pushItem({ kind: isVerse ? 'verse' : 'p', text, ids, fnHrefs });
      }
      return;
    }

    if (tag === 'li' || tag === 'dd' || tag === 'dt') {
      if (!hasBlockDescendant(node, footnoteNodeSet)) {
        const fnHrefs = [];
        const text = extractInlineText(node, { skipNodeSet: footnoteNodeSet, fnHrefs });
        const ids = flushPendingIds(collectAnchorIds(node));
        if (text && !isPgLicenseText(text)) {
          pushItem({ kind: 'p', text, ids, fnHrefs });
        }
        return;
      }
    }

    if (tag === 'div' || tag === 'section' || tag === 'article' || tag === 'figcaption') {
      if (!hasBlockDescendant(node, footnoteNodeSet)) {
        const fnHrefs = [];
        const isVerse = looksLikeVerseParagraph(node);
        const text = extractInlineText(node, {
          preserveBreaks: isVerse,
          skipNodeSet: footnoteNodeSet,
          fnHrefs,
        });
        const ids = flushPendingIds(collectAnchorIds(node));
        if (text && !isPgLicenseText(text)) {
          if (isVerse) {
            const parts = text.split(/\n{2,}/).map((s) => s.trim()).filter(Boolean);
            parts.forEach((part, idx) => {
              pushItem({ kind: 'verse', text: part, ids: idx === 0 ? ids : [], fnHrefs: idx === 0 ? fnHrefs : [] });
            });
          } else {
            pushItem({ kind: 'p', text, ids, fnHrefs });
          }
        }
        return;
      }
    }

    // Handle table cells when books lay out chapters/dialogue in tables (rare, e.g. TOC tables skipped above)
    if (tag === 'table') {
      // Skip tables that are clearly TOC link grids
      const linkCount = countElements(node, (el) => tagName(el) === 'a');
      const rowCount = countElements(node, (el) => tagName(el) === 'tr');
      if (linkCount >= 5 && linkCount >= rowCount) {
        return;
      }
    }

    if (node.children) {
      for (const ch of node.children) walk(ch);
    }
  }

  if (body.children) {
    for (const ch of body.children) walk(ch);
  }

  return { items, footnoteEntries, footnoteById };
}

// ---------- Chapter Splitting ----------

function splitDocumentIntoSections(docData, fullPath, tocEntriesForFile) {
  const { items, footnoteEntries, footnoteById } = docData;

  const tocByFrag = new Map();
  let fileTocLabel = '';
  for (const te of tocEntriesForFile) {
    if (!te.fragment) {
      if (!fileTocLabel && te.label) fileTocLabel = te.label;
    } else if (!tocByFrag.has(te.fragment)) {
      tocByFrag.set(te.fragment, te.label);
    }
  }

  const hasChapterMarkers = items.some((it) => it.kind === 'chapter-marker');
  const hasMultipleTocAnchors = tocByFrag.size >= 2;
  const h12Count = items.filter((it) => it.kind === 'h' && (it.tag === 'h1' || it.tag === 'h2')).length;
  const splitOnH12 = !hasMultipleTocAnchors && !hasChapterMarkers && h12Count >= 2;
  const h3Count = items.filter((it) => it.kind === 'h' && it.tag === 'h3').length;
  const splitOnH3 = !hasMultipleTocAnchors && !hasChapterMarkers && h12Count === 0 && h3Count >= 2;

  const rawSections = [];
  let current = {
    tocTitle: fileTocLabel,
    items: [],
    hasContent: false,
    fullPath,
  };

  function startNewSection(tocTitle = '') {
    if (current.items.length > 0) {
      rawSections.push(current);
    }
    current = {
      tocTitle,
      items: [],
      hasContent: false,
      fullPath,
    };
  }

  for (const it of items) {
    const matchedTocFrag = (it.ids || []).find((id) => tocByFrag.has(id));
    const matchedTocTitle = matchedTocFrag ? tocByFrag.get(matchedTocFrag) : '';

    if (it.kind === 'chapter-marker') {
      if (current.hasContent) {
        startNewSection(matchedTocTitle);
      } else if (matchedTocTitle && !current.tocTitle) {
        current.tocTitle = matchedTocTitle;
      }
      continue;
    }

    if (it.kind === 'fn-inline') {
      current.items.push(it);
      continue;
    }

    let shouldSplit = false;
    if (matchedTocFrag && current.hasContent) {
      shouldSplit = true;
    } else if (it.kind === 'h' && current.hasContent) {
      if (splitOnH12 && (it.tag === 'h1' || it.tag === 'h2')) {
        shouldSplit = true;
      } else if (splitOnH3 && it.tag === 'h3') {
        shouldSplit = true;
      }
    }

    if (shouldSplit) {
      startNewSection(matchedTocTitle);
    } else if (matchedTocTitle && !current.tocTitle && !current.hasContent) {
      current.tocTitle = matchedTocTitle;
    }

    current.items.push(it);
    if (it.kind !== 'h') {
      current.hasContent = true;
    }
  }
  if (current.items.length > 0) {
    rawSections.push(current);
  }

  // Filter out empty / boilerplate sections
  const validSections = rawSections.filter((sec) => {
    const nonMeta = sec.items.filter((it) => it.kind !== 'fn-inline' && it.kind !== 'chapter-marker');
    if (isFrontmatterBoilerplateDoc(fullPath, nonMeta, sec.tocTitle)) return false;
    return nonMeta.some((it) => it.kind !== 'h');
  });

  // Attach footnotes to each section
  return validSections.map((sec) => {
    // Extract leading chapter headings to determine chapter title & label
    const leadingHeadings = [];
    let bodyStartIdx = 0;
    while (bodyStartIdx < sec.items.length && sec.items[bodyStartIdx].kind === 'h') {
      leadingHeadings.push(sec.items[bodyStartIdx]);
      bodyStartIdx++;
    }

    const headingTexts = leadingHeadings.map((h) => h.text);
    const bodyItems = sec.items.slice(bodyStartIdx);

    return {
      fullPath: sec.fullPath,
      tocTitle: sec.tocTitle,
      leadingHeadings: headingTexts,
      bodyItems,
      footnoteById,
      footnoteEntries,
    };
  });
}

function deriveChapterHeading(sec, fallbackIndex) {
  const headings = sec.leadingHeadings.filter(Boolean);
  let rawHeading = '';
  let explicit = null;

  if (headings.length >= 2) {
    // e.g. ["CHAPTER 42.", "The Whiteness of the Whale."]
    const firstInfo = parseExplicitChapterInfo(headings[0]);
    if (firstInfo && !firstInfo.rest) {
      explicit = {
        ...firstInfo,
        rest: headings.slice(1).join(' — ').replace(/\.$/, '').trim(),
      };
      rawHeading = `${headings[0]} ${headings.slice(1).join(' ')}`;
    } else {
      rawHeading = headings.join(' — ');
      explicit = parseExplicitChapterInfo(rawHeading) || parseExplicitChapterInfo(headings[0]);
    }
  } else if (headings.length === 1) {
    rawHeading = headings[0];
    explicit = parseExplicitChapterInfo(rawHeading);
  }

  if (!explicit && sec.tocTitle) {
    explicit = parseExplicitChapterInfo(sec.tocTitle);
  }

  let title = '';
  let label = '';
  let explicitNumber = null;

  if (explicit) {
    explicitNumber = explicit.number;
    label = explicit.label;
    title = explicit.rest || sec.tocTitle || explicit.label;
    // If tocTitle repeats "Chapter 42. The Whiteness...", strip prefix
    if (!explicit.rest && sec.tocTitle) {
      const tocInfo = parseExplicitChapterInfo(sec.tocTitle);
      if (tocInfo && tocInfo.rest) title = tocInfo.rest;
    }
  } else {
    title = (headings[0] || sec.tocTitle || `Section ${fallbackIndex}`).replace(/\.$/, '').trim();
    label = '';
  }

  // Clean trailing punctuation on title
  title = title.replace(/[\s.;:]+$/, '').trim() || `Section ${fallbackIndex}`;

  return { title, label, explicitNumber };
}

// ---------- Main Import Functions ----------

export async function importEpubBuffer(archiveDir, buffer, filename = 'book.epub') {
  if (!archiveDir || typeof archiveDir !== 'string') {
    const err = new Error('Archive directory is required.');
    err.statusCode = 400;
    throw err;
  }
  const buf = Buffer.isBuffer(buffer) ? buffer : Buffer.from(buffer || '');
  if (buf.length === 0) {
    const err = new Error('EPUB buffer is empty.');
    err.statusCode = 400;
    throw err;
  }
  if (buf.length > IMPORT_LIMITS.maxArchiveBytes) {
    const err = new Error('EPUB archive exceeds the maximum allowed size.');
    err.statusCode = 413;
    throw err;
  }
  if (!hasZipMagic(buf)) {
    const err = new Error('Invalid EPUB archive: missing ZIP signature.');
    err.statusCode = 400;
    throw err;
  }

  let zip;
  try {
    zip = new AdmZip(buf);
  } catch (e) {
    const err = new Error(`Invalid EPUB archive: ${e.message}`);
    err.statusCode = 400;
    throw err;
  }

  validateEpubZip(buf, zip);

  // 1. Read META-INF/container.xml
  const containerXml = readZipText(zip, 'META-INF/container.xml');
  if (!containerXml) {
    const err = new Error('EPUB is missing META-INF/container.xml.');
    err.statusCode = 400;
    throw err;
  }
  assertSafeXml(containerXml, 'META-INF/container.xml');

  let containerParsed;
  try {
    containerParsed = xmlParser.parse(containerXml);
  } catch (e) {
    const err = new Error(`Failed to parse container.xml: ${e.message}`);
    err.statusCode = 400;
    throw err;
  }

  const rootfiles = toArray(containerParsed?.container?.rootfiles?.rootfile);
  const opfRoot =
    rootfiles.find((r) => r?.['@_media-type'] === 'application/oebps-package+xml') ||
    rootfiles[0];
  const opfPath = opfRoot?.['@_full-path'];
  if (!opfPath) {
    const err = new Error('EPUB container.xml does not specify an OPF package path.');
    err.statusCode = 400;
    throw err;
  }
  assertSafeZipEntryPath(opfPath, 'OPF package path');

  // 2. Parse OPF XML
  const opfXml = readZipText(zip, opfPath);
  if (!opfXml) {
    const err = new Error(`EPUB OPF package not found at ${opfPath}.`);
    err.statusCode = 400;
    throw err;
  }
  assertSafeXml(opfXml, opfPath);

  let opfParsed;
  try {
    opfParsed = xmlParser.parse(opfXml);
  } catch (e) {
    const err = new Error(`Failed to parse OPF XML: ${e.message}`);
    err.statusCode = 400;
    throw err;
  }

  const pkg = opfParsed?.package || opfParsed?.['opf:package'] || Object.values(opfParsed || {})[0];
  if (!pkg) {
    const err = new Error('EPUB OPF package root element is missing.');
    err.statusCode = 400;
    throw err;
  }

  const opfBaseDir = path.posix.dirname(normalizeZipPath(opfPath));
  const opfDir = opfBaseDir === '.' ? '' : opfBaseDir;

  // Metadata
  const metaNode = pkg.metadata || pkg['opf:metadata'] || {};
  const rawTitle =
    extractXmlText(getMetadataField(metaNode, 'title')) ||
    path.basename(filename, path.extname(filename));
  const title = collapseProseWhitespace(rawTitle);
  const short = parseShortTitle(title);
  const rawCreators = extractXmlTextList(getMetadataField(metaNode, 'creator'));
  const { author, authorSort } = parseAuthor(rawCreators[0] || '');
  const { year, yearLabel } = parseOriginalPublicationYear(metaNode);
  const rawLang = extractXmlText(getMetadataField(metaNode, 'language'));
  const language = normalizeLanguage(rawLang);
  const subjects = [...new Set(extractXmlTextList(getMetadataField(metaNode, 'subject')).map(collapseProseWhitespace).filter(Boolean))];

  const workSlug = slugify(short || title || path.basename(filename, '.epub'), 'book');
  const workId = `w-${workSlug}`;

  // Manifest
  const manifestNode = pkg.manifest || pkg['opf:manifest'] || {};
  const manifest = new Map();
  const mediaTypesByPath = new Map();
  let navFullPath = null;
  let ncxFullPath = null;

  for (const item of toArray(manifestNode.item)) {
    const id = item?.['@_id'];
    const href = item?.['@_href'];
    if (!id || !href) continue;
    const mediaType = String(item?.['@_media-type'] || '').toLowerCase();
    const properties = String(item?.['@_properties'] || '').toLowerCase();
    const trimmedHref = String(href).trim();
    // EPUB 3 allows remote resources (audio, video, etc.) in the manifest; Alexandria never fetches them.
    if (/^https?:\/\//i.test(trimmedHref)) {
      continue;
    }
    const { fullPath } = resolveRelativePath(opfDir, trimmedHref);
    const entry = { id, href: trimmedHref, fullPath, mediaType, properties };
    manifest.set(id, entry);
    if (fullPath && mediaType) {
      mediaTypesByPath.set(normalizeZipPath(fullPath).toLowerCase(), mediaType);
    }

    if (properties.split(/\s+/).includes('nav')) {
      navFullPath = fullPath;
    }
    if (mediaType === 'application/x-dtbncx+xml') {
      ncxFullPath = fullPath;
    }
  }

  // Validate all archive entries for oversized/pixel-flood images and active SVGs
  // (using magic bytes, content sniffing, extensions, and declared manifest media-types).
  validateEpubImages(zip, {}, { mediaTypesByPath });

  // Spine
  const spineNode = pkg.spine || pkg['opf:spine'] || {};
  const spineTocId = spineNode?.['@_toc'];
  if (!ncxFullPath && spineTocId && manifest.has(spineTocId)) {
    ncxFullPath = manifest.get(spineTocId).fullPath;
  }

  const rawSpineRefs = toArray(spineNode.itemref);
  if (rawSpineRefs.length > IMPORT_LIMITS.maxRawSpineRefs) {
    throw httpError(
      413,
      `EPUB spine contains too many item references (${rawSpineRefs.length} > ${IMPORT_LIMITS.maxRawSpineRefs}).`
    );
  }

  const spineItems = [];
  const seenSpinePaths = new Set();
  for (const ref of rawSpineRefs) {
    const idref = ref?.['@_idref'];
    if (!idref || !manifest.has(idref)) continue;
    const m = manifest.get(idref);
    const isHtml =
      m.mediaType === 'application/xhtml+xml' ||
      m.mediaType === 'text/html' ||
      /\.(xhtml|html|htm)$/i.test(m.fullPath);
    if (!isHtml) continue;
    // Skip EPUB3 pure nav document if marked properties="nav"
    if (m.properties.split(/\s+/).includes('nav')) continue;
    // Deduplicate spine documents by normalized archive path (case-insensitive)
    // to stop spine-repetition amplification bombs across repeated idrefs or aliased manifest items.
    const normPathKey = normalizeZipPath(m.fullPath).toLowerCase();
    if (seenSpinePaths.has(normPathKey)) continue;
    seenSpinePaths.add(normPathKey);
    spineItems.push(m);
    if (spineItems.length > IMPORT_LIMITS.maxSpineItems) {
      throw httpError(
        413,
        `EPUB spine contains too many documents (>${IMPORT_LIMITS.maxSpineItems}).`
      );
    }
  }

  if (spineItems.length === 0) {
    const err = new Error('EPUB contains no readable HTML documents in its spine.');
    err.statusCode = 400;
    throw err;
  }

  // Parse TOC (prefer NCX if richer, else EPUB3 Nav)
  const ncxToc = ncxFullPath ? parseNcxToc(zip, ncxFullPath) : [];
  const navToc = navFullPath ? parseEpub3NavToc(zip, navFullPath) : [];
  const tocEntries = navToc.length >= ncxToc.length ? navToc : ncxToc;

  const tocByFile = new Map();
  for (const te of tocEntries) {
    const key = te.fullPath.toLowerCase();
    if (!tocByFile.has(key)) tocByFile.set(key, []);
    tocByFile.get(key).push(te);
  }

  // 3. Extract sections across spine documents, merging spine-chunk continuations
  const rawSections = [];
  let totalParsedHtmlBytes = 0;
  const extractionBudget = {
    blocks: 0,
    chars: 0,
    maxBlocks: IMPORT_LIMITS.maxExtractedBlocks,
    maxChars: IMPORT_LIMITS.maxExtractedChars,
  };
  for (const spineItem of spineItems) {
    const html = readZipText(zip, spineItem.fullPath);
    if (!html) continue;
    totalParsedHtmlBytes += Buffer.byteLength(html, 'utf8');
    if (totalParsedHtmlBytes > IMPORT_LIMITS.maxTotalParsedHtmlBytes) {
      throw httpError(
        413,
        'EPUB total parsed HTML size across spine documents exceeds the safe limit.'
      );
    }
    assertSafeXml(html, spineItem.fullPath);
    const fileToc = tocByFile.get(spineItem.fullPath.toLowerCase()) || [];
    const tocByFrag = new Map();
    for (const te of fileToc) {
      if (te.fragment && !tocByFrag.has(te.fragment)) {
        tocByFrag.set(te.fragment, te.label);
      }
    }
    const docData = extractDocumentItems(html, spineItem.fullPath, tocByFrag, extractionBudget);
    const sections = splitDocumentIntoSections(docData, spineItem.fullPath, fileToc);
    for (let si = 0; si < sections.length; si++) {
      const sec = sections[si];
      // If a spine file begins mid-chapter (no leading heading and no TOC label at start),
      // merge it into the preceding chapter rather than inventing a broken "Section N".
      if (
        si === 0 &&
        rawSections.length > 0 &&
        sec.leadingHeadings.length === 0 &&
        !sec.tocTitle
      ) {
        const prev = rawSections[rawSections.length - 1];
        for (const item of sec.bodyItems) prev.bodyItems.push(item);
        for (const [k, v] of sec.footnoteById.entries()) {
          if (!prev.footnoteById.has(k)) prev.footnoteById.set(k, v);
        }
        for (const fnEntry of sec.footnoteEntries) prev.footnoteEntries.push(fnEntry);
      } else {
        rawSections.push(sec);
      }
    }
  }

  if (rawSections.length === 0) {
    const err = new Error('No readable text blocks could be extracted from EPUB.');
    err.statusCode = 400;
    throw err;
  }

  // 4. Number chapters intelligently so explicit chapter numbers (like Moby-Dick Chapter 42)
  // receive matching ids (t-moby-dick-42) and filenames (042.json), while guaranteeing uniqueness.
  const headingsInfo = rawSections.map((sec, idx) => deriveChapterHeading(sec, idx + 1));

  // Count how many sections have explicit numbers and find first numbered chapter index
  const explicitIndices = [];
  for (let i = 0; i < headingsInfo.length; i++) {
    if (headingsInfo[i].explicitNumber !== null) {
      explicitIndices.push(i);
    }
  }
  const firstExplicitIdx = explicitIndices.length > 0 ? explicitIndices[0] : -1;
  const remainingAfterFirst = firstExplicitIdx >= 0 ? rawSections.length - firstExplicitIdx : 0;
  const useExplicitNumbers =
    explicitIndices.length >= 3 &&
    firstExplicitIdx >= 0 &&
    firstExplicitIdx <= Math.min(10, Math.floor(rawSections.length * 0.35)) &&
    explicitIndices.length / Math.max(1, remainingAfterFirst) >= 0.5 &&
    headingsInfo.some((h) => h.explicitNumber === 1 || h.explicitNumber === 2);
  const firstNumberedIdx = useExplicitNumbers ? firstExplicitIdx : -1;

  // Pre-reserve explicit chapter numbers from the main sequence so an unnumbered interlude
  // can never steal a number belonging to a later explicit chapter.
  const reservedNumbers = new Set();
  if (useExplicitNumbers) {
    for (let i = firstNumberedIdx; i < headingsInfo.length; i++) {
      const n = headingsInfo[i].explicitNumber;
      if (n !== null && !reservedNumbers.has(n)) {
        reservedNumbers.add(n);
      }
    }
  }

  const usedIds = new Set();
  const usedFilenames = new Set();
  const usedNumbers = new Set();
  let maxNumber = 0;
  let preCount = 0;
  let seqNum = 0;

  const builtTexts = [];
  let totalWords = 0;

  for (let i = 0; i < rawSections.length; i++) {
    const sec = rawSections[i];
    const info = headingsInfo[i];

    let textId;
    let fileStem;
    let chapN;

    if (useExplicitNumbers) {
      if (i < firstNumberedIdx && info.explicitNumber === null) {
        // Frontmatter before Chapter 1 (e.g. Etymology, Extracts)
        preCount++;
        chapN = 0;
        textId = `t-${workSlug}-pre-${preCount}`;
        fileStem = `000-pre-${preCount}`;
      } else if (info.explicitNumber !== null && !usedNumbers.has(info.explicitNumber)) {
        chapN = info.explicitNumber;
        usedNumbers.add(chapN);
        if (chapN > maxNumber) maxNumber = chapN;
        textId = `t-${workSlug}-${chapN}`;
        fileStem = String(chapN).padStart(3, '0');
      } else {
        // Postscript / duplicate explicit number (e.g. Epilogue or Purgatorio Canto 1)
        let candidate = maxNumber + 1;
        while (usedNumbers.has(candidate) || reservedNumbers.has(candidate)) candidate++;
        chapN = candidate;
        usedNumbers.add(chapN);
        if (chapN > maxNumber) maxNumber = chapN;
        textId = `t-${workSlug}-${chapN}`;
        fileStem = String(chapN).padStart(3, '0');
      }
    } else {
      seqNum++;
      chapN = seqNum;
      usedNumbers.add(chapN);
      textId = `t-${workSlug}-${chapN}`;
      fileStem = String(chapN).padStart(3, '0');
    }

    // Guarantee global uniqueness
    let suffix = 2;
    const baseTextId = textId;
    const baseStem = fileStem;
    while (usedIds.has(textId) || usedFilenames.has(`${fileStem}.json`)) {
      textId = `${baseTextId}-${suffix}`;
      fileStem = `${baseStem}-${suffix}`;
      suffix++;
    }
    usedIds.add(textId);
    usedFilenames.add(`${fileStem}.json`);

    // Build blocks & footnotes for this chapter
    const blocks = [];
    const fnRefsByEntry = new Map(); // footnoteEntry -> callingBlockId
    const sectionInlineFns = [];

    for (let bi = 0; bi < sec.bodyItems.length; bi++) {
      const item = sec.bodyItems[bi];
      if (item.kind === 'fn-inline') {
        // Associate inline footnote with the preceding block if not referenced via href
        const prevBlockId = blocks.length > 0 ? blocks[blocks.length - 1].id : `${textId}:1`;
        sectionInlineFns.push({ entry: item.fnEntry, fallbackBlockId: prevBlockId });
        continue;
      }

      // Detect plain-paragraph inline asterisk/dagger footnotes (common in older PG EPUBs like Moby-Dick):
      // previous paragraph ends with "*" or "†" and this paragraph starts with the matching marker + text.
      if (item.kind === 'p' && blocks.length > 0) {
        const prevBlock = blocks[blocks.length - 1];
        const markerMatch = prevBlock.kind === 'p' && prevBlock.text.match(/(\*|†|‡)\s*$/);
        if (markerMatch) {
          const mark = markerMatch[1];
          if (item.text.startsWith(mark) && item.text.length > mark.length + 8 && !item.text.startsWith(mark + mark)) {
            const fnBody = item.text.slice(mark.length).trim();
            if (fnBody) {
              const syntheticEntry = {
                htmlId: '',
                allIds: [],
                mark,
                paragraphs: [fnBody],
              };
              sectionInlineFns.push({ entry: syntheticEntry, fallbackBlockId: prevBlock.id });
              continue;
            }
          }
        }
      }

      const blockNum = blocks.length + 1;
      const blockId = `${textId}:${blockNum}`;
      const block = {
        id: blockId,
        n: blockNum,
        kind: item.kind,
        text: item.text,
      };

      // Check footnote hrefs in this block
      if (item.fnHrefs && item.fnHrefs.length > 0) {
        for (const ref of item.fnHrefs) {
          const fnEntry = sec.footnoteById.get(ref.frag);
          if (fnEntry && !fnRefsByEntry.has(fnEntry)) {
            fnRefsByEntry.set(fnEntry, blockId);
          }
        }
      }

      blocks.push(block);
    }

    // Build structured footnotes list (referenced via href OR inline in this section)
    const orderedFnEntries = [];
    const seenFn = new Set();
    for (const [entry, callingBlockId] of fnRefsByEntry.entries()) {
      if (!seenFn.has(entry)) {
        seenFn.add(entry);
        orderedFnEntries.push({ entry, blockId: callingBlockId });
      }
    }
    for (const { entry, fallbackBlockId } of sectionInlineFns) {
      if (!seenFn.has(entry)) {
        seenFn.add(entry);
        orderedFnEntries.push({ entry, blockId: fallbackBlockId });
      }
    }

    const footnotes = [];
    const blockById = new Map(blocks.map((b) => [b.id, b]));
    for (let fi = 0; fi < orderedFnEntries.length; fi++) {
      const { entry, blockId } = orderedFnEntries[fi];
      const fnId = `${textId}:fn${fi + 1}`;
      footnotes.push({
        id: fnId,
        mark: entry.mark || '*',
        block: blockId,
        paragraphs: entry.paragraphs,
      });
      const caller = blockById.get(blockId);
      if (caller) {
        if (!caller.fn) caller.fn = [];
        caller.fn.push(fnId);
      }
    }

    const verseBlocks = blocks.filter((b) => b.kind === 'verse').length;
    const form = blocks.length > 0 && verseBlocks / blocks.length > 0.5 ? 'verse' : 'prose';

    const chapterWords =
      blocks.reduce((sum, b) => sum + wordCount(b.text), 0) +
      footnotes.reduce((sum, f) => sum + wordCount(f.paragraphs), 0);
    totalWords += chapterWords;

    const chapLabel = info.label || (chapN > 0 ? `Chapter ${chapN}` : '');
    const textObj = {
      id: textId,
      workId,
      n: chapN,
      title: info.title,
      short: chapLabel || info.title,
      label: chapLabel,
      form,
      words: chapterWords,
      blocks,
      footnotes,
    };

    builtTexts.push({ filename: `${fileStem}.json`, data: textObj });
  }

  // 5. Build deterministic Library metadata
  const pages = Math.max(20, Math.round(totalWords / 275));
  const format = pages < 120 ? 'slim paperback' : pages > 450 ? 'hardback' : 'trade paperback';
  const kind = inferKind(title, subjects, builtTexts.map((t) => t.data));
  const { spineColor, heightMm, spineMm } = deterministicShelfStyle(workId, title, pages);
  const textIds = builtTexts.map((t) => t.data.id);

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
    kind,
    subjects,
    motifs: [],
    acquired: todayIso(),
    lastOpened: null,
    status: 'unread',
    progress: 0,
    timesRead: 0,
    note: '',
    edition: 'EPUB',
    pages,
    format,
    spineColor,
    heightMm,
    spineMm,
    rights: 'public domain',
    quotable: true,
    sourceFilename: filename,
    textIds,
  };

  // 6. Write atomically under <archive>/books/<work-id>/
  const bookDir = safeResolve(archiveDir, 'books', workId);
  const textDir = safeResolve(bookDir, 'text');
  await ensureDir(textDir);

  await atomicWriteFile(safeResolve(bookDir, 'source.epub'), buf);

  const writtenFiles = new Set();
  for (const t of builtTexts) {
    writtenFiles.add(t.filename);
    await atomicWriteJson(safeResolve(textDir, t.filename), t.data);
  }

  // Clean up any stale text JSONs from an earlier import of the same work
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

  await atomicWriteJson(safeResolve(bookDir, 'meta.json'), workMeta);

  return { work: workMeta, texts: textIds };
}

export async function importEpubFile(archiveDir, filePath) {
  const resolved = await resolveSafeImportPath(archiveDir, filePath);
  const buf = await fs.readFile(resolved);
  return importEpubBuffer(archiveDir, buf, path.basename(resolved));
}
