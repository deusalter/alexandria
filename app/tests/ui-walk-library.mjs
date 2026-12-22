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
    const text = await page.locator('#main').innerText();
    if (!/No books on the shelf/i.test(text)) {
      throw new Error('Expected empty shelf message, got: ' + text.slice(0, 140));
    }
    if (/Moby-Dick|Ines Varley/i.test(text)) {
      throw new Error('Sample content leaked into empty archive');
    }
  });

  // 2. Import by file input
  await runner.check('Library: import by file input adds book and updates disk', async () => {
    const fileInput = page.locator(UI_SELECTORS.fileInput).first();
    await fileInput.waitFor({ state: 'attached', timeout: 6000 });
    await fileInput.setInputFiles(epub1Path);
    await page.waitForFunction(
      () => document.querySelector('.lib-detail .ld-title')?.textContent.includes('Northern Soundings'),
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
      () => document.querySelector('.lib-detail .ld-title')?.textContent.includes('Almanac of Tides'),
      undefined,
      { timeout: 10000 }
    );
    // Import a third book so sorting order differences are unambiguous
    await page.locator(UI_SELECTORS.fileInput).first().setInputFiles(epub3Path);
    await page.waitForFunction(
      () => document.querySelector('.lib-detail .ld-title')?.textContent.includes('Harbour Lights'),
      undefined,
      { timeout: 10000 }
    );
  });

  // 4. Sort
  await runner.check('Library: sort toggles active sort control and reorders shelf', async () => {
    const shelfTitles = () => page.evaluate(() =>
      Array.from(document.querySelectorAll('.shelf .m-spine, .shelf .cat-row, .shelf [title]')).map(b => (b.title || b.textContent || '').trim())
    );
    const sortGroup = page.getByRole('group', { name: /Sort/i });

    // Under "when acquired" (same import date -> title tiebreak): Almanac, Harbour, Northern
    const acqOrder = await shelfTitles();
    const acqIdxHarbour = acqOrder.findIndex(t => t.includes('Harbour Lights'));
    const acqIdxNorthern = acqOrder.findIndex(t => t.includes('Northern Soundings'));
    if (acqIdxHarbour < 0 || acqIdxNorthern < 0 || !(acqIdxHarbour < acqIdxNorthern)) {
      throw new Error(`Expected Harbour Lights before Northern Soundings under acquired/title sort, got: ${JSON.stringify(acqOrder)}`);
    }

    // Under "author" (Arthur Bellamy, Clara Fenwick, Zelda Vance): Almanac, Northern, Harbour
    const authorBtn = sortGroup.getByRole('button', { name: /author/i });
    await authorBtn.click();
    await page.waitForFunction(
      () => document.querySelector('.sorts .sort.on')?.textContent.toLowerCase().includes('author'),
      undefined,
      { timeout: 4000 }
    );
    const authorOrder = await shelfTitles();
    const authIdxAlmanac = authorOrder.findIndex(t => t.includes('Almanac of Tides'));
    const authIdxNorthern = authorOrder.findIndex(t => t.includes('Northern Soundings'));
    const authIdxHarbour = authorOrder.findIndex(t => t.includes('Harbour Lights'));
    if (!(authIdxAlmanac < authIdxNorthern && authIdxNorthern < authIdxHarbour)) {
      throw new Error(`Expected author order Almanac < Northern < Harbour, got: ${JSON.stringify(authorOrder)}`);
    }

    // Under "most marked": stays valid and active
    const markedBtn = sortGroup.getByRole('button', { name: /most marked/i });
    await markedBtn.click();
    await page.waitForFunction(
      () => document.querySelector('.sorts .sort.on')?.textContent.toLowerCase().includes('marked'),
      undefined,
      { timeout: 4000 }
    );

    // Back to "when acquired": Harbour Lights returns before Northern Soundings
    const acqBtn = sortGroup.getByRole('button', { name: /when acquired/i });
    await acqBtn.click();
    await page.waitForFunction(
      () => document.querySelector('.sorts .sort.on')?.textContent.toLowerCase().includes('acquired'),
      undefined,
      { timeout: 4000 }
    );
    const backOrder = await shelfTitles();
    const backIdxHarbour = backOrder.findIndex(t => t.includes('Harbour Lights'));
    const backIdxNorthern = backOrder.findIndex(t => t.includes('Northern Soundings'));
    if (!(backIdxHarbour < backIdxNorthern)) {
      throw new Error(`Expected Harbour Lights before Northern Soundings after returning to acquired sort, got: ${JSON.stringify(backOrder)}`);
    }
  });

  // 5. Find
  await runner.check('Library: find filters books and Enter selects matching book', async () => {
    const findInput = page.getByRole('searchbox', { name: /Find/i });
    await findInput.fill('Almanac');
    await page.waitForFunction(
      () => {
        const res = document.querySelector('.find-results');
        return res && !res.hidden && res.textContent.includes('Almanac of Tides');
      },
      undefined,
      { timeout: 4000 }
    );
    await findInput.press('Enter');
    await page.waitForFunction(
      () => document.querySelector('.lib-detail .ld-title')?.textContent.includes('Almanac of Tides'),
      undefined,
      { timeout: 4000 }
    );
    // Clear find so all books are active again
    await findInput.fill('');
    await findInput.blur();
  });

  // 6. Arrow keys choose
  await runner.check('Library: arrow keys choose next and previous book', async () => {
    const before = (await page.locator('.lib-detail .ld-title').innerText()).trim();
    await page.keyboard.press('ArrowRight');
    await page.waitForFunction(
      (prev) => {
        const cur = document.querySelector('.lib-detail .ld-title')?.textContent.trim();
        return cur && cur !== prev;
      },
      before,
      { timeout: 4000 }
    );
    const next = (await page.locator('.lib-detail .ld-title').innerText()).trim();
    await page.keyboard.press('ArrowLeft');
    await page.waitForFunction(
      (expected) => document.querySelector('.lib-detail .ld-title')?.textContent.trim() === expected,
      before,
      { timeout: 4000 }
    );
    if (next === before) throw new Error('ArrowRight did not change selected book');
  });

  // 7. Enter opens
  await runner.check('Library: Enter opens the chosen book in Reader', async () => {
    await page.locator('.shelf').focus();
    await page.keyboard.press('Enter');
    await page.waitForFunction(
      () => location.hash.startsWith('#reader/') && document.querySelector('.page.reader .blk') !== null,
      undefined,
      { timeout: 6000 }
    );
    // Return to Library
    await page.locator('#places a[href="#library"]').click();
    await page.waitForSelector('.page.library .lib-detail', { timeout: 6000 });
  });

  // 8. Day / night
  await runner.check('Library: D key toggles day and night', async () => {
    const beforeLight = await page.evaluate(() => document.documentElement.dataset.light);
    await pressShortcut(page, 'd', { waitGuard: true });
    await page.waitForFunction(
      (prev) => document.documentElement.dataset.light !== prev,
      beforeLight,
      { timeout: 4000 }
    );
    const toggledLight = await page.evaluate(() => document.documentElement.dataset.light);
    await pressShortcut(page, 'd', { waitGuard: true });
    await page.waitForFunction(
      (expected) => document.documentElement.dataset.light === expected,
      beforeLight,
      { timeout: 4000 }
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
    await page.waitForSelector('.page.library .lib-detail', { timeout: 6000 });

    const msBtn = page.locator('.page.library').getByRole('button', { name: /Field Notes on Ice/i }).first();
    await msBtn.waitFor({ state: 'visible', timeout: 6000 });
    await msBtn.click();
    await page.waitForFunction(
      () => document.querySelector('.lib-detail .ld-title')?.textContent.includes('Field Notes on Ice'),
      undefined,
      { timeout: 4000 }
    );
    await page.locator('.lib-detail .open-btn').click();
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
