import crypto from 'node:crypto';
import { detectGitConflictMarkers } from './names.mjs';
import { done, laid } from '../../ui/js/laid.js';

function stableCanonicalJson(value) {
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(stableCanonicalJson).join(',')}]`;
  const keys = Object.keys(value).sort();
  return `{${keys.map((k) => `${JSON.stringify(k)}:${stableCanonicalJson(value[k])}`).join(',')}}`;
}

/** What a line says, whatever the order of its fields. */
export const linePrint = (obj) => crypto.createHash('sha256').update(stableCanonicalJson(obj)).digest('hex');

function shortHash(value) {
  return crypto.createHash('sha256').update(String(value)).digest('hex').slice(0, 6);
}

function parseJsonlRecords(raw) {
  const lines = String(raw || '')
    .replace(/\r\n/g, '\n')
    .split('\n');
  const records = [];
  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    try {
      const obj = JSON.parse(trimmed);
      if (obj && typeof obj === 'object' && !Array.isArray(obj)) {
        records.push({ raw: trimmed, obj, canon: stableCanonicalJson(obj) });
      } else {
        records.push({ raw: trimmed, obj: null, canon: trimmed });
      }
    } catch {
      // Preserve any malformed/unparseable line verbatim rather than dropping user data.
      records.push({ raw: trimmed, obj: null, canon: trimmed });
    }
  }
  return records;
}

function isSameAnnotationAnchor(a, b) {
  return (
    String(a.target || '') === String(b.target || '') &&
    String(a.quote || '') === String(b.quote || '') &&
    Number(a.start || 0) === Number(b.start || 0) &&
    Number(a.end || 0) === Number(b.end || 0)
  );
}

/**
 * Which note this is, whatever its id or words become: `uids` names every note it descends from.
 * A new note gets one of its own. A note from before there were uids is known by its id and passage,
 * which is why this is written down before its id changes.
 */
export function markUids(rec) {
  if (Array.isArray(rec.uids) && rec.uids.length > 0) return rec.uids.map(String);
  const passage = [rec.id, rec.target || '', Number(rec.start || 0), Number(rec.end || 0), rec.quote || ''];
  return [`p-${crypto.createHash('sha256').update(JSON.stringify(passage)).digest('hex').slice(0, 16)}`];
}

/** One of two versions kept side by side: it keeps the past they share, and has its own from here on. */
export function splitMark(rec) {
  return { ...rec, uids: [...markUids(rec), `v-${crypto.createHash('sha256').update(stableCanonicalJson(rec)).digest('hex').slice(0, 16)}`] };
}

function mergeArrayUnion(arrA, arrB) {
  const out = [];
  const seen = new Set();
  for (const item of [...(Array.isArray(arrA) ? arrA : []), ...(Array.isArray(arrB) ? arrB : [])]) {
    const key = stableCanonicalJson(item);
    if (!seen.has(key)) {
      seen.add(key);
      out.push(item);
    }
  }
  return out;
}

function mergeAnnotationPair(a, b) {
  const noteA = String(a.note ?? '');
  const noteB = String(b.note ?? '');
  const kindA = String(a.kind ?? '');
  const kindB = String(b.kind ?? '');

  // Rule: whenever two records with the same id could be different edits (note or kind changed),
  // never guess — keep both and surface a record conflict.
  if (noteA !== noteB || kindA !== kindB) {
    return { conflict: true, merged: null };
  }

  const merged = {
    ...a,
    ...b,
    note: a.note ?? b.note ?? '',
    kind: a.kind || b.kind,
    motifs: mergeArrayUnion(a.motifs, b.motifs),
    links: mergeArrayUnion(a.links, b.links),
    ...(a.uids || b.uids ? { uids: mergeArrayUnion(markUids(a), markUids(b)).sort() } : {}),
  };
  return { conflict: false, merged };
}

/** The steps of an agent's entry. Every change adds one at the end; by hand they may be a single text, or under the other name. */
const listOf = (x) => (Array.isArray(x) ? x : x == null || x === '' ? [] : [x]);
function stepsOf(e) {
  const [history, revisions] = [listOf(e.history), listOf(e.revisions)];
  return { history: history.length ? history : revisions, revisions: revisions.length ? revisions : history };
}
/** Whether an entry was made from `before`: its next step says so. That two steps look the same says nothing. */
function goesOnFrom(entry, before) {
  const [steps, had] = [stepsOf(entry).history, stepsOf(before).history];
  return steps.length > had.length && steps[had.length]?.madeFrom === linePrint(before);
}

/** Your answers on both computers. One that you took back on either stays taken back. */
function mergeReplies(a, b) {
  const said = ({ cleared, clearedAt, ...r }) => stableCanonicalJson(r);
  const isRecord = (r) => r && typeof r === 'object';
  const back = new Map([...listOf(a), ...listOf(b)].filter((r) => isRecord(r) && r.cleared).map((r) => [said(r), r]));
  const now = (list) => listOf(list).map((r) => (isRecord(r) && back.get(said(r))) || r);
  return mergeArrayUnion(now(a), now(b));
}

const GROWS = new Set(['history', 'revisions', 'replies', 'evidence', 'updated']);
function mergeAgentMemoryPair(a, b) {
  // One was changed after the other: it has everything of it, except what was taken away on purpose.
  if (goesOnFrom(a, b)) return { conflict: false, merged: a };
  if (goesOnFrom(b, a)) return { conflict: false, merged: b };
  const said = (x) => (x == null || x === '' || (Array.isArray(x) && !x.length) ? null : x);
  const differs = (key) => stableCanonicalJson(said(a[key])) !== stableCanonicalJson(said(b[key]));
  if (String(a.claim ?? '') !== String(b.claim ?? '') || String(a.status ?? '') !== String(b.status ?? '')) {
    return { conflict: true, merged: null };
  }
  // Changed on both, or by hand, or nobody can say: never guess which is meant.
  if (Object.keys({ ...a, ...b }).some((key) => !GROWS.has(key) && differs(key))) return { conflict: true, merged: null };
  const [stepsA, stepsB] = [stepsOf(a), stepsOf(b)];
  const merged = {
    ...a,
    ...b,
    history: mergeArrayUnion(stepsA.history, stepsB.history),
    ...(a.revisions != null || b.revisions != null ? { revisions: mergeArrayUnion(stepsA.revisions, stepsB.revisions) } : {}),
    replies: mergeReplies(a.replies, b.replies),
    evidence: mergeArrayUnion(listOf(a.evidence), listOf(b.evidence)),
    ...(a.updated || b.updated ? { updated: [a.updated, b.updated].filter(Boolean).sort().at(-1) } : {}),
  };
  return { conflict: false, merged };
}

/** Whether two lines are one proposed note. What becomes of it is no part of it. */
export const isSameProposal = (a, b) => ['id', 'at', 'agent', 'target', 'note'].every((k) => (a[k] ?? null) === (b[k] ?? null));
/** The one of two that was decided last: a note you took or left does not come back undecided from another computer. */
export function laterProposal(a, b) {
  const [was, is] = String(b.resolvedAt || '') > String(a.resolvedAt || '') ? [a, b] : [b, a];
  return was.disputed && !is.disputed ? { ...is, disputed: was.disputed } : is;
}

/**
 * Record-level merge for append-only `.jsonl` archive files (such as `notes/<work>.jsonl`,
 * `memory/agents/<agent>/*.jsonl`, `proposals/notes.jsonl`, `privacy/outbound.jsonl`,
 * `discoveries/*.jsonl`).
 *
 * Guarantees:
 * - Never loses records from either computer.
 * - Deduplicates identical records.
 * - When two offline computers created DIFFERENT annotations that collided on the same sequential
 *   `a-NNN` id, keeps BOTH and assigns the incoming record a deterministic unique id `a-NNN-<hash>`.
 * - When both computers edited the SAME annotation with different non-empty note text, flags a
 *   `recordConflicts` entry instead of silently picking one.
 * - Preserves unparseable lines verbatim.
 * - `removed` holds the prints of lines that were taken out on purpose (`removed.mjs`): one that stands
 *   in only one of the two copies stays out.
 */
