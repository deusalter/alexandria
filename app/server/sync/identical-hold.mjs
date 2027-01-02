// Holds identical duplicate sync copies (and NFC/NFD or case twins) before retiring them to `.trash/`,
// so a sync client that writes the copy before replacing the original never loses its backup mid-sync.
// Also remembers hashes retired by automatic passes and restores a copy from `.trash/` as a conflict copy
// only when the original is replaced from outside by an older-written other half of the same sync.
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { areSameFile, atomicWriteFile, atomicWriteJson, moveToTrash, readJsonIfExists, safeResolve } from '../fs-atomic.mjs';
import { localMarkerKey } from './archive-meta.mjs';
import { buildSiblingLookup, canonicalPathKey, isSyncTempFile, normalizeNfcPath, parseConflictFilename } from './names.mjs';
import { copyIn, copyOfNote, copyOfNoteOnDisk, knownComputerNames } from './pages.mjs';

export const DEFAULT_IDENTICAL_COPY_QUIET_MS = 10 * 60 * 1000; // 10 quiet minutes
const CLOCK_SKEW_MS = 5_000; // 5 s tolerance for clock skew between computers
const RETIRED_MAX_ENTRIES = 500;
const RETIRED_RETENTION_MS = 14 * 24 * 60 * 60 * 1000; // 14 days
const RESTORED_LINK_RETENTION_MS = 30 * 24 * 60 * 60 * 1000; // 30 days
const STRICT_UTF8 = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });

let identicalCopyQuietMs = DEFAULT_IDENTICAL_COPY_QUIET_MS;

// Process-scoped only: a restart always starts the ten-minute hold anew.
const identicalSeenByArchive = new Map();
// Stat-cached view of persisted `waiting` pairs so cross-process checks (e.g. connector) stay fast.
const waitingCacheByArchive = new Map();

function archiveKey(archiveDir) {
  const resolved = path.resolve(archiveDir);
  return process.platform === 'win32' ? resolved.toLowerCase() : resolved;
}

const sha256Hex = (buf) => crypto.createHash('sha256').update(buf).digest('hex');

function tryUtf8(buf) {
  if (!buf) return null;
  try {
    return STRICT_UTF8.decode(buf);
  } catch {
    return null;
  }
}

/** Override identical-copy quiet hold duration (used by tests). Pass null to reset to 10 minutes. */
export function setIdenticalCopyQuietMs(ms) {
  identicalCopyQuietMs =
    typeof ms === 'number' && Number.isFinite(ms) && ms >= 0 ? ms : DEFAULT_IDENTICAL_COPY_QUIET_MS;
}

/** Current quiet hold duration in milliseconds. */
export function getIdenticalCopyQuietMs() {
  return identicalCopyQuietMs;
}

/** Clear in-memory observation state for `archiveDir` (called on stop or simulated restart). */
export function clearIdenticalHold(archiveDir) {
  const k = archiveKey(archiveDir);
  identicalSeenByArchive.delete(k);
  waitingCacheByArchive.delete(k);
}

/** Deterministic signature of visible entries in a directory so arrivals/removals reset the hold. */
export function dirEntrySignature(entries) {
  return entries
    .filter((e) => !e.name.startsWith('.') && !isSyncTempFile(e.name))
    .map((e) => `${e.isDirectory() ? 'd' : 'f'}:${e.name}`)
    .sort()
    .join('\n');
}

function getSeenMap(archiveDir) {
  const key = archiveKey(archiveDir);
  let map = identicalSeenByArchive.get(key);
  if (!map) {
    map = new Map();
    identicalSeenByArchive.set(key, map);
  }
  return map;
}

function statTimes(st) {
  return {
    size: st ? st.size : -1,
    mtimeMs: st ? Math.round(st.mtimeMs) : -1,
    ctimeMs: st ? Math.round(st.ctimeMs || 0) : -1,
  };
}

function sameStatTimes(a, b) {
  return a.size === b.size && a.mtimeMs === b.mtimeMs && a.ctimeMs === b.ctimeMs;
}

/**
 * Decide whether an identical duplicate pair is safe to retire to `.trash/`.
 * Requires:
 *  - same bytes (`hash`), same primary & copy times/sizes, and unchanged folder entries (`dirSignature`),
 *  - observed across at least two separate passes,
 *  - quiet for at least `identicalCopyQuietMs` (both since first seen in this process and since
 *    each file's own mtime/ctime),
 *  - final re-stat and re-read right before retiring confirms nothing changed.
 */
export async function checkIdenticalPairReady(
  archiveDir,
  {
    pairKey,
    primaryRel = '',
    copyRel = '',
    kind = 'file-copy',
    primaryAbs,
    copyAbs,
    primaryStat,
    copyStat,
    hash,
    dirSignature,
    now = Date.now(),
  }
) {
  const map = getSeenMap(archiveDir);
  const pTimes = statTimes(primaryStat);
  const cTimes = statTimes(copyStat);
  const prev = map.get(pairKey);
  const normPrimary = primaryRel ? normalizeNfcPath(primaryRel) : '';
  const normCopy = copyRel ? normalizeNfcPath(copyRel) : '';

  const unchanged =
    prev &&
    prev.hash === hash &&
    prev.dirSignature === dirSignature &&
    sameStatTimes(prev.primary, pTimes) &&
    sameStatTimes(prev.copy, cTimes);

  if (!unchanged) {
    map.set(pairKey, {
      firstSeenAt: now,
      passes: 1,
      hash,
      dirSignature,
      primaryRel: normPrimary,
      copyRel: normCopy,
      kind,
      primary: pTimes,
      copy: cTimes,
    });
    if (normPrimary && normCopy && hash) {
      await recordWaitingIdentical(archiveDir, {
        pairKey,
        primaryRel: normPrimary,
        copyRel: normCopy,
        hash,
        kind,
        firstSeenAt: now,
      });
    }
    return { ready: false };
  }

  prev.passes += 1;
  if (normPrimary) prev.primaryRel = normPrimary;
  if (normCopy) prev.copyRel = normCopy;
  const quiet = identicalCopyQuietMs;
  const processElapsed = now - prev.firstSeenAt;
  const primaryTouch = Math.max(pTimes.mtimeMs, pTimes.ctimeMs);
  const copyTouch = Math.max(cTimes.mtimeMs, cTimes.ctimeMs);

  if (
    prev.passes < 2 ||
    processElapsed < quiet ||
    now - primaryTouch < quiet ||
    now - copyTouch < quiet
  ) {
    if (normPrimary && normCopy && hash) {
      await recordWaitingIdentical(archiveDir, {
        pairKey,
        primaryRel: normPrimary,
        copyRel: normCopy,
        hash,
        kind,
        firstSeenAt: prev.firstSeenAt,
      });
    }
    return { ready: false };
  }

  // Final re-stat and re-read verification immediately before retiring.
  const [freshPStat, freshCStat, freshPBuf, freshCBuf] = await Promise.all([
    fs.stat(primaryAbs).catch(() => null),
    fs.stat(copyAbs).catch(() => null),
    fs.readFile(primaryAbs).catch(() => null),
    fs.readFile(copyAbs).catch(() => null),
  ]);
  if (
    !freshPStat?.isFile() ||
    !freshCStat?.isFile() ||
    !freshPBuf ||
    !freshCBuf ||
    !sameStatTimes(statTimes(freshPStat), pTimes) ||
    !sameStatTimes(statTimes(freshCStat), cTimes) ||
    sha256Hex(freshPBuf) !== hash ||
    sha256Hex(freshCBuf) !== hash
  ) {
    const nextHash = freshCBuf ? sha256Hex(freshCBuf) : '';
    map.set(pairKey, {
      firstSeenAt: now,
      passes: 1,
      hash: nextHash,
      dirSignature,
      primaryRel: normPrimary,
      copyRel: normCopy,
      kind,
      primary: statTimes(freshPStat),
      copy: statTimes(freshCStat),
    });
    if (normPrimary && normCopy && freshPBuf && freshCBuf && sha256Hex(freshPBuf) === nextHash) {
      await recordWaitingIdentical(archiveDir, {
        pairKey,
        primaryRel: normPrimary,
        copyRel: normCopy,
        hash: nextHash,
        kind,
        firstSeenAt: now,
      });
    }
    return { ready: false };
  }

  const firstSeenAt = prev.firstSeenAt;
  map.delete(pairKey);
  if (normCopy) {
    await removeWaitingIdentical(archiveDir, normCopy);
  }
  return { ready: true, buf: freshCBuf, firstSeenAt, quietMs: quiet };
}

