import fs from 'node:fs/promises';
import path from 'node:path';
import zlib from 'node:zlib';
import { parseDocument } from 'htmlparser2';
import { getOuterHTML, removeElement } from 'domutils';
import { safeResolve } from './fs-atomic.mjs';
import { httpError, MAX_UPLOAD_BYTES } from './http.mjs';

export const IMPORT_LIMITS = Object.freeze({
  maxArchiveBytes: MAX_UPLOAD_BYTES, // 100 MB
  maxEntries: 5000,
  maxEntryBytes: 20 * 1024 * 1024, // 20 MB for text/XML/HTML entries read by the importer
  maxMediaEntryBytes: MAX_UPLOAD_BYTES, // 100 MB for unread fonts/audio/video entries
  maxTotalUncompressedBytes: 200 * 1024 * 1024, // 200 MB
  maxCompressionRatio: 100,
  ratioCheckMinBytes: 64 * 1024, // 64 KB
  maxXmlEntityRefs: 50000,
  maxImageBytes: 15 * 1024 * 1024, // 15 MB
  maxImageDimension: 16384,
  maxImagePixels: 64_000_000,
  maxRawSpineRefs: 5000,
  maxSpineItems: 5000,   // the Mahabharata has 2,014
  maxTotalParsedHtmlBytes: 64 * 1024 * 1024, // 64 MB
  maxExtractedChars: 30_000_000,
  maxExtractedBlocks: 200_000,
  maxDomDepth: 256,
});

const IMAGE_EXT_RE = /\.(png|jpe?g|jfif|gif|webp|svg|bmp|tiff?|avif|heif|heic)$/i;
const UNREAD_MEDIA_EXT_RE = /\.(otf|ttf|ttc|woff2?|eot|mp3|mp4|m4a|m4v|ogg|ogv|webm|wav|flac|aac|opus)$/i;
const BUILTIN_XML_ENTITIES = new Set(['amp', 'lt', 'gt', 'quot', 'apos', 'nbsp']);
const ISOBMFF_IMAGE_BRANDS = new Set([
  'avif',
  'avis',
  'heic',
  'heix',
  'hevc',
  'hevx',
  'heim',
  'heis',
  'hevm',
  'hevs',
  'mif1',
  'msf1',
]);

const FORBIDDEN_SVG_TAGS = new Set([
  'script',
  'foreignobject',
  'iframe',
  'object',
  'embed',
  'applet',
  'handler',
  'listener',
  'base',
  'meta',
  'link',
]);

const ANIMATION_SVG_TAGS = new Set([
  'animate',
  'animatetransform',
  'animatemotion',
  'animatecolor',
  'set',
]);

const URL_ATTRS = new Set([
  'href',
  'src',
  'action',
  'formaction',
  'data',
  'poster',
  'from',
  'to',
  'by',
  'values',
]);

function mergeLimits(overrides) {
  if (!overrides || typeof overrides !== 'object') return IMPORT_LIMITS;
  return { ...IMPORT_LIMITS, ...overrides };
}

function localName(name) {
  const s = String(name || '').toLowerCase();
  const colon = s.lastIndexOf(':');
  return colon >= 0 ? s.slice(colon + 1) : s;
}

/**
 * Return true if buffer begins with ZIP local-file-header signature PK\x03\x04.
 */
export function hasZipMagic(buf) {
  if (!buf || buf.length < 4) return false;
  return buf[0] === 0x50 && buf[1] === 0x4b && buf[2] === 0x03 && buf[3] === 0x04;
}

function checkUnsafeEntryString(raw) {
  if (!raw || typeof raw !== 'string') return 'empty path';
  if (raw.includes('\0')) return 'NUL byte';
  if (raw.startsWith('/') || raw.startsWith('\\')) return 'leading path separator';
  if (/^[a-zA-Z]:/.test(raw)) return 'Windows drive prefix';
  const segments = raw.split(/[/\\]+/);
  for (const seg of segments) {
    if (seg === '..') return 'parent directory traversal';
  }
  return null;
}

/**
 * Validate a ZIP entry path or internal EPUB path against zip-slip and traversal.
 */
export function assertSafeZipEntryPath(entryPath, label = 'EPUB entry path') {
  if (typeof entryPath !== 'string' || !entryPath.trim()) {
    throw httpError(400, `${label} is missing or invalid.`);
  }
  const rawIssue = checkUnsafeEntryString(entryPath);
  if (rawIssue) {
    throw httpError(400, `Unsafe ${label} (${rawIssue}).`);
  }
  let decoded = entryPath;
  try {
    decoded = decodeURIComponent(entryPath);
  } catch {
    // Keep raw string if percent-encoding is malformed; raw check already ran.
  }
  if (decoded !== entryPath) {
    const decodedIssue = checkUnsafeEntryString(decoded);
    if (decodedIssue) {
      throw httpError(400, `Unsafe ${label} (${decodedIssue}).`);
    }
  }
  return entryPath;
}

/**
 * Resolve an EPUB-internal relative href safely without escaping the archive
 * (or baseDir when confineToBase is true, e.g. for OPF manifest entries).
 */
export function resolveSafeZipPath(baseDir, href, { confineToBase = false } = {}) {
  const rawStr = String(href ?? '');
  if (rawStr.includes('\0')) {
    throw httpError(400, 'EPUB reference contains a NUL byte.');
  }

  const hashIdx = rawStr.indexOf('#');
  const rawPath = hashIdx >= 0 ? rawStr.slice(0, hashIdx) : rawStr;
  const rawFrag = hashIdx >= 0 ? rawStr.slice(hashIdx + 1) : '';

  let decodedPath = rawPath;
  try {
    decodedPath = decodeURIComponent(rawPath);
  } catch {
    // Keep raw path if percent-encoding is malformed.
  }

  if (decodedPath.includes('\0')) {
    throw httpError(400, 'EPUB reference contains an encoded NUL byte.');
  }

  for (const candidate of [rawPath, decodedPath]) {
    if (!candidate) continue;
    if (candidate.startsWith('/') || candidate.startsWith('\\')) {
      throw httpError(400, `EPUB reference escapes archive root: "${rawPath}".`);
    }
    if (/^[a-zA-Z]:/.test(candidate)) {
      throw httpError(400, `EPUB reference contains a drive path: "${rawPath}".`);
    }
    if (/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(candidate)) {
      throw httpError(400, `EPUB reference uses a disallowed URI scheme: "${rawPath}".`);
    }
  }

  const normalizedBase = String(baseDir || '')
    .replace(/\\/g, '/')
    .replace(/^\/+|\/+$/g, '');
  const slashFixed = decodedPath.replace(/\\/g, '/');
  const combined = normalizedBase ? `${normalizedBase}/${slashFixed}` : slashFixed;
  const normalized = path.posix.normalize(combined);

  if (
    normalized === '..' ||
    normalized.startsWith('../') ||
    normalized.startsWith('/') ||
    normalized.includes('\0')
  ) {
    throw httpError(400, `EPUB reference escapes archive root: "${rawPath}".`);
  }

  const fullPath = normalized === '.' ? '' : normalized;

  if (confineToBase && normalizedBase) {
    const rel = path.posix.relative(normalizedBase, fullPath);
    if (rel === '..' || rel.startsWith('../') || path.posix.isAbsolute(rel)) {
      throw httpError(400, `EPUB manifest reference escapes package directory: "${rawPath}".`);
    }
  }

  let fragment = rawFrag;
  try {
    fragment = decodeURIComponent(fragment);
  } catch {
    // Keep raw fragment.
  }

  return { fullPath, fragment };
}

