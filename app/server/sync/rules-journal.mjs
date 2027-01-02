// Per-computer rules press journal stored in Alexandria's own app data folder (outside every
// library), plus the quiet-window hold for subsumed settings conflict copies.
//
// Core model:
// - This computer records every press it makes into its own local journal (`presses: [...]`).
// - Bringing two computers together is pure set union (`unionPresses`): no journal retirement
//   heuristics and no inference from another computer's resulting document.
// - Each press gets a monotonic stamp `max(now, highestKnownStamp + 1)` and this computer's id.
import crypto from 'node:crypto';
import fsSync from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';
import { localComputerKey, resolveAppDataDir } from './archive-meta.mjs';
import {
  appendPressesFast,
  compactPresses,
  extractPressesFromSources,
  markLegacyAutoAllows,
  maxPressStamp,
  nextPressStamp,
  normalizePress,
  parseStampMs,
  unionPresses,
} from './rules-presses.mjs';

export const DEFAULT_RULES_COPY_QUIET_MS = 10 * 60 * 1000; // 10 quiet minutes

let rulesCopyQuietMs = DEFAULT_RULES_COPY_QUIET_MS;

const journalCache = new Map(); // journalPath -> { stamp, data }
const rulesCopyHoldByArchive = new Map(); // archiveKey -> Map<copyPathKey, { firstSeenAt, passes, mainHash, copyStamp }>

const isObject = (x) => Boolean(x) && typeof x === 'object' && !Array.isArray(x);

function archiveKey(archiveDir) {
  const resolved = path.resolve(archiveDir);
  return process.platform === 'win32' ? resolved.toLowerCase() : resolved;
}

function pathKey(filePath) {
  const resolved = path.resolve(filePath);
  return process.platform === 'win32' ? resolved.toLowerCase() : resolved;
}

/** Override quiet window before a subsumed settings conflict copy moves to `.trash/` (used by tests). */
export function setRulesCopyQuietMs(ms) {
  rulesCopyQuietMs = typeof ms === 'number' && Number.isFinite(ms) && ms >= 0 ? ms : DEFAULT_RULES_COPY_QUIET_MS;
}

export function getRulesCopyQuietMs() {
  return rulesCopyQuietMs;
}

export function clearRulesCopyHold(archiveDir = null) {
  if (archiveDir) rulesCopyHoldByArchive.delete(archiveKey(archiveDir));
  else rulesCopyHoldByArchive.clear();
}

/** Path to this computer's local rules journal for `archiveDir` inside Alexandria's app data folder. */
export function rulesJournalPath(archiveDir) {
  const hash = crypto.createHash('sha256').update(archiveKey(archiveDir)).digest('hex').slice(0, 16);
  return path.join(resolveAppDataDir(), 'rules-journal', `${hash}.json`);
}

function statStampSync(filePath) {
  try {
    const st = fsSync.statSync(filePath, { throwIfNoEntry: false });
    if (!st || !st.isFile()) return null;
    return `${st.ino}:${st.size}:${st.mtimeMs}:${st.ctimeMs}`;
  } catch {
    return null;
  }
}

export function emptyJournal() {
  return { version: 3, highWater: 0, presses: [] };
}

function migrateLegacyJournalEntries(raw) {
  const out = [];
  const computer = 'migrated';
  if (isObject(raw.entries)) {
    for (const v of Object.values(raw.entries)) {
      if (!isObject(v) || typeof v.ref !== 'string') continue;
      const stamp = parseStampMs(v.stamp);
      if (stamp <= 0) continue;
      if (v.state === 'closed') {
        const p = v.revokeOnly
          ? normalizePress({ op: 'revoke', ref: v.ref, computer, stamp })
          : normalizePress({
              op: 'close',
              ref: v.entry?.ref || v.ref,
              computer,
              stamp,
              kind: v.entry?.kind,
              label: v.entry?.label,
              added: v.entry?.added,
              files: v.entry?.files,
              was: v.entry?.was,
              id: v.entry?.id,
              numbered: v.entry?.numbered,
              shared: v.entry?.shared,
              fromRename: v.entry?.fromRename,
            });
        if (p) out.push(p);
      } else if (v.state === 'open') {
        const p = v.allowEntry
          ? normalizePress({
              op: 'allow',
              ref: v.allowEntry.ref || v.ref,
              computer,
              stamp,
              kind: v.allowEntry.kind,
              label: v.allowEntry.label,
              added: v.allowEntry.added,
              files: v.allowEntry.files,
              was: v.allowEntry.was,
              id: v.allowEntry.id,
              numbered: v.allowEntry.numbered || v.numbered,
              shared: v.allowEntry.shared || v.shared,
            })
          : normalizePress({
              op: 'open',
              ref: v.ref,
              computer,
              stamp,
              numbered: v.numbered,
              shared: v.shared,
            });
        if (p) out.push(p);
      }
    }
  } else if (isObject(raw.closed)) {
    for (const v of Object.values(raw.closed)) {
      if (!isObject(v) || !isObject(v.entry) || typeof v.entry.ref !== 'string') continue;
      const stamp = parseStampMs(v.closedAt);
      if (stamp <= 0) continue;
      const p = normalizePress({
        op: 'close',
        ref: v.entry.ref,
        computer,
        stamp,
        kind: v.entry.kind,
        label: v.entry.label,
        added: v.entry.added,
        files: v.entry.files,
        was: v.entry.was,
        id: v.entry.id,
        numbered: v.entry.numbered,
        shared: v.entry.shared,
      });
      if (p) out.push(p);
    }
  }
  return compactPresses(out);
}

