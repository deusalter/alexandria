// Per-computer tracking of folders arriving from outside the app in a shared archive
// (`.alexandria/known-folders-<localKey>.json`).
// Shared across the main server, standalone connector processes, and restarts.
// Archives used on one computer keep exact existing behaviour (immediate no-op).
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { atomicWriteJson, readJsonIfExists, safeResolve } from '../fs-atomic.mjs';
import { sameName } from '../notes/same-name.mjs';
import { localMarkerKey, settingsPending } from './archive-meta.mjs';
import { detectCloudPlaceholder, isSyncTempFile, parseConflictFilename } from './names.mjs';
import { hasOtherComputerMark } from './shared.mjs';

const RULES_DIR = 'privacy';
const RULES_NAME = 'exclusions.json';
const DEFAULT_FOLDER_HOLD_MS = 10 * 60 * 1000; // 10 quiet minutes

let folderHoldMs = DEFAULT_FOLDER_HOLD_MS;

const isObject = (x) => Boolean(x) && typeof x === 'object' && !Array.isArray(x);

/** Override external folder hold duration (used by tests). Pass null to reset to default. */
export function setExternalFolderHoldMs(ms) {
  folderHoldMs = typeof ms === 'number' && Number.isFinite(ms) && ms >= 0 ? ms : DEFAULT_FOLDER_HOLD_MS;
}

/** Path to this computer's local folder arrival state file for `archiveDir`. */
export function localFoldersStatePath(archiveDir) {
  const base = path.resolve(archiveDir);
  return path.join(base, '.alexandria', `known-folders-${localMarkerKey(base)}.json`);
}

function normalizeFolder(raw) {
  return String(raw || '')
    .replace(/\\/g, '/')
    .replace(/^\/+|\/+$/g, '');
}

function ancestorFolderList(folderRel) {
  const norm = normalizeFolder(folderRel);
  if (!norm || norm === '.') return [];
  const parts = norm.split('/').filter(Boolean);
  const out = [];
  for (let i = 1; i <= parts.length; i += 1) {
    out.push(parts.slice(0, i).join('/'));
  }
  return out;
}

