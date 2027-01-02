#!/usr/bin/env node
// Word (.docx) numbering.xml list reconstruction and OMML equation formatting regressions (#40).
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import AdmZip from 'adm-zip';
import { importDocxBuffer } from '../server/import/docx.mjs';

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

function makeDocxBuffer({ documentBodyXml, numberingXml = '', stylesXml = '', footnotesXml = '' }) {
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
  <w:body>${documentBodyXml}</w:body>
</w:document>`,
      'utf8'
    )
  );
  if (numberingXml) {
    zip.addFile('word/numbering.xml', Buffer.from(numberingXml, 'utf8'));
  }
  if (stylesXml) {
    zip.addFile('word/styles.xml', Buffer.from(stylesXml, 'utf8'));
  }
  if (footnotesXml) {
    zip.addFile('word/footnotes.xml', Buffer.from(footnotesXml, 'utf8'));
  }
  return zip.toBuffer();
}

const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'alex-docx-gaps-'));

try {
  await check('reconstructs numbered, multi-level, startOverride, bulleted, and style-inherited lists from numbering.xml while keeping inline spans aligned', async () => {
    const numberingXml = `<?xml version="1.0" encoding="UTF-8"?>
<w:numbering xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
  <w:abstractNum w:abstractNumId="0">
    <w:lvl w:ilvl="0"><w:start w:val="1"/><w:numFmt w:val="decimal"/><w:lvlText w:val="%1."/></w:lvl>
    <w:lvl w:ilvl="1"><w:start w:val="1"/><w:numFmt w:val="lowerLetter"/><w:lvlText w:val="%2)"/></w:lvl>
  </w:abstractNum>
  <w:abstractNum w:abstractNumId="1">
    <w:lvl w:ilvl="0"><w:numFmt w:val="bullet"/><w:lvlText w:val="&#xF0B7;"/></w:lvl>
    <w:lvl w:ilvl="1"><w:numFmt w:val="bullet"/><w:lvlText w:val="o"/></w:lvl>
  </w:abstractNum>
  <w:abstractNum w:abstractNumId="2">
    <w:lvl w:ilvl="0"><w:start w:val="1"/><w:numFmt w:val="upperRoman"/><w:lvlText w:val="%1."/></w:lvl>
    <w:lvl w:ilvl="1"><w:start w:val="1"/><w:numFmt w:val="decimal"/><w:lvlText w:val="%1.%2"/></w:lvl>
  </w:abstractNum>
  <w:num w:numId="1"><w:abstractNumId w:val="0"/></w:num>
  <w:num w:numId="2"><w:abstractNumId w:val="1"/></w:num>
  <w:num w:numId="3">
    <w:abstractNumId w:val="0"/>
    <w:lvlOverride w:ilvl="0"><w:startOverride w:val="5"/></w:lvlOverride>
  </w:num>
  <w:num w:numId="4"><w:abstractNumId w:val="2"/></w:num>
</w:numbering>`;

    const stylesXml = `<?xml version="1.0" encoding="UTF-8"?>
<w:styles xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
  <w:style w:type="paragraph" w:styleId="ListBullet">
    <w:name w:val="List Bullet"/>
    <w:pPr><w:numPr><w:ilvl w:val="0"/><w:numId w:val="2"/></w:numPr></w:pPr>
  </w:style>
</w:styles>`;

    const body = `
      <w:p><w:pPr><w:pStyle w:val="Title"/></w:pPr><w:r><w:t>List and Formula Notes</w:t></w:r></w:p>
      <w:p><w:pPr><w:numPr><w:ilvl w:val="0"/><w:numId w:val="1"/></w:numPr></w:pPr><w:r><w:rPr><w:b/></w:rPr><w:t>First</w:t></w:r><w:r><w:t> step</w:t></w:r></w:p>
      <w:p><w:pPr><w:numPr><w:ilvl w:val="1"/><w:numId w:val="1"/></w:numPr></w:pPr><w:r><w:t>Sub alpha</w:t></w:r></w:p>
      <w:p><w:pPr><w:numPr><w:ilvl w:val="1"/><w:numId w:val="1"/></w:numPr></w:pPr><w:r><w:t>Sub beta</w:t></w:r></w:p>
      <w:p><w:pPr><w:numPr><w:ilvl w:val="0"/><w:numId w:val="1"/></w:numPr></w:pPr><w:r><w:t>Second step</w:t></w:r></w:p>
      <w:p><w:pPr><w:numPr><w:ilvl w:val="1"/><w:numId w:val="1"/></w:numPr></w:pPr><w:r><w:t>Reset sub</w:t></w:r></w:p>
      <w:p><w:pPr><w:numPr><w:ilvl w:val="0"/><w:numId w:val="3"/></w:numPr></w:pPr><w:r><w:t>Starts at five</w:t></w:r></w:p>
      <w:p><w:pPr><w:pStyle w:val="ListBullet"/></w:pPr><w:r><w:t>Inherited bullet</w:t></w:r></w:p>
      <w:p><w:pPr><w:pStyle w:val="ListBullet"/><w:numPr><w:numId w:val="0"/></w:numPr></w:pPr><w:r><w:t>Suppressed bullet</w:t></w:r></w:p>
      <w:p><w:pPr><w:numPr><w:ilvl w:val="0"/><w:numId w:val="4"/></w:numPr></w:pPr><w:r><w:t>Roman one</w:t></w:r></w:p>
      <w:p><w:pPr><w:numPr><w:ilvl w:val="1"/><w:numId w:val="4"/></w:numPr></w:pPr><w:r><w:t>Roman sub</w:t></w:r></w:p>
    `;

    const buf = makeDocxBuffer({ documentBodyXml: body, numberingXml, stylesXml });
    const res = await importDocxBuffer(tmpDir, buf, 'lists.docx');
    const ch = JSON.parse(await fs.readFile(path.join(tmpDir, 'books', res.work.id, 'text', '001.json'), 'utf8'));
    const texts = ch.blocks.map((b) => b.text);

    assert.ok(texts.includes('1. First step'), `Missing "1. First step": ${JSON.stringify(texts)}`);
    assert.ok(texts.includes('a) Sub alpha'), `Missing "a) Sub alpha": ${JSON.stringify(texts)}`);
    assert.ok(texts.includes('b) Sub beta'), `Missing "b) Sub beta": ${JSON.stringify(texts)}`);
    assert.ok(texts.includes('2. Second step'), `Missing "2. Second step": ${JSON.stringify(texts)}`);
    assert.ok(texts.includes('a) Reset sub'), `Sub-level must reset to a) after level 0 advances: ${JSON.stringify(texts)}`);
    assert.ok(texts.includes('5. Starts at five'), `startOverride=5 must render 5.: ${JSON.stringify(texts)}`);
    assert.ok(texts.includes('\u2022 Inherited bullet'), `Style-inherited PUA bullet must normalize to •: ${JSON.stringify(texts)}`);
    assert.ok(texts.includes('Suppressed bullet'), `numId=0 must suppress inherited bullet: ${JSON.stringify(texts)}`);
    assert.ok(texts.includes('I. Roman one') && texts.includes('I.1 Roman sub'), `Multi-level Roman numbering failed: ${JSON.stringify(texts)}`);

    // Verify bold range shifted accurately past "1. "
    const firstBlk = ch.blocks.find((b) => b.text === '1. First step');
    assert.ok(firstBlk.strong && firstBlk.strong.length === 1, 'Bold range missing on numbered list item');
    const [s, e] = firstBlk.strong[0];
    assert.equal(firstBlk.text.slice(s, e), 'First', `Shifted strong range misaligned: "${firstBlk.text.slice(s, e)}"`);
  });

  await check('formats OMML fractions, superscripts, subscripts, radicals, integrals, and delimiters cleanly', async () => {
    const body = `
      <w:p><w:pPr><w:pStyle w:val="Title"/></w:pPr><w:r><w:t>Equations</w:t></w:r></w:p>
      <w:p>
        <w:r><w:t>Quadratic root: </w:t></w:r>
        <m:oMath>
          <m:r><m:t>x=</m:t></m:r>
          <m:f>
            <m:num>
              <m:r><m:t>-b&#x00B1;</m:t></m:r>
              <m:rad>
                <m:e>
                  <m:sSup><m:e><m:r><m:t>b</m:t></m:r></m:e><m:sup><m:r><m:t>2</m:t></m:r></m:sup></m:sSup>
                  <m:r><m:t>-4ac</m:t></m:r>
                </m:e>
              </m:rad>
            </m:num>
            <m:den><m:r><m:t>2a</m:t></m:r></m:den>
          </m:f>
        </m:oMath>
      </w:p>
      <w:p>
        <w:r><w:t>Series: </w:t></w:r>
        <m:oMath>
          <m:nary>
            <m:naryPr><m:chr m:val="&#x2211;"/></m:naryPr>
            <m:sub><m:r><m:t>i=1</m:t></m:r></m:sub>
            <m:sup><m:r><m:t>n</m:t></m:r></m:sup>
            <m:e><m:sSubSup><m:e><m:r><m:t>a</m:t></m:r></m:e><m:sub><m:r><m:t>i</m:t></m:r></m:sub><m:sup><m:r><m:t>2</m:t></m:r></m:sup></m:sSubSup></m:e>
          </m:nary>
        </m:oMath>
      </w:p>
    `;

    const buf = makeDocxBuffer({ documentBodyXml: body });
    const res = await importDocxBuffer(tmpDir, buf, 'equations.docx');
    const ch = JSON.parse(await fs.readFile(path.join(tmpDir, 'books', res.work.id, 'text', '001.json'), 'utf8'));
    const allText = ch.blocks.map((b) => b.text).join('\n');

    assert.ok(allText.includes('b^2'), `Missing superscript b^2: ${allText}`);
    assert.ok(allText.includes('\u221A(b^2-4ac)'), `Missing radical √(b^2-4ac): ${allText}`);
    assert.ok(allText.includes('/2a'), `Missing fraction slash /2a: ${allText}`);
    assert.ok(allText.includes('\u2211_(i=1)^n a_i^2'), `Missing formatted summation ∑_(i=1)^n a_i^2: ${allText}`);
  });

  await check('keeps markers on numeric/letter text, handles soft breaks/empty items/nested tables/shared abstractNum, and brackets Unicode math operators & cube roots', async () => {
    const numberingXml = `<?xml version="1.0" encoding="UTF-8"?>