export function mergeJsonlContent(primaryRaw, conflictRaw, { domain = 'annotations', removed = null } = {}) {
  const allPrimary = parseJsonlRecords(primaryRaw);
  const allIncoming = parseJsonlRecords(conflictRaw);
  const without = (records, others) => {
    if (!removed?.size) return records;
    const there = new Set(others.map((r) => r.canon));
    return records.filter((r) => !r.obj || there.has(r.canon) || !removed.has(linePrint(r.obj)));
  };
  const primaryRecords = without(allPrimary, allIncoming);
  const incomingRecords = without(allIncoming, allPrimary);

  const out = [];
  const byId = new Map(); // id -> index in `out`
  const seenCanon = new Set();
  const usedIds = new Set();

  let addedCount = 0;
  let reidCount = 0;
  let duplicateCount = 0;
  const recordConflicts = [];
  let changed = primaryRecords.length !== allPrimary.length;

  for (const rec of primaryRecords) {
    if (seenCanon.has(rec.canon)) {
      duplicateCount += 1;
      continue;
    }
    const idx = out.length;
    out.push({ ...rec });
    seenCanon.add(rec.canon);
    if (rec.obj && typeof rec.obj.id === 'string' && rec.obj.id) {
      if (!byId.has(rec.obj.id)) byId.set(rec.obj.id, idx);
      usedIds.add(rec.obj.id);
    }
  }

  for (const rec of incomingRecords) {
    if (seenCanon.has(rec.canon)) {
      duplicateCount += 1;
      continue;
    }

    if (!rec.obj || typeof rec.obj.id !== 'string' || !rec.obj.id) {
      out.push({ ...rec });
      seenCanon.add(rec.canon);
      addedCount += 1;
      changed = true;
      continue;
    }

    const id = rec.obj.id;
    if (!byId.has(id)) {
      const idx = out.length;
      out.push({ ...rec });
      seenCanon.add(rec.canon);
      byId.set(id, idx);
      usedIds.add(id);
      addedCount += 1;
      changed = true;
      continue;
    }

    const existingIdx = byId.get(id);
    const existing = out[existingIdx];

    if (domain === 'annotations') {
      if (isSameAnnotationAnchor(existing.obj, rec.obj)) {
        const res = mergeAnnotationPair(existing.obj, rec.obj);
        if (res.conflict) {
          recordConflicts.push({
            id,
            target: existing.obj.target || null,
            quote: existing.obj.quote || '',
            current: existing.obj,
            other: rec.obj,
          });
          continue;
        }
        const mergedCanon = stableCanonicalJson(res.merged);
        if (mergedCanon !== existing.canon) {
          out[existingIdx] = { raw: JSON.stringify(res.merged), obj: res.merged, canon: mergedCanon };
          seenCanon.add(mergedCanon);
          changed = true;
        } else {
          duplicateCount += 1;
        }
      } else {
        // Two offline computers allocated the same sequential id (e.g. a-005) for two different notes!
        // Keep BOTH by giving the incoming record a deterministic non-colliding id.
        const baseHash = shortHash(rec.canon);
        let nextId = `${id}-${baseHash}`;
        let n = 2;
        while (usedIds.has(nextId)) {
          nextId = `${id}-${baseHash}-${n++}`;
        }
        const reidObj = { ...rec.obj, id: nextId, uids: markUids(rec.obj) };
        const reidCanon = stableCanonicalJson(reidObj);
        const idx = out.length;
        out.push({ raw: JSON.stringify(reidObj), obj: reidObj, canon: reidCanon });
        seenCanon.add(reidCanon);
        byId.set(nextId, idx);
        usedIds.add(nextId);
        reidCount += 1;
        addedCount += 1;
        changed = true;
      }
      continue;
    }

    if (domain === 'agent-memory') {
      const res = mergeAgentMemoryPair(existing.obj, rec.obj);
      if (res.conflict) {
        recordConflicts.push({
          id,
          target: existing.obj.about || null,
          quote: existing.obj.claim || '',
          current: existing.obj,
          other: rec.obj,
        });
        continue;
      }
      const mergedCanon = stableCanonicalJson(res.merged);
      if (mergedCanon !== existing.canon) {
        out[existingIdx] = { raw: JSON.stringify(res.merged), obj: res.merged, canon: mergedCanon };
        seenCanon.add(mergedCanon);
        changed = true;
      } else {
        duplicateCount += 1;
      }
      continue;
    }

    if (domain === 'proposals') {
      const same = out.findIndex((r) => r.obj && isSameProposal(r.obj, rec.obj));
      if (same >= 0) {
        const merged = laterProposal(out[same].obj, rec.obj);
        const canon = stableCanonicalJson(merged);
        if (canon !== out[same].canon) {
          out[same] = { raw: JSON.stringify(merged), obj: merged, canon };
          changed = true;
        } else duplicateCount += 1;
        continue;
      }
    }

    // Other append-only JSONL logs: if two distinct payloads share an id, keep both lines.
    out.push({ ...rec });
    seenCanon.add(rec.canon);
    addedCount += 1;
    changed = true;
  }

  const mergedText = out.length > 0 ? out.map((r) => r.raw).join('\n') + '\n' : '';
  return {
    mergedText,
    addedCount,
    reidCount,
    duplicateCount,
    recordConflicts,
    changed,
  };
}

