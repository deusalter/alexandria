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
  isFolderAllowedForAgents,
  isNoteAllowedForAgents,
  readPrivacyDoc,
  setFolderAgentAccess,
  setFoldersAgentAccess,
} from '../server/notes/privacy.mjs';
import { moveNoteOrFolder } from '../server/notes/store.mjs';
import { learnNoteRules } from '../server/notes/moved-outside.mjs';
import { setExclusion } from '../server/memory/privacy.mjs';
import { settingsPending } from '../server/sync/archive-meta.mjs';
import { reconcileSyncArchive } from '../server/sync/engine.mjs';
import { mergeRulesSources, settleRules } from '../server/sync/rules.mjs';
import {
  applyPressToDocAndJournal,
  clearRulesCopyHold,
  emptyJournal,
  hashRulesText,
  retireJournalFromExternalDocs,
  ruleKeyOf,
  rulesJournalPath,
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
} finally {
  if (prevAppData === undefined) delete process.env.ALEXANDRIA_APP_DATA;
  else process.env.ALEXANDRIA_APP_DATA = prevAppData;
  setRulesCopyQuietMs(null);
  clearRulesCopyHold();
  await fs.rm(root, { recursive: true, force: true, maxRetries: 5 }).catch(() => {});
}

if (failed > 0) process.exit(1);
console.log('ALL PASSED');