/**
 * Validate and resolve a local EPUB import path strictly inside archiveDir.
 * Blocks traversal, symlink escapes, non-regular files, oversized files,
 * non-.epub extensions, and files missing ZIP magic bytes before full read.
 */
export async function resolveSafeImportPath(
  archiveDir,
  filePath,
  { maxBytes = IMPORT_LIMITS.maxArchiveBytes } = {}
) {
  if (!archiveDir || typeof archiveDir !== 'string' || archiveDir.includes('\0')) {
    throw httpError(400, 'Archive directory is required.');
  }
  if (!filePath || typeof filePath !== 'string' || !filePath.trim() || filePath.includes('\0')) {
    throw httpError(400, 'EPUB file path must be a non-empty string without NUL bytes.');
  }

  // Lexical containment check first.
  const resolved = safeResolve(archiveDir, filePath);

  let realArchive;
  try {
    realArchive = await fs.realpath(archiveDir);
  } catch (err) {
    if (err && err.code === 'ENOENT') {
      throw httpError(400, 'Archive directory does not exist.');
    }
    throw err;
  }

  let lstat;
  try {
    lstat = await fs.lstat(resolved);
  } catch (err) {
    if (err && err.code === 'ENOENT') {
      throw httpError(404, 'EPUB file not found.');
    }
    if (err && err.code === 'ENOTDIR') {
      throw httpError(400, 'Import path is not valid.');
    }
    throw err;
  }

  if (lstat.isDirectory()) {
    throw httpError(400, 'Path points to a directory, not an EPUB file.');
  }
  if (!lstat.isFile() && !lstat.isSymbolicLink()) {
    throw httpError(400, 'Import path must point to a regular file.');
  }

  let realTarget;
  try {
    realTarget = await fs.realpath(resolved);
  } catch (err) {
    if (err && err.code === 'ENOENT') {
      throw httpError(404, 'EPUB file not found.');
    }
    throw err;
  }

  // Realpath containment check blocks symlink escapes (both leaf and parent dirs).
  const rel = path.relative(realArchive, realTarget);
  if (rel.startsWith('..') || path.isAbsolute(rel)) {
    throw httpError(403, 'Import path escapes the archive directory.');
  }
  if (!rel) {
    throw httpError(400, 'Path points to a directory, not an EPUB file.');
  }

  // Extension check on both requested and resolved target paths.
  if (
    path.extname(resolved).toLowerCase() !== '.epub' ||
    path.extname(realTarget).toLowerCase() !== '.epub'
  ) {
    throw httpError(400, 'Import file must have an .epub extension.');
  }

  // Open handle, fstat on the open descriptor, check regular file & size, then read magic bytes.
  let fh;
  try {
    fh = await fs.open(realTarget, 'r');
    const stat = await fh.stat();
    if (stat.isDirectory()) {
      throw httpError(400, 'Path points to a directory, not an EPUB file.');
    }
    if (!stat.isFile()) {
      throw httpError(400, 'Import path must point to a regular file.');
    }
    if (stat.size === 0) {
      throw httpError(400, 'EPUB file is empty.');
    }
    if (stat.size > maxBytes) {
      throw httpError(413, 'EPUB file exceeds the maximum allowed size.');
    }

    const header = Buffer.alloc(4);
    const { bytesRead } = await fh.read(header, 0, 4, 0);
    if (bytesRead < 4 || !hasZipMagic(header)) {
      throw httpError(400, 'File is not a valid EPUB archive (missing ZIP header).');
    }
  } catch (err) {
    if (err && err.statusCode) throw err;
    if (err && err.code === 'ENOENT') {
      throw httpError(404, 'EPUB file not found.');
    }
    if (err && err.code === 'EISDIR') {
      throw httpError(400, 'Path points to a directory, not an EPUB file.');
    }
    throw err;
  } finally {
    if (fh) {
      try {
        await fh.close();
      } catch {
        // Ignore close errors.
      }
    }
  }

  return realTarget;
}

/**
 * Inspect ZIP buffer and central directory entries BEFORE decompressing any entry.
 * Defends against oversized archives, zip bombs, excessive entries, and zip slip.
 */
export function validateEpubZip(buf, zip, limits = {}) {
  const lim = mergeLimits(limits);

  if (!buf || !(buf instanceof Uint8Array) || buf.length === 0) {
    throw httpError(400, 'EPUB buffer is empty.');
  }
  if (buf.length > lim.maxArchiveBytes) {
    throw httpError(413, 'EPUB archive exceeds the maximum allowed size.');
  }
  if (!hasZipMagic(buf)) {
    throw httpError(400, 'Invalid EPUB archive: missing ZIP signature.');
  }
  if (!zip || typeof zip.getEntries !== 'function') {
    throw httpError(400, 'Invalid EPUB archive.');
  }

  const entries = zip.getEntries();
  if (entries.length > lim.maxEntries) {
    throw httpError(413, `EPUB archive contains too many entries (${entries.length} > ${lim.maxEntries}).`);
  }

  let totalUncompressed = 0;

  for (const entry of entries) {
    assertSafeZipEntryPath(entry.entryName, 'ZIP entry path');

    const uncompressed = Number(entry.header?.size ?? 0);
    const compressed = Number(entry.header?.compressedSize ?? 0);

    if (!Number.isFinite(uncompressed) || uncompressed < 0 || !Number.isFinite(compressed) || compressed < 0) {
      throw httpError(400, `EPUB entry "${entry.entryName}" has invalid size headers.`);
    }
    if (compressed > buf.length) {
      throw httpError(400, `EPUB entry "${entry.entryName}" has malformed compressed size.`);
    }
    const effectiveSize = entry.header?.method === 0 ? Math.max(uncompressed, compressed) : uncompressed;
    const entryCap = UNREAD_MEDIA_EXT_RE.test(entry.entryName)
      ? lim.maxMediaEntryBytes
      : lim.maxEntryBytes;
    if (effectiveSize > entryCap || compressed > entryCap + 1024) {
      throw httpError(
        413,
        `EPUB entry "${entry.entryName}" exceeds maximum uncompressed entry size.`
      );
    }

    totalUncompressed += effectiveSize;
    if (totalUncompressed > lim.maxTotalUncompressedBytes) {
      throw httpError(413, 'EPUB archive total uncompressed size exceeds the safe limit.');
    }

    if (uncompressed > lim.ratioCheckMinBytes) {
      if (compressed <= 0) {
        throw httpError(
          413,
          `EPUB entry "${entry.entryName}" has an invalid compression ratio.`
        );
      }
      const ratio = uncompressed / compressed;
      if (ratio > lim.maxCompressionRatio) {
        throw httpError(
          413,
          `EPUB entry "${entry.entryName}" compression ratio (${ratio.toFixed(1)}:1) exceeds the safe limit.`
        );
      }
    }
  }
}

/**
 * Safely decompress a single ZIP entry while enforcing declared and actual size limits
 * (defending against spoofed central-directory size headers).
 */
