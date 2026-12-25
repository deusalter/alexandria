#!/usr/bin/env node
// The first time a big folder of books is opened, the server indexes it and tells of every book. The page reads all of it
// again a few times at most, ends with what the server has, and your place on the shelf stays yours.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { generateSyntheticArchive } from '../scripts/seed-generator.mjs';
import { authenticateContext, createRunner, launchBrowser, patient, startRealServer } from './ui-harness.mjs';

const runner = createRunner();
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'alex-first-start-'));
let srv, browser;
try {
  await generateSyntheticArchive({ archiveDir: dir, books: 500, seed: 1, force: true });
  fs.rmSync(path.join(dir, '.alexandria'), { recursive: true, force: true });
  browser = await launchBrowser();
  srv = await startRealServer({ archiveDir: dir, keepArchive: true });
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, reducedMotion: 'reduce' });
  await authenticateContext(ctx, srv);
  const page = await ctx.newPage(), errors = [], readings = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('request', (r) => { if (new URL(r.url()).pathname === '/api/corpus.js') readings.push(r.url()); });
  await page.addInitScript(() => document.addEventListener('DOMContentLoaded', () => {
    window.__indexingAtOpen = Boolean(window.ALEXANDRIA?.meta?.indexing?.active);
    window.__drawn = 0;
    new MutationObserver((ms) => { if (ms.some((m) => m.addedNodes.length)) window.__drawn++; }).observe(document.getElementById('main'), { childList: true });
  }));
  await page.goto(`${srv.baseUrl}/#library`, { waitUntil: 'load' });
  await page.waitForSelector('.shelf[aria-activedescendant]', { timeout: patient(20000) });
  const indexingAtOpen = await page.evaluate(() => window.__indexingAtOpen);

  // You choose a book and scroll the shelf while the books are still being read.
  await page.locator('.shelf').focus();
  await page.keyboard.press('End');
  const place = () => page.evaluate(() => { const s = document.querySelector('.shelf'); return { chosen: document.getElementById(s.getAttribute('aria-activedescendant'))?.getAttribute('aria-posinset'), scroll: Math.round(s.scrollTop), focus: document.activeElement === s }; });
  const before = await place();

  await page.waitForFunction(() => !window.ALEXANDRIA.meta.indexing?.active, null, { timeout: patient(90000), polling: 500 });
  await page.waitForTimeout(2000); // a reading that was still on its way

  await runner.check('the archive was still being indexed when the page opened', async () => assert.equal(indexingAtOpen, true));
  await runner.check('everything is read again a few times at most, not once for every handful of books', async () => {
    assert.ok(readings.length <= 4, `${readings.length} readings of the archive, the opening one included`);
    const drawn = await page.evaluate(() => window.__drawn);
    assert.ok(drawn <= 3, `the Library was drawn anew ${drawn} times`);
  });
  await runner.check('the page ends with what the server has', async () => {
    const source = await (await fetch(`${srv.baseUrl}/api/corpus.js?mode=lean`, { headers: srv.headers })).text();
    const there = new Function('window', `${source}; return window.ALEXANDRIA;`)({});
    const tell = (works) => works.map((w) => `${w.id} ${w.title} ${JSON.stringify(w.chapterCount ?? null)} ${(w.anchorTexts || []).length}`).sort();
    assert.deepEqual(await page.evaluate(`(${tell})(window.ALEXANDRIA.works)`), tell(there.works));
  });
  await runner.check('the book you chose is still chosen, where it was, and the keyboard is still on the shelf', async () => {
    assert.deepEqual(await place(), before);
  });
  await runner.check('no errors in the page', async () => assert.deepEqual(errors, []));
  await ctx.close();
} finally {
  await browser?.close();
  await srv?.stop(false);
  fs.rmSync(dir, { recursive: true, force: true });
}
process.exit(runner.finish() ? 1 : 0);
