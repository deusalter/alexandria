// Kindle's own files, MOBI and AZW3: the older kind and the newer, packed in every way there is, both in one file; and
// those that are protected, of another kind, or damaged.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { closeArchiveIndex } from '../server/archive.mjs';
import { resolveCheck, runCheck } from '../server/check/index.mjs';
import { runCalibreImport } from '../server/import/calibre.mjs';
import { importBuffer, detectImportFormat } from '../server/import/index.mjs';
import { epubFromMobi, importMobiFile } from '../server/import/mobi.mjs';
import { closeImportQueue, getImportQueue } from '../server/import/queue.mjs';
import { closeNoteIndex } from '../server/notes/index-db.mjs';
import { calibreLibrary, picture } from './helpers/calibre-library.mjs';
import { bothKindles, newerKindle, olderKindle, palmText } from './helpers/kindle-file.mjs';

let failed = 0;
async function check(name, fn) {
  try {
    await fn();
    console.log(`PASS: ${name}`);
  } catch (err) {
    failed += 1;
    console.log(`FAIL: ${name} — ${String(err?.message || err).replace(/\s+/g, ' ').slice(0, 600)}`);
  }
}

const root = await fs.mkdtemp(path.join(os.tmpdir(), 'alexandria-kindle-'));
let n = 0;
/** Brings a file in, into an archive of its own, and gives back what is there then. */
async function read(bytes, filename) {
  const archive = path.join(root, `archive-${++n}`);
  await fs.mkdir(archive);
  const { work } = await importBuffer(archive, bytes, filename);
  const dir = path.join(archive, 'books', work.id);
  const chapters = [];
  for (const f of (await fs.readdir(path.join(dir, 'text'))).sort()) chapters.push(JSON.parse(await fs.readFile(path.join(dir, 'text', f), 'utf8')));
  return { archive, work, dir, chapters, files: await fs.readdir(dir), words: chapters.flatMap((c) => c.blocks.map((b) => b.text || '')).join('\n') };
}
const said = (fn) => { try { fn(); return null; } catch (err) { return { status: err.statusCode, message: err.message }; } };

// ---------- two books ----------

