#!/usr/bin/env node
/** Notes that are called from a table or from another note, that lie together in a wrapper, and that begin with a sign of their own. */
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
function epub(title, files) {
  const zip = new AdmZip(), add = (name, text) => zip.addFile(name, Buffer.from(text, 'utf8'));
  add('mimetype', 'application/epub+zip');
  add('META-INF/container.xml', '<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container"><rootfiles><rootfile full-path="content.opf" media-type="application/oebps-package+xml"/></rootfiles></container>');
  add('content.opf', `<package xmlns="http://www.idpf.org/2007/opf" version="3.0"><metadata xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:title>${title}</dc:title><dc:creator>A. Writer</dc:creator><dc:language>en</dc:language></metadata><manifest>${files.map(([href], i) => `<item id="f${i}" href="${href}" media-type="application/xhtml+xml"/>`).join('')}</manifest><spine>${files.map((f, i) => `<itemref idref="f${i}"/>`).join('')}</spine></package>`);
  for (const [href, body] of files) add(href, `<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops">${body}</html>`);
  return zip.toBuffer();
}
const root = await fs.mkdtemp(path.join(os.tmpdir(), 'alx-notes-called-'));
async function chaptersOf(title, files) {
  const dir = path.join(root, title), { work } = await importEpubBuffer(dir, epub(title, files), `${title}.epub`), text = path.join(dir, 'books', work.id, 'text');
  return Promise.all((await fs.readdir(text)).sort().map(async (f) => JSON.parse(await fs.readFile(path.join(text, f), 'utf8'))));
}
const call = (n) => `<a href="endnotes.xhtml#note-${n}" id="noteref-${n}" epub:type="noteref">${n}</a>`;
const note = (n, text) => `<li id="note-${n}" epub:type="endnote"><p>${text} <a href="ch.xhtml#noteref-${n}" epub:type="backlink">↩</a></p></li>`;
const saysOf = (chapter) => chapter.footnotes.map((f) => [f.mark, f.paragraphs.join(' ')]);

