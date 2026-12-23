#!/usr/bin/env node
// Notes in books that do not say which paragraphs are notes, as in many files of Project Gutenberg. What tells them is
// that they are called: "66" in the text is a link to a paragraph beginning "66 (return)". They become footnotes, their
// marks leave the words, no word is lost or joined to another, and what only looks like a note stays text.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import AdmZip from 'adm-zip';
import { importEpubBuffer } from '../server/epub.mjs';
import { importHtmlBuffer } from '../server/import/html.mjs';

let failed = 0;
async function check(name, fn) {
  try { await fn(); console.log(`PASS: ${name}`); } catch (err) {
    failed++;
    console.log(`FAIL: ${name} — ${String(err?.message || err).replace(/\s+/g, ' ').trim()}`);
  }
}

const archive = await fs.mkdtemp(path.join(os.tmpdir(), 'alx-called-notes-'));

/** Makes a book of these files ({ name: body }) and returns its texts, read back from the archive. */
async function book(title, files, toc = []) {
  const zip = new AdmZip(), names = Object.keys(files);
  const add = (name, text) => zip.addFile(name, Buffer.from(text, 'utf8'));
  add('mimetype', 'application/epub+zip');
  add('META-INF/container.xml', '<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container"><rootfiles><rootfile full-path="book.opf" media-type="application/oebps-package+xml"/></rootfiles></container>');
  add('book.opf', `<package xmlns="http://www.idpf.org/2007/opf" version="2.0" unique-identifier="u"><metadata xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:identifier id="u">${title}</dc:identifier><dc:title>${title}</dc:title><dc:creator>A. Maker</dc:creator><dc:language>en</dc:language></metadata>
    <manifest>${names.map((n, i) => `<item id="f${i}" href="${n}" media-type="application/xhtml+xml"/>`).join('')}<item id="ncx" href="toc.ncx" media-type="application/x-dtbncx+xml"/></manifest>
    <spine toc="ncx">${names.map((_, i) => `<itemref idref="f${i}"/>`).join('')}</spine></package>`);
  add('toc.ncx', `<ncx xmlns="http://www.daisy.org/z3986/2005/ncx/" version="2005-1"><navMap>${toc.map(([label, src], i) => `<navPoint id="n${i}" playOrder="${i + 1}"><navLabel><text>${label}</text></navLabel><content src="${src}"/></navPoint>`).join('')}</navMap></ncx>`);
  for (const n of names) add(n, `<?xml version="1.0" encoding="UTF-8"?><html xmlns="http://www.w3.org/1999/xhtml"><head><title>${title}</title></head><body>${files[n]}</body></html>`);
  const { work } = await importEpubBuffer(archive, zip.toBuffer(), `${title}.epub`);
  const dir = path.join(archive, 'books', work.id, 'text');
  const texts = [];
  for (const f of (await fs.readdir(dir)).filter((n) => n.endsWith('.json')).sort()) texts.push(JSON.parse(await fs.readFile(path.join(dir, f), 'utf8')));
  return { work, texts, words: texts.map((t) => t.blocks.map((b) => b.text)), notes: texts.map((t) => (t.footnotes || []).map((n) => [n.mark, n.paragraphs.join(' / ')])) };
}

const call = (n, file = '') => `<a href="${file}#linknote-${n}" id="linknoteref-${n}">${n}</a>`;
const back = (n, file = '') => `(<a href="${file}#linknoteref-${n}">return</a>)`;
const LONG = 'The road over the hill was old, and the people of the valley kept it, each family its own part, from one spring to the next.';

