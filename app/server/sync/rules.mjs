// What you closed to agents, when two computers wrote it before they met: a sync program keeps the other computer's file
// beside this one, git writes both into one. For each path across the main file, conflict copies, and this computer's
// local press journal, the highest monotonic stamp wins; equal stamps prefer closed.
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { atomicWriteJson, copyToTrash, moveToTrash, safeResolve } from '../fs-atomic.mjs';
import { numbersOfTwo, underNumbersNow } from '../manuscripts/chapter-numbers.mjs';
import { nameOfWaiting } from '../memory/entry-rules.mjs';
import { withArchiveLock } from '../memory/lock.mjs';
import { agentAccess, withoutHidden } from '../notes/privacy.mjs';
import { sameName, wholeRef } from '../notes/same-name.mjs';
import { detectGitConflictMarkers, unwrapConflictFilename } from './names.mjs';
import { knownComputerNames } from './pages.mjs';
import { writeArchiveSettingsMark } from './archive-meta.mjs';
import { inspectRulesSig, noteOwnRulesWrite } from './folder-arrival.mjs';
import {
  ancestorFolderKeysOf,
  checkRulesCopyReady,
  docSupersedesByClosedFolder,
  formatStampIso,
  hashRulesText,
  isChapterRuleRef,
  parseOpenedEntries,
  parseStampMs,
  pruneRulesCopyHold,
  recordOwnRulesFileHash,
  retireSettledJournalEntries,
  ruleKeyOf,
  sameChapterRule,
  serializeOpenedEntries,
} from './rules-journal.mjs';

export const RULES_REL = 'privacy/exclusions.json';
const NAME = path.posix.basename(RULES_REL);

const isObject = (x) => Boolean(x) && typeof x === 'object' && !Array.isArray(x);
const isFiled = (ref) => ref.startsWith('note:') || ref.startsWith('note-folder:');
const keyOf = (ref) => (isFiled(ref) ? sameName(ref) : ref);
const openOf = (ref) => (isFiled(ref) && /^(win32|darwin)$/.test(process.platform) ? ref.toLowerCase() : ref);
const listOf = (list) => (Array.isArray(list) ? list : []).filter((x) => typeof x?.ref === 'string' && x.ref.trim()).map((x) => ({ ...x, ref: wholeRef(x.ref) }));
const filesOf = (x) => (Array.isArray(x.files) && x.files.length ? x.files : null);
const textOf = (x) => JSON.stringify(x);

/** One rule out of two about the same thing, the same whichever comes first. */
function oneOf(a, b, files, { isAllow = false } = {}) {
  if (textOf(a) === textOf(b)) return a;
  const sA = parseStampMs(a.closedAt);
  const sB = parseStampMs(b.closedAt);
  const oA = parseStampMs(a.openedAt);
  const oB = parseStampMs(b.openedAt);
  const [first, second] = [a, b].sort((x, y) => (textOf(x) < textOf(y) ? -1 : 1));
  const { files: _, fromRename: _f, closedAt: _c, openedAt: _o, ...rest } = { ...second, ...first };
  const added = [a.added, b.added].filter((d) => typeof d === 'string' && d).sort()[0];
  let fromRename = null;
  if (!isAllow && sA > 0 && sB > 0 && sA !== sB) {
    const newer = sA > sB ? a : b;
    fromRename = typeof newer.fromRename === 'string' && newer.fromRename ? newer.fromRename : (newer.fromRename ? true : null);
  } else {
    const targets = [a.fromRename, b.fromRename].filter((v) => typeof v === 'string' && v).sort();
    fromRename = targets[0] || (a.fromRename || b.fromRename ? true : null);
  }
  // An unstamped closing (e.g. from an older version) stays unstamped so it wins over `opened` and journal.
  const maxClosed = isAllow ? 0 : (sA === 0 || sB === 0 ? 0 : Math.max(sA, sB));
  const maxOpened = Math.max(oA, oB);
  return {
    ...rest,
    label: first.label || second.label || '',
    ...(added ? { added } : {}),
    ...(files?.length ? { files } : {}),
    ...(fromRename ? { fromRename } : {}),
    ...(a.numbered || b.numbered ? { numbered: numbersOfTwo(a, b) } : {}),
    ...(maxClosed > 0 ? { closedAt: formatStampIso(maxClosed) } : {}),
    ...(maxOpened > 0 ? { openedAt: formatStampIso(maxOpened) } : {}),
  };
}

