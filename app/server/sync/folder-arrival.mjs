// Per-computer tracking of folders and files arriving from outside the app in a shared archive
// (`.alexandria/known-folders-<localKey>.json`).
// Shared across the main server, standalone connector processes, and restarts.
// Archives used on one computer keep exact existing behaviour (immediate no-op).
import crypto from 'node:crypto';
import fsSync from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';
import { setImmediate as nextTurn } from 'node:timers/promises';
import { atomicWriteJson, readJsonIfExists, safeResolve } from '../fs-atomic.mjs';
import { sameName } from '../notes/same-name.mjs';
import { localComputerIdentity, localMarkerKey, settingsPending } from './archive-meta.mjs';
import { detectCloudPlaceholder, isSyncTempFile, parseConflictFilename } from './names.mjs';
import { hasOtherComputerMark } from './shared.mjs';

const RULES_DIR = 'privacy';
const RULES_NAME = 'exclusions.json';
const DEFAULT_FOLDER_HOLD_MS = 10 * 60 * 1000; // 10 quiet minutes

let folderHoldMs = DEFAULT_FOLDER_HOLD_MS;

const isObject = (x) => Boolean(x) && typeof x === 'object' && !Array.isArray(x);

/** Override external arrival hold duration (used by tests). Pass null to reset to default. */
export function setExternalFolderHoldMs(ms) {
  folderHoldMs = typeof ms === 'number' && Number.isFinite(ms) && ms >= 0 ? ms : DEFAULT_FOLDER_HOLD_MS;
}

/** Path to this computer's local folder/file arrival state file for `archiveDir`. */
export function localFoldersStatePath(archiveDir) {
  const base = path.resolve(archiveDir);
  return path.join(base, '.alexandria', `known-folders-${localMarkerKey(base)}.json`);
}

function normalizeRel(raw) {
  return String(raw || '')
    .replace(/\\/g, '/')
    .replace(/^\/+|\/+$/g, '');
}

function ancestorFolderList(folderRel) {
  const norm = normalizeRel(folderRel);
  if (!norm || norm === '.') return [];
  const parts = norm.split('/').filter(Boolean);
  const out = [];
  for (let i = 1; i <= parts.length; i += 1) {
    out.push(parts.slice(0, i).join('/'));
  }
  return out;
}

/** Walk `memory/notes/` returning sorted POSIX `{ folders, files }`. */
export async function listNotePaths(archiveDir) {
  const root = safeResolve(archiveDir, 'memory', 'notes');
  const folders = [];
  const files = [];
  async function walk(dir, rel) {
    const entries = await fs.readdir(dir, { withFileTypes: true }).catch((err) => {
      if (err && (err.code === 'ENOENT' || err.code === 'ENOTDIR')) return [];
      throw err;
    });
    for (const e of entries) {
      if (e.name.startsWith('.') && !e.name.endsWith('.icloud')) continue;
      if (e.isFile() && isSyncTempFile(e.name)) continue;
      const next = rel ? `${rel}/${e.name}` : e.name;
      if (e.isDirectory()) {
        folders.push(next);
        await walk(path.join(dir, e.name), next);
      } else if (e.isFile()) {
        files.push(next);
      }
    }
  }
  await walk(root, '');
  return { folders: folders.sort(), files: files.sort() };
}

/** List all subfolder relative paths inside `memory/notes/` (sorted, POSIX). */
export async function listNoteFolders(archiveDir) {
  return (await listNotePaths(archiveDir)).folders;
}

function isRulesCopyName(name, beside) {
  if (name === RULES_NAME) return true;
  if (!name.toLowerCase().endsWith('.json')) return false;
  let cur = name;
  for (let i = 0; i < 8; i += 1) {
    const parsed = parseConflictFilename(cur, beside, { allowAmbiguous: true });
    if (!parsed || !parsed.originalName || parsed.originalName === cur) return false;
    cur = parsed.originalName;
    if (cur === RULES_NAME) return true;
  }
  return false;
}

/**
 * Compute a deterministic fingerprint of `privacy/exclusions.json` (and any conflict copies
 * beside it) without relying solely on preserved source timestamps.
 */
export async function inspectRulesSig(base) {
  const privDir = safeResolve(base, RULES_DIR);
  const entries = await fs.readdir(privDir, { withFileTypes: true }).catch(() => []);
  const fileNames = entries.filter((e) => e.isFile()).map((e) => e.name).sort();
  const beside = fileNames.includes(RULES_NAME) ? fileNames : [...fileNames, RULES_NAME];
  const parts = [];
  let exists = false;
  let maxUpdatedMs = 0;

  for (const name of fileNames) {
    const abs = path.join(privDir, name);
    const st = await fs.stat(abs).catch(() => null);
    const placeholder = detectCloudPlaceholder(name, st);
    if (placeholder && placeholder.originalName.toLowerCase() === RULES_NAME) {
      return { ready: false, exists: false, sig: '', maxUpdatedMs: 0 };
    }
    if (!isRulesCopyName(name, beside)) continue;
    try {
      const buf = await fs.readFile(abs);
      const text = buf.toString('utf8').replace(/^\uFEFF/, '');
      const parsed = JSON.parse(text);
      const updatedMs = typeof parsed?.updated === 'string' ? Date.parse(parsed.updated) : NaN;
      const fileTimeMs = Number.isFinite(updatedMs) ? updatedMs : (st ? st.mtimeMs : 0);
      if (fileTimeMs > maxUpdatedMs) maxUpdatedMs = fileTimeMs;
      const h = crypto.createHash('sha256').update(buf).digest('hex').slice(0, 16);
      parts.push(`${name}:${buf.length}:${st ? Math.floor(st.mtimeMs) : 0}:${h}`);
      exists = true;
    } catch {
      if (name === RULES_NAME) return { ready: false, exists: false, sig: '', maxUpdatedMs: 0 };
    }
  }

  if (!exists) return { ready: true, exists: false, sig: 'none', maxUpdatedMs: 0 };
  const sig = crypto.createHash('sha256').update(parts.join('\n')).digest('hex').slice(0, 16);
  return { ready: true, exists: true, sig, maxUpdatedMs };
}