/** Drop entries for pairs that did not appear in the current full scan pass. */
export async function pruneIdenticalPairs(archiveDir, seenKeys, { keepRels = null } = {}) {
  const map = identicalSeenByArchive.get(archiveKey(archiveDir));
  if (map) {
    for (const k of [...map.keys()]) {
      if (!seenKeys.has(k)) map.delete(k);
    }
  }
  const state = await readLedgerState(archiveDir);
  if (!state.waiting.length) return;
  const kept = state.waiting.filter((w) => {
    const k = w.pairKey || `${w.kind === 'name-collision' ? 'twin' : 'copy'}|${w.primaryRel}|${w.copyRel}`;
    if (seenKeys.has(k)) return true;
    if (keepRels && (keepRels.has(w.primaryRel) || keepRels.has(w.copyRel))) return true;
    return false;
  });
  if (kept.length !== state.waiting.length) {
    await writeLedgerState(archiveDir, {
      items: state.items,
      restoredLinks: state.restoredLinks,
      waiting: kept,
    });
  }
}

/** Path to this computer's local ledger of copies automatically moved to `.trash/`. */
export function retiredLedgerPath(archiveDir) {
  const base = path.resolve(archiveDir);
  return path.join(base, '.alexandria', `sync-retired-${localMarkerKey(base)}.json`);
}

async function readLedgerState(archiveDir) {
  const raw = await readJsonIfExists(retiredLedgerPath(archiveDir), null).catch(() => null);
  if (!raw || typeof raw !== 'object') return { items: [], restoredLinks: [], waiting: [] };
  const items = Array.isArray(raw.items)
    ? raw.items.filter(
        (x) =>
          x &&
          typeof x === 'object' &&
          typeof x.primaryRel === 'string' &&
          typeof x.hash === 'string' &&
          typeof x.trashRel === 'string'
      )
    : [];
  const restoredLinks = Array.isArray(raw.restoredLinks)
    ? raw.restoredLinks.filter(
        (x) =>
          x &&
          typeof x === 'object' &&
          typeof x.primaryRel === 'string' &&
          typeof x.restoredRel === 'string'
      )
    : [];
  const waiting = Array.isArray(raw.waiting)
    ? raw.waiting.filter(
        (x) =>
          x &&
          typeof x === 'object' &&
          typeof x.primaryRel === 'string' &&
          typeof x.copyRel === 'string' &&
          typeof x.hash === 'string'
      )
    : [];
  return { items, restoredLinks, waiting };
}

async function writeLedgerState(archiveDir, { items = [], restoredLinks = [], waiting = [] }) {
  try {
    await atomicWriteJson(retiredLedgerPath(archiveDir), {
      version: 2,
      items: items.slice(-RETIRED_MAX_ENTRIES),
      restoredLinks: restoredLinks.slice(-RETIRED_MAX_ENTRIES),
      waiting: waiting.slice(-RETIRED_MAX_ENTRIES),
    });
    waitingCacheByArchive.delete(archiveKey(archiveDir));
  } catch {
    // Non-fatal on read-only paths.
  }
}

async function recordWaitingIdentical(archiveDir, { pairKey, primaryRel, copyRel, hash, kind = 'file-copy', firstSeenAt = Date.now() }) {
  if (!archiveDir || !primaryRel || !copyRel || !hash) return;
  const normPrimary = normalizeNfcPath(primaryRel);
  const normCopy = normalizeNfcPath(copyRel);
  const copyKey = canonicalPathKey(normCopy);
  const state = await readLedgerState(archiveDir);
  const existing = state.waiting.find((w) => canonicalPathKey(normalizeNfcPath(w.copyRel)) === copyKey);
  if (
    existing &&
    canonicalPathKey(normalizeNfcPath(existing.primaryRel)) === canonicalPathKey(normPrimary) &&
    existing.hash === hash &&
    existing.kind === kind
  ) {
    return;
  }
  const nextWaiting = state.waiting.filter((w) => canonicalPathKey(normalizeNfcPath(w.copyRel)) !== copyKey);
  nextWaiting.push({
    pairKey: pairKey || `${kind === 'name-collision' ? 'twin' : 'copy'}|${normPrimary}|${normCopy}`,
    primaryRel: normPrimary,
    copyRel: normCopy,
    hash,
    kind,
    firstSeenAt: Number.isFinite(firstSeenAt) ? Math.round(firstSeenAt) : Date.now(),
  });
  await writeLedgerState(archiveDir, {
    items: state.items,
    restoredLinks: state.restoredLinks,
    waiting: nextWaiting,
  });
}

async function removeWaitingIdentical(archiveDir, copyRel) {
  if (!archiveDir || !copyRel) return;
  const copyKey = canonicalPathKey(normalizeNfcPath(copyRel));
  const state = await readLedgerState(archiveDir);
  if (!state.waiting.length) return;
  const nextWaiting = state.waiting.filter((w) => canonicalPathKey(normalizeNfcPath(w.copyRel)) !== copyKey);
  if (nextWaiting.length !== state.waiting.length) {
    await writeLedgerState(archiveDir, {
      items: state.items,
      restoredLinks: state.restoredLinks,
      waiting: nextWaiting,
    });
  }
}

async function getWaitingMap(archiveDir) {
  const base = path.resolve(archiveDir);
  const filePath = retiredLedgerPath(base);
  const k = archiveKey(base);
  const st = await fs.stat(filePath).catch(() => null);
  if (!st?.isFile()) {
    waitingCacheByArchive.delete(k);
    return null;
  }
  const mtimeMs = Math.round(st.mtimeMs);
  const cached = waitingCacheByArchive.get(k);
  if (cached && cached.filePath === filePath && cached.mtimeMs === mtimeMs && cached.size === st.size) {
    return cached.byCopyKey;
  }
  const state = await readLedgerState(base);
  const byCopyKey = new Map();
  for (const w of state.waiting) {
    byCopyKey.set(canonicalPathKey(normalizeNfcPath(w.copyRel)), w);
  }
  waitingCacheByArchive.set(k, { filePath, mtimeMs, size: st.size, byCopyKey });
  return byCopyKey;
}

