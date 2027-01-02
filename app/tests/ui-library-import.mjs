#!/usr/bin/env node
// UI test: Real archive empty state, EPUB import via file chooser & drag-drop, Library shelf, Reader open, State persistence.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createSampleEpub, importEpubApi, startRealServer, launchBrowser, authenticateContext, createRunner, nav, waitForCondition } from './ui-harness.mjs';

const runner = createRunner();
const epubDir = fs.mkdtempSync(path.join(os.tmpdir(), 'alex-epub-'));
const epub1 = path.join(epubDir, 'northern-soundings.epub');
const epub2 = path.join(epubDir, 'second-voyage.epub');
fs.writeFileSync(epub1, createSampleEpub());
fs.writeFileSync(epub2, createSampleEpub({
  title: 'The Second Voyage (Aldridge, Henry)',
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
    await page.waitForSelector('[data-empty]', { timeout: 6000 });
    await page.waitForFunction(() => /Add your own/.test(document.getElementById('main').innerText), null, { timeout: 15000 }).catch(() => {});   // it comes with the first books, once their letters are here
    const txt = await page.locator('#main').innerText();
    if (/Ines Varley|The Unlit Coast/i.test(txt) || await page.evaluate(() => ALEXANDRIA.works.length)) {
      throw new Error('Sample content leaked into empty real archive');
    }
    await page.getByRole('button', { name: 'Add your own' }).waitFor({ timeout: 6000 }).catch(() => { throw new Error('Expected a way to add your own, got: ' + txt.slice(0, 120)); }); // it comes with the ten, a moment after the page
  });

  // 2. Empty states on other places do not throw
  await runner.check('empty archive renders Your memory without errors', async () => {
    for (const hash of ['#human-memory', '#human-memory/notes']) {
      await page.goto(`${srv.baseUrl}/ui/index.html?theme=mordant&nohint${hash}`, { waitUntil: 'load' });
      await page.waitForSelector('#main .page', { timeout: 6000 });
      const errEl = await page.locator('#main .err').count();
      if (errEl > 0) throw new Error(`Surface ${hash} showed error`);
    }
  });

  // 3. Import EPUB via file input on Library without page reload losing place
  await runner.check('import EPUB via Library file control adds book to shelf in place', async () => {
    await page.goto(`${srv.baseUrl}/ui/index.html?theme=mordant&nohint#library`, { waitUntil: 'load' });
    await page.waitForSelector('.lib-picker', { state: 'attached', timeout: 6000 });
    await page.evaluate(() => { window.__noReloadSentinel = 'alive'; });
    const over = page.waitForEvent('requestfailed', { predicate: r => r.url().endsWith('/api/import/events'), timeout: 20000 }); // the page stops listening when all is added
    await page.locator('.lib-picker').first().setInputFiles(epub1);
    await page.waitForFunction(() => !document.querySelector('.lib-start') && document.querySelector('.lib-title'), undefined, { timeout: 10000 });
    const title = await page.locator('.lib-title').innerText();
    if (!title.includes('Northern Soundings')) throw new Error('Expected Northern Soundings, got: ' + title);
    const sentinel = await page.evaluate(() => window.__noReloadSentinel);
    if (sentinel !== 'alive') throw new Error('Page reloaded during import');
    await over; // the next book is one of its own, and not the second of these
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
      const el = document.querySelector('.lib-title');
      return el && el.textContent.trim() === 'The Second Voyage';
    }, undefined, { timeout: 10000 });
  });

  // 5. Reload Library and confirm imported books persist
  await runner.check('imported books persist after full reload', async () => {
    await page.reload({ waitUntil: 'load' });
    await page.waitForSelector('.shelf [role=option]', { timeout: 6000 });
    const count = await page.evaluate(() => window.ALEXANDRIA.works.length);
    if (count !== 2) throw new Error(`Expected 2 works after reload, got ${count}`);
  });

  // Books of one day, in the order they came
  await runner.check('by date added, the books of one day stand as they came', async () => {
    const book = (title, line) => createSampleEpub({ title, author: 'Henry Aldridge', year: '1902', chapters: [{ title: 'Chapter I', body: [line] }] });
    for (const title of ['Zebra Shoals', 'Middle Water', 'Anchor Bay']) await importEpubApi(srv.baseUrl, book(title, title + ' lay under fog until the bells of the evening boat.'), title + '.epub');
    const shelf = async () => {
      await page.goto(`${srv.baseUrl}/ui/index.html?theme=mordant&nohint#library`, { waitUntil: 'load' }); await page.reload({ waitUntil: 'load' });
      await page.waitForFunction(() => document.querySelectorAll('.shelf [role=option]').length === 5);
      await nav.libraryOrder(page, 'by date added');
      return page.evaluate(() => [...document.querySelectorAll('.shelf [role=option]')].sort((a, b) => a.getBoundingClientRect().left - b.getBoundingClientRect().left).map(b => ALEXANDRIA.works.find(w => 'book-' + w.id === b.id).title));
    };
    const want = ['The Northern Soundings', 'The Second Voyage', 'Zebra Shoals', 'Middle Water', 'Anchor Bay'].join();
    const got = (await shelf()).join(); if (got !== want) throw new Error('They stand as ' + got);
  });

  // 6. Dropping a KOReader .sdr folder sends its relative path so highlights keep their book title
  await runner.check('dropping a KOReader .sdr folder preserves its book title for waiting highlights', async () => {
    await page.goto(`${srv.baseUrl}/ui/index.html?theme=mordant&nohint#library`, { waitUntil: 'load' });
    await page.waitForSelector('.page.library', { timeout: 6000 });
    const reqSent = page.waitForRequest((r) => r.url().includes('/api/import/queue') && r.url().includes('Moby%20Dick.sdr'), { timeout: 10000 });
    await page.evaluate(() => {
      const luaText = 'return { ["annotations"] = { [1] = { ["drawer"] = "lighten", ["text"] = "Call me Ishmael." } } }';
      const luaFile = new File([luaText], 'metadata.epub.lua', { type: 'text/plain' });
      const fileEntry = {
        isFile: true,
        isDirectory: false,
        name: 'metadata.epub.lua',
        fullPath: '/Moby Dick.sdr/metadata.epub.lua',
        file: (cb) => cb(luaFile),
      };
      let readOnce = false;
      const dirEntry = {
        isFile: false,
        isDirectory: true,
        name: 'Moby Dick.sdr',
        fullPath: '/Moby Dick.sdr',
        createReader: () => ({
          readEntries: (cb) => {
            if (readOnce) return cb([]);
            readOnce = true;
            cb([fileEntry]);
          },
        }),
      };
      const ev = new Event('drop', { bubbles: true, cancelable: true });
      Object.defineProperty(ev, 'dataTransfer', {
        value: {
          types: ['Files'],
          items: [{ kind: 'file', webkitGetAsEntry: () => dirEntry, getAsFile: () => null }],
        },
      });
      document.querySelector('.page.library').dispatchEvent(ev);
    });
    await reqSent;
    await waitForCondition(async () => {
      const res = await fetch(`${srv.baseUrl}/api/import/highlights/waiting`, { headers: srv.headers });
      if (!res.ok) return false;
      const data = await res.json();
      return data.books?.some((b) => b.title === 'Moby Dick');
    }, 'expected Moby Dick waiting highlight from dropped .sdr folder');
  });

  // 7. Theme & state persistence across reload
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