/**
 * Resolve git in-file conflict markers inside a `.jsonl` file by merging both sides by record.
 */
export function mergeGitConflictedJsonl(rawText, { domain = 'annotations', removed = null } = {}) {
  const markers = detectGitConflictMarkers(rawText);
  if (!markers) return null;
  return mergeJsonlContent(markers.oursText, markers.theirsText, { domain, removed });
}

const ADDITIVE_STATE_MAPS = new Set([
  'reading',
  'positions',
  'readingPositions',
  'places',
  'lastByWork',
  'bookmarks',
]);

// Keys that represent active UI arrangements or undoable session overrides:
// never resurrect these from an older state.json copy if the newer copy stepped back / cleared them.
const ARRANGEMENT_KEY_RE = /(?:arrange|arrangement|directed|direct|stepback|step_back|hand\.state)/i;

function extractTimestampMs(val) {
  if (!val || typeof val !== 'object') return 0;
  for (const k of ['updatedAt', 'at', 'timestamp', 'ts', 'savedAt', 'lastOpened', 'rev', 'revision']) {
    const v = val[k];
    if (typeof v === 'number' && Number.isFinite(v)) return v;
    if (typeof v === 'string') {
      const parsed = Date.parse(v);
      if (Number.isFinite(parsed)) return parsed;
    }
  }
  return 0;
}