<w:numbering xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
  <w:abstractNum w:abstractNumId="0">
    <w:lvl w:ilvl="0"><w:start w:val="1"/><w:numFmt w:val="decimal"/><w:lvlText w:val="%1."/></w:lvl>
  </w:abstractNum>
  <w:abstractNum w:abstractNumId="1">
    <w:lvl w:ilvl="0"><w:start w:val="1"/><w:numFmt w:val="upperRoman"/><w:lvlText w:val="%1."/></w:lvl>
    <w:lvl w:ilvl="1"><w:start w:val="1"/><w:numFmt w:val="decimal"/><w:isLgl/><w:lvlText w:val="%1.%2"/></w:lvl>
  </w:abstractNum>
  <w:num w:numId="1"><w:abstractNumId w:val="0"/></w:num>
  <w:num w:numId="2"><w:abstractNumId w:val="0"/></w:num>
  <w:num w:numId="3"><w:abstractNumId w:val="1"/></w:num>
</w:numbering>`;

    const body = `
      <w:p><w:pPr><w:pStyle w:val="Title"/></w:pPr><w:r><w:t>Edge Cases</w:t></w:r></w:p>
      <w:p><w:pPr><w:numPr><w:ilvl w:val="0"/><w:numId w:val="1"/></w:numPr></w:pPr><w:r><w:t>Water</w:t></w:r></w:p>
      <w:p><w:pPr><w:numPr><w:ilvl w:val="0"/><w:numId w:val="1"/></w:numPr></w:pPr><w:r><w:t>2.5 litres of milk</w:t></w:r></w:p>
      <w:p><w:pPr><w:numPr><w:ilvl w:val="0"/><w:numId w:val="1"/></w:numPr></w:pPr><w:r><w:t>Line a</w:t><w:br/><w:t>Line b</w:t><w:br/><w:t>Line c</w:t></w:r></w:p>
      <w:p><w:pPr><w:numPr><w:ilvl w:val="0"/><w:numId w:val="1"/></w:numPr><w:rPr><w:del/></w:rPr></w:pPr><w:del><w:r><w:delText>Deleted item</w:delText></w:r></w:del></w:p>
      <w:p><w:pPr><w:numPr><w:ilvl w:val="0"/><w:numId w:val="1"/></w:numPr></w:pPr></w:p>
      <w:tbl><w:tr><w:tc><w:tbl><w:tr><w:tc>
        <w:p><w:pPr><w:numPr><w:ilvl w:val="0"/><w:numId w:val="1"/></w:numPr></w:pPr><w:r><w:t>Nested cell item</w:t></w:r></w:p>
      </w:tc></w:tr></w:tbl></w:tc></w:tr></w:tbl>
      <w:p><w:r><w:t>Break paragraph</w:t></w:r></w:p>
      <w:p><w:pPr><w:numPr><w:ilvl w:val="0"/><w:numId w:val="2"/></w:numPr></w:pPr><w:r><w:t>Continues shared abstractNum</w:t></w:r></w:p>
      <w:p><w:pPr><w:numPr><w:ilvl w:val="0"/><w:numId w:val="3"/></w:numPr></w:pPr><w:r><w:t>Article</w:t></w:r></w:p>
      <w:p><w:pPr><w:numPr><w:ilvl w:val="1"/><w:numId w:val="3"/></w:numPr></w:pPr><w:r><w:t>Legal clause</w:t></w:r></w:p>
      <w:p>
        <m:oMath>
          <m:f><m:num><m:r><m:t>a&#x2212;b</m:t></m:r></m:num><m:den><m:r><m:t>c</m:t></m:r></m:den></m:f>
          <m:r><m:t>, </m:t></m:r>
          <m:sSup><m:e><m:r><m:t>x</m:t></m:r></m:e><m:sup><m:r><m:t>n&#x2212;1</m:t></m:r></m:sup></m:sSup>
          <m:r><m:t>, </m:t></m:r>
          <m:f><m:num><m:r><m:t>a&#x00B1;b</m:t></m:r></m:num><m:den><m:r><m:t>c&#x00D7;d</m:t></m:r></m:den></m:f>
          <m:r><m:t>, </m:t></m:r>
          <m:rad><m:deg><m:r><m:t>3</m:t></m:r></m:deg><m:e><m:r><m:t>x</m:t></m:r></m:e></m:rad>
          <m:r><m:t>, </m:t></m:r>
          <m:rad><m:deg><m:r><m:t>5</m:t></m:r></m:deg><m:e><m:r><m:t>y</m:t></m:r></m:e></m:rad>
          <m:r><m:t>, </m:t></m:r>
          <m:func><m:fName><m:r><m:t>sin</m:t></m:r></m:fName><m:e><m:f><m:num><m:r><m:t>a+b</m:t></m:r></m:num><m:den><m:r><m:t>2</m:t></m:r></m:den></m:f></m:e></m:func>
          <m:r><m:t>, </m:t></m:r>
          <m:func><m:fName><m:r><m:t>ln</m:t></m:r></m:fName><m:e><m:d><m:e><m:r><m:t>x+1</m:t></m:r></m:e></m:d><m:d><m:e><m:r><m:t>x&#x2212;1</m:t></m:r></m:e></m:d></m:e></m:func>
        </m:oMath>
      </w:p>
    `;

    const buf = makeDocxBuffer({ documentBodyXml: body, numberingXml });
    const res = await importDocxBuffer(tmpDir, buf, 'edge-cases.docx');
    const ch = JSON.parse(await fs.readFile(path.join(tmpDir, 'books', res.work.id, 'text', '001.json'), 'utf8'));
    const allJson = JSON.stringify(ch.blocks);

    assert.ok(allJson.includes('1. Water'), `Missing 1. Water: ${allJson}`);
    assert.ok(allJson.includes('2. 2.5 litres of milk'), `Item starting with "2.5" lost marker: ${allJson}`);
    const verseItem = ch.blocks.find((b) => b.kind === 'verse' && Array.isArray(b.lines) && b.lines[0]?.text === '3. Line a');
    assert.ok(verseItem && verseItem.lines.length === 3, `Soft-break list item must keep verse lines AND marker "3. ": ${allJson}`);
    // Tracked-deleted item must NOT advance counter; empty live numbered paragraph IS item 4 -> nested table item is 5., shared abstractNum is 6.
    assert.ok(allJson.includes('5. Nested cell item'), `Tracked deletion shifted counter or nested table item wrong: ${allJson}`);
    assert.ok(allJson.includes('6. Continues shared abstractNum'), `Second numId sharing abstractNum must continue at 6.: ${allJson}`);
    assert.ok(allJson.includes('1.1 Legal clause'), `w:isLgl must format parent Roman as decimal 1.1: ${allJson}`);
    assert.ok(allJson.includes('(a\u2212b)/c'), `Unicode minus fraction must bracket numerator: ${allJson}`);
    assert.ok(allJson.includes('x^(n\u22121)'), `Unicode minus superscript must bracket exponent: ${allJson}`);
    assert.ok(allJson.includes('(a\u00B1b)/(c\u00D7d)'), `Unicode ±/× fraction must bracket both: ${allJson}`);
    assert.ok(allJson.includes('\u221B(x)'), `Cube root must render as ∛(x): ${allJson}`);
    assert.ok(allJson.includes('root(5, y)'), `Higher root must render as root(5, y): ${allJson}`);
    assert.ok(allJson.includes('sin((a+b)/2)'), `Function of fraction must wrap whole argument: ${allJson}`);
    assert.ok(allJson.includes('ln((x+1)(x\u22121))'), `Function of product of parens must wrap whole argument: ${allJson}`);
  });

  await check('line breaks inside a paragraph, underline, strike-through, superscript and subscript are kept, each on its own letters', async () => {
    const run = (t, rPr = '') => `<w:r>${rPr ? `<w:rPr>${rPr}</w:rPr>` : ''}<w:t xml:space="preserve">${t}</w:t></w:r>`;
    const body = `<w:p>${run('Sign here, ')}${run('Ada Marsh', '<w:u w:val="single"/>')}${run(', keeper of the long quay and of the lamps that stand along it through the winter,')}<w:r><w:br/></w:r>${run('and not ')}${run('Owen Reed', '<w:strike/>')}${run(' or anybody else. H')}${run('2', '<w:vertAlign w:val="subscript"/>')}${run('O and x')}${run('2', '<w:vertAlign w:val="superscript"/>')}</w:p>`;
    const { work } = await importDocxBuffer(tmpDir, makeDocxBuffer({ documentBodyXml: body }), 'signing.docx');
    const dir = path.join(tmpDir, 'books', work.id, 'text'), blocks = [];
    for (const f of (await fs.readdir(dir)).sort()) blocks.push(...JSON.parse(await fs.readFile(path.join(dir, f), 'utf8')).blocks);
    const b = blocks.find((x) => x.text.startsWith('Sign here'));
    assert.equal(b.text, 'Sign here, Ada Marsh, keeper of the long quay and of the lamps that stand along it through the winter,\nand not Owen Reed or anybody else. H2O and x2');
    assert.equal(b.breaks, true);
    assert.deepEqual([b.sub, b.sup].map((r) => r.map(([a, z]) => [b.text.slice(a - 1, a), b.text.slice(a, z)])), [[['H', '2']], [['x', '2']]]);
    assert.deepEqual([b.u.map(([a, z]) => b.text.slice(a, z)), b.strike.map(([a, z]) => b.text.slice(a, z))], [['Ada Marsh'], ['Owen Reed']]);
  });

  await check('strike-off inside struck styles, Google Docs & localized links, character-style sup/sub, and breaks in quotes, footnotes & double breaks', async () => {
    const stylesXml = `<?xml version="1.0" encoding="UTF-8"?>
