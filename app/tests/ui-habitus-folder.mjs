#!/usr/bin/env node
// Habitus: the colony beside a folder has a polyp for each note of the list, in its order, as long as the note, with an arm for each link.
import fs from 'node:fs';
import path from 'node:path';
import { authenticateContext, createRunner, launchBrowser, startRealServer } from './ui-harness.mjs';
import { grown, length, polyp, stock } from '../ui/themes/habitus/polyps.js';

const runner = createRunner(), ok = (cond, msg) => { if (!cond) throw new Error(msg); }, shapes = (svg) => svg.match(/[Mm][-\d.]+ [-\d.]+L/g)?.length || 0;

await runner.check('each has a place of its own, in sight, and the first of the list is at the top', () => {
  for (const [w, h, u] of [[190, 480, 1], [290, 700, 1], [420, 1040, 1.2]]) for (const n of [1, 2, 6, 13, 14, 40, 100, 400]) {
    const G = grown(n, { w, h, u }); ok(G.at.length === n && G.at.every((o, i) => o.i === i), `${n}: not one for each, in order`);
    for (const o of G.at) ok(o.x > 0 && o.x < w && o.y > 0 && o.y < h && o.room > 0, `${n} in ${w}×${h}: one is out of sight`);
    ok(new Set(G.at.map((o) => o.x.toFixed(1) + ' ' + o.y.toFixed(1))).size === n, `${n}: two in one place`); if (n > 1) ok(G.at[0].y < G.at.at(-1).y, `${n}: the last is above the first`); ok(!/NaN|undefined|Infinity/.test(stock(G, { w, h, u })), 'a hole in the stem');
  }
});
await runner.check('a longer note is longer, and an arm more for each link', () => {
  ok(length(900, 900) === 1 && length(900, 900) > length(300, 900) && length(300, 900) > length(10, 900), 'length');
  for (const high of [15, 120]) { const at = (links, words = 50) => polyp({ id: 'a', words, links }, high); for (const l of [0, 1, 2, 9, 60]) ok(!/NaN|undefined|Infinity/.test(at(l)), 'a hole in one'); for (let l = 1; l < 9; l++) ok(shapes(at(l + 1)) > shapes(at(l)), `${l + 1} links look like ${l}`); ok(at(0) !== at(1) && shapes(at(0, 0)) < shapes(at(0)), 'an empty note looks like one with words'); }
});