const TWIN_TEXT_EXTENSIONS = new Set([
  '.md',
  '.markdown',
  '.txt',
  '.json',
  '.jsonl',
  '.csv',
  '.tsv',
  '.yaml',
  '.yml',
  '.xml',
  '.csl',
  '.bib',
  '.ris',
]);

/** What one listing of a folder says, worked out once for all its files: a folder of 250 notes is not read 250 times over.
    The listing is the key, so it is forgotten with it; whoever lists the folder again asks again. */
const foldersByListing = new WeakMap();
function folderOf(siblingNames) {
  let folder = foldersByListing.get(siblingNames);
  if (folder?.count === siblingNames.length) return folder;
  const byKey = new Map();
  for (const n of siblingNames) {
    if (n.startsWith('.') || isSyncTempFile(n)) continue;
    const key = canonicalPathKey(n);
    if (byKey.has(key)) byKey.get(key).push(n);
    else byKey.set(key, [n]);
  }
  foldersByListing.set(siblingNames, (folder = { count: siblingNames.length, byKey, waiting: new Map() }));
  return folder;
}

function canonicalTwinPrimary(name, siblingNames) {
  if (!Array.isArray(siblingNames) || siblingNames.length < 2) return null;
  // Reconcile only holds/retires identical name-collision twins for text files (never binary attachments such as pictures).
  if (!TWIN_TEXT_EXTENSIONS.has(path.posix.extname(name).toLowerCase())) return null;
  const matches = [...(folderOf(siblingNames).byKey.get(canonicalPathKey(name)) || [])];
  if (matches.length < 2) return null;
  matches.sort((a, b) => {
    const aNfc = a === a.normalize('NFC') ? 0 : 1;
    const bNfc = b === b.normalize('NFC') ? 0 : 1;
    if (aNfc !== bNfc) return aNfc - bNfc;
    return a.localeCompare(b, 'en');
  });
  return matches[0] === name ? null : matches[0];
}

/**
 * Whether `relPath` is currently an identical duplicate copy waiting out its hold
 * (either persisted in this computer's waiting list with matching bytes — even if its original
 * was just removed externally — or, when `checkSiblings` or `siblingNames` is given, byte-identical
 * to an existing primary sibling file on disk).
 */
export async function isWaitingIdenticalCopy(archiveDir, relPath, { checkSiblings = false, siblingNames = null, seenNotes = null } = {}) {
  if (!archiveDir || !relPath) return false;
  const base = path.resolve(archiveDir);
  const normRel = normalizeNfcPath(relPath);
  const copyAbs = safeResolve(base, ...normRel.split('/'));

  // 1. Check persisted waiting list first (fast stat-cached Map lookup, works across processes
  //    and even after the original was deleted from outside before the next reconcile pass).
  const folder = Array.isArray(siblingNames) ? folderOf(siblingNames) : null;
  const k = archiveKey(base);
  let waitingPromise = folder?.waiting.get(k);
  if (!waitingPromise) {
    waitingPromise = getWaitingMap(base);
    if (folder) folder.waiting.set(k, waitingPromise);
  }
  const byCopyKey = await waitingPromise;
  const entry = byCopyKey ? byCopyKey.get(canonicalPathKey(normRel)) : null;
  if (entry) {
    const copyBuf = await fs.readFile(copyAbs).catch(() => null);
    if (copyBuf && sha256Hex(copyBuf) === entry.hash) {
      return true;
    }
  }

  // 2. Stateless check against sibling files on disk (covers fresh arrivals before reconcile runs,
  //    and canonical NFC/NFD or case twins when siblingNames is already in hand).
  if (!checkSiblings && !siblingNames) return false;

  const dirRel = path.posix.dirname(normRel) === '.' ? '' : path.posix.dirname(normRel);
  const name = path.posix.basename(normRel);
  const dirAbs = dirRel ? safeResolve(base, ...dirRel.split('/')) : base;

  const sibs =
    siblingNames ||
    (await fs.readdir(dirAbs, { withFileTypes: true }).catch(() => []))
      .filter((e) => e.isFile())
      .map((e) => e.name);
  if (!sibs || sibs.length < 2) return false;

  let primaryName = canonicalTwinPrimary(name, sibs);
  if (!primaryName && checkSiblings) {
    if (`${dirRel}/`.startsWith('memory/notes/')) {
      const noteSubdir = dirRel === 'memory/notes' ? '' : dirRel.slice('memory/notes/'.length);
      const knownSeen = seenNotes ?? (await import('../notes/index-db.mjs')).knownIndexedNotePaths(base);
      const copy = await copyOfNoteOnDisk(base, dirAbs, name, sibs, { relPrefix: noteSubdir, seenNotes: knownSeen });
      if (copy?.matchedSibling && copy.matchedSibling !== name) primaryName = copy.matchedSibling;
    } else {
      const copy = parseConflictFilename(name, sibs, { allowAmbiguous: false });
      if (copy?.matchedSibling && copy.matchedSibling !== name) primaryName = copy.matchedSibling;
    }
  }
  if (!primaryName) return false;

  const primaryAbs = path.join(dirAbs, primaryName);
  if (await areSameFile(primaryAbs, copyAbs)) return false;
  const [pStat, cStat] = await Promise.all([
    fs.stat(primaryAbs).catch(() => null),
    fs.stat(copyAbs).catch(() => null),
  ]);
  if (!pStat?.isFile() || !cStat?.isFile() || pStat.size !== cStat.size) return false;
  const [pBuf, cBuf] = await Promise.all([
    fs.readFile(primaryAbs).catch(() => null),
    fs.readFile(copyAbs).catch(() => null),
  ]);
  return Boolean(pBuf && cBuf && pBuf.equals(cBuf));
}

/**
 * Batch checker for `isWaitingIdenticalCopy` inside per-row loops (search hits, note lists,
 * agent note scans): reads the waiting ledger once, known peer names once, known indexed note
 * paths once, and each touched folder's listing once instead of repeating `stat`/`readdir`/Map
 * builds for every result.
 */
