import fs from 'node:fs/promises';
import path from 'node:path';
import AdmZip from 'adm-zip';
import { XMLParser } from 'fast-xml-parser';
import { parseDocument } from 'htmlparser2';
import { cleanDescription, extractOpfDescriptionFromXml } from './description.mjs';
import {
  httpError,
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
  inspectAndSanitizeImage,
  extractCoverEdgeColor,
  extractDominantSpineColor,
  sanitizeAssetFilename,
  writeImportedWork,
  decodeBrokenUtf8,
  safeResolve,
  todayIso,
  wordNumberToInt,
} from './common.mjs';
import { promotePlainChaptersInEpubDocs } from './plain-chapters.mjs';
import {
  FORBIDDEN_TAGS,
  isElement,
  tagName,
  getAttr,
  getEpubType,
  findFirstTag,
  extractInlineText,
  createEmptyCssHints,
  parseCssHints,
  extractHtmlDocument,
  collectNoteCalls,
  withoutMarks,
  sameTitle,
  isPgLicenseText,
} from './html-extract.mjs';
import {
  IMPORT_LIMITS,
  hasZipMagic,
  assertSafeZipEntryPath,
  resolveSafeZipPath,
  resolveSafeImportPath,
  validateEpubZip,
  safeReadZipEntry,
  assertSafeXml,
  assertSafeDomDepth,
  validateEpubImages,
} from '../import-guard.mjs';
import { lookup } from '../dictionary/english.mjs';
import { peopleIn } from '../../ui/desk/names.js';
import { isNameless } from '../scholar/util.mjs';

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

function decodeXmlEntities(str) {
  return String(str || '')
    .replace(/&#x([0-9a-f]+);/gi, (_, hex) => {
      const cp = parseInt(hex, 16);
      return Number.isFinite(cp) && cp > 0 && cp <= 0x10ffff ? String.fromCodePoint(cp) : '';
    })
    .replace(/&#(\d+);/g, (_, dec) => {
      const cp = parseInt(dec, 10);
      return Number.isFinite(cp) && cp > 0 && cp <= 0x10ffff ? String.fromCodePoint(cp) : '';
    })
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'");
}

function toArray(v) {
  if (v === undefined || v === null) return [];
  return Array.isArray(v) ? v : [v];
}

