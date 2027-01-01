// Highlights from KOReader, Apple Books, Moon+ Reader, Hypothesis and Calibre: each file as its program writes it, read
// into the same marks, placed by their words, and none of them twice.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';

import { importHighlightsBuffer, listWaitingHighlights, parseHighlightsBuffer } from '../server/import/highlights.mjs';
import { detectImportFormat, importBuffer } from '../server/import/index.mjs';
import { closeImportQueue, getImportQueue } from '../server/import/queue.mjs';
import { readLuaValue } from '../server/import/readers.mjs';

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

const root = await fs.mkdtemp(path.join(os.tmpdir(), 'alexandria-import-readers-'));
const ONE = 'The harbour was quiet when the last boat came in.';
const TWO = 'Nobody on the quay asked where she had been.';
const BOOK = `---\ntitle: Harbour Light\nauthor: Ada Tester\n---\n\n# One\n\n${ONE} ${TWO}\n\n# Two\n\nThe café on the corner said “closed” for the winter.\n`;
let shelves = 0;
async function shelf() {
  const dir = path.join(root, `shelf-${++shelves}`);
  const { work } = await importBuffer(dir, Buffer.from(BOOK), 'harbour.md');
  return { dir, id: work.id };
}
const marks = async (dir, id) => (await fs.readFile(path.join(dir, 'notes', `${id}.jsonl`), 'utf8').catch(() => '')).split('\n').filter(Boolean).map((l) => JSON.parse(l));
const read = async (text, name) => (await parseHighlightsBuffer(Buffer.from(text), name)).items;

const KOREADER = `-- /mnt/onboard/Harbour Light.sdr/metadata.epub.lua
return {
    ["annotations"] = {
        [1] = {
            ["chapter"] = "One",
            ["color"] = "yellow",
            ["datetime"] = "2024-03-05 21:14:09",
            ["drawer"] = "lighten",
            ["note"] = "Quiet,\\
and \\"late\\".",
            ["page"] = "/body/DocFragment[2]/body/p[1]/text().0",
            ["pageno"] = 12,
            ["text"] = "${ONE}",
        },
        [2] = {
            ["chapter"] = "Two",
            ["datetime"] = "2024-03-06 08:00:00",
            ["page"] = "/body/DocFragment[3]/body/p[1]/text().0",
            ["pageno"] = 30,
            ["text"] = "in Two",
        },
        [3] = {
            ["datetime"] = "2024-03-07 23:59:59",
            ["drawer"] = "underscore",
            ["pageno"] = 31,
            ["text"] = "The caf\\195\\169 on the corner said “closed” for the winter.",
        },
    },
    ["doc_props"] = {
        ["authors"] = "Ada Tester\\
Ben Tester",
        ["title"] = "Harbour Light",
    },
    ["percent_finished"] = 0.51,
    ["summary"] = { ["rating"] = -3, ["status"] = "reading", },
}
`;

await check('KOReader’s file beside a book: its marks and your notes, and not the pages you only marked', async () => {
  const items = await read(KOREADER, 'metadata.epub.lua');
  assert.deepEqual(items.map((i) => [i.kind, i.quote, i.note, i.date, i.location]), [
    ['note', ONE, 'Quiet,\nand "late".', '2024-03-05', '12'],
    ['highlight', 'The café on the corner said “closed” for the winter.', '', '2024-03-07', '31'],
  ]);
  assert.deepEqual([items[0].bookTitle, items[0].bookAuthor, items[0].source], ['Harbour Light', 'Ada Tester & Ben Tester', 'koreader']);
});

await check('an older KOReader file: your notes are found by their moment, and what it filled in itself is not one', async () => {
  const old = `return {
    ["bookmarks"] = {
        [1] = { ["datetime"] = "2020-01-02 10:11:12", ["highlighted"] = true, ["notes"] = "${ONE}", ["page"] = 3, ["text"] = "Page 3 ${ONE} @ 2020-01-02 10:11:12" },
        [2] = { ["datetime"] = "2020-01-03 10:11:12", ["highlighted"] = true, ["notes"] = "${TWO}", ["page"] = 4, ["text"] = "Where had she been?" },
        [3] = { ["datetime"] = "2020-01-04 10:11:12", ["notes"] = "Page 5", ["page"] = 5 },
    },
    ["highlight"] = {
        [4] = { [1] = { ["chapter"] = "One", ["datetime"] = "2020-01-03 10:11:12", ["drawer"] = "lighten", ["text"] = "${TWO}" } },
        [3] = { [1] = { ["chapter"] = "One", ["datetime"] = "2020-01-02 10:11:12", ["drawer"] = "lighten", ["text"] = "${ONE}" } },
    },
}`;
  const { items } = await parseHighlightsBuffer(Buffer.from(old), 'metadata.epub.lua', {});
  assert.deepEqual(items.map((i) => [i.quote, i.note, i.date, i.location]), [[ONE, '', '2020-01-02', '3'], [TWO, 'Where had she been?', '2020-01-03', '4']]);
});