export function createWaitingCopyChecker(archiveDir) {
  const base = archiveDir ? path.resolve(archiveDir) : '';
  let waitingPromise = null;
  let peersPromise = null;
  let seenNotesPromise = null;
  const dirCache = new Map();

  const loadWaiting = () => {
    if (!waitingPromise) waitingPromise = getWaitingMap(base);
    return waitingPromise;
  };
  const loadPeers = () => {
    if (!peersPromise) peersPromise = knownComputerNames(base);
    return peersPromise;
  };
  const loadSeenNotes = () => {
    if (!seenNotesPromise) {
      seenNotesPromise = import('../notes/index-db.mjs').then((m) => m.knownIndexedNotePaths(base));
    }
    return seenNotesPromise;
  };
  const loadDir = (dirAbs) => {
    let p = dirCache.get(dirAbs);
    if (!p) {
      p = fs.readdir(dirAbs, { withFileTypes: true })
        .then((entries) => {
          const sibs = entries.filter((e) => e.isFile()).map((e) => e.name);
          const byKey = new Map();
          for (const n of sibs) {
            if (n.startsWith('.') || isSyncTempFile(n)) continue;
            const key = canonicalPathKey(n);
            const list = byKey.get(key);
            if (list) list.push(n);
            else byKey.set(key, [n]);
          }
          return { sibs, byKey, sibLookup: buildSiblingLookup(sibs) };
        })
        .catch(() => ({ sibs: [], byKey: new Map(), sibLookup: new Map() }));
      dirCache.set(dirAbs, p);
    }
    return p;
  };

  const twinPrimaryFromDir = (name, dirState) => {
    if (dirState.sibs.length < 2) return null;
    if (!TWIN_TEXT_EXTENSIONS.has(path.posix.extname(name).toLowerCase())) return null;
    const raw = dirState.byKey.get(canonicalPathKey(name));
    if (!raw || raw.length < 2) return null;
    const matches = raw.slice().sort((a, b) => {
      const aNfc = a === a.normalize('NFC') ? 0 : 1;
      const bNfc = b === b.normalize('NFC') ? 0 : 1;
      if (aNfc !== bNfc) return aNfc - bNfc;
      return a.localeCompare(b, 'en');
    });
    return matches[0] === name ? null : matches[0];
  };

  return async function isWaiting(relPath, { checkSiblings = false, seenNotes = null } = {}) {
    if (!base || !relPath) return false;
    const normRel = normalizeNfcPath(relPath);
    const copyAbs = safeResolve(base, ...normRel.split('/'));

    const byCopyKey = await loadWaiting();
    const entry = byCopyKey ? byCopyKey.get(canonicalPathKey(normRel)) : null;
    if (entry) {
      const copyBuf = await fs.readFile(copyAbs).catch(() => null);
      if (copyBuf && sha256Hex(copyBuf) === entry.hash) return true;
    }

    if (!checkSiblings) return false;

    const dirRel = path.posix.dirname(normRel) === '.' ? '' : path.posix.dirname(normRel);
    const name = path.posix.basename(normRel);
    const dirAbs = dirRel ? safeResolve(base, ...dirRel.split('/')) : base;
    const dirState = await loadDir(dirAbs);
    if (dirState.sibs.length < 2) return false;

    let primaryName = twinPrimaryFromDir(name, dirState);
    if (!primaryName) {
      if (`${dirRel}/`.startsWith('memory/notes/')) {
        const noteSubdir = dirRel === 'memory/notes' ? '' : dirRel.slice('memory/notes/'.length);
        const [peers, knownSeen] = await Promise.all([loadPeers(), seenNotes ?? loadSeenNotes()]);
        const copy = await copyOfNoteOnDisk(base, dirAbs, name, dirState.sibLookup, {
          peers,
          relPrefix: noteSubdir,
          seenNotes: knownSeen,
        });
        if (copy?.matchedSibling && copy.matchedSibling !== name) primaryName = copy.matchedSibling;
      } else {
        const copy = parseConflictFilename(name, dirState.sibLookup, { allowAmbiguous: false });
        if (copy?.matchedSibling && copy.matchedSibling !== name) primaryName = copy.matchedSibling;
      }
    }
    if (!primaryName) return false;

    const primaryAbs = path.join(dirAbs, primaryName);
    if (await areSameFile(primaryAbs, copyAbs)) return false;
    const [pStat, cStat] = await Promise.all([
      fs.stat(primaryAbs).catch(() => null),
      fs.stat(copyAbs).catch(() => null),
    ]);
    if (!pStat?.isFile() || !cStat?.isFile() || pStat.size !== cStat.size) return false;
    const [pBuf, cBuf] = await Promise.all([
      fs.readFile(primaryAbs).catch(() => null),
      fs.readFile(copyAbs).catch(() => null),
    ]);
    return Boolean(pBuf && cBuf && pBuf.equals(cBuf));
  };
}

/**
 * Find every sibling identical waiting copy of `primaryRel` (matching `primaryBuf` byte-for-byte)
 * so trashing `primaryRel` moves its identical waiting copies to `.trash/` alongside it.
 */
export async function findIdenticalWaitingCopiesForFile(archiveDir, primaryRel, primaryBuf, { seenNotes = null } = {}) {
  if (!archiveDir || !primaryRel || !primaryBuf) return [];
  const base = path.resolve(archiveDir);
  const normPrimary = normalizeNfcPath(primaryRel);
  const primaryHash = sha256Hex(primaryBuf);
  const primaryAbs = safeResolve(base, ...normPrimary.split('/'));
  const dirRel = path.posix.dirname(normPrimary) === '.' ? '' : path.posix.dirname(normPrimary);
  const primaryName = path.posix.basename(normPrimary);
  const primaryNameKey = canonicalPathKey(primaryName);
  const dirAbs = dirRel ? safeResolve(base, ...dirRel.split('/')) : base;

  const candidates = new Map();
  const addCandidate = (rel) => {
    const norm = normalizeNfcPath(rel);
    if (canonicalPathKey(norm) === canonicalPathKey(normPrimary)) return;
    const key = canonicalPathKey(norm);
    if (!candidates.has(key)) candidates.set(key, norm);
  };

  // 1. Any persisted waiting entry for this primary file.
  const state = await readLedgerState(base);
  for (const w of state.waiting) {
    if (matchesRelPath(w.primaryRel, normPrimary, false)) {
      addCandidate(w.copyRel);
    }
  }

  // 2. Any sibling copy or canonical twin on disk in the same directory.
  const entries = await fs.readdir(dirAbs, { withFileTypes: true }).catch(() => []);
  const siblingNames = entries.filter((e) => e.isFile()).map((e) => e.name);
  for (const e of entries) {
    if (!e.isFile() || e.name === primaryName || e.name.startsWith('.') || isSyncTempFile(e.name)) continue;
    const candRel = dirRel ? `${dirRel}/${e.name}` : e.name;
    if (canonicalPathKey(e.name) === primaryNameKey) {
      addCandidate(candRel);
      continue;
    }
    const copy = await copyIn(dirRel, dirAbs, e.name, siblingNames, {
      archiveDir: base,
      seenNotes,
    }).catch(() => null);
    if (copy?.matchedSibling && canonicalPathKey(copy.matchedSibling) === primaryNameKey) {
      addCandidate(candRel);
    }
  }

  const found = [];
  for (const candRel of candidates.values()) {
    const candAbs = safeResolve(base, ...candRel.split('/'));
    if (await areSameFile(primaryAbs, candAbs)) continue;
    const st = await fs.stat(candAbs).catch(() => null);
    if (!st?.isFile() || st.size !== primaryBuf.length) continue;
    const buf = await fs.readFile(candAbs).catch(() => null);
    if (!buf || sha256Hex(buf) !== primaryHash) continue;
    found.push({ rel: candRel, abs: candAbs });
  }
  return found;
}

/**
 * Retire any waiting identical copy whose original was removed from outside (e.g. deleted on another
 * computer) while the copy itself remained unchanged. Copies whose bytes diverged are kept.
 * Returns the archive-relative paths of retired copies.
 */
