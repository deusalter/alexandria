import fs from 'node:fs/promises';
import fsSync from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import zlib from 'node:zlib';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import {
  atomicWriteFile,
  atomicWriteJson,
  ensureDir,
  readJsonIfExists,
  rememberMoved,
  safeResolve,
} from '../fs-atomic.mjs';
import { ensureArchiveLayout } from '../archive.mjs';
import { processIsGone } from '../check/files.mjs';
import { getActiveArchiveIndex, closeArchiveIndex, retainArchiveIndex } from '../index-db.mjs';
import { flushAndCloseNoteIndex } from '../notes/index-db.mjs';
import { attachArchiveEvents } from '../events.mjs';
import { withExclusiveArchiveAccess } from '../archive-gate.mjs';
import { detectCloudPlaceholder } from '../sync/names.mjs';
import { bringingBack } from '../sync/removed.mjs';
import { recoverInterruptedReplaces } from '../import/common.mjs';

const execFileAsync = promisify(execFile);

export const BACKUP_FORMAT = 'alexandria-archive-backup';
export const BACKUP_VERSION = 1;
export const MAX_BACKUP_ENTRIES = 100_000;
export const MAX_BACKUP_UNCOMPRESSED_BYTES = 4 * 1024 * 1024 * 1024; // 4 GiB
const MAX_IN_MEMORY_ZIP_BYTES = 512 * 1024 * 1024; // 512 MiB cap for Buffer-only backups
const RETURN_BUFFER_THRESHOLD = 64 * 1024 * 1024; // Populate .buffer on disk backups up to 64 MiB
const STREAM_FILE_THRESHOLD = 4 * 1024 * 1024; // Stream files > 4 MiB directly to disk
const STREAM_CHUNK_BYTES = 256 * 1024;
const MAX_RETENTION_LIMIT = 10_000;

export const BACKUP_SETTINGS_FILE = 'backup-settings.json';
const NETWORK_SHARE = /^\s*[\\/]{2}/;
const CACHE_DIR_NAME = '.alexandria';
const RESTORE_MARKER_FILE = '.restore-in-progress.json';

const PRECOMPRESSED_EXTS = new Set([
  '.epub', '.mobi', '.azw3', '.zip', '.jpg', '.jpeg', '.png', '.webp', '.gif',
  '.pdf', '.mp3', '.mp4', '.m4a', '.ogg', '.woff', '.woff2',
  '.gz', '.bz2', '.xz', '.7z', '.zst',
]);

// Matches both archive-tagged backups (alexandria-backup-<tag>-YYYY-MM-DD[-HHMMSS][-N].zip)
// and legacy untagged backups (alexandria-backup-YYYY-MM-DD[-HHMMSS][-N].zip).
export const BACKUP_FILENAME_RE =
  /^alexandria-backup-(?:([a-z0-9](?:[a-z0-9-]*[a-z0-9])?)-)?(\d{4}-\d{2}-\d{2})(?:-(\d{6}))?(?:-(\d+))?\.zip$/;

// Matches only hidden temp files left behind by a cut-off streamZipToDisk write.
const BACKUP_TMP_RE =
  /^\.alexandria-backup-(?:([a-z0-9](?:[a-z0-9-]*[a-z0-9])?)-)?(\d{4}-\d{2}-\d{2})(?:-(\d{6}))?(?:-(\d+))?\.zip\.(\d+)\.[0-9a-f]{12}\.tmp$/;
const STALE_BACKUP_TMP_MS = 10 * 60 * 1000;

const ARCHIVE_ID_RE = /^[a-z0-9](?:[a-z0-9-]{0,54}[a-z0-9])?$/;

const DEFAULT_BACKUP_SETTINGS = Object.freeze({
  enabled: false,
  folder: null,
  includeHistory: true,
  keepDaily: 7,
  keepWeekly: 4,
  keepMonthly: 12,
  archiveId: null,
  lastBackupAt: null,
  lastBackupFile: null,
});

// Per-archive in-process async mutexes to prevent overlapping writes, backups, or restores.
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

