// Archive rules persistence and sync reconciliation backed by the pure press-set model
// (`server/sync/rules-presses.mjs`).
//
// Bringing two or more computers together is pure set union of their press sets (`unionPresses`),
// replayed in canonical stamp order (`replayPresses`). Legacy documents without a `presses` array
// (older versions) and hand-edited documents come in as presses at the time of the file.
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { atomicWriteFile, copyToTrash, moveToTrash, safeResolve } from '../fs-atomic.mjs';
import { numbersOfTwo, underNumbersNow } from '../manuscripts/chapter-numbers.mjs';
import { nameOfWaiting } from '../memory/entry-rules.mjs';
import { withArchiveLock } from '../memory/lock.mjs';
import { openedName, sameName, wholeRef } from '../notes/same-name.mjs';
import { detectGitConflictMarkers, unwrapConflictFilename } from './names.mjs';
import { knownComputerNames } from './pages.mjs';
import { settingsPending, writeArchiveSettingsMark } from './archive-meta.mjs';
import { inspectRulesSig, noteOwnRulesWrite } from './folder-arrival.mjs';
import {
  checkRulesCopyReady,
  noteObservedStamp,
  prepareLocalPresses,
  pruneRulesCopyHold,
  readJournalMetaSync,
} from './rules-journal.mjs';
import {
  buildRulesDocFromPresses,
  evaluateAccess,
  extractPressesFromSources,
  formatStampIso,
  isChapterRuleRef,
  maxPressStamp,
  parseStampMs,
  replayIncremental,
  replayPressesWithMeta,
  ruleKeyOf,
  sameChapterRule,
  withoutHiddenRules,
} from './rules-presses.mjs';
import { clearUnreadableFile, httpReadError, isUnreadableFileError, noteUnreadableFile } from './unreadable.mjs';
import { getIdenticalCopyQuietMs } from './identical-hold.mjs';

export const RULES_REL = 'privacy/exclusions.json';
const NAME = path.posix.basename(RULES_REL);

const isObject = (x) => Boolean(x) && typeof x === 'object' && !Array.isArray(x);
const isFiled = (ref) => typeof ref === 'string' && (ref.startsWith('note:') || ref.startsWith('note-folder:'));
const keyOf = (ref) => (isFiled(ref) ? sameName(ref) : ref);
const openOf = (ref) => (isFiled(ref) && /^(win32|darwin)$/.test(process.platform) ? ref.toLowerCase() : ref);
const listOf = (list) => (Array.isArray(list) ? list : []).filter((x) => typeof x?.ref === 'string' && x.ref.trim()).map((x) => ({ ...x, ref: wholeRef(x.ref) }));
const filesOf = (x) => (Array.isArray(x?.files) && x.files.length ? x.files : null);
const textOf = (x) => JSON.stringify(x);
const byRef = (a, b) => (a.ref < b.ref ? -1 : a.ref > b.ref ? 1 : 0);

// ---- Fail-closed legacy merge when NO document carries a `presses` array ----

function oneLegacyRule(a, b, files) {
  if (textOf(a) === textOf(b)) return a;
  const [first, second] = [a, b].sort((x, y) => (textOf(x) < textOf(y) ? -1 : 1));
  const { files: _, fromRename: _f, closedAt: _c, ...rest } = { ...second, ...first };
  const added = [a.added, b.added].filter((d) => typeof d === 'string' && d).sort()[0];
  const closedAt = [a.closedAt, b.closedAt].filter((d) => typeof d === 'string' && d).sort().at(-1);
  const targets = [a.fromRename, b.fromRename].filter((v) => typeof v === 'string' && v).sort();
  const fromRename = targets[0] || (a.fromRename || b.fromRename ? true : null);
  return {
    ...rest,
    label: first.label || second.label || '',
    ...(added ? { added } : {}),
    ...(closedAt ? { closedAt } : {}),
    ...(files?.length ? { files } : {}),
    ...(fromRename ? { fromRename } : {}),
    ...(a.numbered || b.numbered ? { numbered: numbersOfTwo(a, b) } : {}),
  };
}

function isOneLegacy(a, b) {
  const [mine, theirs] = [filesOf(a), filesOf(b)];
  return (mine && theirs ? mine.some((f) => theirs.includes(f)) : !mine && !theirs)
    && ['was', 'id'].every((k) => !a[k] || !b[k] || a[k] === b[k])
    && ['shared', 'numbered'].every((k) => textOf(a[k] || null) === textOf(b[k] || null));
}

