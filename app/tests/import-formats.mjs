#!/usr/bin/env node
// Comprehensive test suite for Step 3 document & folder importers:
// Word (.docx), Markdown (.md), HTML (.html/.htm), Plain Text (.txt), and Folder batch import.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import AdmZip from 'adm-zip';
import { importDocxBuffer, importDocxFile } from '../server/import/docx.mjs';
import { importMarkdownBuffer, importMarkdownFile } from '../server/import/markdown.mjs';
import { importHtmlBuffer, importHtmlFile } from '../server/import/html.mjs';
import { importTextBuffer, importTextFile } from '../server/import/text.mjs';
import { importFolder } from '../server/import/folder.mjs';
import { loadArchive, closeArchiveIndex } from '../server/archive.mjs';
import { decodeTextBuffer } from '../server/import/common.mjs';

let failed = 0;

async function check(name, fn) {
  try {
    await fn();
    console.log(`PASS: ${name}`);
  } catch (err) {
    failed += 1;
    const msg = err && err.message ? err.message.replace(/\s+/g, ' ').trim() : String(err);
    console.log(`FAIL: ${name} — ${msg}`);
  }
}

// Build a valid solid-colour PNG buffer in pure JS (zero dependencies).
function makeSolidPng(width, height, r, g, b) {
  const crcTable = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
    crcTable[n] = c >>> 0;
  }
  const crc32 = (buf) => {
    let c = 0xffffffff;
    for (let i = 0; i < buf.length; i++) c = crcTable[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
    return (c ^ 0xffffffff) >>> 0;
  };
  const chunk = (type, data) => {
    const typeBuf = Buffer.from(type, 'ascii');
    const lenBuf = Buffer.alloc(4);
    lenBuf.writeUInt32BE(data.length, 0);
    const body = Buffer.concat([typeBuf, data]);
    const crcBuf = Buffer.alloc(4);
    crcBuf.writeUInt32BE(crc32(body), 0);
    return Buffer.concat([lenBuf, body, crcBuf]);
  };

  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8;
  ihdr[9] = 2;
  const rowLen = 1 + width * 3;
  const raw = Buffer.alloc(rowLen * height);
  for (let y = 0; y < height; y++) {
    const off = y * rowLen;
    raw[off] = 0;
    for (let x = 0; x < width; x++) {
      raw[off + 1 + x * 3] = r;
      raw[off + 1 + x * 3 + 1] = g;
      raw[off + 1 + x * 3 + 2] = b;
    }
  }
  const idat = zlib.deflateSync(raw);
  const sig = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  return Buffer.concat([sig, chunk('IHDR', ihdr), chunk('IDAT', idat), chunk('IEND', Buffer.alloc(0))]);
}

function buildRichDocx({ title = 'Field Notes from Orkney', author = 'Clara Mercer' } = {}) {
  const zip = new AdmZip();
  const imgPng = makeSolidPng(240, 160, 48, 92, 118);

  zip.addFile('[Content_Types].xml', Buffer.from(`<?xml version="1.0" encoding="UTF-8"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="xml" ContentType="application/xml"/>
  <Default Extension="png" ContentType="image/png"/>
</Types>`, 'utf8'));

  zip.addFile('docProps/core.xml', Buffer.from(`<?xml version="1.0" encoding="UTF-8"?>
<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties"
  xmlns:dc="http://purl.org/dc/elements/1.1/">
  <dc:title>${title}</dc:title>
  <dc:creator>${author}</dc:creator>
  <dc:subject>Islands; Natural History</dc:subject>
  <dc:description>Coastal survey notes from the northern archipelago.</dc:description>
  <dc:language>en</dc:language>
</cp:coreProperties>`, 'utf8'));

  zip.addFile('word/styles.xml', Buffer.from(`<?xml version="1.0" encoding="UTF-8"?>
<w:styles xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
  <w:style w:type="paragraph" w:styleId="Title"><w:name w:val="Title"/></w:style>
  <w:style w:type="paragraph" w:styleId="Subtitle"><w:name w:val="Subtitle"/></w:style>
  <w:style w:type="paragraph" w:styleId="Heading1"><w:name w:val="heading 1"/><w:pPr><w:outlineLvl w:val="0"/></w:pPr></w:style>
  <w:style w:type="paragraph" w:styleId="Heading2"><w:name w:val="heading 2"/><w:pPr><w:outlineLvl w:val="1"/></w:pPr></w:style>
  <w:style w:type="paragraph" w:styleId="Heading3"><w:name w:val="heading 3"/><w:pPr><w:outlineLvl w:val="2"/></w:pPr></w:style>
  <w:style w:type="paragraph" w:styleId="Quote"><w:name w:val="Quote"/></w:style>
</w:styles>`, 'utf8'));

  zip.addFile('word/_rels/document.xml.rels', Buffer.from(`<?xml version="1.0" encoding="UTF-8"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rIdImg1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="media/harbour.png"/>
</Relationships>`, 'utf8'));

  zip.addFile('word/media/harbour.png', imgPng);

  zip.addFile('word/footnotes.xml', Buffer.from(`<?xml version="1.0" encoding="UTF-8"?>
<w:footnotes xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
  <w:footnote w:type="separator" w:id="-1"><w:p><w:r><w:separator/></w:r></w:p></w:footnote>
  <w:footnote w:type="continuationSeparator" w:id="0"><w:p><w:r><w:continuationSeparator/></w:r></w:p></w:footnote>
  <w:footnote w:id="1">
    <w:p>
      <w:r><w:footnoteRef/></w:r>
      <w:r><w:t xml:space="preserve">Measured at </w:t></w:r>
      <w:r><w:rPr><w:i/></w:rPr><w:t>spring tide</w:t></w:r>
      <w:r><w:t xml:space="preserve"> in late August.</w:t></w:r>
    </w:p>
    <w:p>
      <w:r><w:t>Confirmed against the 1881 soundings book.</w:t></w:r>
    </w:p>
  </w:footnote>
</w:footnotes>`, 'utf8'));

  zip.addFile('word/endnotes.xml', Buffer.from(`<?xml version="1.0" encoding="UTF-8"?>
<w:endnotes xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
  <w:endnote w:type="separator" w:id="-1"><w:p><w:r><w:separator/></w:r></w:p></w:endnote>
  <w:endnote w:id="1">
    <w:p><w:r><w:endnoteRef/></w:r><w:r><w:t>Archive ledger 4B, Stromness.</w:t></w:r></w:p>
  </w:endnote>
</w:endnotes>`, 'utf8'));

  zip.addFile('word/document.xml', Buffer.from(`<?xml version="1.0" encoding="UTF-8"?>
<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"
  xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"
  xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"
  xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing">
  <w:body>
    <w:p><w:pPr><w:pStyle w:val="Title"/></w:pPr><w:r><w:t>${title}</w:t></w:r></w:p>
    <w:p><w:pPr><w:pStyle w:val="Subtitle"/></w:pPr><w:r><w:t>Summer Survey 1892</w:t></w:r></w:p>
    <w:p><w:pPr><w:pStyle w:val="Heading1"/></w:pPr><w:r><w:t>Part I: The Sound</w:t></w:r></w:p>
    <w:p><w:pPr><w:pStyle w:val="Heading2"/></w:pPr><w:r><w:t>Chapter 1. Tides and Stone</w:t></w:r></w:p>
    <w:p>
      <w:r><w:t xml:space="preserve">We anchored at dawn\u00ADlight beside </w:t></w:r>
      <w:r><w:rPr><w:smallCaps/></w:rPr><w:t>Stromness</w:t></w:r>
      <w:r><w:t xml:space="preserve"> in </w:t></w:r>
      <w:r><w:rPr><w:i/></w:rPr><w:t>calm</w:t></w:r>
      <w:r><w:t xml:space="preserve"> and </w:t></w:r>
      <w:r><w:rPr><w:b/></w:rPr><w:t>deep</w:t></w:r>
      <w:r><w:t> water.</w:t></w:r>
      <w:r><w:footnoteReference w:id="1"/></w:r>
    </w:p>
    <w:p><w:pPr><w:pStyle w:val="Heading3"/></w:pPr><w:r><w:t>Harbour Depths</w:t></w:r></w:p>
    <w:tbl>
      <w:tr>
        <w:trPr><w:tblHeader/></w:trPr>
        <w:tc><w:p><w:r><w:t>Point</w:t></w:r></w:p></w:tc>
        <w:tc><w:p><w:r><w:t>Fathoms</w:t></w:r></w:p></w:tc>
      </w:tr>
      <w:tr>
        <w:tc><w:p><w:r><w:t>Pier Head</w:t></w:r></w:p></w:tc>
        <w:tc><w:p><w:r><w:t>7</w:t></w:r></w:p></w:tc>
      </w:tr>
      <w:tr>
        <w:tc><w:p><w:r><w:t>Outer Holm</w:t></w:r></w:p></w:tc>
        <w:tc><w:r><w:t>12</w:t></w:r><w:p><w:r><w:t>12</w:t></w:r></w:p></w:tc>
      </w:tr>
    </w:tbl>
    <w:p>
      <w:r>
        <w:drawing>
          <wp:inline>
            <wp:docPr id="1" name="Harbour" descr="Sketch of Stromness harbour"/>
            <a:graphic><a:graphicData><a:blip r:embed="rIdImg1"/></a:graphicData></a:graphic>
          </wp:inline>
        </w:drawing>
      </w:r>
    </w:p>
    <w:p><w:pPr><w:pBdr><w:bottom w:val="single" w:sz="6"/></w:pBdr></w:pPr></w:p>
    <w:p><w:pPr><w:pStyle w:val="Quote"/></w:pPr><w:r><w:t>No boatman trusts a smooth ebb.</w:t></w:r></w:p>
    <w:p><w:pPr><w:numPr><w:ilvl w:val="0"/><w:numId w:val="1"/></w:numPr></w:pPr><w:r><w:t>Check barometer at six.</w:t></w:r></w:p>
    <w:p><w:pPr><w:pStyle w:val="Heading2"/></w:pPr><w:r><w:t>Arabic Marginalia</w:t></w:r></w:p>
    <w:p><w:pPr><w:bidi/></w:pPr><w:r><w:rPr><w:rtl/></w:rPr><w:t>سجل البحارة من الميناء الشمالي</w:t></w:r><w:r><w:endnoteReference w:id="1"/></w:r></w:p>
    <w:p><w:pPr><w:pStyle w:val="Heading1"/></w:pPr><w:r><w:t>Part II: The Moor</w:t></w:r></w:p>
    <w:p><w:r><w:t>Heather covered every ridge above the bay.</w:t></w:r></w:p>
  </w:body>
</w:document>`, 'utf8'));

  return zip.toBuffer();
}

