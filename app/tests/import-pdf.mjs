#!/usr/bin/env node
// Comprehensive PDF importer & /api/works/:id/source test suite:
// Verifies single-column scholarly layout (running headers, page numbers, page anchors,
// cross-page paragraph merging with pageBreaks, hyphenation joining & compound preservation,
// soft-hyphen removal, italic/bold inline ranges, footnotes + refs), two-column & three-column
// reading order, PDF outline chapter splitting & nested TOC with chars, scanned/image-only PDFs,
// collision-safe workIds, HTTP Range streaming on GET /api/works/:id/source, path traversal
// rejection, SQLite archive indexing, and malformed/empty/encrypted PDF error handling.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { importPdfBuffer, importPdfFile, buildLineFromItems, joinLinesIntoParagraph, normalizeArabicLookalikesInPages } from '../server/import/pdf.mjs';
import { startServer } from '../server/index.mjs';
import { loadArchive, closeArchiveIndex } from '../server/archive.mjs';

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

// ---------- Minimal pure-JS PDF 1.4 generator (zero binary fixtures) ----------

function pdfEscape(str) {
  let out = '';
  for (let i = 0; i < str.length; i++) {
    const ch = str[i];
    const code = str.charCodeAt(i);
    if (ch === '\\') out += '\\\\';
    else if (ch === '(') out += '\\(';
    else if (ch === ')') out += '\\)';
    else if (code === 0x00ad) out += '\\255'; // WinAnsi soft hyphen
    else if (code < 0x20 || code > 0x7e) {
      out += '\\' + (code & 0xff).toString(8).padStart(3, '0');
    } else {
      out += ch;
    }
  }
  return out;
}