/** Return true when any proper ancestor folder of normalized `relKey` is in `folderKeySet`. */
function hasAncestorInSet(relKey, folderKeySet) {
  if (!folderKeySet.size) return false;
  let slash = relKey.indexOf('/');
  while (slash !== -1) {
    if (folderKeySet.has(relKey.slice(0, slash))) return true;
    slash = relKey.indexOf('/', slash + 1);
  }
  return false;
}

/**
 * Structural snapshot of a folder inside `memory/notes/` using already-walked paths and
 * synchronous stat calls (never re-walking the tree or relying on preserved source mtimes).
 */
async function folderSnapshotFromLists(notesRoot, folderRel, folderPrefix, childFolders, childFiles, preStats = null) {
  const parts = [];
  let hasPlaceholder = false;
  let maxMtimeMs = 0;
  const prefixLen = folderPrefix.length;

  for (const sub of childFolders) {
    parts.push(`d:${sub.slice(prefixLen)}`);
  }
  let count = 0;
  for (const file of childFiles) {
    const rel = file.slice(prefixLen);
    let st = preStats?.get(file) || null;
    if (!st) {
      if (count > 0 && count % 256 === 0) await nextTurn();
      count += 1;
      try { st = fsSync.statSync(path.join(notesRoot, file), { throwIfNoEntry: false }); } catch {}
    }
    if (detectCloudPlaceholder(path.posix.basename(rel), st)) hasPlaceholder = true;
    if (st && typeof st.mtimeMs === 'number' && st.mtimeMs > maxMtimeMs) maxMtimeMs = st.mtimeMs;
    parts.push(`f:${rel}:${st ? st.size : -1}`);
  }

  parts.sort();
  const snapshot = crypto.createHash('sha256').update(parts.join('\n')).digest('hex').slice(0, 16);
  return { snapshot, hasPlaceholder, maxMtimeMs: Math.floor(maxMtimeMs) };
}

function fileSnapshotSync(notesRoot, fileRel, preStats = null) {
  let st = preStats?.get(fileRel) || null;
  if (!st) {
    const abs = path.join(notesRoot, fileRel);
    try { st = fsSync.statSync(abs, { throwIfNoEntry: false }); } catch {}
  }
  const hasPlaceholder = Boolean(detectCloudPlaceholder(path.posix.basename(fileRel), st));
  const mtimeMs = st && typeof st.mtimeMs === 'number' ? Math.floor(st.mtimeMs) : 0;
  return { size: st ? st.size : -1, hasPlaceholder, mtimeMs };
}

const stateCache = new Map(); // statePath -> { stamp, raw }

function statStampSync(filePath) {
  try {
    const st = fsSync.statSync(filePath, { throwIfNoEntry: false });
    if (!st || !st.isFile()) return null;
    return `${st.ino}:${st.size}:${st.mtimeMs}:${st.ctimeMs}`;
  } catch {
    return null;
  }
}

function cloneState(raw) {
  return {
    version: 1,
    sharedSeen: Boolean(raw.sharedSeen),
    known: [...raw.known],
    arrived: { ...raw.arrived },
    knownFiles: raw.knownFiles === null ? null : [...raw.knownFiles],
    arrivedFiles: { ...raw.arrivedFiles },
  };
}

function normalizeParsedState(raw) {
  if (!isObject(raw)) return null;
  const known = Array.isArray(raw.known) ? raw.known.filter((x) => typeof x === 'string' && x) : [];
  const arrived = isObject(raw.arrived) ? { ...raw.arrived } : {};
  const hasKnownFiles = Array.isArray(raw.knownFiles);
  const knownFiles = hasKnownFiles ? raw.knownFiles.filter((x) => typeof x === 'string' && x) : null;
  const arrivedFiles = isObject(raw.arrivedFiles) ? { ...raw.arrivedFiles } : {};
  return {
    version: 1,
    sharedSeen: Boolean(raw.sharedSeen),
    known,
    arrived,
    knownFiles,
    arrivedFiles,
  };
}

async function readState(statePath) {
  const stamp = statStampSync(statePath);
  if (!stamp) {
    stateCache.delete(statePath);
    return null;
  }
  const hit = stateCache.get(statePath);
  if (hit && hit.stamp === stamp) return cloneState(hit.raw);
  const raw = await readJsonIfExists(statePath, null).catch(() => null);
  const parsed = normalizeParsedState(raw);
  if (!parsed) {
    stateCache.delete(statePath);
    return null;
  }
  stateCache.set(statePath, { stamp, raw: parsed });
  return cloneState(parsed);
}

async function writeState(statePath, state) {
  const payload = {
    version: 1,
    sharedSeen: Boolean(state.sharedSeen),
    known: [...new Set(state.known)].sort(),
    arrived: state.arrived || {},
    knownFiles: [...new Set(state.knownFiles || [])].sort(),
    arrivedFiles: state.arrivedFiles || {},
  };
  try {
    await atomicWriteJson(statePath, payload);
    const stamp = statStampSync(statePath);
    if (stamp) stateCache.set(statePath, { stamp, raw: payload });
    else stateCache.delete(statePath);
  } catch {
    stateCache.delete(statePath);
    // Non-fatal on read-only paths.
  }
}

function isUnderFolderSet(rel, folderKeySet) {
  if (!folderKeySet.size) return false;
  const norm = normalizeRel(rel);
  if (!norm || norm === '.') return false;
  for (const anc of ancestorFolderList(norm)) {
    if (folderKeySet.has(sameName(anc))) return true;
  }
  return false;
}

