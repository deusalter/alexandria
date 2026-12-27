#!/usr/bin/env node
// Editing one chapter should index just that chapter, with the same result
// as reading the whole manuscript again, including after a change of order.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { ArchiveIndex } from '../server/index-db.mjs';

const root = await fs.mkdtemp(path.join(os.tmpdir(), 'one-chapter-'));
const idx = new ArchiveIndex(root), dir = path.join(root, 'manuscripts', 'ms-sea');
const put = (name, text) => fs.writeFile(path.join(dir, name), text);
const chapters = ['Beach', 'Fog', 'Harbour'].map((title, i) => ({ n: i + 1, file: '0' + (i + 1) + '.md', title }));
const book = { id: 'ms-sea', title: 'Sea', started: '2026-01-01', chapters };
const meta = () => put('manuscript.json', JSON.stringify(book));
const sync = () => idx.sync({ force: true });
const found = word => idx.db.prepare(`SELECT ref_key FROM search_docs JOIN search_fts ON search_fts.rowid = doc_id
  WHERE search_fts MATCH ? AND ref_key LIKE 'ms-ch:%' ORDER BY ref_key`).all(word).map(r => r.ref_key);
const rows = () => [
  idx.db.prepare('SELECT * FROM manuscripts').all(),
  idx.db.prepare('SELECT * FROM manuscript_chapters ORDER BY seq').all(),
  idx.db.prepare("SELECT ref_key, entity_id, work_id, text_id, title, subtitle, date, content FROM search_docs WHERE kind = 'manuscript' ORDER BY ref_key").all(),
  ...['lighthouse', 'lightship', 'fog', 'shallows', 'westward'].map(found),
];
async function compare() {
  const incremental = rows();
  idx.setMeta('drafts_counted', ''); // force the full recount and rebuild
  await sync();
  assert.deepEqual(incremental, rows());
}

try {
  await fs.mkdir(dir, { recursive: true });
  await meta();
  await put('01.md', 'Shore.\r\n\r\nÉcume.');
  await put('02.md', 'The lighthouse.');
  await put('03.md', '');
  await sync();
  const written = [], upsert = idx._upsertSearchDoc;
  idx._upsertSearchDoc = function (key, ...args) {
    if (key.startsWith('ms-ch:')) written.push(key);
    return upsert.call(this, key, ...args);
  };
  await put('02.md', 'The lightship came home.');
  await sync();
  assert.deepEqual(found('lighthouse'), []);
  assert.deepEqual(found('lightship'), ['ms-ch:ms-sea:1']);
  assert.deepEqual(written, ['ms-ch:ms-sea:1'], 'only one chapter needs indexing');
  await compare();

  chapters[2].summary = 'Westward'; // empty chapter, searchable by its summary
  chapters[1].title = 'Mist';
  chapters.reverse();
  await meta(); await sync();
  assert.deepEqual(found('westward'), ['ms-ch:ms-sea:0']);
  assert.deepEqual(found('fog'), []);
  await compare();

  book.title = 'Shallows';
  await meta(); await sync();
  assert.equal(found('shallows').length, 3);
  await compare();

  chapters.splice(1, 1);
  await fs.unlink(path.join(dir, '02.md'));
  await meta(); await sync();
  assert.deepEqual(found('lightship'), []);
  assert.equal(found('shallows').length, 2);
  await compare();
  console.log('PASS one changed chapter and a full recount agree');
} finally {
  idx.close();
  await fs.rm(root, { recursive: true, force: true });
}
console.log('failed: 0');
