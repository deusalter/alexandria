// The first request for quotations should not open every note again.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { closeNoteIndex, syncNoteIndex } from '../server/notes/index-db.mjs';
import { retainArchiveIndex, releaseArchiveIndex } from '../server/archive.mjs';
import { getQuotingNotes } from '../server/notes/quoted.mjs';

const root = await fs.mkdtemp(path.join(os.tmpdir(), 'alex-quoted-'));
const notes = path.join(root, 'memory', 'notes');
const read = fs.readFile;
try {
  await fs.mkdir(notes, { recursive: true });
  const book = path.join(root, 'books', 'w-lamp');
  await fs.mkdir(path.join(book, 'text'), { recursive: true });
  const text = 'The lamps along the café wall were lit at midday.';
  await fs.writeFile(path.join(book, 'meta.json'), JSON.stringify({ id: 'w-lamp', title: 'The Lamp' }));
  await fs.writeFile(path.join(book, 'text', '001.json'), JSON.stringify({
    id: 't-lamp-1', n: 1, title: 'Light', blocks: [{ id: 't-lamp-1:1', text, n: 1, kind: 'p' }],
  }));
  for (let i = 0; i < 70; i++) await fs.writeFile(path.join(notes, i + '.md'), text);
  for (const name of ['complete.md', 'short.txt', 'missing.md']) await fs.writeFile(path.join(notes, name), '> ' + text);
  await fs.writeFile(path.join(notes, 'broken.txt'), Buffer.concat([Buffer.from('> ' + text), Buffer.from([255])]));
  const archive = retainArchiveIndex(root);
  await archive.sync({ force: true });
  const { db } = await syncNoteIndex(root);
  db.prepare("DELETE FROM fts_map WHERE path = 'missing.md'").run();
  db.prepare("UPDATE notes_fts SET said = 'short' WHERE path = 'short.txt'").run();
  const opened = [];
  fs.readFile = async (file, ...args) => {
    if (path.dirname(String(file)) === notes) opened.push(path.basename(file));
    return read.call(fs, file, ...args);
  };
  const { quotations } = await getQuotingNotes(root, 't-lamp-1');
  assert.deepEqual(quotations.flatMap(q => q.notes.map(n => n.path)), ['complete.md', 'missing.md', 'short.txt']);
  assert.deepEqual(opened.sort(), ['broken.txt', 'missing.md', 'short.txt']);
  console.log('failed: 0');
} finally {
  fs.readFile = read;
  releaseArchiveIndex(root);
  await closeNoteIndex(root);
  await fs.rm(root, { recursive: true, force: true, maxRetries: 4 });
}