function isFileUnderFolderSet(fileRel, folderKeySet) {
  if (!folderKeySet.size) return false;
  const norm = normalizeRel(fileRel);
  if (!norm || !norm.includes('/')) return false;
  return isUnderFolderSet(path.posix.dirname(norm), folderKeySet);
}

function mergeArrivedEntry(a, b) {
  if (!a) return { ...b };
  if (!b) return { ...a };
  const aFirst = typeof a.firstSeenAt === 'number' ? a.firstSeenAt : Infinity;
  const bFirst = typeof b.firstSeenAt === 'number' ? b.firstSeenAt : Infinity;
  const aLast = typeof a.lastChangedAt === 'number' ? a.lastChangedAt : -1;
  const bLast = typeof b.lastChangedAt === 'number' ? b.lastChangedAt : -1;
  const newer = bLast >= aLast ? b : a;
  const firstSeenAt = Math.min(aFirst, bFirst);
  const lastChangedAt = Math.max(aLast, bLast);
  return {
    ...newer,
    ...(Number.isFinite(firstSeenAt) ? { firstSeenAt } : {}),
    ...(lastChangedAt >= 0 ? { lastChangedAt } : {}),
  };
}

const ephemeralFolderStates = new Map(); // `${computer}|${archiveKey}` -> in-memory state when appDataDir is unwritable

function folderArchiveKey(base) {
  const resolved = path.resolve(base);
  return process.platform === 'win32' ? resolved.toLowerCase() : resolved;
}

function ephemeralFolderKey(computer, base) {
  return `${computer}|${folderArchiveKey(base)}`;
}

async function writeOwnState(base, identity, state) {
  const clean = {
    version: 1,
    sharedSeen: Boolean(state.sharedSeen),
    known: [...new Set(state.known || [])].sort(),
    arrived: state.arrived || {},
    knownFiles: state.knownFiles === null ? null : [...new Set(state.knownFiles || [])].sort(),
    arrivedFiles: state.arrivedFiles || {},
  };
  if (!identity.persisted) {
    ephemeralFolderStates.set(ephemeralFolderKey(identity.key, base), clean);
    return;
  }
  await writeState(path.join(base, '.alexandria', `known-folders-${identity.key}.json`), clean);
}

/**
 * Collect the plain UNION of what every `known-folders-*.json` file on disk is still waiting
 * for (`arrived` and `arrivedFiles`, legacy markers and newer lists alike), plus `sharedSeen`.
 * Another list's `known` / `knownFiles` never retires an item here.
 */
async function collectHeldFromOtherFiles(base) {
  const alexDir = path.join(base, '.alexandria');
  const entries = await fs.readdir(alexDir, { withFileTypes: true }).catch(() => []);
  const arrivedMap = new Map();
  const arrivedFileMap = new Map();
  let sharedSeen = false;
  let foundAny = false;

  for (const e of entries) {
    if (!e.isFile() || !e.name.startsWith('known-folders-') || !e.name.endsWith('.json')) continue;
    const other = await readState(path.join(alexDir, e.name));
    if (!other) continue;
    foundAny = true;
    if (other.sharedSeen) sharedSeen = true;
    for (const [k, v] of Object.entries(other.arrived || {})) {
      if (!isObject(v)) continue;
      const normKey = sameName(k);
      const prev = arrivedMap.get(normKey);
      arrivedMap.set(normKey, prev ? { rel: prev.rel, entry: mergeArrivedEntry(prev.entry, v) } : { rel: k, entry: { ...v } });
    }
    for (const [k, v] of Object.entries(other.arrivedFiles || {})) {
      if (!isObject(v)) continue;
      const normKey = sameName(k);
      const prev = arrivedFileMap.get(normKey);
      arrivedFileMap.set(normKey, prev ? { rel: prev.rel, entry: mergeArrivedEntry(prev.entry, v) } : { rel: k, entry: { ...v } });
    }
  }

  if (!foundAny) return null;
  const arrived = Object.fromEntries([...arrivedMap.values()].map(({ rel, entry }) => [rel, entry]));
  const arrivedFiles = Object.fromEntries([...arrivedFileMap.values()].map(({ rel, entry }) => [rel, entry]));
  return { sharedSeen, arrived, arrivedFiles };
}

async function buildInitialStateWithHeld(base, held, sharedNow, { emptyKnown = false } = {}) {
  const arrived = held?.arrived ? { ...held.arrived } : {};
  const arrivedFiles = held?.arrivedFiles ? { ...held.arrivedFiles } : {};
  if (emptyKnown) {
    return {
      version: 1,
      sharedSeen: Boolean(sharedNow || held?.sharedSeen),
      known: [],
      arrived,
      knownFiles: [],
      arrivedFiles,
    };
  }
  const arrivedKeys = new Set(Object.keys(arrived).map(sameName));
  const arrivedFileKeys = new Set(Object.keys(arrivedFiles).map(sameName));
  const { folders, files } = await listNotePaths(base);
  return {
    version: 1,
    sharedSeen: Boolean(sharedNow || held?.sharedSeen),
    known: folders.filter((f) => !isUnderFolderSet(f, arrivedKeys)),
    arrived,
    knownFiles: files.filter((f) => !arrivedFileKeys.has(sameName(f)) && !isFileUnderFolderSet(f, arrivedKeys)),
    arrivedFiles,
  };
}

/**
 * Read this installation's `known-folders-<key>.json` (or in-memory state when the app data
 * folder is unwritable). If this installation has no list of its own yet:
 * - For read-only checks (`materialize: false`), returns the plain union of held `arrived` /
 *   `arrivedFiles` and `sharedSeen` across all existing `known-folders-*.json` files without writing.
 * - For state-writing operations (`materialize: true`), takes the plain union of held `arrived` /
 *   `arrivedFiles` across all existing lists; on a writable installation treats other paths on disk
 *   as known so open notes stay open, while on an unwritable app data folder on a shared library
 *   leaves `known` empty so nothing is taken from another computer's list.
 */
