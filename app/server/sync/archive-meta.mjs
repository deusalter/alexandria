// Shared archive metadata (`archive.json`) and per-computer local arrival state
// (`.alexandria/settings-state-<localKey>.json`) so every process on this computer
// agrees on whether the archive's settings file has finished arriving.
// Every check inspects only single files / bounded top-level entries (never a full archive walk)
// and caches its result between calls using stat fingerprints.
import crypto from 'node:crypto';
import fsSync from 'node:fs';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { isSyncedFolder } from '../check/files.mjs';
import { atomicWriteJson, readJsonIfExists, safeResolve } from '../fs-atomic.mjs';
import { detectCloudPlaceholder, detectGitConflictMarkers, unwrapConflictFilename } from './names.mjs';

export const ARCHIVE_META_REL = 'archive.json';
export const SETTINGS_ARRIVING_MESSAGE = 'The settings of this archive are still arriving.';

const ARCHIVE_META_NAME = 'archive.json';
const RULES_DIR = 'privacy';
const RULES_NAME = 'exclusions.json';
const DEFAULT_SETTLE_WAIT_MS = 3 * 60 * 1000;
const SAMPLE_LIMIT = 24;
const CONTENT_DIRS = ['books', 'notes', 'manuscripts', 'memory/notes', 'memory/yours'];

const COMPUTER_ID_NAME = 'computer-id';
const COMPUTER_ID_RE = /^[a-f0-9]{12,32}$/i;

let settleWaitMs = DEFAULT_SETTLE_WAIT_MS;

const pendingCache = new Map(); // resolvedArchiveDir -> { fp: string, pending: boolean, settledCheckAt: number }
const fallbackComputerIds = new Map(); // appDataDir -> ephemeral random id when appDataDir is read-only
const ephemeralLocalStates = new Map(); // `${computer}|${archiveKey}` -> in-memory state when appDataDir is unwritable

const isObject = (x) => Boolean(x) && typeof x === 'object' && !Array.isArray(x);

const TESTS_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', 'tests');

function canonicalPath(targetPath) {
  const abs = path.resolve(targetPath);
  const parts = [];
  let cur = abs;
  for (;;) {
    try {
      const real = fsSync.realpathSync(cur);
      const joined = parts.length ? path.join(real, ...parts.reverse()) : real;
      return process.platform === 'win32' ? joined.toLowerCase() : joined;
    } catch {
      const parent = path.dirname(cur);
      if (parent === cur) {
        return process.platform === 'win32' ? abs.toLowerCase() : abs;
      }
      parts.push(path.basename(cur));
      cur = parent;
    }
  }
}

/** True when `targetPath` resolves inside (or equal to) the OS temporary directory. */
export function isInsideTempDir(targetPath, tmpRoot = os.tmpdir()) {
  if (!targetPath || typeof targetPath !== 'string') return false;
  const base = canonicalPath(tmpRoot);
  const target = canonicalPath(targetPath);
  const rel = path.relative(base, target);
  return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel));
}

/** True when this Node process was launched directly on a file under `app/tests/`. */
export function isTestSuiteProcess() {
  const entry = process.argv?.[1];
  if (!entry) return false;
  const rel = path.relative(canonicalPath(TESTS_DIR), canonicalPath(entry));
  return Boolean(rel) && !rel.startsWith('..') && !path.isAbsolute(rel);
}

// Suites started directly (`node tests/<suite>.mjs`) without `tests/run.mjs` or `ui-harness.mjs`
// must still isolate app-data writes into a temporary folder before any sync code writes anything.
if (isTestSuiteProcess()) {
  process.env.ALEXANDRIA_TEST_REQUIRE_TEMP_APP_DATA = '1';
  if (typeof process.env.ALEXANDRIA_APP_DATA !== 'string' || !process.env.ALEXANDRIA_APP_DATA.trim()) {
    const dir = fsSync.mkdtempSync(path.join(os.tmpdir(), 'alexandria-test-appdata-'));
    process.env.ALEXANDRIA_APP_DATA = dir;
    process.once('exit', () => {
      try {
        fsSync.rmSync(dir, { recursive: true, force: true });
      } catch {}
    });
  }
}

