#!/usr/bin/env node
// Verifies createWaitingCopyChecker hides waiting identical copies while reading each folder
// listing and the waiting ledger once per batch across searchArchive, searchNotes, and listNotes.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { ensureArchiveLayout, getActiveArchiveIndex } from '../server/archive.mjs';
import { startServer } from '../server/index.mjs';
import { closeAllNoteIndexes, ensureNoteIndexReady } from '../server/notes/index-db.mjs';
import { listNotes, searchNotes } from '../server/notes/store.mjs';
import { searchArchive } from '../server/search.mjs';
import { createWaitingCopyChecker } from '../server/sync/identical-hold.mjs';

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

await check('createWaitingCopyChecker reads each folder once across many checks and matches single-file behavior', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'alex-wait-batch-'));
  try {
    await ensureArchiveLayout(dir);
    const notesDir = path.join(dir, 'memory', 'notes', 'Field');
    await fs.mkdir(notesDir, { recursive: true });
    const sharedBody = '# Harbour\n\nSteady tide along the northern breakwater.\n';
    await fs.writeFile(path.join(notesDir, 'Harbour.md'), sharedBody, 'utf8');
    await fs.writeFile(path.join(notesDir, 'Harbour.sync-conflict-20260401-120000-ABC1234.md'), sharedBody, 'utf8');
    await fs.writeFile(
      path.join(notesDir, 'Harbour.sync-conflict-20260401-120001-DEF5678.md'),
      '# Harbour\n\nDiverged words that must stay visible.\n',
      'utf8',
    );
    for (let i = 0; i < 120; i++) {
      await fs.writeFile(path.join(notesDir, `Station ${i}.md`), `# Station ${i}\n\nHarbour sounding ${i}.\n`, 'utf8');
    }

    let readdirCalls = 0;
    const origReaddir = fs.readdir;
    fs.readdir = async function wrappedReaddir(target, ...rest) {
      if (String(target).endsWith(`${path.sep}Field`) || String(target).endsWith('/Field')) readdirCalls += 1;
      return origReaddir.call(this, target, ...rest);
    };
    try {
      const isWaiting = createWaitingCopyChecker(dir);
      assert.equal(await isWaiting('memory/notes/Field/Harbour.md', { checkSiblings: true }), false);
      assert.equal(
        await isWaiting('memory/notes/Field/Harbour.sync-conflict-20260401-120000-ABC1234.md', { checkSiblings: true }),
        true,
      );
      assert.equal(
        await isWaiting('memory/notes/Field/Harbour.sync-conflict-20260401-120001-DEF5678.md', { checkSiblings: true }),
        false,
      );
      for (let i = 0; i < 120; i++) {
        assert.equal(await isWaiting(`memory/notes/Field/Station ${i}.md`, { checkSiblings: true }), false);
      }
      assert.equal(readdirCalls, 1, `expected 1 readdir for Field folder, got ${readdirCalls}`);
    } finally {
      fs.readdir = origReaddir;
    }
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});

await check('searchNotes, searchArchive, and listNotes hide identical copies while reading each folder at most once', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'alex-wait-search-'));
  let srv = null;
  try {
    await ensureArchiveLayout(dir);
    const notesDir = path.join(dir, 'memory', 'notes', 'Coast');
    await fs.mkdir(notesDir, { recursive: true });
    const body = '# Breakwater\n\nHarbour lantern notes across the northern estuary.\n';
    await fs.writeFile(path.join(notesDir, 'Breakwater.md'), body, 'utf8');
    await fs.writeFile(path.join(notesDir, 'Breakwater.sync-conflict-20260401-120000-AAA1111.md'), body, 'utf8');
    for (let i = 0; i < 80; i++) {
      await fs.writeFile(path.join(notesDir, `Log ${i}.md`), `# Log ${i}\n\nHarbour lantern log ${i}.\n`, 'utf8');
    }

    srv = await startServer({ archiveDir: dir, port: 0, host: '127.0.0.1' });
    await getActiveArchiveIndex(dir).waitForColdIndex();
    await ensureNoteIndexReady(dir);

    let readdirCalls = 0;
    const origReaddir = fs.readdir;
    fs.readdir = async function wrappedReaddir(target, ...rest) {
      if (String(target).endsWith(`${path.sep}Coast`) || String(target).endsWith('/Coast')) readdirCalls += 1;
      return origReaddir.call(this, target, ...rest);
    };
    try {
      const noteHits = await searchNotes(dir, 'harbour', { limit: 100 });
      assert.ok(noteHits.results.length >= 50, 'expected note hits');
      assert.ok(!noteHits.results.some((r) => r.path.includes('sync-conflict')), 'identical conflict copy must be hidden');
      assert.ok(readdirCalls <= 1, `searchNotes read Coast ${readdirCalls} times`);

      readdirCalls = 0;
      const archiveHits = await searchArchive(dir, { q: 'harbour', limit: 100 });
      assert.ok(archiveHits.hits.length >= 20, 'expected archive hits');
      assert.ok(!archiveHits.hits.some((h) => String(h.entityId || '').includes('sync-conflict')), 'identical copy hidden in archive search');
      assert.ok(readdirCalls <= 1, `searchArchive read Coast ${readdirCalls} times`);

      readdirCalls = 0;
      const listed = await listNotes(dir, { limit: 200 });
      assert.ok(listed.notes.length >= 81, 'expected listed notes');
      assert.ok(!listed.notes.some((n) => n.path.includes('sync-conflict')), 'identical copy hidden in listNotes');
      assert.ok(readdirCalls <= 1, `listNotes read Coast ${readdirCalls} times`);
    } finally {
      fs.readdir = origReaddir;
    }
  } finally {
    if (srv) await srv.close();
    await closeAllNoteIndexes();
    await fs.rm(dir, { recursive: true, force: true });
  }
});

console.log(`failed: ${failed}`);
process.exit(failed ? 1 : 0);
