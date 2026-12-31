#!/usr/bin/env node
// Scanned PDFs in Library and Reader: "Pictures only" before reading, "Read the text" -> "X of Y" + Stop,
// page 1 readable while the rest come in without jumping, faint dotted uncertain words showing that part
// of the printed page on hover/focus, colophon naming machine + language, and 1-line missing language pack notice.
import zlib from 'node:zlib';
import fs from 'node:fs/promises';
import path from 'node:path';
import { importPdfBuffer } from '../server/import/pdf.mjs';
import { notifyArchiveChanged } from '../server/archive.mjs';
import { startRealServer, launchBrowser, createRunner, authenticateContext, patient } from './ui-harness.mjs';
import { equal, ok } from './helpers/reader.mjs';
import { voices } from './helpers/voices.mjs';

function buildScannedImagePdf(pageCount = 4, { title = 'Harbor Ledger Scan', author = 'Clara Vale' } = {}) {
  const objects = [];
  const addObj = (body) => { objects.push(body); return objects.length; };
  const catalogId = addObj('');
  const pagesId = addObj('');
  const pageIds = [];

  // Build a simple high-contrast striped image so pdf.js renders real dark ink pixels onto the canvas
  const w = 320, h = 160;
  const rgb = Buffer.alloc(w * h * 3, 252);
  for (let y = 24; y < 136; y++) {
    const band = Math.floor((y - 24) / 28);
    const inStripe = ((y - 24) % 28) < 14;
    if (!inStripe) continue;
    for (let x = 24; x < 296; x++) {
      if ((x + band * 7) % 16 < 11) {
        const off = (y * w + x) * 3;
        rgb[off] = 28; rgb[off + 1] = 24; rgb[off + 2] = 20;
      }
    }
  }
  const compressed = zlib.deflateSync(rgb);

  for (let i = 0; i < pageCount; i++) {
    const imgId = addObj(Buffer.concat([
      Buffer.from(`<< /Type /XObject /Subtype /Image /Width ${w} /Height ${h} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /FlateDecode /Length ${compressed.length} >>\nstream\n`, 'ascii'),
      compressed,
      Buffer.from('\nendstream', 'ascii'),
    ]));
    const content = 'q 520 0 0 260 46 460 cm /Im0 Do Q';
    const contentId = addObj(`<< /Length ${Buffer.byteLength(content, 'ascii')} >>\nstream\n${content}\nendstream`);
    pageIds.push(addObj(`<< /Type /Page /Parent ${pagesId} 0 R /MediaBox [0 0 612 792] /Resources << /XObject << /Im0 ${imgId} 0 R >> >> /Contents ${contentId} 0 R >>`));
  }

  objects[catalogId - 1] = `<< /Type /Catalog /Pages ${pagesId} 0 R >>`;
  objects[pagesId - 1] = `<< /Type /Pages /Count ${pageIds.length} /Kids [${pageIds.map((id) => `${id} 0 R`).join(' ')}] >>`;
  const infoId = addObj(`<< /Title (${title}) /Author (${author}) >>`);

  const chunks = [Buffer.from('%PDF-1.4\n', 'ascii')];
  const offsets = [0];
  let pos = chunks[0].length;
  for (let i = 0; i < objects.length; i++) {
    offsets.push(pos);
    const head = Buffer.from(`${i + 1} 0 obj\n`, 'ascii');
    const body = Buffer.isBuffer(objects[i]) ? objects[i] : Buffer.from(objects[i], 'ascii');
    const tail = Buffer.from('\nendobj\n', 'ascii');
    chunks.push(head, body, tail);
    pos += head.length + body.length + tail.length;
  }
  const xrefPos = pos;
  let xref = `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (let i = 1; i <= objects.length; i++) xref += `${String(offsets[i]).padStart(10, '0')} 00000 n \n`;
  const trailer = `trailer\n<< /Size ${objects.length + 1} /Root ${catalogId} 0 R /Info ${infoId} 0 R >>\nstartxref\n${xrefPos}\n%%EOF\n`;
  chunks.push(Buffer.from(xref + trailer, 'ascii'));
  return Buffer.concat(chunks);
}

function buildTextPdf({ title = 'Printed Tide Table', author = 'Owen Marsh' } = {}) {
  const content = 'BT /F1 12 Tf 72 720 Td (This PDF already contains selectable embedded text from the publisher.) Tj ET';
  const objs = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Count 1 /Kids [3 0 R] >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>',
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
    `<< /Length ${content.length} >>\nstream\n${content}\nendstream`,
    `<< /Title (${title}) /Author (${author}) >>`,
  ];
  let out = '%PDF-1.4\n';
  const offsets = [0];
  for (let i = 0; i < objs.length; i++) { offsets.push(out.length); out += `${i + 1} 0 obj\n${objs[i]}\nendobj\n`; }
  const xref = out.length;
  out += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n`;
  for (let i = 1; i <= objs.length; i++) out += `${String(offsets[i]).padStart(10, '0')} 00000 n \n`;
  out += `trailer\n<< /Size ${objs.length + 1} /Root 1 0 R /Info 6 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(out, 'ascii');
}

const runner = createRunner(), errors = [], consoleErrors = [];
let srv = null, browser = null;

try {
  srv = await startRealServer();
  const scanImp = await importPdfBuffer(srv.archiveDir, buildScannedImagePdf(4, { title: 'Harbor Ledger Scan', author: 'Clara Vale' }), 'harbor-scan.pdf');
  const frImp = await importPdfBuffer(srv.archiveDir, buildScannedImagePdf(2, { title: 'Cahier de Port', author: 'Henri Morel' }), 'cahier-fr.pdf');
  const midImp = await importPdfBuffer(srv.archiveDir, buildScannedImagePdf(24, { title: 'Mid Page Scan', author: 'Bram Holt' }), 'mid-page-scan.pdf');
  const textImp = await importPdfBuffer(srv.archiveDir, buildTextPdf(), 'printed-tides.pdf');

  // Mark French language on the French scan's meta.json
  const frMetaPath = path.join(srv.archiveDir, 'books', frImp.work.id, 'meta.json');
  const frMeta = JSON.parse(await fs.readFile(frMetaPath, 'utf8'));
  frMeta.language = 'French';
  await fs.writeFile(frMetaPath, JSON.stringify(frMeta, null, 2), 'utf8');
  await notifyArchiveChanged(srv.archiveDir, ['books']);

  const scanWorkId = scanImp.work.id;
  const scanTextId = scanImp.work.textIds[0];
  const frWorkId = frImp.work.id;
  const textWorkId = textImp.work.id;

  browser = await launchBrowser();
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  await authenticateContext(ctx, srv); await ctx.addInitScript(voices({ pace: 1 }));
  const page = await ctx.newPage();
  page.on('pageerror', (e) => errors.push(String(e)));
  page.on('console', (m) => { if (m.type() === 'error') consoleErrors.push(m.text()); });

  await runner.check('Library shows "Pictures only" for an unread scan and not for a text PDF', async () => {
    await page.goto(`${srv.baseUrl}/ui/index.html?theme=mordant&light=day&nohint#library/${scanWorkId}`, { waitUntil: 'load' });
    await page.waitForSelector('.lib-flap .lib-title');
    const ofScan = await page.locator('.lib-flap .lib-of').textContent();
    ok(/Pictures only/.test(ofScan || ''), `expected "Pictures only" in .lib-of, got ${JSON.stringify(ofScan)}`);

    await page.goto(`${srv.baseUrl}/ui/index.html?theme=mordant&light=day&nohint#library/${textWorkId}`, { waitUntil: 'load' });
    await page.waitForSelector('.lib-flap .lib-title');
    const ofText = (await page.locator('.lib-flap .lib-of').count()) ? await page.locator('.lib-flap .lib-of').textContent() : '';
    ok(!/Pictures only/.test(ofText || ''), `text PDF must not show "Pictures only", got ${JSON.stringify(ofText)}`);
  });

  await runner.check('Text PDF has no "Read the text"; missing language pack shows one-line notice naming the language', async () => {
    await page.goto(`${srv.baseUrl}/ui/index.html?theme=mordant&light=day&nohint#reader/${textWorkId}`, { waitUntil: 'load' });
    await page.waitForSelector('.book .blk');
    equal(await page.locator('.ocr-foot').count(), 0, 'text PDF must not show OCR foot control');

    await page.route(`**/api/works/${frWorkId}/ocr/start`, async (route) => {
      await route.fulfill({
        status: 400,
        contentType: 'application/json',
        body: JSON.stringify({
          error: 'Optical recognition for French (fr) is not installed on this computer. Install it in Windows Language Settings to recognise this book.',
        }),
      });
    });

    await page.goto(`${srv.baseUrl}/ui/index.html?theme=mordant&light=day&nohint#reader/${frWorkId}`, { waitUntil: 'load' });
    await page.waitForSelector('.ocr-foot .ocr-start');
    equal((await page.locator('.ocr-foot .ocr-start').textContent()).trim(), 'Read the text');
    await page.locator('.ocr-foot .ocr-start').click();
    await page.waitForSelector('.ocr-notice:not([hidden])');
    const noticeText = (await page.locator('.ocr-notice-text').textContent()) || '';
    ok(/French/i.test(noticeText), `missing language notice must name French, got ${JSON.stringify(noticeText)}`);
    ok(/not installed/i.test(noticeText), `missing language notice must say not installed, got ${JSON.stringify(noticeText)}`);
    const box = await page.locator('.ocr-notice').boundingBox();
    ok(box && box.height < 64, `missing language notice must be one line, got height ${box?.height}`);
    await page.keyboard.press('Escape');
    await page.waitForSelector('.ocr-notice', { state: 'hidden' });
    await page.unroute(`**/api/works/${frWorkId}/ocr/start`);
  });

  await runner.check('Progressive OCR: Read the text -> count + Stop, page 1 readable without jumping, uncertain crop preview, colophon', async () => {
    const p1Long = 'At low water the harbour keeper recorded every lantern bearing along the granite jetty while fog lingered over the breakwater and bells rang across the outer channel. '.repeat(6).trim();
    const p1Uncertain = 'The l;ght on the northern pier flickered twice before dawn.';
    const uStart = p1Uncertain.indexOf('l;ght');
    const uEnd = uStart + 'l;ght'.length;

    let phase = 'idle'; // idle -> p0 -> p1 -> p3 -> paused -> done
    let stopCalls = 0;

    const buildChapter = (donePages) => {
      const blocks = [];
      let n = 1;
      if (donePages >= 1) {
        blocks.push({
          id: `${scanTextId}:p1-b1`, type: 'para', kind: 'p', n: n++, page: 1, pageLabel: '1',
          text: p1Long, machineReading: true, ocr: { engine: 'windows-ocr', language: 'en-US', uncertain: false, box: [0.08, 0.14, 0.82, 0.2] },
        });
        blocks.push({
          id: `${scanTextId}:p1-b2`, type: 'para', kind: 'p', n: n++, page: 1, pageLabel: '1',
          text: p1Uncertain, machineReading: true,
          ocr: {
            engine: 'windows-ocr', language: 'en-US', uncertain: true,
            uncertainSpans: [[uStart, uEnd]],
            uncertainBoxes: [[0.14, 0.22, 0.12, 0.05]],
            box: [0.08, 0.21, 0.78, 0.06],
          },
        });
        // Add extra page-1 paragraphs so the page is comfortably scrollable at 1280x800
        for (let k = 3; k <= 7; k++) {
          blocks.push({
            id: `${scanTextId}:p1-b${k}`, type: 'para', kind: 'p', n: n++, page: 1, pageLabel: '1',
            text: `Page one ledger entry ${k}. ${p1Long}`, machineReading: true,
            ocr: { engine: 'windows-ocr', language: 'en-US', uncertain: false },
          });
        }
      } else {
        blocks.push({ id: `${scanTextId}:p1`, type: 'pdf-page', kind: 'pdf-page', n: n++, page: 1, pageLabel: '1', text: '' });
      }
      for (let p = 2; p <= 4; p++) {
        if (donePages >= p) {
          blocks.push({
            id: `${scanTextId}:p${p}-b1`, type: 'para', kind: 'p', n: n++, page: p, pageLabel: String(p),
            text: `Recognised chronicle for page ${p}: steady north winds cleared the anchorage before midday.`,
            machineReading: true,
            ocr: { engine: 'windows-ocr', language: 'en-US', uncertain: false },
          });
        } else {
          blocks.push({ id: `${scanTextId}:p${p}`, type: 'pdf-page', kind: 'pdf-page', n: n++, page: p, pageLabel: String(p), text: '' });
        }
      }
      return {
        id: scanTextId,
        workId: scanWorkId,
        title: 'Harbor Ledger Scan',
        machineReading: donePages >= 1,
        ocr: donePages >= 1 ? { engine: 'windows-ocr', language: 'en-US', completedPages: donePages, totalPages: 4 } : null,
        blocks,
        footnotes: [],
        words: 400,
        chars: 2400,
      };
    };

    const statusFor = () => {
      if (phase === 'idle') return { workId: scanWorkId, scanned: true, hasTextLayer: false, machineReading: false, ocr: null, active: false };
      if (phase === 'p0') return { workId: scanWorkId, scanned: true, hasTextLayer: false, machineReading: false, ocr: { status: 'running', engine: 'windows-ocr', language: 'en-US', done: 0, total: 4, completedPages: [] }, active: true };
      if (phase === 'p1') return { workId: scanWorkId, scanned: true, hasTextLayer: false, machineReading: true, ocr: { status: 'running', engine: 'windows-ocr', language: 'en-US', done: 1, total: 4, completedPages: [1] }, active: true };
      if (phase === 'p3') return { workId: scanWorkId, scanned: true, hasTextLayer: false, machineReading: true, ocr: { status: 'running', engine: 'windows-ocr', language: 'en-US', done: 3, total: 4, completedPages: [1, 2, 3] }, active: true };
      if (phase === 'paused') return { workId: scanWorkId, scanned: true, hasTextLayer: false, machineReading: true, ocr: { status: 'paused', engine: 'windows-ocr', language: 'en-US', done: 3, total: 4, completedPages: [1, 2, 3] }, active: false };
      return { workId: scanWorkId, scanned: true, hasTextLayer: false, machineReading: true, ocr: { status: 'done', engine: 'windows-ocr', language: 'en-US', done: 4, total: 4, completedPages: [1, 2, 3, 4] }, active: false };
    };

    await page.route(`**/api/works/${scanWorkId}/ocr`, async (route) => {
      await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(statusFor()) });
    });
    await page.route(`**/api/works/${scanWorkId}/ocr/start`, async (route) => {
      phase = phase === 'paused' ? 'done' : 'p0';
      const st = statusFor();
      await route.fulfill({ status: 202, contentType: 'application/json', body: JSON.stringify({ workId: scanWorkId, ...st.ocr }) });
    });
    await page.route(`**/api/works/${scanWorkId}/ocr/stop`, async (route) => {
      stopCalls++;
      phase = 'paused';
      const st = statusFor();
      await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ workId: scanWorkId, ...st.ocr }) });
    });
    await page.route(`**/api/texts/${scanTextId}`, async (route) => {
      const done = statusFor().ocr?.done || 0;
      await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(buildChapter(done)) });
    });

    await page.goto(`${srv.baseUrl}/ui/index.html?theme=mordant&light=day&nohint#reader/${scanWorkId}`, { waitUntil: 'load' });
    await page.waitForSelector('.reading-host.scan .ocr-foot .ocr-start');
    await page.locator('.ocr-foot .ocr-start').click();
    await page.waitForSelector('.ocr-foot .ocr-stop');
    equal((await page.locator('.ocr-foot .ocr-count').textContent()).trim(), '0 of 4');

    // Page 1 completes while pages 2-4 keep running
    phase = 'p1';
    await page.waitForSelector('.reading-host:not(.scan) .ocr-unsure', { timeout: patient(8000) });
    equal((await page.locator('.ocr-foot .ocr-count').textContent()).trim(), '1 of 4');
    ok((await page.locator('.read-foot button', { hasText: 'Original' }).count()) === 1, 'Original button should appear once page 1 has text');

    // Colophon says who read it (a machine, and which language)
    const colophon = (await page.locator('.book-colophon').textContent()) || '';
    ok(/machine/i.test(colophon) && /English/i.test(colophon), `colophon must name machine and language, got ${JSON.stringify(colophon)}`);

    // What has been read can be read aloud, with no need to open the book again
    const listen = page.locator('.read-foot button', { hasText: 'Listen' }), said = (words) => page.waitForFunction((w) => window.__said.some((x) => x.text.includes(w)), words, { timeout: patient(8000) });
    await listen.waitFor({ timeout: patient(5000) }); await page.keyboard.press('l'); await said('low water'); await page.keyboard.press('l'); await listen.waitFor({ timeout: patient(5000) });

    // Scroll partway down page 1 and hold a reference to page 1's first block DOM node
    const beforeScroll = await page.evaluate(() => {
      const scroller = document.querySelector('.page-run');
      window.__p1Block = document.querySelector(`[data-block$=":p1-b1"]`);
      scroller.scrollTop = 180;
      return scroller.scrollTop;
    });
    ok(beforeScroll >= 100, `expected scrollable page 1, got scrollTop=${beforeScroll}`);

    // Pages 2 and 3 arrive while the person is reading page 1: nothing jumps and page 1's DOM stays untouched!
    phase = 'p3';
    await page.waitForFunction(() => document.querySelector('.ocr-count')?.textContent?.trim() === '3 of 4', null, { timeout: patient(8000) });
    await page.waitForFunction(() => document.querySelector('.book')?.textContent?.replaceAll('\u00AD', '').includes('Recognised chronicle for page 3'), null, { timeout: patient(8000) });
    const afterCheck = await page.evaluate(() => ({
      scrollTop: document.querySelector('.page-run').scrollTop,
      sameNode: Boolean(window.__p1Block && window.__p1Block.isConnected && window.__p1Block === document.querySelector(`[data-block$=":p1-b1"]`)),
    }));
    ok(afterCheck.sameNode, 'page 1 DOM node must stay untouched when later pages arrive');
    ok(Math.abs(afterCheck.scrollTop - beforeScroll) <= 2, `scroll must not jump when later pages arrive (before=${beforeScroll}, after=${afterCheck.scrollTop})`);

    // Stop pauses cleanly and restores "Read the text"
    await page.locator('.ocr-foot .ocr-stop').click();
    await page.waitForSelector('.ocr-foot .ocr-start', { timeout: patient(5000) });
    equal(stopCalls, 1, 'Stop must call /ocr/stop');

    // Resume to completion -> OCR foot disappears completely
    await page.locator('.ocr-foot .ocr-start').click();
    await page.waitForSelector('.ocr-foot', { state: 'hidden', timeout: patient(8000) });
    await page.evaluate(() => { const f = AX.state.page.flow, el = [...document.querySelectorAll('.book .blk')].find((e) => e._text?.includes('for page 4')); f.go(f.active.id, { block: el.dataset.block, at: 0, top: .02 }); getSelection().selectAllChildren(el); });
    await page.waitForSelector('.selbar:not([hidden])'); await page.keyboard.press('l'); await said('chronicle for page 4'); await page.keyboard.press('l'); await listen.waitFor({ timeout: patient(5000) }); await page.keyboard.press('Escape');

    // Uncertain word has faint dotted underline and shows cropped picture of original PDF page on hover & keyboard focus
    const unsure = page.locator('.ocr-unsure').first();
    await unsure.scrollIntoViewIfNeeded();
    const deco = await unsure.evaluate((el) => getComputedStyle(el).textDecorationStyle);
    equal(deco, 'dotted', `uncertain word must use dotted underline, got ${deco}`);

    await unsure.hover();
    await page.waitForSelector('.ocr-crop:not([hidden]) canvas', { timeout: patient(8000) });
    const canvasInfo = await page.evaluate(() => {
      const c = document.querySelector('.ocr-crop canvas');
      if (!c) return null;
      const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data;
      let dark = 0;
      for (let i = 0; i < d.length; i += 4) if (d[i] < 120) dark++;
      return { w: c.width, h: c.height, dark };
    });
    ok(canvasInfo && canvasInfo.w > 40 && canvasInfo.h > 16, `expected real crop canvas, got ${JSON.stringify(canvasInfo)}`);
    ok(canvasInfo.dark > 20, `expected non-blank scan pixels in crop canvas, got ${JSON.stringify(canvasInfo)}`);

    await page.keyboard.press('Escape');
    await page.waitForSelector('.ocr-crop', { state: 'hidden' });

    // Keyboard focus on the uncertain word also opens the crop preview
    await unsure.focus();
    await page.waitForSelector('.ocr-crop:not([hidden]) canvas', { timeout: patient(5000) });
    await page.keyboard.press('Escape');
    await page.waitForSelector('.ocr-crop', { state: 'hidden' });

    // Returning to Library for this book drops "Pictures only", and Details shows the machine-reading provenance
    await page.evaluate((id) => { location.hash = `#library/${id}`; }, scanWorkId);
    await page.waitForFunction(() => document.querySelector('.lib-flap .lib-title')?.textContent?.includes('Harbor Ledger Scan'));
    const ofAfter = (await page.locator('.lib-flap .lib-of').count()) ? await page.locator('.lib-flap .lib-of').textContent() : '';
    ok(!/Pictures only/.test(ofAfter || ''), `recognised book must no longer say "Pictures only", got ${JSON.stringify(ofAfter)}`);

    await page.locator('.lib-flap').locator('a.lib-about').click();
    await page.waitForSelector('.bs-ocr');
    const detVal = (await page.locator('.bs-ocr').textContent()) || '';
    ok(/machine/i.test(detVal) && /English/i.test(detVal), `Details must name machine and language, got ${JSON.stringify(detVal)}`);
  });

  await runner.check('A scan whose second page tells that it is in Arabic turns from the right from then on, at the page you are at', async () => {
    const id = frImp.work.textIds[0], api = `**/api/works/${frWorkId}/ocr`; let done = 0;
    const words = 'كان فيما مضى من قديم الزمان وسالف العصر والأوان ملك من الملوك صاحب جند وأعوان وخدم وحشم. '.repeat(12).trim();
    const status = () => ({ workId: frWorkId, scanned: true, machineReading: done > 0, ocr: { status: done === 2 ? 'done' : 'running', done, total: 2, completedPages: [1, 2].slice(0, done) }, active: done < 2 });
    const para = (page, n, text) => ({ id: `${id}:p${page}-b${n}`, type: 'para', kind: 'p', page, pageLabel: String(page), text, machineReading: true });
    const picture = (page) => ({ id: `${id}:p${page}`, type: 'pdf-page', kind: 'pdf-page', page, pageLabel: String(page), text: '' });
    await page.route(api, (r) => r.fulfill({ json: status() }));
    await page.route(`**/api/texts/${id}`, (r) => r.fulfill({ json: { id, workId: frWorkId, title: 'Cahier de Port', machineReading: done > 0, footnotes: [], blocks: [done > 0 ? para(1, 1, 'ألف ليلة') : picture(1), ...(done > 1 ? Array.from({ length: 9 }, (_, i) => para(2, i + 1, words)) : [picture(2)])] } }));
    await page.goto(`${srv.baseUrl}/ui/index.html?fresh&theme=mordant&light=day&nohint#reader/${frWorkId}`, { waitUntil: 'load' });
    await page.waitForSelector('.reading-host.scan .book'); done = 1;
    await page.waitForSelector('.reading-host:not(.scan) .blk[data-block$="p1-b1"]', { timeout: patient(8000) });
    await page.evaluate(() => AX.state.page.flow.setType({ turned: true })); await page.waitForSelector('.book.turned');
    equal(await page.evaluate(() => AX.state.page.flow.rtl), false, 'a few words tell nothing yet'); done = 2;
    await page.waitForFunction(() => document.querySelectorAll('.book .blk[data-block*=":p2-b"]').length === 9, null, { timeout: patient(8000) });
    equal(await page.evaluate(() => { const f = AX.state.page.flow; return [f.rtl, f.place().sheet, f.active.sheets > 1]; }), [true, 1, true], 'from the right, where you were');
    const said = () => page.evaluate(() => { const { sheet, sheets } = AX.state.page.flow.place(); return [document.querySelector('.reading-host .read-foot').innerText.match(/\d+ of \d+/)?.[0], `${sheet} of ${sheets}`]; });
    const [told, is] = await said(); equal(told, is, 'the foot counts the pages that have just come'); ok(!/ of 1$/.test(is), 'more than one');
    await page.locator('.page-run').focus().catch(() => {}); await page.keyboard.press('ArrowLeft');
    await page.waitForFunction(() => AX.state.page.flow.place().sheet === 2 && AX.state.page.flow.active.col.scrollLeft < -100, null, { timeout: patient(5000) });
    await page.unroute(api); await page.unroute(`**/api/texts/${id}`);
  });

  await runner.check('Read the text from a later scan page stays on that page across wrap and reopen, keeps original aligned, and keeps keyboard focus', async () => {
    const wid = midImp.work.id;
    const tid = midImp.work.textIds[0];
    let phase = 'idle'; // idle -> running-0 -> p12 -> wrap-p1 -> done -> paused
    let postedBody = null;
    const longPara = 'Steady winter swells rolled across the outer breakwater while the harbour keeper recorded every lantern bearing along the granite jetty. '.repeat(4).trim();

    const completedFor = () => {
      if (phase === 'idle' || phase === 'running-0') return [];
      if (phase === 'p12') return [12];
      if (phase === 'wrap-p1' || phase === 'paused') return [1, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22, 23, 24];
      return Array.from({ length: 24 }, (_, i) => i + 1);
    };
    const statusFor = () => {
      const completed = completedFor();
      if (phase === 'idle') return { workId: wid, scanned: true, hasTextLayer: false, machineReading: false, ocr: null, active: false };
      if (phase === 'paused') return { workId: wid, scanned: true, hasTextLayer: false, machineReading: true, ocr: { status: 'paused', engine: 'windows-ocr', language: 'en-US', done: completed.length, total: 24, completedPages: completed }, active: false };
      if (phase === 'done') return { workId: wid, scanned: true, hasTextLayer: false, machineReading: true, ocr: { status: 'done', engine: 'windows-ocr', language: 'en-US', done: 24, total: 24, completedPages: completed }, active: false };
      return { workId: wid, scanned: true, hasTextLayer: false, machineReading: completed.length > 0, ocr: { status: 'running', engine: 'windows-ocr', language: 'en-US', done: completed.length, total: 24, completedPages: completed }, active: true };
    };
    const chapterFor = () => {
      const completed = new Set(completedFor());
      const blocks = [];
      let n = 1;
      for (let p = 1; p <= 24; p++) {
        if (completed.has(p)) {
          for (let k = 1; k <= 3; k++) {
            blocks.push({ id: `${tid}:p${p}-b${k}`, type: 'para', kind: 'p', n: n++, page: p, pageLabel: String(p), text: `Page ${p} entry ${k}. ${longPara}`, machineReading: true });
          }
        } else {
          blocks.push({ id: `${tid}:p${p}`, type: 'pdf-page', kind: 'pdf-page', n: n++, page: p, pageLabel: String(p), text: '' });
        }
      }
      return { id: tid, workId: wid, title: 'Mid Page Scan', machineReading: completed.size > 0, blocks, footnotes: [], words: 2400, chars: 14000 };
    };

    await page.route(`**/api/works/${wid}/ocr`, (r) => r.fulfill({ json: statusFor() }));
    await page.route(`**/api/works/${wid}/ocr/start`, async (r) => {
      postedBody = r.request().postDataJSON();
      phase = phase === 'paused' ? 'done' : 'running-0';
      await r.fulfill({ status: 202, json: { workId: wid, ...statusFor().ocr } });
    });
    await page.route(`**/api/works/${wid}/ocr/stop`, async (r) => {
      phase = 'paused';
      await r.fulfill({ status: 200, json: { workId: wid, ...statusFor().ocr } });
    });
    await page.route(`**/api/texts/${tid}`, (r) => r.fulfill({ json: chapterFor() }));

    const inspectPage12 = () => page.evaluate(async ([id, w]) => {
      const { store } = await import('/ui/js/store.js');
      const scroller = window.AX.state.page.flow.scroller;
      const sr = scroller.getBoundingClientRect();
      const el = document.querySelector(`.book .blk[data-block="${id}:p12-b1"]`);
      const er = el?.getBoundingClientRect();
      return {
        scrollTop: Math.round(scroller.scrollTop),
        inView: Boolean(er && er.top >= sr.top - 48 && er.top < sr.bottom),
        orig: document.querySelector('.orig-n')?.textContent?.trim() || '',
        savedBlock: store.get('place.' + w, null)?.block || '',
      };
    }, [tid, wid]);

    try {
      await page.goto('about:blank');
      await page.goto(`${srv.baseUrl}/ui/index.html?fresh&theme=mordant&light=day&nohint#reader/${wid}`, { waitUntil: 'load' });
      await page.waitForSelector('.reading-host.scan .ocr-foot .ocr-start');
      await page.waitForSelector('.reading-host.scan .orig-on:not([disabled])');
      // Turn the scanned PDF viewer to page 12 of 24 before activating Read the text by keyboard
      for (let i = 0; i < 11; i++) await page.locator('.orig-on').click();
      await page.waitForFunction(() => /12 of 24/.test(document.querySelector('.orig-n')?.textContent || ''));

      await page.locator('.ocr-foot .ocr-start').focus();
      await page.keyboard.press('Enter');
      await page.waitForSelector('.ocr-foot .ocr-stop', { timeout: patient(5000) });
      equal(postedBody?.page, 12, `Expected Read the text to start on page 12, got ${JSON.stringify(postedBody)}`);
      ok(await page.evaluate(() => document.activeElement?.matches('.ocr-foot .ocr-stop')), 'Focus must move to Stop after pressing Read the text by keyboard');

      // 1. Page 12 text arrives first: text and original must both stay on page 12
      phase = 'p12';
      await page.waitForSelector(`.book .blk[data-block="${tid}:p12-b1"]`, { timeout: patient(8000) });
      await page.waitForTimeout(150);
      const afterP12 = await inspectPage12();
      ok(afterP12.inView && /12 of 24/.test(afterP12.orig) && afterP12.savedBlock === `${tid}:p12-b1`, `Lost page 12 when first text arrived: ${JSON.stringify(afterP12)}`);

      // 2. Recognition wraps around and page 1's tall text arrives above page 12: must NOT jump to page 1
      phase = 'wrap-p1';
      await page.waitForSelector(`.book .blk[data-block="${tid}:p1-b1"]`, { timeout: patient(8000) });
      await page.waitForTimeout(150);
      const afterWrap = await inspectPage12();
      ok(afterWrap.inView && afterWrap.scrollTop > 200 && /12 of 24/.test(afterWrap.orig) && afterWrap.savedBlock === `${tid}:p12-b1`, `Jumped away from page 12 after wrap: ${JSON.stringify(afterWrap)}`);

      // Stopping by keyboard must return focus to Read the text (not document.body)
      await page.locator('.ocr-foot .ocr-stop').focus();
      await page.keyboard.press('Enter');
      await page.waitForSelector('.ocr-foot .ocr-start', { timeout: patient(5000) });
      ok(await page.evaluate(() => document.activeElement?.matches('.ocr-foot .ocr-start')), 'Focus must return to Read the text after pressing Stop by keyboard');

      // 3. Full run completes (all 24 pages recognised) and stays on page 12, including after reopening the book
      await page.locator('.ocr-foot .ocr-start').click();
      await page.waitForSelector(`.book .blk[data-block="${tid}:p11-b1"]`, { timeout: patient(8000) });
      await page.waitForTimeout(150);
      const afterDone = await inspectPage12();
      ok(afterDone.inView && afterDone.scrollTop > 400 && afterDone.savedBlock === `${tid}:p12-b1`, `Lost page 12 after full run completed: ${JSON.stringify(afterDone)}`);

      await page.evaluate(() => window.AX.go('#library'));
      await page.waitForSelector('.page.library', { timeout: patient(5000) });
      await page.waitForTimeout(450);
      await page.goto('about:blank');
      await page.goto(`${srv.baseUrl}/ui/index.html?theme=mordant&light=day&nohint#reader/${wid}`, { waitUntil: 'load' });
      await page.waitForSelector(`.book .blk[data-block="${tid}:p12-b1"]`, { timeout: patient(8000) });
      await page.waitForTimeout(150);
      const afterReopen = await inspectPage12();
      ok(afterReopen.inView && afterReopen.scrollTop > 400 && afterReopen.savedBlock === `${tid}:p12-b1`, `Reopening book did not stay on page 12: ${JSON.stringify(afterReopen)}`);
    } finally {
      await page.unroute(`**/api/works/${wid}/ocr`);
      await page.unroute(`**/api/works/${wid}/ocr/start`);
      await page.unroute(`**/api/works/${wid}/ocr/stop`);
      await page.unroute(`**/api/texts/${tid}`);
    }
  });

  await runner.check('No page or console errors', async () => {
    equal(errors.length, 0, `page errors: ${errors.join('; ')}`);
    const unexpected = consoleErrors.filter((m) => !/400 \(Bad Request\)/.test(m));
    equal(unexpected.length, 0, `console errors: ${unexpected.join('; ')}`);
  });
} finally {
  if (browser) await browser.close();
  if (srv) await srv.stop();
}
process.exit(runner.finish() ? 1 : 0);
