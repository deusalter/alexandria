#!/usr/bin/env node
// EPUB part leaves and combined part+chapter spine files:
// 1. Two-line part leaves ("Part One" + "The Open Sea", whether h1+h2 or p+h1) keep both lines.
// 2. A spine file holding both a part heading and Chapter 1 splits them so Chapter 1 keeps its number and is not marked partHeading.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import AdmZip from 'adm-zip';
import { importEpubBuffer } from '../server/import/epub.mjs';

let failed = 0;
async function check(name, fn) {
  try {
    await fn();
    console.log(`PASS ${name}`);
  } catch (err) {
    failed += 1;
    console.log(`FAIL ${name} — ${String(err?.message || err).replace(/\s+/g, ' ').trim()}`);
  }
}

function buildEpub({ title = 'Sea Parts', author = 'A. Mariner', files = [] }) {
  const zip = new AdmZip();
  zip.addFile('mimetype', Buffer.from('application/epub+zip', 'utf8'));
  zip.addFile('META-INF/container.xml', Buffer.from(
    `<?xml version="1.0" encoding="UTF-8"?>
<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container">
  <rootfiles><rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/></rootfiles>
</container>`, 'utf8'));
  const manifest = files.map((f, i) => `<item id="f${i}" href="${f.href}" media-type="application/xhtml+xml"/>`).join('\n    ');
  const spine = files.map((_f, i) => `<itemref idref="f${i}"/>`).join('\n    ');
  zip.addFile('OEBPS/content.opf', Buffer.from(
    `<?xml version="1.0" encoding="UTF-8"?>
<package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="uid">
  <metadata xmlns:dc="http://purl.org/dc/elements/1.1/">
    <dc:identifier id="uid">urn:uuid:parts-test</dc:identifier>
    <dc:title>${title}</dc:title>
    <dc:creator>${author}</dc:creator>
    <dc:language>en</dc:language>
  </metadata>
  <manifest>${manifest}</manifest>
  <spine>${spine}</spine>
</package>`, 'utf8'));
  for (const f of files) {
    zip.addFile(`OEBPS/${f.href}`, Buffer.from(
      `<?xml version="1.0" encoding="UTF-8"?>
<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops">
<head><title>${f.title || ''}</title></head>
<body>${f.body}</body>
</html>`, 'utf8'));
  }
  return zip.toBuffer();
}

async function readTexts(dir, workId) {
  const folder = path.join(dir, 'books', workId, 'text');
  const names = (await fs.readdir(folder)).filter((f) => f.endsWith('.json')).sort();
  return Promise.all(names.map(async (f) => JSON.parse(await fs.readFile(path.join(folder, f), 'utf8'))));
}

const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'alex-epub-parts-'));
try {
  await check('two-line part leaves keep both the part label and the part name', async () => {
    const buf = buildEpub({
      title: 'Two-Line Parts',
      files: [
        { href: 'p1.xhtml', body: '<section epub:type="part"><h1>Part One</h1><h2>The Open Sea</h2></section>' },
        { href: 'c1.xhtml', body: '<section epub:type="chapter"><h1>Chapter 1</h1><h2>Harbour</h2><p>The rope went slack at dawn as the mist lifted from the quay.</p></section>' },
        { href: 'p2.xhtml', body: '<section epub:type="part"><p>PART TWO</p><h1>The Return</h1></section>' },
        { href: 'c2.xhtml', body: '<section epub:type="chapter"><h1>Chapter 2</h1><h2>Landfall</h2><p>A faint light stood above the headland before sunrise.</p></section>' },
      ],
    });
    const res = await importEpubBuffer(dir, buf, 'two-line-parts.epub');
    const texts = await readTexts(dir, res.work.id);
    assert.equal(texts.length, 4, `expected 4 sections, got ${texts.map((t) => `${t.label}|${t.title}`).join(', ')}`);
    assert.equal(texts[0].partHeading, true, 'Part One leaf marked partHeading');
    assert.equal(texts[0].label, 'Part One', 'Part One keeps its label');
    assert.equal(texts[0].title, 'The Open Sea', 'Part One keeps its name');
    assert.equal(texts[1].partHeading, undefined, 'Chapter 1 is not a part');
    assert.equal(texts[1].label, 'Chapter 1', 'Chapter 1 keeps its label');
    assert.equal(texts[2].partHeading, true, 'Part Two leaf marked partHeading');
    assert.equal(texts[2].label, 'Part Two', 'Part Two keeps its label');
    assert.equal(texts[2].title, 'The Return', 'Part Two keeps its name');
  });

  await check('combined part and chapter spine files keep Chapter 1 number and separate the part heading', async () => {
    const buf = buildEpub({
      title: 'Combined Part Spine',
      files: [
        {
          href: 'part1.xhtml',
          body: `<section epub:type="part">
            <h1>Part One</h1>
            <h2>The Outward Voyage</h2>
            <section epub:type="chapter">
              <h2>Chapter 1</h2>
              <h3>Loomings</h3>
              <p>Call me Ishmael. Some years ago I thought I would sail about a little and see the watery part of the world.</p>
            </section>
          </section>`,
        },
        {
          href: 'part2.xhtml',
          body: `<section epub:type="part">
            <h1>Part II</h1>
            <h2>Chapter 2: The Crossing</h2>
            <p>The ship cleared the outer bar before noon with a steady west wind.</p>
          </section>`,
        },
      ],
    });
    const res = await importEpubBuffer(dir, buf, 'combined-part-spine.epub');
    const texts = await readTexts(dir, res.work.id);
    assert.equal(texts.length, 4, `expected 4 sections, got ${texts.map((t) => `${t.label}|${t.title}|part=${!!t.partHeading}`).join(', ')}`);
    assert.equal(texts[0].partHeading, true, 'first part leaf marked partHeading');
    assert.equal(texts[0].label, 'Part One');
    assert.equal(texts[0].title, 'The Outward Voyage');
    assert.equal(texts[1].partHeading, undefined, 'Chapter 1 must not inherit partHeading');
    assert.equal(texts[1].label, 'Chapter 1', 'Chapter 1 keeps its chapter number');
    assert.equal(texts[1].title, 'Loomings');
    assert.equal(texts[2].partHeading, true, 'second part leaf marked partHeading');
    assert.equal(texts[3].partHeading, undefined, 'Chapter 2 must not inherit partHeading');
    assert.equal(texts[3].label, 'Chapter 2', 'Chapter 2 keeps its chapter number');
    assert.equal(texts[3].title, 'The Crossing');
  });

  await check('mixed-case words like Part Civil and Part Mix are not parsed as Roman numeral part labels', async () => {
    const buf = buildEpub({
      title: 'Ordinary Words',
      files: [
        { href: 'c1.xhtml', body: '<section epub:type="chapter"><h1>Part Civil</h1><p>An ordinary chapter whose title starts with Part Civil.</p></section>' },
        { href: 'c2.xhtml', body: '<section epub:type="chapter"><h1>Part Mix</h1><p>An ordinary chapter whose title starts with Part Mix.</p></section>' },
      ],
    });
    const res = await importEpubBuffer(dir, buf, 'ordinary-words.epub');
    const texts = await readTexts(dir, res.work.id);
    assert.equal(texts[0].title, 'Part Civil');
    assert.equal(texts[0].label, undefined);
    assert.equal(texts[1].title, 'Part Mix');
    assert.equal(texts[1].label, undefined);
  });
} finally {
  await fs.rm(dir, { recursive: true, force: true });
}
console.log(`failed: ${failed}`);
process.exit(failed ? 1 : 0);