export async function retireOrphanedWaitingCopies(archiveDir) {
  const base = path.resolve(archiveDir);
  const state = await readLedgerState(base);
  if (!state.waiting.length) return [];

  const nextWaiting = [];
  const retired = [];
  let dirty = false;
  const memMap = identicalSeenByArchive.get(archiveKey(base));

  for (const w of state.waiting) {
    const primaryAbs = safeResolve(base, ...w.primaryRel.split('/'));
    const copyAbs = safeResolve(base, ...w.copyRel.split('/'));
    const [pStat, cStat] = await Promise.all([
      fs.stat(primaryAbs).catch(() => null),
      fs.stat(copyAbs).catch(() => null),
    ]);

    if (!cStat?.isFile()) {
      dirty = true;
      if (memMap && w.pairKey) memMap.delete(w.pairKey);
      continue;
    }

    if (pStat?.isFile()) {
      // Primary still exists: keep in waiting unless copy itself diverged from the identical hash.
      const copyBuf = await fs.readFile(copyAbs).catch(() => null);
      if (copyBuf && sha256Hex(copyBuf) !== w.hash) {
        dirty = true;
        if (memMap && w.pairKey) memMap.delete(w.pairKey);
        continue;
      }
      nextWaiting.push(w);
      continue;
    }

    // Primary is gone while copy still exists: retire copy if it still holds only the identical hash.
    const copyBuf = await fs.readFile(copyAbs).catch(() => null);
    if (copyBuf && sha256Hex(copyBuf) === w.hash) {
      const moved = await moveToTrash(base, copyAbs).catch(() => null);
      if (moved) {
        retired.push(w.copyRel);
        dirty = true;
        if (memMap && w.pairKey) memMap.delete(w.pairKey);
        continue;
      }
      nextWaiting.push(w);
      continue;
    }

    // Copy was modified independently (different hash): keep the copy and drop from waiting.
    dirty = true;
    if (memMap && w.pairKey) memMap.delete(w.pairKey);
  }

  if (dirty) {
    await writeLedgerState(base, {
      items: state.items,
      restoredLinks: state.restoredLinks,
      waiting: nextWaiting,
    });
  }
  return retired;
}

function matchesRelPath(candidateRel, targetRel, prefix = false) {
  const candKey = canonicalPathKey(normalizeNfcPath(candidateRel));
  const targetKey = canonicalPathKey(normalizeNfcPath(targetRel).replace(/\/+$/, ''));
  if (!targetKey) return false;
  if (candKey === targetKey) return true;
  if (prefix && candKey.startsWith(`${targetKey}/`)) return true;
  return false;
}

function rewriteMovedRel(candidateRel, fromRel, toRel, isFolder) {
  const normCand = normalizeNfcPath(candidateRel);
  const normFrom = normalizeNfcPath(fromRel).replace(/\/+$/, '');
  const normTo = normalizeNfcPath(toRel).replace(/\/+$/, '');
  const candKey = canonicalPathKey(normCand);
  const fromKey = canonicalPathKey(normFrom);
  if (candKey === fromKey) return normTo;
  if (isFolder && candKey.startsWith(`${fromKey}/`)) {
    const tail = normCand.slice(normFrom.length + 1);
    return tail ? `${normTo}/${tail}` : normTo;
  }
  return null;
}

/** Remember a copy automatically moved to `.trash/` by a sync pass so it can be restored only if the other half of the same sync replaces the original. */
export async function recordRetiredIdentical(
  archiveDir,
  {
    primaryRel,
    copyRel,
    hash,
    trashRel,
    domain = 'other',
    bytes = 0,
    kind = 'file-copy',
    firstSeenAt = Date.now(),
    quietMs = identicalCopyQuietMs,
  }
) {
  if (!archiveDir || !primaryRel || !hash || !trashRel || bytes <= 0) return;
  const now = Date.now();
  const state = await readLedgerState(archiveDir);
  const kept = state.items.filter((item) => {
    const age = now - Date.parse(item.retiredAt || 0);
    if (Number.isFinite(age) && age > RETIRED_RETENTION_MS) return false;
    return !(item.primaryRel === primaryRel && item.hash === hash && item.trashRel === trashRel);
  });
  kept.push({
    primaryRel: normalizeNfcPath(primaryRel),
    copyRel: normalizeNfcPath(copyRel || ''),
    hash,
    trashRel: normalizeNfcPath(trashRel),
    domain,
    bytes,
    kind,
    firstSeenAt: Number.isFinite(firstSeenAt) ? Math.round(firstSeenAt) : now,
    quietMs: Number.isFinite(quietMs) && quietMs >= 0 ? Math.round(quietMs) : DEFAULT_IDENTICAL_COPY_QUIET_MS,
    retiredAt: new Date(now).toISOString(),
  });
  await writeLedgerState(archiveDir, {
    items: kept,
    restoredLinks: state.restoredLinks,
    waiting: state.waiting,
  });
}

/**
 * Drop retired-duplicate ledger entries and waiting holds for `relPath` (or under `relPath/`
 * when `prefix: true`) whenever the person saves, deletes, resolves, or changes the original in this app.
 */
export async function acknowledgeLocalFileChange(archiveDir, relPath, { prefix = false } = {}) {
  if (!archiveDir || !relPath) return;
  const targets = Array.isArray(relPath) ? relPath.filter(Boolean) : [relPath];
  if (!targets.length) return;
  const memMap = identicalSeenByArchive.get(archiveKey(archiveDir));
  if (memMap) {
    for (const [k, rec] of [...memMap.entries()]) {
      if (
        (rec.primaryRel && targets.some((t) => matchesRelPath(rec.primaryRel, t, prefix))) ||
        (rec.copyRel && targets.some((t) => matchesRelPath(rec.copyRel, t, prefix)))
      ) {
        memMap.delete(k);
      }
    }
  }
  const state = await readLedgerState(archiveDir);
  if (!state.items.length && !state.waiting.length) return;
  const nextItems = state.items.filter(
    (item) => !targets.some((t) => matchesRelPath(item.primaryRel, t, prefix))
  );
  const nextWaiting = state.waiting.filter(
    (w) => !targets.some((t) => matchesRelPath(w.primaryRel, t, prefix) || matchesRelPath(w.copyRel, t, prefix))
  );
  if (nextItems.length !== state.items.length || nextWaiting.length !== state.waiting.length) {
    await writeLedgerState(archiveDir, {
      items: nextItems,
      restoredLinks: state.restoredLinks,
      waiting: nextWaiting,
    });
  }
}

/**
 * Handle an in-app rename or move of a file or folder:
 * - Drops retired-duplicate entries for both the old and new path (never restores an old copy after an in-app move).
 * - Updates any already-restored conflict links so later changes to the moved original still apply to its restored copy.
 * - Updates waiting identical pairs that moved along (while keeping unmoved waiting copies anchored to the old path
 *   so they stay hidden and are retired cleanly).
 */