function waitingLegacy(rule, items) {
  const own = nameOfWaiting(rule);
  const moved = { ...rule, was: rule.was || rule.ref };
  let ref = own;
  for (let n = 2; items.has(ref) && !isOneLegacy(items.get(ref), moved); n += 1) ref = `${own}-${n}`;
  return { ...moved, ref };
}

function mergeLegacyDocs(docs) {
  const items = new Map();
  const addItem = (x) => {
    const k = keyOf(x.ref);
    const was = items.get(k);
    items.set(k, was ? oneLegacyRule(was, x, [...new Set([...(filesOf(was) || []), ...(filesOf(x) || [])])].sort()) : x);
  };
  const moving = [];
  const allClosed = docs.flatMap((d) => d.items);
  for (const x of allClosed.sort((a, b) => Boolean(filesOf(a)) - Boolean(filesOf(b)) || (textOf(a) < textOf(b) ? -1 : 1))) {
    const was = items.get(keyOf(x.ref));
    if (was && !isOneLegacy(was, x) && (filesOf(x) || x.id)) {
      moving.push(x);
      if (!filesOf(was) && !was.id) items.set(keyOf(x.ref), { ...was, id: x.ref });
    } else addItem(x);
  }
  for (const x of moving) addItem(waitingLegacy(x, items));

  const allow = new Map();
  if (docs.length === 1) {
    for (const x of docs[0].allow) {
      if (!items.has(keyOf(x.ref))) allow.set(openOf(x.ref), x);
    }
  } else if (docs.length > 1) {
    const openMaps = docs.map((d) => new Map(d.allow.map((x) => [openOf(x.ref), x])));
    for (let i = 0; i < docs.length; i += 1) {
      for (const x of docs[i].allow) {
        const ok = openOf(x.ref);
        if (allow.has(ok) || items.has(keyOf(x.ref))) continue;
        if (isFiled(x.ref)) {
          const isFolder = x.ref.startsWith('note-folder:');
          let allowedEverywhere = true;
          let merged = x;
          for (let j = 0; j < docs.length; j += 1) {
            if (j === i) continue;
            try {
              if (!evaluateAccess(docs[j], x.ref.slice(x.ref.indexOf(':') + 1), { isFolder }).allowed) {
                allowedEverywhere = false;
                break;
              }
            } catch {
              allowedEverywhere = false;
              break;
            }
            const its = openMaps[j].get(ok);
            if (its) merged = oneLegacyRule(merged, its, null);
          }
          if (allowedEverywhere) allow.set(ok, merged);
        } else {
          let inAll = true;
          let merged = x;
          for (let j = 0; j < docs.length; j += 1) {
            if (j === i) continue;
            const its = openMaps[j].get(ok);
            if (!its || !isOneLegacy(merged, its)) {
              inAll = false;
              break;
            }
            merged = oneLegacyRule(merged, its, filesOf(merged)?.filter((f) => its.files.includes(f)).sort());
          }
          if (inAll) allow.set(x.ref, merged);
        }
      }
    }
  }

  for (const [k, x] of allow) {
    if (items.has(keyOf(x.ref))) allow.delete(k);
  }
  const joined = withoutHiddenRules({ items: [...items.values()], allow: [...allow.values()] });
  const agents = docs.length
    ? [...new Set(Array.isArray(docs[0].allowedUnisolatedAgents) ? docs[0].allowedUnisolatedAgents : [])]
        .filter((id) => docs.every((d) => Array.isArray(d.allowedUnisolatedAgents) && d.allowedUnisolatedAgents.includes(id)))
        .sort()
    : [];
  const maxUpdated = Math.max(0, ...docs.map((d) => parseStampMs(d.updated)));
  return {
    version: 1,
    updated: maxUpdated > 0 ? formatStampIso(maxUpdated) : null,
    items: joined.items.sort(byRef),
    allow: joined.allow.sort(byRef),
    allowedUnisolatedAgents: agents,
    ...(docs.some((d) => d.sharedNotesClosedOnce) ? { sharedNotesClosedOnce: true } : {}),
  };
}

function intersectAgents(docs) {
  if (!docs.length) return [];
  const sets = docs.map((d) => (Array.isArray(d.allowedUnisolatedAgents) ? d.allowedUnisolatedAgents : []));
  return [...new Set(sets[0])].filter((id) => sets.every((s) => s.includes(id))).sort();
}

const READ_ALL_CACHE_MAX = 64;
const readAllCache = new Map(); // archiveKey -> { mainHash, journalStamp, value }

function archiveCacheKey(archiveDir) {
  const resolved = path.resolve(archiveDir);
  return process.platform === 'win32' ? resolved.toLowerCase() : resolved;
}

function hashText(text) {
  return crypto.createHash('sha256').update(text, 'utf8').digest('hex');
}

