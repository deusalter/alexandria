import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { ensureArchiveLayout, getTextById, getWorkById } from '../server/archive.mjs';
import { formatPassageCitation } from '../server/export/markdown.mjs';
import { mergePreservedUserMeta } from '../server/import/common.mjs';
import { getIndexCache } from '../server/connections/passages.mjs';
import { loadFallbackSourcesMap } from '../server/export/scholar-citations.mjs';
import { isExcluded, setExclusion } from '../server/memory/privacy.mjs';
import { ArchiveIndex, withArchiveIndex } from '../server/index-db.mjs';
import { updateWorkMeta } from '../server/import/works.mjs';
import { sourceFromWork } from '../server/scholar/sources.mjs';
import { displayBook } from '../server/book-title.mjs';

const title = 'North, Anne - The Lamps', work = { id: 'w-lamps', title, short: title, author: 'Anne North', sourceFilename: title + '.pdf' };
assert.equal(displayBook(work).title, 'The Lamps');
assert.equal(displayBook({ ...work, author: 'Unknown', title: 'North, Anne The Lamps' }).title, 'North, Anne The Lamps');
assert.equal(displayBook({ ...work, title: 'North, Anne The Lamps' }).title, 'The Lamps');
assert.equal(displayBook({ title: 'North, Anne The Lamps - Revised', sourceFilename: 'North, Anne - The Lamps Revised.pdf' }).title, 'North, Anne The Lamps - Revised');
assert.equal(displayBook({ ...work, short: 'Lamps' }).short, 'Lamps');
assert.equal(displayBook({ ...work, title: title + ': A Novel', sourceFilename: title + ': A Novel.epub' }).short, 'The Lamps');
assert.equal(displayBook({ ...work, title: 'Anne North – The Lamps', sourceFilename: 'Anne North – The Lamps.txt' }).title, 'The Lamps');
assert.equal(displayBook({ ...work, author: 'Eve West' }).title, title);
assert.equal(displayBook({ ...work, sourceFilename: 'other.pdf' }).title, 'The Lamps');
const tide = { author: 'Ada Morrow', authorSort: 'Morrow, Ada', sourceFilename: 'The Tide Tables (Ada Morrow) (a collection).epub' };
for (const credit of ['Morrow, Ada - ', 'Ada Morrow – ', 'Morrow, Ada — ']) {
  const title = credit + 'The Tide Tables', raw = { ...tide, title, short: title };
  const shown = displayBook(raw);
  assert.deepEqual([shown.title, shown.short], ['The Tide Tables', 'The Tide Tables']);
  assert.equal(displayBook({ ...raw, titleEdited: true }).title, title);
  assert.equal(displayBook({ ...raw, shortEdited: true }).short, title);
  assert.equal(displayBook({ title, sourceFilename: 'other.epub' }).title, title);
  assert.equal(raw.title, title);
}
assert.equal(displayBook({ title: 'A Tale - In Winter', sourceFilename: 'A Tale - In Winter.txt' }).title, 'A Tale - In Winter');
assert.equal(displayBook({ title: 'Ada Morrow - The Tide Tables', author: 'Morrow, Ada' }).title, 'The Tide Tables');
const archive = await fs.mkdtemp(path.join(os.tmpdir(), 'alx-title-'));
try {
  await ensureArchiveLayout(archive);
  const dir = path.join(archive, 'books', work.id), file = path.join(dir, 'meta.json');
  await fs.mkdir(path.join(dir, 'text'), { recursive: true });
  await fs.writeFile(path.join(dir, 'text', '001.json'), JSON.stringify({ id: 't-lamps-1', title, short: title, blocks: [{ text: 'The first lamp.' }] }));
  await fs.writeFile(file, JSON.stringify(work));
  assert.equal((await getWorkById(archive, work.id)).title, 'The Lamps');
  assert.equal((await getTextById(archive, 't-lamps-1')).title, 'The Lamps');
  // The cache predates display titles. The source files have not changed since it was built.
  await withArchiveIndex(archive, idx => {
    idx.db.prepare('UPDATE texts SET title = ?').run(title);
    idx.db.prepare('UPDATE search_docs SET title = ?').run(title);
    idx.setMeta('schema_version', '10');
    idx.setMeta('before_upgrade', 'kept');
    idx.db.exec("INSERT INTO graph_cache VALUES ('old-labels', 0, '{}')");
  });
  // A rule changed since this cache was last used. Even the first lookup
  // after the upgrade must respect it, including the chapter of that book.
  await setExclusion(archive, work.id);
  const upgraded = new ArchiveIndex(archive);
  try {
    const start = await upgraded.warmStart({ watch: false });
    assert.equal(start.warm, true);
    assert.equal(await isExcluded(archive, 't-lamps-1'), true);
  } finally {
    upgraded.close();
  }
  await setExclusion(archive, work.id, false);
  assert.equal((await getTextById(archive, 't-lamps-1')).title, 'The Lamps');
  await withArchiveIndex(archive, idx => {
    assert.equal(idx.getMeta('before_upgrade'), 'kept', 'keep the compatible index');
    assert.equal(idx.db.prepare("SELECT 1 FROM graph_cache WHERE cache_key = 'old-labels'").get(), undefined);
    assert.equal(getIndexCache(idx).worksById.get(work.id).title, 'The Lamps');
    const row = idx.db.prepare('SELECT title, short, raw_meta_json FROM works WHERE id = ?').get(work.id);
    assert.deepEqual([row.title, row.short, JSON.parse(row.raw_meta_json)], ['The Lamps', 'The Lamps', work]);
    assert.equal(idx.db.prepare("SELECT title FROM search_docs WHERE entity_id = 'w-lamps'").get().title, 'The Lamps');
    assert.equal(idx.db.prepare("SELECT count(*) AS n FROM search_docs WHERE title LIKE '%North%'").get().n, 0);
  });
  assert.equal((await loadFallbackSourcesMap(archive)).get(work.id).title, 'The Lamps');
  for (const style of ['plain', 'chicago-note-bibliography']) {
    const cited = await formatPassageCitation(archive, { workId: work.id, textId: 't-lamps-1', quote: 'The first lamp.', style });
    assert.ok(cited.citation.includes('The Lamps') && !cited.citation.includes(title), cited.citation);
  }
  const { source } = await sourceFromWork(archive, work.id, { save: false });
  assert.equal(source.title, 'The Lamps');
  assert.equal(await fs.readFile(file, 'utf8'), JSON.stringify(work));
  await updateWorkMeta(archive, work.id, { title: 'A title I chose' });
  await updateWorkMeta(archive, work.id, { title });
  const edited = JSON.parse(await fs.readFile(file, 'utf8'));
  assert.equal(displayBook(edited).title, title);
  const replaced = mergePreservedUserMeta({ ...edited, shortEdited: true }, work);
  assert.equal(displayBook(replaced).title, title);
  assert.equal(replaced.shortEdited, true);
  assert.equal((await sourceFromWork(archive, work.id, { save: false })).source.title, title);
  console.log('PASS imported titles in the catalogue and citations, including an explicit edit');
} finally { await fs.rm(archive, { recursive: true, force: true }); }
console.log('failed: 0');
