// Per-computer rules journal stored in Alexandria's own app data folder (outside every library)
// and quiet-window hold for subsumed settings conflict copies.
// Ensures rules set on this computer hold across out-of-order sync deliveries, older files
// returning, or a missing shared file, until a strictly newer opening is seen.
import crypto from 'node:crypto';
import fsSync from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';
import { sameName, wholeRef } from '../notes/same-name.mjs';
import { resolveAppDataDir } from './archive-meta.mjs';

export const DEFAULT_RULES_COPY_QUIET_MS = 10 * 60 * 1000; // 10 quiet minutes
const JOURNAL_RETENTION_MS = 30 * 24 * 60 * 60 * 1000; // 30 days
const JOURNAL_MAX_ENTRIES = 2000;
const OPENED_RETENTION_MS = 30 * 24 * 60 * 60 * 1000; // 30 days

let rulesCopyQuietMs = DEFAULT_RULES_COPY_QUIET_MS;

const journalCache = new Map(); // journalPath -> { stamp, data }
const rulesCopyHoldByArchive = new Map(); // archiveKey -> Map<copyPathKey, { firstSeenAt, passes, mainHash, copyStamp }>

const isObject = (x) => Boolean(x) && typeof x === 'object' && !Array.isArray(x);
const isFiled = (ref) => typeof ref === 'string' && (ref.startsWith('note:') || ref.startsWith('note-folder:'));

export function ruleKeyOf(ref) {
  if (typeof ref !== 'string') return '';
  const clean = wholeRef(ref);
  return isFiled(clean) ? sameName(clean) : clean;
}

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

function normalizeJournal(raw) {
  if (!isObject(raw) || !isObject(raw.closed)) return { version: 1, closed: {} };
  const closed = {};
  for (const [k, v] of Object.entries(raw.closed)) {
    if (!isObject(v) || !isObject(v.entry) || typeof v.entry.ref !== 'string' || !v.entry.ref.trim()) continue;
    const closedAt = typeof v.closedAt === 'number' && Number.isFinite(v.closedAt) ? v.closedAt : 0;
    closed[k] = { entry: { ...v.entry, ref: wholeRef(v.entry.ref) }, closedAt };
  }
  return { version: 1, closed };
}

function readJournalSync(archiveDir) {
  if (!archiveDir) return null;
  const filePath = rulesJournalPath(archiveDir);
  const stamp = statStampSync(filePath);
  if (!stamp) {
    journalCache.delete(filePath);
    return null;
  }
  const hit = journalCache.get(filePath);
  if (hit && hit.stamp === stamp) {
    const closed = {};
    for (const [k, v] of Object.entries(hit.data.closed)) {
      closed[k] = { entry: { ...v.entry }, closedAt: v.closedAt };
    }
    return { version: 1, closed };
  }
  try {
    const parsed = normalizeJournal(JSON.parse(fsSync.readFileSync(filePath, 'utf8')));
    journalCache.set(filePath, { stamp, data: parsed });
    const closed = {};
    for (const [k, v] of Object.entries(parsed.closed)) {
      closed[k] = { entry: { ...v.entry }, closedAt: v.closedAt };
    }
    return { version: 1, closed };
  } catch {
    journalCache.delete(filePath);
    return null;
  }
}