const tide = Array.from({ length: 140 }, (_, i) => `<p height="0pt" width="1em">On day ${i + 1} the harbour master — a careful man — wrote “${i * 37 + 11} fathoms” into the book by the door, and said that the tide was as it had to be.</p>`).join('');
// Kindle's tool leaves an empty link where a place was: a table full of them is still a table.
const oil = `<table>${['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'].map((day, i) => `<tr><td>${day}</td><td>${i + 3} gallons</td></tr><a></a>`).join('')}</table>`;
const older = {
  title: 'The Harbour Book',
  authors: ['Ada Tester', 'Ben Writer'],
  more: [[101, 'Quay Press'], [105, 'Harbours'], [105, 'Tides'], [106, '1924-05-01']],
  cover: 0,
  pictures: [picture([32, 74, 90]), picture([112, 46, 50])],
  contents: [{ label: 'Chapter 1. The Quay', to: 'quay' }, { label: 'Chapter 2. The Light', to: 'light' }, { label: 'The Lamp & Its Keeper', to: 'keeper', level: 1 }],
  html: '<html><head><guide><reference type="toc" title="Contents" {{list}} /></guide></head><body>'
    + '<p align="center"><font size="6"><b>The Harbour Book</b></font></p><mbp:pagebreak/>'
    + `[[quay]]<p height="3em" width="0pt" align="center"><font size="5"><b> Chapter 1. The Quay </b></font></p><p>Nobody was awake.<a {{note}}>[[back]]<sup>1</sup></a> The boats lay still.[[back2]]<a {{note2}}>[2]</a></p><p><img recindex="00002" alt="The quay by night"></p>${tide}<mbp:pagebreak/>`
    + '[[light]]<p align="center"><b>Chapter 2. The Light</b></p><p>It turned all night, as {{pic:9}}lights do.</p>' + oil + '<p>The oil came up by the stair.<sup>[[l3]]<a {{n3}}><u>[3]</u></a></sup></p><blockquote><blockquote> <a {{l3}}><u>[3]</u></a> From the town.</blockquote>[[n3]]<a></a></blockquote><p>In the morning it was put out.<a {{n4}}>[[l4]]4</a></p><blockquote>[[n4]]<a {{l4}}>4</a>. By hand.</blockquote>[[keeper]]<p><b>The Lamp &amp; Its Keeper</b></p><p>He was seventy, and climbed it twice a day.</p><mbp:pagebreak/>'
    + '<p>[[note]]<a {{back}}>1</a> Except for the cat.</p><p>It sat on the wall.</p>[[note2]]<p><a {{back2}}>[2]</a> And the gulls.</p><mbp:pagebreak/>'
    + '[[list]]<p><b>Contents</b></p><blockquote><blockquote><a {{quay}}>Chapter 1. The Quay</a></blockquote></blockquote><blockquote><blockquote><a {{light}}>Chapter 2. The Light</a></blockquote></blockquote></body></html>',
};
const page = (title, ...pieces) => ({ skeleton: `<?xml version="1.0" encoding="UTF-8"?><html xmlns="http://www.w3.org/1999/xhtml"><head><title>${title}</title><link rel="stylesheet" type="text/css" href="{{flow:1:text/css}}"/></head><body class="calibre">|</body></html>`, pieces });
const newer = {
  title: 'The Harbour Book',
  authors: ['Ada Tester'],
  more: [[524, 'en'], [105, 'Harbours']],
  cover: 0,
  pictures: [picture([32, 74, 90]), picture([112, 46, 50])],
  flows: ['.calibre { margin: 0; background: url({{pic:2}}) }'],
  contents: [{ label: 'Chapter 1. The Quay', piece: 0, id: 'c1' }, { label: 'Chapter 2. The Light', piece: 2, id: 'c2' }],
  guide: [{ type: 'text', piece: 0 }],
  pages: [
    page('One', '<h2 id="c1">Chapter 1. The Quay</h2><p>Nobody was awake.<a id="r1" href="{{piece:3:n1}}">1</a> The boats lay still — all of them.</p>', `<p><img src="{{pic:2}}" alt="The quay by night"/></p><div>${tide.replace(/ height="0pt" width="1em"/g, '')}</div>`),
    page('Two', '<h2 id="c2">Chapter 2. The Light</h2><p>It turned all night, as lights do. <a href="{{piece:0:c1}}">Down on the quay</a> it could be seen.</p><p>The oil came up by the stair.<a id="r3" href="{{piece:2:n3}}"><sup>[3]</sup></a></p><p id="n3"><a href="{{piece:2:r3}}">[3]</a> From the town.</p><p>In the morning it was put out.<a id="r4" href="{{piece:2:n4}}">4</a></p><p id="n4"><a href="{{piece:2:r4}}">4</a>. By hand.</p>'),
    page('Notes', '<p class="calibre5" id="n1"><a href="{{piece:0:r1}}">1</a> Except for the cat.</p>'),
  ],
};
/** What stands under its own line is a note, and what comes after it is the book again. */
const theLight = (chapter) => {
  assert.deepEqual(chapter.footnotes.map((f) => [f.mark, ...f.paragraphs]), [['3', 'From the town.'], ['4', 'By hand.']]);
  assert.deepEqual(chapter.blocks.map((b) => b.text).slice(1), ['The oil came up by the stair.', 'In the morning it was put out.']);
};
const everyDay = (words) => { for (let i = 0; i < 140; i++) assert.ok(words.includes(`On day ${i + 1} the harbour master — a careful man — wrote “${i * 37 + 11} fathoms” into the book`), `day ${i + 1} is there word for word`); };

// ---------- reading them ----------

await check('the older kind: words, chapters, notes, pictures, cover, and the file itself', async () => {
  const bytes = olderKindle({ ...older, trailing: 3 });
  assert.equal(detectImportFormat('book', bytes), 'mobi');
  const { work, chapters, words, dir, files } = await read(bytes, 'The Harbour Book.mobi');
  assert.equal(work.title, 'The Harbour Book');
  assert.equal(work.author, 'Ada Tester, Ben Writer');
  assert.deepEqual(work.subjects, ['Harbours', 'Tides']);
  assert.equal(work.sourceFormat, 'mobi');
  assert.ok(files.includes('source.mobi') && files.some((f) => f.startsWith('cover.')), files.join(' '));
  assert.ok((await fs.readFile(path.join(dir, 'source.mobi'))).equals(bytes), 'the file is kept as it came');
  assert.deepEqual(chapters.slice(0, 2).map((c) => c.blocks.find((b) => b.text).text.slice(0, 17)), ['Nobody was awake.', 'It turned all nig'], 'a title is not a line of the text');
  assert.match(JSON.stringify(work.toc), /The Quay.*The Light.*The Lamp & Its Keeper/);
  everyDay(words);
  assert.ok(!/filepos|recindex|pagebreak/.test(JSON.stringify(chapters)));
  assert.deepEqual(chapters[0].footnotes.map((f) => f.paragraphs.join('|')), ['Except for the cat.|It sat on the wall.', 'And the gulls.'], 'two marks that lead to each other are a note');
  assert.equal(chapters[0].blocks[0].text, 'Nobody was awake. The boats lay still.');
  assert.match(chapters[1].blocks[1].text, /^Monday \| 3 gallons\n[\s\S]*Saturday \| 8 gallons$/);
  chapters[1].blocks.splice(1, 1);
  theLight(chapters[1]);
  assert.equal((await fs.readdir(path.join(dir, 'assets'))).length, 1, 'the picture of the quay');
});