function buildMinimalEpub(title = 'Pocket Almanac', author = 'H. Wells') {
  const zip = new AdmZip();
  zip.addFile('mimetype', Buffer.from('application/epub+zip', 'utf8'));
  zip.addFile('META-INF/container.xml', Buffer.from(`<?xml version="1.0" encoding="UTF-8"?>
<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container">
  <rootfiles><rootfile full-path="content.opf" media-type="application/oebps-package+xml"/></rootfiles>
</container>`, 'utf8'));
  zip.addFile('content.opf', Buffer.from(`<?xml version="1.0" encoding="UTF-8"?>
<package xmlns="http://www.idpf.org/2007/opf" version="2.0" unique-identifier="uid">
  <metadata xmlns:dc="http://purl.org/dc/elements/1.1/">
    <dc:identifier id="uid">urn:uuid:pocket-almanac</dc:identifier>
    <dc:title>${title}</dc:title>
    <dc:creator>${author}</dc:creator>
    <dc:language>en</dc:language>
  </metadata>
  <manifest><item id="c1" href="ch1.xhtml" media-type="application/xhtml+xml"/></manifest>
  <spine><itemref idref="c1"/></spine>
</package>`, 'utf8'));
  zip.addFile('ch1.xhtml', Buffer.from(`<?xml version="1.0" encoding="UTF-8"?>
<html xmlns="http://www.w3.org/1999/xhtml"><body><h1>Chapter 1. Spring</h1><p>Early frosts linger on the downs.</p></body></html>`, 'utf8'));
  return zip.toBuffer();
}

