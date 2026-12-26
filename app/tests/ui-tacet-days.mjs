#!/usr/bin/env node
// Tacet, the daybook: the days beside your pages are staves. Every day you wrote has a note at its place in the month, the higher the
// more you wrote; months without a word are rests; and by mouse and by keyboard the way to a day is as good as along the plain lines.
import fs from 'node:fs';
import path from 'node:path';
import { equal, ok, openStudio } from './helpers/studio.mjs';

const t = await openStudio(), check = t.runner.check, a = await t.archive(), now = await t.archive(), many = await t.archive(), turned = await t.archive();
const day = (dir, date, letters) => { const f = path.join(dir, 'memory/yours', date + '-entry.md'); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, `---\nid: h-${date}\ndate: ${date}\ntitle: ${date}\nkind: journal\n---\n\n${'stone ice '.repeat(Math.ceil(letters / 10)).slice(0, letters - 1)}.\n`); };
// August 2025: the 10th is a Sunday, the 11th a Monday. Nothing in September and October, nothing in June, and nothing from December to April.
const DAYS = [['2025-11-20', 400], ['2025-08-12', 300], ['2025-08-11', 100], ['2025-08-10', 1600], ['2025-07-02', 900], ['2025-05-31', 25], ['2024-11-01', 900]];
for (const [date, letters] of DAYS) for (const x of [a, now, turned]) day(x.dir, date, letters);
for (let i = 0; i < 500; i++) day(many.dir, new Date(Date.UTC(2025, 10, 30) - i * 864e5).toISOString().slice(0, 10), 40 + (i * 37) % 300);

const open = async (from, { light = 'day', theme = 'tacet', size = [1280, 800], more = {} } = {}) => { const p = t.watch(await (await t.context({ viewport: { width: size[0], height: size[1] }, ...more })).newPage()); await p.goto(`${from.base}/ui/index.html?fresh&nohint&theme=${theme}&light=${light}#human-memory`); await p.waitForSelector('.fe i', { state: 'attached' }); return p; };
const scored = (p, notes = 1) => p.waitForFunction((n) => document.querySelectorAll('.t-days').length === 1 && document.querySelectorAll('.t-days .note').length >= n, notes);
/** The notes, the newest staff first and each from the left: where the head of each is, in parts of the width and in pixels down the staves. */
const notes = (p) => p.evaluate(() => { const s = document.querySelector('.t-days > svg').getBoundingClientRect(), put = (e) => { const [, x, y] = /^M([-\d.]+) ([-\d.]+)A([-\d.]+)/.exec(e.getAttribute('d')), all = e.getAttribute('d').match(/-?[\d.]+/g).map(Number); return { x: (Number(x) + all[7]) / 2 / s.width, y: (Number(y) + all[8]) / 2 }; }; return [...document.querySelectorAll('.t-days .note')].map((e) => ({ ...put(e), on: e.classList.contains('on') })); });