async function readOrMigrateState(base, { materialize = false, sharedNow = false } = {}) {
  const identity = localComputerIdentity();
  const { key: computer, persisted } = identity;

  const existing = persisted
    ? await readState(path.join(base, '.alexandria', `known-folders-${computer}.json`))
    : ephemeralFolderStates.get(ephemeralFolderKey(computer, base)) || null;
  if (existing) {
    return { identity, state: existing };
  }

  const held = await collectHeldFromOtherFiles(base);

  if (!materialize) {
    if (!held) return { identity, state: null };
    return {
      identity,
      state: {
        version: 1,
        sharedSeen: held.sharedSeen,
        known: [],
        arrived: held.arrived,
        knownFiles: [],
        arrivedFiles: held.arrivedFiles,
      },
    };
  }

  if (!held) return { identity, state: null };
  const emptyKnown = !persisted && Boolean(sharedNow || held.sharedSeen);
  const initial = await buildInitialStateWithHeld(base, held, sharedNow, { emptyKnown });
  await writeOwnState(base, identity, initial);
  return { identity, state: initial };
}

/**
 * Return true when this archive has been seen to be shared with another computer
 * (either another computer's mark is present now, or this computer previously recorded
 * `sharedSeen: true` in its local folder state).
 */
export async function isArchiveSeenShared(archiveDir) {
  if (!archiveDir) return false;
  const base = path.resolve(archiveDir);
  if (await hasOtherComputerMark(base)) return true;
  const { state } = await readOrMigrateState(base);
  return Boolean(state?.sharedSeen);
}

/**
 * Advance `rulesSig` on held arrived folders and files whose recorded `rulesSig` matches `prevSig`,
 * so a purely local write to `privacy/exclusions.json` on this computer never falsely
 * releases a folder or file waiting for settings from another computer.
 */
export async function noteOwnRulesWrite(archiveDir, prevSig) {
  if (!archiveDir || !prevSig) return;
  const base = path.resolve(archiveDir);
  const { identity, state } = await readOrMigrateState(base, { materialize: true });
  if (!state) return;
  const hasArrivedFolders = Object.keys(state.arrived).length > 0;
  const hasArrivedFiles = Object.keys(state.arrivedFiles).length > 0;
  if (!hasArrivedFolders && !hasArrivedFiles) return;

  const after = await inspectRulesSig(base);
  if (!after.ready || after.sig === prevSig) return;

  let dirty = false;
  for (const [k, entry] of Object.entries(state.arrived)) {
    if (entry && entry.rulesSig === prevSig) {
      state.arrived[k] = { ...entry, rulesSig: after.sig };
      dirty = true;
    }
  }
  for (const [k, entry] of Object.entries(state.arrivedFiles)) {
    if (entry && entry.rulesSig === prevSig) {
      state.arrivedFiles[k] = { ...entry, rulesSig: after.sig };
      dirty = true;
    }
  }
  if (dirty) {
    await writeOwnState(base, identity, state);
  }
}

/**
 * Explicitly release folder(s) (plus any waiting descendant folders and files inside them)
 * from `arrived` into `known` when the person on this computer sets an explicit rule on them.
 * Passing `''` or `'.'` releases all waiting arrived folders and files under `memory/notes/`.
 */
export async function releaseArrivedFolders(archiveDir, folderRelList) {
  if (!archiveDir) return;
  const rawList = Array.isArray(folderRelList) ? folderRelList : [folderRelList];
  let releaseAll = false;
  const list = [];
  for (const item of rawList) {
    if (item === null || item === undefined) continue;
    const norm = normalizeRel(item);
    if (!norm || norm === '.') {
      releaseAll = true;
    } else {
      list.push(norm);
    }
  }
  if (!releaseAll && !list.length) return;
  const base = path.resolve(archiveDir);
  const { identity, state } = await readOrMigrateState(base, { materialize: true });
  if (!state) return;

  const targetKeys = new Set(list.map(sameName));
  const matchesFolder = (key) => releaseAll || targetKeys.has(key) || hasAncestorInSet(key, targetKeys);
  const matchesFile = (key) => releaseAll || hasAncestorInSet(key, targetKeys);

  const knownKeys = new Set(state.known.map(sameName));
  if (!state.knownFiles) state.knownFiles = [];
  const knownFileKeys = new Set(state.knownFiles.map(sameName));

  let dirty = false;
  for (const arrKey of Object.keys(state.arrived)) {
    const k = sameName(arrKey);
    if (!matchesFolder(k)) continue;
    delete state.arrived[arrKey];
    if (!knownKeys.has(k)) {
      state.known.push(arrKey);
      knownKeys.add(k);
    }
    dirty = true;
  }
  for (const arrFile of Object.keys(state.arrivedFiles)) {
    const fk = sameName(arrFile);
    if (!matchesFile(fk)) continue;
    delete state.arrivedFiles[arrFile];
    if (!knownFileKeys.has(fk)) {
      state.knownFiles.push(arrFile);
      knownFileKeys.add(fk);
    }
    dirty = true;
  }

  // Also record any currently-present descendant folders/files under the opened folder(s)
  // that arrived on disk before `heldExternalPaths` had seen them.
  const { folders: currentFolders, files: currentFiles } = await listNotePaths(base);
  for (const folder of currentFolders) {
    const k = sameName(folder);
    if (knownKeys.has(k) || !matchesFolder(k)) continue;
    state.known.push(folder);
    knownKeys.add(k);
    dirty = true;
  }
  for (const file of currentFiles) {
    const fk = sameName(file);
    if (knownFileKeys.has(fk) || !matchesFile(fk)) continue;
    state.knownFiles.push(file);
    knownFileKeys.add(fk);
    dirty = true;
  }

  if (dirty) {
    await writeOwnState(base, identity, state);
  }
}

