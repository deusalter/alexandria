// Shared archive metadata (`archive.json`) used across synced computers to record
// whether archive settings exist before all folders finish arriving on a new machine.
// Every check inspects only single files / bounded top-level entries (never a full archive walk)
// and caches its result between calls using stat fingerprints.
import fs from 'node:fs/promises';
import path from 'node:path';
import { atomicWriteJson, readJsonIfExists, safeResolve } from '../fs-atomic.mjs';
import { detectCloudPlaceholder, detectGitConflictMarkers, parseConflictFilename } from './names.mjs';

export const ARCHIVE_META_REL = 'archive.json';
export const SETTINGS_ARRIVING_MESSAGE = 'The settings of this archive are still arriving.';

const ARCHIVE_META_NAME = 'archive.json';
const RULES_DIR = 'privacy';
const RULES_NAME = 'exclusions.json';
const DEFAULT_SETTLE_WAIT_MS = 3 * 60 * 1000;
const SAMPLE_LIMIT = 24;
const CONTENT_DIRS = ['books', 'notes', 'manuscripts', 'memory/notes', 'memory/yours'];

let settleWaitMs = DEFAULT_SETTLE_WAIT_MS;

const openedArchives = new Map(); // resolvedArchiveDir -> { hadPriorCache: boolean, openedAt: number }
const pendingCache = new Map(); // resolvedArchiveDir -> { fp: string, pending: boolean, settledCheckAt: number }

const isObject = (x) => Boolean(x) && typeof x === 'object' && !Array.isArray(x);

function archiveKey(archiveDir) {
  const resolved = path.resolve(archiveDir);
  return process.platform === 'win32' ? resolved.toLowerCase() : resolved;
}

function countOf(doc) {
  const n = doc?.settings?.count;
  return typeof n === 'number' && Number.isFinite(n) && n >= 0 ? Math.floor(n) : 0;
}

/** Override settle wait duration (used by tests). Pass null to reset to default. */
export function setSettingsSettleWaitMs(ms) {
  settleWaitMs = typeof ms === 'number' && Number.isFinite(ms) && ms >= 0 ? ms : DEFAULT_SETTLE_WAIT_MS;
  pendingCache.clear();
}

/** Invalidate cached pending status for an archive. */
export function clearSettingsPendingCache(archiveDir = null) {
  if (archiveDir) pendingCache.delete(archiveKey(archiveDir));
  else pendingCache.clear();
}

/**
 * Call before creating `.alexandria/index.db` on server startup so we know whether
 * this computer already had its own local cache for the archive (existing archive)
 * or is opening it for the first time.
 */
export async function noteArchiveOpening(archiveDir) {
  const base = path.resolve(archiveDir);
  const key = archiveKey(base);
  const indexDb = path.join(base, '.alexandria', 'index.db');
  const hadPriorCache = await fs.stat(indexDb).then((st) => st.isFile(), () => false);
  if (!openedArchives.has(key)) {
    openedArchives.set(key, { hadPriorCache, openedAt: Date.now() });
  }
  pendingCache.delete(key);
  return hadPriorCache;
}

/** Release startup bookkeeping when a server closes. */
export function clearArchiveOpening(archiveDir) {
  const key = archiveKey(archiveDir);
  openedArchives.delete(key);
  pendingCache.delete(key);
}

/** Combine two archive metadata files deterministically, keeping the larger count and newer timestamp. */
export function joinArchiveMeta(one, other) {
  const a = isObject(one) ? one : {};
  const b = isObject(other) ? other : {};
  const updated = [a.settings?.updated, b.settings?.updated]
    .filter((d) => typeof d === 'string' && d)
    .sort()
    .at(-1) || null;
  return {
    ...b,
    ...a,
    version: 1,
    settings: {
      count: Math.max(countOf(a), countOf(b)),
      ...(updated ? { updated } : {}),
    },
  };
}

/**
 * Read `<archive>/archive.json` (combining any conflict copies beside it).
 * Inspects only root directory entries (single O(1) readdir).
 */
