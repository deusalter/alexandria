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
import { importWebPage } from '../server/import/web.mjs';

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
  await check('A paragraph that begins with its call stays text; only what it calls is a note', async () => {
    const b = await book('Letters', { 'a.xhtml': `<h2>Letters</h2><p>${LONG}</p><p><a href="#fn-1" id="fnref-1"><sup>[1]</sup></a>‘What words can I find to fit my luck?</p><p><a id="r2" href="#x2">2</a> What more, he wrote.</p>
      <p class="footnote"><a id="fn-1"></a><a href="#fnref-1">[1]</a> To a friend, i. 2.</p><p id="x2"><a href="#r2">2</a> To another.</p>` });
    assert.deepEqual(b.words[0].slice(1, 2), ['‘What words can I find to fit my luck?']);
    assert.ok(b.words[0][2].endsWith('What more, he wrote.'), b.words[0][2]);
    assert.deepEqual(b.notes[0][0], ['1', 'To a friend, i. 2.']);
  });

  await check('Numbers that lead back to a list of numbers are no notes', async () => {
    const b = await book('Sayings', { 'a.xhtml': `<h2>Sayings</h2><p><a id="i1" href="#s1">1</a> <a id="i2" href="#s2">2</a></p><p>${LONG}</p><p><a id="s1" href="#i1">1</a> The hill is patient.</p><p><a id="s2" href="#i2">2</a> The valley is not.</p>` });
    assert.deepEqual(b.words[0].slice(-2), ['1 The hill is patient.', '2 The valley is not.']);
    assert.deepEqual(b.notes[0], []);
  });

  await check('What holds a note and the text after it, or two notes, is taken apart', async () => {
    const b = await book('Wrapped', { 'a.xhtml': `<h2>Chapter I</h2><p>${LONG}${call(1)} And<a id="r1" href="#x1"><sup>7</sup></a> so<a id="r2" href="#x2"><sup>8</sup></a>.</p>
      <div><p id="linknote-1">1 ${back(1)} [ Short note.]</p><p>The first year.</p><p>The second year.</p></div>
      <div><p id="x1"><a href="#r1">7</a> First.</p><p id="x2"><a href="#r2">8</a> Second.</p></div>
      <p><a id="linknote-9"></a></p><div id="linknote-9b"><p>The end.</p><p>Of it.</p></div>` });
    assert.deepEqual(b.words[0], [`${LONG} And so.`, 'The first year.', 'The second year.', 'The end.', 'Of it.']);
    assert.deepEqual(b.notes[0], [['1', 'Short note.'], ['7', 'First.'], ['8', 'Second.']]);
    // The name of the note can stand by itself before it, in the same wrapper.
    const c = await book('Wrapped Again', { 'a.xhtml': `<h2>Chapter I</h2><p>${LONG}${call(1)}${call(2)}${call(3)}${call(4)}</p>
      <div><p><a id="linknote-1"></a></p><p>1. Short note.</p><p>The first year.</p><p>The second year.</p></div>
      <div><a id="linknote-2"></a><p>2. [ Another.]</p><p>The third year.</p><p>The fourth.</p></div>
      <div><p><a id="linknote-3"></a></p><p>3 ${back(3)} [ A long one,</p><p>in two parts.]</p></div>
      <div><a id="linknote-4">4</a>. <div><div>Not even the hardest of our foes could hear,</div><div>Nor tell without a tear.</div></div></div>` });
    assert.deepEqual(c.words[0], [LONG, 'The first year.', 'The second year.', 'The third year.', 'The fourth.']);
    assert.deepEqual(c.notes[0].map((n) => n[0]), ['1', '2', '3', '4']);
    assert.deepEqual(c.notes[0].slice(2).map((n) => n[1]), ['A long one, / in two parts.', 'Not even the hardest of our foes could hear, / Nor tell without a tear.']);
  });

  await check('A note called in a title stays with its chapter', async () => {
    const page = `<h1>Hill Book</h1><h2>Chapter I${call(1)}</h2><p>${LONG}</p><p>So it was.</p><p id="linknote-1">1 ${back(1)} [ On the title.]</p><h2>Chapter II</h2><p>${LONG}${call(2)}</p><p id="linknote-2">2 ${back(2)} [ On the words.]</p>`;
    const { work } = await importHtmlBuffer(archive, Buffer.from(`<html><head><title>Hill Book</title></head><body>${page}</body></html>`), 'hill-book.html');
    const html = []; for (const f of (await fs.readdir(path.join(archive, 'books', work.id, 'text'))).sort()) html.push(JSON.parse(await fs.readFile(path.join(archive, 'books', work.id, 'text', f), 'utf8')).footnotes.map((n) => n.paragraphs.join(' / ')));
    assert.deepEqual(html, [['On the title.'], ['On the words.']], 'one file');
    assert.deepEqual((await book('Hill Book Too', { 'a.xhtml': page })).notes.map((t) => t.map((n) => n[1])).filter((t) => t.length), [['On the title.'], ['On the words.']], 'an e-book');
  });

  await check('A name at the end of a note is that of what follows; a mark at the beginning leaves no space; a remark calls nothing', async () => {
    const b = await book('Names', { 'a.xhtml': `<!-- <a href="#linknote-3" id="linknoteref-3">3</a> --><h2>Chapter I</h2><p>${LONG}${call(1)} See <a href="#later">below</a>.</p><p><a href="#linknote-2" id="linknoteref-2">2</a> It began so.</p>
      <p id="linknote-1">1 ${back(1)} [ First.]<a id="later"></a></p><p>What comes later.</p><p id="linknote-2">2 ${back(2)} [ Second.]</p><p id="linknote-3">3. The third way is the longest.</p>` });
    assert.deepEqual(b.words[0], [`${LONG} See below.`, 'It began so.', 'What comes later.', '3. The third way is the longest.']);
    assert.deepEqual(b.notes[0], [['1', 'First.'], ['2', 'Second.']]);
    assert.equal(b.texts[0].blocks[0].refs.length, 1, 'only its own mark leads to the note');
  });

  await check('A note ends with its bracket, whatever stands behind it', async () => {
    const b = await book('Brackets', { 'a.xhtml': `<h2>Chapter I</h2><p>${LONG}${call(1)}${call(2)}${call(3)}${call(4)}${call(5)}</p>
      <p id="linknote-1">1 ${back(1)} [ One.] —Ed.</p><p>The first paragraph after it.</p><p>It was the year of the bridge [1776]</p>
      <p id="linknote-2">2 ${back(2)} [ Two.</p><p>Second <em>italic.]</em><a id="linknote-3"></a></p><p>3 ${back(3)} [ See p. 39, 40.] This seems very doubtful, and nobody who has walked the road believes it now. —G.]</p>
      <p id="linknote-4">[4] ${back(4)} [ Or in April.] ${LONG}</p><p>So it ended.</p>
      <p id="linknote-5">5 ${back(5)} [</p><div class="poem"><p>The road was old before the hill,</p></div><p>And so on.]</p>
      <div><h2>Chapter II</h2><p>${LONG}</p><p>That was in the end [1800]</p></div>` });
    assert.deepEqual(b.words, [[LONG, 'The first paragraph after it.', 'It was the year of the bridge [1776]', LONG, 'So it ended.'], [LONG, 'That was in the end [1800]']]);
    assert.deepEqual(b.notes[0], [['1', '[ One.] —Ed.'], ['2', 'Two. / Second italic.'], ['3', 'See p. 39, 40.] This seems very doubtful, and nobody who has walked the road believes it now. —G.'], ['4', 'Or in April.'], ['5', 'The road was old before the hill, / And so on.']]);
    const two = b.texts[0].footnotes[1];
    for (const [i, text] of two.paragraphs.entries()) for (const [, to] of two.em?.[i] || []) assert.ok(to <= text.length, 'italics end where the words do');
  });

  await check('Marks with a letter, a star or a sign written by its name leave the words; a first word that is a letter does not', async () => {
    const b = await book('Letters and Stars', { 'a.xhtml': `<h2>Chapter I</h2><p>${LONG}<a href="#linknote-2a" id="linknoteref-2a">2a</a> The first<a href="#linknote-d" id="linknoteref-d">&dagger;</a> and<a href="#note_s" id="s">[*]</a> the last<a href="#note_a"><sup>a</sup></a> one<a href="#note_i"><sup>i</sup></a>.</p>
      <p id="linknote-2a">2a ${back('2a')} [ An addition.]</p><p id="linknote-d">&dagger; ${back('d')} [ Under a dagger.]</p><p id="note_s">[*] Under a star.</p><p id="note_a">A Greek historian says otherwise.</p><p id="note_i">I have seen it.</p>` });
    assert.ok(b.words[0][0].startsWith(`${LONG} The first and the last`), b.words[0][0].slice(-60));
    const all = [...b.words[0].slice(1), ...b.notes[0].map((n) => n[1])];
    for (const said of ['An addition.', 'Under a dagger.', 'Under a star.', 'A Greek historian says otherwise.', 'I have seen it.']) assert.ok(all.includes(said), `${said} in ${JSON.stringify(all)}`);
  });

  await check('A page from the web keeps the words of its notes', async () => {
    const page = `<html><head><title>From the Web</title></head><body><article><h1>From the Web</h1>${`<p>${LONG}</p>`.repeat(12)}<p>It ends here.${call(1)}</p><p><a id="linknote-1"></a></p><p>1 ${back(1)} [ An important note.]</p></article></body></html>`;
    const { work } = await importWebPage(archive, 'https://example.org/road', { _prefetchedHtmlBuffer: Buffer.from(page), _prefetchedFinalUrl: 'https://example.org/road', _prefetchedContentType: 'text/html' });
    const t = await fs.readFile(path.join(archive, 'books', work.id, 'text', '001.json'), 'utf8');
    assert.match(t, /An important note\./);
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