const srv = await startRealServer(), browser = await launchBrowser(), errors = [];
try {
  const notes = path.join(srv.archiveDir, 'memory/notes'), put = (p, text, ago) => { const at = path.join(notes, p); fs.mkdirSync(path.dirname(at), { recursive: true }); fs.writeFileSync(at, text); const t = new Date(Date.now() - ago * 864e5); fs.utimesSync(at, t, t); };
  put('Tide/Long é.md', 'Water. '.repeat(400) + '[[Short]] [[Middle]] [[Other]]\n', 1); put('Tide/Short.md', 'Water.\n', 2); put('Tide/Middle.md', 'Water. '.repeat(90) + '[[Short]]\n', 3); put('Tide/Under/Other.md', 'Water, water.\n', 4); put('Rock/Alone.md', 'Stone.\n', 5);
  const context = await browser.newContext({ viewport: { width: 1280, height: 800 }, reducedMotion: 'reduce' }); await authenticateContext(context, srv);
  const page = await context.newPage(); page.on('pageerror', (e) => errors.push(e.message));
  const open = async (theme = 'habitus', folder = 'Tide') => { await page.goto('about:blank'); await page.goto(`${srv.baseUrl}/ui/index.html?theme=${theme}&light=day&nohint#human-memory/f/${folder}`, { waitUntil: 'load' }); await page.waitForSelector('a.fp-row'); };
  const scales = () => page.locator('.hb-colony g').evaluateAll((all) => Object.fromEntries(all.map((g) => [g.dataset.at, +/scale\(([\d.]+)/.exec(g.getAttribute('transform'))[1]])));
  await runner.check('one for each row, as long as its note is', async () => {
    await open(); await page.waitForSelector('.hb-colony g'); const rows = await page.locator('a.fp-row b').allTextContents(), at = await scales(); ok(rows.join() === 'Long é,Short,Middle' && Object.keys(at).length === 3, `${rows.length} rows, ${Object.keys(at).length} polyps`);
    const of = (name) => at[rows.findIndex((r) => r.includes(name))] / (rows[0].includes(name) ? 112 / 146 : 1); ok(of('Middle') > of('Short') && of('Long') > of('Middle'), JSON.stringify([rows, at]));
    const arms = (n) => page.locator(`.hb-colony g[data-at="${n}"]`).evaluate((g) => g.innerHTML.length); ok(await arms(rows.findIndex((r) => r.includes('Long'))) > await arms(rows.findIndex((r) => r.includes('Short'))), 'links are not seen');
  });
  await runner.check('the one you point at, or come to by keyboard, is marked', async () => {
    for (const i of [2, 0]) { await page.locator('a.fp-row').nth(i).hover(); await page.waitForSelector(`.hb-colony g.is-at[data-at="${i}"]`, { state: 'attached' }); ok(await page.locator('.hb-colony g.is-at').count() === 1, 'more than one is marked'); }
    await page.locator('a.fp-row').nth(1).focus(); await page.waitForSelector('.hb-colony g.is-at[data-at="1"]', { state: 'attached' });
  });
  await runner.check('it is out of the way of hand and ear, and of the words', async () => {
    const it = await page.evaluate(() => { const g = document.querySelector('.hb-colony'), a = g.getBoundingClientRect(), b = document.querySelector('.nt-leaf').getBoundingClientRect(); return { ear: g.getAttribute('aria-hidden'), hand: getComputedStyle(g).pointerEvents, clear: a.left > b.right, wide: document.documentElement.scrollWidth <= innerWidth }; });
    ok(it.ear === 'true' && it.hand === 'none' && it.clear && it.wide, JSON.stringify(it));
  });
  await runner.check('a note that another program makes longer, with more links, grows where it stands', async () => {
    await page.mouse.move(5, 5); const rows = await page.locator('a.fp-row b').allTextContents(), n = rows.indexOf('Short'), was = (await scales())[n], drawn = () => page.locator(`.hb-colony g[data-at="${n}"]`).evaluate((g) => g.innerHTML.length), size = await drawn();
    put('Tide/Short.md', 'Water. '.repeat(300) + '[[Middle]] [[Other]] [[Alone]]\n', 2); await page.waitForFunction(([n, was]) => +/scale\(([\d.]+)/.exec(document.querySelector(`.hb-colony g[data-at="${n}"]`)?.getAttribute('transform') || '')?.[1] > was * 1.1, [n, was], { timeout: 15000 });
    ok((await page.locator('a.fp-row b').allTextContents()).join() === rows.join(), 'the list is in another order'); ok(await drawn() > size, 'its links are not seen');
  });
  await runner.check('a window too low for it has none, and it comes back with the room', async () => { await page.setViewportSize({ width: 1280, height: 330 }); await page.waitForFunction(() => !document.querySelector('.hb-colony g')); await page.setViewportSize({ width: 1280, height: 800 }); await page.waitForSelector('.hb-colony g', { state: 'attached' }); });
  await runner.check('an answer that fails once is asked for again', async () => {
    let failed = 0; await page.route('**/api/notes/rows', (r) => (failed++ ? r.continue() : r.fulfill({ status: 500, json: { error: 'busy' } }))); await open(); await page.waitForSelector('.hb-colony g', { state: 'attached', timeout: 8000 }); ok(failed === 2, `asked ${failed} times`); await page.unroute('**/api/notes/rows');
  });
  await runner.check('a subfolder has its own colony when opened', async () => {
    const link = page.locator('.fp-dir');
    ok(await link.textContent() === 'Under1 note', 'one note in Under');
    await link.click();
    await page.waitForSelector('.fp[data-held="folder Tide/Under"] a.fp-row');
    await page.waitForFunction(() => document.querySelectorAll('.hb-colony g').length === 1);
    ok(await page.locator('a.fp-row b').textContent() === 'Other', 'only Other is in Under');
    await open(); await page.waitForSelector('.hb-colony g');
  });
  await runner.check('another folder has another colony, and there is only one', async () => { await page.evaluate(() => { location.hash = '#human-memory/f/Rock'; }); await page.waitForFunction(() => document.querySelectorAll('.hb-colony').length === 1 && document.querySelectorAll('.hb-colony g').length === 1); });
  await runner.check('no other theme and no small window has it', async () => {
    await page.setViewportSize({ width: 700, height: 800 }); await open(); await page.waitForTimeout(400); ok(!(await page.locator('.hb-colony').isVisible()), 'in a small window');
    await page.setViewportSize({ width: 1280, height: 800 }); await page.waitForSelector('.hb-colony g'); await open('mordant'); ok(!(await page.locator('.hb-colony').count()), 'in Mordant');
  });
  await runner.check('no page threw an error', async () => ok(!errors.length, errors.join('; ')));
} finally { await browser.close(); await srv.stop(); }
process.exit(runner.finish() ? 1 : 0);