function getKeyRevEntry(obj, key) {
  const revMap = obj && typeof obj._rev === 'object' && obj._rev && !Array.isArray(obj._rev) ? obj._rev : null;
  if (!revMap || !Object.prototype.hasOwnProperty.call(revMap, key)) return null;
  const entry = revMap[key];
  if (!entry || typeof entry !== 'object' || Array.isArray(entry)) return null;
  const seq = typeof entry.seq === 'number' && Number.isFinite(entry.seq) ? entry.seq : 0;
  const at = typeof entry.at === 'number' && Number.isFinite(entry.at) ? entry.at : 0;
  const deleted = Boolean(entry.deleted), last = entry.last && typeof entry.last === 'object' && !Array.isArray(entry.last) ? entry.last : null;
  return { seq, at, deleted, last };
}

/**
 * Smart per-key merge for `state.json` (theme, last place, per-book reading positions, `_rev`).
 *
 * Agrees with `PUT /api/state`'s `_rev` format:
 *   `_rev: { [key]: { seq, at, deleted?: true, last?: { [thing]: time } } }`
 *
 * Rules:
 * - For each key, compare `_rev[key].at` (falling back to file `mtimeMs` for legacy keys without `_rev[key]`,
 *   tie-breaking by `_rev[key].seq`).
 * - Honors `deleted: true` tombstones so a deleted/stepped-back key is never resurrected.
 * - Even for legacy files without `_rev`, never resurrects an arrangement key (`hand.state`, `arrangement*`, etc.)
 *   that is absent or cleared in the newer copy.
 * - Joins lists that remember when each thing was put in or taken out (`last`, see `ui/js/laid.js`): the later counts.
 * - Unions additive per-book reading position maps so reading on Computer B does not erase positions from Computer A.
 * - Keeps `_rev[key].seq = Math.max(aSeq, bSeq)` so sequence numbers remain monotonic across sync.
 */
