// A book by several people names all of them, in the order the file does; one by one person reads as it always did.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import AdmZip from 'adm-zip';
import { importEpubBuffer } from '../server/import/epub.mjs';
import { sourceFromWork } from '../server/scholar/sources.mjs';

const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'alx-authors-'));
let n = 0, failed = 0;
const check = async (name, fn) => { try { await fn(); console.log(`PASS: ${name}`); } catch (e) { failed++; console.log(`FAIL: ${name} — ${String(e?.message || e).replace(/\s+/g, ' ')}`); } };
const book = async (people) => {
  const zip = new AdmZip(), add = (name, text) => zip.addFile(name, Buffer.from(text)), title = `Book ${++n}`;
  add('mimetype', 'application/epub+zip');
  add('META-INF/container.xml', '<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container"><rootfiles><rootfile full-path="content.opf" media-type="application/oebps-package+xml"/></rootfiles></container>');
  add('content.opf', `<package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="u"><metadata xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:opf="http://www.idpf.org/2007/opf"><dc:identifier id="u">book-${n}</dc:identifier><dc:title>${title}</dc:title>${people}<dc:language>en</dc:language></metadata><manifest><item id="c1" href="c1.xhtml" media-type="application/xhtml+xml"/></manifest><spine><itemref idref="c1"/></spine></package>`);
  add('c1.xhtml', `<html><body><h1>One</h1><p>The ${n} boats went out before it was light.</p></body></html>`);
  return (await importEpubBuffer(dir, zip.toBuffer(), `book-${n}.epub`)).work;
};
const said = (w) => [w.author, w.authorSort, w.translator || ''];

