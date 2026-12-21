import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import zlib from 'node:zlib';
import {
  atomicWriteFile,
  atomicWriteJson,
  ensureDir,
  readJsonIfExists,
  safeResolve,
} from '../fs-atomic.mjs';
import { ensureArchiveLayout } from '../archive.mjs';

export const BACKUP_FORMAT = 'alexandria-archive-backup';
export const BACKUP_VERSION = 1;
export const MAX_BACKUP_ENTRIES = 20_000;
export const MAX_BACKUP_UNCOMPRESSED_BYTES = 500 * 1024 * 1024;
const MAX_BACKUP_ZIP_BYTES = 550 * 1024 * 1024;
const MAX_RETENTION_LIMIT = 10_000;

export const BACKUP_FILENAME_RE = /^alexandria-backup-(\d{4}-\d{2}-\d{2})(?:-(\d{6}))?\.zip$/;

const DEFAULT_BACKUP_SETTINGS = Object.freeze({
  enabled: false,
  folder: null,
  keepDaily: 7,
  keepWeekly: 4,
  keepMonthly: 12,
  lastBackupAt: null,
  lastBackupFile: null,
});

const FORBIDDEN_STATE_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

function httpError(statusCode, message) {
  const err = new Error(message);
  err.statusCode = statusCode;
  return err;
}

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) {
      c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
    }
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(buf) {
  if (typeof zlib.crc32 === 'function') {
    return zlib.crc32(buf) >>> 0;
  }
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function sha256Hex(buf) {
  return crypto.createHash('sha256').update(buf).digest('hex');
}

function toDosTimeDate(date) {
  const d = date instanceof Date && !Number.isNaN(date.getTime()) ? date : new Date();
  const year = Math.max(1980, Math.min(2107, d.getUTCFullYear()));
  const dosTime =
    ((d.getUTCHours() & 0x1f) << 11) |
    ((d.getUTCMinutes() & 0x3f) << 5) |
    ((d.getUTCSeconds() >> 1) & 0x1f);
  const dosDate =
    (((year - 1980) & 0x7f) << 9) |
    (((d.getUTCMonth() + 1) & 0x0f) << 5) |
    (d.getUTCDate() & 0x1f);
  return { dosTime, dosDate };
}

function normalizeNow(now) {
  if (now === undefined || now === null) return new Date();
  const d = now instanceof Date ? new Date(now.getTime()) : new Date(now);
  if (Number.isNaN(d.getTime())) {
    throw httpError(400, 'Invalid date provided.');
  }
  return d;
}

function formatUtcDate(date) {
  const y = String(date.getUTCFullYear()).padStart(4, '0');
  const m = String(date.getUTCMonth() + 1).padStart(2, '0');
  const d = String(date.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function formatUtcTimeCompact(date) {
  const hh = String(date.getUTCHours()).padStart(2, '0');
  const mm = String(date.getUTCMinutes()).padStart(2, '0');
  const ss = String(date.getUTCSeconds()).padStart(2, '0');
  return `${hh}${mm}${ss}`;
}

function formatTrashStamp(date) {
  const y = String(date.getUTCFullYear()).padStart(4, '0');
  const m = String(date.getUTCMonth() + 1).padStart(2, '0');
  const d = String(date.getUTCDate()).padStart(2, '0');
  const hh = String(date.getUTCHours()).padStart(2, '0');
  const mm = String(date.getUTCMinutes()).padStart(2, '0');
  const ss = String(date.getUTCSeconds()).padStart(2, '0');
  return `${y}-${m}-${d}T${hh}-${mm}-${ss}`;
}

function isValidCalendarDate(dateStr) {
  if (typeof dateStr !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) return false;
  const [y, m, d] = dateStr.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  return (
    dt.getUTCFullYear() === y &&
    dt.getUTCMonth() === m - 1 &&
    dt.getUTCDate() === d
  );
}

function isValidCompactTime(timeStr) {
  if (!timeStr) return true;
  if (!/^\d{6}$/.test(timeStr)) return false;
  const hh = Number(timeStr.slice(0, 2));
  const mm = Number(timeStr.slice(2, 4));
  const ss = Number(timeStr.slice(4, 6));
  return hh >= 0 && hh <= 23 && mm >= 0 && mm <= 59 && ss >= 0 && ss <= 59;
}

function isoWeekKey(dateStr) {
  const [y, m, d] = dateStr.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  const dayNum = dt.getUTCDay() || 7; // Monday = 1 .. Sunday = 7
  dt.setUTCDate(dt.getUTCDate() + 4 - dayNum);
  const yearStart = new Date(Date.UTC(dt.getUTCFullYear(), 0, 1));
  const weekNo = Math.ceil(((dt - yearStart) / 86_400_000 + 1) / 7);
  return `${dt.getUTCFullYear()}-W${String(weekNo).padStart(2, '0')}`;
}

async function resolveRealIfPossible(targetPath) {
  const abs = path.resolve(targetPath);
  const missingParts = [];
  let cursor = abs;
  while (true) {
    try {
      const real = await fs.realpath(cursor);
      return missingParts.length ? path.join(real, ...missingParts.reverse()) : real;
    } catch (err) {
      if (!err || (err.code !== 'ENOENT' && err.code !== 'ENOTDIR')) {
        return abs;
      }
      const parent = path.dirname(cursor);
      if (parent === cursor) return abs;
      missingParts.push(path.basename(cursor));
      cursor = parent;
    }
  }
}

function isSameOrInsideSync(candidatePath, rootPath) {
  const absCandidate = path.resolve(candidatePath);
  const absRoot = path.resolve(rootPath);
  const a = process.platform === 'win32' ? absCandidate.toLowerCase() : absCandidate;
  const b = process.platform === 'win32' ? absRoot.toLowerCase() : absRoot;
  const rel = path.relative(b, a);
  return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel));
}

async function isSameOrInside(candidatePath, rootPath) {
  if (isSameOrInsideSync(candidatePath, rootPath)) return true;
  const realCandidate = await resolveRealIfPossible(candidatePath);
  const realRoot = await resolveRealIfPossible(rootPath);
  return isSameOrInsideSync(realCandidate, realRoot);
}

async function pathExists(p) {
  try {
    await fs.access(p);
    return true;
  } catch {
    return false;
  }
}

async function renameWithRetry(src, dest) {
  let lastErr = null;
  for (let attempt = 0; attempt < 8; attempt++) {
    try {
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

/**
 * Validate a relative POSIX path inside a backup zip or manifest.
 * Rejects null bytes, backslashes, absolute paths, drive letters, and dot/dot-dot segments.
 */
function assertSafeRelativePosixPath(relPath, label = 'Backup path', { allowTrailingSlash = false } = {}) {
  if (typeof relPath !== 'string' || relPath.length === 0) {
    throw httpError(400, `${label} must be a non-empty string.`);
  }
  if (relPath.includes('\0')) {
    throw httpError(400, `${label} contains a null byte.`);
  }
  if (relPath.includes('\\')) {
    throw httpError(400, `${label} contains a backslash: ${relPath}`);
  }
  if (relPath.startsWith('/')) {
    throw httpError(400, `${label} must not be absolute: ${relPath}`);
  }
  if (/^[A-Za-z]:/.test(relPath)) {
    throw httpError(400, `${label} must not include a drive prefix: ${relPath}`);
  }
  const isDir = allowTrailingSlash && relPath.endsWith('/');
  const trimmed = isDir ? relPath.slice(0, -1) : relPath;
  if (!trimmed) {
    throw httpError(400, `${label} is empty.`);
  }
  if (trimmed.endsWith('/')) {
    throw httpError(400, `${label} has an empty path segment: ${relPath}`);
  }
  const parts = trimmed.split('/');
  for (const seg of parts) {
    if (!seg || seg === '.' || seg === '..') {
      throw httpError(400, `${label} contains an unsafe segment: ${relPath}`);
    }
  }
  return trimmed;
}

/**
 * Build a standards-compliant ZIP archive buffer with UTF-8 filenames.
 */
function buildZip(entries) {
  const localParts = [];
  const centralParts = [];
  let offset = 0;

  if (entries.length > 0xfffe) {
    throw httpError(400, 'Backup exceeds ZIP32 entry limit.');
  }

  for (const entry of entries) {
    const name = String(entry.name || '');
    const nameBuf = Buffer.from(name, 'utf8');
    const uncompressed = Buffer.isBuffer(entry.data)
      ? entry.data
      : entry.data instanceof Uint8Array
        ? Buffer.from(entry.data)
        : Buffer.from(String(entry.data ?? ''), 'utf8');

    const crc = crc32(uncompressed);
    const forceStore = Boolean(entry.store) || uncompressed.length === 0;
    const compressed = forceStore ? uncompressed : zlib.deflateRawSync(uncompressed, { level: 6 });
    const useStore = forceStore || compressed.length >= uncompressed.length;
    const payload = useStore ? uncompressed : compressed;
    const method = useStore ? 0 : 8;
    const { dosTime, dosDate } = toDosTimeDate(entry.date);
    const flags = 0x0800; // UTF-8 filename encoding

    const localHeader = Buffer.alloc(30 + nameBuf.length);
    localHeader.writeUInt32LE(0x04034b50, 0);
    localHeader.writeUInt16LE(20, 4);
    localHeader.writeUInt16LE(flags, 6);
    localHeader.writeUInt16LE(method, 8);
    localHeader.writeUInt16LE(dosTime, 10);
    localHeader.writeUInt16LE(dosDate, 12);
    localHeader.writeUInt32LE(crc, 14);
    localHeader.writeUInt32LE(payload.length, 18);
    localHeader.writeUInt32LE(uncompressed.length, 22);
    localHeader.writeUInt16LE(nameBuf.length, 26);
    localHeader.writeUInt16LE(0, 28);
    nameBuf.copy(localHeader, 30);

    localParts.push(localHeader, payload);

    const centralHeader = Buffer.alloc(46 + nameBuf.length);
    centralHeader.writeUInt32LE(0x02014b50, 0);
    centralHeader.writeUInt16LE(20, 4);
    centralHeader.writeUInt16LE(20, 6);
    centralHeader.writeUInt16LE(flags, 8);
    centralHeader.writeUInt16LE(method, 10);
    centralHeader.writeUInt16LE(dosTime, 12);
    centralHeader.writeUInt16LE(dosDate, 14);
    centralHeader.writeUInt32LE(crc, 16);
    centralHeader.writeUInt32LE(payload.length, 20);
    centralHeader.writeUInt32LE(uncompressed.length, 24);
    centralHeader.writeUInt16LE(nameBuf.length, 28);
    centralHeader.writeUInt16LE(0, 30);
    centralHeader.writeUInt16LE(0, 32);
    centralHeader.writeUInt16LE(0, 34);
    centralHeader.writeUInt16LE(0, 36);
    centralHeader.writeUInt32LE(0, 38);
    centralHeader.writeUInt32LE(offset, 42);
    nameBuf.copy(centralHeader, 46);

    centralParts.push(centralHeader);
    offset += localHeader.length + payload.length;
    if (offset > 0xffffffff) {
      throw httpError(400, 'Backup exceeds ZIP32 size limit.');
    }
  }

  const centralSize = centralParts.reduce((sum, part) => sum + part.length, 0);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(0, 4);
  eocd.writeUInt16LE(0, 6);
  eocd.writeUInt16LE(centralParts.length, 8);
  eocd.writeUInt16LE(centralParts.length, 10);
  eocd.writeUInt32LE(centralSize, 12);
  eocd.writeUInt32LE(offset, 16);
  eocd.writeUInt16LE(0, 20);

  return Buffer.concat([...localParts, ...centralParts, eocd]);
}

/**
 * Parse and decompress a ZIP buffer with strict structural, path, CRC-32,
 * entry count, and decompression bomb protections.
 */
function parseAndValidateZip(buf, {
  maxEntries = MAX_BACKUP_ENTRIES,
  maxTotalBytes = MAX_BACKUP_UNCOMPRESSED_BYTES,
} = {}) {
  if (!Buffer.isBuffer(buf) || buf.length < 22) {
    throw httpError(400, 'Backup file is not a valid ZIP archive.');
  }

  // Locate End of Central Directory (EOCD) scanning backwards within max comment length (65535).
  const minOffset = Math.max(0, buf.length - 22 - 65535);
  let eocdOffset = -1;
  for (let i = buf.length - 22; i >= minOffset; i--) {
    if (buf.readUInt32LE(i) === 0x06054b50) {
      const commentLen = buf.readUInt16LE(i + 20);
      if (i + 22 + commentLen === buf.length) {
        eocdOffset = i;
        break;
      }
    }
  }
  if (eocdOffset === -1) {
    throw httpError(400, 'Backup file is corrupted: missing ZIP central directory.');
  }

  const diskNumber = buf.readUInt16LE(eocdOffset + 4);
  const cdStartDisk = buf.readUInt16LE(eocdOffset + 6);
  const diskEntries = buf.readUInt16LE(eocdOffset + 8);
  const totalEntries = buf.readUInt16LE(eocdOffset + 10);
  const cdSize = buf.readUInt32LE(eocdOffset + 12);
  const cdOffset = buf.readUInt32LE(eocdOffset + 16);

  if (diskNumber !== 0 || cdStartDisk !== 0 || diskEntries !== totalEntries) {
    throw httpError(400, 'Multi-disk ZIP backups are not supported.');
  }
  if (totalEntries === 0xffff || cdSize === 0xffffffff || cdOffset === 0xffffffff) {
    throw httpError(400, 'Backup exceeds maximum allowed ZIP limits.');
  }
  if (totalEntries > maxEntries) {
    throw httpError(400, `Backup has too many entries (${totalEntries} exceeds limit of ${maxEntries}).`);
  }
  if (cdOffset + cdSize > eocdOffset) {
    throw httpError(400, 'Backup file is corrupted: central directory extends past end of archive.');
  }

  const entries = [];
  const seenNames = new Set();
  let declaredTotalBytes = 0;
  let actualTotalBytes = 0;
  let pos = cdOffset;

  for (let i = 0; i < totalEntries; i++) {
    if (pos + 46 > cdOffset + cdSize) {
      throw httpError(400, 'Backup file is corrupted: truncated central directory entry.');
    }
    if (buf.readUInt32LE(pos) !== 0x02014b50) {
      throw httpError(400, 'Backup file is corrupted: invalid central directory header.');
    }

    const flags = buf.readUInt16LE(pos + 8);
    const method = buf.readUInt16LE(pos + 10);
    const expectedCrc = buf.readUInt32LE(pos + 16);
    const compressedSize = buf.readUInt32LE(pos + 20);
    const uncompressedSize = buf.readUInt32LE(pos + 24);
    const nameLen = buf.readUInt16LE(pos + 28);
    const extraLen = buf.readUInt16LE(pos + 30);
    const commentLen = buf.readUInt16LE(pos + 32);
    const localHeaderOffset = buf.readUInt32LE(pos + 42);

    const headerEnd = pos + 46 + nameLen + extraLen + commentLen;
    if (headerEnd > cdOffset + cdSize) {
      throw httpError(400, 'Backup file is corrupted: central directory entry overflows table.');
    }

    if (flags & 0x0001) {
      throw httpError(400, 'Encrypted ZIP backups are not supported.');
    }
    if (method !== 0 && method !== 8) {
      throw httpError(400, `Unsupported ZIP compression method (${method}).`);
    }

    const rawNameBuf = buf.subarray(pos + 46, pos + 46 + nameLen);
    if (rawNameBuf.includes(0)) {
      throw httpError(400, 'Backup entry path contains a null byte.');
    }
    const name = rawNameBuf.toString('utf8');
    assertSafeRelativePosixPath(name, 'ZIP entry path', { allowTrailingSlash: true });

    if (seenNames.has(name)) {
      throw httpError(400, `Backup contains duplicate ZIP entry: ${name}`);
    }
    seenNames.add(name);

    // Verify local file header consistency and bounds.
    if (localHeaderOffset + 30 > cdOffset) {
      throw httpError(400, `Backup file is corrupted: local header out of bounds for ${name}.`);
    }
    if (buf.readUInt32LE(localHeaderOffset) !== 0x04034b50) {
      throw httpError(400, `Backup file is corrupted: invalid local header signature for ${name}.`);
    }
    const localNameLen = buf.readUInt16LE(localHeaderOffset + 26);
    const localExtraLen = buf.readUInt16LE(localHeaderOffset + 28);
    const localNameStart = localHeaderOffset + 30;
    const dataStart = localNameStart + localNameLen + localExtraLen;
    if (dataStart > cdOffset || dataStart + compressedSize > cdOffset) {
      throw httpError(400, `Backup file is corrupted: entry data out of bounds for ${name}.`);
    }
    const localNameBuf = buf.subarray(localNameStart, localNameStart + localNameLen);
    if (!localNameBuf.equals(rawNameBuf)) {
      throw httpError(400, `Backup file is corrupted: mismatched local and central paths for ${name}.`);
    }

    declaredTotalBytes += uncompressedSize;
    if (uncompressedSize > maxTotalBytes || declaredTotalBytes > maxTotalBytes) {
      throw httpError(
        400,
        `Backup exceeds maximum allowed uncompressed size (${maxTotalBytes} bytes).`
      );
    }

    const isDirectory = name.endsWith('/');
    const remainingBudget = maxTotalBytes - actualTotalBytes;
    const compressedSlice = buf.subarray(dataStart, dataStart + compressedSize);
    let data;

    if (isDirectory) {
      if (uncompressedSize !== 0) {
        throw httpError(400, `Backup directory entry has unexpected data: ${name}`);
      }
      data = Buffer.alloc(0);
    } else if (method === 0) {
      if (compressedSize !== uncompressedSize) {
        throw httpError(400, `Backup stored entry size mismatch for ${name}.`);
      }
      if (compressedSize > remainingBudget) {
        throw httpError(
          400,
          `Backup exceeds maximum allowed uncompressed size (${maxTotalBytes} bytes).`
        );
      }
      data = Buffer.from(compressedSlice);
    } else {
      try {
        data = zlib.inflateRawSync(compressedSlice, { maxOutputLength: remainingBudget });
      } catch (err) {
        if (err && err.code === 'ERR_BUFFER_TOO_LARGE') {
          throw httpError(
            400,
            `Backup exceeds maximum allowed uncompressed size (${maxTotalBytes} bytes).`
          );
        }
        throw httpError(400, `Backup entry could not be decompressed (${name}): ${err.message}`);
      }
    }

    actualTotalBytes += data.length;
    if (actualTotalBytes > maxTotalBytes) {
      throw httpError(
        400,
        `Backup exceeds maximum allowed uncompressed size (${maxTotalBytes} bytes).`
      );
    }
    if (data.length !== uncompressedSize) {
      throw httpError(400, `Backup entry size mismatch after decompression for ${name}.`);
    }
    if (!isDirectory && crc32(data) !== expectedCrc) {
      throw httpError(400, `Backup entry failed CRC-32 check: ${name}`);
    }

    entries.push({ name, isDirectory, data });
    pos = headerEnd;
  }

  return entries;
}

/**
 * Recursively collect all regular files in archiveDir without modifying anything.
 */
async function collectArchiveFiles(archiveDir, { includeTrash = false } = {}) {
  const base = path.resolve(archiveDir);
  let stat;
  try {
    stat = await fs.stat(base);
  } catch (err) {
    if (err && err.code === 'ENOENT') {
      throw httpError(404, `Archive directory does not exist: ${base}`);
    }
    throw err;
  }
  if (!stat.isDirectory()) {
    throw httpError(400, `Archive path is not a directory: ${base}`);
  }

  const collected = [];

  async function walk(currentDir, relPrefix) {
    const dirEntries = await fs.readdir(currentDir, { withFileTypes: true });
    dirEntries.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));

    for (const entry of dirEntries) {
      if (entry.isSymbolicLink()) continue;

      const relPosix = relPrefix ? `${relPrefix}/${entry.name}` : entry.name;

      // Skip transient atomic temp files everywhere.
      if (entry.name.endsWith('.tmp')) continue;

      // Skip .trash/ safety snapshots by default, and always skip internal restore staging dirs.
      if (!relPrefix && entry.name === '.trash' && !includeTrash) continue;
      if (relPosix.startsWith('.trash/.staging-restore-')) continue;

      const fullPath = path.join(currentDir, entry.name);
      if (entry.isDirectory()) {
        await walk(fullPath, relPosix);
      } else if (entry.isFile()) {
        const data = await fs.readFile(fullPath);
        collected.push({
          path: relPosix,
          size: data.length,
          sha256: sha256Hex(data),
          data,
        });
      }
    }
  }

  await walk(base, '');
  collected.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
  return collected;
}

/**
 * Compute real archive counts from the in-memory snapshot of archived files.
 */
function computeManifestCounts(files) {
  const workDirs = new Set();
  const manuscriptDirs = new Set();
  let annotations = 0;
  let memories = 0;
  let summons = 0;

  for (const file of files) {
    const p = file.path;

    const bookMatch = /^books\/([^/]+)\/meta\.json$/.exec(p);
    if (bookMatch) {
      try {
        const parsed = JSON.parse(file.data.toString('utf8'));
        if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
          workDirs.add(bookMatch[1]);
        }
      } catch {
        // Ignore malformed JSON when computing summary counts.
      }
      continue;
    }

    const msMatch = /^manuscripts\/([^/]+)\/(.+)$/.exec(p);
    if (msMatch) {
      const inner = msMatch[2].toLowerCase();
      if (inner === 'manuscript.json' || inner.endsWith('.md')) {
        manuscriptDirs.add(msMatch[1]);
      }
      continue;
    }

    if (/^notes\/[^/]+\.jsonl$/i.test(p)) {
      const lines = file.data.toString('utf8').split(/\r?\n/);
      for (const line of lines) {
        const trimmed = line.trim();
        if (!trimmed) continue;
        try {
          const obj = JSON.parse(trimmed);
          if (obj && typeof obj === 'object' && !Array.isArray(obj)) {
            annotations += 1;
          }
        } catch {
          // Skip malformed JSONL line.
        }
      }
      continue;
    }

    if (
      /^memory\/yours\/[^/]+\.md$/i.test(p) ||
      (p.startsWith('memory/her/') && !p.slice('memory/her/'.length).includes('/') && p.toLowerCase().endsWith('.md'))
    ) {
      memories += 1;
      continue;
    }

    if (/^summons\/[^/]+\.json$/i.test(p)) {
      try {
        const parsed = JSON.parse(file.data.toString('utf8'));
        if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
          summons += 1;
        }
      } catch {
        // Ignore malformed JSON.
      }
    }
  }

  return {
    works: workDirs.size,
    manuscripts: manuscriptDirs.size,
    annotations,
    memories,
    summons,
    files: files.length,
  };
}

