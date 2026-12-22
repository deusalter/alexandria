#!/usr/bin/env node
// Scholarly PDFs show page anchors and the original page beside the text (with working notes);
// scanned PDFs (including JBIG2/JPX via pdf.js WASM decoders) open as pages, render non-blank pixels, and say so.
import { importPdfBuffer } from '../server/import/pdf.mjs';
import { notifyArchiveChanged } from '../server/archive.mjs';
import { startRealServer, launchBrowser, createRunner, authenticateContext } from './ui-harness.mjs';

/** Build a genuine 16x16 all-black JBIG2 stream (Page Info + Immediate Generic Region with MMR=1). */
function buildBlackJbig2Stream(width = 16, height = 16) {
  const mmrBits = [];
  const push = (s) => { for (const c of s) mmrBits.push(c === '1' ? 1 : 0); };
  // Row 0 against all-white reference: H mode (001) + white-0 (00110101) + black-16 (0000010111)
  push('001' + '00110101' + '0000010111');
  // Rows 1..height-1 identical to previous row: V(0) at x=0 and V(0) at x=16
  for (let r = 1; r < height; r++) push('11');
  // EOFB
  push('000000000001000000000001');
  while (mmrBits.length % 8 !== 0) mmrBits.push(0);
  const mmrBytes = Buffer.alloc(mmrBits.length / 8);
  for (let i = 0; i < mmrBytes.length; i++) {
    let b = 0;
    for (let j = 0; j < 8; j++) b = (b << 1) | mmrBits[i * 8 + j];
    mmrBytes[i] = b;
  }

  const u32 = (n) => { const b = Buffer.alloc(4); b.writeUInt32BE(n, 0); return b; };
  const makeSeg = (segNum, type, data) => Buffer.concat([
    u32(segNum),
    Buffer.from([type & 0x3f]), // flags: short page assoc (1 byte)
    Buffer.from([0x00]),        // 0 referred-to segments
    Buffer.from([0x01]),        // page association = 1
    u32(data.length),
    data,
  ]);

  // Segment 0: Page Information (type 48, 19 bytes)
  const pageInfo = Buffer.concat([
    u32(width), u32(height), u32(0), u32(0),
    Buffer.from([0x00]), // flags (default pixel = white)
    Buffer.from([0x00, 0x00]), // striping info
  ]);

  // Segment 1: Immediate Generic Region (type 38): 17-byte region info + 1-byte flags (MMR=1) + MMR data
  const regionData = Buffer.concat([
    u32(width), u32(height), u32(0), u32(0), Buffer.from([0x00]), // combOp = OR
    Buffer.from([0x01]), // MMR = 1
    mmrBytes,
  ]);

  return Buffer.concat([makeSeg(0, 48, pageInfo), makeSeg(1, 38, regionData)]);
}