export function safeReadZipEntry(entry, maxBytes = IMPORT_LIMITS.maxEntryBytes, limits = {}) {
  const lim = mergeLimits(limits);
  if (!entry) return null;
  if (entry.isDirectory) return Buffer.alloc(0);

  const declaredSize = Number(entry.header?.size ?? 0);
  const compressedSize = Number(entry.header?.compressedSize ?? 0);
  if (!Number.isFinite(declaredSize) || declaredSize < 0 || !Number.isFinite(compressedSize) || compressedSize < 0) {
    throw httpError(400, `EPUB entry "${entry.entryName}" has invalid size header.`);
  }
  const effectiveDeclared = entry.header?.method === 0 ? Math.max(declaredSize, compressedSize) : declaredSize;
  if (effectiveDeclared > maxBytes || compressedSize > maxBytes + 1024) {
    throw httpError(413, `EPUB entry "${entry.entryName}" exceeds maximum allowed size.`);
  }

  let data;
  try {
    data = entry.getData();
  } catch (err) {
    const msg = String(err?.message || err || '');
    if (
      err?.code === 'ERR_BUFFER_OUT_OF_RANGE' ||
      /maxOutputLength|MAX_OUTPUT|Cannot create a Buffer|exceeds/i.test(msg)
    ) {
      throw httpError(
        413,
        `EPUB entry "${entry.entryName}" decompressed beyond its declared or allowed size.`
      );
    }
    throw httpError(400, `Failed to decompress EPUB entry "${entry.entryName}": ${msg}`);
  }

  if (!Buffer.isBuffer(data)) {
    data = Buffer.from(data || '');
  }
  if (data.length > maxBytes) {
    throw httpError(
      413,
      `EPUB entry "${entry.entryName}" actual decompressed size exceeds maximum allowed size.`
    );
  }
  if (data.length > lim.ratioCheckMinBytes) {
    if (compressedSize <= 0 || data.length / compressedSize > lim.maxCompressionRatio) {
      throw httpError(
        413,
        `EPUB entry "${entry.entryName}" actual compression ratio exceeds the safe limit.`
      );
    }
  }

  return data;
}

function normalizeLookupPath(p) {
  let s = String(p || '').replace(/\\/g, '/').replace(/^\/+/, '');
  try {
    s = decodeURIComponent(s);
  } catch {
    // keep raw
  }
  return path.posix.normalize(s).replace(/^\/+/, '');
}

function findZipEntry(zip, entryPath) {
  const norm = normalizeLookupPath(entryPath);
  const direct = zip.getEntry(norm);
  if (direct) return direct;
  const lower = norm.toLowerCase();
  for (const e of zip.getEntries()) {
    if (normalizeLookupPath(e.entryName).toLowerCase() === lower) {
      return e;
    }
  }
  return null;
}

/**
 * Decode an XML/SVG/HTML buffer to a JS string, handling UTF-8/UTF-16/UTF-32 BOMs
 * as well as BOM-less UTF-16LE/BE null-byte patterns.
 */
export function decodeXmlBuffer(buf) {
  if (typeof buf === 'string') {
    return buf.charCodeAt(0) === 0xfeff ? buf.slice(1) : buf;
  }
  if (!buf || buf.length === 0) return '';
  const b = Buffer.isBuffer(buf) ? buf : Buffer.from(buf);

  // UTF-8 BOM: EF BB BF
  if (b.length >= 3 && b[0] === 0xef && b[1] === 0xbb && b[2] === 0xbf) {
    return b.subarray(3).toString('utf8');
  }

  // UTF-32LE BOM: FF FE 00 00
  if (b.length >= 4 && b[0] === 0xff && b[1] === 0xfe && b[2] === 0x00 && b[3] === 0x00) {
    const chars = [];
    for (let i = 4; i + 3 < b.length; i += 4) {
      const cp = b.readUInt32LE(i);
      if (cp <= 0x10ffff) chars.push(String.fromCodePoint(cp));
    }
    return chars.join('');
  }

  // UTF-32BE BOM: 00 00 FE FF
  if (b.length >= 4 && b[0] === 0x00 && b[1] === 0x00 && b[2] === 0xfe && b[3] === 0xff) {
    const chars = [];
    for (let i = 4; i + 3 < b.length; i += 4) {
      const cp = b.readUInt32BE(i);
      if (cp <= 0x10ffff) chars.push(String.fromCodePoint(cp));
    }
    return chars.join('');
  }

  // UTF-16LE BOM: FF FE
  if (b.length >= 2 && b[0] === 0xff && b[1] === 0xfe) {
    const payload = b.subarray(2, b.length - ((b.length - 2) % 2));
    return payload.toString('utf16le');
  }

  // UTF-16BE BOM: FE FF
  if (b.length >= 2 && b[0] === 0xfe && b[1] === 0xff) {
    const evenLen = b.length - 2 - ((b.length - 2) % 2);
    const swapped = Buffer.allocUnsafe(evenLen);
    for (let i = 0; i < evenLen; i += 2) {
      swapped[i] = b[2 + i + 1];
      swapped[i + 1] = b[2 + i];
    }
    return swapped.toString('utf16le');
  }

  // BOM-less UTF-16LE / UTF-16BE auto-detection (XML 1.0 Appendix F & null-byte pattern)
  if (b.length >= 4) {
    const explicitLe = b[0] === 0x3c && b[1] === 0x00 && b[3] === 0x00;
    const explicitBe = b[0] === 0x00 && b[1] === 0x3c && b[2] === 0x00;

    let isLe = explicitLe;
    let isBe = explicitBe;
    if (!isLe && !isBe && b.length >= 8) {
      const samplePairs = Math.min(Math.floor(b.length / 2), 32);
      let leHits = 0;
      let beHits = 0;
      for (let i = 0; i < samplePairs; i++) {
        const b0 = b[i * 2];
        const b1 = b[i * 2 + 1];
        if (b0 >= 0x09 && b0 <= 0x7e && b1 === 0x00) leHits++;
        if (b0 === 0x00 && b1 >= 0x09 && b1 <= 0x7e) beHits++;
      }
      if (leHits >= Math.ceil(samplePairs * 0.75)) isLe = true;
      else if (beHits >= Math.ceil(samplePairs * 0.75)) isBe = true;
    }

    if (isLe) {
      const evenLen = b.length - (b.length % 2);
      return b.subarray(0, evenLen).toString('utf16le');
    }
    if (isBe) {
      const evenLen = b.length - (b.length % 2);
      const swapped = Buffer.allocUnsafe(evenLen);
      for (let i = 0; i < evenLen; i += 2) {
        swapped[i] = b[i + 1];
        swapped[i + 1] = b[i];
      }
      return swapped.toString('utf16le');
    }
  }

  return b.toString('utf8');
}

/**
 * Safely locate and read a text entry from a ZIP archive (UTF-8 or UTF-16/32).
 */
export function safeReadZipText(zip, entryPath, maxBytes = IMPORT_LIMITS.maxEntryBytes, limits = {}) {
  assertSafeZipEntryPath(entryPath, 'EPUB entry path');
  const entry = findZipEntry(zip, entryPath);
  if (!entry) return null;
  const data = safeReadZipEntry(entry, maxBytes, limits);
  return data ? decodeXmlBuffer(data) : null;
}

/**
 * Iteratively verify that a parsed DOM tree does not exceed maxDepth,
 * preventing RangeError stack overflows on pathologically nested markup.
 */
