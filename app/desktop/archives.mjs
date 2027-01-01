import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fsSync from 'node:fs';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { ensureArchiveLayout } from '../server/archive.mjs';
import { macICloudFolderMatch, syncedPart } from '../server/check/files.mjs';
import { importEpubFile } from '../server/epub.mjs';
import { atomicWriteJson } from '../server/fs-atomic.mjs';
import { noteArchiveOpeningSync } from '../server/sync/archive-meta.mjs';
import { normalizeDesktopConfig } from './config.mjs';

const MAX_RECENT_ARCHIVES = 10;

function pathKey(p) {
  const resolved = path.resolve(p || '');
  return process.platform === 'win32' ? resolved.toLowerCase() : resolved;
}

export function defaultArchiveDir(documentsDir) {
  return path.join(path.resolve(documentsDir), 'Alexandria');
}

const ARCHIVE_MARKS = ['books', 'manuscripts', 'state.json', 'notes', 'memory'];
const ONEDRIVE = ['OneDrive', 'OneDriveConsumer', 'OneDriveCommercial'];
/** Whose a synced folder is, by the beginning of its name. */
const SERVICES = [[/^onedrive/i, 'OneDrive'], [/^dropbox/i, 'Dropbox'], [/^(icloud|mobile documents)/i, 'iCloud'], [/^(google ?drive|my drive)/i, 'Google Drive'], [/^cloudstorage/i, 'iCloud']];

let finderSays;
/** Whether this Mac keeps Desktop and Documents in iCloud Drive, via Finder prefs or Mobile Documents match. */
function finderSyncsDocuments(home = os.homedir()) {
  if (home === os.homedir() && finderSays !== undefined) return finderSays;
  const fromPrefs = ['FXICloudDriveDocuments', 'FXICloudDriveDesktop'].some((key) => { // one switch there, two notes
    try {
      return execFileSync('/usr/bin/defaults', ['read', 'com.apple.finder', key],
        { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], timeout: 2000 }).trim() === '1';
    } catch {
      return false;
    }
  });
  const synced = fromPrefs || macICloudFolderMatch(home);
  if (home === os.homedir()) finderSays = synced;
  return synced;
}

/** A path with its links followed, as far as it exists. */
function followed(target) {
  const rest = [];
  for (let at = target; ; at = path.dirname(at)) {
    try {
      return path.join(fsSync.realpathSync.native(at), ...rest);
    } catch {
      if (path.dirname(at) === at) return target;
      rest.unshift(path.basename(at));
    }
  }
}

/**
 * The cloud this computer's own sync copies a folder to, as far as that can be told: 'OneDrive', 'iCloud', 'Dropbox',
 * 'Google Drive' or null. It only looks.
 */
export function cloudOf(dir, { platform = process.platform, env = process.env, home = os.homedir(), syncsDocuments = finderSyncsDocuments } = {}) {
  if (platform !== 'win32' && platform !== 'darwin') return null;
  const p = platform === 'win32' ? path.win32 : path.posix;
  const forms = (x) => (platform === process.platform ? [p.resolve(x), followed(p.resolve(x))] : [p.resolve(x)]).map((f) => f.toLowerCase());
  const at = forms(dir);
  const within = (root) => forms(root).some((r) => at.some((x) => {
    const rel = p.relative(r, x);
    return rel !== '..' && !rel.startsWith('..' + p.sep) && !p.isAbsolute(rel);
  }));

  // Windows names only one work account among its variables, so a second one is known by its folder's name.
  if (platform === 'win32' && ONEDRIVE.some((name) => env[name] && p.isAbsolute(env[name]) && within(env[name]))) return 'OneDrive';
  const part = at.map(syncedPart).find(Boolean);
  if (part) return SERVICES.find(([name]) => name.test(part))?.[1] ?? null;
  if (platform === 'win32') return null;
  return ['Documents', 'Desktop'].some((name) => within(p.join(home, name))) && syncsDocuments(home) ? 'iCloud' : null;
}

/**
 * The folder suggested for an archive: Alexandria in Documents, or in the home folder where Documents is copied to a
 * cloud. An archive that already stands in Documents is still the one suggested.
 */
export function suggestedArchiveDir(documentsDir, where = {}) {
  const usual = defaultArchiveDir(documentsDir);
  if (!cloudOf(documentsDir, where)) return usual;
  if (ARCHIVE_MARKS.some((mark) => fsSync.existsSync(path.join(usual, mark)))) return usual;
  return path.join(where.home || os.homedir(), 'Alexandria');
}

