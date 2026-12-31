// Per-computer tracking of folders and files arriving from outside the app in a shared archive
// (`.alexandria/known-folders-<localKey>.json`).
// Shared across the main server, standalone connector processes, and restarts.
// Archives used on one computer keep exact existing behaviour (immediate no-op).
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { atomicWriteJson, readJsonIfExists, safeResolve } from '../fs-atomic.mjs';
import { sameName } from '../notes/same-name.mjs';
import { legacyLocalKeysFor, localComputerIdentity, localComputerKey, localMarkerKey, settingsPending } from './archive-meta.mjs';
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

  for (const name of fileNames) {
    const abs = path.join(privDir, name);
    const st = await fs.stat(abs).catch(() => null);
    const placeholder = detectCloudPlaceholder(name, st);
    if (placeholder && placeholder.originalName.toLowerCase() === RULES_NAME) {
      return { ready: false, exists: false, sig: '' };
    }
    if (!isRulesCopyName(name, beside)) continue;
    try {
      const buf = await fs.readFile(abs);
      const text = buf.toString('utf8').replace(/^\uFEFF/, '');
      JSON.parse(text);
      const h = crypto.createHash('sha256').update(buf).digest('hex').slice(0, 16);
      parts.push(`${name}:${buf.length}:${st ? Math.floor(st.mtimeMs) : 0}:${h}`);
      exists = true;
    } catch {
      if (name === RULES_NAME) return { ready: false, exists: false, sig: '' };
    }
  }

  if (!exists) return { ready: true, exists: false, sig: 'none' };
  const sig = crypto.createHash('sha256').update(parts.join('\n')).digest('hex').slice(0, 16);
  return { ready: true, exists: true, sig };
}

/**
 * Structural snapshot of a folder inside `memory/notes/` using entry names and sizes
 * (never relying on preserved source mtimes) so quiet-period tracking measures real
 * wall-clock stillness on this computer.
 */
async function folderSnapshot(notesRoot, folderRel) {
  const parts = [];
  let hasPlaceholder = false;
  const startAbs = path.join(notesRoot, ...folderRel.split('/'));

  async function walk(dir, rel) {
    const entries = await fs.readdir(dir, { withFileTypes: true }).catch(() => []);
    entries.sort((a, b) => a.name.localeCompare(b.name));
    for (const e of entries) {
      if (e.name.startsWith('.') && !e.name.endsWith('.icloud')) continue;
      if (e.isFile() && isSyncTempFile(e.name)) continue;
      const abs = path.join(dir, e.name);
      const next = rel ? `${rel}/${e.name}` : e.name;
      if (e.isDirectory()) {
        parts.push(`d:${next}`);
        await walk(abs, next);
      } else if (e.isFile()) {
        const st = await fs.stat(abs).catch(() => null);
        if (detectCloudPlaceholder(e.name, st)) hasPlaceholder = true;
        parts.push(`f:${next}:${st ? st.size : -1}`);
      }
    }
  }

  await walk(startAbs, '');
  const snapshot = crypto.createHash('sha256').update(parts.join('\n')).digest('hex').slice(0, 16);
  return { snapshot, hasPlaceholder };
}

async function fileSnapshot(notesRoot, fileRel) {
  const abs = path.join(notesRoot, ...fileRel.split('/'));
  const st = await fs.stat(abs).catch(() => null);
  const hasPlaceholder = Boolean(detectCloudPlaceholder(path.posix.basename(fileRel), st));
  return { size: st ? st.size : -1, hasPlaceholder };
}