/** Whether two rules with one id are about one thing. An entry's id can pass to another file, so for these their files say it. */
function isOne(a, b) {
  const [mine, theirs] = [filesOf(a), filesOf(b)];
  return (mine && theirs ? mine.some((f) => theirs.includes(f)) : !mine && !theirs) && ['was', 'id'].every((key) => !a[key] || !b[key] || a[key] === b[key])
    && ['shared', 'numbered'].every((key) => textOf(a[key] || null) === textOf(b[key] || null));
}

/** A rule about an entry whose id another one has on the other computer: it waits for its file (`learnFiles`). */
function waiting(rule, items) {
  const own = nameOfWaiting(rule);
  const moved = { ...rule, was: rule.was || rule.ref };
  let ref = own;
  for (let n = 2; items.has(ref) && !isOne(items.get(ref), moved); n += 1) ref = `${own}-${n}`;
  return { ...moved, ref };
}

/**
 * Pure merge across any number of readable rules documents (`docs`) plus an optional local press
 * `journal`: for each path the highest stamp wins across main file, conflict copies, and journal;
 * equal stamps prefer closed. Commutative, associative, and idempotent.
 */
export function mergeRulesSources(rawDocs, journal = null, { includeJournalOpen = true } = {}) {
  const docs = (Array.isArray(rawDocs) ? rawDocs : [])
    .filter(isObject)
    .map((doc) => ({ ...doc, items: listOf(doc?.items), allow: listOf(doc?.allow) }));

  // 1. Collect closed items from every doc and every closed journal press, plus revoke-only
  //    closing marks (`doc.closed` and `revokeOnly` journal entries).
  const allClosed = docs.flatMap((doc, srcIdx) => doc.items.map((item) => ({ item, srcIdx })));
  const bestRevokeByKey = new Map(); // ruleKey -> maxStamp
  for (const doc of docs) {
    if (isObject(doc.closed)) {
      for (const [k, v] of Object.entries(doc.closed)) {
        const nk = ruleKeyOf(k);
        const s = parseStampMs(v);
        if (nk && s > (bestRevokeByKey.get(nk) || 0)) bestRevokeByKey.set(nk, s);
      }
    }
  }
  if (journal && isObject(journal.entries)) {
    for (const [k, rec] of Object.entries(journal.entries)) {
      if (rec?.state !== 'closed') continue;
      const stamp = parseStampMs(rec.stamp);
      if (rec.revokeOnly) {
        const nk = ruleKeyOf(rec.ref || k);
        if (nk && stamp > (bestRevokeByKey.get(nk) || 0)) bestRevokeByKey.set(nk, stamp);
        continue;
      }
      if (isObject(rec.entry) && typeof rec.entry.ref === 'string') {
        allClosed.push({
          srcIdx: -1,
          item: {
            ...rec.entry,
            ref: wholeRef(rec.entry.ref),
            ...(stamp > 0 ? { closedAt: formatStampIso(stamp) } : {}),
          },
        });
      }
    }
  }

  const items = new Map();
  const itemSources = new Map();
  const addItem = (x, srcIdx) => {
    const k = keyOf(x.ref);
    const was = items.get(k);
    if (was && itemSources.get(k) === srcIdx && srcIdx >= 0 && !isOne(was, x) && (was.numbered || x.numbered)) {
      let extraKey = `${k}\0${items.size}`;
      while (items.has(extraKey)) extraKey += '_';
      items.set(extraKey, x);
      itemSources.set(extraKey, srcIdx);
      return;
    }
    items.set(k, was ? oneOf(was, x, [...new Set([...(filesOf(was) || []), ...(filesOf(x) || [])])].sort()) : x);
    itemSources.set(k, was ? -2 : srcIdx);
  };
  const moving = [];
  for (const { item: x, srcIdx } of allClosed.sort(
    (a, b) => Boolean(filesOf(a.item)) - Boolean(filesOf(b.item)) || (textOf(a.item) < textOf(b.item) ? -1 : 1)
  )) {
    const was = items.get(keyOf(x.ref));
    if (was && !isOne(was, x) && (filesOf(x) || x.id)) {
      moving.push(x);
      if (!filesOf(was) && !was.id) items.set(keyOf(x.ref), { ...was, id: x.ref });
    } else addItem(x, srcIdx);
  }
  for (const x of moving) addItem(waiting(x, items), -2);

  // 2. Collect highest explicit open stamp per path across docs (`opened` + stamped `allow`) and journal.
  //    Chapter openings keep their `numbered`/`shared` identity so one chapter's opening can never
  //    cancel another chapter's closing.
  const bestOpenByKey = new Map(); // non-chapter ruleKey -> { stamp, allowEntry }
  const chapterOpens = []; // { key, ref, stamp, numbered, shared, allowEntry }
  const recordOpen = (key, stamp, allowEntry = null, chapterMeta = null) => {
    if (!key || stamp <= 0) return;
    if (isChapterRuleRef(key)) {
      const numbered = isObject(allowEntry?.numbered)
        ? { ...allowEntry.numbered }
        : isObject(chapterMeta?.numbered)
          ? { ...chapterMeta.numbered }
          : null;
      const shared = Array.isArray(allowEntry?.shared) && allowEntry.shared.length
        ? [...new Set(allowEntry.shared)].sort()
        : Array.isArray(chapterMeta?.shared) && chapterMeta.shared.length
          ? [...new Set(chapterMeta.shared)].sort()
          : null;
      const cand = {
        key,
        ref: allowEntry?.ref ? wholeRef(allowEntry.ref) : key,
        stamp,
        numbered,
        shared,
        allowEntry: allowEntry ? { ...allowEntry, openedAt: formatStampIso(stamp) } : null,
      };
      const idx = chapterOpens.findIndex((prev) => sameChapterRule(prev, cand));
      if (idx < 0) {
        chapterOpens.push(cand);
      } else {
        const prev = chapterOpens[idx];
        if (stamp > prev.stamp) {
          chapterOpens[idx] = cand;
        } else if (stamp === prev.stamp && cand.allowEntry) {
          prev.allowEntry = prev.allowEntry ? oneOf(prev.allowEntry, cand.allowEntry, null, { isAllow: true }) : cand.allowEntry;
        }
      }
      return;
    }
    const prev = bestOpenByKey.get(key);
    if (!prev || stamp > prev.stamp) {
      bestOpenByKey.set(key, { stamp, allowEntry: allowEntry ? { ...allowEntry, openedAt: formatStampIso(stamp) } : null });
    } else if (stamp === prev.stamp && allowEntry) {
      const stamped = { ...allowEntry, openedAt: formatStampIso(stamp) };
      prev.allowEntry = prev.allowEntry ? oneOf(prev.allowEntry, stamped, null, { isAllow: true }) : stamped;
    }
  };

  for (const doc of docs) {
    const allowByKey = new Map();
    for (const a of doc.allow) {
      const k = ruleKeyOf(a.ref);
      allowByKey.set(k, a);
      const s = parseStampMs(a.openedAt);
      if (s > 0) recordOpen(k, s, a, { numbered: a.numbered || null, shared: a.shared || null });
    }
    if (isObject(doc.opened)) {
      for (const [k, v] of Object.entries(doc.opened)) {
        const nk = ruleKeyOf(k);
        for (const entry of parseOpenedEntries(nk, v)) {
          const matchingAllow = isChapterRuleRef(nk)
            ? doc.allow.find((a) => sameChapterRule(entry, a)) || null
            : allowByKey.get(nk) || null;
          recordOpen(nk, entry.stamp, matchingAllow, { numbered: entry.numbered, shared: entry.shared });
        }
      }
    }
  }
  if (includeJournalOpen && journal && isObject(journal.entries)) {
    for (const [k, rec] of Object.entries(journal.entries)) {
      if (rec?.state === 'open') {
        const s = parseStampMs(rec.stamp);
        if (s > 0) {
          recordOpen(ruleKeyOf(k), s, rec.allowEntry || null, {
            numbered: rec.numbered || rec.allowEntry?.numbered || null,
            shared: rec.shared || rec.allowEntry?.shared || null,
          });
        }
      }
    }
  }

  // 3. Resolve each path: an unstamped closing (closedStamp === 0, e.g. from an older version)
  //    always wins over `opened` and the journal; otherwise a strictly higher open stamp beats
  //    closed, and equal or higher closed stamps win. Chapter rules match only via `sameChapterRule`.
  for (const [k, item] of [...items.entries()]) {
    const rk = ruleKeyOf(item.ref);
    const closedStamp = parseStampMs(item.closedAt);
    if (isChapterRuleRef(item.ref)) {
      let beaten = false;
      for (let i = chapterOpens.length - 1; i >= 0; i -= 1) {
        const openRec = chapterOpens[i];
        if (!sameChapterRule(item, openRec)) continue;
        if (closedStamp > 0 && openRec.stamp > closedStamp) {
          beaten = true;
        } else {
          chapterOpens.splice(i, 1);
        }
      }
      if (beaten) items.delete(k);
      continue;
    }
    const openRec = bestOpenByKey.get(rk);
    if (!openRec) continue;
    if (closedStamp > 0 && openRec.stamp > closedStamp) {
      items.delete(k);
    } else {
      bestOpenByKey.delete(rk);
    }
  }

  // Resolve direct revoke-only closings (`doc.closed` / `revokeOnly` journal entries).
  for (const [rk, revokeStamp] of [...bestRevokeByKey.entries()]) {
    const openRec = bestOpenByKey.get(rk);
    if (openRec) {
      if (openRec.stamp > revokeStamp) {
        bestRevokeByKey.delete(rk);
      } else {
        bestOpenByKey.delete(rk);
      }
    }
  }

  // 3b. One rule for journal, `allow`, and `opened` alike: an opening older than (or equal to)
  //     the `closedAt` of a closed folder that contains it AND denies it does not count.
  const winningClosedFolderKeys = new Set();
  for (const item of items.values()) {
    const rk = ruleKeyOf(item.ref);
    if (rk.startsWith('note-folder:')) winningClosedFolderKeys.add(rk);
  }
  const docClosedFolderMaps = docs.map((doc) => {
    const map = new Map();
    for (const item of doc.items) {
      const rk = ruleKeyOf(item.ref);
      if (!winningClosedFolderKeys.has(rk)) continue;
      const s = parseStampMs(item.closedAt);
      if (s > (map.get(rk) || 0)) map.set(rk, s);
    }
    return map;
  });
  const journalClosedFolders = [];
  if (journal && isObject(journal.entries)) {
    for (const rec of Object.values(journal.entries)) {
      if (rec?.state !== 'closed' || rec.revokeOnly) continue;
      const fk = ruleKeyOf(rec.ref);
      const s = parseStampMs(rec.stamp);
      if (fk && s > 0 && winningClosedFolderKeys.has(fk)) {
        const retained = new Set(Array.isArray(rec.retainedAllow) ? rec.retainedAllow.map(ruleKeyOf) : []);
        journalClosedFolders.push({ fk, stamp: s, retained });
      }
    }
  }
  const isClosedByDenyingFolder = (rk, openStamp) => {
    if (!rk || (!rk.startsWith('note:') && !rk.startsWith('note-folder:'))) return false;
    for (let i = 0; i < docs.length; i += 1) {
      if (docSupersedesByClosedFolder(docs[i], rk, openStamp, docClosedFolderMaps[i])) return true;
    }
    if (journalClosedFolders.length) {
      const ancestors = ancestorFolderKeysOf(rk);
      for (const { fk, stamp, retained } of journalClosedFolders) {
        const idx = ancestors.indexOf(fk);
        if (idx < 0 || openStamp > stamp) continue;
        // Retained if `rk` itself or any intermediate folder between `rk` and `fk` was kept open.
        const between = [rk, ...ancestors.slice(0, idx)];
        if (!between.some((k) => retained.has(k))) return true;
      }
    }
    return false;
  };

  for (const [rk, openRec] of [...bestOpenByKey.entries()]) {
    if (isClosedByDenyingFolder(rk, openRec.stamp)) {
      bestOpenByKey.delete(rk);
    }
  }

  // 4. Build `allow`:
  //    (a) Stamped winning open entries carrying an `allowEntry` override older closed copies.
  //    (b) Unstamped `allow` entries (legacy / ensureSharedNotesClosedOnce) require agreement across docs.
  const allow = new Map();
  for (const openRec of bestOpenByKey.values()) {
    if (openRec.allowEntry) {
      allow.set(openOf(openRec.allowEntry.ref), openRec.allowEntry);
    }
  }
  for (const openRec of chapterOpens) {
    if (openRec.allowEntry) {
      allow.set(openOf(openRec.allowEntry.ref), openRec.allowEntry);
    }
  }

  if (docs.length === 1) {
    for (const x of docs[0].allow) {
      if (parseStampMs(x.openedAt) > 0) continue;
      const rk = ruleKeyOf(x.ref);
      if (bestRevokeByKey.has(rk) || isClosedByDenyingFolder(rk, 0)) continue;
      if (!allow.has(openOf(x.ref)) && !items.has(keyOf(x.ref))) {
        allow.set(openOf(x.ref), x);
      }
    }
  } else if (docs.length > 1) {
    const accesses = docs.map((d) => agentAccess(d));
    const openMaps = docs.map((d) => new Map(d.allow.map((x) => [openOf(x.ref), x])));
    for (let i = 0; i < docs.length; i += 1) {
      for (const x of docs[i].allow) {
        if (parseStampMs(x.openedAt) > 0) continue;
        const rk = ruleKeyOf(x.ref);
        if (bestRevokeByKey.has(rk) || isClosedByDenyingFolder(rk, 0)) continue;
        const ok = openOf(x.ref);
        if (allow.has(ok) || items.has(keyOf(x.ref))) continue;
        if (isFiled(x.ref)) {
          const isFolder = x.ref.startsWith('note-folder:');
          let allowedEverywhere = true;
          let merged = x;
          for (let j = 0; j < docs.length; j += 1) {
            if (j === i) continue;
            try {
              if (!accesses[j](x.ref.slice(x.ref.indexOf(':') + 1), { isFolder }).allowed) {
                allowedEverywhere = false;
                break;
              }
            } catch {
              allowedEverywhere = false;
              break;
            }
            const its = openMaps[j].get(ok);
            if (its) merged = oneOf(merged, its, null, { isAllow: true });
          }
          if (allowedEverywhere) allow.set(ok, merged);
        } else {
          let inAll = true;
          let merged = x;
          for (let j = 0; j < docs.length; j += 1) {
            if (j === i) continue;
            const its = openMaps[j].get(ok);
            if (!its || !isOne(merged, its)) {
              inAll = false;
              break;
            }
            merged = oneOf(merged, its, filesOf(merged)?.filter((f) => its.files.includes(f)).sort(), { isAllow: true });
          }
          if (inAll) allow.set(x.ref, merged);
        }
      }
    }
  }

  for (const [key, x] of allow) {
    if (items.has(keyOf(x.ref))) allow.delete(key);
  }

  const byRef = (a, b) => (a.ref < b.ref ? -1 : a.ref > b.ref ? 1 : 0);
  const joined = withoutHidden({ items: [...items.values()], allow: [...allow.values()] });

  const mergedOpened = {};
  for (const [rk, openRec] of bestOpenByKey.entries()) {
    if (openRec.stamp > 0 && !items.has(rk)) {
      mergedOpened[rk] = formatStampIso(openRec.stamp);
    }
  }
  const chapterOpenedByKey = new Map();
  for (const openRec of chapterOpens) {
    if (openRec.stamp <= 0) continue;
    const stillClosed = [...items.values()].some((item) => isChapterRuleRef(item.ref) && sameChapterRule(item, openRec));
    if (stillClosed) continue;
    const list = chapterOpenedByKey.get(openRec.key) || [];
    list.push(openRec);
    chapterOpenedByKey.set(openRec.key, list);
  }
  for (const [rk, list] of chapterOpenedByKey.entries()) {
    const ser = serializeOpenedEntries(list);
    if (ser !== null) mergedOpened[rk] = ser;
  }
  const openedKeys = Object.keys(mergedOpened).sort();
  const opened = openedKeys.length ? Object.fromEntries(openedKeys.map((k) => [k, mergedOpened[k]])) : null;

  const finalItemKeys = new Set(joined.items.map((x) => ruleKeyOf(x.ref)));
  const finalAllowKeys = new Set(joined.allow.map((x) => ruleKeyOf(x.ref)));
  const mergedClosed = {};
  for (const [rk, s] of bestRevokeByKey.entries()) {
    if (s > 0 && !finalItemKeys.has(rk) && !finalAllowKeys.has(rk)) {
      mergedClosed[rk] = formatStampIso(s);
    }
  }
  const closedKeys = Object.keys(mergedClosed).sort();
  const closed = closedKeys.length ? Object.fromEntries(closedKeys.map((k) => [k, mergedClosed[k]])) : null;

  let agents = [];
  if (docs.length > 0) {
    const sets = docs.map((doc) => (Array.isArray(doc.allowedUnisolatedAgents) ? doc.allowedUnisolatedAgents : []));
    agents = [...new Set(sets[0])].filter((id) => sets.every((s) => s.includes(id))).sort();
  }

  let maxUpdatedMs = 0;
  for (const doc of docs) {
    const ms = parseStampMs(doc.updated);
    if (ms > maxUpdatedMs) maxUpdatedMs = ms;
  }
  for (const x of joined.items) {
    const ms = parseStampMs(x.closedAt);
    if (ms > maxUpdatedMs) maxUpdatedMs = ms;
  }
  for (const [k, v] of Object.entries(mergedOpened)) {
    for (const entry of parseOpenedEntries(k, v)) {
      if (entry.stamp > maxUpdatedMs) maxUpdatedMs = entry.stamp;
    }
  }
  for (const v of Object.values(mergedClosed)) {
    const ms = parseStampMs(v);
    if (ms > maxUpdatedMs) maxUpdatedMs = ms;
  }

  return {
    version: 1,
    updated: maxUpdatedMs > 0 ? formatStampIso(maxUpdatedMs) : null,
    items: joined.items.sort(byRef),
    allow: joined.allow.sort(byRef),
    allowedUnisolatedAgents: agents,
    ...(docs.some((doc) => doc.sharedNotesClosedOnce) ? { sharedNotesClosedOnce: true } : {}),
    ...(opened ? { opened } : {}),
    ...(closed ? { closed } : {}),
  };
}