/**
 * Package the entire archive into one .zip buffer, optionally writing it
 * atomically to `options.destPath` or `options.destDir`.
 * Never modifies anything inside `archiveDir`.
 */
export async function createArchiveBackup(archiveDir, options = {}) {
  const base = path.resolve(archiveDir);
  const now = normalizeNow(options.now);
  const includeTrash = Boolean(options.includeTrash);

  const files = await collectArchiveFiles(base, { includeTrash });
  const counts = computeManifestCounts(files);

  const manifest = {
    format: BACKUP_FORMAT,
    version: BACKUP_VERSION,
    createdAt: now.toISOString(),
    counts,
    files: files.map((f) => ({
      path: f.path,
      size: f.size,
      sha256: f.sha256,
    })),
  };

  const manifestBuf = Buffer.from(JSON.stringify(manifest, null, 2) + '\n', 'utf8');
  const zipEntries = [
    { name: 'backup-manifest.json', data: manifestBuf, date: now },
    ...files.map((f) => ({
      name: `archive/${f.path}`,
      data: f.data,
      date: now,
    })),
  ];

  const buffer = buildZip(zipEntries);
  const totalBytes = files.reduce((sum, f) => sum + f.size, 0);

  let writtenPath = null;
  if (options.destPath) {
    const resolvedDest = path.resolve(options.destPath);
    if (await isSameOrInside(resolvedDest, base)) {
      throw httpError(400, 'Backup destination cannot be inside the archive directory.');
    }
    await atomicWriteFile(resolvedDest, buffer);
    writtenPath = resolvedDest;
  } else if (options.destDir) {
    const resolvedDir = path.resolve(options.destDir);
    if (await isSameOrInside(resolvedDir, base)) {
      throw httpError(400, 'Backup folder cannot be inside the archive directory.');
    }
    await ensureDir(resolvedDir);
    const dateStr = formatUtcDate(now);
    const dailyName = `alexandria-backup-${dateStr}.zip`;
    let filename = options.timestamped
      ? `alexandria-backup-${dateStr}-${formatUtcTimeCompact(now)}.zip`
      : dailyName;

    let candidate = safeResolve(resolvedDir, filename);
    if (!options.timestamped && options.overwrite === false && (await pathExists(candidate))) {
      filename = `alexandria-backup-${dateStr}-${formatUtcTimeCompact(now)}.zip`;
      candidate = safeResolve(resolvedDir, filename);
    }
    await atomicWriteFile(candidate, buffer);
    writtenPath = candidate;
  }

  return {
    buffer,
    manifest,
    fileCount: files.length,
    totalBytes,
    path: writtenPath,
    filename: writtenPath ? path.basename(writtenPath) : null,
  };
}