/**
 * Explicitly release file(s) from `arrivedFiles` into `knownFiles` when the person on this
 * computer sets an explicit rule on them.
 */
export async function releaseArrivedFiles(archiveDir, fileRelList) {
  if (!archiveDir) return;
  const list = (Array.isArray(fileRelList) ? fileRelList : [fileRelList])
    .map(normalizeRel)
    .filter((f) => f && f !== '.');
  if (!list.length) return;
  const base = path.resolve(archiveDir);
  const { identity, state } = await readOrMigrateState(base, { materialize: true });
  if (!state || !Object.keys(state.arrivedFiles).length) return;

  const targetKeys = new Set(list.map(sameName));
  if (!state.knownFiles) state.knownFiles = [];
  const knownFileKeys = new Set(state.knownFiles.map(sameName));
  let dirty = false;
  for (const arrFile of Object.keys(state.arrivedFiles)) {
    const k = sameName(arrFile);
    if (!targetKeys.has(k)) continue;
    delete state.arrivedFiles[arrFile];
    if (!knownFileKeys.has(k)) {
      state.knownFiles.push(arrFile);
      knownFileKeys.add(k);
    }
    dirty = true;
  }
  if (dirty) {
    await writeOwnState(base, identity, state);
  }
}

/**
 * Return true when `folderRel` (or any of its ancestor folders) is currently recorded in
 * `arrived` (waiting for updated settings or quiet window) on this computer.
 */
export async function isFolderHeldArrived(archiveDir, folderRel) {
  if (!archiveDir || !folderRel) return false;
  const base = path.resolve(archiveDir);
  const { state } = await readOrMigrateState(base);
  if (!state || !state.arrived) return false;
  const arrivedKeys = new Set(Object.keys(state.arrived).map(sameName));
  if (!arrivedKeys.size) return false;
  for (const anc of ancestorFolderList(folderRel)) {
    if (arrivedKeys.has(sameName(anc))) return true;
  }
  return false;
}

/**
 * Return true when `fileRel` (or any of its ancestor folders) is currently held waiting
 * for updated settings or quiet window on this computer.
 */
export async function isFileHeldArrived(archiveDir, fileRel) {
  if (!archiveDir || !fileRel) return false;
  const norm = normalizeRel(fileRel);
  if (!norm || norm === '.') return false;
  const base = path.resolve(archiveDir);
  const { state } = await readOrMigrateState(base);
  if (!state) return false;
  const fileKey = sameName(norm);
  if (Object.keys(state.arrivedFiles).some((k) => sameName(k) === fileKey)) return true;
  if (norm.includes('/')) {
    const arrivedKeys = new Set(Object.keys(state.arrived).map(sameName));
    if (arrivedKeys.size) {
      for (const anc of ancestorFolderList(path.posix.dirname(norm))) {
        if (arrivedKeys.has(sameName(anc))) return true;
      }
    }
  }
  return false;
}

function filterFilesOutsideArrived(files, state) {
  const arrivedKeys = new Set(Object.keys(state.arrived || {}).map(sameName));
  const arrivedFileKeys = new Set(Object.keys(state.arrivedFiles || {}).map(sameName));
  return files.filter((f) => !arrivedFileKeys.has(sameName(f)) && !isFileUnderFolderSet(f, arrivedKeys));
}

async function adoptSharedTransition(base, state, prewalkedFolders = null, prewalkedFiles = null) {
  const held = await collectHeldFromOtherFiles(base);
  if (held) {
    const curArr = new Map(Object.keys(state.arrived || {}).map((k) => [sameName(k), k]));
    for (const [k, v] of Object.entries(held.arrived || {})) {
      const nk = sameName(k);
      const existingKey = curArr.get(nk);
      if (existingKey) state.arrived[existingKey] = mergeArrivedEntry(state.arrived[existingKey], v);
      else {
        state.arrived[k] = { ...v };
        curArr.set(nk, k);
      }
    }
    const curArrF = new Map(Object.keys(state.arrivedFiles || {}).map((k) => [sameName(k), k]));
    for (const [k, v] of Object.entries(held.arrivedFiles || {})) {
      const nk = sameName(k);
      const existingKey = curArrF.get(nk);
      if (existingKey) state.arrivedFiles[existingKey] = mergeArrivedEntry(state.arrivedFiles[existingKey], v);
      else {
        state.arrivedFiles[k] = { ...v };
        curArrF.set(nk, k);
      }
    }
  }
  const { folders, files } =
    prewalkedFolders && prewalkedFiles
      ? { folders: prewalkedFolders, files: prewalkedFiles }
      : await listNotePaths(base);
  const arrivedKeys = new Set(Object.keys(state.arrived || {}).map(sameName));
  const arrivedFileKeys = new Set(Object.keys(state.arrivedFiles || {}).map(sameName));
  const knownKeys = new Set((state.known || []).map(sameName));
  for (const f of folders) {
    const k = sameName(f);
    if (!knownKeys.has(k) && !isUnderFolderSet(f, arrivedKeys)) {
      state.known.push(f);
      knownKeys.add(k);
    }
  }
  if (!Array.isArray(state.knownFiles)) state.knownFiles = [];
  const knownFileKeys = new Set(state.knownFiles.map(sameName));
  for (const f of files) {
    const k = sameName(f);
    if (!knownFileKeys.has(k) && !arrivedFileKeys.has(k) && !isFileUnderFolderSet(f, arrivedKeys)) {
      state.knownFiles.push(f);
      knownFileKeys.add(k);
    }
  }
  state.sharedSeen = true;
}

/**
 * Initialize this computer's local known folders and files state once settings are settled.
 * Never overwrites an existing state file, so arrived folders and files stay held across restarts.
 */
