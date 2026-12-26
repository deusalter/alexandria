#!/usr/bin/env node
// Selvedge, the daybook: the days beside your pages are one cloth. Every day is a weft as long as what you wrote on it, at the height
// of its line and in the dye of its month; those in sight are in marigold; and a press on one goes where it went.
import fs from 'node:fs';
import path from 'node:path';
import { equal, ok, openStudio } from './helpers/studio.mjs';

const t = await openStudio(), check = t.runner.check, a = await t.archive(), now = await t.archive(), many = await t.archive(), row = await t.archive(), spans = await Promise.all([150, 185, 420].map(async (n) => ({ n, a: await t.archive() })));
const day = (dir, date, letters) => { const f = path.join(dir, 'memory/yours', date + '-entry.md'); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, `---\nid: h-${date}\ndate: ${date}\ntitle: ${date}\nkind: journal\n---\n\n${'stone ice '.repeat(Math.ceil(letters / 10)).slice(0, letters - 1)}.\n`); };
const DAYS = [['2025-11-20', 400], ['2025-08-11', 100], ['2025-07-30', 1600], ['2025-05-02', 25], ['2024-11-14', 900]], back = (i) => new Date(Date.UTC(2025, 11, 20) - i * 864e5).toISOString().slice(0, 10);
for (const [date, letters] of DAYS) for (const x of [a, now]) day(x.dir, date, letters);
for (let i = 0; i < 500; i++) day(many.dir, back(i), 40 + (i * 37) % 300); for (const { n, a } of spans) for (let i = 0; i < n; i++) day(a.dir, back(i), 300);

const ROW = [600, 40, 900, 60, 50, 1500, 30]; ROW.forEach((letters, i) => day(row.dir, back(i), letters)); // days that follow one another

const open = async (from, { light = 'day', theme = 'selvedge', size = [1280, 800], more = {} } = {}) => { const p = t.watch(await (await t.context({ viewport: { width: size[0], height: size[1] }, ...more })).newPage()); await p.goto(`${from.base}/ui/index.html?fresh&nohint&theme=${theme}&light=${light}#human-memory`); await p.waitForSelector('.fe i', { state: 'attached' }); return p; };
const woven = (p, days = 0) => p.waitForFunction((days) => document.querySelectorAll('.db-day').length >= days && document.querySelectorAll('.sv-days').length === 1 && document.querySelector('.fe.sv-woven-days i') && document.querySelector('.sv-days').width > 400, days);
/** For each line: how far its weft goes on the cloth, in parts of its width, and its colour. Only what is dyed counts: the warp is not. */
const look = (p) => p.evaluate(() => {
  const c = document.querySelector('.sv-days'), g = c.getContext('2d'), b = c.getBoundingClientRect(), k = c.width / b.width;
  return [...document.querySelectorAll('.fe i')].map((i) => {
    const y = Math.round((i.getBoundingClientRect().top - b.top) * k), d = g.getImageData(0, y, c.width, k).data, sum = [0, 0, 0, 0]; let far = 0;
    for (let n = 0; n < d.length; n += 4) { const [R, G, B, A] = d.slice(n, n + 4), x = n / 4 % c.width; if (A < 120 || Math.max(R, G, B) - Math.min(R, G, B) < 28 || (R > G && G > B && R - B < 80)) continue; far = Math.max(far, x); if (x < c.width * .1) [R, G, B, 1].forEach((v, m) => { sum[m] += v; }); }
    return { far: far / c.width, colour: sum.slice(0, 3).map((v) => Math.round(v / sum[3])) };
  });
});
const apart = (x, y) => Math.hypot(...x.map((v, i) => v - y[i]));

