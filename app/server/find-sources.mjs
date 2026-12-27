// Finds what is already on this computer when the person reaches Move in or Onboarding:
// Obsidian vaults (from Obsidian's own obsidian.json), Calibre libraries (from global.py.json),
// Zotero (from profiles.ini / prefs.js or ~/Zotero), and standard folders holding EPUB/PDF files.
// Only ever runs when asked; never reads the contents of any vault, library, or book file.
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { findCalibreLibraryPath, validateCalibreLibraryPath } from './import/calibre.mjs';

const MAX_CONFIG_BYTES = 4 * 1024 * 1024;
const BOOK_EXTS = new Set(['.epub', '.pdf']);

function canonicalPath(p, platform = process.platform) {
  const resolved = path.resolve(p);
  return platform === 'win32' || platform === 'darwin' ? resolved.toLowerCase() : resolved;
}

function overlapsArchive(archiveDir, candidateDir, platform = process.platform) {
  if (!archiveDir) return false;
  const a = canonicalPath(archiveDir, platform);
  const c = canonicalPath(candidateDir, platform);
  const inside = (parent, child) => {
    const rel = path.relative(parent, child);
    return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel));
  };
  return inside(a, c) || inside(c, a);
}

function expandHome(raw, homedir) {
  if (typeof raw !== 'string') return '';
  const trimmed = raw.trim();
  if (!trimmed || trimmed.includes('\0')) return '';
  if (trimmed.startsWith('~/') || trimmed.startsWith('~\\')) {
    return path.join(homedir, trimmed.slice(2));
  }
  return trimmed;
}

async function readSmallText(filePath) {
  try {
    const st = await fs.stat(filePath);
    if (!st.isFile() || st.size <= 0 || st.size > MAX_CONFIG_BYTES) return null;
    return (await fs.readFile(filePath, 'utf8')).replace(/^\uFEFF/, '');
  } catch {
    return null;
  }
}

async function existingDirectory(candidateDir, archiveDir, platform = process.platform) {
  if (!candidateDir || !path.isAbsolute(candidateDir)) return null;
  const resolved = path.resolve(candidateDir);
  if (overlapsArchive(archiveDir, resolved, platform)) return null;
  try {
    const st = await fs.stat(resolved);
    if (!st.isDirectory()) return null;
    const real = await fs.realpath(resolved).catch(() => resolved);
    if (overlapsArchive(archiveDir, real, platform)) return null;
    return resolved;
  } catch {
    return null;
  }
}

function envPaths(opts = {}) {
  const platform = opts.platform || process.platform;
  const homedir = opts.homedir || process.env.ALEXANDRIA_FIND_HOME || os.homedir();
  const appData = opts.appData || process.env.ALEXANDRIA_FIND_APPDATA || process.env.APPDATA || path.join(homedir, 'AppData', 'Roaming');
  const xdgConfigHome = opts.xdgConfigHome || process.env.ALEXANDRIA_FIND_XDG_CONFIG || process.env.XDG_CONFIG_HOME || path.join(homedir, '.config');
  return { platform, homedir, appData, xdgConfigHome };
}

/** Where Obsidian writes its list of vaults (`obsidian.json`). */
export function defaultObsidianConfigPath(opts = {}) {
  const override = opts.obsidianConfigPath || process.env.ALEXANDRIA_OBSIDIAN_CONFIG;
  if (typeof override === 'string' && override.trim()) return path.resolve(override.trim());
  const { platform, homedir, appData, xdgConfigHome } = envPaths(opts);
  if (platform === 'win32') return path.join(appData, 'obsidian', 'obsidian.json');
  if (platform === 'darwin') return path.join(homedir, 'Library', 'Application Support', 'obsidian', 'obsidian.json');
  return path.join(xdgConfigHome, 'obsidian', 'obsidian.json');
}

/**
 * Obsidian vaults named in Obsidian's own `obsidian.json`.
 * Verifies only that each folder exists and does not overlap the archive; reads nothing inside.
 */
