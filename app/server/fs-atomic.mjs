import { lstatSync, readFileSync, renameSync } from 'node:fs';
import { wordsAt } from '../ui/studio/count.js';
import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import { UNFINISHED_AGE_MS, UNFINISHED_RE, isSyncedFolder, checkSave, saveStamp, weighUnfinished } from './check/files.mjs';
import { wrote, wroteAs, wroteNot } from './writers.mjs';

const DEFAULT_MAX_RENAME_ATTEMPTS = 8;
const DEFAULT_RETRY_BASE_MS = 15;
export const DEFAULT_LOCK_WAIT_MS = 5000;
const LOCK_RETRY_STEPS_MS = [25, 50, 75, 100, 150, 200, 250];
const TRANSIENT_LOCK_CODES = new Set(['EBUSY', 'EPERM', 'EACCES', 'UNKNOWN']);
const IMMEDIATE_FAIL_CODES = new Set(['ENOSPC', 'EDQUOT', 'EROFS']);

function retryDelayMs(attempt, explicitBaseMs) {
  if (explicitBaseMs !== null) return explicitBaseMs * (attempt + 1);
  return LOCK_RETRY_STEPS_MS[Math.min(attempt, LOCK_RETRY_STEPS_MS.length - 1)];
}

function shouldRetryLock(attempt, startedAt, explicitMaxAttempts, maxWaitMs) {
  if (explicitMaxAttempts !== null) return attempt + 1 < explicitMaxAttempts;
  return Date.now() - startedAt < maxWaitMs;
}
const IGNORABLE_DIR_SYNC_CODES = new Set([
  'EINVAL',
  'EISDIR',
  'EPERM',
  'EBADF',
  'EACCES',
  'ENOTSUP',
  'ENOENT',
]);

async function defaultWriteAll(fh, buf) {
  let offset = 0;
  while (offset < buf.length) {
    const { bytesWritten } = await fh.write(buf, offset, buf.length - offset, null);
    if (bytesWritten <= 0) {
      throw new Error('Short write to temporary file.');
    }
    offset += bytesWritten;
  }
}

async function defaultSyncDir(dirPath) {
  if (process.platform === 'win32') return;
  let dh = null;
  try {
    dh = await fs.open(dirPath, 'r');
    await dh.sync();
  } catch (err) {
    if (err && IGNORABLE_DIR_SYNC_CODES.has(err.code)) return;
    throw err;
  } finally {
    if (dh) {
      try { await dh.close(); } catch {}
    }
  }
}

const DEFAULT_FS_OPS = Object.freeze({
  mkdir: (dirPath, options) => fs.mkdir(dirPath, options),
  open: (filePath, flags, mode) => fs.open(filePath, flags, mode),
  writeAll: defaultWriteAll,
  sync: (fh) => fh.sync(),
  close: (fh) => fh.close(),
  rename: (src, dst) => fs.rename(src, dst),
  unlink: (filePath) => fs.unlink(filePath),
  syncDir: defaultSyncDir,
  sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
});

let activeFsHooks = null;

/**
 * Test-only hook to inject filesystem faults deterministically without patching global fs.
 */
export function setAtomicFsHooks(hooks) {
  if (!hooks || typeof hooks !== 'object') {
    activeFsHooks = null;
    return;
  }
  activeFsHooks = { ...hooks };
}

/**
 * Reset any installed test filesystem hooks.
 */
export function resetAtomicFsHooks() {
  activeFsHooks = null;
}

function resolveFsOps(opts) {
  const perCall = opts && typeof opts === 'object' && opts.fsOps && typeof opts.fsOps === 'object'
    ? opts.fsOps
    : null;
  if (!activeFsHooks && !perCall) return DEFAULT_FS_OPS;
  return {
    ...DEFAULT_FS_OPS,
    ...(activeFsHooks || {}),
    ...(perCall || {}),
  };
}

const ATOMIC_TMP_NAME_RE = /^\.(.+)\.\d+\.[0-9a-f]{6,}\.tmp$/i;

function displayNameForWriteError(err, targetPath) {
  const pick = (p) => (typeof p === 'string' && p.trim() ? path.basename(p.trim()) : '');
  const unwrap = (b) => {
    const m = ATOMIC_TMP_NAME_RE.exec(b);
    return m ? m[1] : b;
  };
  const explicit = pick(targetPath);
  if (explicit) return unwrap(explicit);
  const rawPath = pick(err?.path);
  const rawDest = pick(err?.dest);
  if (rawPath && ATOMIC_TMP_NAME_RE.test(rawPath)) {
    return rawDest ? unwrap(rawDest) : unwrap(rawPath);
  }
  return rawPath || (rawDest ? unwrap(rawDest) : '');
}

