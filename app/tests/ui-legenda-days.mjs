#!/usr/bin/env node
// Legenda, the daybook: the days beside your pages are the feathers of a wing. Each is as long as what you wrote on it, at the
// height of its line, in the pencil of its month; a ring shows which you see; a press goes where it went; and it leaves nothing.
import fs from 'node:fs';
import path from 'node:path';
import { equal, ok, openStudio } from './helpers/studio.mjs';

const t = await openStudio(), check = t.runner.check, a = await t.archive(), long = await t.archive(), one = await t.archive(), now = await t.archive(), half = await Promise.all([150, 185, 420].map(async (n) => ({ n, a: await t.archive() }))), five = await t.archive(), late = await t.archive();
const day = (dir, date, letters) => { const f = path.join(dir, 'memory/yours', date + '-entry.md'); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, `---\nid: h-${date}\ndate: ${date}\ntitle: ${date}\nkind: journal\n---\n\n${'stone ice '.repeat(Math.ceil(letters / 10)).slice(0, letters - 1)}.\n`); };
// When, and how many letters: the longest is 1,600. No two are so near each other that one covers the next.
const DAYS = [['2025-11-20', 400], ['2025-08-11', 100], ['2025-07-30', 1600], ['2025-05-02', 25], ['2024-11-14', 900]];
for (const [date, letters] of DAYS) for (const x of [a, now]) day(x.dir, date, letters); for (let i = 0; i < 400; i++) day(long.dir, new Date(Date.UTC(2025, 10, 30) - i * 864e5).toISOString().slice(0, 10), 40 + (i * 37) % 300); day(one.dir, '2025-03-03', 200);

const back = (i) => new Date(Date.UTC(2025, 11, 20) - i * 864e5).toISOString().slice(0, 10); // the same end, and more or fewer days before it
for (const { n, a } of half) for (let i = 0; i < n; i++) day(a.dir, back(i), 300 + (i * 37) % 60); for (let i = 0; i < 185; i++) day(late.dir, back(i), 300); for (let i = 0; i < 23; i++) day(five.dir, back(i * 5), i === 5 ? 1600 : 100);

const open = async (from, { light = 'day', theme = 'legenda', size = [1280, 800], more = {} } = {}) => { const p = t.watch(await (await t.context({ viewport: { width: size[0], height: size[1] }, ...more })).newPage()); await p.goto(`${from.base}/ui/index.html?fresh&nohint&theme=${theme}&light=${light}#human-memory`); await p.waitForSelector('.nt-side .fe', { state: 'attached' }); await p.evaluate(() => document.fonts.ready); return p; };
const wing = (p) => p.waitForSelector('.fe[data-wing] i', { state: 'attached' }).then(() => p.waitForSelector('.lg-wing canvas'));
/** For each line: how far its feather goes, from 0 to 1 of the width, and its colour; and how much is drawn under the last of them. */
const look = (p) => p.evaluate(() => {
  const c = document.querySelector('.lg-wing canvas'), g = c.getContext('2d'), b = c.getBoundingClientRect(), fe = document.querySelector('.fe'), f = fe.getBoundingClientRect(), k = c.width / b.width, u = document.querySelector('.lg-wing canvas').offsetLeft / -26;
  const out = [...fe.querySelectorAll('i')].map((i) => {
    const y = i.getBoundingClientRect().top - b.top, d = g.getImageData(Math.round((f.left - b.left) * k), Math.round((y + 2 * u) * k), Math.round(f.width * k), Math.round(5 * u * k)), sum = [0, 0, 0, 0]; let far = 0;
    for (let n = 0; n < d.data.length; n += 4) { const [R, G, B, A] = d.data.slice(n, n + 4); if (A < 90) continue; far = Math.max(far, n / 4 % d.width); if (!(R < 80 && G < 100 && B > 150)) [R, G, B, 1].forEach((v, m) => { sum[m] += v; }); }
    return { far: far / d.width, colour: sum.slice(0, 3).map((v) => Math.round(v / sum[3])) };
  });
  const last = [...fe.querySelectorAll('i')].at(-1).getBoundingClientRect().bottom - b.top + 60 * u, rest = Math.round(c.height - last * k); let bird = 0; if (rest > 0) { const d = g.getImageData(Math.round(60 * u * k), Math.round(last * k), c.width - Math.round(60 * u * k), rest).data; for (let n = 3; n < d.length; n += 4) if (d[n] > 90) bird++; } return { out, bird };
});
const apart = (x, y) => Math.hypot(...x.map((v, i) => v - y[i]));

