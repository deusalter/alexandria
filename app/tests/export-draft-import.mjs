#!/usr/bin/env node
// Tests for draft import: Word (.docx), Markdown (.md), plain text (.txt),
// Scrivener (.scriv folder & .scriv.zip), and hostile/malformed inputs.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import AdmZip from 'adm-zip';

import { ensureArchiveLayout, loadArchive } from '../server/archive.mjs';
import { safeResolve } from '../server/fs-atomic.mjs';
import {
  parseDraftBuffer,
  parseDraftPath,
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

function buildSampleDocx({ bodyXml, footnotesXml = null, relsXml = null, stylesXml = null, numberingXml = null, coreXml = null }) {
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
  };

  if (relsXml) files['word/_rels/document.xml.rels'] = relsXml;
  if (footnotesXml) files['word/footnotes.xml'] = footnotesXml;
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
    assert.equal(imported.manuscript.author, 'Clara Fenwick');
    assert.equal(imported.chapters.length, 2);

    const ch1 = imported.chapters[0];
    assert.equal(ch1.title, 'Chapter 1: Low Water');
    assert.ok(ch1.text.includes('"Keep the lead dry," he said, *everyone* watching the **granite** pier and the ***dark tide***.[^1]'), `Got ch1:\n${ch1.text}`);
    assert.ok(ch1.text.includes('## Survey Details'));
    assert.ok(ch1.text.includes('> The sea keeps no mark of its own.'));
    assert.ok(ch1.text.includes('- First sounding at dawn.\n- Consult the [Admiralty index](https://example.org/charts?a=1&b=2).'));
    assert.ok(ch1.text.includes('\n\n#\n\n'), 'Scene break # should be preserved verbatim');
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
    assert.equal(imported.manuscript.author, 'Clara Fenwick');
    assert.equal(imported.manuscript.kind, 'essay');
    assert.equal(imported.chapters.length, 2);
    assert.equal(imported.chapters[0].title, 'I. Brass Gears');
    assert.equal(imported.chapters[1].title, 'II. Spring Tides');

    // Verbatim prose check
    assert.ok(imported.chapters[0].text.includes('"Straight quotes" and -- double hyphens -- stay untouched.[^1]'));
    assert.ok(imported.chapters[0].text.includes('> Blockquote stays verbatim.'));
    assert.ok(imported.chapters[0].text.includes('\n\n#\n\n'));
    assert.ok(imported.chapters[0].text.includes('[^1]: Footnote stays verbatim.'));
    assert.ok(imported.chapters[1].text.includes('# not a heading inside code fence'));

    // Disk file matches verbatim
    const diskText = await fs.readFile(
      safeResolve(archiveDir, 'manuscripts', imported.manuscript.id, imported.chapters[0].file),
      'utf8'
    );
    assert.equal(diskText, imported.chapters[0].text);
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
  // 3. Plain text (.txt) tests
  // -------------------------------------------------------------------------
  await check('Plain text (.txt) strips BOM, normalizes CRLF, and splits on Chapter / CHAPTER / Part / Roman / form-feed / ===', async () => {
    const chapterTxt = '\uFEFFThe Salt Ledger\r\n\r\nPart One: Coast\r\n\r\nChapter 1\r\nThe boat grounded at dusk.\r\n\r\nCHAPTER II: The Harbour\r\nThe harbour master kept no clock.\r\n';
    const parsed = await parseDraftBuffer(Buffer.from(chapterTxt, 'utf8'), 'salt-ledger.txt');
    assert.equal(parsed.title, 'The Salt Ledger');
    assert.deepEqual(parsed.parts, [{ n: 1, title: 'Part One: Coast' }]);
    assert.equal(parsed.chapters.length, 2);
    assert.equal(parsed.chapters[0].title, 'Chapter 1');
    assert.equal(parsed.chapters[0].text, 'The boat grounded at dusk.');
    assert.equal(parsed.chapters[1].title, 'CHAPTER II: The Harbour');
    assert.equal(parsed.chapters[1].text, 'The harbour master kept no clock.');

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

  // -------------------------------------------------------------------------
  // 4. Scrivener (.scriv folder AND .scriv.zip) + RTF tests
  // -------------------------------------------------------------------------
  await check('rtfToMarkdown handles italics, bold, curly quotes, CP1252 escapes, signed Unicode, dashes, and skips metadata groups', async () => {
    const rtf = [
      '{\\rtf1\\ansi\\ansicpg1252\\cocoartf2761',
      '{\\fonttbl\\f0\\froman\\fcharset0 Palatino-Roman;}',
      '{\\colortbl;\\red255\\green255\\blue255;}',
      '{\\*\\expandedcolortbl;;}',
      '{\\stylesheet{\\s0 Normal;}}',
      '{\\info{\\author Hidden Author}}',
      '{\\header Running Header Ignored}',
      '\\pard\\f0\\fs24 \\cf0',
      "\\'93Salt,\\'94 she said\\emdash \\i never\\i0  forgetting \\b caf\\u233?s\\b0  or \\ldblquote bright\\rdblquote  \\lquote dawn\\rquote \\endash \\'85\\par",
      'Second paragraph with \\u-257?\\u8212?dash and {\\b\\i both} styles.\\par',
      '}',
    ].join('\n');

    const md = rtfToMarkdown(rtf);
    assert.ok(!md.includes('Palatino-Roman'), 'fonttbl leaked');
    assert.ok(!md.includes('Hidden Author'), 'info group leaked');
    assert.ok(!md.includes('Running Header Ignored'), 'header group leaked');
    assert.ok(md.includes('\u201CSalt,\u201D she said\u2014*never* forgetting **caf\u00E9s** or \u201Cbright\u201D \u2018dawn\u2019\u2013\u2026'), `Got:\n${md}`);
    assert.ok(md.includes('Second paragraph with \uFEFF\u2014dash and ***both*** styles.'), `Got:\n${md}`);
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

  const rtfCh1 = `{\\rtf1\\ansi\\ansicpg1252{\\fonttbl\\f0 Times;}{\\colortbl;\\red0\\green0\\blue0;}\\pard \\'93Cut into granite,\\'94 \\i she noted\\i0 \\emdash at \\b dawn\\b0 .\\par}`;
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
    assert.equal(imported.chapters[0].text, '\u201CCut into granite,\u201D *she noted*\u2014at **dawn**.');
    assert.equal(imported.chapters[1].title, 'High Water');
    assert.equal(imported.chapters[1].part, 1);
    assert.equal(imported.chapters[1].text, 'Water rose past the \u00E9cluse.');
    assert.equal(imported.chapters[2].title, 'The Quarry');
    assert.equal(imported.chapters[2].part, 2);
    assert.equal(imported.chapters[2].text, 'Limestone dust in the morning air.\n\n***\n\nShadows filled the pit at dusk.');

    // Verify loadArchive sees it cleanly too.
    const archive = await loadArchive(archiveDir);
    const loaded = archive.manuscripts.find((m) => m.id === imported.manuscript.id);
    assert.ok(loaded);
    assert.equal(loaded.parts.length, 2);
    assert.equal(loaded.chapters.length, 3);
  });

  await check('Scrivener 3 zipped (.scriv.zip) and Scrivener 2 (Files/Docs/<ID>.rtf) import cleanly', async () => {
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
    assert.equal(parsedZip.chapters[0].text, '\u201CCut into granite,\u201D *she noted*\u2014at **dawn**.');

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

  await check('Importing the same draft twice allocates unique manuscript ids without overwriting', async () => {
    const first = await importDraftBuffer(archiveDir, Buffer.from('# One\n\nAlpha.', 'utf8'), 'duplicate-test.md');
    const second = await importDraftBuffer(archiveDir, Buffer.from('# One\n\nBeta.', 'utf8'), 'duplicate-test.md');
    assert.equal(first.manuscript.id, 'ms-duplicate-test');
    assert.equal(second.manuscript.id, 'ms-duplicate-test-2');

    const firstOnDisk = await fs.readFile(
      safeResolve(archiveDir, 'manuscripts', first.manuscript.id, first.chapters[0].file),
      'utf8'
    );
    assert.equal(firstOnDisk, 'Alpha.');
  });

  // -------------------------------------------------------------------------
  // 5. Hostile & invalid input tests
  // -------------------------------------------------------------------------
  await check('Rejects corrupt zip, missing word/document.xml, <!ENTITY XML bomb, zip path traversal, empty text, and unsupported extension', async () => {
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
    // Patch central directory uncompressed size field (offset +24 from PK\x01\x02) to 150 MB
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
  });
} finally {
  await fs.rm(tmpDir, { recursive: true, force: true });
}

console.log(`failed: ${failed}`);
process.exit(failed ? 1 : 0);