/** The error in words for you: the disk is full, a file is locked. Any other one stays as it is. */
export function translateWriteError(err, targetPath = null) {
  if (!err || typeof err !== 'object') return err;
  if (typeof err.statusCode === 'number' && err.statusCode >= 400 && err.statusCode < 600) {
    return err;
  }
  const code = err.code;
  const name = displayNameForWriteError(err, targetPath);
  if (code === 'ENOSPC' || code === 'EDQUOT') {
    const out = new Error('Disk is full. Your changes were not saved; free space and try again.');
    out.statusCode = 507;
    out.code = code;
    out.cause = err;
    return out;
  }
  if (code === 'EROFS') {
    const out = new Error('Archive folder is read-only. Your changes were not saved.');
    out.statusCode = 403;
    out.code = code;
    out.cause = err;
    return out;
  }
  if (code === 'EACCES' || code === 'EPERM') {
    const out = new Error(
      name
        ? `${name} cannot be written right now (permission denied or locked by another program). Your changes were not saved; try again in a moment.`
        : 'Archive folder cannot be written (permission denied or locked).'
    );
    out.statusCode = 403;
    out.code = code;
    out.cause = err;
    return out;
  }
  if (code === 'EBUSY') {
    const out = new Error(
      name
        ? `${name} is locked by another program. Your changes were not saved; try again in a moment.`
        : 'Archive file is locked by another program. Your changes were not saved; try again.'
    );
    out.statusCode = 503;
    out.code = code;
    out.cause = err;
    return out;
  }
  if (code === 'UNKNOWN') {
    const out = new Error(
      name
        ? `OneDrive has not finished with ${name} yet. Your changes were not saved; try again once it settles.`
        : 'OneDrive has not finished with this file yet. Your changes were not saved; try again once it settles.'
    );
    out.statusCode = 503;
    out.code = code;
    out.cause = err;
    return out;
  }
  if (code === 'EIO') {
    const out = new Error(
      name
        ? `${name} could not be written right now. Check your disk or cloud connection, then try again.`
        : 'This file could not be written right now. Check your disk or cloud connection, then try again.'
    );
    out.statusCode = 503;
    out.code = code;
    out.cause = err;
    return out;
  }
  return err;
}

function toBuffer(data, encoding = 'utf8') {
  if (Buffer.isBuffer(data)) return data;
  if (data instanceof Uint8Array) {
    return Buffer.from(data.buffer, data.byteOffset, data.byteLength);
  }
  return Buffer.from(String(data), encoding);
}

/**
 * Resolve a relative path under rootDir and throw if it escapes rootDir.
 */
export function safeResolve(rootDir, ...segments) {
  const base = path.resolve(rootDir);
  const target = path.resolve(base, ...segments);
  const rel = path.relative(base, target);
  if (rel.startsWith('..') || path.isAbsolute(rel)) {
    const err = new Error('Path escapes allowed directory.');
    err.statusCode = 403;
    throw err;
  }
  return target;
}

/**
 * Ensure directory exists.
 */
export async function ensureDir(dirPath) {
  try {
    await fs.mkdir(dirPath, { recursive: true });
  } catch (err) {
    throw translateWriteError(err, dirPath);
  }
}

/**
 * Deterministic SHA-256 content revision (first 32 hex chars).
 */
export function contentRevision(textOrBuf) {
  const buf = toBuffer(textOrBuf ?? '', 'utf8');
  return crypto.createHash('sha256').update(buf).digest('hex').slice(0, 32);
}

/**
 * Deterministic revision hash of an annotation's text and fields.
 * Uses the same fallback rules as SQLite indexing so raw JSONL rows and indexed
 * annotation objects always yield the exact same hash.
 */