export function mergeStateJson(primaryObj, conflictObj, { primaryMtimeMs = 0, conflictMtimeMs = 0 } = {}) {
  const a = primaryObj && typeof primaryObj === 'object' && !Array.isArray(primaryObj) ? primaryObj : {};
  const b = conflictObj && typeof conflictObj === 'object' && !Array.isArray(conflictObj) ? conflictObj : {};

  const hasAnyRev = Boolean(
    (a._rev && typeof a._rev === 'object' && !Array.isArray(a._rev)) ||
    (b._rev && typeof b._rev === 'object' && !Array.isArray(b._rev))
  );
  const merged = {};
  const mergedRev = {};

  const allKeys = new Set([
    ...Object.keys(a),
    ...Object.keys(b),
    ...(a._rev && typeof a._rev === 'object' ? Object.keys(a._rev) : []),
    ...(b._rev && typeof b._rev === 'object' ? Object.keys(b._rev) : []),
  ]);
  allKeys.delete('_rev');

  for (const key of allKeys) {
    if (key === '__proto__' || key === 'constructor' || key === 'prototype') continue;

    const revA = getKeyRevEntry(a, key);
    const revB = getKeyRevEntry(b, key);
    const hasA = Object.prototype.hasOwnProperty.call(a, key);
    const hasB = Object.prototype.hasOwnProperty.call(b, key);
    const presentA = hasA || Boolean(revA);
    const presentB = hasB || Boolean(revB);

    const atA = revA ? revA.at : (hasA ? primaryMtimeMs : 0);
    const atB = revB ? revB.at : (hasB ? conflictMtimeMs : 0);
    const seqA = revA ? revA.seq : 0;
    const seqB = revB ? revB.seq : 0;
    const deletedA = Boolean(revA?.deleted) || (!hasA && Boolean(revA));
    const deletedB = Boolean(revB?.deleted) || (!hasB && Boolean(revB));

    // Decide which side is newer for this key.
    let bWins = false;
    if (presentA && presentB) {
      if (atB > atA) bWins = true;
      else if (atB === atA && seqB > seqA) bWins = true;
    } else if (!presentA && presentB) {
      // Legacy arrangement key missing from a newer `a` file: never resurrect it.
      if (ARRANGEMENT_KEY_RE.test(key) && primaryMtimeMs > conflictMtimeMs) {
        bWins = false;
      } else {
        bWins = true;
      }
    }

    // Legacy arrangement key missing from a newer `b` file: never resurrect it from `a`.
    if (presentA && !presentB && ARRANGEMENT_KEY_RE.test(key) && conflictMtimeMs > primaryMtimeMs) {
      continue;
    }

    const winnerDeleted = bWins ? deletedB : deletedA;
    const winnerVal = bWins ? b[key] : a[key];
    const loserVal = bWins ? a[key] : b[key];
    const winnerAt = bWins ? atB : atA;
    const maxSeq = Math.max(seqA, seqB);

    if (winnerDeleted) {
      if (hasAnyRev || revA || revB) {
        mergedRev[key] = { seq: maxSeq, at: winnerAt, deleted: true };
      }
      continue;
    }

    if (
      ADDITIVE_STATE_MAPS.has(key) &&
      winnerVal && typeof winnerVal === 'object' && !Array.isArray(winnerVal) &&
      loserVal && typeof loserVal === 'object' && !Array.isArray(loserVal) &&
      !deletedA && !deletedB
    ) {
      const sub = { ...winnerVal };
      for (const [sk, svl] of Object.entries(loserVal)) {
        if (sk === '__proto__' || sk === 'constructor' || sk === 'prototype') continue;
        if (!Object.prototype.hasOwnProperty.call(sub, sk)) {
          sub[sk] = svl;
        } else {
          const tsW = extractTimestampMs(sub[sk]);
          const tsL = extractTimestampMs(svl);
          if (tsL > tsW) {
            sub[sk] = svl;
          }
        }
      }
      merged[key] = sub;
    } else if (bWins ? hasB : hasA) {
      merged[key] = winnerVal;
    }
    // A list that remembers when each thing was put in or taken out keeps what was done on both computers.
    const [ofWinner, ofLoser] = bWins ? [revB, revA] : [revA, revB]; let last = ofWinner?.last;
    if (ofLoser?.last && Array.isArray(winnerVal) && Array.isArray(loserVal)) ({ list: merged[key], last } = laid(winnerVal, last, done(loserVal, ofLoser.last)));

    if (hasAnyRev || revA || revB) {
      mergedRev[key] = { seq: maxSeq, at: winnerAt, ...(last && { last }) };
    }
  }

  if (Object.keys(mergedRev).length > 0) {
    merged._rev = mergedRev;
  }

  const changed = stableCanonicalJson(merged) !== stableCanonicalJson(a);
  return { merged, changed };
}
