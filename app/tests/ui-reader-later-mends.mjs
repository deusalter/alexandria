// Regression checks for:
// 1. Search book page numbers updating immediately after a change of text size without reload (#1929).
// 2. Legenda releasing detached Contents DOM nodes and listeners across book switches (#1820).
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {
  authenticateContext,
  createRunner,
  launchBrowser,
  startRealServer,
  waitInPage,
} from './ui-harness.mjs';

const runner = createRunner();
const { check } = runner;
const archiveDir = await fs.mkdtemp(path.join(os.tmpdir(), 'alx-reader-later-'));
let srv = null;
let browser = null;

async function seedBook(workId, title, chapters) {
  const bookDir = path.join(archiveDir, 'books', workId);
  const textDir = path.join(bookDir, 'text');
  await fs.mkdir(textDir, { recursive: true });
  const textIds = [];
  const toc = [];
  for (let i = 0; i < chapters.length; i++) {
    const c = chapters[i];
    const textId = `t-${workId.slice(2)}-${i + 1}`;
    textIds.push(textId);
    const blocks = c.paras.map((text, bi) => ({ id: `${textId}:${bi + 1}`, n: bi + 1, kind: 'p', text }));
    const chars = blocks.reduce((s, b) => s + b.text.length, 0);
    const words = blocks.reduce((s, b) => s + b.text.split(/\s+/).filter(Boolean).length, 0);
    toc.push({ label: c.title, title: c.title, textId, depth: 0, chars });
    await fs.writeFile(
      path.join(textDir, `${String(i + 1).padStart(3, '0')}.json`),
      JSON.stringify({ id: textId, workId, n: i + 1, title: c.title, short: c.title, form: 'prose', words, chars, blocks, footnotes: [] }, null, 2)
    );
  }
  await fs.writeFile(
    path.join(bookDir, 'meta.json'),
    JSON.stringify({ id: workId, title, short: title, author: 'Owen Croft', year: 1924, language: 'English', textIds, toc }, null, 2)
  );
  return textIds;
}

const longParas = (tag, count = 14) =>
  Array.from({ length: count }, (_, i) =>
    `Along the wet granite breakwater of ${tag} paragraph ${i + 1}, the harbour watch measured the incoming tide against the brass gauge and wrote the soundings in a narrow ledger before the evening bell rang across the channel. `.repeat(3).trim()
  );