function setReadAllCache(archiveDir, entry) {
  const key = archiveCacheKey(archiveDir);
  readAllCache.delete(key);
  readAllCache.set(key, entry);
  if (readAllCache.size > READ_ALL_CACHE_MAX) {
    const oldest = readAllCache.keys().next().value;
    if (oldest !== undefined) readAllCache.delete(oldest);
  }
}

function cloneReadAllValue(v) {
  return {
    ...v,
    rules: v.rules
      ? {
          ...v.rules,
          ...(Array.isArray(v.rules.items) ? { items: [...v.rules.items] } : {}),
          ...(Array.isArray(v.rules.allow) ? { allow: [...v.rules.allow] } : {}),
        }
      : null,
    copies: [...v.copies],
    copyDocs: [...v.copyDocs],
    mtimes: [...v.mtimes],
  };
}

/**
 * Pure merge across any number of readable rules documents (`rawDocs`) plus an optional local press
 * set (`journalPresses`, array or `{ presses }`).
 * - When any document carries `presses` or `journalPresses` is non-empty: pure set union of all
 *   press sets, replayed in canonical stamp order (`replayPresses`). Undated allowances from older
 *   files without `presses` never outrank known closings or revocations.
 * - When every document is a legacy file without `presses` and `journalPresses` is empty:
 *   fail-closed legacy merge (nothing open that is closed on either side).
 */
function mergeRulesSourcesInternal(rawDocs, journalPresses = [], { includeOpen = true, mtimes = null } = {}) {
  const docs = (Array.isArray(rawDocs) ? rawDocs : [])
    .filter(isObject)
    .map((doc) => ({ ...doc, items: listOf(doc?.items), allow: listOf(doc?.allow) }));
  const localPresses = Array.isArray(journalPresses)
    ? journalPresses
    : Array.isArray(journalPresses?.presses)
      ? journalPresses.presses
      : [];

  const anyPresses = localPresses.length > 0 || docs.some((d) => Array.isArray(d.presses));
  if (!anyPresses) {
    const legacy = mergeLegacyDocs(docs);
    return { doc: legacy, basePresses: null, baseState: null };
  }

  const { presses: allPresses, projected } = extractPressesFromSources(docs, localPresses, { mtimes });
  const pureState =
    projected && includeOpen
      ? projected
      : replayPressesWithMeta(allPresses, { includeOpen, alreadyCompacted: true });
  const maxUpdated = Math.max(0, ...docs.map((d) => parseStampMs(d.updated)));
  const doc = buildRulesDocFromPresses(allPresses, {
    allowedUnisolatedAgents: intersectAgents(docs),
    sharedNotesClosedOnce: docs.some((d) => Boolean(d.sharedNotesClosedOnce)),
    updatedMs: maxUpdated,
    includeOpen,
    alreadyCompacted: true,
    precomputedState: includeOpen ? { items: pureState.items, allow: pureState.allow } : null,
  });

  // Preserve crash-safety `staged` overlay only when reading a single staged main file alone
  // (e.g. process crashed mid-rename between `rulesAtBothNames` and `rulesAlong`/`rulesBack`).
  if (docs.length === 1 && isObject(docs[0].staged)) {
    const stagedItems = Array.isArray(docs[0].staged.items) ? docs[0].staged.items : [];
    const stagedDropAllow = Array.isArray(docs[0].staged.dropAllow) ? docs[0].staged.dropAllow : [];
    const have = new Set(doc.items.map((x) => ruleKeyOf(x.ref)));
    const extraItems = [];
    for (const ref of stagedItems) {
      const k = ruleKeyOf(ref);
      if (!k || have.has(k)) continue;
      const src = docs[0].items.find((x) => ruleKeyOf(x.ref) === k);
      if (src) {
        extraItems.push(src);
        have.add(k);
      }
    }
    const dropSet = new Set(stagedDropAllow.map(ruleKeyOf));
    const filteredAllow = dropSet.size ? doc.allow.filter((x) => !dropSet.has(ruleKeyOf(x.ref))) : doc.allow;
    return {
      doc: {
        ...doc,
        items: [...doc.items, ...extraItems].sort(byRef),
        allow: filteredAllow,
        staged: docs[0].staged,
      },
      basePresses: allPresses,
      baseState: pureState,
    };
  }

  return { doc, basePresses: allPresses, baseState: pureState };
}

export function mergeRulesSources(rawDocs, journalPresses = [], opts = {}) {
  return mergeRulesSourcesInternal(rawDocs, journalPresses, opts).doc;
}

