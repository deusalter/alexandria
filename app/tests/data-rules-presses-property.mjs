#!/usr/bin/env node
// Pure property test for `server/sync/rules-presses.mjs`:
// Runs 20,000 seeded random histories on 2 and 3 computers with renames, late and cut-off
// deliveries, stale snapshots, conflict copies, staged intermediate rename files, and restarts.
// Verifies:
//   (1) Same press set gives the exact same answer in every delivery and pairwise merge order
//       (including compaction at every intermediate node).
//   (2) Converged answer equals an independent one-computer replay of the canonical press order.
//   (3) Nothing anybody closed last is open anywhere (at convergence and across intermediate
//       deliveries, stale replacements, truncated copies, and restarts).
import assert from 'node:assert/strict';
import {
  buildRulesDocFromPresses,
  compactPresses,
  comparePress,
  evaluateAccess,
  maxPressStamp,
  nextPressStamp,
  normalizePress,
  pressesFromDoc,
  replayPresses,
  ruleKeyOf,
  sameChapterRule,
  unionPresses,
  withoutHiddenRules,
} from '../server/sync/rules-presses.mjs';
import { openedName, restOf, sameName } from '../server/notes/same-name.mjs';

let failed = 0;
function check(name, fn) {
  try {
    fn();
    console.log(`PASS: ${name}`);
  } catch (err) {
    failed += 1;
    console.log(`FAIL: ${name} — ${String(err?.stack || err)}`);
  }
}

// Deterministic xorshift32 PRNG
function makeRng(seed) {
  let s = seed >>> 0 || 1;
  return () => {
    s ^= s << 13;
    s ^= s >>> 17;
    s ^= s << 5;
    return (s >>> 0) / 0x100000000;
  };
}
const pick = (rng, arr) => arr[Math.floor(rng() * arr.length)];
const randInt = (rng, lo, hi) => lo + Math.floor(rng() * (hi - lo + 1));

const FOLDERS = [
  'Notebooks',
  'Notebooks/Garnet',
  'Notebooks/Garnet/Beryl',
  'Notebooks/Agate',
  'Notebooks/Agate/Beryl',
  'Harbour',
  'Harbour/Agate',
  'Harbour/Agate/Beryl',
  'Garnet',
  'Garnet/Beryl',
  'Agate',
  'Agate/Beryl',
  'Other',
  'Other/Agate',
  'Other/Agate/Beryl',
];

const NOTES = [
  'Top.md',
  'Notebooks/X.md',
  'Notebooks/Garnet/Diary.md',
  'Notebooks/Garnet/Beryl/a.md',
  'Notebooks/Agate/Diary.md',
  'Notebooks/Agate/Beryl/a.md',
  'Harbour/Pearl.md',
  'Harbour/Agate/Diary.md',
  'Harbour/Agate/Beryl/a.md',
  'Garnet/Diary.md',
  'Garnet/Beryl/a.md',
  'Agate/Diary.md',
  'Agate/Beryl/a.md',
  'Other/X.md',
  'Other/Agate/Diary.md',
  'Other/Agate/Beryl/a.md',
];

const RENAME_PAIRS = [
  { from: 'Garnet', to: 'Agate', isFolder: true },
  { from: 'Agate', to: 'Garnet', isFolder: true },
  { from: 'Garnet', to: 'Other/Agate', isFolder: true },
  { from: 'Agate', to: 'Harbour/Agate', isFolder: true },
  { from: 'Notebooks/Garnet', to: 'Notebooks/Agate', isFolder: true },
  { from: 'Notebooks/Garnet', to: 'Other/Agate', isFolder: true },
  { from: 'Notebooks/Agate', to: 'Harbour/Agate', isFolder: true },
  { from: 'Garnet/Diary.md', to: 'Other/X.md', isFolder: false },
];

const CHAPTER_TARGETS = [
  { ref: 'ms-tide/02', numbered: { first: '02' } },
  { ref: 'ms-tide/02', numbered: { beta: '02' } },
  { ref: 'ms-tide/01', numbered: { first: '01', beta: '02' } },
];

const LEAF_REFS = ['a-mark-1', 't-book-1:5'];

