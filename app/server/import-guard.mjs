import fs from 'node:fs/promises';
import path from 'node:path';
import { parseDocument } from 'htmlparser2';
import { getOuterHTML, removeElement } from 'domutils';
import { safeResolve } from './fs-atomic.mjs';
import { httpError, MAX_UPLOAD_BYTES } from './http.mjs';

export const IMPORT_LIMITS = Object.freeze({
  maxArchiveBytes: MAX_UPLOAD_BYTES, // 100 MB
  maxEntries: 5000,
  maxEntryBytes: 20 * 1024 * 1024, // 20 MB
  maxTotalUncompressedBytes: 200 * 1024 * 1024, // 200 MB
  maxCompressionRatio: 100,
  ratioCheckMinBytes: 64 * 1024, // 64 KB
  maxXmlEntityRefs: 50000,
  maxImageBytes: 15 * 1024 * 1024, // 15 MB
  maxImageDimension: 16384,
  maxImagePixels: 64_000_000,
});

const IMAGE_EXT_RE = /\.(png|jpe?g|gif|webp|svg|bmp|tiff?)$/i;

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
    if (effectiveSize > lim.maxEntryBytes || compressed > lim.maxEntryBytes + 1024) {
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
 * Safely locate and read a UTF-8 text entry from a ZIP archive.
 */
export function safeReadZipText(zip, entryPath, maxBytes = IMPORT_LIMITS.maxEntryBytes, limits = {}) {
  assertSafeZipEntryPath(entryPath, 'EPUB entry path');
  const entry = findZipEntry(zip, entryPath);
  if (!entry) return null;
  const data = safeReadZipEntry(entry, maxBytes, limits);
  return data ? data.toString('utf8') : null;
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

/**
 * Guard XML/XHTML/SVG text against Billion Laughs entity expansion, XXE,
 * DOCTYPE internal subsets, and excessive entity reference counts.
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

  // Count entity / character references without catastrophic regex backtracking.
  const entityRe = /&(?:#\d{1,8}|#x[0-9a-fA-F]{1,8}|[A-Za-z_][\w.-]{0,63});/g;
  let count = 0;
  while (entityRe.exec(xmlText) !== null) {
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
  const dibSize = buf.readUInt32LE(14);
  if (dibSize === 12) {
    return { width: buf.readUInt16LE(18), height: buf.readUInt16LE(20), format: 'bmp' };
  }
  if (dibSize >= 40) {
    return {
      width: Math.abs(buf.readInt32LE(18)),
      height: Math.abs(buf.readInt32LE(22)),
      format: 'bmp',
    };
  }
  return null;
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
    em: 16,
    rem: 16,
  };
  const factor = factors[unit];
  return factor ? Math.ceil(num * factor) : Math.ceil(num);
}

function parseSvgDimensions(svgText) {
  const doc = parseDocument(svgText, { xmlMode: true, decodeEntities: true });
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
  let viewBox = '';

  for (const [k, v] of Object.entries(svgNode.attribs)) {
    const lk = localName(k);
    if (lk === 'width') attrW = parseSvgLengthPx(v);
    else if (lk === 'height') attrH = parseSvgLengthPx(v);
    else if (lk === 'viewbox') viewBox = String(v || '');
  }

  if (attrW !== null || attrH !== null) {
    dims.push({ width: attrW || 1, height: attrH || 1, format: 'svg' });
  }

  if (viewBox) {
    const nums = viewBox
      .trim()
      .split(/[\s,]+/)
      .map(Number);
    if (nums.length >= 4 && Number.isFinite(nums[2]) && Number.isFinite(nums[3])) {
      const vbW = Math.ceil(Math.abs(nums[2]));
      const vbH = Math.ceil(Math.abs(nums[3]));
      if (vbW > 0 || vbH > 0) {
        dims.push({ width: vbW || 1, height: vbH || 1, format: 'svg' });
      }
    }
  }

  return dims;
}

function looksLikeSvgBuffer(buf, entryName) {
  if (/\.svg$/i.test(String(entryName || ''))) return true;
  const head = buf.subarray(0, Math.min(buf.length, 512)).toString('utf8').trimStart();
  return /^<(?:\?xml[\s\S]*?<)?(?:[a-zA-Z0-9_-]+:)?svg\b/i.test(head);
}

/**
 * Inspect image dimensions from header bytes (PNG, JPEG, GIF, WebP, BMP, TIFF, SVG).
 */
export function inspectImageDimensions(buf, entryName = '') {
  if (!buf || !buf.length) return null;
  const binary =
    parsePngDimensions(buf) ||
    parseJpegDimensions(buf) ||
    parseGifDimensions(buf) ||
    parseWebpDimensions(buf) ||
    parseBmpDimensions(buf) ||
    parseTiffDimensions(buf);
  if (binary) return binary;
  if (looksLikeSvgBuffer(buf, entryName)) {
    const svgDims = parseSvgDimensions(buf.toString('utf8'));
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
  const s = String(val || '').toLowerCase();
  return (
    /(?:javascript|vbscript)\s*:/i.test(s) ||
    /data\s*:\s*(?:text\/html|image\/svg\+xml)/i.test(s) ||
    /expression\s*\(/i.test(s) ||
    /@import\b/i.test(s)
  );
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
    const data = String(node.data || '');
    if (/<!\s*entity\b/i.test(data) || (/<!\s*doctype\b/i.test(data) && data.includes('['))) {
      hazards.push('forbidden XML DOCTYPE/ENTITY directive');
      if (sanitize) removeElement(node);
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
      const css = node.children.map((c) => (c.type === 'text' ? c.data || '' : '')).join('');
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
 * Strip active/dangerous elements and attributes from SVG markup.
 */
export function sanitizeSvg(svgText) {
  if (typeof svgText !== 'string') return '';
  const doc = parseDocument(svgText, { xmlMode: true, decodeEntities: true });
  const hazards = [];
  walkSvgDom(doc, { sanitize: true, hazards });
  return getOuterHTML(doc, { xmlMode: true });
}

/**
 * Reject SVG markup containing scripts, event handlers, foreignObject,
 * external/data <use>, dangerous URLs, or href-targeting animations.
 */
export function assertSafeSvg(svgText, label = 'SVG') {
  assertSafeXml(svgText, label);
  const doc = parseDocument(svgText, { xmlMode: true, decodeEntities: true });
  const hazards = [];
  walkSvgDom(doc, { sanitize: false, hazards });
  if (hazards.length > 0) {
    throw httpError(400, `${label} contains disallowed active SVG content (${hazards[0]}).`);
  }
}

/**
 * Inspect all image entries in an EPUB ZIP archive:
 * - enforces per-image byte cap
 * - parses binary/SVG headers (by magic bytes as well as extension) to block pixel floods
 * - enforces XML and active-content safety on standalone SVG entries
 */
export function validateEpubImages(zip, limits = {}) {
  const lim = mergeLimits(limits);
  if (!zip || typeof zip.getEntries !== 'function') {
    throw httpError(400, 'Invalid EPUB archive.');
  }

  for (const entry of zip.getEntries()) {
    if (entry.isDirectory) continue;
    if (!IMAGE_EXT_RE.test(entry.entryName)) continue;

    const declaredSize = Number(entry.header?.size ?? 0);
    if (declaredSize > lim.maxImageBytes) {
      throw httpError(
        413,
        `EPUB image "${entry.entryName}" exceeds the maximum allowed image size.`
      );
    }

    const buf = safeReadZipEntry(entry, lim.maxImageBytes, lim);
    if (!buf || buf.length === 0) continue;

    if (buf.length > lim.maxImageBytes) {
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
      parseTiffDimensions(buf);

    if (binaryDims) {
      checkImageDimensions(binaryDims.width, binaryDims.height, entry.entryName, lim);
      continue;
    }

    if (looksLikeSvgBuffer(buf, entry.entryName)) {
      const svgText = buf.toString('utf8');
      assertSafeSvg(svgText, `EPUB SVG image "${entry.entryName}"`);
      const svgDims = parseSvgDimensions(svgText);
      for (const dim of svgDims) {
        checkImageDimensions(dim.width, dim.height, entry.entryName, lim);
      }
    }
  }
}