/**
 * The rules of two computers as one: for each path the highest stamp wins, equal stamps prefer closed.
 */
export function joinRules(one, other) {
  return mergeRulesSources([one || {}, other || {}], null);
}

/** Both sides of a file into which git wrote two, as one; null when it is no such file, or a side is not whole. */
function ofBothSides(text) {
  const { oursText, theirsText } = detectGitConflictMarkers(text) || {};
  try {
    const sides = [JSON.parse(oursText), JSON.parse(theirsText)];
    return sides.every(isObject) ? joinRules(...sides) : null;
  } catch {
    return null;
  }
}

const parsed = (text) => JSON.parse(text.replace(/^\uFEFF/, ''));

function sameJsonValue(a, b) {
  if (a === b) return true;
  if (!a || !b || typeof a !== 'object' || typeof b !== 'object') return false;
  if (Array.isArray(a) || Array.isArray(b)) {
    if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) return false;
    for (let i = 0; i < a.length; i += 1) {
      if (!sameJsonValue(a[i], b[i])) return false;
    }
    return true;
  }
  const ka = Object.keys(a).filter((k) => a[k] !== undefined);
  const kb = Object.keys(b).filter((k) => b[k] !== undefined);
  if (ka.length !== kb.length) return false;
  for (const k of ka) {
    if (!Object.prototype.hasOwnProperty.call(b, k) || !sameJsonValue(a[k], b[k])) return false;
  }
  return true;
}

