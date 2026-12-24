#!/usr/bin/env node
// The headings at the beginning of a chapter of an e-book. It is called what it calls itself, not by the title of the book
// that stands over the first one once more; and a second line, "Against Melancholy itself" under "MEMB. VIII", stays on its page.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import AdmZip from 'adm-zip';
import { importEpubBuffer } from '../server/epub.mjs';

let failed = 0;
async function check(name, fn) {
  try { await fn(); console.log(`PASS: ${name}`); } catch (err) { failed++; console.log(`FAIL: ${name} — ${String(err?.message || err).replace(/\s+/g, ' ').trim()}`); }
}
const archive = await fs.mkdtemp(path.join(os.tmpdir(), 'alx-heads-'));
const ROAD = 'The road over the hill was old, and the people of the valley kept it, each family its own part, from one spring to the next.';

/** Makes a book of these files, and returns of each chapter its number, its name and what stands in it, a heading with a # before it. */
async function book(title, files, toc = []) {
  const zip = new AdmZip(), names = files.map((_, i) => `${i + 1}.xhtml`), add = (name, text) => zip.addFile(name, Buffer.from(text, 'utf8'));
  add('mimetype', 'application/epub+zip');
  add('META-INF/container.xml', '<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container"><rootfiles><rootfile full-path="book.opf" media-type="application/oebps-package+xml"/></rootfiles></container>');
  add('book.opf', `<package xmlns="http://www.idpf.org/2007/opf" version="2.0" unique-identifier="u"><metadata xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:identifier id="u">${title}</dc:identifier><dc:title>${title}</dc:title><dc:creator>A. Maker</dc:creator><dc:language>en</dc:language></metadata>
    <manifest>${names.map((n, i) => `<item id="f${i}" href="${n}" media-type="application/xhtml+xml"/>`).join('')}<item id="ncx" href="toc.ncx" media-type="application/x-dtbncx+xml"/></manifest>
    <spine toc="ncx">${names.map((_, i) => `<itemref idref="f${i}"/>`).join('')}</spine></package>`);
  add('toc.ncx', `<ncx xmlns="http://www.daisy.org/z3986/2005/ncx/" version="2005-1"><navMap>${toc.map(([label, src], i) => `<navPoint id="n${i}" playOrder="${i + 1}"><navLabel><text>${label}</text></navLabel><content src="${src}"/></navPoint>`).join('')}</navMap></ncx>`);
  names.forEach((n, i) => add(n, `<?xml version="1.0" encoding="UTF-8"?><html xmlns="http://www.w3.org/1999/xhtml"><head><title>${title}</title></head><body>${files[i]}</body></html>`));
  const { work } = await importEpubBuffer(archive, zip.toBuffer(), `${title}.epub`), dir = path.join(archive, 'books', work.id, 'text'), texts = [];
  for (const f of (await fs.readdir(dir)).filter((n) => n.endsWith('.json')).sort()) texts.push(JSON.parse(await fs.readFile(path.join(dir, f), 'utf8')));
  return texts.map((t) => [t.label || '', t.title, ...t.blocks.map((b) => (b.kind === 'h' ? '#' : '') + b.text)]);
}
const p = `<p>${ROAD}</p>`, LONG = Array(5).fill(ROAD);