export async function initKnownFolders(archiveDir) {
  if (!archiveDir) return;
  const base = path.resolve(archiveDir);
  const sharedNow = await hasOtherComputerMark(base);
  if (await settingsPending(base).catch(() => true)) return;
  const { identity, state: existing } = await readOrMigrateState(base, { materialize: true, sharedNow });
  if (existing) {
    let dirty = false;
    if (sharedNow && !existing.sharedSeen) {
      await adoptSharedTransition(base, existing);
      dirty = true;
    }
    if (existing.knownFiles === null) {
      const { files } = await listNotePaths(base);
      existing.knownFiles = filterFilesOutsideArrived(files, existing);
      dirty = true;
    }
    if (dirty) await writeOwnState(base, identity, existing);
    return;
  }
  const initial = await buildInitialStateWithHeld(base, null, sharedNow);
  await writeOwnState(base, identity, initial);
}

/**
 * Record folder(s) and/or file(s) newly created, imported, or moved by this app on this computer
 * as immediately known (so in-app writes never wait on this computer). Never removes an existing
 * arrived hold on a folder or file that already existed on disk.
 */
export async function noteOwnAppPaths(archiveDir, { folders = [], files = [] } = {}) {
  if (!archiveDir) return;
  const base = path.resolve(archiveDir);
  const folderList = (Array.isArray(folders) ? folders : [folders])
    .map(normalizeRel)
    .filter((f) => f && f !== '.');
  const fileList = (Array.isArray(files) ? files : [files])
    .map(normalizeRel)
    .filter((f) => f && f !== '.');
  if (!folderList.length && !fileList.length) return;

  const sharedNow = await hasOtherComputerMark(base);
  let { identity, state } = await readOrMigrateState(base, { materialize: true, sharedNow });
  if (!state) {
    state = await buildInitialStateWithHeld(base, null, sharedNow);
  } else if (state.knownFiles === null) {
    const existing = await listNotePaths(base);
    state.knownFiles = filterFilesOutsideArrived(existing.files, state);
  }

  const knownKeys = new Set(state.known.map(sameName));
  const arrivedKeys = new Set(Object.keys(state.arrived).map(sameName));
  const knownFileKeys = new Set(state.knownFiles.map(sameName));
  const arrivedFileKeys = new Set(Object.keys(state.arrivedFiles).map(sameName));
  let dirty = false;

  for (const folder of folderList) {
    const key = sameName(folder);
    if (arrivedKeys.has(key)) continue;
    if (!knownKeys.has(key)) {
      state.known.push(folder);
      knownKeys.add(key);
      dirty = true;
    }
  }
  for (const file of fileList) {
    const key = sameName(file);
    if (arrivedFileKeys.has(key)) continue;
    if (!knownFileKeys.has(key)) {
      state.knownFiles.push(file);
      knownFileKeys.add(key);
      dirty = true;
    }
  }
  if (dirty) {
    await writeOwnState(base, identity, state);
  }
}

export async function noteOwnAppFolder(archiveDir, folderRelOrList) {
  return noteOwnAppPaths(archiveDir, { folders: folderRelOrList });
}

export async function noteOwnAppFile(archiveDir, fileRelOrList) {
  return noteOwnAppPaths(archiveDir, { files: fileRelOrList });
}

/**
 * Return `{ folders, files }` inside `memory/notes/` that arrived from outside this app
 * on a shared archive and are still waiting for updated settings (`privacy/exclusions.json`)
 * or for the quiet window (default 10 minutes with nothing new in the item or rules).
 *
 * Single-computer archives return `{ folders: [], files: [] }` immediately without scanning.
 */