export function annotationRevision(ann, fallbackTarget = '') {
  if (!ann || typeof ann !== 'object') return null;
  const quote = typeof ann.quote === 'string' ? ann.quote : (ann.quote != null ? String(ann.quote) : '');
  const start = typeof ann.start === 'number' && Number.isFinite(ann.start) ? ann.start : 0;
  const end = typeof ann.end === 'number' && Number.isFinite(ann.end) ? ann.end : start + quote.length;
  const rawTarget = ann.target ?? ann.block ?? ann.textId ?? fallbackTarget;
  const target =
    typeof rawTarget === 'string'
      ? rawTarget
      : rawTarget != null
        ? String(rawTarget)
        : String(fallbackTarget || '');
  const canonical = {
    id: typeof ann.id === 'string' ? ann.id : '',
    kind: typeof ann.kind === 'string' && ann.kind ? ann.kind : 'note',
    target,
    quote,
    start,
    end,
    ...(Array.isArray(ann.further) ? { further: ann.further.map(p => [p?.block, p?.start, p?.end]) } : {}),
    note: typeof ann.note === 'string' ? ann.note : (ann.note != null ? String(ann.note) : ''),
    motifs: Array.isArray(ann.motifs) ? ann.motifs.map(String) : [],
    links: Array.isArray(ann.links) ? ann.links.map(String) : [],
  };
  return contentRevision(JSON.stringify(canonical));
}

/**
 * Crash-safe atomic file write:
 * 1. Open a unique temp file in the same directory exclusively ('wx').
 * 2. Write all bytes and fsync the file handle before closing.
 * 3. Atomically rename into place, retrying transient Windows/cloud-sync locks
 *    (EBUSY/EPERM/EACCES) while failing immediately on ENOSPC/EDQUOT/EROFS.
 *    `beforeRename` is awaited before each attempt and stops it by throwing. `lastLook` does so without waiting for
 *    anything, and the rename follows at once, so that another program has no time to write in between.
 * 4. Best-effort fsync of the parent directory on POSIX.
 * 5. Always clean up the temp file on failure and translate disk/permission errors.
 */
export async function atomicWriteFile(filePath, data, encoding = 'utf8', opts = {}) {
  let enc = encoding;
  let options = opts;
  if (enc && typeof enc === 'object') {
    options = enc;
    enc = 'utf8';
  }
  const ops = resolveFsOps(options);
  const dir = path.dirname(filePath);
  const baseName = path.basename(filePath);
  const buf = toBuffer(data, enc || 'utf8');

  const explicitMaxAttempts =
    Number.isInteger(options?.maxRenameAttempts) && options.maxRenameAttempts > 0
      ? options.maxRenameAttempts
      : null;
  const explicitBaseMs =
    typeof options?.retryBaseMs === 'number' && options.retryBaseMs >= 0
      ? options.retryBaseMs
      : null;
  const maxWaitMs =
    typeof options?.maxLockWaitMs === 'number' && options.maxLockWaitMs >= 0
      ? options.maxLockWaitMs
      : DEFAULT_LOCK_WAIT_MS;
  const beforeRename = typeof options?.beforeRename === 'function' ? options.beforeRename : null;
  const lastLook = typeof options?.lastLook === 'function' ? options.lastLook : null;

  let fh = null;
  let tmpPath = null;
  let tmpCreated = false;

  try {
    await ops.mkdir(dir, { recursive: true });

    const openStartedAt = Date.now();
    for (let openAttempt = 0; ; openAttempt++) {
      const tmpName = `.${baseName}.${process.pid}.${crypto.randomBytes(6).toString('hex')}.tmp`;
      tmpPath = path.join(dir, tmpName);
      try {
        fh = await ops.open(tmpPath, 'wx', 0o666);
        tmpCreated = true;
        break;
      } catch (err) {
        if (err && err.code === 'EEXIST' && openAttempt < 3) continue;
        if (err && TRANSIENT_LOCK_CODES.has(err.code) && shouldRetryLock(openAttempt, openStartedAt, explicitMaxAttempts, maxWaitMs)) {
          await ops.sleep(retryDelayMs(openAttempt, explicitBaseMs));
          continue;
        }
        throw err;
      }
    }

    await ops.writeAll(fh, buf);
    await ops.sync(fh);
    const handleToClose = fh;
    fh = null;
    await ops.close(handleToClose);

    wroteAs(filePath, await fs.stat(tmpPath).catch(() => null));
    let lastErr = null;
    const renameStartedAt = Date.now();
    for (let attempt = 0; ; attempt++) {
      try {
        if (lastLook && ops.rename === DEFAULT_FS_OPS.rename) {
          lastLook();
          renameSync(tmpPath, filePath);
        } else {
          await (lastLook || beforeRename)?.({ attempt, filePath, tmpPath });
          await ops.rename(tmpPath, filePath);
        }
        tmpCreated = false;
        lastErr = null;
        break;
      } catch (err) {
        lastErr = err;
        if (typeof err?.statusCode === 'number' && err.statusCode >= 400 && err.statusCode < 600) {
          throw err;
        }
        const code = err && err.code;
        if (IMMEDIATE_FAIL_CODES.has(code)) {
          throw err;
        }
        if (TRANSIENT_LOCK_CODES.has(code) && shouldRetryLock(attempt, renameStartedAt, explicitMaxAttempts, maxWaitMs)) {
          await ops.sleep(retryDelayMs(attempt, explicitBaseMs));
          continue;
        }
        throw err;
      }
    }
    if (lastErr) throw lastErr;

    await rememberWritten(filePath, buf);
    await ops.syncDir(dir);
  } catch (err) {
    if (fh) {
      const handleToClose = fh;
      fh = null;
      try { await ops.close(handleToClose); } catch {}
    }
    if (tmpCreated && tmpPath) {
      wroteNot(filePath);
      try { await ops.unlink(tmpPath); } catch {}
    }
    throw translateWriteError(err, filePath);
  }
}

