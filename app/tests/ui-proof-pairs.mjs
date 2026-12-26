#!/usr/bin/env node
// UI test: in Progressive Proof every discovery of a list wears its two books, the one in blue and the other in vermilion, and the one
// lies as far over the other as the agent was sure.
import fs from 'node:fs';
import path from 'node:path';
import { authenticateContext, createRunner, createSampleEpub, launchBrowser, startRealServer, waitForCondition } from './ui-harness.mjs';

const runner = createRunner(), same = (a, b, what) => { if (JSON.stringify(a) !== JSON.stringify(b)) throw new Error(`${what}: ${JSON.stringify(a)}, not ${JSON.stringify(b)}`); }, must = (ok, what) => { if (!ok) throw new Error(what); };
let srv = null, browser = null, shut = false;
try {
  srv = await startRealServer(); const ids = [];
  for (const [title, author] of [['Letters from the Salt Marsh', 'Thomas Aldridge'], ['The Lighthouse Log', 'Ann Reyes']]) {
    const res = await fetch(srv.baseUrl + '/api/import', { method: 'POST', headers: { ...srv.headers, 'content-type': 'application/epub+zip', 'x-filename': 'book.epub' }, body: createSampleEpub({ title, author, year: '1908', chapters: [{ title: 'One', body: ['Every coast begins with a benchmark cut into stone above the highest tide.', 'The surveyors measured twice before trusting a single sounding.'] }] }) });
    const said = await res.json(); if (!res.ok) throw new Error(JSON.stringify(said)); ids.push(said.workId || said.work?.id);
  }
  const archive = await (await fetch(srv.baseUrl + '/api/archive', { headers: srv.headers })).json().catch(() => ({})), texts = ids.map((id) => (archive.texts || []).find((t) => t.workId === id)?.id || `t-${id.slice(2)}-1`);
  const put = (n, strength, status, refs, title = `Thought ${n} about a tide`) => { const at = path.join(srv.archiveDir, 'discoveries', `d-${String(n).padStart(3, '0')}.json`); fs.mkdirSync(path.dirname(at), { recursive: true }); fs.writeFileSync(at, JSON.stringify({ id: `d-${String(n).padStart(3, '0')}`, date: '2026-01-0' + (n % 9 + 1), agent: 'claude', title, kind: 'parallel', thesis: 'They meet.', explanation: 'They meet.', strength, status, wrongIf: '', nodes: refs.map((ref) => ({ ref, quote: 'Every coast begins with a benchmark' })), motifs: [], answers: [] })); };
  const pair = texts.map((t) => t + ':1'); put(1, .9, 'kept', pair); put(2, .7, 'kept', pair); put(3, .5, 'kept', [...pair].reverse());
  for (let n = 10; n < 60; n++) put(n, [.9, .7, .5][n % 3], 'dismissed', pair);
  browser = await launchBrowser();
  const context = await browser.newContext({ viewport: { width: 1280, height: 800 }, reducedMotion: 'reduce' }); await authenticateContext(context, srv);
  const page = await context.newPage(), errors = [], asked = []; page.on('pageerror', (e) => errors.push(e.message)); page.on('request', (r) => asked.push(r.url()));
  const open = async (kind, theme = 'proof') => { await page.goto('about:blank'); asked.length = 0; await page.goto(`${srv.baseUrl}/ui/index.html?theme=${theme}&light=day&nohint#discovery/${kind}`); await page.waitForSelector('.ix-row'); };
  /** Of each sheet: how far the plates lie over each other by where their inks begin and end, and what is printed at the two edges. */
  const sheets = () => page.evaluate(() => Object.fromEntries([...document.querySelectorAll('.ix-body > .ix-row')].map((row) => { const c = row.querySelector('.p-two'); if (!c) return [row.dataset.id, null];
    const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data, kind = (x, y) => { const i = (y * c.width + x) * 4; return !d[i + 3] ? '' : d[i] > 150 && d[i + 2] < 90 ? 'red' : d[i + 2] > 150 ? 'blue' : 'both'; }, at = { blue: [], red: [], both: [] };
    for (let y = 0; y < c.height; y++) for (let x = 0; x < c.width; x++) { const k = kind(x, y); if (k) at[k].push(x); }
    const blue = Math.max(...at.blue, ...at.both) + 1, red = Math.min(...at.red, ...at.both); return [row.dataset.id, { over: +((blue - red) / blue).toFixed(1), left: at.red.filter((x) => x < red + 1).length === 0 || red > 0, both: at.both.length }]; })));

  await runner.check('the surer the agent was, the further the one book lies over the other', async () => {
    await open('kept'); await page.waitForFunction(() => document.querySelectorAll('.p-two[data-printed]').length === 3); const all = await sheets();
    must(Math.abs(all['d-001'].over - .75) < .11 && Math.abs(all['d-002'].over - .5) < .11 && Math.abs(all['d-003'].over - .25) < .11, JSON.stringify(all)); must(all['d-001'].both > all['d-003'].both, 'where both inks lie ' + JSON.stringify(all));
  });
  await runner.check('the same two books the other way round have the other inks', async () => {
    const half = (id) => page.evaluate((id) => { const c = document.querySelector(`[data-id="${id}"] .p-two`), d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data, out = []; for (let y = 0; y < 70; y += 1) for (let x = 0; x < 9; x++) out.push(d[(y * c.width + x) * 4 + 3] ? 1 : 0); return out.join(''); }, id);
    same(await half('d-001') === await half('d-002'), true, 'the first book is another sheet'); same(await half('d-001') === await half('d-003'), false, 'another first book is the same sheet');
  });
  await runner.check('a sheet lies over no word, is not read aloud, and no title is cut', async () => {
    for (const [width, height] of [[700, 800], [1280, 800], [1920, 1080]]) for (const kind of ['kept', 'dismissed']) {
      await page.setViewportSize({ width, height }); await open(kind); const long = width < 1100 && kind === 'dismissed'; if (long) await page.waitForTimeout(700); else await page.waitForSelector('.p-two[data-printed]');
      const bad = await page.evaluate(() => { const box = (e) => e.getBoundingClientRect(), rows = [...document.querySelectorAll('.ix-body > .ix-row')]; for (const row of rows) { const c = row.querySelector('.p-two'), r = document.createRange(), t = row.querySelector('.ix-title'); if (!c) { if (innerWidth < 1100) continue; return 'no sheet'; } const s = box(c); if (c.getAttribute('aria-hidden') !== 'true') return 'it is read aloud'; r.selectNodeContents(t); r.setStartAfter(c);
        for (const w of [box(r), ...[...row.querySelectorAll('.ix-words, .ix-book')].map(box)]) if (w.width && s.left < w.right - 1 && w.left < s.right - 1 && s.top < w.bottom - 1 && w.top < s.bottom - 1) return 'it lies over a word'; const R = box(row); if (s.top < R.top - 1 || s.bottom > R.bottom + 1 || box(r).bottom > R.bottom + 1 || box(r).top < R.top - 1) return 'it leaves its row'; } return ''; });
      same(bad, '', `${kind}, ${width}×${height}`);
    }
    await page.setViewportSize({ width: 1280, height: 800 });
  });
  await runner.check('along a long list each has its sheet, and the discoveries are asked for once more only', async () => {
    await open('dismissed'); await page.waitForSelector('.p-two'); for (const top of [900, 2000, 9999]) { await page.evaluate((y) => { document.querySelector('.ix-view').scrollTop = y; }, top); await waitForCondition(async () => page.evaluate(() => [...document.querySelectorAll('.ix-body > .ix-row')].every((r) => r.querySelector('.p-two[data-printed]'))), 'rows without a sheet', 3000); }
    const all = asked.filter((u) => /\/api\/discoveries\?/.test(u)); must(all.length <= 3, `asked ${all.length} times`); // by the page, by its sheets, and once more when the archive says meanwhile that it changed
  });
  await runner.check('three with ordinary titles stand whole on the page, as they do without sheets', async () => {
    const names = ['What the surveyor measures and the reader forgets', 'A debt to the dead that no one living can repay', 'Every coast is longer than the chart that shows it']; names.forEach((t, i) => put(100 + i, [.9, .7, .5][i], 'contested', pair, t));
    for (const [width, height] of [[1280, 800], [1280, 700], [1920, 1080]]) { await page.setViewportSize({ width, height }); await open('contested', 'mordant'); const before = await page.locator('.ix.few').count(); await open('contested'); await page.waitForTimeout(900);
      const [few, sheets] = [await page.locator('.ix.few').count(), await page.locator('.p-two[data-printed]').count()]; must(few >= before, `${width}×${height}: they are cut to a line each`); if (height > 700) same([few, sheets], [1, 3], `${width}×${height}, whole and with sheets`); }
    await page.setViewportSize({ width: 1280, height: 800 });
  });
  await runner.check('a list that is drawn afresh has its sheets at once, and one failure does not take them away', async () => {
    let fail = true; await page.route('**/api/discoveries?*', (r) => fail && shut ? r.abort() : r.continue());
    shut = false; await open('kept'); await page.waitForSelector('.p-two[data-printed]');
    shut = true; // from now on nothing can be read again
    const bare = await page.evaluate(async () => { const { redraw } = await import('/ui/js/router.js'), was = document.querySelector('.ix-row'); redraw(); let without = 0; for (let i = 0; i < 40; i++) { await new Promise(requestAnimationFrame); const rows = [...document.querySelectorAll('.ix-body > .ix-row')]; if (rows.length && rows.some((r) => !r.querySelector('.p-two[data-printed]'))) without++; } return [without, was.isConnected]; }); same(bare, [0, false], 'frames without sheets, and whether it is the old list');
    fail = false; await page.unroute('**/api/discoveries?*');
    let n = 0; await page.route('**/api/discoveries?*', (r) => ++n === 2 ? r.abort() : r.continue()); await open('kept'); await waitForCondition(async () => await page.locator('.p-two[data-printed]').count() === 3, 'no sheets after one failure', 8000); must(n >= 2, 'it was asked once'); await page.unroute('**/api/discoveries?*');
  });
  await runner.check('a list you leave before its sheets are printed has them when you come back', async () => {
    await page.addInitScript(() => { window.requestIdleCallback = (f) => setTimeout(() => f({ timeRemaining: () => 0 }), 60); }); // a slow computer
    await open('kept'); await page.waitForSelector('.p-two:not([data-printed])', { state: 'attached' }); const go = (kind) => page.evaluate((k) => { location.hash = '#discovery/' + k; }, kind);
    await go('contested'); await page.waitForFunction(() => document.querySelector('.ix-row') && !document.querySelector('.ix-row[data-id="d-001"]')); await go('kept'); await page.waitForSelector('.ix-row[data-id="d-001"]');
    await waitForCondition(async () => await page.locator('.p-two[data-printed]').count() === 3, 'they stay blank', 12000);
  });
  await runner.check('it changes with the light, and goes with the theme', async () => {
    await open('kept'); await page.waitForSelector('.p-two'); const ink = () => page.evaluate(() => { const c = document.querySelector('.p-two'), d = c?.getContext('2d').getImageData(0, 0, c.width, c.height).data; for (let i = 0; d && i < d.length; i += 4) if (d[i + 3]) return [...d.slice(i, i + 3)].join(); return ''; }), day = await ink();
    await page.keyboard.press('d'); await waitForCondition(async () => { const n = await ink(); return n && n !== day; }, 'the ink of the day by night', 5000);
    await open('kept'); await page.waitForSelector('.p-two'); await page.keyboard.press('t'); await page.waitForFunction(() => document.documentElement.dataset.theme !== 'proof' && document.querySelector('.ix-row')); await waitForCondition(async () => await page.locator('.p-two').count() === 0, 'it outlasts the theme', 3000);
  });
  same(errors, [], 'errors');
} catch (e) { await runner.check('the suite ran', () => { throw e; }); } finally { await browser?.close(); await srv?.stop(); }
process.exit(runner.finish() ? 1 : 0);