await check('a file in Lua is read, never run', async () => {
  for (const bad of ['return { ["annotations"] = os.execute("x") }', 'return { ["a"] = (function() return 1 end)() }', 'return { ["annotations"] = {', 'x = 1', `return ${'{'.repeat(200)}${'}'.repeat(200)}`]) {
    assert.throws(() => readLuaValue(bad), (e) => e.statusCode === 400, bad.slice(0, 50));
  }
  const at = Date.now();
  assert.throws(() => readLuaValue('return { ["a"] = "' + '\\'.repeat(400001)));
  assert.ok(Date.now() - at < 5000);
  assert.deepEqual([...readLuaValue('--[[ a\nnote ]] return { "a", b = true; [-1.5e2] = nil, \'c\' }')], [[1, 'a'], ['b', true], [-150, null], [2, 'c']]);
  assert.equal(detectImportFormat('init.lua', Buffer.from('return { width = 3 }')), null, 'another program’s own file');
});

const at = Date.UTC(2024, 2, 5, 12, 0, 0);
const KOREADER_JSON = { created_on: at / 1000, version: 'json/1.0.0', documents: [{ title: 'Harbour Light', author: 'Ada Tester', file: '/mnt/onboard/h.epub', number_of_pages: 40, entries: [{ sort: 'highlight', page: 12, time: at / 1000, text: ONE, note: 'Late.', chapter: 'One', drawer: 'lighten' }, { page: 13, time: at / 1000, text: TWO }] }] };
const MOON = ['1', 'indent:false', 'trim:false', '#', '7', 'Harbour Light', '/sdcard/Books/harbour.epub', '/sdcard/books/harbour.epub', '0', '0', '120', '49', '-256', String(at), '', 'Late.<BR>Very.', ONE, '0', '0', '0', '#', '8', 'Harbour Light', '/sdcard/Books/harbour.epub', '/sdcard/books/harbour.epub', '0', '0', '170', '44', '-256', String(at), '', '', TWO, '0', '0', '0', '#', ''].join('\n');
const HYPOTHESIS = {
  export_date: '2024-03-06T00:00:00Z', export_userid: 'acct:me@hypothes.is', client_version: '1.0', annotations: [
    { id: 'a', user: 'acct:me@hypothes.is', uri: 'https://example.org/harbour', created: '2024-03-05T12:00:00.000Z', text: 'Late.', tags: ['sea', ' '], document: { title: ['Harbour Light'] }, target: [{ source: 'https://example.org/harbour', selector: [{ type: 'TextPositionSelector', start: 1, end: 2 }, { type: 'TextQuoteSelector', exact: ONE, prefix: '', suffix: '' }] }] },
    { id: 'b', user: 'acct:me@hypothes.is', uri: 'https://example.org/harbour', created: '2024-03-05T12:00:00.000Z', text: 'An answer.', tags: [], references: ['a'], document: { title: ['Harbour Light'] }, target: [{ source: 'https://example.org/harbour' }] },
    { id: 'c', user: 'acct:other@hypothes.is', uri: 'https://example.org/harbour', created: '2024-03-05T12:00:00.000Z', text: 'Another’s words.', tags: [], document: { title: 'Harbour Light' }, target: [{ selector: [{ type: 'TextQuoteSelector', exact: TWO }] }] },
  ],
};
const CALIBRE = { version: 1, type: 'calibre_highlights', highlights: [{ type: 'highlight', uuid: 'x', highlighted_text: ONE, notes: 'Late.', timestamp: '2024-03-05T12:00:00.000Z', toc_family_titles: ['One'] }, { type: 'highlight', uuid: 'y', removed: true, timestamp: '2024-03-05T12:00:00.000Z' }] };

