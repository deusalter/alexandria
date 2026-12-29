#!/usr/bin/env node
// OneDrive conflict copy detection for named Mac hostnames (e.g. `<Name>-MacBook-Pro`, `<Name>'s-MacBook-Air`)
// and custom uppercase PC hostnames (e.g. `HOME-PC`, `WORKSTATION`) across manuscripts, notes, plans, and JSON/JSONL files.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { ensureArchiveLayout } from '../server/archive.mjs';
import { atomicWriteFile, atomicWriteJson } from '../server/fs-atomic.mjs';
import { startServer } from '../server/index.mjs';
import { parseConflictFilename } from '../server/sync/names.mjs';
import { reconcileSyncArchive } from '../server/sync/engine.mjs';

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

const root = await fs.mkdtemp(path.join(os.tmpdir(), 'ax-onedrive-hosts-'));
let srv = null;

try {
  await check('parseConflictFilename matches named Mac and custom uppercase PC hostnames without false positives', async () => {
    const noteSibs = ['Notes.md', 'Notes-Elenas-MacBook-Pro.md', "Notes-Elena's-MacBook-Air.md", 'Notes-MacBook-Pro.md', 'Notes-HOME-PC.md'];
    // Named Mac hostname matches even with allowAmbiguous: false (memory/notes)
    assert.equal(parseConflictFilename('Notes-Elenas-MacBook-Pro.md', noteSibs)?.matchedSibling, 'Notes.md');
    assert.equal(parseConflictFilename("Notes-Elena's-MacBook-Air.md", noteSibs)?.matchedSibling, 'Notes.md');
    // Bare Mac model and custom PC hostname stay non-matching in memory/notes (allowAmbiguous: false)
    assert.equal(parseConflictFilename('Notes-MacBook-Pro.md', noteSibs), null);
    assert.equal(parseConflictFilename('Notes-HOME-PC.md', noteSibs), null);

    // In structured dirs (allowAmbiguous: true), all of them match
    const chSibs = ['06-cold-water.md', '06-cold-water-Elenas-MacBook-Pro.md', '06-cold-water-HOME-PC.md', '06-cold-water-WORKSTATION.md', '06-cold-water-other.md'];
    assert.equal(parseConflictFilename('06-cold-water-Elenas-MacBook-Pro.md', chSibs, { allowAmbiguous: true })?.matchedSibling, '06-cold-water.md');
    assert.equal(parseConflictFilename('06-cold-water-HOME-PC.md', chSibs, { allowAmbiguous: true })?.matchedSibling, '06-cold-water.md');
    assert.equal(parseConflictFilename('06-cold-water-WORKSTATION.md', chSibs, { allowAmbiguous: true })?.matchedSibling, '06-cold-water.md');
    // Lowercase suffixes (like -other or -2) are never mistaken for custom uppercase hostnames
    assert.equal(parseConflictFilename('06-cold-water-other.md', chSibs, { allowAmbiguous: true }), null);
    assert.equal(parseConflictFilename('w-salt-2.jsonl', ['w-salt.jsonl', 'w-salt-2.jsonl'], { allowAmbiguous: true }), null);
    assert.equal(parseConflictFilename('look-a1b2c3.json', ['look.json', 'look-a1b2c3.json'], { allowAmbiguous: true }), null);
  });

  await check('manuscript chapters, plans, notes, and state.json with named Mac and custom PC hostnames surface or auto-merge', async () => {
    const dir = path.join(root, 'archive');
    await ensureArchiveLayout(dir);

    const msDir = path.join(dir, 'manuscripts', 'ms-salt');
    await fs.mkdir(path.join(msDir, 'plans'), { recursive: true });
    await atomicWriteJson(path.join(msDir, 'manuscript.json'), {
      id: 'ms-salt',
      title: 'Salt',
      kind: 'novel',
      chapters: [
        { id: 'ms-salt/01', n: 1, title: 'Quay', file: '01-quay.md' },
        { id: 'ms-salt/02', n: 2, title: 'Water', file: '02-water.md' },
      ],
    });
    await atomicWriteFile(path.join(msDir, '01-quay.md'), 'PC chapter 1.\n', 'utf8');
    await atomicWriteFile(path.join(msDir, '01-quay-Elenas-MacBook-Pro.md'), 'Mac chapter 1.\n', 'utf8');
    await atomicWriteFile(path.join(msDir, '02-water.md'), 'Mac chapter 2.\n', 'utf8');
    await atomicWriteFile(path.join(msDir, '02-water-HOME-PC.md'), 'PC chapter 2.\n', 'utf8');
    await atomicWriteFile(path.join(msDir, 'plans', '01-quay.md'), 'PC plan.\n', 'utf8');
    await atomicWriteFile(path.join(msDir, 'plans', '01-quay-HOME-PC.md'), 'Other PC plan.\n', 'utf8');

    // Note with named Mac conflict copy in memory/notes/
    await atomicWriteFile(path.join(dir, 'memory', 'notes', 'Field', 'Tide.md'), 'PC note.\n', 'utf8');
    await atomicWriteFile(path.join(dir, 'memory', 'notes', 'Field', 'Tide-Elenas-MacBook-Pro.md'), 'Mac note.\n', 'utf8');

    // state.json with custom PC hostname auto-merges cleanly
    await atomicWriteJson(path.join(dir, 'state.json'), { theme: 'proof', _rev: { theme: { seq: 10, at: 1000 } } });
    await atomicWriteJson(path.join(dir, 'state-HOME-PC.json'), { light: 'night', _rev: { light: { seq: 11, at: 2000 } } });

    const { conflicts } = await reconcileSyncArchive(dir, { autoMerge: true, cleanCache: false, force: true });
    const otherPaths = conflicts.map((c) => c.otherRelPath).sort();
    assert.deepEqual(otherPaths, [
      'manuscripts/ms-salt/01-quay-Elenas-MacBook-Pro.md',
      'manuscripts/ms-salt/02-water-HOME-PC.md',
      'manuscripts/ms-salt/plans/01-quay-HOME-PC.md',
      'memory/notes/Field/Tide-Elenas-MacBook-Pro.md',
    ]);

    // state-HOME-PC.json merged cleanly into state.json and was moved to trash
    const mergedState = JSON.parse(await fs.readFile(path.join(dir, 'state.json'), 'utf8'));
    assert.equal(mergedState.theme, 'proof');
    assert.equal(mergedState.light, 'night');
    assert.equal(await fs.stat(path.join(dir, 'state-HOME-PC.json')).then(() => true, () => false), false);

    // Notes list does not double Tide.md with Tide-Elenas-MacBook-Pro.md
    srv = await startServer({ archiveDir: dir, port: 0 });
    const res = await fetch(`http://${srv.host}:${srv.port}/api/notes/list?sync=1`, {
      headers: { 'X-Alexandria-Token': srv.token },
    });
    const list = (await res.json()).notes.map((n) => n.path);
    assert.deepEqual(list, ['Field/Tide.md']);
  });
} finally {
  if (srv) await srv.close();
  await fs.rm(root, { recursive: true, force: true, maxRetries: 5 }).catch(() => {});
}

if (failed > 0) process.exit(1);
console.log('ALL PASSED');