function writeJournalSync(archiveDir, journal) {
  if (!archiveDir) return false;
  const filePath = rulesJournalPath(archiveDir);
  const now = Date.now();
  const entries = Object.entries(journal?.closed || {})
    .filter(([, v]) => isObject(v) && isObject(v.entry) && typeof v.entry.ref === 'string')
    .filter(([, v]) => !v.closedAt || now - v.closedAt <= JOURNAL_RETENTION_MS)
    .sort((a, b) => (a[1].closedAt || 0) - (b[1].closedAt || 0))
    .slice(-JOURNAL_MAX_ENTRIES);
  const payload = { version: 1, closed: Object.fromEntries(entries) };
  try {
    const dir = path.dirname(filePath);
    fsSync.mkdirSync(dir, { recursive: true });
    const tmp = `${filePath}.${process.pid}.${crypto.randomBytes(4).toString('hex')}.tmp`;
    fsSync.writeFileSync(tmp, JSON.stringify(payload) + '\n', 'utf8');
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
 * Record rules added or removed by a local write on this computer into this computer's app-data
 * journal. Never throws if the app data folder is unwritable.
 */
export function recordRulesDiff(archiveDir, beforeDoc, afterDoc) {
  if (!archiveDir || !isObject(afterDoc)) return;
  const beforeItems = new Map(
    (Array.isArray(beforeDoc?.items) ? beforeDoc.items : [])
      .filter((x) => isObject(x) && typeof x.ref === 'string' && x.ref.trim())
      .map((x) => [ruleKeyOf(x.ref), x])
  );
  const afterItems = new Map(
    (Array.isArray(afterDoc?.items) ? afterDoc.items : [])
      .filter((x) => isObject(x) && typeof x.ref === 'string' && x.ref.trim())
      .map((x) => [ruleKeyOf(x.ref), x])
  );

  const journal = readJournalSync(archiveDir) || { version: 1, closed: {} };
  const afterUpdatedMs = typeof afterDoc.updated === 'string' ? Date.parse(afterDoc.updated) : NaN;
  const nowMs = Math.max(Date.now(), Number.isFinite(afterUpdatedMs) ? afterUpdatedMs : 0);
  let dirty = false;

  for (const [key, item] of afterItems) {
    const prev = beforeItems.get(key);
    const prevRec = journal.closed[key];
    // Record newly added rules (or updated rules, e.g. fromRename cleared to a live rule).
    if (!prev || JSON.stringify(prev) !== JSON.stringify(item) || !prevRec) {
      journal.closed[key] = {
        entry: { ...item, ref: wholeRef(item.ref) },
        closedAt: prev && prevRec ? Math.max(prevRec.closedAt || 0, nowMs) : nowMs,
      };
      dirty = true;
    }
  }

  for (const key of beforeItems.keys()) {
    if (!afterItems.has(key) && key in journal.closed) {
      delete journal.closed[key];
      dirty = true;
    }
  }

  if (dirty) {
    writeJournalSync(archiveDir, journal);
  }
}

/**
 * Update the `opened` timestamp map on a rules document for explicit local openings and closings,
 * ensuring opening timestamps are strictly newer than any prior timestamp in `doc`.
 */
export function applyOpenedMarkers(doc, { openedRefs = [], closedRefs = [] } = {}) {
  const now = Date.now();
  const prevUpdated = typeof doc?.updated === 'string' ? Date.parse(doc.updated) : NaN;
  const opened = {};
  let maxPrevOpened = 0;

  if (isObject(doc?.opened)) {
    for (const [k, v] of Object.entries(doc.opened)) {
      if (typeof v !== 'string' || !v) continue;
      const ms = Date.parse(v);
      if (!Number.isFinite(ms) || now - ms > OPENED_RETENTION_MS) continue;
      opened[k] = v;
      if (ms > maxPrevOpened) maxPrevOpened = ms;
    }
  }

  const stampMs = Math.max(now, Number.isFinite(prevUpdated) ? prevUpdated + 1 : 0, maxPrevOpened + 1);
  const stampIso = new Date(stampMs).toISOString();

  for (const ref of openedRefs) {
    const key = ruleKeyOf(ref);
    if (key) opened[key] = stampIso;
  }
  for (const ref of closedRefs) {
    const key = ruleKeyOf(ref);
    if (key) delete opened[key];
  }

  const sortedKeys = Object.keys(opened).sort();
  if (!sortedKeys.length) return { opened: null, stampIso };
  const sorted = Object.fromEntries(sortedKeys.map((k) => [k, opened[k]]));
  return { opened: sorted, stampIso };
}

/**
 * Apply this computer's local rules journal on top of `doc` (which may be null if the shared
 * rules file disappeared). A journaled rule stays active until `doc.opened[key]` carries a
 * timestamp strictly newer than `closedAt`.
 */
export function overlayLocalRulesJournal(archiveDir, doc) {
  const journal = readJournalSync(archiveDir);
  if (!journal) return { rules: doc, needsReassert: false };
  const closedKeys = Object.keys(journal.closed);
  if (!closedKeys.length) return { rules: doc, needsReassert: false };

  const baseItems = Array.isArray(doc?.items) ? doc.items : [];
  const baseAllow = Array.isArray(doc?.allow) ? doc.allow : [];
  const presentKeys = new Set(baseItems.map((x) => ruleKeyOf(x?.ref)).filter(Boolean));
  const docOpened = isObject(doc?.opened) ? doc.opened : {};

  const missingEntries = [];
  const missingKeys = new Set();
  let journalDirty = false;

  for (const key of closedKeys) {
    const rec = journal.closed[key];
    if (!rec) continue;
    if (presentKeys.has(key)) continue;

    const openedIso = typeof docOpened[key] === 'string' ? docOpened[key] : null;
    const openedMs = openedIso ? Date.parse(openedIso) : NaN;
    if (Number.isFinite(openedMs) && openedMs > rec.closedAt) {
      // Strictly newer explicit opening arrived from another computer: retire from local journal.
      delete journal.closed[key];
      journalDirty = true;
      continue;
    }

    missingEntries.push(rec.entry);
    missingKeys.add(key);
  }

  if (journalDirty) {
    writeJournalSync(archiveDir, journal);
  }

  if (!missingEntries.length) {
    return { rules: doc, needsReassert: false };
  }

  const byRef = (a, b) => (a.ref < b.ref ? -1 : a.ref > b.ref ? 1 : 0);
  const items = [...baseItems, ...missingEntries].sort(byRef);
  const allow = baseAllow.filter((x) => !missingKeys.has(ruleKeyOf(x?.ref))).sort(byRef);
  const baseObj = isObject(doc) ? doc : { version: 1, updated: null, items: [], allow: [] };
  const next = {
    ...baseObj,
    version: 1,
    items,
    allow,
  };
  return { rules: next, needsReassert: true };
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

export function hasLocalRulesJournal(archiveDir) {
  const j = readJournalSync(archiveDir);
  return Boolean(j && Object.keys(j.closed).length > 0);
}

export function pruneRulesCopyHold(archiveDir, activeCopyPaths) {
  const map = rulesCopyHoldByArchive.get(archiveKey(archiveDir));
  if (!map) return;
  const activeKeys = new Set((activeCopyPaths || []).map(pathKey));
  for (const k of [...map.keys()]) {
    if (!activeKeys.has(k)) map.delete(k);
  }
}
