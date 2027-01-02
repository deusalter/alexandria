#!/usr/bin/env node
// Left navigation bar in the Reader: selection bar in sight, Search/Notes/Type panels clear of an open bar while
// scrolling, Habitus cells lit via shared headSpace(), and PDF Original keeping the bar folded until asked for.
import assert from 'node:assert/strict';
import { importPdfBuffer } from '../server/import/pdf.mjs';
import { notifyArchiveChanged } from '../server/archive.mjs';
import {
  authenticateContext,
  createRunner,
  createSampleEpub,
  importEpubApi,
  launchBrowser,
  startRealServer,
} from './ui-harness.mjs';
import { typed as onTypewriter, lines } from './helpers/typed-pdf.mjs';

const runner = createRunner();
const pageErrors = [];
let srv = null;
let browser = null;

async function selectWordInReader(page) {
  const pos = await page.evaluate(() => {
    const p = [...document.querySelectorAll('.book .column p.blk, .book .column .blk')].find((el) => {
      const r = el.getBoundingClientRect();
      return r.width > 40 && r.height > 10 && r.top >= 40 && r.bottom <= window.innerHeight - 80;
    }) || document.querySelector('.book .column p.blk, .book .column .blk');
    if (!p) return null;
    const walker = document.createTreeWalker(p, NodeFilter.SHOW_TEXT);
    let node;
    while ((node = walker.nextNode())) {
      const m = /[A-Za-z]{5,}/.exec(node.nodeValue || '');
      if (m) {
        const range = document.createRange();
        range.setStart(node, m.index);
        range.setEnd(node, m.index + m[0].length);
        const r = range.getBoundingClientRect();
        if (r.width > 4 && r.height > 4 && r.top >= 20 && r.bottom <= window.innerHeight - 60) {
          return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) };
        }
      }
    }
    return null;
  });
  assert.ok(pos, 'could not locate a visible word in Reader');
  await page.mouse.dblclick(pos.x, pos.y);
  await page.waitForSelector('.reading-host .selbar:not([hidden])', { timeout: 8000 });
}

