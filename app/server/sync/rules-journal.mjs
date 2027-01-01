// Per-computer rules journal stored in Alexandria's own app data folder (outside every library)
// and quiet-window hold for subsumed settings conflict copies.
//
// Core model:
// 1. The journal records ONLY explicit user presses on THIS computer (close or open, per path).
// 2. Each press mints a monotonic stamp: max(now, highestKnownStampForPath + 1) across the main
//    file, any conflict copies, and the local journal, used identically on the written rule
//    (`closedAt` / `openedAt` / `opened`) and in the journal.
// 3. When combining main file, conflict copies, and journal for each path, the highest stamp wins;
//    equal stamps prefer closed.
// 4. A journal entry ends as soon as a file written by another computer holds that path with the
//    same or a higher stamp.
import crypto from 'node:crypto';
import fsSync from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';
import { sameName, wholeRef } from '../notes/same-name.mjs';
import { resolveAppDataDir } from './archive-meta.mjs';

export const DEFAULT_RULES_COPY_QUIET_MS = 10 * 60 * 1000; // 10 quiet minutes
const JOURNAL_RETENTION_MS = 30 * 24 * 60 * 60 * 1000; // 30 days
const JOURNAL_MAX_ENTRIES = 2000;
const OWN_HASHES_MAX = 32;
const OPENED_RETENTION_MS = 30 * 24 * 60 * 60 * 1000; // 30 days

let rulesCopyQuietMs = DEFAULT_RULES_COPY_QUIET_MS;

const journalCache = new Map(); // journalPath -> { stamp, data }
const rulesCopyHoldByArchive = new Map(); // archiveKey -> Map<copyPathKey, { firstSeenAt, passes, mainHash, copyStamp }>