await Promise.all([
  check('each feather is as long as what you wrote that day, in the pencil of its month, and the bird stands below', async () => {
    for (const size of [[1280, 800], [1920, 1080]]) {
      const p = await open(a, { size }); await wing(p); const { out, bird } = await look(p); equal(out.length, DAYS.length);
      out.forEach((x, i) => { const due = .14 + .86 * Math.sqrt(DAYS[i][1] / 1600); ok(Math.abs(x.far - due) < .035, `${DAYS[i][0]} at ${size}: ${x.far.toFixed(2)}, ${due.toFixed(2)} by what is written`); });
      const [nov, aug, jul, may, nov2] = out.map((x) => x.colour); ok(apart(nov, nov2) < 30, `one month, one pencil: ${nov} and ${nov2}`); for (const [x, y] of [[nov, aug], [aug, jul], [jul, may], [may, nov2]]) ok(apart(x, y) > 35, `another month, another pencil: ${x} and ${y}`);
      ok(bird > 4000, 'the bird: ' + bird); await p.context().close();
    }
  }),
  check('a month has its pencil however many days there are, also when the months have no names and a feather stands for three days', async () => {
    const seen = {};
    for (const { n, a: from } of half) {
      const p = await open(from); await wing(p); const { out } = await look(p), named = await p.locator('.fe-month').count(); equal(named > 0, n === 150, `names with ${n} days`); equal(out.length < n, n === 420, `lines with ${n} days`);
      // The dates of the lines, by the same rule as theirs: so many days to each, and none over the end of a year.
      const each = n === 420 ? await p.evaluate(() => [...document.querySelectorAll('.fe i')].length).then((k) => Math.ceil(420 / k)) : 1, firsts = []; for (let i = 0; i < n;) { firsts.push(back(i)); const year = back(i).slice(0, 4), to = Math.min(n, i + each); do i++; while (i < to && back(i).slice(0, 4) === year); }
      equal(out.length, firsts.length); for (const month of ['12', '11', '10', '09', '08']) { const at = firsts.flatMap((d, i) => (d.slice(0, 7) === '2025-' + month ? [i] : [])); (seen[month] ||= []).push(out[at[Math.floor(at.length / 2)]].colour); } await p.context().close();
    }
    for (const [month, [x, ...others]] of Object.entries(seen)) for (const y of others) ok(apart(x, y) < 26, `month ${month}: ${x} and ${y}`); const all = Object.values(seen).map((x) => x[1]); all.slice(1).forEach((x, i) => ok(apart(x, all[i]) > 26, `two months: ${x} and ${all[i]}`));
  }),
  check('a long day under a short one has its line all round, and in forced colours the pen has the colour of the text', async () => {
    const pens = (p, i, dark) => p.evaluate(([i, dark]) => { const c = document.querySelector('.lg-wing canvas'), b = c.getBoundingClientRect(), f = document.querySelector('.fe').getBoundingClientRect(), k = c.width / b.width, u = c.offsetLeft / -26, y = document.querySelectorAll('.fe i')[i].getBoundingClientRect().top - b.top, w = Math.round(f.width * .3 * k), d = c.getContext('2d').getImageData(Math.round((f.left - b.left + f.width * .5) * k), Math.round((y - 5 * u) * k), w, Math.round(6 * u * k)); const cols = new Set(); for (let n = 0; n < d.data.length; n += 4) { const [R, G, B, A] = d.data.slice(n, n + 4); if (A > 90 && (dark ? R > 200 && G > 200 && B > 200 : B > R + 60 && B > G + 50)) cols.add(n / 4 % d.width); } return cols.size / w; }, [i, dark]);
    const p = await open(five); await wing(p); const top = await pens(p, 5, false); ok(top > .8, 'of its upper edge: ' + top); await p.context().close();
    const q = await open(five, { more: { forcedColors: 'active', colorScheme: 'dark' } }); await wing(q); const white = await pens(q, 5, true); ok(white > .8, 'on black: ' + white); await q.context().close();
  }),
  check('the ring is at the days you see, and a press on a feather goes to its day', async () => {
    const p = await open(long), ring = () => p.evaluate(() => { const all = [...document.querySelectorAll('.fe i')], b = document.querySelector('.lg-ring path').getBoundingClientRect(); return { on: all.flatMap((x, i) => { const y = x.getBoundingClientRect().top; return y > b.top && y < b.bottom ? [i] : []; }), said: all.flatMap((x, i) => (x.classList.contains('on') ? [i] : [])), high: b.height }; }); await wing(p); const first = await ring(); ok(first.said.length && first.said.every((i) => first.on.includes(i)) && first.on.length <= first.said.length + 4 && first.high >= 7, JSON.stringify(first));
    const at = await p.evaluate(() => { const b = [...document.querySelectorAll('.fe i')][60].getBoundingClientRect(); return [b.left + 40, b.top]; }); await p.mouse.click(...at); await p.waitForFunction(() => document.querySelector('.db').scrollTop > 1000); const then = await ring(); ok(then.said.some((i) => Math.abs(i - 60) < 4) && then.said.every((i) => then.on.includes(i)) && then.on.length <= then.said.length + 4, JSON.stringify(then));
    equal(await p.evaluate(() => { const f = document.querySelector('.fe').getBoundingClientRect(), w = document.querySelector('.lg-wing'), c = w.querySelector('canvas').getBoundingClientRect(); return [w.getAttribute('aria-hidden'), getComputedStyle(w).pointerEvents, c.bottom <= f.bottom + 1, c.right <= f.right + 1, c.left > document.querySelector('.nt-leaf').getBoundingClientRect().right]; }), ['true', 'none', true, true, true]); await p.context().close();
  }),
  check('what you write makes the feather of today, and it is drawn anew when you rest', async () => {
    const p = await open(now); await wing(p); const before = (await look(p)).out; await p.locator('.today .db-write').first().fill('stone ice '.repeat(400)); await p.waitForFunction((n) => document.querySelectorAll('.fe i').length === n, before.length + 1); let out = []; for (let i = 0; i < 40 && !(out[0]?.far > .96); i++) { await p.waitForTimeout(200); ({ out } = await look(p)); } ok(out[0].far > .96, 'today is the longest: ' + out[0].far); ok(out[3].far < before[2].far - .1, 'the others are shorter beside it'); await p.context().close();
  }),
  check('when you scroll right after writing, the ring is at the days you see, though the wing is not drawn anew yet', async () => {
    const p = await open(late); await wing(p); const old = await p.evaluate(() => { const set = setTimeout; window.setTimeout = (f, ms, ...x) => (ms === 900 ? 0 : set(f, ms, ...x)); window.line0 = document.querySelector('.fe i'); window.wing0 = document.querySelector('.lg-wing canvas'); return document.querySelectorAll('.fe i').length; }); // it never rests
    await p.locator('.today .db-write').first().fill('stone ice '.repeat(30)); await p.waitForFunction((n) => !line0.isConnected && document.querySelectorAll('.fe i').length === n + 1, old); await p.evaluate(() => { const d = document.querySelector('.db'); d.scrollTop = d.scrollHeight; }); await p.waitForFunction(() => [...document.querySelectorAll('.fe i')].at(-1).classList.contains('on')); await p.evaluate(() => new Promise((go) => requestAnimationFrame(() => requestAnimationFrame(go))));
    const [same, away] = await p.evaluate(() => { const on = [...document.querySelectorAll('.fe i.on')].at(-1).getBoundingClientRect().top, b = document.querySelector('.lg-ring path').getBoundingClientRect(); return [document.querySelector('.lg-wing canvas') === wing0, Math.max(0, b.top - on, on - b.bottom)]; }); equal(same, true, 'not drawn anew'); ok(away < 2, `the ring is ${away} px from the last day you see`); await p.context().close();
  }),
  check('with one day there is none, and nothing of it stays in another theme or place', async () => {
    const q = await open(one); await q.waitForTimeout(500); equal(await q.locator('.lg-wing canvas').count(), 0); await q.context().close();
    const p = await open(long, { light: 'night' }); await wing(p); await p.evaluate(async () => (await import('/ui/js/themes.js')).setTheme('mordant')); await p.waitForFunction(() => document.documentElement.dataset.theme === 'mordant' && document.querySelector('.fe i')); await p.waitForTimeout(300); equal(await p.locator('.lg-wing').count(), 0);
    ok(await p.evaluate(() => (() => { const fe = document.createElement('div'), i = document.createElement('i'); fe.className = 'fe'; fe.append(i); document.querySelector('.nt-side').append(fe); const c = getComputedStyle(i), seen = parseFloat(c.height) >= 1 && !/, 0\)|transparent/.test(c.backgroundColor); fe.remove(); return seen; })()), 'a plain line is seen again'); await p.evaluate(async () => (await import('/ui/js/themes.js')).setTheme('legenda')); await wing(p); equal(await p.locator('.lg-wing').count(), 1); await p.context().close();
  }),
]);
await t.finish();
