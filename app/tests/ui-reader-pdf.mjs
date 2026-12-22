#!/usr/bin/env node
// Scholarly PDFs show page anchors and the original page beside the text; scanned PDFs open as pages and say so.
import { importPdfBuffer } from '../server/import/pdf.mjs';
import { notifyArchiveChanged } from '../server/archive.mjs';
import { startRealServer, launchBrowser, createRunner } from './ui-harness.mjs';

function buildMinimalPdf(pages) {
  const esc = (s) => String(s).replace(/\\/g, '\\\\').replace(/\(/g, '\\(').replace(/\)/g, '\\)');
  const objs = [];
  const add = (body) => { objs.push(body); return objs.length; };
  const fontId = add('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>');
  const pageIds = [];
  for (const lines of pages) {
    const stream = lines.map((l, i) => `BT /F1 ${l.size || 12} Tf 72 ${720 - i * 24} Td (${esc(l.text)}) Tj ET`).join('\n');
    const contentId = add(`<< /Length ${Buffer.byteLength(stream, 'utf8')} >>\nstream\n${stream}\nendstream`);
    pageIds.push(add(`<< /Type /Page /Parent PAGES_REF /MediaBox [0 0 612 792] /Resources << /Font << /F1 ${fontId} 0 R >> >> /Contents ${contentId} 0 R >>`));
  }
  const pagesId = add(`<< /Type /Pages /Count ${pageIds.length} /Kids [${pageIds.map((id) => `${id} 0 R`).join(' ')}] >>`);
  for (const pid of pageIds) {
    objs[pid - 1] = objs[pid - 1].replace('PAGES_REF', `${pagesId} 0 R`);
  }
  const catalogId = add(`<< /Type /Catalog /Pages ${pagesId} 0 R >>`);
  const infoId = add('<< /Title (Coastal Survey Notes) /Author (Elena Vance) >>');

  const parts = ['%PDF-1.4\n'];
  const offsets = [0];
  for (let i = 0; i < objs.length; i++) {
    offsets.push(Buffer.byteLength(parts.join(''), 'utf8'));
    parts.push(`${i + 1} 0 obj\n${objs[i]}\nendobj\n`);
  }
  const xrefPos = Buffer.byteLength(parts.join(''), 'utf8');
  parts.push(`xref\n0 ${objs.length + 1}\n0000000000 65535 f \n`);
  for (let i = 1; i <= objs.length; i++) {
    parts.push(`${String(offsets[i]).padStart(10, '0')} 00000 n \n`);
  }
  parts.push(`trailer\n<< /Size ${objs.length + 1} /Root ${catalogId} 0 R /Info ${infoId} 0 R >>\nstartxref\n${xrefPos}\n%%EOF\n`);
  return Buffer.from(parts.join(''), 'utf8');
}

const runner = createRunner(), errors = [];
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
  const scannedPdfBuf = buildMinimalPdf([[], []]);

  const textImp = await importPdfBuffer(srv.archiveDir, textPdfBuf, 'coastal-survey.pdf');
  const scannedImp = await importPdfBuffer(srv.archiveDir, scannedPdfBuf, 'scanned-folio.pdf');
  await notifyArchiveChanged(srv.archiveDir, ['books']);

  browser = await launchBrowser();
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
  page.on('pageerror', (e) => errors.push(e.message));

  await runner.check('text PDF shows page anchors, toggles original page beside text, and jumps pages', async () => {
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

    // Verify source route actually returns PDF bytes with 200 and 206 Range
    const fullRes = await fetch(`${srv.baseUrl}/api/works/${encodeURIComponent(textImp.work.id)}/source`);
    if (fullRes.status !== 200) throw new Error('Expected 200 from PDF source route, got ' + fullRes.status);
    const rangeRes = await fetch(`${srv.baseUrl}/api/works/${encodeURIComponent(textImp.work.id)}/source`, {
      headers: { Range: 'bytes=0-15' },
    });
    if (rangeRes.status !== 206) throw new Error('Expected 206 Range response, got ' + rangeRes.status);

    // Click Next page button in pane bar -> renders page 2 cleanly
    await page.locator('.pdf-pane .pdf-nav-btn').nth(1).click();
    await page.waitForSelector('.pdf-pane-canvas[data-rendered-page="2"]');

    // Close via Close button
    await page.locator('.pdf-close-btn').click();
    if (!(await page.locator('.pdf-pane').isHidden())) throw new Error('Expected PDF pane to hide on Close');

    // Clicking a page anchor opens the pane on that exact page
    await page.locator('.pdf-page-anchor').first().click();
    await page.waitForSelector('.reader-pdf-wrap.is-split .pdf-pane-canvas[data-rendered-page="1"]');
  });

  await runner.check('scanned PDF opens original pages automatically and explains why there is no text layer', async () => {
    await page.goto(`${srv.baseUrl}/ui/index.html#reader/${scannedImp.texts[0]}`);
    await page.waitForSelector('.reader-pdf-wrap.is-scanned .pdf-pane-canvas[data-rendered-page="1"]');

    const bodyText = await page.locator('.page.reader .column').innerText();
    if (!/scanned pages with no text layer/i.test(bodyText)) {
      throw new Error('Expected scanned PDF notice, got: ' + bodyText);
    }
    const pageJumps = await page.locator('.pdf-page-jump').count();
    if (pageJumps !== 2) throw new Error(`Expected 2 scanned page buttons, got ${pageJumps}`);

    await page.locator('.pdf-page-jump').nth(1).click();
    await page.waitForSelector('.pdf-pane-canvas[data-rendered-page="2"]');
  });

  await runner.check('no page errors', async () => {
    if (errors.length) throw new Error(errors.join(' | '));
  });
} finally {
  if (browser) await browser.close();
  if (srv) await srv.stop();
}
process.exit(runner.finish() ? 1 : 0);
