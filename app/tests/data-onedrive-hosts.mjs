#!/usr/bin/env node
// OneDrive conflict copy detection for named Mac hostnames (e.g. `<Name>-MacBook-Pro`, `<Name>'s-MacBook-Air`)
// and custom uppercase PC hostnames (e.g. `HOME-PC`, `WORKSTATION`) across manuscripts, notes, plans, and JSON/JSONL files,
// while keeping distinct user notes (`Setup-new-MacBook-Pro.md`, `How-to-buy-a-MacBook-Pro.md`) and listed chapters untouched.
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
  await check('parseConflictFilename keeps named Mac and custom PC hostnames ambiguous until verified', async () => {
    const noteSibs = [
      'Setup.md', 'Setup-new-MacBook-Pro.md',
      'How-to-buy.md', 'How-to-buy-a-MacBook-Pro.md',
      'Notes.md', 'Notes-Elenas-MacBook-Pro.md', "Notes-Elena's-MacBook-Air.md", 'Notes-MacBook-Pro.md', 'Notes-HOME-PC.md',
    ];
    // Name alone never hides user notes under default allowAmbiguous: false
    assert.equal(parseConflictFilename('Setup-new-MacBook-Pro.md', noteSibs), null);
    assert.equal(parseConflictFilename('How-to-buy-a-MacBook-Pro.md', noteSibs), null);
    assert.equal(parseConflictFilename('Notes-Elenas-MacBook-Pro.md', noteSibs), null);
    assert.equal(parseConflictFilename('Notes-MacBook-Pro.md', noteSibs), null);
    assert.equal(parseConflictFilename('Notes-HOME-PC.md', noteSibs), null);

    // Under allowAmbiguous: true, named Mac, bare Mac, and custom uppercase PC hostnames match their sibling
    const chSibs = ['06-cold-water.md', '06-cold-water-Elenas-MacBook-Pro.md', '06-cold-water-MacBook-Pro.md', '06-cold-water-HOME-PC.md', '06-cold-water-WORKSTATION.md', '06-cold-water-other.md'];
    assert.equal(parseConflictFilename('06-cold-water-Elenas-MacBook-Pro.md', chSibs, { allowAmbiguous: true })?.matchedSibling, '06-cold-water.md');
    assert.equal(parseConflictFilename('06-cold-water-MacBook-Pro.md', chSibs, { allowAmbiguous: true })?.matchedSibling, '06-cold-water.md');
    assert.equal(parseConflictFilename('06-cold-water-HOME-PC.md', chSibs, { allowAmbiguous: true })?.matchedSibling, '06-cold-water.md');
    assert.equal(parseConflictFilename('06-cold-water-WORKSTATION.md', chSibs, { allowAmbiguous: true })?.matchedSibling, '06-cold-water.md');
    // Lowercase suffixes never match custom uppercase hostnames
    assert.equal(parseConflictFilename('06-cold-water-other.md', chSibs, { allowAmbiguous: true }), null);
    assert.equal(parseConflictFilename('w-salt-2.jsonl', ['w-salt.jsonl', 'w-salt-2.jsonl'], { allowAmbiguous: true }), null);
    assert.equal(parseConflictFilename('look-a1b2c3.json', ['look.json', 'look-a1b2c3.json'], { allowAmbiguous: true }), null);
  });

  await check('notes distinguish real OneDrive versions (shared text, empty pair, or known peer) from separate user notes', async () => {
    const dir = path.join(root, 'notes-archive');
    await ensureArchiveLayout(dir);

    // 1. Distinct user notes whose names end in MacBook-Pro -> BOTH must stay in the notes list, 0 conflicts
    await atomicWriteFile(path.join(dir, 'memory', 'notes', 'Guides', 'Setup.md'), '# Setup\n\nGeneral checklist for desks and backups.\n', 'utf8');
    await atomicWriteFile(path.join(dir, 'memory', 'notes', 'Guides', 'Setup-new-MacBook-Pro.md'), '# New Laptop Migration\n\nTransfer SSH keys and brew bundle.\n', 'utf8');
    await atomicWriteFile(path.join(dir, 'memory', 'notes', 'Guides', 'How-to-buy.md'), 'Compare warranty terms and repairability.\n', 'utf8');
    await atomicWriteFile(path.join(dir, 'memory', 'notes', 'Guides', 'How-to-buy-a-MacBook-Pro.md'), 'Pick 32GB memory and matte display.\n', 'utf8');

    // 2. Real OneDrive conflict copy sharing start / lines -> surfaced as conflict, hidden from notes list
    await atomicWriteFile(path.join(dir, 'memory', 'notes', 'Field', 'Tide.md'), '# Tide\n\nHigh water at six.\nPC evening edit.\n', 'utf8');
    await atomicWriteFile(path.join(dir, 'memory', 'notes', 'Field', 'Tide-Elenas-MacBook-Pro.md'), '# Tide\n\nHigh water at six.\nMac evening edit.\n', 'utf8');

    // 3. Two empty files with OneDrive Mac suffix -> treated as identical copy (cleaned to trash, not doubled)
    await atomicWriteFile(path.join(dir, 'memory', 'notes', 'Field', 'Blank.md'), '', 'utf8');
    await atomicWriteFile(path.join(dir, 'memory', 'notes', 'Field', 'Blank-Elenas-MacBook-Pro.md'), '', 'utf8');

    // 4. Completely rewritten copy from a known peer machine in `.alexandria/peers/` -> surfaced as conflict
    await fs.mkdir(path.join(dir, '.alexandria', 'peers'), { recursive: true });
    await atomicWriteJson(path.join(dir, '.alexandria', 'peers', 'Studio-MacBook-Air-999-abc.json'), {
      instanceId: 'Studio-MacBook-Air-999-abc',
      machineId: 'Studio-MacBook-Air',
      pid: 999,
      startedAt: new Date().toISOString(),
      heartbeatAt: new Date().toISOString(),
    });
    await atomicWriteFile(path.join(dir, 'memory', 'notes', 'Field', 'Sketch.md'), 'Original draft from PC.\n', 'utf8');
    await atomicWriteFile(path.join(dir, 'memory', 'notes', 'Field', 'Sketch-Studio-MacBook-Air.md'), 'Total rewrite from the known Mac peer.\n', 'utf8');

    const { conflicts } = await reconcileSyncArchive(dir, { autoMerge: true, cleanCache: false, force: true });
    assert.deepEqual(
      conflicts.map((c) => c.otherRelPath).sort(),
      [
        'memory/notes/Field/Sketch-Studio-MacBook-Air.md',
        'memory/notes/Field/Tide-Elenas-MacBook-Pro.md',
      ]
    );
    // Identical empty copy was cleaned up to trash
    assert.equal(await fs.stat(path.join(dir, 'memory', 'notes', 'Field', 'Blank-Elenas-MacBook-Pro.md')).then(() => true, () => false), false);

    srv = await startServer({ archiveDir: dir, port: 0 });
    const res = await fetch(`http://${srv.host}:${srv.port}/api/notes/list?sync=1`, {
      headers: { 'X-Alexandria-Token': srv.token },
    });
    const listed = (await res.json()).notes.map((n) => n.path).sort();
    assert.deepEqual(listed, [
      'Field/Blank.md',
      'Field/Sketch.md',
      'Field/Tide.md',
      'Guides/How-to-buy-a-MacBook-Pro.md',
      'Guides/How-to-buy.md',
      'Guides/Setup-new-MacBook-Pro.md',
      'Guides/Setup.md',
    ]);
    await srv.close();
    srv = null;
  });

  await check('manuscript chapters, plans, and state.json handle OneDrive hostnames while never hiding listed chapters', async () => {
    const dir = path.join(root, 'ms-archive');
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
        // A chapter explicitly listed in manuscript.json whose filename happens to end in -HOME-PC is NEVER a conflict copy
        { id: 'ms-salt/03', n: 3, title: 'Notes on PC', file: '02-water-HOME-PC.md' },
      ],
    });
    await atomicWriteFile(path.join(msDir, '01-quay.md'), 'PC chapter 1.\n', 'utf8');
    await atomicWriteFile(path.join(msDir, '01-quay-Elenas-MacBook-Pro.md'), 'Mac chapter 1.\n', 'utf8');
    await atomicWriteFile(path.join(msDir, '02-water.md'), 'Chapter 2 text.\n', 'utf8');
    await atomicWriteFile(path.join(msDir, '02-water-HOME-PC.md'), 'Chapter 3 listed explicitly in manuscript.json.\n', 'utf8');
    await atomicWriteFile(path.join(msDir, '02-water-WORKSTATION.md'), 'Unlisted conflict copy of chapter 2.\n', 'utf8');
    await atomicWriteFile(path.join(msDir, 'plans', '01-quay.md'), 'PC plan.\n', 'utf8');
    await atomicWriteFile(path.join(msDir, 'plans', '01-quay-HOME-PC.md'), 'Other PC plan.\n', 'utf8');

    // state.json with custom PC hostname auto-merges cleanly
    await atomicWriteJson(path.join(dir, 'state.json'), { theme: 'proof', _rev: { theme: { seq: 10, at: 1000 } } });
    await atomicWriteJson(path.join(dir, 'state-HOME-PC.json'), { light: 'night', _rev: { light: { seq: 11, at: 2000 } } });

    const { conflicts } = await reconcileSyncArchive(dir, { autoMerge: true, cleanCache: false, force: true });
    assert.deepEqual(
      conflicts.map((c) => c.otherRelPath).sort(),
      [
        'manuscripts/ms-salt/01-quay-Elenas-MacBook-Pro.md',
        'manuscripts/ms-salt/02-water-WORKSTATION.md',
        'manuscripts/ms-salt/plans/01-quay-HOME-PC.md',
      ]
    );

    const mergedState = JSON.parse(await fs.readFile(path.join(dir, 'state.json'), 'utf8'));
    assert.equal(mergedState.theme, 'proof');
    assert.equal(mergedState.light, 'night');
  });
} finally {
  if (srv) await srv.close();
  await fs.rm(root, { recursive: true, force: true, maxRetries: 5 }).catch(() => {});
}

if (failed > 0) process.exit(1);
console.log('ALL PASSED');