export async function noteLocalFileMove(archiveDir, fromRel, toRel, { isFolder = false, extraMoves = [] } = {}) {
  if (!archiveDir || !fromRel || !toRel) return;
  const moves = [[fromRel, toRel, isFolder], ...extraMoves.map(([f, t]) => [f, t, false])];
  const memMap = identicalSeenByArchive.get(archiveKey(archiveDir));
  if (memMap) {
    for (const [k, rec] of [...memMap.entries()]) {
      if (
        moves.some(
          ([f, t, dir]) =>
            (rec.primaryRel && (matchesRelPath(rec.primaryRel, f, dir) || matchesRelPath(rec.primaryRel, t, dir))) ||
            (rec.copyRel && (matchesRelPath(rec.copyRel, f, dir) || matchesRelPath(rec.copyRel, t, dir)))
        )
      ) {
        memMap.delete(k);
      }
    }
  }
  const state = await readLedgerState(archiveDir);
  if (!state.items.length && !state.restoredLinks.length && !state.waiting.length) return;

  const nextItems = state.items.filter(
    (item) =>
      !moves.some(([f, t, dir]) => matchesRelPath(item.primaryRel, f, dir) || matchesRelPath(item.primaryRel, t, dir))
  );
  let linksChanged = false;
  const nextLinks = state.restoredLinks.map((link) => {
    let primaryRel = link.primaryRel;
    let restoredRel = link.restoredRel;
    for (const [f, t, dir] of moves) {
      const mp = rewriteMovedRel(primaryRel, f, t, dir);
      if (mp) { primaryRel = mp; linksChanged = true; }
      const mr = rewriteMovedRel(restoredRel, f, t, dir);
      if (mr) { restoredRel = mr; linksChanged = true; }
    }
    return primaryRel === link.primaryRel && restoredRel === link.restoredRel
      ? link
      : { ...link, primaryRel, restoredRel };
  });

  let waitingChanged = false;
  const nextWaiting = [];
  for (const w of state.waiting) {
    let movedCopy = null;
    let movedPrimary = null;
    for (const [f, t, dir] of moves) {
      if (!movedCopy) movedCopy = rewriteMovedRel(w.copyRel, f, t, dir);
      if (!movedPrimary) movedPrimary = rewriteMovedRel(w.primaryRel, f, t, dir);
    }
    if (!movedCopy) {
      // If a background reconcile raced the rename and parked the destination path as a waiting copy,
      // drop that hold: the person just moved their own file to this path.
      if (moves.some(([_f, t, dir]) => matchesRelPath(w.copyRel, t, dir))) {
        waitingChanged = true;
        continue;
      }
      nextWaiting.push(w);
      continue;
    }
    const nextPrimary = movedPrimary || w.primaryRel;
    const nextCopy = movedCopy;
    if (nextPrimary === w.primaryRel && nextCopy === w.copyRel) {
      nextWaiting.push(w);
      continue;
    }
    waitingChanged = true;
    nextWaiting.push({
      ...w,
      primaryRel: nextPrimary,
      copyRel: nextCopy,
      pairKey: `${w.kind === 'name-collision' ? 'twin' : 'copy'}|${nextPrimary}|${nextCopy}`,
    });
  }

  if (nextItems.length !== state.items.length || linksChanged || waitingChanged) {
    await writeLedgerState(archiveDir, {
      items: nextItems,
      restoredLinks: nextLinks,
      waiting: nextWaiting,
    });
  }
}

function primaryMatchesClosedRef(primaryRel, ref) {
  if (!primaryRel || typeof ref !== 'string') return false;
  const norm = normalizeNfcPath(primaryRel);
  if (ref === 'all:archive') return true;
  if (ref === 'all:linked-notes' || ref === 'all:notes' || ref === 'all:memory') {
    if (norm.startsWith('memory/notes/')) return true;
  }
  if (ref === 'all:notes' && norm.startsWith('notes/')) return true;
  if (ref === 'all:memory' && norm.startsWith('memory/yours/')) return true;
  if (ref === 'all:manuscripts' && norm.startsWith('manuscripts/')) return true;
  if (ref === 'note-folder:.') return norm.startsWith('memory/notes/');
  if (ref.startsWith('note-folder:')) {
    const folder = ref.slice('note-folder:'.length).replace(/^\/+|\/+$/g, '');
    if (!folder || folder === '.') return norm.startsWith('memory/notes/');
    return matchesRelPath(norm, `memory/notes/${folder}`, true);
  }
  if (ref.startsWith('note:')) {
    const rel = ref.slice('note:'.length).replace(/^\/+|\/+$/g, '');
    return matchesRelPath(norm, `memory/notes/${rel}`, false);
  }
  if (ref.startsWith('ms-')) {
    const msId = ref.split('/')[0];
    return matchesRelPath(norm, `manuscripts/${msId}`, true);
  }
  if (ref.startsWith('w-')) {
    return matchesRelPath(norm, `notes/${ref}.jsonl`, false) || matchesRelPath(norm, `books/${ref}`, true);
  }
  if (ref.startsWith('a-')) {
    return norm.startsWith('notes/') && norm.endsWith('.jsonl');
  }
  if (ref.startsWith('h-')) {
    return norm.startsWith('memory/yours/');
  }
  return false;
}

/**
 * When refs are closed in settings:
 * 1. Drop any pending retired ledger entries matching those refs (so nothing comes back after closing).
 * 2. Return note refs (`note:<rel>`) for any already-restored copies linked to those originals that
 *    still exist on disk, so they are closed in the same settings update.
 */
export async function settleRetiredForClosedRefs(archiveDir, closedRefs) {
  if (!archiveDir || !Array.isArray(closedRefs) || !closedRefs.length) return [];
  const state = await readLedgerState(archiveDir);
  if (!state.items.length && !state.restoredLinks.length) return [];

  const base = path.resolve(archiveDir);
  const now = Date.now();
  const nextItems = state.items.filter(
    (item) => !closedRefs.some((ref) => primaryMatchesClosedRef(item.primaryRel, ref))
  );

  const extraNoteRefs = [];
  const seenRefs = new Set();
  const nextLinks = [];
  let linksDirty = false;

  for (const link of state.restoredLinks) {
    const age = now - Date.parse(link.restoredAt || 0);
    if (Number.isFinite(age) && age > RESTORED_LINK_RETENTION_MS) {
      linksDirty = true;
      continue;
    }
    const restoredAbs = safeResolve(base, ...link.restoredRel.split('/'));
    const exists = await fs.stat(restoredAbs).then((s) => s.isFile(), () => false);
    if (!exists) {
      linksDirty = true;
      continue;
    }
    nextLinks.push(link);
    if (
      link.restoredRel.startsWith('memory/notes/') &&
      closedRefs.some((ref) => primaryMatchesClosedRef(link.primaryRel, ref))
    ) {
      const noteRel = link.restoredRel.slice('memory/notes/'.length);
      const ref = `note:${noteRel}`;
      const key = canonicalPathKey(ref);
      if (!seenRefs.has(key)) {
        seenRefs.add(key);
        extraNoteRefs.push({ ref, label: noteRel });
      }
    }
  }

  if (nextItems.length !== state.items.length || linksDirty) {
    await writeLedgerState(archiveDir, {
      items: nextItems,
      restoredLinks: nextLinks,
      waiting: state.waiting,
    });
  }
  return extraNoteRefs;
}