async function readState(statePath) {
  const raw = await readJsonIfExists(statePath, null).catch(() => null);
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

async function writeState(statePath, state) {
  try {
    await atomicWriteJson(statePath, {
      version: 1,
      sharedSeen: Boolean(state.sharedSeen),
      known: [...new Set(state.known)].sort(),
      arrived: state.arrived || {},
      knownFiles: [...new Set(state.knownFiles || [])].sort(),
      arrivedFiles: state.arrivedFiles || {},
    });
  } catch {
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
 * Collect the UNION of what every `known-folders-*.json` file on disk is still waiting for
 * (`arrived` and `arrivedFiles`, old legacy markers and newer lists alike). An item leaves
 * the union only when a strictly newer non-legacy `sharedSeen` list records it as settled in
 * `known` / `knownFiles`. Also collects known paths from `sharedSeen` lists for unwritable
 * app-data fallback.
 */
async function collectHeldFromOtherFiles(base, legacyKeys) {
  const alexDir = path.join(base, '.alexandria');
  const entries = await fs.readdir(alexDir, { withFileTypes: true }).catch(() => []);
  const loaded = [];

  for (const e of entries) {
    if (!e.isFile() || !e.name.startsWith('known-folders-') || !e.name.endsWith('.json')) continue;
    const key = e.name.slice('known-folders-'.length, -'.json'.length);
    const fullPath = path.join(alexDir, e.name);
    const other = await readState(fullPath);
    if (!other) continue;
    const st = await fs.stat(fullPath).catch(() => null);
    const mtimeMs = st ? st.mtimeMs : 0;
    const isLegacy = legacyKeys.has(key);
    loaded.push({ key, other, mtimeMs, isLegacy });
  }

  if (!loaded.length) return null;
  loaded.sort((a, b) => a.mtimeMs - b.mtimeMs || Number(b.isLegacy) - Number(a.isLegacy));

  const arrivedMap = new Map();
  const arrivedFileMap = new Map();
  const sharedKnownFolders = new Set();
  const sharedKnownFiles = new Set();
  let hasSharedKnownList = false;
  let hasSharedKnownFiles = false;
  let sharedSeen = false;

  for (const { other, mtimeMs, isLegacy } of loaded) {
    if (other.sharedSeen) {
      sharedSeen = true;
      hasSharedKnownList = true;
      for (const f of other.known || []) sharedKnownFolders.add(f);
      if (Array.isArray(other.knownFiles)) {
        hasSharedKnownFiles = true;
        for (const f of other.knownFiles) sharedKnownFiles.add(f);
      }
    }
    for (const [k, v] of Object.entries(other.arrived || {})) {
      if (!isObject(v)) continue;
      const normKey = sameName(k);
      const prev = arrivedMap.get(normKey);
      if (prev) {
        arrivedMap.set(normKey, {
          rel: prev.rel,
          entry: mergeArrivedEntry(prev.entry, v),
          mtimeMs: Math.max(prev.mtimeMs, mtimeMs),
          isLegacy: prev.isLegacy && isLegacy,
        });
      } else {
        arrivedMap.set(normKey, { rel: k, entry: { ...v }, mtimeMs, isLegacy });
      }
    }
    for (const [k, v] of Object.entries(other.arrivedFiles || {})) {
      if (!isObject(v)) continue;
      const normKey = sameName(k);
      const prev = arrivedFileMap.get(normKey);
      if (prev) {
        arrivedFileMap.set(normKey, {
          rel: prev.rel,
          entry: mergeArrivedEntry(prev.entry, v),
          mtimeMs: Math.max(prev.mtimeMs, mtimeMs),
          isLegacy: prev.isLegacy && isLegacy,
        });
      } else {
        arrivedFileMap.set(normKey, { rel: k, entry: { ...v }, mtimeMs, isLegacy });
      }
    }
  }

  // An item leaves the union only when a strictly newer non-legacy `sharedSeen` list has
  // settled it into `known` / `knownFiles` (and is no longer holding it).
  for (const { other, mtimeMs, isLegacy } of loaded) {
    if (isLegacy || !other.sharedSeen) continue;
    const otherArrFolderKeys = new Set(Object.keys(other.arrived || {}).map(sameName));
    const otherArrFileKeys = new Set(Object.keys(other.arrivedFiles || {}).map(sameName));
    const otherKnownKeys = new Set((other.known || []).map(sameName));
    for (const [normKey, rec] of [...arrivedMap]) {
      if (mtimeMs > rec.mtimeMs && otherKnownKeys.has(normKey) && !isUnderFolderSet(rec.rel, otherArrFolderKeys)) {
        arrivedMap.delete(normKey);
      }
    }
    if (Array.isArray(other.knownFiles)) {
      const otherKnownFileKeys = new Set(other.knownFiles.map(sameName));
      for (const [normKey, rec] of [...arrivedFileMap]) {
        if (
          mtimeMs > rec.mtimeMs
          && otherKnownFileKeys.has(normKey)
          && !otherArrFileKeys.has(normKey)
          && !isFileUnderFolderSet(rec.rel, otherArrFolderKeys)
        ) {
          arrivedFileMap.delete(normKey);
        }
      }
    }
  }

  const arrived = Object.fromEntries([...arrivedMap.values()].map(({ rel, entry }) => [rel, entry]));
  const arrivedFiles = Object.fromEntries([...arrivedFileMap.values()].map(({ rel, entry }) => [rel, entry]));
  return {
    sharedSeen,
    arrived,
    arrivedFiles,
    hasSharedKnownList,
    hasSharedKnownFiles,
    sharedKnownFolders: [...sharedKnownFolders],
    sharedKnownFiles: [...sharedKnownFiles],
  };
}

async function buildInitialStateWithHeld(base, held, sharedNow, { useSharedKnownOnly = false } = {}) {
  const arrived = held?.arrived ? { ...held.arrived } : {};
  const arrivedFiles = held?.arrivedFiles ? { ...held.arrivedFiles } : {};
  const arrivedKeys = new Set(Object.keys(arrived).map(sameName));
  const arrivedFileKeys = new Set(Object.keys(arrivedFiles).map(sameName));

  if (useSharedKnownOnly && held?.hasSharedKnownList) {
    const known = held.sharedKnownFolders.filter((f) => !isUnderFolderSet(f, arrivedKeys));
    let knownFiles;
    if (held.hasSharedKnownFiles) {
      knownFiles = held.sharedKnownFiles.filter(
        (f) => !arrivedFileKeys.has(sameName(f)) && !isFileUnderFolderSet(f, arrivedKeys)
      );
    } else {
      const { files } = await listNotePaths(base);
      knownFiles = files.filter((f) => !arrivedFileKeys.has(sameName(f)) && !isFileUnderFolderSet(f, arrivedKeys));
    }
    return {
      version: 1,
      sharedSeen: Boolean(sharedNow || held?.sharedSeen),
      known,
      arrived,
      knownFiles,
      arrivedFiles,
    };
  }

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
 * - For read-only checks (`materialize: false`), returns the union of held `arrived`/`arrivedFiles`
 *   and `sharedSeen` across all existing `known-folders-*.json` files without writing anything.
 * - For state-writing operations (`materialize: true`), takes the union of held `arrived`/`arrivedFiles`
 *   across all existing lists (old legacy markers and newer lists alike, never letting an old marker
 *   override a newer list) and treats other paths on disk as known (or, when app data cannot be written
 *   on an already-shared library, uses only what existing shared lists already knew so arrivals while
 *   closed stay held).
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

  const legacyKeys = legacyLocalKeysFor(base);
  legacyKeys.delete(computer);
  const held = await collectHeldFromOtherFiles(base, legacyKeys);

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
  const useSharedKnownOnly = !persisted && Boolean(sharedNow || held.sharedSeen) && held.hasSharedKnownList;
  const initial = await buildInitialStateWithHeld(base, held, sharedNow, { useSharedKnownOnly });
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
 * Explicitly release folder(s) (and any waiting files inside them) from `arrived` into `known`
 * when the person on this computer sets an explicit rule on them.
 */
export async function releaseArrivedFolders(archiveDir, folderRelList) {
  if (!archiveDir) return;
  const list = (Array.isArray(folderRelList) ? folderRelList : [folderRelList])
    .map(normalizeRel)
    .filter((f) => f && f !== '.');
  if (!list.length) return;
  const base = path.resolve(archiveDir);
  const { identity, state } = await readOrMigrateState(base, { materialize: true });
  if (!state) return;
  if (!Object.keys(state.arrived).length && !Object.keys(state.arrivedFiles).length) return;

  const targetKeys = new Set(list.map(sameName));
  const targetPrefixes = [...targetKeys].map((k) => `${k}/`);
  const knownKeys = new Set(state.known.map(sameName));
  const knownFileKeys = new Set((state.knownFiles || []).map(sameName));
  if (!state.knownFiles) state.knownFiles = [];

  let dirty = false;
  for (const arrKey of Object.keys(state.arrived)) {
    const k = sameName(arrKey);
    if (!targetKeys.has(k)) continue;
    delete state.arrived[arrKey];
    if (!knownKeys.has(k)) {
      state.known.push(arrKey);
      knownKeys.add(k);
    }
    dirty = true;
  }
  for (const arrFile of Object.keys(state.arrivedFiles)) {
    const fk = sameName(arrFile);
    if (!targetPrefixes.some((p) => fk.startsWith(p))) continue;
    delete state.arrivedFiles[arrFile];
    if (!knownFileKeys.has(fk)) {
      state.knownFiles.push(arrFile);
      knownFileKeys.add(fk);
    }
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
      existing.sharedSeen = true;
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
export async function heldExternalPaths(archiveDir, rulesDoc, accessFn) {
  if (!archiveDir) return { folders: [], files: [] };
  const base = path.resolve(archiveDir);
  const sharedNow = Boolean(rulesDoc?.sharedNotesClosedOnce || (await hasOtherComputerMark(base)));
  const preview = await readOrMigrateState(base);
  const shared = Boolean(sharedNow || preview.state?.sharedSeen);
  if (!shared) return { folders: [], files: [] };

  let { identity, state } = await readOrMigrateState(base, { materialize: true, sharedNow: true });
  const { folders: currentFolders, files: currentFiles } = await listNotePaths(base);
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
    state.sharedSeen = true;
    dirty = true;
  }
  if (state.knownFiles === null) {
    state.knownFiles = filterFilesOutsideArrived(currentFiles, state);
    dirty = true;
  }

  const currentFolderByKey = new Map(currentFolders.map((f) => [sameName(f), f]));
  const currentFileByKey = new Map(currentFiles.map((f) => [sameName(f), f]));

  // Prune deleted folders and files so future arrivals with the same path are checked anew.
  const prunedKnown = state.known.filter((f) => currentFolderByKey.has(sameName(f)));
  if (prunedKnown.length !== state.known.length) {
    state.known = prunedKnown;
    dirty = true;
  }
  for (const arrFolder of Object.keys(state.arrived)) {
    if (!currentFolderByKey.has(sameName(arrFolder))) {
      delete state.arrived[arrFolder];
      dirty = true;
    }
  }
  const prunedKnownFiles = state.knownFiles.filter((f) => currentFileByKey.has(sameName(f)));
  if (prunedKnownFiles.length !== state.knownFiles.length) {
    state.knownFiles = prunedKnownFiles;
    dirty = true;
  }
  for (const arrFile of Object.keys(state.arrivedFiles)) {
    if (!currentFileByKey.has(sameName(arrFile))) {
      delete state.arrivedFiles[arrFile];
      dirty = true;
    }
  }

  const knownKeys = new Set(state.known.map(sameName));
  const knownFileKeys = new Set(state.knownFiles.map(sameName));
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
  const releasedFolderPrefixes = [];

  // 1. Folders arriving from outside
  for (const folder of currentFolders) {
    const key = sameName(folder);
    if (knownKeys.has(key)) continue;

    if (ownFolderRuleKeys.has(key)) {
      state.known.push(folder);
      knownKeys.add(key);
      for (const arrKey of Object.keys(state.arrived)) {
        if (sameName(arrKey) === key) delete state.arrived[arrKey];
      }
      releasedFolderPrefixes.push(`${key}/`);
      dirty = true;
      continue;
    }

    if (typeof accessFn === 'function' && !accessFn(folder, { isFolder: true }).allowed) {
      continue;
    }

    const arrKey = Object.keys(state.arrived).find((k) => sameName(k) === key) || null;
    const entry = arrKey ? state.arrived[arrKey] : null;
    const { snapshot, hasPlaceholder } = await folderSnapshot(notesRoot, folder);

    if (!entry) {
      state.arrived[folder] = {
        firstSeenAt: now,
        lastChangedAt: now,
        rulesSig: rulesState.sig,
        snapshot,
      };
      dirty = true;
      heldFolders.push(folder);
      continue;
    }

    const rulesUpdated = rulesState.ready && rulesState.exists && rulesState.sig !== entry.rulesSig;
    if (rulesUpdated && !hasPlaceholder) {
      state.known.push(folder);
      knownKeys.add(key);
      delete state.arrived[arrKey];
      releasedFolderPrefixes.push(`${key}/`);
      dirty = true;
      continue;
    }

    if (hasPlaceholder || entry.snapshot !== snapshot) {
      state.arrived[arrKey] = {
        ...entry,
        lastChangedAt: now,
        snapshot,
      };
      dirty = true;
      heldFolders.push(folder);
      continue;
    }

    const lastChangedAt = typeof entry.lastChangedAt === 'number' ? entry.lastChangedAt : now;
    if (now - lastChangedAt >= folderHoldMs) {
      state.known.push(folder);
      knownKeys.add(key);
      delete state.arrived[arrKey];
      releasedFolderPrefixes.push(`${key}/`);
      dirty = true;
      continue;
    }

    heldFolders.push(folder);
  }

  // When a waiting folder settles, files already inside it settle with it (no second hold window).
  if (releasedFolderPrefixes.length) {
    for (const file of currentFiles) {
      const fk = sameName(file);
      if (knownFileKeys.has(fk)) continue;
      if (releasedFolderPrefixes.some((p) => fk.startsWith(p))) {
        state.knownFiles.push(file);
        knownFileKeys.add(fk);
        for (const arrFile of Object.keys(state.arrivedFiles)) {
          if (sameName(arrFile) === fk) delete state.arrivedFiles[arrFile];
        }
        dirty = true;
      }
    }
  }

  // 2. Single files arriving from outside into an open folder (when archive has at least one closed item)
  const heldFiles = [];
  const heldFolderPrefixes = heldFolders.map((f) => `${sameName(f)}/`);

  for (const file of currentFiles) {
    const key = sameName(file);
    if (knownFileKeys.has(key)) continue;

    // Already covered by a held ancestor folder
    if (heldFolderPrefixes.some((p) => key.startsWith(p))) continue;

    // Has its own explicit rule in privacy/exclusions.json
    if (ownFileRuleKeys.has(key)) {
      state.knownFiles.push(file);
      knownFileKeys.add(key);
      for (const arrFile of Object.keys(state.arrivedFiles)) {
        if (sameName(arrFile) === key) delete state.arrivedFiles[arrFile];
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
      for (const arrFile of Object.keys(state.arrivedFiles)) {
        if (sameName(arrFile) === key) delete state.arrivedFiles[arrFile];
      }
      dirty = true;
      continue;
    }

    const arrKey = Object.keys(state.arrivedFiles).find((k) => sameName(k) === key) || null;
    const entry = arrKey ? state.arrivedFiles[arrKey] : null;
    const { size, hasPlaceholder } = await fileSnapshot(notesRoot, file);

    if (!entry) {
      state.arrivedFiles[file] = {
        firstSeenAt: now,
        lastChangedAt: now,
        rulesSig: rulesState.sig,
        size,
      };
      dirty = true;
      heldFiles.push(file);
      continue;
    }

    const rulesUpdated = rulesState.ready && rulesState.exists && rulesState.sig !== entry.rulesSig;
    if (rulesUpdated && !hasPlaceholder) {
      state.knownFiles.push(file);
      knownFileKeys.add(key);
      delete state.arrivedFiles[arrKey];
      dirty = true;
      continue;
    }

    if (hasPlaceholder || entry.size !== size) {
      state.arrivedFiles[arrKey] = {
        ...entry,
        lastChangedAt: now,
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
