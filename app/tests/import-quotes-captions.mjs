#!/usr/bin/env node
/**
 * Tests for:
 *  1. Lists, headings, tables, and figures inside quotations (`<blockquote>`) preserved in order.
 *  2. Unmarked words under a picture inside figure containers: attached as caption when plainly one,
 *     kept as ordinary paragraph(s) when uncertain; multi-paragraph captions spaced cleanly; never dropped.
 *  3. Captions on saved web pages (both dropped HTML files without bundled images and fetched web pages).
 */

import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import AdmZip from 'adm-zip';
import { importEpubBuffer } from '../server/import/epub.mjs';
import { extractHtmlDocument } from '../server/import/html-extract.mjs';
import { importHtmlBuffer } from '../server/import/html.mjs';
import { importWebPage } from '../server/import/web.mjs';

const TINY_PNG = Buffer.from(
  '89504e470d0a1a0a0000000d4948445200000004000000040802000000269309290000001249444154789c63604002606060f80f000104010018dd8d000000000049454e44ae426082',
  'hex'
);

function buildMiniEpub({ title = 'Test Book', author = 'Test Author', bodyHtml = '', images = [] } = {}) {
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
  const imgManifest = images
    .map((img, i) => `<item id="img${i}" href="${img.href}" media-type="${img.mediaType || 'image/png'}"/>`)
    .join('\n    ');
  zip.addFile(
    'OEBPS/content.opf',
    Buffer.from(
      `<?xml version="1.0" encoding="UTF-8"?>
<package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="uid">
  <metadata xmlns:dc="http://purl.org/dc/elements/1.1/">
    <dc:identifier id="uid">urn:uuid:test-${Math.random().toString(36).slice(2)}</dc:identifier>
    <dc:title>${title}</dc:title>
    <dc:creator>${author}</dc:creator>
    <dc:language>en</dc:language>
  </metadata>
  <manifest>
    <item id="ch1" href="ch1.xhtml" media-type="application/xhtml+xml"/>
    ${imgManifest}
  </manifest>
  <spine><itemref idref="ch1"/></spine>
</package>`,
      'utf8'
    )
  );
  zip.addFile(
    'OEBPS/ch1.xhtml',
    Buffer.from(
      `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE html>
<html xmlns="http://www.w3.org/1999/xhtml">
<head><title>${title}</title></head>
<body>
<h1>Chapter One</h1>
${bodyHtml}
</body>
</html>`,
      'utf8'
    )
  );
  for (const img of images) {
    zip.addFile(`OEBPS/${img.href}`, img.buffer || TINY_PNG);
  }
  return zip.toBuffer();
}

async function readFirstChapter(archiveDir, workId) {
  return JSON.parse(await fs.readFile(path.join(archiveDir, 'books', workId, 'text', '001.json'), 'utf8'));
}

let passed = 0;
let failed = 0;

async function check(name, fn) {
  try {
    await fn();
    passed++;
    console.log(`PASS: ${name}`);
  } catch (err) {
    failed++;
    console.error(`FAIL: ${name}\n  ${err?.stack || err}`);
  }
}

const tmpRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'alex-qc-'));

