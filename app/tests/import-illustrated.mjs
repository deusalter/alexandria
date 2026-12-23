#!/usr/bin/env node
// Books with drawings: what stands under a drawing is said by the drawing, and no chapter begins there or is named after it.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import AdmZip from 'adm-zip';
import { importEpubBuffer } from '../server/epub.mjs';
import { PNG } from './helpers/small-book.mjs';

let failed = 0;
async function check(name, fn) {
  try { await fn(); console.log(`PASS: ${name}`); } catch (err) { failed++; console.log(`FAIL: ${name} — ${String(err?.message || err).replace(/\s+/g, ' ').trim()}`); }
}
const archive = await fs.mkdtemp(path.join(os.tmpdir(), 'alx-illustrated-'));

/** A book of one file, with these lines in its contents ([words, place]). Returns its texts and the lines of its contents. */
async function book(title, body, toc) {
  const zip = new AdmZip(), add = (name, data) => zip.addFile(name, Buffer.from(data));
  add('mimetype', 'application/epub+zip');
  add('META-INF/container.xml', '<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container"><rootfiles><rootfile full-path="book.opf" media-type="application/oebps-package+xml"/></rootfiles></container>');
  add('book.opf', `<package xmlns="http://www.idpf.org/2007/opf" version="2.0" unique-identifier="u"><metadata xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:identifier id="u">${title}</dc:identifier><dc:title>${title}</dc:title><dc:creator>A. Maker</dc:creator><dc:language>en</dc:language></metadata>
    <manifest><item id="a" href="a.xhtml" media-type="application/xhtml+xml"/><item id="p" href="p.png" media-type="image/png"/><item id="ncx" href="toc.ncx" media-type="application/x-dtbncx+xml"/></manifest><spine toc="ncx"><itemref idref="a"/></spine></package>`);
  add('toc.ncx', `<ncx xmlns="http://www.daisy.org/z3986/2005/ncx/" version="2005-1"><navMap>${toc.map(([label, id], i) => `<navPoint id="n${i}" playOrder="${i + 1}"><navLabel><text>${label}</text></navLabel><content src="a.xhtml#${id}"/></navPoint>`).join('')}</navMap></ncx>`);
  add('a.xhtml', `<?xml version="1.0" encoding="UTF-8"?><html xmlns="http://www.w3.org/1999/xhtml"><head><title>${title}</title></head><body>${body}</body></html>`);
  add('p.png', PNG);
  const { work } = await importEpubBuffer(archive, zip.toBuffer(), `${title}.epub`), at = path.join(archive, 'books', work.id), texts = [], lines = [];
  for (const f of (await fs.readdir(path.join(at, 'text'))).filter((n) => n.endsWith('.json')).sort()) texts.push(JSON.parse(await fs.readFile(path.join(at, 'text', f), 'utf8')));
  (function read(nodes) { for (const n of nodes || []) { lines.push(n.label); read(n.children); } })(work.toc);
  return { texts, titles: texts.map((t) => t.title), lines };
}
const LONG = Array.from({ length: 9 }, (_, i) => `<p>The lamp was carried up the stair for the ${['first', 'second', 'third', 'fourth', 'fifth', 'sixth', 'seventh', 'eighth', 'ninth'][i]} time that night, and nobody in the house had asked who carried it.</p>`).join('');
const drawing = (name, id, size = 'h4') => `<div class="fig"><img src="p.png" alt="${name}"/><br/></div><${size} id="${id}"><i>${name}</i></${size}>`;
const story = (list, size) => `<h1>The Lamp</h1><p>A story for the winter, told on nine evenings.</p>${list}<h2 id="one">STAVE ONE</h2><h4 id="sub">THE STAIR</h4>${LONG}${drawing('The Old Keeper', 'd1', size)}<p>He stood there still.</p>${LONG}<h2 id="two">STAVE TWO</h2>${LONG}${drawing('The Last Step', 'd2', size)}<p>It was cold.</p>`;
const LIST = '<h2 id="list">ILLUSTRATIONS</h2><table><tr><td><a href="#d1">The Old Keeper</a></td><td>A. Maker</td></tr><tr><td><a href="#d2">The Last Step</a></td><td>A. Maker</td></tr></table>';
const TOC = [['STAVE ONE', 'one'], ['THE STAIR', 'sub'], ['The Old Keeper', 'd1'], ['STAVE TWO', 'two'], ['The Last Step', 'd2']];

