#!/usr/bin/env node
// Tests for draft import: Word (.docx), Markdown (.md), plain text (.txt),
// Scrivener (.scriv folder & .scriv.zip), preview/commit, and hostile inputs.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import AdmZip from 'adm-zip';

import { ensureArchiveLayout, loadArchive } from '../server/archive.mjs';
import { safeResolve } from '../server/fs-atomic.mjs';
import { decodeBrokenUtf8 } from '../server/import/common.mjs';
import { MAX_DRAFT_BYTES, MAX_JSON_BYTES } from '../server/http.mjs';
import { startServer } from '../server/index.mjs';
import { inlinesToPlainText, parseMarkdown } from '../server/export/markdown-ast.mjs';
import {
  parseDraftBuffer,
  parseDraftPath,
  previewDraftBuffer,
  previewDraftPath,
  commitDraftSplit,
  importDraftBuffer,
  importDraftPath,
  rtfToMarkdown,
} from '../server/export/draft-import.mjs';

let failed = 0;

async function check(name, fn) {
  try {
    await fn();
    console.log(`PASS ${name}`);
  } catch (err) {
    failed += 1;
    const msg = err && err.message ? err.message.replace(/\s+/g, ' ').trim() : String(err);
    console.log(`FAIL ${name} — ${msg}`);
  }
}

function buildZipBuffer(entries) {
  const zip = new AdmZip();
  for (const [name, content] of Object.entries(entries)) {
    const buf = Buffer.isBuffer(content) ? content : Buffer.from(String(content), 'utf8');
    zip.addFile(name, buf);
  }
  return zip.toBuffer();
}

function buildSampleDocx({
  bodyXml,
  footnotesXml = null,
  endnotesXml = null,
  relsXml = null,
  stylesXml = null,
  numberingXml = null,
  coreXml = null,
  extra = {},
}) {
  const defaultStyles = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:styles xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
  <w:style w:type="paragraph" w:styleId="Title"><w:name w:val="Title"/></w:style>
  <w:style w:type="paragraph" w:styleId="Subtitle"><w:name w:val="Subtitle"/></w:style>
  <w:style w:type="paragraph" w:styleId="Heading1"><w:name w:val="heading 1"/><w:pPr><w:outlineLvl w:val="0"/></w:pPr></w:style>
  <w:style w:type="paragraph" w:styleId="Heading2"><w:name w:val="heading 2"/><w:pPr><w:outlineLvl w:val="1"/></w:pPr></w:style>
  <w:style w:type="paragraph" w:styleId="Heading3"><w:name w:val="heading 3"/><w:pPr><w:outlineLvl w:val="2"/></w:pPr></w:style>
  <w:style w:type="paragraph" w:styleId="Quote"><w:name w:val="Quote"/></w:style>
  <w:style w:type="paragraph" w:styleId="SceneBreak"><w:name w:val="Scene Break"/></w:style>
</w:styles>`;

  const defaultNumbering = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:numbering xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
  <w:abstractNum w:abstractNumId="1">
    <w:lvl w:ilvl="0"><w:numFmt w:val="bullet"/></w:lvl>
  </w:abstractNum>
  <w:abstractNum w:abstractNumId="2">
    <w:lvl w:ilvl="0"><w:numFmt w:val="decimal"/></w:lvl>
  </w:abstractNum>
  <w:num w:numId="1"><w:abstractNumId w:val="1"/></w:num>
  <w:num w:numId="2"><w:abstractNumId w:val="2"/></w:num>
</w:numbering>`;

  const files = {
    '[Content_Types].xml': `<?xml version="1.0" encoding="UTF-8"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"></Types>`,
    'word/document.xml': `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
  <w:body>${bodyXml}</w:body>
</w:document>`,
    'word/styles.xml': stylesXml ?? defaultStyles,
    'word/numbering.xml': numberingXml ?? defaultNumbering,
    ...extra,
  };

  if (relsXml) files['word/_rels/document.xml.rels'] = relsXml;
  if (footnotesXml) files['word/footnotes.xml'] = footnotesXml;
  if (endnotesXml) files['word/endnotes.xml'] = endnotesXml;
  if (coreXml) files['docProps/core.xml'] = coreXml;

  return buildZipBuffer(files);
}

const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'alex-draft-import-'));
const archiveDir = path.join(tmpDir, 'archive');

