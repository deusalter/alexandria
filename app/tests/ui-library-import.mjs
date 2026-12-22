#!/usr/bin/env node
// UI test: Real archive empty state, EPUB import via file chooser & drag-drop, Library shelf, Reader open, State persistence.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createSampleEpub, startRealServer, launchBrowser, authenticateContext, createRunner } from './ui-harness.mjs';

const runner = createRunner();
const epubDir = fs.mkdtempSync(path.join(os.tmpdir(), 'alex-epub-'));
const epub1 = path.join(epubDir, 'northern-soundings.epub');
const epub2 = path.join(epubDir, 'second-voyage.epub');
fs.writeFileSync(epub1, createSampleEpub());
fs.writeFileSync(epub2, createSampleEpub({
  title: 'The Second Voyage',
  author: 'Henry Aldridge',
  year: '1902',
  chapters: [{ title: 'Chapter I. Outward', body: ['At dawn the cutter slipped past the breakwater into open water.'] }],
}));

let srv = null;
let browser = null;
const pageErrors = [];

try {
  srv = await startRealServer();
  browser = await launchBrowser();
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  await authenticateContext(ctx, srv);
  const page = await ctx.newPage();
  page.on('pageerror', e => pageErrors.push(e.message));

  // 1. Empty archive loads cleanly without errors or sample content
  await runner.check('empty archive renders Library empty state without sample content', async () => {
    await page.goto(`${srv.baseUrl}/ui/index.html?theme=mordant&nohint`, { waitUntil: 'load' });
    await page.waitForSelector('.live-empty', { timeout: 6000 });
    const txt = await page.locator('#main').innerText();
    if (/Moby-Dick|Ines Varley|The Unlit Coast/i.test(txt)) {
      throw new Error('Sample content leaked into empty real archive');
    }
    if (!/No books on the shelf/i.test(txt)) throw new Error('Expected empty library line, got: ' + txt.slice(0, 120));
    const detailHidden = await page.locator('.lib-detail').isHidden();
    if (!detailHidden) throw new Error('Expected .lib-detail to be hidden when archive is empty');
  });

  // 2. Empty states on other places do not throw
  await runner.check('empty archive renders Your memory, Agents memory, Discoveries without errors', async () => {
    for (const hash of ['#human-memory', '#human-memory/notes', '#agent-memory', '#discovery']) {
      await page.goto(`${srv.baseUrl}/ui/index.html?theme=mordant&nohint${hash}`, { waitUntil: 'load' });
      await page.waitForTimeout(250);
      const errEl = await page.locator('#main .err').count();
      if (errEl > 0) throw new Error(`Surface ${hash} showed error`);
    }
  });

  // 3. Import EPUB via file input on Library without page reload losing place
  await runner.check('import EPUB via Library file control adds book to shelf in place', async () => {
    await page.goto(`${srv.baseUrl}/ui/index.html?theme=mordant&nohint#library`, { waitUntil: 'load' });
    await page.waitForSelector('.live-import-input', { state: 'attached', timeout: 6000 });
    await page.evaluate(() => { window.__noReloadSentinel = 'alive'; });
    await page.locator('.live-import-input').setInputFiles(epub1);
    await page.waitForSelector('.lib-detail .ld-title', { timeout: 10000 });
    const title = await page.locator('.lib-detail .ld-title').innerText();
    if (!title.includes('Northern Soundings')) throw new Error('Expected Northern Soundings, got: ' + title);
    const sentinel = await page.evaluate(() => window.__noReloadSentinel);
    if (sentinel !== 'alive') throw new Error('Page reloaded during import');
  });

  // 4. Drag-and-drop second EPUB onto Library
  await runner.check('drag-and-drop EPUB onto Library imports second book', async () => {
    const bytes = Array.from(fs.readFileSync(epub2));
    await page.evaluate((arr) => {
      const dt = new DataTransfer();
      const file = new File([new Uint8Array(arr)], 'second-voyage.epub', { type: 'application/epub+zip' });
      dt.items.add(file);
      const lib = document.querySelector('.page.library');
      lib.dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: dt }));
    }, bytes);
    await page.waitForFunction(() => {
      const el = document.querySelector('.lib-detail .ld-title');
      return el && el.textContent.includes('Second Voyage');
    }, { timeout: 10000 });
  });

  // 5. Reload Library and confirm imported books persist
  await runner.check('imported books persist after full reload', async () => {
    await page.reload({ waitUntil: 'load' });
    await page.waitForSelector('.lib-detail .ld-title', { timeout: 6000 });
    const count = await page.evaluate(() => window.ALEXANDRIA.works.length);
    if (count !== 2) throw new Error(`Expected 2 works after reload, got ${count}`);
  });

  // 6. Theme & state persistence across reload
  await runner.check('theme choice persists through /api/state across reload', async () => {
    await page.goto(`${srv.baseUrl}/ui/index.html#settings/look`, { waitUntil: 'load' });
    const saved = page.waitForResponse(r => r.url().includes('/api/state') && r.request().method() === 'PUT' && r.request().postData().includes('tacet'));
    await page.click('.look[data-id="tacet"]');
    await saved;
    await page.goto(`${srv.baseUrl}/ui/index.html`, { waitUntil: 'load' });
    await page.waitForSelector('.page', { timeout: 6000 });
    const theme = await page.evaluate(() => document.documentElement.dataset.theme);
    if (theme !== 'tacet') throw new Error(`Expected theme tacet after reopen, got ${theme}`);
  });

  await runner.check('zero uncaught page errors', async () => {
    if (pageErrors.length) throw new Error(pageErrors.join(' | '));
  });

  await ctx.close();
} finally {
  if (browser) await browser.close();
  if (srv) await srv.stop();
  fs.rmSync(epubDir, { recursive: true, force: true });
}

process.exit(runner.finish() ? 1 : 0);