export function assertSafeDomDepth(
  root,
  maxDepth = IMPORT_LIMITS.maxDomDepth,
  label = 'HTML document'
) {
  if (!root) return;
  const stack = [{ node: root, depth: 0 }];
  while (stack.length > 0) {
    const { node, depth } = stack.pop();
    if (depth > maxDepth) {
      throw httpError(
        400,
        `${label} exceeds the maximum allowed element nesting depth (${maxDepth}).`
      );
    }
    if (node.children && node.children.length > 0) {
      for (let i = node.children.length - 1; i >= 0; i--) {
        const ch = node.children[i];
        if (ch && ch.children && ch.children.length > 0) {
          stack.push({ node: ch, depth: depth + 1 });
        } else if (ch && depth + 1 > maxDepth) {
          throw httpError(
            400,
            `${label} exceeds the maximum allowed element nesting depth (${maxDepth}).`
          );
        }
      }
    }
  }
}

/**
 * Scan for <!DOCTYPE ...> declarations using a quote-aware parser.
 * Rejects internal subsets ([...]), unclosed DOCTYPEs, and dangerous local/protocol URIs,
 * while allowing benign standard XHTML/NCX/OPF DOCTYPEs without internal subsets.
 */
function checkDocTypes(xmlText, label) {
  const re = /<!\s*doctype\b/gi;
  let match;

  while ((match = re.exec(xmlText)) !== null) {
    const idx = match.index;
    let i = idx + match[0].length;
    let quote = null;
    let closed = false;

    for (; i < xmlText.length; i++) {
      const ch = xmlText[i];
      if (quote !== null) {
        if (ch === quote) quote = null;
        continue;
      }
      if (ch === '"' || ch === "'") {
        quote = ch;
        continue;
      }
      if (ch === '[') {
        throw httpError(400, `${label} contains a forbidden DOCTYPE internal subset.`);
      }
      if (ch === '>') {
        closed = true;
        break;
      }
    }

    if (!closed || quote !== null) {
      throw httpError(400, `${label} contains a malformed DOCTYPE declaration.`);
    }

    const decl = xmlText.slice(idx, i + 1);
    if (/\b(?:file|php|expect|gopher|jar|dict|ldap|ftp):\/\//i.test(decl)) {
      throw httpError(400, `${label} contains a forbidden URI scheme in DOCTYPE.`);
    }

    re.lastIndex = i + 1;
  }
}

function decodeBasicXmlEntities(str) {
  return String(str || '').replace(/&#(?:x([0-9a-fA-F]+)|(\d+));/g, (_, hex, dec) => {
    const code = hex ? parseInt(hex, 16) : parseInt(dec, 10);
    if (!Number.isFinite(code) || code < 0 || code > 0x10ffff) return '';
    try {
      return String.fromCodePoint(code);
    } catch {
      return '';
    }
  });
}

function isDangerousPiHref(rawHref) {
  const decoded = decodeBasicXmlEntities(rawHref);
  // Strip ASCII whitespace and control characters that parsers/browsers ignore before scheme.
  const normalized = decoded.replace(/[\u0000-\u0020]+/g, '').toLowerCase();
  if (!normalized) return false;
  if (/^(?:javascript|vbscript|data|https?|file):/i.test(normalized)) {
    return true;
  }
  if (normalized.startsWith('//')) {
    return true;
  }
  return false;
}

function parsePiPseudoAttrs(body) {
  const attrs = [];
  let i = 0;
  const len = body.length;
  while (i < len) {
    while (i < len && body.charCodeAt(i) <= 0x20) i++;
    if (i >= len) break;
    const nameStart = i;
    while (i < len && !/[\s=?"'<>]/.test(body[i])) i++;
    const name = body.slice(nameStart, i);
    if (!name) {
      i++;
      continue;
    }
    while (i < len && body.charCodeAt(i) <= 0x20) i++;
    if (i >= len || body[i] !== '=') {
      continue;
    }
    i++; // skip '='
    while (i < len && body.charCodeAt(i) <= 0x20) i++;
    if (i >= len) {
      attrs.push({ name, value: '' });
      break;
    }
    let value = '';
    const ch = body[i];
    if (ch === '"' || ch === "'") {
      const quote = ch;
      i++;
      const valStart = i;
      while (i < len && body[i] !== quote) i++;
      value = body.slice(valStart, i);
      if (i < len && body[i] === quote) i++;
    } else {
      const valStart = i;
      while (i < len && body.charCodeAt(i) > 0x20 && body[i] !== '?') i++;
      value = body.slice(valStart, i);
    }
    attrs.push({ name, value });
  }
  return attrs;
}

function checkDangerousPiContent(content) {
  const trimmed = String(content || '').trimStart();
  const targetMatch = trimmed.match(/^([^\s?>]+)/);
  const target = targetMatch ? targetMatch[1].toLowerCase() : '';
  // Only xml-stylesheet processing instructions can trigger stylesheet/script loading.
  // Schema-validation PIs (e.g. <?xml-model href="http://..."?>) and metadata PIs (<?xpacket ...?>) are inert.
  if (target !== 'xml-stylesheet') return null;

  const body = targetMatch ? trimmed.slice(targetMatch[0].length) : '';
  const attrs = parsePiPseudoAttrs(body);
  for (const { name, value } of attrs) {
    if (localName(name) === 'href' && isDangerousPiHref(value)) {
      return `"<?${target}?>" with disallowed href scheme`;
    }
  }
  return null;
}

function checkProcessingInstructions(xmlText, label) {
  let i = 0;
  const len = xmlText.length;
  while (i < len) {
    const lt = xmlText.indexOf('<', i);
    if (lt === -1) break;
    if (xmlText.startsWith('<!--', lt)) {
      const end = xmlText.indexOf('-->', lt + 4);
      if (end === -1) break;
      i = end + 3;
      continue;
    }
    if (xmlText.startsWith('<![CDATA[', lt)) {
      const end = xmlText.indexOf(']]>', lt + 9);
      if (end === -1) break;
      i = end + 3;
      continue;
    }
    if (xmlText.startsWith('<?', lt)) {
      const end = xmlText.indexOf('?>', lt + 2);
      if (end === -1) {
        throw httpError(400, `${label} contains an unclosed XML processing instruction.`);
      }
      const content = xmlText.slice(lt + 2, end);
      const danger = checkDangerousPiContent(content);
      if (danger) {
        throw httpError(
          400,
          `${label} contains a disallowed XML processing instruction (${danger}).`
        );
      }
      i = end + 2;
      continue;
    }
    i = lt + 1;
  }
}

/**
 * Guard XML/XHTML/SVG text against Billion Laughs entity expansion, XXE,
 * DOCTYPE internal subsets, dangerous processing instructions, and excessive
 * custom named entity reference counts.
 */
export function assertSafeXml(xmlText, label = 'XML document', limits = {}) {
  const lim = mergeLimits(limits);
  if (typeof xmlText !== 'string') {
    throw httpError(400, `${label} must be text.`);
  }

  if (/<!\s*entity\b/i.test(xmlText)) {
    throw httpError(400, `${label} contains forbidden XML ENTITY declarations.`);
  }

  checkDocTypes(xmlText, label);
  checkProcessingInstructions(xmlText, label);

  // Count only custom named entity references; numeric character references (&#8217;, &#x2019;)
  // and built-in XML/HTML entities (&amp;, &lt;, &gt;, &quot;, &apos;, &nbsp;) do not amplify.
  const namedEntityRe = /&([A-Za-z_][\w.-]{0,63});/g;
  let count = 0;
  let match;
  while ((match = namedEntityRe.exec(xmlText)) !== null) {
    if (BUILTIN_XML_ENTITIES.has(match[1].toLowerCase())) continue;
    count++;
    if (count > lim.maxXmlEntityRefs) {
      throw httpError(
        400,
        `${label} contains an excessive number of XML entity references.`
      );
    }
  }
}

// ---------- Image Dimension Inspection ----------

function checkImageDimensions(width, height, entryName, lim) {
  if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) {
    return;
  }
  if (width > lim.maxImageDimension || height > lim.maxImageDimension) {
    throw httpError(
      413,
      `EPUB image "${entryName}" dimensions (${width}x${height}) exceed the maximum allowed limit.`
    );
  }
  if (width * height > lim.maxImagePixels) {
    throw httpError(
      413,
      `EPUB image "${entryName}" pixel count (${width}x${height}) exceeds the maximum allowed limit.`
    );
  }
}

function parsePngDimensions(buf) {
  if (buf.length < 24) return null;
  if (
    buf[0] !== 0x89 ||
    buf[1] !== 0x50 ||
    buf[2] !== 0x4e ||
    buf[3] !== 0x47 ||
    buf[4] !== 0x0d ||
    buf[5] !== 0x0a ||
    buf[6] !== 0x1a ||
    buf[7] !== 0x0a
  ) {
    return null;
  }
  // IHDR chunk must be first
  if (buf[12] !== 0x49 || buf[13] !== 0x48 || buf[14] !== 0x44 || buf[15] !== 0x52) {
    return null;
  }
  return { width: buf.readUInt32BE(16), height: buf.readUInt32BE(20), format: 'png' };
}

function parseJpegDimensions(buf) {
  if (buf.length < 4 || buf[0] !== 0xff || buf[1] !== 0xd8) return null;
  let offset = 2;
  let maxW = 0;
  let maxH = 0;

  while (offset + 1 < buf.length) {
    // Advance to next 0xFF marker prefix
    while (offset < buf.length && buf[offset] !== 0xff) offset++;
    while (offset < buf.length && buf[offset] === 0xff) offset++;
    if (offset >= buf.length) break;

    const marker = buf[offset++];
    // EOI or SOS terminates frame header scanning
    if (marker === 0xd9 || marker === 0xda) break;
    // Standalone markers without payload length
    if (marker === 0x00 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd8)) {
      continue;
    }

    if (offset + 2 > buf.length) break;
    const segLen = buf.readUInt16BE(offset);
    if (segLen < 2 || offset + segLen > buf.length) break;

    // SOF0..SOF15 (excluding DHT 0xC4, JPG 0xC8, DAC 0xCC)
    const isSof =
      marker >= 0xc0 &&
      marker <= 0xcf &&
      marker !== 0xc4 &&
      marker !== 0xc8 &&
      marker !== 0xcc;
    if (isSof && segLen >= 7) {
      const h = buf.readUInt16BE(offset + 3);
      const w = buf.readUInt16BE(offset + 5);
      if (w > maxW) maxW = w;
      if (h > maxH) maxH = h;
    }

    offset += segLen;
  }

  return maxW > 0 || maxH > 0 ? { width: maxW, height: maxH, format: 'jpeg' } : null;
}

