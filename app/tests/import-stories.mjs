#!/usr/bin/env node
// What belongs to one chapter of an e-book and is cut into pieces there, for each piece has a heading: the parts "I.", "II.", "III." of
// one story in a book of stories, and the leaf with its name and a drawing that stands before it. They are one chapter.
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
const archive = await fs.mkdtemp(path.join(os.tmpdir(), 'alx-stories-'));
const ROAD = 'The road over the hill was old, and the people of the valley kept it, each family its own part, from one spring to the next.';
const LEAF = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64'); LEAF.writeUInt32BE(300, 16); LEAF.writeUInt32BE(420, 20);   // one of a single dot is left out

/** Makes a book of these files, each a list of [heading, text …], and returns of each chapter its name and what stands in it. */
async function book(title, files) {
  const zip = new AdmZip(), names = files.map((_, i) => `${i + 1}.xhtml`), add = (name, text) => zip.addFile(name, Buffer.from(text, 'utf8')), toc = [];
  const bodies = files.map((html, i) => html.replace(/<h([1-4])>(.*?)<\/h\1>/g, (_, n, said) => { toc.push([said, `${names[i]}#h${toc.length}`]); return `<h${n} id="h${toc.length - 1}">${said}</h${n}>`; }));
  add('mimetype', 'application/epub+zip');
  add('META-INF/container.xml', '<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container"><rootfiles><rootfile full-path="book.opf" media-type="application/oebps-package+xml"/></rootfiles></container>');
  add('book.opf', `<package xmlns="http://www.idpf.org/2007/opf" version="2.0" unique-identifier="u"><metadata xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:identifier id="u">${title}</dc:identifier><dc:title>${title}</dc:title><dc:creator>A. Maker</dc:creator><dc:language>en</dc:language></metadata>
    <manifest>${names.map((n, i) => `<item id="f${i}" href="${n}" media-type="application/xhtml+xml"/>`).join('')}<item id="pic" href="leaf.png" media-type="image/png"/><item id="ncx" href="toc.ncx" media-type="application/x-dtbncx+xml"/></manifest>
    <spine toc="ncx">${names.map((_, i) => `<itemref idref="f${i}"/>`).join('')}</spine></package>`);
  add('toc.ncx', `<ncx xmlns="http://www.daisy.org/z3986/2005/ncx/" version="2005-1"><navMap>${toc.map(([label, src], i) => `<navPoint id="n${i}" playOrder="${i + 1}"><navLabel><text>${label}</text></navLabel><content src="${src}"/></navPoint>`).join('')}</navMap></ncx>`);
  zip.addFile('leaf.png', LEAF);
  names.forEach((n, i) => add(n, `<?xml version="1.0" encoding="UTF-8"?><html xmlns="http://www.w3.org/1999/xhtml"><head><title>${title}</title></head><body>${bodies[i]}</body></html>`));
  const { work } = await importEpubBuffer(archive, zip.toBuffer(), `${title}.epub`), dir = path.join(archive, 'books', work.id, 'text'), texts = [];
  for (const f of (await fs.readdir(dir)).filter((n) => n.endsWith('.json')).sort()) texts.push(JSON.parse(await fs.readFile(path.join(dir, f), 'utf8')));
  return texts.map((t) => [t.title, ...t.blocks.map((b) => (b.kind === 'h' ? '#' + b.text : b.kind === 'image' ? 'a drawing' : b.text === ROAD ? 'the road' : b.text))]);
}
const p = `<p>${ROAD}</p>`, drawing = '<p><img src="leaf.png" alt="a gate"/></p>';