try {
  srv = await startRealServer();
  const body = Array.from({ length: 18 }, (_, i) =>
    `Paragraph ${i + 1}: Along the stone causeway the tide gauge marked every fathom across the harbour soundings while the surveyors recorded each coastal benchmark.`
  );
  const epub = await importEpubApi(
    srv.baseUrl,
    createSampleEpub({
      title: 'The Northern Soundings',
      author: 'Clara Fenwick',
      year: '1894',
      chapters: [
        { title: 'Chapter I. On Benchmarks', body },
        { title: 'Chapter II. Soundings', body },
      ],
    }),
    'northern-soundings.epub',
  );
  const ch1 = epub.texts[0];

  // Import a real text PDF so Original (O) can open beside the words
  const pdfBuf = onTypewriter([
    lines([
      'Coastal Survey Notes',
      'Page 1 line 1: Soundings across the northern harbour bar showed twelve fathoms over clean shingle.',
      'Page 1 line 2: Every benchmark was chiselled above the highest spring tide on the granite wall.',
      'Page 1 line 3: The lantern on the outer mole stayed lit until dawn cleared the channel.',
    ]),
    lines([
      'Second Sheet of Measurements',
      'Page 2 line 1: Currents turned westward an hour after high water along the eastern headland.',
      'Page 2 line 2: All bearings were verified twice from the inner quay before charting.',
    ]),
  ], { title: 'Coastal Survey Notes' });
  const pdfImported = await importPdfBuffer(srv.archiveDir, pdfBuf, 'coastal-survey.pdf');
  notifyArchiveChanged(srv.archiveDir);
  const pdfTextId = pdfImported.texts[0];

  browser = await launchBrowser();
  const ctx = await browser.newContext({ viewport: { width: 1920, height: 1080 }, reducedMotion: 'reduce' });
  await authenticateContext(ctx, srv);
  const page = await ctx.newPage();
  page.on('pageerror', (e) => pageErrors.push(e.message));

  await runner.check('Selection bar stays inside the viewport and clear of the left bar (scrolling open & facing away, 1920 and 1280)', async () => {
    const cases = [
      { theme: 'proof', light: 'night', width: 1920, height: 1080 },
      { theme: 'mordant', light: 'day', width: 1280, height: 800 },
    ];
    for (const c of cases) {
      await page.setViewportSize({ width: c.width, height: c.height });
      // 1) Facing pages, bar folded away
      await page.goto(`${srv.baseUrl}/ui/index.html?theme=${c.theme}&light=${c.light}&nohint#reader/${ch1}`, { waitUntil: 'load' });
      await page.waitForSelector('.book .blk', { timeout: 15000 });
      await page.evaluate(async () => {
        const s = window.AX.store;
        s.set('type', { ...(s.get('type', {}) || {}), size: 20, turned: true }, { immediate: true });
        await s.settled();
      });
      await page.reload({ waitUntil: 'load' });
      await page.waitForSelector('.book.turned .blk', { timeout: 15000 });
      await page.waitForFunction(() => document.documentElement.dataset.railFolded === 'true');
      await selectWordInReader(page);
      const facingBar = await page.evaluate(() => {
        const b = document.querySelector('.reading-host .selbar').getBoundingClientRect();
        return { left: Math.round(b.left), top: Math.round(b.top), right: Math.round(b.right), bottom: Math.round(b.bottom), vw: innerWidth, vh: innerHeight };
      });
      assert.ok(facingBar.top >= 0 && facingBar.bottom <= facingBar.vh, `facing .selbar offscreen (${c.theme} ${c.width}): ${JSON.stringify(facingBar)}`);
      assert.ok(facingBar.left >= 0 && facingBar.right <= facingBar.vw, `facing .selbar clipped horizontally (${c.theme} ${c.width}): ${JSON.stringify(facingBar)}`);
      await page.keyboard.press('Escape');

      // 2) Scrolled mode with left bar kept open
      await page.evaluate(async () => {
        const s = window.AX.store;
        s.set('type', { ...(s.get('type', {}) || {}), size: 20, turned: false }, { immediate: true });
        await s.settled();
      });
      await page.reload({ waitUntil: 'load' });
      await page.waitForSelector('.book.scrolled .blk', { timeout: 15000 });
      await page.locator('#rail-edge').click();
      await page.waitForFunction(() => !document.documentElement.dataset.railFolded);
      await selectWordInReader(page);
      const scrollBar = await page.evaluate(() => {
        const h = document.getElementById('head').getBoundingClientRect();
        const b = document.querySelector('.reading-host .selbar').getBoundingClientRect();
        return { headR: Math.round(h.right), left: Math.round(b.left), top: Math.round(b.top), right: Math.round(b.right), bottom: Math.round(b.bottom), vh: innerHeight };
      });
      assert.ok(scrollBar.top >= 0 && scrollBar.bottom <= scrollBar.vh, `scrolled .selbar offscreen (${c.theme} ${c.width}): ${JSON.stringify(scrollBar)}`);
      assert.ok(scrollBar.left >= scrollBar.headR, `scrolled .selbar under open bar (${c.theme} ${c.width}): ${JSON.stringify(scrollBar)}`);
      await page.keyboard.press('Escape');
      // Release the kept Reader bar so the next case starts folded cleanly
      await page.locator('#rail-fold').click();
      await page.waitForFunction(() => document.documentElement.dataset.railFolded === 'true');
    }
  });

  await runner.check('Scrolled Reader with left bar kept open keeps Search, Notes, Type and text clear of the bar in Proof and Mordant at 1920 and 1280', async () => {
    const cases = [
      { theme: 'proof', light: 'night', width: 1920, height: 1080 },
      { theme: 'proof', light: 'night', width: 1280, height: 800 },
      { theme: 'mordant', light: 'day', width: 1920, height: 1080 },
      { theme: 'mordant', light: 'day', width: 1280, height: 800 },
    ];
    try {
      for (const c of cases) {
        await page.setViewportSize({ width: c.width, height: c.height });
        await page.goto(`${srv.baseUrl}/ui/index.html?theme=${c.theme}&light=${c.light}&nohint#reader/${ch1}`, { waitUntil: 'load' });
        await page.waitForSelector('.book.scrolled .blk', { timeout: 15000 });
        if (await page.evaluate(() => document.documentElement.dataset.railFolded === 'true')) {
          await page.locator('#rail-edge').click();
        }
        await page.waitForFunction(() => !document.documentElement.dataset.railFolded);

        // Search panel (F) starts at the bar's edge and is directly clickable
        await page.keyboard.press('f');
        await page.waitForSelector('.page-panel:not([hidden]) .pp-find', { timeout: 8000 });
        await page.waitForTimeout(260);
        const searchGeo = await page.evaluate(() => {
          const h = document.getElementById('head').getBoundingClientRect();
          const p = document.querySelector('.page-panel:not([hidden])');
          const pr = p.getBoundingClientRect();
          const inp = p.querySelector('.pp-find').getBoundingClientRect();
          const hit = document.elementFromPoint(Math.round(inp.left + inp.width / 2), Math.round(inp.top + inp.height / 2));
          return { headR: Math.round(h.right), panelL: Math.round(pr.left), inpL: Math.round(inp.left), hitInPanel: Boolean(hit && p.contains(hit)) };
        });
        assert.ok(searchGeo.panelL >= searchGeo.headR - 1, `Search panel behind left bar (${c.theme} ${c.width}): ${JSON.stringify(searchGeo)}`);
        assert.equal(searchGeo.hitInPanel, true, `Search input covered by left bar (${c.theme} ${c.width}): ${JSON.stringify(searchGeo)}`);

        // Notes tab inside .page-panel also stays clear of the bar
        const notesTab = page.locator('.page-panel .pp-tabs button:has-text("Notes")');
        if (await notesTab.count()) {
          await notesTab.click();
          const notesGeo = await page.evaluate(() => {
            const h = document.getElementById('head').getBoundingClientRect();
            const pr = document.querySelector('.page-panel:not([hidden])').getBoundingClientRect();
            return { headR: Math.round(h.right), panelL: Math.round(pr.left) };
          });
          assert.ok(notesGeo.panelL >= notesGeo.headR - 1, `Notes panel behind left bar (${c.theme} ${c.width}): ${JSON.stringify(notesGeo)}`);
        }
        await page.keyboard.press('Escape');
        await page.waitForSelector('.page-panel', { state: 'hidden', timeout: 5000 });

        // Type sheet (Y) and the reading column stay completely clear of the open bar and of each other
        const beforeCol = await page.evaluate(() => {
          const col = document.querySelector('.book .column').getBoundingClientRect();
          return { colL: Math.round(col.left), colR: Math.round(col.right), colTop: Math.round(col.top), colH: Math.round(col.height) };
        });
        await page.keyboard.press('y');
        await page.waitForSelector('.type-sheet:not([hidden])', { timeout: 8000 });
        await page.waitForTimeout(260);
        const typeGeo = await page.evaluate(() => {
          const h = document.getElementById('head').getBoundingClientRect();
          const ts = document.querySelector('.type-sheet:not([hidden])').getBoundingClientRect();
          const col = document.querySelector('.book .column').getBoundingClientRect();
          const layout = document.querySelector('.reading-host')?.dataset.typeLayout || '';
          return { headR: Math.round(h.right), colL: Math.round(col.left), colR: Math.round(col.right), colTop: Math.round(col.top), colH: Math.round(col.height), tsL: Math.round(ts.left), tsR: Math.round(ts.right), vw: innerWidth, layout };
        });
        assert.ok(typeGeo.tsL >= typeGeo.headR - 1, `Type sheet behind left bar (${c.theme} ${c.width}): ${JSON.stringify(typeGeo)}`);
        assert.ok(typeGeo.tsR <= typeGeo.vw + 1, `Type sheet clipped off right edge (${c.theme} ${c.width}): ${JSON.stringify(typeGeo)}`);
        assert.ok(typeGeo.colL >= typeGeo.headR - 1, `Reading column shifted under left bar when Type opened (${c.theme} ${c.width}): ${JSON.stringify(typeGeo)}`);
        assert.ok(typeGeo.colR <= typeGeo.tsL + 1, `Reading column overlapped Type sheet (${c.theme} ${c.width}): ${JSON.stringify(typeGeo)}`);
        assert.ok(Math.abs(typeGeo.colTop - beforeCol.colTop) <= 1 && Math.abs(typeGeo.colH - beforeCol.colH) <= 1, `Reading column reflowed vertically when Type opened (${c.theme} ${c.width}): before=${JSON.stringify(beforeCol)} after=${JSON.stringify(typeGeo)}`);
        await page.keyboard.press('Escape');
        await page.waitForSelector('.type-sheet', { state: 'hidden', timeout: 5000 });
      }
    } finally {
      if (await page.evaluate(() => document.documentElement.dataset.railFolded !== 'true')) {
        await page.locator('#rail-fold').click();
        await page.waitForFunction(() => document.documentElement.dataset.railFolded === 'true');
      }
    }
  });

  await runner.check('Habitus red cells light up via shared headSpace() with left bar open and folded', async () => {
    await page.setViewportSize({ width: 1920, height: 1080 });
    await page.goto(`${srv.baseUrl}/ui/index.html?theme=habitus&light=day&nohint#reader/${ch1}`, { waitUntil: 'load' });
    await page.waitForSelector('.hb-chain .cell', { timeout: 15000 });
    const foldedOn = await page.evaluate(() => document.querySelectorAll('.hb-chain .cell.on').length);
    assert.ok(foldedOn > 0, `Habitus cells should light up when left bar is folded, got ${foldedOn}`);
    await page.locator('#rail-edge').click();
    await page.waitForFunction(() => !document.documentElement.dataset.railFolded);
    await page.evaluate(() => {
      const sc = document.querySelector('.page-run');
      if (sc) sc.scrollTop = 120;
    });
    await page.waitForTimeout(150);
    const openOn = await page.evaluate(() => document.querySelectorAll('.hb-chain .cell.on').length);
    assert.ok(openOn > 0, `Habitus cells should stay lit when left bar is open, got ${openOn}`);
    await page.locator('#rail-fold').click();
    await page.waitForFunction(() => document.documentElement.dataset.railFolded === 'true');
  });

  await runner.check('PDF Original (O) in Facing Pages keeps the left bar away until asked for, and docks cleanly without cutting text when opened', async () => {
    const cases = [
      { theme: 'proof', light: 'night', width: 1920, height: 1080 },
      { theme: 'mordant', light: 'day', width: 1280, height: 800 },
    ];
    for (const c of cases) {
      await page.setViewportSize({ width: c.width, height: c.height });
      await page.goto(`${srv.baseUrl}/ui/index.html?theme=${c.theme}&light=${c.light}&nohint#reader/${pdfTextId}`, { waitUntil: 'load' });
      await page.waitForSelector('.book .blk', { timeout: 15000 });
      await page.evaluate(async () => {
        const s = window.AX.store;
        s.set('type', { ...(s.get('type', {}) || {}), size: 20, turned: true }, { immediate: true });
        await s.settled();
      });
      await page.reload({ waitUntil: 'load' });
      await page.waitForSelector('.book.turned .blk', { timeout: 15000 });
      await page.waitForFunction(() => document.documentElement.dataset.railFolded === 'true');

      // Press O to open Original beside the words -> left bar must STAY folded away
      await page.keyboard.press('o');
      await page.waitForSelector('.reading-host .original:not([hidden])', { timeout: 10000 });
      await page.waitForTimeout(200);
      const withOrig = await page.evaluate(() => {
        const col = document.querySelector('.book .column').getBoundingClientRect();
        const orig = document.querySelector('.reading-host .original').getBoundingClientRect();
        return {
          folded: document.documentElement.dataset.railFolded === 'true',
          peek: document.documentElement.dataset.railPeek === 'true',
          colL: Math.round(col.left),
          origL: Math.round(orig.left),
        };
      });
      assert.equal(withOrig.folded, true, `Left bar must stay folded when Original opens (${c.theme} ${c.width}): ${JSON.stringify(withOrig)}`);
      assert.equal(withOrig.peek, false, `Left bar must not peek when Original opens (${c.theme} ${c.width}): ${JSON.stringify(withOrig)}`);
      assert.ok(withOrig.colL >= 0, `Reading column clipped on left with Original open (${c.theme} ${c.width}): ${JSON.stringify(withOrig)}`);

      // Asking for the bar while Original is open docks #main so nothing under the bar is cut
      await page.keyboard.press('Control+\\');
      await page.waitForFunction(() => !document.documentElement.dataset.railFolded, null, { timeout: 5000 });
      await page.waitForTimeout(260);
      const askedBar = await page.evaluate(() => {
        const h = document.getElementById('head').getBoundingClientRect();
        const m = document.getElementById('main').getBoundingClientRect();
        const col = document.querySelector('.book .column').getBoundingClientRect();
        return { headR: Math.round(h.right), mainL: Math.round(m.left), colL: Math.round(col.left) };
      });
      assert.ok(askedBar.mainL >= askedBar.headR - 1, `#main must dock beside bar with Original open (${c.theme} ${c.width}): ${JSON.stringify(askedBar)}`);
      assert.ok(askedBar.colL >= askedBar.headR - 1, `Reading column must not lie under bar with Original open (${c.theme} ${c.width}): ${JSON.stringify(askedBar)}`);

      // Release kept bar and close Original so next case starts clean
      await page.keyboard.press('Control+\\');
      await page.waitForFunction(() => document.documentElement.dataset.railFolded === 'true', null, { timeout: 5000 });
      await page.keyboard.press('o');
      await page.waitForSelector('.reading-host .original', { state: 'hidden', timeout: 5000 });
    }
  });

  await runner.check('Left bar folds before Reader mounts and opens before Library mounts (single-pass width)', async () => {
    await page.setViewportSize({ width: 1920, height: 1080 });
    await page.goto(`${srv.baseUrl}/ui/index.html?theme=proof&light=night&nohint#library`, { waitUntil: 'load' });
    await page.waitForSelector('.shelf', { timeout: 15000 });

    // Watch #main width at the exact moment .reading-host is appended during Library -> Reader
    await page.evaluate(() => {
      window.__mountObs = { readerW: null, libraryW: null, libraryFolded: null };
      const main = document.getElementById('main');
      const mo = new MutationObserver(() => {
        if (window.__mountObs.readerW == null && main.querySelector('.reading-host')) {
          window.__mountObs.readerW = main.clientWidth;
        }
        if (window.__mountObs.libraryW == null && main.querySelector('.page.library')) {
          window.__mountObs.libraryW = main.clientWidth;
          window.__mountObs.libraryFolded = document.documentElement.dataset.railFolded === 'true';
        }
      });
      mo.observe(main, { childList: true });
      window.__stopMountObs = () => mo.disconnect();
    });

    await page.click('#places a[href="#reader"]');
    await page.waitForSelector('.book.turned .blk', { timeout: 15000 });
    const readerW = await page.evaluate(() => window.__mountObs.readerW);
    assert.equal(readerW, 1920, `Reader should mount at full 1920px width, got ${readerW}`);

    // Now Reader -> Library: rail must open and clear book-pages before Library mounts
    await page.evaluate(() => { window.__mountObs.libraryW = null; window.__mountObs.libraryFolded = null; });
    await page.locator('#rail-edge').click();
    await page.waitForFunction(() => document.documentElement.dataset.railPeek === 'true' || !document.documentElement.dataset.railFolded);
    await page.click('#places a[href="#library"]');
    await page.waitForSelector('.shelf', { timeout: 15000 });
    const lib = await page.evaluate(() => {
      window.__stopMountObs?.();
      return { w: window.__mountObs.libraryW, folded: window.__mountObs.libraryFolded };
    });
    assert.equal(lib.folded, false, `Left bar should be open before Library mounts: ${JSON.stringify(lib)}`);
    assert.ok(lib.w < 1920 && lib.w >= 1400, `Library should mount at docked width (<1920), got ${JSON.stringify(lib)}`);
  });

  assert.deepEqual(pageErrors, [], 'unexpected page errors: ' + pageErrors.join('; '));
} finally {
  await browser?.close();
  await srv?.stop(true);
}
process.exit(runner.finish() ? 1 : 0);