try {
  await check('Notes set as paragraphs under their chapter become footnotes, and their marks leave the words', async () => {
    const b = await book('The Hill Road', { 'a.xhtml': `<h2>Chapter I</h2>
      <p>${LONG}${call(1)} Nobody was paid.</p><p>The stones came from the river. ${call(2)}</p><p>A bridge was built ${call(3)} later.</p>
      <p><a id="linknote-1"></a></p><p class="foot">1 ${back(1)}<br/>[ So the register, leaf nine.]</p>
      <p><a id="linknote-2"></a></p><p class="foot">2 ${back(2)}<br/>[ Not from the quarry [as some say], which was dug later.]</p>
      <p><a id="linknote-3"></a></p><p class="foot">3 ${back(3)}<br/>[ The first bridge fell.</p><p>The second still stands.]</p>
      <h2>Chapter II</h2><p>${LONG}</p>` }, [['Chapter I', 'a.xhtml'], ['Chapter II', 'a.xhtml']]);
    assert.deepEqual(b.words[0], [`${LONG} Nobody was paid.`, 'The stones came from the river.', 'A bridge was built later.']);
    assert.deepEqual(b.notes[0], [['1', 'So the register, leaf nine.'], ['2', 'Not from the quarry [as some say], which was dug later.'], ['3', 'The first bridge fell. / The second still stands.']]);
    const at = b.texts[0].blocks.map((x) => x.refs?.[0]?.at);
    assert.deepEqual(at, [LONG.length, 'The stones came from the river.'.length, 'A bridge was built'.length], 'each note is called where its mark stood');
    assert.deepEqual(b.words[1], [LONG]);
  });

  await check('A mark between two words leaves them two words', async () => {
    const b = await book('Many Marks', { 'a.xhtml': `<h2>Of Marks</h2><p>He writes, as <a href="#note1">[1]</a>Tully and as<a href="#note2">[2]</a>Seneca say, of grief<a href="#note3">[3]</a>, and ends. ${LONG}</p><p>山は高い<a href="#note4">[4]</a>川は長い。</p>
      <div class="note"><a id="note1">1</a>. In a letter.</div><div class="note"><a id="note2">2</a>. In another.</div><div class="note"><a id="note3">3</a>. Of all kinds.</div><div class="note"><a id="note4">4</a>. A saying.</div>` });
    assert.deepEqual(b.words[0], [`He writes, as Tully and as Seneca say, of grief, and ends. ${LONG}`, '山は高い川は長い。']);
    assert.deepEqual(b.notes[0], [['1', 'In a letter.'], ['2', 'In another.'], ['3', 'Of all kinds.'], ['4', 'A saying.']]);
  });

  await check('Notes in a file of their own stand with the words that call them, and are no chapter', async () => {
    const b = await book('Two Books', {
      'one.xhtml': `<h2 id="b1">Book One</h2><p>${LONG}${call(1, 'notes.xhtml')}</p><p>Then came the winter.${call(2, 'notes.xhtml')}</p>`,
      'two.xhtml': `<h2 id="b2">Book Two</h2><p>${LONG}${call(3, 'notes.xhtml')}</p>`,
      'notes.xhtml': `<h2 id="n1">NOTES TO BOOK ONE</h2><p><a id="linknote-1"></a></p><p>1 ${back(1, 'one.xhtml')} [ First note.]<a id="linknote-2"></a></p><p>2 ${back(2, 'one.xhtml')} [ Second note.]</p>
        <h2 id="n2">NOTES TO BOOK TWO</h2><p><a id="linknote-3"></a></p><p>3 ${back(3, 'two.xhtml')} [ Third note.]</p>`,
    }, [['Book One', 'one.xhtml#b1'], ['Book Two', 'two.xhtml#b2'], ['Notes to Book One', 'notes.xhtml#n1'], ['Notes to Book Two', 'notes.xhtml#n2']]);
    assert.deepEqual(b.texts.map((t) => t.title), ['Book One', 'Book Two']);
    assert.deepEqual(b.notes, [[['1', 'First note.'], ['2', 'Second note.']], [['3', 'Third note.']]]);
  });

  await check('Text that ran into the paragraph of a note is text again', async () => {
    const b = await book('A Lost Break', { 'a.xhtml': `<h2>Chapter I</h2><p>It began in March.${call(1)}</p>
      <p><a id="linknote-1"></a></p><p class="foot">1 ${back(1)}<br/>[ Or in April.] ${LONG}</p><p>So it ended.</p>` });
    assert.deepEqual(b.words[0], ['It began in March.', LONG, 'So it ended.']);
    assert.deepEqual(b.notes[0], [['1', 'Or in April.']]);
  });

  await check('What is pointed to by its number and is no note stays text', async () => {
    const b = await book('Numbered', { 'a.xhtml': `<h2>Rules</h2><p>See rule <a href="#rule2">2</a>, and page <a href="#page12">12</a>. ${LONG}</p>
      <p id="rule1">1. Keep the road.</p><p id="rule2">2. Keep the bridge.</p><p id="page12">12 men worked there in the first year.</p>` });
    assert.deepEqual(b.words[0].slice(1), ['1. Keep the road.', '2. Keep the bridge.', '12 men worked there in the first year.']);
    assert.deepEqual(b.notes[0], []);
  });

  await check('A numbered paragraph is a note when it leads back to its call, whatever its id is', async () => {
    const b = await book('Plain Names', { 'a.xhtml': `<h2>Chapter I</h2><p>${LONG}<a id="r7" href="#x7"><sup>7</sup></a></p><p>It was so.</p><p id="x7"><a href="#r7">7</a> By custom only.</p>` });
    assert.deepEqual(b.words[0], [LONG, 'It was so.']);
    assert.deepEqual(b.notes[0], [['7', 'By custom only.']]);
  });
  await check('The same in a web page kept as one file', async () => {
    const { work } = await importHtmlBuffer(archive, Buffer.from(`<html><head><title>One Page</title></head><body><h1>One Page</h1><p>${LONG}${call(1)} Nobody was paid.</p><p>It was so.</p><p><a id="linknote-1"></a></p><p>1 ${back(1)}<br/>[ So the register.]</p></body></html>`), 'one-page.html');
    const t = JSON.parse(await fs.readFile(path.join(archive, 'books', work.id, 'text', '001.json'), 'utf8'));
    assert.deepEqual(t.blocks.map((x) => x.text), [`${LONG} Nobody was paid.`, 'It was so.']);
    assert.deepEqual(t.footnotes.map((n) => [n.mark, n.paragraphs]), [['1', ['So the register.']]]);
  });
} finally {
  await fs.rm(archive, { recursive: true, force: true });
}
console.log(`failed: ${failed}`);
process.exitCode = failed ? 1 : 0;
