#!/usr/bin/env node
/** Words that have links in them are words of the book, in a table or beside a list; a formula is what it says; a book may have thousands of files. */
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
const root = await fs.mkdtemp(path.join(os.tmpdir(), 'alx-tables-'));
async function chaptersOf(title, files) {
  const dir = path.join(root, title), { work } = await importEpubBuffer(dir, epub(title, files), `${title}.epub`), text = path.join(dir, 'books', work.id, 'text');
  return Promise.all((await fs.readdir(text)).sort().map(async (f) => JSON.parse(await fs.readFile(path.join(text, f), 'utf8'))));
}
const link = (n) => `<a href="#p${n}">page ${n}</a>`, blocksOf = (chapters) => chapters.flatMap((c) => c.blocks);
const prose = 'There are many ways to emphasize a run of text, and one may choose';

try {
  await check('A table of words with many links in them is kept', async () => {
    const said = `${prose} ${[1, 2, 3, 4, 5].map((n) => `${link(n)} or`).join(' ')} none of these.`.repeat(2);
    const chapters = await chaptersOf('Remarks', [['ch.xhtml', `<body><h2>One</h2><p>Of dots.</p><table><tr><td><p>(note 1)</p></td><td><p>${said}</p></td></tr></table></body>`]]);
    assert.match(blocksOf(chapters).at(-1).text, /^\(note 1\) \| There are many ways .* page 5 or none of these\.$/);
  });

  await check('So are a table of few rows with links, and one whose links lead elsewhere or to notes', async () => {
    const few = `<table>${['Name', 'Meaning', 'Applies to'].map((x, i) => `<tr><td>${x}</td><td>what is said of all of them on ${link(i)} and then again on ${link(i + 3)}</td></tr>`).join('')}</table>`;
    const out = `<table>${[1, 2, 3, 4, 5, 6].map((n) => `<tr><td>Type ${n}</td><td><a href="https://example.org/${n}">Format ${n}</a></td></tr>`).join('')}</table>`;
    const noted = `<table>${[1, 2, 3, 4, 5, 6].map((n) => `<tr><td>Year ${n}</td><td>${n}00<a href="#fn${n}" epub:type="noteref">${n}</a></td></tr>`).join('')}</table>`;
    const raised = noted.replace(/<a href="#fn(\d)" epub:type="noteref">\d<\/a>/g, '<sup><a href="#n$1">$1</a></sup>');
    const chapters = await chaptersOf('Tables', [['ch.xhtml', `<body><h2>One</h2><p>Three tables.</p>${few}${out}${noted}${raised}</body>`]]);
    assert.deepEqual(blocksOf(chapters).filter((b) => b.kind === 'table').map((b) => b.rows.length), [3, 6, 6, 6]);
  });

  await check('A list of the chapters, and one of the pictures, is still left out', async () => {
    const list = (name) => `<h2>${name}</h2><table>${[1, 2, 3, 4, 5, 6].map((n) => `<tr><td>${n}.</td><td>A view of the town from above</td><td><a href="#p${n}">${n}</a></td></tr>`).join('')}</table>`;
    const chapters = await chaptersOf('Lists', [['a.xhtml', `<body>${list('CONTENTS')}</body>`], ['b.xhtml', `<body>${list('LIST OF ILLUSTRATIONS')}</body>`], ['ch.xhtml', `<body><h2>One</h2><p>${prose} none.</p></body>`]]);
    assert.deepEqual(chapters.map((c) => c.title), ['One']);
  });

  await check('What a part says before the names of its chapters is kept', async () => {
    const names = [1, 2, 3, 4, 5].map((n) => `<li><p>${link(n)}</p></li>`).join('');
    const chapters = await chaptersOf('Parts', [['part.xhtml', `<body><h1>Appendix</h1><p>${prose} the one that serves as a model for all the others that come after it.</p><ul>${names}</ul></body>`], ['ch.xhtml', `<body><h2>One</h2><p>${prose} none.</p></body>`]]);
    assert.deepEqual(chapters.map((c) => [c.title, c.blocks.length]), [['Appendix', 1], ['One', 1]]);
  });

  await check('A formula that nobody described is what it says', async () => {
    const formula = (alt) => `<math alttext="${alt}"><mi>T</mi><mo>:</mo><mi>V</mi></math>`;
    const chapters = await chaptersOf('Algebra', [['ch.xhtml', `<body><h2>One</h2><p>Let ${formula('Alternative text not available')} be linear, and ${formula('T from V to V')} too.</p></body>`]]);
    assert.equal(blocksOf(chapters)[0].text, 'Let T:V be linear, and T from V to V too.');
  });

  await check('A book of more than two thousand files comes in', async () => {
    const chapters = await chaptersOf('Long', Array.from({ length: 2014 }, (_, i) => [`c${i}.xhtml`, `<body><h2>${i + 1}. Verses</h2><p>Said.</p></body>`]));
    assert.equal(chapters.length, 2014);
  });
} finally {
  await fs.rm(root, { recursive: true, force: true });
}
console.log(`failed: ${failed}`);
process.exit(failed ? 1 : 0);