async function readBackupInputBuffer(backupInput) {
  if (Buffer.isBuffer(backupInput)) {
    if (backupInput.length > MAX_BACKUP_ZIP_BYTES) {
      throw httpError(400, 'Backup file exceeds maximum allowed size.');
    }
    return backupInput;
  }
  if (backupInput instanceof Uint8Array) {
    if (backupInput.byteLength > MAX_BACKUP_ZIP_BYTES) {
      throw httpError(400, 'Backup file exceeds maximum allowed size.');
    }
    return Buffer.from(backupInput);
  }
  if (typeof backupInput === 'string' && backupInput.trim().length > 0) {
    const absPath = path.resolve(backupInput);
    let stat;
    try {
      stat = await fs.stat(absPath);
    } catch {
      throw httpError(400, `Backup file could not be read: ${backupInput}`);
    }
    if (!stat.isFile()) {
      throw httpError(400, `Backup path is not a regular file: ${backupInput}`);
    }
    if (stat.size > MAX_BACKUP_ZIP_BYTES) {
      throw httpError(400, 'Backup file exceeds maximum allowed size.');
    }
    return fs.readFile(absPath);
  }
  throw httpError(400, 'Backup input must be a Buffer or file path.');
}

function validateManifestSchema(manifest) {
  if (!manifest || typeof manifest !== 'object' || Array.isArray(manifest)) {
    throw httpError(400, 'Backup manifest must be a JSON object.');
  }
  if (manifest.format !== BACKUP_FORMAT) {
    throw httpError(400, `Unsupported backup format: ${String(manifest.format ?? 'missing')}.`);
  }
  if (manifest.version !== BACKUP_VERSION) {
    throw httpError(400, `Unsupported backup version: ${String(manifest.version ?? 'missing')}.`);
  }
  if (typeof manifest.createdAt !== 'string' || Number.isNaN(Date.parse(manifest.createdAt))) {
    throw httpError(400, 'Backup manifest has an invalid createdAt timestamp.');
  }
  if (!manifest.counts || typeof manifest.counts !== 'object' || Array.isArray(manifest.counts)) {
    throw httpError(400, 'Backup manifest is missing counts.');
  }
  for (const key of ['works', 'manuscripts', 'annotations', 'memories', 'summons', 'files']) {
    const val = manifest.counts[key];
    if (!Number.isInteger(val) || val < 0) {
      throw httpError(400, `Backup manifest has an invalid count for ${key}.`);
    }
  }
  if (!Array.isArray(manifest.files)) {
    throw httpError(400, 'Backup manifest files list must be an array.');
  }
  if (manifest.files.length > MAX_BACKUP_ENTRIES) {
    throw httpError(400, `Backup manifest lists too many files (${manifest.files.length}).`);
  }
  if (manifest.counts.files !== manifest.files.length) {
    throw httpError(400, 'Backup manifest file count does not match files list.');
  }

  const seenExact = new Set();
  const seenLower = new Set();
  const dirPrefixesLower = new Set();

  for (const item of manifest.files) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) {
      throw httpError(400, 'Backup manifest contains an invalid file entry.');
    }
    assertSafeRelativePosixPath(item.path, 'Manifest file path', { allowTrailingSlash: false });
    if (!Number.isInteger(item.size) || item.size < 0) {
      throw httpError(400, `Backup manifest has an invalid size for ${item.path}.`);
    }
    if (typeof item.sha256 !== 'string' || !/^[0-9a-f]{64}$/.test(item.sha256)) {
      throw httpError(400, `Backup manifest has an invalid SHA-256 checksum for ${item.path}.`);
    }
    if (seenExact.has(item.path)) {
      throw httpError(400, `Backup manifest contains a duplicate path: ${item.path}`);
    }
    const lower = item.path.toLowerCase();
    if (seenLower.has(lower)) {
      throw httpError(400, `Backup manifest contains colliding paths: ${item.path}`);
    }
    seenExact.add(item.path);
    seenLower.add(lower);

    const parts = lower.split('/');
    for (let i = 1; i < parts.length; i++) {
      dirPrefixesLower.add(parts.slice(0, i).join('/'));
    }
  }

  for (const lowerFile of seenLower) {
    if (dirPrefixesLower.has(lowerFile)) {
      throw httpError(400, `Backup manifest has conflicting file and directory path: ${lowerFile}`);
    }
  }
}

