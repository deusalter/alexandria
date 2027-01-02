#!/usr/bin/env node
// Verifies cached O(1) book-title resolution and fast getBookBacklinks across 500 books and many unresolved links.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { generateSyntheticArchive } from '../scripts/seed-generator.mjs';
import { getActiveArchiveIndex } from '../server/archive.mjs';
import { startServer } from '../server/index.mjs';
import { getBookBacklinks, resolveBookLink, resolveBookLinks } from '../server/notes/book-links.mjs';
import { closeAllNoteIndexes, ensureNoteIndexReady } from '../server/notes/index-db.mjs';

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

await check('getBookBacklinks and resolveBookLinks resolve in O(1) across 500 books and 600 unresolved links', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'alex-bklinks-speed-'));
  let srv = null;
  try {
    await generateSyntheticArchive({ archiveDir: dir, books: 500, seed: 42 });
    const bookIds = (await fs.readdir(path.join(dir, 'books'))).sort();
    const firstId = bookIds[0];
    const firstMeta = JSON.parse(await fs.readFile(path.join(dir, 'books', firstId, 'meta.json'), 'utf8'));
    const notesDir = path.join(dir, 'memory', 'notes');
    await fs.mkdir(notesDir, { recursive: true });
    await fs.writeFile(
      path.join(notesDir, 'Anchor.md'),
      `# Anchor\n\nReading [[${firstMeta.title}]] carefully.\n`,
      'utf8',
    );
    for (let i = 0; i < 600; i++) {
      await fs.writeFile(
        path.join(notesDir, `Note ${i}.md`),
        `# Note ${i}\n\nRef [[Unresolved Topic ${i % 100}]] and [[Another Missing ${i}]].\n`,
        'utf8',
      );
    }

    srv = await startServer({ archiveDir: dir, port: 0, host: '127.0.0.1' });
    await getActiveArchiveIndex(dir).waitForColdIndex();
    await ensureNoteIndexReady(dir);

    // Cold + warm calls must both find the exact backlink and stay fast.
    const first = await getBookBacklinks(dir, firstId);
    assert.equal(first.backlinks.length, 1);
    assert.equal(first.backlinks[0].path, 'Anchor.md');

    const t0 = performance.now();
    const warm = await getBookBacklinks(dir, firstId);
    const warmMs = performance.now() - t0;
    assert.equal(warm.backlinks.length, 1);
    assert.ok(warmMs < 250, `warm getBookBacklinks took ${Math.round(warmMs)}ms (expected <250ms)`);

    const t1 = performance.now();
    const hits = await resolveBookLinks(dir, [
      firstMeta.title,
      ...Array.from({ length: 100 }, (_, i) => `Unresolved Topic ${i}`),
    ]);
    const batchMs = performance.now() - t1;
    assert.equal(hits.get(firstMeta.title)?.book?.workId, firstId);
    assert.equal(hits.size, 1);
    assert.ok(batchMs < 150, `resolveBookLinks batch took ${Math.round(batchMs)}ms`);

    const single = await resolveBookLink(dir, firstMeta.title);
    assert.equal(single?.book?.workId, firstId);
  } finally {
    if (srv) await srv.close();
    await closeAllNoteIndexes();
    await fs.rm(dir, { recursive: true, force: true });
  }
});

console.log(`failed: ${failed}`);
process.exit(failed ? 1 : 0);