function normalizeRulesForCompare(doc) {
  if (!isObject(doc)) return null;
  const out = {
    version: doc.version ?? 1,
    updated: typeof doc.updated === 'string' ? doc.updated : null,
    items: Array.isArray(doc.items) ? doc.items : [],
    allow: Array.isArray(doc.allow) ? doc.allow : [],
    allowedUnisolatedAgents: Array.isArray(doc.allowedUnisolatedAgents) ? doc.allowedUnisolatedAgents : [],
  };
  if (doc.sharedNotesClosedOnce) out.sharedNotesClosedOnce = true;
  if (isObject(doc.opened) && Object.keys(doc.opened).length) out.opened = doc.opened;
  if (isObject(doc.closed) && Object.keys(doc.closed).length) out.closed = doc.closed;
  return out;
}

function hasSupersededAllow(doc) {
  if (!Array.isArray(doc?.allow) || !doc.allow.length || !Array.isArray(doc?.items) || !doc.items.length) return false;
  const closedByKey = new Map();
  for (const item of doc.items) {
    if (!item || typeof item.ref !== 'string') continue;
    const rk = ruleKeyOf(item.ref);
    const s = parseStampMs(item.closedAt);
    if (s > (closedByKey.get(rk) || 0)) closedByKey.set(rk, s);
  }
  if (!closedByKey.size) return false;
  return doc.allow.some((x) => x && typeof x.ref === 'string' && docSupersedesByClosedFolder(doc, x.ref, parseStampMs(x.openedAt), closedByKey));
}

