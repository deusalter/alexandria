// E-books that were made carelessly come in as books: notes in a list of terms, chapters that begin with a bold line and
// nothing else, paragraphs that are only parted by empty lines, the mark of a note in a title.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import AdmZip from 'adm-zip';
import { importEpubBuffer } from '../server/epub.mjs';
import { createRunner } from './ui-harness.mjs';

const { check, finish } = createRunner(), temp = fs.mkdtempSync(path.join(os.tmpdir(), 'alexandria-careless-'));
const LONG = 'The road went down to the water in long turns, white at the edges where the salt had run from the sacks. '.repeat(6).trim();
let made = 0, point = 0, contentsOf = null;
/** files: { name: what is in its body }; contents: [[label, where it leads, what stands under it]]. Gives the chapters as they are kept. */
const points = (list) => list.map(([label, to, under]) => `<navPoint id="n${++point}" playOrder="${point}"><navLabel><text>${label}</text></navLabel><content src="${to}"/>${points(under || [])}</navPoint>`).join('');
async function bring(files, contents) {
  const zip = new AdmZip(), names = Object.keys(files), put = (name, text) => zip.addFile(name, Buffer.from(text)), dir = path.join(temp, String(++made));
  put('mimetype', 'application/epub+zip');
  put('META-INF/container.xml', '<?xml version="1.0"?><container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container"><rootfiles><rootfile full-path="content.opf" media-type="application/oebps-package+xml"/></rootfiles></container>');
  if (Object.values(files).some((b) => b.includes('o.png'))) zip.addFile('o.png', Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64'));
  for (const [name, body] of Object.entries(files)) put(name, `<?xml version="1.0" encoding="utf-8"?><html xmlns="http://www.w3.org/1999/xhtml"><head><title>Unknown</title></head><body>${body}</body></html>`);
  put('content.opf', `<?xml version="1.0"?><package xmlns="http://www.idpf.org/2007/opf" version="2.0" unique-identifier="u"><metadata xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:title>The Salt Road</dc:title><dc:creator>Nobody</dc:creator><dc:language>en</dc:language><dc:identifier id="u">careless-${made}</dc:identifier></metadata><manifest>${names.map((n, i) => `<item id="i${i}" href="${n}" media-type="application/xhtml+xml"/>`).join('')}<item id="ncx" href="toc.ncx" media-type="application/x-dtbncx+xml"/></manifest><spine toc="ncx">${names.map((_, i) => `<itemref idref="i${i}"/>`).join('')}</spine></package>`);
  put('toc.ncx', `<?xml version="1.0"?><ncx xmlns="http://www.daisy.org/z3986/2005/ncx/" version="2005-1"><navMap>${points(contents)}</navMap></ncx>`);
  fs.mkdirSync(path.join(dir, 'books'), { recursive: true });
  const { work } = await importEpubBuffer(dir, zip.toBuffer(), 'book.epub'), at = path.join(dir, 'books', work.id, 'text');
  contentsOf = work.toc;
  return fs.readdirSync(at).sort().map((f) => JSON.parse(fs.readFileSync(path.join(at, f), 'utf8')));
}
const said = (chapter) => chapter.blocks.map((b) => b.text), kinds = (chapter) => chapter.blocks.map((b) => b.kind);

try {
  await check('notes in a list of terms are a note each, beside the words that call them, and nothing of them is left at the end', async () => {
    const call = (n) => `<a href="notes.xhtml#note_${n}" id="ref_${n}"><sup>${n}</sup></a>`;
    const [one, two, ...more] = await bring({
      'one.xhtml': `<h2>One</h2><p>The first word${call(1)} of it. ${LONG}</p><p>And a second${call(2)} place. <span class="tei tei-pb" id="page7">[pg 007]</span>${LONG}</p>`,
      'two.xhtml': `<h2>Two</h2><p>A third${call(3)} one. ${LONG}</p>`,
      'notes.xhtml': `<div id="footnotes"><h1>Footnotes</h1><dl><dt><a id="note_1" href="one.xhtml#ref_1">1.</a></dt><dd>Of the word.</dd><dt><a id="note_2" href="one.xhtml#ref_2">2.</a></dt><dd><p>Of the place, <i>and</i> more.</p><p>In two paragraphs.</p></dd><dt><a id="note_3" href="two.xhtml#ref_3">3.</a></dt><dd>5 of these were lost.</dd></dl></div>`,
    }, [['One', 'one.xhtml'], ['Two', 'two.xhtml'], ['Footnotes', 'notes.xhtml']]);
    assert.deepEqual(one.footnotes.map((n) => [n.mark, n.paragraphs]), [['1', ['Of the word.']], ['2', ['Of the place, and more.', 'In two paragraphs.']]]);
    assert.deepEqual(two.footnotes.map((n) => [n.mark, n.paragraphs]), [['3', ['5 of these were lost.']]]);
    assert.ok(said(one)[0].startsWith('The first word of it.') && said(one)[1].startsWith('And a second place. The road'), said(one)[1].slice(0, 60));
    assert.equal(more.length, 0, 'nothing after them: ' + more.map((c) => c.title));
  });
  await check('what stands raised or lowered in the book stays so, on its own letters', async () => {
    const [one] = await bring({ 'one.xhtml': `<h2>One</h2><p>Salt water is not H<sub>2</sub>O alone, and the field was x<sup>2</sup> wide. ${LONG}</p>` }, [['One', 'one.xhtml']]);
    const b = one.blocks.find((x) => x.text.startsWith('Salt water'));
    assert.deepEqual([b.sub, b.sup].map((r) => (r || []).map(([a, z]) => b.text.slice(a - 1, z))), [['H2'], ['x2']]);
  });
  await check('a list of terms that calls nothing stays a list of terms', async () => {
    const [one] = await bring({ 'one.xhtml': `<h2>One</h2><p>${LONG}</p><dl><dt>Brine</dt><dd>Water that has kept its salt.</dd><dt>a</dt><dd>The first letter.</dd></dl>` }, [['One', 'one.xhtml']]);
    assert.deepEqual(one.footnotes, []); assert.ok(['Brine', 'Water that has kept its salt.', 'The first letter.'].every((w) => said(one).join('\n').includes(w)), said(one).join('|').slice(-120));
  });
  await check('the mark of a note is no part of a title, on the page or in the contents, and the note is in the chapter', async () => {
    const [one, two] = await bring({
      'one.xhtml': `<h2 id="a">Of Salt<a href="notes.xhtml#n9"><sup>9</sup></a></h2><p>${LONG}</p><h2 id="b">Of Bread</h2><p>${LONG}</p>`,
      'notes.xhtml': `<div class="footnotes"><p id="n9">9. Written in the winter.</p></div>`,
    }, [['Of Salt9', 'one.xhtml#a'], ['Of Bread', 'one.xhtml#b']]);
    assert.equal(one.title, 'Of Salt'); assert.equal(two.title, 'Of Bread'); assert.deepEqual(one.footnotes.map((n) => n.paragraphs), [['Written in the winter.']]); assert.deepEqual(two.footnotes, []);
  });
  await check('a heading within a chapter keeps its note, and every one of its words', async () => {
    const [one] = await bring({
      'one.xhtml': `<h2>Chapter 1</h2><p>${LONG}</p><h3>Part I<a href="notes.xhtml#n12"><sup>[12]</sup></a>: <i>Salt</i> and Bread</h3><p>${LONG}</p><h3>The Last Word<a href="notes.xhtml#n2"><sup>2</sup></a>.</h3><p>${LONG}</p>`,
      'notes.xhtml': '<div class="footnotes"><p id="n12">12. A note.</p><p id="n2">2. Another.</p></div>',
    }, [['Chapter 1', 'one.xhtml']]), heads = one.blocks.filter((b) => b.kind === 'h');
    assert.deepEqual(heads.map((b) => [b.text, b.refs.map((r) => [r.at, r.mark])]), [['Part I: Salt and Bread', [[6, '12']]], ['The Last Word.', [[13, '2']]]]); assert.deepEqual(one.footnotes.map((n) => [n.mark, n.block]), [['12', heads[0].id], ['2', heads[1].id]]);
  });
  await check('the note a title calls is in the chapter of that title, also from the foot of the same file, and the contents have no mark', async () => {
    const note = (to, n) => `<a href="${to}"><sup>${n}</sup></a>`;
    const [salt, bread] = await bring({ 'one.xhtml': `<h2 id="c1">Of Salt${note('#n1', 1)}</h2><p>${LONG}</p><h2 id="c2">Of Bread</h2><p>More${note('#n2', 2)} here. ${LONG}</p><div class="footnotes"><p id="n1">1. On salt.</p><p id="n2">2. On bread.</p></div>` }, [['Of Salt1', 'one.xhtml#c1'], ['Of Bread', 'one.xhtml#c2']]);
    assert.deepEqual([salt, bread].map((c) => [c.title, c.footnotes.map((n) => n.paragraphs[0])]), [['Of Salt', ['On salt.']], ['Of Bread', ['On bread.']]]); assert.deepEqual(contentsOf.map((e) => e.label), ['Of Salt', 'Of Bread']);
    const [whole] = await bring({ 'one.xhtml': `<h2>Of Salt${note('notes.xhtml#n9', 9)}</h2><p>${LONG}</p>`, 'two.xhtml': `<h2>Of Bread</h2><p>${LONG}</p>`, 'notes.xhtml': '<div class="footnotes"><p id="n9">9. Late.</p></div>' }, [['1. OF SALT9', 'one.xhtml'], ['Of Bread', 'two.xhtml']]);
    assert.equal(whole.title.toLowerCase(), 'of salt'); assert.deepEqual(contentsOf.map((e) => e.label.toLowerCase()), ['1. of salt', 'of bread'], 'where they lead to a file, in capitals too');
  });
  await check('notes in a list of terms that nothing announces keep all their paragraphs, and marks that are letters', async () => {
    const call = (n) => `<a href="notes.xhtml#x${n}"><sup>${n}</sup></a>`, [one, ...more] = await bring({
      'one.xhtml': `<h2>One</h2><p>A word${call('1')} of it, a${call('a')} second and a${call('1a')} third. ${LONG}</p>`,
      'notes.xhtml': '<h1>Notes</h1><dl><dt><a id="x1">1.</a></dt><dd><p>First of two.</p><p>Second of two.</p></dd><dt><a id="xa">a.</a></dt><dd>A letter.</dd><dt><a id="x1a">1a.</a></dt><dd>Both.</dd></dl>',
    }, [['One', 'one.xhtml']]);
    assert.deepEqual(one.footnotes.map((n) => [n.mark, n.paragraphs]), [['1', ['First of two.', 'Second of two.']], ['a', ['A letter.']], ['1a', ['Both.']]]); assert.ok(said(one)[0].startsWith('A word of it, a second and a third. The road'), said(one)[0].slice(0, 60)); assert.equal(more.length, 0);
  });
  await check('a list that says what A, B and x stand for is no list of notes: the sentence that leads to it keeps its words', async () => {
    const to = (n) => `<a href="#${n.toLowerCase()}">${n}</a>`, terms = '<dl><dt id="a">A</dt><dd>The first point on the line.</dd><dt id="b">B</dt><dd>The second.</dd><dt id="x">x</dt><dd>The length nobody knows.</dd></dl>';
    const [one] = await bring({ 'one.xhtml': `<h2>One</h2><p>From ${to('A')} to ${to('B')}, let ${to('x')} equal the length of the road. ${LONG}</p>${terms}` }, [['One', 'one.xhtml']]);
    assert.ok(said(one)[0].startsWith('From A to B, let x equal the length of the road.'), said(one)[0].slice(0, 60)); assert.deepEqual(one.footnotes, []); assert.ok(['The first point on the line.', 'The second.', 'The length nobody knows.'].every((w) => said(one).join('\n').includes(w)), 'what they stand for');
    const back = (n) => `<dt><a id="n${n}" href="#r${n}">${n}</a></dt><dd>Of the word ${n}.</dd>`, [two] = await bring({ 'one.xhtml': `<h2>One</h2><p>A word<a id="r1" href="#n1">1</a> and another<a id="r2" href="#n2">2</a>. ${LONG}</p><dl>${back(1)}${back(2)}</dl>` }, [['One', 'one.xhtml']]);
    assert.deepEqual(two.footnotes.map((n) => [n.mark, n.paragraphs]), [['1', ['Of the word 1.']], ['2', ['Of the word 2.']]], 'a list one can go back from is one'); assert.ok(said(two)[0].startsWith('A word and another. '), said(two)[0].slice(0, 40));
  });
  await check('a note with an empty line in it is one note, whole, in the same file or another; notes in one heap are a note each', async () => {
    const note = (n, to) => `<a id="fn${n}" href="${to}#r${n}">${n}.</a>`, call = (n, to) => `<a id="r${n}" href="${to}#fn${n}"><sup>${n}</sup></a>`, two = (n, to) => `<p>${note(n, to)} First paragraph of ${n}.<br/><br/>Second paragraph of ${n}.</p>`;
    const [far, ...more] = await bring({ 'one.xhtml': `<h2>One</h2><p>A word${call(1, 'notes.xhtml')} in the text. ${LONG}</p>`, 'notes.xhtml': `<h1>Notes</h1>${two(1, 'one.xhtml')}` }, [['One', 'one.xhtml'], ['Notes', 'notes.xhtml']]);
    assert.deepEqual(far.footnotes.map((n) => n.paragraphs.join(' ')), ['First paragraph of 1. Second paragraph of 1.']); assert.deepEqual(more.map((c) => c.title), []);
    const [near] = await bring({ 'one.xhtml': `<h2>One</h2><p>A word${call(1, '')} in the text. ${LONG}</p>${two(1, '')}` }, [['One', 'one.xhtml']]);
    assert.deepEqual(near.footnotes.map((n) => n.paragraphs.join(' ')), ['First paragraph of 1. Second paragraph of 1.']); assert.equal(near.blocks.length, 1, said(near).slice(1).join('|'));
    const [heap] = await bring({ 'one.xhtml': `<h2>One</h2><p>A word${call(1, '')} and one more${call(2, '')}. ${LONG}</p><div>${note(1, '')} The first.<br/><br/>${note(2, '')} The second.</div>` }, [['One', 'one.xhtml']]);
    assert.deepEqual(heap.footnotes.map((n) => n.paragraphs), [['The first.'], ['The second.']]); assert.equal(heap.blocks.length, 1, said(heap).slice(1).join('|'));
  });
  await check('an empty line within a table leaves its words apart', async () => {
    const [one] = await bring({ 'one.xhtml': `<h2>One</h2><p>${LONG}</p><table><tr><td><p>Cell A.<br/><br/>Cell B.</p></td><td>Right</td></tr></table>` }, [['One', 'one.xhtml']]);
    assert.ok(!/A\.Cell/.test(JSON.stringify(one.blocks)) && /Cell A\./.test(JSON.stringify(one.blocks)), JSON.stringify(one.blocks.at(-1)).slice(0, 200));
  });
  await check('the way back to the text, before the words of a note, is left out', async () => {
    const [one] = await bring({ 'one.xhtml': `<h2>One</h2><p>A word<a id="t1" href="#f1"><sup>1</sup></a> and another<a id="t2" href="#f2"><sup>2</sup></a>. ${LONG}</p><div class="footnotes"><div class="footnote"><a id="f1"></a><b>Footnote 1</b>: <a href="#t1">(return)</a><p>Written in the winter.</p></div><p class="footnote"><a id="f2"></a>2. <a href="#t2">(return)</a> Written later.</p></div>` }, [['One', 'one.xhtml']]);
    assert.deepEqual(one.footnotes.map((n) => [n.mark, n.paragraphs]), [['1', ['Written in the winter.']], ['2', ['Written later.']]]);
  });
  await check('the words of an index are one index, and not a chapter each', async () => {
    const all = await bring({ 'one.xhtml': `<h2 id="a">One</h2><p>${LONG}</p><h2 id="i">INDEX.</h2><blockquote><h4 id="i1">Brine</h4>, what it is, 4.<br/><h4 id="i2">Bread</h4>and salt, 7;<br/><i>for whoever</i> keeps the gate, 9.<br/></blockquote>` }, [['One', 'one.xhtml#a'], ['INDEX.', 'one.xhtml#i', [['Brine', 'one.xhtml#i1'], ['Bread', 'one.xhtml#i2']]]]);
    assert.deepEqual(all.map((c) => c.title), ['One', 'INDEX']); assert.deepEqual(all[1].blocks.map((b) => [b.kind, b.text, b.lines.map((l) => l.indent || 0), (b.em || []).map(([s, e]) => b.text.slice(s, e))]), [['verse', 'Brine, what it is, 4.', [0], []], ['verse', 'Bread\nand salt, 7; for whoever keeps the gate, 9.', [0, 1], ['for whoever']]]);
    assert.deepEqual(contentsOf.map((e) => [e.label, e.children?.length || 0]), [['One', 0], ['INDEX', 0]]);
  });
  await check('an index has its first letter among its words, and is one also where its title has a leaf to itself', async () => {
    const want = [['A\nApple, 1.\nAsh, 3.'], ['B\nBanana, 2.']].flat(), one = { 'one.xhtml': `<h2>One</h2><p>${LONG}</p>` };
    let all = await bring({ ...one, 'index.xhtml': '<h2 id="i">Index</h2><h3 id="a">A</h3><p>Apple, 1.</p><p>Ash, 3.</p><h3 id="b">B</h3><p>Banana, 2.</p>' }, [['One', 'one.xhtml'], ['Index', 'index.xhtml#i', [['A', 'index.xhtml#a'], ['B', 'index.xhtml#b']]]]);
    assert.deepEqual(all.map((c) => c.title), ['One', 'Index']); assert.deepEqual(said(all[1]), want);
    all = await bring({ ...one, 'index.xhtml': '<h2>Index</h2>', 'a.xhtml': '<h3>A</h3><p>Apple, 1.</p><p>Ash, 3.</p>', 'b.xhtml': '<h3>B</h3><p>Banana, 2.</p>' }, [['One', 'one.xhtml'], ['Index', 'index.xhtml', [['A', 'a.xhtml'], ['B', 'b.xhtml']]]]);
    assert.deepEqual(all.map((c) => c.title), ['One', 'Index']); assert.deepEqual(said(all[1]), want); assert.deepEqual(contentsOf.map((e) => [e.label, e.textId]), all.map((c) => [c.title, c.id]));
  });
  await check('white and anchors between paragraphs are no paragraphs: chapters, a drawn first letter and a long note stay as they were', async () => {
    const two = await bring({ 'one.xhtml': `\n<a id="c1"></a>\n<h2>Chapter 1</h2>\n<p>One line<br/>and another. ${LONG}</p>\n<a id="c2"></a>\n<h2>Chapter 2</h2>\n<p>${LONG}</p>\n` }, [['Chapter 1', 'one.xhtml#c1'], ['Chapter 2', 'one.xhtml#c2']]);
    assert.deepEqual(two.map((c) => [c.title, c.blocks.length]), [['Chapter 1', 1], ['Chapter 2', 1]]);
    const [old] = await bring({ 'one.xhtml': `\n<h2>Chapter 1</h2>\n<div class="initial"><img src="o.png" alt="O"/></div>\n<p>ld Roger walked. ${LONG}</p>\n<p>One line<br/>and another.</p>\n` }, [['Chapter 1', 'one.xhtml']]);
    assert.ok(said(old)[0].startsWith('Old Roger walked.'), said(old)[0].slice(0, 30));
    const [long] = await bring({ 'one.xhtml': `<h2>Chapter 1</h2><p>A word<a id="r1" href="#linknote-1"><sup>1</sup></a> of it. ${LONG}</p><p>Here<br/>and there.</p>\n<p><a id="linknote-1"></a>1 <a href="#r1">(return)</a> [ It begins.</p>\n${[1, 2, 3, 4, 5, 6, 7].map((n) => `<p>It goes on ${n}${n === 7 ? ']' : ''}</p>`).join('\n')}\n` }, [['Chapter 1', 'one.xhtml']]);
    assert.equal(long.footnotes[0].paragraphs.length, 8); assert.equal(long.blocks.length, 2);
  });
  await check('the space between two words that are set apart stays, wherever they stand', async () => {
    const [one] = await bring({ 'one.xhtml': `<h2>One</h2><p>${LONG}</p><blockquote>So <i>white</i> <b>salt</b> is.<p>And bread.</p></blockquote>` }, [['One', 'one.xhtml']]);
    assert.deepEqual(said(one).slice(1), ['So white salt is.', 'And bread.']);
  });
  await check('one heap of text with empty lines in it is paragraphs, also where they are pushed in with hard spaces', async () => {
    const p = [1, 2, 3].map((n) => `${n} came by. ${LONG}`), sp = '&nbsp;&nbsp;&nbsp;';
    for (const [what, body] of [['empty lines', `<h2>One</h2><div>${p.join('<br/><br/>')}</div>`], ['empty lines and hard spaces', `<h2>One</h2><p>${sp}${p.join(`<br/>&nbsp;<br/>${sp}`)}</p>`], ['hard spaces', `<h2>One</h2><p>${sp}${p.join(`<br/>${sp}`)}</p>`], ['a span around it all', `<h2>One</h2><p class="calibre1"><span class="calibre2">${p.join('<br/><br/>')}</span></p>`], ['straight in the body', `<h2>One</h2>${p.join('<br/><br/>')}`]]) {
      const [one] = await bring({ 'one.xhtml': body }, [['One', 'one.xhtml']]);
      assert.deepEqual(said(one), p, what); assert.deepEqual(kinds(one), ['p', 'p', 'p'], what);
    }
  });
  await check('what leans or is bold over an empty line stays so on both sides', async () => {
    const [one] = await bring({ 'one.xhtml': `<h2>One</h2><p>Before. <i>${LONG}<br/><br/>Another of them.</i> After.</p>` }, [['One', 'one.xhtml']]);
    assert.deepEqual(said(one), [`Before. ${LONG}`, 'Another of them. After.']); assert.deepEqual(one.blocks.map((b) => b.em), [[[8, 8 + LONG.length]], [[0, 16]]]);
  });
  await check('the stanzas of a poem stay a poem', async () => {
    const [one] = await bring({ 'one.xhtml': `<h2>One</h2><p>White on the sleeve,<br/>white on the sill,<br/><br/>and the road gone up<br/>without us, still.</p>` }, [['One', 'one.xhtml']]);
    assert.ok(kinds(one).every((k) => k === 'verse'), kinds(one).join()); assert.deepEqual(said(one).join('\n').split(/\n+/), ['White on the sleeve,', 'white on the sill,', 'and the road gone up', 'without us, still.']);
  });
  await check('a book without headings, whose contents say only “Start”, has the chapters its bold lines begin', async () => {
    const page = (title, under = '') => `<p class="c1"><span><b>${title}</b></span></p>${under && `<p class="c1"><b>${under}</b></p>`}<p class="c1">&nbsp;</p><p>${LONG}</p><p>${LONG}</p>`;
    const start = [['Start', 'zero.xhtml']], zero = '<p><b>THE SALT ROAD</b></p><p>Scanned by nobody.</p>';
    const all = await bring({ 'zero.xhtml': zero, 'a.xhtml': page('The Coast'), 'b.xhtml': page('2', 'In Which the Road Is Mended'), 'c.xhtml': page('4. Bread'), 'd.xhtml': `<p>${LONG}</p>` }, start);
    assert.deepEqual(all.map((c) => c.title), ['The Coast', 'In Which the Road Is Mended', 'Bread', 'Start'], 'and the page of the title is no chapter'); assert.equal(all[2].blocks.length, 3, 'a file that begins with no title goes on with the chapter before');
    const words = await bring({ 'a.xhtml': page('CHAPTER ONE'), 'b.xhtml': page('CHAPTER TWO'), 'c.xhtml': page('CHAPTER THREE') }, [['Start', 'a.xhtml']]); assert.equal(words.length, 3, words.map((c) => c.title).join());
    assert.deepEqual(words.map((c) => c.label), ['Chapter One', 'Chapter Two', 'Chapter Three']); assert.deepEqual(contentsOf.map((e) => e.label), ['Chapter One', 'Chapter Two', 'Chapter Three'], 'and no “Start”');
    const plain = await bring({ 'a.xhtml': ['ONE', 'TWO', 'THREE'].map((n) => `<p>CHAPTER ${n}</p><p><b>In Which It Is ${n}</b></p><p>${LONG}</p>`).join('') }, [['Start', 'a.xhtml']]); assert.deepEqual(plain.map((c) => [c.label, c.title, c.blocks.length]), [['Chapter One', 'In Which It Is ONE', 1], ['Chapter Two', 'In Which It Is TWO', 1], ['Chapter Three', 'In Which It Is THREE', 1]]);
    const first = '<p><b>О</b>н пошёл к воде, и дорога была белая.</p>', other = await bring(Object.fromEntries(['a', 'b', 'c'].map((n) => [`${n}.xhtml`, first + `<p>${LONG}</p>`])), start.map(([l]) => [l, 'a.xhtml'])); assert.equal(other.length, 1, 'one letter in bold is no title, in any script');
    // Where the contents name the chapters, a bold first line is what it was.
    const named = await bring({ 'a.xhtml': page('Notice'), 'b.xhtml': page('Notice'), 'c.xhtml': page('Notice') }, [['The Coast', 'a.xhtml'], ['The Road', 'b.xhtml'], ['Bread', 'c.xhtml']]);
    assert.deepEqual(named.map((c) => [c.title, said(c)[0]]), [['The Coast', 'Notice'], ['The Road', 'Notice'], ['Bread', 'Notice']]);
  });
} finally { fs.rmSync(temp, { recursive: true, force: true }); }
process.exit(finish() ? 1 : 0);