function parseGifDimensions(buf) {
  if (buf.length < 10) return null;
  const sig = buf.toString('ascii', 0, 6);
  if (sig !== 'GIF87a' && sig !== 'GIF89a') return null;
  return { width: buf.readUInt16LE(6), height: buf.readUInt16LE(8), format: 'gif' };
}

function parseWebpDimensions(buf) {
  if (buf.length < 16) return null;
  if (buf.toString('ascii', 0, 4) !== 'RIFF' || buf.toString('ascii', 8, 12) !== 'WEBP') {
    return null;
  }
  const chunk = buf.toString('ascii', 12, 16);
  if (chunk === 'VP8X' && buf.length >= 30) {
    const width = (buf[24] | (buf[25] << 8) | (buf[26] << 16)) + 1;
    const height = (buf[27] | (buf[28] << 8) | (buf[29] << 16)) + 1;
    return { width, height, format: 'webp' };
  }
  if (chunk === 'VP8L' && buf.length >= 25 && buf[20] === 0x2f) {
    const bits = buf.readUInt32LE(21);
    const width = (bits & 0x3fff) + 1;
    const height = ((bits >> 14) & 0x3fff) + 1;
    return { width, height, format: 'webp' };
  }
  if (chunk === 'VP8 ' && buf.length >= 30 && buf[23] === 0x9d && buf[24] === 0x01 && buf[25] === 0x2a) {
    const width = buf.readUInt16LE(26) & 0x3fff;
    const height = buf.readUInt16LE(28) & 0x3fff;
    return { width, height, format: 'webp' };
  }
  return null;
}

function parseBmpDimensions(buf) {
  if (buf.length < 26 || buf[0] !== 0x42 || buf[1] !== 0x4d) return null;
  if (buf.readUInt32LE(6) !== 0) return null;
  const dibSize = buf.readUInt32LE(14);
  if (dibSize === 12) {
    return { width: buf.readUInt16LE(18), height: buf.readUInt16LE(20), format: 'bmp' };
  }
  if (dibSize === 40 || dibSize === 52 || dibSize === 56 || dibSize === 108 || dibSize === 124) {
    return {
      width: Math.abs(buf.readInt32LE(18)),
      height: Math.abs(buf.readInt32LE(22)),
      format: 'bmp',
    };
  }
  return null;
}

function isIsobmffImageMagic(buf) {
  if (!buf || buf.length < 16) return false;
  if (buf.toString('ascii', 4, 8) !== 'ftyp') return false;
  const ftypSize = buf.readUInt32BE(0);
  if (ftypSize < 16 || ftypSize > buf.length) return false;
  const major = buf.toString('ascii', 8, 12);
  if (ISOBMFF_IMAGE_BRANDS.has(major)) return true;
  for (let off = 16; off + 4 <= ftypSize; off += 4) {
    const brand = buf.toString('ascii', off, off + 4);
    if (ISOBMFF_IMAGE_BRANDS.has(brand)) return true;
  }
  return false;
}

