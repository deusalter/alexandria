#!/usr/bin/env node
// What stands beside the contents of an e-book. A small book has its title page, its contents and its preface in one file,
// or all of it in one: the contents are left out, for the app has its own, and nothing else is.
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
const archive = await fs.mkdtemp(path.join(os.tmpdir(), 'alx-front-'));

/** Makes a book of these files ({ name: body }), whose guide says that the contents are in the first, and returns its texts. */
async function book(title, files, toc = [], contents = '#contents') {
  const zip = new AdmZip(), names = Object.keys(files), add = (name, text) => zip.addFile(name, Buffer.from(text, 'utf8'));
  add('mimetype', 'application/epub+zip');
  add('META-INF/container.xml', '<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container"><rootfiles><rootfile full-path="book.opf" media-type="application/oebps-package+xml"/></rootfiles></container>');
  add('book.opf', `<package xmlns="http://www.idpf.org/2007/opf" version="2.0" unique-identifier="u"><metadata xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:identifier id="u">${title}</dc:identifier><dc:title>${title}</dc:title><dc:creator>A. Maker</dc:creator><dc:language>en</dc:language></metadata>
    <manifest>${names.map((n, i) => `<item id="f${i}" href="${n}" media-type="application/xhtml+xml"/>`).join('')}<item id="pic" href="leaf.png" media-type="image/png"/><item id="ncx" href="toc.ncx" media-type="application/x-dtbncx+xml"/></manifest>
    <spine toc="ncx">${names.map((_, i) => `<itemref idref="f${i}"/>`).join('')}</spine>${contents ? `<guide><reference type="toc" title="Contents" href="${names[0]}${contents}"/></guide>` : ''}</package>`);
  add('toc.ncx', `<ncx xmlns="http://www.daisy.org/z3986/2005/ncx/" version="2005-1"><navMap>${toc.map(([label, src], i) => `<navPoint id="n${i}" playOrder="${i + 1}"><navLabel><text>${label}</text></navLabel><content src="${src}"/></navPoint>`).join('')}</navMap></ncx>`);
  zip.addFile('leaf.png', LEAF);
  for (const n of names) add(n, `<?xml version="1.0" encoding="UTF-8"?><html xmlns="http://www.w3.org/1999/xhtml"><head><title>${title}</title></head><body>${files[n]}</body></html>`);
  const { work } = await importEpubBuffer(archive, zip.toBuffer(), `${title}.epub`), dir = path.join(archive, 'books', work.id, 'text'), texts = [];
  for (const f of (await fs.readdir(dir)).filter((n) => n.endsWith('.json')).sort()) texts.push(JSON.parse(await fs.readFile(path.join(dir, f), 'utf8')));
  return texts.map((t) => [t.title, t.blocks.map((b) => b.text).join(' / ')]);
}
const LEAF = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64'); LEAF.writeUInt32BE(300, 16); LEAF.writeUInt32BE(120, 20);   // one of a single dot is left out
const ROAD = 'The road over the hill was old, and the people of the valley kept it, each family its own part, from one spring to the next.';
const WHY = 'This book was written because nobody else would write it, and because the road will not be there much longer for anybody to walk.';
const link = (to, said) => `<a href="${to}">${said}</a>`;
const CHAPTERS = { 'b.xhtml': `<h2 id="c1">On Stones</h2><p>${ROAD}</p>`, 'c.xhtml': `<h2 id="c2">On Water</h2><p>${ROAD}</p>` };
const TOC = [['On Stones', 'b.xhtml#c1'], ['On Water', 'c.xhtml#c2']], REST = [['On Stones', ROAD], ['On Water', ROAD]];

