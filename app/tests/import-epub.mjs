#!/usr/bin/env node
// Comprehensive EPUB 2 & 3 importer test suite:
// Verifies opening page selection, backmatter retention (transcriber's notes & licence),
// covers & dominant spine colour, pictures (with dimensions & SVG sanitization), tables,
// verse, block quotes, letters, small caps, drop caps, multi-paragraph & cross-file footnotes
// with exact UTF-16 ref offsets, scene breaks, heading levels, soft-hyphen removal,
// RTL & non-Latin books, nested TOC with chars, real starter books, and malformed inputs.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';
import AdmZip from 'adm-zip';
import { importEpubBuffer } from '../server/epub.mjs';
import { lookup } from '../server/dictionary/english.mjs';
import { extractHtmlDocument } from '../server/import/html-extract.mjs';

const __dir = path.dirname(fileURLToPath(import.meta.url));
const APP_DIR = path.resolve(__dir, '..');
const STARTER_DIR = path.join(APP_DIR, 'starter-library');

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

// Build a valid solid-colour PNG buffer in pure JS (for cover & illustration fixtures).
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
  ihdr[8] = 8; // bit depth
  ihdr[9] = 2; // RGB
  ihdr[10] = 0; ihdr[11] = 0; ihdr[12] = 0;

  const rowLen = 1 + width * 3;
  const raw = Buffer.alloc(rowLen * height);
  for (let y = 0; y < height; y++) {
    const off = y * rowLen;
    raw[off] = 0; // filter None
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

function buildRichEpub3() {
  const zip = new AdmZip();
  const coverPng = makeSolidPng(120, 180, 128, 36, 44); // deep crimson cover
  const figurePng = makeSolidPng(320, 200, 40, 80, 120); // blue illustration
  const dirtySvg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 80" onload="alert(1)"><script>alert('xss')</script><rect width="100" height="80" fill="#224466"/><a xlink:href="javascript:alert(2)"><circle cx="50" cy="40" r="20"/></a></svg>`;

  zip.addFile('mimetype', Buffer.from('application/epub+zip', 'utf8'));
  zip.addFile('META-INF/container.xml', Buffer.from(`<?xml version="1.0" encoding="UTF-8"?>
<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container">
  <rootfiles>
    <rootfile full-path="OEBPS/package.opf" media-type="application/oebps-package+xml"/>
  </rootfiles>
</container>`, 'utf8'));

  zip.addFile('OEBPS/package.opf', Buffer.from(`<?xml version="1.0" encoding="UTF-8"?>
<package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="uid">
  <metadata xmlns:dc="http://purl.org/dc/elements/1.1/">
    <dc:identifier id="uid">urn:uuid:rich-epub3-fixture</dc:identifier>
    <dc:title id="t1">The Northern Atlas</dc:title>
    <meta refines="#t1" property="title-type">main</meta>
    <dc:title id="t2">Charts and Letters</dc:title>
    <meta refines="#t2" property="title-type">subtitle</meta>
    <dc:creator id="c1">Eleanor Vance</dc:creator>
    <meta refines="#c1" property="role">aut</meta>
    <meta refines="#c1" property="file-as">Vance, Eleanor</meta>
    <dc:creator id="c2">Thomas Reid</dc:creator>
    <meta refines="#c2" property="role">trl</meta>
    <dc:language>en</dc:language>
    <dc:subject>Cartography</dc:subject>
    <dc:subject>Voyages</dc:subject>
    <meta property="original-publication">1884</meta>
    <meta property="dcterms:modified">2026-01-01T00:00:00Z</meta>
  </metadata>
  <manifest>
    <item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/>
    <item id="css" href="styles/book.css" media-type="text/css"/>
    <item id="cover-img" href="images/cover.png" media-type="image/png" properties="cover-image"/>
    <item id="fig1" href="images/chart.png" media-type="image/png"/>
    <item id="fig2" href="images/compass.svg" media-type="image/svg+xml"/>
    <item id="cover" href="text/cover.xhtml" media-type="application/xhtml+xml"/>
    <item id="imprint" href="text/imprint.xhtml" media-type="application/xhtml+xml"/>
    <item id="transcriber" href="text/transcriber.xhtml" media-type="application/xhtml+xml"/>
    <item id="ch1" href="text/ch1.xhtml" media-type="application/xhtml+xml"/>
    <item id="ch2" href="text/ch2.xhtml" media-type="application/xhtml+xml"/>
    <item id="endnotes" href="text/endnotes.xhtml" media-type="application/xhtml+xml"/>
    <item id="colophon" href="text/colophon.xhtml" media-type="application/xhtml+xml"/>
  </manifest>
  <spine>
    <itemref idref="cover"/>
    <itemref idref="imprint"/>
    <itemref idref="transcriber"/>
    <itemref idref="ch1"/>
    <itemref idref="ch2"/>
    <itemref idref="endnotes"/>
    <itemref idref="colophon"/>
  </spine>
</package>`, 'utf8'));

  zip.addFile('OEBPS/styles/book.css', Buffer.from(`
    .small-c { font-variant: small-caps; }
    .dc-init { float: left; font-size: 3em; line-height: 0.8; }
    .emph { font-style: italic; }
    .ind2 { padding-left: 4em; }
  `, 'utf8'));

  zip.addFile('OEBPS/images/cover.png', coverPng);
  zip.addFile('OEBPS/images/chart.png', figurePng);
  zip.addFile('OEBPS/images/compass.svg', Buffer.from(dirtySvg, 'utf8'));

  zip.addFile('OEBPS/nav.xhtml', Buffer.from(`<?xml version="1.0" encoding="UTF-8"?>
<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops">
<body>
  <nav epub:type="toc">
    <ol>
      <li><a href="text/ch1.xhtml">Part I: Soundings</a>
        <ol>
          <li><a href="text/ch1.xhtml#ch1">Chapter 1. The Coastline</a></li>
          <li><a href="text/ch2.xhtml">Chapter 2. Letters and Verse</a></li>
        </ol>
      </li>
      <li><a href="text/colophon.xhtml">Colophon</a></li>
    </ol>
  </nav>
  <nav epub:type="landmarks">
    <ol>
      <li><a epub:type="cover" href="text/cover.xhtml">Cover</a></li>
      <li><a epub:type="bodymatter" href="text/ch1.xhtml">Start of Reading</a></li>
      <li><a epub:type="colophon" href="text/colophon.xhtml">Colophon</a></li>
    </ol>
  </nav>
</body>
</html>`, 'utf8'));

  zip.addFile('OEBPS/text/cover.xhtml', Buffer.from(`<?xml version="1.0" encoding="UTF-8"?>
<html xmlns="http://www.w3.org/1999/xhtml"><body epub:type="cover"><img src="../images/cover.png" alt="Cover"/></body></html>`, 'utf8'));

  zip.addFile('OEBPS/text/imprint.xhtml', Buffer.from(`<?xml version="1.0" encoding="UTF-8"?>
<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops">
<body epub:type="imprint"><h1>Imprint</h1><p>This digital edition is released under a public domain licence for all readers.</p></body></html>`, 'utf8'));

  zip.addFile('OEBPS/text/transcriber.xhtml', Buffer.from(`<?xml version="1.0" encoding="UTF-8"?>
<html xmlns="http://www.w3.org/1999/xhtml">
<body><h2>Transcriber's Notes</h2><p>Obvious printer errors in the 1884 edition were silently corrected.</p></body></html>`, 'utf8'));

  zip.addFile('OEBPS/text/ch1.xhtml', Buffer.from(`<?xml version="1.0" encoding="UTF-8"?>
<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops">
<body>
  <h1 id="ch1">Chapter 1. The Coastline</h1>
  <p><span class="dc-init">W</span>e sailed past the <span class="small-c">Admiralty</span> shoal at dawn\u00ADlight with <em>heavy</em> soundings.<a epub:type="noteref" href="endnotes.xhtml#note-1">1</a></p>
  <h3>Sounding Table</h3>
  <table>
    <caption>Depths along the north channel</caption>
    <thead><tr><th>Station</th><th>Fathoms</th></tr></thead>
    <tbody>
      <tr><td>North Point</td><td>14</td></tr>
      <tr><td>Outer Bar</td><td>9</td></tr>
    </tbody>
  </table>
  <figure>
    <img src="../images/chart.png" alt="North channel chart"/>
    <figcaption>Fig. 1. Sketch of the north channel.</figcaption>
  </figure>
  <figure>
    <img src="../images/compass.svg" alt="Compass diagram"/>
    <figcaption>Fig. 2. Compass rose.</figcaption>
  </figure>
  <p class="asterism">* * *</p>
  <blockquote>
    <p>No chart is finished until the sea stops moving.</p>
    <footer>Capt. John Harrow, 1841</footer>
  </blockquote>
</body>
</html>`, 'utf8'));

  zip.addFile('OEBPS/text/ch2.xhtml', Buffer.from(`<?xml version="1.0" encoding="UTF-8"?>
<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops">
<body>
  <h1>Chapter 2. Letters and Verse</h1>
  <section epub:type="z3998:letter">
    <p class="dateline">Leith, 14 October 1883</p>
    <p class="salutation">My dear Sister,</p>
    <p>The fog lifted over the pier before noon.<a epub:type="noteref" href="endnotes.xhtml#note-2">2</a></p>
    <p class="signature">Yours ever, Eleanor</p>
  </section>
  <hr/>
  <div epub:type="z3998:poem">
    <div class="stanza">
      <div class="line">Grey water at the sill,</div>
      <div class="line ind2"><em>white</em> chalk beneath the hill.</div>
    </div>
  </div>
</body>
</html>`, 'utf8'));

  zip.addFile('OEBPS/text/endnotes.xhtml', Buffer.from(`<?xml version="1.0" encoding="UTF-8"?>
<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops">
<body epub:type="endnotes">
  <h1>Endnotes</h1>
  <ol epub:type="endnotes">
    <li id="note-1" epub:type="rearnote">
      <p>The <em>Admiralty</em> <mark>chart</mark> of 1879 listed this shoal as doubtful.</p>
      <p>Subsequent surveys in 1882 confirmed nine fathoms at low tide. <a href="ch1.xhtml" epub:type="backlink">↩</a></p>
    </li>
    <li id="note-2" epub:type="rearnote">
      <p>Written from the custom house steps at Leith.</p>
    </li>
  </ol>
</body>
</html>`, 'utf8'));

  zip.addFile('OEBPS/text/colophon.xhtml', Buffer.from(`<?xml version="1.0" encoding="UTF-8"?>
<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops">
<body epub:type="colophon"><h1>Colophon</h1><p>Typeset for Alexandria tests.</p></body></html>`, 'utf8'));

  return zip.toBuffer();
}

function buildRtlEpub2() {
  const zip = new AdmZip();
  const coverPng = makeSolidPng(100, 150, 28, 76, 98);
  zip.addFile('mimetype', Buffer.from('application/epub+zip', 'utf8'));
  zip.addFile('META-INF/container.xml', Buffer.from(`<?xml version="1.0" encoding="UTF-8"?>
<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container">
  <rootfiles><rootfile full-path="content.opf" media-type="application/oebps-package+xml"/></rootfiles>
</container>`, 'utf8'));
  zip.addFile('content.opf', Buffer.from(`<?xml version="1.0" encoding="UTF-8"?>
<package xmlns="http://www.idpf.org/2007/opf" version="2.0" unique-identifier="id">
  <metadata xmlns:dc="http://purl.org/dc/elements/1.1/">
    <dc:title>رحلة الشمال</dc:title>
    <dc:creator>ابن بطوطة</dc:creator>
    <dc:language>ar</dc:language>
    <meta name="cover" content="cov"/>
  </metadata>
  <manifest>
    <item id="ncx" href="toc.ncx" media-type="application/x-dtbncx+xml"/>
    <item id="cov" href="cover.png" media-type="image/png"/>
    <item id="p1" href="p1.xhtml" media-type="application/xhtml+xml"/>
    <item id="p2" href="p2.xhtml" media-type="application/xhtml+xml"/>
  </manifest>
  <spine toc="ncx" page-progression-direction="rtl">
    <itemref idref="p1"/>
    <itemref idref="p2"/>
  </spine>
</package>`, 'utf8'));
  zip.addFile('cover.png', coverPng);
  zip.addFile('toc.ncx', Buffer.from(`<?xml version="1.0" encoding="UTF-8"?>
<ncx xmlns="http://www.daisy.org/z3986/2005/ncx/" version="2005-1">
  <navMap>
    <navPoint id="n1" playOrder="1">
      <navLabel><text>القسم الأول</text></navLabel>
      <content src="p1.xhtml"/>
      <navPoint id="n2" playOrder="2">
        <navLabel><text>الفصل الثاني</text></navLabel>
        <content src="p2.xhtml"/>
      </navPoint>
    </navPoint>
  </navMap>
</ncx>`, 'utf8'));
  zip.addFile('p1.xhtml', Buffer.from(`<?xml version="1.0" encoding="UTF-8"?>
<html xmlns="http://www.w3.org/1999/xhtml" dir="rtl" xml:lang="ar"><body><h1>القسم الأول</h1><p>بدأت الرحلة عند الفجر نحو البحر الأبيض المتوسط.</p></body></html>`, 'utf8'));
  zip.addFile('p2.xhtml', Buffer.from(`<?xml version="1.0" encoding="UTF-8"?>
<html xmlns="http://www.w3.org/1999/xhtml" dir="rtl" xml:lang="ar"><body><h1>الفصل الثاني</h1><p>كانت الرياح هادئة والنجوم واضحة في السماء.</p></body></html>`, 'utf8'));
  return zip.toBuffer();
}

async function run() {
  const tmpArchive = await fs.mkdtemp(path.join(os.tmpdir(), 'alex-epub-test-'));

  try {
    // 1. Rich EPUB 3 fixture: every structural & typographic feature
    await check('EPUB 3 extracts opening chapter first, keeps transcriber/imprint/colophon at end, and parses all rich elements', async () => {
      const res = await importEpubBuffer(tmpArchive, buildRichEpub3(), 'northern-atlas.epub');
      const { work, texts } = res;
      assert.equal(work.title, 'The Northern Atlas');
      assert.equal(work.subtitle, 'Charts and Letters');
      assert.equal(work.author, 'Eleanor Vance');
      assert.equal(work.authorSort, 'Vance, Eleanor');
      assert.equal(work.translator, 'Thomas Reid');
      assert.equal(work.year, 1884);
      assert.equal(work.dir, 'ltr');
      assert.equal(work.sourceFormat, 'epub');

      // Cover with exact dimensions & dominant crimson spine colour (not near-white!)
      assert.ok(work.cover && work.cover.file === 'cover.png', 'Missing cover.png');
      assert.equal(work.cover.width, 120);
      assert.equal(work.cover.height, 180);
      assert.ok(/^#[0-9a-f]{6}$/i.test(work.spineColor), `Invalid spineColor: ${work.spineColor}`);
      const r = parseInt(work.spineColor.slice(1, 3), 16);
      const g = parseInt(work.spineColor.slice(3, 5), 16);
      assert.ok(r > g + 20, `Expected crimson-dominant spineColor from red cover, got ${work.spineColor}`);

      // Nested TOC with chars
      assert.ok(Array.isArray(work.toc) && work.toc.length >= 1, 'Missing TOC tree');
      assert.ok(work.toc[0].children && work.toc[0].children.length === 2, 'Expected nested TOC children');
      assert.ok(typeof work.toc[0].children[0].chars === 'number' && work.toc[0].children[0].chars > 0, 'Missing chars on TOC node');

      // Load chapter files in natural order
      const textDir = path.join(tmpArchive, 'books', work.id, 'text');
      const files = (await fs.readdir(textDir)).filter((f) => f.endsWith('.json')).sort();
      assert.equal(files.length, 5, `Expected 2 body + 3 backmatter chapters, got ${files.length}`);

      const ch1 = JSON.parse(await fs.readFile(path.join(textDir, files[0]), 'utf8'));
      const ch2 = JSON.parse(await fs.readFile(path.join(textDir, files[1]), 'utf8'));
      const back = await Promise.all(files.slice(2).map(async (f) => JSON.parse(await fs.readFile(path.join(textDir, f), 'utf8'))));

      // First real page is Chapter 1, NOT cover/imprint/transcriber
      assert.equal(ch1.matter, 'body');
      assert.equal(ch1.label, 'Chapter 1');
      assert.equal(ch1.title, 'The Coastline');
      assert.equal(work.startTextId, ch1.id);
      assert.ok(ch1.chars > 0, 'Chapter missing chars count');

      // Transcriber's Notes, Imprint, and Colophon are KEPT at the end
      assert.ok(back.every((b) => b.matter === 'back'), 'Backmatter chapters must have matter="back"');
      const backCombined = back.map((b) => b.title + ' ' + b.blocks.map((x) => x.text).join(' ')).join(' ');
      assert.ok(/Obvious printer errors/i.test(backCombined), 'Transcriber note was dropped instead of kept at end');
      assert.ok(/public domain licence/i.test(backCombined), 'Imprint/licence was dropped instead of kept at end');
      assert.ok(/Typeset for Alexandria/i.test(backCombined), 'Colophon was dropped instead of kept at end');

      // Paragraph 1: dropcap, smallcaps, italics, soft-hyphen stripped, footnote ref offset exact & printed mark absent from text
      const p1 = ch1.blocks[0];
      assert.equal(p1.text, 'We sailed past the Admiralty shoal at dawnlight with heavy soundings.');
      assert.ok(!p1.text.includes('\u00AD'), 'Soft hyphen leaked into block text');
      assert.deepEqual(p1.dropcap, { chars: 1, text: 'W' });
      assert.equal(p1.text.slice(p1.sc[0][0], p1.sc[0][1]), 'Admiralty');
      assert.equal(p1.text.slice(p1.em[0][0], p1.em[0][1]), 'heavy');
      assert.ok(Array.isArray(p1.refs) && p1.refs.length === 1, 'Missing refs on block 1');
      assert.equal(p1.refs[0].at, p1.text.length, 'Footnote ref offset mismatch');
      assert.equal(p1.refs[0].mark, '1');
      assert.equal(p1.refs[0].id, `${ch1.id}:fn1`);

      // Multi-paragraph cross-file footnote resolved into ch1
      assert.equal(ch1.footnotes.length, 1);
      assert.equal(ch1.footnotes[0].paragraphs.length, 2, 'Expected 2-paragraph footnote');
      assert.ok(ch1.footnotes[0].em && ch1.footnotes[0].em[0].length === 1, 'Expected italic range in footnote paragraph 1');
      const fnP0 = ch1.footnotes[0].paragraphs[0];
      assert.equal(ch1.footnotes[0].mark, p1.refs[0].mark);
      assert.deepEqual(ch1.footnotes[0].highlight, [[[14, 19]], []]);
      const [fnS, fnE] = ch1.footnotes[0].em[0][0];
      assert.equal(fnP0.slice(fnS, fnE), 'Admiralty');

      // Heading with level
      const subH = ch1.blocks.find((b) => b.kind === 'h');
      assert.ok(subH && subH.level === 3 && subH.text === 'Sounding Table', 'Heading level=3 missing');

      // Table
      const tbl = ch1.blocks.find((b) => b.kind === 'table');
      assert.ok(tbl, 'Table block missing');
      assert.equal(tbl.caption, 'Depths along the north channel');
      assert.deepEqual(tbl.headers, [['Station', 'Fathoms']]);
      assert.deepEqual(tbl.rows, [['North Point', '14'], ['Outer Bar', '9']]);

      // Pictures (PNG + sanitized SVG with pixel dimensions)
      const imgs = ch1.blocks.filter((b) => b.kind === 'image');
      assert.equal(imgs.length, 2, `Expected 2 images, got ${imgs.length}`);
      assert.equal(imgs[0].width, 320);
      assert.equal(imgs[0].height, 200);
      assert.equal(imgs[0].caption, 'Fig. 1. Sketch of the north channel.');
      assert.equal(imgs[1].width, 100);
      assert.equal(imgs[1].height, 80);
      const svgDisk = await fs.readFile(path.join(tmpArchive, 'books', work.id, imgs[1].src), 'utf8');
      assert.ok(!/<script/i.test(svgDisk), 'SVG script was not sanitized');
      assert.ok(!/onload=/i.test(svgDisk), 'SVG event handler was not sanitized');
      assert.ok(!/javascript:/i.test(svgDisk), 'SVG javascript: URI was not sanitized');

      // Scene break & blockquote with attribution
      const brk = ch1.blocks.find((b) => b.kind === 'break');
      assert.ok(brk && brk.text === '* * *', 'Scene break missing printed ornament');
      const quote = ch1.blocks.find((b) => b.kind === 'quote');
      assert.ok(quote && quote.text.includes('No chart is finished') && quote.attribution === 'Capt. John Harrow, 1841');

      // Chapter 2: letter, <hr> break, and indented verse
      const letter = ch2.blocks.find((b) => b.kind === 'letter');
      assert.ok(letter, 'Letter block missing');
      assert.equal(letter.dateline, 'Leith, 14 October 1883');
      assert.equal(letter.salutation, 'My dear Sister,');
      assert.equal(letter.signature, 'Yours ever, Eleanor');
      assert.equal(letter.refs.length, 1);
      assert.equal(ch2.footnotes.length, 1);

      const hrBrk = ch2.blocks.find((b) => b.kind === 'break');
      assert.ok(hrBrk && hrBrk.text === '', '<hr> scene break should have empty text');

      const verse = ch2.blocks.find((b) => b.kind === 'verse');
      assert.ok(verse && verse.lines.length === 2, 'Verse stanza missing');
      assert.ok(verse.lines[1].indent >= 1, 'Verse line indentation not preserved');
      assert.equal(verse.text.slice(verse.em[0][0], verse.em[0][1]), 'white');
    });

    await check('the lines of a poem keep their steps, also when they are made with spaces that hold or were typed', async () => {
      const { extractHtmlDocument } = await import('../server/import/html-extract.mjs'), n = (k) => '&nbsp;'.repeat(k);
      const steps = (html) => { const it = extractHtmlDocument(`<html><body><h1>One</h1>${html}</body></html>`, { sourcePath: 'a.xhtml' }).items.find((x) => x.kind === 'verse'); assert.equal(it.text, it.lines.map((l) => l.text).join('\n')); return it.lines.map((l) => [l.indent || 0, l.text]); };
      assert.deepEqual(steps(`<p>Lord, who createdst man in wealth and store,<br/>${n(3)}Though foolishly he lost the same,<br/>${n(6)}Decaying more and more,<br/>${n(9)}Till he became<br/>${n(12)}Most poor.</p>`).map(([k]) => k), [0, 1, 2, 3, 4]);
      assert.deepEqual(steps(`<p>${n(4)}Glory be to God for dappled things,<br/>${n(4)}For skies of couple-colour<br/>${n(8)}<i>as</i> a brinded cow;<br/>${n(4)}For rose-moles all in stipple</p>`), [[0, 'Glory be to God for dappled things,'], [0, 'For skies of couple-colour'], [1, 'as a brinded cow;'], [0, 'For rose-moles all in stipple']]);
      assert.deepEqual(steps('<div class="poem"><p>Tyger Tyger, burning bright,<br/>&#8195;In the forests of the night;</p></div>'), [[0, 'Tyger Tyger, burning bright,'], [1, 'In the forests of the night;']]);
      assert.deepEqual(steps('<pre>  A line that is set\n      as it was typed\n  and one more</pre>'), [[0, 'A line that is set'], [1, 'as it was typed'], [0, 'and one more']]);
      // How the file itself is laid out is no step: after a break, in a line of its own, before spaces that hold and between them.
      const poem = ['Tyger Tyger, burning bright,', 'In the forests of the night;', 'What immortal hand or eye,', 'Could frame thy fearful symmetry?'], flat = poem.map((l) => [0, l]);
      for (const gap of ['\n', '\n      ', '\r\n\t\t', '      ']) {
        assert.deepEqual(steps(`<p>${poem.join(`<br/>${gap}`)}</p>`), flat);
        assert.deepEqual(steps(`<div class="poem"><p>${gap}${poem.map((l) => `<span class="line">${gap}<i>${gap}${l}</i></span>`).join(gap)}</p></div>`), flat);
        assert.deepEqual(steps(`<p>${poem[0]}<br/>${gap}${n(3)}${gap}${poem[1]}<br/>${gap}${poem[2]}<br/>${gap}${n(6)}${poem[3]}</p>`).map(([k]) => k), [0, 1, 0, 2]);
        assert.deepEqual(steps(`<p>${n(4)}${poem[0]}<br/>${n(4)}${gap}${poem[1]}<br/>${n(4)}${poem[2]}</p>`).map(([k]) => k), [0, 0, 0]);
        // A poem the book's style pushes in as a whole keeps its steps as well.
        assert.deepEqual(steps(`<style>p.poem { margin-left: 10% }</style><p class="poem">${poem[0]}<br/>${gap}${n(4)}${poem[1]}<br/>${gap}${poem[2]}<br/>${gap}${n(4)}${poem[3]}</p>`).map(([k]) => k), [1, 2, 1, 2]);
      }
    });

    await check('a table that was typed with its parts side by side comes in part after part', async () => {
      const { extractHtmlDocument } = await import('../server/import/html-extract.mjs');
      const parts = (pre) => extractHtmlDocument(`<html><body><h1>One</h1><p>So it stands:</p><pre>${pre}</pre><p>And so on.</p></body></html>`, { sourcePath: 'a.xhtml' }).items.filter((x) => x.kind === 'verse');
      const four = parts(`
                     THE WINDS

                        1
                 <i>Of the north</i>
                     Boreas

              2                         3
        <i>Of the east               Of the west</i>
        Eurus, who brings         Zephyrus
        warm rain
                        4
                 <i>Of the south</i>
             Notus<a href="#n1" id="r1"><sup>[1]</sup></a>
`);
      assert.deepEqual(four.map((x) => x.text), ['THE WINDS', '1\nOf the north\nBoreas', '2\nOf the east\nEurus, who brings\nwarm rain', '3\nOf the west\nZephyrus', '4\nOf the south\nNotus[1]']);
      assert.deepEqual(four.map((x) => (x.em || []).map(([s, e]) => x.text.slice(s, e))), [[], ['Of the north'], ['Of the east'], ['Of the west'], ['Of the south']]);
      assert.equal(four.at(-1).fnHrefs.length, 1, 'its note stays where it was');
      // Rows that belong together, and numbers that head nothing beside each other, stay as they were typed.
      assert.deepEqual(parts('Monday      4\nTuesday     5').map((x) => x.lines.map((l) => l.text)), [['Monday 4', 'Tuesday 5']]);
      assert.deepEqual(parts('  1          2\n a line that goes across\n  3          4').map((x) => x.lines.map((l) => l.text)), [['1 2', 'a line that goes across', '3 4']]);
    });

    // 2. EPUB 2 RTL Arabic fixture with nested NCX TOC and non-Latin slug
    await check('EPUB 2 RTL Arabic book preserves dir=rtl, NCX nested TOC, cover, and unique non-Latin slug', async () => {
      const res = await importEpubBuffer(tmpArchive, buildRtlEpub2(), 'arabic-voyage.epub');
      assert.equal(res.work.dir, 'rtl');
      assert.equal(res.work.language, 'Arabic');
      assert.ok(res.work.id.startsWith('w-'), 'Expected w- work id');
      assert.ok(res.work.cover && res.work.cover.width === 100 && res.work.cover.height === 150);
      assert.ok(res.work.toc.length === 1 && res.work.toc[0].children?.length === 1, 'NCX nested TOC not preserved');
      const textDir = path.join(tmpArchive, 'books', res.work.id, 'text');
      const ch1 = JSON.parse(await fs.readFile(path.join(textDir, '001.json'), 'utf8'));
      assert.equal(ch1.dir, 'rtl');
      assert.ok(ch1.blocks[0].text.includes('بدأت الرحلة'));
    });

    await check('the cover Project Gutenberg makes for a book without one is left out, and a real one stays', async () => {
      const read = (name) => fs.readFile(path.join(STARTER_DIR, name)), cover = async (buf, name) => (await importEpubBuffer(await fs.mkdtemp(path.join(tmpArchive, 'covers-')), buf, name)).work.cover;
      const phaedrus = await read('phaedrus.epub'), elsewhere = new AdmZip(phaedrus); elsewhere.updateFile('OEBPS/content.opf', Buffer.from(elsewhere.readAsText('OEBPS/content.opf').replace(/(www\.)?gutenberg\.org/g, 'example.org')));
      assert.deepEqual((await Promise.all([cover(phaedrus, 'phaedrus.epub'), read('emerson-essays.epub').then((b) => cover(b, 'emerson-essays.epub')), read('urn-burial.epub').then((b) => cover(b, 'urn-burial.epub')), cover(elsewhere.toBuffer(), 'elsewhere.epub')])).map(Boolean), [false, false, true, true]);
    });

    // 3. Real starter-library EPUBs: reader-like checks on real books
    await check('Real starter-library EPUBs open at real text, keep backmatter at end, preserve order, and do not fabricate labels', async () => {
      // Moby-Dick
      const mdBuf = await fs.readFile(path.join(STARTER_DIR, 'moby-dick.epub'));
      const mdRes = await importEpubBuffer(tmpArchive, mdBuf, 'moby-dick.epub');
      const mdDir = path.join(tmpArchive, 'books', mdRes.work.id, 'text');
      const mdFiles = (await fs.readdir(mdDir)).filter((f) => f.endsWith('.json')).sort();
      const mdFirst = JSON.parse(await fs.readFile(path.join(mdDir, mdFiles[0]), 'utf8'));
      const mdLast = JSON.parse(await fs.readFile(path.join(mdDir, mdFiles[mdFiles.length - 1]), 'utf8'));
      assert.ok(!/transcriber/i.test(mdFirst.blocks[0].text), 'Moby-Dick opened on Transcriber notes');
      assert.equal(mdLast.matter, 'back', 'Moby-Dick Transcriber notes should be kept at end');

      // Frankenstein: reading order Letter 1..4 then Chapter 1..24 (Chapter 4 must NOT be last!)
      const frBuf = await fs.readFile(path.join(STARTER_DIR, 'frankenstein.epub'));
      const frRes = await importEpubBuffer(tmpArchive, frBuf, 'frankenstein.epub');
      const frDir = path.join(tmpArchive, 'books', frRes.work.id, 'text');
      const frFiles = (await fs.readdir(frDir)).filter((f) => f.endsWith('.json')).sort();
      const fr0 = JSON.parse(await fs.readFile(path.join(frDir, frFiles[0]), 'utf8'));
      const fr4 = JSON.parse(await fs.readFile(path.join(frDir, frFiles[4]), 'utf8'));
      const frLast = JSON.parse(await fs.readFile(path.join(frDir, frFiles[frFiles.length - 1]), 'utf8'));
      assert.equal(fr0.label, 'Letter 1');
      assert.equal(fr4.label, 'Chapter 1');
      assert.equal(frLast.label, 'Chapter 24');

      // Walden: Economy must NOT have a fabricated "Chapter 2" label
      const waBuf = await fs.readFile(path.join(STARTER_DIR, 'walden.epub'));
      const waRes = await importEpubBuffer(tmpArchive, waBuf, 'walden.epub');
      const waDir = path.join(tmpArchive, 'books', waRes.work.id, 'text');
      const waFiles = (await fs.readdir(waDir)).filter((f) => f.endsWith('.json')).sort();
      const waEcon = JSON.parse(await fs.readFile(path.join(waDir, waFiles[1]), 'utf8'));
      assert.equal(waEcon.title, 'Economy');
      assert.ok(!waEcon.label, `Walden Economy must not have fabricated label, got ${waEcon.label}`);

      // Heart of Darkness opens at part I ("The Nellie...") not "by Joseph Conrad"
      const hdBuf = await fs.readFile(path.join(STARTER_DIR, 'heart-of-darkness.epub'));
      const hdRes = await importEpubBuffer(tmpArchive, hdBuf, 'heart-of-darkness.epub');
      const hdDir = path.join(tmpArchive, 'books', hdRes.work.id, 'text');
      const hdFirst = JSON.parse(await fs.readFile(path.join(hdDir, '001.json'), 'utf8'));
      assert.ok(hdFirst.blocks[0].text.includes('The Nellie'), `Heart of Darkness opened at: ${hdFirst.blocks[0].text}`);
    });

    // 4. Regression tests for blind review findings (Gutenberg footnotes, lists in footnotes, loose text,
    //    duplicate short title collision, letra dropcap + heading caption, Colophon in title, z3998:poem,
    //    SVG allowlist sanitization, numeric entities, MathML, UTF-16/Latin-1, DRM, opf:-prefixed elements)
    await check('Gutenberg footnotes, unresolved markers, lists in footnotes, loose text, letra dropcaps, z3998:poem, and Colophon title work', async () => {
      const zip = new AdmZip();
      const letterPng = makeSolidPng(40, 40, 20, 40, 60);
      const headerPng = makeSolidPng(200, 80, 90, 60, 40);
      zip.addFile('mimetype', Buffer.from('application/epub+zip', 'utf8'));
      zip.addFile('META-INF/container.xml', Buffer.from(`<?xml version="1.0" encoding="UTF-8"?>
<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container">
  <rootfiles><rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/></rootfiles>
</container>`, 'utf8'));
      zip.addFile('OEBPS/content.opf', Buffer.from(`<?xml version="1.0" encoding="UTF-8"?>
<opf:package xmlns:opf="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="u">
  <opf:metadata xmlns:dc="http://purl.org/dc/elements/1.1/">
    <dc:identifier id="u">urn:uuid:reg-1</dc:identifier>
    <dc:title>Les Mis&#233;rables Notes</dc:title>
    <dc:creator>Victor Hugo</dc:creator>
    <dc:language>en</dc:language>
  </opf:metadata>
  <opf:manifest>
    <opf:item id="i1" href="m.png" media-type="image/png"/>
    <opf:item id="i2" href="hdr.png" media-type="image/png"/>
    <opf:item id="c1" href="c1.xhtml" media-type="application/xhtml+xml"/>
    <opf:item id="c2" href="c2.xhtml" media-type="application/xhtml+xml"/>
    <opf:item id="c3" href="c3.xhtml" media-type="application/xhtml+xml"/>
    <opf:item id="c4" href="c4.xhtml" media-type="application/xhtml+xml"/>
    <opf:item id="fn" href="fn.xhtml" media-type="application/xhtml+xml"/>
  </opf:manifest>
  <opf:spine>
    <opf:itemref idref="c1"/>
    <opf:itemref idref="c2"/>
    <opf:itemref idref="c3"/>
    <opf:itemref idref="c4"/>
    <opf:itemref idref="fn"/>
  </opf:spine>
</opf:package>`, 'utf8'));
      zip.addFile('OEBPS/m.png', letterPng);
      zip.addFile('OEBPS/hdr.png', headerPng);
      zip.addFile('OEBPS/c1.xhtml', Buffer.from(`<?xml version="1.0" encoding="UTF-8"?>
<html xmlns="http://www.w3.org/1999/xhtml"><body>
  <h1>The Colophon of Kells</h1>
  <p>From the fair sea<a href="fn.xhtml#linknote-1" class="pginternal"><sup>[1]</sup></a> and missing<a href="#does-not-exist"><sup>[99]</sup></a> into heaven.</p>
  <p>Inline note caller here.</p>
  <p class="footnote">* Inline footnote without id attribute.</p>
  <p>Let <math xmlns="http://www.w3.org/1998/Math/MathML"><mi>x</mi><mo>+</mo><mn>1</mn></math> be given.</p>
</body></html>`, 'utf8'));
      zip.addFile('OEBPS/c2.xhtml', Buffer.from(`<?xml version="1.0" encoding="UTF-8"?>
<html xmlns="http://www.w3.org/1999/xhtml"><body>
  <h2><img alt="" src="hdr.png"/><span class="caption">I hope Mr. Bingley will like it.</span><br/>CHAPTER II.</h2>
  <p class="nind"><span class="letra"> <img alt="M" src="m.png"/></span>R. BENNET was among the earliest.</p>
  <div>BEFORE<p>inside</p>AFTER</div>
  <ul><li>PARENT<ul><li>child</li></ul></li></ul>
</body></html>`, 'utf8'));
      zip.addFile('OEBPS/c3.xhtml', Buffer.from(`<?xml version="1.0" encoding="UTF-8"?>
<html xmlns="http://www.w3.org/1999/xhtml"><body><h1>Loose</h1>BARE ONE<br/><br/>BARE TWO<br/><p>Para after bare.</p></body></html>`, 'utf8'));
      zip.addFile('OEBPS/c4.xhtml', Buffer.from(`<?xml version="1.0" encoding="UTF-8"?>
<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops"><body>
  <article epub:type="z3998:poem">
    <h2>SEA POEM</h2>
    <p>Line one<br/>Line two</p>
    <p>Line three<br/>Line four</p>
  </article>
</body></html>`, 'utf8'));
      zip.addFile('OEBPS/fn.xhtml', Buffer.from(`<?xml version="1.0" encoding="UTF-8"?>
<html xmlns="http://www.w3.org/1999/xhtml"><body>
  <h2>FOOTNOTES</h2>
  <p><a id="linknote-1"/></p>
  <div class="footnote"><p>[1] Before:</p><ol><li><p>FIRST POINT</p></li></ol><p>After.</p></div>
</body></html>`, 'utf8'));

      const res = await importEpubBuffer(tmpArchive, zip.toBuffer(), 'reg.epub');
      assert.equal(res.work.title, 'Les Misérables Notes');

      const td = path.join(tmpArchive, 'books', res.work.id, 'text');
      const files = (await fs.readdir(td)).filter((f) => f.endsWith('.json')).sort();
      const ch1 = JSON.parse(await fs.readFile(path.join(td, files[0]), 'utf8'));
      const ch2 = JSON.parse(await fs.readFile(path.join(td, files[1]), 'utf8'));
      const ch3 = JSON.parse(await fs.readFile(path.join(td, files[2]), 'utf8'));
      const ch4 = JSON.parse(await fs.readFile(path.join(td, files[3]), 'utf8'));

      // "The Colophon of Kells" stayed as chapter 1 (body), NOT moved to end
      assert.equal(ch1.title, 'The Colophon of Kells');
      assert.equal(ch1.matter, 'body');

      // Resolved Gutenberg footnote ([1] stripped, note has list item FIRST POINT!) AND unresolved [99] kept intact!
      assert.ok(ch1.blocks[0].text.includes('fair sea and missing[99] into heaven.'), `Unexpected text: ${ch1.blocks[0].text}`);
      assert.equal(ch1.footnotes.length, 2, `Expected 2 footnotes (Gutenberg + inline), got ${ch1.footnotes.length}`);
      assert.ok(ch1.footnotes[0].paragraphs.includes('FIRST POINT'), `Lost list item in footnote: ${JSON.stringify(ch1.footnotes[0].paragraphs)}`);
      assert.ok(ch1.footnotes[1].paragraphs[0].includes('Inline footnote without id'));

      // MathML kept readable text
      const mathBlk = ch1.blocks.find((b) => b.text.includes('be given'));
      assert.ok(mathBlk && mathBlk.text.includes('x+1'), `MathML lost: ${mathBlk?.text}`);

      // Heading vignette separated from CHAPTER II, letra dropcap merged into MR. BENNET, loose text preserved
      assert.equal(ch2.label, 'Chapter 2');
      assert.equal(ch2.title, 'Chapter 2');
      const mrBennet = ch2.blocks.find((b) => b.text.includes('BENNET'));
      assert.ok(mrBennet && mrBennet.text.startsWith('MR. BENNET'), `Dropcap split: ${mrBennet?.text}`);
      assert.equal(mrBennet.dropcap?.text, 'M');
      const ch2All = ch2.blocks.map((b) => b.text).join(' | ');
      assert.ok(ch2All.includes('BEFORE') && ch2All.includes('inside') && ch2All.includes('AFTER'), `Lost div text: ${ch2All}`);
      assert.ok(ch2All.includes('PARENT') && ch2All.includes('child'), `Lost li parent text: ${ch2All}`);

      // Bare text lines outside <p> preserved
      const ch3All = ch3.blocks.map((b) => b.text).join(' | ');
      assert.ok(ch3All.includes('BARE ONE') && ch3All.includes('BARE TWO') && ch3All.includes('Para after bare.'), `Lost bare body text: ${ch3All}`);

      // z3998:poem kept its heading and separate stanza blocks
      assert.equal(ch4.title, 'SEA POEM');
      const stanzas = ch4.blocks.filter((b) => b.kind === 'verse');
      assert.equal(stanzas.length, 2, `Expected 2 stanzas, got ${stanzas.length}`);
    });

    await check('A first letter stays with its word: alone in a block over its paragraph, or a word of its own', async () => {
      const paras = (body) => extractHtmlDocument(`<html><body>${body}</body></html>`, { isWord: (w) => lookup(w).length > 0 }).items.filter((i) => i.kind === 'p').map((i) => [i.text, i.dropcap?.text || '']);
      assert.deepEqual(paras('<div class="initial"><img src="o.jpg" alt="O"/></div>\n<p>\n<span class="smcap">ld</span> Roger.</p>'), [['Old Roger.', 'O']]);
      assert.deepEqual(paras('<div class="dropcap">\n  <span>T</span>\n</div>\n<p>  he end.</p>'), [['The end.', 'T']]);
      assert.deepEqual(paras('<p class="dropcap"><span class="dropcap">T</span></p>\n<p> he end.</p>'), [['The end.', 'T']]);
      assert.deepEqual(paras('<p><span class="dropcap">A</span> wonderful thing.</p>'), [['A wonderful thing.', 'A']]);
      assert.deepEqual(paras('<p><span class="dropcap">“I</span> fully agree.”</p>'), [['“I fully agree.”', '“I']]);
      // A line break in the source file, or an apostrophe, is inside the word.
      assert.deepEqual(paras('<p><span class="dropcap">A</span>\nfter that.</p>'), [['After that.', 'A']]);
      assert.deepEqual(paras('<p><span class="dropcap">I</span>\n<span class="smcap">t was</span> so.</p>'), [['It was so.', 'I']]);
      assert.deepEqual(paras('<p><span class="dropcap">“I</span> ’m here.”</p>'), [['“I’m here.”', '“I']]);
      for (const [alt, rest, whole] of [['É', 'tait-il…', 'Était-il…'], ['“I', 't was.', '“It was.']]) assert.deepEqual(paras(`<div class="initial"><img src="i.png" alt="${alt}"/></div><p>${rest}</p>`), [[whole, alt]]);
      assert.deepEqual(paras('<p><span class="dropcap">\n  A\n</span> wonderful.</p>'), [['A wonderful.', 'A']]);
      // As before: the space inside the letter's own span, or after a picture or a letter that is no word, is none.
      assert.deepEqual(paras('<p><span class="dropcap">A </span>fter that.</p>'), [['After that.', 'A']]);
      assert.deepEqual(paras('<p><span class="dropcap">T</span> he end.</p>'), [['The end.', 'T']]);
      assert.deepEqual(paras('<p><span class="letra"> <img src="m.jpg" alt="M"/></span>\nR. BENNET</p>'), [['MR. BENNET', 'M']]);
      assert.deepEqual(paras('<p><img class="dropcap" src="a.jpg" alt="A"/>\nLAS!</p>'), [['ALAS!', 'A']]);
      // A letter in a block of its own that is no first letter stays where it is.
      assert.deepEqual(paras('<div><img src="o.jpg" alt="O"/></div><p>The next day.</p>').at(-1), ['The next day.', '']);
      // A picture that is called by a letter is one also without a class, over a paragraph that goes on in the middle of a word.
      for (const [alt, rest, whole] of [['A', 'LICE was beginning.', 'ALICE was beginning.'], ['"C', 'URIOUSER and curiouser!"', '"CURIOUSER and curiouser!"'], ['O', 'ld Roger.', 'Old Roger.'], ['I', 'T was the White Rabbit.', 'IT was the White Rabbit.']]) for (const box of ['p', 'div']) assert.deepEqual(paras(`<div class="figleft"><img src="a.png" alt="${alt.replace(/"/g, '&quot;')}"/></div><${box}>${rest}</${box}>`), [[whole, alt]]);
      // "A" and "LARGE" are two words, for the book has them both elsewhere; so are "I" and "was".
      const ELSEWHERE = '<p>A large house, and a tree. I was there; it was late, and I went.</p>';
      assert.deepEqual(paras(`${ELSEWHERE}<div><img src="a.png" alt="A"/></div><div>LARGE rose-tree stood there.</div>`)[1], ['A LARGE rose-tree stood there.', 'A']);
      // "ALONG" is a word, though the book has "long" more often; so it stays one.
      for (const [rest, whole] of [['LONG the bank they went, a long, long mile.', 'ALONG the bank they went, a long, long mile.'], ['WAY went the ship, on its way, a long way.', 'AWAY went the ship, on its way, a long way.']]) for (const first of ['<div class="initial"><img src="a.png" alt="A"/></div><p>', '<div class="initial"><span>A</span></div><p>', '<p><span class="letra">A</span>\n']) assert.equal(paras(ELSEWHERE + first + rest + '</p>')[1][0], whole);
      assert.deepEqual(['was born.', 't was so.'].map((rest) => paras(`${ELSEWHERE}<div class="initial"><span>I</span></div><p>${rest}</p>`)[1][0]), ['I was born.', 'It was so.']);
      assert.deepEqual(paras('<div class="initial">I</div><p>1. One.</p>').at(-1), ['1. One.', '']);
      // Nor when the paragraph has its whole word already, or other words stand between.
      assert.deepEqual(paras('<div class="initial"><img src="s.jpg" alt="S"/></div><p>SIR THOMAS</p>').at(-1), ['SIR THOMAS', '']);
      assert.deepEqual(paras('<div class="initial"><img src="o.jpg" alt="O"/></div>\nld bare words.<p>Then more.</p>').at(-1), ['Then more.', '']);
    });

    await check('Second book with same short title does not overwrite first; SVG allowlist blocks bypasses; UTF-16, Latin-1, and DRM handled', async () => {
      const makeSimple = (title, author, bodyHtml, encoding = 'utf8', extraFiles = {}) => {
        const z = new AdmZip();
        z.addFile('mimetype', Buffer.from('application/epub+zip', 'utf8'));
        z.addFile('META-INF/container.xml', Buffer.from('<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container"><rootfiles><rootfile full-path="content.opf" media-type="application/oebps-package+xml"/></rootfiles></container>'));
        z.addFile('content.opf', Buffer.from(`<package xmlns="http://www.idpf.org/2007/opf" version="2.0" unique-identifier="u"><metadata xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:identifier id="u">id</dc:identifier><dc:title>${title}</dc:title><dc:creator>${author}</dc:creator><dc:language>en</dc:language></metadata><manifest><item id="c1" href="c1.xhtml" media-type="application/xhtml+xml"/></manifest><spine><itemref idref="c1"/></spine></package>`));
        let bodyBuf;
        if (encoding === 'utf16le') {
          bodyBuf = Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(bodyHtml, 'utf16le')]);
        } else if (encoding === 'latin1') {
          bodyBuf = Buffer.from(bodyHtml, 'latin1');
        } else {
          bodyBuf = Buffer.from(bodyHtml, 'utf8');
        }
        z.addFile('c1.xhtml', bodyBuf);
        for (const [k, v] of Object.entries(extraFiles)) z.addFile(k, Buffer.from(v, 'utf8'));
        return z.toBuffer();
      };

      // Duplicate short title: Dickinson then Keats
      const r1 = await importEpubBuffer(tmpArchive, makeSimple('Poems', 'Emily Dickinson', '<html><body><h1>One</h1><p>Because I could not stop for Death.</p></body></html>'), 'dickinson.epub');
      const r2 = await importEpubBuffer(tmpArchive, makeSimple('Poems', 'John Keats', '<html><body><h1>One</h1><p>Season of mists and mellow fruitfulness.</p></body></html>'), 'keats.epub');
      assert.notEqual(r1.work.id, r2.work.id, 'Second book with same short title overwrote the first');
      const d1 = JSON.parse(await fs.readFile(path.join(tmpArchive, 'books', r1.work.id, 'text', '001.json'), 'utf8'));
      const d2 = JSON.parse(await fs.readFile(path.join(tmpArchive, 'books', r2.work.id, 'text', '001.json'), 'utf8'));
      assert.ok(d1.blocks[0].text.includes('Death'));
      assert.ok(d2.blocks[0].text.includes('mists'));

      // UTF-16LE XHTML
      const u16 = await importEpubBuffer(tmpArchive, makeSimple('UTF16 Book', 'Tester', '<?xml version="1.0" encoding="UTF-16"?><html><body><h1>Ch 1</h1><p>Decoded from UTF-16 cleanly.</p></body></html>', 'utf16le'), 'u16.epub');
      const u16Ch = JSON.parse(await fs.readFile(path.join(tmpArchive, 'books', u16.work.id, 'text', '001.json'), 'utf8'));
      assert.ok(u16Ch.blocks[0].text.includes('Decoded from UTF-16 cleanly.'));

      // ISO-8859-1 XHTML
      const lat = await importEpubBuffer(tmpArchive, makeSimple('Latin1 Book', 'Tester', '<?xml version="1.0" encoding="ISO-8859-1"?><html><body><h1>Ch 1</h1><p>At the caf\xe9 by the harbour.</p></body></html>', 'latin1'), 'lat.epub');
      const latCh = JSON.parse(await fs.readFile(path.join(tmpArchive, 'books', lat.work.id, 'text', '001.json'), 'utf8'));
      assert.ok(latCh.blocks[0].text.includes('café'), `Expected café, got: ${latCh.blocks[0].text}`);

      // DRM encryption.xml rejected with clear message
      const drmBuf = makeSimple('Locked Book', 'DRM', '<html><body><p>encrypted</p></body></html>', 'utf8', {
        'META-INF/encryption.xml': `<?xml version="1.0"?><encryption xmlns="urn:oasis:names:tc:opendocument:xmlns:container" xmlns:enc="http://www.w3.org/2001/04/xmlenc#"><enc:EncryptedData><enc:EncryptionMethod Algorithm="http://www.w3.org/2001/04/xmlenc#aes128-cbc"/><enc:CipherData><enc:CipherReference URI="c1.xhtml"/></enc:CipherData></enc:EncryptedData></encryption>`,
      });
      await assert.rejects(() => importEpubBuffer(tmpArchive, drmBuf, 'drm.epub'), (e) => e.statusCode === 400 && /DRM/i.test(e.message));

      // SVG allowlist sanitizer blocks all bypass attempts
      const { sanitizeSvg } = await import('../server/import/common.mjs');
      const hostile = `<svg/onload=alert(1) xmlns="http://www.w3.org/2000/svg"><svg:script>alert(2)</svg:script><a href=javascript:alert(3)><rect width="10" height="10"/></a><a href="&#106;avascript:alert(4)"><circle r="5"/></a><path d="M0 0 L10 10"/></svg>`;
      const safe = sanitizeSvg(hostile);
      assert.ok(!/script/i.test(safe), `script leaked: ${safe}`);
      assert.ok(!/onload/i.test(safe), `onload leaked: ${safe}`);
      assert.ok(!/javascript/i.test(safe), `javascript leaked: ${safe}`);
      assert.ok(safe.includes('<path d="M0 0 L10 10"/>'), `Valid path was stripped: ${safe}`);
    });

    // 5. Bad input handling returns clear 400 errors
    await check('Substantive body chapter titled "Copyright" stays in reading order while real copyright notice moves to backmatter', async () => {
      const zip = new AdmZip();
      zip.addFile('mimetype', Buffer.from('application/epub+zip', 'utf8'));
      zip.addFile('META-INF/container.xml', Buffer.from(
        '<?xml version="1.0" encoding="UTF-8"?><container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container"><rootfiles><rootfile full-path="content.opf" media-type="application/oebps-package+xml"/></rootfiles></container>',
        'utf8'
      ));
      zip.addFile('content.opf', Buffer.from(
        '<?xml version="1.0" encoding="UTF-8"?><package xmlns="http://www.idpf.org/2007/opf" version="2.0" unique-identifier="uid"><metadata xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:identifier id="uid">urn:uuid:history-print</dc:identifier><dc:title>History of Print</dc:title><dc:creator>L. Rowe</dc:creator><dc:language>en</dc:language></metadata><manifest><item id="cp" href="copyright-notice.xhtml" media-type="application/xhtml+xml"/><item id="c1" href="ch1.xhtml" media-type="application/xhtml+xml"/><item id="c2" href="ch2.xhtml" media-type="application/xhtml+xml"/><item id="c3" href="ch3.xhtml" media-type="application/xhtml+xml"/></manifest><spine><itemref idref="cp"/><itemref idref="c1"/><itemref idref="c2"/><itemref idref="c3"/></spine></package>',
        'utf8'
      ));
      zip.addFile('copyright-notice.xhtml', Buffer.from(
        '<?xml version="1.0" encoding="UTF-8"?><html xmlns="http://www.w3.org/1999/xhtml"><body><h1>Copyright</h1><p>Copyright © 1998 Harbor Press. All rights reserved. ISBN 0-00-000000-0.</p></body></html>',
        'utf8'
      ));
      const longProse = Array.from({ length: 42 }, (_, i) => `Stationers debated book privileges and printing monopolies in guild hall meeting ${i + 1} across northern Europe.`).join(' ');
      zip.addFile('ch1.xhtml', Buffer.from('<?xml version="1.0" encoding="UTF-8"?><html xmlns="http://www.w3.org/1999/xhtml"><body><h1>Paper Mills</h1><p>Rags and water wheels built the early trade.</p></body></html>', 'utf8'));
      zip.addFile('ch2.xhtml', Buffer.from(`<?xml version="1.0" encoding="UTF-8"?><html xmlns="http://www.w3.org/1999/xhtml"><body><h1>Copyright</h1><p>${longProse}</p></body></html>`, 'utf8'));
      zip.addFile('ch3.xhtml', Buffer.from('<?xml version="1.0" encoding="UTF-8"?><html xmlns="http://www.w3.org/1999/xhtml"><body><h1>Libraries</h1><p>Public reading rooms expanded quickly after 1850.</p></body></html>', 'utf8'));

      const res = await importEpubBuffer(tmpArchive, zip.toBuffer(), 'history-of-print.epub');
      const dir = path.join(tmpArchive, 'books', res.work.id, 'text');
      const files = (await fs.readdir(dir)).filter((f) => f.endsWith('.json')).sort();
      const chs = await Promise.all(files.map(async (f) => JSON.parse(await fs.readFile(path.join(dir, f), 'utf8'))));
      assert.deepEqual(chs.map((c) => [c.title, c.matter]), [
        ['Paper Mills', 'body'],
        ['Copyright', 'body'],
        ['Libraries', 'body'],
        ['Copyright', 'back'],
      ]);
    });

    await check('Malformed EPUB inputs fail cleanly with plain sentences', async () => {
      await assert.rejects(() => importEpubBuffer(tmpArchive, Buffer.alloc(0), 'empty.epub'), (e) => e.statusCode === 400);
      await assert.rejects(() => importEpubBuffer(tmpArchive, Buffer.from('not a zip'), 'bad.epub'), (e) => e.statusCode === 400);
      const noContainer = new AdmZip();
      noContainer.addFile('hello.txt', Buffer.from('hi'));
      await assert.rejects(() => importEpubBuffer(tmpArchive, noContainer.toBuffer(), 'nocontainer.epub'), (e) => e.statusCode === 400);
      const badContainerXml = new AdmZip();
      badContainerXml.addFile('META-INF/container.xml', Buffer.from('<a>'.repeat(105) + '</a>'.repeat(105), 'utf8'));
      await assert.rejects(
        () => importEpubBuffer(tmpArchive, badContainerXml.toBuffer(), 'badcontainer.epub'),
        (e) => e.statusCode === 400 && /damaged|not really an EPUB/i.test(e.message) && !/container\.xml|package file/i.test(e.message)
      );
      const noRootfile = new AdmZip();
      noRootfile.addFile('META-INF/container.xml', Buffer.from('<?xml version="1.0"?><container version="1.0"><rootfiles/></container>', 'utf8'));
      await assert.rejects(
        () => importEpubBuffer(tmpArchive, noRootfile.toBuffer(), 'norootfile.epub'),
        (e) => e.statusCode === 400 && /damaged|not really an EPUB/i.test(e.message) && !/container\.xml|package file/i.test(e.message)
      );
    });
  } finally {
    await fs.rm(tmpArchive, { recursive: true, force: true });
  }

  console.log(`failed: ${failed}`);
  process.exitCode = failed === 0 ? 0 : 1;
}

run().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