async function inspectBackupWithEntries(backupInput) {
  const buf = await readBackupInputBuffer(backupInput);
  const zipEntries = parseAndValidateZip(buf, {
    maxEntries: MAX_BACKUP_ENTRIES,
    maxTotalBytes: MAX_BACKUP_UNCOMPRESSED_BYTES,
  });

  let manifestEntry = null;
  const archiveEntryMap = new Map();

  for (const entry of zipEntries) {
    if (entry.name === 'backup-manifest.json') {
      if (entry.isDirectory) {
        throw httpError(400, 'backup-manifest.json cannot be a directory.');
      }
      manifestEntry = entry;
      continue;
    }

    if (!entry.name.startsWith('archive/')) {
      throw httpError(400, `Unexpected file outside archive/ prefix: ${entry.name}`);
    }
    if (entry.isDirectory) {
      continue;
    }

    const relPath = entry.name.slice('archive/'.length);
    assertSafeRelativePosixPath(relPath, 'Archived file path', { allowTrailingSlash: false });
    archiveEntryMap.set(relPath, entry.data);
  }

  if (!manifestEntry) {
    throw httpError(400, 'Backup is missing backup-manifest.json.');
  }

  let manifest;
  try {
    manifest = JSON.parse(manifestEntry.data.toString('utf8'));
  } catch {
    throw httpError(400, 'Backup manifest is not valid JSON.');
  }

  validateManifestSchema(manifest);

  if (archiveEntryMap.size !== manifest.files.length) {
    throw httpError(
      400,
      `Backup file mismatch: archive contains ${archiveEntryMap.size} files, manifest lists ${manifest.files.length}.`
    );
  }

  let totalBytes = 0;
  const verifiedFiles = [];

  for (const item of manifest.files) {
    const data = archiveEntryMap.get(item.path);
    if (!data) {
      throw httpError(400, `Backup is missing file listed in manifest: ${item.path}`);
    }
    if (data.length !== item.size) {
      throw httpError(
        400,
        `Backup file size mismatch for ${item.path} (expected ${item.size}, got ${data.length}).`
      );
    }
    const actualHash = sha256Hex(data);
    if (actualHash !== item.sha256) {
      throw httpError(400, `Backup file failed SHA-256 verification: ${item.path}`);
    }
    totalBytes += data.length;
    if (totalBytes > MAX_BACKUP_UNCOMPRESSED_BYTES) {
      throw httpError(400, 'Backup exceeds maximum allowed uncompressed size.');
    }
    verifiedFiles.push({
      path: item.path,
      size: data.length,
      sha256: actualHash,
      data,
    });
  }

  return {
    ok: true,
    manifest,
    fileCount: verifiedFiles.length,
    totalBytes,
    files: verifiedFiles,
  };
}