await check('the older kind, packed the other way, in the old letters, with its page of contents for a table', async () => {
  const { chapters, words, work } = await read(olderKindle({ ...older, contents: [], packing: 'huff', codepage: 1252 }), 'harbour.prc');
  everyDay(words);
  assert.equal(work.sourceFormat, 'mobi');
  assert.deepEqual(chapters.slice(0, 2).map((c) => c.blocks.find((b) => b.text).text.slice(0, 17)), ['Nobody was awake.', 'It turned all nig']);
  assert.ok(!words.includes('Contents'), 'the page of contents is not a page to read');
});

await check('the newer kind: the pieces go together, and links, pictures and notes find their place', async () => {
  const bytes = newerKindle(newer);
  const { work, chapters, words, dir, files } = await read(bytes, 'The Harbour Book.azw3');
  assert.equal(work.sourceFormat, 'azw3');
  assert.ok((await fs.readFile(path.join(dir, 'source.azw3'))).equals(bytes));
  assert.ok(files.some((f) => f.startsWith('cover.')));
  everyDay(words);
  assert.equal(chapters.length, 2);
  assert.equal(chapters[0].blocks[0].text.replace(/\d/g, ''), 'Nobody was awake. The boats lay still — all of them.');
  assert.deepEqual(chapters[0].footnotes.map((f) => [f.mark, ...f.paragraphs]), [['1', 'Except for the cat.']]);
  theLight(chapters[1]);
  assert.equal((await fs.readdir(path.join(dir, 'assets'))).length, 1);
  everyDay((await read(newerKindle({ ...newer, packing: 'huff' }), 'packed.azw3')).words);
  everyDay((await read(newerKindle({ ...newer, packing: 'none', trailing: 0 }), 'open.azw3')).words);
});

await check('both kinds in one file: the newer one is read', async () => {
  const { chapters, words, dir } = await read(bothKindles(older, newer), 'both.mobi');
  everyDay(words);
  assert.match(chapters[0].blocks[0].text, /The boats lay still — all of them/);
  assert.equal((await fs.readdir(path.join(dir, 'assets'))).length, 1, 'its pictures stand with the older one');
});

await check('other letters, and a book from right to left', async () => {
  const russian = await read(olderKindle({ title: 'Гавань', authors: ['Анна Смотритель'], codepage: 1251, contents: [{ label: 'Глава 1', to: 'one' }], html: '<html><body>[[one]]<p><b>Глава 1</b></p><p>Никто не проснулся, и лодки стояли тихо у берега.</p></body></html>' }), 'harbour.mobi');
  assert.deepEqual([russian.work.title, russian.work.author, russian.chapters[0].blocks[0].text], ['Гавань', 'Анна Смотритель', 'Никто не проснулся, и лодки стояли тихо у берега.']);
  const hebrew = await read(newerKindle({ title: 'הנמל', authors: ['עדה כהן'], more: [[524, 'he'], [527, 'rtl']], contents: [{ label: 'הרציף', piece: 0, id: 'a' }], pages: [{ skeleton: '<html><head><title>x</title></head><body>|</body></html>', pieces: ['<h1 id="a">הרציף</h1><p>איש לא היה ער, והסירות עמדו בשקט ליד החוף כל הלילה.</p>'] }] }), 'harbour.azw3');
  assert.equal(hebrew.chapters[0].dir, 'rtl');
  assert.equal(hebrew.chapters[0].blocks[0].text, 'איש לא היה ער, והסירות עמדו בשקט ליד החוף כל הלילה.');
});

await check('a plain text for the Palm keeps its paragraphs', async () => {
  const { work, chapters } = await read(palmText('Nobody was awake.\nThe boats < the quay & lay still.\n\nIt turned all night.\n', 'Harbour_Notes'), 'notes.prc');
  assert.equal(work.title, 'Harbour Notes');
  assert.deepEqual(chapters[0].blocks.map((b) => b.text), ['Nobody was awake.', 'The boats < the quay & lay still.', 'It turned all night.']);
});

