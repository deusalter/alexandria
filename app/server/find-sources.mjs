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

function isSameOrInside(parentPath, childPath, platform = process.platform) {
  const parent = canonicalPath(parentPath, platform);
  const child = canonicalPath(childPath, platform);
  const rel = path.relative(parent, child);
  return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel));
}

async function bothPaths(dir) {
  if (!dir) return [];
  const resolved = path.resolve(dir);
  const real = await fs.realpath(resolved).catch(() => resolved);
  return real === resolved ? [resolved] : [resolved, real];
}

function overlapsAny(rootsA, rootsB, platform = process.platform) {
  for (const a of rootsA) {
    for (const b of rootsB) {
      if (isSameOrInside(a, b, platform) || isSameOrInside(b, a, platform)) return true;
    }
  }
  return false;
}

function insideAny(roots, candidatePaths, platform = process.platform) {
  for (const root of roots) {
    for (const cand of candidatePaths) {
      if (isSameOrInside(root, cand, platform)) return true;
    }
  }
  return false;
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

async function existingDirUnfiltered(candidateDir, platform = process.platform) {
  if (!candidateDir || !path.isAbsolute(candidateDir)) return null;
  const resolved = path.resolve(candidateDir);
  try {
    const st = await fs.stat(resolved);
    if (!st.isDirectory()) return null;
    const candPaths = await bothPaths(resolved);
    return { resolved, real: candPaths.at(-1), paths: candPaths };
  } catch {
    return null;
  }
}

async function existingDirectory(candidateDir, archiveRoots, platform = process.platform) {
  if (!candidateDir || !path.isAbsolute(candidateDir)) return null;
  const resolved = path.resolve(candidateDir);
  if (overlapsAny(archiveRoots, [resolved], platform)) return null;
  const dir = await existingDirUnfiltered(resolved, platform);
  if (!dir || overlapsAny(archiveRoots, dir.paths, platform)) return null;
  return dir;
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

async function scanObsidianVaults(archiveDir, opts = {}) {
  const { platform, homedir } = envPaths(opts);
  const archiveRoots = await bothPaths(archiveDir);
  const cfgPath = defaultObsidianConfigPath(opts);
  const raw = await readSmallText(cfgPath);
  if (!raw) return { visible: [], roots: [] };

  let parsed;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return { visible: [], roots: [] };
  }
  const vaultsObj = parsed && typeof parsed === 'object' && parsed.vaults && typeof parsed.vaults === 'object' ? parsed.vaults : null;
  if (!vaultsObj) return { visible: [], roots: [] };

  const entries = Object.values(vaultsObj)
    .filter((v) => v && typeof v === 'object' && typeof v.path === 'string')
    .sort((a, b) => Number(Boolean(b.open)) - Number(Boolean(a.open)) || (Number(b.ts) || 0) - (Number(a.ts) || 0));

  const seen = new Set();
  const visible = [];
  const roots = [];
  for (const v of entries) {
    const expanded = expandHome(v.path, homedir);
    const dir = await existingDirUnfiltered(expanded, platform);
    if (!dir) continue;
    // Preserve every registered vault root for exclusion even when it overlaps the active archive.
    roots.push(...dir.paths);
    if (overlapsAny(archiveRoots, dir.paths, platform)) continue;
    const key = canonicalPath(dir.real, platform);
    if (seen.has(key)) continue;
    seen.add(key);
    visible.push({
      kind: 'obsidian',
      name: path.basename(dir.resolved) || dir.resolved,
      path: dir.resolved,
      open: Boolean(v.open),
      ts: Number.isFinite(Number(v.ts)) ? Number(v.ts) : null,
    });
  }
  return { visible, roots };
}

/**
 * Obsidian vaults named in Obsidian's own `obsidian.json`.
 * Verifies only that each folder exists and does not overlap the archive; reads nothing inside.
 */
export async function findObsidianVaults(archiveDir, opts = {}) {
  return (await scanObsidianVaults(archiveDir, opts)).visible;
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

async function scanZoteroLibraries(archiveDir, opts = {}) {
  const { platform, homedir } = envPaths(opts);
  const archiveRoots = await bothPaths(archiveDir);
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
  const visible = [];
  const roots = [];
  for (const cand of candidates) {
    const dir = await existingDirUnfiltered(cand, platform);
    if (!dir) continue;
    try {
      const dbStat = await fs.stat(path.join(dir.resolved, 'zotero.sqlite'));
      if (!dbStat.isFile()) continue;
    } catch {
      continue;
    }
    roots.push(...dir.paths);
    if (overlapsAny(archiveRoots, dir.paths, platform)) continue;
    const key = canonicalPath(dir.real, platform);
    if (seen.has(key)) continue;
    seen.add(key);
    visible.push({
      kind: 'zotero',
      name: path.basename(dir.resolved) || 'Zotero',
      path: dir.resolved,
    });
  }
  return { visible, roots };
}

/**
 * Zotero data folders found from Zotero's own `profiles.ini` / `prefs.js` and its default `~/Zotero`.
 * Checks only that `zotero.sqlite` exists as a file; never opens or reads the database.
 */
export async function findZoteroLibraries(archiveDir, opts = {}) {
  return (await scanZoteroLibraries(archiveDir, opts)).visible;
}

async function scanCalibreLibraries(archiveDir, opts = {}) {
  const { platform, homedir, appData, xdgConfigHome } = envPaths(opts);
  const archiveRoots = await bothPaths(archiveDir);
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
  // Read primary library path directly from config too so archive-overlapping libraries still stay protected.
  const globalText = await readSmallText(configPath);
  if (globalText) {
    try {
      const g = JSON.parse(globalText);
      const raw = typeof g?.library_path === 'string' ? expandHome(g.library_path, homedir) : '';
      if (raw && path.isAbsolute(raw)) candidates.push(raw);
    } catch {
      // ignore unreadable global.py.json
    }
  }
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
  const visible = [];
  const roots = [];
  for (const cand of candidates) {
    const dir = await existingDirUnfiltered(cand, platform);
    if (!dir) continue;
    roots.push(...dir.paths);
    if (overlapsAny(archiveRoots, dir.paths, platform)) continue;
    try {
      const { folder } = await validateCalibreLibraryPath(archiveDir, dir.resolved);
      const realPaths = await bothPaths(folder);
      roots.push(...realPaths);
      if (overlapsAny(archiveRoots, realPaths, platform)) continue;
      const key = canonicalPath(realPaths.at(-1), platform);
      if (seen.has(key)) continue;
      seen.add(key);
      visible.push({
        kind: 'calibre',
        name: path.basename(folder) || 'Calibre Library',
        path: folder,
      });
    } catch {
      // missing or no metadata.db
    }
  }
  return { visible, roots };
}

/**
 * Calibre libraries named in Calibre's own config (`global.py.json` and `gui.json` library usage).
 * Verifies only that each folder holds `metadata.db`; never opens the database.
 */
export async function findCalibreLibraries(archiveDir, opts = {}) {
  return (await scanCalibreLibraries(archiveDir, opts)).visible;
}

/**
 * Standard folders on this computer that directly hold EPUB or PDF files.
 * Lists filenames only (1 level deep), skipping any folder inside an excluded root
 * (vault, Calibre, Zotero, or archive) before reading directory entries; never reads inside any file.
 */
export async function findBookFolders(archiveDir, opts = {}) {
  const { platform, homedir } = envPaths(opts);
  const archiveRoots = await bothPaths(archiveDir);
  const protectedRoots = [...archiveRoots];
  for (const p of opts.excludePaths || []) {
    if (typeof p === 'string' && p.trim()) {
      protectedRoots.push(...(await bothPaths(p)));
    }
  }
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
    const dir = await existingDirectory(cand, archiveRoots, platform);
    if (!dir) continue;
    // Never enumerate files inside an unselected vault, library, or archive (or any junction to one).
    if (insideAny(protectedRoots, dir.paths, platform)) continue;
    const key = canonicalPath(dir.real, platform);
    if (seen.has(key)) continue;
    seen.add(key);
    let entries;
    try {
      entries = await fs.readdir(dir.resolved, { withFileTypes: true });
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
      name: path.basename(dir.resolved) || dir.resolved,
      path: dir.resolved,
      count,
      epubs,
      pdfs,
    });
  }
  return out;
}

