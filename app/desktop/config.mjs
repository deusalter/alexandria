import fs from 'node:fs/promises';
import path from 'node:path';
import { atomicWriteJson, ensureDir, readJsonIfExists } from '../server/fs-atomic.mjs';
import { DEFAULT_QUICK_NOTE_ACCELERATOR, normalizeQuickNoteConfig } from './quick-note.mjs';

const CONFIG_FILENAME = 'desktop-config.json';
const MAX_RECENT_FILES = 10;
const MAX_RECENT_ARCHIVES = 10;

export function defaultDesktopConfig() {
  return {
    version: 1,
    activeArchive: null,
    recentArchives: [],
    recentFiles: [],
    spellcheck: {
      enabled: true,
      languages: null,
    },
    updates: {
      feedUrl: null,
    },
    quickNote: {
      enabled: true,
      accelerator: DEFAULT_QUICK_NOTE_ACCELERATOR,
    },
  };
}

export function normalizeDesktopConfig(raw) {
  const base = defaultDesktopConfig();
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return base;
  }

  const activeArchive =
    typeof raw.activeArchive === 'string' && raw.activeArchive.trim()
      ? path.resolve(raw.activeArchive.trim())
      : null;

  const recentArchives = Array.isArray(raw.recentArchives)
    ? raw.recentArchives
        .filter((item) => item && typeof item === 'object' && typeof item.path === 'string' && item.path.trim())
        .map((item) => ({
          path: path.resolve(item.path.trim()),
          name: typeof item.name === 'string' && item.name.trim() ? item.name.trim() : path.basename(item.path.trim()),
          lastOpened: typeof item.lastOpened === 'string' ? item.lastOpened : new Date().toISOString(),
        }))
        .slice(0, MAX_RECENT_ARCHIVES)
    : [];

  const recentFiles = Array.isArray(raw.recentFiles)
    ? raw.recentFiles
        .filter((p) => typeof p === 'string' && p.trim())
        .map((p) => path.resolve(p.trim()))
        .slice(0, MAX_RECENT_FILES)
    : [];

  const rawSpell = raw.spellcheck && typeof raw.spellcheck === 'object' ? raw.spellcheck : {};
  const spellcheck = {
    enabled: typeof rawSpell.enabled === 'boolean' ? rawSpell.enabled : true,
    languages: Array.isArray(rawSpell.languages)
      ? rawSpell.languages.filter((l) => typeof l === 'string' && l.trim())
      : null,
  };

  const rawUpdates = raw.updates && typeof raw.updates === 'object' ? raw.updates : {};
  const updates = {
    feedUrl: typeof rawUpdates.feedUrl === 'string' && rawUpdates.feedUrl.trim() ? rawUpdates.feedUrl.trim() : null,
  };

  const quickNote = normalizeQuickNoteConfig(raw.quickNote);

  return {
    version: 1,
    activeArchive,
    recentArchives,
    recentFiles: dedupePaths(recentFiles).slice(0, MAX_RECENT_FILES),
    spellcheck,
    updates,
    quickNote,
  };
}

function pathKey(filePath) {
  const resolved = path.resolve(filePath);
  return process.platform === 'win32' ? resolved.toLowerCase() : resolved;
}

function dedupePaths(list) {
  const seen = new Set();
  const out = [];
  for (const item of list) {
    const k = pathKey(item);
    if (seen.has(k)) continue;
    seen.add(k);
    out.push(path.resolve(item));
  }
  return out;
}

export function configFilePath(userDataDir) {
  return path.join(path.resolve(userDataDir), CONFIG_FILENAME);
}

export async function loadDesktopConfig(userDataDir) {
  const filePath = configFilePath(userDataDir);
  try {
    const parsed = await readJsonIfExists(filePath, null);
    return normalizeDesktopConfig(parsed);
  } catch {
    return defaultDesktopConfig();
  }
}

export async function saveDesktopConfig(userDataDir, config) {
  const normalized = normalizeDesktopConfig(config);
  await ensureDir(userDataDir);
  await atomicWriteJson(configFilePath(userDataDir), normalized);
  return normalized;
}

export function recordRecentFile(config, filePath, max = MAX_RECENT_FILES) {
  const normalized = normalizeDesktopConfig(config);
  if (typeof filePath !== 'string' || !filePath.trim()) return normalized;
  const resolved = path.resolve(filePath.trim());
  const key = pathKey(resolved);
  const next = [resolved, ...normalized.recentFiles.filter((p) => pathKey(p) !== key)].slice(0, max);
  return { ...normalized, recentFiles: next };
}

export function clearRecentFiles(config) {
  const normalized = normalizeDesktopConfig(config);
  return { ...normalized, recentFiles: [] };
}

export async function pruneMissingRecentFiles(config) {
  const normalized = normalizeDesktopConfig(config);
  const existing = [];
  for (const filePath of normalized.recentFiles) {
    try {
      const stat = await fs.stat(filePath);
      if (stat.isFile()) existing.push(filePath);
    } catch {
      // Drop files that no longer exist on disk.
    }
  }
  return { ...normalized, recentFiles: existing };
}
