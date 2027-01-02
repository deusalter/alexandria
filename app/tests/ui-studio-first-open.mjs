#!/usr/bin/env node
// Studio first-open guard: opening a manuscript does not statically load the Reader or
// unrelated stylesheets, shows the writing page's calm shape while the draft is on its way,
// and loads the Reader on demand when Beside opens a book.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { generateSyntheticArchive } from '../scripts/seed-generator.mjs';
import { startRealServer, launchBrowser, authenticateContext, createRunner } from './ui-harness.mjs';

const runner = createRunner();
const tmpArchive = fs.mkdtempSync(path.join(os.tmpdir(), 'alex-studio-first-open-'));
let srv = null;
let browser = null;

try {
  await generateSyntheticArchive({
    archiveDir: tmpArchive,
    books: 4,
    chapters: 3,
    notes: 20,
    manuscripts: 2,
    memories: 2,
    seed: 13,
    force: true,
  });

  srv = await startRealServer({ archiveDir: tmpArchive, keepArchive: true });
  for (const end = Date.now() + 60000; (await (await fetch(`${srv.baseUrl}/api/health`, { headers: srv.headers })).json()).indexing;) {
    assert.ok(Date.now() < end, 'archive still indexing');
    await new Promise(r => setTimeout(r, 100));
  }
  const msDir = path.join(tmpArchive, 'manuscripts');
  const msId = fs.readdirSync(msDir).find(d => fs.existsSync(path.join(msDir, d, 'manuscript.json')));
  assert.ok(msId, 'expected seeded manuscript');
  const ms = JSON.parse(fs.readFileSync(path.join(msDir, msId, 'manuscript.json'), 'utf8'));
  ms.id ||= msId;

  browser = await launchBrowser();
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  await authenticateContext(ctx, srv);
  const page = await ctx.newPage();
  await page.addInitScript(() => { window.requestIdleCallback = () => 0; });

  const requests = [];
  page.on('request', req => {
    const url = req.url();
    if (url.startsWith(srv.baseUrl)) requests.push(url.slice(srv.baseUrl.length).split('?')[0]);
  });

  await runner.check('first opening of Studio skips Reader modules and unrelated stylesheets, and shows page shape while draft loads', async () => {
    let releaseDraft = null;
    const draftHeld = new Promise(resolve => { releaseDraft = resolve; });
    let sawDraftRequest = false;
    await page.route(`**/api/manuscripts/${encodeURIComponent(ms.id)}/draft`, async route => {
      sawDraftRequest = true;
      await draftHeld;
      await route.continue();
    });

    await page.goto(`${srv.baseUrl}/ui/index.html?theme=proof&light=night&fresh=1#studio/${encodeURIComponent(ms.id)}/01`, { waitUntil: 'domcontentloaded' });
    await page.waitForFunction(() => Boolean(document.querySelector('.page.reading.studio.writing-page')), null, { timeout: 10000 });

    const duringLoad = await page.evaluate(() => {
      const el = document.querySelector('.page.reading.studio.writing-page');
      const place = document.querySelector('.desk-host .read-place');
      return {
        hasPage: Boolean(el),
        measure: el ? el.style.getPropertyValue('--measure').trim() : '',
        title: place ? place.textContent.trim() : '',
      };
    });
    assert.equal(duringLoad.hasPage, true, 'writing page shape should stand before draft resolves');
    assert.ok(duringLoad.measure.endsWith('px'), `expected --measure set immediately, got "${duringLoad.measure}"`);
    assert.equal(duringLoad.title, ms.title, 'foot should show manuscript title while draft loads');

    releaseDraft();
    await page.waitForSelector('.writing-page .cm-content', { timeout: 10000 });
    assert.equal(sawDraftRequest, true, 'expected draft request');
    await page.unroute(`**/api/manuscripts/${encodeURIComponent(ms.id)}/draft`);

    const readerMods = requests.filter(r => /\/ui\/(js\/places\/reader\.js|reader\/index\.js|js\/book-questions\.js|aloud\/book\.js)$/.test(r));
    assert.deepEqual(readerMods, [], `Studio statically pulled Reader modules on first open: ${readerMods.join(', ')}`);

    const extraCss = requests.filter(r => /\/ui\/css\/(your-reading|questions|table|press|bringin|sources|settings|backup|filing)\.css$/.test(r));
    assert.deepEqual(extraCss, [], `Studio waited for unrelated stylesheets on first open: ${extraCss.join(', ')}`);
  });

  await runner.check('Beside still opens a book on demand after Reader is decoupled', async () => {
    const besideBtn = page.locator('.read-foot button', { hasText: 'Beside' });
    await besideBtn.click();
    await page.waitForSelector('.desk-beside:not([hidden]) .beside-kinds button', { timeout: 8000 });
    await page.locator('.desk-beside .beside-kinds button', { hasText: 'Books' }).click();
    await page.waitForSelector('.desk-beside .beside-book', { timeout: 8000 });
    await page.locator('.desk-beside .beside-book').first().click();
    await page.waitForSelector('.desk-beside .book .blk', { timeout: 10000 });
    assert.ok(requests.includes('/ui/reader/index.js'), 'opening a book in Beside should load reader/index.js on demand');
  });

  await runner.check('opening the Studio Dashboard skips CodeMirror, editor and desk modules until Write is pressed', async () => {
    const dashCtx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    await authenticateContext(dashCtx, srv);
    const dashPage = await dashCtx.newPage();
    await dashPage.addInitScript(() => { window.requestIdleCallback = () => 0; });
    const dashReqs = [];
    dashPage.on('request', req => {
      const url = req.url();
      if (url.startsWith(srv.baseUrl)) dashReqs.push(url.slice(srv.baseUrl.length).split('?')[0]);
    });

    await dashPage.goto(`${srv.baseUrl}/ui/index.html?theme=proof&light=night&fresh=1#studio/${encodeURIComponent(ms.id)}/home`, { waitUntil: 'domcontentloaded' });
    await dashPage.waitForSelector('.page.studio-table .tb-sheet', { timeout: 10000 });

    const editorMods = dashReqs.filter(r => /\/ui\/(vendor\/codemirror\/|studio\/(?:index|editor|setting|text|sheet)\.js$|desk\/(?:index|near|copy-quote)\.js$|js\/aloud\.js$)/.test(r));
    assert.deepEqual(editorMods, [], `Studio Dashboard pulled editor/CodeMirror modules before Write: ${editorMods.join(', ')}`);

    await dashPage.click('.tb-write-btn');
    await dashPage.waitForSelector('.writing-page .cm-content', { timeout: 10000 });
    assert.ok(dashReqs.includes('/ui/studio/index.js'), 'pressing Write should load studio/index.js on demand');
    await dashCtx.close();
  });

  for (const [name, press] of [['pressed', (row) => row.click()], ['opened with Enter', async (row, page) => { await row.focus(); await page.keyboard.press('Enter'); }]]) await runner.check(`a chapter ${name} in the left bar right after the Dashboard came takes what you type`, async () => {
    const own = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    await authenticateContext(own, srv);
    const page = await own.newPage();
    await page.addInitScript(() => { window.requestIdleCallback = () => 0; });
    await page.goto(`${srv.baseUrl}/ui/index.html?theme=mordant&nav=left&light=day&fresh=1#studio/${encodeURIComponent(ms.id)}/home`, { waitUntil: 'domcontentloaded' });
    await page.waitForSelector('.page.studio-table');
    const row = page.locator('#rail-here a[data-ch="2"]');
    await row.waitFor();
    await press(row, page);
    await page.waitForSelector('.writing-page .cm-content');
    await page.waitForFunction(() => document.activeElement?.closest('.writing-page .cm-content'), null, { timeout: 4000 }).catch(() => {});
    await page.keyboard.type('Zebra');
    assert.ok(await page.evaluate(() => window.AX.state.page.view.state.doc.toString().includes('Zebra')), `the words went to ${await page.evaluate(() => document.activeElement?.outerHTML.slice(0, 120))}`);
    await own.close();
  });

  await ctx.close();
} finally {
  if (browser) await browser.close();
  if (srv) await srv.stop(false);
  fs.rmSync(tmpArchive, { recursive: true, force: true });
}

process.exit(runner.finish() ? 1 : 0);
