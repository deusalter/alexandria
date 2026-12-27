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
const patiently = async (is, every) => { const end = Date.now() + patient(20000); while (!(await is())) { assert.ok(Date.now() < end, 'it goes on moving'); await new Promise((ok) => setTimeout(ok, every)); } };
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
  await page.addInitScript(() => performance.setResourceTimingBufferSize(5000)); // it keeps 250 otherwise, and the first covers are more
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
    // How many there are is a matter of how long the server takes. While it does, each waits longer than the one before; when it has done, there is one more,
    // and another if something was told of meanwhile.
    const at = await page.evaluate(() => performance.getEntriesByType('resource').filter((e) => new URL(e.name).pathname === '/api/corpus.js').map((e) => Math.round(e.startTime)));
    assert.equal(at.length, readings.length, 'every reading is in the list');
    const early = at.slice(1, -2).filter((t, i) => t - at[i] < Math.min(4000 * 2 ** i, 16000));
    assert.ok(readings.length > 1 && !early.length, `the archive was read at ${at.join(', ')} ms`);
    const drawn = await page.evaluate(() => window.__drawn);
    assert.ok(drawn <= readings.length, `the Library was drawn anew ${drawn} times for ${readings.length} readings`);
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
  // You move the shelf on with the wheel and choose nothing; then a book changes in its folder and all is read again.
  const books = fs.readdirSync(path.join(dir, 'books')).map((d) => path.join(dir, 'books', d, 'meta.json')).filter((f) => fs.existsSync(f)), book = books[0];
  for (const theme of ['mordant', 'proof', 'zwischenraum']) await runner.check('a shelf you moved on stands still when the archive is read again: ' + theme, async () => {
    await page.evaluate(async (id) => (await import('/ui/js/themes.js')).setTheme(id), theme);
    const lies = () => page.evaluate(() => { const s = document.querySelector('.shelf'), r = s?.getBoundingClientRect(), chosen = document.getElementById(s?.getAttribute('aria-activedescendant'))?.getBoundingClientRect(); return { scroll: Math.round(s?.scrollTop ?? -1), under: r ? document.elementFromPoint(r.x + r.width / 3, r.y + r.height / 2)?.closest('[role=option], .m-row, .shelf')?.id : null, seen: Boolean(chosen && chosen.height && chosen.bottom > r.top && chosen.top < r.bottom) }; });
    const rests = async () => { let was; await patiently(async () => { const now = JSON.stringify(await lies()), same = now === was; was = now; return same && !now.includes(':-1'); }, 400); return JSON.parse(was); };
    await page.waitForFunction((id) => document.documentElement.dataset.theme === id && document.querySelector('.shelf.live, .shelf[data-mode]'), theme, { timeout: patient(20000) });
    await page.keyboard.press('Home'); await rests();
    const box = await page.locator('.shelf').boundingBox(); await page.mouse.move(box.x + box.width / 3, box.y + box.height / 2);
    for (let i = 0; i < 12; i++) await page.mouse.wheel(0, 150);
    const was = await rests(); assert.ok(was.scroll > 300 && !was.seen, 'the chosen book is out of sight: ' + JSON.stringify(was));
    const drawn = await page.evaluate(() => window.__drawn), words = JSON.parse(fs.readFileSync(book, 'utf8'));
    fs.writeFileSync(book, JSON.stringify({ ...words, translator: `${words.translator || 'A Reader'} II` }, null, 2));
    await page.waitForFunction((n) => window.__drawn > n, drawn, { timeout: patient(20000) });
    assert.deepEqual(await rests(), was);
  });
  // Each reading takes a while, as on a computer that is busy.
  await runner.check('what comes while all is being read waits for one more reading, and does not ask for one each', async () => {
    let going = 0; const from = readings.length;
    await page.route('**/api/corpus.js*', async (r) => { going++; await new Promise((ok) => setTimeout(ok, 2000)); await r.continue().catch(() => {}); going--; });
    for (const file of books.slice(1, 9)) { fs.writeFileSync(file, JSON.stringify({ ...JSON.parse(fs.readFileSync(file, 'utf8')), translator: 'Another Reader' }, null, 2)); await page.waitForTimeout(350); }
    const all = books.slice(1, 9).map((f) => path.basename(path.dirname(f)));
    await page.waitForFunction((ids) => ids.every((id) => window.ALEXANDRIA.get(id)?.translator === 'Another Reader'), all, { timeout: patient(40000), polling: 200 });
    let quiet = 0; await patiently(async () => (quiet = going ? 0 : quiet + 1) > 8, 100);
    assert.ok(readings.length - from <= 3, `${readings.length - from} readings for eight books that came within three seconds`);
    await page.unroute('**/api/corpus.js*');
  });
  await runner.check('no errors in the page', async () => assert.deepEqual(errors, []));
  await ctx.close();
} finally {
  await browser?.close();
  await srv?.stop(false);
  fs.rmSync(dir, { recursive: true, force: true });
}
process.exit(runner.finish() ? 1 : 0);