try {
  await ensureArchiveLayout(archiveDir);

  // -------------------------------------------------------------------------
  // 1. Word (.docx) tests
  // -------------------------------------------------------------------------
  const richDocx = buildSampleDocx({
    coreXml: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/">
  <dc:title>The Sounding Line</dc:title>
  <dc:creator>Clara Fenwick</dc:creator>
  <dc:subject>Notes from the Firth</dc:subject>
</cp:coreProperties>`,
    relsXml: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/hyperlink" Target="https://example.org/charts?a=1&amp;b=2" TargetMode="External"/>
</Relationships>`,
    footnotesXml: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:footnotes xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
  <w:footnote w:type="separator" w:id="-1"><w:p><w:r><w:separator/></w:r></w:p></w:footnote>
  <w:footnote w:type="continuationSeparator" w:id="0"><w:p><w:r><w:continuationSeparator/></w:r></w:p></w:footnote>
  <w:footnote w:id="1">
    <w:p>
      <w:r><w:footnoteRef/></w:r>
      <w:r><w:t xml:space="preserve"> Admiralty chart no. 114, surveyed in </w:t></w:r>
      <w:r><w:rPr><w:i/></w:rPr><w:t>1853</w:t></w:r>
      <w:r><w:t>.</w:t></w:r>
    </w:p>
  </w:footnote>
  <w:footnote w:id="2">
    <w:p>
      <w:r><w:footnoteRef/></w:r>
      <w:r><w:t xml:space="preserve"> Second chapter note with straight "quotes" preserved.</w:t></w:r>
    </w:p>
  </w:footnote>
</w:footnotes>`,
    bodyXml: `
      <w:p><w:pPr><w:pStyle w:val="Heading1"/></w:pPr><w:r><w:t>Chapter 1: Low Water</w:t></w:r></w:p>
      <w:p>
        <w:r><w:t xml:space="preserve">"Keep the lead dry," he said, </w:t></w:r>
        <w:r><w:rPr><w:i/></w:rPr><w:t>every</w:t></w:r>
        <w:r><w:rPr><w:i/></w:rPr><w:t>one</w:t></w:r>
        <w:r><w:t xml:space="preserve"> watching the </w:t></w:r>
        <w:r><w:rPr><w:b/></w:rPr><w:t>granite</w:t></w:r>
        <w:r><w:t xml:space="preserve"> pier and the </w:t></w:r>
        <w:r><w:rPr><w:b/><w:i/></w:rPr><w:t>dark tide</w:t></w:r>
        <w:r><w:t>.</w:t></w:r>
        <w:r><w:footnoteReference w:id="1"/></w:r>
      </w:p>
      <w:p><w:pPr><w:pStyle w:val="Heading2"/></w:pPr><w:r><w:t>Survey Details</w:t></w:r></w:p>
      <w:p><w:pPr><w:pStyle w:val="Quote"/></w:pPr><w:r><w:t>The sea keeps no mark of its own.</w:t></w:r></w:p>
      <w:p><w:pPr><w:numPr><w:ilvl w:val="0"/><w:numId w:val="1"/></w:numPr></w:pPr><w:r><w:t>First sounding at dawn.</w:t></w:r></w:p>
      <w:p><w:pPr><w:numPr><w:ilvl w:val="0"/><w:numId w:val="1"/></w:numPr></w:pPr>
        <w:r><w:t xml:space="preserve">Consult the </w:t></w:r>
        <w:hyperlink r:id="rId1"><w:r><w:t>Admiralty index</w:t></w:r></w:hyperlink>
        <w:r><w:t>.</w:t></w:r>
      </w:p>
      <w:p><w:pPr><w:pStyle w:val="SceneBreak"/></w:pPr><w:r><w:t>#</w:t></w:r></w:p>
      <w:p><w:r><w:t>By noon the fog cleared -- leaving only salt.</w:t></w:r></w:p>
      <w:p><w:pPr><w:pStyle w:val="Heading1"/></w:pPr><w:r><w:t>Chapter 2: Slack Tide</w:t></w:r></w:p>
      <w:p><w:pPr><w:pStyle w:val="Heading3"/></w:pPr><w:r><w:t>Evening Log</w:t></w:r></w:p>
      <w:p>
        <w:r><w:t>The lantern steadied over the shoal.</w:t></w:r>
        <w:r><w:footnoteReference w:id="2"/></w:r>
      </w:p>
    `,
  });

  await check('Word (.docx) import converts headings, runs, blockquotes, lists, links, scene breaks, footnotes, and loads via loadArchive', async () => {
    const imported = await importDraftBuffer(archiveDir, richDocx, 'the-sounding-line.docx');
    assert.equal(imported.manuscript.id, 'ms-the-sounding-line');
    assert.equal(imported.manuscript.title, 'The Sounding Line');
    assert.equal(imported.manuscript.subtitle, 'Notes from the Firth');
    assert.equal(imported.manuscript.byline, 'Clara Fenwick');
    assert.equal(imported.manuscript.author, 'Clara Fenwick');
    assert.equal(imported.manuscript.targetWords, null, 'nobody has said how long it is to be');
    assert.equal(imported.chapters.length, 2);

    const ch1 = imported.chapters[0];
    assert.equal(ch1.title, 'Chapter 1: Low Water');
    assert.ok(ch1.text.includes('"Keep the lead dry," he said, *everyone* watching the **granite** pier and the ***dark tide***.[^1]'), `Got ch1:\n${ch1.text}`);
    assert.ok(ch1.text.includes('## Survey Details'));
    assert.ok(ch1.text.includes('> The sea keeps no mark of its own.'));
    assert.ok(ch1.text.includes('- First sounding at dawn.\n- Consult the [Admiralty index](https://example.org/charts?a=1&b=2).'));
    assert.ok(ch1.text.includes('\n\n***\n\n'), 'The Word scene break becomes a Markdown rule');
    assert.ok(ch1.text.includes('By noon the fog cleared -- leaving only salt.'), 'Double hyphens must not be rewritten');
    assert.ok(ch1.text.includes('[^1]: Admiralty chart no. 114, surveyed in *1853*.'));
    assert.ok(!ch1.text.includes('[^2]:'), 'Chapter 2 footnote must not leak into Chapter 1');

    const ch2 = imported.chapters[1];
    assert.equal(ch2.title, 'Chapter 2: Slack Tide');
    assert.ok(ch2.text.includes('### Evening Log'));
    assert.ok(ch2.text.includes('The lantern steadied over the shoal.[^1]'));
    assert.ok(ch2.text.includes('[^1]: Second chapter note with straight "quotes" preserved.'));

    // Verify loadArchive reads the imported manuscript cleanly.
    const archive = await loadArchive(archiveDir);
    const loaded = archive.manuscripts.find((m) => m.id === imported.manuscript.id);
    assert.ok(loaded, 'loadArchive did not find imported manuscript');
    assert.equal(loaded.title, 'The Sounding Line');
    assert.equal(loaded.chapters.length, 2);
    assert.equal(loaded.chapters[0].rawText, ch1.text);
    assert.equal(loaded.chapters[1].rawText, ch2.text);
    assert.equal(loaded.words, imported.manuscript.words);
  });

  await check('Word (.docx) respects splitMode: none, page-break heading split, and empty valid docx', async () => {
    const single = await parseDraftBuffer(richDocx, 'the-sounding-line.docx', { splitMode: 'none' });
    assert.equal(single.chapters.length, 1);
    assert.ok(single.chapters[0].text.includes('# Chapter 1: Low Water'));
    assert.ok(single.chapters[0].text.includes('# Chapter 2: Slack Tide'));
    assert.ok(single.chapters[0].text.includes('[^1]:') && single.chapters[0].text.includes('[^2]:'));

    const pageBreakDocx = buildSampleDocx({
      bodyXml: `
        <w:p><w:r><w:t>CHAPTER I</w:t></w:r></w:p>
        <w:p><w:r><w:t>First chapter body prose.</w:t></w:r></w:p>
        <w:p><w:r><w:br w:type="page"/></w:r></w:p>
        <w:p><w:pPr><w:jc w:val="center"/></w:pPr><w:r><w:t>THE HARBOUR</w:t></w:r></w:p>
        <w:p><w:r><w:t>Second chapter body prose after page break.</w:t></w:r></w:p>
      `,
    });
    const pbParsed = await parseDraftBuffer(pageBreakDocx, 'page-breaks.docx');
    assert.equal(pbParsed.chapters.length, 2);
    assert.equal(pbParsed.chapters[0].title, 'CHAPTER I');
    assert.equal(pbParsed.chapters[1].title, 'THE HARBOUR');
    assert.equal(pbParsed.chapters[1].text, 'Second chapter body prose after page break.');

    const emptyDocx = buildSampleDocx({ bodyXml: '' });
    const emptyParsed = await parseDraftBuffer(emptyDocx, 'blank-draft.docx');
    assert.equal(emptyParsed.title, 'Blank Draft');
    assert.equal(emptyParsed.chapters.length, 1);
    assert.equal(emptyParsed.chapters[0].words, 0);
  });

  await check('Word (.docx) preserves w:moveTo, w:fldSimple, w:txbxContent, word/endnotes.xml, numeric entities, and emits warnings', async () => {
    const complexDocx = buildSampleDocx({
      endnotesXml: `<?xml version="1.0" encoding="UTF-8"?>
<w:endnotes xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
  <w:endnote w:type="separator" w:id="-1"><w:p><w:r><w:separator/></w:r></w:p></w:endnote>
  <w:endnote w:id="1"><w:p><w:r><w:endnoteRef/></w:r><w:r><w:t xml:space="preserve"> Endnote explanation.</w:t></w:r></w:p></w:endnote>
</w:endnotes>`,
      extra: {
        'word/comments.xml': `<?xml version="1.0" encoding="UTF-8"?><w:comments xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"/>`,
      },
      bodyXml: `
        <w:p>
          <w:r><w:t xml:space="preserve">Start. </w:t></w:r>
          <w:moveFrom w:id="9"><w:r><w:t>Removed origin.</w:t></w:r></w:moveFrom>
          <w:moveTo w:id="1"><w:r><w:t>This sentence was dragged here.</w:t></w:r></w:moveTo>
        </w:p>
        <w:p>
          <w:r><w:t xml:space="preserve">Dated </w:t></w:r>
          <w:fldSimple w:instr="DATE"><w:r><w:t>May 3</w:t></w:r></w:fldSimple>
          <w:r><w:endnoteReference w:id="1"/></w:r>
        </w:p>
        <w:p><w:r><w:t>It&#8217;s &#x2014; done and literal &amp;#8217; kept.</w:t></w:r></w:p>
        <w:p><w:r><w:drawing><wps:txbx xmlns:wps="http://schemas.microsoft.com/office/word/2010/wordprocessingShape"><w:txbxContent><w:p><w:r><w:t>Callout inside text box.</w:t></w:r></w:p></w:txbxContent></wps:txbx></w:drawing></w:r></w:p>
        <w:p><w:r><w:drawing><a:blip xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"/></w:drawing></w:r></w:p>
        <w:tbl><w:tr><w:tc><w:p><w:r><w:t>Col A</w:t></w:r></w:p></w:tc><w:tc><w:p><w:r><w:t>Col B</w:t></w:r></w:p></w:tc></w:tr></w:tbl>
      `,
    });

    const parsed = await parseDraftBuffer(complexDocx, 'tracked.docx');
    const text = parsed.chapters[0].text;
    assert.ok(text.includes('Start. This sentence was dragged here.'), `Missing moveTo text: ${text}`);
    assert.ok(!text.includes('Removed origin.'), 'moveFrom text should be skipped');
    assert.ok(text.includes('Dated May 3[^1]'), `Missing fldSimple or endnote ref: ${text}`);
    assert.ok(text.includes('[^1]: Endnote explanation.'), `Missing endnote body: ${text}`);
    assert.ok(text.includes('It\u2019s \u2014 done and literal &#8217; kept.'), `Numeric entity decode failed: ${text}`);
    assert.ok(text.includes('Callout inside text box.'), `Missing text box content: ${text}`);
    assert.ok(text.includes('Col A | Col B'), `Missing table content: ${text}`);
    assert.ok(parsed.warnings.some((w) => /comment/i.test(w)), `Missing comments warning: ${parsed.warnings}`);
    assert.ok(parsed.warnings.some((w) => /^A picture could not/.test(w)), `Missing picture warning: ${parsed.warnings}`);
    assert.ok(parsed.warnings.some((w) => /text box/i.test(w)), `Missing text box warning: ${parsed.warnings}`);
    assert.ok(parsed.chapters.some((c) => c.text.includes('| Col A | Col B |')), 'Missing table');
  });

  await check('Word (.docx): an equation is written out in a line, in a paragraph as in a table, and what a cell cannot keep is said', async () => {
    const r = (t) => `<m:r><m:t>${t}</m:t></m:r>`, math = (x) => `<m:oMath xmlns:m="http://schemas.openxmlformats.org/officeDocument/2006/math">${x}</m:oMath>`, cell = (x) => `<w:tc><w:p>${x}</w:p></w:tc>`, words = (t) => `<w:r><w:t xml:space="preserve">${t}</w:t></w:r>`;
    const square = `${r('E=m')}<m:sSup><m:e>${r('c')}</m:e><m:sup>${r('2')}</m:sup></m:sSup>`, half = `<m:f><m:num>${r('a_1*b')}</m:num><m:den>${r('2')}</m:den></m:f>`, sum = `<m:nary><m:naryPr><m:chr m:val="∑"/></m:naryPr><m:sub>${r('i=0')}</m:sub><m:sup>${r('n')}</m:sup><m:e>${r('a_i')}</m:e></m:nary>`, size = `<m:d><m:dPr><m:begChr m:val="|"/><m:endChr m:val="|"/></m:dPr><m:e>${r('x')}</m:e></m:d>`;
    const picture = '<w:r><w:drawing><a:blip xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"/></w:drawing></w:r>';
    const parsed = await parseDraftBuffer(buildSampleDocx({ bodyXml: `<w:p>${words('He wrote ')}${math(square)}${words(' and left, and ')}${math(sum)}${words(' of _course_.')}</w:p><w:p><m:oMathPara xmlns:m="http://schemas.openxmlformats.org/officeDocument/2006/math">${math(half)}</m:oMathPara></w:p><w:tbl><w:tr>${cell(words('Energy'))}${cell(math(square))}</w:tr><w:tr>${cell(words('Size') + picture)}${cell(math(size))}</w:tr></w:tbl>` }), 'equations.docx'), text = parsed.chapters[0].text;
    for (const x of ['He wrote E=mc^2 and left, and ∑\\_(i=0)^n a_i of \\_course\\_.', '\n\n(a_1\\*b)/2\n\n', '| Energy | E=mc^2 |', '| Size | \\|x\\| |']) assert.ok(text.includes(x), `${x} in: ${text}`);
    assert.deepEqual(parsed.warnings.filter((w) => /equation|picture|table/i.test(w)).sort(), ['A picture could not be brought in.', 'Equations were written out as plain text.']);
  });

  await check('Word (.docx): what an equation says goes out as it came in, with Greek letters, brackets and bars; one in a footnote is said too', async () => {
    const math = (...t) => `<m:oMath xmlns:m="http://schemas.openxmlformats.org/officeDocument/2006/math">${t.map((x) => `<m:r><m:t>${x}</m:t></m:r>`).join('')}</m:oMath>`, words = (t) => `<w:r><w:t xml:space="preserve">${t}</w:t></w:r>`, said = 'Equations were written out as plain text.';
    const put = [['', 'α_1 + β_(n+1)'], ['', 'α_1 + β_γ'], ['When ', 'α_0', ' tends to ', 'lim_(n→∞)a_n', '.'], ['', '𝑥_1 + 𝑦_2 = x̄_3 + ȳ_4'], ['', 'б_1 и б_2'], ['', '[1, 0; 0, 1](x)'], ['', '| x | = 1']];
    const parsed = await parseDraftBuffer(buildSampleDocx({ bodyXml: put.map((line) => `<w:p>${line.map((x, i) => (i % 2 ? math(x) : x && words(x))).join('')}</w:p>`).join('') + `<w:p>${math('OLD').replace('<m:r>', '<w:del w:id="1"><m:r>').replace('</m:r>', '</m:r></w:del><m:r><m:t>NEW</m:t></m:r>')}</w:p><w:p><mc:AlternateContent xmlns:mc="http://schemas.openxmlformats.org/markup-compatibility/2006"><mc:Choice Requires="wps">${math('c=d')}</mc:Choice><mc:Fallback>${math('e=f')}</mc:Fallback></mc:AlternateContent></w:p>` }), 'signs.docx');
    const { blocks } = parseMarkdown(parsed.chapters[0].text); assert.deepEqual(blocks.map((b) => [b.type, b.inlines?.map((c) => c.type).join(), inlinesToPlainText(b.inlines || [])]), [...put.map((line) => line.join('')), 'NEW', 'c=d'].map((x) => ['paragraph', 'text', x.replace(/^\| /, '|')]));
    const note = await parseDraftBuffer(buildSampleDocx({ bodyXml: `<w:p>${words('A line.')}<w:r><w:footnoteReference w:id="2"/></w:r></w:p>`, footnotesXml: `<?xml version="1.0" encoding="UTF-8"?><w:footnotes xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:footnote w:id="2"><w:p>${words('From ')}${math('E=mc^2')}</w:p></w:footnote></w:footnotes>` }), 'note.docx');
    assert.ok(note.chapters[0].text.includes('From E=mc^2'), note.chapters[0].text); assert.ok(note.warnings.includes(said), 'said: ' + note.warnings);
  });

  await check('Word (.docx) preserves footnotes on Heading 1, formatted Heading 2 with footnotes, and Parts above Heading 2 chapters', async () => {
    const fnDocx = buildSampleDocx({
      footnotesXml: `<?xml version="1.0" encoding="UTF-8"?>
<w:footnotes xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
  <w:footnote w:id="1"><w:p><w:r><w:t>THE NOTE</w:t></w:r></w:p></w:footnote>
  <w:footnote w:id="2"><w:p><w:r><w:t>SUB NOTE</w:t></w:r></w:p></w:footnote>
</w:footnotes>`,
      bodyXml: `
        <w:p><w:pPr><w:pStyle w:val="Heading1"/></w:pPr><w:r><w:t>One</w:t></w:r><w:r><w:footnoteReference w:id="1"/></w:r></w:p>
        <w:p><w:r><w:t>body</w:t></w:r></w:p>
        <w:p><w:pPr><w:pStyle w:val="Heading2"/></w:pPr><w:r><w:rPr><w:i/></w:rPr><w:t>Subheading</w:t></w:r><w:r><w:footnoteReference w:id="2"/></w:r></w:p>
        <w:p><w:r><w:t>more</w:t></w:r></w:p>
      `,
    });
    const fnParsed = await parseDraftBuffer(fnDocx, 'heading-fn.docx');
    assert.equal(fnParsed.chapters.length, 1);
    assert.equal(fnParsed.chapters[0].title, 'One');
    assert.ok(fnParsed.chapters[0].text.includes('[^1]: THE NOTE'), `Heading 1 footnote lost: ${fnParsed.chapters[0].text}`);
    assert.ok(fnParsed.chapters[0].text.includes('## *Subheading*[^2]'), `Heading 2 italics/footnote ref lost: ${fnParsed.chapters[0].text}`);
    assert.ok(fnParsed.chapters[0].text.includes('[^2]: SUB NOTE'), `Heading 2 footnote body lost: ${fnParsed.chapters[0].text}`);

    const partsDocx = buildSampleDocx({
      bodyXml: `
        <w:p><w:pPr><w:pStyle w:val="Heading1"/></w:pPr><w:r><w:t>Part One</w:t></w:r></w:p>
        <w:p><w:pPr><w:pStyle w:val="Heading2"/></w:pPr><w:r><w:t>A</w:t></w:r></w:p>
        <w:p><w:r><w:t>x</w:t></w:r></w:p>
        <w:p><w:pPr><w:pStyle w:val="Heading2"/></w:pPr><w:r><w:t>B</w:t></w:r></w:p>
        <w:p><w:r><w:t>y</w:t></w:r></w:p>
        <w:p><w:pPr><w:pStyle w:val="Heading1"/></w:pPr><w:r><w:t>Part Two</w:t></w:r></w:p>
        <w:p><w:pPr><w:pStyle w:val="Heading2"/></w:pPr><w:r><w:t>C</w:t></w:r></w:p>
        <w:p><w:r><w:t>z</w:t></w:r></w:p>
      `,
    });
    const partsParsed = await parseDraftBuffer(partsDocx, 'parts.docx');
    assert.deepEqual(partsParsed.parts, [
      { n: 1, title: 'Part One' },
      { n: 2, title: 'Part Two' },
    ]);
    assert.equal(partsParsed.chapters.length, 3);
    assert.deepEqual(
      partsParsed.chapters.map((c) => ({ title: c.title, part: c.part, text: c.text })),
      [
        { title: 'A', part: 1, text: 'x' },
        { title: 'B', part: 1, text: 'y' },
        { title: 'C', part: 2, text: 'z' },
      ]
    );
  });

  // -------------------------------------------------------------------------
  // 2. Markdown (.md) tests
  // -------------------------------------------------------------------------
  const mdWithFrontMatterH2 = [
    '---',
    'title: "Notes on Tidal Clocks"',
    'subtitle: Field Essays',
    'author: Clara Fenwick',
    'kind: essay',
    '---',
    '',
    '# Notes on Tidal Clocks',
    '',
    '## I. Brass Gears',
    '',
    '"Straight quotes" and -- double hyphens -- stay untouched.[^1]',
    '',
    '> Blockquote stays verbatim.',
    '',
    '#',
    '',
    'After the scene break.',
    '',
    '[^1]: Footnote stays verbatim.',
    '',
    '## II. Spring Tides',
    '',
    '```sh',
    '# not a heading inside code fence',
    '```',
    '',
    'Final paragraph.',
  ].join('\n');

  const mdWithH1s = [
    '# First Crossing',
    '',
    'Prose in chapter one.',
    '',
    '# Second Crossing',
    '',
    'Prose in chapter two.',
  ].join('\n');

  await check('Markdown (.md) extracts YAML front matter, splits on ## under single top #, and preserves prose verbatim', async () => {
    const imported = await importDraftBuffer(archiveDir, Buffer.from(mdWithFrontMatterH2, 'utf8'), 'tidal-clocks.md');
    assert.equal(imported.manuscript.title, 'Notes on Tidal Clocks');
    assert.equal(imported.manuscript.subtitle, 'Field Essays');
    assert.equal(imported.manuscript.byline, 'Clara Fenwick');
    assert.equal(imported.manuscript.kind, 'essay');
    assert.equal(imported.chapters.length, 2);
    assert.equal(imported.chapters[0].title, 'I. Brass Gears');
    assert.equal(imported.chapters[1].title, 'II. Spring Tides');

    assert.ok(imported.chapters[0].text.includes('"Straight quotes" and -- double hyphens -- stay untouched.[^1]'));
    assert.ok(imported.chapters[0].text.includes('> Blockquote stays verbatim.'));
    assert.ok(imported.chapters[0].text.includes('\n\n#\n\n'));
    assert.ok(imported.chapters[0].text.includes('[^1]: Footnote stays verbatim.'));
    assert.ok(imported.chapters[1].text.includes('# not a heading inside code fence'));

    const diskText = await fs.readFile(
      safeResolve(archiveDir, 'manuscripts', imported.manuscript.id, imported.chapters[0].file),
      'utf8'
    );
    assert.equal(diskText, imported.chapters[0].text);
  });

  await check('Markdown (.md) keeps a line under a part title that is the author’s name', async () => {
    const md = '---\nauthor: Clara Fenwick\n---\n# The Salt Road\n\n# Part One\n\nClara Fenwick\n\n## Arrival\n\nThe lorries came.\n';
    const parsed = await parseDraftBuffer(Buffer.from(md), 'road.md');
    assert.deepEqual(parsed.chapters.map((c) => [c.title, c.text.trim()]), [['Opening', 'Clara Fenwick'], ['Arrival', 'The lorries came.']]);
  });

  await check('Markdown (.md) does not drop prose between opening --- rules and redistributes footnotes across split chapters', async () => {
    const ruleDraft = '---\n\nIt was a dark night.\n\n---\n\nSecond scene.\n';
    const ruleParsed = await parseDraftBuffer(Buffer.from(ruleDraft, 'utf8'), 'rules.md');
    assert.equal(ruleParsed.chapters.length, 1);
    assert.ok(ruleParsed.chapters[0].text.includes('It was a dark night.'), `Lost prose: ${ruleParsed.chapters[0].text}`);
    assert.ok(ruleParsed.chapters[0].text.includes('Second scene.'));

    const letterDraft = '---\nDear John: I am leaving.\n---\n\nSecond scene.\n';
    const letterParsed = await parseDraftBuffer(Buffer.from(letterDraft, 'utf8'), 'letter.md');
    assert.ok(letterParsed.chapters[0].text.includes('Dear John: I am leaving.'), `Lost letter line: ${letterParsed.chapters[0].text}`);

    const splitNotes = [
      '# One',
      '',
      'A claim.[^1]',
      '',
      '# Two',
      '',
      'More.[^2]',
      '',
      '[^1]: first note',
      '    continued first note',
      '[^2]: second note',
      '',
    ].join('\n');
    const notesParsed = await parseDraftBuffer(Buffer.from(splitNotes, 'utf8'), 'notes.md');
    assert.equal(notesParsed.chapters.length, 2);
    assert.ok(notesParsed.chapters[0].text.includes('A claim.[^1]'));
    assert.ok(notesParsed.chapters[0].text.includes('[^1]: first note\n    continued first note'), `Ch1 missing note 1:\n${notesParsed.chapters[0].text}`);
    assert.ok(!notesParsed.chapters[0].text.includes('[^2]:'), 'Ch1 should not contain note 2');
    assert.ok(notesParsed.chapters[1].text.includes('More.[^2]'));
    assert.ok(notesParsed.chapters[1].text.includes('[^2]: second note'), `Ch2 missing note 2:\n${notesParsed.chapters[1].text}`);
    assert.ok(!notesParsed.chapters[1].text.includes('[^1]:'), 'Ch2 should not contain note 1');
  });

  await check('Markdown (.md) supports H1 split, explicit h1/h2 splitMode, and splitMode: none', async () => {
    const h1Auto = await parseDraftBuffer(Buffer.from(mdWithH1s, 'utf8'), 'crossings.markdown');
    assert.equal(h1Auto.chapters.length, 2);
    assert.equal(h1Auto.chapters[0].title, 'First Crossing');
    assert.equal(h1Auto.chapters[1].title, 'Second Crossing');

    const h1Forced = await parseDraftBuffer(Buffer.from(mdWithFrontMatterH2, 'utf8'), 'tidal.md', { splitMode: 'h1' });
    assert.equal(h1Forced.chapters.length, 1);
    assert.equal(h1Forced.chapters[0].title, 'Notes on Tidal Clocks');
    assert.ok(h1Forced.chapters[0].text.includes('## I. Brass Gears'));
    assert.ok(h1Forced.chapters[0].text.includes('## II. Spring Tides'));

    const noneMode = await parseDraftBuffer(Buffer.from(mdWithH1s, 'utf8'), 'crossings.md', { splitMode: 'none' });
    assert.equal(noneMode.chapters.length, 1);
    assert.ok(noneMode.chapters[0].text.includes('# First Crossing'));
    assert.ok(noneMode.chapters[0].text.includes('# Second Crossing'));
  });

  // -------------------------------------------------------------------------
  // 3. Plain text (.txt) & non-UTF-8 encoding tests
  // -------------------------------------------------------------------------
  await check('Plain text (.txt) strips BOM, normalizes CRLF, splits cleanly, preserves one-line preambles, and ignores prose starting with Book one:', async () => {
    const chapterTxt = '\uFEFFPart One: Coast\r\n\r\nChapter 1\r\nThe boat grounded at dusk.\r\n\r\nCHAPTER II: The Harbour\r\nThe harbour master kept no clock.\r\n';
    const parsed = await parseDraftBuffer(Buffer.from(chapterTxt, 'utf8'), 'salt-ledger.txt');
    assert.equal(parsed.title, 'Salt Ledger');
    assert.deepEqual(parsed.parts, [{ n: 1, title: 'Part One: Coast' }]);
    assert.equal(parsed.chapters.length, 2);
    assert.equal(parsed.chapters[0].title, 'Chapter 1');
    assert.equal(parsed.chapters[0].text, 'The boat grounded at dusk.');
    assert.equal(parsed.chapters[1].title, 'CHAPTER II: The Harbour');
    assert.equal(parsed.chapters[1].text, 'The harbour master kept no clock.');

    // One-line preamble preserved both WITH and WITHOUT options.title
    const dedWithTitle = await parseDraftBuffer(
      Buffer.from('For my mother\n\nChapter 1\n\nfoo', 'utf8'),
      'a.txt',
      { title: 'My Novel' }
    );
    assert.equal(dedWithTitle.title, 'My Novel');
    assert.equal(dedWithTitle.chapters.length, 2);
    assert.equal(dedWithTitle.chapters[0].text, 'For my mother');
    assert.equal(dedWithTitle.chapters[1].title, 'Chapter 1');
    assert.equal(dedWithTitle.chapters[1].text, 'foo');

    const dedNoTitle = await parseDraftBuffer(
      Buffer.from('For my mother\n\nChapter 1\n\nfoo', 'utf8'),
      'my-book.txt'
    );
    assert.equal(dedNoTitle.title, 'My Book');
    assert.equal(dedNoTitle.chapters.length, 2);
    assert.equal(dedNoTitle.chapters[0].text, 'For my mother');

    // Prose sentence starting with "Book one:" must NOT be turned into a Part
    const falsePartTxt = 'Intro.\n\nChapter 1\n\nfoo\n\nBook one: the letters were gone, and nobody knew.\n\nmore text';
    const falsePartParsed = await parseDraftBuffer(Buffer.from(falsePartTxt, 'utf8'), 'prose.txt');
    assert.deepEqual(falsePartParsed.parts, []);
    assert.equal(falsePartParsed.chapters.length, 2);
    assert.ok(
      falsePartParsed.chapters[1].text.includes('Book one: the letters were gone, and nobody knew.'),
      `False part detection dropped prose: ${falsePartParsed.chapters[1].text}`
    );

    const ffTxt = 'First Section\n\nMorning fog rolled over the quay.\fSecond Section\n\nEvening rain cleared the stones.';
    const ffParsed = await parseDraftBuffer(Buffer.from(ffTxt, 'utf8'), 'form-feeds.txt');
    assert.equal(ffParsed.chapters.length, 2);
    assert.equal(ffParsed.chapters[0].title, 'First Section');
    assert.equal(ffParsed.chapters[0].text, 'Morning fog rolled over the quay.');
    assert.equal(ffParsed.chapters[1].title, 'Second Section');
    assert.equal(ffParsed.chapters[1].text, 'Evening rain cleared the stones.');

    const eqTxt = 'Opening Scene\n\nFirst passage.\n\n===\n\nNext Scene\n\nSecond passage.';
    const eqParsed = await parseDraftBuffer(Buffer.from(eqTxt, 'utf8'), 'dividers.txt');
    assert.equal(eqParsed.chapters.length, 2);
    assert.equal(eqParsed.chapters[0].text, 'First passage.');
    assert.equal(eqParsed.chapters[1].text, 'Second passage.');

    const romanTxt = 'I.\n\nFirst part prose.\n\nII.\n\nSecond part prose.';
    const romanParsed = await parseDraftBuffer(Buffer.from(romanTxt, 'utf8'), 'roman.txt');
    assert.equal(romanParsed.chapters.length, 2);
    assert.equal(romanParsed.chapters[0].title, 'I.');
    assert.equal(romanParsed.chapters[1].title, 'II.');

    const plainTxt = 'Just a single paragraph with no headings at all.\n\nAnd a second paragraph.';
    const plainParsed = await parseDraftBuffer(Buffer.from(plainTxt, 'utf8'), 'quiet-note.txt');
    assert.equal(plainParsed.title, 'Quiet Note');
    assert.equal(plainParsed.chapters.length, 1);
    assert.equal(plainParsed.chapters[0].text, plainTxt);
  });

  await check('Plain text and Markdown decode Windows-1252 and UTF-16 LE/BE cleanly without corruption', async () => {
    const win1252 = Buffer.from('Caf\xe9 \x93quoted\x94', 'latin1');
    const cpParsed = await parseDraftBuffer(win1252, 'win.txt');
    assert.equal(cpParsed.chapters[0].text, 'Caf\u00E9 \u201Cquoted\u201D');
    assert.ok(cpParsed.warnings.some((w) => /Windows-1252/i.test(w)));

    const utf16leBom = Buffer.from('\ufeffHello there.', 'utf16le');
    const leParsed = await parseDraftBuffer(utf16leBom, 'le.txt');
    assert.equal(leParsed.chapters[0].text, 'Hello there.');

    const utf16leNoBom = Buffer.from('# Chapter 1\n\nNo BOM text.', 'utf16le');
    const leMdParsed = await parseDraftBuffer(utf16leNoBom, 'nobom.md');
    assert.equal(leMdParsed.chapters[0].title, 'Chapter 1');
    assert.equal(leMdParsed.chapters[0].text, 'No BOM text.');

    // UTF-16 BE with BOM
    const beBytes = Buffer.from('\ufeffBE prose.', 'utf16le');
    for (let i = 0; i < beBytes.length; i += 2) {
      const tmp = beBytes[i];
      beBytes[i] = beBytes[i + 1];
      beBytes[i + 1] = tmp;
    }
    const beParsed = await parseDraftBuffer(beBytes, 'be.txt');
    assert.equal(beParsed.chapters[0].text, 'BE prose.');
  });

  // -------------------------------------------------------------------------
  // 4. Scrivener (.scriv folder AND .scriv.zip) + RTF tests
  // -------------------------------------------------------------------------
  await check('rtfToMarkdown handles formatting, escapes, Scrivener markers, and RTF footnotes', async () => {
    const rtf = [
      '{\\rtf1\\ansi\\ansicpg1252\\cocoartf2761',
      '{\\fonttbl\\f0\\froman\\fcharset0 Palatino-Roman;}',
      '{\\colortbl;\\red255\\green255\\blue255;}',
      '{\\*\\expandedcolortbl;;}',
      '{\\stylesheet{\\s0 Normal;}}',
      '{\\info{\\author Hidden Author}}',
      '{\\header Running Header Ignored}',
      '\\pard\\f0\\fs24 \\cf0',
      "\\'93Salt,\\'94 they said\\emdash \\i never\\i0  forgetting \\b caf\\u233?s\\b0  or \\ldblquote bright\\rdblquote  \\lquote dawn\\rquote \\endash \\'85\\par",
      'Second paragraph with \\u-257?\\u8212?dash and {\\b\\i both} styles.\\par',
      '}',
    ].join('\n');

    const md = rtfToMarkdown(rtf);
    assert.ok(!md.includes('Palatino-Roman'), 'fonttbl leaked');
    assert.ok(!md.includes('Hidden Author'), 'info group leaked');
    assert.ok(!md.includes('Running Header Ignored'), 'header group leaked');
    assert.ok(md.includes('\u201CSalt,\u201D they said\u2014*never* forgetting **caf\u00E9s** or \u201Cbright\u201D \u2018dawn\u2019\u2013\u2026'), `Got:\n${md}`);
    assert.ok(md.includes('Second paragraph with \uFEFF\u2014dash and ***both*** styles.'), `Got:\n${md}`);

    // Scrivener style markers and inline Scrv_fn footnotes
    const scrivMarkerRtf = '{\\rtf1 <$Scr_Ps::0>He left.<!$Scr_Ps::0>\\{\\\\Scrv_fn=A footnote.\\\\Scrv_fn\\}\\par}';
    const scrivMd = rtfToMarkdown(scrivMarkerRtf);
    assert.equal(scrivMd, 'He left.[^1]\n\n[^1]: A footnote.');

    // Standard RTF {\footnote ...} and {\*\footnote ...}
    const rtfFn = '{\\rtf1 Body text{\\footnote \\chftn First RTF note.} and more{\\*\\footnote \\pard Second RTF note.} end.\\par}';
    const rtfFnMd = rtfToMarkdown(rtfFn);
    assert.equal(rtfFnMd, 'Body text[^1] and more[^2] end.\n\n[^1]: First RTF note.\n\n[^2]: Second RTF note.');
  });

  const scrivxXml = `<?xml version="1.0" encoding="UTF-8"?>
<ScrivenerProject Identifier="PROJ-1" Version="2.0">
  <Binder>
    <BinderItem UUID="DRAFT-ROOT" Type="DraftFolder">
      <Title>Draft</Title>
      <Children>
        <BinderItem UUID="PART-1" Type="Folder">
          <Title>Part I: The Coast</Title>
          <Children>
            <BinderItem UUID="CH-1" Type="Text">
              <Title>Benchmarks</Title>
              <MetaData><IncludeInCompile>Yes</IncludeInCompile></MetaData>
            </BinderItem>
            <BinderItem UUID="CH-2" Type="Text">
              <Title>High Water</Title>
              <MetaData><IncludeInCompile>Yes</IncludeInCompile></MetaData>
            </BinderItem>
            <BinderItem UUID="SKIP-ME" Type="Text">
              <Title>Cut Scene</Title>
              <MetaData><IncludeInCompile>No</IncludeInCompile></MetaData>
            </BinderItem>
          </Children>
        </BinderItem>
        <BinderItem UUID="PART-2" Type="Folder">
          <Title>Part II: Inland</Title>
          <Children>
            <BinderItem UUID="CH-3" Type="Folder">
              <Title>The Quarry</Title>
              <Children>
                <BinderItem UUID="SC-1" Type="Text">
                  <Title>Morning</Title>
                </BinderItem>
                <BinderItem UUID="SC-2" Type="Text">
                  <Title>Dusk</Title>
                </BinderItem>
              </Children>
            </BinderItem>
          </Children>
        </BinderItem>
      </Children>
    </BinderItem>
    <BinderItem UUID="RESEARCH-ROOT" Type="ResearchFolder">
      <Title>Research</Title>
      <Children>
        <BinderItem UUID="RES-1" Type="Text"><Title>Should Not Import</Title></BinderItem>
      </Children>
    </BinderItem>
  </Binder>
</ScrivenerProject>`;

  const rtfCh1 = `{\\rtf1\\ansi\\ansicpg1252{\\fonttbl\\f0 Times;}{\\colortbl;\\red0\\green0\\blue0;}\\pard \\'93Cut into granite,\\'94 \\i they noted\\i0 \\emdash at \\b dawn\\b0 .\\par}`;
  const rtfCh2 = `{\\rtf1\\ansi\\ansicpg1252\\pard Water rose past the \\u233?cluse.\\par}`;
  const rtfSc1 = `{\\rtf1\\ansi\\ansicpg1252\\pard Limestone dust in the morning air.\\par}`;
  const rtfSc2 = `{\\rtf1\\ansi\\ansicpg1252\\pard Shadows filled the pit at dusk.\\par}`;

  const scrivDir = path.join(tmpDir, 'Harbour Study.scriv');
  await fs.mkdir(path.join(scrivDir, 'Files', 'Data', 'CH-1'), { recursive: true });
  await fs.mkdir(path.join(scrivDir, 'Files', 'Data', 'CH-2'), { recursive: true });
  await fs.mkdir(path.join(scrivDir, 'Files', 'Data', 'SC-1'), { recursive: true });
  await fs.mkdir(path.join(scrivDir, 'Files', 'Data', 'SC-2'), { recursive: true });
  await fs.writeFile(path.join(scrivDir, 'Harbour Study.scrivx'), scrivxXml, 'utf8');
  await fs.writeFile(path.join(scrivDir, 'Files', 'Data', 'CH-1', 'content.rtf'), rtfCh1, 'utf8');
  await fs.writeFile(path.join(scrivDir, 'Files', 'Data', 'CH-1', 'synopsis.txt'), 'Opening survey at the quay.', 'utf8');
  await fs.writeFile(path.join(scrivDir, 'Files', 'Data', 'CH-2', 'content.rtf'), rtfCh2, 'utf8');
  await fs.writeFile(path.join(scrivDir, 'Files', 'Data', 'SC-1', 'content.rtf'), rtfSc1, 'utf8');
  await fs.writeFile(path.join(scrivDir, 'Files', 'Data', 'SC-2', 'content.rtf'), rtfSc2, 'utf8');

  await check('Scrivener 3 (.scriv directory) imports nested folders as parts/chapters with RTF formatting and synopsis', async () => {
    const imported = await importDraftPath(archiveDir, scrivDir);
    assert.equal(imported.manuscript.title, 'Harbour Study');
    assert.deepEqual(imported.manuscript.parts, [
      { n: 1, title: 'Part I: The Coast' },
      { n: 2, title: 'Part II: Inland' },
    ]);
    assert.equal(imported.chapters.length, 3);
    assert.equal(imported.chapters[0].title, 'Benchmarks');
    assert.equal(imported.chapters[0].part, 1);
    assert.equal(imported.chapters[0].summary, 'Opening survey at the quay.');
    assert.equal(imported.chapters[0].text, '\u201CCut into granite,\u201D *they noted*\u2014at **dawn**.');
    assert.equal(imported.chapters[1].title, 'High Water');
    assert.equal(imported.chapters[1].part, 1);
    assert.equal(imported.chapters[1].text, 'Water rose past the \u00E9cluse.');
    assert.equal(imported.chapters[2].title, 'The Quarry');
    assert.equal(imported.chapters[2].part, 2);
    assert.equal(imported.chapters[2].text, 'Limestone dust in the morning air.\n\n***\n\nShadows filled the pit at dusk.');

    const archive = await loadArchive(archiveDir);
    const loaded = archive.manuscripts.find((m) => m.id === imported.manuscript.id);
    assert.ok(loaded);
    assert.equal(loaded.parts.length, 2);
    assert.equal(loaded.chapters.length, 3);
  });

  await check('Scrivener standard novel layout (Chapter folder > scenes) joins scenes into one chapter, plus zipped & v2 layouts', async () => {
    const standardNovelScrivx = `<?xml version="1.0" encoding="UTF-8"?>
<ScrivenerProject Version="2.0">
  <Binder>
    <BinderItem UUID="DRAFT" Type="DraftFolder">
      <Title>Manuscript</Title>
      <Children>
        <BinderItem UUID="F-CH1" Type="Folder">
          <Title>Chapter 1</Title>
          <Children>
            <BinderItem UUID="S-1" Type="Text"><Title>Scene One</Title></BinderItem>
            <BinderItem UUID="S-2" Type="Text"><Title>Scene Two</Title></BinderItem>
          </Children>
        </BinderItem>
        <BinderItem UUID="F-CH2" Type="Folder">
          <Title>Chapter 2</Title>
          <Children>
            <BinderItem UUID="S-3" Type="Text"><Title>Scene Three</Title></BinderItem>
          </Children>
        </BinderItem>
      </Children>
    </BinderItem>
  </Binder>
</ScrivenerProject>`;

    const standardZip = buildZipBuffer({
      'Standard Novel.scriv/Standard Novel.scrivx': standardNovelScrivx,
      'Standard Novel.scriv/Files/Data/S-1/content.rtf': '{\\rtf1\\ansi Scene one prose.\\par}',
      'Standard Novel.scriv/Files/Data/S-2/content.rtf': '{\\rtf1\\ansi Scene two prose.\\par}',
      'Standard Novel.scriv/Files/Data/S-3/content.rtf': '{\\rtf1\\ansi Scene three prose.\\par}',
    });

    const parsedStd = await parseDraftBuffer(standardZip, 'Standard Novel.scriv.zip');
    assert.deepEqual(parsedStd.parts, []);
    assert.equal(parsedStd.chapters.length, 2);
    assert.equal(parsedStd.chapters[0].title, 'Chapter 1');
    assert.equal(parsedStd.chapters[0].text, 'Scene one prose.\n\n***\n\nScene two prose.');
    assert.equal(parsedStd.chapters[1].title, 'Chapter 2');
    assert.equal(parsedStd.chapters[1].text, 'Scene three prose.');

    const scrivZip = buildZipBuffer({
      'Harbour Study.scriv/Harbour Study.scrivx': scrivxXml,
      'Harbour Study.scriv/Files/Data/CH-1/content.rtf': rtfCh1,
      'Harbour Study.scriv/Files/Data/CH-2/content.rtf': rtfCh2,
      'Harbour Study.scriv/Files/Data/SC-1/content.rtf': rtfSc1,
      'Harbour Study.scriv/Files/Data/SC-2/content.rtf': rtfSc2,
    });
    const parsedZip = await parseDraftBuffer(scrivZip, 'Harbour Study.scriv.zip');
    assert.equal(parsedZip.title, 'Harbour Study');
    assert.equal(parsedZip.parts.length, 2);
    assert.equal(parsedZip.chapters.length, 3);
    assert.equal(parsedZip.chapters[0].text, '\u201CCut into granite,\u201D *they noted*\u2014at **dawn**.');

    // Scrivener 2 layout
    const scriv2Xml = `<?xml version="1.0" encoding="UTF-8"?>
<ScrivenerProject Version="1.0">
  <Binder>
    <BinderItem ID="0" Type="DraftFolder">
      <Title>Manuscript</Title>
      <Children>
        <BinderItem ID="7" Type="Text"><Title>Legacy Chapter</Title></BinderItem>
      </Children>
    </BinderItem>
  </Binder>
</ScrivenerProject>`;
    const scriv2Zip = buildZipBuffer({
      'Old Novel.scriv/Old Novel.scrivx': scriv2Xml,
      'Old Novel.scriv/Files/Docs/7.rtf': '{\\rtf1\\ansi\\pard Legacy Scrivener 2 prose.\\par}',
    });
    const parsedV2 = await parseDraftBuffer(scriv2Zip, 'Old Novel.zip');
    assert.equal(parsedV2.title, 'Old Novel');
    assert.equal(parsedV2.chapters.length, 1);
    assert.equal(parsedV2.chapters[0].title, 'Legacy Chapter');
    assert.equal(parsedV2.chapters[0].text, 'Legacy Scrivener 2 prose.');
  });

  // -------------------------------------------------------------------------
  // 5. Concurrent duplicate imports & two-step preview/commit
  // -------------------------------------------------------------------------
  await check('Concurrent imports of the same title allocate distinct ids and preserve both drafts', async () => {
    const raceDir = path.join(tmpDir, 'race-archive');
    await ensureArchiveLayout(raceDir);

    const results = await Promise.all(
      ['FIRST', 'SECOND', 'THIRD'].map((body) =>
        importDraftBuffer(raceDir, Buffer.from(body, 'utf8'), 'draft.txt')
      )
    );
    const ids = results.map((r) => r.manuscript.id).sort();
    assert.deepEqual(ids, ['ms-draft', 'ms-draft-2', 'ms-draft-3']);

    const archive = await loadArchive(raceDir);
    const texts = archive.manuscripts.map((m) => m.chapters[0].rawText).sort();
    assert.deepEqual(texts, ['FIRST', 'SECOND', 'THIRD']);
  });

  await check('previewDraftBuffer/previewDraftPath do not write to disk and commitDraftSplit persists edited order and byline', async () => {
    const previewArchive = path.join(tmpDir, 'preview-archive');
    await ensureArchiveLayout(previewArchive);

    const sampleMd = '# Alpha\n\nFirst opening words here.\n\n# Beta\n\nSecond opening words here.\n';
    const preview = await previewDraftBuffer(Buffer.from(sampleMd, 'utf8'), 'sample.md', {
      title: 'Preview Title',
      byline: 'A. Writer',
    });

    assert.equal(preview.title, 'Preview Title');
    assert.equal(preview.byline, 'A. Writer');
    assert.equal(preview.chapters.length, 2);
    assert.equal(preview.chapters[0].firstWords, 'First opening words here.');
    assert.equal(preview.chapters[1].firstWords, 'Second opening words here.');
    assert.ok(Array.isArray(preview.warnings));

    // Confirm nothing was written to previewArchive
    const beforeCommit = await loadArchive(previewArchive);
    assert.equal(beforeCommit.manuscripts.length, 0);

    // previewDraftPath also works on a .scriv folder without writing
    const pathPreview = await previewDraftPath(scrivDir);
    assert.equal(pathPreview.chapters.length, 3);
    assert.ok(pathPreview.chapters[0].firstWords.includes('Cut into granite'));
    assert.ok(pathPreview.warnings.some((w) => /excluded from compile/i.test(w)));

    // Commit a user-reordered and renamed split
    const committed = await commitDraftSplit(previewArchive, {
      title: 'Edited Title',
      subtitle: 'Revised Subtitle',
      byline: 'B. Author',
      kind: 'essay',
      parts: [{ n: 1, title: 'Part One' }],
      chapters: [
        { title: 'Beta First', part: 1, text: preview.chapters[1].text },
        { title: 'Alpha Second', part: 1, text: preview.chapters[0].text },
      ],
    });

    assert.equal(committed.manuscript.id, 'ms-edited-title');
    assert.equal(committed.manuscript.byline, 'B. Author');
    assert.equal(committed.manuscript.kind, 'essay');
    assert.deepEqual(
      committed.chapters.map((c) => ({ n: c.n, title: c.title, text: c.text })),
      [
        { n: 1, title: 'Beta First', text: 'Second opening words here.' },
        { n: 2, title: 'Alpha Second', text: 'First opening words here.' },
      ]
    );

    const onDiskMeta = JSON.parse(
      await fs.readFile(safeResolve(previewArchive, 'manuscripts', 'ms-edited-title', 'manuscript.json'), 'utf8')
    );
    assert.equal(onDiskMeta.byline, 'B. Author');

    const afterCommit = await loadArchive(previewArchive);
    assert.equal(afterCommit.manuscripts.length, 1);
    assert.equal(afterCommit.manuscripts[0].chapters[0].title, 'Beta First');
    assert.equal(afterCommit.manuscripts[0].chapters[1].title, 'Alpha Second');
  });

  // -------------------------------------------------------------------------
  // 5b. Re-review edge cases (A through I + Word Markdown escaping)
  // -------------------------------------------------------------------------
  await check('Markdown footnotes numbered per chapter (A), lazy continuation (E), heading footnotes (F), and epistolary Date: rule (D)', async () => {
    // A: per-chapter [^1] in ch1 and [^1] in ch2
    const perChapter = '# One\n\nA.[^1]\n\n[^1]: NOTE ONE\n\n# Two\n\nB.[^1]\n\n[^1]: NOTE TWO\n';
    const parsedA = await parseDraftBuffer(Buffer.from(perChapter, 'utf8'), 'per-chapter.md');
    assert.equal(parsedA.chapters.length, 2);
    assert.ok(parsedA.chapters[0].text.includes('[^1]: NOTE ONE'), `Ch1 missing NOTE ONE: ${parsedA.chapters[0].text}`);
    assert.ok(!parsedA.chapters[0].text.includes('NOTE TWO'));
    assert.ok(parsedA.chapters[1].text.includes('[^1]: NOTE TWO'), `Ch2 missing NOTE TWO: ${parsedA.chapters[1].text}`);
    assert.ok(!parsedA.chapters[1].text.includes('NOTE ONE'));

    // D: epistolary opening between --- rules
    const epistolary = '---\nDate: the third of May\n---\n\nrest\n';
    const parsedD = await parseDraftBuffer(Buffer.from(epistolary, 'utf8'), 'letter.md');
    assert.ok(parsedD.chapters[0].text.includes('Date: the third of May'), `Epistolary Date lost: ${parsedD.chapters[0].text}`);
    assert.ok(parsedD.chapters[0].text.includes('rest'));

    // E: unindented lazy continuation line on footnote
    const lazyFn = '# One\n\nA.[^1]\n\n# Two\n\nB.\n\n[^1]: first line\nsecond lazy line\n';
    const parsedE = await parseDraftBuffer(Buffer.from(lazyFn, 'utf8'), 'lazy.md');
    assert.equal(parsedE.chapters.length, 2);
    assert.ok(parsedE.chapters[0].text.includes('[^1]: first line\nsecond lazy line'), `Lazy line lost: ${parsedE.chapters[0].text}`);
    assert.equal(parsedE.chapters[1].text, 'B.');

    // F: footnote on Markdown chapter heading
    const headingFn = '# One[^1]\n\nbody\n\n# Two\n\nmore\n\n[^1]: HEADING NOTE\n';
    const parsedF = await parseDraftBuffer(Buffer.from(headingFn, 'utf8'), 'heading-fn.md');
    assert.equal(parsedF.chapters.length, 2);
    assert.equal(parsedF.chapters[0].title, 'One');
    assert.ok(parsedF.chapters[0].text.includes('[^1]: HEADING NOTE'), `Heading note orphaned: ${parsedF.chapters[0].text}`);
    assert.equal(parsedF.chapters[1].text, 'more');
  });

  await check('Word footnotes in tables, on Part headings, on Title (C), Prologue beside Parts (H), and Markdown escaping in body paragraphs', async () => {
    const fnXml = `<?xml version="1.0" encoding="UTF-8"?>
<w:footnotes xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
  <w:footnote w:id="1"><w:p><w:r><w:t>THE NOTE</w:t></w:r></w:p></w:footnote>
</w:footnotes>`;
    const R = '<w:r><w:footnoteReference w:id="1"/></w:r>';
    const pXml = (t, s) => `<w:p>${s ? `<w:pPr><w:pStyle w:val="${s}"/></w:pPr>` : ''}<w:r><w:t xml:space="preserve">${t}</w:t></w:r></w:p>`;
    const hpXml = (s, t) => `<w:p><w:pPr><w:pStyle w:val="${s}"/></w:pPr><w:r><w:t>${t}</w:t></w:r>${R}</w:p>`;

    // C1: Table footnote
    const tblDoc = buildSampleDocx({
      footnotesXml: fnXml,
      bodyXml: `<w:tbl><w:tr><w:tc><w:p><w:r><w:t>cell</w:t></w:r>${R}</w:p></w:tc></w:tr></w:tbl>`,
    });
    const parsedTbl = await parseDraftBuffer(tblDoc, 'tbl-fn.docx');
    assert.ok(parsedTbl.chapters[0].text.includes('cell[^1]') && parsedTbl.chapters[0].text.includes('[^1]: THE NOTE'), `Table fn lost: ${parsedTbl.chapters[0].text}`);

    // C2: Part heading footnote
    const partFnDoc = buildSampleDocx({
      footnotesXml: fnXml,
      bodyXml: hpXml('Heading1', 'Part One') + pXml('A', 'Heading2') + pXml('x'),
    });
    const parsedPartFn = await parseDraftBuffer(partFnDoc, 'part-fn.docx');
    assert.equal(parsedPartFn.parts.length, 1);
    assert.ok(parsedPartFn.chapters[0].text.includes('[^1]: THE NOTE'), `Part fn lost: ${parsedPartFn.chapters[0].text}`);

    // C3: Title footnote
    const titleFnDoc = buildSampleDocx({
      footnotesXml: fnXml,
      bodyXml: hpXml('Title', 'My Book') + pXml('x'),
    });
    const parsedTitleFn = await parseDraftBuffer(titleFnDoc, 'title-fn.docx');
    assert.equal(parsedTitleFn.title, 'My Book');
    assert.ok(parsedTitleFn.chapters[0].text.includes('[^1]: THE NOTE'), `Title fn lost: ${parsedTitleFn.chapters[0].text}`);

    // H: Prologue beside Parts in BOTH Word and Markdown
    const proDoc = buildSampleDocx({
      bodyXml:
        pXml('Prologue', 'Heading1') + pXml('pro') +
        pXml('Part One', 'Heading1') + pXml('A', 'Heading2') + pXml('x') + pXml('B', 'Heading2') + pXml('y') +
        pXml('Part Two', 'Heading1') + pXml('C', 'Heading2') + pXml('z') +
        pXml('Epilogue', 'Heading1') + pXml('epi'),
    });
    const parsedProDoc = await parseDraftBuffer(proDoc, 'pro-parts.docx');
    assert.deepEqual(parsedProDoc.parts, [{ n: 1, title: 'Part One' }, { n: 2, title: 'Part Two' }]);
    assert.deepEqual(
      parsedProDoc.chapters.map((c) => [c.title, c.part, c.text]),
      [
        ['Prologue', 1, 'pro'],
        ['A', 1, 'x'],
        ['B', 1, 'y'],
        ['C', 2, 'z'],
        ['Epilogue', 2, 'epi'],
      ]
    );

    const proMd = '# Prologue\n\npro\n\n# Part One\n\n## A\n\nx\n\n## B\n\ny\n\n# Part Two\n\n## C\n\nz\n';
    const parsedProMd = await parseDraftBuffer(Buffer.from(proMd, 'utf8'), 'pro-parts.md');
    assert.deepEqual(parsedProMd.parts, [{ n: 1, title: 'Part One' }, { n: 2, title: 'Part Two' }]);
    assert.deepEqual(
      parsedProMd.chapters.map((c) => [c.title, c.part, c.text]),
      [
        ['Prologue', 1, 'pro'],
        ['A', 1, 'x'],
        ['B', 1, 'y'],
        ['C', 2, 'z'],
      ]
    );

    // Smaller: Word prose escaping for Markdown-significant leading & inline syntax
    const escDoc = buildSampleDocx({
      bodyXml:
        pXml('# not a heading') +
        pXml('Look at *stars* and _under_ in prose.') +
        pXml('> arrow') +
        pXml('1984. A year.'),
    });
    const parsedEsc = await parseDraftBuffer(escDoc, 'esc.docx');
    const escText = parsedEsc.chapters[0].text;
    assert.ok(escText.includes('\\# not a heading'), `Hash not escaped: ${escText}`);
    assert.ok(escText.includes('\\*stars\\*'), `Stars not escaped: ${escText}`);
    assert.ok(escText.includes('\\_under\\_'), `Underscores not escaped: ${escText}`);
    assert.ok(escText.includes('\\> arrow'), `Quote arrow not escaped: ${escText}`);
    assert.ok(escText.includes('1984\\. A year.'), `Numbered year not escaped: ${escText}`);
  });

  await check('Scrivener joined-scene footnote renumbering (B), multi-paragraph Scrv_fn & content.comments (G), and per-folder chapter nesting (I)', async () => {
    const mkItem = (type, id, title, kids = '') =>
      `<BinderItem Type="${type}" UUID="${id}"><Title>${title}</Title><Children>${kids}</Children></BinderItem>`;
    const mkScrivZip = (itemsXml, files) => {
      const entries = {
        'N.scriv/N.scrivx': `<ScrivenerProject><Binder>${mkItem('DraftFolder', 'D', 'Draft', itemsXml)}</Binder></ScrivenerProject>`,
      };
      for (const [k, v] of Object.entries(files)) entries[`N.scriv/${k}`] = v;
      return buildZipBuffer(entries);
    };

    // B: joined scenes renumber footnotes sequentially (both chapter join and splitMode: none)
    const joinZip = mkScrivZip(
      mkItem('Folder', 'c1', 'Chapter 1', mkItem('Text', 's1', 'a') + mkItem('Text', 's2', 'b')),
      {
        'Files/Data/s1/content.rtf': '{\\rtf1 one{\\footnote NOTE ONE}\\par}',
        'Files/Data/s2/content.rtf': '{\\rtf1 two{\\footnote NOTE TWO}\\par}',
      }
    );
    const parsedB = await parseDraftBuffer(joinZip, 'join-fn.zip');
    assert.equal(parsedB.chapters.length, 1);
    assert.ok(parsedB.chapters[0].text.includes('one[^1]'), `Got: ${parsedB.chapters[0].text}`);
    assert.ok(parsedB.chapters[0].text.includes('two[^2]'), `Got: ${parsedB.chapters[0].text}`);
    assert.ok(parsedB.chapters[0].text.includes('[^1]: NOTE ONE'));
    assert.ok(parsedB.chapters[0].text.includes('[^2]: NOTE TWO'));

    const flatZip = mkScrivZip(
      mkItem('Text', 's1', 'Ch 1') + mkItem('Text', 's2', 'Ch 2'),
      {
        'Files/Data/s1/content.rtf': '{\\rtf1 one{\\footnote NOTE ONE}\\par}',
        'Files/Data/s2/content.rtf': '{\\rtf1 two{\\footnote NOTE TWO}\\par}',
      }
    );
    const parsedNone = await parseDraftBuffer(flatZip, 'flat-fn.zip', { splitMode: 'none' });
    assert.equal(parsedNone.chapters.length, 1);
    assert.ok(parsedNone.chapters[0].text.includes('one[^1]') && parsedNone.chapters[0].text.includes('two[^2]'));
    assert.ok(parsedNone.chapters[0].text.includes('[^1]: NOTE ONE') && parsedNone.chapters[0].text.includes('[^2]: NOTE TWO'));

    // G: multi-paragraph Scrivener {\Scrv_fn=...} + content.comments
    const multiFnZip = mkScrivZip(
      mkItem('Text', 's1', 'a'),
      {
        'Files/Data/s1/content.rtf': '{\\rtf1 He left.\\{\\\\Scrv_fn=Para one.\\par Para two.\\\\Scrv_fn\\}\\par}',
        'Files/Data/s1/content.comments': '<Comments><Comment ID="1" Footnote="Yes"><CommentText>Inspector note.</CommentText></Comment><Comment ID="2" Footnote="No"><CommentText>Margin comment.</CommentText></Comment></Comments>',
      }
    );
    const parsedG = await parseDraftBuffer(multiFnZip, 'multi-fn.zip');
    assert.ok(parsedG.chapters[0].text.includes('He left.[^1]'), `Got: ${parsedG.chapters[0].text}`);
    assert.ok(!parsedG.chapters[0].text.includes('Scrv_fn'), `Marker leaked: ${parsedG.chapters[0].text}`);
    assert.ok(parsedG.chapters[0].text.includes('[^1]: Para one.\n\n    Para two.'), `Multi-para note broken: ${parsedG.chapters[0].text}`);
    assert.ok(parsedG.chapters[0].text.includes('[^2]: Inspector note.'), `Inspector footnote missing: ${parsedG.chapters[0].text}`);
    assert.ok(parsedG.warnings.some((w) => /content\.comments/i.test(w)));

    // I: subfolder inside one chapter does NOT turn chapters into parts
    const nestedSubZip = mkScrivZip(
      mkItem('Folder', 'f0', 'Chapter 1', mkItem('Text', 's1', 'a') + mkItem('Text', 's2', 'b')) +
      mkItem('Folder', 'f1', 'Chapter 2', mkItem('Folder', 'f2', 'Flashback', mkItem('Text', 's3', 'c'))),
      {
        'Files/Data/s1/content.rtf': '{\\rtf1 one\\par}',
        'Files/Data/s2/content.rtf': '{\\rtf1 two\\par}',
        'Files/Data/s3/content.rtf': '{\\rtf1 three\\par}',
      }
    );
    const parsedI = await parseDraftBuffer(nestedSubZip, 'sub-ch.zip');
    assert.deepEqual(parsedI.parts, []);
    assert.deepEqual(
      parsedI.chapters.map((c) => [c.title, c.part, c.text]),
      [
        ['Chapter 1', 1, 'one\n\n***\n\ntwo'],
        ['Chapter 2', 1, 'three'],
      ]
    );
  });

  // -------------------------------------------------------------------------
  // 6. Hostile & invalid input tests
  // -------------------------------------------------------------------------
  await check('Rejects corrupt zip, missing word/document.xml, <!ENTITY XML bomb, zip path traversal, zip bombs, empty text, and unsupported extension', async () => {
    // Corrupt zip
    await assert.rejects(
      () => parseDraftBuffer(Buffer.from('not a zip file at all'), 'broken.docx'),
      (err) => err && err.statusCode === 400
    );

    // Valid zip missing word/document.xml
    const noDocXml = buildZipBuffer({ '[Content_Types].xml': '<Types/>' });
    await assert.rejects(
      () => parseDraftBuffer(noDocXml, 'missing-doc.docx'),
      (err) => err && err.statusCode === 400
    );

    // XXE / <!ENTITY XML bomb inside .docx
    const xxeDocx = buildZipBuffer({
      'word/document.xml': `<?xml version="1.0"?>
<!DOCTYPE lolz [
  <!ENTITY lol "lol">
  <!ENTITY lol2 "&lol;&lol;&lol;&lol;&lol;&lol;&lol;&lol;&lol;&lol;">
]>
<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:t>&lol2;</w:t></w:r></w:p></w:body></w:document>`,
    });
    await assert.rejects(
      () => parseDraftBuffer(xxeDocx, 'bomb.docx'),
      (err) => err && err.statusCode === 400
    );

    // XXE inside .scrivx zip
    const xxeScriv = buildZipBuffer({
      'Evil.scriv/Evil.scrivx': `<?xml version="1.0"?><!DOCTYPE foo [<!ENTITY xxe SYSTEM "file:///etc/passwd">]><ScrivenerProject><Binder/></ScrivenerProject>`,
    });
    await assert.rejects(
      () => parseDraftBuffer(xxeScriv, 'evil.scriv.zip'),
      (err) => err && err.statusCode === 400
    );

    // Zip path traversal (patch raw headers so ../ survives AdmZip.addFile)
    const rawTraversalBuf = buildZipBuffer({
      'aa/escape.txt': 'bad',
      'word/document.xml': '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body/></w:document>',
    });
    const traversalZip = Buffer.from(
      rawTraversalBuf.toString('latin1').replaceAll('aa/escape.txt', '../escape.txt'),
      'latin1'
    );
    await assert.rejects(
      () => parseDraftBuffer(traversalZip, 'traversal.docx'),
      (err) => err && err.statusCode === 400
    );

    // Zip bomb: too many entries (> 2000)
    const manyEntries = {};
    for (let i = 0; i < 2005; i++) {
      manyEntries[`f${i}.txt`] = 'x';
    }
    const tooManyZip = buildZipBuffer(manyEntries);
    await assert.rejects(
      () => parseDraftBuffer(tooManyZip, 'many.docx'),
      (err) => err && err.statusCode === 400
    );

    // Zip bomb: > 100 MB declared uncompressed size
    const smallZip = buildZipBuffer({
      'word/document.xml': '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body/></w:document>',
    });
    const cdSig = smallZip.indexOf(Buffer.from([0x50, 0x4b, 0x01, 0x02]));
    const bombZip = Buffer.from(smallZip);
    bombZip.writeUInt32LE(150 * 1024 * 1024, cdSig + 24);
    await assert.rejects(
      () => parseDraftBuffer(bombZip, 'huge.docx'),
      (err) => err && err.statusCode === 400
    );

    // Zip without .scrivx
    const randomZip = buildZipBuffer({ 'notes.txt': 'hello' });
    await assert.rejects(
      () => parseDraftBuffer(randomZip, 'random.zip'),
      (err) => err && err.statusCode === 400
    );

    // Empty / whitespace-only text and empty buffer
    await assert.rejects(
      () => parseDraftBuffer(Buffer.alloc(0), 'empty.txt'),
      (err) => err && err.statusCode === 400
    );
    await assert.rejects(
      () => parseDraftBuffer(Buffer.from('   \r\n\t  ', 'utf8'), 'blank.txt'),
      (err) => err && err.statusCode === 400
    );
    await assert.rejects(
      () => parseDraftBuffer(Buffer.from('---\ntitle: Empty\n---\n   \n', 'utf8'), 'blank.md'),
      (err) => err && err.statusCode === 400
    );

    // Unsupported extension
    await assert.rejects(
      () => parseDraftBuffer(Buffer.from('hello', 'utf8'), 'draft.pdf'),
      (err) => err && err.statusCode === 400
    );

    // parseDraftPath on non-existent file
    await assert.rejects(
      () => parseDraftPath(path.join(tmpDir, 'does-not-exist.md')),
      (err) => err && err.statusCode === 404
    );

    // commitDraftSplit validation
    await assert.rejects(
      () => commitDraftSplit(archiveDir, { title: 'Empty', chapters: [] }),
      (err) => err && err.statusCode === 400
    );
  });

  await check('no-words-lost: visible heading/title footnotes + warnings, YAML lists/capital keys, code-fence & Scrivener escaping, and Book title above Parts', async () => {
    // 1. Heading/title footnotes get visible inline references AND a warning in both Word and Markdown
    const fnXml = `<?xml version="1.0" encoding="UTF-8"?>
<w:footnotes xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
  <w:footnote w:id="1"><w:p><w:r><w:t>TITLE NOTE</w:t></w:r></w:p></w:footnote>
</w:footnotes>`;
    const R = '<w:r><w:footnoteReference w:id="1"/></w:r>';
    const pXml = (t, s) => `<w:p>${s ? `<w:pPr><w:pStyle w:val="${s}"/></w:pPr>` : ''}<w:r><w:t xml:space="preserve">${t}</w:t></w:r></w:p>`;
    const hpXml = (s, t) => `<w:p><w:pPr><w:pStyle w:val="${s}"/></w:pPr><w:r><w:t>${t}</w:t></w:r>${R}</w:p>`;

    const wordTitleFn = buildSampleDocx({
      footnotesXml: fnXml,
      bodyXml: hpXml('Title', 'Book Title') + pXml('Opening paragraph.'),
    });
    const parsedWordTitleFn = await parseDraftBuffer(wordTitleFn, 'title-fn.docx');
    assert.ok(parsedWordTitleFn.chapters[0].text.includes('Opening paragraph.[^1]'), `Missing visible marker in Word: ${parsedWordTitleFn.chapters[0].text}`);
    assert.ok(parsedWordTitleFn.chapters[0].text.includes('[^1]: TITLE NOTE'));
    assert.ok(parsedWordTitleFn.warnings.some((w) => /title or chapter headings/i.test(w)), `Missing heading footnote warning: ${JSON.stringify(parsedWordTitleFn.warnings)}`);

    const mdHeadingFn = '# One[^1]\n\nOpening paragraph.\n\n[^1]: HEADING NOTE\n';
    const parsedMdHeadingFn = await parseDraftBuffer(Buffer.from(mdHeadingFn, 'utf8'), 'single-heading-fn.md');
    assert.ok(parsedMdHeadingFn.chapters[0].text.includes('Opening paragraph.[^1]'), `Missing visible marker in MD: ${parsedMdHeadingFn.chapters[0].text}`);
    assert.ok(parsedMdHeadingFn.chapters[0].text.includes('[^1]: HEADING NOTE'));
    assert.ok(parsedMdHeadingFn.warnings.some((w) => /title or chapter headings/i.test(w)));

    // Heading footnote on a code-block-only chapter (with blank line inside fence) must never corrupt the fence
    const mdCodeOnlyHeadingFn = '# Code[^a]\n\n```js\nconst x = 1;\n\nconst y = 2;\n```\n\n[^a]: CODE NOTE\n';
    const parsedCodeOnly = await parseDraftBuffer(Buffer.from(mdCodeOnlyHeadingFn, 'utf8'), 'code-heading-fn.md');
    assert.ok(!parsedCodeOnly.chapters[0].text.includes('```[^a]'), `Closing fence corrupted: ${parsedCodeOnly.chapters[0].text}`);
    assert.ok(parsedCodeOnly.chapters[0].text.includes('[^a]\n\n```js') && parsedCodeOnly.chapters[0].text.includes('[^a]: CODE NOTE'));

    // Heading footnote before a multi-line HTML comment containing a blank line attaches to the first real prose
    const mdCommentHeadingFn = '# T[^a]\n\n<!--\nnote one\n\nnote two\n-->\n\nFirst visible prose.\n\n[^a]: VISIBLE NOTE\n';
    const parsedCommentHeading = await parseDraftBuffer(Buffer.from(mdCommentHeadingFn, 'utf8'), 'comment-heading-fn.md');
    assert.ok(
      parsedCommentHeading.chapters[0].text.includes('First visible prose.[^a]'),
      `Heading footnote placed inside multi-line comment: ${parsedCommentHeading.chapters[0].text}`
    );

    // 2. YAML front matter with unindented list and capitalized known keys, while keeping epistolary rules as prose
    const yamlDraft = [
      '---',
      'Title: The Lighthouse',
      'Author: M. Haldane',
      'Tags:',
      '- sea',
      '- winter',
      '---',
      '',
      'First chapter prose.',
    ].join('\n');
    const parsedYaml = await parseDraftBuffer(Buffer.from(yamlDraft, 'utf8'), 'yaml.md');
    assert.equal(parsedYaml.title, 'The Lighthouse');
    assert.equal(parsedYaml.byline, 'M. Haldane');
    assert.equal(parsedYaml.chapters[0].text, 'First chapter prose.');

    const epistolaryTwoLines = '---\nDate: the third of May\nPlace: Whitby\n---\n\nThe wind shifted.\n';
    const parsedEpi = await parseDraftBuffer(Buffer.from(epistolaryTwoLines, 'utf8'), 'epi.md');
    assert.ok(parsedEpi.chapters[0].text.includes('Date: the third of May') && parsedEpi.chapters[0].text.includes('Place: Whitby'));

    // 3. Word paragraphs starting with ``` or ~~~ are escaped; Scrivener RTF prose is escaped while keeping *** scene breaks
    const fenceDoc = buildSampleDocx({
      bodyXml: pXml('```') + pXml('~~~') + pXml('```js') + pXml('Normal line after.'),
    });
    const parsedFence = await parseDraftBuffer(fenceDoc, 'fences.docx');
    assert.ok(parsedFence.chapters[0].text.includes('\\```'), `Backticks not escaped: ${parsedFence.chapters[0].text}`);
    assert.ok(parsedFence.chapters[0].text.includes('\\~~~'), `Tildes not escaped: ${parsedFence.chapters[0].text}`);
    assert.ok(parsedFence.chapters[0].text.includes('Normal line after.'));

    const rtfEsc = rtfToMarkdown('{\\rtf1 # literal hash\\par > literal quote\\par *stars* and _under_\\par ***\\par ~~~\\par}');
    assert.ok(rtfEsc.includes('\\# literal hash'), `RTF hash not escaped: ${rtfEsc}`);
    assert.ok(rtfEsc.includes('\\> literal quote'), `RTF quote not escaped: ${rtfEsc}`);
    assert.ok(rtfEsc.includes('\\*stars\\*') && rtfEsc.includes('\\_under\\_'), `RTF inline not escaped: ${rtfEsc}`);
    assert.ok(rtfEsc.includes('\n\n***\n\n'), `RTF scene break should stay unescaped: ${rtfEsc}`);
    assert.ok(rtfEsc.includes('\\~~~'), `RTF tilde fence not escaped: ${rtfEsc}`);

    // 4. # My Book above # Part One / ## Chapter One sets title without creating an empty chapter (MD and Word)
    const bookAbovePartsMd = '# My Book\n\n# Part One\n\n## Chapter One\n\nOpening line.\n';
    const parsedBookPartsMd = await parseDraftBuffer(Buffer.from(bookAbovePartsMd, 'utf8'), 'parts.md');
    assert.equal(parsedBookPartsMd.title, 'My Book');
    assert.deepEqual(parsedBookPartsMd.parts, [{ n: 1, title: 'Part One' }]);
    assert.equal(parsedBookPartsMd.chapters.length, 1);
    assert.equal(parsedBookPartsMd.chapters[0].title, 'Chapter One');
    assert.equal(parsedBookPartsMd.chapters[0].text, 'Opening line.');

    const bookAbovePartsDocx = buildSampleDocx({
      bodyXml:
        pXml('My Book', 'Heading1') +
        pXml('Part One', 'Heading1') +
        pXml('Chapter One', 'Heading2') +
        pXml('Opening line.'),
    });
    const parsedBookPartsDocx = await parseDraftBuffer(bookAbovePartsDocx, 'parts.docx');
    assert.equal(parsedBookPartsDocx.title, 'My Book');
    assert.deepEqual(parsedBookPartsDocx.parts, [{ n: 1, title: 'Part One' }]);
    assert.equal(parsedBookPartsDocx.chapters.length, 1);
    assert.equal(parsedBookPartsDocx.chapters[0].title, 'Chapter One');
  });

  await check('POST /api/drafts/import accepts edited JSON splits over 2 MB up to 64 MB and refuses > 64 MB with 413', async () => {
    const httpArchive = path.join(tmpDir, 'http-archive');
    await ensureArchiveLayout(httpArchive);
    const srv = await startServer({
      archiveDir: httpArchive,
      port: 0,
      host: '127.0.0.1',
    });
    try {
      const sentence =
        'Along the grey harbour wall, the surveyor measured each tide mark with patience — café, 東京, עברית — before dusk settled. ';
      const chapterText = (sentence.repeat(20) + '\n\n').repeat(20); // ~8,000 words, ~54 KB per chapter
      const chapters = [];
      for (let i = 1; i <= 45; i++) {
        chapters.push({ title: `Chapter ${i}`, part: i <= 22 ? 1 : 2, text: chapterText });
      }
      const payload = JSON.stringify({
        title: 'Long Harbour Novel',
        byline: 'A. Novelist',
        kind: 'novel',
        parts: [
          { n: 1, title: 'The Sounding' },
          { n: 2, title: 'The Crossing' },
        ],
        chapters,
      });
      const payloadBytes = Buffer.byteLength(payload, 'utf8');
      assert.ok(payloadBytes > MAX_JSON_BYTES, `Expected payload (${payloadBytes}) > MAX_JSON_BYTES (${MAX_JSON_BYTES})`);

      const res = await fetch(`http://127.0.0.1:${srv.port}/api/drafts/import`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Alexandria-Token': srv.token,
        },
        body: payload,
      });
      const json = await res.json();
      assert.equal(res.status, 201, `Expected 201 for >2 MB JSON draft import, got ${res.status}: ${json?.error || ''}`);
      assert.equal(json.manuscript.title, 'Long Harbour Novel');
      assert.equal(json.chapters.length, 45);

      const loaded = await loadArchive(httpArchive);
      const ms = loaded.manuscripts.find((m) => m.id === json.manuscript.id);
      assert.ok(ms, 'Imported large manuscript should appear in loadArchive');
      assert.equal(ms.chapters.length, 45);
      assert.equal(ms.chapters[0].rawText, chapterText, 'First chapter text must match byte for byte');
      assert.equal(ms.chapters[44].rawText, chapterText, 'Last chapter text must match byte for byte');

      // Over 64 MB JSON body is refused with 413 and writes nothing to disk.
      const overRes = await new Promise((resolve, reject) => {
        const req = http.request(
          {
            hostname: '127.0.0.1',
            port: srv.port,
            path: '/api/drafts/import',
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              'X-Alexandria-Token': srv.token,
              'Transfer-Encoding': 'chunked',
            },
          },
          (resp) => {
            const chunks = [];
            resp.on('data', (c) => chunks.push(c));
            resp.on('end', () => {
              let bodyJson = null;
              try {
                bodyJson = JSON.parse(Buffer.concat(chunks).toString('utf8'));
              } catch {}
              resolve({ status: resp.statusCode, json: bodyJson });
            });
          }
        );
        req.on('error', reject);
        const chunk = Buffer.alloc(1024 * 1024, 0x20);
        let sent = 0;
        const target = MAX_DRAFT_BYTES + 1024;
        const pump = () => {
          while (sent < target) {
            const left = target - sent;
            const buf = left >= chunk.length ? chunk : chunk.subarray(0, left);
            sent += buf.length;
            if (!req.write(buf)) {
              req.once('drain', pump);
              return;
            }
          }
          req.end();
        };
        pump();
      });
      assert.equal(overRes.status, 413, `Expected 413 for >64 MB draft import, got ${overRes.status}`);
      assert.match(overRes.json?.error || '', /64 MB/i);

      const afterOver = await loadArchive(httpArchive);
      assert.equal(afterOver.manuscripts.length, 1, 'Oversized import must not create a manuscript');
    } finally {
      await srv.close().catch(() => {});
    }
  });
  await check('Studio draft and text decoding preserve valid UTF-8 accents beside a single damaged byte without breaking pure Windows-1252', async () => {
    const damaged = Buffer.concat([
      Buffer.from('One café and bad byte ', 'utf8'),
      Buffer.from([0xff]),
      Buffer.from(' here.\n', 'utf8'),
    ]);
    assert.equal(decodeBrokenUtf8(damaged), 'One café and bad byte ÿ here.\n');
    const damagedBom = Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), damaged]);
    const parsed = await parseDraftBuffer(damaged, 'broken-utf8.txt');
    assert.equal(parsed.chapters[0].text.trim(), 'One café and bad byte ÿ here.');
    const parsedBom = await parseDraftBuffer(damagedBom, 'broken-utf8-bom.txt');
    assert.equal(parsedBom.chapters[0].text.trim(), 'One café and bad byte ÿ here.');

    const pureCp1252 = Buffer.from([0x43, 0x41, 0x46, 0xc9, 0x94, 0x20, 0x97, 0x20, 0xe9, 0x0a]); // CAFÉ” — é
    assert.equal(decodeBrokenUtf8(pureCp1252), 'CAFÉ” — é\n');
    const parsedCp1252 = await parseDraftBuffer(pureCp1252, 'legacy-cp1252.txt');
    assert.equal(parsedCp1252.chapters[0].text.trim(), 'CAFÉ” — é');

    // Short Windows-1252 with capital accented letter before NBSP or symbol must stay Windows-1252.
    const eteNbsp = Buffer.from([0xc9, 0x54, 0xc9, 0xa0, 0x3f]); // ÉTÉ\u00a0?
    assert.equal(decodeBrokenUtf8(eteNbsp), 'ÉTÉ\u00a0?');
    const souteReg = Buffer.from([0x53, 0x4f, 0x55, 0x54, 0xc9, 0xae, 0x20, 0x62, 0x72, 0x61, 0x6e, 0x64, 0x20, 0x63, 0x61, 0x66, 0xe9]); // SOUTÉ® brand café
    assert.equal(decodeBrokenUtf8(souteReg), 'SOUTÉ® brand café');
    const oeNbsp = Buffer.from([0xd6, 0xa0, 0x3f]); // Ö\u00a0?
    assert.equal(decodeBrokenUtf8(oeNbsp), 'Ö\u00a0?');
  });
} finally {
  await fs.rm(tmpDir, { recursive: true, force: true });
}

console.log(`failed: ${failed}`);
process.exit(failed ? 1 : 0);
