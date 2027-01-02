#!/usr/bin/env node
// A book that came as a PDF: its printed pages are numbered beside the words and can stand there themselves;
// one that was only scanned is read as its pages (JBIG2 and JPX through the WebAssembly decoders of pdf.js).
import fs from 'node:fs';
import path from 'node:path';
import { importPdfBuffer } from '../server/import/pdf.mjs';
import { notifyArchiveChanged } from '../server/archive.mjs';
import { startRealServer, launchBrowser, createRunner, authenticateContext, patient } from './ui-harness.mjs';
import { equal, ok, kept, select } from './helpers/reader.mjs';
import { typed as onTypewriter, lines, rows, rule } from './helpers/typed-pdf.mjs';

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
  // Typed pages with a scanned one and an empty one among them.
  const typed = (words) => [...Array.from({ length: 12 }, (_, i) => ({ text: `${words}, line ${i + 1} of the harbour master's own report.` })), { text: 'So it was.' }];
  const mixedImp = await importPdfBuffer(srv.archiveDir, buildMinimalPdf([typed('Before the plate'), { jbig2: jbig2Stream }, [], typed('After the plate')], { title: 'Report with a Plate' }), 'plate.pdf');
  const coveredImp = await importPdfBuffer(srv.archiveDir, buildMinimalPdf([{ jbig2: jbig2Stream }, [{ text: 'The Covered Report', size: 24 }, ...typed('After the cover')]], { title: 'The Covered Report' }), 'cover.pdf');
  const said = ['The boatman knew the river and the keeper knew the', 'bridge, and in the evening they sat on the wall.'];
  const tableImp = await importPdfBuffer(srv.archiveDir, onTypewriter([lines(said), [rule(49), ...rows([['Name', 'Boats', 'Remarks']], [60, 170, 230], 60), rule(65), ...rows([['Aber', '12', ['Open', 'Has a bridge']], ['Brill', '31', 'None'], ['Corran', '4', 'Deep water']], [60, 170, 230], 78), rule(135), ...lines(said, 170)]], { title: 'Harbours' }), 'harbours.pdf');
  const drawnImp = await importPdfBuffer(srv.archiveDir, onTypewriter([[...lines(said), { draw: '120 160 m 120 260 l S 120 260 m 160 170 220 250 300 170 c S' }, ['fleet', 190, 200], ['Figure 1: Boats by day.', 130, 285], ...lines(said, 320)]], { title: 'Drawn' }), 'drawn.pdf');
  await notifyArchiveChanged(srv.archiveDir, ['books']);

  browser = await launchBrowser();
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
  await authenticateContext(page.context(), srv); page.setDefaultTimeout(patient(8000));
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

  const drawn = (n) => page.waitForSelector(`.original .orig-page[data-page="${n}"]`);
  const words = '.book[data-text="' + textImp.texts[0] + '"]', scroll = () => page.evaluate(() => { const r = document.querySelector('.page-run'); return [r.scrollWidth <= r.clientWidth, Math.round(r.getBoundingClientRect().right), Math.round(document.querySelector('.original').getBoundingClientRect().left)]; });

  const togglePrintPages = async (want) => {
    await page.keyboard.press('y');
    const btn = page.locator('.type-line [data-k="printPages"]');
    await btn.waitFor();
    if ((await btn.getAttribute('aria-pressed')) !== String(want)) await btn.click();
    await page.keyboard.press('Escape');
    await page.waitForSelector('.type-line', { state: 'hidden' });
  };

  await runner.check('a PDF with its words: printed page labels stay hidden until Print pages is on, toggle without jumping, and O opens the printed page either way', async () => {
    await page.goto(`${srv.baseUrl}/ui/index.html#reader/${textImp.texts[0]}`); await page.waitForSelector(words + ' .blk');
    // By default (Print pages off): .leaf-no takes zero room in scrolled & turned pages, and foot shows whole-book page count.
    const hiddenLeaves = () => page.evaluate(() => [...document.querySelectorAll('.leaf-no')].every((el) => {
      const r = el.getBoundingClientRect();
      return getComputedStyle(el).display === 'none' && r.width === 0 && r.height === 0;
    }));
    ok(await hiddenLeaves(), 'printed page labels hidden by default in scrolled mode');
    ok(/^[\d,]+ of ~?[\d,]+$/.test(await page.textContent('.read-n')), 'foot shows whole-book page number by default');
    await page.evaluate(() => AX.state.page.flow.setType({ turned: true })); await page.waitForSelector('.book.turned');
    ok(await hiddenLeaves(), 'printed page labels hidden by default on turned pages');
    await page.evaluate(() => AX.state.page.flow.setType({ turned: false })); await page.waitForSelector('.book:not(.turned)');

    // Original button and O still open the exact printed page you are on even with Print pages off.
    ok(await page.isHidden('.original'), 'closed at first');
    await page.keyboard.press('o'); await drawn(1);
    const size = await page.locator('.orig-page').evaluate((c) => [c.width, c.height]); ok(size[0] > 300 && size[1] > size[0], 'too small to read: ' + size);
    const [fits, right, left] = await scroll(); ok(fits && right <= left, 'the page covers words: ' + [fits, right, left]);
    await page.click('.orig-close'); ok(await page.isHidden('.original'), 'closed');

    // Turning Print pages on shows p. 1 / p. 2 without jumping the text; turning it off hides them again without jumping.
    const firstWordY = () => page.evaluate(() => Math.round(document.querySelector('.book .blk')?.getBoundingClientRect().top || 0));
    const yBefore = await firstWordY();
    await togglePrintPages(true);
    await page.waitForSelector(words + ' .leaf-no');
    equal(Math.abs((await firstWordY()) - yBefore) <= 1, true, 'toggling Print pages on does not jump scrolled text');
    equal(await page.locator('.leaf-no').allTextContents(), ['p.\u00a01', 'p.\u00a02'], 'pages named');
    ok(await page.evaluate(() => { const p = document.querySelector('.leaf-no[data-leaf="2"]'), b = p.closest('.blk'); return b.textContent.replaceAll('\u00ad', '').includes('Tidal Observations') && b.dataset.block && !b._text.includes('p. 2'); }), 'the number stands where the page begins, and is not one of the words');
    const seen = () => page.evaluate(() => { const p = document.querySelector('.leaf-no[data-leaf="1"]').getBoundingClientRect(), c = document.querySelector('.book .column').getBoundingClientRect(); return p.width > 0 && p.left >= c.left - 1 && p.right <= c.right + 1; });
    await page.evaluate(() => AX.state.page.flow.setType({ turned: true })); await page.waitForSelector('.book.turned .leaf-no'); ok(await seen(), 'cut off on a turned page');
    await togglePrintPages(false);
    ok(await hiddenLeaves(), 'toggling Print pages off hides labels on turned pages');
    await page.evaluate(() => AX.state.page.flow.setType({ turned: false })); await page.waitForSelector('.book:not(.turned)');
    equal(Math.abs((await firstWordY()) - yBefore) <= 1, true, 'scrolled text stays put with Print pages off again');
    await page.keyboard.press('o'); await drawn(1);
    const src = `${srv.baseUrl}/api/works/${encodeURIComponent(textImp.work.id)}/source`;
    equal([(await fetch(src, { headers: srv.headers })).status, (await fetch(src, { headers: { ...srv.headers, Range: 'bytes=0-15' } })).status], [200, 206], 'the file itself');
  });

  await runner.check('beside the printed page you mark and write as before, and it stays while you do', async () => {
    const block = await page.evaluate(() => [...document.querySelectorAll('.book .blk')].find((b) => b._text?.includes('outer reef')).dataset.block);
    await select(page, block, 'outer reef'); await page.waitForSelector('.selbar:not([hidden])'); await page.click('.selbar >> text=Note');
    await page.waitForSelector('.note .nt:focus'); await page.keyboard.type('Beside the printed page.'); 
    const file = path.join(srv.archiveDir, 'notes', textImp.work.id + '.jsonl'), saved = () => fs.existsSync(file) && fs.readFileSync(file, 'utf8').includes('"Beside the printed page."');
    for (const end = Date.now() + patient(8000); !saved() && Date.now() < end;) await page.waitForTimeout(50); ok(saved(), 'the note is in the archive');
    ok(await page.evaluate(() => { const n = document.activeElement.closest('.note'); return n.classList.contains('under') && n.getBoundingClientRect().right <= document.querySelector('.original').getBoundingClientRect().left; }), 'the note stands under its line');
    await page.keyboard.press('Escape'); ok(await page.isVisible('.orig-page'), 'the printed page is still there');
  });

  await runner.check('it turns by itself when you read on, stays where you turned it, and closes to where you were', async () => {
    await page.click('.orig-on'); await drawn(2); ok(await page.isDisabled('.orig-on'), 'nothing after the last'); equal(await page.textContent('.orig-n'), '2 of 2', 'told');
    await page.focus('.orig-stage'); await page.keyboard.press('ArrowLeft'); await drawn(1); const wide = () => page.locator('.orig-page').evaluate((c) => c.clientWidth), was = await wide();
    await page.keyboard.press('+'); await page.waitForFunction((w) => document.querySelector('.orig-page').clientWidth > w, was); await page.click('.orig-fit'); await page.waitForFunction((w) => document.querySelector('.orig-page').clientWidth === w, was); ok(await page.isHidden('.orig-fit'), 'fits again');
    await page.evaluate(() => AX.state.page.flow.go(AX.state.page.id, { block: document.querySelector('.leaf-no[data-leaf="2"]').closest('.blk').dataset.block, top: .02 })); await drawn(2);
    await page.evaluate(() => AX.state.page.flow.setType({ turned: true })); await page.waitForFunction(() => document.querySelector('.reading-host.beside.turning .book.turned')); const [, right, left] = await scroll(); const colBox = await page.locator('.book.turned .column').evaluate((c) => { const r = c.getBoundingClientRect(); return [Math.round(r.left), Math.round(r.right)]; }); ok(colBox[0] >= 0 && colBox[1] <= left && right <= left, 'turned pages stand cleanly beside original: ' + [colBox, right, left]);
    await page.evaluate(() => AX.state.page.flow.setType({ turned: false }));
    await page.click('.orig-close'); ok(await page.isHidden('.original'), 'closed'); ok(await page.evaluate(() => document.activeElement.closest('.read-foot button, .column')), 'the keyboard is back at the page');
    await togglePrintPages(true);
    await page.click('.leaf-no[data-leaf="1"]'); await drawn(1); await page.focus('.orig-stage'); await page.keyboard.press('Escape'); ok(await page.isHidden('.original'), 'Esc closes it');
    await togglePrintPages(false);
  });

  await runner.check('it is open again when you come back to the book, and takes the window when there is no room for both', async () => {
    await page.keyboard.press('o'); await page.waitForSelector('.orig-page'); await kept(page, `"original.${textImp.work.id}":true`);
    await page.reload(); await page.waitForSelector('.orig-page'); await page.setViewportSize({ width: 820, height: 700 }); await page.waitForFunction(() => { const o = document.querySelector('.original').getBoundingClientRect(); return o.left === 0 && o.width === innerWidth; });
    await page.click('.orig-close'); await page.setViewportSize({ width: 1280, height: 800 });
  });

  await runner.check('a scan is read as its pages: they are drawn, turned by key and by number, kept, and it says why there are no words', async () => {
    await page.goto(`${srv.baseUrl}/ui/index.html#reader/${scannedImp.texts[0]}`); await drawn(1);
    ok(/scanned pages with no text layer/i.test(await page.locator('.book .column').innerText()), 'the notice'); equal(await page.locator('.scanned button').allTextContents(), ['1', '2'], 'numbers'); equal(await page.locator('.leaf-no').count(), 0, 'no page is numbered twice');
    // JBIG2 is decoded by pdf.js in WebAssembly: a page that stayed blank would look the same to everything else here.
    const dark = await page.locator('.orig-page').evaluate((c) => { const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data; let n = 0; for (let i = 0; i < d.length; i += 16) if (d[i] < 128 && d[i + 1] < 128 && d[i + 2] < 128) n++; return n; }); ok(dark > 50, 'blank page, dark samples: ' + dark);
    await page.keyboard.press('Control+f'); ok(await page.isHidden('.page-panel'), 'there are no words to find');
    await page.keyboard.press('ArrowRight'); await drawn(2); equal(await page.locator('.scanned button[aria-current]').textContent(), '2', 'marked'); await page.locator('.scanned button').first().click(); await drawn(1); await page.keyboard.press('End'); await drawn(2);
    await kept(page, `"leaf.${scannedImp.work.id}":2`); await page.reload(); await drawn(2);
    await page.evaluate((id) => window.AX.go('#library/' + id), scannedImp.work.id); const bookEl = page.locator('#book-' + scannedImp.work.id); await bookEl.waitFor(); equal(await page.evaluate(async (id) => (await import('/ui/js/router.js')).openLabel(ALEXANDRIA.get(id)), scannedImp.work.id), 'Read again', 'at its last page'); await bookEl.click(); await drawn(1); await page.keyboard.press('ArrowRight'); await drawn(2);
  });

  await runner.check('a table stands as one, a line of a cell stays a line, and the page it begins is named at the words after it', async () => {
    await page.goto(`${srv.baseUrl}/ui/index.html#reader/${tableImp.texts[0]}`); await page.waitForSelector('.book .table');
    equal(await page.locator('.book .table th').allInnerTexts(), ['Name', 'Boats', 'Remarks'], 'its head');
    equal(await page.locator('.book .table tbody tr').first().locator('td').allInnerTexts(), ['Aber', '12', 'Open\nHas a bridge'], 'a row');
    await togglePrintPages(true);
    equal(await page.locator('.leaf-no').allTextContents(), ['p.\u00a01', 'p.\u00a02'], 'pages named');
  });

  await runner.check('a drawing stands over its caption as it was printed, says its words, and opens the page it is from', async () => {
    await page.goto(`${srv.baseUrl}/ui/index.html#reader/${drawnImp.texts[0]}`); const plate = page.locator(`.book[data-text="${drawnImp.texts[0]}"] .leaf-plate button`); await plate.waitFor();
    equal(await plate.getAttribute('aria-label'), 'Picture on page 1: fleet', 'its name'); await plate.scrollIntoViewIfNeeded(); await plate.locator('canvas').waitFor();
    const [ink, form] = await plate.locator('canvas').evaluate((c) => { const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data; let n = 0; for (let i = 3; i < d.length; i += 4) if (d[i] > 128) n++; return [n / (d.length / 4), c.width / c.height]; });
    ok(ink > .001 && ink < .2, 'drawn, on nothing: ' + ink); ok(form > 1.4 && form < 2.4, 'only the picture: ' + form);
    await plate.press('Enter'); await drawn(1); await page.focus('.orig-stage'); await page.keyboard.press('Escape');
  });

  await runner.check('a page that is only a picture stands among the words where it was, drawn when you come near, and opens the original; an empty one does not', async () => {
    await page.goto(`${srv.baseUrl}/ui/index.html#reader/${mixedImp.texts[0]}`); const col = `.book[data-text="${mixedImp.texts[0]}"] .column`; await page.waitForSelector(col + ' .leaf-plate', { state: 'attached' });
    const order = await page.evaluate((c) => [...document.querySelectorAll(c + ' .blk')].map((b) => b.matches('.leaf-plate') ? 'plate ' + b.querySelector('button').dataset.leaf : b._text.replace(/\u00ad/g, '').slice(0, 6)), col);
    equal(order.filter((x, i) => x !== order[i - 1]), ['Before', 'plate 2', 'After '], 'its place');
    await page.locator(col + ' .leaf-plate button').scrollIntoViewIfNeeded(); const c = page.locator(col + ' .leaf-plate canvas'); await c.waitFor();
    ok(await c.evaluate((c) => { const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data; for (let i = 0; i < d.length; i += 16) if (d[i] < 60) return true; return false; }), 'the picture is on it');
    await page.focus(col + ' .leaf-plate button'); await page.keyboard.press('Enter'); await drawn(2);
    await page.focus('.orig-stage'); await page.keyboard.press('Escape'); ok(await page.evaluate(() => document.activeElement.matches('.leaf-plate button')), 'Esc brings the keyboard back to it');
    await page.goto(`${srv.baseUrl}/ui/index.html#reader/${coveredImp.texts[0]}`); const covered = `.book[data-text="${coveredImp.texts[0]}"]`; await page.waitForSelector(covered + ' .leaf-plate', { state: 'attached' });
    equal(await page.evaluate((c) => document.querySelector(c).innerText.split('The Covered Report').length - 1, covered), 1, 'the title is not said again under the cover');
  });

  await runner.check('already-archived PDF with duplicate block-0 heading shows heading once in Reader and Discoveries without rewriting files or losing marks', async () => {
    // Write a pre-existing legacy archived PDF chapter directly on disk whose blocks[0] repeats chapter.title
    const legacyWorkId = 'w-legacy-pdf';
    const legacyTextId = 't-legacy-pdf-1';
    const legacyDir = path.join(srv.archiveDir, 'books', legacyWorkId, 'text');
    fs.mkdirSync(legacyDir, { recursive: true });
    const legacyMeta = {
      id: legacyWorkId,
      title: 'Legacy Field Notes',
      short: 'Legacy Field Notes',
      author: 'A. Archivist',
      sourceFormat: 'pdf',
      texts: [legacyTextId],
      toc: [{ label: '3 Conclusions on Oblivion', textId: legacyTextId }],
    };
    const legacyChapter = {
      id: legacyTextId,
      workId: legacyWorkId,
      n: 1,
      title: '3 Conclusions on Oblivion',
      short: '3 Conclusions on Oblivion',
      matter: 'body',
      blocks: [
        { id: `${legacyTextId}:1`, n: 1, type: 'heading', kind: 'h', level: 2, page: 1, pageLabel: '1', text: '3 Conclusions on Oblivion' },
        { id: `${legacyTextId}:2`, n: 2, type: 'para', kind: 'p', page: 1, pageLabel: '1', text: 'Memory preserves what the tide would otherwise wash away across centuries.' },
      ],
      footnotes: [],
    };
    const chFile = path.join(legacyDir, '001.json');
    const rawChapterBefore = JSON.stringify(legacyChapter, null, 2);
    fs.writeFileSync(path.join(srv.archiveDir, 'books', legacyWorkId, 'meta.json'), JSON.stringify(legacyMeta, null, 2));
    fs.writeFileSync(chFile, rawChapterBefore);
    // Add a saved mark on block 2 (the prose paragraph) to prove marks stay anchored on their original block id.
    fs.mkdirSync(path.join(srv.archiveDir, 'notes'), { recursive: true });
    fs.writeFileSync(
      path.join(srv.archiveDir, 'notes', `${legacyWorkId}.jsonl`),
      JSON.stringify({
        id: 'a-legacy-1',
        kind: 'highlight',
        workId: legacyWorkId,
        textId: legacyTextId,
        target: `${legacyTextId}:2`,
        targetType: 'block',
        start: 0,
        end: 16,
        quote: 'Memory preserves',
        date: '2026-01-01',
      }) + '\n'
    );
    await notifyArchiveChanged(srv.archiveDir, ['books', 'notes']);

    // 1. In Reader: heading appears once (.text-head only), block 2 keeps its mark, archive file untouched.
    await page.goto(`${srv.baseUrl}/ui/index.html#reader/${legacyTextId}`);
    await page.reload();
    await page.waitForSelector(`.book[data-text="${legacyTextId}"] .blk[data-block="${legacyTextId}:2"] mark.hl`);
    const headingHits = await page.evaluate((tid) => {
      const col = document.querySelector(`.book[data-text="${tid}"] .column`);
      const text = (col?.innerText || '').replace(/\s+/g, ' ');
      return (text.match(/3 Conclusions on Oblivion/g) || []).length;
    }, legacyTextId);
    equal(headingHits, 1, `Expected chapter heading once in Reader, saw ${headingHits}`);
    equal(fs.readFileSync(chFile, 'utf8'), rawChapterBefore, 'Archive file must not be rewritten');

    // 2. In Discoveries (join.js leaf): duplicate leading heading block is not shown a 3rd time.
    const leafHits = await page.evaluate(async (tid) => {
      const { leaf } = await import('/ui/js/mind/join.js');
      const el = leaf({ ref: `${tid}:2`, quote: 'Memory preserves', start: 0, end: 16 }, 'l');
      const bodyHeads = [...el.querySelectorAll('.lf-text .lf-title, .lf-text .is-head')].map((n) => n.textContent.trim());
      return bodyHeads;
    }, legacyTextId);
    equal(leafHits, ['3 Conclusions on Oblivion'], `Expected single chapter title in Discoveries leaf body, saw ${JSON.stringify(leafHits)}`);

    // 3. If block 0 itself has a mark, keep block 0 visible so the user's mark is never hidden.
    fs.appendFileSync(
      path.join(srv.archiveDir, 'notes', `${legacyWorkId}.jsonl`),
      JSON.stringify({
        id: 'a-legacy-head',
        kind: 'highlight',
        workId: legacyWorkId,
        textId: legacyTextId,
        target: `${legacyTextId}:1`,
        targetType: 'block',
        start: 2,
        end: 13,
        quote: 'Conclusions',
        date: '2026-01-02',
      }) + '\n'
    );
    await notifyArchiveChanged(srv.archiveDir, ['notes']);
    await page.reload();
    await page.waitForSelector(`.book[data-text="${legacyTextId}"] .blk[data-block="${legacyTextId}:1"] mark.hl`);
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