/** At one go, so that nothing comes between this last look and the rename. */
const readNow = (filePath) => { try { return readFileSync(filePath, 'utf8'); } catch (err) { if (err.code === 'ENOENT') return null; throw err; } };
/** The bytes of a file at this moment, or null when it is not there: for a last look right before something takes its place. */
export const bytesNow = (filePath) => { try { return readFileSync(filePath); } catch (err) { if (err.code === 'ENOENT') return null; throw err; } };
/** Whether something has this name at this moment. */
export const isThere = (filePath) => !!lstatSync(filePath, { throwIfNoEntry: false });
const ANEW = Symbol('written by another program meanwhile');

/** Whether the file holds `raw` still, or is still not there when that is null. Else `untilKept` begins anew. */
export async function stillHolds(filePath, raw) {
  holdsNow(filePath, raw);
}
/** The same as a `lastLook`. */
export function holdsNow(filePath, raw) {
  if (readNow(filePath) === raw) return;
  throw Object.assign(new Error('Another program is writing this file. Your changes were not saved; try again.'), { statusCode: 503, [ANEW]: true });
}

/**
 * For a file that is read, changed and written back whole: `work` does all of that, and writes with `stillHolds` as its
 * beforeRename. When another program wrote the file meanwhile, it is done anew with what is there now, so that no line is lost.
 */
export async function untilKept(work) {
  for (let tries = 1; ; tries++) {
    try {
      return await work();
    } catch (err) {
      if (!err?.[ANEW] || tries === 6) throw err;
      await new Promise((resolve) => setTimeout(resolve, 20 * tries));
    }
  }
}

// What this app itself wrote last of each page and each list of records: how it was on disk then, when that was, and of
// marks the bytes, and when it last wrote those that are no longer among them. The archive's check tells by it what
// something else did to a file, a program that stopped while writing perhaps, from what you did here.
const KEPT_RE = /\.(?:md|markdown|txt|jsonl)$|[\\/](?:memory[\\/](?:notes|agents)|manuscripts|scholar|summons|discoveries|privacy|proposals)[\\/]|[\\/](?:books[\\/][^\\/]+[\\/]meta|state)\.json$/i;
const COPY_RE = /[\\/]\.?trash[\\/]/;
const MARKS_RE = /[\\/]notes[\\/][^\\/]+\.jsonl$/i;
const written = new Map();
export const lastWritten = () => written;
async function rememberWritten(filePath, buf) {
  const key = path.resolve(filePath);
  if (!KEPT_RE.test(key) || COPY_RE.test(key)) return;
  const stat = await fs.lstat(key).catch(() => null);
  if (stat) written.set(key, { stamp: [stat.size, stat.mtimeMs], when: Date.now(), ...(MARKS_RE.test(key) ? { buf, were: leftOut(written.get(key), buf) } : {}) });
}
function leftOut(was, buf) {
  const were = new Map(was?.were);
  const lines = new Set(buf.toString('utf8').split('\n'));
  for (const line of was?.buf.toString('utf8').split('\n') || []) {
    if (!line || lines.has(line)) continue;
    try { were.set(JSON.parse(line).id, was.when); } catch { /* no mark */ }
  }
  return were;
}
/** The app moved files into their places, a backup's perhaps: as good as written, and later than any copy of what stood there. */
export async function rememberMoved(filePaths) {
  for (const file of filePaths) {
    const buf = MARKS_RE.test(path.resolve(file)) ? await fs.readFile(file).catch(() => null) : Buffer.alloc(0);
    if (buf) await rememberWritten(file, buf);
  }
}
/** The app gave a file it has just written another time. */
export async function rememberTime(filePath) {
  const was = written.get(path.resolve(filePath));
  const stat = was && await fs.lstat(filePath).catch(() => null);
  if (stat) was.stamp = [stat.size, stat.mtimeMs];
}