function normalizeJournal(raw) {
  if (!isObject(raw)) return emptyJournal();
  const basePresses = Array.isArray(raw.presses)
    ? compactPresses(raw.presses)
    : migrateLegacyJournalEntries(raw);
  const presses = markLegacyAutoAllows(basePresses).presses;
  const highWater = Math.max(parseStampMs(raw.highWater), maxPressStamp(presses));
  return { version: 3, highWater, presses };
}

function cloneJournal(j) {
  return {
    version: 3,
    highWater: parseStampMs(j?.highWater),
    presses: Array.isArray(j?.presses) ? j.presses.map((p) => ({ ...p })) : [],
  };
}

export function readJournalSync(archiveDir) {
  if (!archiveDir) return null;
  const filePath = rulesJournalPath(archiveDir);
  const stamp = statStampSync(filePath);
  if (!stamp) {
    journalCache.delete(filePath);
    return null;
  }
  const hit = journalCache.get(filePath);
  if (hit && hit.stamp === stamp) return cloneJournal(hit.data);
  try {
    const parsed = normalizeJournal(JSON.parse(fsSync.readFileSync(filePath, 'utf8')));
    journalCache.set(filePath, { stamp, data: parsed });
    return cloneJournal(parsed);
  } catch {
    journalCache.delete(filePath);
    return null;
  }
}

/**
 * Read cached journal metadata (`{ stamp, highWater, presses }`) without cloning `presses`.
 * Callers must treat `presses` as read-only.
 */
export function readJournalMetaSync(archiveDir) {
  if (!archiveDir) return { stamp: 'NONE', highWater: 0, presses: [] };
  const filePath = rulesJournalPath(archiveDir);
  const stamp = statStampSync(filePath);
  if (!stamp) {
    journalCache.delete(filePath);
    return { stamp: 'NONE', highWater: 0, presses: [] };
  }
  const hit = journalCache.get(filePath);
  if (hit && hit.stamp === stamp) {
    return { stamp, highWater: hit.data.highWater, presses: hit.data.presses };
  }
  try {
    const parsed = normalizeJournal(JSON.parse(fsSync.readFileSync(filePath, 'utf8')));
    journalCache.set(filePath, { stamp, data: parsed });
    return { stamp, highWater: parsed.highWater, presses: parsed.presses };
  } catch {
    journalCache.delete(filePath);
    return { stamp: 'NONE', highWater: 0, presses: [] };
  }
}

export function readJournalPresses(archiveDir) {
  const j = readJournalSync(archiveDir);
  return j ? j.presses : [];
}

export function hasLocalRulesJournal(archiveDir) {
  const j = readJournalSync(archiveDir);
  return Boolean(j && j.presses.length > 0);
}

function writeJournalSync(archiveDir, journal) {
  if (!archiveDir) return false;
  const filePath = rulesJournalPath(archiveDir);
  const presses = compactPresses(journal?.presses || []);
  const highWater = Math.max(parseStampMs(journal?.highWater), maxPressStamp(presses));
  const payload = { version: 3, highWater, presses };
  try {
    fsSync.mkdirSync(path.dirname(filePath), { recursive: true });
    const tmp = `${filePath}.${process.pid}.${crypto.randomBytes(4).toString('hex')}.tmp`;
    fsSync.writeFileSync(tmp, `${JSON.stringify(payload)}\n`, 'utf8');
    try {
      fsSync.renameSync(tmp, filePath);
    } catch {
      try { fsSync.unlinkSync(tmp); } catch {}
      return false;
    }
    const stamp = statStampSync(filePath);
    if (stamp) journalCache.set(filePath, { stamp, data: payload });
    else journalCache.delete(filePath);
    return true;
  } catch {
    // Non-fatal when the app data folder cannot be written; quiet hold alone handles copies.
    journalCache.delete(filePath);
    return false;
  }
}