// ---- Independent single-computer reference state machine ----
// Written directly from Alexandria's single-computer rules (no calls to `replayPresses`),
// so property (2) genuinely verifies replay matches one-computer semantics.
function referenceOneComputerReplay(rawPresses) {
  const dedup = new Map();
  for (const r of rawPresses) {
    const p = normalizePress(r);
    if (!p) continue;
    dedup.set(JSON.stringify(p), p);
  }
  const ordered = [...dedup.values()].sort(comparePress);

  let items = [];
  let allow = [];

  const isFiled = (ref) => ref.startsWith('note:') || ref.startsWith('note-folder:');
  const isChapter = (ref) => /^ms-[^/]+\/[^@#:]+/i.test(ref);
  const sameRule = (x, p) => {
    if (isChapter(p.ref)) return isChapter(x.ref) && sameChapterRule(x, p);
    if (isFiled(p.ref)) return sameName(x.ref) === sameName(p.ref);
    return x.ref === p.ref;
  };
  const sameAllow = (x, p, forClose = false) => {
    if (isChapter(p.ref)) return isChapter(x.ref) && sameChapterRule(x, p);
    if (isFiled(p.ref)) return forClose ? sameName(x.ref) === sameName(p.ref) : openedName(x.ref) === openedName(p.ref);
    return x.ref === p.ref;
  };
  const parentOf = (rel) => (rel.includes('/') ? rel.slice(0, rel.lastIndexOf('/')) : '');
  const within = (rel, isFolder, nameFn) => {
    const own = nameFn(isFolder ? (rel ? `note-folder:${rel}` : 'note-folder:.') : `note:${rel}`);
    const ins = [`note:${rel}/`, `note-folder:${rel}/`].map(nameFn);
    return (ref) => nameFn(ref) === own || (isFolder && Boolean(rel) && ins.some((k) => nameFn(ref).startsWith(k)));
  };

  for (const p of ordered) {
    if (p.op === 'close') {
      allow = allow.filter((x) => !sameAllow(x, p, true));
      const idx = items.findIndex((x) => sameRule(x, p));
      const prev = idx >= 0 ? items[idx] : null;
      const entry = {
        ref: p.ref,
        kind: p.kind || (p.ref.startsWith('note-folder:') ? 'note-folder' : p.ref.startsWith('note:') ? 'linked-note' : p.ref.startsWith('all:') ? 'scope' : p.ref.startsWith('ms-') ? 'chapter' : p.ref.startsWith('a-') ? 'note' : 'block'),
        label: p.label !== undefined ? p.label : (isFiled(p.ref) ? p.ref.slice(p.ref.indexOf(':') + 1) : ''),
        added: p.added || new Date(p.stamp).toISOString().slice(0, 10),
        closedAt: new Date(p.stamp).toISOString(),
        ...(p.numbered !== undefined ? { numbered: p.numbered } : prev?.numbered !== undefined ? { numbered: prev.numbered } : {}),
        ...(p.shared || prev?.shared ? { shared: p.shared || prev.shared } : {}),
        ...(p.fromRename ? { fromRename: p.fromRename } : {}),
      };
      if (idx >= 0) items[idx] = entry;
      else items.push(entry);
    } else if (p.op === 'open') {
      const k = ruleKeyOf(p.ref);
      const keep = new Set(p.keepFromRename || []);
      items = items.filter((x) => !sameRule(x, p) && !(isFiled(p.ref) && typeof x.fromRename === 'string' && sameName(x.fromRename) === k && !keep.has(sameName(x.ref))));
      ({ items, allow } = withoutHiddenRules({ items, allow }));
    } else if (p.op === 'allow') {
      const k = ruleKeyOf(p.ref);
      const keep = new Set(p.keepFromRename || []);
      items = items.filter((x) => !sameRule(x, p) && !(isFiled(p.ref) && typeof x.fromRename === 'string' && sameName(x.fromRename) === k && !keep.has(sameName(x.ref))));
      const idx = allow.findIndex((x) => sameAllow(x, p));
      const prev = idx >= 0 ? allow[idx] : null;
      const entry = {
        ref: p.ref,
        kind: p.kind || (p.ref.startsWith('note-folder:') ? 'note-folder' : p.ref.startsWith('note:') ? 'linked-note' : p.ref.startsWith('ms-') ? 'chapter' : 'item'),
        label: p.label !== undefined ? p.label : (isFiled(p.ref) ? p.ref.slice(p.ref.indexOf(':') + 1) : ''),
        added: p.added || new Date(p.stamp).toISOString().slice(0, 10),
        ...(p.numbered !== undefined ? { numbered: p.numbered } : prev?.numbered !== undefined ? { numbered: prev.numbered } : {}),
        ...(p.shared || prev?.shared ? { shared: p.shared || prev.shared } : {}),
      };
      if (idx >= 0) allow[idx] = entry;
      else allow.push(entry);
      ({ items, allow } = withoutHiddenRules({ items, allow }));
    } else if (p.op === 'revoke') {
      allow = allow.filter((x) => !sameAllow(x, p));
    } else if (p.op === 'rename') {
      const { from, to, isFolder, stays = false, keepOld = false } = p;
      const fromSame = within(from, isFolder, sameName);
      const fromOpen = within(from, isFolder, openedName);
      const toSame = within(to, isFolder, sameName);
      const hasReal = items.some((x) => fromSame(x.ref) && (!x.fromRename || (typeof x.fromRename === 'string' ? !toSame(x.fromRename) : true)));
      const hasAllow = allow.some((x) => fromOpen(x.ref));
      if (!hasReal && !hasAllow) continue;

      const renameRef = (ref, nameFn) => {
        if (nameFn(ref) === nameFn(`${isFolder ? 'note-folder' : 'note'}:${from}`)) return `${isFolder ? 'note-folder' : 'note'}:${to}`;
        if (isFolder && from) {
          const k = ['note-folder:', 'note:'].find((pre) => nameFn(ref).startsWith(nameFn(`${pre}${from}/`)));
          if (k) return `${k}${to}/${restOf(ref, from)}`;
        }
        return ref;
      };
      const atTo = isFolder && sameName(from) !== sameName(to) ? toSame : () => false;
      const baseItems = items.filter((x) => !(x.fromRename && atTo(x.ref)));
      const movedFrom = new Map();
      const rawItems = baseItems.map((x) => {
        const nr = renameRef(x.ref, sameName);
        if (nr !== x.ref) {
          movedFrom.set(sameName(x.ref), { old: x, toRef: nr });
          const { fromRename: _d, ...rest } = x;
          return { ...rest, ref: nr, label: nr.slice(nr.indexOf(':') + 1) };
        }
        if (typeof x.fromRename === 'string') {
          const nt = renameRef(x.fromRename, sameName);
          if (nt !== x.fromRename) return { ...x, fromRename: nt };
        }
        return x;
      });
      const dedupe = (list) => {
        const m = new Map();
        for (const x of list) {
          const k = isFiled(x.ref) ? sameName(x.ref) : x.ref;
          const prev = m.get(k);
          if (!prev || (prev.fromRename && !x.fromRename)) m.set(k, x);
        }
        return [...m.values()];
      };
      items = dedupe(rawItems);
      if ((stays || (keepOld && isFolder && sameName(from) !== sameName(to))) && movedFrom.size) {
        const has = new Set(items.map((y) => (isFiled(y.ref) ? sameName(y.ref) : y.ref)));
        for (const { old, toRef } of movedFrom.values()) {
          if (!has.has(sameName(old.ref))) items.push(stays ? old : { ...old, fromRename: toRef });
        }
        items = dedupe(items);
      }
      const movedAllows = new Set();
      const itemKeys = new Set(items.map((x) => (isFiled(x.ref) ? sameName(x.ref) : x.ref)));
      const nextAllow = [];
      const seenA = new Set();
      for (const x of allow) {
        const nr = renameRef(x.ref, openedName);
        if (nr !== x.ref) movedAllows.add(sameName(nr));
        const cand = nr === x.ref ? x : { ...x, ref: nr, label: nr.slice(nr.indexOf(':') + 1) };
        const k = isFiled(cand.ref) ? sameName(cand.ref) : cand.ref;
        if (itemKeys.has(k)) continue;
        const ak = isFiled(cand.ref) ? openedName(cand.ref) : cand.ref;
        if (seenA.has(ak)) continue;
        seenA.add(ak);
        nextAllow.push(cand);
      }
      allow = nextAllow;
      if (sameName(parentOf(from)) !== sameName(parentOf(to)) && !evaluateAccess({ items, allow }, parentOf(to), { isFolder: true }).allowed) {
        allow = allow.filter((x) => !movedAllows.has(sameName(x.ref)));
      }
      ({ items, allow } = withoutHiddenRules({ items, allow }));
    }
  }

  const byRef = (a, b) => (a.ref < b.ref ? -1 : a.ref > b.ref ? 1 : 0);
  return { items: items.sort(byRef), allow: allow.sort(byRef) };
}

// Track direct closures forward through renames to verify Property (3):
// "nothing anybody closed last is open anywhere".
function directlyClosedAfterReplay(rawPresses) {
  const ordered = compactPresses(rawPresses);
  const directClosed = new Set(); // ruleKey of directly closed filed paths
  const isFiled = (ref) => ref.startsWith('note:') || ref.startsWith('note-folder:');

  for (const p of ordered) {
    if (p.op === 'close' && isFiled(p.ref)) {
      directClosed.add(ruleKeyOf(p.ref));
    } else if ((p.op === 'open' || p.op === 'allow') && isFiled(p.ref)) {
      directClosed.delete(ruleKeyOf(p.ref));
    } else if (p.op === 'rename') {
      const fromOwn = ruleKeyOf(`${p.isFolder ? 'note-folder' : 'note'}:${p.from}`);
      const toOwn = ruleKeyOf(`${p.isFolder ? 'note-folder' : 'note'}:${p.to}`);
      const fromDirPrefix = p.isFolder ? `${sameName(p.from)}/` : null;
      const toDirPrefix = p.isFolder ? `${sameName(p.to)}/` : null;
      const next = new Set();
      for (const k of directClosed) {
        if (k === fromOwn) {
          next.add(toOwn);
          if (p.stays) next.add(k);
        } else if (fromDirPrefix && (k.startsWith(`note:${fromDirPrefix}`) || k.startsWith(`note-folder:${fromDirPrefix}`))) {
          const colon = k.indexOf(':');
          const prefix = k.slice(0, colon + 1);
          const rel = k.slice(colon + 1);
          const suffix = rel.slice(fromDirPrefix.length);
          next.add(`${prefix}${toDirPrefix}${suffix}`);
          if (p.stays) next.add(k);
        } else {
          next.add(k);
        }
      }
      directClosed.clear();
      for (const k of next) directClosed.add(k);
    }
  }
  return directClosed;
}

// ---- Simulated computer node (models disk mainFile, conflict copies, local journal, restarts) ----
function makeNode(id, clockOffsetMs) {
  return {
    id,
    clockOffsetMs,
    journal: [], // persisted in app-data outside library
    mainText: JSON.stringify(buildRulesDocFromPresses([])),
    copies: [], // array of JSON strings (some may be truncated/corrupt)
    highWater: 0,
  };
}

function parseDocPresses(text) {
  if (typeof text !== 'string') return { ok: false, presses: null };
  try {
    const p = JSON.parse(text);
    if (!p || typeof p !== 'object' || Array.isArray(p)) return { ok: false, presses: null };
    if (Array.isArray(p.presses) && !p.staged) return { ok: true, presses: p.presses };
    return { ok: true, presses: pressesFromDoc(p) };
  } catch {
    return { ok: false, presses: null };
  }
}

function readNodeState(node) {
  const mainRes = parseDocPresses(node.mainText);
  let hasUnreadableCopy = false;
  const sets = [node.journal];
  if (mainRes.ok) sets.push(mainRes.presses);
  for (const text of node.copies) {
    const r = parseDocPresses(text);
    if (r.ok) sets.push(r.presses);
    else hasUnreadableCopy = true;
  }
  const presses = unionPresses(...sets);
  const rules = replayPresses(presses, { includeOpen: mainRes.ok });
  return { mainReadable: mainRes.ok, hasUnreadableCopy, presses, rules };
}

function settleNode(node) {
  const st = readNodeState(node);
  if (!st.mainReadable || st.hasUnreadableCopy) return false;
  const doc = buildRulesDocFromPresses(st.presses);
  node.mainText = JSON.stringify(doc);
  node.copies = [];
  node.highWater = Math.max(node.highWater, maxPressStamp(st.presses));
  return true;
}

function pressOnNode(node, rawAction, baseTimeMs, rng) {
  const st = readNodeState(node);
  const now = baseTimeMs + node.clockOffsetMs;
  const stamp = nextPressStamp(st.presses, now, node.highWater);
  node.highWater = stamp;

  const added = [];
  if (rawAction.op === 'ui-close-folder') {
    // Same 2-step sequence as `ui/js/places/agents-see.js` lines 112-117:
    // close folder + revoke each currently allowed child inside it.
    const fRef = `note-folder:${rawAction.folder}`;
    const p1 = normalizePress({ op: 'close', ref: fRef, computer: node.id, stamp });
    added.push(p1);
    const prefix = `${sameName(rawAction.folder)}/`;
    let s = stamp;
    for (const a of st.rules.allow) {
      const aPath = a.ref.startsWith('note:') ? a.ref.slice(5) : a.ref.startsWith('note-folder:') ? a.ref.slice(12) : '';
      if (aPath && sameName(aPath).startsWith(prefix)) {
        s += 1;
        node.highWater = s;
        added.push(normalizePress({ op: 'revoke', ref: a.ref, computer: node.id, stamp: s }));
      }
    }
  } else {
    const p = normalizePress({ ...rawAction, computer: node.id, stamp });
    if (p) added.push(p);
  }

  node.journal = unionPresses(node.journal, added);
  const all = unionPresses(st.presses, added);
  if (st.mainReadable) {
    // Optional intermediate staged file (models `rulesAtBothNames` before `rulesAlong`)
    let stagedSnapshot = null;
    if (rawAction.op === 'rename' && rng() < 0.35) {
      const stagedDoc = buildRulesDocFromPresses(st.presses, {
        staged: {
          items: [rawAction.isFolder ? `note-folder:${rawAction.to}` : `note:${rawAction.to}`],
          dropAllow: [],
        },
      });
      // Inject staged item into items just like `rulesAtBothNames` does for crash safety
      stagedDoc.items = [
        ...stagedDoc.items,
        {
          ref: rawAction.isFolder ? `note-folder:${rawAction.to}` : `note:${rawAction.to}`,
          kind: rawAction.isFolder ? 'note-folder' : 'linked-note',
          label: rawAction.to,
          added: '2026-12-31',
        },
      ];
      stagedSnapshot = JSON.stringify(stagedDoc);
    }
    const doc = buildRulesDocFromPresses(all);
    node.mainText = JSON.stringify(doc);
    if (!st.hasUnreadableCopy) node.copies = [];
    return { added, stagedSnapshot };
  }
  return { added, stagedSnapshot: null };
}

function restartNode(node) {
  // Reload from serialized disk state + serialized app-data journal (drop any in-memory highWater)
  node.journal = JSON.parse(JSON.stringify(node.journal));
  node.highWater = maxPressStamp(node.journal);
}

// Random pairwise binary merge tree with compaction at every intermediate node
function randomPairwiseMerge(rng, sets) {
  let pool = sets.map((s) => compactPresses(s));
  while (pool.length > 1) {
    const i = Math.floor(rng() * pool.length);
    const [a] = pool.splice(i, 1);
    const j = Math.floor(rng() * pool.length);
    const [b] = pool.splice(j, 1);
    pool.push(unionPresses(a, b));
  }
  return pool[0] || [];
}

function accessFingerprint(rules) {
  const out = {};
  for (const f of FOLDERS) out[`D:${f}`] = evaluateAccess(rules, f, { isFolder: true }).allowed;
  for (const n of NOTES) out[`F:${n}`] = evaluateAccess(rules, n, { isFolder: false }).allowed;
  return out;
}

// ---- 1. Deterministic checks (nested folders, renames, staged copies, chapters, legacy/hand-edit) ----
check('removing an inner override on B never erases a direct setting on A (any order)', () => {
  const pA1 = normalizePress({ op: 'close', ref: 'note-folder:Notebooks/Garnet', computer: 'A', stamp: 100 });
  const pA2 = normalizePress({ op: 'allow', ref: 'note:Notebooks/Garnet/Diary.md', computer: 'A', stamp: 101 });
  const pA3 = normalizePress({ op: 'close', ref: 'note:Notebooks/Garnet/Diary.md', computer: 'A', stamp: 150 });
  const pB1 = normalizePress({ op: 'close', ref: 'note-folder:Notebooks', computer: 'B', stamp: 200 });
  const pB2 = normalizePress({ op: 'revoke', ref: 'note:Notebooks/Garnet/Diary.md', computer: 'B', stamp: 201 });
  const pB3 = normalizePress({ op: 'allow', ref: 'note-folder:Notebooks/Garnet', computer: 'B', stamp: 202 });

  const merged = unionPresses([pA1, pA2, pA3], [pA1, pA2, pB1, pB2, pB3]);
  const res = replayPresses(merged);
  assert.equal(evaluateAccess(res, 'Notebooks/Garnet/Diary.md').allowed, false, 'Diary.md stays closed');
  assert.equal(evaluateAccess(res, 'Notebooks/Garnet/Beryl/a.md').allowed, true, 'Garnet reopened for other notes');
  assert.equal(evaluateAccess(res, 'Notebooks/X.md').allowed, false, 'Notebooks/X.md closed');
});

check('reverse-direction folder rename with two inner overrides keeps a direct setting', () => {
  const base = [
    normalizePress({ op: 'close', ref: 'note-folder:Garnet', computer: 'A', stamp: 100 }),
    normalizePress({ op: 'allow', ref: 'note:Garnet/Diary.md', computer: 'A', stamp: 101 }),
    normalizePress({ op: 'allow', ref: 'note:Garnet/Beryl/a.md', computer: 'A', stamp: 102 }),
  ];
  const bClose = normalizePress({ op: 'close', ref: 'note:Garnet/Diary.md', computer: 'B', stamp: 200 });
  const aRename = normalizePress({ op: 'rename', from: 'Garnet', to: 'Agate', isFolder: true, keepOld: true, computer: 'A', stamp: 250 });
  const bLearnRename = normalizePress({ op: 'rename', from: 'Garnet', to: 'Agate', isFolder: true, keepOld: true, computer: 'B', stamp: 300 });

  for (const order of [
    unionPresses([...base, bClose], [...base, aRename], [bLearnRename]),
    unionPresses([...base, aRename], [...base, bClose]),
  ]) {
    const res = replayPresses(order);
    assert.equal(evaluateAccess(res, 'Agate/Diary.md').allowed, false, 'Agate/Diary.md stays closed');
    assert.equal(evaluateAccess(res, 'Agate/Beryl/a.md').allowed, true, 'Agate/Beryl/a.md stays open');
    assert.equal(evaluateAccess(res, 'Agate', { isFolder: true }).allowed, false, 'Agate stays closed');
  }
});

check('intermediate staged rename file as conflict copy preserves a retained inner override', () => {
  const base = [
    normalizePress({ op: 'close', ref: 'note-folder:Garnet', computer: 'A', stamp: 100 }),
    normalizePress({ op: 'allow', ref: 'note:Garnet/Diary.md', computer: 'A', stamp: 101 }),
  ];
  const stagedDoc = buildRulesDocFromPresses(base, { staged: { items: ['note-folder:Agate'], dropAllow: [] } });
  stagedDoc.items.push({ ref: 'note-folder:Agate', kind: 'note-folder', label: 'Agate', added: '2026-12-31' });
  const finalPresses = unionPresses(base, [
    normalizePress({ op: 'rename', from: 'Garnet', to: 'Agate', isFolder: true, keepOld: true, computer: 'A', stamp: 200 }),
  ]);
  const finalDoc = buildRulesDocFromPresses(finalPresses);

  const merged = unionPresses(pressesFromDoc(finalDoc), pressesFromDoc(stagedDoc));
  const res = replayPresses(merged);
  assert.equal(evaluateAccess(res, 'Agate/Diary.md').allowed, true, 'deliberate exception preserved');
  assert.equal(evaluateAccess(res, 'Agate', { isFolder: true }).allowed, false, 'Agate stays closed');
});

check('intermediate open-then-set snapshots merged with a concurrent inner override are order-independent', () => {
  const s0 = [normalizePress({ op: 'close', ref: 'note-folder:Garnet', computer: 'A', stamp: 100 })];
  const sA1 = [...s0, normalizePress({ op: 'open', ref: 'note-folder:Garnet', computer: 'A', stamp: 150 })];
  const sA2 = [...sA1, normalizePress({ op: 'close', ref: 'note-folder:Garnet', computer: 'A', stamp: 200 })];
  const sB = [...s0, normalizePress({ op: 'allow', ref: 'note:Garnet/Diary.md', computer: 'B', stamp: 250 })];

  const r1 = replayPresses(unionPresses(unionPresses(sA1, sB), sA2));
  const r2 = replayPresses(unionPresses(unionPresses(sA2, sB), sA1));
  const r3 = replayPresses(unionPresses(sA1, sA2, sB));
  assert.deepEqual(r1, r2);
  assert.deepEqual(r2, r3);
  assert.equal(evaluateAccess(r1, 'Garnet/Diary.md').allowed, true, 'later allow survives');
});

check('opening a folder then setting it again clears inner overrides across computers', () => {
  const sA = [
    normalizePress({ op: 'close', ref: 'note-folder:Garnet', computer: 'A', stamp: 100 }),
    normalizePress({ op: 'allow', ref: 'note-folder:Garnet/Beryl', computer: 'A', stamp: 101 }),
    normalizePress({ op: 'allow', ref: 'note:Garnet/Diary.md', computer: 'A', stamp: 102 }),
  ];
  const sB = [
    ...sA,
    normalizePress({ op: 'open', ref: 'note-folder:Garnet', computer: 'B', stamp: 200 }),
    normalizePress({ op: 'close', ref: 'note-folder:Garnet', computer: 'B', stamp: 201 }),
  ];
  const res = replayPresses(unionPresses(sA, sB));
  assert.equal(evaluateAccess(res, 'Garnet/Beryl', { isFolder: true }).allowed, false);
  assert.equal(evaluateAccess(res, 'Garnet/Diary.md').allowed, false);
});

check('chapter numbering identity separates chapters sharing a bare ref under different numberings', () => {
  const sA = [normalizePress({ op: 'close', ref: 'ms-tide/02', numbered: { first: '02' }, computer: 'A', stamp: 100 })];
  const sC = [
    normalizePress({ op: 'close', ref: 'ms-tide/02', numbered: { beta: '02' }, computer: 'C', stamp: 150 }),
    normalizePress({ op: 'open', ref: 'ms-tide/02', numbered: { beta: '02' }, computer: 'C', stamp: 151 }),
  ];
  const sB = [normalizePress({ op: 'close', ref: 'ms-tide/02', numbered: { first: '02' }, computer: 'B', stamp: 200 })];
  const res = replayPresses(unionPresses(sA, sB, sC));
  assert.equal(res.items.length, 1);
  assert.deepEqual(res.items[0].numbered, { first: '02' });
});

check('legacy and hand-edited exclusions.json ingest cleanly at file time', () => {
  const legacy = {
    version: 1,
    updated: '2026-12-30T10:00:00.000Z',
    items: [{ ref: 'note-folder:Garnet', kind: 'note-folder', label: 'Garnet', added: '2026-12-30' }],
    allow: [{ ref: 'note:Garnet/Diary.md', kind: 'linked-note', label: 'Garnet/Diary.md', added: '2026-12-30' }],
  };
  const lp = pressesFromDoc(legacy);
  const lr = replayPresses(lp);
  assert.equal(evaluateAccess(lr, 'Garnet', { isFolder: true }).allowed, false);
  assert.equal(evaluateAccess(lr, 'Garnet/Diary.md').allowed, true, 'legacy snapshot preserves parent+child exception');

  // Hand-edited doc that keeps old `presses` while manually adding a new closed item:
  const doc = buildRulesDocFromPresses([
    normalizePress({ op: 'close', ref: 'note-folder:Garnet', computer: 'A', stamp: 1000 }),
    normalizePress({ op: 'open', ref: 'note-folder:Garnet', computer: 'A', stamp: 2000 }),
  ]);
  const handEdited = {
    ...doc,
    updated: '2026-12-30T12:00:00.000Z',
    items: [{ ref: 'note-folder:Garnet', kind: 'note-folder', label: 'Garnet', added: '2026-12-30' }],
  };
  const hp = pressesFromDoc(handEdited);
  const hr = replayPresses(hp);
  assert.equal(evaluateAccess(hr, 'Garnet', { isFolder: true }).allowed, false, 'hand edit beats prior presses');
});

// ---- 2. 20,000 random histories on 2 and 3 computers ----
check('20,000 random 2- and 3-computer histories satisfy order independence, one-computer equivalence, and last-close safety', () => {
  const TOTAL_HISTORIES = 20_000;
  const rng = makeRng(20261231);
  const BASE_EPOCH = Date.UTC(2026, 11, 30, 12, 0, 0);

  let totalPresses = 0;
  let totalRenames = 0;
  let totalCutOffs = 0;
  let totalCopies = 0;
  let totalRestarts = 0;

  for (let h = 0; h < TOTAL_HISTORIES; h += 1) {
    const numComputers = h < 10_000 ? 2 : 3;
    const nodes = [];
    for (let i = 0; i < numComputers; i += 1) {
      // Include exact-tie clocks (0 offset) and skewed clocks up to +-5 minutes.
      const offset = rng() < 0.25 ? 0 : randInt(rng, -300_000, 300_000);
      nodes.push(makeNode(`comp-${i}`, offset));
    }

    const snapshots = []; // historical snapshots for stale/delayed delivery
    const allGeneratedPresses = [];
    // Track per-node direct closures that haven't been superseded by any open/allow/rename seen by that node.
    const nodeOwnUnsupersededClosed = nodes.map(() => new Set());

    const steps = randInt(rng, 10, 22);
    let wallMs = BASE_EPOCH;

    for (let step = 0; step < steps; step += 1) {
      // Occasionally advance clock by 0 ms (exact tie!) or small/large jumps (up to 31 days)
      const jumpRoll = rng();
      if (jumpRoll < 0.15) wallMs += 0;
      else if (jumpRoll < 0.92) wallMs += randInt(rng, 1, 5000);
      else wallMs += 31 * 24 * 60 * 60 * 1000;

      const ev = rng();
      if (ev < 0.56) {
        // User press on a random computer
        const idx = randInt(rng, 0, numComputers - 1);
        const node = nodes[idx];
        const kindRoll = rng();
        let action;
        if (kindRoll < 0.14) {
          const rp = pick(rng, RENAME_PAIRS);
          action = {
            op: 'rename',
            from: rp.from,
            to: rp.to,
            isFolder: rp.isFolder,
            keepOld: rng() < 0.65,
            stays: rng() < 0.1,
          };
          totalRenames += 1;
        } else if (kindRoll < 0.24) {
          action = { op: 'ui-close-folder', folder: pick(rng, FOLDERS) };
        } else if (kindRoll < 0.34) {
          const ch = pick(rng, CHAPTER_TARGETS);
          const op = pick(rng, ['close', 'open', 'allow', 'revoke']);
          action = { op, ref: ch.ref, numbered: ch.numbered };
        } else if (kindRoll < 0.40) {
          action = { op: pick(rng, ['close', 'open']), ref: pick(rng, LEAF_REFS) };
        } else if (kindRoll < 0.45) {
          action = { op: pick(rng, ['close', 'open']), ref: 'all:linked-notes' };
        } else {
          const isFolder = rng() < 0.5;
          const ref = isFolder ? `note-folder:${pick(rng, FOLDERS)}` : `note:${pick(rng, NOTES)}`;
          const op = pick(rng, ['close', 'open', 'allow', 'revoke']);
          action = { op, ref };
        }

        const { added, stagedSnapshot } = pressOnNode(node, action, wallMs, rng);
        for (const p of added) {
          allGeneratedPresses.push(p);
          totalPresses += 1;
          if (p.op === 'close' && (p.ref.startsWith('note:') || p.ref.startsWith('note-folder:'))) {
            nodeOwnUnsupersededClosed[idx].add(ruleKeyOf(p.ref));
          } else if (p.op === 'open' || p.op === 'allow') {
            nodeOwnUnsupersededClosed[idx].delete(ruleKeyOf(p.ref));
          } else if (p.op === 'rename') {
            // Clear tracked raw keys on rename (re-checked at convergence via rename-aware tracker)
            nodeOwnUnsupersededClosed[idx].clear();
          }
        }
        if (node.mainText) snapshots.push(node.mainText);
        if (stagedSnapshot) snapshots.push(stagedSnapshot);
      } else if (ev < 0.78) {
        // Delivery from src (or stale snapshot) to dst: main replacement or conflict copy
        const dstIdx = randInt(rng, 0, numComputers - 1);
        const srcIdx = (dstIdx + randInt(rng, 1, numComputers - 1)) % numComputers;
        const dst = nodes[dstIdx];
        const useStale = snapshots.length > 0 && rng() < 0.35;
        const payload = useStale ? pick(rng, snapshots) : nodes[srcIdx].mainText;
        if (!payload) continue;

        const deliveryRoll = rng();
        if (deliveryRoll < 0.14) {
          // Cut-off / truncated delivery (half JSON!)
          const cut = payload.slice(0, Math.max(1, Math.floor(payload.length * (0.2 + rng() * 0.5))));
          if (rng() < 0.4) dst.mainText = cut;
          else dst.copies.push(cut);
          totalCutOffs += 1;
        } else if (deliveryRoll < 0.22) {
          // Temporarily missing main file
          dst.mainText = null;
          totalCutOffs += 1;
        } else if (deliveryRoll < 0.62) {
          // Main file replacement
          dst.mainText = payload;
        } else {
          // Conflict copy arrival
          dst.copies.push(payload);
          totalCopies += 1;
        }

        // Check intermediate invariant on dst: any path dst itself closed that was never opened/renamed stays closed!
        const dstSt = readNodeState(dst);
        for (const key of nodeOwnUnsupersededClosed[dstIdx]) {
          // Did any press in dstSt.presses open/allow or rename this path after dst's close?
          const stillClosedBySet = directlyClosedAfterReplay(dstSt.presses).has(key);
          if (stillClosedBySet) {
            const isFolder = key.startsWith('note-folder:');
            const rel = key.slice(key.indexOf(':') + 1);
            assert.equal(
              evaluateAccess(dstSt.rules, rel, { isFolder }).allowed,
              false,
              `history ${h} step ${step}: ${dst.id} lost own closing of ${key}`
            );
          }
        }
      } else if (ev < 0.90) {
        // Settle a random computer
        const node = pick(rng, nodes);
        settleNode(node);
        if (node.mainText) snapshots.push(node.mainText);
      } else {
        // Restart a random computer
        const node = pick(rng, nodes);
        restartNode(node);
        totalRestarts += 1;
      }
    }

    // ---- Full delivery / convergence across all computers ----
    // Clear any temporary cut-off/missing-main state (simulating sync finishing delivery)
    for (const n of nodes) {
      n.copies = n.copies.filter((t) => {
        try { JSON.parse(t); return true; } catch { return false; }
      });
      if (!n.mainText || (() => { try { JSON.parse(n.mainText); return false; } catch { return true; } })()) {
        // Restore from another node's main or from an empty base (journal preserves own presses!)
        const donor = nodes.find((other) => other.mainText && (() => { try { JSON.parse(other.mainText); return true; } catch { return false; } })());
        n.mainText = donor ? donor.mainText : JSON.stringify(buildRulesDocFromPresses([]));
      }
    }
    // Deliver every node's settled file as a conflict copy to every other node, then settle all (2 rounds)
    for (let round = 0; round < 2; round += 1) {
      for (const n of nodes) settleNode(n);
      const texts = nodes.map((n) => n.mainText);
      for (let i = 0; i < nodes.length; i += 1) {
        for (let j = 0; j < nodes.length; j += 1) {
          if (i !== j) nodes[i].copies.push(texts[j]);
        }
      }
      for (const n of nodes) settleNode(n);
    }

    // Reference one-computer replay of all presses generated in this history
    const expected = referenceOneComputerReplay(allGeneratedPresses);
    const expectedAccess = accessFingerprint(expected);

    // Property (1a): Every computer agrees identically AND matches one-computer replay (Property 2)
    for (const n of nodes) {
      const st = readNodeState(n);
      assert.deepEqual(
        st.rules,
        expected,
        `history ${h}: ${n.id} converged rules differ from one-computer replay`
      );
      assert.deepEqual(
        accessFingerprint(st.rules),
        expectedAccess,
        `history ${h}: ${n.id} access differs from one-computer replay`
      );
    }

    // Property (1b): Random pairwise merge trees over all per-computer journals + snapshots + press chunks
    const fragments = [
      ...nodes.map((n) => n.journal),
      ...snapshots.slice(-6).map((t) => {
        try { return pressesFromDoc(JSON.parse(t)); } catch { return []; }
      }),
    ];
    for (let trial = 0; trial < 3; trial += 1) {
      const merged = randomPairwiseMerge(rng, fragments);
      const replayed = replayPresses(merged);
      assert.deepEqual(
        replayed,
        expected,
        `history ${h} merge trial ${trial}: pairwise merge order changed result`
      );
    }

    // Property (3): Nothing anybody closed last (following renames) is open anywhere
    const closedLast = directlyClosedAfterReplay(allGeneratedPresses);
    for (const key of closedLast) {
      const isFolder = key.startsWith('note-folder:');
      const rel = key.slice(key.indexOf(':') + 1);
      for (const n of nodes) {
        const st = readNodeState(n);
        assert.equal(
          evaluateAccess(st.rules, rel, { isFolder }).allowed,
          false,
          `history ${h}: ${key} closed last is open on ${n.id}`
        );
      }
    }
  }

  console.log(
    `  verified ${TOTAL_HISTORIES} histories (${totalPresses} presses, ${totalRenames} renames, ${totalCopies} copies, ${totalCutOffs} cut-offs/missing, ${totalRestarts} restarts)`
  );
});

if (failed > 0) process.exit(1);
console.log('ALL PASSED');