for (const [name, file, body, source, more] of [
  ['KOReader’s export', 'highlights.json', JSON.stringify(KOREADER_JSON), 'koreader', { count: 2 }],
  ['one book of KOReader’s export', 'Harbour Light.json', JSON.stringify({ ...KOREADER_JSON.documents[0], created_on: 1, version: 'json/1.0.0' }), 'koreader', { count: 2 }],
  ['Moon+ Reader', 'Harbour Light.mrexpt', MOON, 'moon-reader', { count: 2, note: 'Late.\nVery.' }],
  ['Hypothesis', 'hypothesis.json', JSON.stringify(HYPOTHESIS), 'hypothesis', { count: 1, motifs: ['sea'] }],
  ['the answer of Hypothesis’ own address', 'search.json', JSON.stringify({ total: 1, rows: [HYPOTHESIS.annotations[0]] }), 'hypothesis', { count: 1, motifs: ['sea'] }],
  ['Calibre’s viewer', 'Harbour Light.json', JSON.stringify(CALIBRE), 'calibre', { count: 1 }],
  ['Calibre’s list of all marks', 'all.calibre_annotation_collection', JSON.stringify({ version: 1, type: 'calibre_annotation_collection', annotations: [{ ...CALIBRE.highlights[0], book_id: 3, format: 'EPUB' }] }), 'calibre', { count: 1 }],
]) {
  await check(`${name}: the marks stand in the book, with your notes and the day, and not twice`, async () => {
    const { dir, id } = await shelf();
    const first = await importHighlightsBuffer(dir, Buffer.from(body), file);
    assert.deepEqual([first.source, first.total, first.placed, first.waiting], [source, more.count, more.count, 0]);
    const [mark] = await marks(dir, id);
    assert.deepEqual([mark.quote, mark.note, mark.kind, mark.date, mark.source], [ONE, more.note || 'Late.', 'note', '2024-03-05', source]);
    assert.deepEqual(mark.motifs, more.motifs || []);
    const again = await importHighlightsBuffer(dir, Buffer.from(body), file);
    assert.deepEqual([again.placed, again.duplicates], [0, more.count]);
    assert.equal((await marks(dir, id)).length, more.count);
  });
}

function apple(file, library = false) {
  const db = new DatabaseSync(file);
  if (library) {
    db.exec('CREATE TABLE ZBKLIBRARYASSET (Z_PK INTEGER PRIMARY KEY, ZASSETID VARCHAR, ZTITLE VARCHAR, ZAUTHOR VARCHAR)');
    db.prepare('INSERT INTO ZBKLIBRARYASSET (ZASSETID, ZTITLE, ZAUTHOR) VALUES (?, ?, ?), (?, ?, ?)').run('AB12', 'Harbour Light', 'Ada Tester', 'CD34', 'Another Shore', 'Ben Tester');
  } else {
    db.exec('CREATE TABLE ZAEANNOTATION (Z_PK INTEGER PRIMARY KEY, ZANNOTATIONDELETED INTEGER, ZANNOTATIONCREATIONDATE TIMESTAMP, ZANNOTATIONASSETID VARCHAR, ZANNOTATIONNOTE VARCHAR, ZANNOTATIONSELECTEDTEXT VARCHAR)');
    const add = db.prepare('INSERT INTO ZAEANNOTATION (ZANNOTATIONDELETED, ZANNOTATIONCREATIONDATE, ZANNOTATIONASSETID, ZANNOTATIONNOTE, ZANNOTATIONSELECTEDTEXT) VALUES (?, ?, ?, ?, ?)');
    const when = (at - Date.UTC(2001, 0, 1)) / 1000 + 0.25;
    add.run(0, when, 'AB12', 'Late.', ONE);
    add.run(0, when, 'AB12', null, 'last boat');
    add.run(0, when, 'CD34', null, 'Salt and rope and tar.');
    add.run(1, when, 'AB12', null, TWO);
    add.run(0, when, 'AB12', null, null);
  }
  db.close();
}