function nonEmptyLines(text) {
  return text
    .replace(/^\uFEFF/, '')
    .replace(/\r\n?/g, '\n')
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean);
}

function bufferContainsWords(candidateBuf, targetHash, targetLines) {
  if (!candidateBuf) return false;
  if (sha256Hex(candidateBuf) === targetHash) return true;
  if (!targetLines || !targetLines.length) return false;
  const text = tryUtf8(candidateBuf);
  if (text === null) return false;
  const candSet = new Set(nonEmptyLines(text));
  for (const line of targetLines) {
    if (!candSet.has(line)) return false;
  }
  return true;
}

function parseJsonlRecords(text) {
  const ids = new Set();
  const rawLines = [];
  let maxRecordMs = 0;
  for (const line of nonEmptyLines(text)) {
    try {
      const obj = JSON.parse(line);
      if (obj && typeof obj === 'object' && typeof obj.id === 'string' && obj.id) {
        ids.add(obj.id);
        for (const field of ['updated', 'updatedAt', 'deletedAt', 'modifiedAt']) {
          if (typeof obj[field] === 'string' && obj[field].includes('T')) {
            const ms = Date.parse(obj[field]);
            if (Number.isFinite(ms) && ms > maxRecordMs) maxRecordMs = ms;
          }
        }
        continue;
      }
    } catch {}
    rawLines.push(line);
  }
  return { ids, rawLines, maxRecordMs };
}

function jsonlStatusInBuffers(trashText, candidateBufs, maxOtherHalfMtime) {
  const retired = parseJsonlRecords(trashText);
  const presentIds = new Set();
  const presentRaw = new Set();
  for (const buf of candidateBufs) {
    if (!buf) continue;
    const text = tryUtf8(buf);
    if (text === null) continue;
    const parsed = parseJsonlRecords(text);
    if (parsed.maxRecordMs > maxOtherHalfMtime) return 'edited-later';
    for (const id of parsed.ids) presentIds.add(id);
    for (const line of parsed.rawLines) presentRaw.add(line);
  }
  for (const id of retired.ids) {
    if (!presentIds.has(id)) return 'missing';
  }
  for (const line of retired.rawLines) {
    if (!presentRaw.has(line)) return 'missing';
  }
  return 'present';
}

async function readActiveAndSiblingBuffers(base, primaryRel) {
  const dirRel = path.posix.dirname(primaryRel);
  const primaryName = path.posix.basename(primaryRel);
  const ext = path.posix.extname(primaryName).toLowerCase();
  const dirAbs = dirRel === '.' ? base : safeResolve(base, ...dirRel.split('/'));
  const entries = await fs.readdir(dirAbs, { withFileTypes: true }).catch(() => []);
  const stemKey = canonicalPathKey(ext ? primaryName.slice(0, -ext.length) : primaryName);
  const bufs = [];

  for (const e of entries) {
    if (!e.isFile() || e.name.startsWith('.') || isSyncTempFile(e.name)) continue;
    const eExt = path.posix.extname(e.name).toLowerCase();
    if (ext && eExt !== ext) continue;
    const eKey = canonicalPathKey(e.name);
    if (eKey !== canonicalPathKey(primaryName) && !eKey.startsWith(stemKey)) continue;
    const buf = await fs.readFile(path.join(dirAbs, e.name)).catch(() => null);
    if (buf) bufs.push(buf);
  }
  return bufs;
}

async function hasWordsInKeptVersions(base, primaryRel, targetHash, targetLines) {
  // 1. Check archive history content-addressed objects (`history/objects/<h2>/<hash><ext>`).
  const rawExt = path.posix.extname(primaryRel).toLowerCase();
  const objExt = /^\.[a-z0-9]{1,10}$/.test(rawExt) ? rawExt : '.bin';
  const objAbs = safeResolve(base, 'history', 'objects', targetHash.slice(0, 2), `${targetHash}${objExt}`);
  const objSt = await fs.stat(objAbs).catch(() => null);
  if (objSt?.isFile()) return true;

  // 2. Check manuscript versions (`manuscripts/<msId>/versions/*.json`).
  const parts = primaryRel.split('/');
  if (parts[0] === 'manuscripts' && parts.length >= 3) {
    const verDir = safeResolve(base, 'manuscripts', parts[1], 'versions');
    const entries = await fs.readdir(verDir, { withFileTypes: true }).catch(() => []);
    for (const e of entries) {
      if (!e.isFile() || !e.name.endsWith('.json')) continue;
      const raw = await fs.readFile(path.join(verDir, e.name), 'utf8').catch(() => null);
      if (!raw) continue;
      try {
        const snap = JSON.parse(raw);
        const chs = Array.isArray(snap?.chapters) ? snap.chapters : [];
        for (const ch of chs) {
          const text = typeof ch?.text === 'string' ? ch.text : '';
          if (text && bufferContainsWords(Buffer.from(text, 'utf8'), targetHash, targetLines)) return true;
        }
      } catch {}
    }
  }

  return false;
}

async function hasHashElsewhereInDomain(base, primaryRel, targetHash, expectedBytes) {
  if (!targetHash || !Number.isFinite(expectedBytes) || expectedBytes <= 0) return false;
  const normPrimary = normalizeNfcPath(primaryRel);
  const parts = normPrimary.split('/');
  let domainRootRel = '';
  if (parts[0] === 'memory' && (parts[1] === 'notes' || parts[1] === 'yours')) {
    domainRootRel = `${parts[0]}/${parts[1]}`;
  } else if (parts[0] === 'manuscripts' && parts[1]) {
    domainRootRel = `manuscripts/${parts[1]}`;
  } else {
    return false;
  }

  const rootAbs = safeResolve(base, ...domainRootRel.split('/'));
  const primaryKey = canonicalPathKey(normPrimary);
  let inspected = 0;
  const MAX_SCAN = 5000;

  async function walk(dirAbs, relPrefix) {
    const entries = await fs.readdir(dirAbs, { withFileTypes: true }).catch(() => []);
    for (const e of entries) {
      if (inspected >= MAX_SCAN) return false;
      if (e.name.startsWith('.') || e.isSymbolicLink()) continue;
      if (e.isDirectory() && e.name === 'versions' && relPrefix.startsWith('manuscripts/')) continue;
      const childRel = `${relPrefix}/${e.name}`;
      const childAbs = path.join(dirAbs, e.name);
      if (e.isDirectory()) {
        if (await walk(childAbs, childRel)) return true;
        continue;
      }
      if (!e.isFile() || isSyncTempFile(e.name)) continue;
      if (canonicalPathKey(normalizeNfcPath(childRel)) === primaryKey) continue;
      inspected += 1;
      const st = await fs.stat(childAbs).catch(() => null);
      if (!st?.isFile() || st.size !== expectedBytes) continue;
      const buf = await fs.readFile(childAbs).catch(() => null);
      if (buf && sha256Hex(buf) === targetHash) return true;
    }
    return false;
  }

  return walk(rootAbs, domainRootRel);
}