try {
  const repeatedIds = await seedBook('w-voices', 'Harbour Voices', [
    { title: 'Mara', paras: longParas('m1', 16) },
    { title: 'Orin', paras: longParas('o1', 16) },
    { title: 'Tobin', paras: longParas('t1', 16) },
    { title: 'Mara', paras: ['The amber barometer hung beside the cedar chart table.', ...longParas('m2', 15)] },
  ]);
  await fs.mkdir(path.join(archiveDir, 'notes'), { recursive: true });
  await fs.writeFile(
    path.join(archiveDir, 'notes', 'w-voices.jsonl'),
    JSON.stringify({
      id: 'a-voices-1',
      workId: 'w-voices',
      textId: repeatedIds[3],
      target: `${repeatedIds[3]}:1`,
      start: 4,
      end: 19,
      quote: 'amber barometer',
      note: 'Cedar chart note',
      kind: 'mark',
      date: '2026-12-28',
    }) + '\n'
  );

  const bookBIds = await seedBook('w-tides', 'Winter Tides', [
    { title: 'First Watch', paras: longParas('b1', 8) },
    { title: 'Second Watch', paras: longParas('b2', 8) },
  ]);
  const bookCIds = await seedBook('w-bells', 'Harbour Bells', [
    { title: 'North Pier', paras: longParas('c1', 8) },
    { title: 'South Pier', paras: longParas('c2', 8) },
  ]);
  const bookDIds = await seedBook('w-lanterns', 'Quay Lanterns', [
    { title: 'East Light', paras: longParas('d1', 8) },
    { title: 'West Light', paras: longParas('d2', 8) },
  ]);
  const bookEIds = await seedBook('w-beacons', 'Channel Beacons', [
    { title: 'Red Buoy', paras: longParas('e1', 8) },
    { title: 'White Buoy', paras: longParas('e2', 8) },
  ]);
  const bookFIds = await seedBook('w-moorings', 'Old Moorings', [
    { title: 'Inner Basin', paras: longParas('f1', 8) },
    { title: 'Outer Basin', paras: longParas('f2', 8) },
  ]);

  srv = await startRealServer({ archiveDir });
  browser = await launchBrowser();

  await check('Search book page numbers update immediately after changing text size without reload (#1929)', async () => {
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, reducedMotion: 'reduce' });
    await authenticateContext(ctx, srv);
    const page = await ctx.newPage();
    page.setDefaultTimeout(process.env.CI ? 20000 : 10000);

    await page.goto(`${srv.baseUrl}/ui/index.html?fresh&nohint&theme=mordant&light=day#library`);
    await page.waitForSelector('.page.library');

    // Set small text size (14px), search for "amber barometer" (a mark in the repeated "Mara" chapter)
    // and for chapter "Mara" to capture the initial page numbers.
    await page.evaluate(async () => {
      const { store } = await import('/ui/js/store.js');
      store.set('type', { size: 14, leading: 1.5, chars: 72, edge: 'even', turned: false, numbers: false, ownSize: true });
    });

    const searchPageNum = async (query) => {
      await page.keyboard.press('Control+k');
      await page.waitForSelector('#finder:not([hidden]) input');
      await page.fill('#finder input', query);
      await waitInPage(
        page,
        () => [...document.querySelectorAll('#finder .fi-hit')].some((el) => /p\.\s*\d+/.test(el.textContent || '')),
        null,
        `search page number for ${query}`
      );
      const hits = await page.evaluate(() =>
        [...document.querySelectorAll('#finder .fi-hit')].map((el) => el.textContent.replace(/\s+/g, ' ').trim())
      );
      await page.keyboard.press('Escape');
      await page.waitForSelector('#finder', { state: 'hidden' });
      const nums = hits
        .map((t) => /p\.\s*(\d[\d,]*)/.exec(t)?.[1])
        .filter(Boolean)
        .map((n) => Number(n.replace(/,/g, '')));
      return { hits, maxPage: Math.max(0, ...nums) };
    };

    const smallMark = await searchPageNum('amber barometer');
    const smallChap = await searchPageNum('Mara');
    assert.ok(smallMark.maxPage >= 2, `expected page number for mark at 14px, got ${JSON.stringify(smallMark)}`);
    assert.ok(smallChap.maxPage >= 2, `expected page number for repeated Mara at 14px, got ${JSON.stringify(smallChap)}`);

    // Increase text size to 28px WITHOUT reloading the page: Search must immediately show larger page numbers.
    await page.evaluate(async () => {
      const { store } = await import('/ui/js/store.js');
      store.set('type', { size: 28, leading: 1.65, chars: 54, edge: 'even', turned: false, numbers: false, ownSize: true });
    });

    const largeMark = await searchPageNum('amber barometer');
    const largeChap = await searchPageNum('Mara');
    assert.ok(
      largeMark.maxPage > smallMark.maxPage,
      `mark page number in Search must grow after text size change without reload (${smallMark.maxPage} -> ${largeMark.maxPage})`
    );
    assert.ok(
      largeChap.maxPage > smallChap.maxPage,
      `chapter page number in Search must grow after text size change without reload (${smallChap.maxPage} -> ${largeChap.maxPage})`
    );

    await ctx.close();
  });

  await check('Legenda releases detached Contents DOM nodes and listeners across book switches (#1820)', async () => {
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, reducedMotion: 'reduce' });
    await authenticateContext(ctx, srv);
    const page = await ctx.newPage();
    const cdp = await ctx.newCDPSession(page);
    await cdp.send('Performance.enable');
    page.setDefaultTimeout(process.env.CI ? 20000 : 10000);

    const gcMetrics = async () => {
      await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => setTimeout(r, 60))));
      for (let i = 0; i < 4; i++) {
        await cdp.send('HeapProfiler.collectGarbage');
        await page.waitForTimeout(40);
      }
      const { metrics } = await cdp.send('Performance.getMetrics');
      const map = Object.fromEntries(metrics.map((m) => [m.name, m.value]));
      return { nodes: map.Nodes || 0, listeners: map.JSEventListeners || 0 };
    };

    const books = [
      [repeatedIds[0], 'Mara'],
      [bookBIds[0], 'First Watch'],
      [bookCIds[0], 'North Pier'],
      [bookDIds[0], 'East Light'],
      [bookEIds[0], 'Red Buoy'],
      [bookFIds[0], 'Inner Basin'],
    ];

    await page.goto(`${srv.baseUrl}/ui/index.html?fresh&nohint&theme=legenda&light=day#reader/${books[0][0]}`);
    await page.locator('.book .blk').first().waitFor();
    await page.keyboard.press('c');
    await page.locator('.page-panel:not([hidden]) .pp-list.lg-fish').waitFor();
    await page.evaluate(() => { window.__legendaRefs = []; });

    let afterTwo = null;
    for (let i = 1; i < books.length; i++) {
      const [tid, marker] = books[i];
      await page.evaluate((id) => window.AX.go('#reader/' + id), tid);
      await page.waitForFunction((m) => (document.querySelector('.book')?.textContent || '').includes(m), marker);
      await page.keyboard.press('c');
      await page.locator('.page-panel:not([hidden]) .pp-list.lg-fish').waitFor();
      if (i >= 1 && i <= 4) {
        await page.evaluate(() => {
          const list = document.querySelector('.reading-host > .page-panel > .pp-list');
          if (list) window.__legendaRefs.push(new WeakRef(list));
        });
      }
      if (i === 1) afterTwo = await gcMetrics();
    }

    const afterSix = await gcMetrics();
    const nodeGrowth = afterSix.nodes - afterTwo.nodes;
    const listenerGrowth = afterSix.listeners - afterTwo.listeners;
    assert.ok(
      nodeGrowth < 250,
      `Legenda DOM node count must stay flat across 4 book switches (after 2: ${afterTwo.nodes}, after 6: ${afterSix.nodes}, delta: ${nodeGrowth})`
    );
    assert.ok(
      listenerGrowth < 30,
      `Legenda event listener count must stay flat across 4 book switches (after 2: ${afterTwo.listeners}, after 6: ${afterSix.listeners}, delta: ${listenerGrowth})`
    );

    const aliveMiddle = await page.evaluate(() => window.__legendaRefs.filter((r) => Boolean(r.deref())).length);
    assert.equal(aliveMiddle, 0, `expected all detached Legenda Contents lists from middle books to be GC'd, still alive: ${aliveMiddle}`);

    // Active book's Legenda fish still renders cleanly.
    const activeBones = await page.locator('.page-panel:not([hidden]) .pp-list.lg-fish .lg-bone').count();
    assert.ok(activeBones >= 2, `expected active Legenda fish bones in final book, got ${activeBones}`);

    await ctx.close();
  });
} finally {
  if (browser) await browser.close();
  if (srv) await srv.stop();
  await fs.rm(archiveDir, { recursive: true, force: true });
}
process.exit(runner.finish() ? 1 : 0);