function buildMinimalPdf(pages, { title = 'Coastal Survey Notes', author = 'Elena Vance' } = {}) {
  const esc = (s) => String(s).replace(/\\/g, '\\\\').replace(/\(/g, '\\(').replace(/\)/g, '\\)');
  const objs = [];
  const add = (body) => { objs.push(Buffer.isBuffer(body) ? body : Buffer.from(body, 'utf8')); return objs.length; };
  const fontId = add('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>');
  const pageIds = [];
  for (const p of pages) {
    if (p && p.jbig2) {
      const jb = p.jbig2;
      const imgId = add(Buffer.concat([
        Buffer.from(`<< /Type /XObject /Subtype /Image /Width 16 /Height 16 /ColorSpace /DeviceGray /BitsPerComponent 1 /Filter /JBIG2Decode /Length ${jb.length} >>\nstream\n`, 'utf8'),
        jb,
        Buffer.from('\nendstream', 'utf8'),
      ]));
      const stream = 'q 300 0 0 300 150 300 cm /Im1 Do Q';
      const contentId = add(`<< /Length ${Buffer.byteLength(stream, 'utf8')} >>\nstream\n${stream}\nendstream`);
      pageIds.push(add(`<< /Type /Page /Parent PAGES_REF /MediaBox [0 0 612 792] /Resources << /XObject << /Im1 ${imgId} 0 R >> >> /Contents ${contentId} 0 R >>`));
    } else {
      const lines = Array.isArray(p) ? p : [];
      const stream = lines.map((l, i) => `BT /F1 ${l.size || 12} Tf 72 ${720 - i * 24} Td (${esc(l.text)}) Tj ET`).join('\n');
      const contentId = add(`<< /Length ${Buffer.byteLength(stream, 'utf8')} >>\nstream\n${stream}\nendstream`);
      pageIds.push(add(`<< /Type /Page /Parent PAGES_REF /MediaBox [0 0 612 792] /Resources << /Font << /F1 ${fontId} 0 R >> >> /Contents ${contentId} 0 R >>`));
    }
  }
  const pagesId = add(`<< /Type /Pages /Count ${pageIds.length} /Kids [${pageIds.map((id) => `${id} 0 R`).join(' ')}] >>`);
  for (const pid of pageIds) {
    objs[pid - 1] = Buffer.from(objs[pid - 1].toString('latin1').replace('PAGES_REF', `${pagesId} 0 R`), 'latin1');
  }
  const catalogId = add(`<< /Type /Catalog /Pages ${pagesId} 0 R >>`);
  const infoId = add(`<< /Title (${esc(title)}) /Author (${esc(author)}) >>`);

  const chunks = [Buffer.from('%PDF-1.4\n', 'utf8')];
  let byteLen = chunks[0].length;
  const offsets = [0];
  for (let i = 0; i < objs.length; i++) {
    offsets.push(byteLen);
    const head = Buffer.from(`${i + 1} 0 obj\n`, 'utf8');
    const tail = Buffer.from('\nendobj\n', 'utf8');
    chunks.push(head, objs[i], tail);
    byteLen += head.length + objs[i].length + tail.length;
  }
  const xrefPos = byteLen;
  let trailer = `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n`;
  for (let i = 1; i <= objs.length; i++) {
    trailer += `${String(offsets[i]).padStart(10, '0')} 00000 n \n`;
  }
  trailer += `trailer\n<< /Size ${objs.length + 1} /Root ${catalogId} 0 R /Info ${infoId} 0 R >>\nstartxref\n${xrefPos}\n%%EOF\n`;
  chunks.push(Buffer.from(trailer, 'utf8'));
  return Buffer.concat(chunks);
}