export async function readArchiveMetaState(archiveDir) {
  const base = path.resolve(archiveDir);
  const entries = await fs.readdir(base, { withFileTypes: true }).catch(() => []);
  const names = entries.filter((e) => e.isFile()).map((e) => e.name);
  const beside = names.includes(ARCHIVE_META_NAME) ? names : [...names, ARCHIVE_META_NAME];

  let doc = null;
  let incomplete = false;

  for (const name of names) {
    const abs = path.join(base, name);
    const st = await fs.stat(abs).catch(() => null);
    const placeholder = detectCloudPlaceholder(name, st);
    if (placeholder && placeholder.originalName.toLowerCase() === ARCHIVE_META_NAME) {
      incomplete = true;
      continue;
    }
    const isMain = name === ARCHIVE_META_NAME;
    const isCopy = !isMain && name.toLowerCase().endsWith('.json')
      && parseConflictFilename(name, beside, { allowAmbiguous: true })?.originalName === ARCHIVE_META_NAME;
    if (!isMain && !isCopy) continue;
    try {
      const raw = await fs.readFile(abs, 'utf8');
      const parsed = JSON.parse(raw.replace(/^\uFEFF/, ''));
      if (!isObject(parsed)) {
        incomplete = true;
        continue;
      }
      doc = doc ? joinArchiveMeta(doc, parsed) : parsed;
    } catch {
      incomplete = true;
    }
  }

  return { doc, incomplete };
}

/** Record the current settings entry count in `<archive>/archive.json`. */
export async function writeArchiveSettingsMark(archiveDir, count, { createIfZero = false } = {}) {
  const base = path.resolve(archiveDir);
  const filePath = safeResolve(base, ARCHIVE_META_REL);
  const existing = await readJsonIfExists(filePath, null).catch(() => null);
  const cleanCount = typeof count === 'number' && Number.isFinite(count) && count > 0 ? Math.floor(count) : 0;
  if (!existing && cleanCount === 0 && !createIfZero) return;
  if (isObject(existing) && countOf(existing) === cleanCount && existing.version === 1 && existing.settings) return;
  const next = {
    ...(isObject(existing) ? existing : {}),
    version: 1,
    settings: {
      count: cleanCount,
      updated: new Date().toISOString(),
    },
  };
  await atomicWriteJson(filePath, next);
  pendingCache.delete(archiveKey(base));
}

async function statStamp(abs) {
  try {
    const st = await fs.stat(abs);
    return `${st.isDirectory() ? 'd' : 'f'}:${st.size}:${Math.floor(st.mtimeMs)}`;
  } catch {
    return '0';
  }
}

async function inspectRulesDir(base) {
  const privDir = safeResolve(base, RULES_DIR);
  const privEntries = await fs.readdir(privDir, { withFileTypes: true }).catch(() => []);
  const privNames = privEntries.filter((e) => e.isFile()).map((e) => e.name);
  const beside = privNames.includes(RULES_NAME) ? privNames : [...privNames, RULES_NAME];

  let hasValidRules = false;
  let validCount = 0;
  let hasMainPlaceholderOrBad = false;

  for (const name of privNames) {
    const abs = path.join(privDir, name);
    const st = await fs.stat(abs).catch(() => null);
    const placeholder = detectCloudPlaceholder(name, st);
    if (placeholder && placeholder.originalName.toLowerCase() === RULES_NAME) {
      hasMainPlaceholderOrBad = true;
      continue;
    }
    const isMain = name === RULES_NAME;
    const isCopy = !isMain && name.toLowerCase().endsWith('.json')
      && parseConflictFilename(name, beside, { allowAmbiguous: true })?.originalName === RULES_NAME;
    if (!isMain && !isCopy) continue;
    try {
      const raw = (await fs.readFile(abs, 'utf8')).replace(/^\uFEFF/, '');
      let parsed = null;
      try {
        const obj = JSON.parse(raw);
        if (isObject(obj)) parsed = obj;
      } catch {
        const markers = isMain ? detectGitConflictMarkers(raw) : null;
        if (markers) {
          const ours = JSON.parse(markers.oursText);
          const theirs = JSON.parse(markers.theirsText);
          if (isObject(ours) && isObject(theirs)) {
            parsed = { items: [...(ours.items || []), ...(theirs.items || [])] };
          }
        }
      }
      if (parsed) {
        hasValidRules = true;
        validCount = Math.max(validCount, Array.isArray(parsed.items) ? parsed.items.length : 0);
      } else if (isMain) {
        hasMainPlaceholderOrBad = true;
      }
    } catch {
      if (isMain) hasMainPlaceholderOrBad = true;
    }
  }

  return { hasValidRules, validCount, hasMainPlaceholderOrBad };
}