export async function atomicWriteJson(filePath, obj, opts = {}) {
  await atomicWriteFile(filePath, JSON.stringify(obj, null, 2) + '\n', 'utf8', opts);
}

/**
 * Check whether two paths refer to the same underlying file (handling case-insensitive
 * filesystems on both Windows and macOS via device/inode comparison).
 */
export async function areSameFile(pathA, pathB) {
  if (!pathA || !pathB) return false;
  const absA = path.resolve(pathA);
  const absB = path.resolve(pathB);
  if (absA === absB) return true;
  try {
    const [stA, stB] = await Promise.all([
      fs.lstat(absA, { bigint: true }),
      fs.lstat(absB, { bigint: true }),
    ]);
    if (stA.ino !== 0n && stB.ino !== 0n) {
      return stA.dev === stB.dev && stA.ino === stB.ino;
    }
  } catch {
    // Fall back when either path is absent or lstat fails.
  }
  if (process.platform === 'win32' || process.platform === 'darwin') {
    return absA.toLowerCase() === absB.toLowerCase();
  }
  return false;
}

/**
 * Rename srcPath -> dstPath with transient lock retries and optional beforeRename check.
 */
export async function renameWithRetry(srcPath, dstPath, opts = {}) {
  const ops = resolveFsOps(opts);
  const explicitMaxAttempts =
    Number.isInteger(opts?.maxRenameAttempts) && opts.maxRenameAttempts > 0
      ? opts.maxRenameAttempts
      : null;
  const explicitBaseMs =
    typeof opts?.retryBaseMs === 'number' && opts.retryBaseMs >= 0
      ? opts.retryBaseMs
      : null;
  const maxWaitMs =
    typeof opts?.maxLockWaitMs === 'number' && opts.maxLockWaitMs >= 0
      ? opts.maxLockWaitMs
      : DEFAULT_LOCK_WAIT_MS;
  const beforeRename = typeof opts?.beforeRename === 'function' ? opts.beforeRename : null;
  const lastLook = typeof opts?.lastLook === 'function' ? opts.lastLook : null; // as in atomicWriteFile

  wrote(srcPath, dstPath);
  let moved = false;
  try {
    let lastErr = null;
    const startedAt = Date.now();
    for (let attempt = 0; ; attempt++) {
      try {
        if (beforeRename) {
          await beforeRename({ attempt, srcPath, dstPath });
        }
        if (lastLook) lastLook();
        if (lastLook && ops.rename === DEFAULT_FS_OPS.rename) renameSync(srcPath, dstPath);
        else await ops.rename(srcPath, dstPath);
        moved = true;
        lastErr = null;
        break;
      } catch (err) {
        lastErr = err;
        if (typeof err?.statusCode === 'number' && err.statusCode >= 400 && err.statusCode < 600) {
          throw err;
        }
        const code = err && err.code;
        if (IMMEDIATE_FAIL_CODES.has(code)) {
          throw err;
        }
        if (TRANSIENT_LOCK_CODES.has(code) && shouldRetryLock(attempt, startedAt, explicitMaxAttempts, maxWaitMs)) {
          await ops.sleep(retryDelayMs(attempt, explicitBaseMs));
          continue;
        }
        throw err;
      }
    }
    if (lastErr) throw lastErr;

    const dstDir = path.dirname(dstPath);
    const srcDir = path.dirname(srcPath);
    await ops.syncDir(dstDir);
    if (srcDir !== dstDir) {
      await ops.syncDir(srcDir);
    }
  } catch (err) {
    if (!moved) wroteNot(srcPath, dstPath);
    throw translateWriteError(err, dstPath || srcPath);
  }
}