function parseIsobmffImageDimensions(buf) {
  if (!isIsobmffImageMagic(buf)) return null;
  let maxW = 0;
  let maxH = 0;
  let boxesVisited = 0;

  function walkBoxes(start, end, depth) {
    if (depth > 8) return;
    let offset = start;
    while (offset + 8 <= end && boxesVisited < 2048) {
      boxesVisited++;
      let size = buf.readUInt32BE(offset);
      const type = buf.toString('ascii', offset + 4, offset + 8);
      let headerLen = 8;
      if (size === 1) {
        if (offset + 16 > end) break;
        const hi = buf.readUInt32BE(offset + 8);
        const lo = buf.readUInt32BE(offset + 12);
        if (hi > 0) break;
        size = lo;
        headerLen = 16;
      } else if (size === 0) {
        size = end - offset;
      }
      if (size < headerLen || offset + size > end) break;

      const payloadStart = offset + headerLen;
      const payloadEnd = offset + size;

      if (type === 'ispe' && payloadEnd - payloadStart >= 12) {
        const w = buf.readUInt32BE(payloadStart + 4);
        const h = buf.readUInt32BE(payloadStart + 8);
        if (w > maxW) maxW = w;
        if (h > maxH) maxH = h;
      } else if (type === 'meta' && payloadStart + 4 <= payloadEnd) {
        walkBoxes(payloadStart + 4, payloadEnd, depth + 1);
      } else if (type === 'iprp' || type === 'ipco') {
        walkBoxes(payloadStart, payloadEnd, depth + 1);
      }

      offset += size;
    }
  }

  walkBoxes(0, buf.length, 0);
  return maxW > 0 || maxH > 0 ? { width: maxW, height: maxH, format: 'avif' } : null;
}

function detectBinaryImageMagic(buf) {
  if (!buf || buf.length < 4) return false;
  // PNG
  if (
    buf.length >= 8 &&
    buf[0] === 0x89 &&
    buf[1] === 0x50 &&
    buf[2] === 0x4e &&
    buf[3] === 0x47 &&
    buf[4] === 0x0d &&
    buf[5] === 0x0a &&
    buf[6] === 0x1a &&
    buf[7] === 0x0a
  ) {
    return true;
  }
  // JPEG
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return true;
  // GIF
  if (buf.length >= 6) {
    const sig6 = buf.toString('ascii', 0, 6);
    if (sig6 === 'GIF87a' || sig6 === 'GIF89a') return true;
  }
  // WebP
  if (
    buf.length >= 12 &&
    buf.toString('ascii', 0, 4) === 'RIFF' &&
    buf.toString('ascii', 8, 12) === 'WEBP'
  ) {
    return true;
  }
  // BMP
  if (parseBmpDimensions(buf)) return true;
  // TIFF
  if (
    (buf[0] === 0x49 && buf[1] === 0x49 && buf[2] === 0x2a && buf[3] === 0x00) ||
    (buf[0] === 0x4d && buf[1] === 0x4d && buf[2] === 0x00 && buf[3] === 0x2a)
  ) {
    return true;
  }
  // AVIF / HEIF
  if (isIsobmffImageMagic(buf)) return true;
  return false;
}

function parseTiffDimensions(buf) {
  if (buf.length < 8) return null;
  const le = buf[0] === 0x49 && buf[1] === 0x49 && buf[2] === 0x2a && buf[3] === 0x00;
  const be = buf[0] === 0x4d && buf[1] === 0x4d && buf[2] === 0x00 && buf[3] === 0x2a;
  if (!le && !be) return null;

  const readU16 = (off) => (le ? buf.readUInt16LE(off) : buf.readUInt16BE(off));
  const readU32 = (off) => (le ? buf.readUInt32LE(off) : buf.readUInt32BE(off));

  const ifdOffset = readU32(4);
  if (ifdOffset < 8 || ifdOffset + 2 > buf.length) return null;
  const numEntries = Math.min(readU16(ifdOffset), 512);

  let width = 0;
  let height = 0;
  for (let i = 0; i < numEntries; i++) {
    const entryOff = ifdOffset + 2 + i * 12;
    if (entryOff + 12 > buf.length) break;
    const tag = readU16(entryOff);
    if (tag !== 256 && tag !== 257) continue;
    const type = readU16(entryOff + 2);
    const val = type === 3 ? readU16(entryOff + 8) : type === 4 ? readU32(entryOff + 8) : 0;
    if (tag === 256) width = val;
    if (tag === 257) height = val;
  }

  return width > 0 || height > 0 ? { width, height, format: 'tiff' } : null;
}