/**
 * Bounded O(1) check for signs that a first-start archive is still arriving from another computer:
 * looks only at root, `.alexandria/peers/`, and at most `SAMPLE_LIMIT` immediate entries of top folders.
 * Never walks the whole archive.
 */
async function detectArrivingSigns(base) {
  let hasAnyContent = false;
  let hasArrivingSign = false;
  let latestMtimeMs = 0;

  const touch = (ms) => {
    if (typeof ms === 'number' && ms > latestMtimeMs) latestMtimeMs = ms;
  };

  // 1. Check archive root entries (state.json, placeholders)
  const rootEntries = await fs.readdir(base, { withFileTypes: true }).catch(() => []);
  touch((await fs.stat(base).catch(() => null))?.mtimeMs || 0);
  for (const e of rootEntries) {
    if (e.name.startsWith('.') && !e.name.endsWith('.icloud')) continue;
    const abs = path.join(base, e.name);
    if (e.isFile()) {
      const st = await fs.stat(abs).catch(() => null);
      if (st) touch(st.mtimeMs);
      if (detectCloudPlaceholder(e.name, st)) hasArrivingSign = true;
      if (e.name === 'state.json') {
        hasAnyContent = true;
        try {
          JSON.parse((await fs.readFile(abs, 'utf8')).replace(/^\uFEFF/, ''));
        } catch {
          hasArrivingSign = true;
        }
      }
    }
  }

  // 2. Check `.alexandria/peers/` for another computer's active peer file
  const peersDir = path.join(base, '.alexandria', 'peers');
  const peerEntries = await fs.readdir(peersDir, { withFileTypes: true }).catch(() => []);
  const myPid = process.pid;
  for (const e of peerEntries) {
    if (!e.isFile() || !e.name.endsWith('.json')) continue;
    try {
      const raw = await fs.readFile(path.join(peersDir, e.name), 'utf8');
      const data = JSON.parse(raw);
      if (data && data.pid !== myPid) {
        hasArrivingSign = true;
        break;
      }
    } catch {}
  }

  // 3. Bounded peek into top content folders (never a full recursive walk)
  for (const rel of CONTENT_DIRS) {
    const dirAbs = safeResolve(base, ...rel.split('/'));
    const stDir = await fs.stat(dirAbs).catch(() => null);
    if (!stDir || !stDir.isDirectory()) continue;
    touch(stDir.mtimeMs);
    const entries = await fs.readdir(dirAbs, { withFileTypes: true }).catch(() => []);
    let inspected = 0;
    for (const e of entries) {
      if (inspected >= SAMPLE_LIMIT) break;
      if (e.name.startsWith('.') && !e.name.endsWith('.icloud')) continue;
      inspected += 1;
      hasAnyContent = true;
      const abs = path.join(dirAbs, e.name);
      if (e.isFile()) {
        const st = await fs.stat(abs).catch(() => null);
        if (st) touch(st.mtimeMs);
        if (detectCloudPlaceholder(e.name, st)) hasArrivingSign = true;
      } else if (e.isDirectory()) {
        const subSt = await fs.stat(abs).catch(() => null);
        if (subSt) touch(subSt.mtimeMs);
        // Peek one level inside first few subdirs (e.g. manuscripts/ms-*/ or books/w-*/)
        if (inspected <= 6 && !hasArrivingSign) {
          const sub = await fs.readdir(abs, { withFileTypes: true }).catch(() => []);
          for (const se of sub.slice(0, SAMPLE_LIMIT)) {
            if (se.isFile() && detectCloudPlaceholder(se.name, null)) {
              hasArrivingSign = true;
              break;
            }
          }
        }
      }
    }
  }

  return { hasAnyContent, hasArrivingSign, latestMtimeMs };
}

