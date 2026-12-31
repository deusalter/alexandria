// Holds identical duplicate sync copies (and NFC/NFD or case twins) before retiring them to `.trash/`,
// so a sync client that writes the copy before replacing the original never loses its backup mid-sync.
// Also remembers hashes retired by automatic passes and restores a copy from `.trash/` as a conflict copy
// only when the original is replaced from outside by an older-written other half of the same sync.
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { atomicWriteFile, atomicWriteJson, readJsonIfExists, safeResolve } from '../fs-atomic.mjs';
import { localMarkerKey } from './archive-meta.mjs';
import { canonicalPathKey, isSyncTempFile, normalizeNfcPath } from './names.mjs';
import { copyOfNote } from './pages.mjs';

export const DEFAULT_IDENTICAL_COPY_QUIET_MS = 10 * 60 * 1000; // 10 quiet minutes
const CLOCK_SKEW_MS = 5_000; // 5 s tolerance for clock skew between computers
const RETIRED_MAX_ENTRIES = 500;
const RETIRED_RETENTION_MS = 14 * 24 * 60 * 60 * 1000; // 14 days
const RESTORED_LINK_RETENTION_MS = 30 * 24 * 60 * 60 * 1000; // 30 days
const STRICT_UTF8 = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });

let identicalCopyQuietMs = DEFAULT_IDENTICAL_COPY_QUIET_MS;

// Process-scoped only: a restart always starts the ten-minute hold anew.
const identicalSeenByArchive = new Map();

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
  identicalSeenByArchive.delete(archiveKey(archiveDir));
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
  { pairKey, primaryAbs, copyAbs, primaryStat, copyStat, hash, dirSignature, now = Date.now() }
) {
  const map = getSeenMap(archiveDir);
  const pTimes = statTimes(primaryStat);
  const cTimes = statTimes(copyStat);
  const prev = map.get(pairKey);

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
      primary: pTimes,
      copy: cTimes,
    });
    return { ready: false };
  }

  prev.passes += 1;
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
    map.set(pairKey, {
      firstSeenAt: now,
      passes: 1,
      hash: freshCBuf ? sha256Hex(freshCBuf) : '',
      dirSignature,
      primary: statTimes(freshPStat),
      copy: statTimes(freshCStat),
    });
    return { ready: false };
  }

  const firstSeenAt = prev.firstSeenAt;
  map.delete(pairKey);
  return { ready: true, buf: freshCBuf, firstSeenAt, quietMs: quiet };
}

/** Drop entries for pairs that did not appear in the current full scan pass. */
export function pruneIdenticalPairs(archiveDir, seenKeys) {
  const map = identicalSeenByArchive.get(archiveKey(archiveDir));
  if (!map) return;
  for (const k of [...map.keys()]) {
    if (!seenKeys.has(k)) map.delete(k);
  }
}

/** Path to this computer's local ledger of copies automatically moved to `.trash/`. */
export function retiredLedgerPath(archiveDir) {
  const base = path.resolve(archiveDir);
  return path.join(base, '.alexandria', `sync-retired-${localMarkerKey(base)}.json`);
}

async function readLedgerState(archiveDir) {
  const raw = await readJsonIfExists(retiredLedgerPath(archiveDir), null).catch(() => null);
  if (!raw || typeof raw !== 'object') return { items: [], restoredLinks: [] };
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
  return { items, restoredLinks };
}

async function writeLedgerState(archiveDir, { items = [], restoredLinks = [] }) {
  try {
    await atomicWriteJson(retiredLedgerPath(archiveDir), {
      version: 2,
      items: items.slice(-RETIRED_MAX_ENTRIES),
      restoredLinks: restoredLinks.slice(-RETIRED_MAX_ENTRIES),
    });
  } catch {
    // Non-fatal on read-only paths.
  }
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
  await writeLedgerState(archiveDir, { items: kept, restoredLinks: state.restoredLinks });
}

/**
 * Drop retired-duplicate ledger entries for `relPath` (or under `relPath/` when `prefix: true`)
 * whenever the person saves, deletes, resolves, or changes the original in this app.
 */
export async function acknowledgeLocalFileChange(archiveDir, relPath, { prefix = false } = {}) {
  if (!archiveDir || !relPath) return;
  const targets = Array.isArray(relPath) ? relPath.filter(Boolean) : [relPath];
  if (!targets.length) return;
  const state = await readLedgerState(archiveDir);
  if (!state.items.length) return;
  const nextItems = state.items.filter(
    (item) => !targets.some((t) => matchesRelPath(item.primaryRel, t, prefix))
  );
  if (nextItems.length !== state.items.length) {
    await writeLedgerState(archiveDir, { items: nextItems, restoredLinks: state.restoredLinks });
  }
}

/**
 * Handle an in-app rename or move of a file or folder:
 * - Drops retired-duplicate entries for both the old and new path (never restores an old copy after an in-app move).
 * - Updates any already-restored conflict links so later changes to the moved original still apply to its restored copy.
 */
export async function noteLocalFileMove(archiveDir, fromRel, toRel, { isFolder = false, extraMoves = [] } = {}) {
  if (!archiveDir || !fromRel || !toRel) return;
  const state = await readLedgerState(archiveDir);
  if (!state.items.length && !state.restoredLinks.length) return;

  const moves = [[fromRel, toRel, isFolder], ...extraMoves.map(([f, t]) => [f, t, false])];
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

  if (nextItems.length !== state.items.length || linksChanged) {
    await writeLedgerState(archiveDir, { items: nextItems, restoredLinks: nextLinks });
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
    await writeLedgerState(archiveDir, { items: nextItems, restoredLinks: nextLinks });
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
  const primaryNoteRel = primaryRel.slice('memory/notes/'.length);
  const restoredNoteRel = restoredRel.slice('memory/notes/'.length);
  try {
    const { isNoteAllowedForAgents } = await import('../notes/privacy.mjs');
    const allowed = await isNoteAllowedForAgents(base, primaryNoteRel);
    if (allowed) return true;
  } catch {
    // Fail closed if original's standing cannot be confirmed.
  }
  try {
    const { setExclusion } = await import('../memory/privacy.mjs');
    await setExclusion(base, `note:${restoredNoteRel}`, true, {
      kind: 'linked-note',
      label: restoredNoteRel,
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
 *    and kept versions on this computer.
 * Whenever a copy is restored, its settings match the original (failing closed if uncertain) and
 * the link is kept in the ledger so later renames/closes on the original follow it.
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

    // Original was replaced from outside by an older-written other half of the same sync: restore!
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
    await writeLedgerState(base, { items: nextItems, restoredLinks: nextLinks });
  }
  return restored;
}
