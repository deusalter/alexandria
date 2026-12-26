#!/usr/bin/env node
/** A play that its file sets as a table, who speaks beside what is said, comes in as speeches one can read, mark and quote. */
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
const root = await fs.mkdtemp(path.join(os.tmpdir(), 'alx-play-'));
async function chaptersOf(title, files) {
  const dir = path.join(root, title), { work } = await importEpubBuffer(dir, epub(title, files), `${title}.epub`), text = path.join(dir, 'books', work.id, 'text');
  return Promise.all((await fs.readdir(text)).sort().map(async (f) => JSON.parse(await fs.readFile(path.join(text, f), 'utf8'))));
}
const persona = (name) => `<td epub:type="z3998:persona">${name}</td>`;
const verse = (...lines) => `<td epub:type="z3998:verse"><p>${lines.map((l) => `<span>${l}</span>`).join('<br/>')}</p></td>`;

try {
  await check('Each speech is a paragraph or lines of verse, and begins with the name', async () => {
    const [act] = await chaptersOf('Night', [
      ['act.xhtml', `<body><section epub:type="z3998:scene"><h2>Scene I</h2><p>A platform.</p><table><tbody>
        <tr><td/><td><i epub:type="z3998:stage-direction">Enter <b epub:type="z3998:persona">Bernardo</b>.</i></td></tr>
        <tr>${persona('Bernardo')}<td>Who’s there?</td></tr>
        <tr>${persona('Francisco')}${verse('For this relief much thanks: ’tis <em>bitter</em> cold,', 'And I am sick at heart.<a href="endnotes.xhtml#note-1" id="noteref-1" epub:type="noteref">1</a>')}</tr>
        <tr>${persona('Bernardo')}<td><p>Well, good night.</p><p>Bid them make haste.</p></td></tr>
        <tr>${persona('All')}<td/></tr>
      </tbody></table></section></body>`],
      ['endnotes.xhtml', '<body><section epub:type="endnotes"><ol><li id="note-1" epub:type="endnote"><p>So the second quarto. <a href="act.xhtml#noteref-1" epub:type="backlink">↩</a></p></li></ol></section></body>'],
    ]);
    assert.deepEqual(act.blocks.map((b) => [b.kind, b.text]), [
      ['p', 'A platform.'], ['p', 'Enter Bernardo.'], ['p', 'Bernardo\u2003Who’s there?'],
      ['verse', 'Francisco\u2003For this relief much thanks: ’tis bitter cold,\nAnd I am sick at heart.'],
      ['p', 'Bernardo\u2003Well, good night.'], ['p', 'Bid them make haste.'], ['p', 'All'],
    ]);
    const [, , said, lines, , , all] = act.blocks;
    assert.deepEqual([said.sc, all.sc], [[[0, 8]], [[0, 3]]]);
    assert.equal(lines.lines.map((l) => l.text).join('\n'), lines.text);
    assert.deepEqual(lines.em.map(([s, e]) => lines.text.slice(s, e)), ['bitter']);
    assert.equal(lines.refs[0].at, lines.text.length);
    assert.deepEqual(act.footnotes.map((f) => f.paragraphs), [['So the second quarto.']]);
  });

  await check('The name stands before what is said, also before a letter, and two may speak at once', async () => {
    const [act] = await chaptersOf('Letter', [['act.xhtml', `<body><h2>Scene V</h2><p>Inverness.</p><table><caption>The castle</caption>
      <tr>${persona('Lady')}<td><blockquote epub:type="z3998:letter"><p>They met me in the day of success.</p></blockquote><p>Glamis thou art.</p></td></tr>
      <tr>${persona('First')}${persona('Second')}<td>Hail!</td></tr></table></body>`]]);
    assert.deepEqual(act.blocks.map((b) => b.text), ['Inverness.', 'The castle', 'Lady', 'They met me in the day of success.', 'Glamis thou art.', 'First', 'Second\u2003Hail!']);
  });

  await check('A table that is no play stays a table', async () => {
    const [chapter] = await chaptersOf('Prices', [['ch.xhtml', `<body><h2>Prices</h2><p>What each of them paid.</p><table><tr>${persona('Smith')}<td>4</td></tr><tr><td>Corn</td><td>2</td></tr><tr><td>Wine</td><td>7</td></tr></table></body>`]]);
    assert.deepEqual(chapter.blocks.find((b) => b.kind === 'table').rows, [['Smith', '4'], ['Corn', '2'], ['Wine', '7']]);
  });
} finally {
  await fs.rm(root, { recursive: true, force: true });
}
console.log(`failed: ${failed}`);
process.exit(failed ? 1 : 0);