/** The rules of two computers as one (commutative, associative, idempotent). */
export function joinRules(one, other) {
  return mergeRulesSources([one || {}, other || {}], []);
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
    for (let i = 0; i < a.length; i += 1) if (!sameJsonValue(a[i], b[i])) return false;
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
  if (Array.isArray(doc.presses)) out.presses = doc.presses;
  if (isObject(doc.staged)) out.staged = doc.staged;
  return out;
}

/** Read main file, any conflict copies in `privacy/`, and this computer's local press journal. */
async function readAll(archiveDir) {
  const file = safeResolve(archiveDir, ...RULES_REL.split('/'));
  const dir = path.dirname(file);
  let mainParsed = null;
  let mainReadable = false;
  let mainMtime = 0;
  let two = false;
  const text = await fs.readFile(file, 'utf8').catch((err) => {
    if (err.code === 'ENOENT') return null;
    if (isUnreadableFileError(err)) {
      noteUnreadableFile(archiveDir, RULES_REL, err);
      throw httpReadError(RULES_REL, err);
    }
    throw err;
  });

  const names = await fs.readdir(dir).catch(() => []);
  const copyNames = [];
  if (names.length > 0) {
    const candidates = names.filter((name) => name !== NAME && name.endsWith('.json'));
    if (candidates.length > 0) {
      const knownHosts = await knownComputerNames(archiveDir).catch(() => null);
      const beside = [...names, NAME];
      for (const name of candidates) {
        if (unwrapConflictFilename(name, beside, { allowAmbiguous: true, knownHosts })?.originalName === NAME) {
          copyNames.push(name);
        }
      }
    }
  }

  const journalMeta = readJournalMetaSync(archiveDir);
  const localPresses = journalMeta.presses;
  let mainHash = null;

  // Fast cache hit when the main file bytes and local journal are unchanged and no conflict copies lie beside it.
  if (text !== null && copyNames.length === 0) {
    clearUnreadableFile(archiveDir, RULES_REL);
    mainHash = hashText(text);
    const hit = readAllCache.get(archiveCacheKey(archiveDir));
    if (hit && hit.mainHash === mainHash && hit.journalStamp === journalMeta.stamp) {
      return cloneReadAllValue(hit.value);
    }
  }

  if (text !== null) {
    clearUnreadableFile(archiveDir, RULES_REL);
    const st = await fs.stat(file).catch(() => null);
    mainMtime = st ? Math.round(st.mtimeMs) : 0;
    try {
      const p = parsed(text);
      if (!isObject(p)) throw new Error('Invalid exclusions object');
      mainParsed = p;
      mainReadable = true;
    } catch (err) {
      const joinedGit = ofBothSides(text.replace(/^\uFEFF/, ''));
      if (!joinedGit) throw err;
      mainParsed = joinedGit;
      mainReadable = true;
      two = true;
    }
  }

  const copies = [];
  const copyDocs = [];
  const copyMtimes = [];
  const identicalCopyPaths = new Set();
  let hasUnreadableCopy = false;
  for (const name of copyNames) {
    const copyPath = path.join(dir, name);
    try {
      const copyText = await fs.readFile(copyPath, 'utf8');
      const other = parsed(copyText);
      clearUnreadableFile(archiveDir, `privacy/${name}`);
      if (!isObject(other)) {
        hasUnreadableCopy = true;
        continue;
      }
      const st = await fs.stat(copyPath).catch(() => null);
      if (text !== null && copyText === text) identicalCopyPaths.add(copyPath);
      copyDocs.push(other);
      copyMtimes.push(st ? Math.round(st.mtimeMs) : 0);
      copies.push(copyPath);
    } catch (err) {
      if (isUnreadableFileError(err)) noteUnreadableFile(archiveDir, `privacy/${name}`, err);
      hasUnreadableCopy = true;
    }
  }

  const readableDocs = [mainParsed, ...copyDocs].filter(Boolean);
  const mtimes = mainParsed ? [mainMtime, ...copyMtimes] : copyMtimes;

  if (mainReadable) {
    if (!two && copyDocs.length === 0 && localPresses.length === 0 && !Array.isArray(mainParsed.presses)) {
      const value = {
        file,
        mainParsed,
        mainReadable: true,
        hasUnreadableCopy,
        rules: mainParsed,
        basePresses: null,
        baseState: null,
        copies,
        copyDocs,
        mtimes,
        two,
        needsWrite: false,
      };
      if (mainHash && !hasUnreadableCopy) {
        setReadAllCache(archiveDir, { mainHash, journalStamp: journalMeta.stamp, value });
      }
      return cloneReadAllValue(value);
    }
    const { doc: rules, basePresses, baseState } = mergeRulesSourcesInternal(readableDocs, localPresses, {
      includeOpen: true,
      mtimes,
    });
    const needsWrite =
      !hasUnreadableCopy &&
      (two || !sameJsonValue(normalizeRulesForCompare(mainParsed), normalizeRulesForCompare(rules)));
    const value = {
      file,
      mainParsed,
      mainReadable: true,
      hasUnreadableCopy,
      rules,
      basePresses,
      baseState,
      copies,
      copyDocs,
      identicalCopyPaths,
      mtimes,
      two,
      needsWrite,
    };
    if (mainHash && copyNames.length === 0 && !hasUnreadableCopy && !two) {
      setReadAllCache(archiveDir, { mainHash, journalStamp: journalMeta.stamp, value });
    }
    return cloneReadAllValue(value);
  }

  // Without a readable main file, nothing is written from a local journal alone and nothing counts
  // as arrived while settings are pending. Only when there is no local journal, settings are not
  // pending, and a whole conflict copy stands in `privacy/` can that copy become the main file.
  const hasClosedJournal = localPresses.some((p) => p.op === 'close');
  const mergedMissing =
    readableDocs.length > 0 || hasClosedJournal
      ? mergeRulesSourcesInternal(readableDocs, localPresses, { includeOpen: false, mtimes })
      : { doc: null, basePresses: null, baseState: null };
  const canPromoteLoneCopy =
    !hasUnreadableCopy &&
    copyDocs.length > 0 &&
    localPresses.length === 0 &&
    !(await settingsPending(archiveDir).catch(() => true));
  return {
    file,
    mainParsed: null,
    mainReadable: false,
    hasUnreadableCopy,
    rules: mergedMissing.doc,
    basePresses: mergedMissing.basePresses,
    baseState: mergedMissing.baseState,
    copies,
    copyDocs,
    identicalCopyPaths,
    mtimes,
    two: false,
    needsWrite: canPromoteLoneCopy,
    canPromoteLoneCopy,
  };
}