try {
  await check('A figure in a table keeps its digits, and its note comes with the chapter', async () => {
    const chapters = await chaptersOf('Loans', [
      ['ch.xhtml', `<body><h2>Loans</h2><p>What was lent in those years is set out below.</p><table><caption>Lent${call(1)}</caption><tr><th>Country</th><th>Millions${call(2)}</th></tr><tr><td>Russia</td><td>2,840${call(3)}</td></tr><tr><td>Belgium</td><td>490<sup>${call(4)}</sup></td></tr></table><p>So much for that.</p></body>`],
      ['endnotes.xhtml', `<body><section epub:type="endnotes"><ol>${note(1, 'By treaty.')}${note(2, 'Of dollars.')}${note(3, 'Before the war.')}${note(4, 'With interest.')}</ol></section></body>`],
    ]);
    assert.equal(chapters.length, 1, 'no chapter of notes that nothing calls');
    const table = chapters[0].blocks.find((b) => b.kind === 'table');
    assert.deepEqual(table.rows, [['Russia', '2,840 [3]'], ['Belgium', '490 [4]']]);
    assert.deepEqual(table.headers, [['Country', 'Millions [2]']]);
    assert.equal(table.caption, 'Lent [1]');
    assert.deepEqual(saysOf(chapters[0]), [['1', 'By treaty.'], ['2', 'Of dollars.'], ['3', 'Before the war.'], ['4', 'With interest.']]);
    assert.ok(chapters[0].footnotes.every((f) => f.block === table.id && table.fn.includes(f.id)));
  });

  await check('Numbers and links in a table that call no note stay as they are', async () => {
    const [chapter] = await chaptersOf('Lists', [['ch.xhtml', '<body><h2>Lists</h2><p>Where each of them is spoken of.</p><table><tr><td>Whales</td><td><a href="#page_12">12</a></td></tr><tr><td>Ships</td><td>H<sub>2</sub>O and 3<sup>rd</sup></td></tr></table><p id="page_12">Whales are spoken of here.</p></body>']]);
    assert.deepEqual(chapter.blocks.find((b) => b.kind === 'table').rows, [['Whales', '12'], ['Ships', 'H2O and 3rd']]);
  });

  await check('A note that another note calls stands behind it, once', async () => {
    const chapters = await chaptersOf('Notes', [
      ['ch.xhtml', `<body><h2>One</h2><p>The colours of the saints are fixed.${call(1)} So are their flowers.${call(3)}</p></body>`],
      ['endnotes.xhtml', `<body><section epub:type="endnotes"><ol>${note(1, `Red is love.${call(2)} Blue is truth.${call(3)}`)}${note(2, 'So the painters say.')}${note(3, 'See the lily.')}</ol></section></body>`],
    ]);
    assert.equal(chapters.length, 1);
    assert.deepEqual(saysOf(chapters[0]), [['1', 'Red is love. [2] Blue is truth. [3]'], ['3', 'See the lily.'], ['2', 'So the painters say.']]);
  });

  await check('Notes that lie together in a wrapper are a note each', async () => {
    const own = (n, text) => `<div class="footnote"><p><a id="Footnote_${n}"></a><a href="#FNanchor_${n}"><span class="label">[${n}]</span></a> ${text}</p></div>`, at = (n) => `<a id="FNanchor_${n}"></a><a href="#Footnote_${n}" class="fnanchor">[${n}]</a>`;
    const chapters = await chaptersOf('Wrapped', [['ch.xhtml', `<body><h2>One</h2><p>Of parts${at(1)} and of wholes${at(2)} and of the rest${at(3)}.</p><div class="footnotes"><p>Footnotes:</p>${own(1, 'On the parts.')}<div>${own(2, 'On the whole.')}${own(3, 'On the rest.')}</div></div></body>`]]);
    assert.deepEqual(saysOf(chapters[0]).slice(0, 3), [['1', 'On the parts.'], ['2', 'On the whole.'], ['3', 'On the rest.']]);
    assert.deepEqual(chapters[0].blocks[0].refs.map((r) => r.mark), ['1', '2', '3']);
  });

  await check('A paragraph that says it goes on belongs to the note before it', async () => {
    const own = (n, text) => `<p class="footnote"><span class="label"><a class="noteref" href="#n${n}src" id="n${n}">${n}</a></span> ${text}</p>`, at = (n) => `<a class="noteref" id="n${n}src" href="#n${n}">${n}</a>`;
    const chapters = await chaptersOf('Goes on', [['ch.xhtml', `<body><h2>One</h2><p>A dance${at(1)} and a ghost${at(2)}.</p><div class="footnotes"><div class="footnote-body">${own(1, 'Of farmers.')}<p class="footnote cont">Their own.</p>${own(2, 'It bends.')}</div></div></body>`]]);
    assert.deepEqual(chapters[0].footnotes.map((f) => [f.mark, f.paragraphs]), [['1', ['Of farmers.', 'Their own.']], ['2', ['It bends.']]]);
  });

  await check('A name on what holds one note is the name of the note, and what leads back is no call', async () => {
    const [one] = await chaptersOf('Held', [['ch.xhtml', `<body><h2>One</h2><p>Words here<a href="#note1"><sup>1</sup></a> and there<a id="fnr2" href="#fn2"><sup>2</sup></a>.</p><div class="footnotes"><div id="note1"><p class="footnote">1. First.</p></div><p class="footnote" id="fn2">[<a href="#fnr2">2</a>] Second.</p></div></body>`]]);
    assert.equal(one.blocks[0].text, 'Words here and there.');
    assert.deepEqual(saysOf(one), [['1', 'First.'], ['2', 'Second.']]);
  });

  await check('A paragraph goes on with the note it stands under, never with a list or a heading', async () => {
    const own = (n, text) => `<p class="footnote" id="fn${n}">[${n}] ${text}</p>`, at = (n) => `<a href="#fn${n}"><sup>${n}</sup></a>`;
    const [one] = await chaptersOf('Under', [['ch.xhtml', `<body><h2>One</h2><p>Of parts${at(1)} and wholes${at(2)}.</p><div class="footnotes"><div>${own(1, 'On parts.')}<p>And more of them.</p>${own(2, 'On wholes.')}</div></div></body>`]]);
    assert.deepEqual(one.footnotes.map((f) => f.paragraphs), [['On parts.', 'And more of them.'], ['On wholes.']]);
    const [two] = await chaptersOf('Listed', [['ch.xhtml', `<body><h2>One</h2><p>Of parts${at(1)} and wholes${at(2)}.</p><div class="footnotes"><ol><li id="fn1">On parts.</li><li id="fn2">On wholes.</li></ol><p class="cont">Set in the valley.</p></div></body>`]]);
    assert.deepEqual(saysOf(two).slice(0, 2), [['1', 'On parts.'], ['2', 'On wholes.']]);
  });

  await check('The note of a title stays with its chapter when a note elsewhere names it', async () => {
    const chapters = await chaptersOf('Titles', [
      ['ch.xhtml', `<body><h2>One${call(1)}</h2><p>Of the first.</p></body>`], ['two.xhtml', `<body><h2>Two</h2><p>Of the second.${call(2)}</p></body>`],
      ['endnotes.xhtml', `<body><section epub:type="endnotes"><ol>${note(1, 'Called so by others.')}${note(2, `As was said.${call(1)}`)}</ol></section></body>`],
    ]);
    assert.deepEqual(chapters.map((c) => saysOf(c).map(([mark]) => mark)), [['1'], ['2']]);
  });

  await check('The first sign of a note is not taken for its mark when it is called by another', async () => {
    const chapters = await chaptersOf('Statutes', [
      ['ch.xhtml', `<body><h2>One</h2><p>No servant gains a settlement.${call(418)} Nor does a guest.${call(419)} It was so before.${call(420)}</p></body>`],
      ['endnotes.xhtml', `<body><section epub:type="endnotes"><ol>${note(418, '§ 7 confines it to the unmarried.')}${note(419, '25. Hen. VIII, c. 4.')}${note(420, '420. As was said.')}</ol></section></body>`],
    ]);
    assert.deepEqual(saysOf(chapters[0]), [['418', '§ 7 confines it to the unmarried.'], ['419', '25. Hen. VIII, c. 4.'], ['420', 'As was said.']]);
  });
} finally {
  await fs.rm(root, { recursive: true, force: true });
}
console.log(`failed: ${failed}`);
process.exit(failed ? 1 : 0);
