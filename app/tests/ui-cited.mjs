#!/usr/bin/env node
// What three themes draw on the page of your sources (ui/js/cited.js): Habitus the tree they grow on, Lucubration the shadows they
// throw, Tacet the years between them as bars of rest. Each says what is so, lies on no word, and is gone with its theme.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { authenticateContext, createRunner, createSampleEpub, importEpubApi, launchBrowser, patient, startRealServer } from './ui-harness.mjs';

const ok = (yes, what) => { if (!yes) throw new Error(what); }, equal = (a, b, what = '') => ok(JSON.stringify(a) === JSON.stringify(b), `${what}: ${JSON.stringify(a)}, not ${JSON.stringify(b)}`), dir = fs.mkdtempSync(path.join(os.tmpdir(), 'alex-cited-')), at = path.join(dir, 'scholar', 'sources'), THREE = ['habitus', 'lucubration', 'tacet'], NOW = new Date().getFullYear();
const source = (id, family, year, more = {}) => fs.writeFileSync(path.join(at, id + '.json'), JSON.stringify({ id, type: 'book', title: 'On ' + id, author: [{ family, given: 'A.' }], ...(year && { issued: { 'date-parts': [[year]] } }), publisher: 'Pike', 'publisher-place': 'Hull', ...more }));
const runner = createRunner(), [srv, browser] = await Promise.all([startRealServer({ archiveDir: dir, keepArchive: true }), launchBrowser()]), errors = [];
const { work } = await importEpubApi(srv.baseUrl, createSampleEpub({ title: 'A Long Walk', author: 'Ann Pell', chapters: [{ title: 'The Road', body: ['We went along the shore, past the boats and the nets.'] }] }), 'walk.epub'); fs.mkdirSync(at, { recursive: true });
const some = () => { for (const f of fs.readdirSync(at)) fs.rmSync(path.join(at, f)); source('ebb', 'Ash', -370); source('flood', 'Birch', 1800, { 'x-alexandria': { workId: work.id } }); source('slack', 'Cole', 1802); source('neap', 'Dale', 1802); source('spring', 'Elm', null); };
const open = async (theme, [width, height] = [1920, 1080], light = 'day') => { const c = await browser.newContext({ viewport: { width, height }, reducedMotion: 'reduce' }); await authenticateContext(c, srv); const p = await c.newPage(); p.setDefaultTimeout(patient(15000)); p.on('pageerror', (e) => errors.push(e.message)); await p.goto(`${srv.baseUrl}/ui/index.html?fresh&theme=${theme}&light=${light}&nohint#sources`); await p.waitForSelector('.sources .src.one'); return p; };
const drawn = async (p, under) => { await p.waitForFunction((under) => { const el = document.querySelector('.src-drawn'); return el?.firstChild && (under == null || el.dataset.under === String(under)) && (el.querySelector('.hb-stem') || el.dataset.long || el.dataset.rests != null); }, under); await p.evaluate(() => new Promise((go) => requestAnimationFrame(() => requestAnimationFrame(go)))); };
/** What of the page it lies on, whether the list scrolls, and whether the page does. */
const over = (p) => p.evaluate(() => { const box = (e) => e.getBoundingClientRect(), b = box(document.querySelector('.src-drawn')), list = document.querySelector('.sources .pp-list'); return { on: [...document.querySelectorAll('.src-side > *, .sources .pp-list, .src-open')].filter((e) => { const a = box(e); return a.width && a.height && a.right > b.left + 1 && a.left < b.right - 1 && a.bottom > b.top + 1 && a.top < b.bottom - 1; }).map((e) => e.className), scrolls: list.scrollHeight - list.clientHeight, page: document.querySelector('.page').scrollHeight - document.querySelector('.page').clientHeight, hidden: document.querySelector('.src-drawn').getAttribute('aria-hidden'), words: [...document.querySelectorAll('.src-drawn text')].map((t) => t.textContent).join('') }; });

