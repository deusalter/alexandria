#!/usr/bin/env node
// The graph after a change: what no change touched is not worked out again, and it is the graph that would come out if
// everything were. After each change it is compared with the graph of a copy that has never had one.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';

import { generateSyntheticArchive } from '../scripts/seed-generator.mjs';
import { closeArchiveIndex, withArchiveIndex } from '../server/archive.mjs';
import { getCachedGraph, loadGraphNodeTexts } from '../server/graph-cache.mjs';

const root = await fs.mkdtemp(path.join(os.tmpdir(), 'alexandria-graph-again-'));
const archive = path.join(root, 'archive');
let failed = 0;
async function check(name, fn) {
  try {
    await fn();
    console.log(`PASS: ${name}`);
  } catch (err) {
    failed += 1;
    console.log(`FAIL: ${name} — ${String(err?.stack || err).replace(/\s+/g, ' ').slice(0, 700)}`);
  }
}

await generateSyntheticArchive({ archiveDir: archive, books: 14, chapters: 4, notes: 20, manuscripts: 2, memories: 4, seed: 3, force: true });
const books = await fs.readdir(path.join(archive, 'books'));
const chapter = (b, n) => path.join(archive, 'books', books[b], 'text', `00${n}.json`);
const words = async (b, n) => JSON.parse(await fs.readFile(chapter(b, n), 'utf8')).blocks.map((x) => x.text).join('\n\n');
const note = (name) => path.join(archive, 'memory', 'notes', name);
await fs.mkdir(note('Sea'), { recursive: true });
for (let i = 0; i < 24; i++) await fs.writeFile(note(`${i % 3 ? '' : 'Sea/'}Note ${i}.md`), `# Note ${i}\n\n${await words(i % 14, 1 + (i % 4))}\n\n[[Note ${(i * 7) % 24}]]\n`);

/** Everything the graph says, without where it lies on the page: that follows from how it lay before. */
async function all(dir) {
  const g = await getCachedGraph(dir, { seed: 1 });
  const id = (i) => g.nodes[i]?.id ?? i;
  return {
    nodes: g.nodes.map((n) => [n.id, n.label, n.type, n.degree].join(' | ')).sort(),
    edges: g.edges.map((e) => [id(e.source ?? e.a ?? e[0]), id(e.target ?? e.b ?? e[1]), e.kind, e.weight, e.why].join(' | ')).sort(),
    texts: (await loadGraphNodeTexts(dir, g)).map((t) => JSON.stringify(t)).sort(),
  };
}
let copies = 0;
async function asFromNothing() {
  const copy = path.join(root, `copy-${++copies}`);
  await fs.cp(archive, copy, { recursive: true, preserveTimestamps: true, filter: (from) => path.basename(from) !== '.alexandria' });
  try { return await all(copy); } finally { closeArchiveIndex(copy); }
}

// How many notes have been read to find what they have in common with the books.
let read = 0, looked = 0;
const { prepare } = DatabaseSync.prototype;
DatabaseSync.prototype.prepare = function (sql) {
  if (sql.startsWith('SELECT entity_id, content FROM search_docs')) read += sql.split('?').length - 1;
  if (/^SELECT text_id, terms_json FROM graph_terms/.test(sql)) looked += 1;
  return prepare.call(this, sql);
};

const first = await all(archive);
await check('the first graph has ties between books, and between notes and books', async () => {
  assert.ok(first.edges.some((e) => e.startsWith('note:') && e.includes('| echoes |')), 'no note is tied to a book');
  assert.equal(read, 24);
  assert.deepEqual(first, await asFromNothing());
});