async function run() {
  const tmpArchive = await fs.mkdtemp(path.join(os.tmpdir(), 'alex-formats-archive-'));
  const tmpWorkspace = await fs.mkdtemp(path.join(os.tmpdir(), 'alex-formats-src-'));

  try {
    // 1. Word (.docx)
    await check('Word .docx extracts metadata, nested TOC, inline styles, table, image with dimensions, multi-paragraph footnote & endnote, scene break, and RTL', async () => {
      const docxBuf = buildRichDocx();
      const res = await importDocxBuffer(tmpArchive, docxBuf, 'orkney.docx');
      const { work } = res;
      assert.equal(work.title, 'Field Notes from Orkney');
      assert.equal(work.subtitle, 'Summer Survey 1892');
      assert.equal(work.author, 'Clara Mercer');
      assert.equal(work.authorSort, 'Mercer, Clara');
      assert.equal(work.sourceFormat, 'docx');
      assert.deepEqual(work.subjects, ['Islands', 'Natural History']);
      assert.equal(work.note, 'Coastal survey notes from the northern archipelago.');

      // Nested TOC: Part I has 2 H2 children, Part II is top-level; every TOC node has chars > 0
      assert.equal(work.toc.length, 2, `Expected 2 top-level TOC nodes, got ${work.toc.length}`);
      assert.equal(work.toc[0].label, 'Part I: The Sound');
      assert.equal(work.toc[0].children?.length, 2, 'Expected 2 child chapters under Part I');
      assert.ok(work.toc[0].chars > 0 && work.toc[0].children[0].chars > 0 && work.toc[1].chars > 0, 'Every TOC entry must have chars > 0');

      const textDir = path.join(tmpArchive, 'books', work.id, 'text');
      const files = (await fs.readdir(textDir)).filter((f) => f.endsWith('.json')).sort();
      assert.equal(files.length, 3, `Expected 3 chapters (Ch1, Arabic Marginalia, Part II), got ${files.length}`);

      const ch1 = JSON.parse(await fs.readFile(path.join(textDir, files[0]), 'utf8'));
      const ch2 = JSON.parse(await fs.readFile(path.join(textDir, files[1]), 'utf8'));
      const ch3 = JSON.parse(await fs.readFile(path.join(textDir, files[2]), 'utf8'));

      // Explicit label ONLY when printed!
      assert.equal(ch1.label, 'Chapter 1');
      assert.equal(ch1.title, 'Tides and Stone');
      assert.ok(ch1.chars > 0, 'Chapter 1 missing chars');
      assert.equal(ch2.title, 'Arabic Marginalia');
      assert.ok(!ch2.label, `Unnumbered heading must not have fabricated label, got ${ch2.label}`);
      assert.equal(ch3.label, 'Part 2');
      assert.equal(ch3.title, 'The Moor');

      // Paragraph 1: soft-hyphen stripped, smallCaps, italic, bold, exact footnote ref offset
      const p1 = ch1.blocks[0];
      assert.equal(p1.text, 'We anchored at dawnlight beside Stromness in calm and deep water.');
      assert.ok(!p1.text.includes('\u00AD'), 'Soft hyphen leaked into docx text');
      assert.equal(p1.text.slice(p1.sc[0][0], p1.sc[0][1]), 'Stromness');
      assert.equal(p1.text.slice(p1.em[0][0], p1.em[0][1]), 'calm');
      assert.equal(p1.text.slice(p1.strong[0][0], p1.strong[0][1]), 'deep');
      assert.equal(p1.refs.length, 1);
      assert.equal(p1.refs[0].at, p1.text.length);
      assert.equal(p1.refs[0].id, `${ch1.id}:fn1`);

      // Multi-paragraph footnote with inline italic range
      assert.equal(ch1.footnotes.length, 1);
      assert.equal(ch1.footnotes[0].paragraphs.length, 2);
      assert.equal(ch1.footnotes[0].paragraphs[0], 'Measured at spring tide in late August.');
      const [fs0, fe0] = ch1.footnotes[0].em[0][0];
      assert.equal(ch1.footnotes[0].paragraphs[0].slice(fs0, fe0), 'spring tide');

      // H3 block has level=3
      const h3 = ch1.blocks.find((b) => b.kind === 'h');
      assert.ok(h3 && h3.level === 3 && h3.text === 'Harbour Depths');

      // Table block
      const tbl = ch1.blocks.find((b) => b.kind === 'table');
      assert.ok(tbl, 'Table missing in docx');
      assert.deepEqual(tbl.headers, [['Point', 'Fathoms']]);
      assert.deepEqual(tbl.rows, [['Pier Head', '7'], ['Outer Holm', '12']]);
      assert.ok(tbl.text.includes('Pier Head | 7'));

      // Image block with pixel dimensions saved under assets/
      const img = ch1.blocks.find((b) => b.kind === 'image');
      assert.ok(img, 'Embedded image missing in docx');
      assert.equal(img.width, 240);
      assert.equal(img.height, 160);
      assert.equal(img.alt, 'Sketch of Stromness harbour');
      const imgStat = await fs.stat(path.join(tmpArchive, 'books', work.id, img.src));
      assert.ok(imgStat.size > 0);

      // Scene break & blockquote & list item
      assert.ok(ch1.blocks.some((b) => b.kind === 'break'), 'Bottom-border horizontal rule missing');
      assert.ok(ch1.blocks.some((b) => b.kind === 'quote' && b.text.includes('smooth ebb')), 'Blockquote missing');
      assert.ok(ch1.blocks.some((b) => b.kind === 'p' && b.text.includes('Check barometer')), 'List item missing');

      // Chapter 2: RTL Arabic paragraph + endnote
      assert.equal(ch2.dir, 'rtl');
      assert.equal(ch2.blocks[0].dir, 'rtl');
      assert.ok(ch2.blocks[0].text.includes('سجل البحارة'));
      assert.equal(ch2.footnotes.length, 1);
      assert.ok(ch2.footnotes[0].paragraphs[0].includes('Stromness'));

      // Malformed / non-ZIP / missing document.xml rejected with plain 400 under 90 chars
      await assert.rejects(
        () => importDocxBuffer(tmpArchive, Buffer.from('not a zip'), 'bad.docx'),
        (e) => e.statusCode === 400 && e.message.length < 90
      );
      const missingDocXml = new AdmZip();
      missingDocXml.addFile('hello.txt', Buffer.from('hi'));
      await assert.rejects(
        () => importDocxBuffer(tmpArchive, missingDocXml.toBuffer(), 'nodoc.docx'),
        (e) => e.statusCode === 400 && e.message.length < 90
      );
    });

    // 2. Markdown (.md)
    await check('Markdown .md extracts frontmatter, nested TOC, inline styles, GFM table, blockquote, scene break, multi-paragraph footnotes, safe local image, and blocks path traversal', async () => {
      const mdDir = path.join(tmpWorkspace, 'md-docs');
      const mdImgDir = path.join(mdDir, 'images');
      await fs.mkdir(mdImgDir, { recursive: true });
      await fs.writeFile(path.join(mdImgDir, 'diagram.png'), makeSolidPng(180, 120, 30, 120, 60));
      // Secret image OUTSIDE mdDir that traversal must NOT read!
      await fs.writeFile(path.join(tmpWorkspace, 'secret.png'), makeSolidPng(99, 77, 200, 10, 10));

      const mdContent = `---
title: Notes on Coastal Fog
subtitle: Essays and Charts
author: Nora Lind
translator: Owen Price
year: 1924
language: en
tags: [weather, sea]
collections:
  - Fieldwork
subjects: [Meteorology, Maritime]
---

# Notes on Coastal Fog

## Chapter 1. The Bank Approaches

We watched *pale* **mist** roll over the [outer headland](https://example.org/headland) at dawn\u00ADlight.[^fog1]

### Visibility Readings

| Station | Miles |
| --- | --- |
| Point East | 0.5 |
| Beacon | 1.2 |

> Every foghorn carries two stories: warning and distance.

* * *

![Coastal fog diagram](images/diagram.png "Fig. 1. Drift pattern.")

![Blocked secret](../secret.png "Should never be copied")

\`\`\`
Grey water at the sill,
  white chalk beneath the hill.
\`\`\`

## Drift Notes

Calm returned after midnight with steady barometric pressure and \`snake_case_var\` plus plain_snake_name intact.

Setext Appendix
---------------

A final note under a Setext heading.

[^fog1]: First recorded in the *station* logbook at 05:00.

    Second paragraph of the footnote with **measured** wind speed.
`;
      const mdPath = path.join(mdDir, 'coastal-fog.md');
      await fs.writeFile(mdPath, mdContent, 'utf8');

      await assert.rejects(() => importMarkdownFile(tmpArchive, mdPath));
      const res = await importMarkdownFile(tmpArchive, mdPath, { allowOutsideArchive: true });
      const { work } = res;
      assert.equal(work.title, 'Notes on Coastal Fog');
      assert.equal(work.subtitle, 'Essays and Charts');
      assert.equal(work.author, 'Nora Lind');
      assert.equal(work.translator, 'Owen Price');
      assert.equal(work.year, 1924);
      assert.equal(work.sourceFormat, 'md');
      assert.deepEqual(work.tags, ['weather', 'sea']);
      assert.deepEqual(work.collections, ['Fieldwork']);
      assert.deepEqual(work.subjects, ['Meteorology', 'Maritime']);

      // Nested TOC with chars (H2 chapters, with H3 subsection nested under Ch1)
      assert.equal(work.toc.length, 3);
      assert.equal(work.toc[0].children?.length, 1);
      assert.equal(work.toc[0].children[0].label, 'Visibility Readings');
      assert.ok(work.toc[0].chars > 0 && work.toc[0].children[0].chars > 0 && work.toc[1].chars > 0 && work.toc[2].chars > 0);

      const textDir = path.join(tmpArchive, 'books', work.id, 'text');
      const files = (await fs.readdir(textDir)).filter((f) => f.endsWith('.json')).sort();
      assert.equal(files.length, 3);

      const ch1 = JSON.parse(await fs.readFile(path.join(textDir, files[0]), 'utf8'));
      const ch2 = JSON.parse(await fs.readFile(path.join(textDir, files[1]), 'utf8'));
      const ch3 = JSON.parse(await fs.readFile(path.join(textDir, files[2]), 'utf8'));

      assert.equal(ch1.label, 'Chapter 1');
      assert.equal(ch1.title, 'The Bank Approaches');
      assert.ok(!ch2.label, 'Unnumbered Markdown chapter must not have fabricated label');
      assert.equal(ch2.title, 'Drift Notes');
      assert.ok(!ch2.blocks[0].em, 'snake_case underscores must not trigger italics');
      assert.ok(ch2.blocks[0].text.includes('plain_snake_name'));
      assert.equal(ch3.title, 'Setext Appendix');
      assert.ok(!ch3.label);

      // Paragraph 1: em, strong, link text kept without URL, soft hyphen stripped, [^fog1] stripped with exact offset
      const p1 = ch1.blocks[0];
      assert.equal(p1.text, 'We watched pale mist roll over the outer headland at dawnlight.');
      assert.ok(!p1.text.includes('[^fog1]'), 'Footnote marker leaked into text');
      assert.ok(!p1.text.includes('https://'), 'Link URL leaked into text');
      assert.equal(p1.text.slice(p1.em[0][0], p1.em[0][1]), 'pale');
      assert.equal(p1.text.slice(p1.strong[0][0], p1.strong[0][1]), 'mist');
      assert.equal(p1.refs.length, 1);
      assert.equal(p1.refs[0].at, p1.text.length);

      // Multi-paragraph footnote with em & strong
      assert.equal(ch1.footnotes.length, 1);
      assert.equal(ch1.footnotes[0].paragraphs.length, 2);
      assert.equal(ch1.footnotes[0].paragraphs[0], 'First recorded in the station logbook at 05:00.');
      assert.equal(ch1.footnotes[0].paragraphs[1], 'Second paragraph of the footnote with measured wind speed.');
      const [fEmS, fEmE] = ch1.footnotes[0].em[0][0];
      assert.equal(ch1.footnotes[0].paragraphs[0].slice(fEmS, fEmE), 'station');
      const [fStS, fStE] = ch1.footnotes[0].strong[1][0];
      assert.equal(ch1.footnotes[0].paragraphs[1].slice(fStS, fStE), 'measured');

      // H3 heading, table, blockquote, scene break, fenced verse
      assert.ok(ch1.blocks.some((b) => b.kind === 'h' && b.level === 3 && b.text === 'Visibility Readings'));
      const tbl = ch1.blocks.find((b) => b.kind === 'table');
      assert.ok(tbl);
      assert.deepEqual(tbl.headers, [['Station', 'Miles']]);
      assert.deepEqual(tbl.rows, [['Point East', '0.5'], ['Beacon', '1.2']]);
      assert.ok(ch1.blocks.some((b) => b.kind === 'quote' && b.text.includes('foghorn')));
      assert.ok(ch1.blocks.some((b) => b.kind === 'break'));
      assert.ok(ch1.blocks.some((b) => b.kind === 'verse' && b.lines.length === 2 && b.lines[1].indent === 1));

      // Local image copied with pixel dimensions; ../secret.png MUST BE BLOCKED!
      const imgs = ch1.blocks.filter((b) => b.kind === 'image');
      assert.equal(imgs.length, 1, `Expected exactly 1 safe local image (traversal blocked), got ${imgs.length}`);
      assert.equal(imgs[0].width, 180);
      assert.equal(imgs[0].height, 120);
      assert.equal(imgs[0].caption, 'Fig. 1. Drift pattern.');
      const assetsDir = path.join(tmpArchive, 'books', work.id, 'assets');
      const assetFiles = await fs.readdir(assetsDir);
      assert.equal(assetFiles.length, 1, 'Path-traversal secret.png must not be copied into assets/');
    });

    // 3. HTML (.html)
    await check('HTML .html strips scripts/styles, splits chapters, parses tables, copies safe local images, resolves footnotes, and preserves RTL', async () => {
      const htmlDir = path.join(tmpWorkspace, 'html-docs');
      await fs.mkdir(htmlDir, { recursive: true });
      await fs.writeFile(path.join(htmlDir, 'map.png'), makeSolidPng(210, 140, 80, 50, 120));

      const htmlContent = `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <title>Harbour Monograph</title>
  <meta name="author" content="S. Haldane">
  <meta name="keywords" content="harbours, tides">
  <meta name="description" content="A study of stone piers.">
  <style>.sc { font-variant: small-caps; } body { color: red; }</style>
  <script>window.__xss = 1;</script>
</head>
<body>
  <h1>Harbour Monograph</h1>
  <h2>Chapter 1. The Breakwater</h2>
  <p>The <span class="sc">North</span> wall stood firm\u00ADly against winter seas.<a epub:type="noteref" href="#fn1"><sup>1</sup></a> And unresolved<a href="#missing"><sup>[9]</sup></a> stays intact.</p>
  <table>
    <thead><tr><th>Pier</th><th>Year</th></tr></thead>
    <tbody><tr><td>West</td><td>1842</td></tr></tbody>
  </table>
  <figure>
    <img src="map.png" alt="Harbour map"/>
    <figcaption>Plan of the West Pier.</figcaption>
  </figure>
  <img src="../secret.png" alt="Should be blocked"/>
  <hr/>
  <section dir="rtl" lang="ar">
    <h2>ملاحظات عربية</h2>
    <p>بُني الرصيف الحجري في القرن التاسع عشر.</p>
  </section>
  <aside id="fn1" epub:type="footnote"><p>Built from local granite blocks.</p></aside>
</body>
</html>`;
      const htmlPath = path.join(htmlDir, 'harbour.html');
      await fs.writeFile(htmlPath, htmlContent, 'utf8');

      await assert.rejects(() => importHtmlFile(tmpArchive, htmlPath));
      const res = await importHtmlFile(tmpArchive, htmlPath, { allowOutsideArchive: true });
      const { work } = res;
      assert.equal(work.title, 'Harbour Monograph');
      assert.equal(work.author, 'S. Haldane');
      assert.equal(work.sourceFormat, 'html');
      assert.equal(work.note, 'A study of stone piers.');
      assert.deepEqual(work.tags, ['harbours', 'tides']);

      const textDir = path.join(tmpArchive, 'books', work.id, 'text');
      const files = (await fs.readdir(textDir)).filter((f) => f.endsWith('.json')).sort();
      assert.equal(files.length, 2);

      const ch1 = JSON.parse(await fs.readFile(path.join(textDir, files[0]), 'utf8'));
      const ch2 = JSON.parse(await fs.readFile(path.join(textDir, files[1]), 'utf8'));

      // Scripts & styles completely stripped
      const rawJson = JSON.stringify([ch1, ch2]);
      assert.ok(!rawJson.includes('__xss'), 'Script leaked into HTML output');
      assert.ok(!rawJson.includes('color: red'), 'Style leaked into HTML output');

      // Footnote marker "1" stripped cleanly, unresolved "[9]" kept intact!
      assert.equal(ch1.label, 'Chapter 1');
      assert.equal(ch1.blocks[0].text, 'The North wall stood firmly against winter seas. And unresolved[9] stays intact.');
      assert.equal(ch1.blocks[0].text.slice(ch1.blocks[0].sc[0][0], ch1.blocks[0].sc[0][1]), 'North');
      assert.equal(ch1.blocks[0].refs.length, 1);
      assert.equal(ch1.blocks[0].refs[0].at, 'The North wall stood firmly against winter seas.'.length);
      assert.equal(ch1.footnotes.length, 1);
      assert.equal(ch1.footnotes[0].paragraphs[0], 'Built from local granite blocks.');

      // Table & safe local image only (traversal blocked)
      assert.ok(ch1.blocks.some((b) => b.kind === 'table' && b.rows[0][0] === 'West'));
      const imgs = ch1.blocks.filter((b) => b.kind === 'image');
      assert.equal(imgs.length, 1);
      assert.equal(imgs[0].width, 210);
      assert.equal(imgs[0].height, 140);
      assert.equal(imgs[0].caption, 'Plan of the West Pier.');

      // RTL section preserved
      assert.equal(ch2.dir, 'rtl');
      assert.ok(ch2.blocks[0].text.includes('الرصيف الحجري'));
    });

    await check('HTML .html strips site suffixes from title, extracts byline author from opening heading, and drops bare PG separator banners', async () => {
      const pgHtml = `<!DOCTYPE html>
<html lang="en">
<head><meta charset="utf-8"><title>On Coastal Rights | Project Gutenberg</title></head>
<body>
<div id="pg-header"><p>*** START OF THE PROJECT GUTENBERG EBOOK 99999 ***</p></div>
<h1><span>On Coastal Rights.</span> <span>By</span> <span>Clara Vance.</span></h1>
<h2>Chapter 1. First Principles</h2>
<p>Every harbour keeps its channel open to passing vessels in winter storms.</p>
<h2>Chapter 2. Of Beacons</h2>
<p>A lantern on the outer breakwater guides ships past the shoals at dusk.</p>
<div id="pg-footer"><p>*** END OF THE PROJECT GUTENBERG EBOOK 99999 ***</p></div>
</body>
</html>`;
      const { work } = await importHtmlBuffer(tmpArchive, Buffer.from(pgHtml, 'utf8'), 'coastal-rights.html');
      assert.equal(work.title, 'On Coastal Rights');
      assert.equal(work.author, 'Clara Vance');
      assert.ok(!work.toc.some((t) => t.label === 'Edition & Licence'), 'separator-only PG banners should not create Edition & Licence chapter');

      const pgTitleHtml = `<!DOCTYPE html><html><head><title>The Project Gutenberg eBook of The Salt Marsh, by Owen Reid</title></head><body><h1>The Salt Marsh</h1><p>Reeds bent in the easterly breeze.</p></body></html>`;
      const { work: w2 } = await importHtmlBuffer(tmpArchive, Buffer.from(pgTitleHtml, 'utf8'), 'salt-marsh.html');
      assert.equal(w2.title, 'The Salt Marsh');
      assert.equal(w2.author, 'Owen Reid');
    });

    // 4. Plain Text (.txt)
    await check('Plain text .txt moves PG header/footer to backmatter, unwraps hard-wrapped prose, preserves verse/quotes/breaks, splits chapters, and decodes Windows-1252 & UTF-16', async () => {
      const pgTxt = `The Project Gutenberg eBook of The Northern Lighthouse

Title: The Northern Lighthouse
Author: Arthur Bell
Language: English

*** START OF THE PROJECT GUTENBERG EBOOK THE NORTHERN LIGHTHOUSE ***

PART ONE

CHAPTER I
The Watch

It is a truth well known among keepers of the northern lights that a
heavy winter gale tests every pane of glass in the lantern room before
morning arrives along the coast.

    No keeper ever forgets the first night when the oil lamps hum in
    unison with the surf beating against the lower granite courses.

* * *

Grey water at the sill,
White chalk beneath the hill,
Cold wind from off the bay,
Steals all the light away.

CHAPTER II
Storm Lanterns

At dawn\u00ADlight the barometric glass fell sharply while rain swept across
the stone causeway.

The Epilogue Note
=================

All logbooks were later deposited in the harbour archive.

*** END OF THE PROJECT GUTENBERG EBOOK THE NORTHERN LIGHTHOUSE ***

End of the Project Gutenberg License. This ebook is for the use of anyone anywhere.
`;
      const res = await importTextBuffer(tmpArchive, Buffer.from(pgTxt, 'utf8'), 'lighthouse.txt');
      const { work } = res;
      assert.equal(work.title, 'The Northern Lighthouse');
      assert.equal(work.author, 'Arthur Bell');
      assert.equal(work.sourceFormat, 'txt');
      assert.equal(work.rights, 'public domain');

      // Nested TOC: Part 1 contains Chapter 1, Chapter 2, The Epilogue Note; plus Edition & Licence backmatter
      assert.ok(work.toc.length >= 2);
      assert.equal(work.toc[0].label, 'PART ONE');
      assert.equal(work.toc[0].children?.length, 3);
      assert.ok(work.toc[0].chars > 0 && work.toc[0].children[0].chars > 0);

      const textDir = path.join(tmpArchive, 'books', work.id, 'text');
      const files = (await fs.readdir(textDir)).filter((f) => f.endsWith('.json')).sort();
      assert.equal(files.length, 4, `Expected 3 body + 1 PG backmatter chapter, got ${files.length}`);

      const ch1 = JSON.parse(await fs.readFile(path.join(textDir, files[0]), 'utf8'));
      const ch2 = JSON.parse(await fs.readFile(path.join(textDir, files[1]), 'utf8'));
      const ch3 = JSON.parse(await fs.readFile(path.join(textDir, files[2]), 'utf8'));
      const back = JSON.parse(await fs.readFile(path.join(textDir, files[3]), 'utf8'));

      assert.equal(work.startTextId, ch1.id);
      assert.equal(ch1.matter, 'body');
      assert.equal(ch1.label, 'Chapter 1');
      assert.equal(ch1.title, 'The Watch');

      // Hard-wrapped prose unwrapped cleanly into one line!
      assert.ok(!ch1.blocks[0].text.includes('\n'), 'Hard-wrapped prose still contained newlines');
      assert.ok(ch1.blocks[0].text.includes('heavy winter gale tests every pane of glass in the lantern room before morning arrives along the coast.'));

      // Indented block quote preserved & unwrapped!
      const quote = ch1.blocks.find((b) => b.kind === 'quote');
      assert.ok(quote && !quote.text.includes('\n') && quote.text.includes('lower granite courses.'));

      // Scene break preserved!
      assert.ok(ch1.blocks.some((b) => b.kind === 'break' && b.text === '* * *'));

      // Verse stanza preserved with 4 lines!
      const verse = ch1.blocks.find((b) => b.kind === 'verse');
      assert.ok(verse && verse.lines.length === 4, 'Verse stanza was not preserved');

      // Soft hyphen stripped in ch2
      assert.ok(!ch2.blocks[0].text.includes('\u00AD') && ch2.blocks[0].text.includes('dawnlight'));
      assert.equal(ch2.label, 'Chapter 2');

      // Underlined === heading has NO fabricated label!
      assert.equal(ch3.title, 'The Epilogue Note');
      assert.ok(!ch3.label, `Underlined heading must not have fabricated label, got ${ch3.label}`);

      // PG header & licence kept at end in matter: 'back'
      assert.equal(back.matter, 'back');
      assert.equal(back.title, 'Edition & Licence');
      const backText = back.blocks.map((b) => b.text).join(' ');
      assert.ok(backText.includes('Project Gutenberg License'));

      // Windows-1252 decoding (café + em-dash 0x97)
      const win1252Buf = Buffer.from([
        ...Buffer.from('At the caf', 'ascii'), 0xe9,
        ...Buffer.from(' ', 'ascii'), 0x97,
        ...Buffer.from(' a quiet morning.', 'ascii'),
      ]);
      const rWin = await importTextBuffer(tmpArchive, win1252Buf, 'cafe-1252.txt');
      const winCh = JSON.parse(await fs.readFile(path.join(tmpArchive, 'books', rWin.work.id, 'text', '001.json'), 'utf8'));
      assert.equal(winCh.blocks[0].text, 'At the café — a quiet morning.');

      // UTF-16 LE decoding
      const utf16Buf = Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from('Decoded cleanly from UTF-16LE.', 'utf16le')]);
      const rU16 = await importTextBuffer(tmpArchive, utf16Buf, 'utf16.txt');
      const u16Ch = JSON.parse(await fs.readFile(path.join(tmpArchive, 'books', rU16.work.id, 'text', '001.json'), 'utf8'));
      assert.equal(u16Ch.blocks[0].text, 'Decoded cleanly from UTF-16LE.');
    });

    // 5. Collision-safe workId across formats
    await check('Collision-safe workId prevents a different document with the same title from overwriting an existing book', async () => {
      const r1 = await importMarkdownBuffer(tmpArchive, Buffer.from('# Shared Title\n\nFirst author content.', 'utf8'), 'one.md');
      const r2 = await importTextBuffer(tmpArchive, Buffer.from('Shared Title\n============\n\nSecond author content.', 'utf8'), 'two.txt');
      assert.notEqual(r1.work.id, r2.work.id, 'Different work overwrote existing workId');
      const t1 = JSON.parse(await fs.readFile(path.join(tmpArchive, 'books', r1.work.id, 'text', '001.json'), 'utf8'));
      const t2 = JSON.parse(await fs.readFile(path.join(tmpArchive, 'books', r2.work.id, 'text', '001.json'), 'utf8'));
      assert.ok(t1.blocks[0].text.includes('First author'));
      assert.ok(t2.blocks[0].text.includes('Second author'));
    });

    // 6. Folder Batch Import (mixed formats + corrupt file + skipped dotfiles/sidecars + default collection)
    await check('Folder batch import imports .docx, .md, .html, .txt, .epub with folder basename collection and reports corrupt file without aborting', async () => {
      const batchArchive = await fs.mkdtemp(path.join(os.tmpdir(), 'alex-batch-archive-'));
      const batchDir = path.join(tmpWorkspace, 'Maritime Essays');
      const subDir = path.join(batchDir, 'Subfolder');
      const hiddenDir = path.join(batchDir, '.hidden');
      const nmDir = path.join(batchDir, 'node_modules');
      await fs.mkdir(subDir, { recursive: true });
      await fs.mkdir(hiddenDir, { recursive: true });
      await fs.mkdir(nmDir, { recursive: true });

      await fs.writeFile(path.join(batchDir, 'notes.docx'), buildRichDocx({ title: 'Batch Word Doc', author: 'A. Writer' }));
      await fs.writeFile(path.join(batchDir, 'essay.md'), '# Batch Markdown\n\nSome prose with *italics*.', 'utf8');
      await fs.writeFile(path.join(batchDir, 'article.html'), '<html><head><title>Batch HTML</title></head><body><p>Hello from HTML.</p></body></html>', 'utf8');
      await fs.writeFile(path.join(subDir, 'letter.txt'), 'LETTER 1\n\nGreetings from the coast.', 'utf8');
      await fs.writeFile(path.join(subDir, 'almanac.epub'), buildMinimalEpub('Batch EPUB', 'E. Editor'));
      await fs.writeFile(path.join(batchDir, 'broken.docx'), Buffer.from('corrupt-not-a-zip'));

      // Sidecars & ignored files that MUST be skipped cleanly
      await fs.writeFile(path.join(batchDir, '.DS_Store'), 'junk');
      await fs.writeFile(path.join(batchDir, 'Thumbs.db'), 'junk');
      await fs.writeFile(path.join(batchDir, 'cover.png'), makeSolidPng(40, 40, 10, 20, 30));
      await fs.writeFile(path.join(batchDir, 'style.css'), 'body{}');
      await fs.writeFile(path.join(batchDir, 'meta.json'), '{}');
      await fs.writeFile(path.join(hiddenDir, 'secret.md'), '# Should not be imported\n\nHidden.');
      await fs.writeFile(path.join(nmDir, 'pkg.md'), '# Should not be imported\n\nNode modules.');

      try {
        await assert.rejects(() => importFolder(batchArchive, batchDir));
        const res = await importFolder(batchArchive, batchDir, { allowOutsideArchive: true });
        assert.equal(res.collection, 'Maritime Essays');
        assert.equal(res.total, 6, `Expected 6 document files discovered, got ${res.total}`);
        assert.equal(res.imported.length, 5, `Expected 5 imported files, got ${res.imported.length}`);
        assert.equal(res.failed.length, 1, `Expected 1 failed file, got ${res.failed.length}`);

        // Every imported work carries the folder name as its default collection!
        for (const item of res.imported) {
          assert.ok(
            item.work.collections.includes('Maritime Essays'),
            `Work ${item.work.id} missing default collection "Maritime Essays": ${JSON.stringify(item.work.collections)}`
          );
        }

        // Failed file has plain sentence under 90 chars and does NOT repeat filename in error
        const failItem = res.failed[0];
        assert.equal(failItem.filename, 'broken.docx');
        assert.ok(failItem.error.length > 5 && failItem.error.length < 90, `Error sentence too long or empty: ${failItem.error}`);
        assert.ok(!failItem.error.includes('broken.docx'), `Error should not repeat filename: ${failItem.error}`);

        // Verify the entire imported batch archive loads cleanly through Alexandria's SQLite index!
        const loaded = await loadArchive(batchArchive);
        assert.equal(loaded.works.length, 5);
        assert.ok(loaded.texts.length >= 5);
        closeArchiveIndex(batchArchive);

        // Verify recursive: false and explicit collections override
        const nonRecArchive = await fs.mkdtemp(path.join(os.tmpdir(), 'alex-nonrec-archive-'));
        try {
          const nonRec = await importFolder(nonRecArchive, batchDir, { allowOutsideArchive: true, recursive: false, collections: ['Custom Shelf'] });
          assert.equal(nonRec.collection, 'Custom Shelf');
          assert.equal(nonRec.total, 4, `Expected 4 top-level files when recursive=false, got ${nonRec.total}`);
          assert.equal(nonRec.imported.length, 3);
          assert.equal(nonRec.failed.length, 1);
          for (const item of nonRec.imported) {
            assert.deepEqual(item.work.collections, ['Custom Shelf']);
          }
        } finally {
          await fs.rm(nonRecArchive, { recursive: true, force: true });
        }
      } finally {
        await fs.rm(batchArchive, { recursive: true, force: true });
      }
    });

    // 7. Regression tests for review findings: empty headings, Markdown numbers/tables/frontmatter/perf, Word moves/textboxes/dir/math/tables/title, plain text sentences
    await check('Regression: no silent text loss across headings, Markdown numbers/tables/rules, Word constructs, and plain text', async () => {
      // 7a. Empty headings and trailing headings must never vanish (Markdown)
      const mdHeadings = '# One\n\n## Monday\n\n## Tuesday\n\nWrote a bit.\n\n## Ideas for later\n';
      const rHead = await importMarkdownBuffer(tmpArchive, Buffer.from(mdHeadings, 'utf8'), 'empty-headings.md');
      const headTexts = await Promise.all(
        rHead.work.textIds.map(async (_, idx) =>
          JSON.parse(await fs.readFile(path.join(tmpArchive, 'books', rHead.work.id, 'text', `${String(idx + 1).padStart(3, '0')}.json`), 'utf8'))
        )
      );
      const allHeadStr = headTexts.map((t) => `${t.title} ${t.blocks.map((b) => b.text).join(' ')}`).join(' ');
      assert.ok(allHeadStr.includes('Monday'), `Lost empty heading Monday: ${allHeadStr}`);
      assert.ok(allHeadStr.includes('Tuesday'), `Lost Tuesday: ${allHeadStr}`);
      assert.ok(allHeadStr.includes('Wrote a bit.'), `Lost body text: ${allHeadStr}`);
      assert.ok(allHeadStr.includes('Ideas for later'), `Lost trailing heading Ideas for later: ${allHeadStr}`);

      // Multiple leading headings without chapter split must not drop the second heading
      const mdMultiLead = '## First Lead\n\n### Second Lead\n\nBody paragraph here.\n';
      const rLead = await importMarkdownBuffer(tmpArchive, Buffer.from(mdMultiLead, 'utf8'), 'multi-lead.md');
      const leadCh = JSON.parse(await fs.readFile(path.join(tmpArchive, 'books', rLead.work.id, 'text', '001.json'), 'utf8'));
      const leadAll = `${leadCh.title} ${leadCh.blocks.map((b) => b.text).join(' ')}`;
      assert.ok(leadAll.includes('First Lead') && leadAll.includes('Second Lead') && leadAll.includes('Body paragraph here.'));

      // 7b. Markdown preserves years and ordered list numbers, table footnotes, unreferenced notes, leading --- rule, and linear-time unmatched *
      const mdNums = [
        '---',
        '',
        'Intro paragraph after a leading horizontal rule.',
        '',
        '---',
        '',
        'My father was born in',
        '1952. He left school early.',
        '',
        '1984. That was the year.',
        '',
        '1. Boil water',
        '2. Add tea',
        '3. Repeat step 2',
        '',
        '| Item | Value |',
        '| --- | --- |',
        '| cell[^b] | 2 |',
        '',
        '[^b]: table note preserved cleanly',
        '[^u]: unreferenced note kept in Notes',
      ].join('\n');
      const rNums = await importMarkdownBuffer(tmpArchive, Buffer.from(mdNums, 'utf8'), 'md-regressions.md');
      const numChapters = await Promise.all(
        rNums.work.textIds.map(async (_, idx) =>
          JSON.parse(await fs.readFile(path.join(tmpArchive, 'books', rNums.work.id, 'text', `${String(idx + 1).padStart(3, '0')}.json`), 'utf8'))
        )
      );
      const numAllText = numChapters.map((c) => c.blocks.map((b) => b.text).join('\n')).join('\n');
      const numAllFns = numChapters.flatMap((c) => c.footnotes || []).flatMap((f) => f.paragraphs).join('\n');
      assert.ok(numAllText.includes('Intro paragraph after a leading horizontal rule.'), 'Leading --- rule ate body as frontmatter');
      assert.ok(numAllText.includes('1952. He left school early.'), `Lost 1952: ${numAllText}`);
      assert.ok(numAllText.includes('1984. That was the year.'), `Lost 1984: ${numAllText}`);
      assert.ok(numAllText.includes('1. Boil water') && numAllText.includes('2. Add tea') && numAllText.includes('3. Repeat step 2'), `Lost list numbers: ${numAllText}`);
      assert.ok(numAllFns.includes('table note preserved cleanly'), `Lost table footnote: ${numAllFns}`);
      assert.ok(!numAllText.includes('[^b]'), 'Resolved table footnote marker should be stripped from text');
      assert.ok(numAllText.includes('unreferenced note kept in Notes'), 'Unreferenced footnote should be kept in Notes');

      // Linear-time Markdown inline delimiters on 60 KB of unmatched `*`
      const t0 = Date.now();
      const bigUnmatched = '# Stress\n\n' + 'a *a '.repeat(12000) + '\n';
      await importMarkdownBuffer(tmpArchive, Buffer.from(bigUnmatched, 'utf8'), 'stress-delim.md');
      assert.ok(Date.now() - t0 < 15_000, `Unmatched delimiters took too long: ${Date.now() - t0}ms`);

      // 7c. Plain text sentences starting with "Book one" / "Part two" must not vanish as headings
      const txtSent = 'Book one flight before Friday.\n\nPart two tickets between us.\nThen pay.\n';
      const rTxt = await importTextBuffer(tmpArchive, Buffer.from(txtSent, 'utf8'), 'sentences.txt');
      const txtCh = JSON.parse(await fs.readFile(path.join(tmpArchive, 'books', rTxt.work.id, 'text', '001.json'), 'utf8'));
      const txtAll = txtCh.blocks.map((b) => b.text).join(' ').replace(/\s+/g, ' ');
      assert.ok(txtAll.includes('Book one flight before Friday.'), `Plain text sentence vanished: ${txtAll}`);
      assert.ok(txtAll.includes('Part two tickets between us. Then pay.'), `Second sentence mangled: ${txtAll}`);

      // 7d. Word: tracked moves (w:moveTo), text boxes, w:dir, equations (m:oMath), table cell sdt/nested-table/footnote, and visible Title > stale dc:title
      const zip = new AdmZip();
      zip.addFile('[Content_Types].xml', Buffer.from(
        '<?xml version="1.0" encoding="UTF-8"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/><Override PartName="/word/footnotes.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.footnotes+xml"/><Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/></Types>',
        'utf8'
      ));
      zip.addFile('docProps/core.xml', Buffer.from(
        '<?xml version="1.0" encoding="UTF-8"?><cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:title>Document1 template</dc:title><dc:creator>Ada</dc:creator></cp:coreProperties>',
        'utf8'
      ));
      zip.addFile('word/footnotes.xml', Buffer.from(
        '<?xml version="1.0" encoding="UTF-8"?><w:footnotes xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:footnote w:id="1"><w:p><w:r><w:t>Cell footnote text.</w:t></w:r></w:p></w:footnote></w:footnotes>',
        'utf8'
      ));
      zip.addFile('word/document.xml', Buffer.from(
        '<?xml version="1.0" encoding="UTF-8"?>' +
        '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:m="http://schemas.openxmlformats.org/officeDocument/2006/math" xmlns:mc="http://schemas.openxmlformats.org/markup-compatibility/2006">' +
        '<w:body>' +
        '<w:p><w:pPr><w:pStyle w:val="Title"/></w:pPr><w:r><w:t>The Real Title</w:t></w:r></w:p>' +
        '<w:moveFrom><w:p><w:r><w:t>Old moved copy</w:t></w:r></w:p></w:moveFrom>' +
        '<w:moveTo><w:p><w:r><w:t>Moved paragraph survived.</w:t></w:r></w:p></w:moveTo>' +
        '<w:p><w:r><w:t xml:space="preserve">Start </w:t></w:r><w:dir w:val="rtl"><w:r><w:t>شالوم</w:t></w:r></w:dir><w:r><w:t xml:space="preserve"> and </w:t></w:r><m:oMath><m:r><m:t>E=mc^2</m:t></m:r></m:oMath><w:r><w:t> end.</w:t></w:r></w:p>' +
        '<w:p><w:r><mc:AlternateContent><mc:Choice><w:drawing><w:txbxContent><w:p><w:r><w:t>Sidebar box note.</w:t></w:r></w:p></w:txbxContent></w:drawing></mc:Choice></mc:AlternateContent></w:r></w:p>' +
        '<w:tbl><w:tr><w:tc><w:sdt><w:sdtContent><w:p><w:r><w:t>Wrapped cell</w:t></w:r><w:r><w:footnoteReference w:id="1"/></w:r></w:p></w:sdtContent></w:sdt><w:tbl><w:tr><w:tc><w:p><w:r><w:t>Nested cell</w:t></w:r></w:p></w:tc></w:tr></w:tbl></w:tc></w:tr></w:tbl>' +
        '</w:body></w:document>',
        'utf8'
      ));
      const rDocx = await importDocxBuffer(tmpArchive, zip.toBuffer(), 'word-regressions.docx');
      assert.equal(rDocx.work.title, 'The Real Title', 'Visible Title must win over stale core.xml template title');
      const dCh = JSON.parse(await fs.readFile(path.join(tmpArchive, 'books', rDocx.work.id, 'text', '001.json'), 'utf8'));
      const dText = dCh.blocks.map((b) => b.text).join('\n');
      const dFns = (dCh.footnotes || []).flatMap((f) => f.paragraphs).join('\n');
      assert.ok(dText.includes('Moved paragraph survived.'), `Lost w:moveTo: ${dText}`);
      assert.ok(!dText.includes('Old moved copy'), 'w:moveFrom should not duplicate moved text');
      assert.ok(dText.includes('شالوم'), `Lost w:dir run: ${dText}`);
      assert.ok(dText.includes('E=mc^2'), `Lost m:oMath equation: ${dText}`);
      assert.ok(dText.includes('Sidebar box note.'), `Lost text box: ${dText}`);
      assert.ok(dText.includes('Wrapped cell'), `Lost w:sdt inside table cell: ${dText}`);
      assert.ok(dText.includes('Nested cell'), `Lost nested table inside cell: ${dText}`);
      assert.ok(dFns.includes('Cell footnote text.'), `Lost table-cell footnote: ${dFns}`);

      // 7e. Lone H1 different from explicit frontmatter / <title> / Word Title must NOT be dropped
      const mdThesis = '---\ntitle: My Thesis\n---\n\n# Introduction\n\n## Background\n\nContext text.\n\n## Methods\n\nMethod text.\n';
      const rThesis = await importMarkdownBuffer(tmpArchive, Buffer.from(mdThesis, 'utf8'), 'thesis.md');
      assert.equal(rThesis.work.title, 'My Thesis');
      const thesisTocStr = JSON.stringify(rThesis.work.toc);
      assert.ok(thesisTocStr.includes('Introduction'), `Lost lone H1 Introduction when frontmatter title differs: ${thesisTocStr}`);

      // 7f. Plain text extracts leading Title + "by Author" lines without dropping words, rejects non-author "By Friday"/"By Monday morning", and humanizes hyphenated slugs while keeping dates (#190)
      const txtWithByline = 'The Brass Astrolabe\nby Thomas Halstead\n\nChapter 1: First Sighting\n\nWe measured the horizon at dawn.\n';
      const rAstro = await importTextBuffer(tmpArchive, Buffer.from(txtWithByline, 'utf8'), 'the-brass-astrolabe.txt');
      assert.equal(rAstro.work.title, 'The Brass Astrolabe');
      assert.equal(rAstro.work.author, 'Thomas Halstead');
      const astroDir = path.join(tmpArchive, 'books', rAstro.work.id, 'text');
      const astroFiles = (await fs.readdir(astroDir)).filter((f) => f.endsWith('.json')).sort();
      const astroAll = (await Promise.all(astroFiles.map((f) => fs.readFile(path.join(astroDir, f), 'utf8')))).join('\n');
      assert.ok(astroAll.includes('We measured the horizon at dawn.'));

      const txtMeeting = 'Meeting notes\n\nBy Friday\n\nSend the draft to the printer.\n';
      const rMeeting = await importTextBuffer(tmpArchive, Buffer.from(txtMeeting, 'utf8'), 'meeting.txt');
      assert.equal(rMeeting.work.author, 'Unknown', '"By Friday" must not be treated as an author');
      const meetCh = JSON.parse(await fs.readFile(path.join(tmpArchive, 'books', rMeeting.work.id, 'text', '001.json'), 'utf8'));
      const meetText = meetCh.blocks.map((b) => b.text).join('\n');
      assert.ok(meetText.includes('Meeting notes') && meetText.includes('By Friday') && meetText.includes('Send the draft to the printer.'), 'Every line of plain text notes must remain intact');

      const txtMonday = 'Things to do\n\nBy Monday morning\n\nCall the bindery.\n';
      const rMonday = await importTextBuffer(tmpArchive, Buffer.from(txtMonday, 'utf8'), '2024-03-01.txt');
      assert.equal(rMonday.work.author, 'Unknown', '"By Monday morning" must not be treated as an author');
      assert.equal(rMonday.work.title, '2024-03-01', 'Date filename must keep its hyphens');

      const txtReadingList = 'Title: The Road\nAuthor: Cormac McCarthy\n\nTitle: Beloved\nAuthor: Toni Morrison\n';
      const rList = await importTextBuffer(tmpArchive, Buffer.from(txtReadingList, 'utf8'), 'reading-list.txt');
      const listCh = JSON.parse(await fs.readFile(path.join(tmpArchive, 'books', rList.work.id, 'text', '001.json'), 'utf8'));
      const listText = listCh.blocks.map((b) => b.text).join('\n');
      assert.ok(listText.includes('The Road') && listText.includes('Cormac McCarthy') && listText.includes('Beloved'), 'Leading Title:/Author: lines must never be dropped from plain text body');

      assert.deepEqual([rList.work.title, rList.work.author], ['Reading List', 'Unknown'], 'A list of books is not shelved as its first one');
      const rSaid = await importTextBuffer(tmpArchive, Buffer.from('Title: My Notebook\nLanguage: the one she spoke at home\n\nA first entry.\n', 'utf8'), 'notebook.txt');
      assert.deepEqual([rSaid.work.title, rSaid.work.language], ['My Notebook', 'English'], 'A sentence is not a language');
      const rFrench = await importTextBuffer(tmpArchive, Buffer.from('Title: Carnet\nLanguage: fr\n\nUne ligne.\n', 'utf8'), 'carnet.txt');
      assert.equal(rFrench.work.language, 'French');
      const rTwo = await importTextBuffer(tmpArchive, Buffer.from('Title: Lyrical Ballads\nAuthor: William Wordsworth\nAuthor: Samuel Coleridge\n\nA first poem.\n', 'utf8'), 'ballads.txt');
      assert.deepEqual([rTwo.work.title, rTwo.work.author], ['Lyrical Ballads', 'William Wordsworth'], 'Two authors of one book');
      for (const [said, stored] of [['français', 'français'], ['اللغة العربية', 'اللغة العربية'], ['Old Church Slavonic', 'Old Church Slavonic']]) assert.equal((await importTextBuffer(tmpArchive, Buffer.from(`Title: ${said}\nLanguage: ${said}\n\nA line in ${said}.\n`, 'utf8'), 'said.txt')).work.language, stored);
      const rHeaded = await importTextBuffer(tmpArchive, Buffer.from('Title: On Names\nAuthor: Ada Byron\n\nA first paragraph.\n\nTitle: a word that means much.\n', 'utf8'), 'names.txt');
      assert.deepEqual([rHeaded.work.title, rHeaded.work.author], ['On Names', 'Ada Byron'], 'A later line is no second book');
      // A heading underlined and a line like a clipping's do not make a page of your own a file of clippings.
      const { detectHighlightFormat } = await import('../server/import/highlights.mjs');
      const kind = (text) => detectHighlightFormat('plan.txt', Buffer.from(text, 'utf8'));
      assert.equal(kind('The week\n==========\nErrands:\n- bindery | monday\n- post | tuesday\n'), null);
      assert.equal(kind('==========\nErrands\n- bindery | monday\nand the post\n'), null);
      assert.equal(kind('Errands\n- bindery | 9 o’clock\n\nThe rest of the week\n==========\nMore of my own.\n'), null);
      assert.equal(kind('==========\n- bindery | 9 o’clock\n'), null);
      assert.equal(kind('==========\n- bindery | 9:00\n\nPick up the stitched pages.\n==========\n'), null);
      assert.equal(kind('Monday\n- bindery | 9:00\n\nThe stitched pages.\n==========\nTuesday\n- post | 10:00\n\nTwo parcels.\n==========\n'), null);
      for (const meta of ['- Ihre Markierung auf Seite 3 | Hinzugefügt am Montag, 4. Mai 2026 10:00:00', '- 位置No. 34のハイライト | 作成日: 2026年5月4日月曜日 9:05:00', '- Highlight Loc. 34-35 | Added on Monday, May 04, 2011, 10:00 AM']) assert.equal(kind(`Walden (Thoreau)\n${meta}\n\nSimplify.\n==========\n`), 'kindle-clippings', meta);
      assert.equal(kind('Errands\n- bindery | monday\n\nAnd the post.\n==========\n'), null);
      assert.equal(kind('Walden (Thoreau)\n- Your Highlight on page 3 | Added on 1 May 2026 10:00:00\n\nSimplify.\n==========\nWalden (Thoreau)\n- Your Bookmark on page 9 | Added on 2 May 2026 10:01:00\n\n\n==========\n'), 'kindle-clippings');
      assert.equal(kind('\uFEFFWalden (Thoreau)\n- Your Highlight on page 3 | Added on Monday, 4 May 2026 10:00:00\n\nSimplify.\n==========\n'), 'kindle-clippings');
      // Chinese and Japanese wrapped in a source file go on with no space; Korean and mixed lines keep theirs.
      const jp = '吾輩は猫である。どこで生れたかとんと見当がつ\nかぬ。', korean = '나는 고양이로소이다. 이름은\n아직 없다.', mixed = 'The word 猫\nmeans cat.';
      for (const [name, wrap] of [['cat.txt', (t) => `${t}\n`], ['cat.md', (t) => `${t}\n`], ['cat-list.md', (t) => `- ${t.replace('\n', '\n  ')}\n`], ['cat-quote.md', (t) => `> ${t.replace('\n', '\n> ')}\n`], ['cat.html', (t) => `<html><body><p>${t}</p></body></html>`]]) {
        const said = [];
        for (const t of [jp, korean, mixed]) {
          const bring = name.endsWith('.md') ? importMarkdownBuffer : name.endsWith('.html') ? importHtmlBuffer : importTextBuffer;
          const r = await bring(tmpArchive, Buffer.from(wrap(t), 'utf8'), name, { keepBoth: true });
          const ch = JSON.parse(await fs.readFile(path.join(tmpArchive, 'books', r.work.id, 'text', '001.json'), 'utf8'));
          said.push(ch.blocks.map((b) => b.text).join(' ').replace(/^[-•]\s*/, ''));
        }
        assert.deepEqual(said, [jp.replace('\n', ''), korean.replace('\n', ' '), mixed.replace('\n', ' ')], name);
      }

      const txtSlugOnly = 'We sailed north before sunrise and charted the outer shoal.\n';
      const rSlug = await importTextBuffer(tmpArchive, Buffer.from(txtSlugOnly, 'utf8'), 'notes-on-tidal-clocks.txt');
      assert.equal(rSlug.work.title, 'Notes on Tidal Clocks');

      // 7g. Word nested-table footnote is preserved on the outer table block with exact offset (#40)
      const nestedZip = new AdmZip();
      nestedZip.addFile('[Content_Types].xml', Buffer.from(
        '<?xml version="1.0" encoding="UTF-8"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/><Override PartName="/word/footnotes.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.footnotes+xml"/></Types>',
        'utf8'
      ));
      nestedZip.addFile('word/footnotes.xml', Buffer.from(
        '<?xml version="1.0" encoding="UTF-8"?><w:footnotes xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:footnote w:id="2"><w:p><w:r><w:t>Nested table note.</w:t></w:r></w:p></w:footnote></w:footnotes>',
        'utf8'
      ));
      nestedZip.addFile('word/document.xml', Buffer.from(
        '<?xml version="1.0" encoding="UTF-8"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>' +
        '<w:tbl><w:tr><w:tc><w:p><w:r><w:t>Outer</w:t></w:r></w:p>' +
        '<w:tbl><w:tr><w:tc><w:p><w:r><w:t>Row A</w:t></w:r></w:p></w:tc></w:tr>' +
        '<w:tr><w:tc><w:p><w:r><w:t>Inner</w:t></w:r><w:r><w:footnoteReference w:id="2"/></w:r></w:p></w:tc></w:tr></w:tbl>' +
        '</w:tc></w:tr></w:tbl></w:body></w:document>',
        'utf8'
      ));
      const rNested = await importDocxBuffer(tmpArchive, nestedZip.toBuffer(), 'nested-table-fn.docx');
      const nCh = JSON.parse(await fs.readFile(path.join(tmpArchive, 'books', rNested.work.id, 'text', '001.json'), 'utf8'));
      const nTbl = nCh.blocks.find((b) => b.kind === 'table');
      assert.ok(nTbl && nTbl.refs && nTbl.refs.length === 1, `Expected nested table footnote ref on outer table: ${JSON.stringify(nTbl)}`);
      assert.equal(nTbl.text.slice(0, nTbl.refs[0].at), 'Outer Row A; Inner', 'Nested table footnote offset must align right after Inner');
      assert.ok((nCh.footnotes || []).some((f) => f.paragraphs.join(' ').includes('Nested table note.')));

      // 7h. Markdown unmatched `[` / `](` and 20,000 deeply nested links stay O(N) time & memory while preserving nested valid links (#40)
      const tBracket = Date.now();
      const bigBrackets = '# Brackets\n\n' + '['.repeat(30000) + ' and [outer [inner](https://example.test)] and ' + '[a]('.repeat(15000) + '\n';
      const rBrackets = await importMarkdownBuffer(tmpArchive, Buffer.from(bigBrackets, 'utf8'), 'stress-brackets.md');
      assert.ok(Date.now() - tBracket < 5_000, `Unmatched brackets took too long: ${Date.now() - tBracket}ms`);
      const bCh = JSON.parse(await fs.readFile(path.join(tmpArchive, 'books', rBrackets.work.id, 'text', '001.json'), 'utf8'));
      assert.ok(bCh.blocks[0].text.includes('and [outer inner] and'), 'Nested valid link inside unmatched bracket must still parse');

      const tDeep = Date.now();
      const deepNested = '# Deep\n\n' + '['.repeat(20000) + 'a' + '](u)'.repeat(20000) + '\n';
      const rDeep = await importMarkdownBuffer(tmpArchive, Buffer.from(deepNested, 'utf8'), 'deep-links.md');
      assert.ok(Date.now() - tDeep < 5_000, `Deeply nested links took too long: ${Date.now() - tDeep}ms`);
      assert.ok(rDeep.work && rDeep.work.id);
    });

    await check('Markdown keeps your words: pictures that stay behind, code, table cells and lists under lists', async () => {
      const md = [
        '# Kept',
        '',
        '![A map of the harbour](missing.png "Low water, 1902")',
        '',
        '![Remote chart](https://example.test/chart.png)',
        '',
        'Write `&amp;` for &amp; and `&lt;b&gt;` in full; &lt;script&gt; is only a word here.',
        '',
        '| Sign | Meaning |',
        '| --- | --- |',
        '| `a_b_` | \\*not stressed\\* |',
        '',
        '- Outer item',
        '    - Inner item',
        '    1. Numbered inside',
        '        wrapped line',
        '- Second outer',
        '',
        '```',
        'def tide():',
        '\treturn 1',
        '```',
        '',
      ].join('\n');
      const res = await importMarkdownBuffer(tmpArchive, Buffer.from(md, 'utf8'), 'kept.md');
      const ch = JSON.parse(await fs.readFile(path.join(tmpArchive, 'books', res.work.id, 'text', '001.json'), 'utf8'));
      const texts = ch.blocks.map((b) => b.text);
      for (const want of [
        'A map of the harbour',
        'Low water, 1902',
        'Remote chart',
        'Write &amp; for & and &lt;b&gt; in full; <script> is only a word here.',
        'Outer item',
        'Inner item',
        '1. Numbered inside wrapped line',
        'Second outer',
      ]) assert.ok(texts.includes(want), `missing "${want}" in ${JSON.stringify(texts)}`);
      const table = ch.blocks.find((b) => b.kind === 'table');
      assert.deepEqual(table.rows, [['a_b_', '*not stressed*']]);
      assert.deepEqual(ch.blocks.find((b) => b.kind === 'verse').lines.map((l) => l.indent || 0), [0, 2]);

      // Code fenced under a list item keeps every dash and underscore: it is not more of the list.
      const steps = [
        '# Steps',
        '',
        '1. Write this file:',
        '    ```yaml',
        '    ---',
        '    - name: __init__',
        '    ```',
        '',
        '- Do:',
        '    - sub one',
        '    ```',
        '    - name: __main__',
        '    ```',
        '',
        '- Pass it:',
        '',
        '        - a flag',
        '    * * *',
        '',
        '- Open:',
        '    ```',
        '    - never closed',
        '',
        'Type \\&lt; to see it.',
      ].join('\n');
      const res2 = await importMarkdownBuffer(tmpArchive, Buffer.from(steps, 'utf8'), 'steps.md');
      const ch2 = JSON.parse(await fs.readFile(path.join(tmpArchive, 'books', res2.work.id, 'text', '001.json'), 'utf8'));
      const all = ch2.blocks.map((b) => b.text).join('\n');
      for (const want of ['--- - name: __init__', 'sub one', '- name: __main__', '- a flag', '* * *', '- never closed', 'Type &lt; to see it.']) {
        assert.ok(all.includes(want), `missing "${want}" in ${JSON.stringify(all)}`);
      }
    });

    await check('One stray byte in a UTF-8 file costs that byte, not every accent; a Windows-1252 file still reads', () => {
      const good = 'Café naïve — “żółć” déjà. ';
      const broken = Buffer.concat([Buffer.from(good), Buffer.from([0x92]), Buffer.from('s end')]);
      assert.equal(decodeTextBuffer(broken), good + '’s end');
      assert.equal(decodeTextBuffer(Buffer.from('Caf\xe9 na\xefve d\xe9j\xe0 \x93so\x94', 'latin1')), 'Café naïve déjà “so”');
    });
  } finally {
    await fs.rm(tmpArchive, { recursive: true, force: true });
    await fs.rm(tmpWorkspace, { recursive: true, force: true });
  }

  console.log(`failed: ${failed}`);
  process.exitCode = failed === 0 ? 0 : 1;
}

run().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
