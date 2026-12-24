// A shelf with many books: one more is added without looking through all of them again.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { closeArchiveIndex, retainArchiveIndex } from '../server/archive.mjs';
import { closeImportQueue, getImportQueue } from '../server/import/queue.mjs';

let failed = 0;
async function check(name, fn) {
  try {
    await fn();
    console.log(`PASS: ${name}`);
  } catch (err) {
    failed += 1;
    console.log(`FAIL: ${name} — ${String(err?.message || err).replace(/\s+/g, ' ')}`);
  }
}

// Every question to the disk about a book, by the book's folder.
const asked = new Map();
for (const op of ['readFile', 'open', 'stat', 'lstat', 'readdir']) {
  const was = fs[op];
  fs[op] = (at, ...rest) => {
    const book = /[\\/]books[\\/](w-[^\\/]+)/.exec(String(at))?.[1];
    if (book) asked.set(book, (asked.get(book) || 0) + 1);
    return was.call(fs, at, ...rest);
  };
}

const root = await fs.mkdtemp(path.join(os.tmpdir(), 'alexandria-many-'));
const archive = path.join(root, 'archive');
const HAVE = 24, MORE = 12;
const books = async () => (await fs.readdir(path.join(archive, 'books'))).filter((n) => n.startsWith('w-'));
const queue = getImportQueue(archive);
async function add(name, from, n) {
  const folder = path.join(root, name);
  await fs.mkdir(folder);
  for (let i = from; i < from + n; i++) await fs.writeFile(path.join(folder, `Log ${i}.md`), `# Log ${i}\n\nOn the ${i}th day the wind stood in the north, and lantern${i} was lit at noon.\n`);
  await queue.enqueueFolder(folder, { allowOutsideArchive: true });
  const end = Date.now() + 60000;
  while ((await queue.list()).items.some((x) => x.state === 'waiting' || x.state === 'reading') || queue.processing) {
    if (Date.now() > end) throw new Error('the books do not come');
    await new Promise((r) => setTimeout(r, 20));
  }
}

await check('books that are added do not have the ones that are there read again for each of them', async () => {
  const index = retainArchiveIndex(archive, { watch: false });
  await index.sync();
  await add('first', 1, HAVE);
  const old = await books();
  assert.equal(old.length, HAVE);
  asked.clear();
  await add('then', HAVE + 1, MORE);
  const all = await books();
  assert.equal(all.length, HAVE + MORE);
  const most = Math.max(...old.map((id) => asked.get(id) || 0));
  assert.ok(most <= 3, `a book that was there is asked for ${most} times while ${MORE} others are added`);
  // And the index has them all, with their chapters.
  assert.equal(index.db.prepare('SELECT COUNT(*) AS n FROM works').get().n, HAVE + MORE);
  assert.equal(index.db.prepare('SELECT COUNT(DISTINCT work_id) AS n FROM texts').get().n, HAVE + MORE);
});

await check('the same file is still known, whether it was there before or comes twice', async () => {
  const before = (await books()).length;
  const again = path.join(root, 'again');
  await fs.mkdir(again);
  await fs.copyFile(path.join(root, 'first', 'Log 3.md'), path.join(again, 'Another name.md'));
  const twice = '# Twice\n\nThe same words under two names.\n';
  for (const n of ['a.md', 'b.md']) await fs.writeFile(path.join(again, n), twice);
  await queue.enqueueFolder(again, { allowOutsideArchive: true });
  const states = async () => (await queue.list()).items.slice(-3).map((x) => x.state);
  const end = Date.now() + 20000;
  while ((await states()).some((s) => s === 'waiting' || s === 'reading')) { if (Date.now() > end) throw new Error('they are not settled'); await new Promise((r) => setTimeout(r, 20)); }
  assert.deepEqual((await states()).sort(), ['done', 'same', 'same']);
  assert.equal((await books()).length, before + 1);
});

closeImportQueue(archive);
await closeArchiveIndex(archive);
await fs.rm(root, { recursive: true, force: true, maxRetries: 5 }).catch(() => {});
console.log(`failed: ${failed}`);
process.exit(failed ? 1 : 0);
