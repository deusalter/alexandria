#!/usr/bin/env node
// UI test: in Paper Engine every wheel beside an index of discoveries stands at its own row: however many there are, with short and
// long titles, at any size of the window, after a resize, and after a search. And they go with the theme, also when the next one is slow.
import fs from 'node:fs';
import path from 'node:path';
import { authenticateContext, createRunner, launchBrowser, startRealServer, waitForCondition } from './ui-harness.mjs';

const runner = createRunner(), same = (a, b, what) => { if (JSON.stringify(a) !== JSON.stringify(b)) throw new Error(`${what}: ${JSON.stringify(a)}, not ${JSON.stringify(b)}`); };
const LONG = 'What the sea keeps and what the pond gives back again', LONGER = 'What the sea keeps, what the pond gives back again, and what neither of the two has ever told anybody', SIZES = [[1280, 700], [1280, 800], [1920, 1080]];
let srv = null, browser = null;
try {
  srv = await startRealServer();
  const put = (file, data) => { const at = path.join(srv.archiveDir, file); fs.mkdirSync(path.dirname(at), { recursive: true }); fs.writeFileSync(at, JSON.stringify(data)); };
  put('books/w-pond/meta.json', { id: 'w-pond', title: 'The Pond', short: 'The Pond', author: 'A. Nobody', year: 1900, language: 'English', kind: 'prose', status: 'reading', toc: [1, 2, 3, 4].map((n) => ({ label: `Chapter ${n}`, textId: `t-pond-${n}`, chars: 100 * n, depth: 0 })) });
  for (const n of [1, 2, 3, 4]) put(`books/w-pond/text/${n}.json`, { id: `t-pond-${n}`, workId: 'w-pond', n, label: `Chapter ${n}`, title: `Chapter ${n}`, blocks: [{ id: `t-pond-${n}:1`, type: 'p', text: 'x'.repeat(100 * n) }] });
  /** n kept discoveries; the one that stands first has this title. */
  const keep = (n, title) => { fs.rmSync(path.join(srv.archiveDir, 'discoveries'), { recursive: true, force: true }); for (let i = 1; i <= n; i++) put(`discoveries/d-${i}.json`, { id: `d-${i}`, date: '2026-01-01', agent: 'claude', title: i === n ? title : `Thought ${i}`, kind: 'echo', thesis: 'One is like the other.', explanation: 'It is.', strength: .7, status: 'kept', nodes: [1 + i % 4, 1 + i % 3].map((c) => ({ ref: `t-pond-${c}:1`, quote: 'x'.repeat(20), start: 0, end: 20 })) }); };
  browser = await launchBrowser();
  const context = await browser.newContext({ viewport: { width: 1280, height: 800 }, reducedMotion: 'reduce' }); await authenticateContext(context, srv);
  const page = await context.newPage(), errors = []; page.on('pageerror', (e) => errors.push(e.message));
  const title = () => page.evaluate(() => document.querySelector('.ix-row .ix-title')?.textContent), rows = () => page.locator('.ix-row').count();
  const open = (n, first) => waitForCondition(async () => { await page.goto('about:blank'); await page.goto(`${srv.baseUrl}/ui/index.html?theme=engine&light=day&nohint#discovery/kept`); await page.waitForSelector('.pe-book'); await page.waitForTimeout(150); const all = await page.evaluate(() => document.querySelector('.ix-body').offsetHeight / document.querySelector('.ix-row').offsetHeight); return Math.round(all) === n && await title() === first; }, `the index does not have ${n}`, 20000);
  /** Every row in sight has a wheel on either side, whose middle is at the middle of the row: what is wrong with them, or nothing. */
  const wrong = () => page.evaluate(() => {
    const mid = (e) => { const b = e.getBoundingClientRect(); return b.top + b.height / 2; }, view = document.querySelector('.ix-view').getBoundingClientRect(), all = [...document.querySelectorAll('.pe-book')], bad = [];
    for (const row of document.querySelectorAll('.ix-row')) { const b = row.getBoundingClientRect(), at = mid(row); if (b.bottom < view.top || b.top > view.bottom) continue;
      const own = all.filter((e) => e.closest('.ix-row') === row || e.dataset.id === row.dataset.id), near = all.filter((e) => Math.abs(mid(e) - at) < 1.5); if (own.length !== 2) bad.push(`${row.dataset.id} has ${own.length}`); else if (near.length !== 2 || own.some((e) => !near.includes(e))) bad.push(`${row.dataset.id}: ${own.map((e) => Math.round(mid(e) - at))} px off`); }
    return bad.slice(0, 4);
  });
  const settled = () => page.evaluate(() => new Promise((go) => setTimeout(go, 220)));

  for (const n of [1, 2, 3, 4, 5, 80]) await runner.check(`${n}: each wheel is at its row, with short and long titles, at three sizes, also after the window changed`, async () => {
    const bad = [];
    for (const first of ['A thought', LONG, LONGER]) {
      keep(n, first); await page.setViewportSize({ width: 1280, height: 800 }); await open(n, first);
      for (const [width, height] of [...SIZES, SIZES[0]]) { await page.setViewportSize({ width, height }); await settled(); const w = await wrong(); if (w.length) bad.push(`${width}×${height}, “${first.slice(0, 12)}…” of ${first.length}: ${w}`); }
      await page.reload(); await page.waitForSelector('.pe-book'); await settled(); const w = await wrong(); if (w.length) bad.push(`opened at 1280×700, title of ${first.length}: ${w}`);
    }
    same(bad, [], 'not at their rows');
  });
  await runner.check('after a search that found nothing, one that found some, and none, each row has its wheels', async () => {
    await page.setViewportSize({ width: 1280, height: 800 }); keep(80, 'A thought'); await open(80, 'A thought'); const all = await rows();
    for (const [words, some] of [['zzz', 0], ['', all], ['Thought 7', 11], ['Thought 7z', 0], ['Thought 7', 11], ['Thought 72', 1], ['', all]]) { await page.locator('.ix-find').fill(words); await waitForCondition(async () => await rows() === some, `“${words}”`, 4000); await settled(); same(await wrong(), [], `“${words}”`); same(await page.evaluate(() => [...document.querySelectorAll('.pe-book')].filter((e) => !document.querySelector(`.ix-row[data-id="${e.dataset.id}"]`)).length), 0, `wheels without a row, “${words}”`); }
    for (const top of [1500, 4000, 0]) { await page.evaluate((y) => { document.querySelector('.ix-view').scrollTop = y; }, top); await settled(); same(await wrong(), [], 'scrolled to ' + top); }
  });
  await runner.check('while you type in Find they go with the theme, also when the sheet of the next one is slow, and come back', async () => {
    await page.route('**/themes/tacet/theme.css*', async (r) => { await new Promise((go) => setTimeout(go, 2500)); await r.continue(); }); await open(80, 'A thought');
    await page.locator('.ix-find').focus(); same(await page.evaluate(() => { AX.userSetTheme('tacet'); return new Promise((go) => setTimeout(() => go(document.documentElement.dataset.theme), 50)); }), 'engine', 'the theme while its sheet is on its way'); await page.waitForFunction(() => document.documentElement.dataset.theme === 'tacet'); await settled();
    same(await page.evaluate(() => [document.activeElement.className, document.querySelectorAll('.pe-book').length]), ['ix-find', 0], 'the keyboard, and wheels in Tacet');
    await page.evaluate(() => { AX.userSetTheme('engine'); }); await page.waitForSelector('.pe-book'); await settled(); same(await wrong(), [], 'back');
  });
  same(errors, [], 'errors');
} catch (e) { await runner.check('the suite ran', () => { throw e; }); } finally { await browser?.close(); await srv?.stop(); }
process.exit(runner.finish() ? 1 : 0);
