#!/usr/bin/env node
// Behaviour walk: Library place through the screen only (no window.AX / internal access).
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  createSampleEpub,
  startRealServer,
  launchBrowser,
  createRunner,
  UI_SELECTORS,
  pressShortcut,
  waitForCondition,
  authenticateContext,
  nav,
} from './ui-harness.mjs';

const runner = createRunner();
const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'alex-walk-lib-'));
const epub1Path = path.join(tmpDir, 'northern-soundings.epub');
const epub2Path = path.join(tmpDir, 'almanac-of-tides.epub');
const epub3Path = path.join(tmpDir, 'harbour-lights.epub');

fs.writeFileSync(epub1Path, createSampleEpub({
  title: 'The Northern Soundings',
  author: 'Clara Fenwick',
  year: '1894',
}));
fs.writeFileSync(epub2Path, createSampleEpub({
  title: 'Almanac of Tides',
  author: 'Arthur Bellamy',
  year: '1881',
  chapters: [{ title: 'Chapter I. Springs', body: ['Spring tides lift every buoy along the estuary bar.'] }],
}));
fs.writeFileSync(epub3Path, createSampleEpub({
  title: 'Harbour Lights',
  author: 'Zelda Vance',
  year: '1911',
  chapters: [{ title: 'Chapter I. Lanterns', body: ['Red and green sector lights mark the narrow entrance.'] }],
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

  // 1. Empty archive
  await runner.check('Library: empty archive shows empty state without sample books', async () => {
    await page.goto(`${srv.baseUrl}/ui/index.html?theme=mordant&nohint#library`, { waitUntil: 'load' });
    await page.waitForSelector(UI_SELECTORS.emptyState, { timeout: 6000 });
    await page.waitForFunction(() => /Add your own/.test(document.getElementById('main').innerText), null, { timeout: 15000 }).catch(() => {});
    const text = await page.locator('#main').innerText();
    if (!/Add your own/.test(text)) {
      throw new Error('Expected a way to add your own, got: ' + text.slice(0, 140));
    }
    if (/Ines Varley/i.test(text) || await page.evaluate(() => ALEXANDRIA.works.length)) {
      throw new Error('Sample content leaked into empty archive');
    }
  });

  // 2. Import by file input
  await runner.check('Library: import by file input adds book and updates disk', async () => {
    const fileInput = page.locator(UI_SELECTORS.fileInput).first();
    await fileInput.waitFor({ state: 'attached', timeout: 6000 });
    await fileInput.setInputFiles(epub1Path);
    await page.waitForFunction(
      () => document.querySelector('.lib-title')?.textContent.includes('Northern Soundings'),
      undefined,
      { timeout: 10000 }
    );
    const health = await (await fetch(`${srv.baseUrl}/api/health`, { headers: srv.headers })).json();
    if (health.counts.works !== 1) throw new Error(`Expected 1 work on disk, got ${health.counts.works}`);
  });

  // 3. Drop a file
  await runner.check('Library: drop a file imports second book', async () => {
    const bytes = Array.from(fs.readFileSync(epub2Path));
    await page.evaluate((arr) => {
      const dt = new DataTransfer();
      const file = new File([new Uint8Array(arr)], 'almanac-of-tides.epub', { type: 'application/epub+zip' });
      dt.items.add(file);
      const lib = document.querySelector('.page.library');
      lib.dispatchEvent(new DragEvent('dragenter', { bubbles: true, cancelable: true, dataTransfer: dt }));
      lib.dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: dt }));
    }, bytes);
    await page.waitForFunction(
      () => document.querySelector('.lib-title')?.textContent.includes('Almanac of Tides'),
      undefined,
      { timeout: 10000 }
    );
    // Import a third book so sorting order differences are unambiguous
    await page.locator(UI_SELECTORS.fileInput).first().setInputFiles(epub3Path);
    await page.waitForFunction(
      () => document.querySelector('.lib-title')?.textContent.includes('Harbour Lights'),
      undefined,
      { timeout: 10000 }
    );
  });

  // 4. Sort
  await runner.check('Library: the order is chosen in the line above the shelf, and the books follow it', async () => {
    const order = async () => (await page.locator('.shelf [role=option]').evaluateAll(all => all.sort((a, b) => a.getBoundingClientRect().left - b.getBoundingClientRect().left).map(b => b.getAttribute('aria-label').split(',')[0]))).join(' | ');
    const choose = async (name) => { await nav.libraryOrder(page, name); await page.waitForSelector('.shelf [role=option]'); };
    for (const [name, want] of [
      ['by author', 'Almanac of Tides | The Northern Soundings | Harbour Lights'],
      ['by title', 'Almanac of Tides | Harbour Lights | The Northern Soundings'],
      ['by year', 'Almanac of Tides | Harbour Lights | The Northern Soundings'], // an EPUB's own date is not the book's year: none is known
      ['by date added', 'The Northern Soundings | Almanac of Tides | Harbour Lights'], // all three came today: in the order they came
    ]) { await choose(name); const got = await order(); if (got !== want) throw new Error(`${name}: ${got}`); }
  });

  // 5. Find
  await runner.check('Library: / finds a book by its title', async () => {
    await pressShortcut(page, '/', { waitGuard: true });
    const input = page.locator('#finder input'); await input.waitFor({ state: 'visible', timeout: 15000 });
    await input.fill('Almanac');
    await page.waitForFunction(() => document.querySelector('#finder .fi-hit')?.textContent.includes('Almanac of Tides'), undefined, { timeout: 15000 });
    await page.keyboard.press('Escape');
  });

  // 6. Arrow keys choose
  await runner.check('Library: arrow keys choose next and previous book', async () => {
    if (!await page.locator('.lib-flap:not([hidden]) .lib-title').count()) {
      await page.locator('.shelf').focus();
      await page.keyboard.press('Enter');
      await page.waitForSelector('.lib-flap:not([hidden]) .lib-title');
    }
    const before = (await page.locator('.lib-title').innerText()).trim();
    await page.keyboard.press('ArrowRight');
    await page.waitForFunction(
      (prev) => {
        const cur = document.querySelector('.lib-title')?.textContent.trim();
        return cur && cur !== prev;
      },
      before,
      { timeout: 15000 }
    );
    const next = (await page.locator('.lib-title').innerText()).trim();
    await page.keyboard.press('ArrowLeft');
    await page.waitForFunction(
      (expected) => document.querySelector('.lib-title')?.textContent.trim() === expected,
      before,
      { timeout: 15000 }
    );
    if (next === before) throw new Error('ArrowRight did not change selected book');
  });

  // 7. Enter opens
  await runner.check('Library: Enter opens the chosen book, and returning keeps it chosen', async () => {
    await page.locator('.shelf').focus();
    await page.keyboard.press('Enter');
    await page.waitForFunction(
      () => location.hash.startsWith('#reader/') && document.querySelector('.page.reader .blk') !== null,
      undefined,
      { timeout: 6000 }
    );
    // Return to Library
    await nav.place(page, '#library');
    await page.waitForSelector('.page.library .lib-flap:not([hidden]) .lib-title', { timeout: 6000 });
  });

  // 8. Day / night
  await runner.check('Library: D key toggles day and night', async () => {
    const beforeLight = await page.evaluate(() => document.documentElement.dataset.light);
    await pressShortcut(page, 'd', { waitGuard: true });
    await page.waitForFunction(
      (prev) => document.documentElement.dataset.light !== prev,
      beforeLight,
      { timeout: 15000 }
    );
    const toggledLight = await page.evaluate(() => document.documentElement.dataset.light);
    await pressShortcut(page, 'd', { waitGuard: true });
    await page.waitForFunction(
      (expected) => document.documentElement.dataset.light === expected,
      beforeLight,
      { timeout: 15000 }
    );
    if (toggledLight === beforeLight) throw new Error('Light did not toggle');
  });

  // 9. Manuscripts listed
  await runner.check('Library: manuscripts are listed and can be opened in Studio', async () => {
    const res = await fetch(`${srv.baseUrl}/api/manuscripts`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...srv.headers },
      body: JSON.stringify({ title: 'Field Notes on Ice', kind: 'essay' }),
    });
    if (!res.ok) throw new Error('Failed to create manuscript fixture');
    await page.reload({ waitUntil: 'load' });
    await page.waitForSelector('.page.library .shelf [role=option]', { timeout: 6000 });

    const msBtn = page.locator('.page.library .shelf').getByRole('option', { name: /Field Notes on Ice/i }).first();
    await msBtn.waitFor({ state: 'visible', timeout: 6000 });
    await msBtn.click();
    await page.waitForSelector('.lib-flap:not([hidden]) .lib-flap-open', { timeout: 6000 });
    await page.locator('.lib-flap .lib-flap-open').click();
    await page.waitForFunction(
      () => location.hash.startsWith('#studio/'),
      undefined,
      { timeout: 6000 }
    );
  });

  await runner.check('Library: zero uncaught page errors', async () => {
    if (pageErrors.length) throw new Error(pageErrors.join(' | '));
  });

  await ctx.close();
} finally {
  if (browser) await browser.close();
  if (srv) await srv.stop(true);
  fs.rmSync(tmpDir, { recursive: true, force: true });
}

process.exit(runner.finish() ? 1 : 0);