const runner = createRunner(), errors = [], consoleErrors = [];
let srv = null, browser = null;
try {
  srv = await startRealServer();

  const textPdfBuf = buildMinimalPdf([
    [
      { text: 'Coastal Survey Notes', size: 18 },
      { text: '1 Introduction', size: 14 },
      { text: 'Soundings along the outer reef were recorded at low water across two calm tides.' },
      { text: 'Granite ledges shelter the eastern channel from prevailing northwest swells.' },
    ],
    [
      { text: '2 Tidal Observations', size: 14 },
      { text: 'Spring currents reached four knots past the lighthouse point before slack water.' },
      { text: 'Charts were revised to mark the shoal discovered south of the harbour bar.' },
    ],
  ]);
  const jbig2Stream = buildBlackJbig2Stream(16, 16);
  const scannedPdfBuf = buildMinimalPdf([{ jbig2: jbig2Stream }, { jbig2: jbig2Stream }], {
    title: 'Scanned Ledger',
    author: 'Harbour Clerk',
  });

  const textImp = await importPdfBuffer(srv.archiveDir, textPdfBuf, 'coastal-survey.pdf');
  const scannedImp = await importPdfBuffer(srv.archiveDir, scannedPdfBuf, 'scanned-folio.pdf');
  await notifyArchiveChanged(srv.archiveDir, ['books']);

  browser = await launchBrowser();
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
  await authenticateContext(page.context(), srv);
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (msg) => {
    if (msg.type() === 'error') consoleErrors.push(msg.text());
  });

  await runner.check('pdf.js WASM decoder routes serve openjpeg and jbig2 locally and block traversal', async () => {
    const jpx = await fetch(`${srv.baseUrl}/ui/vendor/pdfjs/wasm/openjpeg.wasm`);
    if (jpx.status !== 200 || !(jpx.headers.get('content-type') || '').includes('application/wasm')) {
      throw new Error(`Expected 200 application/wasm for openjpeg.wasm, got ${jpx.status} ${jpx.headers.get('content-type')}`);
    }
    const jb2 = await fetch(`${srv.baseUrl}/ui/vendor/pdfjs/wasm/jbig2.wasm`);
    if (jb2.status !== 200) throw new Error('Expected 200 for jbig2.wasm, got ' + jb2.status);
    const bad = await fetch(`${srv.baseUrl}/ui/vendor/pdfjs/wasm/..%2Fpackage.json`);
    if (bad.status !== 400 && bad.status !== 403 && bad.status !== 404) {
      throw new Error('Expected traversal rejection on /ui/vendor/pdfjs/wasm/, got ' + bad.status);
    }
  });

  await runner.check('text PDF shows page anchors, toggles original page beside text, and lets you write and view notes while open', async () => {
    await page.goto(`${srv.baseUrl}/ui/index.html#reader/${textImp.texts[0]}`);
    await page.waitForSelector('.pdf-toggle-btn');

    const anchorCount = await page.locator('.pdf-page-anchor').count();
    if (anchorCount < 1) throw new Error('Expected at least one PDF page anchor');

    const hiddenBefore = await page.locator('.pdf-pane').isHidden();
    if (!hiddenBefore) throw new Error('Original PDF pane should start closed for a text PDF');

    // Open via keyboard shortcut O
    await page.keyboard.press('o');
    await page.waitForSelector('.reader-pdf-wrap.is-split .pdf-pane-canvas[data-rendered-page="1"]');
    const dims = await page.locator('.pdf-pane-canvas').evaluate((c) => ({ w: c.width, h: c.height }));
    if (dims.w < 100 || dims.h < 100) throw new Error('Rendered PDF canvas too small: ' + JSON.stringify(dims));

    // Verify source route actually returns PDF bytes with 200 and 206 Range (authenticated)
    const fullRes = await fetch(`${srv.baseUrl}/api/works/${encodeURIComponent(textImp.work.id)}/source`, {
      headers: srv.headers,
    });
    if (fullRes.status !== 200) throw new Error('Expected 200 from PDF source route, got ' + fullRes.status);
    const rangeRes = await fetch(`${srv.baseUrl}/api/works/${encodeURIComponent(textImp.work.id)}/source`, {
      headers: { ...srv.headers, Range: 'bytes=0-15' },
    });
    if (rangeRes.status !== 206) throw new Error('Expected 206 Range response, got ' + rangeRes.status);

    // Wait past keys.js's 700ms typing-burst guard after pressing 'o', then select a phrase and press N
    await page.waitForTimeout(750);
    await page.evaluate(() => {
      const p = [...document.querySelectorAll('.column p.blk')].find((el) => el.textContent.includes('outer reef'));
      const walker = document.createTreeWalker(p, NodeFilter.SHOW_TEXT);
      let node;
      while ((node = walker.nextNode())) {
        const idx = node.data.indexOf('outer reef');
        if (idx >= 0) {
          const r = document.createRange();
          r.setStart(node, idx);
          r.setEnd(node, idx + 'outer reef'.length);
          getSelection().removeAllRanges();
          getSelection().addRange(r);
          document.dispatchEvent(new Event('selectionchange'));
          break;
        }
      }
    });
    await page.waitForSelector('.selbar:not([hidden])');
    await page.keyboard.press('n');
    const noteBox = page.locator('.column .note.writing textarea');
    await noteBox.waitFor({ state: 'visible', timeout: 5000 });
    await page.keyboard.type('Survey note beside the original page.');
    const typed = await noteBox.inputValue();
    if (!typed.includes('Survey note beside the original page.')) {
      throw new Error('Typing into note form while PDF pane is open was lost: ' + JSON.stringify(typed));
    }
    await noteBox.press('Enter');

    // After saving (which redraws Reader), the PDF pane stays open AND the saved note is visible inline
    await page.waitForSelector('.reader-pdf-wrap.is-split .column .inline-notes .note');
    const savedText = await page.locator('.column .inline-notes .note .nt').first().innerText();
    if (!savedText.includes('Survey note beside the original page.')) {
      throw new Error('Saved note not visible while PDF pane is open: ' + savedText);
    }

    // Click Next page button in pane bar -> renders page 2 cleanly
    await page.locator('.pdf-pane .pdf-nav-btn').nth(1).click();
    await page.waitForSelector('.pdf-pane-canvas[data-rendered-page="2"]');

    // Close via Close button -> focus returns to Original page button and saved note moves to margin
    await page.locator('.pdf-close-btn').click();
    if (!(await page.locator('.pdf-pane').isHidden())) throw new Error('Expected PDF pane to hide on Close');
    const activeClass = await page.evaluate(() => document.activeElement?.className || '');
    if (!activeClass.includes('pdf-toggle-btn')) {
      throw new Error('Expected focus to return to pdf-toggle-btn after Close, got: ' + activeClass);
    }

    // Clicking a page anchor reopens the pane on that page and keeps saved note visible inline
    await page.locator('.pdf-page-anchor').first().click();
    await page.waitForSelector('.reader-pdf-wrap.is-split .pdf-pane-canvas[data-rendered-page="1"]');
    await page.waitForSelector('.column .inline-notes .note');
  });

  await runner.check('scanned JBIG2 PDF opens original pages automatically, decodes non-blank pixels via WASM, and explains why there is no text layer', async () => {
    await page.goto(`${srv.baseUrl}/ui/index.html#reader/${scannedImp.texts[0]}`);
    await page.waitForSelector('.reader-pdf-wrap.is-scanned .pdf-pane-canvas[data-rendered-page="1"]');

    const bodyText = await page.locator('.page.reader .column').innerText();
    if (!/scanned pages with no text layer/i.test(bodyText)) {
      throw new Error('Expected scanned PDF notice, got: ' + bodyText);
    }
    const pageJumps = await page.locator('.pdf-page-jump').count();
    if (pageJumps !== 2) throw new Error(`Expected 2 scanned page buttons, got ${pageJumps}`);

    // Verify JBIG2 WASM actually rendered non-white dark pixels onto the canvas!
    const darkPixels = await page.locator('.pdf-pane-canvas').evaluate((c) => {
      const ctx = c.getContext('2d');
      const data = ctx.getImageData(0, 0, c.width, c.height).data;
      let dark = 0;
      for (let i = 0; i < data.length; i += 16) {
        if (data[i] < 128 && data[i + 1] < 128 && data[i + 2] < 128) dark++;
      }
      return dark;
    });
    if (darkPixels < 50) {
      throw new Error(`Expected non-blank JBIG2 scan pixels decoded via WASM, got only ${darkPixels} dark samples`);
    }

    await page.locator('.pdf-page-jump').nth(1).click();
    await page.waitForSelector('.pdf-pane-canvas[data-rendered-page="2"]');
  });

  await runner.check('no page or console errors (including pdf.js WASM or cleanup)', async () => {
    if (errors.length) throw new Error('pageerror: ' + errors.join(' | '));
    const badConsole = consoleErrors.filter((m) => /wasm|jbig2|jpx|destroy|typeerror/i.test(m));
    if (badConsole.length) throw new Error('console error: ' + badConsole.join(' | '));
  });
} finally {
  if (browser) await browser.close();
  if (srv) await srv.stop();
}
process.exit(runner.finish() ? 1 : 0);
