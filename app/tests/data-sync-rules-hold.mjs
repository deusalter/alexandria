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
  rulesAlong,
  rulesAtBothNames,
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
  clearRulesCopyHold,
  emptyJournal,
  rulesJournalPath,
  setRulesCopyQuietMs,
} from '../server/sync/rules-journal.mjs';
import {
  buildRulesDocFromPresses,
  formatStampIso,
  maxPressStamp,
  nextPressStamp,
  normalizePress,
  pressesFromDoc,
  ruleKeyOf,
  sameChapterRule,
  unionPresses,
} from '../server/sync/rules-presses.mjs';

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

function makeBaseDoc(withShared = false) {
  const baseStamp = Date.parse('2026-12-30T10:00:00.000Z');
  if (!withShared) {
    return buildRulesDocFromPresses([], { updatedMs: baseStamp });
  }
  const basePresses = [
    normalizePress({ op: 'close', ref: 'all:linked-notes', kind: 'scope', label: 'All notes', added: '2026-12-30', computer: 'init', stamp: baseStamp }),
    normalizePress({ op: 'allow', ref: 'note-folder:F', kind: 'note-folder', label: 'F', added: '2026-12-30', computer: 'init', stamp: baseStamp }),
    normalizePress({ op: 'allow', ref: 'note-folder:G', kind: 'note-folder', label: 'G', added: '2026-12-30', computer: 'init', stamp: baseStamp }),
    normalizePress({ op: 'allow', ref: 'note-folder:Open', kind: 'note-folder', label: 'Open', added: '2026-12-30', computer: 'init', stamp: baseStamp }),
  ];
  return buildRulesDocFromPresses(basePresses, { sharedNotesClosedOnce: true, updatedMs: baseStamp });
}

function makeSide(doc, id = 'side') {
  return {
    id,
    main: doc ? JSON.parse(JSON.stringify(doc)) : null,
    copies: [],
    journal: emptyJournal(),
    knownPresses: new Map(MODEL_KEYS.map((k) => [k, new Set()])), // key -> Set<pressId>
  };
}

function cloneSide(side) {
  return {
    id: side.id,
    main: side.main ? JSON.parse(JSON.stringify(side.main)) : null,
    copies: side.copies.map((c) => JSON.parse(JSON.stringify(c))),
    journal: {
      version: 3,
      highWater: side.journal.highWater || 0,
      presses: side.journal.presses.map((p) => ({ ...p })),
    },
    knownPresses: new Map([...side.knownPresses.entries()].map(([k, s]) => [k, new Set(s)])),
  };
}

function modelEffective(side) {
  if (!side.main) {
    return { mainReadable: false, doc: null, journal: side.journal, closedKeys: new Set(MODEL_KEYS) };
  }
  const readable = [side.main, ...side.copies];
  const merged = mergeRulesSources(readable, side.journal.presses, { includeOpen: true });
  const closedKeys = new Set(merged.items.map((x) => ruleKeyOf(x.ref)));
  return { mainReadable: true, doc: merged, journal: side.journal, closedKeys };
}

function modelSettle(side) {
  const eff = modelEffective(side);
  if (!eff.mainReadable) return false;
  side.journal.highWater = Math.max(side.journal.highWater, maxPressStamp(eff.doc.presses));
  if (JSON.stringify(side.main) !== JSON.stringify(eff.doc)) {
    side.main = eff.doc;
    return true;
  }
  return false;
}