<w:styles xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
  <w:style w:type="paragraph" w:styleId="StruckPara">
    <w:name w:val="Struck Para"/>
    <w:rPr><w:strike/></w:rPr>
  </w:style>
  <w:style w:type="paragraph" w:styleId="UnstruckChild">
    <w:name w:val="Unstruck Child"/>
    <w:basedOn w:val="StruckPara"/>
    <w:rPr><w:strike w:val="0"/></w:rPr>
  </w:style>
  <w:style w:type="paragraph" w:styleId="DoubleStruck">
    <w:name w:val="Double Struck"/>
    <w:rPr><w:dstrike/></w:rPr>
  </w:style>
  <w:style w:type="character" w:styleId="Lienhypertexte">
    <w:name w:val="Hyperlink"/>
    <w:rPr><w:u w:val="single"/></w:rPr>
  </w:style>
  <w:style w:type="character" w:styleId="SupStyle">
    <w:name w:val="Sup Style"/>
    <w:rPr><w:vertAlign w:val="superscript"/></w:rPr>
  </w:style>
  <w:style w:type="character" w:styleId="SubStyle">
    <w:name w:val="Sub Style"/>
    <w:rPr><w:vertAlign w:val="subscript"/></w:rPr>
  </w:style>
  <w:style w:type="paragraph" w:styleId="Quote">
    <w:name w:val="Quote"/>
  </w:style>
