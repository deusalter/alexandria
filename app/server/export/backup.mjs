import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import zlib from 'node:zlib';
import bufferModule from 'node:buffer';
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
export const MAX_BACKUP_ENTRIES = 100_000;
export const MAX_BACKUP_UNCOMPRESSED_BYTES = 4 * 1024 * 1024 * 1024; // 4 GiB
const MAX_SINGLE_BUFFER_BYTES = bufferModule.constants.MAX_LENGTH;
const MAX_RETENTION_LIMIT = 10_000;

export const BACKUP_SETTINGS_FILE = 'backup-settings.json';
const RESTORE_MARKER_FILE = '.restore-in-progress.json';

// Matches both archive-tagged backups (alexandria-backup-<tag>-YYYY-MM-DD[-HHMMSS][-N].zip)
// and legacy untagged backups (alexandria-backup-YYYY-MM-DD[-HHMMSS][-N].zip).
export const BACKUP_FILENAME_RE =
  /^alexandria-backup-(?:([a-z0-9](?:[a-z0-9-]*[a-z0-9])?)-)?(\d{4}-\d{2}-\d{2})(?:-(\d{6}))?(?:-(\d+))?\.zip$/;

const ARCHIVE_ID_RE = /^[a-z0-9](?:[a-z0-9-]{0,38}[a-z0-9])?$/;

const DEFAULT_BACKUP_SETTINGS = Object.freeze({
  enabled: false,
  folder: null,
  keepDaily: 7,
  keepWeekly: 4,
  keepMonthly: 12,
  archiveId: null,
  lastBackupAt: null,
  lastBackupFile: null,
});

// Per-archive in-process async mutexes to prevent overlapping writes or restores.
const settingsLocks = new Map();
const archiveOpLocks = new Map();

function lockKey(archiveDir) {
  const abs = path.resolve(archiveDir);
  return process.platform === 'win32' ? abs.toLowerCase() : abs;
}

async function withLock(map, key, fn) {
  const prev = map.get(key) || Promise.resolve();
  let release;
  const current = new Promise((resolve) => {
    release = resolve;
  });
  const chained = prev.then(() => current);
  map.set(key, chained);
  await prev;
  try {
    return await fn();
  } finally {
    release();
    if (map.get(key) === chained) {
      map.delete(key);
    }
  }
}

function withSettingsLock(archiveDir, fn) {
  return withLock(settingsLocks, lockKey(archiveDir), fn);
}

function withArchiveLock(archiveDir, fn) {
  return withLock(archiveOpLocks, lockKey(archiveDir), fn);
}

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

export function deriveArchiveTag(archiveDir) {
  const abs = path.resolve(archiveDir);
  const norm = process.platform === 'win32' ? abs.toLowerCase() : abs;
  const hash = crypto.createHash('sha256').update(norm).digest('hex').slice(0, 8);
  const baseSlug = path
    .basename(abs)
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 16)
    .replace(/-+$/, '');
  return baseSlug ? `${baseSlug}-${hash}` : hash;
}