// Build a valid PDF 1.4 Buffer with arbitrary pages, fonts, Info metadata, PageLabels, Outlines, or Encrypt dict.
// Each page spec: { width = 612, height = 792, ops: [{ text, x, y, size = 11, font = 'F1' }] }
// Note: y is given in PDF user space (from bottom: 792 = top, 0 = bottom), OR pass yTop (from top)!
function buildPdf({
  pages = [],
  info = {},
  pageLabels = null,
  outlines = null,
  encrypted = false,
} = {}) {
  const objects = [];
  const addObj = (body) => {
    const id = objects.length + 1;
    objects.push({ id, body });
    return id;
  };
  const setObj = (id, body) => {
    objects[id - 1].body = body;
  };

  // Reserve catalog (1) and pages tree (2)
  const catalogId = addObj('');
  const pagesTreeId = addObj('');

  // ToUnicode CMap for F1 so byte 0xAD decodes to genuine U+00AD soft hyphen in pdfjs-dist
  const toUnicodeStream = [
    '/CIDInit /ProcSet findresource begin',
    '12 dict begin',
    'begincmap',
    '/CIDSystemInfo << /Registry (Adobe) /Ordering (UCS) /Supplement 0 >> def',
    '/CMapName /Adobe-Identity-UCS def',
    '/CMapType 2 def',
    '1 begincodespacerange',
    '<00> <FF>',
    'endcodespacerange',
    '1 beginbfrange',
    '<20> <7E> <0020>',
    'endbfrange',
    '1 beginbfchar',
    '<AD> <00AD>',
    'endbfchar',
    'endcmap',
    'CMapName currentdict /CMap defineresource pop',
    'end',
    'end',
  ].join('\n');
  const toUnicodeId = addObj(
    `<< /Length ${Buffer.byteLength(toUnicodeStream, 'latin1')} >>\nstream\n${toUnicodeStream}\nendstream`
  );

  // Standard Type1 fonts using WinAnsiEncoding
  const fontDefs = {
    F1: 'Helvetica',
    F2: 'Helvetica-Bold',
    F3: 'Helvetica-Oblique',
    F4: 'Times-Roman',
    F5: 'Times-Bold',
    F6: 'Times-Italic',
  };
  const fontIds = {};
  for (const [alias, baseFont] of Object.entries(fontDefs)) {
    const extra = alias === 'F1' ? ` /ToUnicode ${toUnicodeId} 0 R` : '';
    fontIds[alias] = addObj(
      `<< /Type /Font /Subtype /Type1 /BaseFont /${baseFont} /Encoding /WinAnsiEncoding${extra} >>`
    );
  }
  const fontResDict = Object.entries(fontIds)
    .map(([k, id]) => `/${k} ${id} 0 R`)
    .join(' ');
  const resourcesId = addObj(`<< /Font << ${fontResDict} >> >>`);

  const pageIds = [];
  for (const pg of pages) {
    const w = pg.width || 612;
    const h = pg.height || 792;
    const streamLines = [];
    for (const op of pg.ops || []) {
      const font = op.font || 'F1';
      const size = op.size || 11;
      const x = op.x ?? 72;
      const y = op.yTop !== undefined ? h - op.yTop : (op.y ?? h - 72);
      streamLines.push(`BT /${font} ${size} Tf 1 0 0 1 ${x} ${y} Tm (${pdfEscape(op.text)}) Tj ET`);
    }
    const streamStr = streamLines.join('\n');
    const streamBytes = Buffer.from(streamStr, 'latin1');
    const contentId = addObj(`<< /Length ${streamBytes.length} >>\nstream\n${streamStr}\nendstream`);
    const pageId = addObj(
      `<< /Type /Page /Parent ${pagesTreeId} 0 R /MediaBox [0 0 ${w} ${h}] /Resources ${resourcesId} 0 R /Contents ${contentId} 0 R >>`
    );
    pageIds.push(pageId);
  }

  setObj(
    pagesTreeId,
    `<< /Type /Pages /Kids [${pageIds.map((id) => `${id} 0 R`).join(' ')}] /Count ${pageIds.length} >>`
  );

  // Optional Outlines tree: [{ title, page (1-based), children?: [...] }]
  let outlinesId = null;
  if (Array.isArray(outlines) && outlines.length > 0) {
    outlinesId = addObj('');
    const buildLevel = (nodes, parentId) => {
      const ids = nodes.map(() => addObj(''));
      let totalCount = 0;
      for (let i = 0; i < nodes.length; i++) {
        const node = nodes[i];
        const id = ids[i];
        const parts = [`/Title (${pdfEscape(node.title)})`, `/Parent ${parentId} 0 R`];
        if (i > 0) parts.push(`/Prev ${ids[i - 1]} 0 R`);
        if (i + 1 < ids.length) parts.push(`/Next ${ids[i + 1]} 0 R`);
        const pIdx = Math.max(0, Math.min(pageIds.length - 1, (node.page || 1) - 1));
        parts.push(`/Dest [${pageIds[pIdx]} 0 R /XYZ 0 792 0]`);
        let childCount = 0;
        if (node.children && node.children.length > 0) {
          const ch = buildLevel(node.children, id);
          parts.push(`/First ${ch.first} 0 R`, `/Last ${ch.last} 0 R`, `/Count ${ch.count}`);
          childCount = ch.count;
        }
        setObj(id, `<< ${parts.join(' ')} >>`);
        totalCount += 1 + childCount;
      }
      return { first: ids[0], last: ids[ids.length - 1], count: totalCount };
    };
    const root = buildLevel(outlines, outlinesId);
    setObj(
      outlinesId,
      `<< /Type /Outlines /First ${root.first} 0 R /Last ${root.last} 0 R /Count ${root.count} >>`
    );
  }

  // Optional PageLabels number tree: [{ index (0-based), style: 'D'|'r'|'R', prefix?, start? }]
  let pageLabelsEntry = '';
  if (Array.isArray(pageLabels) && pageLabels.length > 0) {
    const nums = pageLabels
      .map((pl) => {
        const fields = [`/S /${pl.style || 'D'}`];
        if (pl.prefix) fields.push(`/P (${pdfEscape(pl.prefix)})`);
        if (pl.start) fields.push(`/St ${pl.start}`);
        return `${pl.index} << ${fields.join(' ')} >>`;
      })
      .join(' ');
    pageLabelsEntry = ` /PageLabels << /Nums [${nums}] >>`;
  }

  const catalogParts = [`/Type /Catalog`, `/Pages ${pagesTreeId} 0 R`];
  if (outlinesId) catalogParts.push(`/Outlines ${outlinesId} 0 R`);
  setObj(catalogId, `<< ${catalogParts.join(' ')}${pageLabelsEntry} >>`);

  // Optional Info dictionary
  let infoId = null;
  const infoEntries = Object.entries(info).filter(([, v]) => v !== undefined && v !== null);
  if (infoEntries.length > 0) {
    const kvs = infoEntries.map(([k, v]) => `/${k} (${pdfEscape(String(v))})`).join(' ');
    infoId = addObj(`<< ${kvs} >>`);
  }

  // Optional Standard encryption dictionary (causes pdfjs-dist to throw PasswordException)
  let encryptId = null;
  if (encrypted) {
    const hex32 = '00112233445566778899AABBCCDDEEFF00112233445566778899AABBCCDDEEFF';
    encryptId = addObj(
      `<< /Filter /Standard /V 1 /R 2 /O <${hex32}> /U <${hex32}> /P -4 >>`
    );
  }

  const chunks = [Buffer.from('%PDF-1.4\n%\xE2\xE3\xCF\xD3\n', 'latin1')];
  let bytePos = chunks[0].length;
  const offsets = [0];

  for (const obj of objects) {
    offsets.push(bytePos);
    const block = Buffer.from(`${obj.id} 0 obj\n${obj.body}\nendobj\n`, 'latin1');
    chunks.push(block);
    bytePos += block.length;
  }

  const xrefPos = bytePos;
  let xref = `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (let i = 1; i <= objects.length; i++) {
    xref += `${String(offsets[i]).padStart(10, '0')} 00000 n \n`;
  }
  const trailerParts = [`/Size ${objects.length + 1}`, `/Root ${catalogId} 0 R`];
  if (infoId) trailerParts.push(`/Info ${infoId} 0 R`);
  if (encryptId) {
    trailerParts.push(`/Encrypt ${encryptId} 0 R`);
    trailerParts.push(`/ID [<0123456789ABCDEF0123456789ABCDEF> <0123456789ABCDEF0123456789ABCDEF>]`);
  }
  const tail = Buffer.from(
    `${xref}trailer\n<< ${trailerParts.join(' ')} >>\nstartxref\n${xrefPos}\n%%EOF\n`,
    'latin1'
  );
  chunks.push(tail);
  return Buffer.concat(chunks);
}

// ---------- Fixtures ----------

function buildScholarlySingleColumnPdf() {
  // 3 pages:
  // - Running header "NORTHERN MONOGRAPH" at top of all 3 pages (yTop = 40, inside top 9%)
  // - Standalone page numbers at bottom (yTop = 755, inside bottom 9%): "iv", "- 2 -", "Page 3"
  // - Page 1: Title heading (18pt), section heading (14pt), prose with hyphenation (knowl- + edge,
  //   self- + attention, well- + known, non- + Euclidean, soft-hyphen "archi\u00ADtecture"),
  //   italic & bold spans, superscript footnote call "1", paragraph flowing across page 1 -> page 2,
  //   and bottom-of-page smaller-font footnote (8.5pt vs 11pt body -> 22.7% smaller).
  // - Page 2: Continuation of page 1 paragraph, another paragraph, and a bottom footnote "*"
  //   with NO matching superscript (verifying fallback link to last body block on page 2!).
  // - Page 3: Closing heading and paragraph.
  return buildPdf({
    info: {
      Title: 'The Northern Monograph: Studies in Memory',
      Author: 'Vance, Eleanor',
      Subject: 'Archival Studies',
      Keywords: 'memory, cartography, bibliography',
      CreationDate: 'D:20250115120000Z',
      ModDate: 'D:20250601093000Z',
    },
    pages: [
      {
        width: 612,
        height: 792,
        ops: [
          { text: 'NORTHERN MONOGRAPH', x: 230, yTop: 40, size: 9, font: 'F1' },
          { text: 'The Northern Monograph', x: 72, yTop: 110, size: 18, font: 'F2' },
          { text: '1 Introduction', x: 72, yTop: 150, size: 14, font: 'F2' },

          // Paragraph 1 with italic, bold, hyphenation, soft hyphen, and superscript footnote marker 1
          { text: 'Scholars rely on careful ', x: 72, yTop: 182, size: 11, font: 'F1' },
          { text: 'italicised', x: 196, yTop: 182, size: 11, font: 'F3' },
          { text: ' sources and ', x: 245, yTop: 182, size: 11, font: 'F1' },
          { text: 'bolded', x: 312, yTop: 182, size: 11, font: 'F2' },
          { text: ' records of knowl-', x: 352, yTop: 182, size: 11, font: 'F1' },

          { text: 'edge across centuries. Modern archi\u00ADtecture also preserves self-', x: 72, yTop: 196, size: 11, font: 'F1' },
          { text: 'attention and well-', x: 72, yTop: 210, size: 11, font: 'F1' },
          { text: 'known non-', x: 72, yTop: 224, size: 11, font: 'F1' },
          { text: 'Euclidean maps in the archive.', x: 72, yTop: 238, size: 11, font: 'F1' },
          { text: '1', x: 225, yTop: 234, size: 7, font: 'F1' },

          // Paragraph 2 starts near bottom of page 1 and flows seamlessly onto page 2!
          { text: 'When a long argument crosses the physical boundary of a leaf in a scholarly', x: 72, yTop: 520, size: 11, font: 'F1' },
          { text: 'codex, the sentence continues without interruption toward the next trans-', x: 72, yTop: 534, size: 11, font: 'F1' },

          // Bottom-of-page footnote (yTop = 640 -> 80.8% down page, font 8.5pt vs 11pt body)
          { text: '1 See the Bodleian catalog entry 44 for the original northern folio.', x: 72, yTop: 640, size: 8.5, font: 'F1' },

          // Standalone Roman page number in bottom 9% band
          { text: 'iv', x: 300, yTop: 755, size: 10, font: 'F1' },
        ],
      },
      {
        width: 612,
        height: 792,
        ops: [
          { text: 'NORTHERN MONOGRAPH', x: 230, yTop: 40, size: 9, font: 'F1' },

          // Continuation of paragraph 2 from page 1
          { text: 'formation of the margin commentary and finishes cleanly on the second page.', x: 72, yTop: 110, size: 11, font: 'F1' },

          // Separate paragraph 3 (large gap > 1.35 * 14pt)
          { text: 'A second independent observation belongs solely to the second leaf and carries an uncalled note.', x: 72, yTop: 155, size: 11, font: 'F1' },

          // Bottom-of-page footnote with * (no superscript in body -> links to last body block on page 2)
          { text: '* Archival note recorded without an inline marker on the second page.', x: 72, yTop: 650, size: 8.5, font: 'F1' },

          // Dashed page number in bottom 9% band
          { text: '- 2 -', x: 295, yTop: 755, size: 10, font: 'F1' },
        ],
      },
      {
        width: 612,
        height: 792,
        ops: [
          { text: 'NORTHERN MONOGRAPH', x: 230, yTop: 40, size: 9, font: 'F1' },
          { text: '2 Conclusion', x: 72, yTop: 110, size: 14, font: 'F2' },
          { text: 'Every surviving folio confirms the continuity of the northern catalog.', x: 72, yTop: 142, size: 11, font: 'F1' },
          { text: 'Page 3', x: 290, yTop: 755, size: 10, font: 'F1' },
        ],
      },
    ],
  });
}

function buildTwoColumnPdf() {
  // 1 page (612x792):
  // - Full-width top banner/title crossing x=306
  // - Left column: x=54..280 (6 lines)
  // - Right column: x=330..556 (6 lines) -> 50pt vertical whitespace gutter!
  // - Full-width bottom acknowledgment crossing x=306
  const ops = [
    { text: 'Two Column Symposium Proceedings on Parallel Reading Order', x: 110, yTop: 95, size: 15, font: 'F2' },
    { text: 'Full width abstract banner spanning across both academic columns cleanly.', x: 100, yTop: 125, size: 10.5, font: 'F3' },
  ];
  const leftLines = [
    'LEFT_ALPHA First line of the left column begins the',
    'discussion of classical typographic grids and how',
    'readers scan downward through the primary column',
    'before ever glancing rightward across the gutter.',
    'LEFT_BETA Second sentence inside the left column',
    'finishes cleanly at the bottom of column one.',
  ];
  const rightLines = [
    'RIGHT_GAMMA First line of the right column starts',
    'only after the entire left column has been read',
    'from top to bottom without interleaving words.',
    'RIGHT_DELTA Final sentence inside the right',
    'column completes the two-column body region',
    'above the full-width bottom block.',
  ];
  for (let i = 0; i < leftLines.length; i++) {
    ops.push({ text: leftLines[i], x: 54, yTop: 180 + i * 15, size: 10.5, font: 'F1' });
    ops.push({ text: rightLines[i], x: 330, yTop: 180 + i * 15, size: 10.5, font: 'F1' });
  }
  ops.push({
    text: 'BOTTOM_OMEGA Full-width colophon note spanning smoothly across the lower page below both columns.',
    x: 80,
    yTop: 500,
    size: 10.5,
    font: 'F1',
  });

  return buildPdf({
    info: { Title: 'Two Column Paper', Author: 'Ada Lovelace' },
    pages: [{ width: 612, height: 792, ops }],
  });
}

function buildThreeColumnPdf() {
  const ops = [
    { text: 'Three Column Gazette Edition', x: 180, yTop: 95, size: 15, font: 'F2' },
  ];
  const c1 = [
    'COL1_START Alpha one',
    'column one line two',
    'column one line three',
    'column one line four',
    'COL1_END finish one.',
  ];
  const c2 = [
    'COL2_START Beta one',
    'column two line two',
    'column two line three',
    'column two line four',
    'COL2_END finish two.',
  ];
  const c3 = [
    'COL3_START Gamma one',
    'column three line two',
    'column three line three',
    'column three line four',
    'COL3_END finish three.',
  ];
  for (let i = 0; i < 5; i++) {
    ops.push({ text: c1[i], x: 42, yTop: 160 + i * 15, size: 10, font: 'F1' });
    ops.push({ text: c2[i], x: 230, yTop: 160 + i * 15, size: 10, font: 'F1' });
    ops.push({ text: c3[i], x: 420, yTop: 160 + i * 15, size: 10, font: 'F1' });
  }
  return buildPdf({
    info: { Title: 'Three Column Gazette', Author: 'Charles Babbage' },
    pages: [{ width: 612, height: 792, ops }],
  });
}

function buildOutlinedMultiChapterPdf() {
  return buildPdf({
    info: { Title: 'Treatise on Optics', Author: 'Isaac Newton' },
    pageLabels: [
      { index: 0, style: 'r', start: 1 },
      { index: 1, style: 'D', start: 1 },
    ],
    outlines: [
      { title: 'Preface', page: 1 },
      {
        title: 'Part I: Refraction',
        page: 2,
        children: [
          { title: 'Section 1.1 Prisms', page: 2 },
          { title: 'Section 1.2 Spectra', page: 3 },
        ],
      },
      { title: 'Part II: Reflection', page: 4 },
    ],
    pages: [
      {
        ops: [
          { text: 'Preface', x: 72, yTop: 110, size: 16, font: 'F2' },
          { text: 'This preface introduces the experimental observations gathered over several winters.', x: 72, yTop: 145, size: 11, font: 'F1' },
        ],
      },
      {
        ops: [
          { text: 'Part I: Refraction', x: 72, yTop: 110, size: 16, font: 'F2' },
          { text: 'Light bends predictably when entering glass from open air.', x: 72, yTop: 145, size: 11, font: 'F1' },
          { text: 'Section 1.1 Prisms', x: 72, yTop: 200, size: 14, font: 'F2' },
          { text: 'Triangular glass prisms separate white sunlight into distinct rays.', x: 72, yTop: 230, size: 11, font: 'F1' },
        ],
      },
      {
        ops: [
          { text: 'Section 1.2 Spectra', x: 72, yTop: 110, size: 14, font: 'F2' },
          { text: 'The oblong spectrum displays violet, blue, green, yellow, and red bands.', x: 72, yTop: 145, size: 11, font: 'F1' },
        ],
      },
      {
        ops: [
          { text: 'Part II: Reflection', x: 72, yTop: 110, size: 16, font: 'F2' },
          { text: 'Polished mirrors return incident rays at equal angles of reflection.', x: 72, yTop: 145, size: 11, font: 'F1' },
        ],
      },
    ],
  });
}

function buildScannedImageOnlyPdf() {
  return buildPdf({
    info: { Title: 'Scanned Parish Register' },
    pages: [
      { width: 595, height: 842, ops: [] },
      { width: 595, height: 842, ops: [] },
      { width: 612, height: 792, ops: [] },
    ],
  });
}

function rawHttpRequest(port, method, rawPath, headers = {}) {
  return new Promise((resolve, reject) => {
    const req = http.request(
      { host: '127.0.0.1', port, method, path: rawPath, headers },
      (res) => {
        const chunks = [];
        res.on('data', (c) => chunks.push(c));
        res.on('end', () => {
          resolve({
            status: res.statusCode,
            headers: res.headers,
            body: Buffer.concat(chunks),
          });
        });
      }
    );
    req.on('error', reject);
    req.end();
  });
}

// ---------- Run Suite ----------

const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'alex-import-pdf-'));

try {
  // 1. Single-column scholarly paper
  let scholarlyWorkId = null;
  let scholarlyBuf = null;
  await check('single-column scholarly PDF: running heads, page anchors, hyphenation, formatting, footnotes', async () => {
    scholarlyBuf = buildScholarlySingleColumnPdf();
    const res = await importPdfBuffer(tmpDir, scholarlyBuf, 'northern-monograph.pdf');
    const w = res.work;
    scholarlyWorkId = w.id;

    assert.equal(w.sourceFormat, 'pdf');
    assert.equal(w.edition, 'PDF');
    assert.equal(w.title, 'The Northern Monograph: Studies in Memory');
    assert.equal(w.short, 'The Northern Monograph');
    assert.equal(w.author, 'Eleanor Vance');
    assert.equal(w.authorSort, 'Vance, Eleanor');
    assert.equal(w.year, null, 'Must never fabricate publication year from PDF CreationDate/ModDate');
    assert.equal(w.yearLabel, '');
    assert.equal(w.pageCount, 3);
    assert.equal(w.scanned, false);
    assert.equal(w.hasTextLayer, true);
    assert.equal(w.pageSizes.length, 3);
    assert.deepEqual(w.pageSizes[0], { page: 1, width: 612, height: 792 });
    assert.ok(w.subjects.includes('Archival Studies'));
    assert.ok(w.subjects.includes('cartography'));
    assert.ok(w.sourceHash && w.sourceHash.length === 64);
    assert.ok(w.fingerprint && w.fingerprint.includes('eleanor vance'));
    assert.ok(w.startTextId && res.texts.includes(w.startTextId));

    // Read all chapters from disk
    const textDir = path.join(tmpDir, 'books', w.id, 'text');
    const files = (await fs.readdir(textDir)).sort();
    const chapters = await Promise.all(
      files.map(async (f) => JSON.parse(await fs.readFile(path.join(textDir, f), 'utf8')))
    );
    const allBlocks = chapters.flatMap((c) => c.blocks);
    const allFns = chapters.flatMap((c) => c.footnotes);
    const combinedText = allBlocks.map((b) => b.text).join('\n');

    // Running header & standalone page numbers stripped from body prose
    assert.ok(!combinedText.includes('NORTHERN MONOGRAPH'), 'Running header leaked into body text');
    assert.ok(!allBlocks.some((b) => /^(- 2 -|iv|Page 3)$/.test(b.text.trim())), 'Page number leaked as block');

    // Every block carries page and pageLabel
    for (const b of allBlocks) {
      assert.equal(typeof b.page, 'number', 'Block missing numeric page');
      assert.equal(typeof b.pageLabel, 'string', 'Block missing pageLabel');
    }

    // Page 1 printed label detected as Roman 'iv', page 2 as '2', page 3 as '3'
    const p1Block = allBlocks.find((b) => b.page === 1);
    const p2Block = allBlocks.find((b) => b.page === 2);
    const p3Block = allBlocks.find((b) => b.page === 3);
    assert.equal(p1Block.pageLabel, 'iv', `Expected page 1 label 'iv', got ${p1Block.pageLabel}`);
    assert.equal(p2Block.pageLabel, '2', `Expected page 2 label '2', got ${p2Block.pageLabel}`);
    assert.equal(p3Block.pageLabel, '3', `Expected page 3 label '3', got ${p3Block.pageLabel}`);

    // Headings detected: leading title matching chapter title is flagged duplicateTitle (keeping block IDs stable),
    // while genuine subheadings ("1 Introduction", "2 Conclusion") stay visible heading blocks.
    const headings = allBlocks.filter((b) => b.kind === 'h');
    assert.ok(headings.length >= 2, `Expected >=2 heading blocks, got ${headings.length}`);
    assert.ok(headings.some((h) => h.text.includes('1 Introduction')), 'Missing section subheading');
    for (const ch of chapters) {
      const first = ch.blocks[0];
      if (first && first.kind === 'h' && first.text.trim().toLowerCase() === String(ch.title || '').trim().toLowerCase()) {
        assert.equal(first.duplicateTitle, true, `Chapter "${ch.title}" leading duplicate heading must carry duplicateTitle: true`);
      }
    }

    // Hyphenation joined & compounds preserved & soft hyphens stripped
    assert.ok(!combinedText.includes('\u00AD'), 'Soft hyphen leaked into output text');
    assert.ok(combinedText.includes('knowledge'), 'Hyphenated "knowl-" + "edge" was not joined');
    assert.ok(!combinedText.includes('knowl-'), 'Stray hyphen left in "knowl-"');
    assert.ok(combinedText.includes('architecture'), 'Soft-hyphenated word was not cleaned');
    assert.ok(combinedText.includes('self-attention'), 'Compound "self-attention" lost its hyphen');
    assert.ok(combinedText.includes('well-known'), 'Compound "well-known" lost its hyphen');
    assert.ok(combinedText.includes('non-Euclidean'), 'Capitalized compound "non-Euclidean" lost its hyphen');

    // Italic & bold UTF-16 ranges exact
    const richPara = allBlocks.find((b) => b.text.includes('italicised') && b.text.includes('bolded'));
    assert.ok(richPara, 'Missing rich formatted paragraph');
    assert.ok(Array.isArray(richPara.em) && richPara.em.length >= 1, 'Missing italic em range');
    assert.ok(Array.isArray(richPara.strong) && richPara.strong.length >= 1, 'Missing bold strong range');
    assert.equal(richPara.text.slice(richPara.em[0][0], richPara.em[0][1]), 'italicised');
    assert.equal(richPara.text.slice(richPara.strong[0][0], richPara.strong[0][1]), 'bolded');

    // Cross-page paragraph merge with pageBreaks & pages & hyphenation across page break!
    const crossPagePara = allBlocks.find((b) => b.text.includes('physical boundary') && b.text.includes('transformation'));
    assert.ok(crossPagePara, 'Cross-page paragraph was not merged or hyphenation across page break failed');
    assert.deepEqual(crossPagePara.pages, [1, 2]);
    assert.ok(Array.isArray(crossPagePara.pageBreaks) && crossPagePara.pageBreaks.length === 1);
    assert.equal(crossPagePara.pageBreaks[0].page, 2);
    assert.equal(crossPagePara.pageBreaks[0].pageLabel, '2');
    assert.ok(
      crossPagePara.text.slice(crossPagePara.pageBreaks[0].offset).startsWith('formation of the margin'),
      `Unexpected pageBreak offset text: ${crossPagePara.text.slice(crossPagePara.pageBreaks[0].offset, crossPagePara.pageBreaks[0].offset + 30)}`
    );

    // Footnotes extracted & linked (both superscript-matched on p1 and fallback on p2)
    assert.equal(allFns.length, 2, `Expected 2 footnotes, got ${allFns.length}`);
    const fn1 = allFns.find((f) => f.mark === '1');
    const fnStar = allFns.find((f) => f.mark === '*');
    assert.ok(fn1 && fn1.paragraphs[0].includes('Bodleian catalog'), 'Footnote 1 text mismatch');
    assert.ok(fnStar && fnStar.paragraphs[0].includes('Archival note recorded'), 'Footnote * text mismatch');

    // Footnote 1 linked to richPara with ref at exact position (and superscript "1" stripped from prose)
    assert.equal(fn1.block, richPara.id, 'Footnote 1 should link to calling paragraph');
    assert.ok(Array.isArray(richPara.refs) && richPara.refs.some((r) => r.id === fn1.id && r.mark === '1'));
    assert.ok(!richPara.text.endsWith('archive.1'), 'Matched superscript marker should be stripped from text');

    // Footnote * linked to last body block on page 2
    const p2LastBlock = allBlocks.find((b) => b.text.includes('uncalled note'));
    assert.ok(p2LastBlock, 'Missing page 2 prose block');
    assert.equal(fnStar.block, p2LastBlock.id, 'Uncalled footnote should attach to last body block on page 2');
    assert.ok(p2LastBlock.refs.some((r) => r.id === fnStar.id && r.mark === '*'));

    // source.pdf written atomically to disk
    const savedSource = await fs.readFile(path.join(tmpDir, 'books', w.id, 'source.pdf'));
    assert.deepEqual(savedSource, scholarlyBuf);
  });

  // 2. Two-column reading order
  await check('a heading at the top of a page is not run into the sentence before it', async () => {
    const lines = (texts) => texts.map((text, i) => ({ text, yTop: 90 + i * 14 }));
    const filler = Array.from({ length: 20 }, (_, i) => `The binder set the pages in their order for line ${i} of the day`);
    const headed = async (last) => {
      const buf = buildPdf({ pages: [{ ops: lines(['Chapter 1: The Press', ...filler, last]) }, { ops: lines(['Chapter 2: The Bindery', 'The second part begins here with other matters and goes on', ...filler]) }, { ops: lines([...filler, 'The end.']) }] });
      const res = await importPdfBuffer(tmpDir, buf, 'headed.pdf', { keepBoth: true });
      const dir = path.join(tmpDir, 'books', res.work.id, 'text');
      const blocks = [];
      for (const f of (await fs.readdir(dir)).sort()) blocks.push(...JSON.parse(await fs.readFile(path.join(dir, f), 'utf8')).blocks);
      return blocks.some((b) => b.text === 'Chapter 2: The Bindery');
    };
    for (const last of ['and so the work was done.', 'and so the work was done.12', 'and so the work was done. [12]', 'from the Essays of Montaigne']) assert.ok(await headed(last), `run in after "${last}"`);
    // A sentence that goes on over the page keeps what it says.
    for (const last of ['The binder set the pages in their order as the reader will find told in', 'as told in']) assert.ok(!(await headed(last)), `cut off after "${last}"`);
  });

  await check('two-column PDF: reads full-width top, complete left column, complete right column, full-width bottom', async () => {
    const buf = buildTwoColumnPdf();
    const res = await importPdfBuffer(tmpDir, buf, 'two-col.pdf');
    const textDir = path.join(tmpDir, 'books', res.work.id, 'text');
    const files = (await fs.readdir(textDir)).sort();
    const chapters = await Promise.all(
      files.map(async (f) => JSON.parse(await fs.readFile(path.join(textDir, f), 'utf8')))
    );
    const fullText = chapters.flatMap((c) => c.blocks).map((b) => b.text).join('\n');

    const idxBanner = fullText.indexOf('Full width abstract banner');
    const idxLeft1 = fullText.indexOf('LEFT_ALPHA');
    const idxLeft2 = fullText.indexOf('LEFT_BETA');
    const idxRight1 = fullText.indexOf('RIGHT_GAMMA');
    const idxRight2 = fullText.indexOf('RIGHT_DELTA');
    const idxBottom = fullText.indexOf('BOTTOM_OMEGA');

    assert.ok(idxBanner >= 0, 'Missing full-width top banner');
    assert.ok(idxLeft1 > idxBanner, 'Left column must follow top banner');
    assert.ok(idxLeft2 > idxLeft1, 'Left column lines must stay top-to-bottom');
    assert.ok(idxRight1 > idxLeft2, 'Right column must start ONLY after entire left column finishes');
    assert.ok(idxRight2 > idxRight1, 'Right column lines must stay top-to-bottom');
    assert.ok(idxBottom > idxRight2, 'Full-width bottom block must follow right column');
  });

  // 3. Three-column reading order
  await check('three-column PDF: reads column 1, then column 2, then column 3', async () => {
    const buf = buildThreeColumnPdf();
    const res = await importPdfBuffer(tmpDir, buf, 'three-col.pdf');
    const textDir = path.join(tmpDir, 'books', res.work.id, 'text');
    const files = (await fs.readdir(textDir)).sort();
    const chapters = await Promise.all(
      files.map(async (f) => JSON.parse(await fs.readFile(path.join(textDir, f), 'utf8')))
    );
    const fullText = chapters.flatMap((c) => c.blocks).map((b) => b.text).join('\n');

    const i1s = fullText.indexOf('COL1_START');
    const i1e = fullText.indexOf('COL1_END');
    const i2s = fullText.indexOf('COL2_START');
    const i2e = fullText.indexOf('COL2_END');
    const i3s = fullText.indexOf('COL3_START');
    const i3e = fullText.indexOf('COL3_END');

    assert.ok(i1s >= 0 && i1e > i1s && i2s > i1e && i2e > i2s && i3s > i2e && i3e > i3s, '3-column reading order failed');
  });

  // 4. Outlined multi-chapter PDF with nested TOC & chars
  await check('outlined multi-chapter PDF: nested TOC with chars and chapter splitting', async () => {
    const buf = buildOutlinedMultiChapterPdf();
    const res = await importPdfBuffer(tmpDir, buf, 'optics.pdf');
    const w = res.work;

    assert.equal(w.title, 'Treatise on Optics');
    assert.equal(w.author, 'Isaac Newton');
    assert.equal(res.texts.length, 5, `Expected 5 chapters from outline, got ${res.texts.length}`);
    assert.equal(w.toc.length, 3, 'Expected 3 top-level TOC nodes');
    assert.equal(w.toc[0].label, 'Preface');
    assert.equal(w.toc[0].pageLabel, 'i', 'PDF /PageLabels Roman numeral should be honored');
    assert.ok(typeof w.toc[0].chars === 'number' && w.toc[0].chars > 0, 'TOC node missing chars');

    const part1 = w.toc[1];
    assert.equal(part1.label, 'Part I: Refraction');
    assert.equal(part1.pageLabel, '1');
    assert.ok(Array.isArray(part1.children) && part1.children.length === 2, 'Nested TOC children missing');
    assert.equal(part1.children[0].label, 'Section 1.1 Prisms');
    assert.ok(part1.children[0].textId && part1.children[0].chars > 0);
    assert.equal(part1.children[1].label, 'Section 1.2 Spectra');
    assert.ok(part1.children[1].textId && part1.children[1].chars > 0);
    assert.notEqual(part1.children[0].textId, part1.children[1].textId, 'Child sections should split into separate chapters');

    assert.equal(w.toc[2].label, 'Part II: Reflection');
    assert.ok(w.toc[2].textId && w.toc[2].chars > 0);

    // Outlined chapters whose block 0 repeats their title flag duplicateTitle: true while keeping block IDs stable.
    for (let i = 0; i < res.texts.length; i++) {
      const ch = JSON.parse(
        await fs.readFile(path.join(tmpDir, 'books', w.id, 'text', `${String(i + 1).padStart(3, '0')}.json`), 'utf8')
      );
      if (ch.blocks[0]?.kind === 'h' && ch.blocks[0].text.trim().toLowerCase() === String(ch.title || '').trim().toLowerCase()) {
        assert.equal(ch.blocks[0].duplicateTitle, true, `Outlined chapter "${ch.title}" must flag duplicateTitle: true`);
      }
    }

    // Block IDs stay 100% stable across 1st Replace, 2nd Replace, and remove+re-import (zero drift for marks/bookmarks!).
    const ch1Path = path.join(tmpDir, 'books', w.id, 'text', '001.json');
    const ch1Orig = JSON.parse(await fs.readFile(ch1Path, 'utf8'));
    const origIds = ch1Orig.blocks.map((b) => `${b.id}:${b.text}`);

    await importPdfBuffer(tmpDir, buf, 'optics.pdf', { replaceWorkId: w.id });
    const ch1Rep1 = JSON.parse(await fs.readFile(ch1Path, 'utf8'));
    assert.deepEqual(ch1Rep1.blocks.map((b) => `${b.id}:${b.text}`), origIds, '1st Replace must keep exact block IDs');

    await importPdfBuffer(tmpDir, buf, 'optics.pdf', { replaceWorkId: w.id });
    const ch1Rep2 = JSON.parse(await fs.readFile(ch1Path, 'utf8'));
    assert.deepEqual(ch1Rep2.blocks.map((b) => `${b.id}:${b.text}`), origIds, '2nd Replace must keep exact block IDs');

    await fs.rm(path.join(tmpDir, 'books', w.id), { recursive: true, force: true });
    await importPdfBuffer(tmpDir, buf, 'optics.pdf', { replaceWorkId: w.id });
    const ch1Reimp = JSON.parse(await fs.readFile(ch1Path, 'utf8'));
    assert.deepEqual(ch1Reimp.blocks.map((b) => `${b.id}:${b.text}`), origIds, 'Remove + re-import must keep exact block IDs');
  });

  // 5. Scanned / image-only PDF
  await check('scanned/image-only PDF: marks scanned, emits notice and pdf-page blocks for every page', async () => {
    const buf = buildScannedImageOnlyPdf();
    const res = await importPdfBuffer(tmpDir, buf, 'scanned-register.pdf');
    const w = res.work;

    assert.equal(w.scanned, true);
    assert.equal(w.hasTextLayer, false);
    assert.equal(w.pageCount, 3);
    assert.equal(w.pageSizes.length, 3);
    assert.deepEqual(w.pageSizes[0], { page: 1, width: 595, height: 842 });
    assert.deepEqual(w.pageSizes[2], { page: 3, width: 612, height: 792 });
    assert.equal(res.texts.length, 1);

    const ch = JSON.parse(
      await fs.readFile(path.join(tmpDir, 'books', w.id, 'text', '001.json'), 'utf8')
    );
    assert.equal(ch.blocks.length, 4, 'Expected 1 notice block + 3 pdf-page blocks');
    assert.equal(ch.blocks[0].kind, 'p');
    assert.equal(
      ch.blocks[0].text,
      'This PDF appears to be scanned pages with no text layer. View the original pages alongside to read it.'
    );
    for (let p = 1; p <= 3; p++) {
      const pb = ch.blocks[p];
      assert.equal(pb.type, 'pdf-page');
      assert.equal(pb.kind, 'pdf-page');
      assert.equal(pb.page, p);
      assert.equal(pb.pageLabel, String(p));
      assert.equal(pb.text, '');
      assert.equal(pb.width, w.pageSizes[p - 1].width);
      assert.equal(pb.height, w.pageSizes[p - 1].height);
    }
  });

  // 6. Collision-safe workId, large-buffer non-detachment, & importPdfFile
  await check('collision-safe workId, non-detached large buffers, and importPdfFile handling', async () => {
    // Verify caller buffer was not detached/neutered by pdfjs-dist even for >4KB PDFs
    assert.ok(!scholarlyBuf.buffer.detached && scholarlyBuf.length > 0, 'Input PDF buffer must not be detached');

    // Re-importing the exact same PDF reuses scholarlyWorkId
    const sameRes = await importPdfBuffer(tmpDir, scholarlyBuf, 'northern-monograph.pdf');
    assert.equal(sameRes.work.id, scholarlyWorkId, 'Identical file re-import should reuse workId');

    // Large (>8KB) PDF preserves exact source.pdf bytes and leaves caller buffer intact
    const largePdf = buildPdf({
      info: { Title: 'Large Archive Volume', Author: 'Ada Lovelace' },
      pages: [
        {
          ops: Array.from({ length: 120 }, (_, i) => ({
            text: `Line ${i + 1}: Verifying that large PDF buffers are copied safely before pdfjs transfer.`,
            x: 72,
            yTop: 100 + (i % 40) * 14,
            size: 10,
            font: 'F1',
          })),
        },
      ],
    });
    assert.ok(largePdf.length > 8192, 'Expected largePdf fixture > 8KB');
    const largeRes = await importPdfBuffer(tmpDir, largePdf, 'large.pdf');
    assert.ok(!largePdf.buffer.detached && largePdf.length > 8192, 'Large input buffer was detached');
    const savedLarge = await fs.readFile(path.join(tmpDir, 'books', largeRes.work.id, 'source.pdf'));
    assert.deepEqual(savedLarge, largePdf, 'Saved source.pdf mismatch for >8KB PDF');

    // Different PDF with the same title gets a distinct workId without overwriting
    const diffPdf = buildPdf({
      info: { Title: 'The Northern Monograph', Author: 'Different Author' },
      pages: [{ ops: [{ text: 'Completely different book sharing the same short title.', x: 72, yTop: 120, size: 11 }] }],
    });
    const diffRes = await importPdfBuffer(tmpDir, diffPdf, 'other.pdf');
    assert.notEqual(diffRes.work.id, scholarlyWorkId, 'Different PDF must never overwrite existing book');
    assert.equal(diffRes.work.id, `${scholarlyWorkId}-2`);

    // importPdfFile from inside archive + error cases
    const localPath = path.join(tmpDir, 'incoming.pdf');
    await fs.writeFile(localPath, diffPdf);
    const fileRes = await importPdfFile(tmpDir, 'incoming.pdf');
    assert.equal(fileRes.work.id, diffRes.work.id);

    await assert.rejects(
      () => importPdfFile(tmpDir, 'does-not-exist.pdf'),
      (err) => err.statusCode === 404
    );
    await assert.rejects(
      () => importPdfFile(tmpDir, '../outside.pdf'),
      (err) => err.statusCode === 403
    );
  });

  // 7. SQLite archive sync preserves PDF metadata and block page anchors
  await check('loadArchive indexes imported PDF works and preserves page anchors', async () => {
    const archive = await loadArchive(tmpDir, { includeBlocks: true, forceSync: true });
    const w = archive.works.find((x) => x.id === scholarlyWorkId);
    assert.ok(w, 'PDF work missing from loaded archive');
    assert.equal(w.sourceFormat, 'pdf');
    assert.equal(w.pageCount, 3);
    assert.equal(w.scanned, false);
    assert.equal(w.hasTextLayer, true);
    assert.equal(w.pageSizes.length, 3);
    const ch = archive.texts.find((t) => t.id === w.startTextId);
    assert.ok(ch && ch.blocks.length > 0);
    assert.equal(typeof ch.blocks[0].page, 'number');
    assert.equal(typeof ch.blocks[0].pageLabel, 'string');
    closeArchiveIndex(tmpDir);
  });

  // 8. HTTP GET/HEAD /api/works/:id/source with Range support & path traversal rejection
  await check('HTTP GET /api/works/:id/source full download, Range 206, 416, and path traversal rejection', async () => {
    const srv = await startServer({ archiveDir: tmpDir, port: 0, host: '127.0.0.1' });
    const reqWithAuth = (port, method, rawPath, headers = {}) =>
      rawHttpRequest(port, method, rawPath, { 'X-Alexandria-Token': srv.token, ...headers });
    try {
      // Full GET
      const full = await reqWithAuth(srv.port, 'GET', `/api/works/${scholarlyWorkId}/source`);
      assert.equal(full.status, 200);
      assert.equal(full.headers['content-type'], 'application/pdf');
      assert.equal(full.headers['accept-ranges'], 'bytes');
      assert.equal(full.headers['x-content-type-options'], 'nosniff');
      assert.equal(Number(full.headers['content-length']), scholarlyBuf.length);
      assert.deepEqual(full.body, scholarlyBuf);

      // HEAD
      const head = await reqWithAuth(srv.port, 'HEAD', `/api/works/${scholarlyWorkId}/source`);
      assert.equal(head.status, 200);
      assert.equal(Number(head.headers['content-length']), scholarlyBuf.length);
      assert.equal(head.body.length, 0);

      // Range: bytes=0-31 -> 206 Partial Content
      const partial = await reqWithAuth(srv.port, 'GET', `/api/works/${scholarlyWorkId}/source`, {
        Range: 'bytes=0-31',
      });
      assert.equal(partial.status, 206);
      assert.equal(partial.headers['content-type'], 'application/pdf');
      assert.equal(partial.headers['accept-ranges'], 'bytes');
      assert.equal(partial.headers['x-content-type-options'], 'nosniff');
      assert.equal(partial.headers['content-range'], `bytes 0-31/${scholarlyBuf.length}`);
      assert.equal(Number(partial.headers['content-length']), 32);
      assert.deepEqual(partial.body, scholarlyBuf.subarray(0, 32));
      assert.ok(partial.body.toString('latin1').startsWith('%PDF-'));

      // Suffix Range: bytes=-16 -> 206 Partial Content
      const suffix = await reqWithAuth(srv.port, 'GET', `/api/works/${scholarlyWorkId}/source`, {
        Range: 'bytes=-16',
      });
      assert.equal(suffix.status, 206);
      assert.equal(
        suffix.headers['content-range'],
        `bytes ${scholarlyBuf.length - 16}-${scholarlyBuf.length - 1}/${scholarlyBuf.length}`
      );
      assert.deepEqual(suffix.body, scholarlyBuf.subarray(scholarlyBuf.length - 16));

      // Unsatisfiable range -> 416
      const oob = await reqWithAuth(srv.port, 'GET', `/api/works/${scholarlyWorkId}/source`, {
        Range: `bytes=${scholarlyBuf.length + 100}-${scholarlyBuf.length + 200}`,
      });
      assert.equal(oob.status, 416);
      assert.equal(oob.headers['content-range'], `bytes */${scholarlyBuf.length}`);

      // Unknown work -> 404
      const missing = await reqWithAuth(srv.port, 'GET', '/api/works/w-nonexistent-book/source');
      assert.equal(missing.status, 404);

      // Path traversal attempts -> rejected (400 / 403 / 404, never 200)
      const trav1 = await reqWithAuth(srv.port, 'GET', '/api/works/..%2F..%2Fetc/source');
      assert.ok(trav1.status === 400 || trav1.status === 403, `Expected 400/403, got ${trav1.status}`);
      const trav2 = await reqWithAuth(srv.port, 'GET', '/api/works/..%5C..%5Csecret/source');
      assert.ok(trav2.status === 400 || trav2.status === 403, `Expected 400/403, got ${trav2.status}`);
      const trav3 = await reqWithAuth(srv.port, 'GET', '/api/works/../source');
      assert.ok(trav3.status >= 400 && trav3.status < 500, `Expected 4xx, got ${trav3.status}`);
    } finally {
      await srv.close();
    }
  });

  // 9. Malformed, empty, non-PDF, and password-protected inputs
  await check('malformed, empty, non-PDF, and password-protected inputs return 400 plain sentences under 90 chars', async () => {
    const cases = [
      { label: 'empty buffer', buf: Buffer.alloc(0) },
      { label: 'plain text', buf: Buffer.from('Hello, I am not a PDF file at all.', 'utf8') },
      { label: 'PNG bytes', buf: Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00]) },
      { label: 'corrupt PDF', buf: Buffer.from('%PDF-1.4\nthis is completely broken garbage\n%%EOF', 'latin1') },
    ];
    for (const c of cases) {
      let caught = null;
      try {
        await importPdfBuffer(tmpDir, c.buf, 'bad.pdf');
      } catch (err) {
        caught = err;
      }
      assert.ok(caught, `Expected error for ${c.label}`);
      assert.equal(caught.statusCode, 400, `Expected 400 for ${c.label}, got ${caught.statusCode}`);
      assert.ok(caught.message.length > 0 && caught.message.length < 90, `Message too long for ${c.label}: ${caught.message}`);
    }

    // Password-protected PDF
    const encPdf = buildPdf({
      encrypted: true,
      pages: [{ ops: [{ text: 'Secret text', x: 72, yTop: 120, size: 11 }] }],
    });
    let encErr = null;
    try {
      await importPdfBuffer(tmpDir, encPdf, 'locked.pdf');
    } catch (err) {
      encErr = err;
    }
    assert.ok(encErr, 'Expected error for password-protected PDF');
    assert.equal(encErr.statusCode, 400);
    assert.equal(encErr.message, 'This PDF is password-protected and cannot be read.');
    assert.ok(encErr.message.length < 90);
  });

  // 10. Regression tests: staggered 3-column with tight top margin, generous-margin running heads vs narrow-margin body prose, false footnotes, and Arabic RTL
  await check('regressions: staggered 3-col, generous running heads, narrow-margin prose, false footnotes, and Arabic RTL', async () => {
    // 10a. Staggered 3-column layout with tight top margin (~6.5% from top) and 12pt gutters
    const stagOps = [];
    for (let i = 0; i < 10; i++) {
      stagOps.push({ text: `ColOne row ${i} alpha beta gamma`, x: 42, yTop: 52 + i * 11, size: 8 });
      stagOps.push({ text: `ColTwo row ${i} delta epsilon zeta`, x: 222, yTop: 56 + i * 11, size: 8 });
      stagOps.push({ text: `ColThree row ${i} eta theta iota`, x: 402, yTop: 50 + i * 11, size: 8 });
    }
    const stagPdf = buildPdf({ title: 'Staggered Three Column', pages: [{ ops: stagOps }] });
    const stagRes = await importPdfBuffer(tmpDir, stagPdf, 'staggered3.pdf');
    const stagCh = JSON.parse(await fs.readFile(path.join(tmpDir, 'books', stagRes.work.id, 'text', '001.json'), 'utf8'));
    const stagText = stagCh.blocks.map((b) => b.text).join('\n');
    const i1End = stagText.indexOf('ColOne row 9');
    const i2Start = stagText.indexOf('ColTwo row 0');
    const i2End = stagText.indexOf('ColTwo row 9');
    const i3Start = stagText.indexOf('ColThree row 0');
    assert.ok(i1End > 0 && i2Start > i1End && i2End > i2Start && i3Start > i2End, `Staggered 3-column interleaved: ${stagText.slice(0, 300)}`);

    // 10b. Generous-margin running head (15.5% from top) stripped cleanly, and false footnotes rejected
    const scotusPages = [1, 2, 3].map((pNum) => ({
      ops: [
        { text: `Cite as: 603 U. S. ____ (2024) ${pNum}`, x: 244, yTop: 123, size: 9 },
        { text: 'Syllabus', x: 288, yTop: 145, size: 9 },
        { text: `Main opinion body paragraph on page ${pNum} discussing statutory construction.`, x: 140, yTop: 168, size: 10 },
        { text: 'Continuation of the opinion body at regular line spacing.', x: 140, yTop: 181, size: 10 },
        { text: '584 U. S. 497, 510 (2018). Or the agency reading controls.', x: 140, yTop: 620, size: 8 },
        { text: '100 Bureau Drive (Mail Stop 2000) Gaithersburg MD.', x: 140, yTop: 640, size: 8 },
        { text: '3 768 12 5.84 77.9 79.8 88.4', x: 140, yTop: 660, size: 8 },
        { text: '200 400 600 800 Pre-training Steps', x: 140, yTop: 680, size: 8 },
      ],
    }));
    const scPdf = buildPdf({ title: 'Opinion Test', pages: scotusPages });
    const scRes = await importPdfBuffer(tmpDir, scPdf, 'opinion.pdf');
    const scFiles = (await fs.readdir(path.join(tmpDir, 'books', scRes.work.id, 'text'))).sort();
    let scAllText = '';
    const scAllFns = [];
    for (const f of scFiles) {
      const ch = JSON.parse(await fs.readFile(path.join(tmpDir, 'books', scRes.work.id, 'text', f), 'utf8'));
      scAllText += ch.blocks.map((b) => b.text).join('\n') + '\n';
      scAllFns.push(...(ch.footnotes || []));
    }
    assert.ok(!/Cite as:\s*603/i.test(scAllText), `Generous-margin running head leaked: ${scAllText}`);
    assert.equal(scAllFns.length, 0, `False footnotes extracted: ${JSON.stringify(scAllFns)}`);
    assert.ok(scAllText.includes('584 U. S. 497'), 'Legal citation was cut or lost');
    assert.ok(scAllText.includes('100 Bureau Drive'), 'Street address was cut or lost');

    // 10c. Narrow-margin repeated body prose ("I will not," said Anne.) and bare "II" / "1984" must NOT be deleted
    const narrowPages = [0, 1, 2, 3, 4].map((idx) => ({
      ops: [
        { text: '"I will not," said Anne.', x: 36, yTop: 34, size: 11 },
        { text: `Talk ${idx}. This is paragraph ${idx + 1}, immediately below at normal spacing.`, x: 36, yTop: 48, size: 11 },
        { text: idx === 1 ? 'II' : idx === 2 ? '1984' : `Closing body line ${idx}.`, x: 36, yTop: 750, size: 11 },
      ],
    }));
    const narrowPdf = buildPdf({ title: 'Narrow Margins', pages: narrowPages });
    const narrowRes = await importPdfBuffer(tmpDir, narrowPdf, 'narrow.pdf');
    const narrowFiles = (await fs.readdir(path.join(tmpDir, 'books', narrowRes.work.id, 'text'))).sort();
    let narrowText = '';
    for (const f of narrowFiles) {
      const ch = JSON.parse(await fs.readFile(path.join(tmpDir, 'books', narrowRes.work.id, 'text', f), 'utf8'));
      narrowText += ch.blocks.map((b) => b.text).join('\n') + '\n';
    }
    const anneMatches = narrowText.match(/"I will not," said Anne\./g) || [];
    assert.equal(anneMatches.length, 5, `Expected all 5 narrow-margin opening lines, got ${anneMatches.length}`);
    assert.ok(/\bII\b/.test(narrowText), 'Bare Roman heading II was deleted');
    assert.ok(/\b1984\b/.test(narrowText), 'Bare year 1984 was deleted');

    // 10d. Arabic RTL glyph items (ascending visual x + presentation forms) join in logical right-to-left canonical Arabic
    const visualGlyphs = [
      { str: 'ا', x: 100 }, { str: 'ﺪ', x: 106 }, { str: 'ﻴ', x: 112 }, { str: 'ﺪ', x: 118 }, { str: 'ﺟ', x: 124 },
      { str: 'ﺎ', x: 140 }, { str: 'ﺑ', x: 146 }, { str: 'ﺎ', x: 152 }, { str: 'ﺘ', x: 158 }, { str: 'ﻛ', x: 164 },
      { str: 'أ', x: 180 }, { str: 'ﺮ', x: 186 }, { str: 'ﻗ', x: 192 }, { str: 'و', x: 198 },
    ].map((g) => ({ ...g, x1: g.x + 5.5, width: 5.5, y: 120, height: 12, fontName: 'f1', dir: 'rtl' }));
    const rtlLine = buildLineFromItems(visualGlyphs, new Map(), 1, 0, [0, 612]);
    assert.equal(rtlLine.text, 'وقرأ كتابا جديدا', `Arabic RTL line came out wrong: ${rtlLine.text}`);

    // 10e. Mixed page: wide 2-col table occupying top 60% + 3-column prose in bottom 40% (IRS p501 p.5/p.12 pattern)
    const mixedOps = [];
    for (let i = 0; i < 12; i++) {
      // Wide table rows spanning across column 2 and column 3 (x=42..550)
      mixedOps.push({ text: `Table row ${i} spanning across the full width of the page for filing rules and thresholds`, x: 42, yTop: 60 + i * 28, size: 9 });
    }
    for (let i = 0; i < 8; i++) {
      mixedOps.push({ text: `LeftCol line ${i} alpha`, x: 42, yTop: 460 + i * 14, size: 8 });
      mixedOps.push({ text: `MidCol line ${i} beta`, x: 222, yTop: 463 + i * 14, size: 8 });
      mixedOps.push({ text: `RightCol line ${i} gamma`, x: 402, yTop: 460 + i * 14, size: 8 });
    }
    const mixedPdf = buildPdf({ info: { title: 'Mixed Table and Three Columns' }, pages: [{ ops: mixedOps }] });
    const mixedRes = await importPdfBuffer(tmpDir, mixedPdf, 'mixed-table-3col.pdf');
    const mixedCh = JSON.parse(await fs.readFile(path.join(tmpDir, 'books', mixedRes.work.id, 'text', '001.json'), 'utf8'));
    const mixedText = mixedCh.blocks.map((b) => b.text).join('\n');
    const lEnd = mixedText.indexOf('LeftCol line 7');
    const mStart = mixedText.indexOf('MidCol line 0');
    const mEnd = mixedText.indexOf('MidCol line 7');
    const rStart = mixedText.indexOf('RightCol line 0');
    assert.ok(lEnd > 0 && mStart > lEnd && mEnd > mStart && rStart > mEnd, `Mixed table + 3-col interleaved: ${mixedText}`);

    // 10f. Single-column page with a multi-column numeric table must stay single-column (Attention Table 4 pattern)
    const scTableOps = [];
    for (let i = 0; i < 10; i++) {
      scTableOps.push({ text: `Single column body sentence ${i} running smoothly across the full width of the page.`, x: 72, yTop: 80 + i * 16, size: 10 });
    }
    for (let i = 0; i < 6; i++) {
      scTableOps.push({ text: `Parser ${i}`, x: 80, yTop: 320 + i * 14, size: 9 });
      scTableOps.push({ text: `WSJ only`, x: 260, yTop: 320 + i * 14, size: 9 });
      scTableOps.push({ text: `9${i}.7`, x: 440, yTop: 320 + i * 14, size: 9 });
    }
    const scTablePdf = buildPdf({ info: { title: 'Single Col With Table' }, pages: [{ ops: scTableOps }] });
    const scTableRes = await importPdfBuffer(tmpDir, scTablePdf, 'single-col-table.pdf');
    const scTableCh = JSON.parse(await fs.readFile(path.join(tmpDir, 'books', scTableRes.work.id, 'text', '001.json'), 'utf8'));
    const scTableText = scTableCh.blocks.map((b) => b.text).join('\n');
    assert.deepEqual(scTableCh.blocks.find((b) => b.kind === 'table')?.rows[0], ['Parser 0', 'WSJ only', '90.7'], `Table row split across false columns: ${scTableText}`);

    // 10g. 2-column-wide table on left (with trailing short wrap line) beside a 3rd column above 3-column prose
    const twoBesideOneOps = [];
    for (let i = 0; i < 6; i++) {
      twoBesideOneOps.push({ text: `TableRow ${i} spanning columns one and two cleanly across gutter one`, x: 50, yTop: 100 + i * 16, size: 8 });
      twoBesideOneOps.push({ text: `RightSide prose line ${i} alpha beta`, x: 402, yTop: 102 + i * 16, size: 8 });
    }
    // Interleaved right-column line + trailing short wrap-up line of the table on the left
    twoBesideOneOps.push({ text: 'RightSide prose line 6 gamma delta', x: 402, yTop: 196, size: 8 });
    twoBesideOneOps.push({ text: 'TableWrapEnd.', x: 50, yTop: 201, size: 8 });
    // Gap, then 3 independent columns below (including missing middle-column lines to guard against chaining!)
    for (let i = 0; i < 10; i++) {
      twoBesideOneOps.push({ text: `BottomCol1 line ${i} alpha beta`, x: 42, yTop: 250 + i * 14, size: 8 });
      if (i >= 2) {
        twoBesideOneOps.push({ text: `BottomCol2 line ${i} gamma delta`, x: 222, yTop: 252 + i * 14, size: 8 });
      }
      twoBesideOneOps.push({ text: `BottomCol3 line ${i} epsilon zeta`, x: 402, yTop: 250 + i * 14, size: 8 });
    }
    const tboPdf = buildPdf({ info: { title: 'Two Beside One' }, pages: [{ ops: twoBesideOneOps }] });
    const tboRes = await importPdfBuffer(tmpDir, tboPdf, 'two-beside-one.pdf');
    const tboCh = JSON.parse(await fs.readFile(path.join(tmpDir, 'books', tboRes.work.id, 'text', '001.json'), 'utf8'));
    const tboText = tboCh.blocks.map((b) => b.text).join('\n');
    const trEnd = tboText.indexOf('TableRow 5');
    const twEnd = tboText.indexOf('TableWrapEnd.');
    const rsStart = tboText.indexOf('RightSide prose line 0');
    const b1Start = tboText.indexOf('BottomCol1 line 0');
    const b1End = tboText.indexOf('BottomCol1 line 9');
    const b2Start = tboText.indexOf('BottomCol2 line 2');
    const b2End = tboText.indexOf('BottomCol2 line 9');
    const b3Start = tboText.indexOf('BottomCol3 line 0');
    assert.ok(trEnd > 0 && twEnd > trEnd && rsStart > twEnd, `2-col table or trailing wrap line split by 3rd column: ${tboText}`);
    assert.ok(
      b1Start > rsStart && b1End > b1Start && b2Start > b1End && b2End > b2Start && b3Start > b2End,
      `3-column prose below 2-col table was interleaved by chaining: ${tboText}`
    );
  });

  // 11. Known-gap regressions (#40 & #190): page-top chapter heading, CJK wrap, compound hyphens,
  //     noisy metadata, RTL mirrored brackets & Arabic look-alikes, multi-line footnote continuation,
  //     narrow-margin headings & repeated table notes.
  await check('fixes page-top chapter headings, CJK wrap, compound hyphens, noisy meta, RTL brackets/Arabic, footnotes, and narrow-margin headings', async () => {
    // 11a. Page-top "Chapter 2: Gears and Counterweights" at body font size never merges onto page 1's closing sentence (#190)
    const chMergePdf = buildPdf({
      info: { title: 'Notes on Tidal Clocks' },
      pages: [
        {
          ops: [
            { text: 'Chapter 1: Pendulums and Tides', x: 72, yTop: 72, size: 11, font: 'F1' },
            { text: 'Clockmakers along the northern coast measured high water with brass gauges and stone marks.', x: 72, yTop: 94, size: 11, font: 'F1' },
            { text: 'Every mechanism kept its dial visible at once.', x: 72, yTop: 110, size: 11, font: 'F1' },
          ],
        },
        {
          ops: [
            { text: 'Chapter 2: Gears and Counterweights', x: 72, yTop: 72, size: 11, font: 'F1' },
            { text: 'Brass pinions transferred the weight evenly across each lunar cycle without slipping.', x: 72, yTop: 94, size: 11, font: 'F1' },
          ],
        },
      ],
    });
    const chMergeRes = await importPdfBuffer(tmpDir, chMergePdf, 'tidal-clocks.pdf');
    let allTidalBlocks = [];
    for (const tid of chMergeRes.work.textIds) {
      const ch = JSON.parse(await fs.readFile(path.join(tmpDir, 'books', chMergeRes.work.id, 'text', `${tid.split('-').pop().padStart(3, '0')}.json`), 'utf8'));
      allTidalBlocks.push(...ch.blocks);
    }
    const mergedBad = allTidalBlocks.some((b) => b.text && /visible at once\.\s+Chapter 2:/i.test(b.text));
    assert.ok(!mergedBad, `Chapter 2 merged into page 1 paragraph: ${JSON.stringify(allTidalBlocks.map((b) => b.text))}`);
    assert.ok(
      allTidalBlocks.some((b) => b.kind === 'h' && /Chapter 2: Gears and Counterweights/.test(b.text)),
      `Expected Chapter 2 to be a heading block: ${JSON.stringify(allTidalBlocks.map((b) => ({ kind: b.kind, text: b.text })))}`
    );

    // 11a2. Mid-sentence page wrap starting with "Section 4. Table 2 gives..." must NOT split into a heading
    const midSentPdf = buildPdf({
      info: { Title: 'Mid Sentence Section' },
      pages: [
        {
          ops: [
            { text: 'The complete annual schedule is summarized in the appendix, which you can find in', x: 72, yTop: 80, size: 11, font: 'F1' },
          ],
        },
        {
          ops: [
            { text: 'Section 4. Table 2 gives the totals for each of the Northern', x: 72, yTop: 80, size: 11, font: 'F1' },
            { text: 'Districts, and the rest follows from them.', x: 72, yTop: 95, size: 11, font: 'F1' },
          ],
        },
      ],
    });
    const midSentRes = await importPdfBuffer(tmpDir, midSentPdf, 'mid-sent.pdf');
    const midSentCh = JSON.parse(await fs.readFile(path.join(tmpDir, 'books', midSentRes.work.id, 'text', '001.json'), 'utf8'));
    assert.ok(!midSentCh.blocks.some((b) => b.kind === 'h' && /Section 4/.test(b.text)), `Mid-sentence "Section 4." falsely turned into heading: ${JSON.stringify(midSentCh.blocks)}`);
    assert.ok(midSentCh.blocks.some((b) => /find in Section 4\. Table 2/.test(b.text)), `Mid-sentence paragraph split across page break: ${JSON.stringify(midSentCh.blocks)}`);

    // 11b. CJK line-wrap joins without inserting a Latin space, while Korean Hangul keeps its space
    const cjkJoined = joinLinesIntoParagraph([
      { text: '日本語の文章は行の途中で改行されても余分な', page: 1, pageLabel: '1', em: [], strong: [], supers: [] },
      { text: '空白が入らないように連結されます。', page: 1, pageLabel: '1', em: [], strong: [], supers: [] },
    ], new Set(), false);
    assert.equal(cjkJoined.text, '日本語の文章は行の途中で改行されても余分な空白が入らないように連結されます。');
    const koJoined = joinLinesIntoParagraph([
      { text: '한국어 문장은 줄바꿈에서', page: 1, pageLabel: '1', em: [], strong: [], supers: [] },
      { text: '공백을 유지합니다.', page: 1, pageLabel: '1', em: [], strong: [], supers: [] },
    ], new Set(), false);
    assert.equal(koJoined.text, '한국어 문장은 줄바꿈에서 공백을 유지합니다.');

    // 11c. Compound line-break hyphens (e.g. sequence-aligned, fine-tuned) keep hyphen;
    //      ordinary broken words (otherwise, likewise, candidate, validate, mandate, unaligned, algorithm) de-hyphenate cleanly.
    const hyphPdf = buildPdf({
      info: { Title: 'Compound Hyphen Study' },
      pages: [
        {
          ops: [
            { text: 'The sequence-', x: 72, yTop: 80, size: 11, font: 'F1' },
            { text: 'aligned encoder and fine-', x: 72, yTop: 95, size: 11, font: 'F1' },
            { text: 'tuned model remain un-', x: 72, yTop: 110, size: 11, font: 'F1' },
            { text: 'aligned; other-', x: 72, yTop: 125, size: 11, font: 'F1' },
            { text: 'wise and like-', x: 72, yTop: 140, size: 11, font: 'F1' },
            { text: 'wise each candi-', x: 72, yTop: 155, size: 11, font: 'F1' },
            { text: 'date will vali-', x: 72, yTop: 170, size: 11, font: 'F1' },
            { text: 'date the man-', x: 72, yTop: 185, size: 11, font: 'F1' },
            { text: 'date with the algo-', x: 72, yTop: 200, size: 11, font: 'F1' },
            { text: 'rithm cleanly.', x: 72, yTop: 215, size: 11, font: 'F1' },
          ],
        },
      ],
    });
    const hyphRes = await importPdfBuffer(tmpDir, hyphPdf, 'compound-hyphens.pdf');
    const hyphCh = JSON.parse(await fs.readFile(path.join(tmpDir, 'books', hyphRes.work.id, 'text', '001.json'), 'utf8'));
    const hyphText = hyphCh.blocks.map((b) => b.text).join(' ');
    assert.ok(hyphText.includes('sequence-aligned'), `Expected sequence-aligned hyphen kept: ${hyphText}`);
    assert.ok(hyphText.includes('fine-tuned'), `Expected fine-tuned hyphen kept: ${hyphText}`);
    for (const w of ['unaligned', 'otherwise', 'likewise', 'candidate', 'validate', 'mandate', 'algorithm']) {
      assert.ok(hyphText.includes(w), `Expected ordinary word "${w}" joined without hyphen: ${hyphText}`);
    }

    // 11d. Noisy PDF Info metadata (capitalized /Title /Author: arXiv ID, W:CAR:MP:FP, Administrator) falls back cleanly,
    //      while real hyphenated titles like "Step-by-Step" and "State-of-the-Art" are preserved.
    const noisyMetaPdf = buildPdf({
      info: { Title: 'arXiv:1706.03762v7 [cs.CL] 2 Aug 2023', Author: 'W:CAR:MP:FP' },
      pages: [
        {
          ops: [
            { text: 'Attention Is All You Need', x: 72, yTop: 72, size: 18, font: 'F2' },
            { text: 'The dominant sequence transduction models rely on recurrent or convolutional networks.', x: 72, yTop: 110, size: 11, font: 'F1' },
          ],
        },
      ],
    });
    const noisyRes = await importPdfBuffer(tmpDir, noisyMetaPdf, 'noisy-meta.pdf');
    assert.equal(noisyRes.work.title, 'Attention Is All You Need', `Expected page-1 title over arXiv id, got: ${noisyRes.work.title}`);
    assert.equal(noisyRes.work.author, 'Unknown', `Expected Unknown over internal code W:CAR:MP:FP, got: ${noisyRes.work.author}`);

    const hyphenTitlePdf = buildPdf({
      info: { Title: 'Step-by-Step', Author: 'Administrator' },
      pages: [
        {
          ops: [
            { text: 'A practical manual for building small mechanical clocks at home.', x: 72, yTop: 90, size: 11, font: 'F1' },
          ],
        },
      ],
    });
    const hyphenTitleRes = await importPdfBuffer(tmpDir, hyphenTitlePdf, 'generic-file.pdf');
    assert.equal(hyphenTitleRes.work.title, 'Step-by-Step', `Hyphenated title "Step-by-Step" must be kept, got: ${hyphenTitleRes.work.title}`);
    assert.equal(hyphenTitleRes.work.author, 'Unknown', `Generic author "Administrator" must become Unknown, got: ${hyphenTitleRes.work.author}`);

    // 11e. RTL mirrored brackets (multiple pairs + logical Hebrew list marker untouched) & Arabic look-alike normalization
    const mirroredRtlItems = [
      { str: ')', x: 260, width: 4 },
      { str: 'ألف', x: 230, width: 30 },
      { str: '(', x: 226, width: 4 },
      { str: 'و', x: 212, width: 8 },
      { str: ')', x: 200, width: 4 },
      { str: 'باء', x: 170, width: 30 },
      { str: '(', x: 166, width: 4 },
      { str: ']', x: 146, width: 4 },
      { str: '١', x: 140, width: 6 },
      { str: '[', x: 136, width: 4 },
    ].map((g) => ({ ...g, x1: g.x + g.width, y: 120, height: 12, fontName: 'f1', dir: 'rtl' }));
    const mirroredLine = buildLineFromItems(mirroredRtlItems, new Map(), 1, 0, [0, 612]);
    assert.ok(
      mirroredLine.text.includes('(ألف)') && mirroredLine.text.includes('(باء)') && mirroredLine.text.includes('[١]'),
      `Multiple RTL brackets scrambled: ${mirroredLine.text}`
    );

    const hebrewLogicalItems = [
      { str: 'א) ראה גם (בעמוד', x: 120, width: 120, x1: 240, y: 120, height: 12, fontName: 'f1', dir: 'rtl' },
    ];
    const hebrewLine = buildLineFromItems(hebrewLogicalItems, new Map(), 1, 0, [0, 612]);
    assert.equal(hebrewLine.text, 'א) ראה גם (בעמוד', `Logical Hebrew list marker + wrapping paren scrambled: ${hebrewLine.text}`);

    const arPages = [{ lines: [{ text: 'كتابة ھذھ الجملة بالعربیة علی والکلمات' }] }];
    normalizeArabicLookalikesInPages(arPages, 'ar');
    assert.equal(arPages[0].lines[0].text, 'كتابة هذه الجملة بالعربية علی والكلمات');
    const faPages = [{ lines: [{ text: 'کتاب فارسی برای پژوهش و گفتار' }] }];
    normalizeArabicLookalikesInPages(faPages, 'en');
    assert.equal(faPages[0].lines[0].text, 'کتاب فارسی برای پژوهش و گفتار');

    // 11f. Cross-page footnote continuation (BERT footnote 4 pattern: ends hyphenated on page 1, continues at foot of page 2)
    //      plus same-page continuation with slightly taller URL/code line.
    const fnContPdf = buildPdf({
      info: { Title: 'Footnote Continuation Study' },
      pages: [
        {
          ops: [
            { text: 'Pre-trained representations improve language understanding across many benchmarks.', x: 72, yTop: 100, size: 11, font: 'F1' },
            { text: '1', x: 482, yTop: 96, size: 7, font: 'F1' },
            { text: 'Another line of ordinary body prose filling the upper portion of the page cleanly.', x: 72, yTop: 116, size: 11, font: 'F1' },
            { text: '1', x: 72, yTop: 686, size: 6.5, font: 'F1' },
            { text: 'We note that in the literature the bidirectional Trans-', x: 80, yTop: 690, size: 9, font: 'F1' },
          ],
        },
        {
          ops: [
            { text: 'Page two continues the main body discussion of masked language modeling tasks.', x: 72, yTop: 100, size: 11, font: 'F1' },
            { text: 'former is often referred to as a Transformer encoder in practice:', x: 80, yTop: 690, size: 9, font: 'F1' },
            { text: 'https://example.org/models/bert-base-uncased for replication.', x: 80, yTop: 714, size: 10.2, font: 'F1' },
          ],
        },
      ],
    });
    const fnContRes = await importPdfBuffer(tmpDir, fnContPdf, 'fn-cont.pdf');
    const fnContCh = JSON.parse(await fs.readFile(path.join(tmpDir, 'books', fnContRes.work.id, 'text', '001.json'), 'utf8'));
    assert.ok(fnContCh.footnotes && fnContCh.footnotes.length >= 1, 'Expected footnote extracted');
    const fnJoined = fnContCh.footnotes[0].paragraphs.join(' ');
    assert.ok(fnJoined.includes('bidirectional Transformer is often referred'), `Cross-page footnote continuation missed: ${fnJoined}`);
    assert.ok(fnJoined.includes('https://example.org/models/bert-base-uncased'), `Taller URL continuation truncated: ${fnJoined}`);
    const bodyAll = fnContCh.blocks.map((b) => b.text).join(' ');
    assert.ok(!bodyAll.includes('former is often referred'), `Cross-page footnote leaked into page 2 body: ${bodyAll}`);

    // 11f2. Negative cross-page footnote tests: citation ending in "p. 12" or URL must NEVER steal verse/code/contact from page 2
    const fnNoStealPdf = buildPdf({
      info: { Title: 'Citation Footnote Safety' },
      pages: [
        {
          ops: [
            { text: 'Archival charts from the nineteenth century remain accurate along the channel.', x: 72, yTop: 100, size: 11, font: 'F1' },
            { text: '1', x: 460, yTop: 96, size: 7, font: 'F1' },
            { text: '1', x: 72, yTop: 686, size: 6.5, font: 'F1' },
            { text: 'J. Harrow, Coastal Charts (London, 1871), p. 12', x: 80, yTop: 690, size: 8, font: 'F1' },
          ],
        },
        {
          ops: [
            { text: 'The sailors recited a short stanza before leaving port at dawn.', x: 72, yTop: 100, size: 11, font: 'F1' },
            { text: 'o sea that knows no harbour,', x: 108, yTop: 690, size: 9, font: 'F1' },
            { text: 'o wind that has no name,', x: 108, yTop: 704, size: 9, font: 'F1' },
          ],
        },
        {
          ops: [
            { text: 'Digital copies of the charts are hosted online for public study.', x: 72, yTop: 100, size: 11, font: 'F1' },
            { text: '2', x: 400, yTop: 96, size: 7, font: 'F1' },
            { text: '2', x: 72, yTop: 686, size: 6.5, font: 'F1' },
            { text: 'See the archive at https://example.org/charts', x: 80, yTop: 690, size: 8, font: 'F1' },
          ],
        },
        {
          ops: [
            { text: 'Conversion from chains to feet uses a simple helper function below.', x: 72, yTop: 100, size: 11, font: 'F1' },
            { text: 'def measure(chain):', x: 72, yTop: 690, size: 8, font: 'F1' },
            { text: 'return chain * 66', x: 84, yTop: 702, size: 8, font: 'F1' },
          ],
        },
      ],
    });
    const fnNoStealRes = await importPdfBuffer(tmpDir, fnNoStealPdf, 'fn-no-steal.pdf');
    const fnNoStealCh = JSON.parse(await fs.readFile(path.join(tmpDir, 'books', fnNoStealRes.work.id, 'text', '001.json'), 'utf8'));
    const noStealBody = fnNoStealCh.blocks.map((b) => b.text).join('\n');
    assert.ok(noStealBody.includes('o sea that knows no harbour'), `Indented verse stolen into citation footnote: ${noStealBody}`);
    assert.ok(noStealBody.includes('def measure(chain):'), `Code block stolen into URL footnote: ${noStealBody}`);

    // 11g. Narrow-margin unseparated bold heading & repeated bottom "Note:" table note are preserved,
    //      while larger (13pt) standalone top page numbers and separated running heads are still stripped.
    const narrowPdf = buildPdf({
      info: { Title: 'Narrow Margin Tables' },
      pages: [1, 2, 3].map((p) => ({
        ops: [
          { text: 'Schedule Summary', x: 72, yTop: 42, size: 11, font: 'F2' },
          { text: `Page ${p} body explanation describing the annual schedule thresholds in full detail.`, x: 72, yTop: 55, size: 11, font: 'F1' },
          { text: 'Note: See instructions for line 12 before rounding.', x: 72, yTop: 730, size: 9, font: 'F1' },
        ],
      })),
    });
    const narrowRes = await importPdfBuffer(tmpDir, narrowPdf, 'narrow-margin.pdf');
    let narrowText = '';
    for (const tid of narrowRes.work.textIds) {
      const ch = JSON.parse(await fs.readFile(path.join(tmpDir, 'books', narrowRes.work.id, 'text', `${tid.split('-').pop().padStart(3, '0')}.json`), 'utf8'));
      narrowText += '\n' + ch.blocks.map((b) => b.text).join('\n');
    }
    assert.ok(narrowText.includes('Schedule Summary'), `Narrow-margin heading stripped: ${narrowText}`);
    assert.ok(narrowText.includes('Note: See instructions for line 12'), `Repeated table note stripped as running footer: ${narrowText}`);

    const largeRunHeadPdf = buildPdf({
      info: { Title: 'The Voyage of the Kestrel' },
      pages: [1, 2, 3, 4].map((p) => ({
        ops: [
          { text: `${p}`, x: 520, yTop: 42, size: 13, font: 'F1' },
          { text: 'The Voyage of the Kestrel', x: 72, yTop: 42, size: 13, font: 'F1' },
          { text: `Body prose on page ${p} describing the harbor channel and lighthouse lamps clearly.`, x: 72, yTop: 84, size: 11, font: 'F1' },
        ],
      })),
    });
    const lrhRes = await importPdfBuffer(tmpDir, largeRunHeadPdf, 'kestrel.pdf');
    const lrhCh = JSON.parse(await fs.readFile(path.join(tmpDir, 'books', lrhRes.work.id, 'text', '001.json'), 'utf8'));
    const lrhText = lrhCh.blocks.map((b) => b.text).join('\n');
    assert.ok(!lrhText.includes('The Voyage of the Kestrel'), `13pt separated running head leaked into text: ${lrhText}`);
  });
} finally {
  closeArchiveIndex(tmpDir);
  await fs.rm(tmpDir, { recursive: true, force: true });
}

if (failed > 0) {
  console.log(`\nFAILED: ${failed} check(s)`);
  process.exit(1);
}
console.log('\nAll PDF importer checks passed.');