/**
 * Inspect and thoroughly verify a backup zip (Buffer or file path) without writing to disk.
 */
export async function inspectBackup(backupInput) {
  const { ok, manifest, fileCount, totalBytes } = await inspectBackupWithEntries(backupInput);
  return { ok, manifest, fileCount, totalBytes };
}

/**
 * Restore an archive from a verified backup zip.
 * Always validates the backup before touching `archiveDir`, preserves all current
 * archive contents into `<archiveDir>/.trash/pre-restore-<timestamp>-<random>/`,
 * stages and verifies extracted files, and rolls back automatically on failure.
 */
export async function restoreArchiveBackup(archiveDir, backupInput, options = {}) {
  // 1. Validate thoroughly BEFORE touching archiveDir at all.
  const inspected = await inspectBackupWithEntries(backupInput);

  const base = path.resolve(archiveDir);
  const now = normalizeNow(options.now);
  await ensureDir(base);

  const trashRoot = safeResolve(base, '.trash');
  await ensureDir(trashRoot);

  const rand = crypto.randomBytes(4).toString('hex');
  const stamp = formatTrashStamp(now);
  const stagingDir = safeResolve(trashRoot, `.staging-restore-${stamp}-${rand}`);
  const preservedAt = safeResolve(trashRoot, `pre-restore-${stamp}-${rand}`);

  // 2. Stage all backup files into a temporary directory on the same filesystem
  //    and verify every written file's SHA-256 on disk before moving anything live.
  try {
    await ensureDir(stagingDir);
    for (const file of inspected.files) {
      const stagedPath = safeResolve(stagingDir, ...file.path.split('/'));
      await atomicWriteFile(stagedPath, file.data);
      const written = await fs.readFile(stagedPath);
      if (written.length !== file.size || sha256Hex(written) !== file.sha256) {
        throw httpError(500, `Staged file failed verification: ${file.path}`);
      }
    }
  } catch (err) {
    try { await fs.rm(stagingDir, { recursive: true, force: true }); } catch {}
    throw err;
  }

  // 3. Preserve all current archive contents (excluding .trash/) into preservedAt.
  await ensureDir(preservedAt);
  const movedToPreserved = [];

  try {
    const existingTop = await fs.readdir(base, { withFileTypes: true });
    for (const entry of existingTop) {
      if (entry.name === '.trash') continue;
      const src = safeResolve(base, entry.name);
      const dest = safeResolve(preservedAt, entry.name);
      await renameWithRetry(src, dest);
      movedToPreserved.push(entry.name);
    }
  } catch (err) {
    // Roll back any entries already moved into preservedAt.
    for (const name of movedToPreserved) {
      try {
        await renameWithRetry(safeResolve(preservedAt, name), safeResolve(base, name));
      } catch {}
    }
    try { await fs.rm(preservedAt, { recursive: true, force: true }); } catch {}
    try { await fs.rm(stagingDir, { recursive: true, force: true }); } catch {}
    throw err;
  }

  // 4. Atomically move staged contents into archiveDir and ensure archive layout.
  const movedIntoArchive = [];
  try {
    const stagedTop = await fs.readdir(stagingDir, { withFileTypes: true });
    for (const entry of stagedTop) {
      if (entry.name === '.trash') {
        // Never overwrite preservedAt or staging inside .trash if a backup included .trash.
        const stagedTrash = safeResolve(stagingDir, '.trash');
        const innerEntries = await fs.readdir(stagedTrash, { withFileTypes: true });
        for (const inner of innerEntries) {
          if (inner.name === path.basename(preservedAt) || inner.name.startsWith('.staging-restore-')) {
            continue;
          }
          const destTrashItem = safeResolve(trashRoot, inner.name);
          if (!(await pathExists(destTrashItem))) {
            await renameWithRetry(safeResolve(stagedTrash, inner.name), destTrashItem);
          }
        }
        continue;
      }

      const src = safeResolve(stagingDir, entry.name);
      const dest = safeResolve(base, entry.name);
      await renameWithRetry(src, dest);
      movedIntoArchive.push(entry.name);
    }

    if (typeof options._beforeFinalize === 'function') {
      await options._beforeFinalize({ base, preservedAt, movedIntoArchive });
    }

    await ensureArchiveLayout(base);
  } catch (err) {
    // Rollback: remove partially moved backup entries (excluding .trash) and restore preserved snapshot.
    try {
      const currentTop = await fs.readdir(base, { withFileTypes: true });
      for (const entry of currentTop) {
        if (entry.name === '.trash') continue;
        await fs.rm(safeResolve(base, entry.name), { recursive: true, force: true });
      }
      let allRestored = true;
      for (const name of movedToPreserved) {
        try {
          await renameWithRetry(safeResolve(preservedAt, name), safeResolve(base, name));
        } catch {
          allRestored = false;
        }
      }
      if (allRestored) {
        await fs.rm(preservedAt, { recursive: true, force: true });
      }
    } catch {
      // Best-effort rollback; preservedAt still holds any unmoved snapshot files.
    }
    try { await fs.rm(stagingDir, { recursive: true, force: true }); } catch {}
    throw err;
  }

  // 5. Remove temporary staging directory; preservedAt stays intact under .trash/.
  try {
    await fs.rm(stagingDir, { recursive: true, force: true });
  } catch {}

  return {
    ok: true,
    restoredFiles: inspected.fileCount,
    preservedAt,
    manifest: inspected.manifest,
  };
}