export function resolveStarterLibraryDir({ appDir, resourcesPath = null } = {}) {
  if (resourcesPath) {
    const packaged = path.join(resourcesPath, 'starter-library');
    if (fsSync.existsSync(packaged)) return packaged;
  }
  if (appDir) {
    const local = path.join(path.resolve(appDir), 'starter-library');
    if (fsSync.existsSync(local)) return local;
  }
  return null;
}

async function countSubdirs(dirPath) {
  try {
    const entries = await fs.readdir(dirPath, { withFileTypes: true });
    return entries.filter((e) => e.isDirectory()).length;
  } catch {
    return 0;
  }
}

export async function isPathWritable(targetPath) {
  if (typeof targetPath !== 'string' || !targetPath.trim()) return false;
  let cursor = path.resolve(targetPath);
  for (let i = 0; i < 32; i++) {
    let stat = null;
    try {
      stat = await fs.stat(cursor);
    } catch (err) {
      if (err && err.code === 'ENOENT') {
        const parent = path.dirname(cursor);
        if (parent === cursor) return false;
        cursor = parent;
        continue;
      }
      return false;
    }
    if (!stat.isDirectory()) return false;

    // Fast fail on POSIX read-only directories without creating a probe file.
    try {
      await fs.access(cursor, fsSync.constants.W_OK);
    } catch {
      return false;
    }

    // On Windows, fs.access(dir, W_OK) ignores NTFS ACLs and only checks the DOS read-only bit.
    // Creating and immediately unlinking a unique temp probe verifies real write permission everywhere.
    const probe = path.join(
      cursor,
      `.alexandria-write-probe-${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`
    );
    let fh = null;
    let created = false;
    try {
      fh = await fs.open(probe, 'wx');
      created = true;
      await fh.close();
      fh = null;
      return true;
    } catch {
      return false;
    } finally {
      if (fh) await fh.close().catch(() => {});
      if (created) await fs.unlink(probe).catch(() => {});
    }
  }
  return false;
}

/**
 * Check whether the portable build was launched from a folder without write permission.
 */
export async function checkPortableFolderAccess(env = process.env, { checkWritable = isPathWritable } = {}) {
  const raw = env && typeof env.PORTABLE_EXECUTABLE_DIR === 'string' ? env.PORTABLE_EXECUTABLE_DIR.trim() : '';
  if (!raw) {
    return { isPortable: false, writable: true, dir: null, title: null, message: null, detail: null };
  }
  const dir = path.resolve(raw);
  const writable = Boolean(await checkWritable(dir));
  if (writable) {
    return { isPortable: true, writable: true, dir, title: null, message: null, detail: null };
  }
  return {
    isPortable: true,
    writable: false,
    dir,
    title: 'Read-only folder',
    message: 'Alexandria Portable was opened from a folder without write permission.',
    detail:
      `Folder: ${dir}\n\n` +
      'Alexandria cannot save files in this folder. Move Alexandria Portable to a folder you can write to, or continue with your archive in another folder.',
  };
}

export function formatStartupError(err, platform = process.platform) {
  const code = err && typeof err.code === 'string' ? err.code : '';
  const target = err && typeof err.path === 'string' && err.path ? err.path : '';
  if (code === 'EACCES' || code === 'EPERM' || code === 'EROFS') {
    const macHint = platform === 'darwin' && code !== 'EROFS'
      ? ' Allow Alexandria in System Settings → Privacy & Security → Files & Folders, or choose another folder.'
      : ' Choose or move Alexandria to a folder you can write to.';
    return target
      ? `Alexandria does not have permission to write to:\n${target}\n\n${macHint.trim()}`
      : `Alexandria does not have permission to write to its data or archive folder.${macHint}`;
  }
  return (err && err.message) || String(err || 'Unknown startup error.');
}

// The starter books still to come, written while they are copied in. A copy cut short (the app
// quit, the computer lost power) leaves it behind, so the rest can be offered again.
const STARTERS_LEFT = path.join('.alexandria', 'starters-left.json');

async function startersLeft(base) {
  try {
    const { left } = JSON.parse(await fs.readFile(path.join(base, STARTERS_LEFT), 'utf8'));
    return Array.isArray(left) ? left.filter((n) => typeof n === 'string') : [];
  } catch {
    return [];
  }
}

// The files the archive's books were made from, on the shelf or in the trash.
async function heldSources(base) {
  const held = new Set();
  for (const shelf of ['books', path.join('trash', 'books')]) {
    for (const dir of await fs.readdir(path.join(base, shelf)).catch(() => [])) {
      for (const name of ['meta.json', 'trash-meta.json']) {
        const meta = await fs.readFile(path.join(base, shelf, dir, name), 'utf8').then(JSON.parse).catch(() => null);
        if (meta?.sourceHash) held.add(meta.sourceHash);
        if (meta?.starter) held.add(meta.starter);
      }
    }
  }
  return held;
}