/** List all subfolder relative paths inside `memory/notes/` (sorted, POSIX). */
export async function listNoteFolders(archiveDir) {
  const root = safeResolve(archiveDir, 'memory', 'notes');
  const folders = [];
  async function walk(dir, rel) {
    const entries = await fs.readdir(dir, { withFileTypes: true }).catch((err) => {
      if (err && (err.code === 'ENOENT' || err.code === 'ENOTDIR')) return [];
      throw err;
    });
    for (const e of entries) {
      if (e.name.startsWith('.')) continue;
      if (!e.isDirectory()) continue;
      const next = rel ? `${rel}/${e.name}` : e.name;
      folders.push(next);
      await walk(path.join(dir, e.name), next);
    }
  }
  await walk(root, '');
  return folders.sort();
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

async function readState(statePath) {
  const raw = await readJsonIfExists(statePath, null).catch(() => null);
  if (!isObject(raw)) return null;
  const known = Array.isArray(raw.known) ? raw.known.filter((x) => typeof x === 'string' && x) : [];
  const arrived = isObject(raw.arrived) ? { ...raw.arrived } : {};
  return {
    version: 1,
    sharedSeen: Boolean(raw.sharedSeen),
    known,
    arrived,
  };
}

async function writeState(statePath, state) {
  try {
    await atomicWriteJson(statePath, {
      version: 1,
      sharedSeen: Boolean(state.sharedSeen),
      known: [...new Set(state.known)].sort(),
      arrived: state.arrived || {},
    });
  } catch {
    // Non-fatal on read-only paths.
  }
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
  const state = await readState(localFoldersStatePath(base));
  return Boolean(state?.sharedSeen);
}

/**
 * Advance `rulesSig` on held arrived folders whose recorded `rulesSig` matches `prevSig`,
 * so a purely local write to `privacy/exclusions.json` on this computer never falsely
 * releases a folder waiting for settings from another computer.
 */
export async function noteOwnRulesWrite(archiveDir, prevSig) {
  if (!archiveDir || !prevSig) return;
  const base = path.resolve(archiveDir);
  const statePath = localFoldersStatePath(base);
  const state = await readState(statePath);
  if (!state || !Object.keys(state.arrived).length) return;

  const after = await inspectRulesSig(base);
  if (!after.ready || after.sig === prevSig) return;

  let dirty = false;
  for (const [k, entry] of Object.entries(state.arrived)) {
    if (entry && entry.rulesSig === prevSig) {
      state.arrived[k] = { ...entry, rulesSig: after.sig };
      dirty = true;
    }
  }
  if (dirty) {
    await writeState(statePath, state);
  }
}

/**
 * Explicitly release folder(s) from `arrived` into `known` when the person on this computer
 * sets an explicit rule on them (for instance, opening a waiting folder in the folder menu).
 */
export async function releaseArrivedFolders(archiveDir, folderRelList) {
  if (!archiveDir) return;
  const list = (Array.isArray(folderRelList) ? folderRelList : [folderRelList])
    .map(normalizeFolder)
    .filter((f) => f && f !== '.');
  if (!list.length) return;
  const base = path.resolve(archiveDir);
  const statePath = localFoldersStatePath(base);
  const state = await readState(statePath);
  if (!state || !Object.keys(state.arrived).length) return;

  const targetKeys = new Set(list.map(sameName));
  const knownKeys = new Set(state.known.map(sameName));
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
  if (dirty) {
    await writeState(statePath, state);
  }
}

/**
 * Initialize this computer's local known-folders state once settings are settled.
 * Never overwrites an existing state file, so arrived folders stay held across restarts.
 */
export async function initKnownFolders(archiveDir) {
  if (!archiveDir) return;
  const base = path.resolve(archiveDir);
  const statePath = localFoldersStatePath(base);
  const existing = await readState(statePath);
  const sharedNow = await hasOtherComputerMark(base);
  if (existing) {
    if (sharedNow && !existing.sharedSeen) {
      existing.sharedSeen = true;
      await writeState(statePath, existing);
    }
    return;
  }
  if (await settingsPending(base).catch(() => true)) return;
  const folders = await listNoteFolders(base);
  await writeState(statePath, {
    version: 1,
    sharedSeen: sharedNow,
    known: folders,
    arrived: {},
  });
}

/**
 * Return true when `folderRel` (or any of its ancestor folders) is currently recorded in
 * `arrived` (waiting for updated settings or quiet window) on this computer.
 */
export async function isFolderHeldArrived(archiveDir, folderRel) {
  if (!archiveDir || !folderRel) return false;
  const base = path.resolve(archiveDir);
  const state = await readState(localFoldersStatePath(base));
  if (!state || !state.arrived) return false;
  const arrivedKeys = new Set(Object.keys(state.arrived).map(sameName));
  if (!arrivedKeys.size) return false;
  for (const anc of ancestorFolderList(folderRel)) {
    if (arrivedKeys.has(sameName(anc))) return true;
  }
  return false;
}

/**
 * Record folder(s) newly created or moved by this app on this computer as immediately
 * known (so in-app folders never wait on this computer). Never removes an existing
 * arrived hold on a folder that already existed on disk.
 */
export async function noteOwnAppFolder(archiveDir, folderRelOrList) {
  if (!archiveDir) return;
  const base = path.resolve(archiveDir);
  const list = Array.isArray(folderRelOrList) ? folderRelOrList : [folderRelOrList];
  const additions = [];
  for (const raw of list) {
    const norm = normalizeFolder(raw);
    if (norm && norm !== '.') additions.push(norm);
  }
  if (!additions.length) return;

  const statePath = localFoldersStatePath(base);
  let state = await readState(statePath);
  if (!state) {
    const existingFolders = await listNoteFolders(base);
    state = {
      version: 1,
      sharedSeen: await hasOtherComputerMark(base),
      known: existingFolders,
      arrived: {},
    };
  }

  const knownKeys = new Set(state.known.map(sameName));
  const arrivedKeys = new Set(Object.keys(state.arrived).map(sameName));
  let dirty = false;
  for (const folder of additions) {
    const key = sameName(folder);
    if (arrivedKeys.has(key)) continue;
    if (!knownKeys.has(key)) {
      state.known.push(folder);
      knownKeys.add(key);
      dirty = true;
    }
  }
  if (dirty) {
    await writeState(statePath, state);
  }
}

/**
 * Return folder relative paths inside `memory/notes/` that arrived from outside this app
 * on a shared archive and are still waiting for updated settings (`privacy/exclusions.json`)
 * or for the quiet window (default 10 minutes with nothing new in the folder or rules).
 *
 * Single-computer archives return `[]` immediately without scanning or writing.
 */
export async function heldExternalFolders(archiveDir, rulesDoc, accessFn) {
  if (!archiveDir) return [];
  const base = path.resolve(archiveDir);
  const statePath = localFoldersStatePath(base);
  let state = await readState(statePath);

  const shared = Boolean(
    state?.sharedSeen
    || rulesDoc?.sharedNotesClosedOnce
    || (await hasOtherComputerMark(base))
  );
  if (!shared) return [];

  const currentFolders = await listNoteFolders(base);
  if (!state) {
    // First-ever initialization on this computer after settings arrived: existing folders are known.
    await writeState(statePath, {
      version: 1,
      sharedSeen: true,
      known: currentFolders,
      arrived: {},
    });
    return [];
  }

  let dirty = false;
  if (!state.sharedSeen) {
    state.sharedSeen = true;
    dirty = true;
  }

  const currentByKey = new Map(currentFolders.map((f) => [sameName(f), f]));

  // Prune folders that were deleted from disk so a future folder with the same name is checked anew.
  const prunedKnown = state.known.filter((f) => currentByKey.has(sameName(f)));
  if (prunedKnown.length !== state.known.length) {
    state.known = prunedKnown;
    dirty = true;
  }
  for (const arrFolder of Object.keys(state.arrived)) {
    if (!currentByKey.has(sameName(arrFolder))) {
      delete state.arrived[arrFolder];
      dirty = true;
    }
  }

  const knownKeys = new Set(state.known.map(sameName));
  const ownRuleKeys = new Set(
    [...(rulesDoc?.items || []), ...(rulesDoc?.allow || [])]
      .filter((x) => typeof x?.ref === 'string' && x.ref.startsWith('note-folder:'))
      .map((x) => sameName(x.ref.slice('note-folder:'.length)))
  );

  const rulesState = await inspectRulesSig(base);
  const notesRoot = safeResolve(base, 'memory', 'notes');
  const now = Date.now();
  const held = [];

  for (const folder of currentFolders) {
    const key = sameName(folder);
    if (knownKeys.has(key)) continue;

    // A folder that already has its own explicit rule in privacy/exclusions.json is governed by it.
    if (ownRuleKeys.has(key)) {
      state.known.push(folder);
      knownKeys.add(key);
      for (const arrKey of Object.keys(state.arrived)) {
        if (sameName(arrKey) === key) delete state.arrived[arrKey];
      }
      dirty = true;
      continue;
    }

    // Already closed by an ancestor rule or default scope: no temporary hold needed.
    if (typeof accessFn === 'function' && !accessFn(folder, { isFolder: true }).allowed) {
      continue;
    }

    // Locate any existing arrived record (matching case/accent-insensitively).
    let arrKey = Object.keys(state.arrived).find((k) => sameName(k) === key) || null;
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
      held.push(folder);
      continue;
    }

    const rulesUpdated = rulesState.ready && rulesState.exists && rulesState.sig !== entry.rulesSig;
    if (rulesUpdated && !hasPlaceholder) {
      state.known.push(folder);
      knownKeys.add(key);
      delete state.arrived[arrKey];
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
      held.push(folder);
      continue;
    }

    const lastChangedAt = typeof entry.lastChangedAt === 'number' ? entry.lastChangedAt : now;
    if (now - lastChangedAt >= folderHoldMs) {
      state.known.push(folder);
      knownKeys.add(key);
      delete state.arrived[arrKey];
      dirty = true;
      continue;
    }

    held.push(folder);
  }

  if (dirty) {
    await writeState(statePath, state);
  }

  return held;
}