const edit = async (file, change) => fs.writeFile(file, change(await fs.readFile(file, 'utf8')));
const json = (file, change) => edit(file, (raw) => { const x = JSON.parse(raw); change(x); return JSON.stringify(x, null, 2); });
const steps = {
  'one note has other words': [1, async () => fs.writeFile(note('Note 1.md'), `# Note 1\n\n${await words(9, 3)}\n`)],
  'nothing but the state of the app changes': [0, async () => fs.writeFile(path.join(archive, 'state.json'), '{"theme":"proof"}')],
  'a note is called otherwise': [1, async () => fs.rename(note('Note 2.md'), note('Sea/Called.md'))],
  'a note is gone': [0, async () => fs.rm(note('Note 4.md'))],
  'a new note': [1, async () => fs.writeFile(note('New.md'), `${await words(5, 2)}\n[[Note 5]]\n`)],
  'a note loses all its ties': [1, async () => fs.writeFile(note('Note 5.md'), 'Nothing.\n')],
  'a chapter of a book has other words': [Infinity, async () => { const other = JSON.parse(await fs.readFile(chapter(7, 1), 'utf8')).blocks; await json(chapter(2, 2), (c) => { c.blocks = other.map((b, i) => ({ ...b, id: `${c.id}:${i + 1}`, n: i + 1 })); }); }],
  'a chapter of a draft has other words': [Infinity, async () => { const ms = path.join(archive, 'manuscripts', (await fs.readdir(path.join(archive, 'manuscripts')))[0]); const md = (await fs.readdir(ms)).find((f) => f.endsWith('.md') && f !== 'README.md'); const said = await words(11, 1); await edit(path.join(ms, md), (raw) => `${raw}\n\n${said}\n`); }],
  'a mark in a book': [0, async () => { const c = JSON.parse(await fs.readFile(chapter(3, 1), 'utf8')); await fs.appendFile(path.join(archive, 'notes', `${books[3]}.jsonl`), `${JSON.stringify({ id: 'a-again', workId: books[3], textId: c.id, target: c.blocks[1].id, kind: 'highlight', date: '2026-01-02', quote: c.blocks[1].text.slice(0, 30), note: '' })}\n`); }],
  'a marked chapter has other words': [Infinity, async () => json(chapter(3, 1), (c) => { c.blocks[1].text = `Before. ${c.blocks[1].text}`; })],
  'a book is gone': [Infinity, async () => fs.rm(path.join(archive, 'books', books[13]), { recursive: true })],
};
for (const [what, [most, change]] of Object.entries(steps)) {
  await check(`${what}: the same graph as from nothing${most === Infinity ? '' : ', and only what changed is looked at'}`, async () => {
    await change();
    await withArchiveIndex(archive, (idx) => idx.sync({ force: true }));
    read = looked = 0;
    const now = await all(archive), again = read, books = looked;
    assert.deepEqual(now, await asFromNothing());
    if (most !== Infinity) assert.ok(again <= most, `${again} notes were read again`);
    if (most === 0) assert.equal(books, 0, 'the words of all books were read again');
  });
}

// Mention-specific incremental cases: adding/renaming a mentioned title, heading & alias changes,
// and two/three notes sharing the same title must read only affected notes and match asFromNothing().
await fs.writeFile(note('Note 6.md'), '# Note 6\n\nEarlier we crossed Salt Bridge and met Bramwell near the old Amber Beacon.\n');
await fs.writeFile(note('Note 7.md'), '# Note 7\n\nSurveyors returned to Salt Bridge and checked [[Lantern Alias]] before dark.\n');
await fs.writeFile(note('Note 8.md'), '# Note 8\n\nA courier carried news from Silver Quarry toward Bramwell at dusk.\n');
await withArchiveIndex(archive, (idx) => idx.sync({ force: true }));
await all(archive);

const mentionSteps = {
  'adding a note whose title two others mention': [3, async () => fs.writeFile(note('Sea/Salt Bridge.md'), '# Salt Bridge\n\nStone arches over the inlet.\n')],
  'renaming a note and changing its heading': [4, async () => {
    await fs.rm(note('Sea/Salt Bridge.md'));
    await fs.writeFile(note('Sea/Silver Quarry.md'), '# Silver Quarry\n\nLimestone benches above the water.\n');
  }],
  'adding a note with a frontmatter alias linked by another note': [2, async () => fs.writeFile(
    note('Sea/Amber Beacon.md'),
    '---\naliases:\n  - Lantern Alias\n---\n# Amber Beacon\n\nCoastline light.\n',
  )],
  'removing the frontmatter alias while keeping the note': [2, async () => fs.writeFile(
    note('Sea/Amber Beacon.md'),
    '# Amber Beacon\n\nCoastline light.\n',
  )],
  'first note named Bramwell': [3, async () => fs.writeFile(note('Bramwell.md'), '# Bramwell\n\nFirst dossier.\n')],
  // Note 6, Note 8, and the two Bramwell notes' own headings hold "Bramwell" (4 of 27 notes, never all).
  'second note with the same title Bramwell': [4, async () => fs.writeFile(note('Sea/Bramwell.md'), '# Bramwell\n\nSecond dossier.\n')],
  'third note with the same title Bramwell makes the name ambiguous': [3, async () => {
    await fs.mkdir(note('Hills'), { recursive: true });
    await fs.writeFile(note('Hills/Bramwell.md'), '# Bramwell\n\nThird dossier.\n');
  }],
  'deleting the third Bramwell restores the two-target mention': [4, async () => fs.rm(note('Hills/Bramwell.md'))],
  'deleting the second Bramwell drops its ties without reading other notes': [0, async () => fs.rm(note('Sea/Bramwell.md'))],
};

for (const [what, [most, change]] of Object.entries(mentionSteps)) {
  await check(`${what}: matches from nothing and reads at most ${most} notes`, async () => {
    await change();
    await withArchiveIndex(archive, (idx) => idx.sync({ force: true }));
    read = looked = 0;
    const now = await all(archive), again = read;
    assert.deepEqual(now, await asFromNothing());
    assert.ok(again <= most, `${again} notes were read again (limit ${most})`);
  });
}

closeArchiveIndex(archive);
await fs.rm(root, { recursive: true, force: true }).catch(() => {});
console.log(`failed: ${failed}`);
process.exit(failed ? 1 : 0);