function crc32(buf, prev = 0) {
  if (typeof zlib.crc32 === 'function') {
    return zlib.crc32(buf, prev >>> 0) >>> 0;
  }
  let c = (prev ^ 0xffffffff) >>> 0;
  for (let i = 0; i < buf.length; i++) {
    c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function sha256Hex(buf) {
  return crypto.createHash('sha256').update(buf).digest('hex');
}

async function hashFileStreaming(filePath) {
  const hash = crypto.createHash('sha256');
  let size = 0;
  const fh = await fs.open(filePath, 'r');
  try {
    const chunk = Buffer.allocUnsafe(STREAM_CHUNK_BYTES);
    while (true) {
      const { bytesRead } = await fh.read(chunk, 0, chunk.length, null);
      if (bytesRead === 0) break;
      const view = bytesRead === chunk.length ? chunk : chunk.subarray(0, bytesRead);
      hash.update(view);
      size += bytesRead;
    }
  } finally {
    await fh.close().catch(() => {});
  }
  return { size, sha256: hash.digest('hex') };
}

async function writeFullBuffer(fh, buf) {
  let written = 0;
  while (written < buf.length) {
    const res = await fh.write(buf, written, buf.length - written, null);
    written += res.bytesWritten;
  }
}

async function writeAtPosition(fh, buf, position) {
  let written = 0;
  while (written < buf.length) {
    const res = await fh.write(buf, written, buf.length - written, position + written);
    written += res.bytesWritten;
  }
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
  return `${y}-${m}-${d}T${hh}-${mm}-${ss}-${String(date.getUTCMilliseconds()).padStart(3, '0')}`;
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

function resolveRealIfPossibleSync(targetPath) {
  const abs = path.resolve(targetPath);
  const missingParts = [];
  let cursor = abs;
  while (true) {
    try {
      const real = fsSync.realpathSync.native ? fsSync.realpathSync.native(cursor) : fsSync.realpathSync(cursor);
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

export function deriveArchiveTag(archiveDir) {
  const abs = resolveRealIfPossibleSync(archiveDir);
  const norm = process.platform === 'win32' ? abs.toLowerCase() : abs;
  const hash = crypto.createHash('sha256').update(norm).digest('hex').slice(0, 6);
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

async function canonicalPathHash6(archiveDir) {
  const real = await resolveRealIfPossible(archiveDir);
  const norm = process.platform === 'win32' ? real.toLowerCase() : real;
  return crypto.createHash('sha256').update(norm).digest('hex').slice(0, 6);
}

/**
 * Resolve the backup filename tag for an archive.
 * Combines the archive's configured `archiveId` with a 6-char hash of the canonical
 * archive path so even a raw OS copy of the folder (including backup-settings.json)
 * gets its own distinct backup series.
 */
async function resolveBackupTag(archiveDir, explicitArchiveId = null) {
  if (explicitArchiveId !== null && explicitArchiveId !== undefined) {
    if (explicitArchiveId === '') return null;
    if (typeof explicitArchiveId !== 'string' || !ARCHIVE_ID_RE.test(explicitArchiveId)) {
      throw httpError(400, 'archiveId must contain only lowercase letters, digits, and hyphens.');
    }
    return explicitArchiveId;
  }
  const settings = await getBackupSettings(archiveDir);
  const pHash = await canonicalPathHash6(archiveDir);
  const baseId = settings.archiveId || deriveArchiveTag(archiveDir);
  if (baseId.endsWith(`-${pHash}`) || baseId === pHash) {
    return baseId;
  }
  return `${baseId}-${pHash}`;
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

/**
 * The folder backups go to, made if it can be. One on a disk that is not plugged in cannot. `make: false` for a folder
 * that has held backups: when it is gone, it was renamed or is elsewhere, and an empty one of its name would hide that.
 */
export async function ensureBackupFolder(folder, { make = true } = {}) {
  if (await fs.stat(folder).then((s) => s.isDirectory(), () => false)) return;
  try {
    if (make) return await ensureDir(folder);
  } catch {
    // It cannot be made: said below.
  }
  throw Object.assign(httpError(409, 'The folder is not there.'), { away: true });
}

export const sameFolder = (a, b) => isSameOrInsideSync(a, b) && isSameOrInsideSync(b, a);

/** Why a backup could not be written, in plain words. `written`: the file it was going to be. */
export function whyNotWritten(err, written) {
  if (err?.code === 'ENOSPC' || err?.code === 'EDQUOT') return httpError(507, 'The disk is full.');
  const itself = written && err?.path && sameFolder(path.dirname(err.path), path.dirname(written));
  if (itself && /^(EACCES|EPERM|EROFS)$/.test(err.code)) return httpError(403, 'Nothing can be written in the folder.');
  return err;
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
 * Validate archive file paths for safety, duplicates, file-vs-directory conflicts, and, where the disk
 * takes them for one, names that differ only in their capitals. Used identically by createArchiveBackup and inspectBackup.
 */
const CAPITALS_COUNT = process.platform !== 'win32' && process.platform !== 'darwin';
function assertNoPathCollisions(paths, label = 'Backup path') {
  const seenExact = new Set();
  const seenLower = new Set();
  const dirPrefixesLower = new Set();

  for (const p of paths) {
    assertSafeRelativePosixPath(p, label, { allowTrailingSlash: false });
    if (seenExact.has(p)) {
      throw httpError(400, `${label} contains a duplicate path: ${p}`);
    }
    const lower = CAPITALS_COUNT ? p : p.toLowerCase();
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

function buildLocalHeaderBuffer({
  nameBuf,
  method,
  dosTime,
  dosDate,
  crc,
  compressedSize,
  uncompressedSize,
  forceZip64Sizes = false,
}) {
  const needZip64Sizes =
    forceZip64Sizes || uncompressedSize >= 0xffffffff || compressedSize >= 0xffffffff;
  let localExtra = Buffer.alloc(0);
  if (needZip64Sizes) {
    localExtra = Buffer.alloc(20);
    localExtra.writeUInt16LE(0x0001, 0);
    localExtra.writeUInt16LE(16, 2);
    localExtra.writeBigUInt64LE(BigInt(uncompressedSize), 4);
    localExtra.writeBigUInt64LE(BigInt(compressedSize), 12);
  }
  const versionNeeded = needZip64Sizes ? 45 : 20;
  const localHeader = Buffer.alloc(30 + nameBuf.length + localExtra.length);
  localHeader.writeUInt32LE(0x04034b50, 0);
  localHeader.writeUInt16LE(versionNeeded, 4);
  localHeader.writeUInt16LE(0x0800, 6); // UTF-8 filename encoding
  localHeader.writeUInt16LE(method, 8);
  localHeader.writeUInt16LE(dosTime, 10);
  localHeader.writeUInt16LE(dosDate, 12);
  localHeader.writeUInt32LE(crc >>> 0, 14);
  localHeader.writeUInt32LE(needZip64Sizes ? 0xffffffff : compressedSize, 18);
  localHeader.writeUInt32LE(needZip64Sizes ? 0xffffffff : uncompressedSize, 22);
  localHeader.writeUInt16LE(nameBuf.length, 26);
  localHeader.writeUInt16LE(localExtra.length, 28);
  nameBuf.copy(localHeader, 30);
  if (localExtra.length) localExtra.copy(localHeader, 30 + nameBuf.length);
  return localHeader;
}

function buildCentralHeaderBuffer({
  nameBuf,
  method,
  dosTime,
  dosDate,
  crc,
  compressedSize,
  uncompressedSize,
  localHeaderOffset,
}) {
  const needZip64Sizes = uncompressedSize >= 0xffffffff || compressedSize >= 0xffffffff;
  const needZip64Offset = localHeaderOffset >= 0xffffffff;
  const cdExtraValues = [];
  if (needZip64Sizes) {
    cdExtraValues.push(BigInt(uncompressedSize), BigInt(compressedSize));
  }
  if (needZip64Offset) {
    cdExtraValues.push(BigInt(localHeaderOffset));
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
  const versionNeeded = needZip64Sizes || needZip64Offset ? 45 : 20;
  const centralHeader = Buffer.alloc(46 + nameBuf.length + cdExtra.length);
  centralHeader.writeUInt32LE(0x02014b50, 0);
  centralHeader.writeUInt16LE(versionNeeded, 4);
  centralHeader.writeUInt16LE(versionNeeded, 6);
  centralHeader.writeUInt16LE(0x0800, 8);
  centralHeader.writeUInt16LE(method, 10);
  centralHeader.writeUInt16LE(dosTime, 12);
  centralHeader.writeUInt16LE(dosDate, 14);
  centralHeader.writeUInt32LE(crc >>> 0, 16);
  centralHeader.writeUInt32LE(needZip64Sizes ? 0xffffffff : compressedSize, 20);
  centralHeader.writeUInt32LE(needZip64Sizes ? 0xffffffff : uncompressedSize, 24);
  centralHeader.writeUInt16LE(nameBuf.length, 28);
  centralHeader.writeUInt16LE(cdExtra.length, 30);
  centralHeader.writeUInt16LE(0, 32);
  centralHeader.writeUInt16LE(0, 34);
  centralHeader.writeUInt16LE(0, 36);
  centralHeader.writeUInt32LE(0, 38);
  centralHeader.writeUInt32LE(needZip64Offset ? 0xffffffff : localHeaderOffset, 42);
  nameBuf.copy(centralHeader, 46);
  if (cdExtra.length) cdExtra.copy(centralHeader, 46 + nameBuf.length);
  return centralHeader;
}

function buildZipTrailers(entryCount, centralSize, cdOffset) {
  const needZip64Eocd =
    entryCount >= 0xffff || centralSize >= 0xffffffff || cdOffset >= 0xffffffff;
  const trailerParts = [];
  if (needZip64Eocd) {
    const zip64EocdOffset = cdOffset + centralSize;
    const zip64Eocd = Buffer.alloc(56);
    zip64Eocd.writeUInt32LE(0x06064b50, 0);
    zip64Eocd.writeBigUInt64LE(44n, 4);
    zip64Eocd.writeUInt16LE(45, 12);
    zip64Eocd.writeUInt16LE(45, 14);
    zip64Eocd.writeUInt32LE(0, 16);
    zip64Eocd.writeUInt32LE(0, 20);
    zip64Eocd.writeBigUInt64LE(BigInt(entryCount), 24);
    zip64Eocd.writeBigUInt64LE(BigInt(entryCount), 32);
    zip64Eocd.writeBigUInt64LE(BigInt(centralSize), 40);
    zip64Eocd.writeBigUInt64LE(BigInt(cdOffset), 48);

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
  eocd.writeUInt16LE(Math.min(entryCount, 0xffff), 8);
  eocd.writeUInt16LE(Math.min(entryCount, 0xffff), 10);
  eocd.writeUInt32LE(Math.min(centralSize, 0xffffffff), 12);
  eocd.writeUInt32LE(Math.min(cdOffset, 0xffffffff), 16);
  eocd.writeUInt16LE(0, 20);
  trailerParts.push(eocd);

  return Buffer.concat(trailerParts);
}

/**
 * Build an in-memory ZIP archive Buffer (for small archives without a disk destination).
 * Captures each file's bytes once and writes `backup-manifest.json` last from the exact
 * sizes and SHA-256 digests written, so concurrent live writes (e.g. `state.json`) never fail the backup.
 */
async function buildZipBufferFromFiles(files, now, { maxBytes, includeHistory = true, folders = [], archiveName = null, computer = null }) {
  const localParts = [];
  const centralParts = [];
  const { dosTime, dosDate } = toDosTimeDate(now);
  let offset = 0;

  function appendInMemoryEntry(name, uncompressed) {
    const nameBuf = Buffer.from(name, 'utf8');
    const crc = crc32(uncompressed);
    const forceStore = uncompressed.length === 0 || PRECOMPRESSED_EXTS.has(path.extname(name).toLowerCase());
    const compressed = forceStore ? uncompressed : zlib.deflateRawSync(uncompressed, { level: 6 });
    const useStore = forceStore || compressed.length >= uncompressed.length;
    const payload = useStore ? uncompressed : compressed;
    const method = useStore ? 0 : 8;

    const localHeader = buildLocalHeaderBuffer({
      nameBuf,
      method,
      dosTime,
      dosDate,
      crc,
      compressedSize: payload.length,
      uncompressedSize: uncompressed.length,
    });
    const centralHeader = buildCentralHeaderBuffer({
      nameBuf,
      method,
      dosTime,
      dosDate,
      crc,
      compressedSize: payload.length,
      uncompressedSize: uncompressed.length,
      localHeaderOffset: offset,
    });

    offset += localHeader.length + payload.length;
    if (offset > MAX_IN_MEMORY_ZIP_BYTES) {
      throw httpError(
        400,
        'Archive is too large for an in-memory backup buffer; specify destPath or destDir to stream to disk.'
      );
    }
    localParts.push(localHeader, payload);
    centralParts.push(centralHeader);
  }

  const writtenFiles = [];
  let totalBytes = 0;

  for (const file of files) {
    const data = await fs.readFile(file.fullPath);
    totalBytes += data.length;
    if (totalBytes > maxBytes) {
      throw httpError(400, `Archive exceeds maximum backup size (${maxBytes} bytes).`);
    }
    appendInMemoryEntry(`archive/${file.path}`, data);
    writtenFiles.push({
      path: file.path,
      fullPath: file.fullPath,
      size: data.length,
      sha256: sha256Hex(data),
    });
  }

  for (const relDir of folders) {
    appendInMemoryEntry(`archive/${relDir}/`, Buffer.alloc(0));
  }

  const counts = await computeManifestCounts(writtenFiles);
  const manifest = {
    format: BACKUP_FORMAT,
    version: BACKUP_VERSION,
    createdAt: now.toISOString(),
    ...(archiveName ? { archiveName } : {}),
    ...(computer ? { computer } : {}),
    includeHistory: Boolean(includeHistory),
    counts,
    files: writtenFiles.map((f) => ({ path: f.path, size: f.size, sha256: f.sha256 })),
    ...(folders.length ? { folders } : {}),
  };
  const manifestBuf = Buffer.from(JSON.stringify(manifest, null, 2) + '\n', 'utf8');
  if (manifestBuf.length + totalBytes > maxBytes) {
    throw httpError(400, `Archive exceeds maximum backup size (${maxBytes} bytes).`);
  }
  appendInMemoryEntry('backup-manifest.json', manifestBuf);

  const centralSize = centralParts.reduce((s, p) => s + p.length, 0);
  const trailer = buildZipTrailers(centralParts.length, centralSize, offset);
  const buffer = Buffer.concat([...localParts, ...centralParts, trailer]);
  return { buffer, size: buffer.length, manifest, fileCount: writtenFiles.length, totalBytes };
}

/**
 * Stream a complete ZIP (with ZIP64 support) atomically to `destPath` using a temp file
 * and file handle, keeping peak RAM bounded even for multi-gigabyte archives.
 * Writes `backup-manifest.json` last from the exact bytes written so concurrent updates
 * to live files (like `state.json`) never cause false failures.
 */
async function streamZipToDisk(destPath, files, now, { maxBytes, includeHistory = true, folders = [], archiveName = null, computer = null }) {
  const dir = path.dirname(destPath);
  await ensureDir(dir);
  const tmpName = `.${path.basename(destPath)}.${process.pid}.${crypto.randomBytes(6).toString('hex')}.tmp`;
  const tmpPath = path.join(dir, tmpName);
  const { dosTime, dosDate } = toDosTimeDate(now);
  const centralParts = [];
  let offset = 0;

  const fh = await fs.open(tmpPath, 'w');
  let closed = false;
  try {
    async function writeBufferedEntry(name, uncompressed) {
      const nameBuf = Buffer.from(name, 'utf8');
      const crc = crc32(uncompressed);
      const forceStore = uncompressed.length === 0 || PRECOMPRESSED_EXTS.has(path.extname(name).toLowerCase());
      const compressed = forceStore ? uncompressed : zlib.deflateRawSync(uncompressed, { level: 6 });
      const useStore = forceStore || compressed.length >= uncompressed.length;
      const payload = useStore ? uncompressed : compressed;
      const method = useStore ? 0 : 8;

      const localHeaderOffset = offset;
      const localHeader = buildLocalHeaderBuffer({
        nameBuf,
        method,
        dosTime,
        dosDate,
        crc,
        compressedSize: payload.length,
        uncompressedSize: uncompressed.length,
      });
      await writeFullBuffer(fh, localHeader);
      if (payload.length) {
        await writeFullBuffer(fh, payload);
      }
      offset += localHeader.length + payload.length;

      centralParts.push(
        buildCentralHeaderBuffer({
          nameBuf,
          method,
          dosTime,
          dosDate,
          crc,
          compressedSize: payload.length,
          uncompressedSize: uncompressed.length,
          localHeaderOffset,
        })
      );
    }

    async function writeStreamedLargeEntry(file) {
      const name = `archive/${file.path}`;
      const nameBuf = Buffer.from(name, 'utf8');
      const ext = path.extname(file.path).toLowerCase();
      const storeDirectly = PRECOMPRESSED_EXTS.has(ext);
      const localHeaderOffset = offset;

      if (storeDirectly) {
        // Reserve ZIP64 sizes in local header so actual streamed size always fits cleanly.
        const localHeader = buildLocalHeaderBuffer({
          nameBuf,
          method: 0,
          dosTime,
          dosDate,
          crc: 0,
          compressedSize: 0,
          uncompressedSize: 0,
          forceZip64Sizes: true,
        });
        await writeFullBuffer(fh, localHeader);
        offset += localHeader.length;

        let runningCrc = 0;
        let bytesReadTotal = 0;
        const hash = crypto.createHash('sha256');
        const srcFh = await fs.open(file.fullPath, 'r');
        try {
          const buf = Buffer.allocUnsafe(STREAM_CHUNK_BYTES);
          while (true) {
            const { bytesRead } = await srcFh.read(buf, 0, buf.length, null);
            if (bytesRead === 0) break;
            const view = bytesRead === buf.length ? buf : buf.subarray(0, bytesRead);
            runningCrc = crc32(view, runningCrc);
            hash.update(view);
            bytesReadTotal += bytesRead;
            await writeFullBuffer(fh, view);
          }
        } finally {
          await srcFh.close().catch(() => {});
        }

        const actualSha = hash.digest('hex');
        offset += bytesReadTotal;

        const crcPatch = Buffer.alloc(4);
        crcPatch.writeUInt32LE(runningCrc >>> 0, 0);
        await writeAtPosition(fh, crcPatch, localHeaderOffset + 14);

        const sizesPatch = Buffer.alloc(16);
        sizesPatch.writeBigUInt64LE(BigInt(bytesReadTotal), 0);
        sizesPatch.writeBigUInt64LE(BigInt(bytesReadTotal), 8);
        await writeAtPosition(fh, sizesPatch, localHeaderOffset + 30 + nameBuf.length + 4);

        centralParts.push(
          buildCentralHeaderBuffer({
            nameBuf,
            method: 0,
            dosTime,
            dosDate,
            crc: runningCrc,
            compressedSize: bytesReadTotal,
            uncompressedSize: bytesReadTotal,
            localHeaderOffset,
          })
        );
        return { size: bytesReadTotal, sha256: actualSha };
      }

      // Large compressible file: reserve ZIP64 sizes in local header so patched sizes always fit.
      const localHeader = buildLocalHeaderBuffer({
        nameBuf,
        method: 8,
        dosTime,
        dosDate,
        crc: 0,
        compressedSize: 0,
        uncompressedSize: 0,
        forceZip64Sizes: true,
      });
      await writeFullBuffer(fh, localHeader);
      offset += localHeader.length;

      let runningCrc = 0;
      let uncompressedTotal = 0;
      let compressedTotal = 0;
      const hash = crypto.createHash('sha256');

      const srcStream = fsSync.createReadStream(file.fullPath, { highWaterMark: STREAM_CHUNK_BYTES });
      async function* hashTap(source) {
        for await (const chunk of source) {
          runningCrc = crc32(chunk, runningCrc);
          hash.update(chunk);
          uncompressedTotal += chunk.length;
          yield chunk;
        }
      }

      await pipeline(
        srcStream,
        hashTap,
        zlib.createDeflateRaw({ level: 6 }),
        async function writeCompressed(source) {
          for await (const chunk of source) {
            compressedTotal += chunk.length;
            await writeFullBuffer(fh, chunk);
          }
        }
      );

      const actualSha = hash.digest('hex');
      offset += compressedTotal;

      const crcPatch = Buffer.alloc(4);
      crcPatch.writeUInt32LE(runningCrc >>> 0, 0);
      await writeAtPosition(fh, crcPatch, localHeaderOffset + 14);

      const sizesPatch = Buffer.alloc(16);
      sizesPatch.writeBigUInt64LE(BigInt(uncompressedTotal), 0);
      sizesPatch.writeBigUInt64LE(BigInt(compressedTotal), 8);
      await writeAtPosition(fh, sizesPatch, localHeaderOffset + 30 + nameBuf.length + 4);

      centralParts.push(
        buildCentralHeaderBuffer({
          nameBuf,
          method: 8,
          dosTime,
          dosDate,
          crc: runningCrc,
          compressedSize: compressedTotal,
          uncompressedSize: uncompressedTotal,
          localHeaderOffset,
        })
      );
      return { size: uncompressedTotal, sha256: actualSha };
    }

    const writtenFiles = [];
    let totalBytes = 0;

    for (const file of files) {
      if (file.size > STREAM_FILE_THRESHOLD) {
        const streamed = await writeStreamedLargeEntry(file);
        totalBytes += streamed.size;
        if (totalBytes > maxBytes) {
          throw httpError(400, `Archive exceeds maximum backup size (${maxBytes} bytes).`);
        }
        writtenFiles.push({
          path: file.path,
          fullPath: file.fullPath,
          size: streamed.size,
          sha256: streamed.sha256,
        });
      } else {
        const data = await fs.readFile(file.fullPath);
        totalBytes += data.length;
        if (totalBytes > maxBytes) {
          throw httpError(400, `Archive exceeds maximum backup size (${maxBytes} bytes).`);
        }
        await writeBufferedEntry(`archive/${file.path}`, data);
        writtenFiles.push({
          path: file.path,
          fullPath: file.fullPath,
          size: data.length,
          sha256: sha256Hex(data),
        });
      }
    }

    for (const relDir of folders) {
      await writeBufferedEntry(`archive/${relDir}/`, Buffer.alloc(0));
    }

    const counts = await computeManifestCounts(writtenFiles);
    const manifest = {
      format: BACKUP_FORMAT,
      version: BACKUP_VERSION,
      createdAt: now.toISOString(),
      ...(archiveName ? { archiveName } : {}),
      ...(computer ? { computer } : {}),
      includeHistory: Boolean(includeHistory),
      counts,
      files: writtenFiles.map((f) => ({ path: f.path, size: f.size, sha256: f.sha256 })),
      ...(folders.length ? { folders } : {}),
    };
    const manifestBuf = Buffer.from(JSON.stringify(manifest, null, 2) + '\n', 'utf8');
    if (manifestBuf.length + totalBytes > maxBytes) {
      throw httpError(400, `Archive exceeds maximum backup size (${maxBytes} bytes).`);
    }
    await writeBufferedEntry('backup-manifest.json', manifestBuf);

    const cdOffset = offset;
    let centralSize = 0;
    for (const part of centralParts) {
      await writeFullBuffer(fh, part);
      centralSize += part.length;
    }
    const trailer = buildZipTrailers(centralParts.length, centralSize, cdOffset);
    await writeFullBuffer(fh, trailer);
    const totalZipSize = cdOffset + centralSize + trailer.length;

    await fh.close();
    closed = true;
    await renameWithRetry(tmpPath, destPath);
    return { size: totalZipSize, manifest, fileCount: writtenFiles.length, totalBytes };
  } catch (err) {
    if (!closed) {
      await fh.close().catch(() => {});
    }
    await fs.unlink(tmpPath).catch(() => {});
    throw err;
  }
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
 * Open a random-access ZIP reader over either a Buffer or a file path on disk
 * (using FileHandle so files > 2 GiB never hit Node's fs.readFile Buffer cap).
 */
async function openZipSource(backupInput, maxBytes) {
  const maxZipBytes = Math.max(maxBytes + 256 * 1024 * 1024, 64 * 1024 * 1024);

  if (Buffer.isBuffer(backupInput) || backupInput instanceof Uint8Array) {
    const buf = Buffer.isBuffer(backupInput) ? backupInput : Buffer.from(backupInput);
    if (buf.length > maxZipBytes) {
      throw httpError(400, 'Backup file exceeds maximum allowed size.');
    }
    return {
      size: buf.length,
      async readRange(offset, length) {
        if (offset < 0 || length < 0 || offset + length > buf.length) {
          throw httpError(400, 'Backup file read out of bounds.');
        }
        return buf.subarray(offset, offset + length);
      },
      async close() {},
    };
  }

  if (typeof backupInput === 'string' && backupInput.trim().length > 0) {
    const absPath = path.resolve(backupInput);
    let fh;
    try {
      fh = await fs.open(absPath, 'r');
    } catch {
      throw httpError(400, `Backup file could not be read: ${backupInput}`);
    }
    try {
      const st = await fh.stat();
      if (!st.isFile()) {
        throw httpError(400, `Backup path is not a regular file: ${backupInput}`);
      }
      if (st.size > maxZipBytes) {
        throw httpError(400, 'Backup file exceeds maximum allowed size.');
      }
      const fileSize = st.size;
      return {
        size: fileSize,
        async readRange(offset, length) {
          if (offset < 0 || length < 0 || offset + length > fileSize) {
            throw httpError(400, 'Backup file read out of bounds.');
          }
          if (length === 0) return Buffer.alloc(0);
          const out = Buffer.allocUnsafe(length);
          let filled = 0;
          while (filled < length) {
            const { bytesRead } = await fh.read(out, filled, length - filled, offset + filled);
            if (bytesRead === 0) {
              throw httpError(400, 'Backup file is truncated.');
            }
            filled += bytesRead;
          }
          return out;
        },
        async close() {
          await fh.close().catch(() => {});
        },
      };
    } catch (err) {
      await fh.close().catch(() => {});
      throw err;
    }
  }

  throw httpError(400, 'Backup input must be a Buffer or file path.');
}

/**
 * Parse the ZIP central directory and verify local headers via random-access reads
 * without loading entry payloads into memory.
 */
async function parseZipIndex(source, { maxEntries = MAX_BACKUP_ENTRIES, maxBytes = MAX_BACKUP_UNCOMPRESSED_BYTES, only = null } = {}) {
  if (source.size < 22) {
    throw httpError(400, 'Backup file is not a valid ZIP archive.');
  }

  const tailLen = Math.min(source.size, 22 + 65535);
  const tailStart = source.size - tailLen;
  const tailBuf = await source.readRange(tailStart, tailLen);

  let eocdLocal = -1;
  for (let i = tailBuf.length - 22; i >= 0; i--) {
    if (tailBuf.readUInt32LE(i) === 0x06054b50) {
      const commentLen = tailBuf.readUInt16LE(i + 20);
      if (i + 22 + commentLen === tailBuf.length) {
        eocdLocal = i;
        break;
      }
    }
  }
  if (eocdLocal === -1) {
    throw httpError(400, 'Backup file is corrupted: missing ZIP central directory.');
  }

  const eocdOffset = tailStart + eocdLocal;
  const diskNumber = tailBuf.readUInt16LE(eocdLocal + 4);
  const cdStartDisk = tailBuf.readUInt16LE(eocdLocal + 6);
  let diskEntries = tailBuf.readUInt16LE(eocdLocal + 8);
  let totalEntries = tailBuf.readUInt16LE(eocdLocal + 10);
  let cdSize = tailBuf.readUInt32LE(eocdLocal + 12);
  let cdOffset = tailBuf.readUInt32LE(eocdLocal + 16);
  let cdEndBound = eocdOffset;

  if (diskNumber !== 0 || cdStartDisk !== 0) {
    throw httpError(400, 'Multi-disk ZIP backups are not supported.');
  }

  if (totalEntries === 0xffff || diskEntries === 0xffff || cdSize === 0xffffffff || cdOffset === 0xffffffff) {
    if (eocdOffset < 20) {
      throw httpError(400, 'Backup exceeds ZIP32 limits and has no valid ZIP64 locator.');
    }
    const locBuf = await source.readRange(eocdOffset - 20, 20);
    if (locBuf.readUInt32LE(0) !== 0x07064b50) {
      throw httpError(400, 'Backup exceeds ZIP32 limits and has no valid ZIP64 locator.');
    }
    const locatorDisk = locBuf.readUInt32LE(4);
    const zip64EocdOffsetBig = locBuf.readBigUInt64LE(8);
    const totalDisks = locBuf.readUInt32LE(16);
    if (locatorDisk !== 0 || totalDisks > 1) {
      throw httpError(400, 'Multi-disk ZIP64 backups are not supported.');
    }
    if (zip64EocdOffsetBig > BigInt(eocdOffset - 20 - 56)) {
      throw httpError(400, 'Backup file is corrupted: ZIP64 central directory header out of bounds.');
    }
    const z64Offset = Number(zip64EocdOffsetBig);
    const z64Buf = await source.readRange(z64Offset, 56);
    if (z64Buf.readUInt32LE(0) !== 0x06064b50) {
      throw httpError(400, 'Backup file is corrupted: invalid ZIP64 EOCD signature.');
    }
    const z64Disk = z64Buf.readUInt32LE(16);
    const z64CdDisk = z64Buf.readUInt32LE(20);
    if (z64Disk !== 0 || z64CdDisk !== 0) {
      throw httpError(400, 'Multi-disk ZIP64 backups are not supported.');
    }
    const z64DiskEntries = z64Buf.readBigUInt64LE(24);
    const z64TotalEntries = z64Buf.readBigUInt64LE(32);
    const z64CdSize = z64Buf.readBigUInt64LE(40);
    const z64CdOffset = z64Buf.readBigUInt64LE(48);
    if (z64DiskEntries !== z64TotalEntries) {
      throw httpError(400, 'Multi-disk ZIP64 backups are not supported.');
    }
    if (z64TotalEntries > BigInt(maxEntries)) {
      throw httpError(400, `Backup has too many entries (${z64TotalEntries} exceeds limit of ${maxEntries}).`);
    }
    if (z64CdOffset + z64CdSize > zip64EocdOffsetBig) {
      throw httpError(400, 'Backup file is corrupted: ZIP64 central directory extends past end of archive.');
    }
    if (z64CdSize > 256n * 1024n * 1024n) {
      throw httpError(400, 'Backup central directory exceeds maximum allowed size.');
    }
    totalEntries = Number(z64TotalEntries);
    diskEntries = totalEntries;
    cdSize = Number(z64CdSize);
    cdOffset = Number(z64CdOffset);
    cdEndBound = z64Offset;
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

  const cdBuf = await source.readRange(cdOffset, cdSize);
  const entries = [];
  const seenNames = new Set();
  let declaredTotalBytes = 0;
  let pos = 0;

  for (let i = 0; i < totalEntries; i++) {
    if (pos + 46 > cdBuf.length) {
      throw httpError(400, 'Backup file is corrupted: truncated central directory entry.');
    }
    if (cdBuf.readUInt32LE(pos) !== 0x02014b50) {
      throw httpError(400, 'Backup file is corrupted: invalid central directory header.');
    }

    const flags = cdBuf.readUInt16LE(pos + 8);
    const method = cdBuf.readUInt16LE(pos + 10);
    const expectedCrc = cdBuf.readUInt32LE(pos + 16);
    let compressedSize = cdBuf.readUInt32LE(pos + 20);
    let uncompressedSize = cdBuf.readUInt32LE(pos + 24);
    const nameLen = cdBuf.readUInt16LE(pos + 28);
    const extraLen = cdBuf.readUInt16LE(pos + 30);
    const commentLen = cdBuf.readUInt16LE(pos + 32);
    let localHeaderOffset = cdBuf.readUInt32LE(pos + 42);

    const headerEnd = pos + 46 + nameLen + extraLen + commentLen;
    if (headerEnd > cdBuf.length) {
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
      const extraBuf = cdBuf.subarray(pos + 46 + nameLen, pos + 46 + nameLen + extraLen);
      const z64Fields = parseZip64ExtraField(extraBuf, { needUncompressed, needCompressed, needOffset });
      if (needUncompressed) uncompressedSize = z64Fields.uncompressedSize;
      if (needCompressed) compressedSize = z64Fields.compressedSize;
      if (needOffset) localHeaderOffset = z64Fields.localHeaderOffset;
    }

    const rawNameBuf = cdBuf.subarray(pos + 46, pos + 46 + nameLen);
    if (rawNameBuf.includes(0)) {
      throw httpError(400, 'Backup entry path contains a null byte.');
    }
    const name = rawNameBuf.toString('utf8');
    assertSafeRelativePosixPath(name, 'ZIP entry path', { allowTrailingSlash: true });

    if (seenNames.has(name)) {
      throw httpError(400, `Backup contains duplicate ZIP entry: ${name}`);
    }
    seenNames.add(name);

    if (only && !only(name)) { pos = headerEnd; continue; }

    // Verify local file header consistency and bounds via random-access read.
    if (localHeaderOffset + 30 > cdOffset) {
      throw httpError(400, `Backup file is corrupted: local header out of bounds for ${name}.`);
    }
    const localFixed = await source.readRange(localHeaderOffset, 30);
    if (localFixed.readUInt32LE(0) !== 0x04034b50) {
      throw httpError(400, `Backup file is corrupted: invalid local header signature for ${name}.`);
    }
    const localNameLen = localFixed.readUInt16LE(26);
    const localExtraLen = localFixed.readUInt16LE(28);
    const localNameStart = localHeaderOffset + 30;
    const dataStart = localNameStart + localNameLen + localExtraLen;
    if (dataStart > cdOffset || dataStart + compressedSize > cdOffset) {
      throw httpError(400, `Backup file is corrupted: entry data out of bounds for ${name}.`);
    }
    const localNameBuf = await source.readRange(localNameStart, localNameLen);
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

    entries.push({
      name,
      isDirectory: name.endsWith('/'),
      method,
      expectedCrc,
      compressedSize,
      uncompressedSize,
      dataStart,
    });
    pos = headerEnd;
  }

  return entries;
}

/**
 * Stream a single ZIP entry from `source` in bounded chunks, verifying CRC-32,
 * uncompressed size, and remaining byte budget (preventing zip bombs), computing SHA-256,
 * and optionally writing directly to `writeToPath` or collecting into a Buffer.
 */
async function streamZipEntry(
  source,
  entry,
  { remainingBudget, maxBytes, writeToPath = null, collectBuffer = false }
) {
  if (entry.isDirectory) {
    if (entry.uncompressedSize !== 0) {
      throw httpError(400, `Backup directory entry has unexpected data: ${entry.name}`);
    }
    return {
      size: 0,
      sha256: sha256Hex(Buffer.alloc(0)),
      buffer: collectBuffer ? Buffer.alloc(0) : null,
    };
  }

  const hash = crypto.createHash('sha256');
  let runningCrc = 0;
  let bytesOut = 0;
  const collectedChunks = collectBuffer ? [] : null;
  let outFh = null;
  let tmpPath = null;

  if (writeToPath) {
    const dir = path.dirname(writeToPath);
    await ensureDir(dir);
    tmpPath = path.join(
      dir,
      `.${path.basename(writeToPath)}.${process.pid}.${crypto.randomBytes(6).toString('hex')}.tmp`
    );
    outFh = await fs.open(tmpPath, 'w');
  }

  async function onPlainChunk(chunk) {
    if (!chunk.length) return;
    bytesOut += chunk.length;
    if (bytesOut > remainingBudget) {
      throw httpError(
        400,
        `Backup exceeds maximum allowed uncompressed size (${maxBytes} bytes).`
      );
    }
    runningCrc = crc32(chunk, runningCrc);
    hash.update(chunk);
    if (collectedChunks) {
      collectedChunks.push(Buffer.from(chunk));
    }
    if (outFh) {
      await writeFullBuffer(outFh, chunk).catch((err) => {
        throw err?.code === 'ENOSPC' || err?.code === 'EDQUOT' ? httpError(507, 'The disk is full: there is no room to unpack the backup.') : err;
      });
    }
  }

  try {
    if (entry.method === 0) {
      if (entry.compressedSize !== entry.uncompressedSize) {
        throw httpError(400, `Backup stored entry size mismatch for ${entry.name}.`);
      }
      if (entry.compressedSize > remainingBudget) {
        throw httpError(
          400,
          `Backup exceeds maximum allowed uncompressed size (${maxBytes} bytes).`
        );
      }
      let pos = 0;
      while (pos < entry.compressedSize) {
        const len = Math.min(STREAM_CHUNK_BYTES, entry.compressedSize - pos);
        const slice = await source.readRange(entry.dataStart + pos, len);
        pos += slice.length;
        await onPlainChunk(slice);
      }
    } else {
      async function* compressedChunks() {
        let pos = 0;
        while (pos < entry.compressedSize) {
          const len = Math.min(STREAM_CHUNK_BYTES, entry.compressedSize - pos);
          const slice = await source.readRange(entry.dataStart + pos, len);
          pos += slice.length;
          yield slice;
        }
      }

      try {
        await pipeline(
          Readable.from(compressedChunks()),
          zlib.createInflateRaw(),
          async function consumePlain(iterable) {
            for await (const chunk of iterable) {
              await onPlainChunk(chunk);
            }
          }
        );
      } catch (err) {
        if (err && err.statusCode) throw err;
        throw httpError(400, `Backup entry could not be decompressed (${entry.name}): ${err.message}`);
      }
    }

    if (bytesOut !== entry.uncompressedSize) {
      throw httpError(400, `Backup entry size mismatch after decompression for ${entry.name}.`);
    }
    if (runningCrc !== entry.expectedCrc) {
      throw httpError(400, `Backup entry failed CRC-32 check: ${entry.name}`);
    }

    if (outFh) {
      await outFh.close();
      outFh = null;
      await renameWithRetry(tmpPath, writeToPath);
      tmpPath = null;
    }

    return {
      size: bytesOut,
      sha256: hash.digest('hex'),
      buffer: collectedChunks ? Buffer.concat(collectedChunks) : null,
    };
  } catch (err) {
    if (outFh) {
      await outFh.close().catch(() => {});
    }
    if (tmpPath) {
      await fs.unlink(tmpPath).catch(() => {});
    }
    throw err;
  }
}

/**
 * Whether a file inside `.trash/` is a removed manuscript chapter or chapter plan
 * moved there by `moveToTrash` (preserving removed chapters even when `includeTrash` is false).
 */
function isRemovedChapterTrashFile(fileName, manuscriptIds) {
  const m = /^[^-]+-[^-]+-(.+)$/.exec(fileName);
  if (!m) return false;
  const tail = m[1];
  if (tail.startsWith('manuscripts__')) return true;
  const hashed = /^([0-9a-f]{10})-(.+\.md)$/i.exec(tail);
  if (!hashed || !manuscriptIds.length) return false;
  const hashOf = (rel) => crypto.createHash('sha256').update(rel, 'utf8').digest('hex').slice(0, 10);
  for (const msId of manuscriptIds) {
    if (['/', '\\'].some((sep) => hashOf(['manuscripts', msId, hashed[2]].join(sep)) === hashed[1])) return true;
    if (['/', '\\'].some((sep) => hashOf(['manuscripts', msId, 'plans', hashed[2]].join(sep)) === hashed[1])) return true;
  }
  return false;
}

/**
 * Tidy hidden `.alexandria-backup-*.tmp` files left behind when a previous backup of this same
 * archive was cut off (e.g. closing the app). Only removes its own tag and only when old.
 */
async function tidyStaleBackupTemps(dir, { archiveId = null, nowMs = Date.now(), staleMs = STALE_BACKUP_TMP_MS } = {}) {
  let entries;
  try {
    entries = await fs.readdir(dir, { withFileTypes: true });
  } catch {
    return 0;
  }
  let removed = 0;
  const threshold = Number.isFinite(staleMs) && staleMs >= 0 ? staleMs : STALE_BACKUP_TMP_MS;
  for (const entry of entries) {
    if (!entry.isFile()) continue;
    const match = BACKUP_TMP_RE.exec(entry.name);
    if (!match) continue;
    const tmpArchiveId = match[1] || null;
    if (archiveId ? tmpArchiveId !== archiveId : tmpArchiveId !== null) continue;
    const full = path.join(dir, entry.name);
    try {
      const st = await fs.stat(full);
      if (nowMs - st.mtimeMs < threshold) continue;
      await fs.unlink(full);
      removed += 1;
    } catch {
      // Ignore files that disappeared or are held by another process.
    }
  }
  return removed;
}

const ARCHIVE_SCAFFOLD_ENTRIES = new Set([
  '.alexandria',
  '.trash',
  BACKUP_SETTINGS_FILE,
  'state.json',
  'history',
  'privacy',
  'sync',
  '.git',
  '.DS_Store',
  'Thumbs.db',
  'desktop.ini',
]);

/**
 * True when an archive has no user content yet (no books, manuscripts, marks, days, notes,
 * conversations, templates, trashed notes, removed chapters, or custom user files).
 */
export async function isArchiveEmpty(archiveDir) {
  const base = path.resolve(archiveDir);
  let top;
  try {
    top = await fs.readdir(base, { withFileTypes: true });
  } catch (err) {
    if (err && (err.code === 'ENOENT' || err.code === 'ENOTDIR')) return true;
    throw err;
  }

  async function hasAnyUserFile(dir, { ignoreHidden = false } = {}) {
    const queue = [dir];
    while (queue.length) {
      const cur = queue.shift();
      const ents = await fs.readdir(cur, { withFileTypes: true }).catch(() => []);
      for (const ent of ents) {
        if (ent.name.endsWith('.tmp')) continue;
        if (ignoreHidden && ent.name.startsWith('.')) continue;
        if (ent.name === '.DS_Store' || ent.name === 'Thumbs.db' || ent.name === 'desktop.ini') continue;
        const full = path.join(cur, ent.name);
        if (ent.isDirectory()) queue.push(full);
        else if (ent.isFile() || ent.isSymbolicLink()) return true;
      }
    }
    return false;
  }

  for (const ent of top) {
    if (ent.name.endsWith('.tmp')) continue;
    if (ARCHIVE_SCAFFOLD_ENTRIES.has(ent.name)) continue;
    const full = path.join(base, ent.name);
    if (ent.isFile()) return false;
    if (!ent.isDirectory() && !ent.isSymbolicLink()) continue;
    if (ent.name === 'memory') {
      const memEnts = await fs.readdir(full, { withFileTypes: true }).catch(() => []);
      for (const me of memEnts) {
        if (me.name.endsWith('.tmp')) continue;
        const mFull = path.join(full, me.name);
        if (me.isFile()) return false;
        if (me.isDirectory() || me.isSymbolicLink()) {
          if (await hasAnyUserFile(mFull, { ignoreHidden: me.name === 'notes' })) return false;
        }
      }
      continue;
    }
    if (await hasAnyUserFile(full)) return false;
  }
  return true;
}

/**
 * Recursively collect metadata and streaming SHA-256 hashes of all real archive files
 * (plus leaf empty folders and removed manuscript chapters in `.trash/`)
 * without modifying anything and without holding file bodies in RAM.
 * Excludes transient `.tmp` files, `.trash/` restore artifacts, and local `backup-settings.json`.
 * Follows directory/file symlinks and Windows junctions with a realpath cycle guard.
 */
async function collectArchiveFileEntries(
  archiveDir,
  {
    includeTrash = false,
    includeHistory = true,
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
  const emptyFolders = new Set();
  const listed = new Map(); // by the name in small letters: the files that are called so
  let runningBytes = 0;

  const manuscriptIds = (await fs.readdir(path.join(base, 'manuscripts'), { withFileTypes: true }).catch(() => []))
    .filter((d) => d.isDirectory())
    .map((d) => d.name);

  function checkEntryLimit() {
    // Reserve 1 ZIP entry slot for backup-manifest.json so create and inspect limits match.
    if (collected.length + emptyFolders.size + 1 >= maxEntries) {
      throw httpError(
        400,
        `Archive has too many files to back up (exceeds limit of ${maxEntries} ZIP entries).`
      );
    }
  }

  async function addRegularFile(fullPath, relPosix) {
    const alike = listed.get(relPosix.toLowerCase()) || [];
    if (alike.some((x) => x.path === relPosix)) return;
    for (const named of alike) {
      // Renamed only in its capitals since it was listed: one file, not two.
      const [was, is] = await Promise.all([fs.stat(named.fullPath, { bigint: true }), fs.stat(fullPath, { bigint: true })]);
      if (was.ino === is.ino && was.dev === is.dev) return;
    }
    checkEntryLimit();
    const { size, sha256 } = await hashFileStreaming(fullPath);
    runningBytes += size;
    if (runningBytes > maxBytes) {
      throw httpError(400, `Archive exceeds maximum backup size (${maxBytes} bytes).`);
    }
    collected.push({ path: relPosix, fullPath, size, sha256 });
    listed.set(relPosix.toLowerCase(), [...alike, { path: relPosix, fullPath }]);
  }

  async function walkRemovedChapters(trashDir) {
    const dirEntries = await fs.readdir(trashDir, { withFileTypes: true }).catch(() => []);
    dirEntries.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
    for (const entry of dirEntries) {
      if (!entry.isFile() || entry.name.endsWith('.tmp')) continue;
      if (entry.name === RESTORE_MARKER_FILE) continue;
      if (!isRemovedChapterTrashFile(entry.name, manuscriptIds)) continue;
      await addRegularFile(path.join(trashDir, entry.name), `.trash/${entry.name}`);
    }
  }

  async function walk(currentDir, relPrefix, { recordEmpty = true } = {}) {
    const dirEntries = await fs.readdir(currentDir, { withFileTypes: true });
    dirEntries.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));

    let hasChildEntry = false;

    for (const entry of dirEntries) {
      const relPosix = relPrefix ? `${relPrefix}/${entry.name}` : entry.name;

      // Skip transient atomic temp files everywhere.
      if (entry.name.endsWith('.tmp')) continue;

      // Keep backup-settings.json local and skip rebuildable .alexandria/ caches.
      if (!relPrefix && (entry.name === BACKUP_SETTINGS_FILE || entry.name === CACHE_DIR_NAME)) continue;

      // Skip .trash/ safety snapshots by default (except removed manuscript chapters),
      // history/ when opted out, and always skip internal restore artifacts.
      if (!relPrefix && entry.name === '.trash' && !includeTrash) {
        if (entry.isDirectory()) {
          await walkRemovedChapters(path.join(currentDir, entry.name));
        }
        continue;
      }
      if (!relPrefix && entry.name === 'history' && !includeHistory) continue;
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
          hasChildEntry = true;
          const realKey = process.platform === 'win32' ? targetReal.toLowerCase() : targetReal;
          if (activeRealpaths.has(realKey)) {
            continue;
          }
          activeRealpaths.add(realKey);
          try {
            await walk(fullPath, relPosix, { recordEmpty });
          } finally {
            activeRealpaths.delete(realKey);
          }
          continue;
        }

        if (targetStat.isFile()) {
          hasChildEntry = true;
          await addRegularFile(fullPath, relPosix);
        }
        continue;
      }

      if (entry.isDirectory()) {
        hasChildEntry = true;
        const dirReal = await fs.realpath(fullPath);
        const realKey = process.platform === 'win32' ? dirReal.toLowerCase() : dirReal;
        if (activeRealpaths.has(realKey)) continue;
        activeRealpaths.add(realKey);
        try {
          await walk(fullPath, relPosix, { recordEmpty });
        } finally {
          activeRealpaths.delete(realKey);
        }
      } else if (entry.isFile()) {
        hasChildEntry = true;
        await addRegularFile(fullPath, relPosix);
      }
    }

    if (recordEmpty && relPrefix && !hasChildEntry && !relPrefix.startsWith('.trash')) {
      if (!emptyFolders.has(relPrefix)) {
        checkEntryLimit();
        emptyFolders.add(relPrefix);
      }
    }
  }

  await walk(base, '', { recordEmpty: true });
  // And once more for what arrived meanwhile: a file moved into a folder already listed, out of one not yet
  // listed, is seen nowhere the first time. Where it was, if that was listed, reading it fails and all starts again.
  await walk(base, '', { recordEmpty: false });
  collected.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
  // Drop any empty folder that received a file on the second pass or is an ancestor of a file.
  const fileDirs = new Set();
  for (const f of collected) {
    const parts = f.path.split('/');
    for (let i = 1; i < parts.length; i++) fileDirs.add(parts.slice(0, i).join('/'));
  }
  const folders = [...emptyFolders].filter((d) => !fileDirs.has(d)).sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
  assertNoPathCollisions(
    collected.map((f) => f.path),
    'Archive file path'
  );
  return { files: collected, folders };
}

/**
 * Compute real archive counts from the scanned file entries (reading only small metadata files).
 */
async function computeManifestCounts(files) {
  const workDirs = new Set();
  const manuscriptDirs = new Set();
  let annotations = 0;
  let memories = 0;
  let notes = 0;
  let summons = 0;

  for (const file of files) {
    const p = file.path;

    const bookMatch = /^books\/([^/]+)\/meta\.json$/.exec(p);
    if (bookMatch) {
      try {
        const raw = await fs.readFile(file.fullPath, 'utf8');
        const parsed = JSON.parse(raw);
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
      try {
        const raw = await fs.readFile(file.fullPath, 'utf8');
        for (const line of raw.split(/\r?\n/)) {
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
      } catch {
        // Ignore unreadable note file when computing counts.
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

    if (p.startsWith('memory/notes/') && !/(?:^|\/)\./.test(p.slice('memory/notes/'.length)) && /\.(?:md|txt)$/i.test(p)) {
      notes += 1;
      continue;
    }

    if (/^summons\/[^/]+\.json$/i.test(p)) {
      try {
        const raw = await fs.readFile(file.fullPath, 'utf8');
        const parsed = JSON.parse(raw);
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
    notes,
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
 * Package the entire archive into one .zip (streamed atomically to disk when
 * `options.destPath` or `options.destDir` is provided, or as a Buffer in memory).
 * Waits for any running restore and refuses to back up if an interrupted restore
 * marker is present. Never modifies anything inside `archiveDir`.
 */
function assertLocalBackupPath(rawPath, label = 'Backup path') {
  const s = String(rawPath || '').trim();
  if (NETWORK_SHARE.test(s)) {
    throw httpError(400, `${label} must be a local folder, not a network share.`);
  }
}

export async function createArchiveBackup(archiveDir, options = {}) {
  const base = path.resolve(archiveDir);
  const now = normalizeNow(options.now);
  const includeTrash = Boolean(options.includeTrash);
  const includeHistory = options.includeHistory !== false;
  const { maxEntries, maxBytes } = normalizeLimits(options);

  return withArchiveLock(base, async () => {
    const markerPath = safeResolve(base, '.trash', RESTORE_MARKER_FILE);
    if (await pathExists(markerPath)) {
      throw httpError(
        409,
        'Cannot back up while an interrupted restore is pending; run recoverInterruptedRestore first.'
      );
    }

    let forbiddenDestReal = null;
    if (options.destPath) {
      assertLocalBackupPath(options.destPath, 'Backup destination');
      const resolvedDest = path.resolve(options.destPath);
      if (await isSameOrInside(resolvedDest, base)) {
        throw httpError(400, 'Backup destination cannot be inside the archive directory.');
      }
      forbiddenDestReal = await resolveRealIfPossible(resolvedDest);
    } else if (options.destDir) {
      assertLocalBackupPath(options.destDir, 'Backup folder');
      const resolvedDir = path.resolve(options.destDir);
      if (await isSameOrInside(resolvedDir, base)) {
        throw httpError(400, 'Backup folder cannot be inside the archive directory.');
      }
      forbiddenDestReal = await resolveRealIfPossible(resolvedDir);
    }

    let manifest = null;
    let fileCount = 0;
    let totalBytes = 0;
    let writtenPath = null;
    let archiveId = null;
    let buffer = null;
    let zipSize = 0;

    const archiveName = path.basename(base) || null;
    const computer = typeof options.computer === 'string'
      ? (options.computer.trim() || null)
      : (os.hostname().trim() || null);

    // Retry on vanished/renamed files (ENOENT) or transient OS busy/lock errors so a fresh listing
    // captures moved files instead of silently omitting them; in-place atomic updates succeed in one pass.
    const maxAttempts = 5;
    for (let attempt = 1; attempt <= maxAttempts; attempt++) {
      try {
        const { files, folders } = await collectArchiveFileEntries(base, {
          includeTrash,
          includeHistory,
          maxEntries,
          maxBytes,
          forbiddenDestReal,
        });

        writtenPath = null;
        archiveId = null;
        buffer = null;
        zipSize = 0;

        if (options.destPath || options.destDir) {
          if (options.destPath) {
            writtenPath = path.resolve(options.destPath);
            const matchTag = BACKUP_FILENAME_RE.exec(path.basename(writtenPath))?.[1] || null;
            await tidyStaleBackupTemps(path.dirname(writtenPath), {
              archiveId: matchTag,
              staleMs: options.staleTmpMs,
            });
          } else {
            const resolvedDir = path.resolve(options.destDir);
            await ensureBackupFolder(resolvedDir);
            archiveId = await resolveBackupTag(base, options.archiveId);
            await tidyStaleBackupTemps(resolvedDir, {
              archiveId,
              staleMs: options.staleTmpMs,
            });
            const dateStr = formatUtcDate(now);
            const timeStr = formatUtcTimeCompact(now);
            const prefix = archiveId
              ? `alexandria-backup-${archiveId}-${dateStr}`
              : `alexandria-backup-${dateStr}`;

            writtenPath = await pickUniqueBackupPath(resolvedDir, prefix, timeStr, {
              timestamped: Boolean(options.timestamped),
              overwrite: options.overwrite === true,
            });
          }

          const streamed = await streamZipToDisk(writtenPath, files, now, {
            maxBytes,
            includeHistory,
            folders,
            archiveName,
            computer,
          });
          zipSize = streamed.size;
          manifest = streamed.manifest;
          fileCount = streamed.fileCount;
          totalBytes = streamed.totalBytes;
          if (zipSize <= RETURN_BUFFER_THRESHOLD && options.returnBuffer !== false) {
            buffer = await fs.readFile(writtenPath);
          }
        } else {
          const built = await buildZipBufferFromFiles(files, now, {
            maxBytes,
            includeHistory,
            folders,
            archiveName,
            computer,
          });
          buffer = built.buffer;
          zipSize = built.size;
          manifest = built.manifest;
          fileCount = built.fileCount;
          totalBytes = built.totalBytes;
        }
        break;
      } catch (err) {
        const msg = String(err?.message || '');
        const isTransient =
          err?.code === 'ENOENT' ||
          err?.code === 'EBUSY' ||
          err?.code === 'EPERM' ||
          /changed (?:size )?while reading|file changed during backup/i.test(msg);
        // What another program holds for a moment is free again soon. A folder nothing can be written in stays so.
        const why = options.destDir ? whyNotWritten(err, writtenPath) : err;
        if (!isTransient || attempt >= (why === err ? maxAttempts : 2)) {
          throw why;
        }
        await new Promise((resolve) => setTimeout(resolve, attempt * 40));
      }
    }

    return {
      buffer,
      size: zipSize,
      manifest,
      fileCount,
      totalBytes,
      archiveId,
      path: writtenPath,
      filename: writtenPath ? path.basename(writtenPath) : null,
    };
  });
}

function validateManifestSchema(manifest, { maxEntries = MAX_BACKUP_ENTRIES } = {}) {
  if (!manifest || typeof manifest !== 'object' || Array.isArray(manifest)) {
    throw httpError(400, 'Backup manifest must be a JSON object.');
  }
  if (manifest.format !== BACKUP_FORMAT) {
    throw httpError(400, `Unsupported backup format: ${String(manifest.format ?? 'missing')}.`);
  }
  if (manifest.version !== BACKUP_VERSION) {
    if (typeof manifest.version === 'number' && manifest.version > BACKUP_VERSION) {
      const err = httpError(
        400,
        'This backup was made by a newer version of Alexandria. Update Alexandria before restoring it.'
      );
      err.code = 'NEWER_BACKUP_VERSION';
      err.backupVersion = manifest.version;
      throw err;
    }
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

  if (manifest.folders !== undefined) {
    if (!Array.isArray(manifest.folders)) {
      throw httpError(400, 'Backup manifest folders list must be an array.');
    }
    for (const relDir of manifest.folders) {
      assertSafeRelativePosixPath(relDir, 'Manifest folder path', { allowTrailingSlash: false });
    }
  }
}

/**
 * Inspect and thoroughly verify a backup zip (Buffer or file path) using streaming
 * random-access reads so archives > 2 GiB verify cleanly without writing anything to disk.
 */
async function inspectBackupSource(source, { maxEntries, maxBytes }) {
  const zipEntries = await parseZipIndex(source, { maxEntries, maxBytes });

  let manifestEntry = null;
  const archiveEntryMap = new Map();
  const archiveFolders = new Set();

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
      const relDir = entry.name.slice('archive/'.length).replace(/\/+$/, '');
      if (relDir) {
        assertSafeRelativePosixPath(relDir, 'Archived folder path', { allowTrailingSlash: false });
        archiveFolders.add(relDir);
      }
      continue;
    }

    const relPath = entry.name.slice('archive/'.length);
    assertSafeRelativePosixPath(relPath, 'Archived file path', { allowTrailingSlash: false });
    archiveEntryMap.set(relPath, entry);
  }

  if (!manifestEntry) {
    throw httpError(400, 'Backup is missing backup-manifest.json.');
  }

  // Manifest JSON should stay bounded (< 128 MiB even for 100k files).
  const manifestRes = await streamZipEntry(source, manifestEntry, {
    remainingBudget: Math.min(maxBytes, 128 * 1024 * 1024),
    maxBytes,
    collectBuffer: true,
  });

  let manifest;
  try {
    manifest = JSON.parse(manifestRes.buffer.toString('utf8'));
  } catch {
    throw httpError(400, 'Backup manifest is not valid JSON.');
  }

  validateManifestSchema(manifest, { maxEntries });

  if (Array.isArray(manifest.folders)) {
    for (const relDir of manifest.folders) archiveFolders.add(relDir);
  }

  if (archiveEntryMap.size !== manifest.files.length) {
    throw httpError(
      400,
      `Backup file mismatch: archive contains ${archiveEntryMap.size} files, manifest lists ${manifest.files.length}.`
    );
  }

  let actualUncompressedTotal = manifestRes.size;
  let totalFileBytes = 0;
  const verifiedDescriptors = [];

  for (const item of manifest.files) {
    const entry = archiveEntryMap.get(item.path);
    if (!entry) {
      throw httpError(400, `Backup is missing file listed in manifest: ${item.path}`);
    }
    const remainingBudget = maxBytes - actualUncompressedTotal;
    const res = await streamZipEntry(source, entry, {
      remainingBudget,
      maxBytes,
      collectBuffer: false,
    });
    if (res.size !== item.size) {
      throw httpError(
        400,
        `Backup file size mismatch for ${item.path} (expected ${item.size}, got ${res.size}).`
      );
    }
    if (res.sha256 !== item.sha256) {
      throw httpError(400, `Backup file failed SHA-256 verification: ${item.path}`);
    }
    actualUncompressedTotal += res.size;
    totalFileBytes += res.size;
    if (actualUncompressedTotal > maxBytes) {
      throw httpError(400, `Backup exceeds maximum allowed uncompressed size (${maxBytes} bytes).`);
    }
    verifiedDescriptors.push({
      path: item.path,
      size: item.size,
      sha256: item.sha256,
      entry,
    });
  }

  return {
    ok: true,
    manifest,
    fileCount: verifiedDescriptors.length,
    totalBytes: totalFileBytes,
    descriptors: verifiedDescriptors,
    folders: [...archiveFolders].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0)),
  };
}

/**
 * Look into one backup for some of its files, without reading the rest. `wanted(path)` says which paths of the archive.
 * `read` gives the bytes of one, checked as they were packed; `copy` writes them to a file and gives their SHA-256.
 */
export async function openBackup(file, wanted) {
  const maxBytes = Number.MAX_SAFE_INTEGER;
  const source = await openZipSource(file, maxBytes);
  try {
    const prefix = 'archive/';
    const entries = await parseZipIndex(source, { maxEntries: 5_000_000, maxBytes, only: (name) => name.startsWith(prefix) && !name.endsWith('/') && wanted(name.slice(prefix.length)) });
    const files = new Map(entries.map((e) => [e.name.slice(prefix.length), e]));
    const take = (rel, opts) => streamZipEntry(source, files.get(rel), { remainingBudget: files.get(rel).uncompressedSize, maxBytes, ...opts });
    return {
      files: new Map([...files].map(([rel, e]) => [rel, e.uncompressedSize])),
      read: async (rel) => (await take(rel, { collectBuffer: true })).buffer,
      copy: async (rel, to) => (await take(rel, { writeToPath: to })).sha256,
      hash: async (rel) => (await take(rel, {})).sha256,
      close: () => source.close(),
    };
  } catch (err) {
    await source.close();
    throw err;
  }
}

/**
 * Inspect and thoroughly verify a backup zip (Buffer or file path) without writing to disk.
 */
export async function inspectBackup(backupInput, options = {}) {
  const { maxEntries, maxBytes } = normalizeLimits(options);
  const source = await openZipSource(backupInput, maxBytes);
  try {
    const { ok, manifest, fileCount, totalBytes } = await inspectBackupSource(source, {
      maxEntries,
      maxBytes,
    });
    return { ok, manifest, fileCount, totalBytes };
  } finally {
    await source.close();
  }
}

/**
 * Resolve a folder name stored in `.restore-in-progress.json` safely inside `trashRoot`.
 * Supports relative names (`preservedName` / `stagingName`) and falls back gracefully to
 * older absolute fields (`preservedAt` / `stagingDir`) even if the archive folder was moved.
 */
function resolveTrashMemberFromMarker(trashRoot, relativeName, legacyAbsPath, expectedPrefix) {
  if (typeof relativeName === 'string' && relativeName.length > 0) {
    if (relativeName.includes('/') || relativeName.includes('\\') || relativeName === '.' || relativeName === '..') {
      throw httpError(400, `Invalid restore marker folder name: ${relativeName}`);
    }
    return safeResolve(trashRoot, relativeName);
  }
  if (typeof legacyAbsPath === 'string' && legacyAbsPath.length > 0) {
    const abs = path.resolve(legacyAbsPath);
    if (isSameOrInsideSync(abs, trashRoot) && path.dirname(abs).toLowerCase() === path.resolve(trashRoot).toLowerCase()) {
      return safeResolve(trashRoot, path.basename(abs));
    }
    const baseName = path.basename(abs);
    if (baseName && baseName.startsWith(expectedPrefix) && !baseName.includes('..')) {
      return safeResolve(trashRoot, baseName);
    }
    throw httpError(403, 'Restore marker path escapes allowed directory.');
  }
  return null;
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
      await fs.rmdir(currentAbs).catch(() => {});
      return;
    }

    if (st.isFile() && !st.isSymbolicLink()) {
      const expectedSha = stagedShaMap ? stagedShaMap.get(relPosix) : null;
      if (expectedSha) {
        try {
          const { sha256 } = await hashFileStreaming(currentAbs);
          if (sha256 === expectedSha) {
            await fs.unlink(currentAbs);
            return;
          }
        } catch {
          // Fall through to preserving the file rather than risking data loss.
        }
      }
    }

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
  let dest = safeResolve(interruptedDir, topName);
  if (await pathExists(dest)) {
    const parsed = path.parse(topName);
    for (let n = 2; n < 10_000; n++) {
      const candidate = safeResolve(interruptedDir, `${parsed.name}-${n}${parsed.ext}`);
      if (!(await pathExists(candidate))) {
        dest = candidate;
        break;
      }
    }
  }
  await renameWithRetry(src, dest);
  return true;
}

/**
 * Move a staged top-level entry into `base` without ever silently overwriting
 * a file or directory created concurrently during restore.
 * Any pre-existing entry at `dest` is moved into `interruptedDir` first.
 */
async function moveStagedEntryWithoutClobber(src, dest, base, entryName, interruptedDir, linkFn = fs.link) {
  let preservedConcurrent = false;

  if (await pathExists(dest)) {
    if (await moveLiveEntryToInterrupted(base, entryName, interruptedDir)) {
      preservedConcurrent = true;
    }
  }

  const st = await fs.lstat(src);
  if (st.isFile()) {
    // Hardlink never overwrites an existing file (throws EEXIST atomically on POSIX and NTFS).
    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        await linkFn(src, dest);
        await fs.unlink(src);
        return preservedConcurrent;
      } catch (err) {
        if (err && err.code === 'EEXIST') {
          if (await moveLiveEntryToInterrupted(base, entryName, interruptedDir)) {
            preservedConcurrent = true;
          }
          continue;
        }
        if (
          err &&
          (err.code === 'EXDEV' ||
            err.code === 'ENOTSUP' ||
            err.code === 'EPERM' ||
            err.code === 'EINVAL' ||
            err.code === 'ENOSYS' ||
            err.code === 'EACCES' ||
            err.code === 'UNKNOWN')
        ) {
          // Filesystem without hardlink support (e.g. exFAT/FAT32 on Windows): check once more before rename.
          if (await pathExists(dest)) {
            if (await moveLiveEntryToInterrupted(base, entryName, interruptedDir)) {
              preservedConcurrent = true;
            }
          }
          await renameWithRetry(src, dest);
          return preservedConcurrent;
        }
        throw err;
      }
    }
  }

  await renameWithRetry(src, dest);
  return preservedConcurrent;
}

/**
 * Detect and recover from a restore that was interrupted (e.g., process killed mid-restore).
 * Idempotent across retries and resilient to moving/renaming `archiveDir`:
 * - Moves partial live entries to `.trash/interrupted-restore-.../` ONLY when transitioning
 *   out of `phase === 'applying'`, then immediately records `phase: 'recovering'`.
 * - Retrying recovery in `phase === 'recovering'` never moves already-recovered files back out.
 */
async function withClosedArchiveIndexes(base, fn) {
  return withExclusiveArchiveAccess(base, async () => {
    const active = getActiveArchiveIndex(base);
    const hadActive = Boolean(active);
    const wasWatching = Boolean(active?.watching);
    if (active) {
      try {
        if (typeof active.stopWatching === 'function') active.stopWatching();
      } catch {}
      if (active._syncQueue) {
        await active._syncQueue.catch(() => {});
      }
    }
    closeArchiveIndex(base);
    await flushAndCloseNoteIndex(base);
    if (process.platform === 'win32') {
      // Allow Windows IOCP / SQLite WAL handles to finish releasing before directory rename.
      await new Promise((r) => setTimeout(r, 25));
    }
    try {
      return await fn();
    } finally {
      if (hadActive) {
        try {
          const reopened = retainArchiveIndex(base, { watch: wasWatching });
          await reopened.warmStart({ watch: wasWatching });
          attachArchiveEvents(base);
        } catch {
          // Index rebuild will retry lazily on next request if warmStart fails
        }
      }
    }
  });
}

/** `.trash/` may travel to your other computers, and says there who is at work. */
const thisComputer = () => crypto.createHash('sha256').update(os.hostname()).digest('hex').slice(0, 12);

/**
 * When the app starts: a restore that it did not live to end is taken back, or you would find an empty archive. One that
 * another computer has begun, or a process that is still there, is left to them.
 */
export async function recoverOwnRestore(archiveDir) {
  const marker = await readJsonIfExists(safeResolve(archiveDir, '.trash', RESTORE_MARKER_FILE), null).catch(() => null);
  if (marker?.by?.computer !== thisComputer()) return { recovered: false };
  // After the computer was started anew, another program may have the number.
  const before = Date.parse(marker.by.at) < Date.now() - os.uptime() * 1000;
  if (!before && !processIsGone(marker.by.process)) return { recovered: false };
  return recoverInterruptedRestore(archiveDir);
}

export async function recoverInterruptedRestore(archiveDir, options = {}) {
  const base = path.resolve(archiveDir);
  const now = normalizeNow(options.now);

  return withArchiveLock(base, async () => withClosedArchiveIndexes(base, async () => {
    const trashRoot = safeResolve(base, '.trash');
    const markerPath = safeResolve(trashRoot, RESTORE_MARKER_FILE);
    const marker = await readJsonIfExists(markerPath, null);
    if (!marker || typeof marker !== 'object') {
      return { recovered: false, reason: 'none' };
    }

    const preservedAt = resolveTrashMemberFromMarker(
      trashRoot,
      marker.preservedName,
      marker.preservedAt,
      'pre-restore-'
    );
    const stagingDir = resolveTrashMemberFromMarker(
      trashRoot,
      marker.stagingName,
      marker.stagingDir,
      '.staging-restore-'
    );

    const stamp = formatTrashStamp(now);
    const rand = crypto.randomBytes(4).toString('hex');
    const interruptedDir = safeResolve(trashRoot, `interrupted-restore-${stamp}-${rand}`);
    let movedInterrupted = false;
    const restoredEntries = [];

    if (marker.phase === 'done') {
      if (stagingDir) await fs.rm(stagingDir, { recursive: true, force: true }).catch(() => {});
      await fs.unlink(markerPath).catch(() => {});
      return { recovered: false, reason: 'done' };
    }

    // Only sweep live partial entries when transitioning from `applying` -> `recovering`.
    // Never sweep live entries on a retry when already in `recovering`, `preserving`, or `rollback-incomplete`.
    if (marker.phase === 'applying') {
      const liveTop = await fs.readdir(base, { withFileTypes: true });
      for (const entry of liveTop) {
        if (entry.name === '.trash' || entry.name === BACKUP_SETTINGS_FILE) continue;
        if (await moveLiveEntryToInterrupted(base, entry.name, interruptedDir)) {
          movedInterrupted = true;
        }
      }
    }

    if (marker.phase !== 'recovering') {
      await atomicWriteJson(markerPath, {
        version: 1,
        startedAt: marker.startedAt || now.toISOString(),
        phase: 'recovering',
        preservedName: preservedAt ? path.basename(preservedAt) : null,
        stagingName: stagingDir ? path.basename(stagingDir) : null,
        by: { computer: thisComputer(), process: process.pid, at: new Date().toISOString() },
      });
    }

    if (preservedAt && (await pathExists(preservedAt))) {
      const preservedTop = await fs.readdir(preservedAt, { withFileTypes: true });
      let allRestored = true;

      for (const entry of preservedTop) {
        if (entry.name === BACKUP_SETTINGS_FILE) {
          continue;
        }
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
  }));
}

/**
 * Restore an archive from a verified backup zip (Buffer or file path, including > 2 GiB).
 * Validates before touching `archiveDir`, writes a relative crash-recovery marker, preserves
 * all current archive contents (leaving local `backup-settings.json` untouched), stages and
 * verifies extracted files by streaming, never overwrites files saved during restore, and
 * rolls back safely on failure without ever deleting preserved or concurrently written files.
 */
/**
 * Check whether `dirPath` does not exist yet or is a completely empty directory.
 */
export async function isDirEmptyOrMissing(dirPath) {
  const base = path.resolve(String(dirPath || ''));
  try {
    const entries = await fs.readdir(base);
    return { empty: entries.length === 0, exists: true, entryCount: entries.length };
  } catch (err) {
    if (err && err.code === 'ENOENT') return { empty: true, exists: false, entryCount: 0 };
    if (err && err.code === 'ENOTDIR') return { empty: false, exists: true, isFile: true, entryCount: 1 };
    throw err;
  }
}

function sanitizeFolderLeaf(name, fallback = 'Alexandria') {
  const clean = String(name || '')
    .replace(/[<>:"/\\|?*\x00-\x1f]/g, ' ')
    .replace(/\s+/g, ' ')
    .replace(/^[.\s]+|[.\s]+$/g, '')
    .slice(0, 60)
    .trim();
  if (!clean || clean === '.' || clean === '..') return fallback;
  return clean;
}

async function looksLikeArchiveDir(dirPath) {
  try {
    const entries = await fs.readdir(dirPath);
    const set = new Set(entries.map((n) => n.toLowerCase()));
    return (
      set.has('books') ||
      set.has('memory') ||
      set.has('manuscripts') ||
      set.has('state.json') ||
      set.has('backup-settings.json')
    );
  } catch {
    return false;
  }
}

/**
 * Offer a free (missing or empty) folder path beside or inside `targetDir` so a restore from
 * the welcome window can continue with one press without touching anything in `targetDir`.
 */
export async function suggestFreeRestoreDir(targetDir, preferredName = '') {
  const base = path.resolve(String(targetDir || ''));
  const parent = path.dirname(base);
  const baseLeaf = sanitizeFolderLeaf(path.basename(base), 'Alexandria');
  const preferred = preferredName ? sanitizeFolderLeaf(preferredName, '') : '';
  const state = await isDirEmptyOrMissing(base).catch(() => ({ empty: false, exists: true }));
  if (state.empty) return base;

  const isArchive = !state.isFile && (await looksLikeArchiveDir(base));
  const candidates = [];
  if (!isArchive && !state.isFile) {
    // Ordinary non-empty folder (e.g. Documents): offer a fresh subfolder inside it first.
    const leaf = preferred || 'Alexandria';
    candidates.push(path.join(base, leaf));
    for (let i = 2; i <= 50; i++) candidates.push(path.join(base, `${leaf} ${i}`));
  }
  // Existing library (or fallback): offer a free sibling folder beside it.
  if (parent && parent !== base) {
    if (preferred && preferred.toLowerCase() !== baseLeaf.toLowerCase()) {
      candidates.push(path.join(parent, preferred));
    }
    const sibLeaf = preferred || baseLeaf;
    candidates.push(path.join(parent, `${sibLeaf} (restored)`));
    for (let i = 2; i <= 50; i++) candidates.push(path.join(parent, `${sibLeaf} ${i}`));
  }

  for (const cand of candidates) {
    const cState = await isDirEmptyOrMissing(cand).catch(() => null);
    if (cState && cState.empty) return cand;
  }
  return path.join(parent && parent !== base ? parent : base, `${preferred || 'Alexandria'}-${Date.now()}`);
}

async function assertEmptyRestoreTarget(base, preferredName = '') {
  const state = await isDirEmptyOrMissing(base);
  if (state.empty) return;
  const err = httpError(409, 'This folder already has files. Choose an empty or new folder to restore into.');
  err.code = 'RESTORE_TARGET_NOT_EMPTY';
  err.suggestedPath = await suggestFreeRestoreDir(base, preferredName);
  throw err;
}

/**
 * Restore an Alexandria archive from a backup zip (file path or Buffer).
 * Validates the entire backup first, preserves all current archive contents (leaving local
 * `backup-settings.json` untouched), stages and verifies extracted files by streaming, never
 * overwrites files saved during restore, and rolls back safely on failure without ever deleting
 * preserved or concurrently written files.
 * Pass `{ requireEmpty: true }` to refuse restoring into any non-empty folder without moving
 * or creating a single file in it.
 */
export async function restoreArchiveBackup(archiveDir, backupInput, options = {}) {
  const { maxEntries, maxBytes } = normalizeLimits(options);
  const base = path.resolve(archiveDir);
  const now = normalizeNow(options.now);
  const requireEmpty = Boolean(options && options.requireEmpty);
  const preferredName = typeof options?.preferredName === 'string' ? options.preferredName : '';

  if (requireEmpty) {
    await assertEmptyRestoreTarget(base, preferredName);
  }

  // 1. Validate thoroughly BEFORE touching archiveDir at all.
  const source = await openZipSource(backupInput, maxBytes);
  try {
    const inspected = await inspectBackupSource(source, { maxEntries, maxBytes });
    const restorePreferred = preferredName || inspected.manifest?.archiveName || '';

    const done = await withArchiveLock(base, async () => withClosedArchiveIndexes(base, async () => {
      if (requireEmpty) {
        await assertEmptyRestoreTarget(base, restorePreferred);
      }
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
      const stagingName = `.staging-restore-${stamp}-${rand}`;
      const preservedName = `pre-restore-${stamp}-${rand}`;
      const stagingDir = safeResolve(trashRoot, stagingName);
      const preservedAt = safeResolve(trashRoot, preservedName);
      // The restore clears .alexandria/, so what a cut-short replace left there is put back first.
      await recoverInterruptedReplaces(base);
      const interruptedDir = safeResolve(trashRoot, `interrupted-restore-${stamp}-${rand}`);
      const stagedShaMap = new Map();

      // 2. Stream all backup files into stagingDir and verify every written file on disk.
      try {
        await ensureDir(stagingDir);
        let remainingBudget = maxBytes;
        for (const desc of inspected.descriptors) {
          // Never restore a backup's copy of local backup-settings.json or rebuildable .alexandria/ caches.
          if (
            desc.path === BACKUP_SETTINGS_FILE ||
            desc.path === CACHE_DIR_NAME ||
            desc.path.startsWith(`${CACHE_DIR_NAME}/`)
          ) {
            continue;
          }
          const stagedPath = safeResolve(stagingDir, ...desc.path.split('/'));
          // This disk may take two names for one that were apart where the backup was made: then one would be lost.
          if (await pathExists(stagedPath)) throw httpError(400, `This disk cannot keep two files whose names differ only in their capitals: ${desc.path}. Nothing was changed.`);
          const streamed = await streamZipEntry(source, desc.entry, {
            remainingBudget,
            maxBytes,
            writeToPath: stagedPath,
          });
          remainingBudget -= streamed.size;
          const verifiedDisk = await hashFileStreaming(stagedPath);
          if (verifiedDisk.size !== desc.size || verifiedDisk.sha256 !== desc.sha256) {
            throw httpError(500, `Staged file failed verification: ${desc.path}`);
          }
          stagedShaMap.set(desc.path, desc.sha256);
        }
        for (const relDir of inspected.folders || []) {
          if (
            relDir === CACHE_DIR_NAME ||
            relDir.startsWith(`${CACHE_DIR_NAME}/`) ||
            relDir === '.trash' ||
            relDir.startsWith('.trash/')
          ) {
            continue;
          }
          const stagedDir = safeResolve(stagingDir, ...relDir.split('/'));
          if (!(await pathExists(stagedDir))) {
            await ensureDir(stagedDir);
          }
        }
      } catch (err) {
        try { await fs.rm(stagingDir, { recursive: true, force: true }); } catch {}
        throw err;
      }

      // Write relative crash-recovery marker before moving any live files out of archiveDir.
      const markerBase = {
        version: 1,
        startedAt: now.toISOString(),
        preservedName,
        stagingName,
        by: { computer: thisComputer(), process: process.pid, at: new Date().toISOString() },
      };
      await atomicWriteJson(markerPath, { ...markerBase, phase: 'preserving' });

      // 3. Preserve all current archive contents (excluding .trash/, local backup-settings.json, and rebuildable .alexandria/ caches).
      await ensureDir(preservedAt);
      const movedToPreserved = [];

      // Remove rebuildable .alexandria/ caches cleanly (they are excluded from backups and rebuilt on reopen).
      const cacheDir = safeResolve(base, CACHE_DIR_NAME);
      if (await pathExists(cacheDir)) {
        try {
          await fs.rm(cacheDir, { recursive: true, force: true, maxRetries: 12, retryDelay: 50 });
        } catch {
          // On Windows, a transient directory-watcher handle can briefly hold the empty folder;
          // remove every cache file inside so the SQLite indexes still rebuild cleanly from scratch.
          try {
            const cacheEntries = await fs.readdir(cacheDir, { withFileTypes: true });
            for (const ce of cacheEntries) {
              await fs.rm(safeResolve(cacheDir, ce.name), {
                recursive: true,
                force: true,
                maxRetries: 8,
                retryDelay: 40,
              }).catch(() => {});
            }
          } catch {}
        }
      }

      try {
        const existingTop = await fs.readdir(base, { withFileTypes: true });
        for (const entry of existingTop) {
          if (
            entry.name === '.trash' ||
            entry.name === BACKUP_SETTINGS_FILE ||
            entry.name === CACHE_DIR_NAME
          ) {
            continue;
          }
          const src = safeResolve(base, entry.name);
          const dest = safeResolve(preservedAt, entry.name);
          await renameWithRetry(src, dest);
          movedToPreserved.push(entry.name);
        }
      } catch (err) {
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
          await fs.rmdir(preservedAt).catch(() => {});
          await fs.unlink(markerPath).catch(() => {});
          throw err;
        }
        await atomicWriteJson(markerPath, {
          ...markerBase,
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
        ...markerBase,
        phase: 'applying',
      });

      // 4. Move staged contents into archiveDir without clobbering concurrent writes, then ensure layout.
      await bringingBack(base).catch(() => {});
      const movedIntoArchive = new Set();
      let preservedConcurrent = false;
      try {
        const stagedTop = await fs.readdir(stagingDir, { withFileTypes: true });
        for (const entry of stagedTop) {
          if (entry.name === BACKUP_SETTINGS_FILE || entry.name === CACHE_DIR_NAME) continue;
          if (entry.name === '.trash') {
            const stagedTrash = safeResolve(stagingDir, '.trash');
            const innerEntries = await fs.readdir(stagedTrash, { withFileTypes: true });
            for (const inner of innerEntries) {
              if (
                inner.name === preservedName ||
                inner.name === RESTORE_MARKER_FILE ||
                inner.name.startsWith('.staging-restore-') ||
                inner.name.startsWith('interrupted-restore-')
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
          const linkFn = typeof options._linkFn === 'function' ? options._linkFn : fs.link;
          const hadConflict = await moveStagedEntryWithoutClobber(
            src,
            dest,
            base,
            entry.name,
            interruptedDir,
            linkFn
          );
          if (hadConflict) preservedConcurrent = true;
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
        let allRestored = true;

        try {
          const currentTop = await fs.readdir(base, { withFileTypes: true });
          for (const entry of currentTop) {
            if (
              entry.name === '.trash' ||
              entry.name === BACKUP_SETTINGS_FILE ||
              entry.name === CACHE_DIR_NAME
            ) {
              continue;
            }
            if (movedIntoArchive.has(entry.name)) {
              const kept = await cleanStagedOrPreserveLiveEntry(
                base,
                entry.name,
                stagedShaMap,
                interruptedDir
              );
              if (kept) preservedConcurrent = true;
            } else {
              if (await moveLiveEntryToInterrupted(base, entry.name, interruptedDir)) {
                preservedConcurrent = true;
              }
            }
          }

          // Transition marker to `recovering` BEFORE moving original entries back so an
          // interrupted rollback never sweeps already-restored entries into interrupted-restore-*/.
          await atomicWriteJson(markerPath, {
            ...markerBase,
            phase: 'recovering',
          }).catch(() => {});

          for (const name of movedToPreserved) {
            try {
              if (typeof options._onRollbackEntry === 'function') {
                await options._onRollbackEntry(name, { base, preservedAt, markerPath });
              }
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
          ...markerBase,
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

      await rememberMoved([...stagedShaMap.keys()].map((rel) => safeResolve(base, ...rel.split('/')))).catch(() => {});

      // The backup is in its place: a marker that cannot be removed below must not take it back at the next start.
      await atomicWriteJson(markerPath, { ...markerBase, phase: 'done' }).catch(() => {});

      // 5. Remove temporary staging directory and crash marker; preservedAt stays intact under .trash/.
      try { await fs.rm(stagingDir, { recursive: true, force: true }); } catch {}
      await fs.unlink(markerPath).catch(() => {});

      const result = {
        ok: true,
        restoredFiles: stagedShaMap.size,
        preservedAt,
        manifest: inspected.manifest,
      };
      if (preservedConcurrent) {
        result.interruptedFilesAt = interruptedDir;
      }
      return result;
    }));
    await import('../check/index.mjs').then(({ keepWritten }) => keepWritten(base, { anew: true })).catch(() => {});
    return done;
  } finally {
    await source.close();
  }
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
    folder: typeof obj.folder === 'string' && path.isAbsolute(obj.folder) && !NETWORK_SHARE.test(obj.folder) ? obj.folder : null,
    includeHistory: obj.includeHistory !== false,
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

    if (Object.prototype.hasOwnProperty.call(settings, 'includeHistory')) {
      if (typeof settings.includeHistory !== 'boolean') {
        throw httpError(400, 'includeHistory must be a boolean.');
      }
      next.includeHistory = settings.includeHistory;
    }

    if (Object.prototype.hasOwnProperty.call(settings, 'folder')) {
      if (settings.folder === null || settings.folder === '') {
        next.folder = null;
      } else if (typeof settings.folder === 'string') {
        const trimmed = settings.folder.trim();
        if (!trimmed || trimmed.includes('\0')) {
          throw httpError(400, 'Backup folder path is invalid.');
        }
        assertLocalBackupPath(trimmed, 'Backup folder');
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

function labelFromArchiveTag(archiveId) {
  if (!archiveId || typeof archiveId !== 'string') return '';
  let base = archiveId.replace(/-[0-9a-f]{6}$/i, '');
  base = base.replace(/-[0-9a-f]{6}$/i, '');
  if (!base || /^[0-9a-f]{6}$/i.test(base)) return '';
  const spaced = base.replace(/-/g, ' ').trim();
  return spaced ? spaced[0].toUpperCase() + spaced.slice(1) : '';
}

const PEEK_META_CACHE = new Map();
const MAX_PEEK_CACHE_ENTRIES = 512;
const DEFAULT_MAX_PEEK_BACKUPS = 20;
const WIN_ONLINE_ATTR_CACHE = new Map(); // absFolderLower -> { key, onlineSet }
const WIN_OFFLINE_MASK = 0x00001000 | 0x00040000 | 0x00400000; // OFFLINE | RECALL_ON_OPEN | RECALL_ON_DATA_ACCESS

function isLikelyCloudFolder(absFolder) {
  const norm = String(absFolder || '').toLowerCase();
  for (const envKey of ['OneDrive', 'OneDriveConsumer', 'OneDriveCommercial']) {
    const root = process.env[envKey];
    if (root && norm.startsWith(path.resolve(root).toLowerCase())) return true;
  }
  return /(?:^|[\\/])(onedrive[^\\/]*|icloud\s*drive|iclouddrive|dropbox|google\s*drive|box\s*sync|nextcloud|pcloud)(?:[\\/]|$)/i.test(norm);
}

async function detectWindowsOnlineOnlyNames(absFolder, names) {
  if (process.platform !== 'win32' || !names.length || !isLikelyCloudFolder(absFolder)) {
    return new Set();
  }
  const folderKey = absFolder.toLowerCase();
  let folderMtime = 0;
  try {
    folderMtime = (await fs.stat(absFolder)).mtimeMs;
  } catch {
    return new Set();
  }
  const cacheKey = `${folderMtime}|${names.length}`;
  const cached = WIN_ONLINE_ATTR_CACHE.get(folderKey);
  if (cached && cached.key === cacheKey) return cached.onlineSet;

  try {
    // Check Win32 FileAttributes for all backup zips in one non-hydrating call.
    const script =
      'param($d) $m = ' + String(WIN_OFFLINE_MASK) + '; ' +
      'Get-ChildItem -LiteralPath $d -File -Filter "alexandria-backup-*.zip" -ErrorAction SilentlyContinue | ' +
      'ForEach-Object { if (([int]$_.Attributes -band $m) -ne 0) { $_.Name } }';
    const { stdout } = await execFileAsync(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-Command', script, absFolder],
      { timeout: 2500, windowsHide: true, maxBuffer: 1024 * 1024 }
    );
    const onlineSet = new Set(
      String(stdout || '')
        .split(/\r?\n/)
        .map((s) => s.trim().toLowerCase())
        .filter(Boolean)
    );
    WIN_ONLINE_ATTR_CACHE.set(folderKey, { key: cacheKey, onlineSet });
    return onlineSet;
  } catch {
    return new Set();
  }
}

function createdAtFromFilename(date, time) {
  if (!date) return null;
  const hh = time && time.length === 6 ? time.slice(0, 2) : '00';
  const mm = time && time.length === 6 ? time.slice(2, 4) : '00';
  const ss = time && time.length === 6 ? time.slice(4, 6) : '00';
  const d = new Date(`${date}T${hh}:${mm}:${ss}`);
  return Number.isNaN(d.getTime()) ? null : d.toISOString();
}

/**
 * Fast metadata read of a backup zip's `backup-manifest.json` without hashing every file.
 * Returns `{ whole: true, archiveName, computer, createdAt, counts, needsNewerApp, backupVersion }`
 * for a whole Alexandria backup zip (including backups made by a newer Alexandria version), or
 * `{ whole: false }` for truncated, corrupt, or non-Alexandria zips.
 */
async function peekBackupMeta(zipPath, stat = null) {
  if (stat && stat.size < 22) return { whole: false };
  const cacheKey = stat ? `${zipPath}|${stat.size}|${stat.mtimeMs}` : null;
  if (cacheKey && PEEK_META_CACHE.has(cacheKey)) {
    return PEEK_META_CACHE.get(cacheKey);
  }
  const cachePut = (val) => {
    if (cacheKey) {
      if (PEEK_META_CACHE.size >= MAX_PEEK_CACHE_ENTRIES) {
        const firstKey = PEEK_META_CACHE.keys().next().value;
        if (firstKey !== undefined) PEEK_META_CACHE.delete(firstKey);
      }
      PEEK_META_CACHE.set(cacheKey, val);
    }
    return val;
  };

  let source = null;
  try {
    source = await openZipSource(zipPath, MAX_BACKUP_UNCOMPRESSED_BYTES);
    const entries = await parseZipIndex(source, {
      maxEntries: MAX_BACKUP_ENTRIES,
      maxBytes: MAX_BACKUP_UNCOMPRESSED_BYTES,
      only: (name) => name === 'backup-manifest.json',
    });
    const manifestEntry = entries.find((e) => e.name === 'backup-manifest.json' && !e.isDirectory);
    if (!manifestEntry) return cachePut({ whole: false });
    const res = await streamZipEntry(source, manifestEntry, {
      remainingBudget: Math.min(MAX_BACKUP_UNCOMPRESSED_BYTES, 128 * 1024 * 1024),
      maxBytes: MAX_BACKUP_UNCOMPRESSED_BYTES,
      collectBuffer: true,
    });
    const manifest = JSON.parse(res.buffer.toString('utf8'));
    if (!manifest || manifest.format !== BACKUP_FORMAT || !Array.isArray(manifest.files)) {
      return cachePut({ whole: false });
    }
    const archiveName = typeof manifest.archiveName === 'string' && manifest.archiveName.trim() ? manifest.archiveName.trim() : null;
    const computer = typeof manifest.computer === 'string' && manifest.computer.trim() ? manifest.computer.trim() : null;
    const createdAt = typeof manifest.createdAt === 'string' && !Number.isNaN(Date.parse(manifest.createdAt)) ? manifest.createdAt : null;
    if (typeof manifest.version === 'number' && manifest.version > BACKUP_VERSION) {
      return cachePut({
        whole: true,
        needsNewerApp: true,
        backupVersion: manifest.version,
        archiveName,
        computer,
        createdAt,
        counts: manifest.counts || null,
      });
    }
    if (manifest.version !== BACKUP_VERSION) {
      return cachePut({ whole: false });
    }
    return cachePut({
      whole: true,
      needsNewerApp: false,
      backupVersion: manifest.version,
      archiveName,
      computer,
      createdAt,
      counts: manifest.counts || null,
    });
  } catch {
    return cachePut({ whole: false });
  } finally {
    if (source) await source.close().catch(() => {});
  }
}

/**
 * List Alexandria backup files in `folder`, newest first.
 * Optionally filter to a single `options.archiveId`, or pass `includeOthers: true` to list
 * every whole backup in the folder (this library's own first, then others) with library name
 * and computer when known.
 * Sorts by filename, size, and time first and reads manifests only of the shown entries,
 * skipping online-only cloud placeholder files so listing never triggers bulk downloads.
 */
export async function listBackups(folder, options = {}) {
  if (typeof folder !== 'string' || !folder.trim()) {
    throw httpError(400, 'Backup folder must be a non-empty path.');
  }
  const includeOthers = Boolean(options && options.includeOthers);
  const maxPeek =
    Number.isInteger(options?.maxPeek) && options.maxPeek >= 0
      ? options.maxPeek
      : DEFAULT_MAX_PEEK_BACKUPS;
  const isOnlineOnlyHook = typeof options?.isOnlineOnly === 'function' ? options.isOnlineOnly : null;
  let ownArchiveId =
    options && typeof options.archiveId === 'string' && options.archiveId
      ? options.archiveId
      : null;
  if (!ownArchiveId && options && typeof options.archiveDir === 'string' && options.archiveDir.trim()) {
    ownArchiveId = await resolveBackupTag(path.resolve(options.archiveDir));
  }
  const filterArchiveId = includeOthers ? null : ownArchiveId;

  const absFolder = path.resolve(folder);
  let dirEntries;
  try {
    dirEntries = await fs.readdir(absFolder, { withFileTypes: true });
  } catch (err) {
    if (err && (err.code === 'ENOENT' || err.code === 'ENOTDIR')) return [];
    throw err;
  }

  // First pass: collect and sort by filename, own tag, date, time, and stat without opening any zip.
  const candidates = [];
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

    const own = Boolean(ownArchiveId && archiveId === ownArchiveId);
    candidates.push({
      filename: entry.name,
      path: fullPath,
      date,
      archiveId,
      size: stat.size,
      mtime: stat.mtime.toISOString(),
      own,
      stat,
      _time: time,
      _seq: seq,
      _mtimeMs: stat.mtimeMs,
    });
  }

  candidates.sort((a, b) => {
    if (includeOthers && Boolean(a.own) !== Boolean(b.own)) return a.own ? -1 : 1;
    if (a.date !== b.date) return a.date > b.date ? -1 : 1;
    if (a._time !== b._time) return a._time > b._time ? -1 : 1;
    if (a._seq !== b._seq) return b._seq - a._seq;
    if (a._mtimeMs !== b._mtimeMs) return b._mtimeMs - a._mtimeMs;
    return a.filename > b.filename ? -1 : a.filename < b.filename ? 1 : 0;
  });

  const winOnlineNames = includeOthers
    ? await detectWindowsOnlineOnlyNames(absFolder, candidates.map((c) => c.filename))
    : new Set();

  const items = [];
  let peekedCount = 0;
  for (const cand of candidates) {
    if (!includeOthers) {
      items.push({
        filename: cand.filename,
        path: cand.path,
        date: cand.date,
        archiveId: cand.archiveId,
        size: cand.size,
        mtime: cand.mtime,
        _rank: 0,
        _time: cand._time,
        _seq: cand._seq,
        _mtimeMs: cand._mtimeMs,
      });
      continue;
    }

    const onlineOnly =
      Boolean(detectCloudPlaceholder(cand.filename, cand.stat)) ||
      winOnlineNames.has(cand.filename.toLowerCase()) ||
      Boolean(isOnlineOnlyHook && (await isOnlineOnlyHook(cand.path, cand.stat, cand.filename)));

    let meta = null;
    if (!onlineOnly && peekedCount < maxPeek) {
      peekedCount += 1;
      meta = await peekBackupMeta(cand.path, cand.stat);
      if (!meta.whole && !cand.own) continue;
    }

    const whole = onlineOnly || !meta ? true : Boolean(meta.whole);
    const needsNewerApp = Boolean(meta && meta.needsNewerApp);
    // Rank: 0 own valid, 1 other valid, 2 newer-version (own), 3 newer-version (other), 4 cut-off own.
    const rank = !whole
      ? 4
      : needsNewerApp
        ? (cand.own ? 2 : 3)
        : (cand.own ? 0 : 1);

    items.push({
      filename: cand.filename,
      path: cand.path,
      date: cand.date,
      archiveId: cand.archiveId,
      size: cand.size,
      mtime: cand.mtime,
      own: cand.own,
      whole,
      ...(needsNewerApp ? { needsNewerApp: true, backupVersion: meta.backupVersion } : {}),
      ...(onlineOnly ? { onlineOnly: true } : {}),
      library: meta?.archiveName || labelFromArchiveTag(cand.archiveId) || 'Library',
      computer: meta?.computer || null,
      createdAt: meta?.createdAt || createdAtFromFilename(cand.date, cand._time) || cand.mtime,
      _rank: rank,
      _time: cand._time,
      _seq: cand._seq,
      _mtimeMs: cand._mtimeMs,
    });
  }

  items.sort((a, b) => {
    if (a._rank !== b._rank) return a._rank - b._rank;
    if (a.date !== b.date) return a.date > b.date ? -1 : 1;
    if (a._time !== b._time) return a._time > b._time ? -1 : 1;
    if (a._seq !== b._seq) return b._seq - a._seq;
    if (a._mtimeMs !== b._mtimeMs) return b._mtimeMs - a._mtimeMs;
    return a.filename > b.filename ? -1 : a.filename < b.filename ? 1 : 0;
  });

  return items.map(({ _rank, _time, _seq, _mtimeMs, ...rest }) => rest);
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
  { keepDaily = 7, keepWeekly = 4, keepMonthly = 12, now = new Date(), archiveId = undefined, archiveDir = undefined } = {}
) {
  validateRetentionInt(keepDaily, 'keepDaily');
  validateRetentionInt(keepWeekly, 'keepWeekly');
  validateRetentionInt(keepMonthly, 'keepMonthly');
  const nowDate = normalizeNow(now);
  const nowDateStr = formatUtcDate(nowDate);

  const effectiveArchiveId =
    typeof archiveId === 'string' && archiveId
      ? archiveId
      : (typeof archiveDir === 'string' && archiveDir.trim() ? await resolveBackupTag(path.resolve(archiveDir)) : null);

  const backups = await listBackups(folder, effectiveArchiveId ? { archiveId: effectiveArchiveId } : {});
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
 * Run an automatic daily backup if enabled, a folder is configured, no interrupted
 * restore is pending, and no backup exists yet for this archive on today's date (UTC YYYY-MM-DD).
 * Thins old backups for this archive only and updates `backup-settings.json`.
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

  const markerPath = safeResolve(base, '.trash', RESTORE_MARKER_FILE);
  if (await pathExists(markerPath)) {
    return { ran: false, reason: 'restore-in-progress', settings };
  }

  if (await isArchiveEmpty(base)) {
    return { ran: false, reason: 'empty', settings };
  }

  const archiveId = await resolveBackupTag(base);
  await ensureBackupFolder(settings.folder, { make: !settings.lastBackupAt });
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

  let created;
  try {
    created = await createArchiveBackup(base, {
      destDir: settings.folder,
      archiveId,
      includeHistory: settings.includeHistory !== false,
      now: nowDate,
    });
  } catch (err) {
    if (err && err.statusCode === 409 && /interrupted restore/i.test(err.message)) {
      return { ran: false, reason: 'restore-in-progress', settings };
    }
    throw err;
  }

  const thinned = await thinBackups(settings.folder, {
    keepDaily: settings.keepDaily,
    keepWeekly: settings.keepWeekly,
    keepMonthly: settings.keepMonthly,
    now: nowDate,
    archiveId,
  });

  const updatedSettings = await updateBackupSettings(base, {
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
      size: created.size,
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
  let failed = null;
  let last = Promise.resolve();

  /** Makes the backup of the day if it is due, one at a time, and remembers why there is none. */
  const make = async () => {
    const { folder } = await getBackupSettings(archiveDir);
    try {
      const result = await runScheduledBackupIfDue(archiveDir);
      failed = null;
      if (result.ran && typeof onBackup === 'function') {
        onBackup(result);
      }
      return result;
    } catch (err) {
      failed = { at: new Date().toISOString(), error: err.message, folder, away: !!err.away };
      throw err;
    }
  };
  const run = () => (last = last.catch(() => {}).then(make));

  const tick = async () => {
    if (stopped || running) return;
    running = true;
    try {
      await run();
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
    run,
    /** The last daily backup that was due and could not be made, or null: { at, error, folder, away }. */
    get failed() {
      return failed;
    },
    stop() {
      stopped = true;
      clearInterval(timer);
    },
  };
}