/**
 * The rules, joined with those of every other computer that lie beside them. Null when there are none.
 * Those for chapters have the numbers that the chapters have now; `asWritten` leaves them as they are.
 */
export async function readRules(archiveDir, { asWritten = false } = {}) {
  const { rules } = await readAll(archiveDir);
  return asWritten ? rules : underNumbersNow(archiveDir, rules);
}

/** Return any currently readable conflict copy docs in `privacy/`. */
export async function readCopyRuleDocs(archiveDir) {
  const { copyDocs } = await readAll(archiveDir).catch(() => ({ copyDocs: [] }));
  return copyDocs || [];
}

/** Atomically write `privacy/exclusions.json` on THIS computer. */
export async function writeRulesFile(archiveDir, doc, { updateMark = true, returnSerialized = false } = {}) {
  const file = safeResolve(archiveDir, ...RULES_REL.split('/'));
  const serialized = `${JSON.stringify(doc, null, 2)}\n`;
  readAllCache.delete(archiveCacheKey(archiveDir));
  await atomicWriteFile(file, serialized, 'utf8');
  if (updateMark) {
    await writeArchiveSettingsMark(archiveDir, Array.isArray(doc?.items) ? doc.items.length : 0).catch(() => {});
  }
  return returnSerialized ? { file, serialized } : file;
}

/**
 * Record explicit presses on THIS computer, rebuild `privacy/exclusions.json` purely from the
 * union of all presses (local journal + main file + any conflict copies + new presses), and write it.
 */