/** What stands under exactly this name, in these letters: Windows and macOS find `Ideas.md` when asked for `ideas.md` too. */
export async function statHere(filePath) {
  const names = await fs.readdir(path.dirname(filePath)).catch((err) => { if (err.code === 'ENOENT' || err.code === 'ENOTDIR') return []; throw err; });
  const own = path.basename(filePath).normalize('NFC'); // a Mac may write accents in its own way
  return names.some((name) => name.normalize('NFC') === own) ? fs.lstat(filePath).catch(() => null) : null;
}

/** What has the name `dstPath` at this moment, unless it is `srcPath` itself, which Windows and macOS find under other letters too. */
export function otherAt(srcPath, dstPath) {
  const [own, there] = [srcPath, dstPath].map((p) => lstatSync(p, { bigint: true, throwIfNoEntry: false }));
  if (!there || !own) return there || null;
  const same = own.ino || there.ino
    ? own.ino === there.ino && own.dev === there.dev
    : ['win32', 'darwin'].includes(process.platform) && srcPath.toLowerCase() === dstPath.toLowerCase();
  return same ? null : there;
}

/**
 * Give a file or a folder the same name in other letters, at one go: the app may stop at any moment, and nobody would find
 * it under a name between the two. Only where the disk keeps the old letters all the same does it go by such a name, and
 * when that fails halfway it gets its old one back. `free` throws when another has the name.
 */
export async function renameLetters(srcPath, dstPath, free = () => {
  if (otherAt(srcPath, dstPath)) throw Object.assign(new Error(`There is already a file called ${path.basename(dstPath)}.`), { statusCode: 409 });
}) {
  await renameWithRetry(srcPath, dstPath, { lastLook: free });
  if (await statHere(dstPath)) return;
  const between = path.join(path.dirname(srcPath), `.rename-${crypto.randomBytes(6).toString('hex')}.tmp`);
  await renameWithRetry(srcPath, between);
  try {
    await renameWithRetry(between, dstPath, { lastLook: () => { if (isThere(dstPath)) free(); } });
  } catch (err) {
    await renameWithRetry(between, srcPath, { maxRenameAttempts: 20 }).catch(() => {}); // or nobody would see it any more
    throw err;
  }
}

const MAX_TRASH_REL_BYTES = 96;

function truncateUtf8(str, maxBytes) {
  if (Buffer.byteLength(str, 'utf8') <= maxBytes) return str;
  let out = '';
  let bytes = 0;
  for (const ch of str) {
    const len = Buffer.byteLength(ch, 'utf8');
    if (bytes + len > maxBytes) break;
    out += ch;
    bytes += len;
  }
  return out;
}

/** Whether the name of a copy in the trash, which writes `/` as `__`, could mean another page as well as this one. */
export function trashNameReadsTwoWays(rel) {
  const parts = rel.split(/[\\/]+/);
  // The trash of a draft is read by its names.
  return parts[0] !== 'manuscripts' && parts.some((p) => /__|^_|_$/.test(p));
}

/**
 * How a name in `.trash/` begins: the time and a few letters of its own. Those say `copy` when the file itself stayed
 * where it was, so that the check can tell it from one that was put here.
 */
export const trashNameStart = (copy = false) => `${new Date().toISOString().replace(/[-:.]/g, '')}-${copy ? 'copy' : ''}${crypto.randomBytes(4).toString('hex')}-`;

function buildTrashFileName(rel, copy) {
  const start = trashNameStart(copy);
  const flatRel = rel.replace(/[\\/]+/g, '__');
  // `F__a.md` would read as `F/a.md`, and pass for a copy of that page.
  if (!trashNameReadsTwoWays(rel) && Buffer.byteLength(flatRel, 'utf8') <= MAX_TRASH_REL_BYTES) {
    return `${start}${flatRel}`;
  }
  const pathHash = crypto.createHash('sha256').update(rel, 'utf8').digest('hex').slice(0, 10);
  const rawExt = path.extname(rel);
  const ext = Buffer.byteLength(rawExt, 'utf8') <= 16 ? rawExt : '';
  const rawBase = path.basename(rel, ext).replace(/[\\/]+/g, '_');
  const maxBaseBytes = Math.max(12, MAX_TRASH_REL_BYTES - 12 - Buffer.byteLength(ext, 'utf8'));
  const shortBase = truncateUtf8(rawBase, maxBaseBytes);
  return `${start}${pathHash}-${shortBase}${ext}`;
}