try {
  await check('The parts of one story in a book of stories are one chapter, with their numbers in it', async () => {
    assert.deepEqual(await book('Seven Tales', [`<h2>I. THE GATE</h2><h3>I.</h3>${p}<h3>II.</h3>${p}${p}<h3>III.</h3>${p}`, `<h2>II. THE DOOR</h2>${p}`, `<h2>III. THE WALL</h2>${p}`, `<h2>IV. THE ROAD</h2>${p}`, `<h2>V. THE SPRING</h2>${p}`]),
      [['THE GATE', '#I.', 'the road', '#II.', 'the road', 'the road', '#III.', 'the road'], ...['THE DOOR', 'THE WALL', 'THE ROAD', 'THE SPRING'].map((t) => [t, 'the road'])]);
  });
  await check('Also where the first number stands in one line with the name', async () => {
    assert.deepEqual(await book('Of the Valley', [`<h2>INTRODUCTION. I.</h2>${p}<h2>II.</h2>${p}`, `<h2>CHAPTER I. THE GATE</h2>${p}`, `<h2>CHAPTER II. THE DOOR</h2>${p}`, `<h2>CHAPTER III. THE WALL</h2>${p}`]),
      [['INTRODUCTION', '#I.', 'the road', '#II.', 'the road'], ['THE GATE', 'the road'], ['THE DOOR', 'the road'], ['THE WALL', 'the road']]);
  });
  await check('In a novel whose chapters have only numbers they stay chapters', async () => {
    const said = await book('The Window', [`<h2>THE WINDOW</h2><h3>I</h3>${p}<h3>II</h3>${p}<h3>III</h3>${p}`, `<h2>THE LAMP</h2><h3>I</h3>${p}<h3>II</h3>${p}`]);
    assert.equal(said.length, 5);
    const parts = await book('The Mill', [`<h2>PART ONE</h2><h3>I</h3>${p}<h3>II</h3>${p}`, ...['A', 'B', 'C', 'D', 'E'].map((t) => `<h2>The Story of ${t}</h2>${p}`)]);
    assert.equal(parts.length, 7, 'and under the number of a part');
  });
  await check('A leaf with the name of a story and a drawing stays with its story', async () => {
    assert.deepEqual(await book('Two Tales', [`<h3>THE GATE</h3>${drawing}<h4>THE GATE</h4>${p}<h3>THE DOOR</h3><table><tr><td>THE DOOR</td></tr></table>${drawing}<h4>THE DOOR</h4>${p}`]), [['THE GATE', 'a drawing', 'the road'], ['THE DOOR', 'a drawing', 'the road']]);
  });
  await check('So does the leaf that says which stave it is, when every stave has one', async () => {
    const stave = (n, t) => `<h2>STAVE ${n}</h2>${drawing}<h2>${t}</h2>${p}`;
    assert.deepEqual(await book('A Winter', [stave('ONE', 'THE GATE') + stave('TWO', 'THE DOOR') + stave('THREE', 'THE WALL')]), [['STAVE ONE', '#THE GATE', 'a drawing', 'the road'], ['STAVE TWO', '#THE DOOR', 'a drawing', 'the road'], ['STAVE THREE', '#THE WALL', 'a drawing', 'the road']]);
    const both = await book('A Spring', [stave('ONE', 'THE GATE') + `<h2>STAVE TWO</h2>${drawing}<h2>THE DOOR</h2><h3>I.</h3>${p}<h3>II.</h3>${p}` + [['THREE', 'THE WALL'], ['FOUR', 'THE ROAD'], ['FIVE', 'THE HILL']].map(([n, t]) => stave(n, t)).join('')]);
    assert.deepEqual(both.map(([t]) => t), ['STAVE ONE', 'STAVE TWO', 'STAVE THREE', 'STAVE FOUR', 'STAVE FIVE'], 'also when one of them has parts');
    const parts = await book('A Summer', [`<h2>PREFACE</h2>${p}<h2>PART ONE</h2>${drawing}<h2>THE GATE</h2>${p}<h2>THE DOOR</h2>${p}<h2>PART TWO</h2>${drawing}<h2>THE WALL</h2>${p}<h2>THE ROAD</h2>${p}<h2>PART THREE</h2>${drawing}<h2>THE SPRING</h2>${p}<h2>THE HILL</h2>${p}`]);
    assert.deepEqual(parts.map(([t]) => t), ['PREFACE', 'PART ONE', 'THE GATE', 'THE DOOR', 'PART TWO', 'THE WALL', 'THE ROAD', 'PART THREE', 'THE SPRING', 'THE HILL'], 'a part of several chapters stays a leaf of its own');
  });
} finally {
  await fs.rm(archive, { recursive: true, force: true }).catch(() => {});
}
console.log(`failed: ${failed}`);
process.exitCode = failed ? 1 : 0;