await check('Apple Books: the marks that wait are named by its other file, and find their book then', async () => {
  const { dir, id } = await shelf();
  const there = path.join(root, 'apple');
  await fs.mkdir(there);
  apple(path.join(there, 'AEAnnotation_v1.sqlite'));
  apple(path.join(there, 'BKLibrary-1.sqlite'), true);
  const [notes, library] = await Promise.all(['AEAnnotation_v1.sqlite', 'BKLibrary-1.sqlite'].map((n) => fs.readFile(path.join(there, n))));
  const first = await importHighlightsBuffer(dir, notes, 'AEAnnotation_v1.sqlite');
  assert.deepEqual([first.source, first.total, first.placed, first.waiting], ['apple-books', 3, 1, 2]);
  assert.deepEqual((await marks(dir, id)).map((m) => [m.quote, m.note, m.date]), [[ONE, 'Late.', '2024-03-05']]);
  assert.equal((await listWaitingHighlights(dir)).books.length, 2, 'two books, though their names are not known');
  const second = await importHighlightsBuffer(dir, library, 'BKLibrary-1.sqlite');
  assert.deepEqual([second.named, second.placed], [2, 1]);
  assert.deepEqual((await marks(dir, id)).map((m) => m.quote), [ONE, 'last boat']);
  const { books } = await listWaitingHighlights(dir);
  assert.deepEqual(books.map((b) => [b.title, b.author, b.items.length]), [['Another Shore', 'Ben Tester', 1]]);
  const again = await importHighlightsBuffer(dir, notes, 'AEAnnotation_v1.sqlite');
  assert.deepEqual([again.placed, again.waiting, again.duplicates], [0, 0, 3]);
  assert.deepEqual(await fs.readFile(path.join(there, 'AEAnnotation_v1.sqlite')), notes);

  // The names first: they are kept for the marks that come after them.
  const other = await shelf();
  const names = await importHighlightsBuffer(other.dir, library, 'BKLibrary-1.sqlite');
  assert.deepEqual([names.names, names.named, names.placed, names.waiting], [2, 0, 0, 0]);
  const then = await importHighlightsBuffer(other.dir, notes, 'AEAnnotation_v1.sqlite');
  assert.deepEqual([then.placed, then.waiting], [2, 1]);
  assert.deepEqual((await listWaitingHighlights(other.dir)).books.map((b) => [b.title, b.author]), [['Another Shore', 'Ben Tester']]);
  const once = await importHighlightsBuffer(other.dir, library, 'BKLibrary-1.sqlite');
  assert.deepEqual([once.named, once.placed], [0, 0]);
  assert.equal((await importHighlightsBuffer(other.dir, notes, 'AEAnnotation_v1.sqlite')).duplicates, 3);
});