const VALID_KINDS = new Set(['obsidian', 'calibre', 'zotero', 'books']);

/** Finds Obsidian vaults, Calibre libraries, Zotero data folders, and EPUB/PDF folders. Pass `only` to limit which are checked. */
export async function findAllSources(archiveDir, opts = {}) {
  const requested = Array.isArray(opts.only) && opts.only.length
    ? new Set(opts.only.filter((k) => VALID_KINDS.has(k)))
    : null;
  const want = (k) => !requested || requested.has(k);
  const needProtected = want('books');

  const [obs, cal, zot] = await Promise.all([
    want('obsidian') || needProtected ? scanObsidianVaults(archiveDir, opts) : Promise.resolve({ visible: [], roots: [] }),
    want('calibre') || needProtected ? scanCalibreLibraries(archiveDir, opts) : Promise.resolve({ visible: [], roots: [] }),
    want('zotero') || needProtected ? scanZoteroLibraries(archiveDir, opts) : Promise.resolve({ visible: [], roots: [] }),
  ]);
  const books = want('books')
    ? await findBookFolders(archiveDir, {
        ...opts,
        excludePaths: [...(opts.excludePaths || []), ...obs.roots, ...cal.roots, ...zot.roots],
      })
    : [];
  return {
    obsidian: want('obsidian') ? obs.visible : [],
    calibre: want('calibre') ? cal.visible : [],
    zotero: want('zotero') ? zot.visible : [],
    books,
  };
}