/** What is written: the `rules` of every computer as one, or null, and the `copies` that lie beside the file; `two` when it is two in one. */
async function readAll(archiveDir) {
  const file = safeResolve(archiveDir, ...RULES_REL.split('/'));
  const dir = path.dirname(file);
  let mainParsed = null;
  let mainReadable = false;
  let mainHash = null;
  let two = false;
  const text = await fs.readFile(file, 'utf8').catch((err) => {
    if (err.code === 'ENOENT') return null;
    throw err;
  });
  if (text !== null) {
    try {
      const p = parsed(text);
      if (!isObject(p)) throw new Error('Invalid exclusions object');
      mainParsed = p;
      mainReadable = true;
      mainHash = hashRulesText(text);
    } catch (err) {
      const joinedGit = ofBothSides(text.replace(/^\uFEFF/, ''));
      if (!joinedGit) throw err;
      mainParsed = joinedGit;
      mainReadable = true;
      mainHash = hashRulesText(text);
      two = true;
    }
  }
  const copies = [];
  const copyDocs = [];
  const docsWithHashes = [];
  if (mainReadable && mainParsed) {
    docsWithHashes.push({ doc: mainParsed, hash: mainHash });
  }
  let hasUnreadableCopy = false;
  const names = await fs.readdir(dir).catch(() => []);
  const knownHosts = names.length > 1 ? await knownComputerNames(archiveDir).catch(() => null) : null;
  // The copy is one also when the file it was made from is away, and through chains of copies.
  const beside = [...names, NAME];
  for (const name of names) {
    if (name === NAME || !name.endsWith('.json') || unwrapConflictFilename(name, beside, { allowAmbiguous: true, knownHosts })?.originalName !== NAME) continue;
    const copyPath = path.join(dir, name);
    try {
      const copyText = await fs.readFile(copyPath, 'utf8');
      const other = parsed(copyText);
      if (!isObject(other)) {
        hasUnreadableCopy = true;
        continue;
      }
      copyDocs.push(other);
      docsWithHashes.push({ doc: other, hash: hashRulesText(copyText) });
      copies.push(copyPath);
    } catch {
      // It has not come whole yet; wait until all files in privacy/ are whole before writing.
      hasUnreadableCopy = true;
    }
  }

  const journal = retireSettledJournalEntries(archiveDir, docsWithHashes);
  const readableDocs = [mainParsed, ...copyDocs].filter(Boolean);

  if (mainReadable) {
    const hasJournalEntries = Boolean(journal && Object.keys(journal.entries || {}).length > 0);
    const hasOpenedMarks = Boolean(isObject(mainParsed?.opened) && Object.keys(mainParsed.opened).length > 0);
    const hasClosedMarks = Boolean(isObject(mainParsed?.closed) && Object.keys(mainParsed.closed).length > 0);
    if (!two && copyDocs.length === 0 && !hasJournalEntries && !hasOpenedMarks && !hasClosedMarks && !hasSupersededAllow(mainParsed)) {
      return { file, mainParsed, mainReadable: true, hasUnreadableCopy, rules: mainParsed, copies, copyDocs, two, needsWrite: false };
    }
    const rules = mergeRulesSources(readableDocs, journal, { includeJournalOpen: true });
    const needsWrite =
      !hasUnreadableCopy &&
      (two || !sameJsonValue(normalizeRulesForCompare(mainParsed), normalizeRulesForCompare(rules)));
    return { file, mainParsed, mainReadable: true, hasUnreadableCopy, rules, copies, copyDocs, two, needsWrite };
  }

  // Without a readable main file, nothing is written and nothing counts as arrived.
  // The journal may only add closings to what is read.
  const hasClosedJournal = Boolean(
    journal && Object.values(journal.entries || {}).some((e) => e?.state === 'closed')
  );
  const rules =
    readableDocs.length > 0 || hasClosedJournal
      ? mergeRulesSources(readableDocs, journal, { includeJournalOpen: false })
      : null;
  return { file, mainParsed: null, mainReadable: false, hasUnreadableCopy, rules, copies, copyDocs, two: false, needsWrite: false };
}