/**
 * Atomically copy an existing file into <archive>/.trash/<timestamp>-copy<unique>-<relative-path>
 * without modifying or removing the source file. With `text`, that is what the copy says: what the file said before.
 * Returns the trash path if copied, or null if the source file did not exist.
 */
export async function copyToTrash(archiveDir, targetPath, opts = {}) {
  const base = path.resolve(archiveDir);
  const resolvedTarget = path.resolve(targetPath);
  const rel = path.relative(base, resolvedTarget);
  if (!rel || rel.startsWith('..') || path.isAbsolute(rel)) {
    const err = new Error('Path escapes allowed directory.');
    err.statusCode = 403;
    throw err;
  }

  const { text = null, ...writeOpts } = opts && typeof opts === 'object' ? opts : {};
  let buf;
  try {
    buf = text === null ? await fs.readFile(resolvedTarget) : Buffer.from(text, 'utf8');
  } catch (err) {
    if (err && err.code === 'ENOENT') return null;
    throw translateWriteError(err, resolvedTarget);
  }

  const trashDir = safeResolve(base, '.trash');
  const trashPath = safeResolve(trashDir, buildTrashFileName(rel, true));

  delete writeOpts.beforeRename;
  await atomicWriteFile(trashPath, buf, writeOpts);
  return trashPath;
}

/**
 * Write over a file, with a copy of what was there in the trash: the path of that copy. When the file cannot be written
 * and still is as it was, the copy goes again: it would say that somebody wrote over it.
 */
export async function writeOver(archiveDir, file, write) {
  const kept = await copyToTrash(archiveDir, file);
  try {
    await write();
  } catch (err) {
    const [now, was] = await Promise.all([file, kept].map((f) => f && fs.readFile(f).catch(() => null)));
    if (now && was?.equals(now)) await fs.rm(kept).catch(() => {});
    throw err;
  }
  return kept;
}

/**
 * Put away the unfinished saves a crash left behind. One may hold the only copy of someone's words, so none is ever
 * deleted: an old one whose process is gone goes to the archive's trash if it is empty or the same as its file, and
 * every other one stays where it is (the archive check names it).
 */
