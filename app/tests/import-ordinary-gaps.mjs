#!/usr/bin/env node
/**
 * Tests for the ten ordinary-reading rough edges mended from #40:
 *  1. Word w:numStyleLink bullet/numbered list styles.
 *  2. Word OMML fraction spacing (1/2 x) and m:acc / m:bar accents.
 *  3. Word lists inside footnotes.
 *  4. Scanned PDF headings with point+dash or quotes, and leading "A " kept during running-head title repair.
 *  5. PDF page-top headings after signatures / year+footnote / spaced footnote, "?" headings,
 *     Title-Case prepositions ("Chapter 3: Looking In"), and standard titles ("ISO-9001-2015").
 *  6. Kindle/reader highlights Vol.2 vs Vol.3 without space.
 *  7. Uppercase .CALIBRE_HIGHLIGHTS title stem and KOReader --[[ ... ]] Lua header comment.
 *  8. Markdown standalone image captions with spaces, {width=...}, or links, and YAML 'Tis frontmatter.
 *  9. CJK line wraps beside Extension B+ characters, curly quotes/dashes/ellipses, bare \r,
 *     and non-English EPUB chapter labels (Chapitre, Kapitel, Capítulo, Capitolo).
 * 10. Web addresses typed without https:// containing a colon (Wikipedia paths, host:port).
 */

import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import AdmZip from 'adm-zip';
import { unwrapEast } from '../server/import/common.mjs';
import { importDocxBuffer } from '../server/import/docx.mjs';
import { importEpubBuffer } from '../server/import/epub.mjs';
import { importHighlightsBuffer } from '../server/import/highlights.mjs';
import { importMarkdownBuffer } from '../server/import/markdown.mjs';
import { importPdfBuffer } from '../server/import/pdf.mjs';
import { parseReaderFile, readerFormat } from '../server/import/readers.mjs';

let passed = 0;
let failed = 0;

async function check(name, fn) {
  try {
    await fn();
    passed++;
    console.log(`PASS: ${name}`);
  } catch (err) {
    failed++;
    console.log(`FAIL: ${name} — ${String(err?.message || err).replace(/\s+/g, ' ').trim()}`);
  }
}

async function readAllChapters(archiveDir, workId) {
  const dir = path.join(archiveDir, 'books', workId, 'text');
  const files = (await fs.readdir(dir)).filter((f) => f.endsWith('.json')).sort();
  const out = [];
  for (const f of files) {
    out.push(JSON.parse(await fs.readFile(path.join(dir, f), 'utf8')));
  }
  return out;
}

function makeDocx({ bodyXml, numberingXml = '', stylesXml = '', footnotesXml = '' }) {
  const zip = new AdmZip();
  zip.addFile(
    '[Content_Types].xml',
    Buffer.from(
      `<?xml version="1.0" encoding="UTF-8"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="xml" ContentType="application/xml"/>
  <Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>
</Types>`,
      'utf8'
    )
  );
  zip.addFile(
    '_rels/.rels',
    Buffer.from(
      `<?xml version="1.0" encoding="UTF-8"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>
</Relationships>`,
      'utf8'
    )
  );
  zip.addFile(
    'word/document.xml',
    Buffer.from(
      `<?xml version="1.0" encoding="UTF-8"?>
<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"
            xmlns:m="http://schemas.openxmlformats.org/officeDocument/2006/math">
  <w:body>${bodyXml}</w:body>
</w:document>`,
      'utf8'
    )
  );
  if (numberingXml) zip.addFile('word/numbering.xml', Buffer.from(numberingXml, 'utf8'));
  if (stylesXml) zip.addFile('word/styles.xml', Buffer.from(stylesXml, 'utf8'));
  if (footnotesXml) zip.addFile('word/footnotes.xml', Buffer.from(footnotesXml, 'utf8'));
  return zip.toBuffer();
}