const isObject = (x) => Boolean(x) && typeof x === 'object' && !Array.isArray(x);
const isFiled = (ref) => typeof ref === 'string' && (ref.startsWith('note:') || ref.startsWith('note-folder:'));
const CHAPTER_PARTS_RE = /^(ms-[^/]+)\/([^@#:]+)(.*)$/is;

export function ruleKeyOf(ref) {
  if (typeof ref !== 'string') return '';
  const clean = wholeRef(ref);
  return isFiled(clean) ? sameName(clean) : clean;
}

/**
 * Strict containing folder rule keys for a note or folder ref/key, from innermost to root
 * (`note-folder:.`). Returns `[]` for `note-folder:.` and non-note refs.
 */
export function ancestorFolderKeysOf(refOrKey) {
  const rk = ruleKeyOf(refOrKey);
  if (!rk) return [];
  let rel = '';
  if (rk.startsWith('note:')) {
    rel = rk.slice('note:'.length);
  } else if (rk.startsWith('note-folder:')) {
    rel = rk.slice('note-folder:'.length);
    if (!rel || rel === '.') return [];
  } else {
    return [];
  }
  const parts = rel.split('/').filter(Boolean);
  const out = [];
  for (let i = parts.length - 1; i >= 1; i -= 1) {
    out.push(`note-folder:${parts.slice(0, i).join('/')}`);
  }
  out.push('note-folder:.');
  return out;
}

/**
 * Highest `closedAt` stamp (> 0) among strict ancestor folders of `refOrKey` that are closed in
 * `closedByKey` (a `Map<ruleKey, item | number>`). Returns 0 when no strict ancestor folder has a `closedAt`.
 */
export function enclosingFolderClosedStamp(refOrKey, closedByKey) {
  if (!closedByKey || !closedByKey.size) return 0;
  let max = 0;
  for (const ancKey of ancestorFolderKeysOf(refOrKey)) {
    const item = closedByKey.get(ancKey);
    if (!item) continue;
    const s = typeof item === 'number' ? item : parseStampMs(item.closedAt);
    if (s > max) max = s;
  }
  return max;
}

/**
 * Pure check on a single rules doc: whether `doc` explicitly allows a note or folder key `rk`
 * (most-specific `items` / `allow` rule along `rk` and its strict ancestor folders; deny wins on tie).
 */
export function docAllowsFiledKey(doc, rk) {
  if (!isObject(doc) || !rk || (!rk.startsWith('note:') && !rk.startsWith('note-folder:'))) return true;
  const closedKeys = new Set(
    (Array.isArray(doc.items) ? doc.items : [])
      .filter((x) => x && typeof x.ref === 'string')
      .map((x) => ruleKeyOf(x.ref))
  );
  const allowKeys = new Set(
    (Array.isArray(doc.allow) ? doc.allow : [])
      .filter((x) => x && typeof x.ref === 'string')
      .map((x) => ruleKeyOf(x.ref))
  );
  for (const candidate of [rk, ...ancestorFolderKeysOf(rk)]) {
    if (closedKeys.has(candidate)) return false;
    if (allowKeys.has(candidate)) return true;
  }
  for (const scope of ['all:linked-notes', 'all:notes', 'all:memory']) {
    if (closedKeys.has(scope)) return false;
  }
  return true;
}

/**
 * Whether an opening of `refOrKey` at `openStamp` is older than (or equal to) the `closedAt`
 * of a closed folder that contains it. Used in one place for the journal, `allow`, and `opened`.
 */
export function isSupersededByClosedFolder(refOrKey, openStamp, closedByKey) {
  const ancClosed = enclosingFolderClosedStamp(refOrKey, closedByKey);
  return ancClosed > 0 && openStamp <= ancClosed;
}

/**
 * Whether a single doc closes a strict containing folder of `refOrKey` at `>= openStamp`
 * AND denies `refOrKey` itself (i.e. did not retain an explicit allow override for it).
 */
export function docSupersedesByClosedFolder(doc, refOrKey, openStamp, docClosedByKey = null) {
  const rk = ruleKeyOf(refOrKey);
  if (!rk || (!rk.startsWith('note:') && !rk.startsWith('note-folder:'))) return false;
  let closedMap = docClosedByKey;
  if (!closedMap) {
    closedMap = new Map();
    if (Array.isArray(doc?.items)) {
      for (const x of doc.items) {
        if (!x || typeof x.ref !== 'string') continue;
        const k = ruleKeyOf(x.ref);
        const s = parseStampMs(x.closedAt);
        if (s > (closedMap.get(k) || 0)) closedMap.set(k, s);
      }
    }
  }
  if (!isSupersededByClosedFolder(rk, openStamp, closedMap)) return false;
  return !docAllowsFiledKey(doc, rk);
}

/**
 * Parse one entry from `doc.opened[key]` into normalized `{ ref, stamp, numbered, shared }` objects.
 * Supports plain ISO strings, `{ at, numbered?, shared? }` objects, and arrays of either.
 */
export function parseOpenedEntries(key, val) {
  const nk = ruleKeyOf(key);
  if (!nk || val == null) return [];
  const list = Array.isArray(val) ? val : [val];
  const out = [];
  for (const item of list) {
    if (typeof item === 'string' || typeof item === 'number') {
      const s = parseStampMs(item);
      if (s > 0) out.push({ ref: nk, stamp: s, numbered: null, shared: null });
    } else if (isObject(item)) {
      const s = parseStampMs(item.at ?? item.openedAt ?? item.stamp);
      if (s > 0) {
        out.push({
          ref: nk,
          stamp: s,
          numbered: isObject(item.numbered) ? { ...item.numbered } : null,
          shared: Array.isArray(item.shared) && item.shared.length ? [...new Set(item.shared)].sort() : null,
        });
      }
    }
  }
  return out;
}

/**
 * Serialize a list of `{ ref, stamp, numbered, shared }` entries for one `doc.opened[key]` slot.
 * Non-chapter entries and unnumbered/unshared entries serialize as a plain ISO string; numbered or
 * shared chapter entries serialize as `{ at, numbered?, shared? }`. Multiple distinct chapters under
 * one bare key serialize as a deterministically sorted array.
 */
export function serializeOpenedEntries(entries) {
  const valid = (Array.isArray(entries) ? entries : []).filter((e) => e && parseStampMs(e.stamp) > 0);
  if (!valid.length) return null;
  const formatted = valid.map((e) => {
    const at = formatStampIso(parseStampMs(e.stamp));
    const hasNum = isObject(e.numbered) && Object.keys(e.numbered).length > 0;
    const hasShared = Array.isArray(e.shared) && e.shared.length > 0;
    if (!hasNum && !hasShared) return at;
    return {
      at,
      ...(hasNum ? { numbered: e.numbered } : {}),
      ...(hasShared ? { shared: [...new Set(e.shared)].sort() } : {}),
    };
  });
  if (formatted.length === 1) return formatted[0];
  return formatted.sort((a, b) => (JSON.stringify(a) < JSON.stringify(b) ? -1 : JSON.stringify(a) > JSON.stringify(b) ? 1 : 0));
}

export function isChapterRuleRef(ref) {
  return typeof ref === 'string' && CHAPTER_PARTS_RE.test(wholeRef(ref));
}

/**
 * Whether two chapter rules are surely about the same chapter (and same within-chapter target):
 * same manuscript id, same within-chapter suffix (ignoring `@numbering`), matching `shared` marks,
 * zero disagreements on any numbering known to both, and at least one non-empty string number in common.
 */
export function sameChapterRule(a, b) {
  if (!a || !b || typeof a.ref !== 'string' || typeof b.ref !== 'string') return false;
  const ma = CHAPTER_PARTS_RE.exec(wholeRef(a.ref));
  const mb = CHAPTER_PARTS_RE.exec(wholeRef(b.ref));
  if (!ma || !mb) return false;
  if (ma[1].toLowerCase() !== mb[1].toLowerCase()) return false;
  const withinA = ma[3].replace(/^@[^#:]*/, '');
  const withinB = mb[3].replace(/^@[^#:]*/, '');
  if (withinA !== withinB) return false;
  const sharedA = Array.isArray(a.shared) ? [...new Set(a.shared)].sort() : [];
  const sharedB = Array.isArray(b.shared) ? [...new Set(b.shared)].sort() : [];
  if (sharedA.length !== sharedB.length || sharedA.some((v, i) => v !== sharedB[i])) return false;
  const na = isObject(a.numbered) ? a.numbered : { first: ma[2] };
  const nb = isObject(b.numbered) ? b.numbered : { first: mb[2] };
  let agreed = false;
  for (const [at, valA] of Object.entries(na)) {
    if (!Object.prototype.hasOwnProperty.call(nb, at)) continue;
    if (nb[at] !== valA) return false;
    if (typeof valA === 'string' && valA.length > 0) agreed = true;
  }
  return agreed;
}

export function parseStampMs(val) {
  if (typeof val === 'number' && Number.isFinite(val) && val > 0) return Math.trunc(val);
  if (typeof val === 'string' && val) {
    const ms = Date.parse(val);
    if (Number.isFinite(ms) && ms > 0) return ms;
  }
  return 0;
}

export function formatStampIso(ms) {
  const safe = Number.isFinite(ms) && ms > 0 ? Math.trunc(ms) : Date.now();
  return new Date(safe).toISOString();
}

export function hashRulesText(text) {
  return crypto.createHash('sha256').update(String(text || ''), 'utf8').digest('hex');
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

export function emptyJournal() {
  return { version: 2, highWater: 0, entries: {}, ownHashes: [] };
}

function normalizeJournal(raw) {
  if (!isObject(raw)) return emptyJournal();
  const entries = {};
  let highWater = parseStampMs(raw.highWater);
  if (isObject(raw.entries)) {
    for (const [k, v] of Object.entries(raw.entries)) {
      if (!isObject(v)) continue;
      const state = v.state === 'open' ? 'open' : v.state === 'closed' ? 'closed' : null;
      if (!state) continue;
      const stamp = parseStampMs(v.stamp);
      if (stamp > highWater) highWater = stamp;
      const ref = typeof v.ref === 'string' && v.ref.trim() ? wholeRef(v.ref) : null;
      if (!ref) continue;
      if (state === 'closed') {
        const revokeOnly = Boolean(v.revokeOnly);
        const retainedAllow = Array.isArray(v.retainedAllow)
          ? [...new Set(v.retainedAllow.filter((r) => typeof r === 'string' && r).map(ruleKeyOf))]
          : null;
        if (revokeOnly) {
          entries[k] = { ref, state: 'closed', stamp, revokeOnly: true };
        } else {
          const entry = isObject(v.entry) && typeof v.entry.ref === 'string'
            ? { ...v.entry, ref: wholeRef(v.entry.ref) }
            : { ref, kind: 'item', label: ref };
          if (stamp > 0) entry.closedAt = formatStampIso(stamp);
          entries[k] = {
            ref,
            state: 'closed',
            stamp,
            entry,
            ...(retainedAllow?.length ? { retainedAllow } : {}),
          };
        }
      } else {
        const allowEntry = isObject(v.allowEntry) && typeof v.allowEntry.ref === 'string'
          ? { ...v.allowEntry, ref: wholeRef(v.allowEntry.ref), ...(stamp > 0 ? { openedAt: formatStampIso(stamp) } : {}) }
          : null;
        const numbered = isObject(v.numbered) ? { ...v.numbered } : null;
        const shared = Array.isArray(v.shared) ? [...v.shared] : null;
        entries[k] = {
          ref,
          state: 'open',
          stamp,
          ...(allowEntry ? { allowEntry } : {}),
          ...(numbered ? { numbered } : {}),
          ...(shared ? { shared } : {}),
        };
      }
    }
  } else if (isObject(raw.closed)) {
    // Backwards compatibility with v1 journal files.
    for (const [k, v] of Object.entries(raw.closed)) {
      if (!isObject(v) || !isObject(v.entry) || typeof v.entry.ref !== 'string' || !v.entry.ref.trim()) continue;
      const stamp = parseStampMs(v.closedAt);
      if (stamp > highWater) highWater = stamp;
      const ref = wholeRef(v.entry.ref);
      const entry = { ...v.entry, ref, ...(stamp > 0 ? { closedAt: formatStampIso(stamp) } : {}) };
      entries[k] = { ref, state: 'closed', stamp, entry };
    }
  }
  const ownHashes = Array.isArray(raw.ownHashes)
    ? raw.ownHashes.filter((h) => typeof h === 'string' && h.length > 0).slice(-OWN_HASHES_MAX)
    : [];
  return { version: 2, highWater, entries, ownHashes };
}

function cloneJournal(j) {
  const entries = {};
  for (const [k, v] of Object.entries(j.entries || {})) {
    entries[k] = {
      ...v,
      ...(v.entry ? { entry: { ...v.entry } } : {}),
      ...(v.allowEntry ? { allowEntry: { ...v.allowEntry } } : {}),
      ...(Array.isArray(v.retainedAllow) ? { retainedAllow: [...v.retainedAllow] } : {}),
      ...(isObject(v.numbered) ? { numbered: { ...v.numbered } } : {}),
      ...(Array.isArray(v.shared) ? { shared: [...v.shared] } : {}),
    };
  }
  return {
    version: 2,
    highWater: parseStampMs(j.highWater),
    entries,
    ownHashes: [...(j.ownHashes || [])],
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
  if (hit && hit.stamp === stamp) {
    return cloneJournal(hit.data);
  }
  try {
    const parsed = normalizeJournal(JSON.parse(fsSync.readFileSync(filePath, 'utf8')));
    journalCache.set(filePath, { stamp, data: parsed });
    return cloneJournal(parsed);
  } catch {
    journalCache.delete(filePath);
    return null;
  }
}

function writeJournalSync(archiveDir, journal, nowMs = Date.now()) {
  if (!archiveDir) return false;
  const filePath = rulesJournalPath(archiveDir);
  const kept = Object.entries(journal?.entries || {})
    .filter(([, v]) => isObject(v) && (v.state === 'closed' || v.state === 'open') && typeof v.ref === 'string')
    .filter(([, v]) => !v.stamp || nowMs - v.stamp <= JOURNAL_RETENTION_MS)
    .sort((a, b) => (a[1].stamp || 0) - (b[1].stamp || 0))
    .slice(-JOURNAL_MAX_ENTRIES);
  const ownHashes = Array.isArray(journal?.ownHashes)
    ? [...new Set(journal.ownHashes.filter((h) => typeof h === 'string' && h))].slice(-OWN_HASHES_MAX)
    : [];
  const payload = {
    version: 2,
    highWater: parseStampMs(journal?.highWater),
    entries: Object.fromEntries(kept),
    ownHashes,
  };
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

export function docStampsForKey(key, doc, targetRule = null) {
  if (!key || !isObject(doc)) return { closed: 0, open: 0, unstampedClosed: false };
  let closed = 0;
  let open = 0;
  let unstampedClosed = false;
  const chMatch = CHAPTER_PARTS_RE.exec(key);
  const target = chMatch ? (targetRule && typeof targetRule.ref === 'string' ? targetRule : { ref: key }) : null;
  if (Array.isArray(doc.items)) {
    for (const x of doc.items) {
      if (!x || typeof x.ref !== 'string') continue;
      const matches = target ? sameChapterRule(target, x) : ruleKeyOf(x.ref) === key;
      if (matches) {
        const s = parseStampMs(x.closedAt);
        if (s > closed) closed = s;
        else if (s === 0) unstampedClosed = true;
      }
    }
  }
  if (isObject(doc.closed)) {
    for (const [k, v] of Object.entries(doc.closed)) {
      if (!target && ruleKeyOf(k) === key) {
        const s = parseStampMs(v);
        if (s > closed) closed = s;
      }
    }
  }
  if (Array.isArray(doc.allow)) {
    for (const x of doc.allow) {
      if (!x || typeof x.ref !== 'string') continue;
      const matches = target ? sameChapterRule(target, x) : ruleKeyOf(x.ref) === key;
      if (matches) {
        const s = parseStampMs(x.openedAt);
        if (s > open) open = s;
      }
    }
  }
  if (isObject(doc.opened)) {
    for (const [k, v] of Object.entries(doc.opened)) {
      if (!target && ruleKeyOf(k) !== key) continue;
      for (const entry of parseOpenedEntries(k, v)) {
        const matches = target ? sameChapterRule(target, entry) : true;
        if (matches && entry.stamp > open) open = entry.stamp;
      }
    }
  }
  return { closed, open, unstampedClosed };
}

/**
 * Highest known stamp for `key` across a single rules document (items `closedAt`, allow `openedAt`,
 * and `opened[key]`).
 */
export function docStampForKey(key, doc) {
  const { closed, open } = docStampsForKey(key, doc);
  return Math.max(closed, open);
}

/**
 * Highest known stamp for `key` across all known docs (main file + conflict copies) and the local journal.
 */
export function highestStampForKey(key, docs = [], journal = null) {
  let max = 0;
  for (const doc of docs) {
    const s = docStampForKey(key, doc);
    if (s > max) max = s;
  }
  const jRec = journal?.entries?.[key];
  if (jRec) {
    const js = parseStampMs(jRec.stamp);
    if (js > max) max = js;
  }
  return max;
}

function maxDocStamp(doc) {
  if (!isObject(doc)) return 0;
  let max = parseStampMs(doc.updated);
  if (Array.isArray(doc.items)) {
    for (const x of doc.items) {
      const s = parseStampMs(x?.closedAt);
      if (s > max) max = s;
    }
  }
  if (Array.isArray(doc.allow)) {
    for (const x of doc.allow) {
      const s = parseStampMs(x?.openedAt);
      if (s > max) max = s;
    }
  }
  if (isObject(doc.opened)) {
    for (const [k, v] of Object.entries(doc.opened)) {
      for (const entry of parseOpenedEntries(k, v)) {
        if (entry.stamp > max) max = entry.stamp;
      }
    }
  }
  if (isObject(doc.closed)) {
    for (const v of Object.values(doc.closed)) {
      const s = parseStampMs(v);
      if (s > max) max = s;
    }
  }
  return max;
}

/**
 * Pure monotonic stamp for an explicit user press on `key`:
 * max(nowMs, highestKnownStampForKey + 1, journal.highWater + 1, maxDocStamp(observed docs) + 1),
 * ensuring every press strictly supersedes every prior state known to this computer regardless of
 * clock skew or missing files.
 */
export function nextPressStamp(key, docs = [], journal = null, nowMs = Date.now()) {
  const now = Number.isFinite(nowMs) ? Math.trunc(nowMs) : Date.now();
  let highest = Math.max(highestStampForKey(key, docs, journal), parseStampMs(journal?.highWater));
  for (const doc of docs) {
    const s = maxDocStamp(doc);
    if (s > highest) highest = s;
  }
  return Math.max(now, highest + 1);
}

function buildCanonicalRulesDoc(nextDoc, { items, allow, updatedIso, opened, closed }) {
  const out = {
    version: 1,
    ...(updatedIso !== undefined ? { updated: updatedIso } : {}),
    items,
    allow,
    ...(Array.isArray(nextDoc?.allowedUnisolatedAgents)
      ? { allowedUnisolatedAgents: nextDoc.allowedUnisolatedAgents }
      : {}),
    ...(nextDoc?.sharedNotesClosedOnce ? { sharedNotesClosedOnce: true } : {}),
    ...(opened ? { opened } : {}),
    ...(closed ? { closed } : {}),
  };
  if (isObject(nextDoc)) {
    for (const [k, v] of Object.entries(nextDoc)) {
      if (
        k === 'version' ||
        k === 'updated' ||
        k === 'items' ||
        k === 'allow' ||
        k === 'allowedUnisolatedAgents' ||
        k === 'sharedNotesClosedOnce' ||
        k === 'opened' ||
        k === 'closed'
      ) {
        continue;
      }
      out[k] = v;
    }
  }
  return out;
}

/**
 * Pure: apply explicit user presses (`closedRefs`, `openedRefs`) to `nextDoc` and `journal`,
 * stamping each pressed path ONCE with `nextPressStamp(key, knownDocs, journal, nowMs)`.
 * Never promotes `openedAt` on unrelated retained allowances.
 * Returns `{ doc, journal, maxStamp }`.
 */
export function applyPressToDocAndJournal(
  nextDoc,
  knownDocs,
  journal,
  { closedRefs = [], openedRefs = [], beforeDoc = null, chapterMetaByKey = null, nowMs = Date.now() } = {}
) {
  const j = journal ? cloneJournal(journal) : emptyJournal();
  const now = Number.isFinite(nowMs) ? Math.trunc(nowMs) : Date.now();
  const items = Array.isArray(nextDoc?.items) ? nextDoc.items.map((x) => ({ ...x })) : [];
  const allow = Array.isArray(nextDoc?.allow) ? nextDoc.allow.map((x) => ({ ...x })) : [];
  const openedMap = new Map(); // ruleKey -> Array<{ ref, stamp, numbered, shared }>
  if (isObject(nextDoc?.opened)) {
    for (const [k, v] of Object.entries(nextDoc.opened)) {
      const nk = ruleKeyOf(k);
      if (!nk) continue;
      const kept = parseOpenedEntries(nk, v).filter((e) => now - e.stamp <= OPENED_RETENTION_MS);
      if (kept.length) openedMap.set(nk, kept);
    }
  }
  const closedMarks = {};
  if (isObject(nextDoc?.closed)) {
    for (const [k, v] of Object.entries(nextDoc.closed)) {
      const nk = ruleKeyOf(k);
      const s = parseStampMs(v);
      if (nk && s > 0 && now - s <= OPENED_RETENTION_MS) {
        closedMarks[nk] = formatStampIso(s);
      }
    }
  }

  const removeOpenedMatch = (key, targetRule) => {
    if (!openedMap.has(key)) return;
    if (!CHAPTER_PARTS_RE.test(key)) {
      openedMap.delete(key);
      return;
    }
    const target = targetRule || { ref: key };
    const rest = openedMap.get(key).filter((e) => !sameChapterRule(target, e));
    if (rest.length) openedMap.set(key, rest);
    else openedMap.delete(key);
  };

  const upsertOpenedEntry = (key, entry) => {
    if (!CHAPTER_PARTS_RE.test(key)) {
      openedMap.set(key, [entry]);
      return;
    }
    const list = openedMap.get(key) ? [...openedMap.get(key)] : [];
    const idx = list.findIndex((e) => sameChapterRule(e, entry));
    if (idx >= 0) list[idx] = entry;
    else list.push(entry);
    openedMap.set(key, list);
  };

  const retainedAllowUnderFolder = (folderKey) => {
    if (!folderKey.startsWith('note-folder:')) return [];
    const out = [];
    for (const a of allow) {
      const ak = ruleKeyOf(a?.ref);
      if (ak && ancestorFolderKeysOf(ak).includes(folderKey)) out.push(ak);
    }
    return [...new Set(out)].sort();
  };

  let maxStamp = Math.max(now, parseStampMs(nextDoc?.updated));
  const seenClosed = new Set();
  for (const rawRef of closedRefs) {
    const key = ruleKeyOf(rawRef);
    if (!key || seenClosed.has(key)) continue;
    seenClosed.add(key);
    const stamp = nextPressStamp(key, [...knownDocs, nextDoc], j, now);
    const stampIso = formatStampIso(stamp);
    if (stamp > maxStamp) maxStamp = stamp;
    if (stamp > j.highWater) j.highWater = stamp;

    for (let i = allow.length - 1; i >= 0; i -= 1) {
      if (ruleKeyOf(allow[i]?.ref) === key) allow.splice(i, 1);
    }
    let matchedItem = null;
    for (const item of items) {
      if (ruleKeyOf(item?.ref) === key) {
        item.closedAt = stampIso;
        if (!matchedItem) matchedItem = item;
      }
    }
    removeOpenedMatch(key, matchedItem || { ref: rawRef });

    // Remove `key` from any earlier closed folder's `retainedAllow` list in the journal.
    for (const rec of Object.values(j.entries)) {
      if (rec?.state === 'closed' && Array.isArray(rec.retainedAllow)) {
        const nextRetained = rec.retainedAllow.filter((r) => r !== key);
        if (nextRetained.length) rec.retainedAllow = nextRetained;
        else delete rec.retainedAllow;
      }
    }

    if (matchedItem) {
      delete closedMarks[key];
      const retainedAllow = retainedAllowUnderFolder(key);
      j.entries[key] = {
        ref: wholeRef(matchedItem.ref),
        state: 'closed',
        stamp,
        entry: { ...matchedItem, ref: wholeRef(matchedItem.ref), closedAt: stampIso },
        ...(retainedAllow.length ? { retainedAllow } : {}),
      };
    } else {
      // Revoking an explicit allowance without adding a visible item (e.g. DELETE ?allow=1):
      // record the closing stamp in `closed` and in the journal so stale copies cannot reopen it.
      closedMarks[key] = stampIso;
      j.entries[key] = {
        ref: wholeRef(rawRef),
        state: 'closed',
        stamp,
        revokeOnly: true,
      };
    }
  }

  const seenOpened = new Set();
  for (const rawRef of openedRefs) {
    const key = ruleKeyOf(rawRef);
    if (!key || seenOpened.has(key) || seenClosed.has(key)) continue;
    if (items.some((x) => ruleKeyOf(x?.ref) === key)) continue;
    seenOpened.add(key);
    const stamp = nextPressStamp(key, [...knownDocs, nextDoc], j, now);
    const stampIso = formatStampIso(stamp);
    if (stamp > maxStamp) maxStamp = stamp;
    if (stamp > j.highWater) j.highWater = stamp;

    delete closedMarks[key];
    let matchedAllow = null;
    for (const a of allow) {
      if (ruleKeyOf(a?.ref) === key) {
        a.openedAt = stampIso;
        if (!matchedAllow) matchedAllow = a;
      }
    }
    const beforeItem = !matchedAllow && CHAPTER_PARTS_RE.test(key) && Array.isArray(beforeDoc?.items)
      ? beforeDoc.items.find((x) => x && typeof x.ref === 'string' && ruleKeyOf(x.ref) === key)
      : null;
    const meta = (isObject(chapterMetaByKey) && chapterMetaByKey[key]) || null;
    const numbered = isObject(matchedAllow?.numbered)
      ? { ...matchedAllow.numbered }
      : isObject(beforeItem?.numbered)
        ? { ...beforeItem.numbered }
        : isObject(meta?.numbered)
          ? { ...meta.numbered }
          : null;
    const shared = Array.isArray(matchedAllow?.shared) && matchedAllow.shared.length
      ? [...matchedAllow.shared]
      : Array.isArray(beforeItem?.shared) && beforeItem.shared.length
        ? [...beforeItem.shared]
        : Array.isArray(meta?.shared) && meta.shared.length
          ? [...meta.shared]
          : null;

    upsertOpenedEntry(key, { ref: key, stamp, numbered, shared });
    j.entries[key] = {
      ref: wholeRef(rawRef),
      state: 'open',
      stamp,
      ...(matchedAllow ? { allowEntry: { ...matchedAllow, ref: wholeRef(matchedAllow.ref), openedAt: stampIso } } : {}),
      ...(numbered ? { numbered } : {}),
      ...(shared ? { shared } : {}),
    };
  }

  // Reconcile any indirect changes made by this press (e.g. an entry id that moved files or split).
  if (isObject(beforeDoc)) {
    const beforeItemKeys = new Set(
      (Array.isArray(beforeDoc.items) ? beforeDoc.items : [])
        .filter((x) => x && typeof x.ref === 'string')
        .map((x) => ruleKeyOf(x.ref))
        .filter(Boolean)
    );
    const beforeAllowKeys = new Set(
      (Array.isArray(beforeDoc.allow) ? beforeDoc.allow : [])
        .filter((x) => x && typeof x.ref === 'string')
        .map((x) => ruleKeyOf(x.ref))
        .filter(Boolean)
    );
    const afterItemMap = new Map();
    for (const item of items) {
      const k = ruleKeyOf(item?.ref);
      if (k) afterItemMap.set(k, item);
    }
    const afterAllowMap = new Map();
    for (const a of allow) {
      const k = ruleKeyOf(a?.ref);
      if (k) afterAllowMap.set(k, a);
    }
    for (const [k, item] of afterItemMap.entries()) {
      if (seenClosed.has(k)) continue;
      if (!beforeItemKeys.has(k) || openedMap.has(k) || j.entries[k]?.state === 'open') {
        const stamp = nextPressStamp(k, [...knownDocs, nextDoc], j, now);
        item.closedAt = formatStampIso(stamp);
        if (stamp > maxStamp) maxStamp = stamp;
        if (stamp > j.highWater) j.highWater = stamp;
        removeOpenedMatch(k, item);
        delete closedMarks[k];
        if (j.entries[k]?.state === 'open') delete j.entries[k];
      } else if (j.entries[k]?.state === 'closed' && !j.entries[k].revokeOnly) {
        const stamp = parseStampMs(item.closedAt) || j.entries[k].stamp;
        j.entries[k] = {
          ...j.entries[k],
          ref: wholeRef(item.ref),
          state: 'closed',
          stamp,
          entry: { ...item, ref: wholeRef(item.ref), ...(stamp > 0 ? { closedAt: formatStampIso(stamp) } : {}) },
        };
      }
    }
    for (const k of beforeItemKeys) {
      if (!afterItemMap.has(k) && !seenClosed.has(k) && j.entries[k]?.state === 'closed' && !j.entries[k].revokeOnly) {
        delete j.entries[k];
      }
    }
    for (const k of beforeAllowKeys) {
      if (!afterAllowMap.has(k) && !seenOpened.has(k)) {
        openedMap.delete(k);
        if (j.entries[k]?.state === 'open') {
          delete j.entries[k];
        }
      }
    }
  }

  // Drop any remaining `opened` mark or open journal entry that is NOT retained in `allow` and is
  // superseded by a closed containing folder in this doc (never promoting `allowEntry.openedAt`).
  const currentDocView = { items, allow };
  const closedByKey = new Map();
  for (const item of items) {
    const k = ruleKeyOf(item?.ref);
    if (!k) continue;
    const s = parseStampMs(item.closedAt);
    if (s > (closedByKey.get(k) || 0)) closedByKey.set(k, s);
  }
  for (const [k, list] of [...openedMap.entries()]) {
    if (CHAPTER_PARTS_RE.test(k)) continue;
    const kept = list.filter((e) => !docSupersedesByClosedFolder(currentDocView, k, e.stamp, closedByKey));
    if (kept.length) openedMap.set(k, kept);
    else openedMap.delete(k);
  }
  for (const [k, rec] of Object.entries(j.entries)) {
    if (rec?.state === 'open' && !CHAPTER_PARTS_RE.test(k) && docSupersedesByClosedFolder(currentDocView, k, parseStampMs(rec.stamp), closedByKey)) {
      delete j.entries[k];
    }
  }

  const sortedOpenedKeys = [...openedMap.keys()].sort();
  const sortedOpenedObj = {};
  for (const k of sortedOpenedKeys) {
    const ser = serializeOpenedEntries(openedMap.get(k));
    if (ser !== null) sortedOpenedObj[k] = ser;
  }
  const sortedOpened = Object.keys(sortedOpenedObj).length ? sortedOpenedObj : null;

  for (const item of items) {
    const k = ruleKeyOf(item?.ref);
    if (k) delete closedMarks[k];
  }
  for (const a of allow) {
    const k = ruleKeyOf(a?.ref);
    if (k) delete closedMarks[k];
  }
  const sortedClosedKeys = Object.keys(closedMarks).sort();
  const sortedClosed = sortedClosedKeys.length
    ? Object.fromEntries(sortedClosedKeys.map((k) => [k, closedMarks[k]]))
    : null;

  const outDoc = buildCanonicalRulesDoc(nextDoc, {
    items,
    allow,
    updatedIso: formatStampIso(maxStamp),
    opened: sortedOpened,
    closed: sortedClosed,
  });

  if (maxStamp > j.highWater) j.highWater = maxStamp;
  const outHash = hashRulesText(`${JSON.stringify(outDoc, null, 2)}\n`);
  if (!j.ownHashes.includes(outHash)) {
    j.ownHashes = [...j.ownHashes, outHash].slice(-OWN_HASHES_MAX);
  }

  return { doc: outDoc, journal: j, maxStamp };
}

/**
 * Pure: retire any journal entry when a file from another computer (whose hash is not in
 * `journal.ownHashes`) holds that path with a confirming or superseding stamp, and advance
 * the local logical high-water mark from readable files seen here.
 * Returns `{ journal, changed }`.
 */
export function retireJournalFromExternalDocs(journal, docsWithHashes) {
  const base = journal ? cloneJournal(journal) : emptyJournal();
  const allDocs = (docsWithHashes || []).filter((d) => d && isObject(d.doc));
  if (!allDocs.length) return { journal: base, changed: false };

  let changed = false;
  for (const { doc } of allDocs) {
    const s = maxDocStamp(doc);
    if (s > base.highWater) {
      base.highWater = s;
      changed = true;
    }
  }

  const ownSet = new Set(base.ownHashes || []);
  const externalDocs = allDocs.filter((d) => !d.hash || !ownSet.has(d.hash));
  if (externalDocs.length && Object.keys(base.entries).length) {
    const externalClosedMaps = externalDocs.map(({ doc }) => {
      const map = new Map();
      if (Array.isArray(doc.items)) {
        for (const x of doc.items) {
          if (!x || typeof x.ref !== 'string') continue;
          const k = ruleKeyOf(x.ref);
          const s = parseStampMs(x.closedAt);
          if (s > (map.get(k) || 0)) map.set(k, s);
        }
      }
      return map;
    });
    for (const [key, rec] of Object.entries(base.entries)) {
      const targetRule =
        rec.entry ||
        rec.allowEntry || {
          ref: rec.ref,
          ...(isObject(rec.numbered) ? { numbered: rec.numbered } : {}),
          ...(Array.isArray(rec.shared) ? { shared: rec.shared } : {}),
        };
      for (let i = 0; i < externalDocs.length; i += 1) {
        const { doc } = externalDocs[i];
        const { closed, open, unstampedClosed } = docStampsForKey(key, doc, targetRule);
        const settled =
          rec.state === 'closed'
            ? (closed >= rec.stamp && closed > 0) || unstampedClosed || open > rec.stamp
            : (open >= rec.stamp && open > 0) ||
              (closed >= rec.stamp && closed > 0) ||
              unstampedClosed ||
              docSupersedesByClosedFolder(doc, key, rec.stamp, externalClosedMaps[i]);
        if (settled) {
          delete base.entries[key];
          changed = true;
          break;
        }
      }
    }
  }
  return { journal: base, changed };
}

/**
 * Disk-backed: stamp an explicit user press on `nextDoc`, persist the updated local journal,
 * and return the stamped `doc` to write to `privacy/exclusions.json`.
 */
export function applyLocalRulesPress(
  archiveDir,
  beforeDoc,
  nextDoc,
  { closedRefs = [], openedRefs = [], extraDocs = [], chapterMetaByKey = null, nowMs = Date.now() } = {}
) {
  const journal = readJournalSync(archiveDir) || emptyJournal();
  const knownDocs = [beforeDoc, ...extraDocs].filter(isObject);
  const { doc, journal: nextJournal } = applyPressToDocAndJournal(nextDoc, knownDocs, journal, {
    closedRefs,
    openedRefs,
    beforeDoc,
    chapterMetaByKey,
    nowMs,
  });
  writeJournalSync(archiveDir, nextJournal, nowMs);
  return doc;
}

function movedRefFor(rawRef, moves) {
  if (typeof rawRef !== 'string' || !Array.isArray(moves) || !moves.length) return null;
  const clean = wholeRef(rawRef);
  const match = /^(note-folder:|note:)(.*)$/s.exec(clean);
  if (!match) return null;
  const [, prefix, rel] = match;
  const refParts = rel.split('/');
  for (const entry of moves) {
    if (!Array.isArray(entry) || entry.length < 2) continue;
    const fromRel = String(entry[0] || '').replace(/\\/g, '/').replace(/^\/+|\/+$/g, '');
    const toRel = String(entry[1] || '').replace(/\\/g, '/').replace(/^\/+|\/+$/g, '');
    const isFolder = entry.length >= 3 ? Boolean(entry[2]) : true;
    if (!fromRel || !toRel) continue;
    if (isFolder) {
      if (prefix === 'note-folder:' && ruleKeyOf(clean) === ruleKeyOf(`note-folder:${fromRel}`)) {
        return `note-folder:${toRel}`;
      }
      const fromParts = fromRel.split('/');
      if (
        refParts.length > fromParts.length &&
        ruleKeyOf(`${prefix}${refParts.slice(0, fromParts.length).join('/')}`) === ruleKeyOf(`${prefix}${fromRel}`)
      ) {
        return `${prefix}${toRel}/${refParts.slice(fromParts.length).join('/')}`;
      }
    } else if (prefix === 'note:' && ruleKeyOf(clean) === ruleKeyOf(`note:${fromRel}`)) {
      return `note:${toRel}`;
    }
  }
  return null;
}

/**
 * For any non-press write that adds or moves closings into `nextDoc.items` (e.g. renames in or
 * outside the app, restore from trash, `ensureSharedNotesClosedOnce`, `closeNotesToCome`),
 * stamp every newly added closing (or any closing colliding with an earlier `opened` mark or open
 * journal entry) anew and clear `opened[name]` (and any obsolete local open journal entry for that
 * name). When `moves` are given, carry existing local journal entries to the renamed path instead
 * of dropping them. Never creates journal entries for paths that had none.
 */
export function stampAddedClosings(archiveDir, beforeDoc, nextDoc, { nowMs = Date.now(), moves = [] } = {}) {
  if (!isObject(nextDoc)) return nextDoc;
  const beforeKeys = new Set(
    (Array.isArray(beforeDoc?.items) ? beforeDoc.items : [])
      .filter((x) => x && typeof x.ref === 'string')
      .map((x) => ruleKeyOf(x.ref))
      .filter(Boolean)
  );
  const beforeAllowKeys = new Set(
    (Array.isArray(beforeDoc?.allow) ? beforeDoc.allow : [])
      .filter((x) => x && typeof x.ref === 'string')
      .map((x) => ruleKeyOf(x.ref))
      .filter(Boolean)
  );
  const journal = readJournalSync(archiveDir);
  const now = Number.isFinite(nowMs) ? Math.trunc(nowMs) : Date.now();
  const knownDocs = [beforeDoc, nextDoc].filter(isObject);
  const items = Array.isArray(nextDoc.items) ? nextDoc.items.map((x) => ({ ...x })) : [];
  const allow = Array.isArray(nextDoc.allow) ? nextDoc.allow.map((x) => ({ ...x })) : [];
  const afterItemMap = new Map();
  for (const item of items) {
    const k = ruleKeyOf(item?.ref);
    if (k) afterItemMap.set(k, item);
  }
  const afterAllowMap = new Map();
  for (const a of allow) {
    const k = ruleKeyOf(a?.ref);
    if (k) afterAllowMap.set(k, a);
  }
  const afterItemKeys = new Set(afterItemMap.keys());
  const afterAllowKeys = new Set(afterAllowMap.keys());
  const nextOpenedMap = new Map();
  if (isObject(nextDoc.opened)) {
    for (const [k, v] of Object.entries(nextDoc.opened)) {
      const nk = ruleKeyOf(k);
      const parsed = parseOpenedEntries(nk, v);
      if (nk && parsed.length) nextOpenedMap.set(nk, parsed);
    }
  }
  const nextClosedMarks = {};
  if (isObject(nextDoc.closed)) {
    for (const [k, v] of Object.entries(nextDoc.closed)) {
      const nk = ruleKeyOf(k);
      const s = parseStampMs(v);
      if (nk && s > 0) nextClosedMarks[nk] = formatStampIso(s);
    }
  }

  let maxStamp = parseStampMs(nextDoc.updated);
  let highWater = Math.max(parseStampMs(journal?.highWater), maxStamp);
  const mintStamp = (key) => {
    const s = Math.max(nextPressStamp(key, knownDocs, journal, now), highWater + 1);
    highWater = s;
    if (s > maxStamp) maxStamp = s;
    if (journal && s > journal.highWater) journal.highWater = s;
    return s;
  };
  let journalDirty = false;
  for (const item of items) {
    const key = ruleKeyOf(item?.ref);
    if (!key) continue;
    const isNew = !beforeKeys.has(key);
    const hasOpened = nextOpenedMap.has(key);
    const hasOpenJournal = Boolean(journal?.entries?.[key]?.state === 'open');
    if (isNew || hasOpened || hasOpenJournal) {
      const stamp = mintStamp(key);
      item.closedAt = formatStampIso(stamp);
      if (CHAPTER_PARTS_RE.test(key)) {
        const rest = (nextOpenedMap.get(key) || []).filter((e) => !sameChapterRule(item, e));
        if (rest.length) nextOpenedMap.set(key, rest);
        else nextOpenedMap.delete(key);
      } else {
        nextOpenedMap.delete(key);
      }
      delete nextClosedMarks[key];
      if (hasOpenJournal) {
        delete journal.entries[key];
        journalDirty = true;
      }
    } else if (journal?.entries?.[key]?.state === 'closed' && !journal.entries[key].revokeOnly) {
      const stamp = parseStampMs(item.closedAt) || journal.entries[key].stamp;
      const updatedEntry = {
        ...item,
        ref: wholeRef(item.ref),
        ...(stamp > 0 ? { closedAt: formatStampIso(stamp) } : {}),
      };
      if (JSON.stringify(journal.entries[key].entry) !== JSON.stringify(updatedEntry)) {
        journal.entries[key] = {
          ...journal.entries[key],
          ref: wholeRef(item.ref),
          state: 'closed',
          stamp,
          entry: updatedEntry,
        };
        journalDirty = true;
      }
    }
  }

  // Carry `closed` revoke marks across renames, keeping their original stamp.
  if (Array.isArray(moves) && moves.length) {
    for (const [oldKey, stampIso] of Object.entries({ ...nextClosedMarks })) {
      const destRef = movedRefFor(oldKey, moves);
      if (!destRef) continue;
      const newKey = ruleKeyOf(destRef);
      if (!newKey || newKey === oldKey) continue;
      const prevStamp = parseStampMs(nextClosedMarks[newKey]);
      const movedStamp = parseStampMs(stampIso);
      if (movedStamp > prevStamp && !afterItemKeys.has(newKey)) {
        nextClosedMarks[newKey] = formatStampIso(movedStamp);
      }
      delete nextClosedMarks[oldKey];
    }
  }

  // Carry local journal entries across renames onto their new paths instead of dropping them.
  // Never promote an inner opening's stamp: preserve its original user-press stamp.
  if (journal && Array.isArray(moves) && moves.length) {
    const snapshot = Object.entries(journal.entries);
    for (const [oldKey, rec] of snapshot) {
      if (!rec?.ref) continue;
      const destRef = movedRefFor(rec.ref, moves);
      if (!destRef) continue;
      const newKey = ruleKeyOf(destRef);
      if (!newKey || newKey === oldKey) continue;
      if (rec.state === 'closed' && rec.revokeOnly) {
        if (!afterItemKeys.has(newKey)) {
          const stamp = parseStampMs(rec.stamp);
          if (stamp > 0) {
            nextClosedMarks[newKey] = formatStampIso(stamp);
            journal.entries[newKey] = { ref: wholeRef(destRef), state: 'closed', stamp, revokeOnly: true };
            journalDirty = true;
          }
        }
        delete journal.entries[oldKey];
        journalDirty = true;
      } else if (rec.state === 'closed') {
        const destItem = afterItemMap.get(newKey);
        if (!destItem) continue;
        let stamp = parseStampMs(destItem.closedAt);
        if (stamp <= 0) {
          stamp = mintStamp(newKey);
          destItem.closedAt = formatStampIso(stamp);
        }
        nextOpenedMap.delete(newKey);
        delete nextClosedMarks[newKey];
        const retainedAllow = newKey.startsWith('note-folder:')
          ? [...new Set(allow.map((a) => ruleKeyOf(a?.ref)).filter((ak) => ak && ancestorFolderKeysOf(ak).includes(newKey)))].sort()
          : [];
        const nextEntry = {
          ...destItem,
          ref: wholeRef(destItem.ref),
          closedAt: formatStampIso(stamp),
        };
        const prevDest = journal.entries[newKey];
        if (
          !prevDest ||
          prevDest.state !== 'closed' ||
          prevDest.stamp !== stamp ||
          JSON.stringify(prevDest.entry) !== JSON.stringify(nextEntry) ||
          JSON.stringify(prevDest.retainedAllow || []) !== JSON.stringify(retainedAllow)
        ) {
          journal.entries[newKey] = {
            ref: wholeRef(destItem.ref),
            state: 'closed',
            stamp,
            entry: nextEntry,
            ...(retainedAllow.length ? { retainedAllow } : {}),
          };
          journalDirty = true;
        }
      } else if (rec.state === 'open' && !afterItemKeys.has(newKey)) {
        const destAllow = afterAllowMap.get(newKey);
        if (!destAllow) continue;
        const stamp = parseStampMs(destAllow.openedAt) || parseStampMs(rec.stamp);
        if (stamp > 0) {
          const stampIso = formatStampIso(stamp);
          destAllow.openedAt = stampIso;
          nextOpenedMap.set(newKey, [{ ref: newKey, stamp, numbered: null, shared: null }]);
          const nextAllow = { ...destAllow, ref: wholeRef(destAllow.ref), openedAt: stampIso };
          const prevDest = journal.entries[newKey];
          if (
            !prevDest ||
            prevDest.state !== 'open' ||
            prevDest.stamp !== stamp ||
            JSON.stringify(prevDest.allowEntry) !== JSON.stringify(nextAllow)
          ) {
            journal.entries[newKey] = {
              ref: wholeRef(destAllow.ref),
              state: 'open',
              stamp,
              allowEntry: nextAllow,
            };
            journalDirty = true;
          }
        }
      }
    }
  }

  // Drop or sync journal entries for rules this computer itself moved away, updated, or revoked.
  if (journal) {
    for (const key of beforeKeys) {
      if (!afterItemKeys.has(key) && journal.entries[key]?.state === 'closed' && !journal.entries[key].revokeOnly) {
        delete journal.entries[key];
        journalDirty = true;
      }
    }
    for (const key of beforeAllowKeys) {
      if (!afterAllowKeys.has(key)) {
        nextOpenedMap.delete(key);
        if (journal.entries[key]?.state === 'open') {
          delete journal.entries[key];
          journalDirty = true;
        }
      }
    }
    for (const [key, allowEntry] of afterAllowMap.entries()) {
      if (journal.entries[key]?.state === 'open') {
        const stamp = parseStampMs(allowEntry.openedAt) || journal.entries[key].stamp;
        const updatedAllow = {
          ...allowEntry,
          ref: wholeRef(allowEntry.ref),
          ...(stamp > 0 ? { openedAt: formatStampIso(stamp) } : {}),
        };
        if (JSON.stringify(journal.entries[key].allowEntry) !== JSON.stringify(updatedAllow)) {
          journal.entries[key] = {
            ...journal.entries[key],
            allowEntry: updatedAllow,
          };
          journalDirty = true;
        }
      }
    }
  } else {
    for (const key of beforeAllowKeys) {
      if (!afterAllowKeys.has(key)) nextOpenedMap.delete(key);
    }
  }

  const sortedOpenedKeys = [...nextOpenedMap.keys()].sort();
  const sortedOpenedObj = {};
  for (const k of sortedOpenedKeys) {
    const ser = serializeOpenedEntries(nextOpenedMap.get(k));
    if (ser !== null) sortedOpenedObj[k] = ser;
  }
  const sortedOpened = Object.keys(sortedOpenedObj).length ? sortedOpenedObj : null;

  for (const item of items) {
    const k = ruleKeyOf(item?.ref);
    if (k) delete nextClosedMarks[k];
  }
  for (const a of allow) {
    const k = ruleKeyOf(a?.ref);
    if (k) delete nextClosedMarks[k];
  }
  const sortedClosedKeys = Object.keys(nextClosedMarks).sort();
  const sortedClosed = sortedClosedKeys.length
    ? Object.fromEntries(sortedClosedKeys.map((k) => [k, nextClosedMarks[k]]))
    : null;

  const outDoc = buildCanonicalRulesDoc(nextDoc, {
    items,
    allow,
    updatedIso: maxStamp > 0 ? formatStampIso(maxStamp) : (nextDoc.updated ?? null),
    opened: sortedOpened,
    closed: sortedClosed,
  });

  if (journalDirty && journal) {
    if (maxStamp > journal.highWater) journal.highWater = maxStamp;
    const outHash = hashRulesText(`${JSON.stringify(outDoc, null, 2)}\n`);
    if (!journal.ownHashes.includes(outHash)) {
      journal.ownHashes = [...journal.ownHashes, outHash].slice(-OWN_HASHES_MAX);
    }
    writeJournalSync(archiveDir, journal, now);
  }

  return outDoc;
}

/**
 * Record the hash of a `privacy/exclusions.json` file written by THIS computer so external files
 * from another computer can be distinguished when retiring settled journal entries.
 */
export function recordOwnRulesFileHash(archiveDir, docOrText) {
  if (!archiveDir || !docOrText) return;
  const text = typeof docOrText === 'string' ? docOrText : `${JSON.stringify(docOrText, null, 2)}\n`;
  const h = hashRulesText(text);
  const journal = readJournalSync(archiveDir) || emptyJournal();
  if (journal.ownHashes.includes(h)) return;
  journal.ownHashes = [...journal.ownHashes, h].slice(-OWN_HASHES_MAX);
  writeJournalSync(archiveDir, journal);
}

/**
 * Disk-backed: retire journal entries confirmed by an external file on disk, returning the
 * current journal after retirement (or null if empty).
 */
export function retireSettledJournalEntries(archiveDir, docsWithHashes) {
  const journal = readJournalSync(archiveDir);
  if (!journal) return null;
  const { journal: next, changed } = retireJournalFromExternalDocs(journal, docsWithHashes);
  if (changed) writeJournalSync(archiveDir, next);
  return next;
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
  return Boolean(j && Object.keys(j.entries || {}).length > 0);
}

export function pruneRulesCopyHold(archiveDir, activeCopyPaths) {
  const map = rulesCopyHoldByArchive.get(archiveKey(archiveDir));
  if (!map) return;
  const activeKeys = new Set((activeCopyPaths || []).map(pathKey));
  for (const k of [...map.keys()]) {
    if (!activeKeys.has(k)) map.delete(k);
  }
}
