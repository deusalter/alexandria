#!/usr/bin/env node
/** Where the chapters of a book begin that its file does not say well: behind a list of pictures or a note, or with a plain line. */
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import AdmZip from 'adm-zip';
import { importEpubBuffer } from '../server/import/epub.mjs';

let failed = 0;
const check = async (name, fn) => {
  try { await fn(); console.log(`PASS: ${name}`); } catch (err) { failed++; console.log(`FAIL: ${name}: ${String(err?.message || err).replace(/\s+/g, ' ')}`); }
};
const PNG = Buffer.from('89504e470d0a1a0a0000000d4948445200000004000000040802000000269309290000001249444154789c63604002606060f80f000104010018dd8d000000000049454e44ae426082', 'hex');
function epub(title, files, nav = '') {
  const zip = new AdmZip(), add = (name, text) => zip.addFile(name, Buffer.from(text, 'utf8'));
  add('mimetype', 'application/epub+zip');
  add('META-INF/container.xml', '<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container"><rootfiles><rootfile full-path="content.opf" media-type="application/oebps-package+xml"/></rootfiles></container>');
  add('content.opf', `<package xmlns="http://www.idpf.org/2007/opf" version="3.0"><metadata xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:title>${title}</dc:title><dc:creator>A. Writer</dc:creator><dc:language>en</dc:language></metadata><manifest>${nav && '<item id="nav" href="nav.xhtml" properties="nav" media-type="application/xhtml+xml"/>'}${files.map(([href], i) => `<item id="f${i}" href="${href}" media-type="application/xhtml+xml"/>`).join('')}</manifest><spine>${files.map((f, i) => `<itemref idref="f${i}"/>`).join('')}</spine></package>`);
  for (const [href, body] of files) add(href, `<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops">${body}</html>`);
  zip.addFile('p.png', PNG);
  if (nav) add('nav.xhtml', `<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops"><body><nav epub:type="toc"><ol>${nav.map(([to, name]) => `<li><a href="${to}">${name}</a></li>`).join('')}</ol></nav></body></html>`);
  return zip.toBuffer();
}
const root = await fs.mkdtemp(path.join(os.tmpdir(), 'alx-chapters-'));
async function chaptersOf(title, files, nav) {
  const dir = path.join(root, title), { work } = await importEpubBuffer(dir, epub(title, files, nav), `${title}.epub`), text = path.join(dir, 'books', work.id, 'text');
  return Promise.all((await fs.readdir(text)).sort().map(async (f) => JSON.parse(await fs.readFile(path.join(text, f), 'utf8'))));
}
const words = (n, said = 'the sea was calm that day and nobody spoke of it') => Array.from({ length: Math.ceil(n / 11) }, () => `<p>And ${said}.</p>`).join('');
const names = (chapters) => chapters.map((c) => [c.matter, c.label || '', c.title]);