export async function findObsidianVaults(archiveDir, opts = {}) {
  const { platform, homedir } = envPaths(opts);
  const cfgPath = defaultObsidianConfigPath(opts);
  const raw = await readSmallText(cfgPath);
  if (!raw) return [];

  let parsed;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return [];
  }
  const vaultsObj = parsed && typeof parsed === 'object' && parsed.vaults && typeof parsed.vaults === 'object' ? parsed.vaults : null;
  if (!vaultsObj) return [];

  const entries = Object.values(vaultsObj)
    .filter((v) => v && typeof v === 'object' && typeof v.path === 'string')
    .sort((a, b) => Number(Boolean(b.open)) - Number(Boolean(a.open)) || (Number(b.ts) || 0) - (Number(a.ts) || 0));

  const seen = new Set();
  const out = [];
  for (const v of entries) {
    const expanded = expandHome(v.path, homedir);
    const dir = await existingDirectory(expanded, archiveDir, platform);
    if (!dir) continue;
    const key = canonicalPath(dir, platform);
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({
      kind: 'obsidian',
      name: path.basename(dir) || dir,
      path: dir,
      open: Boolean(v.open),
      ts: Number.isFinite(Number(v.ts)) ? Number(v.ts) : null,
    });
  }
  return out;
}

/** Where Zotero stores its profile directory (`profiles.ini`). */
export function defaultZoteroProfileRoot(opts = {}) {
  const override = opts.zoteroProfileRoot || process.env.ALEXANDRIA_ZOTERO_PROFILE_DIR;
  if (typeof override === 'string' && override.trim()) return path.resolve(override.trim());
  const { platform, homedir, appData } = envPaths(opts);
  if (platform === 'win32') return path.join(appData, 'Zotero', 'Zotero');
  if (platform === 'darwin') return path.join(homedir, 'Library', 'Application Support', 'Zotero');
  return path.join(homedir, '.zotero', 'zotero');
}

function parseProfilesIni(text, profileRoot) {
  const dirs = [];
  let isRelative = true;
  let currentPath = null;
  const flush = () => {
    if (!currentPath) return;
    const resolved = isRelative ? path.resolve(profileRoot, currentPath) : path.resolve(currentPath);
    dirs.push(resolved);
    currentPath = null;
    isRelative = true;
  };
  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#') || line.startsWith(';')) continue;
    if (line.startsWith('[') && line.endsWith(']')) {
      flush();
      continue;
    }
    const eq = line.indexOf('=');
    if (eq === -1) continue;
    const k = line.slice(0, eq).trim().toLowerCase();
    const v = line.slice(eq + 1).trim();
    if (k === 'path') currentPath = v;
    else if (k === 'isrelative') isRelative = v !== '0';
  }
  flush();
  return dirs;
}