export async function commitRulesPresses(
  archiveDir,
  rawPresses,
  {
    allowedUnisolatedAgents = undefined,
    sharedNotesClosedOnce = undefined,
    updateMark = true,
    nowMs = Date.now(),
    preloadedState = null,
  } = {}
) {
  const state = preloadedState || (await readAll(archiveDir));
  const readableDocs = [state.mainParsed, ...state.copyDocs].filter(Boolean);
  const prepared = prepareLocalPresses(archiveDir, rawPresses, readableDocs, {
    nowMs,
    mtimes: state.mtimes,
    precomputedBasePresses: state.basePresses,
  });
  const agents =
    allowedUnisolatedAgents !== undefined
      ? allowedUnisolatedAgents
      : intersectAgents(readableDocs);
  const shared =
    sharedNotesClosedOnce !== undefined
      ? Boolean(sharedNotesClosedOnce)
      : readableDocs.some((d) => Boolean(d.sharedNotesClosedOnce));

  // Incremental replay when we already have the exact replayed state of `basePresses` and all new
  // presses carry stamps strictly above `maxPressStamp(basePresses)`.
  let precomputedMeta = null;
  if (state.baseState && Array.isArray(state.basePresses)) {
    if (prepared.presses.length === 0) {
      precomputedMeta = {
        items: [...state.baseState.items],
        allow: [...state.baseState.allow],
        revoked: new Set(state.baseState.revoked || []),
        autoAllows: new Set(state.baseState.autoAllows || []),
        autoScopes: new Set(state.baseState.autoScopes || []),
      };
    } else if (prepared.presses[0].stamp > maxPressStamp(state.basePresses)) {
      precomputedMeta = replayIncremental(state.baseState, prepared.presses, { alreadyNormalized: true, returnMeta: true });
    }
  }

  const doc = buildRulesDocFromPresses(prepared.allPresses, {
    allowedUnisolatedAgents: agents,
    sharedNotesClosedOnce: shared,
    updatedMs: prepared.maxStamp,
    alreadyCompacted: true,
    precomputedState: precomputedMeta ? { items: precomputedMeta.items, allow: precomputedMeta.allow } : null,
  });
  const { file, serialized } = await writeRulesFile(archiveDir, doc, { updateMark, returnSerialized: true });
  prepared.commit();

  if (state.copies.length === 0 && !state.hasUnreadableCopy) {
    const newJournalStamp = readJournalMetaSync(archiveDir).stamp;
    setReadAllCache(archiveDir, {
      mainHash: hashText(serialized),
      journalStamp: newJournalStamp,
      value: {
        file,
        mainParsed: doc,
        mainReadable: true,
        hasUnreadableCopy: false,
        rules: doc,
        basePresses: doc.presses,
        baseState: precomputedMeta || replayPressesWithMeta(doc.presses, { alreadyCompacted: true }),
        copies: [],
        copyDocs: [],
        mtimes: [Date.now()],
        two: false,
        needsWrite: false,
      },
    });
  }
  return doc;
}

function sameRuleMetadata(a, b) {
  return (
    textOf(a.files || null) === textOf(b.files || null) &&
    (a.was || null) === (b.was || null) &&
    (a.id || null) === (b.id || null) &&
    textOf(a.numbered || null) === textOf(b.numbered || null) &&
    textOf(a.shared || null) === textOf(b.shared || null) &&
    (a.fromRename || null) === (b.fromRename || null)
  );
}

function findMatchingRule(list, target, { isAllow = false } = {}) {
  return list.find((x) => {
    if (isChapterRuleRef(target.ref)) return isChapterRuleRef(x.ref) && sameChapterRule(x, target);
    if (target.ref.startsWith('h-')) {
      if (x.ref !== target.ref) return false;
      const [fA, fB] = [filesOf(x), filesOf(target)];
      return (fA && fB ? fA.some((f) => fB.includes(f)) : !fA && !fB)
        && ['was', 'id'].every((k) => !x[k] || !target[k] || x[k] === target[k]);
    }
    if (isFiled(target.ref)) return isAllow ? openedName(x.ref) === openedName(target.ref) : sameName(x.ref) === sameName(target.ref);
    return x.ref === target.ref;
  }) || null;
}

function droppedEntryFields(prev, next) {
  if ((prev.was && !next.was) || (prev.id && !next.id)) return true;
  if (Array.isArray(prev.files) && prev.files.length) {
    const nextFiles = Array.isArray(next.files) ? next.files : [];
    if (prev.files.some((f) => !nextFiles.includes(f))) return true;
  }
  return false;
}

/**
 * Commit a rules transition (`beforeDoc` -> `afterDoc`) with optional explicit `moves` and
 * `extraPresses` by emitting only the minimal presses needed to produce `afterDoc` from the
 * current press set (never re-stamping unrelated retained allowances).
 */