try {
  await check('two authors are both named, and are two people where the book is cited', async () => {
    const w = await book('<dc:creator id="a">Ana Ruiz</dc:creator><meta refines="#a" property="role">aut</meta><meta refines="#a" property="file-as">Ruiz, Ana</meta><dc:creator id="b">Bo Lindqvist</dc:creator><meta refines="#b" property="role">aut</meta>');
    assert.deepEqual(said(w), ['Ana Ruiz, Bo Lindqvist', 'Ruiz, Ana', '']);
    const made = await sourceFromWork(dir, w.id);
    assert.deepEqual((made.source || made).author.map((x) => [x.given, x.family]), [['Ana', 'Ruiz'], ['Bo', 'Lindqvist']]);
  });
  await check('a name of one word is a person of its own beside another', async () => {
    for (const [one, two] of [['Homer', 'Robert Fagles'], ['Ana Ruiz', 'Homer'], ['Plato', 'Xenophon'], ['曹雪芹', '高鹗']]) {
      const w = await book(`<dc:creator>${one}</dc:creator><dc:creator>${two}</dc:creator>`), { source } = await sourceFromWork(dir, w.id);
      assert.deepEqual(source.author.map((x) => x.literal || [x.given, x.family].filter(Boolean).join(' ')), [one, two], w.author);
    }
    assert.equal((await book('<dc:creator>Unknown</dc:creator><dc:creator>Ana Ruiz</dc:creator>')).author, 'Ana Ruiz');
  });
  await check('the older way of writing it, and two translators', async () => {
    assert.deepEqual(said(await book('<dc:creator opf:role="aut" opf:file-as="Marsh, Ida">Ida Marsh</dc:creator><dc:creator opf:role="aut">Marsh, Tom</dc:creator><dc:contributor opf:role="trl">Vera Holm</dc:contributor><dc:contributor opf:role="trl">Per Holm</dc:contributor>')), ['Ida Marsh, Tom Marsh', 'Marsh, Ida', 'Vera Holm, Per Holm']);
  });
  await check('several in one line are told apart; a firm with "&" is not', async () => {
    assert.deepEqual(said(await book('<dc:creator>Ruiz, Ana; Lindqvist, Bo</dc:creator>')), ['Ana Ruiz, Bo Lindqvist', 'Ruiz, Ana', '']);
    assert.deepEqual(said(await book('<dc:creator>Ruiz, Ana &amp; Lindqvist, Bo</dc:creator>')), ['Ana Ruiz, Bo Lindqvist', 'Ruiz, Ana', '']);
    assert.equal((await book('<dc:creator>Marsh &amp; Holm Press</dc:creator>')).author, 'Marsh & Holm Press');
  });
  await check('one person named twice is one; who drew or printed it did not write it', async () => {
    assert.equal((await book('<dc:creator>Ana Ruiz</dc:creator><dc:creator>Ruiz, Ana</dc:creator>')).author, 'Ana Ruiz');
    assert.equal((await book('<dc:creator opf:role="ill">Bo Lindqvist</dc:creator><dc:creator opf:role="aut">Ana Ruiz</dc:creator><dc:creator opf:role="pbl">Holm Press</dc:creator>')).author, 'Ana Ruiz');
    assert.equal((await book('<dc:creator opf:role="edt">Ida Marsh</dc:creator>')).author, 'Ida Marsh');
    assert.deepEqual(said(await book('')), ['Unknown', 'Unknown', '']);
  });
  await check('reversed three-part MARC creator names and RDA active dates are reconstructed cleanly, while English titles stay', async () => {
    const w1 = await book('<dc:creator id="a">graf Leo Morozov</dc:creator><meta refines="#a" property="role">aut</meta><meta refines="#a" property="file-as">Morozov, Leo, graf</meta>');
    assert.deepEqual(said(w1), ['Leo Morozov', 'Morozov, Leo', '']);
    const w2 = await book('<dc:creator id="a">active 1245 of Metz Gautier</dc:creator><meta refines="#a" property="role">aut</meta><meta refines="#a" property="file-as">Gautier, of Metz, active 1245</meta><dc:creator id="b">active 16th century Samuel ben Eli Delacrut</dc:creator><meta refines="#b" property="role">trl</meta><meta refines="#b" property="file-as">Delacrut, Samuel ben Eli, active 16th century</meta>');
    assert.deepEqual(said(w2), ['Gautier of Metz', 'Gautier, of Metz', 'Samuel ben Eli Delacrut']);
    const w3 = await book('<dc:creator id="a">Sir Arthur Conan Doyle</dc:creator><meta refines="#a" property="role">aut</meta><meta refines="#a" property="file-as">Doyle, Arthur Conan, Sir</meta>');
    assert.equal(w3.author, 'Sir Arthur Conan Doyle');
  });
  await check('stray UTF-8 BOM characters inside EPUB prose are stripped without shifting emphasis offsets', async () => {
    const zip = new AdmZip(), add = (name, text) => zip.addFile(name, Buffer.from(text));
    add('mimetype', 'application/epub+zip');
    add('META-INF/container.xml', '<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container"><rootfiles><rootfile full-path="content.opf" media-type="application/oebps-package+xml"/></rootfiles></container>');
    add('content.opf', '<package xmlns="http://www.idpf.org/opf" version="3.0" unique-identifier="u"><metadata xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:identifier id="u">bom-1</dc:identifier><dc:title>Ellipsis Test</dc:title><dc:creator>Nora Bell</dc:creator><dc:language>en</dc:language></metadata><manifest><item id="c1" href="c1.xhtml" media-type="application/xhtml+xml"/></manifest><spine><itemref idref="c1"/></spine></package>');
    add('c1.xhtml', '<html><body><h1>One</h1><p>He was not exactly\uFEFF\u200A\uFEFF… but <em>strangely</em> quiet.</p></body></html>');
    const { work } = await importEpubBuffer(dir, zip.toBuffer(), 'bom-1.epub');
    const ch = JSON.parse(await fs.readFile(path.join(dir, 'books', work.id, 'text', '001.json'), 'utf8'));
    const para = ch.blocks.find((b) => b.kind === 'p');
    assert.ok(!para.text.includes('\uFEFF'), 'no stray FEFF BOM in prose');
    assert.equal(para.text.slice(para.em[0][0], para.em[0][1]), 'strangely');
  });
} finally { await fs.rm(dir, { recursive: true, force: true }); }
console.log(`failed: ${failed}`);
if (failed) process.exit(1);
