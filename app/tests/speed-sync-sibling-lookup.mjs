#!/usr/bin/env node
// Verifies buildSiblingLookup memoizes per folder listing array and avoids quadratic
// conflict scans on large folders of numbered notes (e.g. Field 0.md .. Field 1999.md).
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { ensureArchiveLayout } from '../server/archive.mjs';
import { walkNotesRoot } from '../server/notes/index-db.mjs';
import { reconcileSyncArchive } from '../server/sync/engine.mjs';
import { buildSiblingLookup, parseConflictFilename } from '../server/sync/names.mjs';
import { copyOfNoteOnDisk } from '../server/sync/pages.mjs';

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

await check('buildSiblingLookup reuses Map for unchanged array and rebuilds if length changes', () => {
  const names = Array.from({ length: 500 }, (_, i) => `Field ${i}.md`);
  const m1 = buildSiblingLookup(names);
  const m2 = buildSiblingLookup(names);
  assert.strictEqual(m1, m2, 'expected cached Map instance for unchanged array');
  assert.strictEqual(buildSiblingLookup(m1), m1, 'Map passes through unchanged');
  names.push('Extra.md');
  const m3 = buildSiblingLookup(names);
  assert.notStrictEqual(m3, m1, 'length change must rebuild Map');
  assert.equal(m3.get('extra.md'), 'Extra.md');
});

await check('copyOfNoteOnDisk still detects OneDrive device copies while skipping numbered-note false scans', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'alex-sync-sib-'));
  try {
    await ensureArchiveLayout(dir);
    const notesDir = path.join(dir, 'memory', 'notes');
    await fs.mkdir(notesDir, { recursive: true });
    const body = '# Harbour\n\nSteady tide along the breakwater.\n';
    await fs.writeFile(path.join(notesDir, 'Harbour.md'), body, 'utf8');
    await fs.writeFile(path.join(notesDir, 'Harbour-DESKTOP-1234567.md'), body, 'utf8');
    await fs.writeFile(path.join(notesDir, 'Harbour-MacBook-Pro.md'), body, 'utf8');
    await fs.writeFile(path.join(notesDir, 'Field 1.md'), '# Field 1\n\nEntry one.\n', 'utf8');
    await fs.writeFile(path.join(notesDir, 'Field 2.md'), '# Field 2\n\nEntry two.\n', 'utf8');
    const names = ['Harbour.md', 'Harbour-DESKTOP-1234567.md', 'Harbour-MacBook-Pro.md', 'Field 1.md', 'Field 2.md'];
    const lookup = buildSiblingLookup(names);

    const winCopy = await copyOfNoteOnDisk(dir, notesDir, 'Harbour-DESKTOP-1234567.md', lookup, { peers: new Set() });
    assert.equal(winCopy?.matchedSibling, 'Harbour.md');
    const macCopy = await copyOfNoteOnDisk(dir, notesDir, 'Harbour-MacBook-Pro.md', lookup, { peers: new Set() });
    assert.equal(macCopy?.matchedSibling, 'Harbour.md');
    const numbered = await copyOfNoteOnDisk(dir, notesDir, 'Field 2.md', lookup, { peers: new Set() });
    assert.equal(numbered, null);
    // Structured archive dirs still match iCloud numbered copies when oneDriveDeviceOnly is not set
    const icloudStructured = parseConflictFilename('Field 2.md', ['Field.md', 'Field 2.md'], { allowAmbiguous: true });
    assert.equal(icloudStructured?.provider, 'icloud');
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});

await check('parseConflictFilename over 3,000 numbered names reuses cached lookup linearly', () => {
  const names = [];
  for (let b = 0; b < 300; b++) {
    names.push(`Field-${b}.md`);
    for (let k = 2; k <= 11; k++) names.push(`Field-${b} ${k}.md`);
  }
  const t0 = performance.now();
  let hits = 0;
  for (const name of names) {
    if (parseConflictFilename(name, names, { allowAmbiguous: true })) hits += 1;
  }
  const ms = performance.now() - t0;
  assert.equal(hits, 3000, `expected 3,000 numbered matches in structured mode, got ${hits}`);
  assert.ok(ms < 1500, `parseConflictFilename loop took ${Math.round(ms)}ms (expected linear)`);
});

await check('walkNotesRoot and reconcileSyncArchive handle numbered notes in one folder cleanly', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'alex-sync-flat-'));
  try {
    await ensureArchiveLayout(dir);
    const notesDir = path.join(dir, 'memory', 'notes');
    await fs.mkdir(notesDir, { recursive: true });
    await fs.writeFile(path.join(notesDir, 'Field.md'), '# Field\n\nBase note.\n', 'utf8');
    for (let i = 1; i <= 300; i++) {
      await fs.writeFile(path.join(notesDir, `Field ${i}.md`), `# Field ${i}\n\nNote ${i}.\n`, 'utf8');
    }
    const walked = await walkNotesRoot(dir);
    assert.equal(walked.files.length, 301);

    const status = await reconcileSyncArchive(dir, { force: true, autoMerge: false });
    assert.equal(status.conflicts.length, 0);
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});

console.log(`failed: ${failed}`);
process.exit(failed ? 1 : 0);