export async function commitRulesDiff(
  archiveDir,
  afterDoc,
  {
    moves = [],
    extraPresses = [],
    allowedUnisolatedAgents = undefined,
    sharedNotesClosedOnce = undefined,
    updateMark = true,
    nowMs = Date.now(),
  } = {}
) {
  const state = await readAll(archiveDir);
  const readableDocs = [state.mainParsed, ...state.copyDocs].filter(Boolean);
  const basePresses = Array.isArray(state.basePresses)
    ? state.basePresses
    : extractPressesFromSources(readableDocs, readJournalMetaSync(archiveDir).presses, { mtimes: state.mtimes }).presses;
  const baseState = state.baseState || replayPressesWithMeta(basePresses, { alreadyCompacted: true });
  const baseMaxStamp = maxPressStamp(basePresses);

  const rawPresses = [];
  const extraRenames = [];
  const extraOpens = [];
  const extraCloses = [];
  const extraAllows = [];
  for (const p of Array.isArray(extraPresses) ? extraPresses : []) {
    if (!p) continue;
    if (p.op === 'rename') extraRenames.push(p);
    else if (p.op === 'open' || p.op === 'revoke') extraOpens.push(p);
    else if (p.op === 'close') extraCloses.push(p);
    else if (p.op === 'allow') extraAllows.push(p);
  }
  for (const m of Array.isArray(moves) ? moves : []) {
    if (Array.isArray(m) && m.length >= 2) {
      const [from, to, isFolder = true, opts = {}] = m;
      extraRenames.push({
        op: 'rename',
        from,
        to,
        isFolder: Boolean(isFolder),
        ...(opts?.stays ? { stays: true } : {}),
        ...(opts?.keepOld ? { keepOld: true } : {}),
      });
    } else if (isObject(m) && typeof m.from === 'string' && typeof m.to === 'string') {
      extraRenames.push({
        op: 'rename',
        from: m.from,
        to: m.to,
        isFolder: Boolean(m.isFolder),
        ...(m.stays ? { stays: true } : {}),
        ...(m.keepOld ? { keepOld: true } : {}),
      });
    }
  }

  const simulate = (added) => {
    if (!added.length) return baseState;
    let simStamp = Math.max(parseStampMs(nowMs), baseMaxStamp + 1);
    const simAdded = added.map((p) => ({ ...p, computer: 'sim', stamp: simStamp++ }));
    return replayIncremental(baseState, simAdded);
  };

  const rawTargetItems = listOf(afterDoc?.items);
  const targetItems = [];
  for (const item of rawTargetItems) {
    if (isChapterRuleRef(item.ref)) {
      const idx = targetItems.findIndex((x) => isChapterRuleRef(x.ref) && sameChapterRule(x, item));
      if (idx >= 0) {
        targetItems[idx] = { ...targetItems[idx], numbered: numbersOfTwo(targetItems[idx], item) };
        continue;
      }
    }
    targetItems.push(item);
  }
  const targetAllow = listOf(afterDoc?.allow);

  const pressForClose = (item) => ({
    op: 'close',
    ref: item.ref,
    kind: item.kind,
    label: item.label,
    added: item.added,
    ...(item.files ? { files: item.files } : {}),
    ...(item.was ? { was: item.was } : {}),
    ...(item.id ? { id: item.id } : {}),
    ...(item.numbered ? { numbered: item.numbered } : {}),
    ...(item.shared ? { shared: item.shared } : {}),
    ...(item.fromRename ? { fromRename: item.fromRename } : {}),
  });
  const pressForOpen = (item) => ({
    op: 'open',
    ref: item.ref,
    ...(item.files ? { files: item.files } : {}),
    ...(item.was ? { was: item.was } : {}),
    ...(item.id ? { id: item.id } : {}),
    ...(item.numbered ? { numbered: item.numbered } : {}),
    ...(item.shared ? { shared: item.shared } : {}),
  });
  const pressForAllow = (a) => ({
    op: 'allow',
    ref: a.ref,
    kind: a.kind,
    label: a.label,
    added: a.added,
    ...(a.files ? { files: a.files } : {}),
    ...(a.was ? { was: a.was } : {}),
    ...(a.id ? { id: a.id } : {}),
    ...(a.numbered ? { numbered: a.numbered } : {}),
    ...(a.shared ? { shared: a.shared } : {}),
  });
  const pressForRevoke = (a) => ({
    op: 'revoke',
    ref: a.ref,
    ...(a.files ? { files: a.files } : {}),
    ...(a.was ? { was: a.was } : {}),
    ...(a.id ? { id: a.id } : {}),
    ...(a.numbered ? { numbered: a.numbered } : {}),
    ...(a.shared ? { shared: a.shared } : {}),
  });

  // 1. Apply renames first.
  rawPresses.push(...extraRenames);
  const afterMoves = simulate(rawPresses);

  // 2. Relocated/non-colliding items not already covered by `extraCloses` are closed BEFORE
  //    departing `h-*` items are opened, so an entry changing ref stays closed at every stamp.
  const departingItems = afterMoves.items.filter((item) => !findMatchingRule(targetItems, item));
  for (const item of targetItems) {
    if (findMatchingRule(extraCloses, item)) continue;
    const match = findMatchingRule(afterMoves.items, item);
    if (match && sameRuleMetadata(match, item) && match.ref === item.ref) continue;
    if (item.ref.startsWith('h-') && departingItems.some((d) => d.ref === item.ref)) continue;
    if (match && item.ref.startsWith('h-') && droppedEntryFields(match, item)) continue;
    rawPresses.push(pressForClose(item));
  }

  // 3. Apply explicit opens/revokes, then remove departing items and allows (including `h-*`
  //    entries whose `files`/`was`/`id` shrank, which will be re-closed cleanly in step 4).
  rawPresses.push(...extraOpens);
  const mid1 = simulate(rawPresses);
  for (const item of mid1.items) {
    const target = findMatchingRule(targetItems, item);
    const coveredByAllow =
      !target &&
      extraAllows.some((a) => findMatchingRule([a], item)) &&
      !(item.ref.startsWith('h-') && targetItems.some((t) => t.ref === item.ref));
    if (coveredByAllow) continue;
    if (!target || (item.ref.startsWith('h-') && droppedEntryFields(item, target))) {
      rawPresses.push(pressForOpen(item));
    }
  }
  for (const a of mid1.allow) {
    const target = findMatchingRule(targetAllow, a, { isAllow: true });
    if ((!target && !findMatchingRule(targetItems, a)) || (target && a.ref.startsWith('h-') && droppedEntryFields(a, target))) {
      rawPresses.push(pressForRevoke(a));
    }
  }

  // 4. Apply explicit closes, then close any remaining target items not yet matched.
  rawPresses.push(...extraCloses);
  const mid2 = simulate(rawPresses);
  for (const item of targetItems) {
    const match = findMatchingRule(mid2.items, item);
    if (!match || !sameRuleMetadata(match, item) || match.ref !== item.ref) {
      rawPresses.push(pressForClose(item));
    }
  }

  // 5. Apply explicit allows, then add any remaining target allows not yet matched.
  rawPresses.push(...extraAllows);
  const mid3 = simulate(rawPresses);
  for (const a of targetAllow) {
    const match = findMatchingRule(mid3.allow, a, { isAllow: true });
    if (!match || !sameRuleMetadata(match, a) || match.ref !== a.ref) {
      rawPresses.push(pressForAllow(a));
    }
  }

  return commitRulesPresses(archiveDir, rawPresses, {
    allowedUnisolatedAgents:
      allowedUnisolatedAgents !== undefined ? allowedUnisolatedAgents : afterDoc?.allowedUnisolatedAgents,
    sharedNotesClosedOnce:
      sharedNotesClosedOnce !== undefined ? sharedNotesClosedOnce : afterDoc?.sharedNotesClosedOnce,
    updateMark,
    nowMs,
    preloadedState: state.basePresses ? state : { ...state, basePresses, baseState },
  });
}

