#!/usr/bin/env node
// Sync and lookup checks:
// 1. Large arrivals into an open folder stay quick during the ten-minute hold (1,500 files).
// 2. Opening a closed parent folder or scope, or a waiting folder/file itself, releases waiting arrivals;
//    pressing open on an already-open folder or never-closed scope releases nothing waiting inside it.
// 3. Checking many earlier conversations shares one archive load across quote and note checks.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { ensureArchiveLayout, loadArchive } from '../server/archive.mjs';
import { atomicWriteFile, atomicWriteJson } from '../server/fs-atomic.mjs';
import { notesNow, takeRecentNotesWalk } from '../server/notes/moved-outside.mjs';
import {
  agentAccess,
  isFolderAllowedForAgents,
  isNoteAllowedForAgents,
  setFolderAgentAccess,
} from '../server/notes/privacy.mjs';
import { pointedAtNow, stillQuoted, tellsWithheld } from '../server/memory/as-given.mjs';
import { exclusionsForAgents, getExclusions, setExclusion } from '../server/memory/privacy.mjs';
import {
  heldExternalPaths,
  initKnownFolders,
  setExternalFolderHoldMs,
} from '../server/sync/folder-arrival.mjs';
import { settleRules } from '../server/sync/rules.mjs';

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

const root = await fs.mkdtemp(path.join(os.tmpdir(), 'ax-large-arrivals-'));