// Only the copies of bundled books that an interrupted run left behind; anything else stays.
async function clearStarterStages(base, bundled) {
  const inbox = path.join(base, 'inbox');
  for (const name of await fs.readdir(inbox).catch(() => [])) {
    if (!name.startsWith('.starter-')) continue;
    for (const epub of bundled) await fs.unlink(path.join(inbox, name, epub)).catch(() => {});
    await fs.rmdir(path.join(inbox, name)).catch(() => {});
  }
}

/**
 * Inspect a candidate archive folder without creating or modifying anything on disk.
 */
export async function inspectArchiveFolder(dirPath, where = {}) {
  if (typeof dirPath !== 'string' || !dirPath.trim()) {
    return {
      path: '',
      valid: false,
      error: 'Choose a folder for your archive.',
      exists: false,
      isArchive: false,
      bookCount: 0,
      manuscriptCount: 0,
      canOfferStarterBooks: false,
    };
  }

  const resolved = path.resolve(dirPath.trim());
  let stat = null;
  try {
    stat = await fs.stat(resolved);
  } catch (err) {
    if (!err || err.code !== 'ENOENT') {
      const denied = err && (err.code === 'EACCES' || err.code === 'EPERM');
      const plat = where.platform || process.platform;
      return {
        path: resolved,
        valid: false,
        error: denied && plat === 'darwin'
          ? 'Alexandria does not have permission to read that folder. Allow it in System Settings → Privacy & Security → Files & Folders, or choose another folder.'
          : 'Cannot read that folder.',
        exists: false,
        unreadable: true,
        isArchive: false,
        bookCount: 0,
        manuscriptCount: 0,
        canOfferStarterBooks: false,
      };
    }
  }

  if (stat && !stat.isDirectory()) {
    return {
      path: resolved,
      valid: false,
      error: 'That path is a file. Choose a folder instead.',
      exists: true,
      isArchive: false,
      bookCount: 0,
      manuscriptCount: 0,
      canOfferStarterBooks: false,
    };
  }

  const writable = await isPathWritable(resolved);
  if (!writable) {
    const plat = where.platform || process.platform;
    return {
      path: resolved,
      valid: false,
      error: plat === 'darwin'
        ? 'Alexandria cannot write to that folder. Allow it in System Settings → Privacy & Security → Files & Folders, or choose another location.'
        : 'Alexandria cannot write to that folder. Choose another location.',
      exists: Boolean(stat),
      isArchive: false,
      bookCount: 0,
      manuscriptCount: 0,
      canOfferStarterBooks: false,
    };
  }

  if (!stat) {
    return {
      path: resolved,
      valid: true,
      error: null,
      exists: false,
      isArchive: false,
      bookCount: 0,
      manuscriptCount: 0,
      empty: true,
      canOfferStarterBooks: true,
      cloud: cloudOf(resolved, where),
    };
  }

  const entries = await fs.readdir(resolved).catch(() => []);
  const entrySet = new Set(entries);
  const isArchive = ARCHIVE_MARKS.some((mark) => entrySet.has(mark));

  const [bookCount, manuscriptCount] = await Promise.all([
    countSubdirs(path.join(resolved, 'books')),
    countSubdirs(path.join(resolved, 'manuscripts')),
  ]);

  const cutShort = bookCount > 0 && (await startersLeft(resolved)).length > 0;
  return {
    path: resolved,
    valid: true,
    error: null,
    exists: true,
    isArchive,
    bookCount,
    manuscriptCount,
    empty: entries.length === 0,
    canOfferStarterBooks: bookCount === 0 || cutShort,
    startersCutShort: cutShort, // some of the starter books are there already
    cloud: cloudOf(resolved, where),
  };
}

/**
 * Seed the ten public-domain starter books into an archive that has no books yet,
 * or add the ones an interrupted run did not get to.
 * Never touches or overwrites books that already exist.
 */