/** Writes one file of all there are, and puts the others away. True when there was something to do. Call it in the lock. */
export async function settleRules(archiveDir, { deferTrash = false } = {}) {
  const { file, mainReadable, hasUnreadableCopy, rules, copies, identicalCopyPaths, two, needsWrite, canPromoteLoneCopy } = await readAll(archiveDir);
  // Without a readable main file (except promoting a lone whole copy when not pending) or while
  // any conflict copy is half-written, write nothing and retire nothing.
  if ((!mainReadable && !canPromoteLoneCopy) || hasUnreadableCopy) {
    return false;
  }
  if (Array.isArray(rules?.presses) && rules.presses.length > 0) {
    noteObservedStamp(archiveDir, maxPressStamp(rules.presses));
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
      const now = Date.now();
      const identicalQuietMs = getIdenticalCopyQuietMs();
      const remaining = [];
      for (const copy of copies) {
        if (identicalCopyPaths?.has(copy) && identicalQuietMs > 0) {
          const st = await fs.stat(copy).catch(() => null);
          const touched = st ? Math.max(st.mtimeMs, st.ctimeMs || 0) : now;
          if (now - touched < identicalQuietMs) {
            remaining.push(copy);
            continue;
          }
        }
        await moveToTrash(archiveDir, copy);
        trashedAny = true;
      }
      pruneRulesCopyHold(archiveDir, remaining);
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
    await noteOwnRulesWrite(archiveDir, before.sig, before.maxUpdatedMs).catch(() => {});
  }
  return didChange || trashedAny;
}

/** Does `work`, which changes the rules, with one file of them: else what you open would be closed again by the other one. */
export const withRules = (archiveDir, work) =>
  withArchiveLock(archiveDir, 'privacy', async () => {
    await settleRules(archiveDir, { deferTrash: false }).catch(() => false);
    const before = await inspectRulesSig(path.resolve(archiveDir)).catch(() => null);
    const result = await work();
    if (before?.ready) {
      await noteOwnRulesWrite(archiveDir, before.sig, before.maxUpdatedMs).catch(() => {});
    }
    return result;
  });