export async function cleanupStaleTempFiles(archiveDir, opts = {}) {
  const ageMs = typeof opts?.maxAgeMs === 'number' && opts.maxAgeMs >= 0 ? opts.maxAgeMs : UNFINISHED_AGE_MS;
  const base = path.resolve(archiveDir);
  const synced = isSyncedFolder(base);
  const moved = [];
  const left = [];

  async function walk(currentDir) {
    let entries;
    try {
      entries = await fs.readdir(currentDir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      const fullPath = path.join(currentDir, entry.name);
      if (entry.isDirectory()) {
        if (!(currentDir === base && entry.name === '.trash')) await walk(fullPath);
        continue;
      }
      if (!entry.isFile() || !UNFINISHED_RE.test(entry.name)) continue;
      try {
        const found = await weighUnfinished(fullPath, { synced, ageMs });
        if (!found) continue;
        if (found.kind === 'spare') {
          await moveToTrash(base, fullPath, { lastLook: () => checkSave(base, fullPath, found.target, saveStamp(found.stat), saveStamp(found.targetStat)) });
          moved.push(fullPath);
        } else left.push(fullPath);
      } catch {
        left.push(fullPath); // locked or unreadable: it stays
      }
    }
  }

  await walk(base);
  return { moved, left };
}

/**
 * Atomically move a file into <archive>/.trash/<timestamp>-<unique>-<relative-path>
 * instead of deleting a person's file permanently.
 * Returns the trash path if moved, or null if the source file did not exist.
 */
export async function moveToTrash(archiveDir, targetPath, opts = {}) {
  const ops = resolveFsOps(opts);
  const base = path.resolve(archiveDir);
  const resolvedTarget = path.resolve(targetPath);
  const rel = path.relative(base, resolvedTarget);
  if (!rel || rel.startsWith('..') || path.isAbsolute(rel)) {
    const err = new Error('Path escapes allowed directory.');
    err.statusCode = 403;
    throw err;
  }

  const trashDir = safeResolve(base, '.trash');
  const trashPath = safeResolve(trashDir, buildTrashFileName(rel));

  const explicitMaxAttempts =
    Number.isInteger(opts?.maxRenameAttempts) && opts.maxRenameAttempts > 0
      ? opts.maxRenameAttempts
      : null;
  const explicitBaseMs =
    typeof opts?.retryBaseMs === 'number' && opts.retryBaseMs >= 0
      ? opts.retryBaseMs
      : null;
  const maxWaitMs =
    typeof opts?.maxLockWaitMs === 'number' && opts.maxLockWaitMs >= 0
      ? opts.maxLockWaitMs
      : DEFAULT_LOCK_WAIT_MS;
  const beforeRename = typeof opts?.beforeRename === 'function' ? opts.beforeRename : null;
  const lastLook = typeof opts?.lastLook === 'function' ? opts.lastLook : null;

  try {
    await ops.mkdir(trashDir, { recursive: true });
    wrote(resolvedTarget);
    let lastErr = null;
    const startedAt = Date.now();
    for (let attempt = 0; ; attempt++) {
      try {
        if (lastLook && ops.rename === DEFAULT_FS_OPS.rename) {
          lastLook();
          renameSync(resolvedTarget, trashPath);
        } else {
          await (lastLook || beforeRename)?.({ attempt, srcPath: resolvedTarget, dstPath: trashPath });
          await ops.rename(resolvedTarget, trashPath);
        }
        lastErr = null;
        break;
      } catch (err) {
        wroteNot(resolvedTarget);
        if (typeof err?.statusCode === 'number' && err.statusCode >= 400 && err.statusCode < 600) {
          throw err;
        }
        if (err && err.code === 'ENOENT') {
          return null;
        }
        lastErr = err;
        const code = err && err.code;
        if (IMMEDIATE_FAIL_CODES.has(code)) {
          throw err;
        }
        if (TRANSIENT_LOCK_CODES.has(code) && shouldRetryLock(attempt, startedAt, explicitMaxAttempts, maxWaitMs)) {
          await ops.sleep(retryDelayMs(attempt, explicitBaseMs));
          continue;
        }
        throw err;
      }
    }
    if (lastErr) throw lastErr;

    await ops.syncDir(trashDir);
    await ops.syncDir(path.dirname(resolvedTarget));
    return trashPath;
  } catch (err) {
    throw translateWriteError(err, resolvedTarget);
  }
}

export async function readJsonIfExists(filePath, fallback = null) {
  try {
    const raw = await fs.readFile(filePath, 'utf8');
    return JSON.parse(raw);
  } catch (err) {
    if (err && err.code === 'ENOENT') return fallback;
    throw err;
  }
}

export function slugify(input, fallback = 'item') {
  const s = String(input || '')
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 64);
  return s || fallback;
}

/** What a book is called as a file: my-novel, and in another script its title as it stands (吾輩は猫である). */
export function fileNameFor(title, fallback = 'item') {
  const s = String(title || '').normalize('NFC');
  if (!/(?!\p{Script=Latin})\p{L}/u.test(s)) return slugify(s.replace(/[đĐ]/g, 'd').replace(/[øØ]/g, 'o').replace(/[łŁ]/g, 'l'), fallback);
  return [...s.replace(/[\p{Cc}\p{Cf}\\/:*?"<>|]+/gu, (c) => (/^[\u200c\u200d]$/.test(c) ? c : ' ')).replace(/\s+/g, ' ').trim()].slice(0, 60).join('').replace(/^[. ]+|[. ]+$/g, '') || fallback;
}

/** The day it is here, or was at `d`. */
export function todayIso(d = new Date()) {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

let lastIsoMs = 0;
/** Current UTC ISO timestamp with millisecond precision, strictly increasing across rapid calls. */
export function nowIsoMs() {
  const now = Date.now();
  if (now < lastIsoMs - 1000) lastIsoMs = now;
  else lastIsoMs = now > lastIsoMs ? now : lastIsoMs + 1;
  return new Date(lastIsoMs).toISOString();
}

const NO_SPACES = /[\u0e00-\u0eff\u1000-\u109f\u1780-\u17ff\u3040-\u30ff\u3400-\u9fff\uf900-\ufaff\uff66-\uff9f\u{20000}-\u{323af}]/u;
/** Words between spaces; in a script that has none (Chinese, Japanese, Thai) as the Studio counts them. */
export function wordCount(textOrArr) {
  const s = Array.isArray(textOrArr) ? textOrArr.join(' ') : String(textOrArr || '');
  if (NO_SPACES.test(s)) return (s.match(/\S+/g) || []).reduce((n, piece) => n + (NO_SPACES.test(piece) ? wordsAt(piece).length : 1), 0);
  return (s.match(/\S+/g) || []).length;
}
