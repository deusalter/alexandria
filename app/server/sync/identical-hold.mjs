// Holds identical duplicate sync copies (and NFC/NFD or case twins) before retiring them to `.trash/`,
// so a sync client that writes the copy before replacing the original never loses its backup mid-sync.
// Also remembers hashes retired by automatic passes and restores a copy from `.trash/` as a conflict copy
// if those words are later absent from every active file, conflict copy, and kept version on this computer.
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { atomicWriteFile, atomicWriteJson, readJsonIfExists, safeResolve } from '../fs-atomic.mjs';
import { localMarkerKey } from './archive-meta.mjs';
import { canonicalPathKey, isSyncTempFile, normalizeNfcPath } from './names.mjs';
import { copyOfNote } from './pages.mjs';

export const DEFAULT_IDENTICAL_COPY_QUIET_MS = 10 * 60 * 1000; // 10 quiet minutes
const RETIRED_MAX_ENTRIES = 500;
const RETIRED_RETENTION_MS = 14 * 24 * 60 * 60 * 1000; // 14 days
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

  map.delete(pairKey);
  return { ready: true, buf: freshCBuf };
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

async function readLedger(archiveDir) {
  const raw = await readJsonIfExists(retiredLedgerPath(archiveDir), null).catch(() => null);
  if (!raw || typeof raw !== 'object' || !Array.isArray(raw.items)) return [];
  return raw.items.filter((x) => x && typeof x === 'object' && typeof x.primaryRel === 'string' && typeof x.hash === 'string' && typeof x.trashRel === 'string');
}

async function writeLedger(archiveDir, items) {
  try {
    const trimmed = items.slice(-RETIRED_MAX_ENTRIES);
    await atomicWriteJson(retiredLedgerPath(archiveDir), { version: 1, items: trimmed });
  } catch {
    // Non-fatal on read-only paths.
  }
}

/** Remember a copy automatically moved to `.trash/` by a sync pass so it can be restored if its words go missing. */
export async function recordRetiredIdentical(
  archiveDir,
  { primaryRel, copyRel, hash, trashRel, domain = 'other', bytes = 0, kind = 'file-copy' }
) {
  if (!archiveDir || !primaryRel || !hash || !trashRel || bytes <= 0) return;
  const now = Date.now();
  const prev = await readLedger(archiveDir);
  const kept = prev.filter((item) => {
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
    retiredAt: new Date(now).toISOString(),
  });
  await writeLedger(archiveDir, kept);
}

/**
 * Mark retired-duplicate records for `relPath` as superseded when the person intentionally
 * edits, trashes, or resolves `relPath` in this app.
 */
export async function acknowledgeLocalFileChange(archiveDir, relPath) {
  if (!archiveDir || !relPath) return;
  const items = await readLedger(archiveDir);
  if (!items.length) return;
  const targetKey = canonicalPathKey(normalizeNfcPath(relPath));
  const next = items.filter((item) => canonicalPathKey(item.primaryRel) !== targetKey);
  if (next.length !== items.length) {
    await writeLedger(archiveDir, next);
  }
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

async function hasWordsInActiveOrSiblings(base, primaryRel, targetHash, targetLines) {
  const dirRel = path.posix.dirname(primaryRel);
  const primaryName = path.posix.basename(primaryRel);
  const ext = path.posix.extname(primaryName).toLowerCase();
  const dirAbs = dirRel === '.' ? base : safeResolve(base, ...dirRel.split('/'));
  const entries = await fs.readdir(dirAbs, { withFileTypes: true }).catch(() => []);
  const stemKey = canonicalPathKey(ext ? primaryName.slice(0, -ext.length) : primaryName);

  for (const e of entries) {
    if (!e.isFile() || e.name.startsWith('.') || isSyncTempFile(e.name)) continue;
    const eExt = path.posix.extname(e.name).toLowerCase();
    if (ext && eExt !== ext) continue;
    const eKey = canonicalPathKey(e.name);
    // Check primary file itself and any conflict copy / twin sharing its stem.
    if (eKey !== canonicalPathKey(primaryName) && !eKey.startsWith(stemKey)) continue;
    const buf = await fs.readFile(path.join(dirAbs, e.name)).catch(() => null);
    if (bufferContainsWords(buf, targetHash, targetLines)) return true;
  }
  return false;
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

  // 3. Check intentional user note trash (`trash/notes/<id>/...`) when the note itself is gone.
  if (parts[0] === 'memory' && parts[1] === 'notes') {
    const primaryAbs = safeResolve(base, ...parts);
    const primaryExists = await fs.stat(primaryAbs).then((s) => s.isFile(), () => false);
    if (!primaryExists) {
      const trashNotesDir = safeResolve(base, 'trash', 'notes');
      const dirs = await fs.readdir(trashNotesDir, { withFileTypes: true }).catch(() => []);
      for (const d of dirs) {
        if (!d.isDirectory()) continue;
        const inner = await fs.readdir(path.join(trashNotesDir, d.name), { withFileTypes: true }).catch(() => []);
        for (const f of inner) {
          if (!f.isFile() || f.name === 'meta.json') continue;
          const buf = await fs.readFile(path.join(trashNotesDir, d.name, f.name)).catch(() => null);
          if (bufferContainsWords(buf, targetHash, targetLines)) return true;
        }
      }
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

/**
 * Safety net: check every copy automatically moved to `.trash/` in the local ledger.
 * If those words are now absent from every active file, conflict copy, and kept version
 * on this computer, restore the copy from `.trash/` beside its original as a conflict copy.
 */
export async function recoverMissingRetiredCopies(archiveDir) {
  const base = path.resolve(archiveDir);
  const items = await readLedger(base);
  if (!items.length) return [];

  const now = Date.now();
  const next = [];
  const restored = [];
  let dirty = false;

  for (const item of items) {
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

    const trashText = tryUtf8(trashBuf);
    const targetLines = trashText !== null ? nonEmptyLines(trashText) : null;

    const inActive = await hasWordsInActiveOrSiblings(base, item.primaryRel, item.hash, targetLines);
    if (inActive) {
      next.push(item);
      continue;
    }

    const inKept = await hasWordsInKeptVersions(base, item.primaryRel, item.hash, targetLines);
    if (inKept) {
      next.push(item);
      continue;
    }

    // Words are nowhere in active files, conflict copies, or kept versions: restore from `.trash/`!
    const target = await allocateRestoredConflictPath(base, item.primaryRel, item.copyRel);
    await atomicWriteFile(target.abs, trashBuf);
    restored.push({ primaryRel: item.primaryRel, restoredRel: target.rel, trashRel: item.trashRel });
    dirty = true;
  }

  if (dirty) {
    await writeLedger(base, next);
  }
  return restored;
}