function parseZoteroDataDirFromPrefs(prefsText) {
  if (!prefsText) return null;
  const useMatch = /user_pref\(\s*["']extensions\.zotero\.useDataDir["']\s*,\s*(true|false)\s*\)/.exec(prefsText);
  if (useMatch && useMatch[1] !== 'true') return null;
  const dirMatch = /user_pref\(\s*["']extensions\.zotero\.dataDir["']\s*,\s*"((?:\\.|[^"\\])*)"\s*\)/.exec(prefsText);
  if (!dirMatch) return null;
  try {
    return JSON.parse(`"${dirMatch[1]}"`);
  } catch {
    return null;
  }
}

/**
 * Zotero data folders found from Zotero's own `profiles.ini` / `prefs.js` and its default `~/Zotero`.
 * Checks only that `zotero.sqlite` exists as a file; never opens or reads the database.
 */
export async function findZoteroLibraries(archiveDir, opts = {}) {
  const { platform, homedir } = envPaths(opts);
  const candidates = [];

  const profileRoot = defaultZoteroProfileRoot(opts);
  const iniText = await readSmallText(path.join(profileRoot, 'profiles.ini'));
  if (iniText) {
    for (const profileDir of parseProfilesIni(iniText, profileRoot)) {
      const prefs = await readSmallText(path.join(profileDir, 'prefs.js'));
      const custom = parseZoteroDataDirFromPrefs(prefs);
      if (custom) candidates.push(expandHome(custom, homedir));
    }
  }
  candidates.push(path.join(homedir, 'Zotero'));

  const seen = new Set();
  const out = [];
  for (const cand of candidates) {
    const dir = await existingDirectory(cand, archiveDir, platform);
    if (!dir) continue;
    const key = canonicalPath(dir, platform);
    if (seen.has(key)) continue;
    try {
      const dbStat = await fs.stat(path.join(dir, 'zotero.sqlite'));
      if (!dbStat.isFile()) continue;
    } catch {
      continue;
    }
    seen.add(key);
    out.push({
      kind: 'zotero',
      name: path.basename(dir) || 'Zotero',
      path: dir,
    });
  }
  return out;
}

/**
 * Calibre libraries named in Calibre's own config (`global.py.json` and `gui.json` library usage).
 * Verifies only that each folder holds `metadata.db`; never opens the database.
 */
export async function findCalibreLibraries(archiveDir, opts = {}) {
  const { platform, homedir, appData, xdgConfigHome } = envPaths(opts);
  const cfgDir = opts.calibreConfigDir
    ? path.resolve(opts.calibreConfigDir)
    : process.env.CALIBRE_CONFIG_DIRECTORY
    ? path.resolve(process.env.CALIBRE_CONFIG_DIRECTORY)
    : platform === 'win32'
    ? path.join(appData, 'calibre')
    : platform === 'darwin'
    ? path.join(homedir, 'Library', 'Preferences', 'calibre')
    : path.join(xdgConfigHome, 'calibre');

  const configPath = opts.calibreConfigPath || path.join(cfgDir, 'global.py.json');
  const candidates = [];
  const primary = await findCalibreLibraryPath(archiveDir, { configPath }).catch(() => ({ folder: null }));
  if (primary?.folder) candidates.push(primary.folder);

  // Additional libraries remembered by Calibre in gui.json (`library_usage_stats`)
  const guiText = await readSmallText(path.join(cfgDir, 'gui.json'));
  if (guiText) {
    try {
      const gui = JSON.parse(guiText);
      const stats = gui && typeof gui === 'object' && gui.library_usage_stats && typeof gui.library_usage_stats === 'object'
        ? gui.library_usage_stats
        : null;
      if (stats) {
        for (const [libPath] of Object.entries(stats).sort((a, b) => (Number(b[1]) || 0) - (Number(a[1]) || 0))) {
          const expanded = expandHome(libPath, homedir);
          if (expanded && path.isAbsolute(expanded)) candidates.push(expanded);
        }
      }
    } catch {
      // ignore unreadable gui.json
    }
  }

  const seen = new Set();
  const out = [];
  for (const cand of candidates) {
    if (overlapsArchive(archiveDir, cand, platform)) continue;
    try {
      const { folder } = await validateCalibreLibraryPath(archiveDir, cand);
      const key = canonicalPath(folder, platform);
      if (seen.has(key)) continue;
      seen.add(key);
      out.push({
        kind: 'calibre',
        name: path.basename(folder) || 'Calibre Library',
        path: folder,
      });
    } catch {
      // missing or no metadata.db
    }
  }
  return out;
}

/**
 * Standard folders on this computer that directly hold EPUB or PDF files.
 * Lists filenames only (1 level deep); never reads inside any file.
 */
export async function findBookFolders(archiveDir, opts = {}) {
  const { platform, homedir } = envPaths(opts);
  const excludeSet = new Set((opts.excludePaths || []).map((p) => canonicalPath(p, platform)));
  const candidates = Array.isArray(opts.bookDirs)
    ? opts.bookDirs
    : [
        path.join(homedir, 'Books'),
        path.join(homedir, 'Documents', 'Books'),
        path.join(homedir, 'Documents', 'eBooks'),
        path.join(homedir, 'Downloads'),
        path.join(homedir, 'Documents'),
      ];

  const seen = new Set();
  const out = [];
  for (const cand of candidates) {
    const dir = await existingDirectory(cand, archiveDir, platform);
    if (!dir) continue;
    const key = canonicalPath(dir, platform);
    if (seen.has(key) || excludeSet.has(key)) continue;
    seen.add(key);
    let entries;
    try {
      entries = await fs.readdir(dir, { withFileTypes: true });
    } catch {
      continue;
    }
    let epubs = 0;
    let pdfs = 0;
    for (const e of entries) {
      if (!e.isFile()) continue;
      const ext = path.extname(e.name).toLowerCase();
      if (!BOOK_EXTS.has(ext)) continue;
      if (ext === '.epub') epubs += 1;
      else if (ext === '.pdf') pdfs += 1;
    }
    const count = epubs + pdfs;
    if (!count) continue;
    out.push({
      kind: 'books',
      name: path.basename(dir) || dir,
      path: dir,
      count,
      epubs,
      pdfs,
    });
  }
  return out;
}

/** Finds Obsidian vaults, Calibre libraries, Zotero data folders, and EPUB/PDF folders. */
export async function findAllSources(archiveDir, opts = {}) {
  const [obsidian, calibre, zotero] = await Promise.all([
    findObsidianVaults(archiveDir, opts),
    findCalibreLibraries(archiveDir, opts),
    findZoteroLibraries(archiveDir, opts),
  ]);
  const books = await findBookFolders(archiveDir, {
    ...opts,
    excludePaths: [...(opts.excludePaths || []), ...obsidian.map((x) => x.path), ...calibre.map((x) => x.path), ...zotero.map((x) => x.path)],
  });
  return { obsidian, calibre, zotero, books };
}