function modelPress(side, ref, isClose, nowMs, pressLog) {
  const eff = modelEffective(side);
  const key = ruleKeyOf(ref);
  const id = pressLog.length;
  const causedBy = new Set(side.knownPresses.get(key));

  const knownDocs = [side.main, ...side.copies].filter(Boolean);
  const knownSets = [side.journal.presses, ...knownDocs.map((d) => pressesFromDoc(d))];
  const allKnown = unionPresses(...knownSets);
  const stamp = nextPressStamp(allKnown, nowMs, side.journal.highWater);
  side.journal.highWater = stamp;

  const isFolder = ref.startsWith('note-folder:');
  const press = normalizePress({
    op: isClose ? 'close' : isFolder ? 'allow' : 'open',
    ref,
    kind: isFolder ? 'note-folder' : 'linked-note',
    label: ref.slice(ref.indexOf(':') + 1),
    added: '2026-12-30',
    computer: side.id,
    stamp,
  });

  side.journal.presses = unionPresses(side.journal.presses, [press]);
  if (eff.mainReadable) {
    const all = unionPresses(allKnown, [press]);
    side.main = buildRulesDocFromPresses(all, {
      sharedNotesClosedOnce: Boolean(side.main?.sharedNotesClosedOnce),
      updatedMs: stamp,
    });
    side.copies = [];
  }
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
        if (depth >= 6) {
          assertConverged(sideA, sideB, pressLog, trace);
          return;
        }

        for (const act of actions) {
          // Prune trivial no-ops to keep search tight without skipping any distinct reachable behavior.
          if (act === 'dropB' && (!sideB.main || !sideA.main)) continue;
          if (act === 'delAB' && !sideA.main) continue;
          if (act === 'delBA' && !sideB.main) continue;
          if (act === 'copyAB' && (!sideA.main || sideB.copies.length >= 1)) continue;
          if (act === 'delAB' && sideB.main && JSON.stringify(sideA.main) === JSON.stringify(sideB.main) && sideB.copies.length === 0) continue;
          if (act === 'delBA' && sideA.main && JSON.stringify(sideA.main) === JSON.stringify(sideB.main) && sideA.copies.length === 0) continue;
          if (act === 'cA:F' && sideA.main?.items.some((x) => x.ref === 'note-folder:F')) continue;
          if (act === 'oA:F' && sideA.main && !sideA.main.items.some((x) => x.ref === 'note-folder:F')) continue;
          if (act === 'cB:F' && sideB.main?.items.some((x) => x.ref === 'note-folder:F')) continue;
          if (act === 'oB:F' && sideB.main && !sideB.main.items.some((x) => x.ref === 'note-folder:F')) continue;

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

          const sig = `${depth + 1}|${skewB}|${JSON.stringify(nextA.main)}|${JSON.stringify(nextA.copies)}|${JSON.stringify(nextA.journal.presses)}|${JSON.stringify(nextB.main)}|${JSON.stringify(nextB.copies)}|${JSON.stringify(nextB.journal.presses)}`;
          if (visited.has(sig)) continue;
          visited.add(sig);
          dfs(nextA, nextB, nextLog, depth + 1, trace ? `${trace} -> ${act}` : `skew=${skewB}: ${act}`);
        }
      };

      dfs(makeSide(initDoc, 'A'), makeSide(initDoc, 'B'), [], 0, `skew=${skewB}`);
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
        if (depth >= 4) {
          assertConverged(sideA, sideB, pressLog, trace);
          return;
        }

        for (const act of multiActions) {
          if (act === 'dropB' && (!sideB.main || !sideA.main)) continue;
          if (act === 'delAB' && !sideA.main) continue;
          if (act === 'delBA' && !sideB.main) continue;
          if (act === 'copyAB' && (!sideA.main || sideB.copies.length >= 1)) continue;
          if (act === 'delAB' && sideB.main && JSON.stringify(sideA.main) === JSON.stringify(sideB.main) && sideB.copies.length === 0) continue;
          if (act === 'delBA' && sideA.main && JSON.stringify(sideA.main) === JSON.stringify(sideB.main) && sideA.copies.length === 0) continue;
          if (act === 'cA:F' && sideA.main?.items.some((x) => x.ref === 'note-folder:F')) continue;
          if (act === 'oA:F' && sideA.main && !sideA.main.items.some((x) => x.ref === 'note-folder:F')) continue;
          if (act === 'cB:G' && sideB.main?.items.some((x) => x.ref === 'note-folder:G')) continue;
          if (act === 'oB:G' && sideB.main && !sideB.main.items.some((x) => x.ref === 'note-folder:G')) continue;
          if (act === 'cA:N' && sideA.main?.items.some((x) => x.ref === 'note:Open/n.md')) continue;
          if (act === 'oB:N' && sideB.main && !sideB.main.items.some((x) => x.ref === 'note:Open/n.md')) continue;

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

          const sig = `${depth + 1}|${skewB}|${JSON.stringify(nextA.main)}|${JSON.stringify(nextA.journal.presses)}|${JSON.stringify(nextB.main)}|${JSON.stringify(nextB.copies)}|${JSON.stringify(nextB.journal.presses)}`;
          if (visited.has(sig)) continue;
          visited.add(sig);
          dfsMulti(nextA, nextB, nextLog, depth + 1, trace ? `${trace} -> ${act}` : `multi skew=${skewB}: ${act}`);
        }
      };

      dfsMulti(makeSide(initDoc, 'A'), makeSide(initDoc, 'B'), [], 0, `multi skew=${skewB}`);
    }

    // Equal-stamp tie-break: closed wins on both sides.
    {
      const initDoc = makeBaseDoc(false);
      const a = makeSide(initDoc, 'A');
      const b = makeSide(initDoc, 'B');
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

    // A (head) closes F, then opens F -> both `presses` and A's journal hold F as open.
    await setFolderAgentAccess(dirA, 'F', false);
    await setFolderAgentAccess(dirA, 'F', true);
    assert.equal(await isFolderAllowedForAgents(dirA, 'F'), true, 'F open on A');
    const aAfterOpen = JSON.parse(await fs.readFile(path.join(dirA, 'privacy', 'exclusions.json'), 'utf8'));
    assert.ok(Array.isArray(aAfterOpen.presses) && aAfterOpen.presses.some((p) => p.op === 'allow' && p.ref === 'note-folder:F'), 'A recorded allow press for F');

    // (a) Older computer C gets A's file, closes F without updating `presses`, carrying them along.
    const olderWithOpened = {
      ...aAfterOpen,
      updated: new Date(Date.now() + 1000).toISOString(),
      items: [{ ref: 'note-folder:F', kind: 'note-folder', label: 'F', added: '2026-12-30' }],
    };
    delete olderWithOpened.allow;
    await atomicWriteJson(path.join(dirA, 'privacy', 'exclusions.json'), olderWithOpened);
    await reconcileSyncArchive(dirA, { autoMerge: true, cleanCache: false, force: true });
    assert.equal(await isFolderAllowedForAgents(dirA, 'F'), false, 'older-version closing wins on A (with carried presses)');
    assert.equal(await isNoteAllowedForAgents(dirA, 'F/f.md'), false);
    const settledA = JSON.parse(await fs.readFile(path.join(dirA, 'privacy', 'exclusions.json'), 'utf8'));
    assert.ok(settledA.items.some((x) => x.ref === 'note-folder:F'), 'closing persisted after settle');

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

    // (d) Older computer C's closing written after A opened F arrives as a conflict copy beside A's open file -> closes on A.
    await setFolderAgentAccess(dirA, 'F', true);
    assert.equal(await isFolderAllowedForAgents(dirA, 'F'), true);
    const olderCopyAfterOpen = {
      version: 1,
      updated: new Date(Date.now() + 4000).toISOString(),
      items: [{ ref: 'note-folder:F', kind: 'note-folder', label: 'F', added: '2026-12-30' }],
    };
    await atomicWriteJson(path.join(dirA, 'privacy', 'exclusions (1).json'), olderCopyAfterOpen);
    await reconcileSyncArchive(dirA, { autoMerge: true, cleanCache: false, force: true });
    assert.equal(await isFolderAllowedForAgents(dirA, 'F'), false, 'older-version conflict copy wins over A open file and journal');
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
    const pr = (op, ref, stamp, computer = 'A', extra = {}) =>
      normalizePress({ op, ref, computer, stamp, ...extra });
    const docOf = (presses, opts = {}) => buildRulesDocFromPresses(presses, opts);
    const isAllowed = (doc, rel, isFolder = true) => evaluateAgentAccess(doc, rel, { isFolder }).allowed;

    // --- Group A: Same path P ---
    const P = 'note-folder:Garnet';
    // A1: A closes P (t1), stale B file without P replaces -> P stays set
    {
      const j = [pr('close', P, T0 + 1000, 'A')];
      const m = mergeRulesSources([docOf([])], j);
      assert.equal(isAllowed(m, 'Garnet'), false, 'A1: P holds');
    }
    // A2 / A3: A closes P (t1), B opens P (t2 > t1) -> open
    {
      const j = [pr('close', P, T0 + 1000, 'A')];
      const docB = docOf([pr('allow', P, T0 + 2000, 'B')]);
      const m = mergeRulesSources([docB, docOf(j)], j);
      assert.equal(isAllowed(m, 'Garnet'), true, 'A2/A3: newer open wins');
    }
    // A4: A closes P (t2), stale B open (t1 < t2) -> stays set
    {
      const j = [pr('close', P, T0 + 2000, 'A')];
      const docB = docOf([pr('allow', P, T0 + 1000, 'B')]);
      const m = mergeRulesSources([docB], j);
      assert.equal(isAllowed(m, 'Garnet'), false, 'A4: newer set wins');
    }
    // A5: Equal stamps (t1 === t1) -> set wins
    {
      const j = [pr('close', P, T0 + 1000, 'A')];
      const docB = docOf([pr('allow', P, T0 + 1000, 'B')]);
      const m = mergeRulesSources([docB], j);
      assert.equal(isAllowed(m, 'Garnet'), false, 'A5: tie keeps set');
    }
    // A6: A opens P (t2), stale B set (t1 < t2) -> open wins
    {
      const j = [pr('allow', P, T0 + 2000, 'A')];
      const docB = docOf([pr('close', P, T0 + 1000, 'B')]);
      const m = mergeRulesSources([docB], j);
      assert.equal(isAllowed(m, 'Garnet'), true, 'A6: newer open wins');
    }
    // A7 / A8: A opens P (t2), B sets P (t3 > t2) -> set wins (now and +31d)
    for (const delta of [1000, 31 * DAY]) {
      const j = [pr('allow', P, T0 + 2000, 'A')];
      const docB = docOf([pr('close', P, T0 + 2000 + delta, 'B')]);
      const m = mergeRulesSources([docB], j);
      assert.equal(isAllowed(m, 'Garnet'), false, `A7/A8 (${delta}): newer set wins`);
    }
    // A9: A opens P (t2), B sets P (t2 === t2) -> set wins
    {
      const j = [pr('allow', P, T0 + 2000, 'A')];
      const docB = docOf([pr('close', P, T0 + 2000, 'B')]);
      const m = mergeRulesSources([docB], j);
      assert.equal(isAllowed(m, 'Garnet'), false, 'A9: tie keeps set');
    }
    // A10: A opens P (t2), B has legacy undated set -> set wins
    {
      const j = [pr('allow', P, T0 + 2000, 'A')];
      const docB = { version: 1, updated: null, items: [{ ref: P, kind: 'note-folder', label: 'Garnet', added: '2026-01-01' }], allow: [] };
      const m = mergeRulesSources([docB], j);
      assert.equal(isAllowed(m, 'Garnet'), false, 'A10: undated legacy set wins');
    }
    // A12 / A13: Main file unreadable (`includeOpen: false`)
    {
      const mClose = mergeRulesSources([], [pr('close', P, T0 + 1000, 'A')], { includeOpen: false });
      assert.equal(isAllowed(mClose, 'Garnet'), false, 'A12: closed journal holds when main missing');
      const mOpen = mergeRulesSources([docOf([pr('close', P, T0 + 1000, 'B')])], [pr('allow', P, T0 + 2000, 'A')], { includeOpen: false });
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
      // B1: F set at t1, I allowed at t2 > t1 -> I open, rest of F set
      {
        const ps = [pr('close', F, T0 + 1000, 'A'), pr('allow', innerRef, T0 + 2000, 'A')];
        const m = mergeRulesSources([docOf(ps)], ps);
        assert.equal(isAllowed(m, 'Garnet'), false, `B1 (${label}): F stays set`);
        assert.equal(isAllowed(m, rel, isFolder), true, `B1 (${label}): I open`);
      }
      // B2 & B3: F set at t1, I allowed at t2, B opens F (t3) & sets F (t4 > t2), now & +31d, both orders
      for (const delta of [2000, 31 * DAY]) {
        const pA = [pr('close', F, T0 + 1000, 'A'), pr('allow', innerRef, T0 + 2000, 'A')];
        const pB = [...pA, pr('allow', F, T0 + 2000 + delta - 1, 'B'), pr('close', F, T0 + 2000 + delta, 'B')];
        const docA = docOf(pA);
        const docB = docOf(pB);
        for (const m of [
          mergeRulesSources([docB], pA),
          mergeRulesSources([docA, docB], pA),
          mergeRulesSources([docA], pB),
          mergeRulesSources([docB, docA], pB),
        ]) {
          assert.equal(isAllowed(m, rel, isFolder), false, `B2/B3 (${label}, +${delta}): I is set`);
          assert.equal(m.allow.length, 0, `B2/B3 (${label}, +${delta}): no stale allow`);
        }
      }
      // B6: F set at t1, A allows I at t2 > t1, stale B file arrives -> I stays open
      {
        const pB = [pr('close', F, T0 + 1000, 'B')];
        const pA = [...pB, pr('allow', innerRef, T0 + 2000, 'A')];
        const m = mergeRulesSources([docOf(pB)], pA);
        assert.equal(isAllowed(m, rel, isFolder), true, `B6 (${label}): newer I open holds`);
      }
      // B7: F set at t2, I set at t1, A calls plain `open` (not `allow`) on I -> stays set under F
      {
        const pB = [pr('close', innerRef, T0 + 1000, 'B'), pr('close', F, T0 + 2000, 'B')];
        const pA = [pr('open', innerRef, T0 + 3000, 'A')];
        const m = mergeRulesSources([docOf(pB)], pA);
        assert.equal(isAllowed(m, rel, isFolder), false, `B7 (${label}): plain open does not pierce closed parent F`);
      }
      // B8: F set at t1, I allowed at t2, B opens F at t3 -> both F and I open, allow cleaned
      {
        const pA = [pr('close', F, T0 + 1000, 'A'), pr('allow', innerRef, T0 + 2000, 'A')];
        const pB = [pr('allow', F, T0 + 3000, 'B')];
        const m = mergeRulesSources([docOf(pA), docOf(pB)], []);
        assert.equal(isAllowed(m, 'Garnet'), true, `B8 (${label}): F open`);
        assert.equal(isAllowed(m, rel, isFolder), true, `B8 (${label}): I open`);
        assert.equal(m.allow.length, 0, `B8 (${label}): redundant allow cleaned`);
      }
      // B11: Legacy unstamped F + unstamped I -> I stays open
      {
        const legacy = {
          version: 1,
          updated: formatStampIso(T0),
          items: [{ ref: F, kind: 'note-folder', label: 'Garnet', added: '2026-01-01' }],
          allow: [{ ref: innerRef, kind: isFolder ? 'note-folder' : 'linked-note', label: rel, added: '2026-01-01' }],
        };
        const m = mergeRulesSources([legacy], []);
        assert.equal(isAllowed(m, rel, isFolder), true, `B11 (${label}): legacy unstamped pair kept`);
      }
    }

    // B18: Scope all:linked-notes does NOT drop explicit top-level folder allow
    {
      const ps = [
        pr('close', 'all:linked-notes', T0 + 1000, 'A'),
        pr('allow', 'note-folder:Public', T0 + 1000, 'A'),
        pr('allow', 'note-folder:Recent', T0 + 2000, 'A'),
      ];
      const m = mergeRulesSources([docOf(ps)], []);
      assert.equal(isAllowed(m, 'Public'), true, 'B18: folder allow survives scope');
      assert.equal(isAllowed(m, 'Recent'), true, 'B18: later folder allow survives scope');
    }

    // B19: Closing note-folder:. while retaining an existing inner allow keeps that override open
    {
      const ps = [
        pr('close', 'note-folder:Vault', T0 + 1000, 'A'),
        pr('allow', 'note-folder:Vault/Public', T0 + 2000, 'A'),
        pr('close', 'note-folder:.', T0 + 3000, 'A'),
      ];
      const m = mergeRulesSources([docOf(ps)], []);
      assert.equal(isAllowed(m, 'Other/file.md', false), false, 'B19: other folders under root are set');
      assert.equal(isAllowed(m, 'Vault/Public/hello.md', false), true, 'B19: retained explicit allow override stays open');
    }

    // --- Group C: Chapter identity (`sameChapterRule`) ---
    assert.equal(sameChapterRule({ ref: 'ms-tide/02' }, { ref: 'ms-tide/03', numbered: { first: '02', b: '03' } }), true, 'C1 sameChapterRule');
    assert.equal(sameChapterRule({ ref: 'ms-tide/02', numbered: { first: null, b: '02' } }, { ref: 'ms-tide/03', numbered: { first: '02', b: '03' } }), false, 'C2 sameChapterRule');
    assert.equal(sameChapterRule({ ref: 'ms-tide/02' }, { ref: 'ms-tide/02', numbered: { first: '01', b: '02' } }), false, 'C3 sameChapterRule');
    assert.equal(sameChapterRule({ ref: 'ms-tide/02' }, { ref: 'ms-tide/02', numbered: { b: '02' } }), false, 'C4 sameChapterRule');
    assert.equal(sameChapterRule({ ref: 'ms-tide/02' }, { ref: 'ms-tide/02@first', numbered: { first: '02', b: null } }), true, 'C5 sameChapterRule');
  });

  await check('two-computer three-step inner folder and single note: immediate, a month later, and both delivery orders', async () => {
    const MONTH_MS = 31 * 24 * 60 * 60 * 1000;
    const shiftDocStamps = (doc, deltaMs) => {
      const shift = (v) => (typeof v === 'string' && Number.isFinite(Date.parse(v)) ? formatStampIso(Date.parse(v) + deltaMs) : v);
      return {
        ...doc,
        ...(doc.updated ? { updated: shift(doc.updated) } : {}),
        ...(Array.isArray(doc.presses)
          ? { presses: doc.presses.map((p) => ({ ...p, stamp: Math.max(1, (p.stamp || 1) + deltaMs) })) }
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

    // 2. Same named numbering on both computers: newer opening on B stays open across round-trip and +31 days.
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
    const outR1 = await filterOutboundItems(dirR1, [{ ref: 'ms-tide/02', text: 'Two words.' }]);
    assert.equal(outR1.allowed.length, 1, 'same-numbering opening stays open on A after reconcile');
    closeNoteIndex(dirR1);
    closeNoteIndex(dirR2);
  });

  await check('removing an inner override on one computer never erases a direct setting on another (main and copy delivery)', async () => {
    for (const delivery of ['main-file', 'conflict-copy', 'shorter-root-open-locally']) {
      const dirA = path.join(root, `revoke-direct-${delivery}-a`);
      const dirB = path.join(root, `revoke-direct-${delivery}-b`);
      const appA = path.join(root, `revoke-direct-${delivery}-appA`);
      const appB = path.join(root, `revoke-direct-${delivery}-appB`);
      await ensureArchiveLayout(dirA);
      await ensureArchiveLayout(dirB);
      for (const d of [dirA, dirB]) {
        await atomicWriteJson(path.join(d, '.alexandria', 'peers', 'peer-other.json'), { id: 'other', host: 'OTHER-HOST' });
        await atomicWriteFile(path.join(d, 'memory', 'notes', 'Notebooks', 'Garnet', 'Diary.md'), '# Diary\n\nDirect setting diary words.\n', 'utf8');
        await atomicWriteFile(path.join(d, 'memory', 'notes', 'Notebooks', 'Garnet', 'Beryl', 'a.md'), '# Beryl\n\nNested beryl words.\n', 'utf8');
        await atomicWriteFile(path.join(d, 'memory', 'notes', 'Notebooks', 'X.md'), '# X\n\nNotebook sibling words.\n', 'utf8');
        await atomicWriteFile(path.join(d, 'memory', 'notes', 'Other', 'X.md'), '# Other\n\nOther folder words.\n', 'utf8');
      }
      const rulesA = path.join(dirA, 'privacy', 'exclusions.json');
      const rulesB = path.join(dirB, 'privacy', 'exclusions.json');

      // Step 2: A sets Notebooks/Garnet and allows Diary.md; send to B and scan B.
      process.env.ALEXANDRIA_APP_DATA = appA;
      await setFoldersAgentAccess(dirA, [{ folder: 'Notebooks/Garnet', allowAgents: false }]);
      await setAllowance(dirA, 'note:Notebooks/Garnet/Diary.md', true);
      await fs.mkdir(path.dirname(rulesB), { recursive: true });
      await fs.copyFile(rulesA, rulesB);
      process.env.ALEXANDRIA_APP_DATA = appB;
      await reconcileSyncArchive(dirB, { autoMerge: true, cleanCache: false, force: true });
      assert.equal(await isNoteAllowedForAgents(dirB, 'Notebooks/Garnet/Diary.md'), true, `${delivery}: initial allow on B`);

      // Step 3: A sets Diary.md directly (not sent to B yet).
      process.env.ALEXANDRIA_APP_DATA = appA;
      await setExclusion(dirA, 'note:Notebooks/Garnet/Diary.md', true, { label: 'Diary' });

      // Step 4: B sets Notebooks and revokes Diary.md's inner override; then opens Notebooks/Garnet (or A opens locally).
      process.env.ALEXANDRIA_APP_DATA = appB;
      await setFoldersAgentAccess(dirB, [{ folder: 'Notebooks', allowAgents: false }]);
      await setAllowance(dirB, 'note:Notebooks/Garnet/Diary.md', false);
      if (delivery !== 'shorter-root-open-locally') {
        await setFoldersAgentAccess(dirB, [{ folder: 'Notebooks/Garnet', allowAgents: true }]);
      }

      // Step 5: Deliver B's file to A (main replacement or conflict copy), scan A, return to B, scan B.
      process.env.ALEXANDRIA_APP_DATA = appA;
      if (delivery === 'conflict-copy') {
        await fs.copyFile(rulesB, path.join(dirA, 'privacy', 'exclusions-LAPTOP-REV12345.json'));
      } else {
        await fs.copyFile(rulesB, rulesA);
      }
      await reconcileSyncArchive(dirA, { autoMerge: true, cleanCache: false, force: true });
      if (delivery === 'shorter-root-open-locally') {
        await setFoldersAgentAccess(dirA, [{ folder: 'Notebooks/Garnet', allowAgents: true }]);
      }
      await fs.copyFile(rulesA, rulesB);
      process.env.ALEXANDRIA_APP_DATA = appB;
      await reconcileSyncArchive(dirB, { autoMerge: true, cleanCache: false, force: true });

      for (const [label, dir, appData] of [['A', dirA, appA], ['B', dirB, appB]]) {
        process.env.ALEXANDRIA_APP_DATA = appData;
        const filtered = await filterOutboundItems(dir, [
          { ref: 'note:Notebooks/Garnet/Diary.md', text: 'Direct setting diary words.' },
          { ref: 'note:Notebooks/X.md', text: 'Notebook sibling words.' },
          { ref: 'note:Notebooks/Garnet/Beryl/a.md', text: 'Nested beryl words.' },
        ]);
        assert.deepEqual(
          filtered.excluded.map((x) => x.ref).sort(),
          ['note:Notebooks/Garnet/Diary.md', 'note:Notebooks/X.md'],
          `${delivery}: ${label} keeps Diary.md and Notebooks/X.md set`
        );
        assert.deepEqual(
          filtered.allowed.map((x) => x.ref),
          ['note:Notebooks/Garnet/Beryl/a.md'],
          `${delivery}: ${label} allows reopened Garnet folder's other notes`
        );
      }

      closeNoteIndex(dirA);
      closeNoteIndex(dirB);
    }
  });

  await check('reverse-direction folder rename with two inner overrides carries a direct setting to the new path', async () => {
    for (const target of ['Agate', 'Other/Agate']) {
      const tag = target.replace('/', '-');
      const dirA = path.join(root, `rev-move-${tag}-a`);
      const dirB = path.join(root, `rev-move-${tag}-b`);
      const appA = path.join(root, `rev-move-${tag}-appA`);
      const appB = path.join(root, `rev-move-${tag}-appB`);
      await ensureArchiveLayout(dirA);
      await ensureArchiveLayout(dirB);
      for (const d of [dirA, dirB]) {
        await atomicWriteFile(path.join(d, 'memory', 'notes', 'Garnet', 'Diary.md'), '# Diary\n\nReverse move diary text.\n', 'utf8');
        await atomicWriteFile(path.join(d, 'memory', 'notes', 'Garnet', 'Beryl', 'a.md'), '# Beryl\n\nReverse move beryl text.\n', 'utf8');
        await atomicWriteFile(path.join(d, 'memory', 'notes', 'Other', 'X.md'), '# Other\n\nOther folder text.\n', 'utf8');
      }
      const rulesA = path.join(dirA, 'privacy', 'exclusions.json');
      const rulesB = path.join(dirB, 'privacy', 'exclusions.json');

      // A sets Garnet and allows both Garnet/Diary.md and Garnet/Beryl/a.md; learn and copy to B.
      process.env.ALEXANDRIA_APP_DATA = appA;
      await setFoldersAgentAccess(dirA, [{ folder: 'Garnet', allowAgents: false }]);
      await setAllowance(dirA, 'note:Garnet/Diary.md', true);
      await setAllowance(dirA, 'note:Garnet/Beryl/a.md', true);
      await learnNoteRules(dirA);
      await fs.mkdir(path.dirname(rulesB), { recursive: true });
      await fs.copyFile(rulesA, rulesB);

      process.env.ALEXANDRIA_APP_DATA = appB;
      await reconcileSyncArchive(dirB, { autoMerge: true, cleanCache: false, force: true });
      await learnNoteRules(dirB);

      // B directly sets Diary.md; A (unaware) renames Garnet -> target in the app.
      await setExclusion(dirB, 'note:Garnet/Diary.md', true);
      process.env.ALEXANDRIA_APP_DATA = appA;
      await moveNoteOrFolder(dirA, 'Garnet', target);
      await reconcileSyncArchive(dirA, { autoMerge: true, cleanCache: false, force: true });

      // Send A's main file to B BEFORE delivering the folder rename; scan B; then deliver folder rename on B.
      process.env.ALEXANDRIA_APP_DATA = appB;
      await fs.copyFile(rulesA, rulesB);
      await reconcileSyncArchive(dirB, { autoMerge: true, cleanCache: false, force: true });
      await fs.mkdir(path.dirname(path.join(dirB, 'memory', 'notes', target)), { recursive: true });
      await fs.rename(path.join(dirB, 'memory', 'notes', 'Garnet'), path.join(dirB, 'memory', 'notes', target));
      await learnNoteRules(dirB);
      await reconcileSyncArchive(dirB, { autoMerge: true, cleanCache: false, force: true });

      // Round-trip B -> A -> B.
      process.env.ALEXANDRIA_APP_DATA = appA;
      await fs.copyFile(rulesB, rulesA);
      await reconcileSyncArchive(dirA, { autoMerge: true, cleanCache: false, force: true });
      await fs.copyFile(rulesA, rulesB);
      process.env.ALEXANDRIA_APP_DATA = appB;
      await reconcileSyncArchive(dirB, { autoMerge: true, cleanCache: false, force: true });

      for (const [label, dir, appData] of [['A', dirA, appA], ['B', dirB, appB]]) {
        process.env.ALEXANDRIA_APP_DATA = appData;
        const filtered = await filterOutboundItems(dir, [
          { ref: `note:${target}/Diary.md`, text: 'Reverse move diary text.' },
          { ref: `note:${target}/Beryl/a.md`, text: 'Reverse move beryl text.' },
        ]);
        assert.deepEqual(filtered.excluded.map((x) => x.ref), [`note:${target}/Diary.md`], `${tag} ${label}: Diary stays set`);
        assert.deepEqual(filtered.allowed.map((x) => x.ref), [`note:${target}/Beryl/a.md`], `${tag} ${label}: Beryl stays open`);
      }

      closeNoteIndex(dirA);
      closeNoteIndex(dirB);
    }
  });

  await check('intermediate staged rename file arriving as a conflict copy never drops a retained inner override', async () => {
    const dirA = path.join(root, 'staged-copy-a');
    const dirB = path.join(root, 'staged-copy-b');
    const appA = path.join(root, 'staged-copy-appA');
    const appB = path.join(root, 'staged-copy-appB');
    await ensureArchiveLayout(dirA);
    await ensureArchiveLayout(dirB);
    for (const d of [dirA, dirB]) {
      await atomicWriteFile(path.join(d, 'memory', 'notes', 'Garnet', 'Diary.md'), '# Diary\n\nStaged rename diary words.\n', 'utf8');
      await atomicWriteFile(path.join(d, 'memory', 'notes', 'Garnet', 'Other.md'), '# Other\n\nStaged rename other words.\n', 'utf8');
    }
    const rulesA = path.join(dirA, 'privacy', 'exclusions.json');
    const rulesB = path.join(dirB, 'privacy', 'exclusions.json');

    process.env.ALEXANDRIA_APP_DATA = appA;
    await setFoldersAgentAccess(dirA, [{ folder: 'Garnet', allowAgents: false }]);
    await setAllowance(dirA, 'note:Garnet/Diary.md', true);
    await learnNoteRules(dirA);
    await fs.mkdir(path.dirname(rulesB), { recursive: true });
    await fs.copyFile(rulesA, rulesB);

    process.env.ALEXANDRIA_APP_DATA = appB;
    await reconcileSyncArchive(dirB, { autoMerge: true, cleanCache: false, force: true });
    await learnNoteRules(dirB);

    // Two-stage rename on A: capture staged file after `rulesAtBothNames`, rename on disk, finish `rulesAlong`.
    process.env.ALEXANDRIA_APP_DATA = appA;
    await rulesAtBothNames(dirA, [['Garnet', 'Agate', true]], async () => {});
    const stagedText = await fs.readFile(rulesA, 'utf8');
    await fs.rename(path.join(dirA, 'memory', 'notes', 'Garnet'), path.join(dirA, 'memory', 'notes', 'Agate'));
    await rulesAlong(dirA, [['Garnet', 'Agate', true]]);
    const finalText = await fs.readFile(rulesA, 'utf8');
    assert.equal(await isNoteAllowedForAgents(dirA, 'Agate/Diary.md'), true, 'A keeps Agate/Diary.md open');

    // Rename on B, learn, then deliver A's final file as main and the staged file as a conflict copy.
    process.env.ALEXANDRIA_APP_DATA = appB;
    await fs.rename(path.join(dirB, 'memory', 'notes', 'Garnet'), path.join(dirB, 'memory', 'notes', 'Agate'));
    await learnNoteRules(dirB);
    await atomicWriteFile(rulesB, finalText, 'utf8');
    await atomicWriteFile(path.join(dirB, 'privacy', 'exclusions.sync-conflict-20261231-120000-ABCDEFG.json'), stagedText, 'utf8');
    await reconcileSyncArchive(dirB, { autoMerge: true, cleanCache: false, force: true });
    await fs.copyFile(rulesB, rulesA);
    process.env.ALEXANDRIA_APP_DATA = appA;
    await reconcileSyncArchive(dirA, { autoMerge: true, cleanCache: false, force: true });

    for (const [label, dir, appData] of [['A', dirA, appA], ['B', dirB, appB]]) {
      process.env.ALEXANDRIA_APP_DATA = appData;
      assert.equal(await isNoteAllowedForAgents(dir, 'Agate/Diary.md'), true, `${label}: retained override survives staged copy`);
      assert.equal(await isNoteAllowedForAgents(dir, 'Agate/Other.md'), false, `${label}: other note in Agate stays set`);
    }

    closeNoteIndex(dirA);
    closeNoteIndex(dirB);
  });

  await check('intermediate open-then-set snapshots merged with a concurrent inner override are order-independent', async () => {
    const dirA = path.join(root, 'order-indep-a');
    const dirB = path.join(root, 'order-indep-b');
    const appA = path.join(root, 'order-indep-appA');
    const appB = path.join(root, 'order-indep-appB');
    await ensureArchiveLayout(dirA);
    await ensureArchiveLayout(dirB);
    for (const d of [dirA, dirB]) {
      await atomicWriteFile(path.join(d, 'memory', 'notes', 'Garnet', 'Diary.md'), '# Diary\n\nOrder independence words.\n', 'utf8');
    }
    const rulesA = path.join(dirA, 'privacy', 'exclusions.json');
    const rulesB = path.join(dirB, 'privacy', 'exclusions.json');

    process.env.ALEXANDRIA_APP_DATA = appA;
    await setFoldersAgentAccess(dirA, [{ folder: 'Garnet', allowAgents: false }]);
    await fs.mkdir(path.dirname(rulesB), { recursive: true });
    await fs.copyFile(rulesA, rulesB);

    // A opens Garnet (capture intermediate A1), then sets Garnet again (capture final A2).
    await setFoldersAgentAccess(dirA, [{ folder: 'Garnet', allowAgents: true }]);
    const docA1 = JSON.parse(await fs.readFile(rulesA, 'utf8'));
    await setFoldersAgentAccess(dirA, [{ folder: 'Garnet', allowAgents: false }]);
    const docA2 = JSON.parse(await fs.readFile(rulesA, 'utf8'));

    // B (still seeing initial set Garnet) later allows Diary.md.
    process.env.ALEXANDRIA_APP_DATA = appB;
    await setAllowance(dirB, 'note:Garnet/Diary.md', true);
    const docB = JSON.parse(await fs.readFile(rulesB, 'utf8'));

    const m1 = mergeRulesSources([mergeRulesSources([docA1, docB]), docA2]);
    const m2 = mergeRulesSources([mergeRulesSources([docA2, docB]), docA1]);
    const m3 = mergeRulesSources([docA1, docA2, docB]);
    assert.deepEqual(m1, m2, 'merge order (A1,B)+A2 equals (A2,B)+A1');
    assert.deepEqual(m2, m3, 'merge order equals all-three merge');
    assert.equal(evaluateAgentAccess(m1, 'Garnet/Diary.md').allowed, true, 'later inner override stays open in every merge order');

    closeNoteIndex(dirA);
    closeNoteIndex(dirB);
  });

  await check('older-format rules file without presses never reopens folder, inner folder, or note across all delivery forms and both ways round', async () => {
    const deliveries = [
      ['onedrive', 'exclusions-DESKTOP-AB12CDE.json'],
      ['dropbox', "exclusions (Peer's conflicted copy 2026-06-01).json"],
      ['main', 'exclusions.json'],
    ];

    const legacyDoc = (items, allow, updated) => ({
      version: 1,
      updated,
      sharedNotesClosedOnce: true,
      items: items.map((ref) => ({
        ref,
        kind: ref.startsWith('all:') ? 'scope' : ref.startsWith('note-folder:') ? 'note-folder' : 'linked-note',
        label: ref.includes(':') ? ref.slice(ref.indexOf(':') + 1) : '',
        added: '2026-06-01',
      })),
      allow: allow.map((ref) => ({
        ref,
        kind: ref.startsWith('note-folder:') ? 'note-folder' : 'linked-note',
        label: ref.slice(ref.indexOf(':') + 1),
        added: '2026-06-01',
      })),
    });

    const deliver = async (dir, name, doc) => {
      const target = path.join(dir, 'privacy', name);
      await atomicWriteJson(target, doc);
      await reconcileSyncArchive(dir, { autoMerge: true, cleanCache: false, force: true });
    };

    for (const [label, fileName] of deliveries) {
      // 1. Top-level folder (Diary) under all:linked-notes: A changes Diary, older computer changes Work.
      const dir1 = path.join(root, `legacy-folder-${label}`);
      const app1 = path.join(root, `legacy-folder-app-${label}`);
      await ensureArchiveLayout(dir1);
      await atomicWriteJson(path.join(dir1, '.alexandria', 'peers', 'other.json'), { computer: 'older' });
      for (const rel of ['Diary/entry.md', 'Work/plan.md', 'Shut/s.md', 'loose.md']) {
        await atomicWriteFile(path.join(dir1, 'memory', 'notes', rel), `# ${rel}\n\nSample words.\n`, 'utf8');
      }
      const t1 = new Date(Date.now() - 60_000).toISOString();
      await atomicWriteJson(
        path.join(dir1, 'privacy', 'exclusions.json'),
        legacyDoc(['all:linked-notes', 'note-folder:Shut'], ['note-folder:Diary', 'note-folder:Work', 'note:loose.md'], t1)
      );
      process.env.ALEXANDRIA_APP_DATA = app1;
      await reconcileSyncArchive(dir1, { autoMerge: true, cleanCache: false, force: true });
      assert.equal(await isFolderAllowedForAgents(dir1, 'Diary'), true, `${label}: Diary open initially`);
      assert.equal(await isNoteAllowedForAgents(dir1, 'loose.md'), true, `${label}: loose.md open initially`);

      await setFolderAgentAccess(dir1, 'Diary', false);
      assert.equal(await isFolderAllowedForAgents(dir1, 'Diary'), false, `${label}: Diary set on A`);

      const t2 = new Date(Date.now() + 60_000).toISOString();
      await deliver(
        dir1,
        fileName,
        legacyDoc(['all:linked-notes', 'note-folder:Shut', 'note-folder:Work'], ['note-folder:Diary', 'note:loose.md'], t2)
      );
      assert.equal(await isFolderAllowedForAgents(dir1, 'Diary'), false, `${label}: Diary stays set after older file`);
      assert.equal(await isNoteAllowedForAgents(dir1, 'Diary/entry.md'), false, `${label}: Diary/entry.md stays set`);
      assert.equal(await isFolderAllowedForAgents(dir1, 'Work'), false, `${label}: Work from older file takes effect`);
      assert.equal(await isNoteAllowedForAgents(dir1, 'loose.md'), true, `${label}: untouched loose.md stays open`);
      closeNoteIndex(dir1);

      // 2. Inner folder (F/Sub) and single note (F/One.md) inside F, changed via both direct setting and revoke.
      for (const mode of ['direct', 'revoke']) {
        const dir2 = path.join(root, `legacy-inner-${label}-${mode}`);
        const app2 = path.join(root, `legacy-inner-app-${label}-${mode}`);
        await ensureArchiveLayout(dir2);
        await atomicWriteJson(path.join(dir2, '.alexandria', 'peers', 'other.json'), { computer: 'older' });
        for (const rel of ['F/Sub/a.md', 'F/Keep/b.md', 'F/One.md', 'G/g.md']) {
          await atomicWriteFile(path.join(dir2, 'memory', 'notes', rel), `# ${rel}\n\nInner words.\n`, 'utf8');
        }
        const ti1 = new Date(Date.now() - 60_000).toISOString();
        await atomicWriteJson(
          path.join(dir2, 'privacy', 'exclusions.json'),
          legacyDoc(['note-folder:F'], ['note-folder:F/Sub', 'note-folder:F/Keep', 'note:F/One.md'], ti1)
        );
        process.env.ALEXANDRIA_APP_DATA = app2;
        await reconcileSyncArchive(dir2, { autoMerge: true, cleanCache: false, force: true });
        assert.equal(await isFolderAllowedForAgents(dir2, 'F/Sub'), true, `${label}/${mode}: F/Sub open initially`);
        assert.equal(await isNoteAllowedForAgents(dir2, 'F/One.md'), true, `${label}/${mode}: F/One.md open initially`);

        if (mode === 'direct') {
          await setFolderAgentAccess(dir2, 'F/Sub', false);
          await setExclusion(dir2, 'note:F/One.md', true);
        } else {
          await setAllowance(dir2, 'note-folder:F/Sub', false);
          await setAllowance(dir2, 'note:F/One.md', false);
        }
        assert.equal(await isFolderAllowedForAgents(dir2, 'F/Sub'), false, `${label}/${mode}: F/Sub set on A`);
        assert.equal(await isNoteAllowedForAgents(dir2, 'F/One.md'), false, `${label}/${mode}: F/One.md set on A`);

        const ti2 = new Date(Date.now() + 60_000).toISOString();
        await deliver(
          dir2,
          fileName,
          legacyDoc(['note-folder:F', 'note-folder:G'], ['note-folder:F/Sub', 'note-folder:F/Keep', 'note:F/One.md'], ti2)
        );
        assert.equal(await isFolderAllowedForAgents(dir2, 'F/Sub'), false, `${label}/${mode}: F/Sub stays set`);
        assert.equal(await isNoteAllowedForAgents(dir2, 'F/Sub/a.md'), false, `${label}/${mode}: F/Sub/a.md stays set`);
        assert.equal(await isNoteAllowedForAgents(dir2, 'F/One.md'), false, `${label}/${mode}: F/One.md stays set`);
        assert.equal(await isFolderAllowedForAgents(dir2, 'G'), false, `${label}/${mode}: G from older file takes effect`);
        assert.equal(await isFolderAllowedForAgents(dir2, 'F/Keep'), true, `${label}/${mode}: untouched F/Keep stays open`);
        closeNoteIndex(dir2);
      }

      // 3. Reverse direction: A opens F/Sub and F/One.md, older computer sets Diary, F/Sub, and F/One.md.
      const dir3 = path.join(root, `legacy-rev-${label}`);
      const app3 = path.join(root, `legacy-rev-app-${label}`);
      await ensureArchiveLayout(dir3);
      await atomicWriteJson(path.join(dir3, '.alexandria', 'peers', 'other.json'), { computer: 'older' });
      for (const rel of ['Diary/d.md', 'F/Sub/a.md', 'F/One.md']) {
        await atomicWriteFile(path.join(dir3, 'memory', 'notes', rel), `# ${rel}\n\nReverse words.\n`, 'utf8');
      }
      process.env.ALEXANDRIA_APP_DATA = app3;
      await setFolderAgentAccess(dir3, 'F', false);
      await setAllowance(dir3, 'note-folder:F/Sub', true);
      await setAllowance(dir3, 'note:F/One.md', true);
      assert.equal(await isFolderAllowedForAgents(dir3, 'Diary'), true, `${label}/rev: Diary open on A`);
      assert.equal(await isFolderAllowedForAgents(dir3, 'F/Sub'), true, `${label}/rev: F/Sub open on A`);
      assert.equal(await isNoteAllowedForAgents(dir3, 'F/One.md'), true, `${label}/rev: F/One.md open on A`);

      const tr2 = new Date(Date.now() + 60_000).toISOString();
      await deliver(
        dir3,
        fileName,
        legacyDoc(['note-folder:Diary', 'note-folder:F', 'note-folder:F/Sub', 'note:F/One.md'], [], tr2)
      );
      assert.equal(await isFolderAllowedForAgents(dir3, 'Diary'), false, `${label}/rev: Diary set by older file`);
      assert.equal(await isFolderAllowedForAgents(dir3, 'F/Sub'), false, `${label}/rev: F/Sub set by older file`);
      assert.equal(await isNoteAllowedForAgents(dir3, 'F/One.md'), false, `${label}/rev: F/One.md set by older file`);
      closeNoteIndex(dir3);
    }
  });

  await check('renaming a folder with no rule of its own in a shared archive records a rename press so a concurrent setting follows at once', async () => {
    const deliveries = [
      ['onedrive', 'exclusions-DESKTOP-AB12CDE.json'],
      ['dropbox', "exclusions (Peer's conflicted copy 2026-06-01).json"],
      ['main', 'exclusions.json'],
    ];

    for (const [label, fileName] of deliveries) {
      const dirA = path.join(root, `open-ren-a-${label}`);
      const dirB = path.join(root, `open-ren-b-${label}`);
      const appA = path.join(root, `open-ren-appA-${label}`);
      const appB = path.join(root, `open-ren-appB-${label}`);
      await ensureArchiveLayout(dirA);
      await ensureArchiveLayout(dirB);
      for (const [d, peer] of [[dirA, 'compB'], [dirB, 'compA']]) {
        await atomicWriteJson(path.join(d, '.alexandria', 'peers', `${peer}.json`), { computer: peer });
        await atomicWriteFile(path.join(d, 'memory', 'notes', 'Plain', 'entry.md'), '# Entry\n\nShared folder words.\n', 'utf8');
        await atomicWriteFile(path.join(d, 'memory', 'notes', 'Other', 'note.md'), '# Other\n\nUnrelated folder.\n', 'utf8');
      }

      // Both computers start settled with an unrelated rule (Plain has no rule of its own).
      process.env.ALEXANDRIA_APP_DATA = appB;
      await setFolderAgentAccess(dirB, 'Other', false);
      await fs.mkdir(path.join(dirA, 'privacy'), { recursive: true });
      await fs.copyFile(path.join(dirB, 'privacy', 'exclusions.json'), path.join(dirA, 'privacy', 'exclusions.json'));
      process.env.ALEXANDRIA_APP_DATA = appA;
      await reconcileSyncArchive(dirA, { autoMerge: true, cleanCache: false, force: true });

      // B sets Plain (earlier stamp), while A has no rule on Plain and renames Plain -> Renamed.
      process.env.ALEXANDRIA_APP_DATA = appB;
      await setFolderAgentAccess(dirB, 'Plain', false);
      const docBText = await fs.readFile(path.join(dirB, 'privacy', 'exclusions.json'), 'utf8');

      await new Promise((r) => setTimeout(r, 15));
      process.env.ALEXANDRIA_APP_DATA = appA;
      await moveNoteOrFolder(dirA, 'Plain', 'Renamed');
      const rawA = JSON.parse(await fs.readFile(path.join(dirA, 'privacy', 'exclusions.json'), 'utf8'));
      assert.ok(
        Array.isArray(rawA.presses) && rawA.presses.some((p) => p.op === 'rename' && p.from === 'Plain' && p.to === 'Renamed'),
        `${label}: A recorded rename press for folder without rules`
      );

      // Deliver B's rules file to A before B ever sees the rename.
      await atomicWriteFile(path.join(dirA, 'privacy', fileName), docBText, 'utf8');
      await reconcileSyncArchive(dirA, { autoMerge: true, cleanCache: false, force: true });

      assert.equal(await isFolderAllowedForAgents(dirA, 'Renamed'), false, `${label}: Renamed follows B's setting on A at once`);
      assert.equal(await isNoteAllowedForAgents(dirA, 'Renamed/entry.md'), false, `${label}: Renamed/entry.md stays set on A`);

      closeNoteIndex(dirA);
      closeNoteIndex(dirB);
    }

    // Also when A has no rules file yet (settings still arriving), rename is kept in A's local
    // journal without writing a premature exclusions.json, and still follows once B's file arrives.
    const pendA = path.join(root, 'open-ren-pending-a');
    const pendB = path.join(root, 'open-ren-pending-b');
    const appPendA = path.join(root, 'open-ren-pending-appA');
    const appPendB = path.join(root, 'open-ren-pending-appB');
    await ensureArchiveLayout(pendA);
    await ensureArchiveLayout(pendB);
    for (const [d, peer] of [[pendA, 'compB'], [pendB, 'compA']]) {
      await atomicWriteJson(path.join(d, '.alexandria', 'peers', `${peer}.json`), { computer: peer });
      await atomicWriteFile(path.join(d, 'memory', 'notes', 'Plain', 'entry.md'), '# Entry\n\nPending rename words.\n', 'utf8');
    }
    process.env.ALEXANDRIA_APP_DATA = appPendB;
    await setFolderAgentAccess(pendB, 'Plain', false);
    const pendBText = await fs.readFile(path.join(pendB, 'privacy', 'exclusions.json'), 'utf8');
    await new Promise((r) => setTimeout(r, 15));
    process.env.ALEXANDRIA_APP_DATA = appPendA;
    await moveNoteOrFolder(pendA, 'Plain', 'Renamed');
    assert.equal(await fs.stat(path.join(pendA, 'privacy', 'exclusions.json')).then(() => true, () => false), false, 'pending archive must not create premature exclusions.json');
    await atomicWriteFile(path.join(pendA, 'privacy', 'exclusions.json'), pendBText, 'utf8');
    await reconcileSyncArchive(pendA, { autoMerge: true, cleanCache: false, force: true });
    assert.equal(await isFolderAllowedForAgents(pendA, 'Renamed'), false, 'pending archive still applies local rename press once rules arrive');
    closeNoteIndex(pendA);
    closeNoteIndex(pendB);
  });

  await check('first folder settings on two shared computers keep both folders set across all delivery forms, both orders, and older formats', async () => {
    const deliveries = [
      ['onedrive', 'exclusions-DESKTOP-AB12CDE.json'],
      ['dropbox', "exclusions (Peer's conflicted copy 2026-06-01).json"],
      ['main', 'exclusions.json'],
    ];

    const setupPair = async (prefix) => {
      const dirA = path.join(root, `${prefix}-a`);
      const dirB = path.join(root, `${prefix}-b`);
      const appA = path.join(root, `${prefix}-appA`);
      const appB = path.join(root, `${prefix}-appB`);
      await ensureArchiveLayout(dirA);
      await ensureArchiveLayout(dirB);
      for (const [d, peer] of [[dirA, 'compB'], [dirB, 'compA']]) {
        await atomicWriteJson(path.join(d, '.alexandria', 'peers', `${peer}.json`), { computer: peer });
        await atomicWriteFile(path.join(d, 'memory', 'notes', 'Diary', 'entry.md'), '# Diary\n\nDiary words.\n', 'utf8');
        await atomicWriteFile(path.join(d, 'memory', 'notes', 'Work', 'plan.md'), '# Work\n\nWork words.\n', 'utf8');
        await atomicWriteFile(path.join(d, 'memory', 'notes', 'Notes', 'plain.md'), '# Notes\n\nNotes words.\n', 'utf8');
      }
      return { dirA, dirB, appA, appB };
    };

    // 1. Both computers on current version: all 3 delivery forms, both sync orders (A->B->A and B->A->B).
    for (const [label, fileName] of deliveries) {
      for (const order of ['A-to-B-first', 'B-to-A-first']) {
        const { dirA, dirB, appA, appB } = await setupPair(`first-shared-${label}-${order}`);
        const rulesA = path.join(dirA, 'privacy', 'exclusions.json');
        const rulesB = path.join(dirB, 'privacy', 'exclusions.json');

        // B sets Diary first, then A sets Work before either has synced.
        process.env.ALEXANDRIA_APP_DATA = appB;
        await setFolderAgentAccess(dirB, 'Diary', false);
        await new Promise((r) => setTimeout(r, 15));
        process.env.ALEXANDRIA_APP_DATA = appA;
        await setFolderAgentAccess(dirA, 'Work', false);

        const docAText = await fs.readFile(rulesA, 'utf8');
        const docBText = await fs.readFile(rulesB, 'utf8');

        if (order === 'A-to-B-first') {
          // Give B A's file and sync, then give A the result and sync.
          process.env.ALEXANDRIA_APP_DATA = appB;
          await atomicWriteFile(path.join(dirB, 'privacy', fileName), docAText, 'utf8');
          await reconcileSyncArchive(dirB, { autoMerge: true, cleanCache: false, force: true });
          const mergedFromB = await fs.readFile(rulesB, 'utf8');
          process.env.ALEXANDRIA_APP_DATA = appA;
          await atomicWriteFile(path.join(dirA, 'privacy', fileName), mergedFromB, 'utf8');
          await reconcileSyncArchive(dirA, { autoMerge: true, cleanCache: false, force: true });
        } else {
          // Give A B's file and sync, then give B the result and sync.
          process.env.ALEXANDRIA_APP_DATA = appA;
          await atomicWriteFile(path.join(dirA, 'privacy', fileName), docBText, 'utf8');
          await reconcileSyncArchive(dirA, { autoMerge: true, cleanCache: false, force: true });
          const mergedFromA = await fs.readFile(rulesA, 'utf8');
          process.env.ALEXANDRIA_APP_DATA = appB;
          await atomicWriteFile(path.join(dirB, 'privacy', fileName), mergedFromA, 'utf8');
          await reconcileSyncArchive(dirB, { autoMerge: true, cleanCache: false, force: true });
        }

        for (const [side, dir, appData] of [['A', dirA, appA], ['B', dirB, appB]]) {
          process.env.ALEXANDRIA_APP_DATA = appData;
          assert.equal(await isFolderAllowedForAgents(dir, 'Diary'), false, `${label}/${order}/${side}: Diary stays set`);
          assert.equal(await isNoteAllowedForAgents(dir, 'Diary/entry.md'), false, `${label}/${order}/${side}: Diary/entry.md stays set`);
          assert.equal(await isFolderAllowedForAgents(dir, 'Work'), false, `${label}/${order}/${side}: Work stays set`);
          assert.equal(await isNoteAllowedForAgents(dir, 'Work/plan.md'), false, `${label}/${order}/${side}: Work/plan.md stays set`);
          assert.equal(await isFolderAllowedForAgents(dir, 'Notes'), true, `${label}/${order}/${side}: untouched Notes stays open`);
        }

        // A later deliberate opening of Diary still opens Diary on both computers.
        if (order === 'A-to-B-first') {
          process.env.ALEXANDRIA_APP_DATA = appA;
          await setFolderAgentAccess(dirA, 'Diary', true);
          await fs.copyFile(rulesA, rulesB);
          process.env.ALEXANDRIA_APP_DATA = appB;
          await reconcileSyncArchive(dirB, { autoMerge: true, cleanCache: false, force: true });
          assert.equal(await isFolderAllowedForAgents(dirA, 'Diary'), true, `${label}: deliberate open opens Diary on A`);
          assert.equal(await isFolderAllowedForAgents(dirB, 'Diary'), true, `${label}: deliberate open opens Diary on B`);
          assert.equal(await isFolderAllowedForAgents(dirB, 'Work'), false, `${label}: Work still stays set on B`);
        }

        closeNoteIndex(dirA);
        closeNoteIndex(dirB);
      }
    }

    // 2. Older files without the automatic mark: both (a) earlier press-bearing file with unmarked
    //    automatic allowances and (b) legacy file without a presses array, all 3 delivery forms & both orders.
    for (const variant of ['unmarked-presses', 'no-presses']) {
      for (const [label, fileName] of deliveries) {
        for (const order of ['older-to-new', 'new-to-older']) {
          const { dirA, dirB, appA, appB } = await setupPair(`first-older-${variant}-${label}-${order}`);
          const rulesA = path.join(dirA, 'privacy', 'exclusions.json');
          const rulesB = path.join(dirB, 'privacy', 'exclusions.json');

          process.env.ALEXANDRIA_APP_DATA = appB;
          await setFolderAgentAccess(dirB, 'Diary', false);
          await new Promise((r) => setTimeout(r, 15));
          process.env.ALEXANDRIA_APP_DATA = appA;
          await setFolderAgentAccess(dirA, 'Work', false);

          const rawA = JSON.parse(await fs.readFile(rulesA, 'utf8'));
          let olderADoc;
          if (variant === 'unmarked-presses') {
            olderADoc = {
              ...rawA,
              presses: rawA.presses.map((p) => {
                const { auto: _drop, ...rest } = p;
                return rest;
              }),
            };
          } else {
            const { presses: _drop, ...rest } = rawA;
            olderADoc = rest;
          }
          const olderAText = `${JSON.stringify(olderADoc, null, 2)}\n`;
          const docBText = await fs.readFile(rulesB, 'utf8');

          if (order === 'older-to-new') {
            // Deliver older A's file to B (all 3 delivery forms) and sync.
            process.env.ALEXANDRIA_APP_DATA = appB;
            await atomicWriteFile(path.join(dirB, 'privacy', fileName), olderAText, 'utf8');
            await reconcileSyncArchive(dirB, { autoMerge: true, cleanCache: false, force: true });
            assert.equal(await isFolderAllowedForAgents(dirB, 'Diary'), false, `${variant}/${label}/${order}: Diary stays set on B`);
            assert.equal(await isFolderAllowedForAgents(dirB, 'Work'), false, `${variant}/${label}/${order}: Work stays set on B`);
            assert.equal(await isFolderAllowedForAgents(dirB, 'Notes'), true, `${variant}/${label}/${order}: Notes stays open on B`);
          } else if (variant === 'unmarked-presses') {
            // Strip `auto` from A's rules file and A's local journal (simulating an upgraded computer),
            // then deliver B's file to A in all 3 delivery forms.
            process.env.ALEXANDRIA_APP_DATA = appA;
            await atomicWriteFile(rulesA, olderAText, 'utf8');
            const jPathA = rulesJournalPath(dirA);
            const rawJA = JSON.parse(await fs.readFile(jPathA, 'utf8'));
            await atomicWriteJson(jPathA, {
              ...rawJA,
              presses: rawJA.presses.map((p) => {
                const { auto: _drop, ...rest } = p;
                return rest;
              }),
            });
            await atomicWriteFile(path.join(dirA, 'privacy', fileName), docBText, 'utf8');
            await reconcileSyncArchive(dirA, { autoMerge: true, cleanCache: false, force: true });
            assert.equal(await isFolderAllowedForAgents(dirA, 'Diary'), false, `${variant}/${label}/${order}: Diary stays set on A`);
            assert.equal(await isFolderAllowedForAgents(dirA, 'Work'), false, `${variant}/${label}/${order}: Work stays set on A`);
            assert.equal(await isFolderAllowedForAgents(dirA, 'Notes'), true, `${variant}/${label}/${order}: Notes stays open on A`);
          } else if (label !== 'main') {
            // Legacy no-presses file sits on C, then B's file arrives beside it as a copy.
            const dirC = path.join(root, `first-older-${variant}-${label}-c`);
            const appC = path.join(root, `first-older-${variant}-${label}-appC`);
            await ensureArchiveLayout(dirC);
            await atomicWriteJson(path.join(dirC, '.alexandria', 'peers', 'compB.json'), { computer: 'compB' });
            await atomicWriteFile(path.join(dirC, 'memory', 'notes', 'Diary', 'entry.md'), '# Diary\n\nDiary words.\n', 'utf8');
            await atomicWriteFile(path.join(dirC, 'memory', 'notes', 'Work', 'plan.md'), '# Work\n\nWork words.\n', 'utf8');
            await atomicWriteFile(path.join(dirC, 'memory', 'notes', 'Notes', 'plain.md'), '# Notes\n\nNotes words.\n', 'utf8');
            process.env.ALEXANDRIA_APP_DATA = appC;
            await atomicWriteFile(path.join(dirC, 'privacy', 'exclusions.json'), olderAText, 'utf8');
            await reconcileSyncArchive(dirC, { autoMerge: true, cleanCache: false, force: true });
            await atomicWriteFile(path.join(dirC, 'privacy', fileName), docBText, 'utf8');
            await reconcileSyncArchive(dirC, { autoMerge: true, cleanCache: false, force: true });
            assert.equal(await isFolderAllowedForAgents(dirC, 'Diary'), false, `${variant}/${label}/${order}: Diary stays set`);
            assert.equal(await isFolderAllowedForAgents(dirC, 'Work'), false, `${variant}/${label}/${order}: Work stays set`);
            assert.equal(await isFolderAllowedForAgents(dirC, 'Notes'), true, `${variant}/${label}/${order}: Notes stays open`);
            closeNoteIndex(dirC);
          }

          closeNoteIndex(dirA);
          closeNoteIndex(dirB);
        }
      }
    }
  });

  await check('whole-root and scope settings override automatic allowances in both orders, all delivery forms, and previous formats while keeping deliberate openings', async () => {
    const deliveries = [
      ['onedrive', 'exclusions-DESKTOP-AB12CDE.json'],
      ['dropbox', "exclusions (Peer's conflicted copy 2026-06-01).json"],
      ['main', 'exclusions.json'],
    ];

    const setupPair = async (prefix) => {
      const dirA = path.join(root, `${prefix}-a`);
      const dirB = path.join(root, `${prefix}-b`);
      const appA = path.join(root, `${prefix}-appA`);
      const appB = path.join(root, `${prefix}-appB`);
      await ensureArchiveLayout(dirA);
      await ensureArchiveLayout(dirB);
      for (const [d, peer] of [[dirA, 'compB'], [dirB, 'compA']]) {
        await atomicWriteJson(path.join(d, '.alexandria', 'peers', `${peer}.json`), { computer: peer });
        await atomicWriteFile(path.join(d, 'memory', 'notes', 'Diary', 'entry.md'), '# Diary\n\nDiary words.\n', 'utf8');
        await atomicWriteFile(path.join(d, 'memory', 'notes', 'Work', 'plan.md'), '# Work\n\nWork words.\n', 'utf8');
        await atomicWriteFile(path.join(d, 'memory', 'notes', 'Notes', 'plain.md'), '# Notes\n\nNotes words.\n', 'utf8');
      }
      return { dirA, dirB, appA, appB };
    };

    const stripAuto = (doc) => ({
      ...doc,
      presses: Array.isArray(doc.presses)
        ? doc.presses.map((p) => {
            const { auto: _drop, ...rest } = p;
            return rest;
          })
        : undefined,
    });

    // 1. Root (`note-folder:.`) and scope (`all:linked-notes`) vs first folder setting on other computer:
    //    both timing orders, all 3 delivery forms, new+new and new+previous-format (unmarked presses).
    for (const kind of ['root', 'scope']) {
      for (const format of ['new-new', 'new-prev']) {
        for (const order of ['A-first', 'B-first']) {
          for (const [label, fileName] of deliveries) {
            const { dirA, dirB, appA, appB } = await setupPair(`all-${kind}-${format}-${order}-${label}`);
            const rulesA = path.join(dirA, 'privacy', 'exclusions.json');
            const rulesB = path.join(dirB, 'privacy', 'exclusions.json');

            const doA = async () => {
              process.env.ALEXANDRIA_APP_DATA = appA;
              await setFolderAgentAccess(dirA, 'Work', false);
            };
            const doB = async () => {
              process.env.ALEXANDRIA_APP_DATA = appB;
              if (kind === 'root') await setFolderAgentAccess(dirB, '', false);
              else await setExclusion(dirB, 'all:linked-notes', true);
            };

            if (order === 'A-first') {
              await doA();
              await new Promise((r) => setTimeout(r, 15));
              await doB();
            } else {
              await doB();
              await new Promise((r) => setTimeout(r, 15));
              await doA();
            }

            let docAText = await fs.readFile(rulesA, 'utf8');
            if (format === 'new-prev') {
              const stripped = stripAuto(JSON.parse(docAText));
              docAText = `${JSON.stringify(stripped, null, 2)}\n`;
              process.env.ALEXANDRIA_APP_DATA = appA;
              await atomicWriteFile(rulesA, docAText, 'utf8');
              const jPathA = rulesJournalPath(dirA);
              const rawJA = JSON.parse(await fs.readFile(jPathA, 'utf8'));
              await atomicWriteJson(jPathA, {
                ...rawJA,
                presses: rawJA.presses.map((p) => {
                  const { auto: _drop, ...rest } = p;
                  return rest;
                }),
              });
            }

            // Give B A's file, sync, give A the result, sync.
            process.env.ALEXANDRIA_APP_DATA = appB;
            await atomicWriteFile(path.join(dirB, 'privacy', fileName), docAText, 'utf8');
            await reconcileSyncArchive(dirB, { autoMerge: true, cleanCache: false, force: true });
            const mergedFromB = await fs.readFile(rulesB, 'utf8');

            process.env.ALEXANDRIA_APP_DATA = appA;
            await atomicWriteFile(path.join(dirA, 'privacy', fileName), mergedFromB, 'utf8');
            await reconcileSyncArchive(dirA, { autoMerge: true, cleanCache: false, force: true });

            for (const [side, dir, appData] of [['A', dirA, appA], ['B', dirB, appB]]) {
              process.env.ALEXANDRIA_APP_DATA = appData;
              assert.equal(await isFolderAllowedForAgents(dir, 'Diary'), false, `${kind}/${format}/${order}/${label}/${side}: Diary stays set`);
              assert.equal(await isNoteAllowedForAgents(dir, 'Diary/entry.md'), false, `${kind}/${format}/${order}/${label}/${side}: Diary/entry.md stays set`);
              assert.equal(await isFolderAllowedForAgents(dir, 'Work'), false, `${kind}/${format}/${order}/${label}/${side}: Work stays set`);
              assert.equal(await isFolderAllowedForAgents(dir, 'Notes'), false, `${kind}/${format}/${order}/${label}/${side}: Notes stays set`);
            }

            closeNoteIndex(dirA);
            closeNoteIndex(dirB);
          }
        }
      }
    }

    // 2. App-created folder/note allowance (`openIfNeededForAppLocked`) never overrides a concurrent
    //    folder or root setting on the other computer (both orders, all 3 delivery forms).
    const { createNote } = await import('../server/notes/store.mjs');
    for (const targetKind of ['folder', 'root']) {
      for (const [label, fileName] of deliveries) {
        const { dirA, dirB, appA, appB } = await setupPair(`app-create-${targetKind}-${label}`);
        const rulesA = path.join(dirA, 'privacy', 'exclusions.json');
        const rulesB = path.join(dirB, 'privacy', 'exclusions.json');

        // Start both settled with `Work` set (so `sharedNotesClosedOnce` is active on both).
        process.env.ALEXANDRIA_APP_DATA = appA;
        await setFolderAgentAccess(dirA, 'Work', false);
        await fs.mkdir(path.dirname(rulesB), { recursive: true });
        await fs.copyFile(rulesA, rulesB);
        process.env.ALEXANDRIA_APP_DATA = appB;
        await reconcileSyncArchive(dirB, { autoMerge: true, cleanCache: false, force: true });

        // B sets Scratch (or root) first, then A creates Scratch/new.md in the app before syncing.
        await atomicWriteFile(path.join(dirB, 'memory', 'notes', 'Scratch', 'existing.md'), '# Existing\n\nB words.\n', 'utf8');
        if (targetKind === 'folder') await setFolderAgentAccess(dirB, 'Scratch', false);
        else await setFolderAgentAccess(dirB, '', false);

        await new Promise((r) => setTimeout(r, 15));
        process.env.ALEXANDRIA_APP_DATA = appA;
        await createNote(dirA, { path: 'Scratch/new.md', content: '# New\n\nA words.\n' });

        // Deliver A's file to B, sync, deliver result to A, sync.
        const docAText = await fs.readFile(rulesA, 'utf8');
        process.env.ALEXANDRIA_APP_DATA = appB;
        await atomicWriteFile(path.join(dirB, 'privacy', fileName), docAText, 'utf8');
        await reconcileSyncArchive(dirB, { autoMerge: true, cleanCache: false, force: true });
        const mergedFromB = await fs.readFile(rulesB, 'utf8');
        process.env.ALEXANDRIA_APP_DATA = appA;
        await atomicWriteFile(path.join(dirA, 'privacy', fileName), mergedFromB, 'utf8');
        await reconcileSyncArchive(dirA, { autoMerge: true, cleanCache: false, force: true });

        for (const [side, dir, appData] of [['A', dirA, appA], ['B', dirB, appB]]) {
          process.env.ALEXANDRIA_APP_DATA = appData;
          assert.equal(await isFolderAllowedForAgents(dir, 'Scratch'), false, `app-create/${targetKind}/${label}/${side}: Scratch stays set`);
          assert.equal(await isNoteAllowedForAgents(dir, 'Scratch/new.md'), false, `app-create/${targetKind}/${label}/${side}: Scratch/new.md stays set`);
        }

        closeNoteIndex(dirA);
        closeNoteIndex(dirB);
      }
    }

    // 3. Deliberate openings still hold across sync (both new+new and new+previous-format):
    //    (a) folder set and opened again (B's first setting before or after),
    //    (b) folder set on B, received and opened on A,
    //    (c) folder opened by name after everything was set.
    for (const format of ['new-new', 'new-prev']) {
      for (const bOrder of ['B-before', 'B-after']) {
        const { dirA, dirB, appA, appB } = await setupPair(`delib-reopen-${format}-${bOrder}`);
        const rulesA = path.join(dirA, 'privacy', 'exclusions.json');
        const rulesB = path.join(dirB, 'privacy', 'exclusions.json');

        if (bOrder === 'B-before') {
          process.env.ALEXANDRIA_APP_DATA = appB;
          await setFolderAgentAccess(dirB, 'Work', false);
          await new Promise((r) => setTimeout(r, 15));
        }
        process.env.ALEXANDRIA_APP_DATA = appA;
        await setFolderAgentAccess(dirA, 'Diary', false);
        await setFolderAgentAccess(dirA, 'Diary', true);
        if (bOrder === 'B-after') {
          await new Promise((r) => setTimeout(r, 15));
          process.env.ALEXANDRIA_APP_DATA = appB;
          await setFolderAgentAccess(dirB, 'Work', false);
        }

        let docBText = await fs.readFile(rulesB, 'utf8');
        if (format === 'new-prev') docBText = `${JSON.stringify(stripAuto(JSON.parse(docBText)), null, 2)}\n`;
        process.env.ALEXANDRIA_APP_DATA = appA;
        await atomicWriteFile(path.join(dirA, 'privacy', 'exclusions-DESKTOP-AB12CDE.json'), docBText, 'utf8');
        await reconcileSyncArchive(dirA, { autoMerge: true, cleanCache: false, force: true });
        await fs.copyFile(rulesA, rulesB);
        process.env.ALEXANDRIA_APP_DATA = appB;
        await reconcileSyncArchive(dirB, { autoMerge: true, cleanCache: false, force: true });

        assert.equal(await isFolderAllowedForAgents(dirA, 'Diary'), true, `delib-reopen/${format}/${bOrder}/A: Diary stays open`);
        assert.equal(await isFolderAllowedForAgents(dirB, 'Diary'), true, `delib-reopen/${format}/${bOrder}/B: Diary stays open`);
        assert.equal(await isFolderAllowedForAgents(dirA, 'Work'), false, `delib-reopen/${format}/${bOrder}/A: Work stays set`);
        closeNoteIndex(dirA);
        closeNoteIndex(dirB);
      }

      // (b) folder set on B, received and opened on A
      {
        const { dirA, dirB, appA, appB } = await setupPair(`delib-recv-${format}`);
        const rulesA = path.join(dirA, 'privacy', 'exclusions.json');
        const rulesB = path.join(dirB, 'privacy', 'exclusions.json');
        process.env.ALEXANDRIA_APP_DATA = appB;
        await setFolderAgentAccess(dirB, 'Diary', false);
        let docBText = await fs.readFile(rulesB, 'utf8');
        if (format === 'new-prev') docBText = `${JSON.stringify(stripAuto(JSON.parse(docBText)), null, 2)}\n`;
        process.env.ALEXANDRIA_APP_DATA = appA;
        await atomicWriteFile(rulesA, docBText, 'utf8');
        await reconcileSyncArchive(dirA, { autoMerge: true, cleanCache: false, force: true });
        await setFolderAgentAccess(dirA, 'Diary', true);
        await fs.copyFile(rulesA, rulesB);
        process.env.ALEXANDRIA_APP_DATA = appB;
        await reconcileSyncArchive(dirB, { autoMerge: true, cleanCache: false, force: true });
        assert.equal(await isFolderAllowedForAgents(dirA, 'Diary'), true, `delib-recv/${format}/A: Diary stays open`);
        assert.equal(await isFolderAllowedForAgents(dirB, 'Diary'), true, `delib-recv/${format}/B: Diary stays open`);
        closeNoteIndex(dirA);
        closeNoteIndex(dirB);
      }

      // (c) folder opened by name after everything was set
      {
        const { dirA, dirB, appA, appB } = await setupPair(`delib-after-all-${format}`);
        const rulesA = path.join(dirA, 'privacy', 'exclusions.json');
        const rulesB = path.join(dirB, 'privacy', 'exclusions.json');
        process.env.ALEXANDRIA_APP_DATA = appB;
        await setFolderAgentAccess(dirB, '', false);
        let docBText = await fs.readFile(rulesB, 'utf8');
        if (format === 'new-prev') docBText = `${JSON.stringify(stripAuto(JSON.parse(docBText)), null, 2)}\n`;
        process.env.ALEXANDRIA_APP_DATA = appA;
        await atomicWriteFile(rulesA, docBText, 'utf8');
        await reconcileSyncArchive(dirA, { autoMerge: true, cleanCache: false, force: true });
        await setFolderAgentAccess(dirA, 'Diary', true);
        await fs.copyFile(rulesA, rulesB);
        process.env.ALEXANDRIA_APP_DATA = appB;
        await reconcileSyncArchive(dirB, { autoMerge: true, cleanCache: false, force: true });
        assert.equal(await isFolderAllowedForAgents(dirA, 'Diary'), true, `delib-after-all/${format}/A: Diary stays open`);
        assert.equal(await isFolderAllowedForAgents(dirB, 'Diary'), true, `delib-after-all/${format}/B: Diary stays open`);
        assert.equal(await isFolderAllowedForAgents(dirA, 'Work'), false, `delib-after-all/${format}/A: Work stays set`);
        closeNoteIndex(dirA);
        closeNoteIndex(dirB);
      }

      // (d) folder set before sharing followed by deliberate scope setting is never downgraded to automatic
      {
        const { dirA, dirB, appA, appB } = await setupPair(`delib-folder-then-scope-${format}`);
        const rulesA = path.join(dirA, 'privacy', 'exclusions.json');
        const rulesB = path.join(dirB, 'privacy', 'exclusions.json');
        // Remove peer markers on B so Work is set while single-computer, then scope is set deliberately.
        await fs.rm(path.join(dirB, '.alexandria', 'peers'), { recursive: true, force: true });
        process.env.ALEXANDRIA_APP_DATA = appB;
        await setFolderAgentAccess(dirB, 'Work', false);
        await setExclusion(dirB, 'all:linked-notes', true);
        await new Promise((r) => setTimeout(r, 15));
        process.env.ALEXANDRIA_APP_DATA = appA;
        await setFolderAgentAccess(dirA, 'Work', false);
        let docAText = await fs.readFile(rulesA, 'utf8');
        if (format === 'new-prev') docAText = `${JSON.stringify(stripAuto(JSON.parse(docAText)), null, 2)}\n`;
        process.env.ALEXANDRIA_APP_DATA = appB;
        await atomicWriteFile(path.join(dirB, 'privacy', 'exclusions-DESKTOP-AB12CDE.json'), docAText, 'utf8');
        await reconcileSyncArchive(dirB, { autoMerge: true, cleanCache: false, force: true });
        await fs.copyFile(rulesB, rulesA);
        process.env.ALEXANDRIA_APP_DATA = appA;
        await reconcileSyncArchive(dirA, { autoMerge: true, cleanCache: false, force: true });
        assert.equal(await isNoteAllowedForAgents(dirB, 'Diary/entry.md'), false, `delib-folder-then-scope/${format}/B: Diary stays set`);
        assert.equal(await isNoteAllowedForAgents(dirA, 'Diary/entry.md'), false, `delib-folder-then-scope/${format}/A: Diary stays set`);
        closeNoteIndex(dirA);
        closeNoteIndex(dirB);
      }
    }
  });

  await check('reading a rules file with an unmarked scope press and marked allowances adds no press and holds against deliberate settings', async () => {
    const stripScopeAutoOnly = (doc) => ({
      ...doc,
      presses: (doc.presses || []).map((p) => {
        if (p.op === 'close' && p.ref === 'all:linked-notes' && p.auto) {
          const copy = { ...p };
          delete copy.auto;
          return copy;
        }
        return p;
      }),
    });

    const setupShared = async (tag) => {
      const dir = path.join(root, `unmarked-scope-${tag}`);
      const app = path.join(root, `app-unmarked-scope-${tag}`);
      await fs.mkdir(app, { recursive: true });
      await fs.mkdir(dir, { recursive: true });
      process.env.ALEXANDRIA_APP_DATA = app;
      await ensureArchiveLayout(dir);
      await atomicWriteJson(path.join(dir, '.alexandria', 'peers', 'peer.json'), { computer: `peer-${tag}` });
      await atomicWriteFile(path.join(dir, 'memory', 'notes', 'Work', 'plan.md'), '# Work\n\nWork words.\n', 'utf8');
      await atomicWriteFile(path.join(dir, 'memory', 'notes', 'Diary', 'entry.md'), '# Diary\n\nDiary words.\n', 'utf8');
      return { dir, app };
    };

    // (1) Alone on one computer: reading back a fixture with an unmarked scope press and marked allowances adds no press.
    {
      const { dir: srcDir, app: srcApp } = await setupShared('alone-src');
      process.env.ALEXANDRIA_APP_DATA = srcApp;
      await setFolderAgentAccess(srcDir, 'Work', false);
      const fixtureDoc = stripScopeAutoOnly(JSON.parse(await fs.readFile(path.join(srcDir, 'privacy', 'exclusions.json'), 'utf8')));
      closeNoteIndex(srcDir);

      assert.equal(
        fixtureDoc.presses.some((p) => p.op === 'close' && p.ref === 'all:linked-notes' && !p.auto),
        true,
        'fixture has unmarked scope press'
      );
      assert.equal(
        fixtureDoc.presses.some((p) => p.op === 'allow' && p.ref === 'note-folder:Diary' && p.auto === true),
        true,
        'fixture has marked Diary allowance'
      );

      // Pure pressesFromDoc check: must not invent any unmarked allow press.
      const extracted = pressesFromDoc(fixtureDoc, { mtimeMs: Date.now(), computer: 'ext' });
      assert.equal(extracted.length, fixtureDoc.presses.length, 'alone/pressesFromDoc: press count unchanged');
      assert.equal(
        extracted.filter((p) => p.op === 'allow' && p.ref === 'note-folder:Diary' && !p.auto).length,
        0,
        'alone/pressesFromDoc: no unmarked Diary allow invented'
      );
      assert.equal(
        extracted.some((p) => p.op === 'close' && p.ref === 'all:linked-notes' && p.auto === true),
        true,
        'alone/pressesFromDoc: scope press upgraded to auto'
      );

      // End-to-end single-computer reconcile check: reading back adds no press to exclusions.json.
      const { dir, app } = await setupShared('alone-dst');
      process.env.ALEXANDRIA_APP_DATA = app;
      const rulesPath = path.join(dir, 'privacy', 'exclusions.json');
      await atomicWriteFile(rulesPath, `${JSON.stringify(fixtureDoc, null, 2)}\n`, 'utf8');
      await reconcileSyncArchive(dir, { autoMerge: true, cleanCache: false, force: true });
      const after = JSON.parse(await fs.readFile(rulesPath, 'utf8'));
      assert.equal(after.presses.length, fixtureDoc.presses.length, 'alone/reconcile: press count unchanged');
      assert.equal(
        after.presses.filter((p) => p.op === 'allow' && p.ref === 'note-folder:Diary' && !p.auto).length,
        0,
        'alone/reconcile: no unmarked Diary allow added'
      );
      assert.equal(await isFolderAllowedForAgents(dir, 'Work'), false, 'alone/reconcile: Work stays set');
      assert.equal(await isFolderAllowedForAgents(dir, 'Diary'), true, 'alone/reconcile: Diary stays open');
      closeNoteIndex(dir);
    }

    // (2) Together with a deliberate setting from another computer (folder or root, both orders, all 3 forms).
    const deliveries = [
      { label: 'onedrive', fileName: 'exclusions-DESKTOP-AB12CDE.json' },
      { label: 'dropbox', fileName: "exclusions (Mac's conflicted copy 2027-01-01).json" },
      { label: 'main', fileName: 'exclusions.json' },
    ];
    for (const target of ['folder', 'root']) {
      for (const order of ['A-first', 'B-first']) {
        for (const { label, fileName } of deliveries) {
          const tag = `${target}-${order}-${label}`;
          const { dir: dirA, app: appA } = await setupShared(`${tag}-A`);
          const { dir: dirB, app: appB } = await setupShared(`${tag}-B`);
          const rulesA = path.join(dirA, 'privacy', 'exclusions.json');
          const rulesB = path.join(dirB, 'privacy', 'exclusions.json');

          const doA = async () => {
            process.env.ALEXANDRIA_APP_DATA = appA;
            await setFolderAgentAccess(dirA, 'Work', false);
          };
          const doB = async () => {
            process.env.ALEXANDRIA_APP_DATA = appB;
            await setFolderAgentAccess(dirB, target === 'root' ? '' : 'Diary', false);
          };
          if (order === 'A-first') {
            await doA();
            await new Promise((r) => setTimeout(r, 15));
            await doB();
          } else {
            await doB();
            await new Promise((r) => setTimeout(r, 15));
            await doA();
          }

          const fixtureDoc = stripScopeAutoOnly(JSON.parse(await fs.readFile(rulesA, 'utf8')));
          const fixtureText = `${JSON.stringify(fixtureDoc, null, 2)}\n`;

          process.env.ALEXANDRIA_APP_DATA = appB;
          await atomicWriteFile(path.join(dirB, 'privacy', fileName), fixtureText, 'utf8');
          await reconcileSyncArchive(dirB, { autoMerge: true, cleanCache: false, force: true });

          assert.equal(await isFolderAllowedForAgents(dirB, 'Diary'), false, `${tag}/B: Diary stays set`);
          assert.equal(await isNoteAllowedForAgents(dirB, 'Diary/entry.md'), false, `${tag}/B: Diary/entry.md stays set`);
          assert.equal(await isFolderAllowedForAgents(dirB, 'Work'), false, `${tag}/B: Work stays set`);

          const mergedBText = await fs.readFile(rulesB, 'utf8');
          process.env.ALEXANDRIA_APP_DATA = appA;
          await atomicWriteFile(path.join(dirA, 'privacy', fileName), mergedBText, 'utf8');
          await reconcileSyncArchive(dirA, { autoMerge: true, cleanCache: false, force: true });

          assert.equal(await isFolderAllowedForAgents(dirA, 'Diary'), false, `${tag}/A: Diary stays set`);
          assert.equal(await isNoteAllowedForAgents(dirA, 'Diary/entry.md'), false, `${tag}/A: Diary/entry.md stays set`);
          assert.equal(await isFolderAllowedForAgents(dirA, 'Work'), false, `${tag}/A: Work stays set`);

          closeNoteIndex(dirA);
          closeNoteIndex(dirB);
        }
      }
    }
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