/**
 * Prepare stamped presses on THIS computer without writing to disk yet, so callers can persist
 * `privacy/exclusions.json` first and only commit the local journal if the write succeeds.
 */
export function prepareLocalPresses(
  archiveDir,
  rawPresses,
  knownDocs = [],
  { nowMs = Date.now(), mtimes = null, floorStamp = 0, precomputedBasePresses = null } = {}
) {
  const journalMeta = readJournalMetaSync(archiveDir);
  const basePresses = Array.isArray(precomputedBasePresses)
    ? precomputedBasePresses
    : extractPressesFromSources(knownDocs, journalMeta.presses, { mtimes }).presses;
  let floor = Math.max(
    parseStampMs(journalMeta.highWater),
    parseStampMs(floorStamp),
    maxPressStamp(basePresses),
    ...(Array.isArray(knownDocs) ? knownDocs.map((d) => parseStampMs(d?.updated)) : [])
  );
  const computer = localComputerKey();
  const now = Number.isFinite(nowMs) ? Math.trunc(nowMs) : Date.now();
  const stamped = [];
  for (const raw of Array.isArray(rawPresses) ? rawPresses : []) {
    if (!raw || typeof raw !== 'object') continue;
    const stamp = nextPressStamp([], now, floor);
    floor = stamp;
    const normalized = normalizePress({ ...raw, computer, stamp });
    if (normalized) stamped.push(normalized);
  }
  const journalPresses = appendPressesFast(journalMeta.presses, stamped);
  const nextJournal = { version: 3, highWater: floor, presses: journalPresses };
  const allPresses = appendPressesFast(basePresses, stamped);
  return {
    presses: stamped,
    journalPresses,
    basePresses,
    allPresses,
    maxStamp: floor,
    commit: () => (stamped.length > 0 ? writeJournalSync(archiveDir, nextJournal) : true),
  };
}

/**
 * Record one or more explicit presses on THIS computer into its local app-data journal, assigning
 * strictly monotonic stamps above all observed presses and docs.
 */
export function recordLocalPresses(archiveDir, rawPresses, knownDocs = [], opts = {}) {
  const prepared = prepareLocalPresses(archiveDir, rawPresses, knownDocs, opts);
  prepared.commit();
  return prepared;
}

/** Remember an observed press stamp in this computer's high-water mark so skewed clocks never regress. */
export function noteObservedStamp(archiveDir, stamp) {
  const s = parseStampMs(stamp);
  if (!archiveDir || s <= 0) return;
  const journal = readJournalSync(archiveDir) || emptyJournal();
  if (s <= journal.highWater) return;
  writeJournalSync(archiveDir, { ...journal, highWater: s });
}

/**
 * Quiet-window check before a background sync pass moves an already-subsumed `exclusions-*.json`
 * conflict copy to `.trash/`. Requires the merged `exclusions.json` and the copy to remain
 * unchanged across at least two passes and at least `rulesCopyQuietMs` (default 10 minutes).
 */
export async function checkRulesCopyReady(archiveDir, copyPath, mainBufHash, now = Date.now()) {
  const aKey = archiveKey(archiveDir);
  let map = rulesCopyHoldByArchive.get(aKey);
  if (!map) {
    map = new Map();
    rulesCopyHoldByArchive.set(aKey, map);
  }
  const cKey = pathKey(copyPath);
  const st = await fs.stat(copyPath).catch(() => null);
  if (!st || !st.isFile()) {
    map.delete(cKey);
    return false;
  }
  const quiet = rulesCopyQuietMs;
  if (quiet === 0) {
    map.delete(cKey);
    return true;
  }
  const copyStamp = `${st.size}:${Math.round(st.mtimeMs)}:${Math.round(st.ctimeMs || 0)}`;
  const prev = map.get(cKey);
  const unchanged = prev && prev.mainHash === mainBufHash && prev.copyStamp === copyStamp;
  if (!unchanged) {
    map.set(cKey, { firstSeenAt: now, passes: 1, mainHash: mainBufHash, copyStamp });
    return false;
  }
  prev.passes += 1;
  const copyTouch = Math.max(Math.round(st.mtimeMs), Math.round(st.ctimeMs || 0));
  if (prev.passes < 2 || now - prev.firstSeenAt < quiet || now - copyTouch < quiet) {
    return false;
  }
  map.delete(cKey);
  return true;
}

export function pruneRulesCopyHold(archiveDir, activeCopyPaths) {
  const map = rulesCopyHoldByArchive.get(archiveKey(archiveDir));
  if (!map) return;
  const activeKeys = new Set((activeCopyPaths || []).map(pathKey));
  for (const k of [...map.keys()]) {
    if (!activeKeys.has(k)) map.delete(k);
  }
}
