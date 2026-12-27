import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { cachedBook } from '../server/index-db.mjs';
import { updateWorkMeta } from '../server/import/works.mjs';
import { sourceFromWork } from '../server/scholar/sources.mjs';
import { displayBook } from '../server/book-title.mjs';

const title = 'North, Anne - The Lamps', work = { id: 'w-lamps', title, short: title, author: 'Anne North', sourceFilename: title + '.pdf' };
assert.equal(cachedBook(JSON.stringify(work)).title, 'The Lamps');
assert.equal(displayBook({ ...work, author: 'Unknown', title: 'North, Anne The Lamps' }).title, 'The Lamps');
assert.equal(displayBook({ ...work, short: 'Lamps' }).short, 'Lamps');
assert.equal(displayBook({ ...work, author: 'Eve West' }).title, title);
assert.equal(displayBook({ ...work, sourceFilename: 'other.pdf' }).title, title);
assert.equal(displayBook({ title: 'A Tale - In Winter', sourceFilename: 'A Tale - In Winter.txt' }).title, 'A Tale - In Winter');
const archive = await fs.mkdtemp(path.join(os.tmpdir(), 'alx-title-'));
try {
  const dir = path.join(archive, 'books', work.id), file = path.join(dir, 'meta.json');
  await fs.mkdir(dir, { recursive: true });
  await fs.writeFile(file, JSON.stringify(work));
  const { source } = await sourceFromWork(archive, work.id, { save: false });
  assert.equal(source.title, 'The Lamps');
  assert.equal(await fs.readFile(file, 'utf8'), JSON.stringify(work));
  await updateWorkMeta(archive, work.id, { title: 'A title I chose' });
  await updateWorkMeta(archive, work.id, { title });
  const edited = JSON.parse(await fs.readFile(file, 'utf8'));
  assert.equal(displayBook(edited).title, title);
  assert.equal((await sourceFromWork(archive, work.id, { save: false })).source.title, title);
  console.log('PASS imported titles in the catalogue and citations, including an explicit edit');
} finally { await fs.rm(archive, { recursive: true, force: true }); }
console.log('failed: 0');
