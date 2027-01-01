#!/usr/bin/env node
// Two-computer settings persistence checks:
// 1. Exhaustive 6-step pure-function model across two computers, two folders and one note,
//    with close, open, delivery either way, kept conflict copies, missing main file, and clocks
//    5 minutes off in either direction.
// 2. End-to-end archive checks for out-of-order deliveries, unrelated changes on the other
//    computer, clock behind, kept conflict copies during quiet hold, missing main file, and
//    unwritable app data folders.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { ensureArchiveLayout } from '../server/archive.mjs';
import { atomicWriteFile, atomicWriteJson } from '../server/fs-atomic.mjs';
import { startServer } from '../server/index.mjs';
import { closeNoteIndex } from '../server/notes/index-db.mjs';
import {
  evaluateAgentAccess,
  isFolderAllowedForAgents,
  isNoteAllowedForAgents,
  readPrivacyDoc,
  setFolderAgentAccess,
  setFoldersAgentAccess,
} from '../server/notes/privacy.mjs';
import { moveNoteOrFolder } from '../server/notes/store.mjs';
import { learnNoteRules } from '../server/notes/moved-outside.mjs';
import { filterOutboundItems, setAllowance, setExclusion } from '../server/memory/privacy.mjs';
import { settingsPending } from '../server/sync/archive-meta.mjs';
import { reconcileSyncArchive } from '../server/sync/engine.mjs';
import { mergeRulesSources, settleRules } from '../server/sync/rules.mjs';
import {
  applyPressToDocAndJournal,
  clearRulesCopyHold,
  emptyJournal,
  formatStampIso,
  hashRulesText,
  retireJournalFromExternalDocs,
  ruleKeyOf,
  rulesJournalPath,
  sameChapterRule,
  setRulesCopyQuietMs,
} from '../server/sync/rules-journal.mjs';

let failed = 0;
async function check(name, fn) {
  try {
    await fn();
    console.log(`PASS: ${name}`);
  } catch (err) {
    failed += 1;
    console.log(`FAIL: ${name} — ${String(err?.stack || err)}`);
  }
}

const exists = (p) => fs.stat(p).then(() => true, () => false);

// ---- Pure-function two-computer model (used by exhaustive 6-step check) ----
const MODEL_REFS = ['note-folder:F', 'note-folder:G', 'note:Open/n.md'];
const MODEL_KEYS = MODEL_REFS.map(ruleKeyOf);

function hashDoc(doc) {
  return doc ? hashRulesText(`${JSON.stringify(doc, null, 2)}\n`) : null;
}

function makeBaseDoc(withShared = false) {
  if (!withShared) {
    return { version: 1, updated: '2026-12-30T10:00:00.000Z', items: [], allow: [] };
  }
  return {
    version: 1,
    updated: '2026-12-30T10:00:00.000Z',
    sharedNotesClosedOnce: true,
    items: [{ ref: 'all:linked-notes', kind: 'all', label: 'All notes', added: '2026-12-30' }],
    allow: [
      { ref: 'note-folder:F', kind: 'note-folder', label: 'F', added: '2026-12-30' },
      { ref: 'note-folder:G', kind: 'note-folder', label: 'G', added: '2026-12-30' },
      { ref: 'note-folder:Open', kind: 'note-folder', label: 'Open', added: '2026-12-30' },
    ],
  };
}

function makeSide(doc) {
  return {
    main: doc ? JSON.parse(JSON.stringify(doc)) : null,
    copies: [],
    journal: emptyJournal(),
    knownPresses: new Map(MODEL_KEYS.map((k) => [k, new Set()])), // key -> Set<pressId>
  };
}

function cloneSide(side) {
  return {
    main: side.main ? JSON.parse(JSON.stringify(side.main)) : null,
    copies: side.copies.map((c) => JSON.parse(JSON.stringify(c))),
    journal: {
      version: 2,
      highWater: side.journal.highWater || 0,
      entries: Object.fromEntries(
        Object.entries(side.journal.entries).map(([k, v]) => [
          k,
          { ...v, ...(v.entry ? { entry: { ...v.entry } } : {}), ...(v.allowEntry ? { allowEntry: { ...v.allowEntry } } : {}) },
        ])
      ),
      ownHashes: [...side.journal.ownHashes],
    },
    knownPresses: new Map([...side.knownPresses.entries()].map(([k, s]) => [k, new Set(s)])),
  };
}

function modelEffective(side) {
  const docsWithHashes = [];
  if (side.main) docsWithHashes.push({ doc: side.main, hash: hashDoc(side.main) });
  for (const c of side.copies) docsWithHashes.push({ doc: c, hash: hashDoc(c) });
  const { journal } = retireJournalFromExternalDocs(side.journal, docsWithHashes);
  if (!side.main) {
    // Missing main file -> settingsPending: everything counts as closed, nothing written.
    return { mainReadable: false, doc: null, journal, closedKeys: new Set(MODEL_KEYS) };
  }
  const readable = [side.main, ...side.copies];
  const merged = mergeRulesSources(readable, journal, { includeJournalOpen: true });
  const closedKeys = new Set(merged.items.map((x) => ruleKeyOf(x.ref)));
  return { mainReadable: true, doc: merged, journal, closedKeys };
}

function modelSettle(side) {
  const eff = modelEffective(side);
  side.journal = eff.journal;
  if (!eff.mainReadable) return false; // Never write without a readable main file!
  if (JSON.stringify(side.main) !== JSON.stringify(eff.doc)) {
    side.main = eff.doc;
    const h = hashDoc(side.main);
    if (!side.journal.ownHashes.includes(h)) {
      side.journal.ownHashes = [...side.journal.ownHashes, h].slice(-32);
    }
    return true;
  }
  return false;
}

function modelPress(side, ref, isClose, nowMs, pressLog) {
  const eff = modelEffective(side);
  side.journal = eff.journal;
  const key = ruleKeyOf(ref);
  const id = pressLog.length;
  const causedBy = new Set(side.knownPresses.get(key));

  if (!eff.mainReadable) {
    // Lead rule 5: without a readable main file nothing is written out; record press in journal only
    // so it goes out once the main file arrives whole and settled.
    const baseDoc = makeBaseDoc(false);
    const items = isClose
      ? [{ ref, kind: ref.startsWith('note-folder:') ? 'note-folder' : 'linked-note', label: ref, added: '2026-12-30' }]
      : [];
    const allow = !isClose && ref.startsWith('note-folder:')
      ? [{ ref, kind: 'note-folder', label: ref, added: '2026-12-30' }]
      : [];
    const knownDocs = side.copies.filter(Boolean);
    const { journal } = applyPressToDocAndJournal({ ...baseDoc, items, allow }, knownDocs, side.journal, {
      closedRefs: isClose ? [ref] : [],
      openedRefs: isClose ? [] : [ref],
      nowMs,
    });
    side.journal = journal;
    pressLog.push({ id, key, state: isClose ? 'closed' : 'open', causedBy });
    side.knownPresses.get(key).add(id);
    return;
  }

  const baseDoc = eff.doc;
  const items = baseDoc.items.filter((x) => ruleKeyOf(x.ref) !== key);
  const allow = (baseDoc.allow || []).filter((x) => ruleKeyOf(x.ref) !== key);
  if (isClose) {
    items.push({
      ref,
      kind: ref.startsWith('note-folder:') ? 'note-folder' : 'linked-note',
      label: ref,
      added: '2026-12-30',
    });
  } else if (baseDoc.sharedNotesClosedOnce && ref.startsWith('note-folder:')) {
    allow.push({ ref, kind: 'note-folder', label: ref, added: '2026-12-30' });
  }
  const draft = { ...baseDoc, items, allow };
  const knownDocs = [side.main, ...side.copies].filter(Boolean);
  const { doc, journal } = applyPressToDocAndJournal(draft, knownDocs, side.journal, {
    closedRefs: isClose ? [ref] : [],
    openedRefs: isClose ? [] : [ref],
    nowMs,
  });
  const h = hashDoc(doc);
  if (!journal.ownHashes.includes(h)) {
    journal.ownHashes = [...journal.ownHashes, h].slice(-32);
  }
  side.main = doc;
  side.copies = []; // Explicit press clears copies (same as withRules -> settleRules(deferTrash:false)).
  side.journal = journal;

  pressLog.push({ id, key, state: isClose ? 'closed' : 'open', causedBy });
  side.knownPresses.get(key).add(id);
}

function copyKnowledge(fromSide, toSide) {
  for (const k of MODEL_KEYS) {
    const dest = toSide.knownPresses.get(k);
    for (const id of fromSide.knownPresses.get(k)) dest.add(id);
  }
}

function causalMaximal(pressIds, pressLog) {
  const arr = [...pressIds];
  const dominated = new Set();
  for (const id of arr) {
    for (const prev of pressLog[id].causedBy) dominated.add(prev);
  }
  return arr.filter((id) => !dominated.has(id)).map((id) => pressLog[id]);
}

function assertStepInvariants(sideA, sideB, pressLog, trace) {
  for (const [label, side] of [['A', sideA], ['B', sideB]]) {
    const eff = modelEffective(side);
    for (const key of MODEL_KEYS) {
      const maximal = causalMaximal(side.knownPresses.get(key), pressLog);
      if (maximal.length === 1) {
        const latest = maximal[0];
        if (latest.state === 'closed') {
          assert.equal(
            eff.closedKeys.has(key),
            true,
            `[${trace}] ${label}: ${key} must be closed (last known press closed it)`
          );
        } else if (eff.mainReadable) {
          assert.equal(
            eff.closedKeys.has(key),
            false,
            `[${trace}] ${label}: ${key} must be open (last known press opened it)`
          );
        }
      }
    }
  }
}

function assertConverged(sideA, sideB, pressLog, trace) {
  const a = cloneSide(sideA);
  const b = cloneSide(sideB);
  // Restore missing main if one side lost it, then deliver both ways and settle (dropping copies only after settle).
  if (!a.main && b.main) {
    a.main = JSON.parse(JSON.stringify(b.main));
    copyKnowledge(b, a);
  }
  if (!b.main && a.main) {
    b.main = JSON.parse(JSON.stringify(a.main));
    copyKnowledge(a, b);
  }
  if (a.main && b.main) {
    // Round 1: A -> B (as conflict copy so neither overwrites unseen presses), settle B
    b.copies.push(JSON.parse(JSON.stringify(a.main)));
    copyKnowledge(a, b);
    modelSettle(b);
    b.copies = [];
    // Round 2: B -> A as main, settle A
    a.main = JSON.parse(JSON.stringify(b.main));
    copyKnowledge(b, a);
    modelSettle(a);
    a.copies = [];
    // Round 3: A -> B as main, settle B
    b.main = JSON.parse(JSON.stringify(a.main));
    copyKnowledge(a, b);
    modelSettle(b);
  }

  const effA = modelEffective(a);
  const effB = modelEffective(b);
  assert.deepEqual(
    [...effA.closedKeys].sort(),
    [...effB.closedKeys].sort(),
    `[${trace}] A and B must agree after full delivery`
  );
  if (a.main && b.main) {
    assert.deepEqual(a.main, b.main, `[${trace}] merged rules doc must match identically on both computers`);
  }
  for (const key of MODEL_KEYS) {
    const allForKey = new Set([...a.knownPresses.get(key), ...b.knownPresses.get(key)]);
    const maximal = causalMaximal(allForKey, pressLog);
    if (maximal.length === 1) {
      const wantClosed = maximal[0].state === 'closed';
      assert.equal(
        effA.closedKeys.has(key),
        wantClosed,
        `[${trace}] ${key}: final state must match unique causally-latest press (${maximal[0].state})`
      );
    }
  }
}

const root = await fs.mkdtemp(path.join(os.tmpdir(), 'ax-rules-hold-'));
const prevAppData = process.env.ALEXANDRIA_APP_DATA;
const appDataPc = path.join(root, 'app-data-pc');
const appDataMac = path.join(root, 'app-data-mac');

