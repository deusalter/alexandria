#!/usr/bin/env node
// Lucubration, the daybook: the days beside your pages are moonlight on water. Every day is a gleam at the height of its line, as wide
// as what you wrote on it; those in sight have the colour of the lamp; and a press on one goes where it went.
import fs from 'node:fs';
import path from 'node:path';
import { equal, ok, openStudio } from './helpers/studio.mjs';

const t = await openStudio(), check = t.runner.check, a = await t.archive(), now = await t.archive(), many = await t.archive();
const day = (dir, date, letters) => { const f = path.join(dir, 'memory/yours', date + '-entry.md'); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, `---\nid: h-${date}\ndate: ${date}\ntitle: ${date}\nkind: journal\n---\n\n${'stone ice '.repeat(Math.ceil(letters / 10)).slice(0, letters - 1)}.\n`); };
const DAYS = [['2025-11-20', 400], ['2025-08-11', 100], ['2025-08-10', 1600], ['2025-05-02', 25], ['2024-11-14', 900]];
for (const [date, letters] of DAYS) for (const x of [a, now]) day(x.dir, date, letters);
for (let i = 0; i < 500; i++) day(many.dir, new Date(Date.UTC(2025, 10, 30) - i * 864e5).toISOString().slice(0, 10), 40 + (i * 37) % 300);

const open = async (from, { light = 'night', theme = 'lucubration', size = [1280, 800], more = {} } = {}) => { const p = t.watch(await (await t.context({ viewport: { width: size[0], height: size[1] }, ...more })).newPage()); await p.goto(`${from.base}/ui/index.html?fresh&nohint&theme=${theme}&light=${light}#human-memory`); await p.waitForSelector('.fe i', { state: 'attached' }); return p; };
const lit = async (p, days = 0) => { await p.evaluate(() => document.fonts.ready); return p.waitForFunction((days) => { const all = [...document.querySelectorAll('.fe.luc-water i')]; return document.querySelectorAll('.db-day').length >= days && all.length && all.every((i) => i.querySelectorAll('.luc-gleam').length === 1 && Boolean(i.querySelector('.luc-gleam path:last-child'))); }, days); };
/** For each line: how wide its gleam is, in parts of the column, how far it is from its line, and whether it stays inside the column. */
const look = (p) => p.evaluate(() => { const f = document.querySelector('.fe').getBoundingClientRect(); return [...document.querySelectorAll('.fe i')].map((i) => { const x = i.querySelector('path:last-child'), b = x.getBoundingClientRect(), r = i.getBoundingClientRect(); return { wide: b.width / f.width, off: Math.abs((b.top + b.bottom) / 2 - (r.top + r.bottom) / 2), inside: b.left > f.left - 2 && b.right < f.right + 2, on: i.classList.contains('on'), colour: getComputedStyle(x).fill, bare: getComputedStyle(i).backgroundColor }; }); });