/**
 * The rules, joined with those of every other computer that lie beside them. Null when there are none. Those for chapters
 * have the numbers that the chapters have now; `asWritten` leaves them as they are.
 */
export async function readRules(archiveDir, { asWritten = false } = {}) {
  const { rules } = await readAll(archiveDir);
  return asWritten ? rules : underNumbersNow(archiveDir, rules);
}

/** Return any currently readable conflict copy docs in `privacy/` (used by local press stamping). */
export async function readCopyRuleDocs(archiveDir) {
  const { copyDocs } = await readAll(archiveDir).catch(() => ({ copyDocs: [] }));
  return copyDocs || [];
}

/**
 * Atomically write `privacy/exclusions.json` on THIS computer and record its hash in the local
 * rules journal BEFORE writing, so every writer (including helpers outside `withRules` or multi-step
 * writers inside one `withRules` block) recognizes its own file on the very next read.
 */
export async function writeRulesFile(archiveDir, doc, { updateMark = true } = {}) {
  const file = safeResolve(archiveDir, ...RULES_REL.split('/'));
  const text = `${JSON.stringify(doc, null, 2)}\n`;
  recordOwnRulesFileHash(archiveDir, text);
  await atomicWriteJson(file, doc);
  if (updateMark) {
    await writeArchiveSettingsMark(archiveDir, Array.isArray(doc?.items) ? doc.items.length : 0).catch(() => {});
  }
  return file;
}