try {
  await check('A preface in the file of the contents is the first thing in the book', async () => {
    const front = `<h1>The Hill</h1><h2>By A. Maker</h2><h2 id="contents">Contents</h2><p>${link('b.xhtml#c1', 'On Stones')}</p><p>${link('c.xhtml#c2', 'On Water')}</p><hr/><h2>Preface</h2><p>${WHY}</p>`;
    assert.deepEqual(await book('The Hill', { 'a.xhtml': front, ...CHAPTERS }, [['Contents', 'a.xhtml#contents'], ...TOC]), [['Preface', WHY], ...REST]);
  });
  await check('Also where the contents are headings themselves, a table, or a list with a word on each chapter', async () => {
    const lists = {
      headings: `<h4>${link('#p', 'Preface')}</h4><h4>${link('b.xhtml#c1', 'On Stones')}</h4><h5>${link('b.xhtml#c1', '1. Of their weight')}</h5><h4>${link('c.xhtml#c2', 'On Water')}</h4>`,
      plain: '<h4>Preface</h4><h4>On Stones</h4><h5>1. Of their weight</h5><h4>On Water</h4>',
      table: `<table><tr><td>I.</td><td>${link('b.xhtml#c1', 'On Stones, and who first laid them on the hill')}</td><td>1</td></tr><tr><td>II.</td><td>${link('c.xhtml#c2', 'On Water, and where it goes when the road is dry')}</td><td>9</td></tr><tr><td>III.</td><td>${link('c.xhtml#c2', 'On the way down')}</td><td>14</td></tr></table>`,
      words: `<h4>${link('b.xhtml#c1', 'On Stones')}</h4><p>Who laid them, what they weigh, how they were brought up the hill in the winter of the long frost, and what was found under the last of them.</p><h4>${link('c.xhtml#c2', 'On Water')}</h4><p>Where it goes when the road is dry, who dug the first ditch, how it was filled again, and why nobody in the valley will speak about it.</p><h4>${link('c.xhtml#c2', 'On the Way Down')}</h4><p>What is seen from there, who sat on the wall, how long the evening was, and all the names that were cut into the gate by those who had time.</p>`,
    };
    for (const [name, list] of Object.entries(lists)) {
      const front = `<h1>The Hill</h1><h3 id="contents">CONTENTS</h3>${list}`, title = `The Hill in ${name}`;
      assert.deepEqual(await book(title, { 'a.xhtml': `${front}<h3 id="p">Preface</h3><p>${WHY}</p>`, ...CHAPTERS }, [['Contents', 'a.xhtml#contents'], ...TOC]), [['Preface', WHY], ...REST], name);
      assert.deepEqual(await book(`${title} alone`, { 'a.xhtml': front, ...CHAPTERS }, [['Contents', 'a.xhtml#contents'], ...TOC]), REST, `${name}, and nothing after it`);
    }
  });
  await check('A small book that is all in one file with its contents comes in whole, and what its transcriber says is at the end', async () => {
    const said = '[Transcriber\'s Note: This book was first printed in the valley, and the year is not known to anybody who was asked about it.]', whole = `<p>${said}</p><h1 id="t">Three Rhymes</h1><h4>A. Maker and Sons</h4><h3 id="contents">CONTENTS</h3><p>${link('#r1', 'The Hen')}</p><p>${link('#r2', 'The Boots')}</p><h3 id="r1">The Hen</h3><p>${ROAD}</p><h3 id="r2">The Boots</h3><p>Two boots stood in the rain.</p><p>${WHY}</p>`;
    assert.deepEqual(await book('Three Rhymes', { 'a.xhtml': whole }, [['Three Rhymes', 'a.xhtml#t'], ['Contents', 'a.xhtml#contents'], ['The Hen', 'a.xhtml#r1'], ['The Boots', 'a.xhtml#r2']]), [['The Hen', ROAD], ['The Boots', `Two boots stood in the rain. / ${WHY}`], ['Transcriber\'s Note', said]]);
  });
  await check('A chapter keeps its number when it follows the contents without an entry of its own', async () => {
    const front = `<h2 id="contents">Contents</h2><p>${link('#c0', 'Chapter I')}</p><p>${link('b.xhtml#c1', 'Chapter II')}</p><h2 id="c0">CHAPTER I</h2><h2>The Gate</h2><p>${WHY}</p>`;
    const got = await book('The Gate', { 'a.xhtml': front, ...CHAPTERS }, [['Contents', 'a.xhtml#contents'], ...TOC]); assert.deepEqual(got, [['The Gate', WHY], ...REST]);
  });
  {
    const list = `<h3 id="contents">Contents</h3><p>${link('b.xhtml#c1', 'On Stones')}</p><p>${link('c.xhtml#c2', 'On Water')}</p>`, preface = `<h3>Preface</h3><p>${WHY}</p>`, kept = [['Preface', WHY], ...REST];
    const said = "[Transcriber's Note: The spelling of the first printing was kept, also where two pages do not agree with each other about a name.]", long = Array(70).fill(ROAD);
    const cases = {
      'also when the list was marked as one': [`<div class="toc"><h2 id="contents">Contents</h2><p>${link('b.xhtml#c1', 'On Stones')}</p><p>${link('c.xhtml#c2', 'On Water')}</p><p>${link('c.xhtml#c2', 'On the way down')}</p></div>${preface}`, kept, [['Contents', 'a.xhtml']]],
      'with an ornament under its name': [`<h1>The Hill</h1>${list}<h3>Preface</h3><div class="figcenter"><img src="leaf.png" alt="A leaf"/></div><p>${WHY}</p>`, [['Preface', `A leaf / ${WHY}`], ...REST]],
      'before a list of the pictures': [`<h1>The Hill</h1>${list}${preface}<h3>List of Illustrations</h3>${['The gate', 'The wall', 'The ditch', 'The last house'].map((t) => `<p>${link('b.xhtml#c1', t)}</p>`).join('')}`, kept],
      'when its name leads back to the list': [`<h1>The Hill</h1><h3 id="contents">Contents</h3>${['Preface', 'On Stones', 'On Water'].map((t) => `<h4>${link('b.xhtml#c1', t)}</h4>`).join('')}<h3>${link('#contents', 'Preface')}</h3><p>${WHY}</p>`, kept],
      'when it is as long as a chapter': [`<h1>The Hill</h1>${list}<h3>Preface</h3>${long.map((t) => `<p>${t}</p>`).join('')}`, [['Preface', long.join(' / ')], ...REST]],
      'after a note of its transcriber': [`<p>${said}</p><h1>The Hill</h1>${list}${preface}`, [...kept, ["Transcriber's Note", `${said} / The Hill`]], []],
    };
    for (const [name, [front, want, first = [['Contents', 'a.xhtml#contents']]]] of Object.entries(cases)) await check(`A preface is kept ${name}, and the contents are not`, async () => assert.deepEqual(await book(`The Hill ${name}`, { 'a.xhtml': front, ...CHAPTERS }, [...first, ...TOC]), want));
    await check('A preface is kept when its name is no heading', async () => { const [[, words]] = await book('The Hill without a heading', { 'a.xhtml': `${list}<p><b>PREFACE</b></p><p>${WHY}</p>`, ...CHAPTERS }, [['Contents', 'a.xhtml#contents'], ...TOC]); assert.equal(words, `PREFACE / ${WHY}`); });
  }
  await check('A chapter that only speaks of its contents stays as it is', async () => {
    const text = `<h2 id="c0">The Chest</h2><p>${ROAD}</p><h3>Contents</h3><p>A coat, two letters and a key.</p><p>${WHY}</p>`;
    assert.deepEqual(await book('The Chest', { 'a.xhtml': text, ...CHAPTERS }, [['The Chest', 'a.xhtml#c0'], ...TOC], ''), [['The Chest', `${ROAD} / Contents / A coat, two letters and a key. / ${WHY}`], ...REST]);
  });
  await check('The notice about other editions of an e-book is not its first chapter', async () => {
    const notice = 'There are several editions of this ebook in the Project Gutenberg collection. Click on a number to see one.', got = await book('The Hill in editions', { 'a.xhtml': `<h4 id="e">${notice}</h4><table><tr><td>46</td><td>With pictures</td></tr></table><h1 id="t">The Hill</h1><h3>Preface</h3><p>${WHY}</p><p>${ROAD}</p><h2 id="contents">Contents</h2><p>${link('b.xhtml#c1', 'On Stones')}</p>`, ...CHAPTERS }, [[notice, 'a.xhtml#e'], ['The Hill', 'a.xhtml#t'], ['Contents', 'a.xhtml#contents'], ...TOC]);
    assert.deepEqual(got.map(([, words]) => words).slice(0, 3), [`${WHY} / ${ROAD}`, ROAD, ROAD]); assert.ok(got.length === 4 && got[3][0] === 'Section 4' && got[3][1].startsWith(notice), JSON.stringify(got[3]));
  });
} finally { await fs.rm(archive, { recursive: true, force: true }); }
console.log(`failed: ${failed}`);
process.exitCode = failed ? 1 : 0;