await Promise.all([
  check('there is a weft for every day, as long as what you wrote, in the dye of its month', async () => {
    for (const [size, light] of [[[1280, 800], 'day'], [[1920, 1080], 'night']]) {
      const p = await open(a, { size, light }); await woven(p); const all = await look(p); equal(all.length, DAYS.length);
      all.forEach((x, i) => { const due = .14 + .86 * Math.sqrt(DAYS[i][1] / 1600); ok(Math.abs(x.far - due) < .035, `${DAYS[i][0]} at ${size}: ${x.far.toFixed(2)}, ${due.toFixed(2)} by what is written`); });
      equal(all.reduce((m, x, i) => (x.far > all[m].far ? i : m), 0), 2, 'the longest day'); const c = all.map((x) => x.colour); ok(apart(c[0], c[4]) < 12, `one month, one dye: ${c[0]} and ${c[4]}`); for (const i of [0, 1, 2, 3]) ok(apart(c[i], c[i + 1]) > 40, `another month, another dye: ${c[i]} and ${c[i + 1]}`); await p.context().close();
    }
  }),
  check('a short day among long ones is as short as it is', async () => {
    for (const size of [[1280, 800], [1920, 1080]]) { const p = await open(row, { size }); await woven(p); const all = await look(p); equal(all.length, ROW.length); all.forEach((x, i) => { const due = .14 + .86 * Math.sqrt(ROW[i] / 1500); ok(Math.abs(x.far - due) < .035, `day ${i} at ${size}: ${x.far.toFixed(2)}, ${due.toFixed(2)} by what is written`); }); await p.context().close(); }
  }),
  check('a month has its dye however many days there are, also without names and when a weft stands for three days', async () => {
    const seen = {};
    for (const { n, a: from } of spans) {
      const p = await open(from); await woven(p, n); const all = await look(p), each = Math.ceil(n / all.length); equal([await p.locator('.fe-month').count() > 0, each > 1], [n === 150, n === 420], `names, and days to a line, with ${n} days`);
      const firsts = []; for (let i = 0; i < n;) { firsts.push(back(i)); const year = back(i).slice(0, 4), to = Math.min(n, i + each); do i++; while (i < to && back(i).slice(0, 4) === year); } equal(all.length, firsts.length);
      for (const month of ['12', '11', '10', '09', '08']) { const at = firsts.flatMap((d, i) => (d.startsWith('2025-' + month) ? [i] : [])); (seen[month] ||= []).push(all[at[Math.floor(at.length / 2)]].colour); } await p.context().close();
    }
    for (const [month, [x, ...others]] of Object.entries(seen)) for (const y of others) ok(apart(x, y) < 20, `month ${month}: ${x} and ${y}`);
  }),
  check('with 500 days all of it is in sight, those you see are marked, a press goes to its day, and the names stay by keyboard', async () => {
    const p = await open(many, { size: [1280, 560] }); await woven(p, 500);
    equal(await p.evaluate(() => { const c = document.querySelector('.sv-days'), b = c.getBoundingClientRect(), s = document.querySelector('.nt-side').getBoundingClientRect(), of = (q) => getComputedStyle(document.querySelector(q), '::before').backgroundImage.slice(0, 9); return [b.bottom <= innerHeight, b.left >= s.left && b.right <= s.right, c.getAttribute('aria-hidden'), getComputedStyle(c).pointerEvents, of('.fe i.on'), of('.fe i:not(.on)')]; }), [true, true, 'true', 'none', 'url("data', 'none']);
    const at = await p.evaluate(() => { const b = [...document.querySelectorAll('.fe i')][40].getBoundingClientRect(); return [b.left + 30, b.top]; }); await p.mouse.click(...at); await p.waitForFunction(() => [...document.querySelectorAll('.fe i')].some((x, i) => Math.abs(i - 40) < 3 && x.classList.contains('on')));
    await p.locator('.fe-year').nth(1).focus(); equal(await p.evaluate(() => document.activeElement.textContent), '2024'); await p.context().close();
  }),
  check('what you write today is woven in, and scrolling weaves nothing', async () => {
    const p = await open(now, { size: [1280, 560] }); await woven(p); await p.evaluate(() => { window.drawn = 0; const f = window.CanvasRenderingContext2D.prototype.fillRect; window.CanvasRenderingContext2D.prototype.fillRect = function (...x) { if (this.canvas.matches('.sv-days')) drawn++; return f.apply(this, x); }; });
    const [moved, n] = await p.evaluate(async () => { const s = document.querySelector('.db'); for (let i = 0; i < 12; i++) { s.scrollTop += 30; await new Promise(requestAnimationFrame); } const at = s.scrollTop; s.scrollTop = 0; return [at, drawn]; }); ok(moved > 0, 'the page goes on'); equal(n, 0);
    await p.locator('.today .db-write').first().fill('stone ice '.repeat(400)); await p.waitForFunction((n) => document.querySelectorAll('.fe i').length === n && drawn > 0, DAYS.length + 1); const all = await look(p); ok(all[0].far > .95, 'today is the longest: ' + all[0].far); ok(all[3].far < .75, 'the others are shorter beside it: ' + all[3].far); await p.context().close();
  }),
  check('a narrow window has no room for them, and when it is wide again they are there', async () => {
    const p = await open(a), wrong = []; p.on('console', (m) => m.type() === 'error' && wrong.push(m.text())); await woven(p); await p.setViewportSize({ width: 700, height: 800 }); await p.waitForFunction(() => !document.querySelector('.nt-side').offsetWidth); await p.waitForTimeout(300); await p.setViewportSize({ width: 1280, height: 800 }); await p.waitForFunction(() => document.querySelector('.nt-side').offsetWidth); await woven(p); equal(wrong, []); await p.context().close();
  }),
  check('in forced colours and in another theme the lines are the plain ones', async () => {
    const plain = (p) => p.evaluate(() => [document.querySelectorAll('.sv-days').length && getComputedStyle(document.querySelector('.sv-days')).display !== 'none', !(() => { const fe = document.createElement('div'), i = document.createElement('i'); fe.className = 'fe'; fe.append(i); document.querySelector('.nt-side').append(fe); const c = getComputedStyle(i), seen = parseFloat(c.height) >= 1 && !/, 0\)|transparent/.test(c.backgroundColor); fe.remove(); return seen; })()]);
    const q = await open(a, { more: { forcedColors: 'active', colorScheme: 'dark' } }); await q.waitForSelector('.fe.sv-woven-days'); equal((await plain(q)).map(Boolean), [false, false]); ok(await q.evaluate(() => !/, 0\)|transparent/.test(getComputedStyle(document.querySelector('.fe i')).backgroundColor)), 'a day has no line'); await q.context().close();
    const p = await open(a); await woven(p); await p.evaluate(async () => (await import('/ui/js/themes.js')).setTheme('mordant')); await p.waitForFunction(() => document.documentElement.dataset.theme === 'mordant' && document.querySelector('.fe:not(.sv-woven-days) i')); equal((await plain(p)).map(Boolean), [false, false]);
    await p.evaluate(async () => (await import('/ui/js/themes.js')).setTheme('selvedge')); await woven(p); await p.context().close();
  }),
]);
await t.finish();