some();
await runner.check('Tacet counts the years between your sources in bars of rest, and the last rest lasts until today', async () => {
  const p = await open('tacet'); await drawn(p, true); const d = await p.evaluate(() => ({ ...document.querySelector('.src-drawn').dataset })); equal(d.notes, '-370 1800 1802 1802', 'a note for each that has a year'); equal(d.rests, `${370 + 1800 - 1 - 1} 1 ${NOW - 1802}`, 'the rests');
});
await runner.check('in Habitus each source leaves the stem at its year, and only a book you have is more than dots', async () => {
  const p = await open('habitus'); await drawn(p, true); const tips = await p.evaluate(() => [...document.querySelectorAll('.hb-stem [data-year]')].map((g) => ({ year: +g.dataset.year, x: +g.dataset.x, have: g.dataset.have, dots: !g.querySelector('.hb-k') }))); equal(tips.map((t) => [t.year, t.have, t.dots]), [[-370, 'false', true], [1800, 'true', false], [1802, 'false', true], [1802, 'false', true]], 'the tips');
  const [a, b, c] = tips; ok(Math.abs((c.x - b.x) / (b.x - a.x) - 2 / 2169) < .001, 'as far along as they are apart'); equal(c.x, tips[3].x, 'one year, one place');
  await p.focus('.pp-find'); await p.keyboard.press('ArrowDown'); await p.waitForFunction(() => document.querySelector('.hb-stem [data-year].is-at')); const row = await p.textContent('.src[aria-selected=true] .src-when'); equal(await p.evaluate(() => [...document.querySelectorAll('.hb-stem [data-year].is-at')].map((g) => +g.dataset.year)), [/BC/.test(row) ? -parseInt(row, 10) : +row], 'the chosen one');
});
await runner.check('in Lucubration the older source has the longer shadow, by day and by night', async () => {
  for (const light of ['day', 'night']) { const p = await open('lucubration', undefined, light); await drawn(p, true); const [a, b, c, d] = await p.evaluate(() => document.querySelector('.src-drawn').dataset.long.split(' ').map(Number)); ok(a > 2 * b && b > c && c === d && d > 0, [light, a, b, c, d].join(' ')); }
});
await Promise.all(THREE.map((theme) => runner.check(`${theme}: it lies on no word, under a short list and beside a long one, also while an entry is open`, async () => {
  for (const size of [[1920, 1080], [1280, 800], [700, 800]]) {
    const p = await open(theme, size); await drawn(p); let s = await over(p); equal([s.on, s.page, s.hidden], [[], 0, 'true'], size.join(' by ')); if (await p.evaluate(() => document.querySelector('.src-drawn').dataset.under === 'true')) ok(s.scrolls <= 1, `the list scrolls by ${s.scrolls} at ${size}`);
    await p.click('.src.one .src-who'); await p.waitForSelector('.src-open'); await p.waitForTimeout(250); if (await p.$('.src-drawn')) equal((await over(p)).on, [], 'with an entry open, ' + size.join(' by ')); await p.context().close();
  }
})));
await runner.check('the shelf below your first source is not drawn as if you cited it, and another theme takes the drawing and its room away', async () => {
  const p = await open('tacet'); await drawn(p, true); await p.evaluate(() => AX.userSetTheme('mordant', { quiet: true })); await p.waitForFunction(() => document.documentElement.dataset.theme === 'mordant' && !document.querySelector('.src-drawn') && !document.querySelector('.sources .pp-list').style.marginBottom);
  await p.evaluate(() => AX.userSetTheme('habitus', { quiet: true })); await p.waitForSelector('.src-drawn .hb-stem'); await p.evaluate(() => AX.userSetTheme('lucubration', { quiet: true })); await p.waitForFunction(() => document.querySelectorAll('.src-drawn').length === 1 && document.querySelector('.src-drawn').dataset.long);
  await p.setViewportSize({ width: 1280, height: 420 }); await p.waitForFunction(() => !document.querySelector('.src-drawn')); await p.context().close(); for (const f of fs.readdirSync(at)) fs.rmSync(path.join(at, f));
  const q = await open('tacet'); await q.waitForSelector('.src-shelf ~ .src'); await q.waitForTimeout(300); equal(await q.locator('.src-drawn').count(), 0, 'drawn');
});
await runner.check('in Tacet the staves have room under each other, however many sources there are, and the last rest is there', async () => {
  some(); const p = await open('tacet'); equal(await p.evaluate(async () => {
    const { part, engraved } = await import('/ui/themes/tacet/tacet.js'), wrong = []; for (const n of [1, 4, 20, 60, 200, 400]) for (const [w, h] of [[1800, 340], [320, 640], [227, 385]]) { const items = part(Array.from({ length: n }, (_, i) => ({ year: 1500 + i })), 2026), { gap, lines } = engraved(items, w, h); if (!(gap > 0 && lines.length * 11.4 * gap <= h + .01 && lines.every((l) => l.reduce((a, b) => a + b.wide, 6) * gap <= w + .01) && lines.flat().length === items.length)) wrong.push(`${n} in ${w} by ${h}: ${lines.length} staves of ${gap}`); } return wrong;
  }), [], 'no room');
});
await runner.check('in Lucubration choosing another source leaves the light and the shadows as they are', async () => {
  const p = await open('lucubration'); await drawn(p, true); await p.evaluate(() => { document.querySelector('.src-drawn canvas').first = true; }); await p.focus('.pp-find'); for (let i = 0; i < 2; i++) { await p.keyboard.press('ArrowDown'); await p.waitForSelector('.src-drawn canvas.at', { state: 'attached' }); ok(await p.evaluate(() => document.querySelector('.src-drawn canvas').first), 'drawn anew'); }
});
await runner.check('sixty sources stand beside the list, each of them', async () => {
  some(); for (let i = 0; i < 56; i++) source('x' + i, 'Many ' + i, 1500 + i * 7); const count = { habitus: () => document.querySelectorAll('.hb-stem [data-year]').length, lucubration: () => document.querySelector('.src-drawn').dataset.long.split(' ').length, tacet: () => document.querySelector('.src-drawn').dataset.notes.split(' ').length };
  for (const theme of THREE) { const p = await open(theme, [1280, 800]); await drawn(p, false); if (theme === 'tacet') ok(await p.evaluate(() => { const d = document.querySelector('.src-drawn').dataset; return d.gap >= 3.4 && d.row >= 11.3 * d.gap && d.rests.length; }), 'staves that can be read'); equal([await p.evaluate(count[theme]), (await over(p)).on], [60, []], theme); }
});
await browser.close(); await srv.stop(false); fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5 }); if (errors.length) console.log('FAIL the page raised errors: ' + errors[0]);
process.exit(runner.finish() || errors.length ? 1 : 0);