/** Writes one file of all there are, and puts the others away. True when there was something to do. Call it in the lock. */
export async function settleRules(archiveDir, { deferTrash = false } = {}) {
  const { file, mainParsed, mainReadable, hasUnreadableCopy, rules, copies, two, needsWrite } = await readAll(archiveDir);
  // Without a readable main file (or while a conflict copy is half-written), write nothing and retire nothing.
  if (!mainReadable || hasUnreadableCopy) {
    return false;
  }
  if (!copies.length && !two && !needsWrite) {
    pruneRulesCopyHold(archiveDir, []);
    return false;
  }
  const before = await inspectRulesSig(path.resolve(archiveDir)).catch(() => null);
  let didChange = false;
  if (needsWrite && rules) {
    if (copies.length > 0 || two) await copyToTrash(archiveDir, file).catch(() => {});
    await writeRulesFile(archiveDir, rules, { updateMark: true });
    didChange = true;
  }

  let trashedAny = false;
  if (copies.length) {
    if (!deferTrash) {
      for (const copy of copies) {
        await moveToTrash(archiveDir, copy);
        trashedAny = true;
      }
      pruneRulesCopyHold(archiveDir, []);
    } else {
      const mainBuf = await fs.readFile(file).catch(() => null);
      const mainHash = mainBuf ? crypto.createHash('sha256').update(mainBuf).digest('hex') : '';
      const remaining = [];
      for (const copy of copies) {
        const ready = mainHash ? await checkRulesCopyReady(archiveDir, copy, mainHash) : false;
        if (ready) {
          await moveToTrash(archiveDir, copy);
          trashedAny = true;
        } else {
          remaining.push(copy);
        }
      }
      pruneRulesCopyHold(archiveDir, remaining);
    }
  }

  if ((didChange || trashedAny) && before?.ready) {
    await noteOwnRulesWrite(archiveDir, before.sig).catch(() => {});
  }
  return didChange || trashedAny;
}

/** Does `work`, which changes the rules, with one file of them: else what you open would be closed again by the other one. */
export const withRules = (archiveDir, work) =>
  withArchiveLock(archiveDir, 'privacy', async () => {
    // A copy that cannot be put away now still counts at reading.
    await settleRules(archiveDir, { deferTrash: false }).catch(() => false);
    const before = await inspectRulesSig(path.resolve(archiveDir)).catch(() => null);
    const result = await work();
    const afterText = await fs
      .readFile(safeResolve(archiveDir, ...RULES_REL.split('/')), 'utf8')
      .catch(() => null);
    if (afterText) {
      recordOwnRulesFileHash(archiveDir, afterText);
    }
    if (before?.ready) {
      await noteOwnRulesWrite(archiveDir, before.sig).catch(() => {});
    }
    return result;
  });