await Promise.all([
  check('a gleam is as wide as it is said to be, however many pieces it is broken into', async () => {
    const p = await open(a); await lit(p); const wrong = await p.evaluate(async () => { const { gleam } = await import('/ui/themes/lucubration/water.js'), out = []; for (const u of [1, 1.5]) for (const long of [30, 60, 120, 240, 360]) for (let seed = 3; seed < 60; seed += 7) { const d = gleam(long, 3, seed, u), xs = [...d.matchAll(/([-\d.]+) ([-\d.]+)/g)].map((m) => +m[1]); if (/NaN|undefined|Infinity/.test(d) || Math.abs(Math.max(...xs) - long / 2) > .1 || Math.abs(Math.min(...xs) + long / 2) > .1) out.push([u, long, seed]); } return out; });
    equal(wrong, []); await p.context().close();
  }),
  check('there are as many gleams as days, each as wide as what you wrote and on its line', async () => {
    for (const [size, light] of [[[1280, 800], 'day'], [[1920, 1080], 'night']]) {
      const p = await open(a, { size, light }); await lit(p); const all = await look(p); equal(all.length, DAYS.length);
      all.forEach((x, i) => { const due = .14 + .86 * Math.sqrt(DAYS[i][1] / 1600); ok(Math.abs(x.wide - due) < .02, `${DAYS[i][0]} at ${size}: ${x.wide.toFixed(3)}, ${due.toFixed(3)} by what is written`); ok(x.off < 1.5 && x.inside, JSON.stringify(x)); });
      equal(all.reduce((m, x, i) => (x.wide > all[m].wide ? i : m), 0), 2, 'the longest day'); await p.context().close();
    }
  }),
  check('with 500 days those in sight are told apart, a press goes to its day, and the names stay by keyboard', async () => {
    const p = await open(many, { size: [1280, 560] }); await lit(p, 500); const all = await look(p), of = (on) => new Set(all.filter((x) => x.on === on).map((x) => x.colour)); equal([of(true).size, of(false).size], [1, 1]); ok(![...of(true)].some((c) => of(false).has(c)), 'they look alike'); ok(all.every((x) => x.inside && x.off < 1.5 && /, 0\)|transparent/.test(x.bare)), 'the plain line is still there, or a gleam is not on its own');
    equal(await p.evaluate(() => [...document.querySelectorAll('.luc-gleam')].every((x) => x.getAttribute('aria-hidden') === 'true' && getComputedStyle(x).pointerEvents === 'none')), true);
    const at = await p.evaluate(() => { const f = document.querySelector('.fe').getBoundingClientRect(); return [f.left + f.width / 2, [...document.querySelectorAll('.fe i')][40].getBoundingClientRect().top]; }); await p.mouse.click(...at); await p.waitForFunction(() => [...document.querySelectorAll('.fe i')].some((x, i) => Math.abs(i - 40) < 3 && x.classList.contains('on')));
    await p.locator('.fe-year').nth(1).focus(); equal(await p.evaluate(() => document.activeElement.textContent), '2024'); await p.context().close();
  }),
  check('what you write today shines too, and scrolling draws nothing', async () => {
    const p = await open(now, { size: [1280, 560] }); await lit(p); await p.waitForTimeout(400);
    const [moved, changes] = await p.evaluate(async () => { let n = 0; new MutationObserver((l) => { n += l.length; }).observe(document.querySelector('.fe'), { childList: true, subtree: true }); const s = document.querySelector('.db'); for (let i = 0; i < 12; i++) { s.scrollTop += 30; await new Promise(requestAnimationFrame); } const at = s.scrollTop; s.scrollTop = 0; return [at, n]; }); ok(moved > 0, 'the page goes on'); equal(changes, 0);
    await p.locator('.today .db-write').first().fill('stone ice '.repeat(400)); await p.waitForFunction((n) => document.querySelectorAll('.fe i').length === n, DAYS.length + 1); await lit(p); const all = await look(p); ok(all[0].wide > .97, 'today is the longest: ' + all[0].wide); ok(all[3].wide < .75, 'the others are shorter beside it: ' + all[3].wide); await p.context().close();
  }),
  check('a narrow window has no room for them, and when it is wide again they are there', async () => {
    const p = await open(a), wrong = []; p.on('console', (m) => m.type() === 'error' && wrong.push(m.text())); await lit(p); await p.setViewportSize({ width: 700, height: 800 }); await p.waitForFunction(() => !document.querySelector('.nt-side').offsetWidth); await p.waitForTimeout(300); await p.setViewportSize({ width: 1280, height: 800 }); await p.waitForFunction(() => document.querySelector('.nt-side').offsetWidth); await lit(p); equal(wrong, []); await p.context().close();
  }),
  check('in forced colours they have the colour of the text, and nothing of them stays in another theme', async () => {
    const q = await open(many, { more: { forcedColors: 'active', colorScheme: 'dark' } }); await lit(q, 500); equal((await look(q)).find((x) => !x.on).colour, 'rgb(255, 255, 255)'); await q.context().close();
    const p = await open(a); await lit(p); await p.evaluate(async () => (await import('/ui/js/themes.js')).setTheme('mordant')); await p.waitForFunction(() => document.documentElement.dataset.theme === 'mordant' && document.querySelector('.fe:not(.luc-water) i') && ![...document.querySelectorAll('.luc-gleam')].some((x) => x.getClientRects().length));
    await p.evaluate(async () => (await import('/ui/js/themes.js')).setTheme('lucubration')); await lit(p); await p.context().close();
  }),
]);
await t.finish();