function validateRetentionInt(value, fieldName) {
  if (!Number.isInteger(value) || value < 1 || value > MAX_RETENTION_LIMIT) {
    throw httpError(
      400,
      `${fieldName} must be a positive integer between 1 and ${MAX_RETENTION_LIMIT}.`
    );
  }
  return value;
}

function normalizeStoredBackupSettings(raw) {
  const obj = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
  const keepDaily = Number.isInteger(obj.keepDaily) && obj.keepDaily >= 1
    ? obj.keepDaily
    : DEFAULT_BACKUP_SETTINGS.keepDaily;
  const keepWeekly = Number.isInteger(obj.keepWeekly) && obj.keepWeekly >= 1
    ? obj.keepWeekly
    : DEFAULT_BACKUP_SETTINGS.keepWeekly;
  const keepMonthly = Number.isInteger(obj.keepMonthly) && obj.keepMonthly >= 1
    ? obj.keepMonthly
    : DEFAULT_BACKUP_SETTINGS.keepMonthly;

  return {
    enabled: Boolean(obj.enabled),
    folder: typeof obj.folder === 'string' && obj.folder.trim() ? obj.folder : null,
    keepDaily,
    keepWeekly,
    keepMonthly,
    lastBackupAt: typeof obj.lastBackupAt === 'string' ? obj.lastBackupAt : null,
    lastBackupFile: typeof obj.lastBackupFile === 'string' ? obj.lastBackupFile : null,
  };
}