async function allocateRestoredConflictPath(base, primaryRel, preferredCopyRel) {
  const dirRel = path.posix.dirname(primaryRel);
  const primaryName = path.posix.basename(primaryRel);
  const dirAbs = dirRel === '.' ? base : safeResolve(base, ...dirRel.split('/'));
  await fs.mkdir(dirAbs, { recursive: true });
  const existing = new Set(
    (await fs.readdir(dirAbs).catch(() => [])).map((n) => canonicalPathKey(n))
  );

  // Prefer the original copy name if it is free and unambiguously recognized as a conflict copy.
  if (preferredCopyRel && path.posix.dirname(preferredCopyRel) === dirRel) {
    const prefName = path.posix.basename(preferredCopyRel);
    if (
      prefName &&
      !existing.has(canonicalPathKey(prefName)) &&
      copyOfNote(prefName, [primaryName, prefName])
    ) {
      return { rel: dirRel === '.' ? prefName : `${dirRel}/${prefName}`, abs: path.join(dirAbs, prefName) };
    }
  }

  const ext = path.posix.extname(primaryName);
  const stem = ext ? primaryName.slice(0, -ext.length) : primaryName;
  const now = new Date();
  const stamp = `${now.toISOString().slice(0, 10).replace(/-/g, '')}-${now.toISOString().slice(11, 19).replace(/:/g, '')}`;
  let name = `${stem}.conflict-${stamp}-restored${ext}`;
  let n = 2;
  while (existing.has(canonicalPathKey(name))) {
    name = `${stem}.conflict-${stamp}-restored-${n++}${ext}`;
  }
  return { rel: dirRel === '.' ? name : `${dirRel}/${name}`, abs: path.join(dirAbs, name) };
}

async function ensureRestoredCopySettings(base, primaryRel, restoredRel) {
  if (!primaryRel.startsWith('memory/notes/') || !restoredRel.startsWith('memory/notes/')) {
    return true;
  }
  const restoredNoteRel = restoredRel.slice('memory/notes/'.length);
  try {
    const { setExclusion } = await import('../memory/privacy.mjs');
    await setExclusion(base, `note:${restoredNoteRel}`, true, {
      kind: 'linked-note',
      label: restoredNoteRel,
      ensureShared: false,
    });
    return true;
  } catch {
    return false;
  }
}

/**
 * Safety net: check every copy automatically moved to `.trash/` in the local ledger.
 * Restores a copy from `.trash/` beside its original ONLY when:
 *  - the original still exists on disk (if gone from outside, it was deleted — bring nothing back),
 *  - the original was replaced from outside by a file written before the identical copy was first
 *    seen here (`mtimeMs <= firstSeenAt + skew`, where `skew` is at most 5 s),
 *  - the copy's words (or record ids for `.jsonl` files) are absent from the active file, siblings,
 *    kept versions, and other files in the same domain on this computer.
 * Restored note copies stay closed in settings until the person settles both versions, and the
 * link is kept in the ledger so later renames/closes on the original follow it.
 */
export async function recoverMissingRetiredCopies(archiveDir) {
  const base = path.resolve(archiveDir);
  const state = await readLedgerState(base);
  if (!state.items.length) return [];

  const now = Date.now();
  const nextItems = [];
  const nextLinks = [...state.restoredLinks];
  const restored = [];
  let dirty = false;

  for (const item of state.items) {
    const age = now - Date.parse(item.retiredAt || 0);
    if (Number.isFinite(age) && age > RETIRED_RETENTION_MS) {
      dirty = true;
      continue;
    }

    const trashAbs = safeResolve(base, ...item.trashRel.split('/'));
    const trashBuf = await fs.readFile(trashAbs).catch(() => null);
    if (!trashBuf || sha256Hex(trashBuf) !== item.hash) {
      dirty = true;
      continue;
    }

    const primaryAbs = safeResolve(base, ...item.primaryRel.split('/'));
    const primaryStat = await fs.stat(primaryAbs).catch(() => null);
    // Point 3: original gone from outside is a deletion — drop ledger entry, restore nothing.
    if (!primaryStat || !primaryStat.isFile()) {
      dirty = true;
      continue;
    }

    const primaryBuf = await fs.readFile(primaryAbs).catch(() => null);
    if (!primaryBuf) {
      nextItems.push(item);
      continue;
    }

    const isJsonl = item.primaryRel.toLowerCase().endsWith('.jsonl');
    const trashText = tryUtf8(trashBuf);
    const targetLines = trashText !== null ? nonEmptyLines(trashText) : null;
    const firstSeenAt = Number.isFinite(item.firstSeenAt) ? item.firstSeenAt : Date.parse(item.retiredAt || 0) || now;
    const quietMs = Number.isFinite(item.quietMs) && item.quietMs >= 0 ? item.quietMs : DEFAULT_IDENTICAL_COPY_QUIET_MS;
    const skewMs = Math.min(CLOCK_SKEW_MS, Math.floor(quietMs / 2));
    const maxOtherHalfMtime = firstSeenAt + skewMs;

    if (sha256Hex(primaryBuf) === item.hash) {
      nextItems.push(item);
      continue;
    }

    // Point 2: a file written after the identical copy first appeared is a later edit — drop entry, restore nothing.
    if (primaryStat.mtimeMs > maxOtherHalfMtime) {
      dirty = true;
      continue;
    }

    const activeBufs = await readActiveAndSiblingBuffers(base, item.primaryRel);
    if (isJsonl && trashText !== null) {
      const status = jsonlStatusInBuffers(trashText, activeBufs, maxOtherHalfMtime);
      if (status === 'edited-later') {
        dirty = true;
        continue;
      }
      if (status === 'present') {
        nextItems.push(item);
        continue;
      }
    } else if (activeBufs.some((buf) => bufferContainsWords(buf, item.hash, targetLines))) {
      nextItems.push(item);
      continue;
    }

    const inKept = await hasWordsInKeptVersions(base, item.primaryRel, item.hash, targetLines);
    if (inKept) {
      nextItems.push(item);
      continue;
    }

    // If the exact retired bytes exist under another name in the same domain (the original was renamed
    // or moved outside the app and an older file took its former name), nothing was lost — drop entry.
    const movedElsewhere = await hasHashElsewhereInDomain(
      base,
      item.primaryRel,
      item.hash,
      trashBuf.length
    );
    if (movedElsewhere) {
      dirty = true;
      continue;
    }

    // Original was replaced from outside by an older-written other half of the same sync: restore side by side.
    const target = await allocateRestoredConflictPath(base, item.primaryRel, item.copyRel);
    const settingsReady = await ensureRestoredCopySettings(base, item.primaryRel, target.rel);
    if (!settingsReady) {
      nextItems.push(item);
      continue;
    }
    await atomicWriteFile(target.abs, trashBuf);
    nextLinks.push({
      primaryRel: item.primaryRel,
      restoredRel: target.rel,
      domain: item.domain,
      restoredAt: new Date(now).toISOString(),
    });
    restored.push({ primaryRel: item.primaryRel, restoredRel: target.rel, trashRel: item.trashRel });
    dirty = true;
  }

  if (dirty) {
    await writeLedgerState(base, {
      items: nextItems,
      restoredLinks: nextLinks,
      waiting: state.waiting,
    });
  }
  return restored;
}