try {
  await check('The first chapter is called what it calls itself, not by the title of the book over it', async () => {
    const two = `<h2 id="c2">CHAPTER II THE DOOR</h2>${p}`, rest = ['Chapter 2', 'THE DOOR', ROAD];
    assert.deepEqual(await book('The Long Hill', [`<h1 id="t">THE LONG HILL</h1><hr/><h2 id="c1">CHAPTER I THE GATE</h2>${p}`, two], [['THE LONG HILL', '1.xhtml#t'], ['CHAPTER I THE GATE', '1.xhtml#c1'], ['CHAPTER II THE DOOR', '2.xhtml#c2']]), [['Chapter 1', 'THE GATE', ROAD], rest]);
    assert.deepEqual(await book('Long Hill', [`<h1>L O N G &#160; H I L L</h1><h3>In Prose</h3><h2>CHAPTER I</h2><h3>THE GATE</h3>${p}`, two]), [['Chapter 1', 'THE GATE', ROAD], rest], 'without a rule, and with more on the leaf');
  });
  await check('Also where it counts in words, with its name under it', async () => {
    assert.deepEqual(await book('A Hill in Winter', [`<h1>A HILL IN WINTER</h1><h2>Being a Story of the Road</h2><hr/><h2>STAVE ONE</h2><h3>THE GATE</h3>${p}`, `<h2>STAVE TWO</h2><h3>THE DOOR</h3>${p}`]), [['', 'STAVE ONE', '#THE GATE', ROAD], ['', 'STAVE TWO', '#THE DOOR', ROAD]]);
  });
  await check('Also where the title of the book is given shorter or longer, a number stands alone, or the chapters have only names', async () => {
    const more = ['THE DOOR', 'THE WALL', 'THE ROAD'].map((t) => `<h2>${t}</h2>${p}`), rest = ['THE DOOR', 'THE WALL', 'THE ROAD'].map((t) => ['', t, ROAD]);
    assert.deepEqual(await book('The Hill in the Valley — Volume 1', [`<h1>THE HILL IN THE VALLEY</h1><h2>I.</h2><h3>THE GATE.</h3>${p}`, `<h2>II.</h2><h3>THE DOOR.</h3>${p}`]), [['Section 1', 'THE GATE', ROAD], ['Section 2', 'THE DOOR', ROAD]]);
    assert.deepEqual(await book("Makers' Winter Tales", [`<h1>MAKERS’ WINTER TALES</h1><h2>by the brothers</h2><p>In the valley</p>`, `<h1>THE BROTHERS MAKER WINTER TALES</h1><h2>THE GATE</h2>${p.repeat(5)}`, ...more]), [['', 'THE GATE', ...LONG], ...rest, ['', 'MAKERS’ WINTER TALES', '#by the brothers', 'In the valley']], 'and a title page stays one');
    assert.deepEqual(await book('Of Gates and the Winter Road', [`<h2>THE WINTER ROAD</h2><h3>and its power</h3>${p.repeat(5)}`, ...more]), [['', 'THE WINTER ROAD', '#and its power', ...LONG], ...rest], 'a chapter that is called like a part of the title keeps its name');
  });
  await check('And where it is an introduction', async () => {
    const [first] = await book('On the Weather of the Hill', [`<h1>ON THE WEATHER OF THE HILL</h1><h3>INTRODUCTION.</h3>${p}`, `<h2>CHAPTER I. THE GATE</h2>${p}`]);
    assert.deepEqual(first, ['', 'INTRODUCTION', ROAD]);
  });
  await check('And where the name of a part stands over a chapter that says it once more', async () => {
    const cantos = (name) => [`<h2>${name.toUpperCase()}</h2><h3>${name}: Canto I</h3>${p}`, `<h3>${name}: Canto II</h3>${p}`], said = (name) => [['', `${name}: Canto I`, ROAD], ['', `${name}: Canto II`, ROAD]];
    assert.deepEqual(await book('The Two Hills', [...cantos('Winter'), ...cantos('Summer')]), [...said('Winter'), ...said('Summer')]);
    assert.deepEqual(await book('Of Gates', [`<h2>Hope</h2><h3>Hope of the valley</h3>${p}`]), [['', 'Hope', '#Hope of the valley', ROAD]], 'a line that only begins with the same word is a second line');
  });
  await check('A second line under the name of a chapter stays on its page', async () => {
    assert.deepEqual(await book('Of the Hill', [`<h2>MEMB. I</h2><h3>Against the Hill itself.</h3>${p}`, `<h2>HIS SECOND BOOK</h2><h3>concerning the ROAD:</h3><h4>To whom it belongs</h4>${p}`]), [['', 'MEMB. I', '#Against the Hill itself.', ROAD], ['', 'HIS SECOND BOOK', '#concerning the ROAD:', '#To whom it belongs', ROAD]]);
  });
  await check('What the name and the number say already is not said again', async () => {
    assert.deepEqual(await book('Of the Road', [`<h2>CHAPTER I.</h2><h3>THE GATE</h3><h3>And who keeps it.</h3>${p}`, `<h2>The Door</h2><h2>THE DOOR.</h2>${p}`, `<h2>Chapter III. The Wall</h2>${p}`]), [['Chapter 1', 'THE GATE — And who keeps it', ROAD], ['', 'The Door', ROAD], ['Chapter 3', 'The Wall', ROAD]]);
  });
  await check('Nor under a note of the chapter before, which stands at the beginning of the next file', async () => {
    const call = `<p>${ROAD}<a id="FNanchor_1" href="2.xhtml#Footnote_1" class="fnanchor">[1]</a></p>`, note = '<div class="footnote"><p><a id="Footnote_1" href="1.xhtml#FNanchor_1"><span class="label">[1]</span></a> The spring is meant.</p></div>';
    const [, second] = await book('Of Gates', [`<h2 id="c1">CHAPTER I. THE GATE</h2>${call}`, `${note}<hr/><h2 id="c2">CHAPTER II. THE DOOR</h2>${p}`], [['CHAPTER I. THE GATE', '1.xhtml#c1'], ['CHAPTER II. THE DOOR', '2.xhtml#c2']]);
    assert.deepEqual(second, ['Chapter 2', 'THE DOOR', ROAD]);
  });
  await check('A book that begins with its title and no chapter keeps it, and a chapter that has the name of its book', async () => {
    assert.deepEqual(await book('The Tale', [`<h1>THE TALE</h1><h3>by A. Maker</h3>${p}`]), [['', 'THE TALE', '#by A. Maker', ROAD]]);
    assert.deepEqual(await book('The Gate', [`<h2>One</h2>${p}`, `<h2>THE GATE</h2><p>${ROAD}</p><h3>CHAPTER I of another book</h3>${p}`]), [['', 'One', ROAD], ['', 'THE GATE', ROAD, '#CHAPTER I of another book', ROAD]]);
  });
} finally {
  await fs.rm(archive, { recursive: true, force: true }).catch(() => {});
}
console.log(`failed: ${failed}`);
process.exitCode = failed ? 1 : 0;