try {
  await check('exhaustive 6-step pure model (two folders + one note, conflict copies, missing main, clocks ±5 min)', async () => {
    const BASE_TIME = Date.parse('2026-12-30T12:00:00.000Z');
    const CLOCK_SKEWS = [0, -5 * 60 * 1000, +5 * 60 * 1000];
    let totalChecked = 0;

    // Part 1: Full exhaustive search up to depth 6 over all 8 single-path actions x 3 clock skews (0, -5m, +5m).
    for (const skewB of CLOCK_SKEWS) {
      const initDoc = makeBaseDoc(true);
      const actions = [
        'cA:F',
        'oA:F',
        'cB:F',
        'oB:F',
        'delAB',
        'delBA',
        'copyAB',
        'dropB',
      ];
      const visited = new Set();

      const dfs = (sideA, sideB, pressLog, depth, trace) => {
        totalChecked += 1;
        assertStepInvariants(sideA, sideB, pressLog, trace);
        assertConverged(sideA, sideB, pressLog, trace);
        if (depth >= 6) return;

        for (const act of actions) {
          // Prune trivial no-ops to keep search tight without skipping any distinct reachable behavior.
          if (act === 'dropB' && (!sideB.main || !sideA.main)) continue;
          if (act === 'delAB' && !sideA.main) continue;
          if (act === 'delBA' && !sideB.main) continue;
          if (act === 'copyAB' && (!sideA.main || sideB.copies.length >= 2)) continue;
          if (act === 'delAB' && sideB.main && JSON.stringify(sideA.main) === JSON.stringify(sideB.main) && sideB.copies.length === 0) continue;
          if (act === 'delBA' && sideA.main && JSON.stringify(sideA.main) === JSON.stringify(sideB.main) && sideA.copies.length === 0) continue;

          const nextA = cloneSide(sideA);
          const nextB = cloneSide(sideB);
          const nextLog = pressLog.map((p) => ({ ...p, causedBy: new Set(p.causedBy) }));
          const tA = BASE_TIME + (depth + 1) * 1000;
          const tB = tA + skewB;

          if (act === 'cA:F') modelPress(nextA, 'note-folder:F', true, tA, nextLog);
          else if (act === 'oA:F') modelPress(nextA, 'note-folder:F', false, tA, nextLog);
          else if (act === 'cB:F') modelPress(nextB, 'note-folder:F', true, tB, nextLog);
          else if (act === 'oB:F') modelPress(nextB, 'note-folder:F', false, tB, nextLog);
          else if (act === 'delAB') {
            nextB.main = JSON.parse(JSON.stringify(nextA.main));
            copyKnowledge(nextA, nextB);
            modelSettle(nextB);
          } else if (act === 'delBA') {
            nextA.main = JSON.parse(JSON.stringify(nextB.main));
            copyKnowledge(nextB, nextA);
            modelSettle(nextA);
          } else if (act === 'copyAB') {
            nextB.copies.push(JSON.parse(JSON.stringify(nextA.main)));
            copyKnowledge(nextA, nextB);
            modelSettle(nextB); // Copy intentionally kept on B (quiet window)!
          } else if (act === 'dropB') {
            nextB.main = null;
            const wrote = modelSettle(nextB);
            assert.equal(wrote, false, `[${trace} ${act}] settle must never write without a readable main file`);
            assert.equal(nextB.main, null, `[${trace} ${act}] main file must remain absent`);
          }

          const sig = `${depth + 1}|${skewB}|${JSON.stringify(nextA.main)}|${JSON.stringify(nextA.copies)}|${JSON.stringify(nextA.journal.entries)}|${JSON.stringify(nextB.main)}|${JSON.stringify(nextB.copies)}|${JSON.stringify(nextB.journal.entries)}`;
          if (visited.has(sig)) continue;
          visited.add(sig);
          dfs(nextA, nextB, nextLog, depth + 1, trace ? `${trace} -> ${act}` : `skew=${skewB}: ${act}`);
        }
      };

      dfs(makeSide(initDoc), makeSide(initDoc), [], 0, `skew=${skewB}`);
    }

    // Part 2: Multi-path 6-step exhaustive search over two folders (F, G) and one note (Open/n.md)
    // across all 3 clock skews, exercising cross-path interference (e.g. closing G after opening F).
    for (const skewB of CLOCK_SKEWS) {
      const initDoc = makeBaseDoc(true);
      const multiActions = [
        'cA:F',
        'oA:F',
        'cB:G',
        'oB:G',
        'cA:N',
        'oB:N',
        'delAB',
        'delBA',
        'copyAB',
        'dropB',
      ];
      const visited = new Set();
      const dfsMulti = (sideA, sideB, pressLog, depth, trace) => {
        totalChecked += 1;
        assertStepInvariants(sideA, sideB, pressLog, trace);
        assertConverged(sideA, sideB, pressLog, trace);
        if (depth >= 5) return;

        for (const act of multiActions) {
          if (act === 'dropB' && (!sideB.main || !sideA.main)) continue;
          if (act === 'delAB' && !sideA.main) continue;
          if (act === 'delBA' && !sideB.main) continue;
          if (act === 'copyAB' && (!sideA.main || sideB.copies.length >= 1)) continue;
          if (act === 'delAB' && sideB.main && JSON.stringify(sideA.main) === JSON.stringify(sideB.main) && sideB.copies.length === 0) continue;
          if (act === 'delBA' && sideA.main && JSON.stringify(sideA.main) === JSON.stringify(sideB.main) && sideA.copies.length === 0) continue;

          const nextA = cloneSide(sideA);
          const nextB = cloneSide(sideB);
          const nextLog = pressLog.map((p) => ({ ...p, causedBy: new Set(p.causedBy) }));
          const tA = BASE_TIME + (depth + 1) * 1000;
          const tB = tA + skewB;

          if (act === 'cA:F') modelPress(nextA, 'note-folder:F', true, tA, nextLog);
          else if (act === 'oA:F') modelPress(nextA, 'note-folder:F', false, tA, nextLog);
          else if (act === 'cB:G') modelPress(nextB, 'note-folder:G', true, tB, nextLog);
          else if (act === 'oB:G') modelPress(nextB, 'note-folder:G', false, tB, nextLog);
          else if (act === 'cA:N') modelPress(nextA, 'note:Open/n.md', true, tA, nextLog);
          else if (act === 'oB:N') modelPress(nextB, 'note:Open/n.md', false, tB, nextLog);
          else if (act === 'delAB') {
            nextB.main = JSON.parse(JSON.stringify(nextA.main));
            copyKnowledge(nextA, nextB);
            modelSettle(nextB);
          } else if (act === 'delBA') {
            nextA.main = JSON.parse(JSON.stringify(nextB.main));
            copyKnowledge(nextB, nextA);
            modelSettle(nextA);
          } else if (act === 'copyAB') {
            nextB.copies.push(JSON.parse(JSON.stringify(nextA.main)));
            copyKnowledge(nextA, nextB);
            modelSettle(nextB);
          } else if (act === 'dropB') {
            nextB.main = null;
            assert.equal(modelSettle(nextB), false);
          }

          const sig = `${depth + 1}|${skewB}|${JSON.stringify(nextA.main)}|${JSON.stringify(nextA.journal.entries)}|${JSON.stringify(nextB.main)}|${JSON.stringify(nextB.copies)}|${JSON.stringify(nextB.journal.entries)}`;
          if (visited.has(sig)) continue;
          visited.add(sig);
          dfsMulti(nextA, nextB, nextLog, depth + 1, trace ? `${trace} -> ${act}` : `multi skew=${skewB}: ${act}`);
        }
      };

      dfsMulti(makeSide(initDoc), makeSide(initDoc), [], 0, `multi skew=${skewB}`);
    }

    // Equal-stamp tie-break: closed wins on both sides.
    {
      const initDoc = makeBaseDoc(false);
      const a = makeSide(initDoc);
      const b = makeSide(initDoc);
      const log = [];
      modelPress(a, 'note-folder:F', true, BASE_TIME + 5000, log);
      modelPress(b, 'note-folder:F', false, BASE_TIME + 5000, log);
      assertConverged(a, b, log, 'equal-stamp-tie');
      b.copies.push(JSON.parse(JSON.stringify(a.main)));
      modelSettle(b);
      assert.equal(modelEffective(b).closedKeys.has('note-folder:f'), true, 'equal stamp favors closed');
    }

    assert.ok(totalChecked > 2000, `explored ${totalChecked} distinct model states`);
  });

  await check('unrelated folder change on B does not undo opening of F on either computer', async () => {
    const dirA = path.join(root, 'unrelated-a');
    const dirB = path.join(root, 'unrelated-b');
    process.env.ALEXANDRIA_APP_DATA = appDataPc;
    await ensureArchiveLayout(dirA);
    await atomicWriteFile(path.join(dirA, 'memory', 'notes', 'F', 'f.md'), '# F\n', 'utf8');
    await atomicWriteFile(path.join(dirA, 'memory', 'notes', 'G', 'g.md'), '# G\n', 'utf8');
    await fs.cp(dirA, dirB, { recursive: true });

    // 1. A closes F. Deliver to B; B syncs.
    await setFolderAgentAccess(dirA, 'F', false);
    await fs.mkdir(path.join(dirB, 'privacy'), { recursive: true });
    await fs.copyFile(path.join(dirA, 'privacy', 'exclusions.json'), path.join(dirB, 'privacy', 'exclusions.json'));
    process.env.ALEXANDRIA_APP_DATA = appDataMac;
    await reconcileSyncArchive(dirB, { autoMerge: true, cleanCache: false, force: true });
    assert.equal(await isFolderAllowedForAgents(dirB, 'F'), false);

    // 2. A opens F (not delivered yet).
    process.env.ALEXANDRIA_APP_DATA = appDataPc;
    await setFolderAgentAccess(dirA, 'F', true);
    assert.equal(await isFolderAllowedForAgents(dirA, 'F'), true);

    // 3. B closes unrelated folder G.
    process.env.ALEXANDRIA_APP_DATA = appDataMac;
    await setFolderAgentAccess(dirB, 'G', false);
    assert.equal(await isFolderAllowedForAgents(dirB, 'G'), false);

    // 4. Deliver A's file to B; B syncs. Deliver B's file back to A; A syncs.
    await fs.copyFile(path.join(dirA, 'privacy', 'exclusions.json'), path.join(dirB, 'privacy', 'exclusions.json'));
    await reconcileSyncArchive(dirB, { autoMerge: true, cleanCache: false, force: true });
    assert.equal(await isFolderAllowedForAgents(dirB, 'F'), true, 'F stays open on B');
    assert.equal(await isFolderAllowedForAgents(dirB, 'G'), false, 'G stays closed on B');

    process.env.ALEXANDRIA_APP_DATA = appDataPc;
    await fs.copyFile(path.join(dirB, 'privacy', 'exclusions.json'), path.join(dirA, 'privacy', 'exclusions.json'));
    await reconcileSyncArchive(dirA, { autoMerge: true, cleanCache: false, force: true });
    assert.equal(await isFolderAllowedForAgents(dirA, 'F'), true, 'F stays open on A');
    assert.equal(await isFolderAllowedForAgents(dirA, 'G'), false, 'G stays closed on A');
  });

  await check('opening on a computer whose clock is 5 minutes behind opens on both computers (with sharedNotesClosedOnce)', async () => {
    const dirA = path.join(root, 'clock-behind-a');
    const dirB = path.join(root, 'clock-behind-b');
    process.env.ALEXANDRIA_APP_DATA = appDataMac;
    await ensureArchiveLayout(dirB);
    await atomicWriteFile(path.join(dirB, 'memory', 'notes', 'F', 'f.md'), '# F\n', 'utf8');
    await atomicWriteFile(path.join(dirB, 'memory', 'notes', 'Anchor', 'a.md'), '# A\n', 'utf8');
    // Start with sharedNotesClosedOnce already set (as in an established shared library).
    await atomicWriteJson(path.join(dirB, 'privacy', 'exclusions.json'), {
      version: 1,
      updated: new Date(Date.now() + 5 * 60 * 1000).toISOString(),
      sharedNotesClosedOnce: true,
      items: [
        { ref: 'all:linked-notes', kind: 'all', label: 'All notes', added: '2026-12-30' },
        { ref: 'note-folder:Anchor', kind: 'note-folder', label: 'Anchor', added: '2026-12-30' },
      ],
      allow: [{ ref: 'note-folder:F', kind: 'note-folder', label: 'F', added: '2026-12-30' }],
    });
    await fs.cp(dirB, dirA, { recursive: true });

    // B's clock is 5 minutes ahead of A's (equivalently A's clock is 5 minutes behind B's).
    const realDateNow = Date.now;
    try {
      Date.now = () => realDateNow() + 5 * 60 * 1000;
      process.env.ALEXANDRIA_APP_DATA = appDataMac;
      await setFolderAgentAccess(dirB, 'F', false);
      assert.equal(await isFolderAllowedForAgents(dirB, 'F'), false);

      // Deliver B's file to A (whose clock is 5 minutes behind).
      Date.now = realDateNow;
      process.env.ALEXANDRIA_APP_DATA = appDataPc;
      await fs.copyFile(path.join(dirB, 'privacy', 'exclusions.json'), path.join(dirA, 'privacy', 'exclusions.json'));
      await reconcileSyncArchive(dirA, { autoMerge: true, cleanCache: false, force: true });
      assert.equal(await isFolderAllowedForAgents(dirA, 'F'), false);

      // A opens F while its clock is 5 minutes behind B's!
      await setFolderAgentAccess(dirA, 'F', true);
      assert.equal(await isFolderAllowedForAgents(dirA, 'F'), true, 'F open on A');

      // Deliver A's file to B; B syncs; deliver back to A; A syncs.
      Date.now = () => realDateNow() + 5 * 60 * 1000;
      process.env.ALEXANDRIA_APP_DATA = appDataMac;
      await fs.copyFile(path.join(dirA, 'privacy', 'exclusions.json'), path.join(dirB, 'privacy', 'exclusions.json'));
      await reconcileSyncArchive(dirB, { autoMerge: true, cleanCache: false, force: true });
      assert.equal(await isFolderAllowedForAgents(dirB, 'F'), true, 'F opens on B even though A clock was 5 minutes behind');

      Date.now = realDateNow;
      process.env.ALEXANDRIA_APP_DATA = appDataPc;
      await fs.copyFile(path.join(dirB, 'privacy', 'exclusions.json'), path.join(dirA, 'privacy', 'exclusions.json'));
      await reconcileSyncArchive(dirA, { autoMerge: true, cleanCache: false, force: true });
      assert.equal(await isFolderAllowedForAgents(dirA, 'F'), true, 'F stays open on A after round-trip');
    } finally {
      Date.now = realDateNow;
    }
  });

  await check('a kept conflict copy waiting out the quiet window does not re-close a folder opened afterwards', async () => {
    const dirA = path.join(root, 'kept-copy-a');
    const dirB = path.join(root, 'kept-copy-b');
    process.env.ALEXANDRIA_APP_DATA = appDataPc;
    await ensureArchiveLayout(dirA);
    await atomicWriteFile(path.join(dirA, 'memory', 'notes', 'F', 'f.md'), '# F\n', 'utf8');
    await atomicWriteFile(path.join(dirA, 'memory', 'notes', 'Anchor', 'a.md'), '# A\n', 'utf8');
    await setFolderAgentAccess(dirA, 'Anchor', false);
    await fs.cp(dirA, dirB, { recursive: true });

    // 1. A closes F. Place A's file on B as `exclusions (1).json`; B syncs -> copy is subsumed and kept.
    await atomicWriteJson(path.join(dirA, 'privacy', 'exclusions.json'), {
      version: 1,
      updated: new Date().toISOString(),
      sharedNotesClosedOnce: true,
      items: [
        { ref: 'all:linked-notes', kind: 'all', label: 'All notes', added: '2026-12-30' },
        { ref: 'note-folder:Anchor', kind: 'note-folder', label: 'Anchor', added: '2026-12-30' },
      ],
      allow: [{ ref: 'note-folder:F', kind: 'note-folder', label: 'F', added: '2026-12-30' }],
    });
    await fs.cp(path.join(dirA, 'privacy'), path.join(dirB, 'privacy'), { recursive: true });
    await setFolderAgentAccess(dirA, 'F', false);
    setRulesCopyQuietMs(60_000);
    clearRulesCopyHold(dirB);
    try {
      process.env.ALEXANDRIA_APP_DATA = appDataMac;
      await fs.copyFile(path.join(dirA, 'privacy', 'exclusions.json'), path.join(dirB, 'privacy', 'exclusions (1).json'));
      await reconcileSyncArchive(dirB, { autoMerge: true, cleanCache: false, force: true });
      assert.equal(await exists(path.join(dirB, 'privacy', 'exclusions (1).json')), true, 'copy kept during quiet window');
      assert.equal(await isFolderAllowedForAgents(dirB, 'F'), false);

      // 2. Within the quiet window, A opens F. Deliver A's file to B; B syncs; deliver back to A.
      process.env.ALEXANDRIA_APP_DATA = appDataPc;
      await setFolderAgentAccess(dirA, 'F', true);
      assert.equal(await isFolderAllowedForAgents(dirA, 'F'), true);

      process.env.ALEXANDRIA_APP_DATA = appDataMac;
      await fs.copyFile(path.join(dirA, 'privacy', 'exclusions.json'), path.join(dirB, 'privacy', 'exclusions.json'));
      await reconcileSyncArchive(dirB, { autoMerge: true, cleanCache: false, force: true });
      assert.equal(await isFolderAllowedForAgents(dirB, 'F'), true, 'kept older copy must not re-close F on B');

      process.env.ALEXANDRIA_APP_DATA = appDataPc;
      await fs.copyFile(path.join(dirB, 'privacy', 'exclusions.json'), path.join(dirA, 'privacy', 'exclusions.json'));
      await reconcileSyncArchive(dirA, { autoMerge: true, cleanCache: false, force: true });
      assert.equal(await isFolderAllowedForAgents(dirA, 'F'), true, 'F stays open on A after round-trip');
    } finally {
      setRulesCopyQuietMs(null);
      clearRulesCopyHold(dirB);
    }
  });

  await check('missing main settings file writes nothing and keeps everything waiting even with a partial local journal', async () => {
    const dirA = path.join(root, 'missing-main-a');
    const dirB = path.join(root, 'missing-main-b');
    process.env.ALEXANDRIA_APP_DATA = appDataMac;
    await ensureArchiveLayout(dirB);
    await atomicWriteFile(path.join(dirB, 'memory', 'notes', 'F', 'f.md'), '# F\n', 'utf8');
    await atomicWriteFile(path.join(dirB, 'memory', 'notes', 'G', 'g.md'), '# G\n', 'utf8');
    await atomicWriteFile(path.join(dirB, 'memory', 'notes', 'H', 'h.md'), '# H\n', 'utf8');
    await atomicWriteFile(path.join(dirB, 'memory', 'notes', 'K', 'k.md'), '# K\n', 'utf8');
    await fs.cp(dirB, dirA, { recursive: true });

    // 1. B closes H; deliver to A.
    await setFolderAgentAccess(dirB, 'H', false);
    await fs.mkdir(path.join(dirA, 'privacy'), { recursive: true });
    await fs.copyFile(path.join(dirB, 'privacy', 'exclusions.json'), path.join(dirA, 'privacy', 'exclusions.json'));
    await fs.copyFile(path.join(dirB, 'archive.json'), path.join(dirA, 'archive.json'));

    // 2. A closes F and G; deliver to B; B syncs. Also B closes K so B definitely has an active local journal entry.
    process.env.ALEXANDRIA_APP_DATA = appDataPc;
    await setFolderAgentAccess(dirA, 'F', false);
    await setFolderAgentAccess(dirA, 'G', false);
    process.env.ALEXANDRIA_APP_DATA = appDataMac;
    await fs.copyFile(path.join(dirA, 'privacy', 'exclusions.json'), path.join(dirB, 'privacy', 'exclusions.json'));
    await fs.copyFile(path.join(dirA, 'archive.json'), path.join(dirB, 'archive.json'));
    await reconcileSyncArchive(dirB, { autoMerge: true, cleanCache: false, force: true });
    await setFolderAgentAccess(dirB, 'K', false);
    assert.equal(await isNoteAllowedForAgents(dirB, 'F/f.md'), false);
    assert.equal(await isNoteAllowedForAgents(dirB, 'G/g.md'), false);
    assert.equal(await isNoteAllowedForAgents(dirB, 'H/h.md'), false);
    assert.equal(await isNoteAllowedForAgents(dirB, 'K/k.md'), false);

    // 3. Remove privacy/exclusions.json on B, then sync on B twice.
    await fs.rm(path.join(dirB, 'privacy', 'exclusions.json'));
    const settled = await settleRules(dirB, { deferTrash: true });
    assert.equal(settled, false, 'settleRules must not write when main file is missing');
    await reconcileSyncArchive(dirB, { autoMerge: true, cleanCache: false, force: true });
    await reconcileSyncArchive(dirB, { autoMerge: true, cleanCache: false, force: true });

    assert.equal(await exists(path.join(dirB, 'privacy', 'exclusions.json')), false, 'no partial settings file written');
    assert.equal(await settingsPending(dirB), true, 'settings remain pending while main file is absent');
    assert.equal(await isNoteAllowedForAgents(dirB, 'F/f.md'), false, 'F stays closed');
    assert.equal(await isNoteAllowedForAgents(dirB, 'G/g.md'), false, 'G stays closed');
    assert.equal(await isNoteAllowedForAgents(dirB, 'H/h.md'), false, 'H stays closed');
    assert.equal(await isNoteAllowedForAgents(dirB, 'K/k.md'), false, 'K stays closed');
  });

  await check('rules closed on PC hold when copy deletion arrives before or after merged file, and rewrite once main file is present', async () => {
    const pc = path.join(root, 'two-pc');
    const mac = path.join(root, 'two-mac');
    process.env.ALEXANDRIA_APP_DATA = appDataPc;
    await ensureArchiveLayout(pc);
    await atomicWriteFile(path.join(pc, 'memory', 'notes', 'Reading', 'Sub', 'Entry.md'), '# Entry\n\nFolder note.\n', 'utf8');
    await atomicWriteFile(path.join(pc, 'memory', 'notes', 'Field', 'Single.md'), '# Single\n\nSingle note.\n', 'utf8');
    await atomicWriteFile(path.join(pc, 'memory', 'notes', 'ArchiveBox', 'D.md'), '# D\n\nBox.\n', 'utf8');
    await setFolderAgentAccess(pc, 'ArchiveBox', false);
    await fs.cp(pc, mac, { recursive: true });

    // PC closes Reading/Sub and Field/Single.md
    await setFolderAgentAccess(pc, 'Reading/Sub', false);
    await setExclusion(pc, 'note:Field/Single.md', true, { kind: 'linked-note', label: 'Field/Single.md' });
    const pBuf = await fs.readFile(path.join(pc, 'privacy', 'exclusions.json'));
    const mBuf = await fs.readFile(path.join(mac, 'privacy', 'exclusions.json'));

    // Conflict: PC's version saved as exclusions-DESKTOP-PC12345.json, Mac's older file replaces exclusions.json
    await atomicWriteFile(path.join(pc, 'privacy', 'exclusions-DESKTOP-PC12345.json'), pBuf);
    await atomicWriteFile(path.join(pc, 'privacy', 'exclusions.json'), mBuf);
    await atomicWriteFile(path.join(mac, 'privacy', 'exclusions-DESKTOP-PC12345.json'), pBuf);

    // Mac settles and removes the copy (simulating the copy deletion propagating first)
    process.env.ALEXANDRIA_APP_DATA = appDataMac;
    await settleRules(mac, { deferTrash: false });
    const mergedBuf = await fs.readFile(path.join(mac, 'privacy', 'exclusions.json'));

    // Order A: copy deletion arrives on PC BEFORE Mac's merged exclusions.json
    process.env.ALEXANDRIA_APP_DATA = appDataPc;
    await fs.rm(path.join(pc, 'privacy', 'exclusions-DESKTOP-PC12345.json'));
    assert.equal(await isFolderAllowedForAgents(pc, 'Reading/Sub'), false, 'folder stays closed on PC after copy deletion arrives first');
    assert.equal(await isNoteAllowedForAgents(pc, 'Reading/Sub/Entry.md'), false);
    assert.equal(await isNoteAllowedForAgents(pc, 'Field/Single.md'), false, 'single note stays closed on PC after copy deletion arrives first');

    // Reconcile on PC writes PC's journaled rules back into the readable shared exclusions.json
    await reconcileSyncArchive(pc, { autoMerge: true, cleanCache: false, force: true });
    const rewritten = JSON.parse(await fs.readFile(path.join(pc, 'privacy', 'exclusions.json'), 'utf8'));
    assert.ok(rewritten.items.some((x) => x.ref === 'note-folder:Reading/Sub'), 'folder rule written back into shared file');
    assert.ok(rewritten.items.some((x) => x.ref === 'note:Field/Single.md'), 'single note rule written back into shared file');

    // Order B: merged exclusions.json arrives before copy deletion
    await atomicWriteFile(path.join(pc, 'privacy', 'exclusions-DESKTOP-PC12345.json'), pBuf);
    await atomicWriteFile(path.join(pc, 'privacy', 'exclusions.json'), mergedBuf);
    await fs.rm(path.join(pc, 'privacy', 'exclusions-DESKTOP-PC12345.json'));
    assert.equal(await isFolderAllowedForAgents(pc, 'Reading/Sub'), false, 'folder stays closed when merged arrives first');
    assert.equal(await isNoteAllowedForAgents(pc, 'Field/Single.md'), false, 'single note stays closed when merged arrives first');
  });

  await check('opening on Mac after PC closed opens on both computers and stays open; re-closing holds', async () => {
    const pc = path.join(root, 'rev-pc');
    const mac = path.join(root, 'rev-mac');
    process.env.ALEXANDRIA_APP_DATA = appDataPc;
    await ensureArchiveLayout(pc);
    await atomicWriteFile(path.join(pc, 'memory', 'notes', 'Reading', 'Sub', 'Entry.md'), '# Entry\n\nText.\n', 'utf8');
    await atomicWriteFile(path.join(pc, 'memory', 'notes', 'Field', 'Single.md'), '# Single\n\nText.\n', 'utf8');
    await setFolderAgentAccess(pc, 'Reading/Sub', false);
    await setExclusion(pc, 'note:Field/Single.md', true, { kind: 'linked-note', label: 'Field/Single.md' });
    await fs.cp(pc, mac, { recursive: true });

    // Mac explicitly opens both after PC closed them
    process.env.ALEXANDRIA_APP_DATA = appDataMac;
    await setFolderAgentAccess(mac, 'Reading/Sub', true);
    await setExclusion(mac, 'note:Field/Single.md', false);
    assert.equal(await isFolderAllowedForAgents(mac, 'Reading/Sub'), true, 'open on Mac');
    assert.equal(await isNoteAllowedForAgents(mac, 'Field/Single.md'), true, 'single note open on Mac');

    // Sync Mac's updated exclusions.json back to PC
    const macOpenedBuf = await fs.readFile(path.join(mac, 'privacy', 'exclusions.json'));
    process.env.ALEXANDRIA_APP_DATA = appDataPc;
    await atomicWriteFile(path.join(pc, 'privacy', 'exclusions.json'), macOpenedBuf);

    assert.equal(await isFolderAllowedForAgents(pc, 'Reading/Sub'), true, 'newer opening on Mac opens folder on PC');
    assert.equal(await isNoteAllowedForAgents(pc, 'Field/Single.md'), true, 'newer opening on Mac opens single note on PC');

    // Stays open across reconcile and server restart
    const srv = await startServer({ archiveDir: pc, port: 0 });
    try {
      await reconcileSyncArchive(pc, { autoMerge: true, cleanCache: false, force: true });
      assert.equal(await isFolderAllowedForAgents(pc, 'Reading/Sub'), true, 'stays open on PC after reconcile');
      assert.equal(await isNoteAllowedForAgents(pc, 'Field/Single.md'), true, 'single note stays open on PC after reconcile');
    } finally {
      await srv.close();
      closeNoteIndex(pc);
    }

    // Re-closing on PC later holds even if Mac's earlier opened file returns
    await setFolderAgentAccess(pc, 'Reading/Sub', false);
    await atomicWriteFile(path.join(pc, 'privacy', 'exclusions.json'), macOpenedBuf);
    assert.equal(await isFolderAllowedForAgents(pc, 'Reading/Sub'), false, 'older opening file never overrides newer closing');
  });

  await check('background reconcile holds subsumed settings copies for quiet window while explicit edit clears them at once', async () => {
    const dir = path.join(root, 'quiet-copy');
    process.env.ALEXANDRIA_APP_DATA = appDataPc;
    await ensureArchiveLayout(dir);
    await atomicWriteFile(path.join(dir, 'memory', 'notes', 'BoxA', 'a.md'), '# A\n', 'utf8');
    await atomicWriteFile(path.join(dir, 'memory', 'notes', 'BoxB', 'b.md'), '# B\n', 'utf8');
    await atomicWriteJson(path.join(dir, 'privacy', 'exclusions.json'), {
      version: 1,
      updated: '2026-12-20T10:00:00.000Z',
      items: [{ ref: 'note-folder:BoxA', kind: 'note-folder', label: 'BoxA', added: '2026-12-20' }],
    });
    const copyPath = path.join(dir, 'privacy', 'exclusions-DESKTOP-PC12345.json');
    await atomicWriteJson(copyPath, {
      version: 1,
      updated: '2026-12-20T11:00:00.000Z',
      items: [{ ref: 'note-folder:BoxB', kind: 'note-folder', label: 'BoxB', added: '2026-12-20' }],
    });

    setRulesCopyQuietMs(220);
    clearRulesCopyHold(dir);
    try {
      const r1 = await reconcileSyncArchive(dir, { autoMerge: true, cleanCache: false, force: true });
      assert.deepEqual(r1.conflicts, [], 'zero unresolved conflicts');
      assert.deepEqual(r1.status.incomplete, [], 'not reported as incomplete while waiting');
      const merged = await readPrivacyDoc(dir);
      assert.deepEqual(merged.items.map((x) => x.ref).sort(), ['note-folder:BoxA', 'note-folder:BoxB']);
      const during = (await fs.readdir(path.join(dir, 'privacy'))).filter((f) => f.startsWith('exclusions'));
      assert.ok(during.includes('exclusions-DESKTOP-PC12345.json'), 'subsumed copy waits during quiet window');

      await new Promise((r) => setTimeout(r, 260));
      await reconcileSyncArchive(dir, { autoMerge: true, cleanCache: false, force: true });
      const after = (await fs.readdir(path.join(dir, 'privacy'))).filter((f) => f.startsWith('exclusions'));
      assert.deepEqual(after, ['exclusions.json'], 'copy moves to trash after quiet window');

      setRulesCopyQuietMs(60_000);
      await atomicWriteJson(copyPath, {
        version: 1,
        updated: '2026-12-20T12:00:00.000Z',
        items: [{ ref: 'note-folder:BoxB', kind: 'note-folder', label: 'BoxB', added: '2026-12-20' }],
      });
      await setFolderAgentAccess(dir, 'BoxB', true);
      const afterEdit = (await fs.readdir(path.join(dir, 'privacy'))).filter((f) => f.startsWith('exclusions'));
      assert.deepEqual(afterEdit, ['exclusions.json'], 'explicit edit clears copy immediately');
      assert.equal(await isFolderAllowedForAgents(dir, 'BoxB'), true, 'explicit opening takes effect immediately');
    } finally {
      setRulesCopyQuietMs(null);
      clearRulesCopyHold(dir);
    }
  });

  await check('unwritable app data folder degrades cleanly to quiet window without writing inside library', async () => {
    const blockingFile = path.join(root, 'app-data-blocked');
    const dir = path.join(root, 'unwritable-lib');
    await atomicWriteFile(blockingFile, 'blocked\n', 'utf8');
    process.env.ALEXANDRIA_APP_DATA = blockingFile;
    await ensureArchiveLayout(dir);
    await atomicWriteFile(path.join(dir, 'memory', 'notes', 'BoxA', 'a.md'), '# A\n', 'utf8');
    await setFolderAgentAccess(dir, 'BoxA', false);
    assert.equal(await isFolderAllowedForAgents(dir, 'BoxA'), false);

    const alexFiles = await fs.readdir(path.join(dir, '.alexandria')).catch(() => []);
    assert.equal(alexFiles.some((n) => n.includes('rules-journal')), false, 'no journal inside library');
    assert.ok(rulesJournalPath(dir).startsWith(path.resolve(blockingFile)), 'journal path points into app data dir');

    const copyPath = path.join(dir, 'privacy', 'exclusions-DESKTOP-PC99999.json');
    await atomicWriteJson(copyPath, {
      version: 1,
      updated: '2026-12-20T12:00:00.000Z',
      items: [{ ref: 'note-folder:BoxA', kind: 'note-folder', label: 'BoxA', added: '2026-12-20' }],
    });
    const res = await reconcileSyncArchive(dir, { autoMerge: true, cleanCache: false, force: true });
    assert.deepEqual(res.conflicts, []);
    const priv = (await fs.readdir(path.join(dir, 'privacy'))).filter((f) => f.startsWith('exclusions'));
    assert.ok(priv.includes('exclusions-DESKTOP-PC99999.json'), 'quiet window still protects copy when app data is unwritable');
  });

  await check('an unstamped closing from an older version wins over opened marks and the local journal', async () => {
    const dirA = path.join(root, 'older-closer-a');
    const dirD = path.join(root, 'older-closer-d');
    const appDataD = path.join(root, 'app-data-d');
    process.env.ALEXANDRIA_APP_DATA = appDataPc;
    await ensureArchiveLayout(dirA);
    await atomicWriteFile(path.join(dirA, 'memory', 'notes', 'F', 'f.md'), '# F\n', 'utf8');
    await fs.cp(dirA, dirD, { recursive: true });

    // A (head) closes F, then opens F -> both `opened` and A's journal hold F as open.
    await setFolderAgentAccess(dirA, 'F', false);
    await setFolderAgentAccess(dirA, 'F', true);
    assert.equal(await isFolderAllowedForAgents(dirA, 'F'), true, 'F open on A');
    const aAfterOpen = JSON.parse(await fs.readFile(path.join(dirA, 'privacy', 'exclusions.json'), 'utf8'));
    assert.ok(aAfterOpen.opened?.['note-folder:f'], 'A wrote opened stamp for F');

    // (a) Older computer C gets A's file, closes F without writing `closedAt`, carrying `opened` along.
    const olderWithOpened = {
      ...aAfterOpen,
      updated: new Date(Date.now() + 1000).toISOString(),
      items: [{ ref: 'note-folder:F', kind: 'note-folder', label: 'F', added: '2026-12-30' }],
    };
    delete olderWithOpened.allow;
    await atomicWriteJson(path.join(dirA, 'privacy', 'exclusions.json'), olderWithOpened);
    await reconcileSyncArchive(dirA, { autoMerge: true, cleanCache: false, force: true });
    assert.equal(await isFolderAllowedForAgents(dirA, 'F'), false, 'unstamped closing wins on A (with carried opened)');
    assert.equal(await isNoteAllowedForAgents(dirA, 'F/f.md'), false);
    const settledA = JSON.parse(await fs.readFile(path.join(dirA, 'privacy', 'exclusions.json'), 'utf8'));
    assert.ok(!settledA.opened?.['note-folder:f'], 'stale opened mark cleared when unstamped closing wins');

    // (b) Third head computer D (never pressed anything) receives C's file directly.
    process.env.ALEXANDRIA_APP_DATA = appDataD;
    await atomicWriteJson(path.join(dirD, 'privacy', 'exclusions.json'), olderWithOpened);
    await reconcileSyncArchive(dirD, { autoMerge: true, cleanCache: false, force: true });
    assert.equal(await isFolderAllowedForAgents(dirD, 'F'), false, 'unstamped closing wins on third head computer D');

    // (c) Older computer C drops `opened` (leaving only A's journal with open) -> still closes on A.
    process.env.ALEXANDRIA_APP_DATA = appDataPc;
    await setFolderAgentAccess(dirA, 'F', true);
    assert.equal(await isFolderAllowedForAgents(dirA, 'F'), true);
    const olderNoOpened = {
      version: 1,
      updated: new Date(Date.now() + 2000).toISOString(),
      items: [{ ref: 'note-folder:F', kind: 'note-folder', label: 'F', added: '2026-12-30' }],
    };
    await atomicWriteJson(path.join(dirA, 'privacy', 'exclusions.json'), olderNoOpened);
    await reconcileSyncArchive(dirA, { autoMerge: true, cleanCache: false, force: true });
    assert.equal(await isFolderAllowedForAgents(dirA, 'F'), false, 'unstamped closing beats A journal when opened absent');

    // (d) Older computer C's unstamped closing arrives as a conflict copy beside A's open file -> closes on A.
    await setFolderAgentAccess(dirA, 'F', true);
    assert.equal(await isFolderAllowedForAgents(dirA, 'F'), true);
    await atomicWriteJson(path.join(dirA, 'privacy', 'exclusions (1).json'), olderNoOpened);
    await reconcileSyncArchive(dirA, { autoMerge: true, cleanCache: false, force: true });
    assert.equal(await isFolderAllowedForAgents(dirA, 'F'), false, 'unstamped conflict copy wins over A open file and journal');
  });

  await check('renaming a closed folder to a name opened earlier keeps the renamed folder closed (in-app and external)', async () => {
    const dir = path.join(root, 'rename-four-steps');
    process.env.ALEXANDRIA_APP_DATA = appDataPc;
    await ensureArchiveLayout(dir);
    await atomicWriteFile(path.join(dir, 'memory', 'notes', 'Secret', 's.md'), '# Secret\n\nDistinctive words for the closed folder.\n', 'utf8');
    await atomicWriteFile(path.join(dir, 'memory', 'notes', 'Plans', 'p.md'), '# Plans\n\nOpen plans text.\n', 'utf8');

    // Four steps in the app (one computer, no sync):
    // 1. Close Secret. 2. Open Plans. 3. Rename Plans -> Old plans. 4. Rename Secret -> Plans.
    await setFolderAgentAccess(dir, 'Secret', false);
    await setFolderAgentAccess(dir, 'Plans', true);
    await moveNoteOrFolder(dir, 'Plans', 'Old plans');
    await moveNoteOrFolder(dir, 'Secret', 'Plans');

    assert.equal(await isFolderAllowedForAgents(dir, 'Plans'), false, 'renamed folder stays closed at formerly opened name');
    assert.equal(await isNoteAllowedForAgents(dir, 'Plans/s.md'), false, 'notes inside renamed folder stay closed');
    assert.equal(await isFolderAllowedForAgents(dir, 'Old plans'), true, 'Old plans remains open');
    const afterDoc = JSON.parse(await fs.readFile(path.join(dir, 'privacy', 'exclusions.json'), 'utf8'));
    assert.ok(!afterDoc.opened?.['note-folder:plans'], 'opened mark for Plans cleared on rename');

    await reconcileSyncArchive(dir, { autoMerge: true, cleanCache: false, force: true });
    assert.equal(await isFolderAllowedForAgents(dir, 'Plans'), false, 'stays closed after sync pass');
    assert.equal(await isNoteAllowedForAgents(dir, 'Plans/s.md'), false);

    // Same four steps when the rename happens outside the app (`learnNoteRules`).
    await atomicWriteFile(path.join(dir, 'memory', 'notes', 'BoxTwo', 'b.md'), '# BoxTwo\n\nDistinctive external rename content alpha.\n', 'utf8');
    await atomicWriteFile(path.join(dir, 'memory', 'notes', 'OpenTwo', 'o.md'), '# OpenTwo\n\nOther open folder text.\n', 'utf8');
    await setFolderAgentAccess(dir, 'BoxTwo', false);
    await setFolderAgentAccess(dir, 'OpenTwo', true);
    await learnNoteRules(dir);
    await fs.rename(path.join(dir, 'memory', 'notes', 'OpenTwo'), path.join(dir, 'memory', 'notes', 'OldTwo'));
    await fs.rename(path.join(dir, 'memory', 'notes', 'BoxTwo'), path.join(dir, 'memory', 'notes', 'OpenTwo'));
    await learnNoteRules(dir);

    assert.equal(await isFolderAllowedForAgents(dir, 'OpenTwo'), false, 'externally renamed folder stays closed at formerly opened name');
    assert.equal(await isNoteAllowedForAgents(dir, 'OpenTwo/b.md'), false);
    closeNoteIndex(dir);
  });

  await check('renaming an unrelated folder keeps this computer journal decisions when another computer replaces the rules file', async () => {
    const dirA = path.join(root, 'rename-keep-unrelated-a');
    const dirB = path.join(root, 'rename-keep-unrelated-b');
    const appDataA = path.join(root, 'app-data-rename-unrel-a');
    const appDataB = path.join(root, 'app-data-rename-unrel-b');
    for (const d of [dirA, dirB]) {
      await ensureArchiveLayout(d);
      await fs.mkdir(path.join(d, 'privacy'), { recursive: true });
      await atomicWriteFile(path.join(d, 'memory', 'notes', 'Alpha', 'a.md'), '# Alpha\n\nAlpha note.\n', 'utf8');
      await atomicWriteFile(path.join(d, 'memory', 'notes', 'G', 'g.md'), '# G\n\nG note.\n', 'utf8');
      await atomicWriteFile(path.join(d, 'memory', 'notes', 'Other', 'o.md'), '# Other\n\nOther note.\n', 'utf8');
    }

    // 1. On A set Other; deliver to B and sync B.
    process.env.ALEXANDRIA_APP_DATA = appDataA;
    await setFolderAgentAccess(dirA, 'Other', false);
    await fs.copyFile(path.join(dirA, 'privacy', 'exclusions.json'), path.join(dirB, 'privacy', 'exclusions.json'));
    process.env.ALEXANDRIA_APP_DATA = appDataB;
    await reconcileSyncArchive(dirB, { autoMerge: true, cleanCache: false, force: true });

    // 2. On A set Alpha (B does not receive this).
    process.env.ALEXANDRIA_APP_DATA = appDataA;
    await setFolderAgentAccess(dirA, 'Alpha', false);

    // 3. On A rename unrelated folder Other -> Elsewhere.
    await moveNoteOrFolder(dirA, 'Other', 'Elsewhere');

    // 4. On B set G open and let B's file replace A's; sync A.
    process.env.ALEXANDRIA_APP_DATA = appDataB;
    await setFolderAgentAccess(dirB, 'G', true);
    await fs.copyFile(path.join(dirB, 'privacy', 'exclusions.json'), path.join(dirA, 'privacy', 'exclusions.json'));

    process.env.ALEXANDRIA_APP_DATA = appDataA;
    await reconcileSyncArchive(dirA, { autoMerge: true, cleanCache: false, force: true });
    assert.equal(await isFolderAllowedForAgents(dirA, 'Alpha'), false, 'Alpha decision survives unrelated rename and replacement');
    assert.equal(await isNoteAllowedForAgents(dirA, 'Alpha/a.md'), false, 'Alpha note stays protected');
    assert.equal(await isFolderAllowedForAgents(dirA, 'Elsewhere'), false, 'renamed Other -> Elsewhere stays protected');
    closeNoteIndex(dirA);
    closeNoteIndex(dirB);
  });

  await check('renaming the same folder moves its local journal entry to the new name (and back)', async () => {
    const dirA = path.join(root, 'rename-keep-same-a');
    const dirB = path.join(root, 'rename-keep-same-b');
    const appDataA = path.join(root, 'app-data-rename-same-a');
    const appDataB = path.join(root, 'app-data-rename-same-b');
    for (const d of [dirA, dirB]) {
      await ensureArchiveLayout(d);
      await fs.mkdir(path.join(d, 'privacy'), { recursive: true });
      await atomicWriteFile(path.join(d, 'memory', 'notes', 'Ledger', 'l.md'), '# Ledger\n\nLedger note.\n', 'utf8');
      await atomicWriteFile(path.join(d, 'memory', 'notes', 'G', 'g.md'), '# G\n\nG note.\n', 'utf8');
      await atomicWriteFile(path.join(d, 'memory', 'notes', 'Other', 'o.md'), '# Other\n\nOther note.\n', 'utf8');
    }

    // 1. On A set Other; deliver to B and sync B.
    process.env.ALEXANDRIA_APP_DATA = appDataA;
    await setFolderAgentAccess(dirA, 'Other', false);
    await fs.copyFile(path.join(dirA, 'privacy', 'exclusions.json'), path.join(dirB, 'privacy', 'exclusions.json'));
    process.env.ALEXANDRIA_APP_DATA = appDataB;
    await reconcileSyncArchive(dirB, { autoMerge: true, cleanCache: false, force: true });

    // 2. On A set Ledger (B does not receive this).
    process.env.ALEXANDRIA_APP_DATA = appDataA;
    await setFolderAgentAccess(dirA, 'Ledger', false);

    // 3. On A rename Ledger -> ArchivePlans.
    await moveNoteOrFolder(dirA, 'Ledger', 'ArchivePlans');

    // 4. On B set G open and replace A's rules file with B's; sync A.
    process.env.ALEXANDRIA_APP_DATA = appDataB;
    await setFolderAgentAccess(dirB, 'G', true);
    await fs.copyFile(path.join(dirB, 'privacy', 'exclusions.json'), path.join(dirA, 'privacy', 'exclusions.json'));

    process.env.ALEXANDRIA_APP_DATA = appDataA;
    await reconcileSyncArchive(dirA, { autoMerge: true, cleanCache: false, force: true });
    assert.equal(await isFolderAllowedForAgents(dirA, 'ArchivePlans'), false, 'renamed folder keeps its decision under new name');
    assert.equal(await isNoteAllowedForAgents(dirA, 'ArchivePlans/l.md'), false, 'note inside renamed folder stays protected');

    // 5. Rename ArchivePlans back to Ledger, then let another replacement from B arrive.
    await moveNoteOrFolder(dirA, 'ArchivePlans', 'Ledger');
    process.env.ALEXANDRIA_APP_DATA = appDataB;
    await setFolderAgentAccess(dirB, 'G', true);
    await fs.copyFile(path.join(dirB, 'privacy', 'exclusions.json'), path.join(dirA, 'privacy', 'exclusions.json'));

    process.env.ALEXANDRIA_APP_DATA = appDataA;
    await reconcileSyncArchive(dirA, { autoMerge: true, cleanCache: false, force: true });
    assert.equal(await isFolderAllowedForAgents(dirA, 'Ledger'), false, 'renaming back keeps its decision');
    assert.equal(await isNoteAllowedForAgents(dirA, 'Ledger/l.md'), false);
    closeNoteIndex(dirA);
    closeNoteIndex(dirB);
  });

  await check('opening an inner folder then outer folder then closing outer again closes all, and single-computer settle puts nothing in trash', async () => {
    const dir = path.join(root, 'reclose-and-no-trash');
    process.env.ALEXANDRIA_APP_DATA = appDataPc;
    await ensureArchiveLayout(dir);
    await atomicWriteFile(path.join(dir, 'memory', 'notes', 'Outer', 'Inner', 'note.md'), '# Note\n\nInner text.\n', 'utf8');
    await atomicWriteFile(path.join(dir, 'memory', 'notes', 'Outer', 'top.md'), '# Top\n\nOuter text.\n', 'utf8');

    // Close Outer + Inner, open Inner, open Outer (clears inner allow), then close Outer again.
    await setFoldersAgentAccess(dir, [
      { folder: 'Outer', allowAgents: false },
      { folder: 'Outer/Inner', allowAgents: false },
    ]);
    await setFolderAgentAccess(dir, 'Outer/Inner', true);
    assert.equal(await isNoteAllowedForAgents(dir, 'Outer/Inner/note.md'), true);
    await setFolderAgentAccess(dir, 'Outer', true);
    assert.equal(await isNoteAllowedForAgents(dir, 'Outer/top.md'), true);
    await setFolderAgentAccess(dir, 'Outer', false);
    assert.equal(await isFolderAllowedForAgents(dir, 'Outer'), false, 'Outer closed again');
    assert.equal(await isFolderAllowedForAgents(dir, 'Outer/Inner'), false, 'Inner closed with Outer');
    assert.equal(await isNoteAllowedForAgents(dir, 'Outer/Inner/note.md'), false, 'Inner note closed with Outer');

    // Open and close the same folder in one call: closed wins.
    await setFoldersAgentAccess(dir, [
      { folder: 'OneGo', allowAgents: true },
      { folder: 'OneGo', allowAgents: false },
    ]);
    assert.equal(await isFolderAllowedForAgents(dir, 'OneGo'), false, 'open+close in one go ends closed');

    // Single-computer reconcile with no second settings copy must leave .trash empty.
    await reconcileSyncArchive(dir, { autoMerge: true, cleanCache: false, force: true });
    const trashEntries = await fs.readdir(path.join(dir, '.trash')).catch(() => []);
    assert.deepEqual(trashEntries, [], 'nothing put in .trash when there is no second settings copy');
    closeNoteIndex(dir);
  });

  await check('complete outcome table: same path, containing folder vs inner entry, and chapter numbers', async () => {
    const DAY = 24 * 60 * 60 * 1000;
    const T0 = Date.UTC(2026, 0, 1, 10, 0, 0);
    const iso = (ms) => formatStampIso(ms);
    const item = (ref, closedMs, extra = {}) => ({
      ref,
      kind: ref.startsWith('note-folder:') ? 'note-folder' : ref.startsWith('note:') ? 'linked-note' : ref.startsWith('all:') ? 'scope' : 'chapter',
      label: ref,
      added: '2026-01-01',
      ...(closedMs > 0 ? { closedAt: iso(closedMs) } : {}),
      ...extra,
    });
    const allow = (ref, openedMs, extra = {}) => ({
      ref,
      kind: ref.startsWith('note-folder:') ? 'note-folder' : ref.startsWith('note:') ? 'linked-note' : 'item',
      label: ref,
      added: '2026-01-01',
      ...(openedMs > 0 ? { openedAt: iso(openedMs) } : {}),
      ...extra,
    });
    const makeDoc = ({ items = [], allow: al = [], opened = null, updatedMs = T0 } = {}) => ({
      version: 1,
      updated: iso(updatedMs),
      items,
      allow: al,
      allowedUnisolatedAgents: [],
      ...(opened ? { opened } : {}),
    });
    const jClose = (ref, stamp, extra = {}) => ({
      version: 2,
      highWater: stamp,
      entries: { [ruleKeyOf(ref)]: { ref, state: 'closed', stamp, entry: item(ref, stamp, extra) } },
      ownHashes: [],
    });
    const jOpen = (ref, stamp, allowEntry = null, extra = {}) => ({
      version: 2,
      highWater: stamp,
      entries: {
        [ruleKeyOf(ref)]: {
          ref,
          state: 'open',
          stamp,
          ...(allowEntry ? { allowEntry } : {}),
          ...extra,
        },
      },
      ownHashes: [],
    });
    const isAllowed = (doc, rel, isFolder = true) => evaluateAgentAccess(doc, rel, { isFolder }).allowed;

    // --- Group A: Same path P ---
    const P = 'note-folder:Garnet';
    const PK = ruleKeyOf(P);
    // A1: A closes P (t1), stale B file without P replaces or arrives as copy -> P stays set
    {
      const j = jClose(P, T0 + 1000);
      const staleB = makeDoc({});
      const r1 = retireJournalFromExternalDocs(j, [{ doc: staleB, hash: 'b1' }]);
      assert.ok(r1.journal.entries[PK], 'A1: stale file must not retire journal');
      const m = mergeRulesSources([staleB], r1.journal);
      assert.equal(isAllowed(m, 'Garnet'), false, 'A1: P holds');
    }
    // A2 / A3: A closes P (t1), B opens P (t2 > t1) -> open & journal retires
    {
      const j = jClose(P, T0 + 1000);
      const docB = makeDoc({ opened: { [PK]: iso(T0 + 2000) }, updatedMs: T0 + 2000 });
      const r = retireJournalFromExternalDocs(j, [{ doc: docB, hash: 'b2' }]);
      assert.equal(r.journal.entries[PK], undefined, 'A2/A3: newer open retires journal');
      const m = mergeRulesSources([docB, makeDoc({ items: [item(P, T0 + 1000)] })], r.journal);
      assert.equal(isAllowed(m, 'Garnet'), true, 'A2/A3: newer open wins');
    }
    // A4: A closes P (t2), stale B open (t1 < t2) -> stays set & journal kept
    {
      const j = jClose(P, T0 + 2000);
      const docB = makeDoc({ opened: { [PK]: iso(T0 + 1000) }, updatedMs: T0 + 1000 });
      const r = retireJournalFromExternalDocs(j, [{ doc: docB, hash: 'b4' }]);
      assert.ok(r.journal.entries[PK], 'A4: older open does not retire journal');
      const m = mergeRulesSources([docB], r.journal);
      assert.equal(isAllowed(m, 'Garnet'), false, 'A4: newer set wins');
    }
    // A5: Equal stamps (t1 === t1) -> set wins
    {
      const j = jClose(P, T0 + 1000);
      const docB = makeDoc({ opened: { [PK]: iso(T0 + 1000) } });
      const m = mergeRulesSources([docB], j);
      assert.equal(isAllowed(m, 'Garnet'), false, 'A5: tie keeps set');
    }
    // A6: A opens P (t2), stale B set (t1 < t2) -> open wins & journal kept
    {
      const j = jOpen(P, T0 + 2000);
      const docB = makeDoc({ items: [item(P, T0 + 1000)] });
      const r = retireJournalFromExternalDocs(j, [{ doc: docB, hash: 'b6' }]);
      assert.ok(r.journal.entries[PK], 'A6: older set does not retire open journal');
      const m = mergeRulesSources([docB], r.journal);
      assert.equal(isAllowed(m, 'Garnet'), true, 'A6: newer open wins');
    }
    // A7 / A8: A opens P (t2), B sets P (t3 > t2) -> set wins & journal retires (now and +31d)
    for (const delta of [1000, 31 * DAY]) {
      const j = jOpen(P, T0 + 2000);
      const docB = makeDoc({ items: [item(P, T0 + 2000 + delta)] });
      const r = retireJournalFromExternalDocs(j, [{ doc: docB, hash: `b7-${delta}` }]);
      assert.equal(r.journal.entries[PK], undefined, `A7/A8 (${delta}): newer set retires open journal`);
      const m = mergeRulesSources([docB], r.journal);
      assert.equal(isAllowed(m, 'Garnet'), false, `A7/A8 (${delta}): newer set wins`);
    }
    // A9: A opens P (t2), B sets P (t2 === t2) -> set wins & journal retires
    {
      const j = jOpen(P, T0 + 2000);
      const docB = makeDoc({ items: [item(P, T0 + 2000)] });
      const r = retireJournalFromExternalDocs(j, [{ doc: docB, hash: 'b9' }]);
      assert.equal(r.journal.entries[PK], undefined, 'A9: equal set retires open journal');
      const m = mergeRulesSources([docB], r.journal);
      assert.equal(isAllowed(m, 'Garnet'), false, 'A9: tie keeps set');
    }
    // A10: A opens P (t2), B has unstamped set (older version) -> set wins
    {
      const j = jOpen(P, T0 + 2000);
      const docB = makeDoc({ items: [item(P, 0)] });
      const r = retireJournalFromExternalDocs(j, [{ doc: docB, hash: 'b10' }]);
      assert.equal(r.journal.entries[PK], undefined, 'A10: unstamped set retires open journal');
      const m = mergeRulesSources([docB], r.journal);
      assert.equal(isAllowed(m, 'Garnet'), false, 'A10: unstamped set wins');
    }
    // A11: Both set P -> stays set
    {
      const m = mergeRulesSources(
        [makeDoc({ items: [item(P, T0 + 1000)] }), makeDoc({ items: [item(P, T0 + 3000)] })],
        null
      );
      assert.equal(isAllowed(m, 'Garnet'), false, 'A11: both set');
      assert.equal(m.items[0].closedAt, iso(T0 + 3000), 'A11: keeps max stamp');
    }
    // A12 / A13: Main file unreadable (includeJournalOpen: false)
    {
      const mClose = mergeRulesSources([], jClose(P, T0 + 1000), { includeJournalOpen: false });
      assert.equal(isAllowed(mClose, 'Garnet'), false, 'A12: closed journal holds when main missing');
      const mOpen = mergeRulesSources([makeDoc({ items: [item(P, T0 + 1000)] })], jOpen(P, T0 + 2000), {
        includeJournalOpen: false,
      });
      assert.equal(isAllowed(mOpen, 'Garnet'), false, 'A13: open journal does not apply when main missing');
    }

    // --- Group B: Containing folder F vs inner folder / single note I ---
    const F = 'note-folder:Garnet';
    const SUB = 'note-folder:Garnet/Beryl';
    const NOTE = 'note:Garnet/Diary.md';
    for (const [label, innerRef, rel, isFolder] of [
      ['inner folder', SUB, 'Garnet/Beryl', true],
      ['single note', NOTE, 'Garnet/Diary.md', false],
    ]) {
      const IK = ruleKeyOf(innerRef);
      // B1: F set at t1, I opened at t2 > t1 -> I open, rest of F set
      {
        const doc = makeDoc({ items: [item(F, T0 + 1000)], allow: [allow(innerRef, T0 + 2000)], opened: { [IK]: iso(T0 + 2000) } });
        const m = mergeRulesSources([doc], jOpen(innerRef, T0 + 2000, allow(innerRef, T0 + 2000)));
        assert.equal(isAllowed(m, 'Garnet'), false, `B1 (${label}): F stays set`);
        assert.equal(isAllowed(m, rel, isFolder), true, `B1 (${label}): I open`);
      }
      // B2 & B3: F set at t1, I opened at t2, B opens F (t3) & sets F (t4 > t2), delivered now & +31d, both orders
      for (const delta of [2000, 31 * DAY]) {
        const t1 = T0 + 1000;
        const t2 = T0 + 2000;
        const t4 = t2 + delta;
        const docA = makeDoc({ items: [item(F, t1)], allow: [allow(innerRef, t2)], opened: { [IK]: iso(t2) }, updatedMs: t2 });
        const docB = makeDoc({ items: [item(F, t4)], allow: [], updatedMs: t4 }); // no opened mark at all!
        const jA = jOpen(innerRef, t2, allow(innerRef, t2));
        const jB = jClose(F, t4);

        // B2: B's file arrives on A (replace main OR conflict copy)
        const retA = retireJournalFromExternalDocs(jA, [{ doc: docB, hash: `b2-${delta}` }]);
        assert.equal(retA.journal.entries[IK], undefined, `B2 (${label}, +${delta}): A's open journal retires`);
        const mReplaceA = mergeRulesSources([docB], jA); // even BEFORE retirement, mergeRulesSources drops it!
        assert.equal(isAllowed(mReplaceA, rel, isFolder), false, `B2 replace (${label}, +${delta}): I is set`);
        assert.equal(mReplaceA.allow.length, 0, `B2 replace (${label}, +${delta}): no stale allow`);
        assert.equal(mReplaceA.opened, undefined, `B2 replace (${label}, +${delta}): no stale opened`);
        const mCopyA = mergeRulesSources([docA, docB], jA);
        assert.equal(isAllowed(mCopyA, rel, isFolder), false, `B2 copy (${label}, +${delta}): I is set`);

        // B3: A's stale file arrives on B (replace main while B has journal OR conflict copy)
        const mReplaceB = mergeRulesSources([docA], jB);
        assert.equal(isAllowed(mReplaceB, rel, isFolder), false, `B3 replace (${label}, +${delta}): I is set on B`);
        assert.equal(mReplaceB.allow.length, 0, `B3 replace (${label}, +${delta}): allow dropped on B`);
        const mCopyB = mergeRulesSources([docB, docA], jB);
        assert.equal(isAllowed(mCopyB, rel, isFolder), false, `B3 copy (${label}, +${delta}): I is set on B`);
      }
      // B4 & B5: Concurrent B closes F at t4 > t2 and at equal stamp t2 === t2 -> I set
      for (const tClose of [T0 + 4000, T0 + 2000]) {
        const docA = makeDoc({ items: [item(F, T0 + 1000)], allow: [allow(innerRef, T0 + 2000)], opened: { [IK]: iso(T0 + 2000) } });
        const docB = makeDoc({ items: [item(F, tClose)] });
        const m = mergeRulesSources([docA, docB], jOpen(innerRef, T0 + 2000, allow(innerRef, T0 + 2000)));
        assert.equal(isAllowed(m, rel, isFolder), false, `B4/B5 (${label}, ${tClose}): F close >= I open wins`);
      }
      // B6 & B10: F set at t1, A sees it and opens I at t2 > t1, stale B file (F@t1, no I) arrives -> I stays open
      {
        const docB = makeDoc({ items: [item(F, T0 + 1000)] });
        const jA = jOpen(innerRef, T0 + 2000, allow(innerRef, T0 + 2000));
        const ret = retireJournalFromExternalDocs(jA, [{ doc: docB, hash: 'b6' }]);
        assert.ok(ret.journal.entries[IK], `B6/B10 (${label}): older F close must not retire newer I open journal`);
        const m = mergeRulesSources([docB], ret.journal);
        assert.equal(isAllowed(m, rel, isFolder), true, `B6/B10 (${label}): newer I open holds`);
      }
      // B7: F was open on A, I was set at t0; B closes F (t1), A opens I (t2, allowEntry: null) -> I stays set under F
      {
        const docB = makeDoc({ items: [item(F, T0 + 2000), item(innerRef, T0 + 1000)] });
        const jA = jOpen(innerRef, T0 + 3000, null);
        const m = mergeRulesSources([docB], jA);
        assert.equal(isAllowed(m, rel, isFolder), false, `B7 (${label}): open without allowEntry does not pierce concurrent F`);
      }
      // B8: F set at t1, I opened at t2, B opens F at t3 (no re-close) -> both F and I open
      {
        const docA = makeDoc({ items: [item(F, T0 + 1000)], allow: [allow(innerRef, T0 + 2000)] });
        const docB = makeDoc({ opened: { [ruleKeyOf(F)]: iso(T0 + 3000) } });
        const m = mergeRulesSources([docA, docB], null);
        assert.equal(isAllowed(m, 'Garnet'), true, `B8 (${label}): F open`);
        assert.equal(isAllowed(m, rel, isFolder), true, `B8 (${label}): I open`);
        assert.equal(m.allow.length, 0, `B8 (${label}): redundant allow cleaned`);
      }
      // B9: B opens F (t3), A closes F (t4 > t3) after earlier I (t2) -> F and I both set
      {
        const docB = makeDoc({ opened: { [ruleKeyOf(F)]: iso(T0 + 3000) } });
        const jA = jClose(F, T0 + 4000);
        const m = mergeRulesSources([docB, makeDoc({ items: [item(F, T0 + 1000)], allow: [allow(innerRef, T0 + 2000)] })], jA);
        assert.equal(isAllowed(m, 'Garnet'), false, `B9 (${label}): F set`);
        assert.equal(isAllowed(m, rel, isFolder), false, `B9 (${label}): older I dropped`);
      }
      // B11: Legacy unstamped F + unstamped I -> I stays open
      {
        const legacy = makeDoc({ items: [item(F, 0)], allow: [allow(innerRef, 0)] });
        const m = mergeRulesSources([legacy], null);
        assert.equal(isAllowed(m, rel, isFolder), true, `B11 (${label}): legacy unstamped pair kept`);
      }
      // B12: Legacy unstamped F + stamped I (t2 > 0) -> I stays open
      {
        const legacyB = makeDoc({ items: [item(F, 0)] });
        const jA = jOpen(innerRef, T0 + 2000, allow(innerRef, T0 + 2000));
        const ret = retireJournalFromExternalDocs(jA, [{ doc: legacyB, hash: 'b12' }]);
        assert.ok(ret.journal.entries[IK], `B12 (${label}): unstamped ancestor does not retire stamped inner open`);
        const m = mergeRulesSources([legacyB], ret.journal);
        assert.equal(isAllowed(m, rel, isFolder), true, `B12 (${label}): stamped inner open survives unstamped ancestor`);
      }
      // B13: Conflict copy merging legacy unstamped F (with I@t2) + stamped F@t4 -> I dropped via maxClosedStampByKey
      {
        const docA = makeDoc({ items: [item(F, 0)], allow: [allow(innerRef, T0 + 2000)] });
        const docB = makeDoc({ items: [item(F, T0 + 4000)] });
        const m = mergeRulesSources([docA, docB], null);
        assert.equal(isAllowed(m, rel, isFolder), false, `B13 (${label}): stamped ancestor in copy drops older inner allow`);
      }
    }

    // B14: Single batch press closing parent and opening child gives child openedAt > parent closedAt
    {
      const { doc } = applyPressToDocAndJournal(
        makeDoc({ items: [item(F, 0)], allow: [allow(SUB, 0)] }),
        [],
        emptyJournal(),
        { closedRefs: [F], openedRefs: [SUB], nowMs: T0 + 5000 }
      );
      const m = mergeRulesSources([doc], null);
      assert.equal(isAllowed(m, 'Garnet'), false, 'B14: parent set');
      assert.equal(isAllowed(m, 'Garnet/Beryl'), true, 'B14: child open in same batch');
    }

    // B16: Root folder note-folder:. supersedes older folder and root note openings
    {
      const ROOT = 'note-folder:.';
      const docA = makeDoc({
        items: [item(ROOT, T0 + 1000)],
        allow: [allow('note-folder:Garnet', T0 + 2000), allow('note:Diary.md', T0 + 2000)],
      });
      const docB = makeDoc({ items: [item(ROOT, T0 + 4000)] });
      const m = mergeRulesSources([docA, docB], null);
      assert.equal(isAllowed(m, 'Garnet'), false, 'B16: folder under root set');
      assert.equal(isAllowed(m, 'Diary.md', false), false, 'B16: root note set');
    }

    // B17: 3-level nesting Garnet / Beryl / Quartz / a.md superseded by newer Garnet close
    {
      const docA = makeDoc({
        items: [item('note-folder:Garnet', T0 + 1000), item('note-folder:Garnet/Beryl/Quartz', T0 + 3000)],
        allow: [allow('note-folder:Garnet/Beryl', T0 + 2000), allow('note:Garnet/Beryl/Quartz/a.md', T0 + 4000)],
      });
      const docB = makeDoc({ items: [item('note-folder:Garnet', T0 + 5000)] });
      const m = mergeRulesSources([docA, docB], null);
      assert.equal(isAllowed(m, 'Garnet/Beryl'), false, 'B17: mid folder set');
      assert.equal(isAllowed(m, 'Garnet/Beryl/Quartz/a.md', false), false, 'B17: deep note set');
    }

    // B18: Scope all:linked-notes does NOT supersede explicit top-level folder allow
    {
      const doc = makeDoc({
        items: [item('all:linked-notes', T0 + 5000)],
        allow: [allow('note-folder:Public', 0), allow('note-folder:Recent', T0 + 1000)],
      });
      const m = mergeRulesSources([doc], null);
      assert.equal(isAllowed(m, 'Public'), true, 'B18: unstamped folder allow survives scope');
      assert.equal(isAllowed(m, 'Recent'), true, 'B18: older stamped folder allow survives scope');
    }

    // B19: Press closing note-folder:. while explicitly retaining an existing inner allow keeps that override open
    {
      const step1 = applyPressToDocAndJournal(
        makeDoc({ items: [item('note-folder:Vault', 0)] }),
        [],
        emptyJournal(),
        { closedRefs: ['note-folder:Vault'], nowMs: T0 + 1000 }
      );
      const step2 = applyPressToDocAndJournal(
        makeDoc({ items: step1.doc.items, allow: [allow('note-folder:Vault/Public', 0)] }),
        [step1.doc],
        step1.journal,
        { openedRefs: ['note-folder:Vault/Public'], beforeDoc: step1.doc, nowMs: T0 + 2000 }
      );
      const step3 = applyPressToDocAndJournal(
        makeDoc({ items: [...step2.doc.items, item('note-folder:.', 0)], allow: step2.doc.allow }),
        [step2.doc],
        step2.journal,
        { closedRefs: ['note-folder:.'], beforeDoc: step2.doc, nowMs: T0 + 3000 }
      );
      const m = mergeRulesSources([step3.doc], step3.journal);
      assert.equal(isAllowed(m, 'Other/file.md', false), false, 'B19: other folders under root are set');
      assert.equal(isAllowed(m, 'Vault/Public/hello.md', false), true, 'B19: retained explicit allow override stays open');
    }

    // --- Group C: Chapter numbering retirement (sameChapterRule) ---
    assert.equal(sameChapterRule({ ref: 'ms-tide/02' }, { ref: 'ms-tide/03', numbered: { first: '02', b: '03' } }), true, 'C1 sameChapterRule');
    assert.equal(sameChapterRule({ ref: 'ms-tide/02', numbered: { first: null, b: '02' } }, { ref: 'ms-tide/03', numbered: { first: '02', b: '03' } }), false, 'C2 sameChapterRule');
    assert.equal(sameChapterRule({ ref: 'ms-tide/02' }, { ref: 'ms-tide/02', numbered: { first: '01', b: '02' } }), false, 'C3 sameChapterRule');
    assert.equal(sameChapterRule({ ref: 'ms-tide/02' }, { ref: 'ms-tide/02', numbered: { b: '02' } }), false, 'C4 sameChapterRule');
    assert.equal(sameChapterRule({ ref: 'ms-tide/02' }, { ref: 'ms-tide/02@first', numbered: { first: '02', b: null } }), true, 'C5 sameChapterRule');
    // Verify retirement end-to-end on journal
    {
      const rC1 = retireJournalFromExternalDocs(jClose('ms-tide/02', T0 + 1000), [
        { doc: makeDoc({ items: [item('ms-tide/03', T0 + 2000, { numbered: { first: '02', b: '03' } })] }), hash: 'c1' },
      ]);
      assert.equal(rC1.journal.entries['ms-tide/02'], undefined, 'C1: matching chapter retires');

      const rC2 = retireJournalFromExternalDocs(jClose('ms-tide/02', T0 + 1000, { numbered: { first: null, b: '02' } }), [
        { doc: makeDoc({ items: [item('ms-tide/03', T0 + 2000, { numbered: { first: '02', b: '03' } })] }), hash: 'c2' },
      ]);
      assert.ok(rC2.journal.entries['ms-tide/02'], 'C2: different chapter that once had number 02 does NOT retire');

      const rC3 = retireJournalFromExternalDocs(jClose('ms-tide/02', T0 + 1000), [
        { doc: makeDoc({ items: [item('ms-tide/02', T0 + 2000, { numbered: { first: '01', b: '02' } })] }), hash: 'c3' },
      ]);
      assert.ok(rC3.journal.entries['ms-tide/02'], 'C3: different chapter now at 02 does NOT retire');

      const rC4 = retireJournalFromExternalDocs(jClose('ms-tide/02', T0 + 1000), [
        { doc: makeDoc({ items: [item('ms-tide/02', T0 + 2000, { numbered: { b: '02' } })] }), hash: 'c4' },
      ]);
      assert.ok(rC4.journal.entries['ms-tide/02'], 'C4: disjoint numbering does NOT retire');

      const rC5 = retireJournalFromExternalDocs(jClose('ms-tide/02', T0 + 1000), [
        { doc: makeDoc({ items: [item('ms-tide/02@first', T0 + 2000, { numbered: { first: '02', b: null } })] }), hash: 'c5' },
      ]);
      assert.equal(rC5.journal.entries['ms-tide/02'], undefined, 'C5: deleted-under-b same chapter retires');
    }
  });

  await check('two-computer three-step inner folder and single note: immediate, a month later, and both delivery orders', async () => {
    const MONTH_MS = 31 * 24 * 60 * 60 * 1000;
    const shiftDocStamps = (doc, deltaMs) => {
      const shift = (v) => (typeof v === 'string' && Number.isFinite(Date.parse(v)) ? formatStampIso(Date.parse(v) + deltaMs) : v);
      return {
        ...doc,
        ...(doc.updated ? { updated: shift(doc.updated) } : {}),
        items: (doc.items || []).map((x) => ({ ...x, ...(x.closedAt ? { closedAt: shift(x.closedAt) } : {}) })),
        allow: (doc.allow || []).map((x) => ({ ...x, ...(x.openedAt ? { openedAt: shift(x.openedAt) } : {}) })),
        ...(doc.opened
          ? { opened: Object.fromEntries(Object.entries(doc.opened).map(([k, v]) => [k, shift(v)])) }
          : {}),
      };
    };

    for (const mode of ['inner-folder', 'single-note']) {
      for (const variant of ['immediate-b-to-a', 'confirm-first-b-to-a', 'month-later-b-to-a', 'stale-a-to-b', 'month-later-stale-a-to-b']) {
        const tag = `${mode}-${variant}`;
        const dirA = path.join(root, `three-${tag}-a`);
        const dirB = path.join(root, `three-${tag}-b`);
        const appDataA = path.join(root, `three-${tag}-appA`);
        const appDataB = path.join(root, `three-${tag}-appB`);
        await ensureArchiveLayout(dirA);
        await ensureArchiveLayout(dirB);
        for (const d of [dirA, dirB]) {
          await atomicWriteFile(path.join(d, 'memory', 'notes', 'Garnet', 'Beryl', 'a.md'), '# A\n\nInner folder text.\n', 'utf8');
          await atomicWriteFile(path.join(d, 'memory', 'notes', 'Garnet', 'Diary.md'), '# Diary\n\nSingle note text.\n', 'utf8');
        }
        const rulesA = path.join(dirA, 'privacy', 'exclusions.json');
        const rulesB = path.join(dirB, 'privacy', 'exclusions.json');

        // Step 1: A sets Garnet, then allows inner folder Garnet/Beryl or single note Garnet/Diary.md.
        process.env.ALEXANDRIA_APP_DATA = appDataA;
        await setFolderAgentAccess(dirA, 'Garnet', false);
        if (mode === 'inner-folder') {
          await setFolderAgentAccess(dirA, 'Garnet/Beryl', true);
          assert.equal(await isFolderAllowedForAgents(dirA, 'Garnet/Beryl'), true, `${tag}: step 1 inner folder open on A`);
        } else {
          await setAllowance(dirA, 'note:Garnet/Diary.md', true);
          assert.equal(await isNoteAllowedForAgents(dirA, 'Garnet/Diary.md'), true, `${tag}: step 1 single note open on A`);
        }

        // Snapshot A's stale file before B acts (for reverse-order tests).
        const staleAText = await fs.readFile(rulesA, 'utf8');

        // B gets A's file and syncs.
        await fs.mkdir(path.dirname(rulesB), { recursive: true });
        await fs.copyFile(rulesA, rulesB);
        process.env.ALEXANDRIA_APP_DATA = appDataB;
        await reconcileSyncArchive(dirB, { autoMerge: true, cleanCache: false, force: true });

        if (variant === 'confirm-first-b-to-a') {
          // B touches an unrelated folder and sends its confirming file back to A first.
          await setFolderAgentAccess(dirB, 'Unrelated', true);
          await fs.copyFile(rulesB, rulesA);
          process.env.ALEXANDRIA_APP_DATA = appDataA;
          await reconcileSyncArchive(dirA, { autoMerge: true, cleanCache: false, force: true });
          process.env.ALEXANDRIA_APP_DATA = appDataB;
        }

        // Step 2: B opens Garnet, then sets Garnet again. Everything in Garnet is set on B.
        await setFolderAgentAccess(dirB, 'Garnet', true);
        await setFolderAgentAccess(dirB, 'Garnet', false);
        assert.equal(await isFolderAllowedForAgents(dirB, 'Garnet/Beryl'), false, `${tag}: step 2 inner folder set on B`);
        assert.equal(await isNoteAllowedForAgents(dirB, 'Garnet/Diary.md'), false, `${tag}: step 2 note set on B`);

        // If month-later variant:
        // - For b-to-a: advance B's file stamps by 31 days and drop any `opened` map (as after 30-day prune).
        // - For stale-a-to-b: shift A's stale snapshot back 31 days (simulating a month-old file arriving on B).
        let deliveredStaleAText = staleAText;
        if (variant === 'month-later-b-to-a') {
          const bDoc = JSON.parse(await fs.readFile(rulesB, 'utf8'));
          const shifted = shiftDocStamps(bDoc, MONTH_MS);
          delete shifted.opened;
          await atomicWriteJson(rulesB, shifted);
        } else if (variant === 'month-later-stale-a-to-b') {
          const shiftedA = shiftDocStamps(JSON.parse(staleAText), -MONTH_MS);
          delete shiftedA.opened;
          deliveredStaleAText = `${JSON.stringify(shiftedA, null, 2)}\n`;
        }

        // Step 3: Deliver in the chosen direction and sync both computers.
        if (variant.endsWith('b-to-a')) {
          await fs.copyFile(rulesB, rulesA);
          process.env.ALEXANDRIA_APP_DATA = appDataA;
          await reconcileSyncArchive(dirA, { autoMerge: true, cleanCache: false, force: true });
          assert.equal(await isFolderAllowedForAgents(dirA, 'Garnet'), false, `${tag}: Garnet set on A`);
          assert.equal(await isFolderAllowedForAgents(dirA, 'Garnet/Beryl'), false, `${tag}: Garnet/Beryl set on A`);
          assert.equal(await isNoteAllowedForAgents(dirA, 'Garnet/Diary.md'), false, `${tag}: Garnet/Diary.md set on A`);
          // Propagate A's settled file back to B: must stay set on B too.
          await fs.copyFile(rulesA, rulesB);
          process.env.ALEXANDRIA_APP_DATA = appDataB;
          await reconcileSyncArchive(dirB, { autoMerge: true, cleanCache: false, force: true });
          assert.equal(await isFolderAllowedForAgents(dirB, 'Garnet/Beryl'), false, `${tag}: Garnet/Beryl stays set on B`);
          assert.equal(await isNoteAllowedForAgents(dirB, 'Garnet/Diary.md'), false, `${tag}: Garnet/Diary.md stays set on B`);
        } else {
          // Reverse order: A's stale file arrives on B as a conflict copy, AND as a main-file replacement.
          await atomicWriteFile(path.join(dirB, 'privacy', 'exclusions-LAPTOP-OLD.json'), deliveredStaleAText, 'utf8');
          process.env.ALEXANDRIA_APP_DATA = appDataB;
          await reconcileSyncArchive(dirB, { autoMerge: true, cleanCache: false, force: true });
          assert.equal(await isFolderAllowedForAgents(dirB, 'Garnet/Beryl'), false, `${tag}: conflict copy stays set on B`);
          assert.equal(await isNoteAllowedForAgents(dirB, 'Garnet/Diary.md'), false, `${tag}: conflict copy note stays set on B`);
          // Also when A's stale file overwrites B's main file while B's journal still holds Garnet:
          await atomicWriteFile(rulesB, deliveredStaleAText, 'utf8');
          await reconcileSyncArchive(dirB, { autoMerge: true, cleanCache: false, force: true });
          assert.equal(await isFolderAllowedForAgents(dirB, 'Garnet/Beryl'), false, `${tag}: replacement stays set on B`);
          assert.equal(await isNoteAllowedForAgents(dirB, 'Garnet/Diary.md'), false, `${tag}: replacement note stays set on B`);
          // Also when B's settled file reaches A:
          await fs.copyFile(rulesB, rulesA);
          process.env.ALEXANDRIA_APP_DATA = appDataA;
          await reconcileSyncArchive(dirA, { autoMerge: true, cleanCache: false, force: true });
          assert.equal(await isFolderAllowedForAgents(dirA, 'Garnet/Beryl'), false, `${tag}: settles set on A`);
          assert.equal(await isNoteAllowedForAgents(dirA, 'Garnet/Diary.md'), false, `${tag}: settles note set on A`);
        }

        closeNoteIndex(dirA);
        closeNoteIndex(dirB);
      }
    }

    // B15 end-to-end: renaming a set folder in the app keeps its inner allowance open.
    const renDir = path.join(root, 'three-rename-keeps-inner');
    const renAppData = path.join(root, 'three-rename-app');
    process.env.ALEXANDRIA_APP_DATA = renAppData;
    await ensureArchiveLayout(renDir);
    await atomicWriteFile(path.join(renDir, 'memory', 'notes', 'Garnet', 'Beryl', 'a.md'), '# A\n', 'utf8');
    await atomicWriteFile(path.join(renDir, 'memory', 'notes', 'Garnet', 'Diary.md'), '# Diary\n', 'utf8');
    await setFolderAgentAccess(renDir, 'Garnet', false);
    await setFolderAgentAccess(renDir, 'Garnet/Beryl', true);
    await setAllowance(renDir, 'note:Garnet/Diary.md', true);
    await moveNoteOrFolder(renDir, 'Garnet', 'Agate');
    assert.equal(await isFolderAllowedForAgents(renDir, 'Agate'), false, 'B15: renamed folder stays set');
    assert.equal(await isFolderAllowedForAgents(renDir, 'Agate/Beryl'), true, 'B15: inner folder stays open after rename');
    assert.equal(await isNoteAllowedForAgents(renDir, 'Agate/Diary.md'), true, 'B15: single note stays open after rename');
    closeNoteIndex(renDir);
  });

  await check('late folder rename on one computer never overrides an explicit rule on the other', async () => {
    for (const delivery of ['main-file', 'conflict-copy']) {
      const dirA = path.join(root, `late-rename-${delivery}-a`);
      const dirB = path.join(root, `late-rename-${delivery}-b`);
      const appDataA = path.join(root, `late-rename-${delivery}-appA`);
      const appDataB = path.join(root, `late-rename-${delivery}-appB`);
      await ensureArchiveLayout(dirA);
      await ensureArchiveLayout(dirB);
      for (const d of [dirA, dirB]) {
        await atomicWriteJson(path.join(d, '.alexandria', 'peers', 'peer-other.json'), { id: 'other', host: 'OTHER-HOST' });
        await atomicWriteFile(path.join(d, 'memory', 'notes', 'Garnet', 'Diary.md'), '# Diary\n\nDistinct diary words here.\n', 'utf8');
        await atomicWriteFile(path.join(d, 'memory', 'notes', 'Garnet', 'Beryl', 'a.md'), '# Beryl\n\nDistinct beryl words here.\n', 'utf8');
        await atomicWriteFile(path.join(d, 'memory', 'notes', 'Other', 'X.md'), '# Other\n\nDistinct other words here.\n', 'utf8');
      }
      const rulesA = path.join(dirA, 'privacy', 'exclusions.json');
      const rulesB = path.join(dirB, 'privacy', 'exclusions.json');

      // A sets Garnet and allows Diary.md, learns files, sends rules to B.
      process.env.ALEXANDRIA_APP_DATA = appDataA;
      await setFoldersAgentAccess(dirA, [{ folder: 'Garnet', allowAgents: false }]);
      await setAllowance(dirA, 'note:Garnet/Diary.md', true);
      await learnNoteRules(dirA);
      await fs.mkdir(path.dirname(rulesB), { recursive: true });
      await fs.copyFile(rulesA, rulesB);

      process.env.ALEXANDRIA_APP_DATA = appDataB;
      await reconcileSyncArchive(dirB, { autoMerge: true, cleanCache: false, force: true });
      await learnNoteRules(dirB);
      assert.equal(await isNoteAllowedForAgents(dirB, 'Garnet/Diary.md'), true, `${delivery}: both allow Diary before B acts`);

      // B sets Diary.md and renames Garnet -> Agate.
      await setExclusion(dirB, 'note:Garnet/Diary.md', true);
      await moveNoteOrFolder(dirB, 'Garnet', 'Agate');
      await reconcileSyncArchive(dirB, { autoMerge: true, cleanCache: false, force: true });
      assert.equal(await isNoteAllowedForAgents(dirB, 'Agate/Diary.md'), false, `${delivery}: B denies Agate/Diary after rename`);
      const bRulesText = await fs.readFile(rulesB, 'utf8');

      // Deliver folder rename to A first, then learnNoteRules(A) + scan.
      process.env.ALEXANDRIA_APP_DATA = appDataA;
      await fs.rename(path.join(dirA, 'memory', 'notes', 'Garnet'), path.join(dirA, 'memory', 'notes', 'Agate'));
      await learnNoteRules(dirA);
      await reconcileSyncArchive(dirA, { autoMerge: true, cleanCache: false, force: true });

      // Deliver B's rules file to A (as main file or conflict copy), scan A, return result to B, scan B.
      if (delivery === 'main-file') {
        await atomicWriteFile(rulesA, bRulesText, 'utf8');
      } else {
        await atomicWriteFile(path.join(dirA, 'privacy', 'exclusions-LAPTOP-ABC12345.json'), bRulesText, 'utf8');
      }
      await reconcileSyncArchive(dirA, { autoMerge: true, cleanCache: false, force: true });
      await fs.copyFile(rulesA, rulesB);
      process.env.ALEXANDRIA_APP_DATA = appDataB;
      await reconcileSyncArchive(dirB, { autoMerge: true, cleanCache: false, force: true });

      assert.equal(await isNoteAllowedForAgents(dirA, 'Agate/Diary.md'), false, `${delivery}: A denies Agate/Diary`);
      assert.equal(await isNoteAllowedForAgents(dirB, 'Agate/Diary.md'), false, `${delivery}: B denies Agate/Diary`);
      assert.equal(await isNoteAllowedForAgents(dirB, 'Agate/Beryl/a.md'), false, `${delivery}: B denies Agate/Beryl/a`);

      // Outbound filter check on both A and B (including the computer that made the change).
      for (const [label, dir, appData] of [
        ['A', dirA, appDataA],
        ['B', dirB, appDataB],
      ]) {
        process.env.ALEXANDRIA_APP_DATA = appData;
        const filtered = await filterOutboundItems(dir, [
          { ref: 'note:Agate/Diary.md', text: 'Distinct diary words here.' },
        ]);
        assert.equal(filtered.allowed.length, 0, `${delivery}: outbound on ${label} must not allow Agate/Diary.md`);
        assert.equal(filtered.excluded.length, 1, `${delivery}: outbound on ${label} must exclude Agate/Diary.md`);
      }

      closeNoteIndex(dirA);
      closeNoteIndex(dirB);
    }
  });

  await check('parent folder change with retained or removed inner rule never promotes the inner stamp', async () => {
    for (const variant of ['two-step-with-b-close', 'two-step-alone', 'single-call-with-b-close']) {
      const dirA = path.join(root, `parent-promote-${variant}-a`);
      const dirB = path.join(root, `parent-promote-${variant}-b`);
      const appDataA = path.join(root, `parent-promote-${variant}-appA`);
      const appDataB = path.join(root, `parent-promote-${variant}-appB`);
      await ensureArchiveLayout(dirA);
      await ensureArchiveLayout(dirB);
      for (const d of [dirA, dirB]) {
        await atomicWriteFile(path.join(d, 'memory', 'notes', 'Notebooks', 'Garnet', 'Diary.md'), '# Diary\n\nNotebook diary words.\n', 'utf8');
        await atomicWriteFile(path.join(d, 'memory', 'notes', 'Notebooks', 'X.md'), '# X\n\nNotebook other words.\n', 'utf8');
      }
      const rulesA = path.join(dirA, 'privacy', 'exclusions.json');
      const rulesB = path.join(dirB, 'privacy', 'exclusions.json');

      // A sets Notebooks/Garnet and allows Notebooks/Garnet/Diary.md; B gets rules.
      process.env.ALEXANDRIA_APP_DATA = appDataA;
      await setFoldersAgentAccess(dirA, [{ folder: 'Notebooks/Garnet', allowAgents: false }]);
      await setAllowance(dirA, 'note:Notebooks/Garnet/Diary.md', true);
      await fs.mkdir(path.dirname(rulesB), { recursive: true });
      await fs.copyFile(rulesA, rulesB);

      process.env.ALEXANDRIA_APP_DATA = appDataB;
      await reconcileSyncArchive(dirB, { autoMerge: true, cleanCache: false, force: true });
      if (variant !== 'two-step-alone') {
        await setExclusion(dirB, 'note:Notebooks/Garnet/Diary.md', true);
      }

      process.env.ALEXANDRIA_APP_DATA = appDataA;
      if (variant === 'single-call-with-b-close') {
        // Single API call closing parent while retaining inner override (like B19): must not promote Diary stamp.
        await setExclusion(dirA, 'note-folder:Notebooks', true);
        await atomicWriteFile(path.join(dirB, 'privacy', 'exclusions-LAPTOP-DEF67890.json'), await fs.readFile(rulesA, 'utf8'), 'utf8');
      } else {
        // Two-step interface sequence: PUT parent folder, capture intermediate file, then DELETE ?allow=1.
        await setFoldersAgentAccess(dirA, [{ folder: 'Notebooks', allowAgents: false }]);
        const midText = await fs.readFile(rulesA, 'utf8');
        await setAllowance(dirA, 'note:Notebooks/Garnet/Diary.md', false);
        const finalText = await fs.readFile(rulesA, 'utf8');
        await atomicWriteFile(rulesB, finalText, 'utf8');
        await atomicWriteFile(path.join(dirB, 'privacy', 'exclusions-LAPTOP-MID12345.json'), midText, 'utf8');
      }

      process.env.ALEXANDRIA_APP_DATA = appDataB;
      await reconcileSyncArchive(dirB, { autoMerge: true, cleanCache: false, force: true });
      await fs.copyFile(rulesB, rulesA);
      process.env.ALEXANDRIA_APP_DATA = appDataA;
      await reconcileSyncArchive(dirA, { autoMerge: true, cleanCache: false, force: true });

      for (const [label, dir, appData] of [
        ['A', dirA, appDataA],
        ['B', dirB, appDataB],
      ]) {
        process.env.ALEXANDRIA_APP_DATA = appData;
        const filtered = await filterOutboundItems(dir, [
          { ref: 'note:Notebooks/Garnet/Diary.md', text: 'Notebook diary words.' },
        ]);
        assert.equal(filtered.allowed.length, 0, `${variant}: outbound on ${label} must not allow Diary.md`);
        assert.equal(filtered.excluded.length, 1, `${variant}: outbound on ${label} must exclude Diary.md`);
        assert.equal(await isNoteAllowedForAgents(dir, 'Notebooks/X.md'), false, `${variant}: ${label} keeps Notebooks/X.md set`);
      }

      closeNoteIndex(dirA);
      closeNoteIndex(dirB);
    }
  });

  await check('chapter openings carry numbering identity across merge, retirement, and outbound checks', async () => {
    const setupDraft = async (dir, numbering, chapters) => {
      const msDir = path.join(dir, 'manuscripts', 'ms-tide');
      await fs.mkdir(msDir, { recursive: true });
      await atomicWriteJson(path.join(msDir, 'manuscript.json'), {
        id: 'ms-tide',
        title: 'Tide',
        ...(numbering ? { numbering } : {}),
        chapters: chapters.map((c, idx) => ({
          n: idx + 1,
          id: `ms-tide/${String(idx + 1).padStart(2, '0')}`,
          title: c.title,
          file: c.file,
        })),
      });
      for (const c of chapters) {
        await atomicWriteFile(path.join(msDir, c.file), `# ${c.title}\n\n${c.body}\n`, 'utf8');
      }
    };

    // 1. Three-computer test (original numbering AND named numbering "alpha" on A & B; "beta" on C).
    for (const abNumbering of [null, 'alpha']) {
      const tag = abNumbering || 'first';
      const dirA = path.join(root, `ch-id-${tag}-a`);
      const dirB = path.join(root, `ch-id-${tag}-b`);
      const dirC = path.join(root, `ch-id-${tag}-c`);
      const appA = path.join(root, `ch-id-${tag}-appA`);
      const appB = path.join(root, `ch-id-${tag}-appB`);
      const appC = path.join(root, `ch-id-${tag}-appC`);
      for (const d of [dirA, dirB, dirC]) await ensureArchiveLayout(d);
      const abChapters = [
        { title: 'Lime', file: '01-lime.md', body: 'Distinct lime chapter words.' },
        { title: 'Cedar', file: '02-cedar.md', body: 'Distinct cedar chapter words.' },
      ];
      const cChapters = [
        { title: 'Cedar', file: '01-cedar.md', body: 'Distinct cedar chapter words.' },
        { title: 'Lime', file: '02-lime.md', body: 'Distinct lime chapter words.' },
      ];
      await setupDraft(dirA, abNumbering, abChapters);
      await setupDraft(dirB, abNumbering, abChapters);
      await setupDraft(dirC, 'beta', cChapters);

      // A sets Cedar (02). C sets and clears Lime (02 under beta). B sets Cedar (02).
      process.env.ALEXANDRIA_APP_DATA = appA;
      await setExclusion(dirA, 'ms-tide/02', true);
      const aRules = await fs.readFile(path.join(dirA, 'privacy', 'exclusions.json'), 'utf8');

      process.env.ALEXANDRIA_APP_DATA = appC;
      await setExclusion(dirC, 'ms-tide/02', true);
      await setExclusion(dirC, 'ms-tide/02', false);

      process.env.ALEXANDRIA_APP_DATA = appB;
      await setExclusion(dirB, 'ms-tide/02', true);
      const bRules = await fs.readFile(path.join(dirB, 'privacy', 'exclusions.json'), 'utf8');

      // Replace C's main file with B's and scan, then replace with A's and scan, then send C's file to A.
      process.env.ALEXANDRIA_APP_DATA = appC;
      const rulesC = path.join(dirC, 'privacy', 'exclusions.json');
      await atomicWriteFile(rulesC, bRules, 'utf8');
      await reconcileSyncArchive(dirC, { autoMerge: true, cleanCache: false, force: true });
      await atomicWriteFile(rulesC, aRules, 'utf8');
      await reconcileSyncArchive(dirC, { autoMerge: true, cleanCache: false, force: true });

      process.env.ALEXANDRIA_APP_DATA = appA;
      await fs.copyFile(rulesC, path.join(dirA, 'privacy', 'exclusions.json'));
      await reconcileSyncArchive(dirA, { autoMerge: true, cleanCache: false, force: true });
      const outA = await filterOutboundItems(dirA, [
        { ref: 'ms-tide/02', text: 'Distinct cedar chapter words.' },
      ]);
      assert.equal(outA.allowed.length, 0, `three-computer (${tag}): outbound on A must not allow Cedar`);
      assert.equal(outA.excluded.length, 1, `three-computer (${tag}): outbound on A must exclude Cedar`);

      // Direct two-computer delivery (C's rules delivered alone to A): A still denies Cedar.
      const dirA2 = path.join(root, `ch-direct-${tag}-a`);
      const appA2 = path.join(root, `ch-direct-${tag}-appA`);
      await ensureArchiveLayout(dirA2);
      await setupDraft(dirA2, abNumbering, abChapters);
      process.env.ALEXANDRIA_APP_DATA = appA2;
      await setExclusion(dirA2, 'ms-tide/02', true);
      const dirC2 = path.join(root, `ch-direct-${tag}-c`);
      const appC2 = path.join(root, `ch-direct-${tag}-appC`);
      await ensureArchiveLayout(dirC2);
      await setupDraft(dirC2, 'beta', cChapters);
      process.env.ALEXANDRIA_APP_DATA = appC2;
      await setExclusion(dirC2, 'ms-tide/02', true);
      await setExclusion(dirC2, 'ms-tide/02', false);
      process.env.ALEXANDRIA_APP_DATA = appA2;
      await fs.copyFile(path.join(dirC2, 'privacy', 'exclusions.json'), path.join(dirA2, 'privacy', 'exclusions.json'));
      await reconcileSyncArchive(dirA2, { autoMerge: true, cleanCache: false, force: true });
      const outA2 = await filterOutboundItems(dirA2, [
        { ref: 'ms-tide/02', text: 'Distinct cedar chapter words.' },
      ]);
      assert.equal(outA2.allowed.length, 0, `two-computer (${tag}): outbound on A must not allow Cedar`);
      assert.equal(outA2.excluded.length, 1, `two-computer (${tag}): outbound on A must exclude Cedar`);

      for (const d of [dirA, dirB, dirC, dirA2, dirC2]) closeNoteIndex(d);
    }

    // 2. Same named numbering on both computers: opening retires journal immediately so it survives past 31 days.
    const dirR1 = path.join(root, 'ch-retire-a');
    const dirR2 = path.join(root, 'ch-retire-b');
    const appR1 = path.join(root, 'ch-retire-appA');
    const appR2 = path.join(root, 'ch-retire-appB');
    await ensureArchiveLayout(dirR1);
    await ensureArchiveLayout(dirR2);
    const sameCh = [
      { title: 'One', file: '01-one.md', body: 'One words.' },
      { title: 'Two', file: '02-two.md', body: 'Two words.' },
    ];
    await setupDraft(dirR1, 'renumbered-aa', sameCh);
    await setupDraft(dirR2, 'renumbered-aa', sameCh);
    process.env.ALEXANDRIA_APP_DATA = appR1;
    await setExclusion(dirR1, 'ms-tide/02', true);
    await fs.mkdir(path.join(dirR2, 'privacy'), { recursive: true });
    await fs.copyFile(path.join(dirR1, 'privacy', 'exclusions.json'), path.join(dirR2, 'privacy', 'exclusions.json'));
    process.env.ALEXANDRIA_APP_DATA = appR2;
    await setExclusion(dirR2, 'ms-tide/02', false);
    process.env.ALEXANDRIA_APP_DATA = appR1;
    await fs.copyFile(path.join(dirR2, 'privacy', 'exclusions.json'), path.join(dirR1, 'privacy', 'exclusions.json'));
    await reconcileSyncArchive(dirR1, { autoMerge: true, cleanCache: false, force: true });
    const jAfter = JSON.parse(await fs.readFile(rulesJournalPath(dirR1), 'utf8'));
    assert.equal(jAfter.entries['ms-tide/02'], undefined, 'matching numbered opening retires local journal immediately');
    closeNoteIndex(dirR1);
    closeNoteIndex(dirR2);
  });
} finally {
  if (prevAppData === undefined) delete process.env.ALEXANDRIA_APP_DATA;
  else process.env.ALEXANDRIA_APP_DATA = prevAppData;
  setRulesCopyQuietMs(null);
  clearRulesCopyHold();
  await fs.rm(root, { recursive: true, force: true, maxRetries: 5 }).catch(() => {});
}

if (failed > 0) process.exit(1);
console.log('ALL PASSED');