function makePdf(pages, { title = 'Made-up PDF', picture = false } = {}) {
  const W = 400;
  const H = 600;
  const objects = [
    '',
    '',
    '<< /Type /Font /Subtype /Type1 /BaseFont /Times-Roman /Encoding /WinAnsiEncoding >>',
    '<< /Type /Font /Subtype /Type1 /BaseFont /Times-Bold /Encoding /WinAnsiEncoding >>',
    '<< /Type /XObject /Subtype /Image /Width 1 /Height 1 /ColorSpace /DeviceGray /BitsPerComponent 8 /Length 1 >>\nstream\n\xf0\nendstream',
    `<< /Title (${title}) /Author (A. Maker) >>`,
  ];
  const add = (body) => objects.push(body);
  const kids = [];
  for (const lines of pages) {
    const words = lines.map(([text, y, size = 10, x = 60, bold = false]) => {
      const font = bold ? '/F2' : '/F1';
      const esc = text
        .replace(/[\\()]/g, '\\$&')
        .replace(/[^\x00-\x7e]/g, (c) => '\\' + ({ '—': 0x97, '–': 0x96, '’': 0x92, '“': 0x93, '”': 0x94 }[c] || c.charCodeAt(0)).toString(8));
      return `BT ${font} ${size} Tf ${picture ? '3 Tr ' : ''}1 0 0 1 ${x} ${H - y} Tm (${esc}) Tj ET`;
    });
    const stream = [picture ? `q ${W} 0 0 ${H} 0 0 cm /Im Do Q` : '', ...words].join('\n');
    const at = add(`<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`);
    kids.push(
      add(
        `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${W} ${H}] /Resources << /Font << /F1 3 0 R /F2 4 0 R >> /XObject << /Im 5 0 R >> >> /Contents ${at} 0 R >>`
      )
    );
  }
  objects[0] = '<< /Type /Catalog /Pages 2 0 R >>';
  objects[1] = `<< /Type /Pages /Kids [${kids.map((k) => `${k} 0 R`).join(' ')}] /Count ${kids.length} >>`;
  let out = '%PDF-1.4\n';
  const offsets = [];
  objects.forEach((body, i) => {
    offsets.push(out.length);
    out += `${i + 1} 0 obj\n${body}\nendobj\n`;
  });
  const xref = out.length;
  out += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${offsets.map((o) => `${String(o).padStart(10, '0')} 00000 n \n`).join('')}trailer\n<< /Size ${objects.length + 1} /Root 1 0 R /Info 6 0 R >>\nstartxref\n${xref}\n%%EOF`;
  return Buffer.from(out, 'latin1');
}

function makeMiniEpub({ title = 'Livre', chapters = [] }) {
  const zip = new AdmZip();
  zip.addFile('mimetype', Buffer.from('application/epub+zip', 'utf8'));
  zip.addFile(
    'META-INF/container.xml',
    Buffer.from(
      `<?xml version="1.0" encoding="UTF-8"?>
<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container">
  <rootfiles><rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/></rootfiles>
</container>`,
      'utf8'
    )
  );
  const manifest = chapters
    .map((c, i) => `<item id="c${i}" href="c${i}.xhtml" media-type="application/xhtml+xml"/>`)
    .join('\n    ');
  const spine = chapters.map((c, i) => `<itemref idref="c${i}"/>`).join('\n    ');
  zip.addFile(
    'OEBPS/content.opf',
    Buffer.from(
      `<?xml version="1.0" encoding="UTF-8"?>
<package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="uid">
  <metadata xmlns:dc="http://purl.org/dc/elements/1.1/">
    <dc:identifier id="uid">urn:uuid:ordinary-gaps-test</dc:identifier>
    <dc:title>${title}</dc:title>
    <dc:creator>A. Writer</dc:creator>
    <dc:language>fr</dc:language>
  </metadata>
  <manifest>
    ${manifest}
  </manifest>
  <spine>
    ${spine}
  </spine>
</package>`,
      'utf8'
    )
  );
  chapters.forEach((html, i) => {
    zip.addFile(
      `OEBPS/c${i}.xhtml`,
      Buffer.from(
        `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE html><html xmlns="http://www.w3.org/1999/xhtml"><body>${html}</body></html>`,
        'utf8'
      )
    );
  });
  return zip.toBuffer();
}

const tmpRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'alx-ordinary-gaps-'));

try {
  // 1, 2, 3: Word w:numStyleLink, OMML fraction spacing & m:acc / m:bar, and lists inside footnotes
  await check('Word: w:numStyleLink bullet lists, OMML fraction spacing & accents, and footnote list markers', async () => {
    const dir = path.join(tmpRoot, 't-docx');
    const stylesXml = `<?xml version="1.0" encoding="UTF-8"?>
<w:styles xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
  <w:style w:type="numbering" w:styleId="MyBulletList">
    <w:name w:val="My Bullet List"/>
    <w:pPr><w:numPr><w:numId w:val="1"/></w:numPr></w:pPr>
  </w:style>
</w:styles>`;
    const numberingXml = `<?xml version="1.0" encoding="UTF-8"?>
<w:numbering xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
  <w:abstractNum w:abstractNumId="10">
    <w:lvl w:ilvl="0"><w:numFmt w:val="bullet"/><w:lvlText w:val="&#xF0B7;"/></w:lvl>
  </w:abstractNum>
  <w:abstractNum w:abstractNumId="20">
    <w:numStyleLink w:val="MyBulletList"/>
  </w:abstractNum>
  <w:abstractNum w:abstractNumId="30">
    <w:lvl w:ilvl="0"><w:start w:val="1"/><w:numFmt w:val="decimal"/><w:lvlText w:val="%1."/></w:lvl>
  </w:abstractNum>
  <w:num w:numId="1"><w:abstractNumId w:val="10"/></w:num>
  <w:num w:numId="2"><w:abstractNumId w:val="20"/></w:num>
  <w:num w:numId="3"><w:abstractNumId w:val="30"/></w:num>
</w:numbering>`;
    const footnotesXml = `<?xml version="1.0" encoding="UTF-8"?>
<w:footnotes xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
  <w:footnote w:id="1">
    <w:p><w:pPr><w:numPr><w:ilvl w:val="0"/><w:numId w:val="3"/></w:numPr></w:pPr><w:r><w:t>First note point.</w:t></w:r></w:p>
    <w:p><w:pPr><w:numPr><w:ilvl w:val="0"/><w:numId w:val="3"/></w:numPr></w:pPr><w:r><w:t>Second note point.</w:t></w:r></w:p>
  </w:footnote>
</w:footnotes>`;
    const bodyXml = `
      <w:p><w:pPr><w:numPr><w:ilvl w:val="0"/><w:numId w:val="2"/></w:numPr></w:pPr><w:r><w:t>Alpha bullet</w:t></w:r></w:p>
      <w:p><w:pPr><w:numPr><w:ilvl w:val="0"/><w:numId w:val="2"/></w:numPr></w:pPr><w:r><w:t>Beta bullet</w:t></w:r></w:p>
      <w:p>
        <w:r><w:t>Formula: </w:t></w:r>
        <m:oMath>
          <m:f><m:num><m:r><m:t>1</m:t></m:r></m:num><m:den><m:r><m:t>2</m:t></m:r></m:den></m:f>
          <m:r><m:t>x + </w:t></m:r>
          <m:acc><m:accPr><m:chr m:val="&#x0302;"/></m:accPr><m:e><m:r><m:t>y</m:t></m:r></m:e></m:acc>
          <m:r><w:t> + </w:t></m:r>
          <m:bar><m:barPr><m:pos m:val="top"/></m:barPr><m:e><m:r><m:t>z</m:t></m:r></m:e></m:bar>
        </m:oMath>
        <w:r><w:footnoteReference w:id="1"/></w:r>
      </w:p>`;
    const buf = makeDocx({ bodyXml, numberingXml, stylesXml, footnotesXml });
    const res = await importDocxBuffer(dir, buf, 'styles-math-fn.docx');
    const chs = await readAllChapters(dir, res.work.id);
    const texts = chs.flatMap((c) => c.blocks.map((b) => b.text));
    assert.ok(texts.includes('• Alpha bullet'), `Expected bullet via numStyleLink, got: ${JSON.stringify(texts)}`);
    assert.ok(texts.includes('• Beta bullet'), `Expected second bullet via numStyleLink, got: ${JSON.stringify(texts)}`);
    const eqLine = texts.find((t) => t.startsWith('Formula:'));
    assert.ok(eqLine && eqLine.includes('1/2 x'), `Expected space after fraction before x, got: ${eqLine}`);
    assert.ok(eqLine.includes('y\u0302'), `Expected combining hat on y, got: ${eqLine}`);
    assert.ok(eqLine.includes('z\u0304'), `Expected combining bar on z, got: ${eqLine}`);
    const fns = chs.flatMap((c) => c.footnotes || []);
    assert.equal(fns.length, 1);
    assert.deepEqual(fns[0].paragraphs, ['1. First note point.', '2. Second note point.']);
  });

  // 4: Scanned PDF headings with point+dash or quoted titles, and leading "A " preserved on running-head repair
  await check('Scanned PDF: point+dash and quoted chapter headings, and leading "A " kept on title repair', async () => {
    const dir = path.join(tmpRoot, 't-scan');
    const WORDS = 'the keeper of the bridge wrote down each cart that crossed it and what the carter said of the road behind him while the river went by under the stones'.split(' ');
    const bodyLines = (n, from = 110) =>
      Array.from({ length: 12 }, (_, k) => {
        const at = (n * 5 + k * 7) % WORDS.length;
        const line = [...WORDS.slice(at), ...WORDS].slice(0, 11).join(' ');
        return [`${k ? '' : `Leaf ${n} says `}${line}`.slice(0, k === 11 ? 38 : 64) + (k === 11 ? '.' : ''), from + k * 14, 10, k ? 60 : 74];
      });
    const mid = (t, s = 11) => Math.max(40, 200 - (t.length * s * 0.62) / 2);
    const pages = [
      // Ch 1: point + em-dash
      [['CHAPTER I. — OF THE BRIDGE', 78, 11, mid('CHAPTER I. — OF THE BRIDGE')], ...bodyLines(1)],
      [['OF THE BRIDGE  2', 40, 10, 60], ...bodyLines(2)],
      [['3  OF THE BRIDGE', 40, 10, 60], ...bodyLines(3)],
      // Ch 2: period + tight em-dash + misread title starting with "A " repaired from running heads
      [['CHAPTER II.—A TALE OF TWO C1TIES', 78, 11, mid('CHAPTER II.—A TALE OF TWO C1TIES')], ...bodyLines(4)],
      [['A TALE OF TWO CITIES  5', 40, 10, 60], ...bodyLines(5)],
      [['6  A TALE OF TWO CITIES', 40, 10, 60], ...bodyLines(6)],
      [['A TALE OF TWO CITIES  7', 40, 10, 60], ...bodyLines(7)],
      [['8  A TALE OF TWO CITIES', 40, 10, 60], ...bodyLines(8)],
      // Ch 3: quoted title
      [['CHAPTER III: "THE WINTER"', 78, 11, mid('CHAPTER III: "THE WINTER"')], ...bodyLines(9)],
      [['THE WINTER  10', 40, 10, 60], ...bodyLines(10)],
      [['11  THE WINTER', 40, 10, 60], ...bodyLines(11)],
    ];
    const buf = makePdf(pages, { title: 'Bridge Scan', picture: true });
    const res = await importPdfBuffer(dir, buf, 'bridge-scan.pdf');
    const chs = await readAllChapters(dir, res.work.id);
    const titles = chs.map((c) => c.title);
    assert.ok(titles.some((t) => /OF THE BRIDGE/i.test(t)), `Missing Ch 1 title in ${JSON.stringify(titles)}`);
    assert.ok(titles.some((t) => /A TALE OF TWO CITIES/i.test(t)), `Expected leading "A " preserved in ${JSON.stringify(titles)}`);
    assert.ok(titles.some((t) => /THE WINTER/i.test(t) && !t.includes('"')), `Expected clean quoted title in ${JSON.stringify(titles)}`);
  });

  // 5: PDF page-top headings after signatures / 1580.12 / done. 12, "?" headings, "Looking In", and ISO-9001-2015 title
  await check('PDF: page-top headings after signatures/note-marks, ?-headings, Title-Case prepositions, and ISO standard titles', async () => {
    const dir = path.join(tmpRoot, 't-pdf');
    const fullLine = 'This line of ordinary prose runs cleanly across the column to establish the body measure.';
    const pages = [
      [
        ['Chapter 1: Opening Remarks', 70, 10, 60, false],
        [fullLine, 100, 10, 60, false],
        ['The treaty was finally sealed at Madrid in the autumn of the year 1580.12', 114, 10, 60, false],
      ],
      [
        ['Chapter 2: What Is to Be Done?', 70, 10, 60, false],
        [fullLine, 100, 10, 60, false],
        ['The second letter closed after the long debate was done. 12', 114, 10, 60, false],
      ],
      [
        ['Chapter 3: Looking In', 70, 10, 60, false],
        [fullLine, 100, 10, 60, false],
        ['— J. S. Mill', 120, 10, 260, false], // right-aligned signature
      ],
      [
        ['Chapter 4: After the Signature', 70, 10, 60, false],
        [fullLine, 100, 10, 60, false],
      ],
    ];
    const buf = makePdf(pages, { title: 'ISO-9001-2015', picture: false });
    const res = await importPdfBuffer(dir, buf, 'standard-doc.pdf');
    assert.equal(res.work.title, 'ISO-9001-2015', `Expected standard title kept, got: ${res.work.title}`);
    const chs = await readAllChapters(dir, res.work.id);
    const headings = chs.flatMap((c) => [c.title, ...c.blocks.filter((b) => b.kind === 'h').map((b) => b.text)]);
    assert.ok(headings.some((h) => /What Is to Be Done\?/.test(h)), `Missing ?-heading in ${JSON.stringify(headings)}`);
    assert.ok(headings.some((h) => /Looking In/.test(h)), `Missing "Looking In" heading in ${JSON.stringify(headings)}`);
    assert.ok(headings.some((h) => /After the Signature/.test(h)), `Missing post-signature heading in ${JSON.stringify(headings)}`);

    // Also verify "see p. 12" at the end of a full line does NOT trigger a false paragraph break
    const abbrevDir = path.join(tmpRoot, 't-pdf-abbrev');
    const abbrevPages = [
      [
        [fullLine, 100, 10, 60, false],
        ['The earlier census figures are discussed at length in the appendix, see p. 12', 114, 10, 60, false],
      ],
      [
        ['Chapter 2: Continuation Example', 70, 10, 60, false],
        ['and the table on the following leaf gives the full parish totals.', 84, 10, 60, false],
      ],
    ];
    const abbrevRes = await importPdfBuffer(abbrevDir, makePdf(abbrevPages, { title: 'Abbrev Check', picture: false }), 'abbrev.pdf');
    const abbrevChs = await readAllChapters(abbrevDir, abbrevRes.work.id);
    assert.ok(
      !abbrevChs.flatMap((c) => c.blocks).some((b) => b.kind === 'h' && /Continuation Example/.test(b.text)),
      'Page ending in "see p. 12" should not promote next page line as standalone chapter heading'
    );
  });

  // 6: Kindle / reader highlights Vol.2 vs Vol.3 without space
  await check('Highlights: Vol.2 and Vol.3 without space do not cross-match volumes', async () => {
    const dir = path.join(tmpRoot, 't-hl');
    const sharedSentence = 'The chronicler recorded the autumn flood along the eastern quay with careful dates and measurements.';
    const epub3 = makeMiniEpub({
      title: 'Chronicle Vol.3',
      chapters: [`<h1>Chapter 1</h1><p>${sharedSentence}</p>`],
    });
    await importEpubBuffer(dir, epub3, 'chronicle-vol3.epub');

    const clippings = `Chronicle Vol.2 (A. Writer)\r\n- Your Highlight on Location 12-14 | Added on Monday, January 1, 2024 10:00:00 AM\r\n\r\n${sharedSentence}\r\n==========\r\n`;
    const hlRes = await importHighlightsBuffer(dir, Buffer.from(clippings, 'utf8'), 'My Clippings.txt');
    assert.equal(hlRes.placed, 0, 'Vol.2 highlight must not place into Vol.3 book');
    assert.equal(hlRes.waiting, 1, 'Vol.2 highlight must stay waiting');
  });

  // 7: Uppercase .CALIBRE_HIGHLIGHTS stem & KOReader --[[ ... ]] Lua header comment
  await check('Readers: uppercase .CALIBRE_HIGHLIGHTS strips extension and KOReader --[[ ... ]] comment is accepted', async () => {
    const calJson = JSON.stringify({
      type: 'calibre_highlights',
      highlights: [{ highlighted_text: 'A lantern burned on the pier.', timestamp: '2024-05-01T10:00:00Z' }],
    });
    const calBuf = Buffer.from(calJson, 'utf8');
    assert.equal(readerFormat('Harbour Light.CALIBRE_HIGHLIGHTS', calBuf), 'calibre-json');
    const calItems = parseReaderFile('calibre-json', calBuf, 'Harbour Light.CALIBRE_HIGHLIGHTS');
    assert.equal(calItems.length, 1);
    assert.equal(calItems[0].bookTitle, 'Harbour Light');

    const luaSrc = `--[[ KOReader metadata file\n  generated by reader\n]]\nreturn {\n  ["doc_props"] = { ["title"] = "North Sea" },\n  ["annotations"] = {\n    [1] = { ["drawer"] = "lighten", ["text"] = "Cold wind from the firth.", ["pageno"] = 4 },\n  },\n}\n`;
    const luaBuf = Buffer.from(luaSrc, 'utf8');
    assert.equal(readerFormat('metadata.epub.lua', luaBuf), 'koreader-lua');
    const luaItems = parseReaderFile('koreader-lua', luaBuf, 'North Sea.sdr/metadata.epub.lua');
    assert.equal(luaItems.length, 1);
    assert.equal(luaItems[0].bookTitle, 'North Sea');
    assert.equal(luaItems[0].quote, 'Cold wind from the firth.');

    // Many block comments with no `return {` must reject cleanly in linear time (no regex backtracking)
    const manyComments = Buffer.from('--[[ comment ]]\n'.repeat(2000) + 'local x = 1\n', 'utf8');
    const t0 = Date.now();
    assert.equal(readerFormat('other.lua', manyComments), null);
    assert.ok(Date.now() - t0 < 500, 'isLua must run in linear time on many block comments');
  });

  // 8: Markdown standalone images (spaces, {width=...}, links, parens in caption/<path>) & YAML 'Tis frontmatter
  await check('Markdown: image captions survive spaces, parens, {width=...}, and links; YAML apostrophe title does not dump frontmatter', async () => {
    const dir = path.join(tmpRoot, 't-md');
    const srcDir = path.join(tmpRoot, 't-md-src');
    await fs.mkdir(srcDir, { recursive: true });
    const tinyPng = Buffer.from(
      '89504e470d0a1a0a0000000d4948445200000004000000040802000000269309290000001249444154789c63604002606060f80f000104010018dd8d000000000049454e44ae426082',
      'hex'
    );
    await fs.writeFile(path.join(srcDir, 'map.png'), tinyPng);
    await fs.writeFile(path.join(srcDir, 'map (1).png'), tinyPng);
    await fs.writeFile(path.join(srcDir, "O'Brien.png"), tinyPng);

    const md = `---
title: 'Tis the Season
author: A Winter's Friend
---

Opening paragraph of the essay.

![Harbour in fog](My Photo.png "At dawn")

![Stone pier](pier.png){width=50%}

[![Outer lighthouse](light.png "Winter gale (1890)")](https://example.org/light_(1890))

![A map](map.png "The harbour (1890)")

![Second map](<map (1).png>)

![Third map](O'Brien.png)
`;
    const res = await importMarkdownBuffer(dir, Buffer.from(md, 'utf8'), 'season.md', { _sourceDir: srcDir });
    assert.equal(res.work.title, "'Tis the Season");
    assert.equal(res.work.author, "A Winter's Friend");
    const chs = await readAllChapters(dir, res.work.id);
    const blocks = chs.flatMap((c) => c.blocks);
    const texts = blocks.map((b) => b.text);
    const imgs = blocks.filter((b) => b.kind === 'image');
    assert.ok(!texts.some((t) => t.includes('title:')), `Frontmatter leaked into body: ${JSON.stringify(texts)}`);
    assert.ok(texts.includes('Harbour in fog') && texts.includes('At dawn'), `Missing spaced-path caption: ${JSON.stringify(texts)}`);
    assert.ok(texts.includes('Stone pier'), `Missing {width=...} image alt: ${JSON.stringify(texts)}`);
    assert.ok(texts.includes('Outer lighthouse') && texts.includes('Winter gale (1890)'), `Missing linked image caption: ${JSON.stringify(texts)}`);
    assert.equal(imgs.length, 3, `Expected 3 local image blocks (parens in caption, <...>, apostrophe path), got ${imgs.length}`);
    assert.equal(imgs[0].caption, 'The harbour (1890)');
    assert.equal(imgs[1].alt, 'Second map');
    assert.equal(imgs[2].alt, 'Third map');
  });

  // 9: CJK unwrapEast (Extension B+, quotes/dashes/ellipses, bare \r) & non-English EPUB chapter labels
  await check('CJK unwrapEast handles quotes, dashes, Extension B+, bare \\r; EPUB recognizes non-English chapter units', async () => {
    assert.equal(unwrapEast('𠮟\nる'), '𠮟る');
    assert.equal(unwrapEast('彼は言った\n“こんにちは”\nと'), '彼は言った“こんにちは”と');
    assert.equal(unwrapEast('少し…\n待って\rください'), '少し…待ってください');
    assert.equal(unwrapEast('“Hello”\n“World”'), '“Hello”\n“World”');

    const dir = path.join(tmpRoot, 't-epub-lang');
    const epub = makeMiniEpub({
      title: 'Voyage',
      chapters: [
        '<h1>Chapitre I</h1><h2>Le Départ</h2><p>Nous quittâmes le port avant le lever du jour par un vent frais du nord.</p>',
        '<h1>Kapitel 2</h1><h2>Die Überfahrt</h2><p>Das Schiff glitt ruhig durch die dunklen Wellen des Kanals.</p>',
      ],
    });
    const res = await importEpubBuffer(dir, epub, 'voyage.epub');
    const chs = await readAllChapters(dir, res.work.id);
    assert.equal(chs.length, 2);
    assert.equal(chs[0].label, 'Chapitre 1');
    assert.equal(chs[0].title, 'Le Départ');
    assert.equal(chs[1].label, 'Kapitel 2');
    assert.equal(chs[1].title, 'Die Überfahrt');
  });

  // 10: Web address without https:// containing a colon (Wikipedia paths & host:port)
  await check('adding.js URL scheme regex adds https:// to bare Wikipedia paths and host:port without allowing unsafe schemes', async () => {
    const src = await fs.readFile(path.join(process.cwd(), 'ui', 'js', 'adding.js'), 'utf8');
    const m = /export async function addUrl\([\s\S]*?if \(([^\n]+)\) url = 'https:\/\/' \+ url;/.exec(src);
    assert.ok(m, 'Could not find addUrl normalization line in ui/js/adding.js');
    const normalize = new Function('url', `if (${m[1]}) url = 'https://' + url; return url;`);
    assert.equal(normalize('en.wikipedia.org/wiki/Help:Contents'), 'https://en.wikipedia.org/wiki/Help:Contents');
    assert.equal(normalize('example.org:8080/x'), 'https://example.org:8080/x');
    assert.equal(normalize('example.org/essay'), 'https://example.org/essay');
    assert.equal(normalize('https://example.org/a'), 'https://example.org/a');
    assert.equal(normalize('http://example.org/a'), 'http://example.org/a');
    assert.equal(normalize('javascript:alert(1.2)'), 'javascript:alert(1.2)');
    assert.equal(normalize('mailto:a@b.com'), 'mailto:a@b.com');
    assert.equal(normalize('file:///etc/hosts.txt'), 'file:///etc/hosts.txt');
    assert.equal(normalize('custom.scheme://a.b/c'), 'custom.scheme://a.b/c');
  });
} finally {
  await fs.rm(tmpRoot, { recursive: true, force: true }).catch(() => {});
}

console.log(`passed: ${passed}, failed: ${failed}`);
if (failed > 0) process.exit(1);
