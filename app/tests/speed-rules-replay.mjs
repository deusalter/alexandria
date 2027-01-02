#!/usr/bin/env node
// Verifies rules replay caching and incremental press application stay fast after
// 100 folder renames in a shared archive and after 400 folder rule changes.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { performance } from 'node:perf_hooks';
import { ensureArchiveLayout } from '../server/archive.mjs';
import { atomicWriteFile, atomicWriteJson } from '../server/fs-atomic.mjs';
import { closeNoteIndex } from '../server/notes/index-db.mjs';
import {
  evaluateAgentAccess,
  readPrivacyDoc,
  setFolderAgentAccess,
  updatePrivacyForMove,
} from '../server/notes/privacy.mjs';
import {
  appendPressesFast,
  compactPresses,
  replayIncremental,
  replayPresses,
} from '../server/sync/rules-presses.mjs';

let failed = 0;
async function check(name, fn) {
  try {
    await fn();
    console.log(`PASS ${name}`);
  } catch (err) {
    failed += 1;
    console.log(`FAIL ${name}: ${String(err?.stack || err).slice(0, 1400)}`);
  }
}

const root = await fs.mkdtemp(path.join(os.tmpdir(), 'alex-rules-speed-'));
const prevAppData = process.env.ALEXANDRIA_APP_DATA;
const appData = path.join(root, 'app-data');

try {
  process.env.ALEXANDRIA_APP_DATA = appData;

  await check('incremental replay matches full replay and stays fast after 400 presses', () => {
    const base = [];
    let stamp = 1_700_000_000_000;
    for (let i = 0; i < 400; i += 1) {
      base.push({
        op: i % 2 === 0 ? 'close' : 'allow',
        ref: `note-folder:Fold${i % 25}`,
        computer: 'comp-a',
        stamp: stamp++,
      });
    }
    const compacted = compactPresses(base);
    const baseState = replayPresses(compacted, { alreadyCompacted: true });

    const added = [
      { op: 'close', ref: 'note-folder:Fold0', computer: 'comp-a', stamp: stamp++ },
      { op: 'rename', from: 'Fold0', to: 'FoldRenamed', isFolder: true, keepOld: true, computer: 'comp-a', stamp: stamp++ },
    ];
    const t0 = performance.now();
    const fastPresses = appendPressesFast(compacted, added);
    const fastState = replayIncremental(baseState, added);
    const incMs = performance.now() - t0;

    const fullPresses = compactPresses([...compacted, ...added]);
    const fullState = replayPresses(fullPresses, { alreadyCompacted: true });
    assert.deepEqual(fastPresses, fullPresses, 'fast append must match compactPresses');
    assert.deepEqual(fastState, fullState, 'incremental replay must match full replay');
    assert.ok(incMs < 25, `incremental replay took ${incMs.toFixed(2)}ms (limit 25ms)`);
    console.log(`  incremental replay (400 presses + 2): ${incMs.toFixed(2)}ms`);
  });

  await check('100 shared-archive folder renames keep access checks and renames fast', async () => {
    const dir = path.join(root, 'renames-100');
    await ensureArchiveLayout(dir);
    await atomicWriteJson(path.join(dir, '.alexandria', 'peers', 'other.json'), { computer: 'other' });
    await atomicWriteFile(path.join(dir, 'memory', 'notes', 'F0', 'a.md'), '# A\n\nRename speed words.\n', 'utf8');
    await setFolderAgentAccess(dir, 'F0', false);

    for (let i = 0; i < 100; i += 1) {
      const from = `F${i}`;
      const to = `F${i + 1}`;
      await fs.rename(path.join(dir, 'memory', 'notes', from), path.join(dir, 'memory', 'notes', to));
      await updatePrivacyForMove(dir, from, to, true);
    }

    // Warm one read, then average 10 access checks on the unchanged file.
    const doc0 = await readPrivacyDoc(dir);
    assert.equal(evaluateAgentAccess(doc0, 'F100/a.md').allowed, false, 'F100/a.md stays set after 100 renames');

    const tCheck = performance.now();
    for (let i = 0; i < 10; i += 1) {
      const doc = await readPrivacyDoc(dir);
      assert.equal(evaluateAgentAccess(doc, 'F100/a.md').allowed, false);
    }
    const avgCheckMs = (performance.now() - tCheck) / 10;

    await fs.rename(path.join(dir, 'memory', 'notes', 'F100'), path.join(dir, 'memory', 'notes', 'F101'));
    const tRename = performance.now();
    await updatePrivacyForMove(dir, 'F100', 'F101', true);
    const renameMs = performance.now() - tRename;

    const after = await readPrivacyDoc(dir);
    assert.equal(evaluateAgentAccess(after, 'F101/a.md').allowed, false, 'F101/a.md stays set after 101st rename');

    console.log(`  100 renames: check=${avgCheckMs.toFixed(2)}ms, rename=${renameMs.toFixed(2)}ms`);
    assert.ok(avgCheckMs < 40, `access check after 100 renames took ${avgCheckMs.toFixed(2)}ms (limit 40ms)`);
    assert.ok(renameMs < 300, `101st rename took ${renameMs.toFixed(2)}ms (limit 300ms)`);
    closeNoteIndex(dir);
  });

  await check('400 folder changes keep access checks and updates fast', async () => {
    const dir = path.join(root, 'changes-400');
    await ensureArchiveLayout(dir);
    await atomicWriteFile(path.join(dir, 'memory', 'notes', 'Fold0', 'a.md'), '# A\n\nChange speed words.\n', 'utf8');

    for (let i = 0; i < 400; i += 1) {
      await setFolderAgentAccess(dir, `Fold${i % 20}`, i % 2 !== 0);
    }

    const doc0 = await readPrivacyDoc(dir);
    assert.equal(evaluateAgentAccess(doc0, 'Fold0/a.md').allowed, false, 'Fold0/a.md stays set after 400 changes');

    const tCheck = performance.now();
    for (let i = 0; i < 10; i += 1) {
      const doc = await readPrivacyDoc(dir);
      assert.equal(evaluateAgentAccess(doc, 'Fold0/a.md').allowed, false);
    }
    const avgCheckMs = (performance.now() - tCheck) / 10;

    const tChange = performance.now();
    await setFolderAgentAccess(dir, 'Fold0', false);
    const changeMs = performance.now() - tChange;

    console.log(`  400 changes: check=${avgCheckMs.toFixed(2)}ms, change=${changeMs.toFixed(2)}ms`);
    assert.ok(avgCheckMs < 40, `access check after 400 changes took ${avgCheckMs.toFixed(2)}ms (limit 40ms)`);
    assert.ok(changeMs < 250, `401st folder change took ${changeMs.toFixed(2)}ms (limit 250ms)`);
    closeNoteIndex(dir);
  });
} finally {
  if (prevAppData === undefined) delete process.env.ALEXANDRIA_APP_DATA;
  else process.env.ALEXANDRIA_APP_DATA = prevAppData;
  await fs.rm(root, { recursive: true, force: true, maxRetries: 5 }).catch(() => {});
}

console.log(`failed: ${failed}`);
process.exit(failed ? 1 : 0);
