#!/usr/bin/env node
// UI test: in Paper Engine every book in an index of discoveries is a wheel of its chapters. Each is cut as wide as it is long, the
// chapter the passage stands in is filled, what you have read is ruled, the name can be read, and nothing is drawn twice.
import fs from 'node:fs';
import path from 'node:path';
import { authenticateContext, createRunner, launchBrowser, startRealServer } from './ui-harness.mjs';

const runner = createRunner(), same = (a, b, what) => { if (JSON.stringify(a) !== JSON.stringify(b)) throw new Error(`${what}: ${JSON.stringify(a)}, not ${JSON.stringify(b)}`); }, must = (ok, what) => { if (!ok) throw new Error(what); };
let srv = null, browser = null;
try {
  srv = await startRealServer();
  const put = (file, data) => { const at = path.join(srv.archiveDir, file); fs.mkdirSync(path.dirname(at), { recursive: true }); fs.writeFileSync(at, typeof data === 'string' ? data : JSON.stringify(data)); };
  // Four chapters of 100, 300, 400 and 200 letters; the first two are a part, which goes by the text of its first chapter, and the third has headings.
  const long = [100, 300, 400, 200], text = (n) => ({ id: `t-pond-${n}`, workId: 'w-pond', n, label: `Chapter ${n}`, title: `Chapter ${n}`, blocks: [{ id: `t-pond-${n}:1`, type: 'p', text: 'x'.repeat(long[n - 1]) }] });
  const entry = (n, more) => ({ label: `Chapter ${n}`, textId: `t-pond-${n}`, chars: long[n - 1], depth: 0, ...more });
  put('books/w-pond/meta.json', { id: 'w-pond', title: 'The Pond', short: 'The Pond', author: 'A. Nobody', year: 1900, language: 'English', kind: 'prose', status: 'reading', progress: .5, toc: [entry(1, { label: 'Part', chars: 400, children: [entry(1), entry(2)] }), entry(3, { children: [entry(3, { label: 'A heading', chars: 90 })] }), entry(4)] });
  for (const n of [1, 2, 3, 4]) put(`books/w-pond/text/${n}.json`, text(n));
  put('manuscripts/ms-tale/01-one.md', 'word '.repeat(30)); put('manuscripts/ms-tale/02-two.md', 'word '.repeat(10));
  put('manuscripts/ms-tale/manuscript.json', { id: 'ms-tale', title: 'A Tale', kind: 'novel', parts: [], chapters: [{ id: 'ms-tale/01', n: 1, title: 'One', file: '01-one.md' }, { id: 'ms-tale/02', n: 2, title: 'Two', file: '02-two.md' }] });
  const found = (i, status, a, b, agent) => put(`discoveries/d-${i}.json`, { id: `d-${i}`, date: '2026-01-01', agent, title: i < 10 ? `Thought ${i}, with a title that is long enough to stand on three lines` : `Thought ${i}`, kind: 'echo', thesis: 'One is like the other.', explanation: 'It is.', strength: .7, status, nodes: [a, b].map((ref) => ({ ref, quote: 'x'.repeat(20), start: 0, end: 20 })) });
  found(1, 'kept', 't-pond-3:1', 'ms-tale/02', 'claude'); found(2, 'kept', 't-pond-1:1', 'note:Gone.md', 'codex');
  for (let i = 10; i < 90; i++) found(i, 'new', `t-pond-${1 + i % 4}:1`, 't-pond-2:1', 'antigravity');
  browser = await launchBrowser();
  const context = await browser.newContext({ viewport: { width: 1280, height: 800 }, reducedMotion: 'reduce' }); await authenticateContext(context, srv);
  const page = await context.newPage(), errors = []; page.on('pageerror', (e) => errors.push(e.message));
  const open = async (kind) => { await page.goto('about:blank'); await page.goto(`${srv.baseUrl}/ui/index.html?theme=engine&light=day&nohint#discovery/${kind}`); await page.waitForSelector('.pe-book'); };
  const wheels = () => page.evaluate(() => Object.fromEntries([...document.querySelectorAll('.ix-row')].map((r) => [r.dataset.id, [...r.querySelectorAll('.ix-book')].map((b, side) => [...b.querySelectorAll('.pe-book'), ...[...document.querySelectorAll('.pe-book.small')].filter((e) => e.dataset.id === r.dataset.id && e.classList.contains('far') === !!side)].map((e) => ({ ...e.dataset, small: e.classList.contains('small') })))])));

  await runner.check('the chapter of the passage is filled where it is in the book, as wide as it is long', async () => {
    await open('kept'); const w = await wheels();
    same(w['d-1'][0].map((x) => [x.cuts, x.from, x.to, x.agent]), [['4', '144', '288', 'claude']], 'the third of four'); same(w['d-2'][0].map((x) => [x.from, x.to, x.agent]), [['0', '36', 'codex']], 'the first');
    same(w['d-1'][1].map((x) => [x.cuts, x.from, x.to]), [['2', '270', '360']], 'your own draft, by its words'); same(w['d-2'][1], [], 'a note has no chapters, and no wheel');
  });
  await runner.check('it is ruled as far as you have read', async () => {
    same((await wheels())['d-1'].map((x) => x[0].read), ['0.5', '0'], 'read');
    const ends = await page.evaluate(() => { const e = document.querySelector('.ix-row[data-id=d-1] .pe-book .k-hair').getBBox(), c = document.querySelector('.ix-row[data-id=d-1] .pe-book').width.baseVal.value / 2; return e.x >= c - 1 && e.x + e.width > c * 1.6; }); must(ends, 'the ruling is not on the first half of the round');
  });
  const clear = () => page.evaluate(() => {
    const box = (e) => { const r = document.createRange(); r.selectNodeContents(e); return r.getBoundingClientRect(); }, bad = [];
    for (const row of document.querySelectorAll('.ix-row')) for (const [side, name] of [...row.querySelectorAll('.ix-book')].entries()) { const e = name.querySelector('.pe-book') || [...document.querySelectorAll('.pe-book.small')].find((e) => e.dataset.id === row.dataset.id && e.classList.contains('far') === !!side); if (!e) continue;
      const w = e.getBoundingClientRect(), t = [...name.childNodes].filter((n) => n.nodeType === 3).map((n) => { const r = document.createRange(); r.selectNode(n); return r.getBoundingClientRect(); })[0], cx = w.left + w.width / 2, cy = w.top + w.height / 2;
      if (w.left < 0 || w.right > innerWidth) bad.push('outside the window'); if (e.getAttribute('aria-hidden') !== 'true') bad.push('told to a screen reader');
      if (e.classList.contains('small')) { if (t.right > w.left + 1 && t.left < w.right - 1) bad.push('on its name'); if (Math.abs(cy - (row.getBoundingClientRect().top + row.offsetHeight / 2)) > 1) bad.push('not at its row'); } else { if (Math.hypot(Math.max(t.right - cx, cx - t.left), Math.max(t.bottom - cy, cy - t.top)) > w.width / 2 * .78) bad.push('its name does not fit'); if (document.elementFromPoint(cx, cy)?.closest('.pe-book')) bad.push('over its name'); }
      for (const words of row.querySelectorAll('.ix-words bdi, .ix-title')) { const b = box(words), seen = words.closest('.ix-words')?.getBoundingClientRect() || b; if (seen.left < w.right - 1 && seen.right > w.left + 1 && b.left < w.right - 1 && b.right > w.left + 1 && b.top < w.bottom && b.bottom > w.top) bad.push('on the words'); } }
    return bad;
  });
  await runner.check('no wheel lies on a word or leaves the window, at any size', async () => {
    for (const [width, height] of [[1280, 800], [1920, 1080], [900, 700], [700, 800]]) { await page.setViewportSize({ width, height }); await page.evaluate(() => new Promise((go) => setTimeout(go, 150))); same(await clear(), [], `kept, ${width}`); must(await page.locator('.pe-book').count() === 3, 'wheels'); if (width === 1280) must(await page.locator('.pe-book:not(.small)').count() === 3, 'large ones'); }
    await page.setViewportSize({ width: 1280, height: 800 });
  });
  await runner.check('in a long list each row in sight has its two, small, also after scrolling, and none twice', async () => {
    await open('new'); same(await clear(), [], 'new');
    for (const top of [0, 900, 2400, 0]) { await page.evaluate((y) => { document.querySelector('.ix-view').scrollTop = y; }, top); await page.evaluate(() => new Promise((go) => setTimeout(go, 250))); const w = await wheels(); must(Object.keys(w).length > 8, 'rows'); for (const [id, [l, r]] of Object.entries(w)) { must(l.length === 1 && r.length === 1 && l[0].small, `${id} at ${top}`); same(l[0].from, ['0', '36', '144', '288'][id.slice(2) % 4], id); } }
  });
  await runner.check('what you look for has its own wheels at its rows, and nothing is drawn again for rows that were in sight', async () => {
    await page.locator('.ix-find').fill('Thought 3'); await page.waitForFunction(() => document.querySelectorAll('.ix-row').length < 12); await page.waitForTimeout(300); same(await clear(), [], 'found'); const n = await page.locator('.ix-row').count(); same(await page.locator('.pe-book').count(), 2 * n, 'wheels');
    await page.locator('.ix-find').fill(''); await page.waitForFunction(() => document.querySelectorAll('.ix-row').length > 12); await page.waitForTimeout(300); same(await clear(), [], 'all again');
    const drawn = () => page.evaluate(() => window.canvases ??= (() => { const make = document.createElement.bind(document); let n = 0; document.createElement = (t, ...x) => { if (t === 'canvas' || t === 'img') n++; return make(t, ...x); }; return () => n; })()).then(() => page.evaluate(() => canvases()));
    const go = async () => { for (const top of [0, 1200, 2400, 1200, 0]) { await page.evaluate((y) => { document.querySelector('.ix-view').scrollTop = y; }, top); await page.waitForTimeout(200); } }; await go(); const was = await drawn(); await go(); same(await drawn(), was, 'pictures made');
  });
  await runner.check('they go with the theme and with the page', async () => {
    await page.evaluate(() => AX.userSetTheme('mordant')); await page.waitForFunction(() => document.documentElement.dataset.theme === 'mordant' && document.querySelector('.ix-row') && !document.querySelector('.pe-book'), null, { timeout: 5000 });
    await page.evaluate(() => { document.querySelector('.ix-view').scrollTop = 500; }); await page.waitForTimeout(150); same(await page.locator('.pe-book').count(), 0, 'after scrolling there');
    await page.evaluate(() => AX.userSetTheme('engine')); await page.waitForSelector('.pe-book'); await page.evaluate(() => AX.go('#library')); await page.waitForSelector('.st-book'); await page.evaluate(() => AX.go('#discovery/kept')); await page.waitForSelector('.pe-book'); same(await page.locator('.pe-book').count(), 3, 'when you come back');
  });
  same(errors, [], 'errors');
} catch (e) { await runner.check('the suite ran', () => { throw e; }); } finally { await browser?.close(); await srv?.stop(); }
process.exit(runner.finish() ? 1 : 0);