export async function heldExternalPaths(archiveDir, rulesDoc, accessFn, prewalked = null) {
  if (!archiveDir) return { folders: [], files: [] };
  const base = path.resolve(archiveDir);
  const sharedNow = Boolean(rulesDoc?.sharedNotesClosedOnce || (await hasOtherComputerMark(base)));
  const preview = await readOrMigrateState(base);
  const shared = Boolean(sharedNow || preview.state?.sharedSeen);
  if (!shared) return { folders: [], files: [] };

  let { identity, state } = await readOrMigrateState(base, { materialize: true, sharedNow: true });
  const preStats = prewalked?.fileStats || null;
  const { folders: currentFolders, files: currentFiles } = prewalked
    ? { folders: prewalked.folders, files: prewalked.files }
    : await listNotePaths(base);
  if (!state) {
    await writeOwnState(base, identity, {
      version: 1,
      sharedSeen: true,
      known: currentFolders,
      arrived: {},
      knownFiles: currentFiles,
      arrivedFiles: {},
    });
    return { folders: [], files: [] };
  }

  let dirty = false;
  if (!state.sharedSeen) {
    await adoptSharedTransition(base, state, currentFolders, currentFiles);
    dirty = true;
  }
  if (state.knownFiles === null) {
    state.knownFiles = filterFilesOutsideArrived(currentFiles, state);
    dirty = true;
  }

  const currentFolderKeys = new Array(currentFolders.length);
  const currentFolderByKey = new Map();
  for (let i = 0; i < currentFolders.length; i += 1) {
    const k = sameName(currentFolders[i]);
    currentFolderKeys[i] = k;
    currentFolderByKey.set(k, currentFolders[i]);
  }
  const currentFileKeys = new Array(currentFiles.length);
  const currentFileByKey = new Map();
  for (let i = 0; i < currentFiles.length; i += 1) {
    const k = sameName(currentFiles[i]);
    currentFileKeys[i] = k;
    currentFileByKey.set(k, currentFiles[i]);
  }

  // Prune deleted folders and files so future arrivals with the same path are checked anew.
  const prunedKnown = [];
  const knownKeys = new Set();
  for (const f of state.known) {
    const k = sameName(f);
    if (currentFolderByKey.has(k)) {
      prunedKnown.push(f);
      knownKeys.add(k);
    }
  }
  if (prunedKnown.length !== state.known.length) {
    state.known = prunedKnown;
    dirty = true;
  }

  const arrivedFolderByKey = new Map();
  for (const arrFolder of Object.keys(state.arrived)) {
    const k = sameName(arrFolder);
    if (!currentFolderByKey.has(k)) {
      delete state.arrived[arrFolder];
      dirty = true;
    } else {
      arrivedFolderByKey.set(k, arrFolder);
    }
  }

  const prunedKnownFiles = [];
  const knownFileKeys = new Set();
  for (const f of state.knownFiles) {
    const k = sameName(f);
    if (currentFileByKey.has(k)) {
      prunedKnownFiles.push(f);
      knownFileKeys.add(k);
    }
  }
  if (prunedKnownFiles.length !== state.knownFiles.length) {
    state.knownFiles = prunedKnownFiles;
    dirty = true;
  }

  const arrivedFileByKey = new Map();
  for (const arrFile of Object.keys(state.arrivedFiles)) {
    const k = sameName(arrFile);
    if (!currentFileByKey.has(k)) {
      delete state.arrivedFiles[arrFile];
      dirty = true;
    } else {
      arrivedFileByKey.set(k, arrFile);
    }
  }

  const ownFolderRuleKeys = new Set(
    [...(rulesDoc?.items || []), ...(rulesDoc?.allow || [])]
      .filter((x) => typeof x?.ref === 'string' && x.ref.startsWith('note-folder:'))
      .map((x) => sameName(x.ref.slice('note-folder:'.length)))
  );
  const ownFileRuleKeys = new Set(
    [...(rulesDoc?.items || []), ...(rulesDoc?.allow || [])]
      .filter((x) => typeof x?.ref === 'string' && x.ref.startsWith('note:'))
      .map((x) => sameName(x.ref.slice('note:'.length)))
  );

  const hasClosedItem = (rulesDoc?.items || []).length > 0;
  const rulesState = await inspectRulesSig(base);
  const notesRoot = safeResolve(base, 'memory', 'notes');
  const now = Date.now();
  const heldFolders = [];
  const heldFolderKeys = new Set();
  const releasedFolderKeys = new Set();

  // Lazily index descendant paths per folder only when there is an un-known folder to snapshot.
  let folderDescendantFolders = null;
  let folderDescendantFiles = null;
  const ensureFolderIndex = () => {
    if (folderDescendantFolders) return;
    folderDescendantFolders = new Map();
    folderDescendantFiles = new Map();
    const pushAncestors = (map, relKey, relPath) => {
      let slash = relKey.indexOf('/');
      while (slash !== -1) {
        const anc = relKey.slice(0, slash);
        let list = map.get(anc);
        if (!list) {
          list = [];
          map.set(anc, list);
        }
        list.push(relPath);
        slash = relKey.indexOf('/', slash + 1);
      }
    };
    for (let i = 0; i < currentFolders.length; i += 1) {
      pushAncestors(folderDescendantFolders, currentFolderKeys[i], currentFolders[i]);
    }
    for (let i = 0; i < currentFiles.length; i += 1) {
      pushAncestors(folderDescendantFiles, currentFileKeys[i], currentFiles[i]);
    }
  };

  // 1. Folders arriving from outside
  for (let i = 0; i < currentFolders.length; i += 1) {
    const folder = currentFolders[i];
    const key = currentFolderKeys[i];
    if (knownKeys.has(key)) continue;

    if (ownFolderRuleKeys.has(key)) {
      state.known.push(folder);
      knownKeys.add(key);
      const prevArrKey = arrivedFolderByKey.get(key);
      if (prevArrKey !== undefined) {
        delete state.arrived[prevArrKey];
        arrivedFolderByKey.delete(key);
        releasedFolderKeys.add(key);
      }
      dirty = true;
      continue;
    }

    if (typeof accessFn === 'function' && !accessFn(folder, { isFolder: true }).allowed) {
      continue;
    }

    const arrKey = arrivedFolderByKey.get(key) ?? null;
    const entry = arrKey !== null ? state.arrived[arrKey] : null;
    ensureFolderIndex();
    const { snapshot, hasPlaceholder, maxMtimeMs } = await folderSnapshotFromLists(
      notesRoot,
      folder,
      `${folder}/`,
      folderDescendantFolders.get(key) || [],
      folderDescendantFiles.get(key) || [],
      preStats
    );

    if (!entry) {
      state.arrived[folder] = {
        firstSeenAt: now,
        lastChangedAt: now,
        itemMtimeMs: maxMtimeMs,
        rulesSig: rulesState.sig,
        snapshot,
      };
      arrivedFolderByKey.set(key, folder);
      dirty = true;
      heldFolders.push(folder);
      heldFolderKeys.add(key);
      continue;
    }

    const minRulesMs = Math.max(
      typeof entry.firstSeenAt === 'number' ? entry.firstSeenAt : 0,
      typeof entry.itemMtimeMs === 'number' ? entry.itemMtimeMs : 0
    );
    const rulesChangedSig = rulesState.ready && rulesState.exists && rulesState.sig !== entry.rulesSig;
    const rulesUpdated = rulesChangedSig && rulesState.maxUpdatedMs >= minRulesMs;
    if (rulesUpdated && !hasPlaceholder) {
      state.known.push(folder);
      knownKeys.add(key);
      delete state.arrived[arrKey];
      arrivedFolderByKey.delete(key);
      releasedFolderKeys.add(key);
      dirty = true;
      continue;
    }

    if (rulesChangedSig && rulesState.maxUpdatedMs < minRulesMs) {
      state.arrived[arrKey] = {
        ...entry,
        rulesSig: rulesState.sig,
      };
      dirty = true;
    }

    if (hasPlaceholder || entry.snapshot !== snapshot) {
      state.arrived[arrKey] = {
        ...(state.arrived[arrKey] || entry),
        lastChangedAt: now,
        itemMtimeMs: Math.max(typeof entry.itemMtimeMs === 'number' ? entry.itemMtimeMs : 0, maxMtimeMs),
        snapshot,
      };
      dirty = true;
      heldFolders.push(folder);
      heldFolderKeys.add(key);
      continue;
    }

    const lastChangedAt = typeof entry.lastChangedAt === 'number' ? entry.lastChangedAt : now;
    if (now - lastChangedAt >= folderHoldMs) {
      state.known.push(folder);
      knownKeys.add(key);
      delete state.arrived[arrKey];
      arrivedFolderByKey.delete(key);
      releasedFolderKeys.add(key);
      dirty = true;
      continue;
    }

    heldFolders.push(folder);
    heldFolderKeys.add(key);
  }

  // When a waiting folder settles, files already inside it settle with it (no second hold window).
  if (releasedFolderKeys.size) {
    for (let i = 0; i < currentFiles.length; i += 1) {
      const fk = currentFileKeys[i];
      if (knownFileKeys.has(fk)) continue;
      if (hasAncestorInSet(fk, releasedFolderKeys)) {
        const file = currentFiles[i];
        state.knownFiles.push(file);
        knownFileKeys.add(fk);
        const prevArrFile = arrivedFileByKey.get(fk);
        if (prevArrFile !== undefined) {
          delete state.arrivedFiles[prevArrFile];
          arrivedFileByKey.delete(fk);
        }
        dirty = true;
      }
    }
  }

  // 2. Single files arriving from outside into an open folder (when archive has at least one closed item)
  const heldFiles = [];
  let statCount = 0;

  for (let i = 0; i < currentFiles.length; i += 1) {
    const file = currentFiles[i];
    const key = currentFileKeys[i];
    if (knownFileKeys.has(key)) continue;

    // Already covered by a held ancestor folder
    if (hasAncestorInSet(key, heldFolderKeys)) continue;

    // Has its own explicit rule in privacy/exclusions.json
    if (ownFileRuleKeys.has(key)) {
      state.knownFiles.push(file);
      knownFileKeys.add(key);
      const prevArrFile = arrivedFileByKey.get(key);
      if (prevArrFile !== undefined) {
        delete state.arrivedFiles[prevArrFile];
        arrivedFileByKey.delete(key);
      }
      dirty = true;
      continue;
    }

    // Already closed by an ancestor rule or default scope
    if (typeof accessFn === 'function' && !accessFn(file, { isFolder: false }).allowed) {
      continue;
    }

    // Archive with zero closed items never holds individual incoming files
    if (!hasClosedItem) {
      state.knownFiles.push(file);
      knownFileKeys.add(key);
      const prevArrFile = arrivedFileByKey.get(key);
      if (prevArrFile !== undefined) {
        delete state.arrivedFiles[prevArrFile];
        arrivedFileByKey.delete(key);
      }
      dirty = true;
      continue;
    }

    if (!preStats && statCount > 0 && statCount % 256 === 0) await nextTurn();
    statCount += 1;
    const arrKey = arrivedFileByKey.get(key) ?? null;
    const entry = arrKey !== null ? state.arrivedFiles[arrKey] : null;
    const { size, hasPlaceholder, mtimeMs } = fileSnapshotSync(notesRoot, file, preStats);

    if (!entry) {
      state.arrivedFiles[file] = {
        firstSeenAt: now,
        lastChangedAt: now,
        itemMtimeMs: mtimeMs,
        rulesSig: rulesState.sig,
        size,
      };
      arrivedFileByKey.set(key, file);
      dirty = true;
      heldFiles.push(file);
      continue;
    }

    const minRulesMs = Math.max(
      typeof entry.firstSeenAt === 'number' ? entry.firstSeenAt : 0,
      typeof entry.itemMtimeMs === 'number' ? entry.itemMtimeMs : 0
    );
    const rulesChangedSig = rulesState.ready && rulesState.exists && rulesState.sig !== entry.rulesSig;
    const rulesUpdated = rulesChangedSig && rulesState.maxUpdatedMs >= minRulesMs;
    if (rulesUpdated && !hasPlaceholder) {
      state.knownFiles.push(file);
      knownFileKeys.add(key);
      delete state.arrivedFiles[arrKey];
      arrivedFileByKey.delete(key);
      dirty = true;
      continue;
    }

    if (rulesChangedSig && rulesState.maxUpdatedMs < minRulesMs) {
      state.arrivedFiles[arrKey] = {
        ...entry,
        rulesSig: rulesState.sig,
      };
      dirty = true;
    }

    if (hasPlaceholder || entry.size !== size) {
      state.arrivedFiles[arrKey] = {
        ...(state.arrivedFiles[arrKey] || entry),
        lastChangedAt: now,
        itemMtimeMs: Math.max(typeof entry.itemMtimeMs === 'number' ? entry.itemMtimeMs : 0, mtimeMs),
        size,
      };
      dirty = true;
      heldFiles.push(file);
      continue;
    }

    const lastChangedAt = typeof entry.lastChangedAt === 'number' ? entry.lastChangedAt : now;
    if (now - lastChangedAt >= folderHoldMs) {
      state.knownFiles.push(file);
      knownFileKeys.add(key);
      delete state.arrivedFiles[arrKey];
      arrivedFileByKey.delete(key);
      dirty = true;
      continue;
    }

    heldFiles.push(file);
  }

  if (dirty) {
    await writeOwnState(base, identity, state);
  }

  return { folders: heldFolders, files: heldFiles };
}

export async function heldExternalFolders(archiveDir, rulesDoc, accessFn) {
  return (await heldExternalPaths(archiveDir, rulesDoc, accessFn)).folders;
}