export async function seedStarterBooks(archiveDir, { starterDir, onProgress } = {}) {
  const base = path.resolve(archiveDir);
  await ensureArchiveLayout(base);
  noteArchiveOpeningSync(base);

  const unfinished = await startersLeft(base);
  const existingBooks = await countSubdirs(path.join(base, 'books'));
  if (existingBooks > 0 && unfinished.length === 0) {
    return { seeded: 0, skipped: true };
  }

  if (!starterDir || !fsSync.existsSync(starterDir)) {
    throw new Error('Starter books were not found in this installation.');
  }

  const corrections = JSON.parse(await fs.readFile(path.join(starterDir, 'library.json'), 'utf8'));
  const bundled = (await fs.readdir(starterDir)).filter((n) => n.toLowerCase().endsWith('.epub')).sort();
  let epubs = bundled;
  if (unfinished.length) {
    // Since the cut you may have added some yourself, then changed or removed them.
    const held = await heldSources(base);
    epubs = [];
    for (const name of bundled.filter((n) => unfinished.includes(n))) {
      const hash = createHash('sha256').update(await fs.readFile(path.join(starterDir, name))).digest('hex');
      if (!held.has(hash) && !held.has(name)) epubs.push(name);
    }
  }
  await clearStarterStages(base, bundled);
  const leftFile = path.join(base, STARTERS_LEFT);
  await atomicWriteJson(leftFile, { left: epubs });
  const stageRelDir = path.join('inbox', `.starter-${process.pid}-${Date.now()}`);
  const stageDir = path.join(base, stageRelDir);
  await fs.mkdir(stageDir, { recursive: true });

  let seeded = 0;
  try {
    for (let i = 0; i < epubs.length; i++) {
      const filename = epubs[i];
      const corr = corrections[filename] || {};
      const label = corr.short || corr.title || filename.replace(/\.epub$/i, '');
      if (typeof onProgress === 'function') {
        onProgress({ current: i + 1, total: epubs.length, title: label });
      }

      const tempStageFile = path.join(stageDir, filename);
      await fs.copyFile(path.join(starterDir, filename), tempStageFile);
      try {
        // Corrected before it is written, so a book is never on the shelf without its corrections.
        await importEpubFile(base, path.join(stageRelDir, filename), {
          onBeforeWrite: (meta) => Object.assign(meta, corr),
        });
        seeded++;
        await atomicWriteJson(leftFile, { left: epubs.slice(i + 1) });
      } finally {
        await fs.unlink(tempStageFile).catch(() => {});
      }
    }
    await fs.unlink(leftFile).catch(() => {});
  } finally {
    await fs.rm(stageDir, { recursive: true, force: true }).catch(() => {});
    const inboxDir = path.join(base, 'inbox');
    const remainingInbox = await fs.readdir(inboxDir).catch(() => []);
    if (remainingInbox.length === 0) {
      await fs.rmdir(inboxDir).catch(() => {});
    }
  }

  return { seeded, skipped: false };
}

/**
 * What to say when a folder chosen from Recent Archives cannot be opened; null when it can.
 */
export function recentArchiveProblem(info, archivePath) {
  if (info.valid && info.exists) return null;
  const message = `Could not open ${path.basename(archivePath)}`;
  // A folder that is gone, or on a drive that is not there, "cannot be written" only for that reason.
  if (info.error && (info.exists || info.unreadable)) return { title: 'Could not open archive', message, detail: `${archivePath}\n\n${info.error}` };
  return { title: 'Archive folder not found', message, detail: `${archivePath} is no longer at that location.` };
}

export function recordActiveArchive(config, archiveDir, max = MAX_RECENT_ARCHIVES) {
  const normalized = normalizeDesktopConfig(config);
  if (typeof archiveDir !== 'string' || !archiveDir.trim()) return normalized;
  const resolved = path.resolve(archiveDir.trim());
  const key = pathKey(resolved);
  const entry = {
    path: resolved,
    name: path.basename(resolved) || resolved,
    lastOpened: new Date().toISOString(),
  };
  const rest = normalized.recentArchives.filter((item) => pathKey(item.path) !== key);
  return {
    ...normalized,
    activeArchive: resolved,
    recentArchives: [entry, ...rest].slice(0, max),
  };
}

export function shouldShowFirstRun({ cliArchiveDir, config, existsSync = fsSync.existsSync } = {}) {
  if (typeof cliArchiveDir === 'string' && cliArchiveDir.trim()) {
    return false;
  }
  const active = config && typeof config.activeArchive === 'string' ? config.activeArchive.trim() : '';
  if (!active) return true;
  try {
    return !existsSync(path.resolve(active));
  } catch {
    return true;
  }
}

export function formatWindowTitle(archiveDir, defaultDir) {
  if (!archiveDir) return 'Alexandria';
  const resolved = path.resolve(archiveDir);
  if (defaultDir && pathKey(resolved) === pathKey(defaultDir)) {
    return 'Alexandria';
  }
  const name = path.basename(resolved);
  if (!name || name.toLowerCase() === 'alexandria') return 'Alexandria';
  return `Alexandria — ${name}`;
}
