#!/usr/bin/env node
// The app is stopped before each single step of putting a book in the trash and of bringing it back. It is on the shelf or
// in the trash then, never nowhere, and what you said of it is there once.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { ensureArchiveLayout } from '../server/archive.mjs';
import { listTrash, restoreWork, trashWork } from '../server/import/works.mjs';
import { everyStep } from './helpers/every-step.mjs';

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

const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'alexandria-stopped-books-'));
const seed = path.join(tmp, 'seed');
const works = (fn, ...args) => ({ module: 'server/import/works.mjs', fn, args });
const metaOf = (dir) => fs.readFile(path.join(dir, 'books', 'w-salt', 'meta.json'), 'utf8').then(JSON.parse, () => null);
async function putBook(dir, more) {
  const book = path.join(dir, 'books', 'w-salt');
  await fs.mkdir(path.join(book, 'text'), { recursive: true });
  await fs.writeFile(path.join(book, 'meta.json'), JSON.stringify({ id: 'w-salt', title: 'Salt', author: 'A. Writer', textIds: ['t-salt-1'], sourceHash: 'ab'.repeat(32), ...more }));
  await fs.writeFile(path.join(book, 'text', '001.json'), JSON.stringify({ id: 't-salt-1', n: 1, title: 'One', blocks: [], footnotes: [] }));
}

try {
  await ensureArchiveLayout(seed);
  await putBook(seed, { note: 'Read by the sea.' });

  await check('a book that is deleted is on the shelf or in the trash, and comes back', async () => {
    await everyStep({ seed, call: works('trashWork', 'w-salt'), look: async (dir) => {
      const { items } = await listTrash(dir), here = await metaOf(dir);
      assert.deepEqual(items.map((x) => [x.originalId, x.title]), here ? [] : [['w-salt', 'Salt']]);
      if (!here) await restoreWork(dir, items[0].id);
      assert.equal((await metaOf(dir)).note, 'Read by the sea.');
    } });
  });

  await check('a book that an earlier version left in the trash without a word about it is listed there', async () => {
    const dir = path.join(tmp, 'earlier');
    await fs.cp(seed, dir, { recursive: true });
    const { id } = await trashWork(dir, 'w-salt');
    await fs.unlink(path.join(dir, 'trash', 'books', id, 'trash-meta.json'));
    const [item, ...more] = (await listTrash(dir)).items;
    assert.deepEqual([item.id, item.originalId, item.title, more], [id, 'w-salt', 'Salt', []]);
    await restoreWork(dir, id);
    assert.equal((await metaOf(dir)).title, 'Salt');
  });

  // What was recognised of the pages decides which of the two folders stays.
  for (const [which, ocr] of [['the one from the trash', {}], ['the one on the shelf', { ocr: { done: 1 } }]]) {
    await check(`a book that comes back to one read in again has what you said of both, where ${which} stays`, async () => {
      const from = path.join(tmp, `both-${Object.keys(ocr).length}`);
      await fs.cp(seed, from, { recursive: true });
      const { id } = await trashWork(from, 'w-salt');
      await putBook(from, { note: 'Read again at home.', ...ocr });
      await everyStep({ seed: from, call: works('restoreWork', id), look: async (dir) => {
        const { items } = await listTrash(dir);
        assert.ok(items.length || (await metaOf(dir)), 'it is nowhere');
        if (items.length) await restoreWork(dir, items[0].id);
        assert.equal((await metaOf(dir)).note, 'Read by the sea.\n\nRead again at home.');
        assert.deepEqual((await listTrash(dir)).items, []);
      } });
    });
  }
} finally {
  await fs.rm(tmp, { recursive: true, force: true, maxRetries: 5 }).catch(() => {});
}
console.log(`failed: ${failed}`);
process.exitCode = failed ? 1 : 0;