/**
 * Initialize `archive.json` at server startup when the archive is known not to be mid-arrival
 * (has an existing settings file, already had a local `.alexandria/index.db`, or is wholly new).
 */
export async function initArchiveSettingsMark(archiveDir) {
  const base = path.resolve(archiveDir);
  const key = archiveKey(base);
  const rules = await inspectRulesDir(base);
  if (rules.hasMainPlaceholderOrBad) return;
  if (rules.hasValidRules) {
    await writeArchiveSettingsMark(base, rules.validCount, { createIfZero: true });
    return;
  }
  const meta = await readArchiveMetaState(base);
  if (meta.incomplete || meta.doc) return;

  const info = openedArchives.get(key);
  if (info?.hadPriorCache) {
    // Existing archive on this computer from an earlier version with no settings file: mark count 0.
    await writeArchiveSettingsMark(base, 0, { createIfZero: true });
    return;
  }
  const { hasAnyContent, hasArrivingSign } = await detectArrivingSigns(base);
  if (!hasAnyContent || !hasArrivingSign) {
    // Wholly new archive or static local archive with no arriving signs: mark count 0 at once.
    await writeArchiveSettingsMark(base, 0, { createIfZero: true });
  }
}

/**
 * Return `true` only when the archive's settings file (`privacy/exclusions.json`) is still arriving:
 * - `privacy/exclusions.json` is a cloud placeholder or half-written/unreadable;
 * - `archive.json` says `settings.count > 0` while `privacy/exclusions.json` is missing;
 * - `archive.json` itself is a cloud placeholder or half-written/unreadable;
 * - there is no `archive.json`, this is a first start on this computer (no prior local cache),
 *   and the folder shows signs of arriving (automatically settles to count 0 after quiet period).
 *
 * With `archive.json` present and `count === 0` (and no placeholder/bad settings file), never pending.
 * Uses only O(1) single-file / bounded checks and caches results between calls.
 */
export async function settingsPending(archiveDir) {
  const base = path.resolve(archiveDir);
  const key = archiveKey(base);
  const fp = (await Promise.all([
    statStamp(safeResolve(base, RULES_DIR)),
    statStamp(safeResolve(base, RULES_DIR, RULES_NAME)),
    statStamp(safeResolve(base, ARCHIVE_META_REL)),
  ])).join('|');

  const now = Date.now();
  const cached = pendingCache.get(key);
  if (cached && cached.fp === fp && (!cached.pending || now - cached.settledCheckAt < Math.min(2000, settleWaitMs || 0))) {
    return cached.pending;
  }

  const remember = (pending) => {
    pendingCache.set(key, { fp, pending, settledCheckAt: now });
    return pending;
  };

  // 1. Inspect privacy/exclusions.json
  const rules = await inspectRulesDir(base);
  if (rules.hasMainPlaceholderOrBad) return remember(true);
  if (rules.hasValidRules) return remember(false);

  // 2. Inspect archive.json at root
  const meta = await readArchiveMetaState(base);
  if (meta.incomplete) return remember(true);
  if (meta.doc) {
    return remember(countOf(meta.doc) > 0);
  }

  // 3. No exclusions.json and no archive.json: check whether this is truly a first start with arriving signs.
  const opened = openedArchives.get(key);
  if (opened?.hadPriorCache) {
    await writeArchiveSettingsMark(base, 0, { createIfZero: true }).catch(() => {});
    return remember(false);
  }
  // If called directly without startServer, check whether `.alexandria/index.db` already exists.
  if (!opened) {
    const hasIndex = await fs.stat(path.join(base, '.alexandria', 'index.db')).then((st) => st.isFile(), () => false);
    if (hasIndex) return remember(false);
  }

  const { hasAnyContent, hasArrivingSign, latestMtimeMs } = await detectArrivingSigns(base);
  if (!hasAnyContent || !hasArrivingSign) return remember(false);

  // First start with arriving signs: end by itself once nothing has changed for `settleWaitMs`
  // and no placeholder exists in privacy/.
  if (latestMtimeMs > 0 && now - latestMtimeMs >= settleWaitMs) {
    await writeArchiveSettingsMark(base, 0, { createIfZero: true }).catch(() => {});
    return remember(false);
  }

  return remember(true);
}