/** Throw if a test server's resolved app-data folder falls outside `os.tmpdir()`. */
export function assertTestAppDataInTempDir(label = 'server', env = process.env) {
  const dir = resolveAppDataDir({ env });
  if (!isInsideTempDir(dir)) {
    throw new Error(`Test ${label} resolved app-data folder outside temporary directory: ${dir}`);
  }
  return dir;
}

function archiveKey(archiveDir) {
  const resolved = path.resolve(archiveDir);
  return process.platform === 'win32' ? resolved.toLowerCase() : resolved;
}

/** Per-installation app data directory outside every library (never travels with synced folders). */
export function resolveAppDataDir({ platform = process.platform, env = process.env } = {}) {
  if (typeof env?.ALEXANDRIA_APP_DATA === 'string' && env.ALEXANDRIA_APP_DATA.trim()) {
    return path.resolve(env.ALEXANDRIA_APP_DATA.trim());
  }
  if (platform === 'win32') {
    const base = env?.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local');
    return path.join(base, 'Alexandria');
  }
  if (platform === 'darwin') {
    return path.join(os.homedir(), 'Library', 'Application Support', 'Alexandria');
  }
  const base = env?.XDG_DATA_HOME || path.join(os.homedir(), '.local', 'share');
  return path.join(base, 'alexandria');
}

/**
 * Return `{ key, persisted }` for this installation. When Alexandria's own app data folder
 * is writable, `key` is persisted in `<appDataDir>/computer-id` (`persisted: true`).
 * When the app data folder cannot be written, a single in-memory `key` is kept for this run
 * (`persisted: false`) and no marker file of its own is written into any library.
 */
export function localComputerIdentity() {
  const dir = isTestSuiteProcess() || process.env.ALEXANDRIA_TEST_REQUIRE_TEMP_APP_DATA === '1'
    ? assertTestAppDataInTempDir('process')
    : resolveAppDataDir();
  const idPath = path.join(dir, COMPUTER_ID_NAME);
  try {
    const raw = fsSync.readFileSync(idPath, 'utf8').trim().toLowerCase();
    if (COMPUTER_ID_RE.test(raw)) return { key: raw, persisted: true };
  } catch {}

  const fresh = crypto.randomBytes(8).toString('hex');
  try {
    fsSync.mkdirSync(dir, { recursive: true });
    try {
      fsSync.writeFileSync(idPath, `${fresh}\n`, { encoding: 'utf8', flag: 'wx' });
      return { key: fresh, persisted: true };
    } catch (err) {
      if (err && err.code === 'EEXIST') {
        try {
          const raced = fsSync.readFileSync(idPath, 'utf8').trim().toLowerCase();
          if (COMPUTER_ID_RE.test(raced)) return { key: raced, persisted: true };
        } catch {}
      }
      const tmp = `${idPath}.${process.pid}.${crypto.randomBytes(4).toString('hex')}.tmp`;
      fsSync.writeFileSync(tmp, `${fresh}\n`, 'utf8');
      try {
        fsSync.renameSync(tmp, idPath);
      } catch {
        try { fsSync.unlinkSync(tmp); } catch {}
      }
      try {
        const after = fsSync.readFileSync(idPath, 'utf8').trim().toLowerCase();
        if (COMPUTER_ID_RE.test(after)) return { key: after, persisted: true };
      } catch {}
      return { key: fresh, persisted: true };
    }
  } catch {
    let ephemeral = fallbackComputerIds.get(dir);
    if (!ephemeral) {
      ephemeral = fresh;
      fallbackComputerIds.set(dir, ephemeral);
    }
    return { key: ephemeral, persisted: false };
  }
}

/**
 * Random per-installation computer id persisted in Alexandria's own app data folder
 * (outside every library and independent of archive path, hostname, or user name).
 */
export function localComputerKey() {
  return localComputerIdentity().key;
}

/**
 * Stable, anonymous per-installation history tag (`<platform>-<6hex>`) derived from
 * `<appDataDir>/computer-id` (outside every library and independent of archive path or hostname).
 * Returns null when the app data folder cannot be written and the id is only ephemeral.
 */