// ---------- not reading them ----------

await check('a protected book says so, another kind says so, and nothing of them stays', async () => {
  assert.equal(said(() => epubFromMobi(bothKindles(older, { ...newer, encryption: 2 })))?.message, 'This Kindle file is protected against copying and cannot be opened here.');
  const shut = 'This Kindle file is protected against copying and cannot be opened here.';
  const other = 'This kind of Kindle file cannot be read here. MOBI and AZW3 can.';
  const archive = path.join(root, 'closed');
  await fs.mkdir(archive);
  for (const [bytes, name, message] of [
    [olderKindle({ ...older, encryption: 2 }), 'shop.azw', shut],
    [newerKindle({ ...newer, encryption: 1 }), 'shop.azw3', shut],
    [Buffer.concat([Buffer.from('\xeaDRMION\xee', 'latin1'), Buffer.alloc(200)]), 'newest.azw', shut],
    [Buffer.concat([Buffer.from('CONT\x02\x00', 'latin1'), Buffer.alloc(200)]), 'newest.azw3', other],
    [Buffer.concat([Buffer.from('TPZ0', 'latin1'), Buffer.alloc(200)]), 'topaz.azw', other],
    [olderKindle({ ...older, contents: [], html: '%MOP pages of a printed book' }), 'printed.azw', other],
    [Buffer.from('not a book at all, only a few words in a file with that name'), 'words.mobi', 'File is not a Kindle book.'],
  ]) {
    await assert.rejects(importBuffer(archive, bytes, name), { statusCode: 400, message }, name);
  }
  assert.deepEqual((await fs.readdir(path.join(archive, 'books')).catch(() => [])).filter((f) => !f.startsWith('.')), []);
});

await check('damaged files, cut off or with wrong bytes, end in a plain sentence or a book, and soon', async () => {
  let seed = 7;
  const random = (max) => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed % max; };
  const small = { ...older, html: older.html.replace(tide, tide.slice(0, 6000)) };
  const files = [olderKindle({ ...small, trailing: 3 }), olderKindle({ ...small, packing: 'huff', trailing: 1 }), newerKindle(newer), newerKindle({ ...newer, packing: 'huff' }), bothKindles(small, newer), palmText('Nobody was awake.\n'.repeat(400), 'Notes')];
  const broken = [];
  for (const bytes of files) {
    for (let i = 0; i < 30; i++) broken.push(bytes.subarray(0, Math.floor((bytes.length * i) / 30)));
    const records = bytes.readUInt16BE(76);
    const first = bytes.readUInt32BE(78);
    for (let i = 0; i < 120; i++) {
      const copy = Buffer.from(bytes);
      // One in three in the list of records, one in the first record, one in the first bytes of any record (the tables).
      const at = i % 3 === 0 ? 60 + random(18 + records * 8) : i % 3 === 1 ? first + random(300) : copy.readUInt32BE(78 + random(records) * 8) + random(230);
      for (let k = 0; k <= i % 4 && at + k < copy.length; k++) copy[at + k] = [0, 0xff, random(256)][i % 3 === 0 ? 2 : random(3)];
      broken.push(copy);
    }
  }
  const plain = /^(?:This Kindle file is (?:damaged and cannot be read|protected against copying and cannot be opened here)|This Kindle file holds more than can be read safely|This kind of Kindle file cannot be read here\. MOBI and AZW3 can|File is not a Kindle book)\.$/;
  const heard = { read: 0, damaged: 0 };
  let slowest = 0;
  const readable = [];
  for (const bytes of broken) {
    const start = performance.now();
    let epub;
    const err = said(() => { epub = epubFromMobi(bytes); });
    slowest = Math.max(slowest, performance.now() - start);
    if (err) { heard.damaged += 1; assert.ok(err.status === 400 || err.status === 413, JSON.stringify(err)); assert.match(err.message, plain); } else { heard.read += 1; readable.push(bytes); }
  }
  assert.ok(heard.damaged > 200 && heard.read > 100, JSON.stringify(heard));
  assert.ok(slowest < 3000, `the slowest took ${Math.round(slowest)} ms`);
  // What can be read goes on through the whole import, and ends in a book or a plain sentence there as well.
  const archive = path.join(root, 'damaged');
  await fs.mkdir(archive);
  for (const bytes of readable.filter((_, i) => i % 12 === 0)) {
    await importBuffer(archive, bytes, 'damaged.mobi', { onDuplicate: 'rename' }).then(() => {}, (err) => assert.ok(err.statusCode >= 400 && err.statusCode < 500, err.stack));
  }
});