try {
  await check('The chapter right under the list of illustrations is a chapter, by its own name', async () => {
    const list = `<table>${[1, 2, 3, 4, 5, 6].map((n) => `<tr><td>A pagoda</td><td><a href="#fig${n}">${n}</a></td></tr>`).join('')}</table>`;
    const chapters = await chaptersOf('A Journey', [['b.xhtml', `<body><h2 id="loi">LIST OF ILLUSTRATIONS</h2>${list}<hr/><h2 id="half">A JOURNEY</h2><hr/><h2 id="c1">CHAPTER I</h2>${words(200)}<h2 id="c2">CHAPTER II</h2>${words(200)}</body>`]],
      [['b.xhtml#loi', 'LIST OF ILLUSTRATIONS'], ['b.xhtml#half', 'A JOURNEY'], ['b.xhtml#c1', 'CHAPTER I'], ['b.xhtml#c2', 'CHAPTER II']]);
    assert.deepEqual(names(chapters), [['body', 'Chapter 1', 'CHAPTER I'], ['body', 'Chapter 2', 'CHAPTER II']]);
  });

  await check('A transcriber’s note before a book without headings goes behind it, and the book stays', async () => {
    const note = '<h2 id="note">Transcriber\'s Notes:</h2><p>Some words are spelled in two ways, and were left so.</p><hr/>', nav = [['b.xhtml#note', 'Transcriber\'s Notes:']];
    const chapters = await chaptersOf('Tales', [['b.xhtml', `<body>${note}<p>There was once a miller.</p>${words(2400)}</body>`]], nav);
    assert.deepEqual(chapters.map((c) => c.matter), ['body', 'back']);
    assert.equal(chapters[0].blocks[0].text, 'There was once a miller.');
    assert.equal(chapters[1].blocks.length, 1);
    const short = await chaptersOf('Few', [['a.xhtml', `<body><h1>One</h1>${words(3000)}</body>`], ['b.xhtml', `<body>${note}<p>These were mended:</p>${words(300)}</body>`]], [['a.xhtml', 'One'], ...nav]);
    assert.deepEqual(short.map((c) => c.matter), ['body', 'back'], 'a long note behind a book stays one note');
    const mended = await chaptersOf('Mended', [['b.xhtml', `<body>${note}<p>These were mended:</p>${words(400)}<h2 id="c1">CHAPTER I</h2>${words(300)}</body>`]], [...nav, ['b.xhtml#c1', 'CHAPTER I']]);
    assert.deepEqual(mended.map((c) => c.matter), ['body', 'back'], 'and so does one before the first chapter');
  });

  const said = '<p>話說天下大勢，分久必合，合久必分。</p><p>眾人都道：「正是如此。」</p>', NUMBERS = ['一', '二', '三', '四', '五', '六', '七', '八', '九', '十', '十一', '十二'];
  await check('A Chinese novel has its chapters where its lines say so, also after a list of them', async () => {
    const line = (n) => `<p>第${n}回　宴桃園豪傑三結義　斬黃巾英雄首立功</p>`;
    const chapters = await chaptersOf('演義', [['b.xhtml', `<body>${NUMBERS.map(line).join('')}${NUMBERS.map((n) => line(n) + said).join('')}<p>第三回中說過的話，不必再提。</p></body>`]]);
    assert.deepEqual(chapters.slice(-12).map((c) => c.title), NUMBERS.map((n) => `第${n}回　宴桃園豪傑三結義　斬黃巾英雄首立功`));
    assert.equal(chapters.at(-1).blocks.at(-1).text, '第三回中說過的話，不必再提。');
  });

  await check('And where its lines ran together, by the rule under them', async () => {
    const chapters = await chaptersOf('夢', [['b.xhtml', `<body><p>第一回　甄士隱————————————————　此開卷第一回也。且聽下回分解。第二回　賈夫人————————————————　卻說封肅。</p><p>第三回　林黛玉</p><p>卻說雨村。</p></body>`]]);
    assert.deepEqual(chapters.map((c) => [c.title, c.blocks.map((b) => b.text)]), [['第一回　甄士隱', ['此開卷第一回也。且聽下回分解。']], ['第二回　賈夫人', ['卻說封肅。']], ['第三回　林黛玉', ['卻說雨村。']]]);
  });

  await check('Paragraphs that only speak of a chapter begin none', async () => {
    const chapters = await chaptersOf('論', [['b.xhtml', `<body><p>第一回</p>${said}<p>第九回</p>${said}<p>第二十回</p>${said}</body>`]]);
    assert.equal(chapters.length, 1);
  });

  await check('Lectures that begin with a plain line are chapters', async () => {
    const chapters = await chaptersOf('Lectures', [['b.xhtml', `<body>${['I', 'II', 'III'].map((n) => `<p>LECTURE ${n}</p>${words(200)}`).join('')}</body>`]]);
    assert.deepEqual(names(chapters), [1, 2, 3].map((n) => ['body', `Lecture ${n}`, `Lecture ${n}`]));
  });

  await check('Tales whose titles and first letters are drawn have both, and each letter once', async () => {
    const tale = (name, letter, rest) => `<div class="figcenter"><img src="p.png" alt="${name}"/></div><div class="dropcap"><img src="p.png" alt="${letter}"/></div><p><span class="smcap"><span class="hidden">${letter}</span>${rest}</span> was once in the wood.</p>${words(60)}`;
    const tales = [['THE RAVEN', 'T', 'here'], ['HANS IN LUCK', 'H', 'ans'], ['THE ELVES', 'A', ' king'], ['ROLAND', 'I', 't'], ['OLD SULTAN', 'O', 'nce']];
    const chapters = await chaptersOf('Tales', [['b.xhtml', `<body>${tales.map((t) => tale(...t)).join('')}</body>`]]);
    assert.deepEqual(chapters.map((c) => c.title), tales.map(([name]) => name));
    assert.deepEqual(chapters.map((c) => c.blocks.find((b) => b.kind === 'p').text), ['There', 'Hans', 'A king', 'It', 'Once'].map((w) => `${w} was once in the wood.`));
    const few = await chaptersOf('Pictures', [['b.xhtml', `<body><h2>One</h2><p>${words(5)}</p>${tale(...tales[0])}${tale(...tales[1])}<h2>Two</h2>${words(50)}</body>`]]);
    assert.deepEqual(few.map((c) => c.title), ['One', 'Two'], 'a picture in a chapter begins none');
  });

  await check('The last word of a play is not lost for being set as a heading', async () => {
    const chapters = await chaptersOf('Panache', [['b.xhtml', `<body><h2 id="a">SCÈNE V</h2>${words(200)}<h2 id="b">SCÈNE VI</h2>${words(200)}<p>Mon panache.</p><h3 id="c">Rideau.</h3></body>`]], [['b.xhtml#a', 'SCÈNE V'], ['b.xhtml#b', 'SCÈNE VI'], ['b.xhtml#c', 'Rideau.']]);
    assert.equal(chapters.length, 2);
    assert.deepEqual(chapters[1].blocks.slice(-2).map((b) => b.text), ['Mon panache.', 'Rideau.']);
  });
} finally {
  await fs.rm(root, { recursive: true, force: true });
}
console.log(`failed: ${failed}`);
process.exit(failed ? 1 : 0);
