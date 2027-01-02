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
  await fetch(`${srv.baseUrl}/api/state`, {
    method: 'PUT',
    headers: { ...srv.headers, 'Content-Type': 'application/json' },
    body: JSON.stringify({ key: 'type', value: { turned: false } }),
  });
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

  await runner.check('Text that arrives never takes the place of a newer one from another window', async () => {
    const id = frImp.work.textIds[0], api = `**/api/works/${frWorkId}/ocr`, key = `place.${frWorkId}`; let done = 0;
    const status = () => ({ workId: frWorkId, scanned: true, machineReading: done > 0, ocr: { status: 'running', done, total: 2, completedPages: [1, 2].slice(0, done) }, active: true });
    const picture = (page) => ({ id: `${id}:p${page}`, type: 'pdf-page', kind: 'pdf-page', page, pageLabel: String(page), text: '' });
    const para = { id: `${id}:p1-b1`, type: 'para', kind: 'p', page: 1, pageLabel: '1', text: 'The harbour was quiet that night.', machineReading: true };
    const put = (value) => fetch(`${srv.baseUrl}/api/state`, { method: 'PUT', headers: { ...srv.headers, 'Content-Type': 'application/json' }, body: JSON.stringify({ key, value }) });
    const saved = async () => { const all = await (await fetch(`${srv.baseUrl}/api/state`, { headers: srv.headers })).json(); return (all.state || all)[key]?.block; };
    await put({ textId: id, block: `${id}:p1`, at: 0, book: 0.5 });
    await page.route(api, (r) => r.fulfill({ json: status() }));
    await page.route(`**/api/texts/${id}`, (r) => r.fulfill({ json: { id, workId: frWorkId, title: 'Cahier de Port', machineReading: done > 0, footnotes: [], blocks: [done > 0 ? para : picture(1), picture(2)] } }));
    await page.goto('about:blank');   // the same address as the case before: a new start, not a jump on the page
    await page.goto(`${srv.baseUrl}/ui/index.html?theme=mordant&light=day&nohint#reader/${frWorkId}`, { waitUntil: 'load' });   // not ?fresh: such a window never asks what the others have written
    await page.waitForSelector('.reading-host.scan .book');
    await put({ textId: id, block: `${id}:p2`, at: 0, book: 1 });   // read on elsewhere
    await page.waitForFunction(({ k, b }) => AX.store.get(k, null)?.block === b, { k: key, b: `${id}:p2` }, { timeout: patient(8000) });
    done = 1;
    await page.waitForSelector('.reading-host:not(.scan) .blk[data-block$="p1-b1"]', { timeout: patient(8000) });
    await page.waitForTimeout(600);   // a wrong save would have gone out by now
    equal(await saved(), `${id}:p2`, 'the newer place stays');
    await page.unroute(api); await page.unroute(`**/api/texts/${id}`);
  });

  await runner.check('Read the text stays on your page across clicks, wheel nudges, wrap, and reopen (scrolled and facing pages)', async () => {
    const wid = midImp.work.id;
    const tid = midImp.work.textIds[0];
    const longPara = 'Steady winter swells rolled across the outer breakwater while the harbour keeper recorded every lantern bearing along the granite jetty. '.repeat(4).trim();

    const makeOcrHarness = () => {
      let phase = 'idle';
      let postedBody = null;
      const completedFor = () => {
        if (phase === 'idle' || phase === 'running-0') return [];
        if (phase === 'p12') return [12];
        if (phase === 'p12-24') return [12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22, 23, 24];
        if (phase === 'wrap-p1') return [1, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22, 23, 24];
        if (phase === 'wrap-p2') return [1, 2, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22, 23, 24];
        if (phase === 'wrap-p5' || phase === 'paused') return [1, 2, 3, 4, 5, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22, 23, 24];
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
      return {
        get phase() { return phase; },
        set phase(v) { phase = v; },
        get postedBody() { return postedBody; },
        async install(p) {
          await p.route(`**/api/works/${wid}/ocr`, (r) => r.fulfill({ json: statusFor() }));
          await p.route(`**/api/works/${wid}/ocr/start`, async (r) => {
            postedBody = r.request().postDataJSON();
            phase = phase === 'paused' ? 'done' : 'running-0';
            await r.fulfill({ status: 202, json: { workId: wid, ...statusFor().ocr } });
          });
          await p.route(`**/api/works/${wid}/ocr/stop`, async (r) => {
            phase = 'paused';
            await r.fulfill({ status: 200, json: { workId: wid, ...statusFor().ocr } });
          });
          await p.route(`**/api/texts/${tid}`, (r) => r.fulfill({ json: chapterFor() }));
        },
        async remove(p) {
          await p.unroute(`**/api/works/${wid}/ocr`);
          await p.unroute(`**/api/works/${wid}/ocr/start`);
          await p.unroute(`**/api/works/${wid}/ocr/stop`);
          await p.unroute(`**/api/texts/${tid}`);
        },
      };
    };

    const inspectPage = (p, pageNum) => p.evaluate(async ([id, w, pg]) => {
      const { store } = await import('/ui/js/store.js');
      const flow = window.AX.state.page.flow;
      const turned = Boolean(flow.type.turned);
      const box = turned ? flow.active.col.getBoundingClientRect() : flow.scroller.getBoundingClientRect();
      const blocks = [...document.querySelectorAll(`.book .blk[data-block^="${id}:p${pg}-b"]`)];
      const inView = blocks.some((el) => {
        const er = el.getBoundingClientRect();
        return turned
          ? (er.right > box.left + 2 && er.left < box.right - 2 && er.bottom > box.top && er.top < box.bottom)
          : (er.bottom > box.top + 4 && er.top < box.bottom - 4);
      });
      return {
        turned,
        scrollTop: Math.round(flow.scroller.scrollTop),
        sheet: flow.sheetIndex,
        inView,
        orig: document.querySelector('.orig-n')?.textContent?.trim() || '',
        savedBlock: store.get('place.' + w, null)?.block || '',
      };
    }, [tid, wid, pageNum]);

    // ---- Part 1: Scrolled mode — click & wheel before and after wrap, then move to page 14, pause/resume, reopen ----
    const h1 = makeOcrHarness();
    await h1.install(page);
    try {
      await page.goto('about:blank');
      await page.goto(`${srv.baseUrl}/ui/index.html?fresh&theme=mordant&light=day&nohint#reader/${wid}`, { waitUntil: 'load' });
      await page.waitForSelector('.reading-host.scan .ocr-foot .ocr-start');
      await page.waitForSelector('.reading-host.scan .orig-on:not([disabled])');
      for (let i = 0; i < 11; i++) await page.locator('.orig-on').click();
      await page.waitForFunction(() => /12 of 24/.test(document.querySelector('.orig-n')?.textContent || ''));

      await page.locator('.ocr-foot .ocr-start').focus();
      await page.keyboard.press('Enter');
      await page.waitForSelector('.ocr-foot .ocr-stop', { timeout: patient(5000) });
      equal(h1.postedBody?.page, 12, `Expected Read the text to start on page 12, got ${JSON.stringify(h1.postedBody)}`);
      ok(await page.evaluate(() => document.activeElement?.matches('.ocr-foot .ocr-stop')), 'Focus must move to Stop after pressing Read the text by keyboard');

      // Page 12 arrives first
      h1.phase = 'p12';
      await page.waitForSelector(`.book .blk[data-block="${tid}:p12-b1"]`, { timeout: patient(8000) });
      await page.waitForTimeout(150);
      const s1 = await inspectPage(page, 12);
      ok(s1.inView && /12 of 24/.test(s1.orig) && s1.savedBlock.startsWith(`${tid}:p12-`), `Scrolled p12 arrival: ${JSON.stringify(s1)}`);

      // Touch BEFORE wrap: click in text and nudge wheel slightly; pages 13..24 arrive
      await page.locator(`.book .blk[data-block="${tid}:p12-b2"]`).click();
      await page.locator(`.book .blk[data-block="${tid}:p12-b2"]`).hover();
      await page.mouse.wheel(0, 30);
      await page.waitForTimeout(150);
      h1.phase = 'p12-24';
      await page.waitForSelector(`.book .blk[data-block="${tid}:p24-b1"]`, { timeout: patient(8000) });
      await page.waitForTimeout(150);
      const s2 = await inspectPage(page, 12);
      ok(s2.inView && /12 of 24/.test(s2.orig) && s2.savedBlock.startsWith(`${tid}:p12-`), `Scrolled touch before wrap: ${JSON.stringify(s2)}`);

      // Wrap arrives: page 1 expands above page 12
      h1.phase = 'wrap-p1';
      await page.waitForSelector(`.book .blk[data-block="${tid}:p1-b1"]`, { timeout: patient(8000) });
      await page.waitForTimeout(150);
      const s3 = await inspectPage(page, 12);
      ok(s3.inView && /12 of 24/.test(s3.orig) && s3.savedBlock.startsWith(`${tid}:p12-`), `Scrolled after wrap page 1: ${JSON.stringify(s3)}`);

      // Touch AFTER wrap (the exact repro): click once in text & nudge wheel, then pages 2..5 arrive above
      await page.locator(`.book .blk[data-block="${tid}:p12-b1"]`).click();
      await page.mouse.wheel(0, -40);
      await page.waitForTimeout(150);
      h1.phase = 'wrap-p2';
      await page.waitForSelector(`.book .blk[data-block="${tid}:p2-b1"]`, { timeout: patient(8000) });
      await page.waitForTimeout(150);
      h1.phase = 'wrap-p5';
      await page.waitForSelector(`.book .blk[data-block="${tid}:p5-b1"]`, { timeout: patient(8000) });
      await page.waitForTimeout(150);
      const s4 = await inspectPage(page, 12);
      ok(s4.inView && s4.scrollTop > 400 && /12 of 24/.test(s4.orig) && s4.savedBlock.startsWith(`${tid}:p12-`), `Scrolled touch after wrap jumped away from page 12: ${JSON.stringify(s4)}`);

      // Stopping by keyboard returns focus to Read the text; then move deliberately to page 14 and resume to completion
      await page.locator('.ocr-foot .ocr-stop').focus();
      await page.keyboard.press('Enter');
      await page.waitForSelector('.ocr-foot .ocr-start', { timeout: patient(5000) });
      ok(await page.evaluate(() => document.activeElement?.matches('.ocr-foot .ocr-start')), 'Focus must return to Read the text after pressing Stop by keyboard');

      await page.evaluate((id) => {
        const scroller = window.AX.state.page.flow.scroller;
        const p14 = document.querySelector(`.book .blk[data-block="${id}:p14-b1"]`);
        scroller.scrollTop = scroller.scrollTop + p14.getBoundingClientRect().top - scroller.getBoundingClientRect().top - 16;
      }, tid);
      await page.locator(`.book .blk[data-block="${tid}:p14-b1"]`).click();
      await page.waitForTimeout(150);

      await page.locator('.ocr-foot .ocr-start').click();
      await page.waitForSelector(`.book .blk[data-block="${tid}:p11-b1"]`, { timeout: patient(8000) });
      await page.waitForTimeout(150);
      const s5 = await inspectPage(page, 14);
      ok(s5.inView && /14 of 24/.test(s5.orig) && s5.savedBlock.startsWith(`${tid}:p14-`), `Scrolled deliberate move to page 14 lost after completion: ${JSON.stringify(s5)}`);

      // Reopen the book: must return to page 14 (the place the user moved to)
      await page.evaluate(() => window.AX.go('#library'));
      await page.waitForSelector('.page.library', { timeout: patient(5000) });
      await page.waitForTimeout(450);
      await page.goto('about:blank');
      await page.goto(`${srv.baseUrl}/ui/index.html?theme=mordant&light=day&nohint#reader/${wid}`, { waitUntil: 'load' });
      await page.waitForSelector(`.book .blk[data-block="${tid}:p14-b1"]`, { timeout: patient(8000) });
      await page.waitForTimeout(150);
      const s6 = await inspectPage(page, 14);
      ok(s6.inView && s6.scrollTop > 400 && s6.savedBlock.startsWith(`${tid}:p14-`), `Scrolled reopen did not return to page 14: ${JSON.stringify(s6)}`);
    } finally {
      await h1.remove(page);
    }

    // ---- Part 2: Facing pages (turned: true) — touch before & after wrap, pages arriving above must not throw reader off ----
    const ctx2 = await browser.newContext({ viewport: { width: 1280, height: 800 }, reducedMotion: 'reduce' });
    await authenticateContext(ctx2, srv);
    const p2 = await ctx2.newPage();
    p2.on('pageerror', (e) => errors.push('facing-ocr: ' + String(e)));
    const h2 = makeOcrHarness();
    await h2.install(p2);
    try {
      // Enable facing pages (turned: true) and reset reading place before opening the scan
      await p2.goto(`${srv.baseUrl}/ui/index.html?fresh&theme=mordant&light=day&nohint#library`, { waitUntil: 'load' });
      await p2.waitForSelector('.page.library');
      await p2.evaluate(async (w) => {
        const { store } = await import('/ui/js/store.js');
        store.set('type', { ...store.get('type', {}), turned: true });
        store.set('place.' + w, null);
        store.set('leaf.' + w, 1);
      }, wid);
      await p2.waitForTimeout(300);

      await p2.goto('about:blank');
      await p2.goto(`${srv.baseUrl}/ui/index.html?theme=mordant&light=day&nohint#reader/${wid}`, { waitUntil: 'load' });
      await p2.waitForSelector('.reading-host.scan .ocr-foot .ocr-start');
      await p2.waitForSelector('.reading-host.scan .orig-on:not([disabled])');
      for (let i = 0; i < 11; i++) await p2.locator('.orig-on').click();
      await p2.waitForFunction(() => /12 of 24/.test(document.querySelector('.orig-n')?.textContent || ''));

      await p2.locator('.ocr-foot .ocr-start').click();
      await p2.waitForSelector('.ocr-foot .ocr-stop', { timeout: patient(5000) });

      // Page 12 arrives: Reader enters facing pages on page 12
      h2.phase = 'p12';
      await p2.waitForSelector(`.book.turned .blk[data-block="${tid}:p12-b1"]`, { timeout: patient(8000) });
      await p2.waitForTimeout(150);
      const f1 = await inspectPage(p2, 12);
      ok(f1.turned && f1.inView && /12 of 24/.test(f1.orig) && f1.savedBlock.startsWith(`${tid}:p12-`), `Facing pages p12 arrival: ${JSON.stringify(f1)}`);

      // Touch BEFORE wrap: click in page 12 text, then pages 13..24 arrive
      await p2.locator(`.book .blk[data-block="${tid}:p12-b1"]`).click();
      h2.phase = 'p12-24';
      await p2.waitForSelector(`.book .blk[data-block="${tid}:p24-b1"]`, { timeout: patient(8000) });
      await p2.waitForTimeout(150);
      const f2 = await inspectPage(p2, 12);
      ok(f2.turned && f2.inView && /12 of 24/.test(f2.orig) && f2.savedBlock.startsWith(`${tid}:p12-`), `Facing pages touch before wrap: ${JSON.stringify(f2)}`);

      // Wrap page 1 arrives, then touch AFTER wrap (click in page 12 text) and pages 2..5 + 6..11 arrive above
      h2.phase = 'wrap-p1';
      await p2.waitForSelector(`.book .blk[data-block="${tid}:p1-b1"]`, { timeout: patient(8000) });
      await p2.waitForTimeout(150);
      await p2.locator(`.book .blk[data-block="${tid}:p12-b1"]`).click();
      await p2.waitForTimeout(100);
      h2.phase = 'wrap-p5';
      await p2.waitForSelector(`.book .blk[data-block="${tid}:p5-b1"]`, { timeout: patient(8000) });
      await p2.waitForTimeout(150);
      const f3 = await inspectPage(p2, 12);
      ok(f3.turned && f3.inView && f3.sheet > 0 && /12 of 24/.test(f3.orig) && f3.savedBlock.startsWith(`${tid}:p12-`), `Facing pages touch after wrap jumped away from page 12: ${JSON.stringify(f3)}`);

      h2.phase = 'done';
      await p2.waitForSelector(`.book .blk[data-block="${tid}:p11-b1"]`, { timeout: patient(8000) });
      await p2.waitForTimeout(150);
      const f4 = await inspectPage(p2, 12);
      ok(f4.turned && f4.inView && f4.sheet > 1 && /12 of 24/.test(f4.orig) && f4.savedBlock.startsWith(`${tid}:p12-`), `Facing pages lost page 12 on completion: ${JSON.stringify(f4)}`);

      // Reopen in facing pages: stays on page 12
      await p2.evaluate(() => window.AX.go('#library'));
      await p2.waitForSelector('.page.library', { timeout: patient(5000) });
      await p2.waitForTimeout(450);
      await p2.goto('about:blank');
      await p2.goto(`${srv.baseUrl}/ui/index.html?theme=mordant&light=day&nohint#reader/${wid}`, { waitUntil: 'load' });
      await p2.waitForSelector(`.book.turned .blk[data-block="${tid}:p12-b1"]`, { timeout: patient(8000) });
      await p2.waitForTimeout(150);
      const f5 = await inspectPage(p2, 12);
      ok(f5.turned && f5.inView && f5.savedBlock.startsWith(`${tid}:p12-`), `Facing pages reopen lost page 12: ${JSON.stringify(f5)}`);
    } finally {
      await h2.remove(p2);
      await ctx2.close();
    }
  });

  await runner.check('Facing pages entered mid-run (original closed or open) stays on your opening while earlier pages arrive, and turning original before text arrives keeps the new page', async () => {
    const wid = midImp.work.id;
    const tid = midImp.work.textIds[0];
    const order = [...Array.from({ length: 13 }, (_, i) => 12 + i), ...Array.from({ length: 11 }, (_, i) => 1 + i)];
    const paraText = 'Steady winter swells rolled across the outer breakwater while the harbour keeper recorded every lantern bearing along the granite jetty. '.repeat(3).trim();

    const runMidFacing = async (label, viewport, closeOriginal) => {
      const ctx = await browser.newContext({ viewport, reducedMotion: 'reduce' });
      await authenticateContext(ctx, srv);
      const p = await ctx.newPage();
      p.on('pageerror', (e) => errors.push(`${label}: ${e}`));
      let doneCount = 0;
      let running = false;
      const statusFor = () => {
        const completed = order.slice(0, doneCount);
        if (!running && doneCount === 0) return { workId: wid, scanned: true, hasTextLayer: false, machineReading: false, ocr: null, active: false };
        const isDone = doneCount >= 24;
        return { workId: wid, scanned: true, hasTextLayer: false, machineReading: doneCount > 0, ocr: { status: isDone ? 'done' : 'running', engine: 'windows-ocr', language: 'en-US', done: doneCount, total: 24, completedPages: completed }, active: !isDone };
      };
      const chapterFor = () => {
        const completed = new Set(order.slice(0, doneCount));
        const blocks = [];
        let n = 1;
        for (let pg = 1; pg <= 24; pg++) {
          if (completed.has(pg)) {
            for (let k = 1; k <= 3; k++) {
              blocks.push({ id: `${tid}:p${pg}-b${k}`, type: 'para', kind: 'p', n: n++, page: pg, pageLabel: String(pg), text: `Page ${pg} entry ${k}. ${paraText}`, machineReading: true });
            }
          } else {
            blocks.push({ id: `${tid}:p${pg}`, type: 'pdf-page', kind: 'pdf-page', n: n++, page: pg, pageLabel: String(pg), text: '' });
          }
        }
        return { id: tid, workId: wid, title: 'Mid Page Scan', machineReading: completed.size > 0, blocks, footnotes: [], words: 2400, chars: 14000 };
      };
      await p.route(`**/api/works/${wid}/ocr`, (r) => r.fulfill({ json: statusFor() }));
      await p.route(`**/api/works/${wid}/ocr/start`, async (r) => {
        running = true;
        await r.fulfill({ status: 202, json: { workId: wid, ...statusFor().ocr } });
      });
      await p.route(`**/api/texts/${tid}`, (r) => r.fulfill({ json: chapterFor() }));
      try {
        // Reset reader type to scrolling and clear saved place/leaf before opening the scan
        await fetch(`${srv.baseUrl}/api/state`, {
          method: 'PUT',
          headers: { ...srv.headers, 'Content-Type': 'application/json' },
          body: JSON.stringify({ entries: [{ key: 'type', value: { turned: false } }, { key: `place.${wid}`, value: null }, { key: `leaf.${wid}`, value: 1 }] }),
        });

        await p.goto(`${srv.baseUrl}/ui/index.html?theme=mordant&light=day&nohint#reader/${wid}`, { waitUntil: 'load' });
        await p.waitForSelector('.reading-host.scan .ocr-foot .ocr-start');
        await p.waitForSelector('.reading-host.scan .orig-on:not([disabled])');
        for (let i = 0; i < 11; i++) await p.locator('.orig-on').click();
        await p.waitForFunction(() => /12 of 24/.test(document.querySelector('.orig-n')?.textContent || ''));

        await p.locator('.ocr-foot .ocr-start').click();
        await p.waitForSelector('.ocr-foot .ocr-stop', { timeout: patient(5000) });

        // First two pages (12 and 13) arrive while still in scrolled mode
        doneCount = 2;
        await p.waitForSelector(`.book .blk[data-block="${tid}:p13-b1"]`, { timeout: patient(8000) });
        await p.waitForTimeout(200);

        if (closeOriginal) {
          await p.locator('.orig-close').click();
          await p.waitForTimeout(150);
        }
        const pagesBtn = p.locator('.read-foot .foot-pages').first();
        if (await pagesBtn.isVisible()) {
          await pagesBtn.click();
        } else {
          await p.locator('.read-foot button', { hasText: 'Type' }).click();
          await p.locator('.type-line button', { hasText: /^Pages$/ }).click();
          await p.keyboard.press('Escape');
        }
        await p.waitForSelector('.book.turned', { timeout: patient(5000) });

        const checkOpening = async (step) => p.evaluate(async ([w, id, st]) => {
          const { store } = await import('/ui/js/store.js');
          const { rangeOf, headOf } = await import('/ui/reader/offsets.js');
          const f = window.AX.state.page.flow;
          const P = f.active;
          const cr = P.col.getBoundingClientRect();
          const el = P.blocks.get(`${id}:p12-b1`)?.el || null;
          const elRects = el ? [...el.getClientRects()].map((r) => ({ l: Math.round(r.left - cr.left), r: Math.round(r.right - cr.left), t: Math.round(r.top - cr.top), b: Math.round(r.bottom - cr.top), w: Math.round(r.width), h: Math.round(r.height) })) : [];
          const rg = el?._text ? rangeOf(el, 0, 1) : null;
          const ch0 = rg ? headOf(rg) : null;
          const ch0Rel = ch0 ? { l: Math.round(ch0.left - cr.left), r: Math.round(ch0.right - cr.left), t: Math.round(ch0.top - cr.top), b: Math.round(ch0.bottom - cr.top) } : null;
          const p12 = el?.getClientRects?.()[0] || null;
          const inView = Boolean(p12 && p12.width > 0 && p12.right > cr.left + 1 && p12.left < cr.right - 1 && p12.bottom > cr.top + 1 && p12.top < cr.bottom - 1);
          const vis = [];
          for (const x of P.blocks.values()) {
            const rects = [...x.el.getClientRects()];
            if (rects.some((r) => r.width > 0 && r.height > 0 && r.right > cr.left + 1 && r.left < cr.right - 1 && r.bottom > cr.top + 1 && r.top < cr.bottom - 1)) {
              vis.push(`${x.b.kind === 'pdf-page' ? 'c' : 'p'}${x.b.page}`);
            }
          }
          const pl = f.place();
          const saved = store.get('place.' + w, null);
          return {
            step: st,
            sheet: f.sheetIndex,
            sheets: P.sheets,
            scrollLeft: Math.round(P.col.scrollLeft),
            colW: Math.round(cr.width),
            colH: Math.round(cr.height),
            inView,
            elRects,
            ch0Rel,
            vis: [...new Set(vis)],
            placeBlock: pl?.block || '',
            savedBlock: saved?.block || '',
          };
        }, [wid, tid, step]);

        const initSnap = await checkOpening('after-Pages');
        ok(initSnap.inView && initSnap.placeBlock.startsWith(`${tid}:p12-`), `${label} after-Pages lost page 12: ${JSON.stringify(initSnap)}`);

        // Touch nothing while pages 14..24 and wrapped pages 1..11 arrive before page 12,
        // including after settleAway (bar hide), live follow(), and a viewport resize.
        for (const nextDone of [13, 14, 15, 16, 18, 20, 22, 24]) {
          doneCount = nextDone;
          const lastPg = order[nextDone - 1];
          await p.waitForSelector(`.book .blk[data-block="${tid}:p${lastPg}-b1"]`, { timeout: patient(8000) });
          await p.evaluate(() => window.AX.state.place?.follow?.());
          if (nextDone === 14) {
            await p.setViewportSize({ width: viewport.width - 8, height: viewport.height });
            await p.waitForTimeout(150);
          }
          await p.waitForTimeout(120);
          const snap = await checkOpening(`done=${nextDone}(p${lastPg})`);
          ok(snap.inView && snap.savedBlock.startsWith(`${tid}:p12-`), `${label} jumped off page 12 at ${snap.step}: ${JSON.stringify(snap)}`);
          ok(!snap.placeBlock || snap.placeBlock.startsWith(`${tid}:p12-`), `${label} held stale block at ${snap.step}: ${JSON.stringify(snap)}`);
        }

        // Only the user's own turn moves off page 12
        const beforeTurn = await checkOpening('before-turn');
        await p.locator('.page-run').focus().catch(() => {});
        await p.keyboard.press('ArrowRight');
        await p.waitForFunction((prev) => window.AX.state.page.flow.sheetIndex === prev + 1, beforeTurn.sheet, { timeout: patient(5000) });
      } finally {
        await p.unroute(`**/api/works/${wid}/ocr`).catch(() => {});
        await p.unroute(`**/api/works/${wid}/ocr/start`).catch(() => {});
        await p.unroute(`**/api/texts/${tid}`).catch(() => {});
        await ctx.close();
      }
    };

    await runMidFacing('1920x1080-closed-orig', { width: 1920, height: 1080 }, true);
    await runMidFacing('1280x800-open-orig', { width: 1280, height: 800 }, false);

    // Turning the original view BEFORE the first page's text arrives keeps the new page (not the page Start was pressed on)
    const ctx3 = await browser.newContext({ viewport: { width: 1280, height: 800 }, reducedMotion: 'reduce' });
    await authenticateContext(ctx3, srv);
    const p3 = await ctx3.newPage();
    p3.on('pageerror', (e) => errors.push('turn-before-first: ' + String(e)));
    let phase3 = 'idle';
    const status3 = () => {
      if (phase3 === 'idle') return { workId: wid, scanned: true, hasTextLayer: false, machineReading: false, ocr: null, active: false };
      if (phase3 === 'running-0') return { workId: wid, scanned: true, hasTextLayer: false, machineReading: false, ocr: { status: 'running', engine: 'windows-ocr', language: 'en-US', done: 0, total: 24, completedPages: [] }, active: true };
      return { workId: wid, scanned: true, hasTextLayer: false, machineReading: true, ocr: { status: 'running', engine: 'windows-ocr', language: 'en-US', done: 1, total: 24, completedPages: [12] }, active: true };
    };
    const chapter3 = () => {
      const blocks = [];
      let n = 1;
      for (let pg = 1; pg <= 24; pg++) {
        if (phase3 === 'p12' && pg === 12) {
          blocks.push({ id: `${tid}:p12-b1`, type: 'para', kind: 'p', n: n++, page: 12, pageLabel: '12', text: `Page 12 entry 1. ${paraText}`, machineReading: true });
        } else {
          blocks.push({ id: `${tid}:p${pg}`, type: 'pdf-page', kind: 'pdf-page', n: n++, page: pg, pageLabel: String(pg), text: '' });
        }
      }
      return { id: tid, workId: wid, title: 'Mid Page Scan', machineReading: phase3 === 'p12', blocks, footnotes: [], words: 400, chars: 2400 };
    };
    await p3.route(`**/api/works/${wid}/ocr`, (r) => r.fulfill({ json: status3() }));
    await p3.route(`**/api/works/${wid}/ocr/start`, async (r) => {
      phase3 = 'running-0';
      await r.fulfill({ status: 202, json: { workId: wid, ...status3().ocr } });
    });
    await p3.route(`**/api/texts/${tid}`, (r) => r.fulfill({ json: chapter3() }));
    try {
      await fetch(`${srv.baseUrl}/api/state`, {
        method: 'PUT',
        headers: { ...srv.headers, 'Content-Type': 'application/json' },
        body: JSON.stringify({ entries: [{ key: 'type', value: { turned: false } }, { key: `place.${wid}`, value: null }, { key: `leaf.${wid}`, value: 1 }] }),
      });
      await p3.goto(`${srv.baseUrl}/ui/index.html?theme=mordant&light=day&nohint#reader/${wid}`, { waitUntil: 'load' });
      await p3.waitForSelector('.reading-host.scan .ocr-foot .ocr-start');
      await p3.waitForSelector('.reading-host.scan .orig-on:not([disabled])');
      for (let i = 0; i < 11; i++) await p3.locator('.orig-on').click();
      await p3.waitForFunction(() => /12 of 24/.test(document.querySelector('.orig-n')?.textContent || ''));

      await p3.locator('.ocr-foot .ocr-start').click();
      await p3.waitForSelector('.ocr-foot .ocr-stop', { timeout: patient(5000) });

      // Turn original from page 12 to page 15 BEFORE page 12's text arrives
      for (let i = 0; i < 3; i++) await p3.locator('.orig-on').click();
      await p3.waitForFunction(() => /15 of 24/.test(document.querySelector('.orig-n')?.textContent || ''));

      phase3 = 'p12';
      await p3.waitForSelector(`.book .blk[data-block="${tid}:p12-b1"]`, { timeout: patient(8000) });
      await p3.waitForTimeout(200);
      const origNow = await p3.locator('.orig-n').textContent();
      ok(/15 of 24/.test(origNow || ''), `Original jumped back from page 15 when page 12 text arrived: ${JSON.stringify(origNow)}`);
    } finally {
      await p3.unroute(`**/api/works/${wid}/ocr`).catch(() => {});
      await p3.unroute(`**/api/works/${wid}/ocr/start`).catch(() => {});
      await p3.unroute(`**/api/texts/${tid}`).catch(() => {});
      await ctx3.close();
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