await check('a small file that names one place thousands of times is refused at once, and a long one is read soon', async () => {
  const much = { status: 413, message: 'This Kindle file holds more than can be read safely.' };
  const soon = (bytes, what) => { const start = performance.now(); const err = said(() => epubFromMobi(bytes)); assert.ok(performance.now() - start < 2500, `${what}: ${Math.round(performance.now() - start)} ms`); return err; };
  const long = { ...newer, packing: 'none', pages: [page('One', `<h2 id="c1">Chapter 1. The Quay</h2>${'<p>The boats lay still.</p>'.repeat(4000)}`)], contents: [], guide: [] };
  assert.deepEqual(soon(newerKindle({ ...long, again: { pages: 2500 } }), 'pages'), much);
  assert.deepEqual(soon(newerKindle({ ...long, again: { files: 3000 } }), 'files'), much);
  // One long name, and thousands of links to it: in the page, in the contents, and in the list of its parts.
  const name = 'a'.repeat(50000);
  const named = { ...long, pages: [page('One', `<h2 id="${name}">Chapter 1. The Quay</h2><p>Still.</p>`)] };
  assert.deepEqual(soon(newerKindle({ ...named, pages: [page('One', `<h2 id="${name}">Chapter 1. The Quay</h2><p>Still.</p>${'<a href="{{piece:0:c1}}">x</a>'.replace('{{piece:0:c1}}', 'kindle:pos:fid:0000:off:0000000005').repeat(4000)}`)] }), 'links'), much);
  assert.deepEqual(soon(newerKindle({ ...named, contents: Array.from({ length: 900 }, (_, i) => ({ label: `Part ${i}`, piece: 0, id: name })) }), 'contents'), much);
  assert.deepEqual(soon(newerKindle({ ...named, guide: Array.from({ length: 900 }, (_, i) => ({ type: `part${i}`, piece: 0 })) }), 'the list of parts'), much);
  assert.deepEqual(soon(olderKindle({ ...older, contents: [], packing: 'nothing' }), 'words of nothing'), much);
  const plain = { ...older, packing: 'none', contents: [] };
  assert.deepEqual(soon(olderKindle({ ...plain, html: `<html><body>${'<p>Still.</p><mbp:pagebreak/>'.repeat(6000)}</body></html>` }), 'page breaks'), much);
  assert.deepEqual(soon(olderKindle({ ...plain, html: `<html><body><p>Still.</p>${'<a filepos=20>x</a>'.repeat(600000)}</body></html>` }), 'links of the older kind'), much);
  assert.equal(soon(newerKindle({ ...long, more: Array.from({ length: 30000 }, () => [105, 'Tides']) }), 'words about the book'), null);
  assert.equal(soon(olderKindle({ ...plain, html: `<html><body>${'<blockquote>'.repeat(40000)}<a {{end}}>link</a>[[end]]</body></html>` }), 'quotations'), null);
  const places = 20000;
  assert.equal(soon(olderKindle({ ...plain, html: `<html><body>${' '.repeat(places)}<p>${Array.from({ length: places }, (_, i) => `<a filepos=${12 + i}>x</a>`).join('')}</p></body></html>` }), 'places'), null);
});