</w:styles>`;

    const footnotesXml = `<?xml version="1.0" encoding="UTF-8"?>
<w:footnotes xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
  <w:footnote w:id="1">
    <w:p>
      <w:r><w:t>First note line</w:t><w:br/><w:t>second note line.</w:t></w:r>
    </w:p>
    <w:p>
      <w:r><w:t>Before gap</w:t><w:br/><w:br/><w:t>after gap.</w:t></w:r>
    </w:p>
  </w:footnote>
</w:footnotes>`;

    const run = (t, rPr = '') => `<w:r>${rPr ? `<w:rPr>${rPr}</w:rPr>` : ''}<w:t xml:space="preserve">${t}</w:t></w:r>`;
    const body = `
      <w:p><w:pPr><w:pStyle w:val="StruckPara"/></w:pPr>${run('Old ')}${run('kept', '<w:strike w:val="0"/>')}${run(' end')}</w:p>
      <w:p><w:pPr><w:pStyle w:val="UnstruckChild"/></w:pPr>${run('Child cleared')}</w:p>
      <w:p><w:pPr><w:pStyle w:val="DoubleStruck"/></w:pPr>${run('Cross ')}${run('plain', '<w:dstrike w:val="false"/>')}</w:p>
      <w:p>
        <w:hyperlink r:id="rId9">${run('Google link', '<w:u w:val="single"/>')}</w:hyperlink>
        ${run(' and ')}
        ${run('French link', '<w:rStyle w:val="Lienhypertexte"/>')}
        ${run(' and ')}
        ${run('real underline', '<w:u w:val="single"/>')}
      </w:p>
      <w:p>
        ${run('H')}${run('2', '<w:rStyle w:val="SubStyle"/>')}${run('O and E=mc')}${run('2', '<w:rStyle w:val="SupStyle"/>')}${run('x', '<w:rStyle w:val="SupStyle"/><w:vertAlign w:val="baseline"/>')}
      </w:p>
      <w:p>
        ${run('Alpha')}<w:r><w:br/><w:br/></w:r>${run('Beta', '<w:b/>')}<w:r><w:footnoteReference w:id="1"/></w:r>
      </w:p>
      <w:p><w:pPr><w:pStyle w:val="Quote"/></w:pPr>
        ${run('Quote line one')}<w:r><w:br/></w:r>${run('quote line two')}<w:r><w:br/><w:br/></w:r>${run('quote line four')}
      </w:p>
    `;

    const buf = makeDocxBuffer({ documentBodyXml: body, stylesXml, footnotesXml });
    const { work } = await importDocxBuffer(tmpDir, buf, 'review-leftovers.docx');
    const ch = JSON.parse(await fs.readFile(path.join(tmpDir, 'books', work.id, 'text', '001.json'), 'utf8'));
    const byStart = (prefix) => ch.blocks.find((b) => b.text.startsWith(prefix));

    const struck = byStart('Old kept');
    assert.deepEqual((struck.strike || []).map(([a, z]) => struck.text.slice(a, z)), ['Old', ' end'], 'run strike="0" must clear inherited strike');
    assert.equal(byStart('Child cleared').strike, undefined, 'child style strike="0" must clear parent strike');
    const dbl = byStart('Cross plain');
    assert.deepEqual((dbl.strike || []).map(([a, z]) => dbl.text.slice(a, z)), ['Cross'], 'run dstrike="false" must clear inherited dstrike');

    const links = byStart('Google link');
    assert.deepEqual((links.u || []).map(([a, z]) => links.text.slice(a, z)), ['real underline'], 'Google Docs and localized Hyperlink styles must not underline');

    const chem = byStart('H2O');
    assert.deepEqual((chem.sub || []).map(([a, z]) => chem.text.slice(a, z)), ['2'], 'character style subscript');
    assert.deepEqual((chem.sup || []).map(([a, z]) => chem.text.slice(a, z)), ['2'], 'character style superscript (with baseline override)');

    const para = byStart('Alpha');
    assert.equal(para.text, 'Alpha\n\nBeta', 'consecutive <w:br/> must stay two breaks');
    assert.equal(para.breaks, true);
    assert.deepEqual((para.strong || []).map(([a, z]) => para.text.slice(a, z)), ['Beta'], 'bold offset stays aligned after double break');

    const quote = ch.blocks.find((b) => b.kind === 'quote');
    assert.equal(quote.text, 'Quote line one\nquote line two\n\nquote line four', 'quotation keeps single and double line breaks');
    assert.equal(quote.breaks, true);

    assert.equal(ch.footnotes.length, 1);
    assert.deepEqual(ch.footnotes[0].paragraphs, ['First note line\nsecond note line.', 'Before gap\n\nafter gap.'], 'footnote keeps single and double line breaks');
  });
} finally {
  await fs.rm(tmpDir, { recursive: true, force: true }).catch(() => {});
}

if (failed > 0) {
  console.log(`\nFAILED: ${failed} check(s)`);
  process.exit(1);
}
console.log('\nAll DOCX numbering & OMML checks passed.');