async function resolveArchiveId(archiveDir, explicitArchiveId = null) {
  if (explicitArchiveId !== null && explicitArchiveId !== undefined) {
    if (explicitArchiveId === '') return null;
    if (typeof explicitArchiveId !== 'string' || !ARCHIVE_ID_RE.test(explicitArchiveId)) {
      throw httpError(400, 'archiveId must contain only lowercase letters, digits, and hyphens.');
    }
    return explicitArchiveId;
  }
  const settings = await getBackupSettings(archiveDir);
  return settings.archiveId || deriveArchiveTag(archiveDir);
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

function normalizeLimits(options = {}) {
  const maxEntries =
    options.maxEntries !== undefined ? options.maxEntries : MAX_BACKUP_ENTRIES;
  const maxBytes =
    options.maxBytes !== undefined ? options.maxBytes : MAX_BACKUP_UNCOMPRESSED_BYTES;
  if (!Number.isInteger(maxEntries) || maxEntries < 1) {
    throw httpError(400, 'maxEntries must be a positive integer.');
  }
  if (!Number.isInteger(maxBytes) || maxBytes < 1) {
    throw httpError(400, 'maxBytes must be a positive integer.');
  }
  return { maxEntries, maxBytes };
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
 * Validate a list of archive file paths for safety, duplicates, case-insensitive
 * collisions, and file-vs-directory path conflicts. Used identically by both
 * createArchiveBackup and inspectBackup so create never emits what inspect refuses.
 */
function assertNoPathCollisions(paths, label = 'Backup path') {
  const seenExact = new Set();
  const seenLower = new Set();
  const dirPrefixesLower = new Set();

  for (const p of paths) {
    assertSafeRelativePosixPath(p, label, { allowTrailingSlash: false });
    if (seenExact.has(p)) {
      throw httpError(400, `${label} contains a duplicate path: ${p}`);
    }
    const lower = p.toLowerCase();
    if (seenLower.has(lower)) {
      throw httpError(400, `${label} contains colliding case-insensitive paths: ${p}`);
    }
    seenExact.add(p);
    seenLower.add(lower);

    const parts = lower.split('/');
    for (let i = 1; i < parts.length; i++) {
      dirPrefixesLower.add(parts.slice(0, i).join('/'));
    }
  }

  for (const lowerFile of seenLower) {
    if (dirPrefixesLower.has(lowerFile)) {
      throw httpError(400, `${label} has conflicting file and directory path: ${lowerFile}`);
    }
  }
}

/**
 * Build a standards-compliant ZIP archive buffer (with UTF-8 filenames and ZIP64 support).
 */
function buildZip(entries) {
  const localParts = [];
  const centralParts = [];
  let offset = 0;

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

    const needZip64Sizes = uncompressed.length >= 0xffffffff || payload.length >= 0xffffffff;
    const needZip64Offset = offset >= 0xffffffff;

    let localExtra = Buffer.alloc(0);
    if (needZip64Sizes) {
      localExtra = Buffer.alloc(20);
      localExtra.writeUInt16LE(0x0001, 0);
      localExtra.writeUInt16LE(16, 2);
      localExtra.writeBigUInt64LE(BigInt(uncompressed.length), 4);
      localExtra.writeBigUInt64LE(BigInt(payload.length), 12);
    }

    const versionNeeded = needZip64Sizes || needZip64Offset ? 45 : 20;

    const localHeader = Buffer.alloc(30 + nameBuf.length + localExtra.length);
    localHeader.writeUInt32LE(0x04034b50, 0);
    localHeader.writeUInt16LE(versionNeeded, 4);
    localHeader.writeUInt16LE(flags, 6);
    localHeader.writeUInt16LE(method, 8);
    localHeader.writeUInt16LE(dosTime, 10);
    localHeader.writeUInt16LE(dosDate, 12);
    localHeader.writeUInt32LE(crc, 14);
    localHeader.writeUInt32LE(needZip64Sizes ? 0xffffffff : payload.length, 18);
    localHeader.writeUInt32LE(needZip64Sizes ? 0xffffffff : uncompressed.length, 22);
    localHeader.writeUInt16LE(nameBuf.length, 26);
    localHeader.writeUInt16LE(localExtra.length, 28);
    nameBuf.copy(localHeader, 30);
    if (localExtra.length) localExtra.copy(localHeader, 30 + nameBuf.length);

    localParts.push(localHeader, payload);

    const cdExtraValues = [];
    if (needZip64Sizes) {
      cdExtraValues.push(BigInt(uncompressed.length), BigInt(payload.length));
    }
    if (needZip64Offset) {
      cdExtraValues.push(BigInt(offset));
    }
    let cdExtra = Buffer.alloc(0);
    if (cdExtraValues.length) {
      cdExtra = Buffer.alloc(4 + cdExtraValues.length * 8);
      cdExtra.writeUInt16LE(0x0001, 0);
      cdExtra.writeUInt16LE(cdExtraValues.length * 8, 2);
      for (let i = 0; i < cdExtraValues.length; i++) {
        cdExtra.writeBigUInt64LE(cdExtraValues[i], 4 + i * 8);
      }
    }

    const centralHeader = Buffer.alloc(46 + nameBuf.length + cdExtra.length);
    centralHeader.writeUInt32LE(0x02014b50, 0);
    centralHeader.writeUInt16LE(versionNeeded, 4);
    centralHeader.writeUInt16LE(versionNeeded, 6);
    centralHeader.writeUInt16LE(flags, 8);
    centralHeader.writeUInt16LE(method, 10);
    centralHeader.writeUInt16LE(dosTime, 12);
    centralHeader.writeUInt16LE(dosDate, 14);
    centralHeader.writeUInt32LE(crc, 16);
    centralHeader.writeUInt32LE(needZip64Sizes ? 0xffffffff : payload.length, 20);
    centralHeader.writeUInt32LE(needZip64Sizes ? 0xffffffff : uncompressed.length, 24);
    centralHeader.writeUInt16LE(nameBuf.length, 28);
    centralHeader.writeUInt16LE(cdExtra.length, 30);
    centralHeader.writeUInt16LE(0, 32);
    centralHeader.writeUInt16LE(0, 34);
    centralHeader.writeUInt16LE(0, 36);
    centralHeader.writeUInt32LE(0, 38);
    centralHeader.writeUInt32LE(needZip64Offset ? 0xffffffff : offset, 42);
    nameBuf.copy(centralHeader, 46);
    if (cdExtra.length) cdExtra.copy(centralHeader, 46 + nameBuf.length);

    centralParts.push(centralHeader);
    offset += localHeader.length + payload.length;
  }

  const centralSize = centralParts.reduce((sum, part) => sum + part.length, 0);
  const needZip64Eocd =
    centralParts.length >= 0xffff || centralSize >= 0xffffffff || offset >= 0xffffffff;

  const trailerParts = [];
  if (needZip64Eocd) {
    const zip64EocdOffset = offset + centralSize;
    const zip64Eocd = Buffer.alloc(56);
    zip64Eocd.writeUInt32LE(0x06064b50, 0);
    zip64Eocd.writeBigUInt64LE(44n, 4);
    zip64Eocd.writeUInt16LE(45, 12);
    zip64Eocd.writeUInt16LE(45, 14);
    zip64Eocd.writeUInt32LE(0, 16);
    zip64Eocd.writeUInt32LE(0, 20);
    zip64Eocd.writeBigUInt64LE(BigInt(centralParts.length), 24);
    zip64Eocd.writeBigUInt64LE(BigInt(centralParts.length), 32);
    zip64Eocd.writeBigUInt64LE(BigInt(centralSize), 40);
    zip64Eocd.writeBigUInt64LE(BigInt(offset), 48);

    const zip64Locator = Buffer.alloc(20);
    zip64Locator.writeUInt32LE(0x07064b50, 0);
    zip64Locator.writeUInt32LE(0, 4);
    zip64Locator.writeBigUInt64LE(BigInt(zip64EocdOffset), 8);
    zip64Locator.writeUInt32LE(1, 16);

    trailerParts.push(zip64Eocd, zip64Locator);
  }

  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(0, 4);
  eocd.writeUInt16LE(0, 6);
  eocd.writeUInt16LE(Math.min(centralParts.length, 0xffff), 8);
  eocd.writeUInt16LE(Math.min(centralParts.length, 0xffff), 10);
  eocd.writeUInt32LE(Math.min(centralSize, 0xffffffff), 12);
  eocd.writeUInt32LE(Math.min(offset, 0xffffffff), 16);
  eocd.writeUInt16LE(0, 20);
  trailerParts.push(eocd);

  return Buffer.concat([...localParts, ...centralParts, ...trailerParts]);
}

function parseZip64ExtraField(extraBuf, { needUncompressed, needCompressed, needOffset }) {
  let pos = 0;
  while (pos + 4 <= extraBuf.length) {
    const headerId = extraBuf.readUInt16LE(pos);
    const dataSize = extraBuf.readUInt16LE(pos + 2);
    const fieldStart = pos + 4;
    const fieldEnd = fieldStart + dataSize;
    if (fieldEnd > extraBuf.length) break;
    if (headerId === 0x0001) {
      let cursor = fieldStart;
      const out = {};
      if (needUncompressed) {
        if (cursor + 8 > fieldEnd) throw httpError(400, 'Corrupted ZIP64 extra field (uncompressed size).');
        out.uncompressedSize = Number(extraBuf.readBigUInt64LE(cursor));
        cursor += 8;
      }
      if (needCompressed) {
        if (cursor + 8 > fieldEnd) throw httpError(400, 'Corrupted ZIP64 extra field (compressed size).');
        out.compressedSize = Number(extraBuf.readBigUInt64LE(cursor));
        cursor += 8;
      }
      if (needOffset) {
        if (cursor + 8 > fieldEnd) throw httpError(400, 'Corrupted ZIP64 extra field (local header offset).');
        out.localHeaderOffset = Number(extraBuf.readBigUInt64LE(cursor));
      }
      return out;
    }
    pos = fieldEnd;
  }
  throw httpError(400, 'Backup file is missing required ZIP64 extra metadata.');
}

/**
 * Parse and decompress a ZIP buffer (including ZIP64) with strict structural, path,
 * CRC-32, entry count, and decompression bomb protections.
 */
function parseAndValidateZip(buf, {
  maxEntries = MAX_BACKUP_ENTRIES,
  maxBytes = MAX_BACKUP_UNCOMPRESSED_BYTES,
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
  let diskEntries = buf.readUInt16LE(eocdOffset + 8);
  let totalEntries = buf.readUInt16LE(eocdOffset + 10);
  let cdSize = buf.readUInt32LE(eocdOffset + 12);
  let cdOffset = buf.readUInt32LE(eocdOffset + 16);
  let cdEndBound = eocdOffset;

  if (diskNumber !== 0 || cdStartDisk !== 0) {
    throw httpError(400, 'Multi-disk ZIP backups are not supported.');
  }

  if (totalEntries === 0xffff || diskEntries === 0xffff || cdSize === 0xffffffff || cdOffset === 0xffffffff) {
    if (eocdOffset < 20 || buf.readUInt32LE(eocdOffset - 20) !== 0x07064b50) {
      throw httpError(400, 'Backup exceeds ZIP32 limits and has no valid ZIP64 locator.');
    }
    const locatorDisk = buf.readUInt32LE(eocdOffset - 16);
    const zip64EocdOffsetBig = buf.readBigUInt64LE(eocdOffset - 12);
    const totalDisks = buf.readUInt32LE(eocdOffset - 4);
    if (locatorDisk !== 0 || totalDisks > 1) {
      throw httpError(400, 'Multi-disk ZIP64 backups are not supported.');
    }
    if (zip64EocdOffsetBig > BigInt(eocdOffset - 20 - 56)) {
      throw httpError(400, 'Backup file is corrupted: ZIP64 central directory header out of bounds.');
    }
    const z64 = Number(zip64EocdOffsetBig);
    if (buf.readUInt32LE(z64) !== 0x06064b50) {
      throw httpError(400, 'Backup file is corrupted: invalid ZIP64 EOCD signature.');
    }
    const z64Disk = buf.readUInt32LE(z64 + 16);
    const z64CdDisk = buf.readUInt32LE(z64 + 20);
    if (z64Disk !== 0 || z64CdDisk !== 0) {
      throw httpError(400, 'Multi-disk ZIP64 backups are not supported.');
    }
    const z64DiskEntries = buf.readBigUInt64LE(z64 + 24);
    const z64TotalEntries = buf.readBigUInt64LE(z64 + 32);
    const z64CdSize = buf.readBigUInt64LE(z64 + 40);
    const z64CdOffset = buf.readBigUInt64LE(z64 + 48);
    if (z64DiskEntries !== z64TotalEntries) {
      throw httpError(400, 'Multi-disk ZIP64 backups are not supported.');
    }
    if (z64TotalEntries > BigInt(maxEntries)) {
      throw httpError(400, `Backup has too many entries (${z64TotalEntries} exceeds limit of ${maxEntries}).`);
    }
    if (z64CdOffset + z64CdSize > zip64EocdOffsetBig) {
      throw httpError(400, 'Backup file is corrupted: ZIP64 central directory extends past end of archive.');
    }
    totalEntries = Number(z64TotalEntries);
    diskEntries = totalEntries;
    cdSize = Number(z64CdSize);
    cdOffset = Number(z64CdOffset);
    cdEndBound = z64;
  }

  if (diskEntries !== totalEntries) {
    throw httpError(400, 'Multi-disk ZIP backups are not supported.');
  }
  if (totalEntries > maxEntries) {
    throw httpError(400, `Backup has too many entries (${totalEntries} exceeds limit of ${maxEntries}).`);
  }
  if (cdOffset + cdSize > cdEndBound) {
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
    let compressedSize = buf.readUInt32LE(pos + 20);
    let uncompressedSize = buf.readUInt32LE(pos + 24);
    const nameLen = buf.readUInt16LE(pos + 28);
    const extraLen = buf.readUInt16LE(pos + 30);
    const commentLen = buf.readUInt16LE(pos + 32);
    let localHeaderOffset = buf.readUInt32LE(pos + 42);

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

    const needUncompressed = uncompressedSize === 0xffffffff;
    const needCompressed = compressedSize === 0xffffffff;
    const needOffset = localHeaderOffset === 0xffffffff;
    if (needUncompressed || needCompressed || needOffset) {
      const extraBuf = buf.subarray(pos + 46 + nameLen, pos + 46 + nameLen + extraLen);
      const z64Fields = parseZip64ExtraField(extraBuf, { needUncompressed, needCompressed, needOffset });
      if (needUncompressed) uncompressedSize = z64Fields.uncompressedSize;
      if (needCompressed) compressedSize = z64Fields.compressedSize;
      if (needOffset) localHeaderOffset = z64Fields.localHeaderOffset;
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
    if (uncompressedSize > maxBytes || declaredTotalBytes > maxBytes) {
      throw httpError(
        400,
        `Backup exceeds maximum allowed uncompressed size (${maxBytes} bytes).`
      );
    }

    const isDirectory = name.endsWith('/');
    const remainingBudget = maxBytes - actualTotalBytes;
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
          `Backup exceeds maximum allowed uncompressed size (${maxBytes} bytes).`
        );
      }
      data = Buffer.from(compressedSlice);
    } else {
      try {
        const inflateLimit = Math.min(remainingBudget, MAX_SINGLE_BUFFER_BYTES);
        data = zlib.inflateRawSync(compressedSlice, { maxOutputLength: inflateLimit });
      } catch (err) {
        if (err && err.code === 'ERR_BUFFER_TOO_LARGE') {
          throw httpError(
            400,
            `Backup exceeds maximum allowed uncompressed size (${maxBytes} bytes).`
          );
        }
        throw httpError(400, `Backup entry could not be decompressed (${name}): ${err.message}`);
      }
    }

    actualTotalBytes += data.length;
    if (actualTotalBytes > maxBytes) {
      throw httpError(
        400,
        `Backup exceeds maximum allowed uncompressed size (${maxBytes} bytes).`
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
 * Recursively collect all real files in archiveDir without modifying anything.
 * Follows directory symlinks / Windows junctions with an ancestor realpath loop guard,
 * throws on broken symlinks, skips cycles safely, and enforces backup entry/byte limits.
 */
async function collectArchiveFiles(
  archiveDir,
  {
    includeTrash = false,
    maxEntries = MAX_BACKUP_ENTRIES,
    maxBytes = MAX_BACKUP_UNCOMPRESSED_BYTES,
    forbiddenDestReal = null,
  } = {}
) {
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

  const rootReal = await fs.realpath(base);
  const activeRealpaths = new Set([process.platform === 'win32' ? rootReal.toLowerCase() : rootReal]);
  const collected = [];
  let runningBytes = 0;

  async function walk(currentDir, relPrefix) {
    const dirEntries = await fs.readdir(currentDir, { withFileTypes: true });
    dirEntries.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));

    for (const entry of dirEntries) {
      const relPosix = relPrefix ? `${relPrefix}/${entry.name}` : entry.name;

      // Skip transient atomic temp files everywhere.
      if (entry.name.endsWith('.tmp')) continue;

      // Skip .trash/ safety snapshots by default, and always skip internal restore artifacts.
      if (!relPrefix && entry.name === '.trash' && !includeTrash) continue;
      if (
        relPosix.startsWith('.trash/.staging-restore-') ||
        relPosix === `.trash/${RESTORE_MARKER_FILE}`
      ) {
        continue;
      }

      const fullPath = path.join(currentDir, entry.name);

      if (entry.isSymbolicLink()) {
        let targetStat;
        let targetReal;
        try {
          targetStat = await fs.stat(fullPath);
          targetReal = await fs.realpath(fullPath);
        } catch (err) {
          throw httpError(
            400,
            `Archive contains a broken symlink or unreadable link at ${relPosix}: ${err.code || err.message}`
          );
        }

        if (forbiddenDestReal && isSameOrInsideSync(forbiddenDestReal, targetReal)) {
          throw httpError(400, 'Backup destination cannot be inside a linked archive directory.');
        }

        if (targetStat.isDirectory()) {
          const realKey = process.platform === 'win32' ? targetReal.toLowerCase() : targetReal;
          if (activeRealpaths.has(realKey)) {
            // Symlink cycle back to an active ancestor; skip back-edge without losing ancestor files.
            continue;
          }
          activeRealpaths.add(realKey);
          try {
            await walk(fullPath, relPosix);
          } finally {
            activeRealpaths.delete(realKey);
          }
          continue;
        }

        if (targetStat.isFile()) {
          if (collected.length + 1 >= maxEntries) {
            throw httpError(
              400,
              `Archive has too many files to back up (exceeds limit of ${maxEntries} ZIP entries).`
            );
          }
          const data = await fs.readFile(fullPath);
          runningBytes += data.length;
          if (runningBytes > maxBytes) {
            throw httpError(
              400,
              `Archive exceeds maximum backup size (${maxBytes} bytes).`
            );
          }
          collected.push({
            path: relPosix,
            size: data.length,
            sha256: sha256Hex(data),
            data,
          });
        }
        continue;
      }

      if (entry.isDirectory()) {
        const dirReal = await fs.realpath(fullPath);
        const realKey = process.platform === 'win32' ? dirReal.toLowerCase() : dirReal;
        if (activeRealpaths.has(realKey)) continue;
        activeRealpaths.add(realKey);
        try {
          await walk(fullPath, relPosix);
        } finally {
          activeRealpaths.delete(realKey);
        }
      } else if (entry.isFile()) {
        // Reserve 1 ZIP entry slot for backup-manifest.json so create and inspect limits agree.
        if (collected.length + 1 >= maxEntries) {
          throw httpError(
            400,
            `Archive has too many files to back up (exceeds limit of ${maxEntries} ZIP entries).`
          );
        }
        const data = await fs.readFile(fullPath);
        runningBytes += data.length;
        if (runningBytes > maxBytes) {
          throw httpError(
            400,
            `Archive exceeds maximum backup size (${maxBytes} bytes).`
          );
        }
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
  assertNoPathCollisions(
    collected.map((f) => f.path),
    'Archive file path'
  );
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

async function pickUniqueBackupPath(resolvedDir, prefix, timeStr, { timestamped = false, overwrite = false } = {}) {
  const initialName = timestamped ? `${prefix}-${timeStr}.zip` : `${prefix}.zip`;
  const initialPath = safeResolve(resolvedDir, initialName);
  if (overwrite) {
    return initialPath;
  }
  if (!(await pathExists(initialPath))) {
    return initialPath;
  }

  const stampedName = `${prefix}-${timeStr}.zip`;
  const stampedPath = safeResolve(resolvedDir, stampedName);
  if (!(await pathExists(stampedPath))) {
    return stampedPath;
  }

  for (let seq = 2; seq < 10_000; seq++) {
    const seqPath = safeResolve(resolvedDir, `${prefix}-${timeStr}-${seq}.zip`);
    if (!(await pathExists(seqPath))) {
      return seqPath;
    }
  }
  throw httpError(500, 'Could not allocate a unique backup filename.');
}

/**
 * Package the entire archive into one .zip buffer, optionally writing it
 * atomically to `options.destPath` or `options.destDir`.
 * Never modifies anything inside `archiveDir`.
 * When writing to `destDir`, never overwrites an existing backup unless `options.overwrite === true`.
 */
export async function createArchiveBackup(archiveDir, options = {}) {
  const base = path.resolve(archiveDir);
  const now = normalizeNow(options.now);
  const includeTrash = Boolean(options.includeTrash);
  const { maxEntries, maxBytes } = normalizeLimits(options);

  let forbiddenDestReal = null;
  if (options.destPath) {
    const resolvedDest = path.resolve(options.destPath);
    if (await isSameOrInside(resolvedDest, base)) {
      throw httpError(400, 'Backup destination cannot be inside the archive directory.');
    }
    forbiddenDestReal = await resolveRealIfPossible(resolvedDest);
  } else if (options.destDir) {
    const resolvedDir = path.resolve(options.destDir);
    if (await isSameOrInside(resolvedDir, base)) {
      throw httpError(400, 'Backup folder cannot be inside the archive directory.');
    }
    forbiddenDestReal = await resolveRealIfPossible(resolvedDir);
  }

  const files = await collectArchiveFiles(base, {
    includeTrash,
    maxEntries,
    maxBytes,
    forbiddenDestReal,
  });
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
  const totalBytes = files.reduce((sum, f) => sum + f.size, 0);

  // Enforce the exact same uncompressed total limit (manifest + archive files) that inspectBackup checks.
  if (manifestBuf.length + totalBytes > maxBytes) {
    throw httpError(400, `Archive exceeds maximum backup size (${maxBytes} bytes).`);
  }

  const zipEntries = [
    { name: 'backup-manifest.json', data: manifestBuf, date: now },
    ...files.map((f) => ({
      name: `archive/${f.path}`,
      data: f.data,
      date: now,
    })),
  ];

  const buffer = buildZip(zipEntries);

  let writtenPath = null;
  let archiveId = null;
  if (options.destPath) {
    const resolvedDest = path.resolve(options.destPath);
    await atomicWriteFile(resolvedDest, buffer);
    writtenPath = resolvedDest;
  } else if (options.destDir) {
    const resolvedDir = path.resolve(options.destDir);
    await ensureDir(resolvedDir);
    archiveId = await resolveArchiveId(base, options.archiveId);
    const dateStr = formatUtcDate(now);
    const timeStr = formatUtcTimeCompact(now);
    const prefix = archiveId
      ? `alexandria-backup-${archiveId}-${dateStr}`
      : `alexandria-backup-${dateStr}`;

    const candidate = await pickUniqueBackupPath(resolvedDir, prefix, timeStr, {
      timestamped: Boolean(options.timestamped),
      overwrite: options.overwrite === true,
    });
    await atomicWriteFile(candidate, buffer);
    writtenPath = candidate;
  }

  return {
    buffer,
    manifest,
    fileCount: files.length,
    totalBytes,
    archiveId,
    path: writtenPath,
    filename: writtenPath ? path.basename(writtenPath) : null,
  };
}

async function readBackupInputBuffer(backupInput, maxBytes) {
  const maxZipBytes = Math.max(maxBytes + 256 * 1024 * 1024, 64 * 1024 * 1024);
  if (Buffer.isBuffer(backupInput)) {
    if (backupInput.length > maxZipBytes) {
      throw httpError(400, 'Backup file exceeds maximum allowed size.');
    }
    return backupInput;
  }
  if (backupInput instanceof Uint8Array) {
    if (backupInput.byteLength > maxZipBytes) {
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
    if (stat.size > maxZipBytes) {
      throw httpError(400, 'Backup file exceeds maximum allowed size.');
    }
    return fs.readFile(absPath);
  }
  throw httpError(400, 'Backup input must be a Buffer or file path.');
}

function validateManifestSchema(manifest, { maxEntries = MAX_BACKUP_ENTRIES } = {}) {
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
  if (manifest.files.length >= maxEntries) {
    throw httpError(400, `Backup manifest lists too many files (${manifest.files.length}).`);
  }
  if (manifest.counts.files !== manifest.files.length) {
    throw httpError(400, 'Backup manifest file count does not match files list.');
  }

  for (const item of manifest.files) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) {
      throw httpError(400, 'Backup manifest contains an invalid file entry.');
    }
    if (!Number.isInteger(item.size) || item.size < 0) {
      throw httpError(400, `Backup manifest has an invalid size for ${String(item.path ?? '')}.`);
    }
    if (typeof item.sha256 !== 'string' || !/^[0-9a-f]{64}$/.test(item.sha256)) {
      throw httpError(400, `Backup manifest has an invalid SHA-256 checksum for ${String(item.path ?? '')}.`);
    }
  }

  assertNoPathCollisions(
    manifest.files.map((item) => item.path),
    'Manifest file path'
  );
}

async function inspectBackupWithEntries(backupInput, options = {}) {
  const { maxEntries, maxBytes } = normalizeLimits(options);
  const buf = await readBackupInputBuffer(backupInput, maxBytes);
  const zipEntries = parseAndValidateZip(buf, { maxEntries, maxBytes });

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

  validateManifestSchema(manifest, { maxEntries });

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
    if (manifestEntry.data.length + totalBytes > maxBytes) {
      throw httpError(400, `Backup exceeds maximum allowed uncompressed size (${maxBytes} bytes).`);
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
export async function inspectBackup(backupInput, options = {}) {
  const { ok, manifest, fileCount, totalBytes } = await inspectBackupWithEntries(backupInput, options);
  return { ok, manifest, fileCount, totalBytes };
}

/**
 * During rollback of an interrupted restore, NEVER delete unknown or concurrently
 * written user files. Any file matching a known staged SHA-256 can be unlinked;
 * every other file is moved into `interruptedDir` inside `.trash/`.
 */
async function cleanStagedOrPreserveLiveEntry(base, topName, stagedShaMap, interruptedDir) {
  let preservedAny = false;

  async function processPath(currentAbs, relPosix) {
    const st = await fs.lstat(currentAbs);
    if (st.isDirectory() && !st.isSymbolicLink()) {
      const children = await fs.readdir(currentAbs);
      for (const child of children) {
        await processPath(path.join(currentAbs, child), `${relPosix}/${child}`);
      }
      // Remove directory ONLY if completely empty.
      await fs.rmdir(currentAbs).catch(() => {});
      return;
    }

    if (st.isFile() && !st.isSymbolicLink()) {
      const expectedSha = stagedShaMap ? stagedShaMap.get(relPosix) : null;
      if (expectedSha) {
        try {
          const buf = await fs.readFile(currentAbs);
          if (sha256Hex(buf) === expectedSha) {
            await fs.unlink(currentAbs);
            return;
          }
        } catch {
          // Fall through to preserving the file rather than risking data loss.
        }
      }
    }

    // Unknown or modified file (e.g. saved concurrently during restore): preserve in .trash/.
    const dest = safeResolve(interruptedDir, ...relPosix.split('/'));
    await ensureDir(path.dirname(dest));
    await renameWithRetry(currentAbs, dest);
    preservedAny = true;
  }

  const topAbs = safeResolve(base, topName);
  if (await pathExists(topAbs)) {
    await processPath(topAbs, topName);
  }
  return preservedAny;
}

async function moveLiveEntryToInterrupted(base, topName, interruptedDir) {
  const src = safeResolve(base, topName);
  if (!(await pathExists(src))) return false;
  await ensureDir(interruptedDir);
  const dest = safeResolve(interruptedDir, topName);
  await renameWithRetry(src, dest);
  return true;
}

/**
 * Detect and recover from a restore that was interrupted (e.g., process killed mid-restore).
 * Restores preserved pre-restore files back into `archiveDir`, moves any partially placed
 * live entries safely into `.trash/interrupted-restore-.../`, removes the staging directory,
 * and clears `.trash/.restore-in-progress.json`.
 */
export async function recoverInterruptedRestore(archiveDir, options = {}) {
  const base = path.resolve(archiveDir);
  const now = normalizeNow(options.now);

  return withArchiveLock(base, async () => {
    const trashRoot = safeResolve(base, '.trash');
    const markerPath = safeResolve(trashRoot, RESTORE_MARKER_FILE);
    const marker = await readJsonIfExists(markerPath, null);
    if (!marker || typeof marker !== 'object') {
      return { recovered: false, reason: 'none' };
    }

    const preservedAt =
      typeof marker.preservedAt === 'string' && marker.preservedAt
        ? safeResolve(trashRoot, path.relative(trashRoot, path.resolve(marker.preservedAt)))
        : null;
    const stagingDir =
      typeof marker.stagingDir === 'string' && marker.stagingDir
        ? safeResolve(trashRoot, path.relative(trashRoot, path.resolve(marker.stagingDir)))
        : null;

    const stamp = formatTrashStamp(now);
    const rand = crypto.randomBytes(4).toString('hex');
    const interruptedDir = safeResolve(trashRoot, `interrupted-restore-${stamp}-${rand}`);
    let movedInterrupted = false;
    const restoredEntries = [];

    if (preservedAt && (await pathExists(preservedAt))) {
      const preservedTop = await fs.readdir(preservedAt, { withFileTypes: true });
      const preservedNames = new Set(preservedTop.map((e) => e.name));

      // Move any live top-level entries (excluding .trash) into interruptedDir so nothing is overwritten or deleted.
      const liveTop = await fs.readdir(base, { withFileTypes: true });
      for (const entry of liveTop) {
        if (entry.name === '.trash') continue;
        if (preservedNames.has(entry.name) || marker.phase === 'applying') {
          if (await moveLiveEntryToInterrupted(base, entry.name, interruptedDir)) {
            movedInterrupted = true;
          }
        }
      }

      let allRestored = true;
      for (const entry of preservedTop) {
        const src = safeResolve(preservedAt, entry.name);
        const dest = safeResolve(base, entry.name);
        if (await pathExists(dest)) {
          if (await moveLiveEntryToInterrupted(base, entry.name, interruptedDir)) {
            movedInterrupted = true;
          }
        }
        try {
          await renameWithRetry(src, dest);
          restoredEntries.push(entry.name);
        } catch {
          allRestored = false;
        }
      }

      if (allRestored) {
        await fs.rmdir(preservedAt).catch(() => {});
      } else {
        const err = httpError(
          500,
          `Recovery could not restore every entry; remaining files are safely preserved at ${preservedAt}.`
        );
        err.preservedAt = preservedAt;
        throw err;
      }
    }

    if (stagingDir && (await pathExists(stagingDir))) {
      await fs.rm(stagingDir, { recursive: true, force: true }).catch(() => {});
    }

    await ensureArchiveLayout(base);
    await fs.unlink(markerPath).catch(() => {});

    return {
      recovered: true,
      restoredFrom: preservedAt,
      movedInterruptedTo: movedInterrupted ? interruptedDir : null,
      restoredEntries,
    };
  });
}

/**
 * Restore an archive from a verified backup zip.
 * Always validates the backup before touching `archiveDir`, writes a crash-recovery marker,
 * preserves all current archive contents into `<archiveDir>/.trash/pre-restore-<timestamp>-<random>/`,
 * stages and verifies extracted files, and rolls back safely on failure without ever deleting
 * preserved or concurrently written files.
 */
export async function restoreArchiveBackup(archiveDir, backupInput, options = {}) {
  // 1. Validate thoroughly BEFORE touching archiveDir at all.
  const inspected = await inspectBackupWithEntries(backupInput, options);
  const base = path.resolve(archiveDir);
  const now = normalizeNow(options.now);

  return withArchiveLock(base, async () => {
    await ensureDir(base);

    const trashRoot = safeResolve(base, '.trash');
    await ensureDir(trashRoot);

    const markerPath = safeResolve(trashRoot, RESTORE_MARKER_FILE);
    if (await pathExists(markerPath)) {
      const err = httpError(
        409,
        'An earlier restore did not finish. Run recoverInterruptedRestore before starting a new restore.'
      );
      err.markerPath = markerPath;
      throw err;
    }

    const rand = crypto.randomBytes(4).toString('hex');
    const stamp = formatTrashStamp(now);
    const stagingDir = safeResolve(trashRoot, `.staging-restore-${stamp}-${rand}`);
    const preservedAt = safeResolve(trashRoot, `pre-restore-${stamp}-${rand}`);
    const stagedShaMap = new Map(inspected.files.map((f) => [f.path, f.sha256]));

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

    // Write crash-recovery marker before moving any live files out of archiveDir.
    const markerData = {
      version: 1,
      startedAt: now.toISOString(),
      phase: 'preserving',
      preservedAt,
      stagingDir,
    };
    await atomicWriteJson(markerPath, markerData);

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
      // Roll back ONLY what we moved; NEVER rm -rf preservedAt!
      let allRestored = true;
      for (const name of movedToPreserved) {
        try {
          await renameWithRetry(safeResolve(preservedAt, name), safeResolve(base, name));
        } catch {
          allRestored = false;
        }
      }
      try { await fs.rm(stagingDir, { recursive: true, force: true }); } catch {}
      if (allRestored) {
        // rmdir only succeeds when preservedAt is completely empty.
        await fs.rmdir(preservedAt).catch(() => {});
        await fs.unlink(markerPath).catch(() => {});
        throw err;
      }
      await atomicWriteJson(markerPath, {
        ...markerData,
        phase: 'rollback-incomplete',
      }).catch(() => {});
      const wrapped = httpError(
        err.statusCode || 500,
        `Restore failed and could not roll back every file; remaining files are safely preserved at ${preservedAt}: ${err.message}`
      );
      wrapped.preservedAt = preservedAt;
      wrapped.cause = err;
      throw wrapped;
    }

    // Update marker to applying phase once all original entries are safely in preservedAt.
    await atomicWriteJson(markerPath, {
      ...markerData,
      phase: 'applying',
      movedToPreserved,
    });

    // 4. Atomically move staged contents into archiveDir and ensure archive layout.
    const movedIntoArchive = new Set();
    try {
      const stagedTop = await fs.readdir(stagingDir, { withFileTypes: true });
      for (const entry of stagedTop) {
        if (entry.name === '.trash') {
          const stagedTrash = safeResolve(stagingDir, '.trash');
          const innerEntries = await fs.readdir(stagedTrash, { withFileTypes: true });
          for (const inner of innerEntries) {
            if (
              inner.name === path.basename(preservedAt) ||
              inner.name === RESTORE_MARKER_FILE ||
              inner.name.startsWith('.staging-restore-')
            ) {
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
        movedIntoArchive.add(entry.name);
      }

      if (typeof options._beforeFinalize === 'function') {
        await options._beforeFinalize({
          base,
          preservedAt,
          stagingDir,
          markerPath,
          movedIntoArchive: [...movedIntoArchive],
        });
      }

      await ensureArchiveLayout(base);
    } catch (err) {
      // Safe rollback: NEVER delete unknown or concurrently written user files,
      // and NEVER rm -rf preservedAt!
      const interruptedDir = safeResolve(trashRoot, `interrupted-restore-${stamp}-${rand}`);
      let preservedConcurrent = false;
      let allRestored = true;

      try {
        const currentTop = await fs.readdir(base, { withFileTypes: true });
        for (const entry of currentTop) {
          if (entry.name === '.trash') continue;
          if (movedIntoArchive.has(entry.name)) {
            const kept = await cleanStagedOrPreserveLiveEntry(
              base,
              entry.name,
              stagedShaMap,
              interruptedDir
            );
            if (kept) preservedConcurrent = true;
          } else {
            // Entry was created in archiveDir while restore was running: preserve it in .trash/.
            if (await moveLiveEntryToInterrupted(base, entry.name, interruptedDir)) {
              preservedConcurrent = true;
            }
          }
        }

        for (const name of movedToPreserved) {
          try {
            await renameWithRetry(safeResolve(preservedAt, name), safeResolve(base, name));
          } catch {
            allRestored = false;
          }
        }
      } catch {
        allRestored = false;
      }

      try { await fs.rm(stagingDir, { recursive: true, force: true }); } catch {}

      if (allRestored) {
        await fs.rmdir(preservedAt).catch(() => {});
        await fs.unlink(markerPath).catch(() => {});
        if (preservedConcurrent) {
          err.interruptedFilesAt = interruptedDir;
        }
        throw err;
      }

      await atomicWriteJson(markerPath, {
        ...markerData,
        phase: 'rollback-incomplete',
      }).catch(() => {});
      const wrapped = httpError(
        err.statusCode || 500,
        `Restore failed and could not roll back every file; remaining files are safely preserved at ${preservedAt}: ${err.message}`
      );
      wrapped.preservedAt = preservedAt;
      if (preservedConcurrent) wrapped.interruptedFilesAt = interruptedDir;
      wrapped.cause = err;
      throw wrapped;
    }

    // 5. Remove temporary staging directory and crash marker; preservedAt stays intact under .trash/.
    try { await fs.rm(stagingDir, { recursive: true, force: true }); } catch {}
    await fs.unlink(markerPath).catch(() => {});

    return {
      ok: true,
      restoredFiles: inspected.fileCount,
      preservedAt,
      manifest: inspected.manifest,
    };
  });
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
  const archiveId =
    typeof obj.archiveId === 'string' && ARCHIVE_ID_RE.test(obj.archiveId)
      ? obj.archiveId
      : null;

  return {
    enabled: Boolean(obj.enabled),
    folder: typeof obj.folder === 'string' && obj.folder.trim() ? obj.folder : null,
    keepDaily,
    keepWeekly,
    keepMonthly,
    archiveId,
    lastBackupAt: typeof obj.lastBackupAt === 'string' ? obj.lastBackupAt : null,
    lastBackupFile: typeof obj.lastBackupFile === 'string' ? obj.lastBackupFile : null,
  };
}

async function readRawBackupSettings(archiveDir) {
  const settingsPath = safeResolve(archiveDir, BACKUP_SETTINGS_FILE);
  const dedicated = await readJsonIfExists(settingsPath, null);
  if (dedicated && typeof dedicated === 'object' && !Array.isArray(dedicated)) {
    return { settingsPath, raw: dedicated };
  }
  // Read-only fallback to legacy state.json.backup if backup-settings.json does not exist yet.
  const statePath = safeResolve(archiveDir, 'state.json');
  const legacyState = await readJsonIfExists(statePath, null);
  const legacyBackup =
    legacyState && typeof legacyState === 'object' && !Array.isArray(legacyState)
      ? legacyState.backup
      : null;
  return { settingsPath, raw: legacyBackup };
}

/**
 * Read automatic backup settings from `<archiveDir>/backup-settings.json`
 * (falling back read-only to legacy `state.json.backup` if present).
 */
export async function getBackupSettings(archiveDir) {
  const { raw } = await readRawBackupSettings(archiveDir);
  return normalizeStoredBackupSettings(raw);
}

/**
 * Update automatic backup settings atomically in `<archiveDir>/backup-settings.json`
 * under a per-archive mutex so concurrent `state.json` writes never conflict.
 * Validates that `folder` is not inside `archiveDir` and retention limits are positive integers.
 */
export async function updateBackupSettings(archiveDir, settings) {
  if (!settings || typeof settings !== 'object' || Array.isArray(settings)) {
    throw httpError(400, 'Backup settings must be an object.');
  }

  const base = path.resolve(archiveDir);
  return withSettingsLock(base, async () => {
    const { settingsPath, raw } = await readRawBackupSettings(base);
    const current = normalizeStoredBackupSettings(raw);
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

    if (Object.prototype.hasOwnProperty.call(settings, 'archiveId')) {
      if (settings.archiveId === null) {
        next.archiveId = null;
      } else if (typeof settings.archiveId === 'string' && ARCHIVE_ID_RE.test(settings.archiveId)) {
        next.archiveId = settings.archiveId;
      } else {
        throw httpError(400, 'archiveId must contain only lowercase letters, digits, and hyphens.');
      }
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

    if (!next.archiveId) {
      next.archiveId = deriveArchiveTag(base);
    }

    await atomicWriteJson(settingsPath, next);
    return next;
  });
}

/**
 * List Alexandria backup files in `folder`, newest first.
 * Optionally filter to a single `options.archiveId`.
 * Ignores all non-Alexandria files and subdirectories.
 */
export async function listBackups(folder, options = {}) {
  if (typeof folder !== 'string' || !folder.trim()) {
    throw httpError(400, 'Backup folder must be a non-empty path.');
  }
  const filterArchiveId =
    options && typeof options.archiveId === 'string' && options.archiveId
      ? options.archiveId
      : null;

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

    const archiveId = match[1] || null;
    const date = match[2];
    const time = match[3] || '';
    const seq = match[4] ? Number(match[4]) : 0;
    if (!isValidCalendarDate(date) || !isValidCompactTime(time)) continue;
    if (filterArchiveId && archiveId !== filterArchiveId) continue;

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
      archiveId,
      size: stat.size,
      mtime: stat.mtime.toISOString(),
      _time: time,
      _seq: seq,
      _mtimeMs: stat.mtimeMs,
    });
  }

  items.sort((a, b) => {
    if (a.date !== b.date) return a.date > b.date ? -1 : 1;
    if (a._time !== b._time) return a._time > b._time ? -1 : 1;
    if (a._seq !== b._seq) return b._seq - a._seq;
    if (a._mtimeMs !== b._mtimeMs) return b._mtimeMs - a._mtimeMs;
    return a.filename > b.filename ? -1 : a.filename < b.filename ? 1 : 0;
  });

  return items.map(({ filename, path: filePath, date, archiveId, size, mtime }) => ({
    filename,
    path: filePath,
    date,
    archiveId,
    size,
    mtime,
  }));
}

function selectKeepSetForGroup(groupBackups, { keepDaily, keepWeekly, keepMonthly, nowDateStr }) {
  const keepSet = new Set();
  if (groupBackups.length <= 1) {
    for (const b of groupBackups) keepSet.add(b.filename);
    return keepSet;
  }

  const eligible = [];
  for (const b of groupBackups) {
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

  // Safety guarantee: always keep at least the single newest backup for this archive.
  if (keepSet.size === 0 && groupBackups.length > 0) {
    keepSet.add(groupBackups[0].filename);
  }

  return keepSet;
}

/**
 * Apply Grandfather-Father-Son (GFS) retention to Alexandria backup files in `folder`:
 * - Scopes to `archiveId` when specified, or applies GFS independently per archiveId group
 *   so two archives sharing a backup folder never thin each other's backups.
 * - Keeps all backups within the last `keepDaily` distinct backup days
 * - Keeps one backup per ISO week for `keepWeekly` distinct ISO weeks
 * - Keeps one backup per calendar month for `keepMonthly` distinct calendar months
 * - Always keeps at least 1 backup per archive
 * - Never touches non-Alexandria files in `folder`
 */
export async function thinBackups(
  folder,
  { keepDaily = 7, keepWeekly = 4, keepMonthly = 12, now = new Date(), archiveId = undefined } = {}
) {
  validateRetentionInt(keepDaily, 'keepDaily');
  validateRetentionInt(keepWeekly, 'keepWeekly');
  validateRetentionInt(keepMonthly, 'keepMonthly');
  const nowDate = normalizeNow(now);
  const nowDateStr = formatUtcDate(nowDate);

  const backups = await listBackups(folder, archiveId ? { archiveId } : {});
  if (backups.length <= 1) {
    return { kept: backups, removed: [] };
  }

  const absFolder = path.resolve(folder);
  const groups = new Map();
  for (const b of backups) {
    const key = b.archiveId || '';
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(b);
  }

  const keepSet = new Set();
  for (const groupBackups of groups.values()) {
    const groupKeep = selectKeepSetForGroup(groupBackups, {
      keepDaily,
      keepWeekly,
      keepMonthly,
      nowDateStr,
    });
    for (const name of groupKeep) keepSet.add(name);
  }

  const kept = [];
  const removed = [];

  for (const b of backups) {
    if (keepSet.has(b.filename)) {
      kept.push(b);
    } else {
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
 * exists yet for this archive on today's date (UTC YYYY-MM-DD). Thins old backups
 * for this archive only and updates `backup-settings.json`.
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

  const archiveId = settings.archiveId || deriveArchiveTag(base);
  await ensureDir(settings.folder);
  const today = formatUtcDate(nowDate);
  const existing = await listBackups(settings.folder, { archiveId });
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
    archiveId,
    now: nowDate,
  });

  const thinned = await thinBackups(settings.folder, {
    keepDaily: settings.keepDaily,
    keepWeekly: settings.keepWeekly,
    keepMonthly: settings.keepMonthly,
    now: nowDate,
    archiveId,
  });

  const updatedSettings = await updateBackupSettings(base, {
    archiveId,
    lastBackupAt: nowDate.toISOString(),
    lastBackupFile: created.filename,
  });

  return {
    ran: true,
    date: today,
    archiveId,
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