try {
  await check('large arrival of 1,500 notes stays quick during the ten-minute hold', async () => {
    const dir = path.join(root, 'large-1500');
    await ensureArchiveLayout(dir);
    await fs.mkdir(path.join(dir, 'memory', 'notes', 'Open'), { recursive: true });
    await atomicWriteFile(path.join(dir, 'memory', 'notes', 'Box', 'Closed.md'), '# Closed\n\nClosed item.\n', 'utf8');
    await setFolderAgentAccess(dir, 'Box', false);
    await atomicWriteJson(path.join(dir, '.alexandria', 'peers', 'other-mac.json'), {
      instanceId: 'darwin-other-1',
      machineId: 'darwin-other',
      computer: 'other-host-1234',
      platform: 'darwin',
      pid: 999,
      startedAt: new Date().toISOString(),
      heartbeatAt: new Date().toISOString(),
    });
    await initKnownFolders(dir);
    await exclusionsForAgents(dir);

    const openDir = path.join(dir, 'memory', 'notes', 'Open');
    for (let i = 0; i < 1500; i += 50) {
      await Promise.all(
        Array.from({ length: 50 }, (_, j) =>
          fs.writeFile(path.join(openDir, `Note-${i + j}.md`), `# Note ${i + j}\n\nArrived body ${i + j}.\n`, 'utf8')
        )
      );
    }

    // First call discovers and records all 1,500 newly arrived files.
    const first = await exclusionsForAgents(dir);
    const firstAccess = agentAccess(first);
    assert.equal(firstAccess('Open/Note-0.md', { isFolder: false }).allowed, false);
    assert.equal(firstAccess('Open/Note-1499.md', { isFolder: false }).allowed, false);
    assert.equal(firstAccess('Box/Closed.md', { isFolder: false }).allowed, false);

    // Measure repeated checks during the hold window.
    const rules = await getExclusions(dir);
    const heldTimes = [];
    const totalTimes = [];
    for (let i = 0; i < 5; i += 1) {
      await notesNow(dir);
      const walked = takeRecentNotesWalk(dir);
      const h0 = performance.now();
      const held = await heldExternalPaths(dir, rules, agentAccess(rules), walked);
      heldTimes.push(performance.now() - h0);
      assert.equal(held.files.length, 1500);

      const t0 = performance.now();
      await exclusionsForAgents(dir);
      totalTimes.push(performance.now() - t0);
    }
    const avgHeldMs = heldTimes.reduce((a, b) => a + b, 0) / heldTimes.length;
    const avgTotalMs = totalTimes.reduce((a, b) => a + b, 0) / totalTimes.length;
    assert.ok(avgHeldMs < 60, `heldExternalPaths with 1,500 arrived files too slow: ${avgHeldMs.toFixed(1)} ms`);
    assert.ok(avgTotalMs < 220, `exclusionsForAgents with 1,500 arrived files too slow: ${avgTotalMs.toFixed(1)} ms`);
  });

  await check('opening releases only what was inside a closed folder or scope, or a waiting folder/file opened itself', async () => {
    const dir = path.join(root, 'parent-release');
    await ensureArchiveLayout(dir);
    await atomicWriteFile(path.join(dir, 'memory', 'notes', 'Open', 'Base.md'), '# Base\n\nOpen.\n', 'utf8');
    await atomicWriteFile(path.join(dir, 'memory', 'notes', 'ClosedParent', 'Base.md'), '# Base\n\nClosed parent.\n', 'utf8');
    await atomicWriteFile(path.join(dir, 'memory', 'notes', 'ClosedParent', 'LockedSub', 'Keep.md'), '# Keep\n\nExplicitly closed.\n', 'utf8');
    await atomicWriteFile(path.join(dir, 'memory', 'notes', 'Box', 'Item.md'), '# Item\n\nClosed.\n', 'utf8');
    await setFolderAgentAccess(dir, 'Box', false);
    await setFolderAgentAccess(dir, 'ClosedParent', false);
    await setFolderAgentAccess(dir, 'ClosedParent/LockedSub', false);
    await atomicWriteJson(path.join(dir, '.alexandria', 'peers', 'other-mac.json'), {
      instanceId: 'darwin-other-2',
      machineId: 'darwin-other',
      computer: 'other-host-5678',
      platform: 'darwin',
      pid: 1002,
      startedAt: new Date().toISOString(),
      heartbeatAt: new Date().toISOString(),
    });

    setExternalFolderHoldMs(60_000);
    try {
      await initKnownFolders(dir);
      await exclusionsForAgents(dir);

      // (a) Pressing open on an ALREADY-OPEN folder releases NOTHING waiting inside it (subfolder or loose file).
      await atomicWriteFile(path.join(dir, 'memory', 'notes', 'Open', 'ArrivedSub', 'One.md'), '# One\n\nArrived.\n', 'utf8');
      await atomicWriteFile(path.join(dir, 'memory', 'notes', 'Open', 'Single.md'), '# Single\n\nLoose arrived file.\n', 'utf8');
      assert.equal(await isFolderAllowedForAgents(dir, 'Open/ArrivedSub'), false, 'arrived subfolder waits');
      assert.equal(await isNoteAllowedForAgents(dir, 'Open/ArrivedSub/One.md'), false);
      assert.equal(await isNoteAllowedForAgents(dir, 'Open/Single.md'), false, 'arrived loose file waits');
      await setFolderAgentAccess(dir, 'Open', true);
      assert.equal(await isFolderAllowedForAgents(dir, 'Open/ArrivedSub'), false, 'pressing open on already-open folder must not release waiting subfolder');
      assert.equal(await isNoteAllowedForAgents(dir, 'Open/ArrivedSub/One.md'), false);
      assert.equal(await isNoteAllowedForAgents(dir, 'Open/Single.md'), false, 'pressing open on already-open folder must not release waiting loose file');

      // (b) Clearing all:notes when that scope was NEVER closed releases NOTHING waiting.
      await setExclusion(dir, 'all:notes', false);
      assert.equal(await isFolderAllowedForAgents(dir, 'Open/ArrivedSub'), false, 'clearing never-closed all:notes releases nothing waiting');
      assert.equal(await isNoteAllowedForAgents(dir, 'Open/Single.md'), false);

      // (c) Opening the waiting folder or waiting file ITSELF releases it.
      await setFolderAgentAccess(dir, 'Open/ArrivedSub', true);
      assert.equal(await isFolderAllowedForAgents(dir, 'Open/ArrivedSub'), true, 'opening waiting folder itself releases it');
      assert.equal(await isNoteAllowedForAgents(dir, 'Open/ArrivedSub/One.md'), true);
      assert.equal(await isNoteAllowedForAgents(dir, 'Open/Single.md'), false, 'other waiting sibling stays held');
      await setExclusion(dir, 'note:Open/Single.md', false);
      assert.equal(await isNoteAllowedForAgents(dir, 'Open/Single.md'), true, 'opening waiting file itself releases it');

      // (d) Opening a REALLY-CLOSED parent folder releases waiting arrived subfolders inside it,
      //     while keeping explicitly closed subfolders closed.
      await atomicWriteFile(path.join(dir, 'memory', 'notes', 'ClosedParent', 'ArrivedInside', 'Two.md'), '# Two\n\nArrived inside closed parent.\n', 'utf8');
      assert.equal(await isNoteAllowedForAgents(dir, 'ClosedParent/ArrivedInside/Two.md'), false);
      await setFolderAgentAccess(dir, 'ClosedParent', true);
      assert.equal(await isFolderAllowedForAgents(dir, 'ClosedParent/ArrivedInside'), true, 'opening closed parent releases waiting subfolder inside it');
      assert.equal(await isNoteAllowedForAgents(dir, 'ClosedParent/ArrivedInside/Two.md'), true);
      assert.equal(await isNoteAllowedForAgents(dir, 'ClosedParent/LockedSub/Keep.md'), false, 'explicitly closed subfolder stays closed');

      // (e) Opening a scope that WAS really closed releases waiting arrived subfolders while keeping explicit exclusions closed.
      await setExclusion(dir, 'all:notes', true);
      await atomicWriteFile(path.join(dir, 'memory', 'notes', 'Open', 'ScopeSub', 'Four.md'), '# Four\n\nScope wait.\n', 'utf8');
      assert.equal(await isNoteAllowedForAgents(dir, 'Open/ScopeSub/Four.md'), false);
      await setExclusion(dir, 'all:notes', false);
      assert.equal(await isNoteAllowedForAgents(dir, 'Open/ScopeSub/Four.md'), true, 'opening really-closed all:notes releases arrived subfolder');
      assert.equal(await isNoteAllowedForAgents(dir, 'Box/Item.md'), false, 'explicitly closed folder stays closed');

      // (f) Settling a pre-existing settings conflict copy does not falsely release a waiting arrived file
      const curDoc = await getExclusions(dir);
      await atomicWriteJson(path.join(dir, 'privacy', 'exclusions-DESKTOP-OTHER99.json'), {
        ...curDoc,
        updated: new Date(Date.now() + 500).toISOString(),
      });
      await atomicWriteFile(path.join(dir, 'memory', 'notes', 'Open', 'DuringSettle.md'), '# Settle\n\nArrived while copy existed.\n', 'utf8');
      assert.equal(await isNoteAllowedForAgents(dir, 'Open/DuringSettle.md'), false, 'arrived file waits while pre-existing settings copy is present');
      assert.equal(await settleRules(dir), true, 'settleRules merges pre-existing copy');
      assert.equal(await isNoteAllowedForAgents(dir, 'Open/DuringSettle.md'), false, 'settling pre-existing copy does not falsely release waiting file');

      // (g) An older settings file (updated before the file arrived) does not falsely release a waiting file,
      //     nor does a subsequent local settings edit
      await atomicWriteFile(path.join(dir, 'memory', 'notes', 'Open', 'DuringOldRules.md'), '# Old\n\nArrived after older rules.\n', 'utf8');
      assert.equal(await isNoteAllowedForAgents(dir, 'Open/DuringOldRules.md'), false, 'file waits initially');
      const liveDoc = await getExclusions(dir);
      await atomicWriteJson(path.join(dir, 'privacy', 'exclusions.json'), {
        ...liveDoc,
        updated: new Date(Date.now() - 60_000).toISOString(),
      });
      assert.equal(await isNoteAllowedForAgents(dir, 'Open/DuringOldRules.md'), false, 'older settings file does not release waiting file');
      await setFolderAgentAccess(dir, 'UnrelatedClosed', false);
      assert.equal(await isNoteAllowedForAgents(dir, 'Open/DuringOldRules.md'), false, 'local settings edit after older rules still keeps file held');
    } finally {
      setExternalFolderHoldMs(null);
    }
  });

  await check('checking many earlier conversations shares one archive read across quote and note helpers', async () => {
    const dir = path.join(root, 'shared-read');
    await ensureArchiveLayout(dir);
    await atomicWriteJson(path.join(dir, 'manuscripts', 'ms-novel', 'manuscript.json'), {
      id: 'ms-novel',
      title: 'Harbor Novel',
      chapters: [{ n: 1, id: 'ms-novel/01', title: 'One', file: '01-one.md' }],
    });
    await atomicWriteFile(
      path.join(dir, 'manuscripts', 'ms-novel', '01-one.md'),
      '# One\n\nThe lantern burned steady by the quay. %%VelvetCompass stays hidden here.%%\n',
      'utf8'
    );

    let loadCalls = 0;
    let cachedPromise = null;
    const sharedLoad = () => {
      if (!cachedPromise) {
        loadCalls += 1;
        cachedPromise = loadArchive(dir, { includeBlocks: false, includeTexts: false });
      }
      return cachedPromise;
    };

    for (let i = 0; i < 20; i += 1) {
      const [kept] = await stillQuoted(
        dir,
        [{ claim: 'The lantern burned steady', evidence: [{ ref: 'ms-novel/01', quote: 'The lantern burned steady' }] }],
        sharedLoad
      );
      assert.ok(kept?.evidence?.[0]?.quote, `stillQuoted kept open quote ${i}`);

      const pointed = await pointedAtNow(dir, { ref: 'ms-novel/01', quote: 'The lantern burned steady' }, sharedLoad);
      assert.ok(pointed.quote, `pointedAtNow kept open quote ${i}`);

      const hitHidden = await tellsWithheld(dir, 'ms-novel/01', ['What about VelvetCompass?'], sharedLoad);
      assert.equal(hitHidden, true, `tellsWithheld caught hidden word ${i}`);

      const hitOpen = await tellsWithheld(dir, 'ms-novel/01', ['How does the lantern look by the quay?'], sharedLoad);
      assert.equal(hitOpen, false, `tellsWithheld allowed open question ${i}`);
    }

    assert.equal(loadCalls, 1, `expected exactly 1 archive load across 20 checks, got ${loadCalls}`);
  });
} finally {
  await fs.rm(root, { recursive: true, force: true, maxRetries: 5 }).catch(() => {});
}

console.log(`large-arrivals checks failed: ${failed}`);
process.exit(failed ? 1 : 0);