export function localHistoryTag() {
  const { key, persisted } = localComputerIdentity();
  if (!persisted) return null;
  const suffix = crypto.createHash('sha256').update(`history-tag\0${key}`).digest('hex').slice(0, 6);
  return `${process.platform}-${suffix}`.toLowerCase();
}

/** Legacy path-keyed marker from earlier versions (for single-computer upgrades and links). */
export function legacyLocalMarkerKey(archiveDir) {
  const base = archiveKey(archiveDir);
  return crypto
    .createHash('sha256')
    .update(`${process.platform}\0${os.hostname()}\0${base}`)
    .digest('hex')
    .slice(0, 12);
}

/** Return legacy path-keyed marker keys matching `archiveDir` (both given path and realpath). */
export function legacyLocalKeysFor(archiveDir) {
  const keys = new Set();
  if (!archiveDir) return keys;
  const base = path.resolve(archiveDir);
  keys.add(legacyLocalMarkerKey(base));
  try {
    const real = fsSync.realpathSync(base);
    if (real) keys.add(legacyLocalMarkerKey(real));
  } catch {}
  return keys;
}

export function localMarkerKey(_archiveDir) {
  return localComputerKey();
}

/** Path to this computer's local settled/arrival state marker for `archiveDir`. */
export function localSettingsStatePath(archiveDir) {
  const base = path.resolve(archiveDir);
  return path.join(base, '.alexandria', `settings-state-${localComputerKey()}.json`);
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

function readLocalStateSync(markerPath) {
  try {
    const parsed = JSON.parse(fsSync.readFileSync(markerPath, 'utf8'));
    return isObject(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

async function readLocalState(markerPath) {
  try {
    const parsed = JSON.parse(await fs.readFile(markerPath, 'utf8'));
    return isObject(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

function writeLocalStateSync(markerPath, state) {
  try {
    const dir = path.dirname(markerPath);
    fsSync.mkdirSync(dir, { recursive: true });
    const tmp = `${markerPath}.${process.pid}.${crypto.randomBytes(4).toString('hex')}.tmp`;
    fsSync.writeFileSync(tmp, JSON.stringify(state) + '\n', 'utf8');
    try {
      fsSync.renameSync(tmp, markerPath);
    } catch {
      fsSync.unlinkSync(tmp);
    }
  } catch {
    // Non-fatal on read-only paths.
  }
}

async function writeLocalState(markerPath, state) {
  try {
    await atomicWriteJson(markerPath, state);
  } catch {
    // Non-fatal on read-only paths.
  }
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

function readArchiveMetaStateSync(base) {
  let entries = [];
  try {
    entries = fsSync.readdirSync(base, { withFileTypes: true });
  } catch {
    return { doc: null, incomplete: false };
  }
  const names = entries.filter((e) => e.isFile()).map((e) => e.name);
  const beside = names.includes(ARCHIVE_META_NAME) ? names : [...names, ARCHIVE_META_NAME];
  let doc = null;
  let incomplete = false;
  for (const name of names) {
    const abs = path.join(base, name);
    let st = null;
    try { st = fsSync.statSync(abs); } catch {}
    const placeholder = detectCloudPlaceholder(name, st);
    if (placeholder && placeholder.originalName.toLowerCase() === ARCHIVE_META_NAME) {
      incomplete = true;
      continue;
    }
    const isMain = name === ARCHIVE_META_NAME;
    const isCopy = !isMain && name.toLowerCase().endsWith('.json')
      && unwrapConflictFilename(name, beside, { allowAmbiguous: true })?.originalName === ARCHIVE_META_NAME;
    if (!isMain && !isCopy) continue;
    try {
      const parsed = JSON.parse(fsSync.readFileSync(abs, 'utf8').replace(/^\uFEFF/, ''));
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
      && unwrapConflictFilename(name, beside, { allowAmbiguous: true })?.originalName === ARCHIVE_META_NAME;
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

function inspectRulesDirSync(base) {
  const privDir = safeResolve(base, RULES_DIR);
  let privEntries = [];
  try { privEntries = fsSync.readdirSync(privDir, { withFileTypes: true }); } catch {}
  const privNames = privEntries.filter((e) => e.isFile()).map((e) => e.name);
  const beside = privNames.includes(RULES_NAME) ? privNames : [...privNames, RULES_NAME];
  let hasValidRules = false;
  let validCount = 0;
  let hasMainPlaceholderOrBad = false;
  let hasAnyPlaceholder = false;
  for (const name of privNames) {
    const abs = path.join(privDir, name);
    let st = null;
    try { st = fsSync.statSync(abs); } catch {}
    const placeholder = detectCloudPlaceholder(name, st);
    if (placeholder) {
      hasAnyPlaceholder = true;
      if (placeholder.originalName.toLowerCase() === RULES_NAME) {
        hasMainPlaceholderOrBad = true;
      }
      continue;
    }
    const isMain = name === RULES_NAME;
    const isCopy = !isMain && name.toLowerCase().endsWith('.json')
      && unwrapConflictFilename(name, beside, { allowAmbiguous: true })?.originalName === RULES_NAME;
    if (!isMain && !isCopy) continue;
    try {
      const raw = fsSync.readFileSync(abs, 'utf8').replace(/^\uFEFF/, '');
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
  return { hasValidRules, validCount, hasMainPlaceholderOrBad, hasAnyPlaceholder };
}

async function inspectRulesDir(base) {
  const privDir = safeResolve(base, RULES_DIR);
  const privEntries = await fs.readdir(privDir, { withFileTypes: true }).catch(() => []);
  const privNames = privEntries.filter((e) => e.isFile()).map((e) => e.name);
  const beside = privNames.includes(RULES_NAME) ? privNames : [...privNames, RULES_NAME];

  let hasValidRules = false;
  let validCount = 0;
  let hasMainPlaceholderOrBad = false;
  let hasAnyPlaceholder = false;

  for (const name of privNames) {
    const abs = path.join(privDir, name);
    const st = await fs.stat(abs).catch(() => null);
    const placeholder = detectCloudPlaceholder(name, st);
    if (placeholder) {
      hasAnyPlaceholder = true;
      if (placeholder.originalName.toLowerCase() === RULES_NAME) {
        hasMainPlaceholderOrBad = true;
      }
      continue;
    }
    const isMain = name === RULES_NAME;
    const isCopy = !isMain && name.toLowerCase().endsWith('.json')
      && unwrapConflictFilename(name, beside, { allowAmbiguous: true })?.originalName === RULES_NAME;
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

  return { hasValidRules, validCount, hasMainPlaceholderOrBad, hasAnyPlaceholder };
}

/**
 * Bounded O(1) structural check for signs that a first-start archive is arriving from another
 * computer. Produces a structural `snapshot` (entry names and sizes, never relying on preserved
 * source file mtimes) so quiet-period tracking measures real wall-clock stillness on this computer.
 */
function detectArrivingSignsSync(base) {
  let hasAnyContent = false;
  let hasArrivingSign = false;
  const parts = [];

  // 1. Archive root entries
  let rootEntries = [];
  try { rootEntries = fsSync.readdirSync(base, { withFileTypes: true }); } catch {}
  rootEntries.sort((a, b) => a.name.localeCompare(b.name));
  for (const e of rootEntries) {
    if (e.name.startsWith('.') && !e.name.endsWith('.icloud')) continue;
    const abs = path.join(base, e.name);
    if (e.isFile()) {
      let st = null;
      try { st = fsSync.statSync(abs); } catch {}
      parts.push(`r:${e.name}:${st ? st.size : -1}`);
      if (detectCloudPlaceholder(e.name, st)) hasArrivingSign = true;
      if (e.name === 'state.json') {
        hasAnyContent = true;
        try {
          JSON.parse(fsSync.readFileSync(abs, 'utf8').replace(/^\uFEFF/, ''));
        } catch {
          hasArrivingSign = true;
        }
      }
    }
  }

  // 2. Peer files in `.alexandria/peers/`
  const peersDir = path.join(base, '.alexandria', 'peers');
  let peerEntries = [];
  try { peerEntries = fsSync.readdirSync(peersDir, { withFileTypes: true }); } catch {}
  peerEntries.sort((a, b) => a.name.localeCompare(b.name));
  const myPid = process.pid;
  for (const e of peerEntries) {
    if (!e.isFile() || !e.name.endsWith('.json')) continue;
    parts.push(`p:${e.name}`);
    try {
      const data = JSON.parse(fsSync.readFileSync(path.join(peersDir, e.name), 'utf8'));
      if (data && data.pid !== myPid) {
        hasArrivingSign = true;
      }
    } catch {}
  }

  // 3. `privacy/` folder entry list
  const privDir = safeResolve(base, RULES_DIR);
  let privEntries = [];
  try { privEntries = fsSync.readdirSync(privDir, { withFileTypes: true }); } catch {}
  privEntries.sort((a, b) => a.name.localeCompare(b.name));
  for (const e of privEntries) {
    if (!e.isFile()) continue;
    let st = null;
    try { st = fsSync.statSync(path.join(privDir, e.name)); } catch {}
    parts.push(`s:${e.name}:${st ? st.size : -1}`);
  }

  // 4. Bounded peek into top content folders (never a full recursive walk)
  for (const rel of CONTENT_DIRS) {
    const dirAbs = safeResolve(base, ...rel.split('/'));
    let entries = [];
    try { entries = fsSync.readdirSync(dirAbs, { withFileTypes: true }); } catch { continue; }
    entries.sort((a, b) => a.name.localeCompare(b.name));
    parts.push(`d:${rel}:${entries.length}`);
    let inspected = 0;
    for (const e of entries) {
      if (inspected >= SAMPLE_LIMIT) break;
      if (e.name.startsWith('.') && !e.name.endsWith('.icloud')) continue;
      inspected += 1;
      hasAnyContent = true;
      const abs = path.join(dirAbs, e.name);
      if (e.isFile()) {
        let st = null;
        try { st = fsSync.statSync(abs); } catch {}
        parts.push(`f:${rel}/${e.name}:${st ? st.size : -1}`);
        if (detectCloudPlaceholder(e.name, st)) hasArrivingSign = true;
      } else if (e.isDirectory()) {
        if (inspected <= 6) {
          let sub = [];
          try { sub = fsSync.readdirSync(abs, { withFileTypes: true }); } catch {}
          sub.sort((a, b) => a.name.localeCompare(b.name));
          parts.push(`sd:${rel}/${e.name}:${sub.length}`);
          for (const se of sub.slice(0, SAMPLE_LIMIT)) {
            if (se.isFile()) {
              let st = null;
              try { st = fsSync.statSync(path.join(abs, se.name)); } catch {}
              parts.push(`sf:${rel}/${e.name}/${se.name}:${st ? st.size : -1}`);
              if (detectCloudPlaceholder(se.name, st)) hasArrivingSign = true;
            }
          }
        }
      }
    }
  }

  if (hasAnyContent && isSyncedFolder(base)) {
    hasArrivingSign = true;
  }

  const snapshot = crypto.createHash('sha256').update(parts.join('\n')).digest('hex').slice(0, 16);
  return { hasAnyContent, hasArrivingSign, snapshot };
}

async function detectArrivingSigns(base) {
  return detectArrivingSignsSync(base);
}

function mergeLocalSettingsState(a, b, computer) {
  if (!a) return { ...b, version: 1, computer };
  if (!b) return { ...a, version: 1, computer };
  if (a.settled === true && b.settled === true) {
    const at = [a.at, b.at]
      .filter((x) => typeof x === 'string' && x)
      .sort()
      .at(-1) || new Date().toISOString();
    return { version: 1, computer, settled: true, at };
  }
  const now = Date.now();
  const firstCandidates = [a.firstSeenAt, b.firstSeenAt].filter((x) => typeof x === 'number' && Number.isFinite(x));
  const lastCandidates = [a.lastChangedAt, b.lastChangedAt].filter((x) => typeof x === 'number' && Number.isFinite(x));
  const firstSeenAt = firstCandidates.length ? Math.min(...firstCandidates) : now;
  const lastChangedAt = lastCandidates.length ? Math.max(...lastCandidates) : now;
  const aLast = typeof a.lastChangedAt === 'number' ? a.lastChangedAt : -1;
  const bLast = typeof b.lastChangedAt === 'number' ? b.lastChangedAt : -1;
  const snapshot = (bLast >= aLast ? b.snapshot || a.snapshot : a.snapshot || b.snapshot) || '';
  return { version: 1, computer, settled: false, firstSeenAt, lastChangedAt, snapshot };
}

function ephemeralStateKey(computer, base) {
  return `${computer}|${archiveKey(base)}`;
}

function readOwnSettingsStateSync(base, { key: computer, persisted }) {
  if (!persisted) return ephemeralLocalStates.get(ephemeralStateKey(computer, base)) || null;
  return readLocalStateSync(path.join(base, '.alexandria', `settings-state-${computer}.json`));
}

async function readOwnSettingsState(base, { key: computer, persisted }) {
  if (!persisted) return ephemeralLocalStates.get(ephemeralStateKey(computer, base)) || null;
  return readLocalState(path.join(base, '.alexandria', `settings-state-${computer}.json`));
}

function writeOwnSettingsStateSync(base, { key: computer, persisted }, state) {
  if (!persisted) {
    ephemeralLocalStates.set(ephemeralStateKey(computer, base), state);
    return;
  }
  writeLocalStateSync(path.join(base, '.alexandria', `settings-state-${computer}.json`), state);
}

async function writeOwnSettingsState(base, { key: computer, persisted }, state) {
  if (!persisted) {
    ephemeralLocalStates.set(ephemeralStateKey(computer, base), state);
    return;
  }
  await writeLocalState(path.join(base, '.alexandria', `settings-state-${computer}.json`), state);
}

/**
 * Call synchronously BEFORE creating `.alexandria/index.db` in any process (app server,
 * connector, or direct index open) so the per-computer settled/arrival state marker is
 * written on purpose before `index.db` exists.
 */
export function noteArchiveOpeningSync(archiveDir) {
  if (!archiveDir) return false;
  const base = path.resolve(archiveDir);
  const identity = localComputerIdentity();
  const { key: computer, persisted } = identity;
  let existing = readOwnSettingsStateSync(base, identity);

  // One-time copy of matching legacy path-keyed marker files into this installation's own marker.
  // Legacy files are left untouched so any other computer that shared the same path can still use them.
  const legacyKnownFolders = [];
  if (!existing) {
    const matchedLegacy = [];
    for (const legacyKey of legacyLocalKeysFor(base)) {
      if (legacyKey === computer) continue;
      const legacyPath = path.join(base, '.alexandria', `settings-state-${legacyKey}.json`);
      const legacyState = readLocalStateSync(legacyPath);
      if (legacyState) {
        existing = mergeLocalSettingsState(existing, legacyState, computer);
        matchedLegacy.push(legacyKey);
      } else if (fsSync.existsSync(path.join(base, '.alexandria', `known-folders-${legacyKey}.json`))) {
        legacyKnownFolders.push(legacyKey);
      }
    }
    if (existing) {
      const allMigrated = [...new Set([...matchedLegacy, ...legacyKnownFolders])].sort();
      const next = allMigrated.length ? { ...existing, migratedFrom: allMigrated } : existing;
      writeOwnSettingsStateSync(base, identity, next);
      pendingCache.delete(archiveKey(base));
      return Boolean(next.settled);
    }
  } else {
    const knownMigrated = new Set(Array.isArray(existing.migratedFrom) ? existing.migratedFrom : []);
    let dirty = existing.computer !== computer;
    for (const legacyKey of legacyLocalKeysFor(base)) {
      if (legacyKey === computer || knownMigrated.has(legacyKey)) continue;
      const hasLegacySettings = fsSync.existsSync(path.join(base, '.alexandria', `settings-state-${legacyKey}.json`));
      const hasLegacyFolders = fsSync.existsSync(path.join(base, '.alexandria', `known-folders-${legacyKey}.json`));
      if (hasLegacySettings || hasLegacyFolders) {
        knownMigrated.add(legacyKey);
        dirty = true;
      }
    }
    if (dirty) {
      writeOwnSettingsStateSync(base, identity, {
        ...existing,
        computer,
        ...(knownMigrated.size ? { migratedFrom: [...knownMigrated].sort() } : {}),
      });
    }
    return Boolean(existing.settled);
  }

  // Inspect any other settings-state-*.json markers (e.g. after app data reset or move-before-upgrade):
  // never settle early if another marker still records an unsettled arrival.
  let otherUnsettled = null;
  const alexDir = path.join(base, '.alexandria');
  let alexEntries = [];
  try { alexEntries = fsSync.readdirSync(alexDir, { withFileTypes: true }); } catch {}
  for (const e of alexEntries) {
    if (!e.isFile() || !e.name.startsWith('settings-state-') || !e.name.endsWith('.json')) continue;
    const st = readLocalStateSync(path.join(alexDir, e.name));
    if (st && st.settled !== true) {
      otherUnsettled = otherUnsettled ? mergeLocalSettingsState(otherUnsettled, st, computer) : st;
    }
  }

  const indexDb = path.join(base, '.alexandria', 'index.db');
  let hadPriorIndex = false;
  try { hadPriorIndex = fsSync.statSync(indexDb).isFile(); } catch {}

  const rules = inspectRulesDirSync(base);
  const meta = readArchiveMetaStateSync(base);
  const { hasAnyContent, hasArrivingSign, snapshot } = detectArrivingSignsSync(base);
  const now = Date.now();
  const nowIso = new Date(now).toISOString();

  let settled = false;
  if (rules.hasMainPlaceholderOrBad || meta.incomplete) {
    settled = false;
  } else if (rules.hasValidRules) {
    settled = true;
  } else if (meta.doc) {
    settled = countOf(meta.doc) === 0;
  } else if (otherUnsettled) {
    settled = false;
  } else if (hadPriorIndex) {
    // Archive already used on this computer under an earlier version (before this marker existed):
    // counts as settled immediately so a person upgrading is never held up.
    settled = true;
  } else if (!hasAnyContent || !hasArrivingSign) {
    // Wholly new archive or static local single-computer folder with no arriving signs.
    settled = true;
  }

  const migrated = legacyKnownFolders.length ? { migratedFrom: [...new Set(legacyKnownFolders)].sort() } : {};
  const state = settled
    ? { version: 1, computer, ...migrated, settled: true, at: nowIso }
    : {
        version: 1,
        computer,
        ...migrated,
        settled: false,
        firstSeenAt: typeof otherUnsettled?.firstSeenAt === 'number' ? Math.min(now, otherUnsettled.firstSeenAt) : now,
        lastChangedAt: Math.max(now, typeof otherUnsettled?.lastChangedAt === 'number' ? otherUnsettled.lastChangedAt : 0),
        snapshot,
      };
  writeOwnSettingsStateSync(base, identity, state);
  pendingCache.delete(archiveKey(base));
  return settled;
}

export async function noteArchiveOpening(archiveDir) {
  return noteArchiveOpeningSync(archiveDir);
}

/** Release in-memory cache for an archive when a server closes. */
export function clearArchiveOpening(archiveDir) {
  pendingCache.delete(archiveKey(archiveDir));
}

/**
 * Initialize `archive.json` at server startup ONLY when this computer actually holds
 * `privacy/exclusions.json` (never writes `count: 0` from a computer that has not received
 * the settings file). Always ensures the per-computer local marker is initialized.
 */
export async function initArchiveSettingsMark(archiveDir) {
  const base = path.resolve(archiveDir);
  noteArchiveOpeningSync(base);
  const rules = await inspectRulesDir(base);
  if (rules.hasMainPlaceholderOrBad) return;
  if (rules.hasValidRules) {
    await writeArchiveSettingsMark(base, rules.validCount, { createIfZero: true });
    const identity = localComputerIdentity();
    const cur = await readOwnSettingsState(base, identity);
    if (!cur?.settled) {
      await writeOwnSettingsState(base, identity, {
        ...(Array.isArray(cur?.migratedFrom) ? { migratedFrom: cur.migratedFrom } : {}),
        version: 1,
        computer: identity.key,
        settled: true,
        at: new Date().toISOString(),
      });
    }
  }
}

/**
 * Return `true` only when the archive's settings file (`privacy/exclusions.json`) is still arriving:
 * - `privacy/exclusions.json` is a cloud placeholder or half-written/unreadable;
 * - `archive.json` says `settings.count > 0` while `privacy/exclusions.json` is missing;
 * - `archive.json` itself is a cloud placeholder or half-written/unreadable;
 * - there is no `archive.json` and this computer's per-computer state marker is not yet settled
 *   (shared across every process on this computer; settles by itself once the archive structure
 *   stays unchanged for `settleWaitMs` of real wall-clock time with no placeholder in `privacy/`,
 *   without writing a `count: 0` `archive.json`).
 *
 * Uses only O(1) single-file / bounded checks and caches results between calls.
 */
export async function settingsPending(archiveDir) {
  const base = path.resolve(archiveDir);
  const key = archiveKey(base);
  const identity = localComputerIdentity();
  const { key: computer, persisted } = identity;
  const markerPath = path.join(base, '.alexandria', `settings-state-${computer}.json`);
  const ephStamp = !persisted
    ? JSON.stringify(ephemeralLocalStates.get(ephemeralStateKey(computer, base)) || null)
    : await statStamp(markerPath);
  const fp = [
    computer,
    persisted ? 'p' : 'e',
    ...(await Promise.all([
      statStamp(safeResolve(base, RULES_DIR)),
      statStamp(safeResolve(base, RULES_DIR, RULES_NAME)),
      statStamp(safeResolve(base, ARCHIVE_META_REL)),
    ])),
    ephStamp,
  ].join('|');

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
  if (rules.hasValidRules) {
    const cur = await readOwnSettingsState(base, identity);
    if (!cur?.settled) {
      await writeOwnSettingsState(base, identity, {
        ...(Array.isArray(cur?.migratedFrom) ? { migratedFrom: cur.migratedFrom } : {}),
        version: 1,
        computer,
        settled: true,
        at: new Date(now).toISOString(),
      });
    }
    return remember(false);
  }

  // 2. Inspect archive.json at root
  const meta = await readArchiveMetaState(base);
  if (meta.incomplete) return remember(true);
  if (meta.doc) {
    if (countOf(meta.doc) > 0) return remember(true);
    const cur = await readOwnSettingsState(base, identity);
    if (!cur?.settled) {
      await writeOwnSettingsState(base, identity, {
        ...(Array.isArray(cur?.migratedFrom) ? { migratedFrom: cur.migratedFrom } : {}),
        version: 1,
        computer,
        settled: true,
        at: new Date(now).toISOString(),
      });
    }
    return remember(false);
  }

  // 3. No exclusions.json and no archive.json: consult this computer's own marker.
  let local = await readOwnSettingsState(base, identity);
  if (!local) {
    noteArchiveOpeningSync(base);
    local = await readOwnSettingsState(base, identity);
  }
  if (local?.settled === true) return remember(false);

  // Not yet settled: check structural snapshot (ignoring preserved source mtimes).
  const { snapshot } = await detectArrivingSigns(base);
  if (rules.hasAnyPlaceholder || !local || local.snapshot !== snapshot) {
    const next = {
      ...(Array.isArray(local?.migratedFrom) ? { migratedFrom: local.migratedFrom } : {}),
      version: 1,
      computer,
      settled: false,
      firstSeenAt: typeof local?.firstSeenAt === 'number' ? local.firstSeenAt : now,
      lastChangedAt: now,
      snapshot,
    };
    await writeOwnSettingsState(base, identity, next);
    return remember(true);
  }

  const lastChangedAt = typeof local.lastChangedAt === 'number' ? local.lastChangedAt : now;
  if (now - lastChangedAt >= settleWaitMs) {
    // Quiet for the full wall-clock settle window with no placeholder in privacy/:
    // settle ONLY this computer's local marker (never write count: 0 into shared archive.json).
    await writeOwnSettingsState(base, identity, {
      ...(Array.isArray(local?.migratedFrom) ? { migratedFrom: local.migratedFrom } : {}),
      version: 1,
      computer,
      settled: true,
      at: new Date(now).toISOString(),
    });
    return remember(false);
  }

  return remember(true);
}