await Promise.all([
  check('a staff holds what a month has, and silent months are one rest', async () => {
    const p = await open(a); await scored(p, DAYS.length); equal(await p.locator('.t-days .t-name').allTextContents(), ['November', '2025', 'September to October', 'August', 'July', 'June', 'May', 'December 2024 to April', 'November', '2024']); equal([await p.locator('.t-days .rest').count(), await p.locator('.t-days button').count()], [3, 7]);
    const got = await p.evaluate(async () => { const { staves, place } = await import('/ui/themes/tacet/staves.js'), of = (dates, room) => { const { each, all } = staves(dates.map((date) => ({ date })), room); return [each, all.length, all.reduce((n, s) => n + s.days.length, 0)]; }, days = Array.from({ length: 1300 }, (_, i) => new Date(Date.UTC(2025, 10, 30) - i * 864e5).toISOString().slice(0, 10)); return [of(days, 50), of(days, 20), of(days, 6), of(days, 2), place(1, 1e6), place(1e6, 1e6), place(25e4, 1e6)]; });
    equal(got, [[1, 43, 1300], [3, 15, 1300], [12, 4, 1300], [120, 1, 1300], -1, 10, 5]); await p.context().close();
  }),
  check('there are as many notes as days, each at its date, and the longest day is the highest', async () => {
    for (const [size, light] of [[[1280, 800], 'day'], [[1920, 1080], 'night']]) {
      const p = await open(a, { size, light }); await scored(p, DAYS.length); const all = await notes(p); equal(all.length, DAYS.length);
      const [nov, a10, a11, a12, jul, may, old] = all, wide = (may.x - old.x) / (30.5 / 31 - .5 / 30), left = old.x - wide * .5 / 30; for (const [note, date, of] of [[nov, 20, 30], [a10, 10, 31], [a11, 11, 31], [a12, 12, 31], [jul, 2, 31]]) { const at = (note.x - left) / wide * of + .5; ok(Math.abs(at - date) < .1, `the ${date}th stands at ${at.toFixed(1)}`); }
      ok(a10.y < a12.y && a12.y < a11.y, `most on the 10th, then the 12th, then the 11th: ${[a10.y, a12.y, a11.y]}`); equal(await p.locator('.t-days .beam').evaluateAll((l) => l.filter((e) => e.getAttribute('d')).length) >= 1, true, 'the 11th and the 12th share a beam'); await p.context().close();
    }
  }),
  check('a note tells its day and leads to it, and a name does so by keyboard', async () => {
    const p = await open(many, { size: [1280, 560] }); await scored(p, 500); await p.waitForTimeout(400);
    // The page may still be drawn anew while so many days come in: then it is asked again.
    let there = false, said = ''; for (let i = 0; i < 6 && !there; i++) {
      const spot = await p.evaluate(() => { const b = document.querySelectorAll('.t-days .note')[200].getBoundingClientRect(); return [b.left + b.width / 2, b.top + b.height / 2]; }); await p.mouse.move(5, 5); await p.mouse.move(...spot); said = await p.locator('.t-days .fe-tip').textContent(); await p.mouse.click(...spot);
      there = await p.waitForFunction((said) => { const s = document.querySelector('.db'), r = [...document.querySelectorAll('.db-day')].find((r) => Math.abs(r.offsetTop - 60 - s.scrollTop) < 2); if (!r) return false; const d = new Date(r.dataset.date + 'T12:00:00'); return said === `${d.toLocaleDateString('en', { weekday: 'long' })} ${d.getDate()} ${d.toLocaleDateString('en', { month: 'long' })}`; }, said, { timeout: 2500 }).then(() => true, () => false);
    }
    ok(/^\w+day \d+ \w+$/.test(said), said); ok(there, 'it is not at ' + said);
    await p.waitForFunction(() => { const on = [...document.querySelectorAll('.t-days .note')].filter((x) => x.classList.contains('on')); return on.length && on.length < 20; });
    await p.locator('.t-days button').first().focus(); await p.keyboard.press('Enter'); await p.waitForFunction(() => document.querySelector('.db').scrollTop === 0 && document.activeElement.closest('.db-day'));
    equal(await p.evaluate(() => { const s = document.querySelector('.t-days'), g = s.querySelector('svg'); return [s.getBoundingClientRect().bottom <= innerHeight, g.getAttribute('aria-hidden'), Math.max(...[...g.children].map((e) => e.getBoundingClientRect().bottom)) <= innerHeight, getComputedStyle(document.querySelector('.fe')).visibility]; }), [true, 'true', true, 'hidden']); await p.context().close();
  }),
  check('what you write today has its note before the red line, and scrolling engraves nothing', async () => {
    const p = await open(now, { size: [1280, 560] }); await scored(p, DAYS.length); await p.waitForTimeout(400); equal(await p.locator('.t-days .now').count(), 0);
    const [moved, changes] = await p.evaluate(async () => { let n = 0; new MutationObserver((l) => { n += l.length; }).observe(document.querySelector('.nt-side'), { childList: true, subtree: true }); const s = document.querySelector('.db'); for (let i = 0; i < 12; i++) { s.scrollTop += 30; await new Promise(requestAnimationFrame); } const at = s.scrollTop; s.scrollTop = 0; return [at, n]; }); ok(moved > 0, 'the page goes on'); equal(changes, 0);
    await p.locator('.today .db-write').first().fill('stone ice '.repeat(400)); await scored(p, DAYS.length + 1); const [today, , a10] = await notes(p), red = await p.evaluate(() => { const s = document.querySelector('.t-days > svg').getBoundingClientRect(), b = document.querySelector('.t-days .now').getBoundingClientRect(); return (b.left + b.width / 2 - s.left) / s.width; }); ok(red > today.x && red - today.x < .03, `the line is at ${red}, the note at ${today.x}`); ok(a10, 'the others stay'); await p.context().close();
  }),
  check('from your first day on, the staves go the way of the page, also once you write; and your marks keep a line for each', async () => {
    const p = await open(turned); await scored(p, DAYS.length); await p.evaluate(() => window.alexandria.direct([{ agent: 'claude-code', verb: 'list.arrange', target: { surface: 'human-memory' }, params: { list: 'entries', order: 'chronological' }, reason: 'From the start.' }])); const first = (name) => p.waitForFunction((name) => document.querySelector('.t-days .t-name')?.textContent === name, name); await first('November');
    await p.waitForFunction(() => document.querySelector('.t-days .t-name.year')?.textContent === '2024'); await p.locator('.today .db-write').first().fill('stone ice '.repeat(9)); await scored(p, DAYS.length + 1); equal(await p.locator('.t-days .t-name.year').first().textContent(), '2024'); await p.context().close();
    const q = t.watch(await (await t.context()).newPage()); await q.goto(`${turned.base}/ui/index.html?fresh&nohint&theme=tacet&light=day#human-memory/marks`); await q.waitForSelector('.nts'); await q.waitForTimeout(500); equal(await q.locator('.t-days').count(), 0); await q.context().close();
  }),
  check('a narrow window has no room for them, and when it is wide again they are there', async () => {
    const p = await open(a), wrong = []; p.on('console', (m) => m.type() === 'error' && wrong.push(m.text())); await scored(p, DAYS.length); await p.setViewportSize({ width: 700, height: 800 }); await p.waitForFunction(() => !document.querySelector('.nt-side').offsetWidth); await p.waitForTimeout(300); await p.setViewportSize({ width: 1280, height: 800 }); await p.waitForFunction(() => document.querySelector('.nt-side').offsetWidth); await scored(p, DAYS.length); equal(wrong, []); await p.context().close();
  }),
  check('in forced colours the notes are seen, and in another theme the lines are the plain ones', async () => {
    const q = await open(a, { more: { forcedColors: 'active', colorScheme: 'dark' } }); await scored(q, DAYS.length); equal(await q.evaluate(() => getComputedStyle(document.querySelector('.t-days .note:not(.on)')).fill), 'rgb(255, 255, 255)'); await q.context().close();
    const p = await open(a); await scored(p); await p.evaluate(async () => (await import('/ui/js/themes.js')).setTheme('mordant')); await p.waitForFunction(() => document.documentElement.dataset.theme === 'mordant' && document.querySelector('.fe:not(.t-scored) i') && getComputedStyle(document.querySelector('.fe')).visibility === 'visible' && ![...document.querySelectorAll('.t-days')].some((x) => x.getClientRects().length));
    await p.evaluate(async () => (await import('/ui/js/themes.js')).setTheme('tacet')); await scored(p); await p.context().close();
  }),
]);
await t.finish();