await check('a whole folder of them at once: what holds highlights is taken, and another program’s own files are not', async () => {
  const { dir, id } = await shelf();
  const from = path.join(root, 'folder');
  const put = async (rel, body) => { await fs.mkdir(path.dirname(path.join(from, rel)), { recursive: true }); await fs.writeFile(path.join(from, rel), body); };
  await put('Harbour Light.sdr/metadata.epub.lua', KOREADER.replace(/\["doc_props"\] = \{[\s\S]*?\n {4}\},\n/, ''));
  await put('Harbour Light.sdr/custom_metadata.lua', 'return { ["custom_props"] = {} }');
  await put('exports/hypothesis.json', JSON.stringify(HYPOTHESIS, null, 2));
  await put('exports/koreader.json', JSON.stringify(KOREADER_JSON).replace(/"entries":\[\{/, '"entries":[{"note":"Set {a, b} = \\"1\\"",'));
  await put('exports/package.json', '{"name":"something","version":"1.0.0"}');
  await put('exports/broken.json', '{"entries": [');
  await put('exports/Harbour Light.mrexpt', MOON);
  await put('init.lua', 'return {}');
  await put('Zuider Sea.md', '# Zuider Sea\n\nA dyke was built across it, and the sea became a lake.\n');
  await put('An early list.calibre_highlights', JSON.stringify({ ...CALIBRE, highlights: [{ ...CALIBRE.highlights[0], highlighted_text: 'A dyke was built across it, and the sea became a lake.' }] }));
  await fs.mkdir(path.join(from, 'Documents'));
  apple(path.join(from, 'Documents/AEAnnotation_v1.sqlite'));
  apple(path.join(from, 'Documents/BKLibrary-1.sqlite'), true);
  const queue = await getImportQueue(dir);
  const { items } = await queue.enqueueFolder(from, { allowOutsideArchive: true });
  assert.deepEqual(items.map((i) => i.filename).sort(), ['AEAnnotation_v1.sqlite', 'An early list.calibre_highlights', 'BKLibrary-1.sqlite', 'Harbour Light.mrexpt', 'Zuider Sea.md', 'hypothesis.json', 'koreader.json', 'metadata.epub.lua']);
  for (let n = 0; n < 400 && queue.records.some((r) => r.state === 'waiting' || r.state === 'reading'); n++) await new Promise((done) => setTimeout(done, 25));
  assert.deepEqual(queue.records.filter((r) => r.state !== 'done').map((r) => `${r.filename}: ${r.error}`), []);
  assert.equal(queue.records.find((r) => r.filename.startsWith('An early')).highlights.placed, 1, 'its book came after it');
  const names = queue.records.find((r) => r.filename.startsWith('BKLibrary'));
  assert.deepEqual([names.highlights.named, names.highlights.placed, names.highlights.fromWaiting], [2, 1, 1]);
  const placed = await marks(dir, id);
  assert.ok(placed.some((m) => m.quote.startsWith('The café')) && placed.some((m) => m.source === 'moon-reader'));
  await closeImportQueue(dir);
});

await check('a file that is damaged is said to be, and nothing is written', async () => {
  const { dir, id } = await shelf();
  await assert.rejects(importHighlightsBuffer(dir, Buffer.from(KOREADER.slice(0, 700)), 'metadata.epub.lua'), { statusCode: 400 });
  const torn = path.join(root, 'torn.sqlite');
  apple(torn);
  const bytes = await fs.readFile(torn);
  await assert.rejects(importHighlightsBuffer(dir, bytes.subarray(0, 5000), 'AEAnnotation.sqlite'), { statusCode: 400 });
  assert.deepEqual(await marks(dir, id), []);
  const damaged = { statusCode: 400, message: /^Could not read this (?:KOReader )?file\. Check that it is not damaged\.$/ };
  for (const [name, body] of [['broken.calibre_highlights', '{"version":1,"type":"calibre_highlights","highlights":[{'], ['metadata.epub.lua', '-- comment\nreturn {\n["percent_finished"] = 0.5'], ['mine.json', JSON.stringify(KOREADER_JSON).slice(0, -20)]]) {
    await assert.rejects(importBuffer(dir, Buffer.from(body), name), damaged, name);
  }
  await assert.rejects(importBuffer(dir, Buffer.from('{"name":'), 'package.json'), /Unsupported/);
});

await check('a file named after its book, numbers KOReader writes as 0/0, and a file of its own with no marks in it', async () => {
  const { dir, id } = await shelf();
  const short = { version: 1, type: 'calibre_highlights', highlights: [{ type: 'highlight', uuid: 'u-short', highlighted_text: 'the corner', timestamp: '2024-03-05T12:00:00Z' }] };
  assert.equal((await importHighlightsBuffer(dir, Buffer.from(JSON.stringify(short)), 'Harbour Light.calibre_highlights')).placed, 1);
  await importHighlightsBuffer(dir, Buffer.from(JSON.stringify(short)), 'Another Shore.calibre_highlights');
  assert.deepEqual((await listWaitingHighlights(dir)).books.map((b) => b.title), ['Another Shore']);
  assert.equal((await importHighlightsBuffer(dir, Buffer.from(KOREADER.replace('0.51', '0/0').replace('= -3', '= -1/0')), 'metadata.epub.lua')).placed, 2);
  assert.equal((await marks(dir, id)).length, 3);
  const none = await importBuffer(dir, Buffer.from('return { ["percent_finished"] = 0.25, ["stats"] = { ["title"] = "Harbour Light" } }'), 'metadata.epub.lua');
  assert.deepEqual([none.kind, none.total], ['highlights', 0]);
});

await check('the kept names of Apple Books can be damaged, and the marks come all the same', async () => {
  const { dir } = await shelf();
  await fs.mkdir(path.join(dir, 'highlights'), { recursive: true });
  const db = path.join(root, 'after-null.sqlite');
  apple(db);
  for (const kept of ['null', '[]', '7', '{']) {
    await fs.writeFile(path.join(dir, 'highlights', 'apple-books.json'), kept);
    const res = await importHighlightsBuffer(dir, await fs.readFile(db), 'AEAnnotation.sqlite');
    assert.equal(res.placed + res.waiting + res.duplicates, 3, kept);
  }
});

await check('uploaded KOReader metadata.epub.lua keeps its .sdr book title via relPath', async () => {
  const { dir } = await shelf();
  const bareLua = 'return { ["annotations"] = { [1] = { ["drawer"] = "lighten", ["text"] = "Call me Ishmael." } } }';
  const queue = getImportQueue(dir);
  await queue.enqueueBuffer(Buffer.from(bareLua, 'utf8'), 'metadata.epub.lua', { relPath: 'Moby Dick.sdr/metadata.epub.lua' });
  for (let n = 0; n < 400 && queue.records.some((r) => r.state === 'waiting' || r.state === 'reading'); n++) await new Promise((done) => setTimeout(done, 25));
  await queue.saveChain;
  const waiting = await listWaitingHighlights(dir);
  assert.equal(waiting.books.length, 1);
  assert.equal(waiting.books[0].title, 'Moby Dick');
  await closeImportQueue(dir);
});

await fs.rm(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }).catch(() => {});
console.log(`failed: ${failed}`);
process.exitCode = failed ? 1 : 0;