function extractXmlText(val) {
  if (val === undefined || val === null) return '';
  if (typeof val === 'string' || typeof val === 'number') return decodeXmlEntities(String(val)).trim();
  if (Array.isArray(val)) {
    for (const item of val) {
      const t = extractXmlText(item);
      if (t) return t;
    }
    return '';
  }
  if (typeof val === 'object') {
    if (val['#text'] !== undefined) return decodeXmlEntities(String(val['#text'])).trim();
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

function decodeTextBuffer(buf) {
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
  let evenNuls = 0, oddNuls = 0;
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
  // Inspect ASCII header for explicit XML/HTML charset (e.g. ISO-8859-1 / Windows-1252)
  const headAscii = buf.subarray(0, Math.min(buf.length, 512)).toString('latin1');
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

function readZipText(zip, entryPath) {
  const entry = getZipEntry(zip, entryPath);
  if (!entry) return null;
  const buf = safeReadZipEntry(entry, IMPORT_LIMITS.maxEntryBytes);
  return decodeTextBuffer(buf);
}

function assertNotDrmEncrypted(zip, spinePaths) {
  const encXml = readZipText(zip, 'META-INF/encryption.xml');
  if (!encXml) return;
  assertSafeXml(encXml, 'META-INF/encryption.xml');
  let parsed;
  try {
    parsed = xmlParser.parse(encXml);
  } catch {
    return;
  }
  const root = parsed?.encryption || parsed?.['enc:encryption'] || Object.values(parsed || {})[0];
  if (!root || typeof root !== 'object') return;
  const encDataList = toArray(root.EncryptedData || root['enc:EncryptedData']);
  const spineSet = new Set(spinePaths.map((p) => p.toLowerCase()));
  for (const ed of encDataList) {
    if (!ed || typeof ed !== 'object') continue;
    const method = String(
      ed.EncryptionMethod?.['@_Algorithm'] || ed['enc:EncryptionMethod']?.['@_Algorithm'] || ''
    ).toLowerCase();
    // Standard EPUB font obfuscation is not DRM on reading text
    if (method.includes('idpf.org/2008/embedding') || method.includes('adobe.com/pdf/enc#rc')) {
      continue;
    }
    const uri = String(
      ed.CipherData?.CipherReference?.['@_URI'] || ed['enc:CipherData']?.['enc:CipherReference']?.['@_URI'] || ''
    ).trim();
    const normUri = normalizeZipPath(uri).toLowerCase();
    if (!normUri || spineSet.has(normUri) || /\.(?:xhtml|html|htm|opf)$/i.test(normUri)) {
      throw httpError(400, 'This EPUB is DRM-protected and cannot be read.');
    }
  }
}

function readZipBuffer(zip, entryPath, maxBytes = IMPORT_LIMITS.maxImageBytes) {
  const entry = getZipEntry(zip, entryPath);
  if (!entry) return null;
  return safeReadZipEntry(entry, maxBytes);
}

function resolveRelativePath(baseDir, href, opts) {
  return resolveSafeZipPath(baseDir, href, opts);
}

// A picture whose address leads out of the book (up past it, or a file: address) is left out: it is never read,
// and the book is not refused for it. One addressed from a root ("/OEBPS/a.png") is looked for from the book's own.
function picturePath(baseDir, src) {
  try {
    const from = String(src);
    return (from.startsWith('/') ? resolveRelativePath('', from.replace(/^\/+/, '')) : resolveRelativePath(baseDir, from)).fullPath;
  } catch {
    return null;
  }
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

// ---------- OPF Metadata Helpers (EPUB 2 & 3) ----------

function parseRefinesMap(metaNode) {
  const map = new Map(); // id -> Map(property -> value)
  const metaNodes = toArray(metaNode?.meta).concat(toArray(metaNode?.['opf:meta']));
  for (const m of metaNodes) {
    if (!m || typeof m !== 'object') continue;
    const refines = String(m['@_refines'] || '').replace(/^#/, '').trim();
    const prop = String(m['@_property'] || '').trim().toLowerCase();
    const val = extractXmlText(m);
    if (refines && prop && val) {
      if (!map.has(refines)) map.set(refines, new Map());
      map.get(refines).set(prop, val);
    }
  }
  return map;
}

function parseOpfTitles(metaNode, refinesMap, filename) {
  const titleNodes = toArray(getMetadataField(metaNode, 'title'));
  let mainTitle = '';
  let subtitle = '';
  for (const node of titleNodes) {
    const txt = collapseProseWhitespace(extractXmlText(node));
    if (!txt) continue;
    const id = typeof node === 'object' ? String(node['@_id'] || '').trim() : '';
    const ref = id ? refinesMap.get(id) : null;
    const tType = ref ? (ref.get('title-type') || '').toLowerCase() : '';
    if (tType === 'subtitle' && !subtitle) {
      subtitle = txt;
    } else if (tType === 'main' && !mainTitle) {
      mainTitle = txt;
    } else if (!mainTitle) {
      mainTitle = txt;
    }
  }
  if (!mainTitle) {
    mainTitle = collapseProseWhitespace(path.basename(filename || 'book.epub', path.extname(filename || '.epub')));
  }
  return { title: mainTitle || 'Untitled', subtitle };
}

// Several people in one line: "A; B", and "Last, First & Last, First". A firm keeps its "&".
const peopleInLine = (line) => line.split(/\s*;\s*/).filter(Boolean).flatMap((name) => {
  const each = name.split(/\s+(?:&|and)\s+/i);
  return each.length > 1 && each.every((x) => /^[^,]+,[^,]+$/.test(x)) ? each : [name];
});

function parseOpfCreators(metaNode, refinesMap) {
  const read = (field) => toArray(getMetadataField(metaNode, field)).map((node) => {
    const name = collapseProseWhitespace(extractXmlText(node));
    const attr = (key) => (typeof node === 'object' ? String(node?.[`@_opf:${key}`] || node?.[`@_${key}`] || '') : '');
    const ref = refinesMap.get(typeof node === 'object' ? String(node?.['@_id'] || '').trim() : '');
    return { name, role: (ref?.get('role') || attr('role')).toLowerCase(), fileAs: ref?.get('file-as') || attr('file-as') };
  }).filter((x) => x.name);
  const creators = read('creator');
  const translates = (x) => x.role === 'trl' || x.role === 'translator';
  const made = creators.filter((x) => !translates(x));

  // Whoever wrote it. Where nobody is called its author: the first who did not only draw, edit or print it, or the first named.
  let authors = made.filter((x) => !x.role || x.role === 'aut' || x.role === 'author');
  if (!authors.length) authors = made.filter((x) => !/^(ill|edt|pbl|mrk|trc|bkp|prt)$/.test(x.role)).slice(0, 1);
  if (!authors.length) authors = creators.slice(0, 1);

  // Each person once, though a file names some of them twice, and as "Last, First" the second time.
  const line = (list) => {
    const said = new Map();
    for (const x of list) {
      const names = peopleInLine(x.name);
      for (const name of names) {
        const one = parseAuthor(name, names.length === 1 ? x.fileAs : '');
        const key = one.author.normalize('NFKD').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
        if (!said.has(key)) said.set(key, one);
      }
    }
    const known = [...said.values()].filter((x) => !isNameless(x.author));
    return known.length ? known : [...said.values()];
  };
  // "Homer, Robert Fagles" would be one person, family name first: where a comma does not tell them apart, a semicolon does.
  const together = (people) => {
    const names = people.map((x) => x.author), line = names.join(', ');
    return peopleIn(line).length === names.length ? line : names.join('; ');
  };
  const people = line(authors);
  const translators = line([...creators, ...read('contributor')].filter(translates));
  return {
    author: together(people) || 'Unknown',
    authorSort: people[0]?.authorSort || 'Unknown',
    translator: together(translators) || null,
  };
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

// ---------- Cover Extraction ----------

// Project Gutenberg makes a cover of blocks and triangles for a book that has none, and calls it by the book's number.
// The book has none then here too, and the shelf binds it like any other.
const MADE_FOR_WANT_OF_ONE = /(?:^|[/_])\d+-cover\.png$/i;

function extractCoverImage(zip, metaNode, manifest, guideRefs, landmarks) {
  const fromGutenberg = /\bgutenberg\.org\b/i.test(JSON.stringify([metaNode?.['dc:identifier'], metaNode?.['dc:source']]));
  const made = (href) => fromGutenberg && MADE_FOR_WANT_OF_ONE.test(href);
  const tryManifestItem = (item) => {
    if (!item || made(item.fullPath)) return null;
    const buf = readZipBuffer(zip, item.fullPath);
    if (!buf) return null;
    return inspectAndSanitizeImage(buf, item.mediaType, item.fullPath);
  };

  // 1. EPUB 3 properties="cover-image"
  for (const item of manifest.values()) {
    if (item.properties.split(/\s+/).includes('cover-image')) {
      const img = tryManifestItem(item);
      if (img) return img;
    }
  }

  // 2. EPUB 2 <meta name="cover" content="id-or-href">
  const metaNodes = toArray(metaNode?.meta).concat(toArray(metaNode?.['opf:meta']));
  for (const m of metaNodes) {
    if (!m || typeof m !== 'object') continue;
    const name = String(m['@_name'] || '').toLowerCase();
    if (name === 'cover') {
      const content = String(m['@_content'] || '').trim();
      if (content) {
        if (manifest.has(content)) {
          const img = tryManifestItem(manifest.get(content));
          if (img) return img;
        }
        // Some EPUBs put an href or filename in content
        for (const item of manifest.values()) {
          if (
            item.mediaType.startsWith('image/') &&
            (item.href.toLowerCase().endsWith(content.toLowerCase()) || item.id.toLowerCase() === content.toLowerCase())
          ) {
            const img = tryManifestItem(item);
            if (img) return img;
          }
        }
      }
    }
  }

  // 3. Guide / landmark cover HTML -> extract its first <img> or <svg><image>
  const coverHtmlPaths = [];
  for (const g of guideRefs) {
    if (g.type === 'cover') coverHtmlPaths.push(g.fullPath);
  }
  for (const l of landmarks) {
    if (l.types.includes('cover')) coverHtmlPaths.push(l.fullPath);
  }
  for (const cp of coverHtmlPaths) {
    const html = readZipText(zip, cp);
    if (!html) continue;
    assertSafeXml(html, cp);
    const doc = parseDocument(html, { recognizeSelfClosing: true, decodeEntities: true });
    assertSafeDomDepth(doc, IMPORT_LIMITS.maxDomDepth, cp);
    const imgEl = findFirstTag(doc, 'img') || findFirstTag(doc, 'image');
    if (imgEl) {
      const rawSrc = getAttr(imgEl, 'src') || getAttr(imgEl, 'xlink:href') || getAttr(imgEl, 'href');
      if (rawSrc && !isIgnoredExternalUri(rawSrc)) {
        const baseDir = path.posix.dirname(cp);
        const fullPath = picturePath(baseDir === '.' ? '' : baseDir, rawSrc);
        const buf = fullPath && !made(fullPath) && readZipBuffer(zip, fullPath);
        if (buf) {
          const img = inspectAndSanitizeImage(buf, '', fullPath);
          if (img) return img;
        }
      }
    }
  }

  // 4. Manifest image whose id or filename explicitly says "cover"
  for (const item of manifest.values()) {
    if (
      item.mediaType.startsWith('image/') &&
      /(?:^|[/_-])cover(?:\.[a-z0-9]+|$)/i.test(item.fullPath) ||
      (item.mediaType.startsWith('image/') && /^cover/i.test(item.id))
    ) {
      const img = tryManifestItem(item);
      if (img) return img;
    }
  }

  return null;
}

// ---------- TOC & Landmarks Parsing (NCX + EPUB 3 Nav) ----------

function parseNcxToc(zip, ncxPath) {
  const xml = readZipText(zip, ncxPath);
  if (!xml) return { flat: [], tree: [] };
  assertSafeXml(xml, ncxPath);
  const baseDir = path.posix.dirname(ncxPath);
  const dir = baseDir === '.' ? '' : baseDir;
  let parsed;
  try {
    parsed = xmlParser.parse(xml);
  } catch {
    return { flat: [], tree: [] };
  }
  const navMap = parsed?.ncx?.navMap;
  if (!navMap) return { flat: [], tree: [] };
  const flat = [];

  function walkNavPoint(np, depth, ancestors) {
    if (!np || typeof np !== 'object' || depth > 64) return null;
    const label = collapseProseWhitespace(extractXmlText(np.navLabel?.text));
    const src = np.content?.['@_src'];
    let node = null;
    if (src && !isIgnoredExternalUri(src)) {
      const { fullPath, fragment } = resolveRelativePath(dir, src);
      node = { label, fullPath, fragment, depth, ancestors: [...ancestors], children: [] };
      flat.push(node);
    }
    const nextAncestors = label ? [...ancestors, label] : ancestors;
    for (const child of toArray(np.navPoint)) {
      const childNode = walkNavPoint(child, depth + 1, nextAncestors);
      if (childNode) {
        if (node) node.children.push(childNode);
        else flat.push(childNode);
      }
    }
    return node;
  }

  const tree = [];
  for (const np of toArray(navMap.navPoint)) {
    const n = walkNavPoint(np, 0, []);
    if (n) tree.push(n);
  }
  return { flat, tree };
}

function parseEpub3Nav(zip, navPath) {
  const html = readZipText(zip, navPath);
  if (!html) return { toc: { flat: [], tree: [] }, landmarks: [] };
  assertSafeXml(html, navPath);
  const baseDir = path.posix.dirname(navPath);
  const dir = baseDir === '.' ? '' : baseDir;
  const doc = parseDocument(html, { recognizeSelfClosing: true, decodeEntities: true });
  assertSafeDomDepth(doc, IMPORT_LIMITS.maxDomDepth, navPath);

  let tocNav = null;
  let landmarksNav = null;
  function findNavs(n) {
    if (!n) return;
    if (isElement(n) && tagName(n) === 'nav') {
      const types = getEpubType(n);
      const role = getAttr(n, 'role').toLowerCase();
      if (!tocNav && (types.includes('toc') || role === 'doc-toc')) tocNav = n;
      if (!landmarksNav && (types.includes('landmarks') || role === 'doc-landmarks')) landmarksNav = n;
    }
    if (n.children) for (const ch of n.children) findNavs(ch);
  }
  findNavs(doc);
  if (!tocNav) tocNav = findFirstTag(doc, 'nav');

  // Parse nested TOC tree
  const flat = [];
  function parseList(olNode, depth, ancestors) {
    const nodes = [];
    if (!olNode || !olNode.children || depth > 64) return nodes;
    for (const li of olNode.children) {
      if (!isElement(li) || tagName(li) !== 'li') continue;
      let linkEl = null;
      let spanLabel = '';
      const subLists = [];
      for (const ch of li.children || []) {
        if (!isElement(ch)) continue;
        const ct = tagName(ch);
        if (ct === 'a' && !linkEl) linkEl = ch;
        else if ((ct === 'span' || ct === 'p' || ct === 'div') && !linkEl && !spanLabel) {
          const innerA = findFirstTag(ch, 'a');
          if (innerA) linkEl = innerA;
          else spanLabel = extractInlineText(ch);
        } else if (ct === 'ol' || ct === 'ul') {
          subLists.push(ch);
        }
      }
      const label = linkEl ? extractInlineText(linkEl) : spanLabel;
      const href = linkEl ? getAttr(linkEl, 'href').trim() : '';
      let node = null;
      if (href && !isIgnoredExternalUri(href)) {
        const { fullPath, fragment } = resolveRelativePath(dir, href);
        node = { label, fullPath, fragment, depth, ancestors: [...ancestors], children: [] };
        flat.push(node);
      } else if (label) {
        node = { label, fullPath: '', fragment: '', depth, ancestors: [...ancestors], children: [] };
      }
      const nextAncestors = label ? [...ancestors, label] : ancestors;
      for (const sl of subLists) {
        const kids = parseList(sl, depth + 1, nextAncestors);
        if (node) node.children.push(...kids);
        else nodes.push(...kids);
      }
      if (node) nodes.push(node);
    }
    return nodes;
  }

  let tree = [];
  if (tocNav) {
    const rootList = findFirstTag(tocNav, 'ol') || findFirstTag(tocNav, 'ul');
    if (rootList) {
      tree = parseList(rootList, 0, []);
    }
  }

  // Parse Landmarks
  const landmarks = [];
  if (landmarksNav) {
    function walkLandmarks(n) {
      if (!n) return;
      if (isElement(n) && tagName(n) === 'a') {
        const href = getAttr(n, 'href').trim();
        const types = getEpubType(n);
        const label = extractInlineText(n);
        if (href && types.length && !isIgnoredExternalUri(href)) {
          const { fullPath, fragment } = resolveRelativePath(dir, href);
          landmarks.push({ types, label, fullPath, fragment });
        }
        return;
      }
      if (n.children) for (const ch of n.children) walkLandmarks(ch);
    }
    walkLandmarks(landmarksNav);
  }

  return { toc: { flat, tree }, landmarks };
}

function parseOpfGuide(pkg, opfDir) {
  const guideNode = pkg.guide || pkg['opf:guide'];
  if (!guideNode) return [];
  const refs = [];
  for (const r of toArray(guideNode.reference ?? guideNode['opf:reference'])) {
    const type = String(r?.['@_type'] || '').trim().toLowerCase();
    const title = collapseProseWhitespace(r?.['@_title'] || '');
    const href = String(r?.['@_href'] || '').trim();
    if (!type || !href || isIgnoredExternalUri(href)) continue;
    const { fullPath, fragment } = resolveRelativePath(opfDir, href);
    refs.push({ type, title, fullPath, fragment });
  }
  return refs;
}

// ---------- Chapter Numbering & Front/Backmatter Classification ----------

const STRICT_ROMAN_RE = /^M*(?:CM|CD|D?C{0,4})(?:XC|XL|L?X{0,4})(?:IX|IV|V?I{0,4})$/;

function romanToInt(roman) {
  if (!roman || typeof roman !== 'string') return null;
  const trimmed = roman.trim();
  if (!trimmed) return null;
  // Reject mixed-case English words whose letters happen to be Roman numerals ("Civil", "Mix", "Mild", "Dim").
  if (trimmed !== trimmed.toUpperCase() && trimmed !== trimmed.toLowerCase()) return null;
  const s = trimmed.toUpperCase();
  if (!STRICT_ROMAN_RE.test(s)) return null;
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

const EXPLICIT_UNIT_MAP = {
  chap: 'Chapter', chapter: 'Chapter', chapitre: 'Chapitre', kapitel: 'Kapitel',
  'capítulo': 'Capítulo', capitulo: 'Capítulo', capitolo: 'Capitolo',
  canto: 'Canto', chant: 'Chant', gesang: 'Gesang',
  book: 'Book', livre: 'Livre', buch: 'Buch', libro: 'Libro',
  letter: 'Letter', lettre: 'Lettre', brief: 'Brief', carta: 'Carta', lettera: 'Lettera',
  part: 'Part', partie: 'Partie', teil: 'Teil', parte: 'Parte',
  section: 'Section', stave: 'Stave', fytte: 'Fytte', discourse: 'Discourse', act: 'Act',
};

function parseExplicitChapterInfo(headingText, inWords = false) {   // inWords: "CHAPTER ONE" counts too
  const s = collapseProseWhitespace(headingText || '').replace(/\s*\[\d+\]\s*$/, '').trim();
  if (!s) return null;

  let m = s.match(
    /^(chapter|chap\.?|chapitre|kapitel|cap[ií]tulo|capitolo|canto|chant|gesang|book|livre|buch|libro|letter|lettre|brief|carta|lettera|part|partie|teil|parte|section|stave|fytte|discourse|act)\s+(\d+|[IVXLCDM]+)\b[\s.:—–-]*(.*)$/i
  );
  if (!m && inWords) m = s.match(/^(lecture|sermon)\s+(\d+|[IVXLCDM]+)\b[\s.:—–-]*(.*)$/i);
  if (m) {
    const unitRaw = m[1].toLowerCase().replace(/\.$/, '');
    const unit = EXPLICIT_UNIT_MAP[unitRaw] || (unitRaw[0].toUpperCase() + unitRaw.slice(1));
    const numStr = m[2];
    const num = /^\d+$/.test(numStr) ? parseInt(numStr, 10) : romanToInt(numStr);
    const rest = m[3].replace(/^[\s.:—–-]+/, '').replace(/\.$/, '').trim();
    if (num !== null) {
      return { unit, number: num, label: `${unit} ${num}`, rest };
    }
  }

  // "CHAPTER ONE", "Book the Second: The Golden Thread": its number stays the word it is.
  m = inWords && s.match(/^(chapter|canto|book|letter|part|stave|fytte|discourse|act)\s+(the\s+)?(\p{L}+(?:[\s-]\p{L}+)?)\s*(?:$|[.:—–-]+\s*(.*)$)/iu);
  const counted = m && wordNumberToInt(m[3]);
  if (counted) {
    const unit = m[1][0].toUpperCase() + m[1].slice(1).toLowerCase(), word = m[3][0].toUpperCase() + m[3].slice(1).toLowerCase();
    return { unit, number: counted, inWords: true, label: `${unit} ${m[2] ? 'the ' : ''}${word}`, rest: (m[4] || '').replace(/\.$/, '').trim() };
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

function cleanHeadingTitle(raw) {
  return collapseProseWhitespace(raw || '')
    .replace(/\s*\[\d+\]\s*$/, '')
    .replace(/[\s.;:]+$/, '')
    .trim();
}

const CONTENTS_RE = /^(?:contents|table of contents|list of illustrations|list of figures|illustrations|index of illustrations)$/i;
const isContentsHeading = (it) => it.kind === 'h' && CONTENTS_RE.test(cleanHeadingTitle(it.text));
// Words to read, not a list that leads to them.
const readable = (it) => !/^(?:h|image|break|fn-inline|chapter-marker|list)$/.test(it.kind) && !it.isLinkOnly;
const wordsIn = (items) => items.filter(readable).reduce((n, it) => n + countTextWords(it.text), 0);
const SOME_WORDS = 20, SUMMARY_WORDS = 150;
const EDITIONS_RE = /^there are several editions of this ebook in the project gutenberg collection/i; // the site's own notice, before the book or behind it

// Where a list of what is in the book stands: under its name, or where one was left out that was marked as a list.
const isContents = (it) => it.kind === 'list' || isContentsHeading(it);
const QUIET = /^(?:break|image|fn-inline|chapter-marker)$/;
/** Whether the heading at i leads back, to something that stood before it: "Preface", with the way back to the contents on it. */
function leadsBack(items) {
  const first = new Map(); items.forEach((it, i) => { for (const id of [...(it.ids || []), ...(it.had || [])]) if (!first.has(id)) first.set(id, i); });
  return (i) => !!items[i].to && first.get(items[i].to) <= i;
}
/** Where the list ends that begins at `from`: there, when what follows is not one. It may be of headings, or in parts that have a name each, and it may say what is in a chapter, below its name or beside it. */
function listEnd(items, from) {
  if (items[from].kind === 'list') return from + 1;
  const back = leadsBack(items), entry = (i) => !!items[i]?.isLinkOnly && !(items[i].kind === 'h' && back(i)), told = (i) => !!items[i]?.beginsWithLink, after = (i) => { do i++; while (i < items.length && QUIET.test(items[i].kind)); return i; };
  let end = from, links = 0, last = '', entries = 0, summaries = 0, longest = 0;
  for (let i = after(from); i < items.length; i = after(i)) {
    const it = items[i], next = after(i), words = countTextWords(it.text || ''), goesOn = entry(next) && !back(next), was = last; last = '';
    if (it.kind === 'list') links += 2;
    else if (entry(i)) { links += it.links || 1; entries++; last = 'entry'; }
    else if (told(i) && (was === 'told' || told(next) || goesOn)) { links++; last = 'told'; }
    else if (it.kind === 'h') { if (!it.isLinkOnly && !isContentsHeading(it) && (entry(next) || (told(next) && told(after(next))))) continue; break; }
    else if (was !== 'entry' || words > SUMMARY_WORDS) break;
    else if (goesOn) { summaries++; longest = Math.max(longest, words); }
    else if (summaries < 2 || summaries < entries - 1 || words > longest * 1.5 || (next < items.length && items[next].kind !== 'h')) break;   // the last chapter has its summary too, where every other has one
    end = i + 1;
  }
  return links > 1 ? end : from;
}
const isList = (items, from) => listEnd(items, from) > from;

const DEDICATION_LABEL_RE = /^(?:dedication|epigraph|in memoriam)$/i;
const DEDICATION_TEXT_RE = /^(?:to\s+(?:my|our)\s+\p{L}|dedicated\s+to\b|in\s+(?:loving\s+|affectionate\s+)?memory\s+of\b)/iu;
const IMPLICIT_HEADING_DEDICATION_RE = /^(?:to\s+(?:my|our)\s+(?:dear|beloved|dearest|loving|late|friend|friends|wife|husband|mother|father|sister|brother|children|son|daughter|parents|family|readers?)\b|dedicated\s+to\b|in\s+(?:loving\s+|affectionate\s+)?memory\s+of\b)/i;
const TITLE_SUBTITLE_OR_BYLINE_RE = /^(?:by\s+\p{L}|a\s+(?:novel|romance|story|tale|memoir|biography|history|play|poem|comedy|tragedy)\b)/iu;

function isShortDedicationPiece(piece) {
  const words = wordsIn(piece);
  if (words < 3 || words >= SOME_WORDS) return false;
  const bodyBlocks = piece.filter(readable);
  if (bodyBlocks.length === 0 || bodyBlocks.length > 4) return false;
  const sample = bodyBlocks.map((b) => b.text || '').join(' ');
  if (LEGAL_OR_CREDIT_SAMPLE_RE.test(sample) || EDITIONS_RE.test(sample.trim())) return false;
  const hasDedHeading = piece.some((it) => it.kind === 'h' && DEDICATION_LABEL_RE.test(cleanHeadingTitle(it.text)));
  return hasDedHeading || DEDICATION_TEXT_RE.test((bodyBlocks[0].text || '').trim());
}

function promoteHeadingOnlyDedication(items, fullPath, tocLabel, metaFlags) {
  const nonMeta = items.filter((it) => !/^(?:fn-inline|chapter-marker|list)$/.test(it.kind));
  const contentBlocks = nonMeta.filter((it) => it.kind !== 'h' && it.kind !== 'break');
  if (contentBlocks.length > 0) return null;
  const headings = nonMeta.filter((it) => it.kind === 'h' && cleanHeadingTitle(it.text));
  if (headings.length === 0) return null;
  const pathLower = String(fullPath || '').toLowerCase();
  const labelLower = cleanHeadingTitle(tocLabel || '').toLowerCase();
  if (metaFlags?.isCover || metaFlags?.isToc || metaFlags?.isBackBoilerplate) return null;
  if (/(?:^|\/)(?:cover|wrap|title-?cover|coverpage|titlepage|title-?page|halftitle|nav|toc)\b/.test(pathLower)) return null;
  if (headings.some((h) => CONTENTS_RE.test(cleanHeadingTitle(h.text)) || EXACT_BACKMATTER_HEADING_RE.test(cleanHeadingTitle(h.text)) || parseExplicitChapterInfo(h.text))) {
    return null;
  }
  const hasExplicitDed =
    Boolean(metaFlags?.isDedication) ||
    /(?:^|\/)dedication\b/.test(pathLower) ||
    DEDICATION_LABEL_RE.test(labelLower) ||
    (headings.length >= 2 && headings.some((h) => DEDICATION_LABEL_RE.test(cleanHeadingTitle(h.text))));
  const looksLikeTitlePair = headings.some((h) => TITLE_SUBTITLE_OR_BYLINE_RE.test(cleanHeadingTitle(h.text)));
  const hasFormulaDed =
    !looksLikeTitlePair &&
    headings.length === 1 &&
    countTextWords(headings[0].text) >= 6 &&
    IMPLICIT_HEADING_DEDICATION_RE.test(cleanHeadingTitle(headings[0].text));
  if (!hasExplicitDed && !hasFormulaDed) return null;

  let keptLabelHeading = false;
  let promoted = 0;
  const nextItems = items
    .filter((it) => it.kind !== 'list')
    .map((it) => {
      if (it.kind !== 'h') return it;
      if (!keptLabelHeading && DEDICATION_LABEL_RE.test(cleanHeadingTitle(it.text)) && headings.length >= 2) {
        keptLabelHeading = true;
        return it;
      }
      promoted++;
      return { ...it, kind: 'p' };
    });
  if (promoted === 0) return null;
  return { items: nextItems, defaultTitle: keptLabelHeading ? '' : 'Dedication' };
}

// A small book, or a careless one, has its title page, its contents and its preface in one piece, and only the contents
// are left out. What stands before them is kept when there is something to read, and so is what comes after them: the words
// at once after the list, and what begins with the heading that stands right above words to read. These are pieces of their
// own: a transcriber's note before the contents is no part of the preface after them.
function besideContents(items) {
  const from = items.findIndex(isContents), before = from > 0 ? items.slice(0, from) : [], end = from < 0 ? 0 : listEnd(items, from), next = items.findIndex((it, i) => i > Math.max(from, 0) && i >= end && isContents(it) && isList(items, i));
  const mine = next < 0 ? items : items.slice(0, next), rest = next < 0 ? [] : besideContents(items.slice(next)), back = leadsBack(mine);   // a list of the pictures after the preface
  const listed = mine.filter((it) => it.kind === 'h' && it.isLinkOnly).length > 2;   // the contents are headings themselves
  const said = new Set(); let at = -1;
  for (let i = from + 1; i < mine.length && at < 0; i++) {
    if (mine[i].kind !== 'h' || isContentsHeading(mine[i])) continue;
    const name = cleanHeadingTitle(mine[i].text).toLowerCase(), again = said.has(name); said.add(name);
    if (i < end || (listed && mine[i].isLinkOnly && !again && !back(i))) continue;   // the second of that name is the chapter, and so is one that leads back to the list
    const below = mine.slice(i + 1).filter((it) => !/^(?:break|fn-inline|image|list)$/.test(it.kind));
    if (below.length && readable(below[0]) && below.filter((it) => it.isLinkOnly).length * 3 < below.length && (wordsIn(below) >= SOME_WORDS || isShortDedicationPiece([mine[i], ...below]))) at = i;
  }
  // "CHAPTER I" over its name belongs to it.
  while (at > end && mine[at - 1].kind === 'h' && !isContentsHeading(mine[at - 1]) && (mine[at - 1].level < mine[at].level || (parseExplicitChapterInfo(mine[at - 1].text) && !parseExplicitChapterInfo(mine[at - 1].text).rest))) at--;
  const nameless = from >= 0 && end > from ? mine.slice(end, at < 0 ? mine.length : at) : [], listGoesOn = nameless.some((it) => it.kind === 'h' && it.isLinkOnly);
  const keepBefore = wordsIn(before) >= SOME_WORDS || isShortDedicationPiece(before);
  const keepNameless = !listGoesOn && (wordsIn(nameless) >= SOME_WORDS || isShortDedicationPiece(nameless));
  return [...(keepBefore ? [before] : []), ...(keepNameless ? [nameless] : []), ...(at >= 0 ? [mine.slice(at)] : []), ...rest];
}
/** What there is to read before a list that only leads into the book and has no name over it: the introduction to a part, over the names of its chapters. */
function beforeLinks(items) {
  const at = items.findIndex((it) => it.isLinkOnly), piece = items.slice(0, Math.max(0, at));
  return items.some(isContents) || wordsIn(piece) < SOME_WORDS || LEGAL_OR_CREDIT_SAMPLE_RE.test(piece.map((it) => it.text || '').join(' ')) ? [] : [piece];
}
const NOTE_RE = /^\[?\s*(?:original\s+)?transcriber[’']?s?\s+notes?\b/i;
/** What the transcriber says: it goes behind the book, and nothing else goes with it. */
const isNote = (items) => NOTE_RE.test((items.find((it) => it.text && !QUIET.test(it.kind))?.text || '').trim());
/** Where the book begins behind such a note that has no heading after it: at the line across the page, when a book's words follow there. */
function bookBehindNote(items, before) {   // before: how many words of the book stand in front of it
  if (!isNote(items)) return -1;
  for (let i = items.findIndex((it) => it.kind === 'break'); i > 0; i = items.findIndex((it, k) => k > i && it.kind === 'break')) {
    const note = wordsIn(items.slice(0, i)), rest = wordsIn(items.slice(i));
    const drawn = items.slice(i).find((it) => it.kind !== 'break')?.kind === 'image';   // a list of what was mended has no picture over it
    if (note >= 5) return (rest >= 2000 && rest > note * 5) || (before < 500 && drawn && rest >= 200 && rest > note * 2) ? i : -1;
  }
  return -1;
}
/** The contents of a book in the middle of its words are not words of it either: what stands before them and after them. */
function withoutLists(items) {
  const at = items.findIndex((it, i) => isContentsHeading(it) && isList(items, i)); if (at < 0) return [items];
  const before = items.slice(0, at), [first, ...more] = withoutLists(items.slice(listEnd(items, at))), next = first.find((it) => it.kind !== 'break');
  return !at || (next?.kind !== 'h' && !isNote(before)) ? [[...before, ...first], ...more] : [before, first, ...more];   // only a heading begins something new
}

/** Whether this is nothing but the contents, a cover or the like. `before`: as it was asked before 23 December 2026, when a
    preface beside the contents went with them. What a book lacks since then is known by that (left-out.mjs). */
function isPureSkipSection(fullPath, items, tocLabel, metaFlags, before = false) {
  const pathLower = fullPath.toLowerCase();
  const labelLower = cleanHeadingTitle(tocLabel || '').toLowerCase();
  const contentBlocks = items.filter((it) => it.kind !== 'h' && it.kind !== 'chapter-marker' && it.kind !== 'fn-inline' && it.kind !== 'break');
  if (contentBlocks.length === 0) return true;

  const totalWords = contentBlocks.reduce((s, b) => s + countTextWords(b.text), 0);
  const hasRealNonImage = contentBlocks.some((b) => b.kind !== 'image');

  // Skip pure cover / spine wrappers (cover image is already extracted into meta.cover)
  if (metaFlags.isCover && totalWords < 15) return true;
  if (/(?:^|\/)(?:cover|wrap|title-?cover|coverpage)\b/.test(pathLower) && totalWords < 15) return true;
  if (/^cover$/i.test(labelLower) && totalWords < 15 && !hasRealNonImage) return true;

  // Skip pure cover/spine image-only pages (e.g. Don Quixote cover + spine.jpg (152K))
  if (!hasRealNonImage && contentBlocks.every((b) => /\b(?:cover|spine|bookcover|frontispiece|titlepage)\b/i.test(`${b.src || ''} ${b.alt || ''} ${b.caption || ''}`))) {
    return true;
  }

  // Skip pure Table of Contents or List of Illustrations pages. That a file has the contents in it says nothing about the
  // rest of it.
  const headingItems = items.filter((it) => it.kind === 'h');
  if (metaFlags.isToc && totalWords < 1500 && (before || CONTENTS_RE.test(labelLower) || headingItems.some(isContentsHeading) || wordsIn(items) < SOME_WORDS)) return true;
  const firstHeading = cleanHeadingTitle(headingItems[0]?.text || labelLower || '').toLowerCase();
  if (CONTENTS_RE.test(firstHeading)) {
    if (contentBlocks.every((b) => countTextWords(b.text) < 25)) return true;
  }
  if (/(?:^|\/)(?:nav|toc)\b/.test(pathLower) && totalWords < 120) return true;

  // Detect unheaded internal-link TOC sections (e.g. Huckleberry Finn opening list of CHAPTER I..XLIII links)
  const linkOnlyCount = contentBlocks.filter((b) => b.isLinkOnly && !(before && b.sinceContents)).length;
  if (linkOnlyCount >= 4 && linkOnlyCount / contentBlocks.length >= 0.65 && totalWords / contentBlocks.length < 18) {
    return true;
  }

  return false;
}

const EXACT_BACKMATTER_HEADING_RE = /^(?:colophon|uncopyright|copyright\s+notice|copyright\s+page|title\s+page|half\s+title|about\s+the\s+publisher|about\s+this\s+edition|publication\s+details|transcriber[’']?s?\s+notes?|original\s+transcriber[’']?s?\s+notes?|ebook\s+editor[’']?s?\s+notes?|editor[’']?s?\s+note\s+on\s+the\s+ebook|project\s+gutenberg\s+license|list\s+of\s+illustrations)$/i;
const AMBIGUOUS_BACKMATTER_HEADING_RE = /^(?:copyright|licence|license|imprint|credits|illustrations)$/i;
const UNAMBIGUOUS_BACK_FILE_RE = /(?:^|\/)(?:colophon|uncopyright|copyright-?page|transcriber|pg-?header|pg-?footer|halftitle|titlepage|title-?page|about-?the-?publisher|also-?by)\b/;
const AMBIGUOUS_BACK_FILE_RE = /(?:^|\/)(?:imprint|copyright|license|licence|credits)\b/;
const LEGAL_OR_CREDIT_SAMPLE_RE = /©|\(c\)|copyright\s+(?:©|\(c\)|\d{4}|by\b)|all\s+rights\s+reserved|no\s+part\s+of\s+this\s+(?:book|publication|work)\s+may\s+be\s+reproduced|without\s+(?:prior\s+)?written\s+permission|photograph\s+courtesy\s+of|illustration\s+credits|creative\s+commons|project\s+gutenberg|\bisbn\b|published\s+by\b|first\s+published\b|printed\s+in\b|public\s+domain\b|trademark\b/i;

/** Whether a section is that notice: it begins with it, whatever drawing stands above, and is not much more. */
function tellsOtherEditions(sec) {
  const said = sec.bodyItems.filter((it) => !['image', 'break', 'fn-inline'].includes(it.kind)), first = sec.leadingHeadings?.[0] || said[0]?.text;
  return EDITIONS_RE.test(String(first || '').trim()) && said.reduce((n, it) => n + countTextWords(it.text), 0) < 250;
}

function classifySectionMatter(sec, bookTitle, bookAuthor, { isBeforeBodymatter, metaFlags }) {
  if (sec.heads?.[0]?.partHeading) return 'body';
  const pathLower = (sec.fullPath || '').toLowerCase();
  const labelLower = cleanHeadingTitle(sec.tocTitle || '').toLowerCase();
  const headingLower = cleanHeadingTitle((sec.leadingHeadings || []).join(' ')).toLowerCase();
  const contentBlocks = sec.bodyItems.filter((it) => it.kind !== 'fn-inline' && it.kind !== 'break');
  const totalWords = contentBlocks.reduce((s, b) => s + countTextWords(b.text), 0);
  const firstText = (contentBlocks[0]?.text || '').trim();
  const firstLower = firstText.toLowerCase();
  const combinedSample = contentBlocks.slice(0, 6).map((b) => b.text).join(' ').toLowerCase();
  const firstHeading = cleanHeadingTitle((sec.leadingHeadings || [])[0] || '').toLowerCase();

  // 1. Explicit publisher/licence/colophon/imprint/copyright landmarks or filenames -> keep at END
  if (metaFlags.isBackBoilerplate || UNAMBIGUOUS_BACK_FILE_RE.test(pathLower)) return 'back';
  if (AMBIGUOUS_BACK_FILE_RE.test(pathLower) && (isBeforeBodymatter || totalWords < 350 || LEGAL_OR_CREDIT_SAMPLE_RE.test(combinedSample))) {
    return 'back';
  }

  // 2. Transcriber's notes, Ebook Editor's notes, PG edition notes, exact Colophon/Imprint/Licence headings -> keep at END
  // Note: uses EXACT heading match for colophon/imprint/copyright so real titles like "The Colophon of Kells" stay in body,
  // and keeps substantive body chapters titled "Copyright" / "License" / "Credits" in reading order when they lack legal boilerplate.
  const hasBackSubheading = sec.bodyItems.some(
    (it) => it.kind === 'h' && /^(?:transcriber[’']?s?\s+notes?|original\s+transcriber[’']?s?\s+notes?|ebook\s+editor[’']?s?\s+notes?)$/i.test(cleanHeadingTitle(it.text))
  );
  const isAmbiguousBackHeading =
    AMBIGUOUS_BACKMATTER_HEADING_RE.test(labelLower) ||
    AMBIGUOUS_BACKMATTER_HEADING_RE.test(headingLower) ||
    AMBIGUOUS_BACKMATTER_HEADING_RE.test(firstHeading);
  if (
    EXACT_BACKMATTER_HEADING_RE.test(labelLower) ||
    EXACT_BACKMATTER_HEADING_RE.test(headingLower) ||
    EXACT_BACKMATTER_HEADING_RE.test(firstHeading) ||
    (isAmbiguousBackHeading && (isBeforeBodymatter || totalWords < 350 || LEGAL_OR_CREDIT_SAMPLE_RE.test(combinedSample))) ||
    (isBeforeBodymatter && hasBackSubheading) ||
    NOTE_RE.test(firstLower) ||
    /^ebook\s+editor[’']?s?\s+notes?\b/i.test(firstLower) ||
    (contentBlocks[0]?.kind !== 'image' && /^\[?colophon\b/i.test(firstText)) ||   // a publisher's sign may be named so, over a dedication
    tellsOtherEditions(sec) ||
    /^this e-?(?:text|book) was prepared\b/i.test(firstText) ||
    /\b(?:bookcover|cover|spine)\.(?:jpe?g|png|gif)\s*\(\d+/i.test(firstText) ||
    (isPgLicenseText(combinedSample) && totalWords < 4500)
  ) {
    return 'back';
  }

  // 3. Cover/image-only decorative page before bodymatter (e.g. frontispiece/spine-only section)
  if (isBeforeBodymatter && contentBlocks.every((b) => b.kind === 'image') && totalWords <= 15) {
    return 'back';
  }

  // 4. Very short titlepage / publication-credit stubs at the start of a book
  if (isBeforeBodymatter && totalWords <= 85) {
    const hasOnlyImages = contentBlocks.every((b) => b.kind === 'image');
    if (!hasOnlyImages) {
      const stripLetters = (s) => String(s || '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '');
      const compactTitle = stripLetters(bookTitle);
      const compactAuthor = stripLetters(bookAuthor);
      const compactBody = stripLetters(combinedSample);
      const compactHeading = stripLetters(headingLower);

      const titleTokens = (bookTitle || '').toLowerCase().split(/\W+/).filter((w) => w.length > 3);
      const authorTokens = (bookAuthor || '').toLowerCase().split(/\W+/).filter((w) => w.length > 2);
      const allText = (headingLower + ' ' + combinedSample).trim();
      const mentionsTitleOrAuthor =
        titleTokens.some((t) => allText.includes(t)) ||
        authorTokens.some((t) => allText.includes(t)) ||
        (compactTitle.length >= 4 && (compactBody.includes(compactTitle) || compactHeading.includes(compactTitle))) ||
        (compactAuthor.length >= 4 && compactBody.includes(compactAuthor));

      const looksLikeCredit =
        mentionsTitleOrAuthor && (
          /\b(?:translated by|edited by|selected and edited|published by|printed by|press|edition|volume|ebook|gutenberg|illustrated by|with an introduction)\b/i.test(allText) ||
          /^(?:by|of)\s+/i.test(firstText) ||
          (contentBlocks.length <= 5 && totalWords <= 25)
        );
      if (looksLikeCredit && !/^(?:chapter|canto|letter|book|part|act|scene|prologue|epigraph|dedication|preface|introduction|etymology)\b/i.test(headingLower || labelLower)) {
        return 'back';
      }
    }
  }

  return 'body';
}

const lettersOf = (s) => String(s || '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '');
const LIST_OF_PICTURES_RE = /^(?:(?:a )?list of )?(?:the )?(?:full[- ]page |colou?r(?:ed)? )?(?:illustrations|plates|drawings|pictures)$/i;
const FRONT_RE = /^(?:(?:table of )?contents|(?:\S+ )?(?:preface|foreword|introduction|note)\b.*|introductory\b.*|dedication|advertisement|to the reader|life of .+)$/i;
/**
 * The caption of a drawing that is set as a heading under it, and stands in the contents of the file like a chapter: no
 * chapter begins there, in the middle of a scene. Three things have to say so: the picture right above it has the same words,
 * the book names them in its list of illustrations, and the heading is smaller than that of the chapter whose words it interrupts.
 * In a book of fables each fable may begin so, under one large heading: where such headings are many for the chapters they
 * stand in, or stand where these begin, they are chapters.
 */
function captionsUnderPictures(docs) {
  let list = '';
  for (const { items } of docs) {
    let inList = false;
    for (const it of items) {
      if (it.kind === 'h') inList = LIST_OF_PICTURES_RE.test(cleanHeadingTitle(it.text));
      else if (it.kind === 'p' && !it.isLinkOnly && countTextWords(it.text) > 40) inList = false;   // words to read: the list is over
      else if (inList) list += ' ' + lettersOf(it.text);
    }
  }
  if (!list) return;
  const chapters = [], captions = []; let chapter = null, since = 0;   // a chapter may go on in the next file
  for (const doc of docs) for (const [i, it] of doc.items.entries()) {
    if (it.kind !== 'h') { const n = /^(?:break|image|fn-inline)$/.test(it.kind) ? 0 : countTextWords(it.text); since += n; if (chapter) chapter.words += n; continue; }
    let j = i - 1; while (doc.items[j]?.kind === 'break') j--;
    const above = doc.items[j], said = lettersOf(it.text), same = above && (above.kind === 'image' ? [above.alt, above.caption] : above.kind === 'p' ? [above.text] : []).some((s) => lettersOf(s) === said);
    if (same && said.length >= 5 && list.includes(said) && chapter && !chapter.front && it.level > chapter.level) { captions.push({ doc, it, above, said, level: chapter.level, begins: chapter.words < 100 }); continue; }
    if (!chapter || since || it.level <= chapter.level) { const name = cleanHeadingTitle(it.text); chapters.push(chapter = { level: it.level, words: 0, front: FRONT_RE.test(name) || LIST_OF_PICTURES_RE.test(name) }); }   // a second heading under the first is its subtitle
    since = 0;
  }
  for (const level of new Set(captions.map((c) => c.level))) {
    const mine = captions.filter((c) => c.level === level), begin = mine.filter((c) => c.begins).length, of = chapters.filter((c) => c.level === level && !c.front && c.words >= 100).length;
    if (of < 2 || mine.length > of * 3 || begin * 2 >= of) continue;
    for (const { doc, it, above, said } of mine) {
      for (const id of it.ids || []) doc.noteHeads.ids.add(id);
      above.ids = [...(above.ids || []), ...(it.ids || [])];
      if (above.kind === 'image' && !(above.caption && lettersOf(above.caption).includes(said))) above.caption = above.text = it.text;   // a longer caption stays
      doc.items.splice(doc.items.indexOf(it), 1);
    }
  }
}

/**
 * A book whose chapters begin with a plain line, "CHAPTER I", and nowhere with a heading: such lines are its headings, when they
 * count from one without a gap, in each of its parts, each with a chapter's words after it. A list of the chapters at the front has no
 * words between its lines. What follows every one of them, short and all in italics or bold, is the chapter's name. Where the file's own contents
 * lead to these lines, or to what stands right above them, it has its chapters already. Says whether it did anything.
 */
function chaptersInPlainLines(docs, leadsTo) {
  const items = docs.flatMap((d) => d.docData.items), from = docs.flatMap(({ spineItem, docData }) => docData.items.map((_, i) => [spineItem.fullPath.toLowerCase(), i])); let lines = [];
  if (items.some((it) => it.kind === 'h' && parseExplicitChapterInfo(it.text))) return false;
  items.forEach((it, i) => {
    const line = it.kind === 'p' && /^(?:chapter|letter|book|part|canto|stave|lecture|sermon)\s+(?:\d{1,3}|[ivxlc]+|[a-z]{3,9}(?:[- ][a-z]{3,5})?)\.?$/i.test(it.text.trim()) ? parseExplicitChapterInfo(it.text, true) : null;
    if (line) lines.push({ ...line, it, i, words: 0 }); else if (lines.length) lines.at(-1).words += countTextWords(it.text);
  });
  lines = lines.filter((l) => l.words >= 100); lines = lines.slice(Math.max(0, lines.findIndex((l) => l.number === 1)));
  if (lines.length < 3 || lines[0].number !== 1 || lines.some((l, n) => n > 0 && l.number !== 1 && l.number !== lines[n - 1].number + 1) || lines.some((l) => l.unit !== lines[0].unit)) return false;
  const led = lines.filter(({ i }) => { const [file, n] = from[i], ids = leadsTo(file); return ids && ((ids.has('') && n < 3 && lines.find((l) => from[l.i][0] === file).i === i) || [i - 2, i - 1, i].some((k) => from[k]?.[0] === file && (items[k].ids || []).some((id) => ids.has(id)))); }).length;
  if (led * 2 >= lines.length) return false;
  const between = [], names = lines.map(({ i }) => { const over = []; do i++; while (items[i]?.kind === 'break' && over.push(items[i])); const it = items[i]; between.push(...over); return it?.kind === 'p' && it.text.length <= 90 && [it.em, it.strong].some((all) => (all || []).some(([a, b]) => a === 0 && b >= it.text.length)) ? it : null; });
  for (const { it } of lines) Object.assign(it, { kind: 'h', tag: 'h2', level: 2, begins: true, plain: true });
  if (names.every(Boolean)) {
    for (const it of names) Object.assign(it, { kind: 'h', tag: 'h3', level: 3, em: [], strong: [], begins: false });
    if (between.length) for (const { docData } of docs) docData.items = docData.items.filter((it) => !between.includes(it));
  }
  return true;
}

/**
 * A book without one heading, whose own contents name less than three places: where most of its files begin with a short
 * line all in bold, those lines are the titles of its chapters, and a second one under the first is its subtitle.
 */
function chaptersInBoldLines(docs, named) {
  if (named >= 3 || docs.some(({ docData }) => docData.items.some((it) => it.kind === 'h' && it.text))) return false;
  const bold = (it) => it?.kind === 'p' && it.text.length <= 90 && !it.isLinkOnly && (it.strong || []).some(([a, b]) => a === 0 && b >= it.text.replace(/[^\p{L}\p{N}]+$/u, '').length);
  const long = docs.filter(({ docData }) => docData.items.reduce((sum, it) => sum + (it.kind === 'h' ? 0 : countTextWords(it.text || '')), 0) >= 100);
  const first = (d) => d.docData.items.filter((it) => !/^(?:break|image|fn-inline|chapter-marker|list)$/.test(it.kind)), found = long.filter((d) => bold(first(d)[0]) && !first(d).slice(0, 4).every(bold));
  if (found.length < 3 || found.length * 5 < long.length * 3) return false;
  for (const d of found) {
    const [title, under] = first(d);
    Object.assign(title, { kind: 'h', tag: 'h2', level: 2, em: [], strong: [], plain: true });
    if (bold(under) && under !== first(d).at(-1)) Object.assign(under, { kind: 'h', tag: 'h3', level: 3, em: [], strong: [] });
  }
  return true;
}

/** 三, 二十, 一百零八, 一二零 or 12 as a number; 0 when it is none. */
function eastNumber(said) {
  if (/^\d+$/.test(said)) return Number(said);
  const at = (c) => (c === '〇' || c === '○' ? 0 : '零一二三四五六七八九'.indexOf(c));
  if (!/[十百]/.test(said)) return Number([...said].map(at).join(''));
  let sum = 0, digit = 0;
  for (const c of said) { const unit = c === '十' ? 10 : c === '百' ? 100 : 0; if (unit) { sum += (digit || 1) * unit; digit = 0; } else digit = at(c); }
  return sum + digit;
}
const EAST_UNIT = '第([零〇○一二三四五六七八九十百]+|\\d{1,3})[回章]', EAST_LINE_RE = new RegExp(`^${EAST_UNIT}(?=$|[\\s：:、，—])`, 'u'), EAST_RULED_RE = new RegExp(`${EAST_UNIT}[^—。．！？]{0,60}[—─]{8,}`, 'gu');
/**
 * A Chinese novel whose chapters begin with a plain line, "第一回　…", and nowhere with a heading: such lines are its headings, when they
 * count up from the first and few are lacking. A list of them at the front counts too, and the last such row is the book. Where the lines
 * of the file ran together, one stands within a paragraph, and is known by the long rule under it.
 */
function chaptersInEastLines(docs, named) {
  if (named >= 3 || docs.some(({ docData }) => docData.items.some((it) => it.kind === 'h' && EAST_LINE_RE.test(it.text.trim())))) return false;
  const rows = [];   // each: the paragraphs with such a line, where in them it stands, and their numbers
  const found = (n, at, within) => {
    const row = rows.at(-1), next = n - (row?.last || 0);
    if (n === 1 && !within) rows.push({ last: 1, all: [at] }); else if (row && next > 0 && (!within || next <= 3)) { row.last = n; row.all.push(at); }
  };
  for (const { docData } of docs) for (const it of docData.items) {
    if (it.kind !== 'p') continue;
    const m = EAST_LINE_RE.exec(it.text), ruled = [...it.text.matchAll(EAST_RULED_RE)];
    for (const x of ruled) found(eastNumber(x[1]), { it, docData, from: x.index, to: x.index + x[0].length }, x.index > 0);
    if (m && !ruled.length && it.text.length <= 60 && !/[。．.！？!?]\s*$/u.test(it.text)) found(eastNumber(m[1]), { it, docData, from: 0, to: it.text.length }, false);
  }
  const most = Math.max(0, ...rows.map((r) => r.all.length)), row = rows.findLast((r) => r.all.length === most);
  if (!row || most < 3 || most < row.last * 0.6) return false;
  const head = { kind: 'h', tag: 'h2', level: 2, begins: true, plain: true, em: [], strong: [], sc: [], ruby: [] };
  for (const it of new Set(row.all.map((x) => x.it))) {
    const mine = row.all.filter((x) => x.it === it), { items } = mine[0].docData, bare = { ...it, em: [], strong: [], sc: [], ruby: [], ids: [], fnHrefs: [] }, cut = [];
    if (mine.length === 1 && !mine[0].from && mine[0].to === it.text.length) { Object.assign(it, head, { text: it.text.trim() }); continue; }
    let at = 0; const words = (to) => { const text = it.text.slice(at, to).trim(); if (text) cut.push({ ...bare, text }); };
    for (const { from, to } of mine) { words(from); cut.push({ ...bare, ...head, text: it.text.slice(from, to).replace(/[—─]+$/u, '').trim() }); at = to; }
    words(); cut[0].ids = it.ids || []; items.splice(items.indexOf(it), 1, ...cut);
  }
  return true;
}

/**
 * A book of tales whose titles are drawn: above each a picture that says its name, and under it a drawn first letter. Where there are many
 * of these, and more than twice as many as headings, a chapter begins at each, by the name the picture has.
 */
function chaptersUnderDrawnTitles(docs) {
  const found = [], headings = docs.reduce((n, { docData }) => n + docData.items.filter((it) => it.kind === 'h').length, 0);
  for (const { docData: { items } } of docs) items.forEach((it, i) => {
    if (it.kind !== 'image') return;
    let n = i + 1; while (items[n]?.kind === 'break') n++;   // no copy of what follows: a file may have 60,000 lines
    const next = items[n];
    if (next?.dropcap?.image && /\p{L}{3}/u.test(it.alt || '') && !/\d/.test(it.alt) && it.alt.length <= 90) found.push({ items, it });
  });
  if (found.length < 5 || found.length <= headings * 2) return false;
  for (const { items, it } of found) { items.splice(items.indexOf(it), 0, { kind: 'h', tag: 'h2', level: 2, text: it.alt, em: [], strong: [], sc: [], ruby: [], ids: it.ids || [], fnHrefs: [], begins: true, plain: true }); it.ids = []; }
  return true;
}

const CLOSING_RE = /^[(*]?\s*(?:(?:the )?(?:end|curtain)(?: of .{1,60})?|rideau|vorhang|sipario|tel[oó]n|fin(?:is|e)?|ende|einde|slut|loppu|koniec|v[eé]ge)\b.{0,40}$/iu;
/** What the contents call the place where a book begins when they do not know its chapters. */
const VAGUE_RE = /^(?:start|begin(?:ning)?|(?:start|begin) (?:reading|here)|(?:main )?text|body|untitled|unknown)$/i;
/** What stands under an index in the contents of a file are the words of the index: they are no chapters of their own. */
const INDEX_RE = /^(?:(?:general|analytical|subject|alphabetical) )?index(?: (?:of|to) .{1,60})?$/i;
const inIndex = (sec) => (sec.tocAncestors || []).some((a) => INDEX_RE.test(cleanHeadingTitle(a)));
const isIndex = (sec) => INDEX_RE.test(cleanHeadingTitle(sec.tocTitle || sec.leadingHeadings[0] || ''));
const asWord = (text) => ({ kind: 'p', text, em: [], strong: [[0, text.length]], sc: [], ids: [], fnHrefs: [] });
/** The entries of an index as a printer sets them: the word, and under it, a little further in, a line for each thing said of it. */
function entriesOf(items) {
  const out = [], says = (it) => ['p', 'quote', 'verse'].includes(it?.kind) && !it.ruby?.length, isWord = (it) => says(it) && it.text.length < 80 && !it.text.includes('\n') && (it.strong || []).some(([s, e]) => s === 0 && e >= it.text.length);
  for (let i = 0; i < items.length; i++) {
    const word = items[i]; if (!isWord(word) || !says(items[i + 1]) || isWord(items[i + 1])) { out.push(word); continue; }
    const all = { ...word, kind: 'verse', lines: [{ text: word.text, indent: 0 }], strong: [] };
    while (says(items[i + 1]) && !isWord(items[i + 1])) {
      const it = items[++i], own = it.lines || it.text.split('\n').map((text) => ({ text })), on = /^[,;:.]/.test(it.text) && all.lines.length === 1, at = all.text.length + !on;   // Brine, what it is, 4.
      if (on) all.lines[0].text += own[0].text; all.lines.push(...own.slice(+on).map((l) => ({ ...l, indent: 1 + (l.indent || 0) }))); all.text += (on ? '' : '\n') + it.text;
      for (const k of ['em', 'strong', 'sc', 'u', 'mark', 'strike', 'sup', 'sub', '_code']) all[k] = [...(all[k] || []), ...(it[k] || []).map(([s, e, ...more]) => [s + at, e + at, ...more])];
      all.ids = [...(all.ids || []), ...(it.ids || [])]; all.fnHrefs = [...(all.fnHrefs || []), ...(it.fnHrefs || []).map((r) => ({ ...r, at: r.at + at, markerStart: r.markerStart + at, markerEnd: r.markerEnd + at }))];
    }
    out.push(all);
  }
  return out;
}

function splitDocumentIntoSections(docData, fullPath, tocEntriesForFile, metaFlags, wordsBefore = 0) {
  const { footnoteEntries, footnoteById } = docData, items = docData.items.map((it) => it.kind === 'h' && EDITIONS_RE.test(it.text) ? { ...it, kind: 'p' } : it);   // a notice set large is no title

  const tocByFrag = new Map();
  let fileTocEntry = null;
  for (const te of tocEntriesForFile) {
    if (!te.fragment) {
      if (!fileTocEntry && te.label) fileTocEntry = te;
    } else if (!tocByFrag.has(te.fragment)) {
      tocByFrag.set(te.fragment, te);
    }
  }

  const hasChapterMarkers = items.some((it) => it.kind === 'chapter-marker');
  const hasMultipleTocAnchors = tocByFrag.size >= 2;
  const h12Count = items.filter((it) => it.kind === 'h' && it.begins === undefined && (it.tag === 'h1' || it.tag === 'h2')).length;
  const splitOnH12 = !hasMultipleTocAnchors && !hasChapterMarkers && h12Count >= 2;
  const h3Count = items.filter((it) => it.kind === 'h' && it.begins === undefined && it.tag === 'h3').length;
  const splitOnH3 = !hasMultipleTocAnchors && !hasChapterMarkers && h12Count === 0 && h3Count >= 2;

  const rawSections = [];
  let current = {
    tocEntry: fileTocEntry,
    tocTitle: fileTocEntry ? fileTocEntry.label : '',
    tocDepth: fileTocEntry ? fileTocEntry.depth : 0,
    tocAncestors: fileTocEntry ? fileTocEntry.ancestors : [],
    matchedFrags: new Set(),
    items: [],
    hasContent: false,
    fullPath,
    docDir: docData.docDir,
    docLang: docData.docLang,
  };

  function startNewSection(tocEntry = null, frag = '') {
    if (current.items.length > 0) {
      rawSections.push(current);
    }
    current = {
      tocEntry,
      tocTitle: tocEntry ? tocEntry.label : '',
      tocDepth: tocEntry ? tocEntry.depth : 0,
      tocAncestors: tocEntry ? tocEntry.ancestors : [],
      matchedFrags: new Set(frag ? [frag] : []),
      items: [],
      hasContent: false,
      fullPath,
      docDir: docData.docDir,
      docLang: docData.docLang,
    };
  }

  for (const it of items) {
    const matchedTocFrag = (it.ids || []).find((id) => tocByFrag.has(id));
    const matchedToc = matchedTocFrag ? tocByFrag.get(matchedTocFrag) : null;

    if (it.kind === 'chapter-marker') {
      if (current.hasContent) {
        startNewSection(matchedToc, matchedTocFrag || '');
      } else if (matchedToc && !current.tocTitle) {
        current.tocEntry = matchedToc;
        current.tocTitle = matchedToc.label;
        current.tocDepth = matchedToc.depth;
        current.tocAncestors = matchedToc.ancestors;
        if (matchedTocFrag) current.matchedFrags.add(matchedTocFrag);
      }
      continue;
    }

    if (it.kind === 'fn-inline' || it.kind === 'list') {
      current.items.push(it);
      continue;
    }

    let shouldSplit = false;
    if (matchedTocFrag && current.hasContent) {
      shouldSplit = true;
    } else if (it.kind === 'h' && current.hasContent) {
      if (it.begins || (splitOnH12 && (it.tag === 'h1' || it.tag === 'h2'))) {
        shouldSplit = true;
      } else if (splitOnH3 && it.tag === 'h3') {
        shouldSplit = true;
      }
    } else if (it.kind === 'h' && !it.partHeading && !current.hasContent && current.items.some((x) => x.partHeading)) {
      const explicitChild = parseExplicitChapterInfo(it.text, true);
      if (it.chapterHeading || matchedTocFrag || (explicitChild && explicitChild.unit !== 'Part')) {
        shouldSplit = true;
      }
    }

    if (shouldSplit) {
      startNewSection(matchedToc, matchedTocFrag || '');
    } else if (matchedToc && !current.tocTitle && !current.hasContent) {
      current.tocEntry = matchedToc;
      current.tocTitle = matchedToc.label;
      current.tocDepth = matchedToc.depth;
      current.tocAncestors = matchedToc.ancestors;
      if (matchedTocFrag) current.matchedFrags.add(matchedTocFrag);
    }

    for (const id of it.ids || []) current.matchedFrags.add(id);
    current.items.push(it);
    if (it.kind !== 'h' && it.kind !== 'break') {
      current.hasContent = true;
    }
  }
  if (current.items.length > 0) {
    rawSections.push(current);
  }

  let before = wordsBefore;
  const validSections = rawSections.flatMap((sec) => {
    const wordsBefore = before; before += wordsIn(sec.items);
    // A separate part leaf sometimes prints the number above its name as a
    // paragraph. Keep both lines in the heading and out of the prose.
    const [number, name] = sec.items;
    if (number?.kind === 'p' && name?.partHeading && /^part\s/i.test(number.text) &&
        parseExplicitChapterInfo(number.text, true)?.rest === '') {
      sec.items[0] = { ...number, kind: 'h', tag: 'h1', level: 1, partHeading: true };
    }
    if (sec.items[0]?.partHeading && sec.items.every(it => it.kind === 'h' || it.kind === 'break')) return [sec];
    const nonMeta = (items) => items.filter((it) => !/^(?:fn-inline|chapter-marker|list)$/.test(it.kind));
    if (metaFlags.titleLeaf && sec.items[0]?.kind === 'h') return [sec];
    const ded = promoteHeadingOnlyDedication(sec.items, fullPath, sec.tocTitle, metaFlags);
    if (ded) {
      return [{ ...sec, items: ded.items, tocTitle: sec.tocTitle || ded.defaultTitle }];
    }
    const skip = isPureSkipSection(fullPath, nonMeta(sec.items), sec.tocTitle, metaFlags), found = skip ? besideContents(sec.items) : withoutLists(sec.items), pieces = (skip && !found.length ? beforeLinks(sec.items) : found).flatMap((all) => { const at = bookBehindNote(all, wordsBefore); return at < 0 ? [all] : [all.slice(0, at), all.slice(at + 1)]; }).map((all) => all.filter((it) => it.kind !== 'list')).map((items) => items.slice(Math.max(0, items.findIndex((it) => it.kind !== 'break')))).filter((items) => nonMeta(items).some((it) => it.kind !== 'h' && it.kind !== 'break'));
    const leftOut = isPureSkipSection(fullPath, nonMeta(sec.items), sec.tocTitle, metaFlags, true);
    // Its entry in the book's own contents goes with the words it leads to. That of a list that is left out names nothing: the first
    // chapter, right under the list of illustrations, is not called so.
    const has = (items) => items.some((it) => (it.ids || []).includes(sec.tocEntry?.fragment)), list = (label) => [CONTENTS_RE, LIST_OF_PICTURES_RE].some((re) => re.test(cleanHeadingTitle(label)));
    const entryOf = (items) => {   // the last of the headings it begins with that the contents know
      const heads = items.slice(0, Math.max(0, items.findIndex((it) => it.kind !== 'h' && it.kind !== 'break'))), tocEntry = heads.flatMap((it) => it.ids || []).map((id) => tocByFrag.get(id)).filter(Boolean).at(-1) || null;
      return tocEntry ? { tocEntry, tocTitle: tocEntry.label, tocDepth: tocEntry.depth, tocAncestors: tocEntry.ancestors } : { tocEntry, tocTitle: '' };
    };
    if (pieces.length < 2) return pieces.map((items) => ({ ...sec, items, leftOut, ...(sec.tocEntry?.fragment && list(sec.tocTitle) && !has(items) ? entryOf(items) : {}) }));
    const own = pieces.findIndex(has), mine = own >= 0 ? own : skip ? pieces.length - 1 : Math.max(0, pieces.findIndex((items) => !isNote(items)));
    const frags = pieces.map((items) => new Set(items.flatMap((it) => it.ids || []))); for (const frag of sec.matchedFrags) if (!frags.some((of) => of.has(frag))) frags[mine].add(frag);
    return pieces.map((items, i) => ({ ...sec, items, leftOut, matchedFrags: frags[i], ...(i === mine ? {} : { tocEntry: null, tocTitle: '' }) }));
  });

  return validSections.map((sec) => {
    const leadingHeadings = [];
    // Notes can stand before the title, those of the chapter before or those that were found by their marks, and a rule under them: the title still leads.
    let bodyStartIdx = sec.items.findIndex((it) => it.kind !== 'break' && it.kind !== 'fn-inline');
    const notesFirst = sec.items.slice(0, Math.max(0, bodyStartIdx)).filter((it) => it.kind === 'fn-inline');
    if (sec.items[bodyStartIdx]?.kind !== 'h') { bodyStartIdx = 0; notesFirst.length = 0; }
    while (bodyStartIdx < sec.items.length && sec.items[bodyStartIdx].kind === 'h') {
      leadingHeadings.push(sec.items[bodyStartIdx]);
      bodyStartIdx++;
    }
    const headingTexts = leadingHeadings.map((h) => h.text);
    const bodyItems = [...notesFirst, ...sec.items.slice(bodyStartIdx)];

    return {
      fullPath: sec.fullPath,
      tocEntry: sec.tocEntry,
      tocTitle: sec.tocTitle,
      tocDepth: sec.tocDepth,
      tocAncestors: sec.tocAncestors,
      matchedFrags: sec.matchedFrags,
      leadingHeadings: headingTexts,
      heads: leadingHeadings,
      bodyItems,
      footnoteById,
      footnoteEntries,
      docDir: sec.docDir,
      docLang: sec.docLang,
      leftOut: sec.leftOut,
      metaFlags,
    };
  });
}

const LONE_NUMBER_RE = /^(?:[ivxlc]+|\d{1,3})\.?$/i, UNIT_ALONE_RE = /^(chapter|stave|canto|book|part|letter|act|section)\s+[\p{L}\d]+\.?$/iu;
const loneNumber = (t) => { const s = cleanHeadingTitle(t); return LONE_NUMBER_RE.test(s) ? (/^\d/.test(s) ? Number(s) : romanToInt(s)) : null; };
/**
 * What belongs to one chapter and was cut into several, for each piece has a heading. Pieces of one file are joined where
 * - a chapter's name has a number of its own under it, "I.", and the next ones have nothing but "II." and "III.": the parts of one story,
 *   unless most of the book is cut so, for then these are its chapters;
 * - a leaf with a drawing gives the name of the story that follows it, or "STAVE TWO" and the next leaf that stave's name, every time.
 */
function joinPieces(secs) {
  const words = (sec) => wordsIn(sec.bodyItems), names = (sec) => (sec.heads || []).map((h) => h.text), called = (sec) => names(sec)[0] || sec.tocTitle || '', gone = new Set();
  const into = (first, sec, body) => { first.bodyItems = body; for (const id of sec.matchedFrags || []) first.matchedFrags.add(id); gone.add(sec); };
  const stories = [];
  secs.forEach((sec, i) => {
    const said = names(sec), inOne = said.length === 1 && /^(.*\p{L}[.:])\s+(1|I)\.?$/u.exec(said[0].trim());
    if (!(inOne || (said.length > 1 && loneNumber(said.at(-1)) === 1)) || /^(?:part|book|volume)\b/i.test(said[0])) return;
    const parts = []; for (let j = i + 1; secs[j]?.fullPath === sec.fullPath && names(secs[j]).length === 1 && loneNumber(names(secs[j])[0]) === parts.length + 2; j++) parts.push(secs[j]);
    if (parts.length) stories.push({ sec, parts, inOne });
  });
  if (stories.reduce((n, { parts }) => n + parts.length + 1, 0) * 2 < secs.filter((sec) => words(sec) >= SOME_WORDS).length) {
    for (const { sec, parts, inOne } of stories) {
      const last = sec.heads.at(-1);
      if (inOne) { sec.heads = [{ ...last, text: inOne[1] }]; sec.bodyItems = [{ ...last, text: `${inOne[2]}.`, ids: [] }, ...sec.bodyItems]; }
      else { sec.heads = sec.heads.slice(0, -1); sec.bodyItems = [last, ...sec.bodyItems]; }
      sec.leadingHeadings = names(sec);
      if (inOne && lettersOf(sec.tocTitle) === lettersOf(last.text)) sec.tocTitle = inOne[1];
      for (const part of parts) into(sec, part, [...sec.bodyItems, ...part.heads, ...part.bodyItems]);
    }
  }
  secs = secs.filter((sec) => !gone.has(sec));
  const leaf = (sec) => called(sec) && !gone.has(sec) && words(sec) < SOME_WORDS && sec.bodyItems.some((it) => it.kind === 'image');
  const units = secs.map((sec, i) => (leaf(sec) && names(sec).length === 1 && UNIT_ALONE_RE.test(names(sec)[0].trim()) ? i : -1)).filter((i) => i >= 0);
  const staves = units.length > 2 && units.every((i, n) => (!n || i - units[n - 1] === 2) && secs[i + 1] && names(secs[i + 1]).length && !UNIT_ALONE_RE.test(names(secs[i + 1])[0].trim()));
  secs.forEach((sec, i) => {
    const next = secs[i + 1]; if (!next || next.fullPath !== sec.fullPath || !leaf(sec) || words(next) < SOME_WORDS) return;
    const same = lettersOf(called(sec)) === lettersOf(called(next));
    if (!same && !(staves && units.includes(i))) return;
    const drawing = sec.bodyItems.filter((it) => it.kind === 'image' || lettersOf(it.text) !== lettersOf(called(sec)));   // not its name once more
    sec.heads = same && next.heads.length ? next.heads : [...sec.heads, ...next.heads];
    sec.leadingHeadings = names(sec);
    into(sec, next, [...drawing, ...next.bodyItems]);
  });
  return secs.filter((sec) => !gone.has(sec));
}

/**
 * The book's own title over that of its first chapter is a half title: a leaf with nothing but titles on it, as they are left out
 * elsewhere. The lines under it are read in their order, without those that say who made the book and what it is (`leaf`). The chapter begins,
 * and has its name, where it says so itself, "STAVE ONE", "CHAPTER I", "Introduction", unless a larger heading stands before that: then this is the name,
 * "A SCANDAL IN BOHEMIA", and "I." begins its first part. Where nothing says so, it is the heading that is as large as those most chapters of this book
 * begin with, in the first chapter with something to read: a title page has no such heading. A line passed over that is as large as the name stays on the page.
 * So also a part's name over a chapter that says it once more: "INFERNO", and under it "Inferno: Canto I".
 */
const FIRST_RE = /^(?:(?:chapter|stave|canto|book|part|letter|act|section)\s+(?:the\s+)?(?:1|i|one|first)\b|(?:1|i)\.?$|(?:(?:the|[\p{L}]+[’']s?) )?(?:preface|foreword|introduction|prologue)\.?$)/iu;
const COUNTED_RE = /^(?:(?:chapter|stave|canto|book|part|letter|act|section|vol(?:ume)?)\b|(?:\d+|[ivxlc]+)(?:[.:)]|\s*$))/iu;
const ONLY_COUNTED_RE = /^(?:(?:chapter|stave|canto|book|part|letter|act|section|vol(?:ume)?)\b|(?:\d+|[ivxlc]+)[.:)]?\s*$)/iu;
/** What stands beside the chapters of any book, however large its heading is: it says nothing of whether the others are works of their own. */
const BESIDE_RE = /^(?:(?:the|a|an|[\p{L}]+[’']s?|original|general)\s+)*(?:preface|foreword|introduction|introductory|prologue|epilogue|afterword|postscript|conclusion|appendix|appendices|notes?|footnotes|endnotes|index|glossary|bibliography|contents|(?:list of )?(?:illustrations|characters)|dedication|epigraph|advertisement|acknowledge?ments?|errata|chronology|maps?|characters|dramatis personae|about the|also by|other (?:books|works)|to the reader|end|finis)\b/iu;
const beside = ({ heads: [h], matter }) => matter === 'back' || [BESIDE_RE, FRONT_RE, EXACT_BACKMATTER_HEADING_RE, AMBIGUOUS_BACKMATTER_HEADING_RE].some((re) => re.test(cleanHeadingTitle(h.text)));
const saysFirst = (h) => FIRST_RE.test(cleanHeadingTitle(h.text));
function withoutHalfTitle(sec, own, { title, usual, first }) {   // own: whether its first heading is the title of the book; usual: how large the headings of most chapters are
  if (!sec.heads?.length) return;
  const [head] = sec.heads, notes = Math.max(0, sec.bodyItems.findIndex((it) => it.kind !== 'fn-inline')), items = sec.bodyItems.slice(notes), end = items.findIndex((it) => it.kind !== 'h' && it.kind !== 'break'), over = [...sec.heads, ...items.slice(0, end < 0 ? undefined : end)];
  const part = `${lettersApart(head.text)} `, next = over[1]?.kind === 'h' ? lettersApart(over[1].text) : '';
  let from = next.startsWith(part) && FIRST_RE.test(next.slice(part.length)) ? 1 : -1; const under = from < 0 && own ? over.slice(1).filter((it) => it.kind === 'h' && !title.leaf(it.text)) : [];
  if (under.length) {
    const number = under.find(saysFirst), larger = number && under.slice(0, under.indexOf(number)).find((it) => it.level < number.level && !ONLY_COUNTED_RE.test(it.text.trim()));
    const name = larger && (!usual || larger.level === usual) ? larger
      : number && (!usual || head.level < usual || number.level <= usual) ? number   // among headings of its own size it may be the name of this chapter, and the number a part of it
        : first && (head.level < usual || own === 'whole') ? under.find((it) => it.level === usual) : null;
    if (name) from = over.indexOf(name);
  }
  if (from < 0) return;
  let to = from; while (over[to]?.kind === 'h') to++;
  sec.heads = over.slice(from, to); sec.leadingHeadings = sec.heads.map((h) => h.text);
  sec.bodyItems = [...sec.bodyItems.slice(0, notes), ...under.filter((it) => over.indexOf(it) < from && it.level <= over[from].level), ...over.slice(to), ...(end < 0 ? [] : items.slice(end))];
  if (lettersOf(sec.tocTitle) === lettersOf(head.text) || title.maker(sec.tocTitle) || /^(?:whole|main)$/.test(title.own(sec.tocTitle))) sec.tocTitle = '';
}
/**
 * Whether the first heading of a chapter is the title of the book. One of the works the title counts up never is, "THE RAVEN" of "The Raven and Other
 * Poems", however often it stands there. Less than the whole title, "DRACULA" of "Dracula: A Novel", is that, unless the other chapters have names of
 * their own beside it, or begin with a first chapter too: then it may be a work among works. Any other piece of the title only where nothing else in the
 * book is as large, or where the book calls itself so on a leaf of its own.
 */
function halfTitles(sections, title) {
  const starts = sections.filter((s) => s.heads?.length);
  return (sec) => {
    const head = sec.heads?.[0], own = head ? title.own(head.text) : ''; if (!own) return ''; if (own !== 'whole' && title.among(head.text)) return '';
    const letters = lettersOf(head.text), others = starts.filter(({ heads: [h] }) => h.level <= head.level && title.own(h.text) !== 'whole' && lettersOf(h.text) !== letters && !title.leaf(h.text));
    const chapters = others.filter((s) => !beside(s)), named = chapters.filter(({ heads: [h] }) => !COUNTED_RE.test(h.text.trim())), names = named.length * 2 > chapters.length;
    if (own === 'whole') return names && sec.heads[1] && ONLY_COUNTED_RE.test(sec.heads[1].text.trim()) && saysFirst(sec.heads[1]) ? '' : own;   // "THE RAVEN", and "I.", among other poems
    if (names || named.some(({ heads }) => heads[1] && saysFirst(heads[1]))) return '';
    if (own === 'main' || starts.some(({ heads: [h] }) => h.level < head.level && title.own(h.text) && lettersOf(h.text).startsWith(letters))) return 'whole';
    return others.length ? '' : own;
  };
}
const lettersApart = (t) => String(t || '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
/** What a leaf says under the title of the book, of who made it and what it is: no chapter is called so. */
const LEAF_RE = /^(?:(?:by|translated|rendered|edited|illustrated|written|selected|retold|with|being)\b|in (?:prose|verse)\b|an? (?:\p{L}+ ){0,2}(?:tale|story|novel|romance|history|comedy|tragedy|play|poem|memoir)\b)/iu;
/**
 * own(heading): how much of the title of the book it is. 'whole', also as a half title gives it: "THE BROTHERS GRIMM FAIRY TALES" of "Grimms' Fairy
 * Tales"; 'main' without the second title, "DRACULA" of "Dracula: A Novel"; 'part', any other piece of it. among(heading): whether it is one of
 * several the title counts up. leaf(heading): whether it only says who made the book (`maker`), or its second title.
 */
function titleOf(title, author) {
  const words = (t) => String(t || '').toLowerCase().replace(/[’']s?\b/g, '').split(/[^\p{L}\p{N}]+/u).filter(Boolean).map((w) => w.replace(/(..)s$/, '$1'));
  const whole = lettersOf(title), [first, ...second] = title.split(/\s*[:;/—–]\s*/), main = words(first), makers = words(author), under = second.join(' ');
  const maker = (t) => { const said = words(t).filter((w) => !/^(?:sir|dr|mr|mrs|miss|rev|lord|lady)$/.test(w)); return said.length >= Math.min(2, makers.length || 2) && said.some((w) => w.length > 1) && said.every((w) => makers.includes(w) || (w.length === 1 && makers.some((m) => m[0] === w))); };
  return {
    maker,
    among(t) {
      const said = lettersApart(t).split(' ').join('[^\\p{L}\\p{N}]+'), at = said && new RegExp(`(?<![\\p{L}\\p{N}])${said}(?![\\p{L}\\p{N}])`, 'iu').exec(title); if (!at) return false;
      const before = title.slice(0, at.index), after = title.slice(at.index + at[0].length);
      return /(?:\band|&)\s*$/i.test(before) || /^[\s.,:;—–-]*(?:&|(?:and|with other)\b)/i.test(after) || /^\s*,\s*(?!(?:or|an?|being|by|in|with|from|illustrated|translated|edited|complete|unabridged|annotated)\b).*(?:\band\b|&)/i.test(after);
    },
    own(t) {
      const letters = lettersOf(t), said = words(t); if (!letters) return ''; if (letters === whole) return 'whole';
      if (letters === lettersOf(first) || (main.length > 1 && said.length <= main.length + 3 && main.every((w) => said.includes(w)))) return second.some((x) => x.trim()) ? 'main' : 'whole';
      return letters.length >= 8 && whole.includes(letters) ? 'part' : '';
    },
    leaf(t) { const letters = lettersOf(t); return LEAF_RE.test(t.trim()) || (letters !== '' && [whole, lettersOf(under), lettersOf(under.replace(/^or\b/i, ''))].includes(letters)) || maker(t); },
  };
}

/** The headings at the beginning of a chapter that its name and its number do not say: "MEMB. VIII", and under it "Against Melancholy itself". */
function unsaidHeadings(sec, { label, title }) {
  const plain = (t) => ` ${lettersApart(t)} `, said = plain(`${label} ${title}`);
  return (sec.heads || []).filter((it) => {
    const own = parseExplicitChapterInfo(it.text), t = own && own.label === label ? own.rest : cleanHeadingTitle(it.text);
    return plain(t).trim() && !said.includes(plain(t)) && !isContentsHeading(it);
  });
}

function deriveChapterHeading(sec, fallbackIndex) {
  const headings = sec.leadingHeadings.map(cleanHeadingTitle).filter((h) => h && !/^(?:contents|table of contents)$/i.test(h));
  const rawToc = cleanHeadingTitle(sec.tocTitle || '');
  const cleanToc = /^(?:contents|table of contents)$/i.test(rawToc) || EDITIONS_RE.test(rawToc) ? '' : rawToc;
  let rawHeading = '';
  let explicit = null;
  const infoOf = (text) => parseExplicitChapterInfo(text, Boolean(sec.heads?.[0]?.plain));   // where a plain line is the title, its name stands in the line below

  if (headings.length >= 2) {
    const word = !/^\d|(?:st|nd|rd|th)\.?$/i.test(headings[0]) && wordNumberToInt(headings[0]), bare = word || (/^\d{1,3}$/.test(headings[0]) && Number(headings[0]));   // a number, "7" or "Seven", and the title in the line below
    const named = /^(?:chapter|part)\b/i.test(headings[0]) && parseExplicitChapterInfo(headings[0], true);   // "CHAPTER ONE" or "PART ONE" is no title when one stands below it
    const firstInfo = bare ? { unit: 'Chapter', number: bare, ...(word && { inWords: true }), label: `Chapter ${word ? headings[0][0].toUpperCase() + headings[0].slice(1).toLowerCase() : bare}`, rest: '' } : named && !named.rest ? named : infoOf(headings[0]);
    if (firstInfo && !firstInfo.rest) {
      explicit = {
        ...firstInfo,
        rest: headings.slice(1).join(' — ').replace(/\.$/, '').trim(),
      };
      rawHeading = `${headings[0]} ${headings.slice(1).join(' ')}`;
    } else {
      rawHeading = headings.join(' — ');
      explicit = infoOf(rawHeading) || infoOf(headings[0]);
    }
  } else if (headings.length === 1) {
    rawHeading = headings[0];
    explicit = infoOf(rawHeading);
  }

  if (!explicit && cleanToc) {
    explicit = parseExplicitChapterInfo(cleanToc);
  }

  let title = '';
  let label = '';
  let explicitNumber = null;

  if (explicit) {
    explicitNumber = explicit.inWords ? null : explicit.number;   // the names of texts count only what is counted in figures, as they always did
    label = explicit.label;
    if (explicit.rest) {
      title = explicit.rest;
    } else if (cleanToc) {
      const tocInfo = parseExplicitChapterInfo(cleanToc);
      if (tocInfo && tocInfo.rest) {
        title = tocInfo.rest;
      } else if (headings.length > 0 && cleanToc.toLowerCase().endsWith(headings[0].toLowerCase()) && cleanToc.length > headings[0].length + 4) {
        // TOC entry prepended an illustration caption before "CHAPTER II"; keep clean explicit label.
        title = explicit.label;
      } else {
        title = cleanToc;
      }
    } else {
      title = explicit.label;
    }
  } else {
    title = cleanHeadingTitle((sec.heads?.[0]?.partHeading && headings.length >= 2 ? headings.join(' · ') : headings[0]) || cleanToc || '');
    if (!title) {
      // Name short quoted opening sections "Epigraph" instead of "Section 1"
      const bodyTextBlocks = (sec.bodyItems || []).filter((it) => it.kind !== 'fn-inline' && it.kind !== 'break');
      const totalW = bodyTextBlocks.reduce((s, b) => s + countTextWords(b.text), 0);
      const [, itself] = /^\[?\s*(transcriber[’']?s?\s+notes?)\b/i.exec(bodyTextBlocks[0]?.text || '') || [];
      if (itself) {
        title = itself;
      } else if (fallbackIndex === 1 && bodyTextBlocks.length <= 2 && totalW > 0 && totalW <= 90) {
        title = 'Epigraph';
      } else {
        title = `Section ${fallbackIndex}`;
      }
    }
    label = '';
  }

  if (tellsOtherEditions(sec)) title = 'Other editions';
  title = cleanHeadingTitle(title) || `Section ${fallbackIndex}`;
  return { title, label, explicitNumber };
}

// ---------- Main EPUB Import Functions ----------

export async function importEpubBuffer(archiveDir, buffer, filename = 'book.epub', options = {}) {
  if (!archiveDir || typeof archiveDir !== 'string') {
    throw httpError(400, 'Archive directory is required.');
  }
  const buf = Buffer.isBuffer(buffer) ? buffer : Buffer.from(buffer || '');
  if (buf.length === 0) {
    throw httpError(400, 'The file is empty.');
  }
  if (buf.length > IMPORT_LIMITS.maxArchiveBytes) {
    throw httpError(413, 'EPUB archive exceeds the maximum allowed size.');
  }
  if (!hasZipMagic(buf)) {
    throw httpError(400, 'This file is damaged, or is not really an EPUB.');
  }

  let zip;
  try {
    zip = new AdmZip(buf);
  } catch {
    throw httpError(400, 'This file is damaged, or is not really an EPUB.');
  }

  validateEpubZip(buf, zip);

  // 1. Read META-INF/container.xml
  const containerXml = readZipText(zip, 'META-INF/container.xml');
  if (!containerXml) {
    throw httpError(400, 'This file is damaged, or is not really an EPUB.');
  }
  assertSafeXml(containerXml, 'META-INF/container.xml');

  let containerParsed;
  try {
    containerParsed = xmlParser.parse(containerXml);
  } catch {
    throw httpError(400, 'This file is damaged, or is not really an EPUB.');
  }

  const rootfiles = toArray(containerParsed?.container?.rootfiles?.rootfile);
  const opfRoot =
    rootfiles.find((r) => r?.['@_media-type'] === 'application/oebps-package+xml') ||
    rootfiles[0];
  const opfPath = opfRoot?.['@_full-path'];
  if (!opfPath) {
    throw httpError(400, 'This file is damaged, or is not really an EPUB.');
  }
  assertSafeZipEntryPath(opfPath, 'OPF package path');

  // 2. Parse OPF XML
  const opfXml = readZipText(zip, opfPath);
  if (!opfXml) {
    throw httpError(400, 'EPUB package file is missing from the archive.');
  }
  assertSafeXml(opfXml, opfPath);

  let opfParsed;
  try {
    opfParsed = xmlParser.parse(opfXml);
  } catch {
    throw httpError(400, 'Could not read the EPUB package metadata.');
  }

  const pkg = opfParsed?.package || opfParsed?.['opf:package'] || Object.values(opfParsed || {})[0];
  if (!pkg) {
    throw httpError(400, 'EPUB package root element is missing.');
  }

  const opfBaseDir = path.posix.dirname(normalizeZipPath(opfPath));
  const opfDir = opfBaseDir === '.' ? '' : opfBaseDir;

  // Metadata
  const metaNode = pkg.metadata || pkg['opf:metadata'] || {};
  const refinesMap = parseRefinesMap(metaNode);
  const { title, subtitle } = parseOpfTitles(metaNode, refinesMap, filename);
  const short = parseShortTitle(title);
  const { author, authorSort, translator } = parseOpfCreators(metaNode, refinesMap);
  const { year, yearLabel } = parseOriginalPublicationYear(metaNode);
  const rawLang = extractXmlText(getMetadataField(metaNode, 'language'));
  const language = normalizeLanguage(rawLang);
  const subjects = [...new Set(extractXmlTextList(getMetadataField(metaNode, 'subject')).map(collapseProseWhitespace).filter(Boolean))];
  const description = extractOpfDescriptionFromXml(opfXml) || cleanDescription(extractXmlTextList(getMetadataField(metaNode, 'description')));
  // A Kindle file is read as the EPUB it would be: what is kept and compared is the file itself.
  const source = options.source || { buffer: buf, format: 'epub' };
  const sourceHash = computeSourceHash(source.buffer);
  const baseSlug = options.workSlugOverride || makeWorkSlug(short, title, filename, sourceHash);
  const { workSlug, workId } = await resolveAvailableWorkId(archiveDir, baseSlug, sourceHash, options);

  // Manifest + CSS hints
  const manifestNode = pkg.manifest || pkg['opf:manifest'] || {};
  const manifest = new Map();
  const manifestByPath = new Map();
  const mediaTypesByPath = new Map();
  let navFullPath = null;
  let ncxFullPath = null;
  const cssHints = createEmptyCssHints();

  for (const item of toArray(manifestNode.item ?? manifestNode['opf:item'])) {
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
    manifestByPath.set(fullPath.toLowerCase(), entry);
    if (fullPath && mediaType) {
      mediaTypesByPath.set(normalizeZipPath(fullPath).toLowerCase(), mediaType);
    }

    if (properties.split(/\s+/).includes('nav')) navFullPath = fullPath;
    if (mediaType === 'application/x-dtbncx+xml') ncxFullPath = fullPath;
    if (mediaType === 'text/css' || fullPath.toLowerCase().endsWith('.css')) {
      const css = readZipText(zip, fullPath);
      if (css) parseCssHints(css, cssHints);
    }
  }

  // Validate all archive entries for oversized/pixel-flood images and hostile SVG XML/PIs
  // (using magic bytes, content sniffing, extensions, and declared manifest media-types).
  validateEpubImages(zip, {}, { mediaTypesByPath, allowSanitizableSvg: true });

  // Spine
  const spineNode = pkg.spine || pkg['opf:spine'] || {};
  const spineDir = String(spineNode?.['@_page-progression-direction'] || '').trim().toLowerCase();
  const spineTocId = spineNode?.['@_toc'];
  if (!ncxFullPath && spineTocId && manifest.has(spineTocId)) {
    ncxFullPath = manifest.get(spineTocId).fullPath;
  }

  const rawSpineRefs = toArray(spineNode.itemref ?? spineNode['opf:itemref']);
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
    throw httpError(400, 'EPUB has no readable chapters in its spine.');
  }

  // Fail clearly on DRM-encrypted EPUBs before reading spine chapters
  assertNotDrmEncrypted(zip, spineItems.map((s) => s.fullPath));

  // Parse TOC (NCX + EPUB 3 Nav), Landmarks & Guide
  const ncxData = ncxFullPath ? parseNcxToc(zip, ncxFullPath) : { flat: [], tree: [] };
  const navData = navFullPath ? parseEpub3Nav(zip, navFullPath) : { toc: { flat: [], tree: [] }, landmarks: [] };
  const chosenToc = navData.toc.flat.length >= ncxData.flat.length ? navData.toc : ncxData;
  const guideRefs = parseOpfGuide(pkg, opfDir);
  const landmarks = navData.landmarks;

  // Cover extraction + edge spine colour
  const coverImg = extractCoverImage(zip, metaNode, manifest, guideRefs, landmarks);
  const coverEdge = coverImg ? extractCoverEdgeColor(coverImg.buffer, coverImg.ext) : null;
  const coverSpineColor = coverEdge?.color || (coverImg && !coverEdge?.decoded ? extractDominantSpineColor(coverImg.buffer, coverImg.ext) : null);

  // Build path-level landmark flags
  const pathFlags = new Map();
  const markPathFlag = (p, key) => {
    if (!p) return;
    const k = p.toLowerCase();
    if (!pathFlags.has(k)) pathFlags.set(k, {});
    pathFlags.get(k)[key] = true;
  };

  let bodymatterPath = null;
  let bodymatterFrag = '';
  for (const l of landmarks) {
    if (l.types.includes('bodymatter') && !bodymatterPath) {
      bodymatterPath = l.fullPath.toLowerCase();
      bodymatterFrag = l.fragment || '';
    }
    if (l.types.includes('cover')) markPathFlag(l.fullPath, 'isCover');
    if (l.types.includes('toc')) markPathFlag(l.fullPath, 'isToc');
    if (l.types.some((t) => /^(copyright-page|colophon|imprint|titlepage|halftitlepage|backmatter)$/.test(t))) {
      markPathFlag(l.fullPath, 'isBackBoilerplate');
    }
    if (l.types.some((t) => /^(endnotes|rearnotes|footnotes)$/.test(t))) {
      markPathFlag(l.fullPath, 'isEndnotesDoc');
    }
  }
  for (const g of guideRefs) {
    if (g.type === 'text' && !bodymatterPath) {
      bodymatterPath = g.fullPath.toLowerCase();
      bodymatterFrag = g.fragment || '';
    }
    if (g.type === 'cover') markPathFlag(g.fullPath, 'isCover');
    if (g.type === 'toc') markPathFlag(g.fullPath, 'isToc');
    if (/^(copyright-page|colophon|title-page|imprint)$/.test(g.type)) {
      markPathFlag(g.fullPath, 'isBackBoilerplate');
    }
    if (g.type === 'notes') markPathFlag(g.fullPath, 'isEndnotesDoc');
  }

  // Asset extraction callback (deduplicates images by normalized zip path)
  const assetCache = new Map(); // zipPathLower -> { src, width, height, filename }
  const extractedAssets = [];
  const resolveImage = (rawSrc, sourcePath) => {
    if (!rawSrc || isIgnoredExternalUri(rawSrc)) return null;
    const baseDir = sourcePath ? path.posix.dirname(sourcePath) : opfDir;
    const fullPath = picturePath(baseDir === '.' ? '' : baseDir, rawSrc);
    if (!fullPath) return null;
    const key = fullPath.toLowerCase();
    if (assetCache.has(key)) return assetCache.get(key);
    const rawBuf = readZipBuffer(zip, fullPath);
    if (!rawBuf) {
      assetCache.set(key, null);
      return null;
    }
    const manifestItem = manifestByPath.get(key);
    const checked = inspectAndSanitizeImage(rawBuf, manifestItem?.mediaType || '', fullPath);
    if (!checked) {
      assetCache.set(key, null);
      return null;
    }
    // Skip tiny 1x1 tracking/spacer pixels
    if (checked.width && checked.height && checked.width <= 2 && checked.height <= 2) {
      assetCache.set(key, null);
      return null;
    }
    const assetFilename = sanitizeAssetFilename(fullPath, extractedAssets.length + 1, checked.ext);
    extractedAssets.push({ filename: assetFilename, buffer: checked.buffer });
    const info = {
      src: `assets/${assetFilename}`,
      width: checked.width,
      height: checked.height,
      filename: assetFilename,
    };
    assetCache.set(key, info);
    return info;
  };

  // Map TOC entries by file
  const tocByFile = new Map();
  for (const te of chosenToc.flat) {
    if (!te.fullPath) continue;
    const key = te.fullPath.toLowerCase();
    if (!tocByFile.has(key)) tocByFile.set(key, []);
    tocByFile.get(key).push(te);
  }

  // 3. First pass: extract every spine document and build cross-file footnote index
  const extractedDocs = [];
  const globalFnByFileFrag = new Map(); // `${filePathLower}#${frag}` -> fnEntry
  const globalFnByFrag = new Map();     // frag -> fnEntry (fallback when unique)
  const allBoilerplateTexts = [];
  let totalParsedHtmlBytes = 0;
  const extractionBudget = {
    blocks: 0,
    chars: 0,
    maxBlocks: IMPORT_LIMITS.maxExtractedBlocks,
    maxChars: IMPORT_LIMITS.maxExtractedChars,
  };

  // A note may stand in another file than the words that call it.
  const noteCalls = new Map();
  let calledBytes = 0;
  for (const { fullPath } of spineItems) {
    const html = readZipText(zip, fullPath) || '';
    if ((calledBytes += Buffer.byteLength(html, 'utf8')) > IMPORT_LIMITS.maxTotalParsedHtmlBytes) break;   // said below
    collectNoteCalls(html, fullPath, noteCalls);
  }

  // How often a word stands in the book, counted when a first letter that stands apart is met.
  let counted = null;
  const timesInBook = (word) => {
    if (!counted) {
      counted = new Map(); let bytes = 0;
      for (const { fullPath } of spineItems) {
        const html = readZipText(zip, fullPath) || ''; if ((bytes += Buffer.byteLength(html, 'utf8')) > IMPORT_LIMITS.maxTotalParsedHtmlBytes) break;
        const said = html.replace(/<(head|style|script)\b[\s\S]*?<\/\1>/gi, ' ').replace(/<\/?(?:div|p|h\d|li|td|th|tr|br|dt|dd|blockquote|section)\b[^>]*>/gi, ' ').replace(/<[^>]*>/g, '').replace(/&(?:rsquo|#8217|#x2019);/gi, '’').replace(/&#?\w+;/g, ' ');
        for (const [w] of said.toLowerCase().matchAll(/[\p{L}’']+/gu)) counted.set(w, (counted.get(w) || 0) + 1);
      }
    }
    return counted.get(word.toLowerCase()) || 0;
  };
  const isWord = /^eng?\b/i.test(rawLang || '') ? (word) => lookup(word).length > 0 : () => true;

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
    const docData = extractHtmlDocument(html, {
      sourcePath: spineItem.fullPath,
      cssHints,
      resolveImage,
      defaultDir: spineDir === 'rtl' ? 'rtl' : '',
      defaultLang: rawLang,
      budget: extractionBudget,
      lists: true,
      noteCalls,
      timesInBook,
      isWord,
    });
    for (const bt of docData.boilerplateTexts) {
      allBoilerplateTexts.push(bt);
    }

    const pathLower = spineItem.fullPath.toLowerCase();
    for (const fn of docData.footnoteEntries) {
      for (const aid of fn.allIds) {
        globalFnByFileFrag.set(`${pathLower}#${aid}`, fn);
        if (!globalFnByFrag.has(aid)) globalFnByFrag.set(aid, fn);
      }
    }

    // Check if document itself is marked via body epub:type
    const flags = { ...(pathFlags.get(pathLower) || {}) };
    if (docData.bodyEpubTypes.some((t) => /^(copyright-page|colophon|imprint|titlepage|halftitlepage)$/.test(t))) {
      flags.isBackBoilerplate = true;
    }
    if (docData.bodyEpubTypes.includes('cover')) flags.isCover = true;
    if (docData.bodyEpubTypes.includes('toc')) flags.isToc = true;
    if (docData.bodyEpubTypes.includes('dedication')) flags.isDedication = true;
    if (
      docData.bodyEpubTypes.some((t) => /^(endnotes|rearnotes|footnotes)$/.test(t)) ||
      /(?:^|\/)(?:endnotes|footnotes|rearnotes)\b/i.test(pathLower)
    ) {
      flags.isEndnotesDoc = true;
    }

    // A novel exported here has a separate title leaf, even without a byline.
    // Its chapter number and name are the two lines of a single heading.
    if (docData.bodyClasses.includes('novel-title-page') && docData.items[0]?.kind === 'h') flags.titleLeaf = true;
    if (docData.bodyClasses.includes('novel-chapter')) {
      const first = docData.items.findIndex(it => it.kind !== 'chapter-marker');
      const number = docData.items[first];
      if (number?.kind === 'p' && /^Chapter \d+$/.test(number.text) && docData.items[first + 1]?.kind === 'h') {
        Object.assign(number, { kind:'h', tag:'h1', level:1 });
      }
    }
    extractedDocs.push({ spineItem, docData, flags });
  }

  // What a heading says without the caption of the picture in it: the contents of the file have both in one line.
  const ownWords = new Map();   // file#name -> what the contents call it, whatever they say, or only where they have the mark of a note in it: { text, was }
  for (const { spineItem, docData } of extractedDocs) for (const it of docData.items) if (it.captioned) for (const id of it.ids || []) ownWords.set(`${spineItem.fullPath.toLowerCase()}#${id}`, { text: it.text });
  // The mark of a note in a title is no part of the title, here or in the contents; the note stands by the first words below. A heading
  // that stays on the page, within its chapter, keeps its mark there (`whole`).
  for (const { spineItem, docData } of extractedDocs) for (let i = docData.items.length - 1; i >= 0; i--) {
    const it = docData.items[i], file = spineItem.fullPath.toLowerCase();
    if (it.kind !== 'h' || !it.fnHrefs?.length) continue;
    const marks = it.fnHrefs.map((ref) => ({ ...ref, entry: globalFnByFileFrag.get(`${(ref.targetPath || file).toLowerCase()}#${ref.frag}`) }))
      .filter((r) => r.entry && (r.canStripMarker || (r.entry.called && r.mark === r.entry.mark)) && r.markerEnd > r.markerStart).sort((a, b) => b.markerStart - a.markerStart);
    if (!marks.length) continue;
    const ranges = ['em', 'strong', 'sc', 'u', 'mark', 'strike', 'sup', 'sub', '_code', 'ruby'].filter((k) => it[k]), own = (list) => (list || []).map((r) => [...r]), was = it.text;
    it.whole = { text: was, fnHrefs: it.fnHrefs, ...Object.fromEntries(ranges.map((k) => [k, it[k]])) };
    for (const k of ranges) it[k] = own(it[k]);
    withoutMarks(it, marks); it.fnHrefs = [];
    for (const id of it.ids || []) ownWords.set(`${file}#${id}`, { text: it.text, was });
    if (docData.items.find((x) => x.kind === 'h') === it) ownWords.set(`${file}#`, { text: it.text, was });
    // A note at the foot of the same file comes here from there: it belongs to the chapter whose title calls it.
    const entries = [...new Set(marks.map((r) => r.entry))].reverse();
    docData.items = docData.items.filter((x) => !(x.kind === 'fn-inline' && entries.includes(x.fnEntry)));
    let at = docData.items.indexOf(it) + 1; while (docData.items[at]?.kind === 'h') at++;
    docData.items.splice(at, 0, ...entries.map((fnEntry) => ({ kind: 'fn-inline', fnEntry, of: it })));
  }
  const called = (file, name, label) => {
    const own = ownWords.get(`${file}#${name || ''}`), said = String(label || '').trim();
    return !own ? label : !own.was || lettersOf(own.was) === lettersOf(said) ? own.text : said.toLowerCase().endsWith(own.was.toLowerCase()) ? said.slice(0, -own.was.length) + own.text : label;
  };
  captionsUnderPictures(extractedDocs.map((d) => d.docData));
  const ledTo = new Map([...tocByFile].map(([file, entries]) => [file, new Set(entries.map((e) => e.fragment || ''))]));
  const plainLines = chaptersInPlainLines(extractedDocs, (file) => ledTo.get(file))
    || chaptersInBoldLines(extractedDocs, chosenToc.flat.length)
    || chaptersInEastLines(extractedDocs, chosenToc.flat.length)
    || chaptersUnderDrawnTitles(extractedDocs)
    || promotePlainChaptersInEpubDocs(extractedDocs, {
      title: title || '',
      author: author || '',
      subjects: subjects || [],
      tocCount: chosenToc.flat.length,
    });

  // 4. Split documents into sections, merging spine-chunk continuations
  let rawSections = [];
  let passedBodymatter = !bodymatterPath;
  const endnotesOnlyDocs = new Set();
  let wordsSoFar = 0;

  for (const { spineItem, docData, flags } of extractedDocs) {
    const pathLower = spineItem.fullPath.toLowerCase();
    if (bodymatterPath && pathLower === bodymatterPath) {
      passedBodymatter = true;
    }
    // If this document is purely an endnotes file (has footnotes extracted and almost no body blocks),
    // track it separately so referenced notes go to their chapters instead of creating a duplicate chapter.
    const nonFnBlocks = docData.items.filter((it) => it.kind !== 'h' && it.kind !== 'fn-inline' && it.kind !== 'chapter-marker' && it.kind !== 'break' && it.kind !== 'list');
    if (flags.isEndnotesDoc && docData.footnoteEntries.length > 0 && nonFnBlocks.length === 0) {
      endnotesOnlyDocs.add(pathLower);
      continue;
    }

    const fileToc = (tocByFile.get(pathLower) || []).filter((te) => !(te.fragment ? docData.noteHeads.ids.has(te.fragment) : docData.noteHeads.texts.has(sameTitle(te.label))))
      .map((te) => ({ ...te, label: called(pathLower, te.fragment, te.label) }));
    const sections = splitDocumentIntoSections(docData, spineItem.fullPath, fileToc, flags, wordsSoFar);
    wordsSoFar += wordsIn(docData.items);
    for (let si = 0; si < sections.length; si++) {
      const sec = sections[si];
      sec.isBeforeBodymatter = !passedBodymatter;
      if (plainLines && sec.leadingHeadings.length && (VAGUE_RE.test(cleanHeadingTitle(sec.tocTitle)) || (sec.tocTitle && sameTitle(sec.tocTitle) === sameTitle(title)))) sec.tocTitle = '';
      const index = rawSections.at(-1), within = inIndex(sec), goesOn = within && index && isIndex(index);
      if (within && !goesOn) {   // the first words of an index whose title has a leaf to itself
        const at = sec.tocAncestors.findIndex((a) => INDEX_RE.test(cleanHeadingTitle(a)));
        Object.assign(sec, { bodyItems: [...sec.leadingHeadings.map(asWord), ...sec.bodyItems], leadingHeadings: [], heads: [], tocTitle: sec.tocAncestors[at], tocAncestors: sec.tocAncestors.slice(0, at), tocDepth: at });
      }
      if (goesOn) {
        index.bodyItems.push(...sec.leadingHeadings.map(asWord), ...sec.bodyItems);
        for (const id of sec.matchedFrags) index.matchedFrags.add(id);
      } else if (
        si === 0 &&
        rawSections.length > 0 &&
        sec.leadingHeadings.length === 0 &&
        !sec.tocTitle &&
        !flags.isBackBoilerplate &&
        !rawSections[rawSections.length - 1].metaFlags?.isBackBoilerplate
      ) {
        const prev = rawSections[rawSections.length - 1];
        for (const bi of sec.bodyItems) prev.bodyItems.push(bi);
        for (const [k, v] of sec.footnoteById.entries()) {
          if (!prev.footnoteById.has(k)) prev.footnoteById.set(k, v);
        }
        for (const fe of sec.footnoteEntries) prev.footnoteEntries.push(fe);
      } else {
        rawSections.push(sec);
      }
    }
  }

  for (const sec of rawSections) if (isIndex(sec)) {   // "Index", and under it "A": this is its first word
    const own = sec.leadingHeadings.findIndex((t) => INDEX_RE.test(cleanHeadingTitle(t))), from = own < 0 ? sec.leadingHeadings.findIndex((t) => t.trim().length <= 3) : own + 1;
    const words = from < 0 ? [] : sec.leadingHeadings.splice(from); if (words.length) sec.heads?.splice(from);
    sec.bodyItems = entriesOf([...words.map(asWord), ...sec.bodyItems]);
  }
  // "Rideau.", "Fin": what the book closes with, set as a heading over nothing, belongs to the words before it.
  const spoken = extractedDocs.flatMap(({ docData, flags }) => (flags.isBackBoilerplate || flags.isToc || flags.isCover ? [] : docData.items.filter((it) => it.kind !== 'break' && it.kind !== 'fn-inline'))), closing = spoken.at(-1);
  if (closing?.kind === 'h' && spoken.at(-2)?.kind !== 'h' && CLOSING_RE.test(closing.text.trim()) && !rawSections.some((sec) => sec.bodyItems.includes(closing))) rawSections.at(-1)?.bodyItems.push({ ...closing, ids: [] });
  if (rawSections.length === 0) {
    throw httpError(400, 'No readable text could be extracted from this EPUB.');
  }
  rawSections = joinPieces(rawSections);

  // 5. Partition into main body sections (first real page first!) vs backmatter (licences, transcriber's notes, colophons kept at the end!)
  const bodySections = [];
  const backSections = [];
  let seenRealBody = false;

  for (const sec of rawSections) {
    const isBefore = !seenRealBody && (bodymatterPath ? sec.isBeforeBodymatter : true);
    const matter = sec.metaFlags?.titleLeaf ? 'body' : classifySectionMatter(sec, title, author, {
      isBeforeBodymatter: isBefore,
      metaFlags: sec.metaFlags || {},
    });
    sec.matter = matter;
    if (matter === 'back') {
      backSections.push(sec);
    } else {
      seenRealBody = true;
      bodySections.push(sec);
    }
  }

  // Never empty out a book if every section was classified as backmatter
  const orderedSections = bodySections.length > 0
    ? [...bodySections, ...backSections]
    : rawSections.map((s) => ({ ...s, matter: 'body' }));

  // Append collected Project Gutenberg header/footer licence text as a clean backmatter section at the end
  if (allBoilerplateTexts.length > 0) {
    const uniqueBoiler = [];
    const seenBoiler = new Set();
    for (const bt of allBoilerplateTexts) {
      const key = bt.slice(0, 120).toLowerCase();
      if (!seenBoiler.has(key)) {
        seenBoiler.add(key);
        uniqueBoiler.push(bt);
      }
    }
    if (uniqueBoiler.length > 0) {
      orderedSections.push({
        fullPath: '__backmatter_licence__',
        tocEntry: null,
        tocTitle: 'Edition & Licence',
        tocDepth: 0,
        tocAncestors: [],
        matchedFrags: new Set(),
        leadingHeadings: ['Edition & Licence'],
        bodyItems: uniqueBoiler.map((t) => ({ kind: 'p', text: t, em: [], strong: [], sc: [], ids: [], fnHrefs: [] })),
        footnoteById: new Map(),
        footnoteEntries: [],
        docDir: '',
        docLang: rawLang,
        matter: 'back',
      });
    }
  }

  // 6. Derive chapter headings & build unique IDs while strictly preserving reading order in filenames (001.json, 002.json, ...)
  const its = titleOf(title, author), own = halfTitles(orderedSections, its), levels = orderedSections.filter((s) => s.heads?.length && !its.own(s.heads[0].text)).map((s) => s.heads[0].level), usual = [...new Set(levels)].find((l) => levels.filter((x) => x === l).length * 2 > levels.length);
  const first = orderedSections.find((s) => s.matter !== 'back' && wordsIn(s.bodyItems) >= 100);
  for (const [sec, is] of orderedSections.map((s) => [s, own(s)])) if (!sec.metaFlags?.titleLeaf) withoutHalfTitle(sec, is, { title: its, usual, first: sec === first });
  const headingsInfo = orderedSections.map((sec, idx) => sec.metaFlags?.titleLeaf ? { title: sec.leadingHeadings[0] || title, label: '', explicitNumber: null } : deriveChapterHeading(sec, idx + 1));
  orderedSections.forEach((sec, i) => { const more = unsaidHeadings(sec, headingsInfo[i]); if (more.length) sec.bodyItems = [...more, ...sec.bodyItems]; });

  // Decide whether body chapters use explicit chapter numbers for their IDs (e.g. t-moby-dick-42)
  const bodyCount = bodySections.length > 0 ? bodySections.length : orderedSections.length;
  const explicitBodyIndices = [];
  for (let i = 0; i < bodyCount; i++) {
    if (headingsInfo[i].explicitNumber !== null) explicitBodyIndices.push(i);
  }
  const firstExplicitIdx = explicitBodyIndices.length > 0 ? explicitBodyIndices[0] : -1;
  const remainingAfterFirst = firstExplicitIdx >= 0 ? bodyCount - firstExplicitIdx : 0;
  const useExplicitIds =
    explicitBodyIndices.length >= 3 &&
    firstExplicitIdx >= 0 &&
    firstExplicitIdx <= Math.min(10, Math.floor(bodyCount * 0.35)) &&
    explicitBodyIndices.length / Math.max(1, remainingAfterFirst) >= 0.5 &&
    headingsInfo.slice(0, bodyCount).some((h) => h.explicitNumber === 1 || h.explicitNumber === 2);

  const reservedNums = new Set();
  if (useExplicitIds) {
    for (let i = firstExplicitIdx; i < bodyCount; i++) {
      const n = headingsInfo[i].explicitNumber;
      if (n !== null && !reservedNums.has(n)) reservedNums.add(n);
    }
  }

  const usedIds = new Set();
  const usedNumbers = new Set();
  let maxNumber = 0;
  let preCount = 0;
  let backCount = 0;
  let seqNum = 0;

  const referencedGlobalFns = new Set();
  const builtTexts = [];
  const sectionToTextId = new Map();
  const fileFragToTextId = new Map();
  const noteHeads = new Set(extractedDocs.flatMap(({ spineItem, docData }) => [...docData.noteHeads.ids].map((id) => `${spineItem.fullPath.toLowerCase()}#${id}`)));
  // Notes that are called from somewhere stand where they are called, and nowhere else.
  const calledSomewhere = new Set();
  for (const { spineItem, docData } of extractedDocs) {
    for (const ref of docData.items.flatMap((it) => (it.kind !== 'h' && it.fnHrefs) || [])) {   // a title keeps no mark: its note stays by the words below it
      const entry = globalFnByFileFrag.get(`${(ref.targetPath || spineItem.fullPath).toLowerCase()}#${ref.frag}`);
      if (entry) calledSomewhere.add(entry);
    }
  }
  const noteCalled = ({ targetPath, frag }) => globalFnByFileFrag.get(`${(targetPath || '').toLowerCase()}#${frag}`);
  const inTitles = new Set(extractedDocs.flatMap(({ docData }) => docData.items.filter((it) => it.kind === 'fn-inline' && it.of).map((it) => it.fnEntry)));   // these stay by their chapter
  const byNotes = new Set(extractedDocs.flatMap(({ docData }) => docData.footnoteEntries.flatMap((fn) => fn.calls || [])).map(noteCalled).filter((entry) => entry && !calledSomewhere.has(entry) && !inTitles.has(entry)));   // called by other notes only
  for (const entry of byNotes) calledSomewhere.add(entry);
  const fileFirstTextId = new Map();
  let totalWords = 0;
  let overallRtlChars = 0;
  let overallTotalBlocks = 0;

  for (let i = 0; i < orderedSections.length; i++) {
    const sec = orderedSections[i];
    const info = headingsInfo[i];
    const isBack = sec.matter === 'back';

    let textId;
    let chapN;

    if (isBack) {
      backCount++;
      chapN = i + 1;
      textId = `t-${workSlug}-end-${backCount}`;
    } else if (useExplicitIds) {
      if (i < firstExplicitIdx && info.explicitNumber === null) {
        preCount++;
        chapN = 0;
        textId = `t-${workSlug}-pre-${preCount}`;
      } else if (info.explicitNumber !== null && !usedNumbers.has(info.explicitNumber)) {
        chapN = info.explicitNumber;
        usedNumbers.add(chapN);
        if (chapN > maxNumber) maxNumber = chapN;
        textId = `t-${workSlug}-${chapN}`;
      } else {
        let candidate = maxNumber + 1;
        while (usedNumbers.has(candidate) || reservedNums.has(candidate)) candidate++;
        chapN = candidate;
        usedNumbers.add(chapN);
        if (chapN > maxNumber) maxNumber = chapN;
        textId = `t-${workSlug}-${chapN}`;
      }
    } else {
      seqNum++;
      chapN = seqNum;
      usedNumbers.add(chapN);
      textId = `t-${workSlug}-${chapN}`;
    }

    let suffix = 2;
    const baseTextId = textId;
    while (usedIds.has(textId)) {
      textId = `${baseTextId}-${suffix++}`;
    }
    usedIds.add(textId);

    // Filename ALWAYS follows sequential reading order so archive.mjs naturalSort never scrambles chapters!
    const fileStem = String(i + 1).padStart(3, '0');

    // Track TOC mapping
    sectionToTextId.set(sec, textId);
    const pLower = (sec.fullPath || '').toLowerCase();
    if (!fileFirstTextId.has(pLower)) fileFirstTextId.set(pLower, textId);
    for (const frag of sec.matchedFrags || []) {
      if (!fileFragToTextId.has(`${pLower}#${frag}`)) {
        fileFragToTextId.set(`${pLower}#${frag}`, textId);
      }
    }

    // Build blocks & footnotes (with exact UTF-16 refs[{at, id, mark}]!)
    const blocks = [];
    const orderedFnEntries = []; // { entry, blockId }
    const fnEntryToId = new Map();
    const blockPendingRefs = new Map(); // blockId -> [{ at, entry, mark }]
    const sectionInlineFns = [];
    let poemLineNum = 0;

    const getOrRegisterFn = (entry, callingBlockId) => {
      if (fnEntryToId.has(entry)) return fnEntryToId.get(entry);
      const fnId = `${textId}:fn${orderedFnEntries.length + 1}`;
      fnEntryToId.set(entry, fnId);
      orderedFnEntries.push({ entry, blockId: callingBlockId, fnId });
      referencedGlobalFns.add(entry);
      return fnId;
    };

    const onPage = new Set(sec.bodyItems.filter((it) => it.kind === 'h' && it.whole));
    if (onPage.size) sec.bodyItems = sec.bodyItems.filter((it) => !onPage.has(it.of)).map((it) => (onPage.has(it) ? { ...it, ...it.whole } : it));
    for (let bi = 0; bi < sec.bodyItems.length; bi++) {
      const item = sec.bodyItems[bi];
      if (item.kind === 'fn-inline') {
        const prevBlockId = blocks.length > 0 ? blocks[blocks.length - 1].id : `${textId}:1`;
        sectionInlineFns.push({ entry: item.fnEntry, fallbackBlockId: prevBlockId });
        continue;
      }

      // Plain-paragraph inline asterisk/dagger footnotes (common in older PG EPUBs like Moby-Dick)
      if (item.kind === 'p' && blocks.length > 0) {
        const prevBlock = blocks[blocks.length - 1];
        const markerMatch = prevBlock.kind === 'p' && prevBlock.text.match(/(\*|†|‡)\s*$/);
        if (markerMatch) {
          const mark = markerMatch[1];
          if (item.text.startsWith(mark) && item.text.length > mark.length + 8 && !item.text.startsWith(mark + mark)) {
            const fnBody = item.text.slice(mark.length).trim();
            if (fnBody) {
              // Strip the printed trailing mark from prevBlock.text and record its exact offset in refs!
              const newPrevText = prevBlock.text.slice(0, prevBlock.text.length - markerMatch[0].length).trimEnd();
              const atPos = newPrevText.length;
              prevBlock.text = newPrevText;
              const syntheticEntry = {
                htmlId: '',
                allIds: [],
                mark,
                paragraphs: [fnBody],
              };
              const fnId = getOrRegisterFn(syntheticEntry, prevBlock.id);
              if (!prevBlock.refs) prevBlock.refs = [];
              prevBlock.refs.push({ at: atPos, id: fnId, mark });
              if (!prevBlock.fn) prevBlock.fn = [];
              if (!prevBlock.fn.includes(fnId)) prevBlock.fn.push(fnId);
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
        text: item.text || '',
      };

      if (item.kind === 'h') {
        block.type = 'heading';
        block.level = item.level || 2;
      } else if (item.kind === 'break') {
        block.type = 'break';
        poemLineNum = 0;
      } else if (item.kind === 'verse') {
        block.type = 'stanza';
        const lineObjs = item.lines || item.text.split('\n').map((t) => ({ text: t, indent: 0 }));
        block.lines = lineObjs.map((l) => {
          poemLineNum++;
          return {
            n: poemLineNum,
            text: l.text,
            ...(l.indent ? { indent: l.indent } : {}),
          };
        });
      } else if (item.kind === 'image') {
        block.type = 'image';
        block.src = item.src;
        if (item.width) block.width = item.width;
        if (item.height) block.height = item.height;
        if (item.alt) block.alt = item.alt;
        if (item.caption) block.caption = item.caption;
        poemLineNum = 0;
      } else if (item.kind === 'table') {
        block.type = 'table';
        if (item.caption) block.caption = item.caption;
        block.headers = item.headers || [];
        block.rows = item.rows || [];
        poemLineNum = 0;
      } else if (item.kind === 'letter') {
        block.type = 'letter';
        if (item.dateline) block.dateline = item.dateline;
        if (item.salutation) block.salutation = item.salutation;
        if (item.paragraphs) block.paragraphs = item.paragraphs;
        if (item.signature) block.signature = item.signature;
        if (item.postscript) block.postscript = item.postscript;
        poemLineNum = 0;
      } else if (item.kind === 'quote') {
        block.type = 'quote';
        if (item.attribution) block.attribution = item.attribution;
        poemLineNum = 0;
      } else {
        block.type = 'para';
        poemLineNum = 0;
      }

      if (item.em && item.em.length) block.em = item.em;
      if (item.strong && item.strong.length) block.strong = item.strong;
      for (const key of ['sc', 'u', 'mark', 'strike', 'sup', 'sub', '_code']) if (item[key]?.length) block[key] = item[key];
      if (item.ruby && item.ruby.length) block.ruby = item.ruby;
      if (item.dropcap) block.dropcap = item.dropcap;
      if (item.dir) block.dir = item.dir;
      if (item.lang) block.lang = item.lang;
      if (item.pageLabel) block.pageLabel = item.pageLabel;
      if (item.endsSoftHyphen) block._endsSoftHyphen = true;
      if (item.lineHyphenAt && item.lineHyphenAt.length) block._lineHyphenAt = item.lineHyphenAt;

      if (block.dir === 'rtl') overallRtlChars++;
      overallTotalBlocks++;

      // Resolve footnote hrefs (same-file first, then cross-file endnotes!).
      // Strip the printed marker from `block.text` ONLY when the reference resolves to a real footnote!
      const inWords = (item.fnHrefs || []).filter((ref) => ref.inWords);   // a table keeps the sign in its cell, and has the note
      for (const ref of inWords) { const entry = noteCalled(ref); if (entry) block.fn = [...new Set([...(block.fn || []), getOrRegisterFn(entry, blockId)])]; }
      if (item.fnHrefs && item.fnHrefs.length > inWords.length) {
        const resolvedRefs = [];
        for (const ref of item.fnHrefs) {
          const targetLower = (ref.targetPath || sec.fullPath || '').toLowerCase();
          const fnEntry =
            sec.footnoteById.get(ref.frag) ||
            globalFnByFileFrag.get(`${targetLower}#${ref.frag}`) ||
            (ref.isNoteRef ? globalFnByFrag.get(ref.frag) : null);
          if (fnEntry) {
            const fnId = getOrRegisterFn(fnEntry, blockId);
            const mark = ref.mark || fnEntry.mark || '*';
            resolvedRefs.push({
              fnId,
              mark,
              canStripMarker: Boolean(ref.canStripMarker || (fnEntry.called && ref.mark === fnEntry.mark)),
              markerStart: typeof ref.markerStart === 'number' ? ref.markerStart : (typeof ref.at === 'number' ? ref.at : block.text.length),
              markerEnd: typeof ref.markerEnd === 'number' ? ref.markerEnd : (typeof ref.at === 'number' ? ref.at : block.text.length),
            });
          }
        }

        if (resolvedRefs.length > 0) {
          // Strip resolved marker spans from right to left so all offsets stay exact
          resolvedRefs.sort((a, b) => a.markerStart - b.markerStart || a.markerEnd - b.markerEnd);
          const toRemove = resolvedRefs
            .filter((r) => r.canStripMarker && r.markerEnd > r.markerStart && r.markerEnd <= block.text.length);

          withoutMarks(block, toRemove, resolvedRefs);

          // Re-sync stanza lines if verse text had a marker stripped
          if (block.kind === 'verse' && block.lines && toRemove.length > 0) {
            const newLines = block.text.split('\n');
            block.lines = block.lines.map((l, idx) => ({ ...l, text: newLines[idx] ?? l.text }));
          }

          if (block.em) block.em = block.em.filter(([s, e]) => e > s);
          if (block.strong) block.strong = block.strong.filter(([s, e]) => e > s);
          for (const key of ['sc', 'u', 'mark', 'strike', 'sup', 'sub', '_code']) if (block[key]) {
            block[key] = block[key].filter(([s, e]) => e > s);
            if (!block[key].length) delete block[key];
          }
          if (block.em && !block.em.length) delete block.em;
          if (block.strong && !block.strong.length) delete block.strong;
          if (block.ruby) block.ruby = block.ruby.filter(([s, e]) => e > s);
          if (block.ruby && !block.ruby.length) delete block.ruby;

          block.refs = resolvedRefs.map((r) => ({
            at: Math.max(0, Math.min(block.text.length, r.markerStart)),
            id: r.fnId,
            mark: r.mark,
          }));
          block.fn = [...new Set(resolvedRefs.map((r) => r.fnId))];
        }
      }

      blocks.push(block);
    }

    // Trim leading/trailing decorative <hr> breaks and collapse consecutive breaks
    while (blocks.length && blocks[0].kind === 'break' && !blocks[0].text) {
      blocks.shift();
    }
    while (blocks.length && blocks[blocks.length - 1].kind === 'break' && !blocks[blocks.length - 1].text) {
      blocks.pop();
    }
    const compactedBlocks = [];
    for (const b of blocks) {
      if (b.kind === 'break' && compactedBlocks.length > 0 && compactedBlocks[compactedBlocks.length - 1].kind === 'break') {
        continue;
      }
      compactedBlocks.push(b);
    }
    // Renumber blocks cleanly if any leading breaks were trimmed
    if (compactedBlocks.length !== blocks.length) {
      const oldToNewId = new Map();
      blocks.length = 0;
      for (let bi = 0; bi < compactedBlocks.length; bi++) {
        const b = compactedBlocks[bi];
        const newN = bi + 1;
        const newId = `${textId}:${newN}`;
        oldToNewId.set(b.id, newId);
        b.n = newN;
        b.id = newId;
        blocks.push(b);
      }
      for (const fne of orderedFnEntries) {
        if (oldToNewId.has(fne.blockId)) fne.blockId = oldToNewId.get(fne.blockId);
      }
      for (const sfn of sectionInlineFns) {
        if (oldToNewId.has(sfn.fallbackBlockId)) sfn.fallbackBlockId = oldToNewId.get(sfn.fallbackBlockId);
      }
    }

    // Attach unreferenced inline footnotes from this section
    const blockById = new Map(blocks.map((b) => [b.id, b]));
    for (const { entry, fallbackBlockId } of sectionInlineFns) {
      if (!fnEntryToId.has(entry) && !calledSomewhere.has(entry)) {
        const fnId = getOrRegisterFn(entry, fallbackBlockId);
        const caller = blockById.get(fallbackBlockId);
        if (caller) {
          if (!caller.fn) caller.fn = [];
          if (!caller.fn.includes(fnId)) caller.fn.push(fnId);
          if (!caller.refs) caller.refs = [];
          caller.refs.push({ at: caller.text.length, id: fnId, mark: entry.mark || '*' });
        }
      }
    }

    // A note that another note calls stands behind it.
    for (const { entry, blockId } of orderedFnEntries) for (const ref of entry.calls || []) { const its = noteCalled(ref); if (byNotes.has(its)) getOrRegisterFn(its, blockId); }

    const footnotes = orderedFnEntries.map(({ entry, blockId, fnId }) => ({
      id: fnId,
      mark: entry.mark || '*',
      block: blockId,
      paragraphs: entry.paragraphs,
      ...(entry.em ? { em: entry.em } : {}),
      ...(entry.strong ? { strong: entry.strong } : {}),
      ...(entry.sc ? { sc: entry.sc } : {}),
      ...Object.fromEntries(['u', 'highlight', 'strike', 'sup', 'sub'].filter(k => entry[k]).map(k => [k, entry[k]])),
      ...(entry._code ? { _code: entry._code } : {}),
      ...(entry.ruby ? { ruby: entry.ruby } : {}),
    }));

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
    const chapDir = detectDirection(sampleText, sec.docDir || (spineDir === 'rtl' ? 'rtl' : ''), sec.docLang || rawLang);
    // Only send `label` when the book itself prints one (never fabricate "Chapter N" from position).
    const chapLabel = info.label || '';
    const tocPath = [...(sec.tocAncestors || []), info.title].filter(Boolean);

    const textObj = {
      id: textId,
      workId,
      n: i + 1,
      title: info.title,
      short: chapLabel || info.title,
      ...(sec.metaFlags?.titleLeaf ? { titlePage: true } : {}),
      ...(chapLabel ? { label: chapLabel } : {}),
      matter: isBack ? 'back' : 'body',
      depth: sec.tocDepth || 0,
      ...(sec.heads?.[0]?.partHeading && (!chapLabel || /^part\b/i.test(chapLabel)) ? { partHeading: true } : {}),
      ...(tocPath.length ? { tocPath } : {}),
      ...(chapDir === 'rtl' ? { dir: 'rtl' } : {}),
      ...(sec.docLang && sec.docLang !== rawLang ? { lang: sec.docLang } : {}),
      form,
      words: chapterWords,
      chars: chapterChars,
      blocks,
      footnotes,
    };

    builtTexts.push({ filename: `${fileStem}.json`, data: textObj, leftOut: sec.leftOut });
  }

  // Keep ANY unreferenced footnotes from ANY spine document at the end so no note text is ever discarded
  const unreferencedEndnotes = [];
  for (const { docData } of extractedDocs) {
    for (const fn of docData.footnoteEntries) {
      if (!referencedGlobalFns.has(fn)) unreferencedEndnotes.push(fn);
    }
  }
  if (unreferencedEndnotes.length > 0) {
    backCount++;
    const noteTextId = `t-${workSlug}-end-${backCount}`;
    const blocks = unreferencedEndnotes.map((fn, idx) => ({
      id: `${noteTextId}:${idx + 1}`,
      n: idx + 1,
      type: 'para',
      kind: 'p',
      text: `${fn.mark ? `${fn.mark}. ` : ''}${fn.paragraphs.join('\n\n')}`,
    }));
    const noteWords = blocks.reduce((s, b) => s + countTextWords(b.text), 0);
    const noteChars = blocks.reduce((s, b) => s + b.text.length, 0);
    totalWords += noteWords;
    builtTexts.push({
      filename: `${String(builtTexts.length + 1).padStart(3, '0')}.json`,
      data: {
        id: noteTextId,
        workId,
        n: builtTexts.length + 1,
        title: 'Notes',
        short: 'Notes',
        label: 'Notes',
        matter: 'back',
        depth: 0,
        tocPath: ['Notes'],
        form: 'prose',
        words: noteWords,
        chars: noteChars,
        blocks,
        footnotes: [],
      },
    });
  }

  // 7. Build nested TOC tree with textId and chars per entry
  const charsByTextId = new Map(builtTexts.map((t) => [t.data.id, t.data.chars])), titles = new Map(builtTexts.map((t) => [t.data.id, t.data.title]));
  function mapTocNode(node) {
    const pLower = (node.fullPath || '').toLowerCase();
    if (node.fragment && noteHeads.has(`${pLower}#${node.fragment}`)) return null;
    let resolvedId =
      (node.fragment && fileFragToTextId.get(`${pLower}#${node.fragment}`)) ||
      (pLower && fileFirstTextId.get(pLower)) ||
      null;
    let children = (node.children || []).map(mapTocNode).filter(Boolean);
    if (INDEX_RE.test(cleanHeadingTitle(node.label))) { resolvedId ||= children.find((c) => c.textId)?.textId; children = []; }
    if (!resolvedId && children.length === 0) return null;
    return {
      label: EDITIONS_RE.test(node.label) ? 'Other editions' : cleanHeadingTitle((plainLines && (VAGUE_RE.test(cleanHeadingTitle(node.label)) || sameTitle(node.label) === sameTitle(title)) && titles.get(resolvedId)) || called(pLower, node.fragment, node.label)) || 'Section',
      ...(resolvedId ? { textId: resolvedId, chars: charsByTextId.get(resolvedId) ?? 0 } : {}),
      depth: node.depth || 0,
      ...(children.length ? { children } : {}),
    };
  }
  let tocTree = chosenToc.tree.map(mapTocNode).filter(Boolean);
  if (tocTree.length === 0) {
    tocTree = builtTexts.map((t) => ({
      label: t.data.title,
      textId: t.data.id,
      depth: t.data.depth || 0,
      chars: t.data.chars,
    }));
  }

  // Chapters that were found by their plain lines are in the contents too, each where it stands.
  if (plainLines) {
    const at = new Map(builtTexts.map((t, i) => [t.data.id, i])), first = (n) => at.get(n.textId) ?? (n.children || []).map(first).find((x) => x !== undefined), listed = new Set();
    (function read(nodes) { for (const n of nodes || []) { listed.add(n.textId); read(n.children); } })(tocTree);
    for (const [i, { data }] of builtTexts.entries()) if (data.matter === 'body' && !listed.has(data.id)) {
      const next = tocTree.findIndex((n) => first(n) > i); tocTree.splice(next < 0 ? tocTree.length : next, 0, { label: data.title, textId: data.id, chars: data.chars, depth: 0 });
    }
  }

  // Resolve startTextId (first real body chapter, preferring OPF bodymatter if it landed in body)
  let startTextId = builtTexts[0].data.id;
  if (bodymatterPath && !builtTexts[0].data.titlePage) {
    const bmId =
      (bodymatterFrag && fileFragToTextId.get(`${bodymatterPath}#${bodymatterFrag}`)) ||
      fileFirstTextId.get(bodymatterPath);
    if (bmId) {
      const bmText = builtTexts.find((t) => t.data.id === bmId && t.data.matter === 'body');
      if (bmText) startTextId = bmText.data.id;
    }
  }

  // 8. Build Work Metadata
  const pages = Math.max(20, Math.round(totalWords / 275));
  const format = pages < 120 ? 'slim paperback' : pages > 450 ? 'hardback' : 'trade paperback';
  const kind = inferKind(title, subjects, builtTexts.map((t) => t.data));
  const { spineColor, heightMm, spineMm } = deterministicShelfStyle(workId, title, pages, coverSpineColor);
  const textIds = builtTexts.map((t) => t.data.id);
  const workDir =
    spineDir === 'rtl' ||
    (overallTotalBlocks > 0 && overallRtlChars / overallTotalBlocks >= 0.5) ||
    detectDirection(title, '', rawLang) === 'rtl'
      ? 'rtl'
      : 'ltr';

  const workMeta = {
    id: workId,
    title,
    short,
    ...(subtitle ? { subtitle } : {}),
    author,
    authorSort,
    ...(translator ? { translator } : {}),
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
    edition: source.format.toUpperCase(),
    sourceFormat: source.format,
    sourceFilename: filename,
    sourceHash,
    fingerprint: computeFingerprint(title, author),
    pages,
    format,
    spineColor,
    ...(coverEdge?.decoded ? { coverEdgeColor: coverEdge.color } : {}),
    heightMm,
    spineMm,
    rights: 'public domain',
    quotable: true,
    startTextId,
    toc: tocTree,
    textIds,
  };

  return writeImportedWork(archiveDir, {
    workMeta,
    sourceBuffer: source.buffer,
    sourceExt: `.${source.format}`,
    cover: coverImg,
    assets: extractedAssets,
    builtTexts: builtTexts.map(({ filename: fn, data, leftOut }) => ({ filename: fn, data, leftOut })),
    onBeforeWrite: options.onBeforeWrite,
    onCommit: options.onCommit,
    signal: options.signal,
    builtOnly: options.builtOnly,
  });
}

export async function importEpubFile(archiveDir, filePath, options = {}) {
  if (!archiveDir || typeof archiveDir !== 'string') {
    throw httpError(400, 'Archive directory is required.');
  }
  if (!filePath || typeof filePath !== 'string') {
    throw httpError(400, 'EPUB file path is required.');
  }
  let resolved;
  if (options.allowOutsideArchive) {
    resolved = path.resolve(filePath);
  } else {
    resolved = await resolveSafeImportPath(archiveDir, filePath);
  }
  let buf;
  try {
    buf = await fs.readFile(resolved);
  } catch (err) {
    if (err && err.code === 'ENOENT') {
      throw httpError(404, 'EPUB file was not found.');
    }
    if (err && err.code === 'EISDIR') {
      throw httpError(400, 'Path points to a folder, not an EPUB file.');
    }
    throw err;
  }
  return importEpubBuffer(archiveDir, buf, path.basename(resolved), options);
}