try {
  // 1. List, heading, and table inside a quotation come in, in order, inside the quotation without splitting the chapter
  await check('List, heading, and table inside a blockquote stay in order inside one chapter', async () => {
    const dir = path.join(tmpRoot, 't1');
    const epub = buildMiniEpub({
      title: 'Quoted Provisions',
      bodyHtml: `
        <p>Before the quotation.</p>
        <blockquote>
          <p>Opening quoted line.</p>
          <h2>ARTICLE IV: HARBOUR RULES</h2>
          <ul>
            <li>Vessels anchor south of the buoy.</li>
            <li>Lanterns stay lit until <em>daybreak</em>.</li>
          </ul>
          <ol>
            <li><p>First numbered duty.</p><ul><li>Nested sub-duty.</li></ul></li>
            <li>Second numbered duty.</li>
          </ol>
          <dl>
            <dt>Signal</dt>
            <dd>Two short blasts in fog.</dd>
          </dl>
          <table>
            <caption>Harbour Dues</caption>
            <thead><tr><th>Vessel</th><th>Fee</th></tr></thead>
            <tbody><tr><td>Sloop</td><td>2s</td></tr><tr><td>Brig</td><td>5s</td></tr></tbody>
          </table>
          <p>Closing quoted line.</p>
          <footer>— Port Ordinance, 1842</footer>
        </blockquote>
        <p>After the quotation.</p>
      `,
    });

    const res = await importEpubBuffer(dir, epub, 'quoted.epub');
    assert.equal(res.texts.length, 1, 'Quoted <h2> must not split the chapter');
    const ch = await readFirstChapter(dir, res.work.id);
    const texts = ch.blocks.map((b) => b.text);
    const kinds = ch.blocks.map((b) => b.kind);

    assert.deepEqual(texts, [
      'Before the quotation.',
      'Opening quoted line.',
      'ARTICLE IV: HARBOUR RULES',
      'Vessels anchor south of the buoy.',
      'Lanterns stay lit until daybreak.',
      'First numbered duty.',
      'Nested sub-duty.',
      'Second numbered duty.',
      'Signal',
      'Two short blasts in fog.',
      'Harbour Dues\nVessel | Fee\nSloop | 2s\nBrig | 5s',
      'Closing quoted line.',
      'After the quotation.',
    ]);
    assert.deepEqual(kinds, [
      'p',
      'quote',
      'quote',
      'quote',
      'quote',
      'quote',
      'quote',
      'quote',
      'quote',
      'quote',
      'table',
      'quote',
      'p',
    ]);
    assert.deepEqual(ch.blocks[2].strong, [[0, 'ARTICLE IV: HARBOUR RULES'.length]], 'Quoted heading should be styled strong');
    assert.deepEqual(ch.blocks[4].em, [[24, 32]], 'Emphasis inside quoted list item must be preserved');
    assert.deepEqual(ch.blocks[10].headers, [['Vessel', 'Fee']]);
    assert.deepEqual(ch.blocks[10].rows, [['Sloop', '2s'], ['Brig', '5s']]);
    assert.equal(ch.blocks[10].caption, 'Harbour Dues');
    assert.equal(ch.blocks[11].attribution, '— Port Ordinance, 1842');
  });

  // 2. Attribution after a table-ending blockquote and a figure inside a blockquote are preserved
  await check('Table-only blockquote keeps attribution and figure inside blockquote keeps picture and caption', async () => {
    const dir = path.join(tmpRoot, 't2');
    const epub = buildMiniEpub({
      title: 'Table And Figure Quote',
      images: [{ href: 'sextant.png', buffer: TINY_PNG }],
      bodyHtml: `
        <blockquote>
          <table><tr><th>Year</th><th>Catch</th></tr><tr><td>1850</td><td>400</td></tr></table>
          <footer>— Fishery Return</footer>
        </blockquote>
        <blockquote>
          <p>Examine the instrument:</p>
          <figure>
            <img src="sextant.png" alt="Sextant" />
            <figcaption>The brass sextant of 1848.</figcaption>
          </figure>
          <p>Note the vernier scale.</p>
        </blockquote>
      `,
    });

    const res = await importEpubBuffer(dir, epub, 'tfq.epub');
    const ch = await readFirstChapter(dir, res.work.id);
    assert.equal(ch.blocks[0].kind, 'table');
    assert.equal(ch.blocks[1].kind, 'quote');
    assert.equal(ch.blocks[1].text, '— Fishery Return');
    assert.equal(ch.blocks[2].kind, 'quote');
    assert.equal(ch.blocks[2].text, 'Examine the instrument:');
    assert.equal(ch.blocks[3].kind, 'image');
    assert.equal(ch.blocks[3].caption, 'The brass sextant of 1848.');
    assert.equal(ch.blocks[4].kind, 'quote');
    assert.equal(ch.blocks[4].text, 'Note the vernier scale.');
  });

  // 2b. Single-column table inside a blockquote unwraps cleanly into separate quoted rows (never glued)
  await check('Single-column table inside a blockquote preserves each row separately in order', async () => {
    const dir = path.join(tmpRoot, 't2b');
    const epub = buildMiniEpub({
      title: 'One Column Quoted Table',
      bodyHtml: `
        <blockquote>
          <table>
            <tbody>
              <tr><td>First stanza row.</td></tr>
              <tr><td>Second stanza row.</td></tr>
            </tbody>
          </table>
        </blockquote>
      `,
    });

    const res = await importEpubBuffer(dir, epub, 'onecol.epub');
    const ch = await readFirstChapter(dir, res.work.id);
    assert.deepEqual(
      ch.blocks.map((b) => [b.kind, b.text]),
      [
        ['quote', 'First stanza row.'],
        ['quote', 'Second stanza row.'],
      ]
    );
  });

  // 3. Unmarked words under a picture: plainly a caption vs uncertain long prose vs multi-paragraph vs explicit caption + body text
  await check('Unmarked words under a picture become a caption when plainly one and ordinary paragraphs when uncertain', async () => {
    const dir = path.join(tmpRoot, 't3');
    const longProse =
      'When they reached the headland the wind had shifted to the northwest, driving sheets of cold spray over the low stone wall. They paused beside the rusted gate to look back down the valley, where only a single lantern still burned in the harbour window, and wondered whether the packet boat would make the crossing before nightfall.';
    const epub = buildMiniEpub({
      title: 'Illustrated Coast',
      images: [
        { href: 'a.png', buffer: TINY_PNG },
        { href: 'b.png', buffer: TINY_PNG },
        { href: 'c.png', buffer: TINY_PNG },
        { href: 'd.png', buffer: TINY_PNG },
        { href: 'e.png', buffer: TINY_PNG },
        { href: 'f.png', buffer: TINY_PNG },
      ],
      bodyHtml: `
        <div class="figcenter">
          <img src="a.png" alt="Harbour" />
          <p><i>The Harbour at Dawn.</i></p>
        </div>
        <div class="figcenter">
          <img src="b.png" alt="Bridge" />
          <br />
          Plate IV — The Old Stone Bridge
        </div>
        <div class="figcenter">
          <img src="c.png" alt="Headland" />
          <p>${longProse}</p>
        </div>
        <div class="figcenter">
          <img src="d.png" alt="Village" />
          <p>Short first paragraph.</p>
          <p>Short second paragraph.</p>
          <p>Short third paragraph.</p>
        </div>
        <figure>
          <img src="e.png" alt="Map" />
          <figcaption><p>Plate V.</p><p>The northern coast.</p></figcaption>
          <p>Extra body text inside the figure.</p>
        </figure>
        <div class="figcenter">
          <p>Text standing before the picture.</p>
          <img src="f.png" alt="Lighthouse" />
          <p>The outer lighthouse.</p>
          <p>(Page 84)</p>
        </div>
      `,
    });

    const res = await importEpubBuffer(dir, epub, 'illus.epub');
    const ch = await readFirstChapter(dir, res.work.id);

    // a.png: short unmarked <p> -> caption
    assert.equal(ch.blocks[0].kind, 'image');
    assert.equal(ch.blocks[0].caption, 'The Harbour at Dawn.');

    // b.png: bare text node after <br> -> caption
    assert.equal(ch.blocks[1].kind, 'image');
    assert.equal(ch.blocks[1].caption, 'Plate IV — The Old Stone Bridge');

    // c.png: long narrative paragraph -> image (no caption) + ordinary paragraph
    assert.equal(ch.blocks[2].kind, 'image');
    assert.equal(ch.blocks[2].caption || '', '');
    assert.equal(ch.blocks[3].kind, 'p');
    assert.equal(ch.blocks[3].text, longProse);

    // d.png: 3 unmarked paragraphs -> uncertain -> image + 3 ordinary paragraphs
    assert.equal(ch.blocks[4].kind, 'image');
    assert.equal(ch.blocks[4].caption || '', '');
    assert.deepEqual(
      ch.blocks.slice(5, 8).map((b) => [b.kind, b.text]),
      [
        ['p', 'Short first paragraph.'],
        ['p', 'Short second paragraph.'],
        ['p', 'Short third paragraph.'],
      ]
    );

    // e.png: multi-paragraph <figcaption> joined with a space + extra unmarked paragraph preserved
    assert.equal(ch.blocks[8].kind, 'image');
    assert.equal(ch.blocks[8].caption, 'Plate V. The northern coast.');
    assert.equal(ch.blocks[9].kind, 'p');
    assert.equal(ch.blocks[9].text, 'Extra body text inside the figure.');

    // f.png: unmarked text before image stays ordinary paragraph; short 2-line caption + page ref becomes caption
    assert.equal(ch.blocks[10].kind, 'p');
    assert.equal(ch.blocks[10].text, 'Text standing before the picture.');
    assert.equal(ch.blocks[11].kind, 'image');
    assert.equal(ch.blocks[11].caption, 'The outer lighthouse. (Page 84)');
  });

  // 3b. Review regression tests: inline images inside quoted sentences, <p class="caption"> formatting/ruby/lang,
  //     inline image inside figure prose, table of pictures inside a figure, and explicit figcaption + trailing paragraph
  await check('Inline images in quotes/figures keep sentences whole, <p class="caption"> keeps formatting, and picture tables space cells', async () => {
    const dir = path.join(tmpRoot, 't3b');
    const epub = buildMiniEpub({
      title: 'Inline Pictures And Styled Captions',
      images: [
        { href: 'g.png', buffer: TINY_PNG },
        { href: 'a.png', buffer: TINY_PNG },
        { href: 'b.png', buffer: TINY_PNG },
      ],
      bodyHtml: `
        <blockquote><p id="q7">The letter <img src="g.png" alt="s"/> is rare, <em>very</em> rare.</p></blockquote>
        <blockquote><p>A saying.<a epub:type="noteref" href="#n1"><img src="g.png" alt="*"/></a> More words.</p></blockquote>
        <p><img src="a.png" alt="Ship"/></p>
        <p class="caption" lang="fr" dir="rtl">The <em>great</em> <span class="smcap">Ship</span> <ruby>漢<rt>kan</rt></ruby></p>
        <div class="figure">
          <img src="a.png" alt="Plate"/>
          <p>The letter <img src="g.png" alt="s"/> is rare, very rare indeed, in these old hands. Another sentence. And a third one here.</p>
        </div>
        <figure>
          <table>
            <tr><td><img src="a.png" alt="Left"/></td><td><img src="b.png" alt="Right"/></td></tr>
            <tr><td>Left view</td><td>Right view</td></tr>
          </table>
        </figure>
        <figure>
          <figcaption>Explicit caption.</figcaption>
          <img src="a.png" alt="First"/>
          <img src="b.png" alt="Second"/>
          <p>Trailing paragraph stays prose.</p>
        </figure>
        <aside epub:type="footnote" id="n1"><p>The note.</p></aside>
      `,
    });

    const res = await importEpubBuffer(dir, epub, 'inline-pic.epub');
    const ch = await readFirstChapter(dir, res.work.id);

    // 1. Inline image inside quoted sentence stays ONE quote block and preserves anchor id
    assert.equal(ch.blocks[0].kind, 'quote');
    assert.equal(ch.blocks[0].text, 'The letter is rare, very rare.');
    assert.deepEqual(ch.blocks[0].em, [[20, 24]]);

    const docIds = extractHtmlDocument(
      '<html><body><blockquote><p>First.</p><p id="q7">The letter <img src="g.png" alt="s"/> is rare, <em>very</em> rare.</p></blockquote></body></html>',
      { resolveImage: () => ({ id: 'img-g', mediaType: 'image/png' }) }
    );
    assert.equal(docIds.items.length, 2);
    assert.equal(docIds.items[1].kind, 'quote');
    assert.equal(docIds.items[1].text, 'The letter is rare, very rare.');
    assert.ok(docIds.items[1].ids.includes('q7'), `Expected id q7 on quote item, got: ${JSON.stringify(docIds.items[1].ids)}`);

    // 2. Inline image inside noteref link keeps whole sentence and note offset at 9
    assert.equal(ch.blocks[1].kind, 'quote');
    assert.equal(ch.blocks[1].text, 'A saying. More words.');
    assert.equal(ch.blocks[1].refs?.length, 1);
    assert.equal(ch.blocks[1].refs[0].at, 9);

    // 3. <p class="caption"> outside <figure> keeps em, sc, ruby, lang, dir
    assert.equal(ch.blocks[2].kind, 'image');
    const styledCap = ch.blocks[3];
    assert.equal(styledCap.kind, 'p');
    assert.equal(styledCap.text, 'The great Ship 漢');
    assert.deepEqual(styledCap.em, [[4, 9]]);
    assert.deepEqual(styledCap.sc, [[10, 14]]);
    assert.deepEqual(styledCap.ruby, [[15, 16, 'kan']]);
    assert.equal(styledCap.lang, 'fr');
    assert.equal(styledCap.dir, 'rtl');

    // 4. Inline image inside figure prose does NOT split the sentence into caption + rest
    assert.equal(ch.blocks[4].kind, 'image');
    assert.equal(ch.blocks[4].caption || '', '');
    const figProse = ch.blocks.find((b) => b.kind === 'p' && b.text.includes('in these old hands'));
    assert.ok(figProse, 'Figure prose with inline image must survive whole as a paragraph');
    assert.ok(figProse.text.startsWith('The letter'), `Expected intact sentence, got: ${figProse.text}`);

    // 5. Table of pictures inside <figure> does not glue "Left viewRight view"
    const allJoined = ch.blocks.map((b) => `${b.text || ''} ${b.caption || ''}`).join('\n');
    assert.ok(!allJoined.includes('Left viewRight view'), 'Table cells in figure must not glue without a space');
    assert.ok(allJoined.includes('Left view') && allJoined.includes('Right view'));

    // 6. Explicit <figcaption> + two images + trailing <p>: trailing <p> stays prose
    assert.ok(
      ch.blocks.some((b) => b.kind === 'p' && b.text === 'Trailing paragraph stays prose.'),
      'Unmarked <p> after explicit <figcaption> must stay an ordinary paragraph'
    );
  });

  // 3c. Second-review regressions: standalone picture-only elements in blockquotes (no recursion crash),
  //     tables inside figures with text before pictures, and label-before-picture inside figures
  await check('Standalone pictures in blockquotes do not crash and figure tables with text before pictures keep every picture', async () => {
    const dir = path.join(tmpRoot, 't3c');
    const epub = buildMiniEpub({
      title: 'Standalone Quote Pics And Labelled Figure Tables',
      images: [
        { href: 'a.png', buffer: TINY_PNG },
        { href: 'b.png', buffer: TINY_PNG },
        { href: 'g.png', buffer: TINY_PNG },
      ],
      bodyHtml: `
        <blockquote><p><img src="a.png" alt="Alone"/></p></blockquote>
        <blockquote><p>Words.</p><p><img src="a.png" alt="Mid"/></p><p>More.</p></blockquote>
        <blockquote><p><a href="http://x.example"><img src="a.png" alt="Linked"/></a></p></blockquote>
        <blockquote><p><span><img src="a.png" alt="Spanned"/></span><br/></p></blockquote>
        <blockquote><div><p><img src="a.png" alt="InDiv"/></p></div></blockquote>
        <blockquote><ul><li><p><img src="a.png" alt="InList"/></p></li></ul></blockquote>
        <blockquote><table><tr><td><img src="a.png" alt="InTable"/></td></tr></table></blockquote>
        <blockquote><figure><p>The letter <img src="g.png" alt="s"/> is rare.</p></figure></blockquote>
        <figure><table><tr><td>(a) <img src="a.png" alt="A"/></td><td>(b) <img src="b.png" alt="B"/></td></tr></table></figure>
        <figure><table><tr><td>Left <img src="a.png" alt="L"/></td><td><img src="b.png" alt="R"/></td></tr></table></figure>
        <figure><p>Plate I. <img src="a.png" alt="P1"/></p><figcaption>Cap.</figcaption></figure>
        <figure><div>Left <img src="a.png" alt="D1"/></div></figure>
      `,
    });

    const res = await importEpubBuffer(dir, epub, 'standalone-quote-pics.epub');
    const ch = await readFirstChapter(dir, res.work.id);

    // Every standalone picture in a blockquote imports cleanly without stack overflow
    const imgBlocks = ch.blocks.filter((b) => b.kind === 'image');
    assert.ok(imgBlocks.length >= 13, `Expected at least 13 image blocks across all cases, got ${imgBlocks.length}`);

    // Standalone blockquote with Words. / image / More. keeps order
    const wordsIdx = ch.blocks.findIndex((b) => b.kind === 'quote' && b.text === 'Words.');
    assert.ok(wordsIdx >= 0);
    assert.equal(ch.blocks[wordsIdx + 1].kind, 'image');
    assert.equal(ch.blocks[wordsIdx + 2].kind, 'quote');
    assert.equal(ch.blocks[wordsIdx + 2].text, 'More.');

    // Blockquote figure with inline mid-sentence image stays whole without infinite recursion
    assert.ok(
      ch.blocks.some((b) => b.kind === 'quote' && b.text === 'The letter is rare.'),
      'Inline image inside blockquote figure must stay whole without recursion'
    );

    // Table inside figure with `(a) <img>` and `(b) <img>`: keeps both pictures and does not attach `(b)` to the first
    const aLabelIdx = ch.blocks.findIndex((b) => b.kind === 'p' && b.text === '(a)');
    assert.ok(aLabelIdx >= 0, 'Expected (a) label before first picture');
    assert.equal(ch.blocks[aLabelIdx + 1].kind, 'image');
    assert.equal(ch.blocks[aLabelIdx + 1].caption || '', '', '(b) must not become caption of first picture');
    assert.equal(ch.blocks[aLabelIdx + 2].kind, 'p');
    assert.equal(ch.blocks[aLabelIdx + 2].text, '(b)');
    assert.equal(ch.blocks[aLabelIdx + 3].kind, 'image');

    // `Plate I. <img/>` followed by `<figcaption>Cap.</figcaption>`: Cap. captions the picture
    const plateIdx = ch.blocks.findIndex((b) => b.kind === 'p' && b.text === 'Plate I.');
    assert.ok(plateIdx >= 0);
    assert.equal(ch.blocks[plateIdx + 1].kind, 'image');
    assert.equal(ch.blocks[plateIdx + 1].caption, 'Cap.');

    // `<figure><div>Left <img/></div></figure>`: Left comes BEFORE the picture
    const leftDivIdx = ch.blocks.findLastIndex((b) => b.kind === 'p' && b.text === 'Left');
    assert.ok(leftDivIdx >= 0);
    assert.equal(ch.blocks[leftDivIdx + 1].kind, 'image');

    // Also verify dropped HTML (resolveImage is null) with `<blockquote><p><img/></p></blockquote>` does not crash
    const htmlRes = await importHtmlBuffer(
      path.join(tmpRoot, 't3c-html'),
      Buffer.from('<!doctype html><html><body><blockquote><p><img src="a.png" alt="Alone"/></p></blockquote><p>After.</p></body></html>', 'utf8'),
      'quote-pic.html'
    );
    const htmlCh = await readFirstChapter(path.join(tmpRoot, 't3c-html'), htmlRes.work.id);
    assert.ok(htmlCh.blocks.some((b) => b.text === 'After.'));
  });

  // 4. Saved web page dropped as a single HTML file (no bundled images -> resolveImage is null) keeps every caption & formatting
  await check('Dropped saved HTML web page preserves figcaption, wp-caption, and unmarked picture captions', async () => {
    const dir = path.join(tmpRoot, 't4');
    const html = `<!doctype html>
<html><head><title>Saved Essay</title></head><body>
  <h1>Saved Essay</h1>
  <p>Opening paragraph.</p>
  <figure>
    <img src="Saved%20Essay_files/photo.jpg" alt="Pier" />
    <figcaption><p>The timber pier at <em>low tide</em>.<a href="#fn1" epub:type="noteref">1</a></p><p>Photograph, 1912.</p></figcaption>
  </figure>
  <div class="wp-caption">
    <img src="Saved%20Essay_files/map.jpg" alt="Map" />
    <p class="wp-caption-text">Chart of the outer shoals.</p>
  </div>
  <div class="figcenter">
    <img src="Saved%20Essay_files/sketch.jpg" alt="Sketch" />
    <p>Unmarked pencil sketch.</p>
  </div>
  <aside id="fn1" epub:type="footnote"><p>1. Rebuilt after the storm of 1914.</p></aside>
</body></html>`;

    const res = await importHtmlBuffer(dir, Buffer.from(html, 'utf8'), 'saved-essay.html');
    const ch = await readFirstChapter(dir, res.work.id);
    const texts = ch.blocks.map((b) => b.text);
    assert.ok(texts.includes('The timber pier at low tide. Photograph, 1912.'), `Missing spaced figcaption: ${JSON.stringify(texts)}`);
    assert.ok(texts.includes('Chart of the outer shoals.'), `Missing wp-caption-text: ${JSON.stringify(texts)}`);
    assert.ok(texts.includes('Unmarked pencil sketch.'), `Missing unmarked caption: ${JSON.stringify(texts)}`);

    const figBlock = ch.blocks.find((b) => b.text.includes('The timber pier at low tide.'));
    assert.ok(figBlock.em?.length === 1, 'Italics inside kept caption paragraph must survive');
    assert.equal(figBlock.text.slice(figBlock.em[0][0], figBlock.em[0][1]), 'low tide');
    assert.ok(figBlock.refs?.length === 1, 'Footnote reference inside kept caption paragraph must resolve');
    assert.equal(ch.footnotes.length, 1);
    assert.ok(ch.footnotes[0].paragraphs[0].includes('Rebuilt after the storm'));
  });

  // 5. Fetched web page (importWebPage) preserves captions on both fetched images and missing images
  await check('Fetched web page preserves figcaption, wp-caption, and unmarked figure captions', async () => {
    const dir = path.join(tmpRoot, 't5');
    const srv = http.createServer((req, res) => {
      if (req.url === '/pier.png' || req.url === '/chart.png' || req.url === '/gate.png') {
        res.writeHead(200, { 'Content-Type': 'image/png' });
        res.end(TINY_PNG);
        return;
      }
      res.writeHead(404);
      res.end('Not found');
    });
    await new Promise((resolve) => srv.listen(0, '127.0.0.1', resolve));
    const port = srv.address().port;
    const base = `http://example.test:${port}`;
    try {
      const para =
        'Archival records from the coastal station show how steady measurement across decades revealed tidal changes long before automated gauges arrived.';
      const prose = Array.from({ length: 10 }, (_, i) => `<p>Paragraph ${i + 1}: ${para}</p>`).join('\n');
      const html = `<!doctype html><html><head><title>Coastal Records</title></head><body><article>
        <h1>Coastal Records</h1>
        ${prose}
        <figure>
          <img src="${base}/pier.png" alt="Pier" />
          <figcaption><p>The old pier.</p><p>Winter 1908.</p></figcaption>
        </figure>
        <div class="wp-caption">
          <img src="${base}/chart.png" alt="Chart" />
          <p class="wp-caption-text">Tidal chart of the bay.</p>
        </div>
        <figure>
          <img src="${base}/gate.png" alt="Gate" />
          <p>The harbour gate in fog.</p>
        </figure>
        <figure>
          <img src="${base}/missing.png" alt="Missing" />
          <figcaption>A missing plate whose caption stays.</figcaption>
        </figure>
      </article></body></html>`;

      const res = await importWebPage(dir, `${base}/coastal-records`, {
        _prefetchedHtmlBuffer: Buffer.from(html, 'utf8'),
        _prefetchedFinalUrl: `${base}/coastal-records`,
        _testNetwork: {
          allowHosts: ['example.test'],
          dnsLookup: async () => [{ address: '127.0.0.1', family: 4 }],
        },
      });
      const ch = await readFirstChapter(dir, res.work.id);
      const imgBlocks = ch.blocks.filter((b) => b.kind === 'image');
      assert.equal(imgBlocks.length, 3, `Expected 3 fetched image blocks, got ${imgBlocks.length}`);
      assert.equal(imgBlocks[0].caption, 'The old pier. Winter 1908.');
      assert.equal(imgBlocks[1].caption, 'Tidal chart of the bay.');
      assert.equal(imgBlocks[2].caption, 'The harbour gate in fog.');
      assert.ok(
        ch.blocks.some((b) => b.kind === 'p' && b.text === 'A missing plate whose caption stays.'),
        'Missing web image must still preserve its caption as a paragraph'
      );
    } finally {
      await new Promise((resolve) => srv.close(resolve));
    }
  });
} finally {
  await fs.rm(tmpRoot, { recursive: true, force: true }).catch(() => {});
}

console.log(`passed: ${passed}, failed: ${failed}`);
if (failed > 0) process.exit(1);