async function readStateObject(archiveDir) {
  const statePath = safeResolve(archiveDir, 'state.json');
  const existing = await readJsonIfExists(statePath, {});
  const next = Object.create(null);
  if (existing && typeof existing === 'object' && !Array.isArray(existing)) {
    for (const [k, v] of Object.entries(existing)) {
      if (!FORBIDDEN_STATE_KEYS.has(k)) {
        next[k] = v;
      }
    }
  }
  return { statePath, state: Object.fromEntries(Object.entries(next)) };
}

/**
 * Read automatic backup settings from `<archiveDir>/state.json` under `backup`.
 */
export async function getBackupSettings(archiveDir) {
  const { state } = await readStateObject(archiveDir);
  return normalizeStoredBackupSettings(state.backup);
}

/**
 * Update automatic backup settings in `<archiveDir>/state.json` under `backup`.
 * Validates that `folder` is not inside `archiveDir` and retention limits are positive integers.
 */
export async function updateBackupSettings(archiveDir, settings) {
  if (!settings || typeof settings !== 'object' || Array.isArray(settings)) {
    throw httpError(400, 'Backup settings must be an object.');
  }

  const base = path.resolve(archiveDir);
  const { statePath, state } = await readStateObject(base);
  const current = normalizeStoredBackupSettings(state.backup);
  const next = { ...current };

  if (Object.prototype.hasOwnProperty.call(settings, 'enabled')) {
    if (typeof settings.enabled !== 'boolean') {
      throw httpError(400, 'enabled must be a boolean.');
    }
    next.enabled = settings.enabled;
  }

  if (Object.prototype.hasOwnProperty.call(settings, 'folder')) {
    if (settings.folder === null || settings.folder === '') {
      next.folder = null;
    } else if (typeof settings.folder === 'string') {
      const trimmed = settings.folder.trim();
      if (!trimmed || trimmed.includes('\0')) {
        throw httpError(400, 'Backup folder path is invalid.');
      }
      const resolvedFolder = path.resolve(trimmed);
      if (await isSameOrInside(resolvedFolder, base)) {
        throw httpError(400, 'Backup folder cannot be inside the archive directory.');
      }
      next.folder = resolvedFolder;
    } else {
      throw httpError(400, 'Backup folder must be a path string or null.');
    }
  }

  if (Object.prototype.hasOwnProperty.call(settings, 'keepDaily')) {
    next.keepDaily = validateRetentionInt(settings.keepDaily, 'keepDaily');
  }
  if (Object.prototype.hasOwnProperty.call(settings, 'keepWeekly')) {
    next.keepWeekly = validateRetentionInt(settings.keepWeekly, 'keepWeekly');
  }
  if (Object.prototype.hasOwnProperty.call(settings, 'keepMonthly')) {
    next.keepMonthly = validateRetentionInt(settings.keepMonthly, 'keepMonthly');
  }

  if (Object.prototype.hasOwnProperty.call(settings, 'lastBackupAt')) {
    if (settings.lastBackupAt === null) {
      next.lastBackupAt = null;
    } else if (
      typeof settings.lastBackupAt === 'string' &&
      !Number.isNaN(Date.parse(settings.lastBackupAt))
    ) {
      next.lastBackupAt = settings.lastBackupAt;
    } else {
      throw httpError(400, 'lastBackupAt must be an ISO timestamp string or null.');
    }
  }

  if (Object.prototype.hasOwnProperty.call(settings, 'lastBackupFile')) {
    if (settings.lastBackupFile === null) {
      next.lastBackupFile = null;
    } else if (typeof settings.lastBackupFile === 'string' && settings.lastBackupFile.trim()) {
      next.lastBackupFile = settings.lastBackupFile.trim();
    } else {
      throw httpError(400, 'lastBackupFile must be a non-empty string or null.');
    }
  }

  const plainState = { ...state, backup: next };
  await atomicWriteJson(statePath, plainState);
  return next;
}

/**
 * List Alexandria backup files in `folder`, newest first.
 * Ignores all non-Alexandria files and subdirectories.
 */
export async function listBackups(folder) {
  if (typeof folder !== 'string' || !folder.trim()) {
    throw httpError(400, 'Backup folder must be a non-empty path.');
  }
  const absFolder = path.resolve(folder);
  let dirEntries;
  try {
    dirEntries = await fs.readdir(absFolder, { withFileTypes: true });
  } catch (err) {
    if (err && err.code === 'ENOENT') return [];
    throw err;
  }

  const items = [];
  for (const entry of dirEntries) {
    if (!entry.isFile()) continue;
    const match = BACKUP_FILENAME_RE.exec(entry.name);
    if (!match) continue;

    const date = match[1];
    const time = match[2] || '';
    if (!isValidCalendarDate(date) || !isValidCompactTime(time)) continue;

    const fullPath = safeResolve(absFolder, entry.name);
    let stat;
    try {
      stat = await fs.stat(fullPath);
    } catch {
      continue;
    }

    items.push({
      filename: entry.name,
      path: fullPath,
      date,
      size: stat.size,
      mtime: stat.mtime.toISOString(),
      _time: time,
      _mtimeMs: stat.mtimeMs,
    });
  }

  items.sort((a, b) => {
    if (a.date !== b.date) return a.date > b.date ? -1 : 1;
    if (a._time !== b._time) return a._time > b._time ? -1 : 1;
    if (a._mtimeMs !== b._mtimeMs) return b._mtimeMs - a._mtimeMs;
    return a.filename > b.filename ? -1 : a.filename < b.filename ? 1 : 0;
  });

  return items.map(({ filename, path: filePath, date, size, mtime }) => ({
    filename,
    path: filePath,
    date,
    size,
    mtime,
  }));
}