function parseSvgLengthPx(raw) {
  const s = String(raw || '').trim();
  if (!s || s.endsWith('%')) return null;
  const m = s.match(/^([+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?)\s*([a-z]*)$/i);
  if (!m) return null;
  const num = Number(m[1]);
  if (!Number.isFinite(num) || num <= 0) return null;
  const unit = m[2].toLowerCase();
  const factors = {
    '': 1,
    px: 1,
    pt: 96 / 72,
    pc: 16,
    in: 96,
    cm: 96 / 2.54,
    mm: 96 / 25.4,
    q: 96 / 101.6,
    em: 16,
    rem: 16,
    ex: 8,
    ch: 8,
  };
  const factor = factors[unit];
  return factor ? Math.ceil(num * factor) : null;
}

function parseSvgDimensions(svgText) {
  const doc = parseDocument(svgText, { xmlMode: true, decodeEntities: true });
  assertSafeDomDepth(doc, IMPORT_LIMITS.maxDomDepth, 'SVG');
  let svgNode = null;
  function findSvg(node) {
    if (!node || svgNode) return;
    if (node.type === 'tag' && localName(node.name) === 'svg') {
      svgNode = node;
      return;
    }
    if (node.children) {
      for (const ch of node.children) findSvg(ch);
    }
  }
  findSvg(doc);
  if (!svgNode || !svgNode.attribs) return [];

  const dims = [];
  let attrW = null;
  let attrH = null;

  for (const [k, v] of Object.entries(svgNode.attribs)) {
    const lk = localName(k);
    if (lk === 'width') attrW = parseSvgLengthPx(v);
    else if (lk === 'height') attrH = parseSvgLengthPx(v);
  }

  // Only cap explicit CSS/physical width & height attributes; viewBox is a
  // unitless user-space coordinate system (e.g. MathJax or vector artboards).
  if (attrW !== null || attrH !== null) {
    dims.push({ width: attrW || 1, height: attrH || 1, format: 'svg' });
  }

  return dims;
}

function classifySvgRoot(text) {
  if (typeof text !== 'string' || !text) return 'no';
  let i = 0;
  const len = text.length;
  // Skip XML prolog (whitespace, BOM, comments, processing instructions, DOCTYPE)
  // to inspect the root element tag without matching inline <svg> inside <html>.
  while (i < len) {
    while (i < len && (text.charCodeAt(i) <= 0x20 || text.charCodeAt(i) === 0xfeff)) i++;
    if (i >= len) return 'incomplete';

    if (text.startsWith('<!--', i)) {
      const end = text.indexOf('-->', i + 4);
      if (end === -1) return 'incomplete';
      i = end + 3;
      continue;
    }

    if (text.startsWith('<?', i)) {
      const end = text.indexOf('?>', i + 2);
      if (end === -1) return 'incomplete';
      i = end + 2;
      continue;
    }

    if (/^<!\s*doctype\b/i.test(text.slice(i, i + 16))) {
      let j = i + 9;
      let quote = null;
      let bracketDepth = 0;
      let closed = false;
      for (; j < len; j++) {
        const ch = text[j];
        if (quote !== null) {
          if (ch === quote) quote = null;
          continue;
        }
        if (ch === '"' || ch === "'") {
          quote = ch;
          continue;
        }
        if (ch === '[') {
          bracketDepth++;
          continue;
        }
        if (ch === ']' && bracketDepth > 0) {
          bracketDepth--;
          continue;
        }
        if (ch === '>' && bracketDepth === 0) {
          i = j + 1;
          closed = true;
          break;
        }
      }
      if (!closed) return 'incomplete';
      continue;
    }

    if (text[i] !== '<') return 'no';
    return /^<(?:[a-zA-Z_][\w.-]*:)?svg(?=[\s/>])/i.test(text.slice(i, i + 64)) ? 'yes' : 'no';
  }
  return 'incomplete';
}

export function looksLikeSvgBuffer(buf, entryName, mediaType = '') {
  if (String(mediaType || '').toLowerCase() === 'image/svg+xml') return true;
  if (/\.svg$/i.test(String(entryName || ''))) return true;
  if (!buf || buf.length === 0) return false;
  // Inspect leading 4 KB first; only decode the full buffer if the XML prolog extends past 4 KB.
  const prefix = buf.length > 4096 ? buf.subarray(0, 4096) : buf;
  const firstPass = classifySvgRoot(decodeXmlBuffer(prefix));
  if (firstPass === 'yes') return true;
  if (firstPass === 'no' || buf.length <= 4096) return false;
  return classifySvgRoot(decodeXmlBuffer(buf)) === 'yes';
}

/**
 * Inspect image dimensions from header bytes (PNG, JPEG, GIF, WebP, BMP, TIFF, AVIF/HEIF, SVG).
 */
export function inspectImageDimensions(buf, entryName = '', mediaType = '') {
  if (!buf || !buf.length) return null;
  const binary =
    parsePngDimensions(buf) ||
    parseJpegDimensions(buf) ||
    parseGifDimensions(buf) ||
    parseWebpDimensions(buf) ||
    parseBmpDimensions(buf) ||
    parseTiffDimensions(buf) ||
    parseIsobmffImageDimensions(buf);
  if (binary) return binary;
  if (looksLikeSvgBuffer(buf, entryName, mediaType)) {
    const svgDims = parseSvgDimensions(decodeXmlBuffer(buf));
    if (svgDims.length) {
      let maxW = 0;
      let maxH = 0;
      for (const d of svgDims) {
        if (d.width > maxW) maxW = d.width;
        if (d.height > maxH) maxH = d.height;
      }
      return { width: maxW, height: maxH, format: 'svg' };
    }
  }
  return null;
}

// ---------- SVG Active-Content Guard & Sanitizer ----------

function isDangerousUrlValue(val) {
  // Strip ASCII whitespace and control characters that browsers ignore before scheme.
  const normalized = String(val || '').replace(/[\u0000-\u0020]+/g, '').toLowerCase();
  if (!normalized) return false;
  if (normalized.startsWith('javascript:') || normalized.startsWith('vbscript:')) {
    return true;
  }
  if (/^data:(?:text\/html|image\/svg\+xml|application\/xhtml\+xml)\b/i.test(normalized)) {
    return true;
  }
  return false;
}

function isDangerousCssValue(val) {
  const s = String(val || '')
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .toLowerCase();
  return (
    /(?:javascript|vbscript)\s*:/i.test(s) ||
    /data\s*:\s*(?:text\/html|image\/svg\+xml)/i.test(s) ||
    /expression\s*\(/i.test(s) ||
    /@import\b/i.test(s) ||
    /(?:behavior|-moz-binding)\s*:/i.test(s)
  );
}

function extractNodeTextWithCdata(node) {
  if (!node) return '';
  if (node.type === 'text') return node.data || '';
  if (!node.children || node.children.length === 0) return '';
  const parts = [];
  const stack = [...node.children].reverse();
  while (stack.length > 0) {
    const cur = stack.pop();
    if (!cur) continue;
    if (cur.type === 'text') {
      parts.push(cur.data || '');
    } else if (cur.children && cur.children.length > 0) {
      for (let i = cur.children.length - 1; i >= 0; i--) {
        stack.push(cur.children[i]);
      }
    }
  }
  return parts.join('');
}

function isExternalOrDataUseHref(val) {
  const trimmed = String(val || '').trim();
  if (!trimmed) return false;
  // Safe <use> only references a same-document fragment ID (#id).
  return !trimmed.startsWith('#');
}

function isDangerousAnimateTarget(attrNameVal) {
  const target = String(attrNameVal || '').trim().toLowerCase();
  if (!target) return false;
  const local = localName(target);
  return (
    local === 'href' ||
    local === 'src' ||
    local === 'action' ||
    local === 'formaction' ||
    local.startsWith('on')
  );
}

function walkSvgDom(node, { sanitize, hazards }) {
  if (!node) return;

  if (node.type === 'directive') {
    const name = String(node.name || '').trim().toLowerCase();
    const data = String(node.data || '').trim();
    if (/<!\s*entity\b/i.test(data) || (/<!\s*doctype\b/i.test(data) && data.includes('['))) {
      hazards.push('forbidden XML DOCTYPE/ENTITY directive');
      if (sanitize) removeElement(node);
      return;
    }
    if (name.startsWith('?') || data.startsWith('?')) {
      const piContent = data.startsWith('?') ? data.slice(1).replace(/\?$/, '') : name.slice(1);
      const danger = checkDangerousPiContent(piContent);
      if (danger) {
        hazards.push(`forbidden XML processing instruction (${danger})`);
        if (sanitize) removeElement(node);
      }
    }
    return;
  }

  if (node.type === 'tag' || node.type === 'script' || node.type === 'style') {
    const tag = localName(node.name);

    if (FORBIDDEN_SVG_TAGS.has(tag)) {
      hazards.push(`forbidden <${tag}> element`);
      if (sanitize) {
        removeElement(node);
        return;
      }
    }

    if (tag === 'use' && node.attribs) {
      for (const [attrKey, attrVal] of Object.entries(node.attribs)) {
        const localAttr = localName(attrKey);
        if (localAttr === 'href' && isExternalOrDataUseHref(attrVal)) {
          hazards.push(`<use> with external or data href "${String(attrVal).slice(0, 60)}"`);
          if (sanitize) {
            removeElement(node);
            return;
          }
        }
      }
    }

    if (ANIMATION_SVG_TAGS.has(tag) && node.attribs) {
      for (const [attrKey, attrVal] of Object.entries(node.attribs)) {
        if (localName(attrKey) === 'attributename' && isDangerousAnimateTarget(attrVal)) {
          hazards.push(`<${tag}> targeting "${attrVal}"`);
          if (sanitize) {
            removeElement(node);
            return;
          }
        }
      }
    }

    if (tag === 'style' && node.children) {
      const css = extractNodeTextWithCdata(node);
      if (isDangerousCssValue(css)) {
        hazards.push('active content in <style>');
        if (sanitize) {
          removeElement(node);
          return;
        }
      }
    }

    if (node.attribs) {
      for (const attrKey of Object.keys(node.attribs)) {
        const attrVal = node.attribs[attrKey];
        const lowerKey = attrKey.toLowerCase();
        const localAttr = localName(attrKey);

        if (/^on[a-z]/i.test(localAttr) || /^on[a-z]/i.test(lowerKey)) {
          hazards.push(`event handler attribute "${attrKey}"`);
          if (sanitize) delete node.attribs[attrKey];
          continue;
        }

        if (URL_ATTRS.has(localAttr) && isDangerousUrlValue(attrVal)) {
          hazards.push(`dangerous URL in attribute "${attrKey}"`);
          if (sanitize) delete node.attribs[attrKey];
          continue;
        }

        if (localAttr === 'style' && isDangerousCssValue(attrVal)) {
          hazards.push('dangerous CSS in style attribute');
          if (sanitize) delete node.attribs[attrKey];
        }
      }
    }
  }

  if (node.children && node.children.length > 0) {
    // Snapshot children array so removeElement mutations do not skip siblings.
    for (const child of [...node.children]) {
      walkSvgDom(child, { sanitize, hazards });
    }
  }
}

/**
 * Strip active/dangerous elements, CDATA style payloads, dangerous processing
 * instructions, and attributes from SVG markup (accepts string or UTF-8/UTF-16 Buffer).
 */
export function sanitizeSvg(svgInput) {
  const svgText = Buffer.isBuffer(svgInput) || svgInput instanceof Uint8Array
    ? decodeXmlBuffer(svgInput)
    : typeof svgInput === 'string'
      ? svgInput
      : '';
  if (!svgText) return '';
  const doc = parseDocument(svgText, { xmlMode: true, decodeEntities: true });
  assertSafeDomDepth(doc, IMPORT_LIMITS.maxDomDepth, 'SVG');
  const hazards = [];
  walkSvgDom(doc, { sanitize: true, hazards });
  return getOuterHTML(doc, { xmlMode: true });
}

/**
 * Reject SVG markup containing scripts, event handlers, foreignObject,
 * external/data <use>, dangerous URLs, CDATA CSS payloads, dangerous processing
 * instructions, or href-targeting animations.
 */
export function assertSafeSvg(svgInput, label = 'SVG') {
  const svgText = Buffer.isBuffer(svgInput) || svgInput instanceof Uint8Array
    ? decodeXmlBuffer(svgInput)
    : svgInput;
  assertSafeXml(svgText, label);
  const doc = parseDocument(svgText, { xmlMode: true, decodeEntities: true });
  assertSafeDomDepth(doc, IMPORT_LIMITS.maxDomDepth, label);
  const hazards = [];
  walkSvgDom(doc, { sanitize: false, hazards });
  if (hazards.length > 0) {
    throw httpError(400, `${label} contains disallowed active SVG content (${hazards[0]}).`);
  }
}

function readZipEntryPrefix(entry, maxPrefixBytes = 4096) {
  if (!entry || entry.isDirectory) return Buffer.alloc(0);
  const method = entry.header?.method ?? 0;
  let comp;
  try {
    comp = entry.getCompressedData();
  } catch {
    return Buffer.alloc(0);
  }
  if (!comp || comp.length === 0) return Buffer.alloc(0);
  if (method === 0) {
    return comp.subarray(0, Math.min(comp.length, maxPrefixBytes));
  }
  if (method === 8) {
    const sliceSizes = [Math.min(comp.length, maxPrefixBytes), 1024, 256, 64];
    for (const sliceLen of sliceSizes) {
      if (sliceLen <= 0) continue;
      try {
        const out = zlib.inflateRawSync(comp.subarray(0, sliceLen), {
          finishFlush: zlib.constants.Z_SYNC_FLUSH,
          maxOutputLength: maxPrefixBytes * 16,
        });
        if (out && out.length > 0) {
          return out.subarray(0, Math.min(out.length, maxPrefixBytes));
        }
      } catch (err) {
        if (err && err.code === 'ERR_BUFFER_TOO_LARGE') continue;
        break;
      }
    }
  }
  return Buffer.alloc(0);
}

/**
 * Inspect EVERY non-directory entry in an EPUB ZIP archive (regardless of filename extension):
 * - enforces per-image byte cap without fully decompressing large non-image media (e.g. CJK fonts)
 * - parses binary/SVG headers by magic bytes, manifest media-type, and extension to block pixel floods
 * - decodes UTF-8/UTF-16 and enforces XML and active-content safety on standalone SVG entries
 */
export function validateEpubImages(zip, limits = {}, opts = {}) {
  const lim = mergeLimits(limits);
  if (!zip || typeof zip.getEntries !== 'function') {
    throw httpError(400, 'Invalid EPUB archive.');
  }
  const mediaTypesByPath = opts?.mediaTypesByPath instanceof Map ? opts.mediaTypesByPath : null;

  for (const entry of zip.getEntries()) {
    if (entry.isDirectory) continue;

    const normLower = normalizeLookupPath(entry.entryName).toLowerCase();
    const declaredMediaType = mediaTypesByPath ? String(mediaTypesByPath.get(normLower) || '').toLowerCase() : '';
    const isDeclaredImage = IMAGE_EXT_RE.test(entry.entryName) || declaredMediaType.startsWith('image/');

    const declaredSize = Number(entry.header?.size ?? 0);
    const compressedSize = Number(entry.header?.compressedSize ?? 0);
    const effectiveSize =
      entry.header?.method === 0 ? Math.max(declaredSize, compressedSize) : declaredSize;

    if (effectiveSize > lim.maxImageBytes) {
      if (isDeclaredImage) {
        throw httpError(
          413,
          `EPUB image "${entry.entryName}" exceeds the maximum allowed image size.`
        );
      }
      // Large non-image entry (e.g. embedded CJK font): sniff leading bytes only so we
      // never allocate tens of MB for fonts, while still catching disguised oversized images/SVGs.
      const prefix = readZipEntryPrefix(entry, 4096);
      if (detectBinaryImageMagic(prefix) || looksLikeSvgBuffer(prefix, entry.entryName, declaredMediaType)) {
        throw httpError(
          413,
          `EPUB image "${entry.entryName}" exceeds the maximum allowed image size.`
        );
      }
      continue;
    }

    const buf = safeReadZipEntry(entry, lim.maxImageBytes, lim);
    if (!buf || buf.length === 0) continue;

    if (buf.length > lim.maxImageBytes && (isDeclaredImage || detectBinaryImageMagic(buf) || looksLikeSvgBuffer(buf, entry.entryName, declaredMediaType))) {
      throw httpError(
        413,
        `EPUB image "${entry.entryName}" exceeds the maximum allowed image size.`
      );
    }

    // Check binary image dimensions regardless of filename extension (catches disguised bombs).
    const binaryDims =
      parsePngDimensions(buf) ||
      parseJpegDimensions(buf) ||
      parseGifDimensions(buf) ||
      parseWebpDimensions(buf) ||
      parseBmpDimensions(buf) ||
      parseTiffDimensions(buf) ||
      parseIsobmffImageDimensions(buf);

    if (binaryDims) {
      checkImageDimensions(binaryDims.width, binaryDims.height, entry.entryName, lim);
      continue;
    }

    if (looksLikeSvgBuffer(buf, entry.entryName, declaredMediaType)) {
      const svgText = decodeXmlBuffer(buf);
      if (opts?.allowSanitizableSvg) {
        assertSafeXml(svgText, `EPUB SVG image "${entry.entryName}"`);
        const svgDoc = parseDocument(svgText, { xmlMode: true, decodeEntities: true });
        assertSafeDomDepth(svgDoc, lim.maxDomDepth, `EPUB SVG image "${entry.entryName}"`);
      } else {
        assertSafeSvg(svgText, `EPUB SVG image "${entry.entryName}"`);
      }
      const svgDims = parseSvgDimensions(svgText);
      for (const dim of svgDims) {
        checkImageDimensions(dim.width, dim.height, entry.entryName, lim);
      }
    }
  }
}
