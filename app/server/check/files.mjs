// What may be done with a file without reading it wrongly: whether it is only in the cloud, whether it is one of our
// own unfinished saves, and what becomes of such a save. Nothing here deletes anything.
import { lstatSync, readdirSync, readFileSync, realpathSync, statSync } from 'node:fs';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

/** Only the name our atomic write makes: `.<file>.<process>.<12 hex>.tmp`. Anything else ending in .tmp is yours. */
export const UNFINISHED_RE = /^\.(.+)\.(\d+)\.[0-9a-f]{12}\.tmp$/i;

/** A dead process number says nothing on a synced folder, so an unfinished save must also be this old. */
export const UNFINISHED_AGE_MS = 24 * 60 * 60 * 1000;

const SYNCED_RE = /(^|[\\/])(OneDrive[^\\/]*|Dropbox[^\\/]*|iCloudDrive|iCloud Drive|Mobile Documents|Google ?Drive[^\\/]*|My Drive|CloudStorage)([\\/]|$)/i;

/** The folder on the way whose name says that it is synced, or null. */
export function syncedPart(full) {
  const m = SYNCED_RE.exec(full);
  if (!m) return null;
  if (/^cloudstorage$/i.test(m[2])) {
    const rest = full.slice(m.index + m[0].length).split(/[\\/]/).find(Boolean);
    return rest || m[2];
  }
  return m[2];
}

/** On macOS, check whether ~/Documents or ~/Desktop is backed by iCloud Drive via Mobile Documents. */
export function macICloudFolderMatch(home = os.homedir()) {
  const cloudDocs = path.posix.join(home, 'Library', 'Mobile Documents', 'com~apple~CloudDocs');
  for (const name of ['Documents', 'Desktop']) {
    const local = path.posix.join(home, name);
    const cloud = path.posix.join(cloudDocs, name);
    try {
      const a = statSync(local), b = statSync(cloud);
      if (a.dev === b.dev && a.ino === b.ino) return true;
    } catch { /* absent or unreadable */ }
    try {
      if (realpathSync.native(local) === realpathSync.native(cloud)) return true;
    } catch { /* absent or unreadable */ }
  }
  return false;
}

export function isSyncedFolder(dir, { platform = process.platform, home = os.homedir() } = {}) {
  const full = path.resolve(dir);
  const one = process.env.OneDrive;
  if (syncedPart(full) !== null || Boolean(one && full.toLowerCase().startsWith(one.toLowerCase() + path.sep))) return true;
  if (platform === 'darwin') {
    const low = full.toLowerCase();
    const inDocsOrDesk = ['Documents', 'Desktop'].some((name) => {
      const root = path.posix.join(home, name).toLowerCase();
      return low === root || low.startsWith(root + '/');
    });
    if (inDocsOrDesk && macICloudFolderMatch(home)) return true;
  }
  return false;
}

/**
 * A file the cloud has not brought down has a size and no blocks. Reading it would fetch it.
 * Windows also gives no blocks to a small ordinary file (it is kept inside the file table), so there a small one counts
 * only inside a synced folder.
 */
export function isOnlineOnly(stat, synced, platform = process.platform) {
  if (!stat || !(stat.size > 0) || stat.blocks !== 0) return false;
  return platform !== 'win32' || synced || stat.size > 4096;
}

export function processIsGone(pid) {
  if (!Number.isInteger(pid) || pid <= 0 || pid === process.pid) return false;
  try {
    process.kill(pid, 0);
    return false;
  } catch (err) {
    return err?.code === 'ESRCH';
  }
}

// Do not touch a save under another writer, even on a retry of a busy rename.
export function saveIdle(base, pid) {
  if (!processIsGone(pid) || lstatSync(path.join(base, '.trash', '.restore-in-progress.json'), { throwIfNoEntry: false })) return false;
  const locks = path.join(base, '.alexandria', 'locks');
  if (!lstatSync(locks, { throwIfNoEntry: false })) return true;
  return readdirSync(locks).filter(n => n.endsWith('.lock')).every(n => {
    const file = path.join(locks, n);
    const stat = lstatSync(file, { throwIfNoEntry: false });
    return !stat || (stat.isFile() && stat.size < 128 && processIsGone(parseInt(readFileSync(file, 'utf8'), 10)));
  });
}

export const saveStamp = stat => stat ? [stat.size, stat.mtimeMs, stat.ino, stat.ctimeMs] : null;
export function sameSave(file, stamp) {
  const now = lstatSync(file, { throwIfNoEntry: false });
  return now ? now.isFile() && saveStamp(now).every((v, i) => stamp?.[i] === v) : stamp === null;
}

export function checkSave(base, file, target, stamp, targetStamp) {
  const match = UNFINISHED_RE.exec(path.basename(file));
  if (!match || path.join(path.dirname(file), match[1]) !== target || !saveIdle(base, Number(match[2])) ||
      !sameSave(file, stamp) || !sameSave(target, targetStamp)) {
    throw Object.assign(new Error('The save has changed.'), { statusCode: 409 });
  }
}

/** No room left, on the disk or in your share of it. */
export const isFull = (err) => ['ENOSPC', 'EDQUOT'].includes(err?.code) || err?.statusCode === 507;

export async function statOrNull(file) {
  try {
    return await fs.lstat(file);
  } catch (err) {
    if (err?.code === 'ENOENT' || err?.code === 'ENOTDIR') return null;
    throw err;
  }
}

/**
 * What an unfinished save is, compared with the file it was meant to replace:
 * 'young' (leave it), 'away' (not here to be read), 'spare' (empty or the same: it may go to the trash),
 * 'alone' (there is no file), 'differs' (it may hold words the file does not).
 */
export async function weighUnfinished(file, { synced = false, ageMs = UNFINISHED_AGE_MS, now = Date.now(), platform = process.platform } = {}) {
  const name = path.basename(file);
  const match = UNFINISHED_RE.exec(name);
  const stat = match && (await statOrNull(file));
  if (!stat || !stat.isFile()) return null;
  const target = path.join(path.dirname(file), match[1]);
  const out = { file, target, stat, pid: Number(match[2]) };
  if (ageMs > 0 && now - stat.mtimeMs < ageMs) return { ...out, kind: 'young' };
  const there = await statOrNull(target);
  if (stat.size === 0) return { ...out, kind: 'spare', targetStat: there };
  if (!there) return { ...out, kind: 'alone' };
  if (!there.isFile()) return { ...out, kind: 'away' };
  // A size is known without opening; only two of the same size have to be read, and only if both are here.
  // When either may be only in the cloud (including small MFT-resident files inside a synced folder on Windows),
  // list it as differs rather than opening it or silently hiding it.
  if (there.size === stat.size) {
    if (isOnlineOnly(stat, synced, platform) || isOnlineOnly(there, synced, platform)) {
      return { ...out, kind: 'differs', targetStat: there, uncompared: true };
    }
    const [a, b] = await Promise.all([fs.readFile(file), fs.readFile(target)]);
    if (a.equals(b)) return { ...out, kind: 'spare', targetStat: there };
  }
  return { ...out, kind: 'differs', targetStat: there };
}