await check('what a Kindle file can say in another way: signs in its contents, empty links, other quotation marks', async () => {
  const list = older.html.replace('<a {{quay}}>Chapter 1. The Quay</a>', '<a href="" {{quay}}>The Quay &mdash; Caf&eacute; &amp; Pier</a>').replace('<img recindex="00002"', '<img src="" recindex="00002"');
  const first = await read(olderKindle({ ...older, html: list.replace('<font size="5"><b> Chapter 1. The Quay </b></font>', '<font size="5"><b> The Quay &mdash; Caf&eacute; &amp; Pier </b></font>'), contents: [] }), 'harbour.mobi');
  assert.equal(first.chapters[0].title ?? first.work.toc[0].label, 'The Quay — Café & Pier');
  assert.ok(!first.chapters[0].blocks.some((b) => b.type !== 'heading' && /^The Quay — Café/.test(b.text || '')), JSON.stringify(first.chapters[0].blocks.slice(0, 2)).slice(0, 300));
  assert.equal(first.work.toc[0].label, 'The Quay — Café & Pier', JSON.stringify(first.work.toc));
  assert.ok(first.chapters.some((c) => c.blocks.some((b) => b.type === 'image' || b.src)), 'the picture is there');
  const pages = newer.pages.map((p) => ({ ...p, pieces: p.pieces.map((s) => s.replace(/href="(\{\{piece[^"]*)"/g, "href='$1'").replace('Except for the cat.</p>', 'Except for the cat.</p >')) }));
  const second = await read(newerKindle({ ...newer, pages }), 'harbour.azw3');
  assert.deepEqual(second.chapters[0].footnotes.map((f) => [f.mark, ...f.paragraphs]), [['1', 'Except for the cat.']]);
  theLight(second.chapters[1]);
});

await check('a book in the archive\'s own folders is read from there', async () => {
  const archive = path.join(root, 'inside');
  await fs.mkdir(path.join(archive, 'inbox'), { recursive: true });
  await fs.writeFile(path.join(archive, 'inbox', 'harbour.mobi'), olderKindle(older));
  assert.equal((await importMobiFile(archive, 'inbox/harbour.mobi')).work.title, 'The Harbour Book');
  await assert.rejects(importMobiFile(archive, '../outside.mobi'), { statusCode: 403 });
});

await check('a chapter and a picture that are lost come back from the Kindle file kept beside the book', async () => {
  for (const [bytes, name] of [[olderKindle(older), 'harbour.mobi'], [newerKindle(newer), 'harbour.azw3']]) {
    const { archive, dir } = await read(bytes, name);
    const look = () => runCheck(archive, { retryMs: 0, synced: false, full: true });
    assert.deepEqual((await look()).items, []);
    const lost = [path.join(dir, 'text', (await fs.readdir(path.join(dir, 'text'))).sort()[1]), path.join(dir, 'assets', (await fs.readdir(path.join(dir, 'assets'))).sort()[0])];
    const were = await Promise.all(lost.map((f) => fs.readFile(f)));
    for (const f of lost) await fs.rm(f);
    const { items } = await look();
    assert.deepEqual(items.map((i) => i.fix.kind), ['book'], name + ': ' + JSON.stringify(items));
    await resolveCheck(archive, { id: items[0].id });
    for (const [i, f] of lost.entries()) assert.ok(were[i].equals(await fs.readFile(f)), name + ': ' + path.basename(f));
    // The Kindle file itself, changed and then gone.
    const kept = path.join(dir, 'source' + path.extname(name));
    await fs.writeFile(kept, 'CORRUPTED');
    assert.deepEqual((await look()).items.map((i) => i.code), ['book'], name + ': a changed file is named');
    await fs.rm(kept);
    assert.deepEqual((await look()).items.map((i) => i.code), ['book'], name + ': a file that is gone is named');
    closeNoteIndex(archive);
    await closeArchiveIndex(archive);
  }
});

await check('Calibre: a book that is only there for the Kindle comes, and a protected one comes in its next format', async () => {
  const archive = path.join(root, 'calibre');
  const library = path.join(root, 'Calibre Library');
  await calibreLibrary(library, [
    { title: 'The Harbour Book', author: 'Ada Tester', files: { mobi: olderKindle(older), azw3: newerKindle(newer) } },
    { title: 'The Tide Table', author: 'Ben Writer', files: { azw3: newerKindle({ ...newer, title: 'The Tide Table', encryption: 2 }), txt: 'The Tide Table\nby Ben Writer\n\nChapter 1\n\nHigh water at six, and again at half past six in the evening.\n' } },
    { title: 'The Shut Book', author: 'Cy Seller', files: { azw3: newerKindle({ ...newer, title: 'The Shut Book', encryption: 2 }) } },
  ]);
  const queue = getImportQueue(archive);
  await runCalibreImport(archive, { folder: library });
  const end = Date.now() + 30000;
  let items;
  do { await new Promise((r) => setTimeout(r, 25)); ({ items } = await queue.list()); } while (items.some((i) => i.state === 'waiting' || i.state === 'reading') && Date.now() < end);
  await queue.saveChain;
  closeImportQueue(archive);
  assert.deepEqual(items.map((i) => [path.extname(i.filename), i.state, i.error || '']), [['.azw3', 'done', ''], ['.txt', 'done', ''], ['.azw3', 'failed', 'This Kindle file is protected against copying and cannot be opened here.']]);
});

await fs.rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
console.log(`\nfailed: ${failed}`);
process.exitCode = failed ? 1 : 0;