/**
 * Apply Grandfather-Father-Son (GFS) retention to Alexandria backup files in `folder`:
 * - Keeps all backups within the last `keepDaily` distinct backup days
 * - Keeps one backup per ISO week for `keepWeekly` distinct ISO weeks
 * - Keeps one backup per calendar month for `keepMonthly` distinct calendar months
 * - Always keeps at least 1 backup
 * - Never touches non-Alexandria files in `folder`
 */
export async function thinBackups(
  folder,
  { keepDaily = 7, keepWeekly = 4, keepMonthly = 12, now = new Date() } = {}
) {
  validateRetentionInt(keepDaily, 'keepDaily');
  validateRetentionInt(keepWeekly, 'keepWeekly');
  validateRetentionInt(keepMonthly, 'keepMonthly');
  const nowDate = normalizeNow(now);
  const nowDateStr = formatUtcDate(nowDate);

  const backups = await listBackups(folder);
  if (backups.length <= 1) {
    return { kept: backups, removed: [] };
  }

  const absFolder = path.resolve(folder);
  const keepSet = new Set();

  // Partition future-dated backups (newer than `now`) so they are never deleted.
  const eligible = [];
  for (const b of backups) {
    if (b.date > nowDateStr) {
      keepSet.add(b.filename);
    } else {
      eligible.push(b);
    }
  }

  // 1. Daily tier: keep ALL backups from the `keepDaily` most recent distinct backup days.
  const dailyDates = new Set();
  for (const b of eligible) {
    if (!dailyDates.has(b.date)) {
      if (dailyDates.size >= keepDaily) break;
      dailyDates.add(b.date);
    }
  }
  for (const b of eligible) {
    if (dailyDates.has(b.date)) {
      keepSet.add(b.filename);
    }
  }

  // 2. Weekly tier: keep the newest backup in each of the `keepWeekly` most recent ISO weeks.
  const keptWeeks = new Set();
  for (const b of eligible) {
    const wk = isoWeekKey(b.date);
    if (keptWeeks.has(wk)) continue;
    if (keptWeeks.size >= keepWeekly) break;
    keptWeeks.add(wk);
    keepSet.add(b.filename);
  }

  // 3. Monthly tier: keep the newest backup in each of the `keepMonthly` most recent months.
  const keptMonths = new Set();
  for (const b of eligible) {
    const month = b.date.slice(0, 7);
    if (keptMonths.has(month)) continue;
    if (keptMonths.size >= keepMonthly) break;
    keptMonths.add(month);
    keepSet.add(b.filename);
  }

  // Safety guarantee: always keep at least the single newest backup.
  if (keepSet.size === 0 && backups.length > 0) {
    keepSet.add(backups[0].filename);
  }

  const kept = [];
  const removed = [];

  for (const b of backups) {
    if (keepSet.has(b.filename)) {
      kept.push(b);
    } else {
      // Double-check filename strictly matches Alexandria's backup pattern before unlinking.
      if (!BACKUP_FILENAME_RE.test(b.filename)) {
        kept.push(b);
        continue;
      }
      const target = safeResolve(absFolder, b.filename);
      await fs.unlink(target);
      removed.push(b);
    }
  }

  return { kept, removed };
}

/**
 * Run an automatic daily backup if enabled, a folder is configured, and no backup
 * exists yet for today's date (UTC YYYY-MM-DD). Thins old backups and updates state.
 */
export async function runScheduledBackupIfDue(archiveDir, { now = new Date() } = {}) {
  const base = path.resolve(archiveDir);
  const nowDate = normalizeNow(now);
  const settings = await getBackupSettings(base);

  if (!settings.enabled) {
    return { ran: false, reason: 'disabled', settings };
  }
  if (!settings.folder) {
    return { ran: false, reason: 'no-folder', settings };
  }
  if (await isSameOrInside(settings.folder, base)) {
    throw httpError(400, 'Backup folder cannot be inside the archive directory.');
  }

  await ensureDir(settings.folder);
  const today = formatUtcDate(nowDate);
  const existing = await listBackups(settings.folder);
  const todaysBackup = existing.find((b) => b.date === today);
  if (todaysBackup) {
    return {
      ran: false,
      reason: 'already-backed-up-today',
      date: today,
      existing: todaysBackup,
      settings,
    };
  }

  const created = await createArchiveBackup(base, {
    destDir: settings.folder,
    now: nowDate,
  });

  const thinned = await thinBackups(settings.folder, {
    keepDaily: settings.keepDaily,
    keepWeekly: settings.keepWeekly,
    keepMonthly: settings.keepMonthly,
    now: nowDate,
  });

  const updatedSettings = await updateBackupSettings(base, {
    lastBackupAt: nowDate.toISOString(),
    lastBackupFile: created.filename,
  });

  return {
    ran: true,
    date: today,
    backup: {
      filename: created.filename,
      path: created.path,
      size: created.buffer.length,
      fileCount: created.fileCount,
    },
    manifest: created.manifest,
    thinned,
    settings: updatedSettings,
  };
}

/**
 * Start a background periodic backup check with an immediate initial check.
 * Uses `.unref()` so the timer never keeps Node alive on shutdown.
 */
export function startBackupScheduler(
  archiveDir,
  { intervalMs = 60 * 60 * 1000, onError = null, onBackup = null } = {}
) {
  const ms = Number.isFinite(intervalMs) && intervalMs > 0 ? intervalMs : 60 * 60 * 1000;
  let stopped = false;
  let running = false;

  const tick = async () => {
    if (stopped || running) return;
    running = true;
    try {
      const result = await runScheduledBackupIfDue(archiveDir);
      if (result.ran && typeof onBackup === 'function') {
        onBackup(result);
      }
    } catch (err) {
      if (typeof onError === 'function') {
        onError(err);
      }
    } finally {
      running = false;
    }
  };

  void tick();
  const timer = setInterval(() => {
    void tick();
  }, ms);
  if (typeof timer.unref === 'function') {
    timer.unref();
  }

  return {
    stop() {
      stopped = true;
      clearInterval(timer);
    },
  };
}