try {
  await check('The name of a drawing, set as a heading under it, is its caption: the chapter goes on', async () => {
    const { texts, titles, lines } = await book('The Lamp', story(LIST), TOC), at = titles.indexOf('STAVE ONE');
    assert.deepEqual(titles.filter((t) => t !== 'The Lamp'), ['STAVE ONE', 'STAVE TWO']);
    assert.deepEqual(lines.filter((l) => /Keeper|Step/.test(l)), []);
    const one = texts[at].blocks, n = one.findIndex((b) => b.kind === 'image');
    assert.equal(one[n].caption, 'The Old Keeper');
    assert.equal(one[n + 1].text, 'He stood there still.');
    assert.equal(one.filter((b) => b.text === 'The Old Keeper').length, 1, 'said once');
    assert.equal(one.filter((b) => /^The lamp was carried/.test(b.text)).length, 18, 'both halves are in it');
  });
  await check('A heading under a drawing stays a chapter where the book does not say it is a drawing’s name', async () => {
    const both = ['STAVE ONE', 'The Old Keeper', 'STAVE TWO', 'The Last Step'], of = async (list, size, name) => (await book(name, story(list, size), TOC)).titles.filter((t) => both.includes(t));
    assert.deepEqual(await of('', 'h4', 'No List'), both, 'no list of illustrations');
    assert.deepEqual(await of(LIST.replace('>The Old Keeper<', '>A keeper, old<').replace('>The Last Step<', '>A step<'), 'h4', 'Other Names'), both, 'the list has other names');
    assert.deepEqual(await of(LIST, 'h2', 'As Large'), both, 'as large as the chapters');
  });
  await check('Fables that each begin with a drawing of the same name are all there', async () => {
    const names = ['The Fox and the Crow', 'The Lion and the Mouse', 'The Frog and the Ox'], fables = names.map((n, i) => `${drawing(n, `f${i}`, 'h3')}${LONG}`).join('');
    const list = `<h2>LIST OF ILLUSTRATIONS</h2>${names.map((n) => `<p>${n}</p>`).join('')}`;
    assert.deepEqual((await book('Fables', `<h1>Fables</h1>${list}<h3 id="f">The Ass and the Well</h3>${LONG}${fables}`, [['The Ass and the Well', 'f'], ...names.map((n, i) => [n, `f${i}`])])).titles.filter((t) => t !== 'Fables'), ['The Ass and the Well', ...names]);
  });
  await check('A chapter is not named after the drawing in its heading, also where the file came without its drawings', async () => {
    const place = '<span id="img_images_i_035.jpg"></span>', drawn = '<img src="p.png" alt=""/>';
    for (const [name, picture] of [['Without', place], ['With', drawn]]) {
      const { texts, titles, lines } = await book(name, `<h2 id="c1">CHAPTER I.</h2>${LONG}<h2 id="c2">${picture}<span class="caption">I hope Mr. Reed will like it.</span><br/>CHAPTER II.</h2>${LONG}`, [['CHAPTER I.', 'c1'], ['I hope Mr. Reed will like it. CHAPTER II.', 'c2']]);
      assert.deepEqual(titles, ['CHAPTER I', 'CHAPTER II'], name);
      assert.deepEqual(lines, ['CHAPTER I', 'CHAPTER II'], name);
      assert.equal(texts[1].blocks.filter((b) => [b.text, b.caption].includes('I hope Mr. Reed will like it.')).length, 1, `${name}: the words under the drawing are kept, once`);
    }
  });
  await check('What the library says of its other editions is no chapter of the book, and stands behind it', async () => {
    const { titles, lines } = await book('Editions', `<h4 id="n">There are several editions of this ebook in the Project Gutenberg collection. Various characteristics of each ebook are listed to aid in selecting the preferred file.</h4><p><a href="https://example.org/46">46</a> (Original First Edition)</p><h2 id="c1">CHAPTER I</h2>${LONG}<h2 id="c2">CHAPTER II</h2>${LONG}`, [['There are several editions of this ebook in the Project Gutenberg collection.', 'n'], ['CHAPTER I', 'c1'], ['CHAPTER II', 'c2']]);
    assert.deepEqual(titles, ['CHAPTER I', 'CHAPTER II', 'Other editions']);
    assert.deepEqual([...lines].sort(), ['CHAPTER I', 'CHAPTER II', 'Other editions'], 'in the contents too');
  });
  await check('A large “I” before a line break in the file is a word where the next is one, and part of a word where not', async () => {
    const letter = (l, rest) => `<p><span class="letra">${l}</span>\n${rest}</p>`;
    const { texts } = await book('Letters', `<h2 id="c1">CHAPTER I</h2>${letter('“I', 'hope, my dear, that you hope so too.”')}<p>They all hope.</p><h2 id="c2">CHAPTER II</h2>${letter('I', 't was so, and it was late.')}`, [['CHAPTER I', 'c1'], ['CHAPTER II', 'c2']]);
    assert.deepEqual(texts.map((t) => t.blocks.find((b) => b.kind === 'p').text), ['“I hope, my dear, that you hope so too.”', 'It was so, and it was late.']);
  });
  await check('A book that says “CHAPTER I” in a plain line, and has no heading and no contents, has its chapters all the same', async () => {
    const line = (n, name) => `<div class="chapter">CHAPTER ${n}</div>${name}`, side = (name) => `<div class="sidenote"><i>${name}</i></div>`, names = ['Down the Stair', 'The Long Table', 'A Lamp Goes Out'], roman = ['I', 'II', 'III'];
    const list = roman.map((n) => `<p>CHAPTER ${n}</p>`).join(''), of = async (name, body) => (await book(name, `<h1 id="t">${name}</h1><p>For the winter.</p>${body}`, [[name, 't']])).texts.filter((t) => t.title !== name).map((t) => [t.label, t.title, t.blocks.length]);
    assert.deepEqual(await of('Plain Lines', list + roman.map((n, i) => line(n, side(names[i])) + LONG).join('')), names.map((name, i) => [`Chapter ${i + 1}`, name, 9]), 'with their names, and the list of them is none');
    assert.deepEqual((await of('No Names', roman.map((n) => line(n, '') + LONG).join(''))).map(([, , n]) => n), [9, 9, 9], 'without');
    assert.deepEqual((await of('One Name', line('I', side(names[0])) + LONG + line('II', '') + LONG + line('III', '') + LONG)).map(([, , n]) => n), [10, 9, 9], 'what stands after one of them only is no name');
    for (const [name, body] of [['A Gap', ['I', 'II', 'IV']], ['Two', ['I', 'II']], ['Not from One', ['II', 'III', 'IV']]].map(([name, ns]) => [name, ns.map((n) => `<p>CHAPTER ${n}</p>${LONG}`).join('')]).concat([['Only a List', list + LONG]])) assert.deepEqual(await of(name, body), [], name);
  });
} finally {
  await fs.rm(archive, { recursive: true, force: true }).catch(() => {});
}
console.log(`failed: ${failed}`);
process.exitCode = failed ? 1 : 0;
