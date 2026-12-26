#!/usr/bin/env node
// Legenda, a folder of notes: the beast beside the rows has one segment for each note, level with it and as thick as the note
// is long, in the pencil of its month; it holds on beside every name, ends where the notes end, and leaves nothing behind.
import fs from 'node:fs';
import path from 'node:path';
import { equal, ok, openStudio } from './helpers/studio.mjs';

const t = await openStudio(), check = t.runner.check, a = await t.archive(), own = await t.archive();
// name, words, when: the longest is 1,600, so that the others are a quarter, a sixteenth and so on of it.
const NOTES = [['Loons', 400, '2026-08-20'], ['Ice', 25, '2026-08-11'], ['A name long enough to go over more than one line of the page, and then a little further', 1600, '2026-07-30'], ['Salt', 100, '2026-07-02'], ['Ash', 900, '2026-01-14']];
const put = (at, words, day, dir = a.dir) => { const f = path.join(dir, 'memory/notes', at + '.md'), when = new Date(day + 'T12:00:00'); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, 'stone '.repeat(words).trim() + '\n'); fs.utimesSync(f, when, when); };
for (const [name, words, day] of NOTES) put('Winter/' + name, words, day);
for (let i = 0; i < 230; i++) put('Many/Day ' + i, 40, '2026-05-05'); put('One/Alone', 60, '2026-03-03', own.dir); fs.mkdirSync(path.join(a.dir, 'memory/notes/Bare'), { recursive: true });

const open = async (folder, { light = 'day', theme = 'legenda', size = [1280, 800], from = a, more = {} } = {}) => {
  const p = t.watch(await (await t.context({ viewport: { width: size[0], height: size[1] }, ...more })).newPage()); p.asked = []; p.on('request', (r) => { if (/notes\/list.*sort=updated.*limit=200/.test(r.url())) p.asked.push(r.url()); });
  await p.goto(`${from.base}/ui/index.html?fresh&nohint&theme=${theme}&light=${light}#human-memory/f/${folder}`); await p.waitForSelector('.fp'); await p.evaluate(() => document.fonts.ready); return p;
};
const drawn = (p, n) => p.waitForFunction((n) => document.querySelectorAll('.lg-seg canvas').length >= n, n);
/** For each row: how far its pencil goes across at the middle of the segment, that pencil's colour, and whether a foot is at the edge beside the name. */
const look = (p) => p.evaluate(() => [...document.querySelectorAll('a.fp-row')].filter((x) => x.querySelector('.lg-seg canvas')).map((row) => {
  const c = row.querySelector('.lg-seg canvas'), g = c.getContext('2d'), b = c.getBoundingClientRect(), r = row.getBoundingClientRect(), leaf = row.closest('.nt-leaf').getBoundingClientRect(), k = c.width / b.width, name = row.querySelector('b').getBoundingClientRect();
  const strip = (y, high) => g.getImageData(0, Math.round((y - b.top) * k), c.width, Math.round(high * k)), mid = strip(r.top + r.height / 2 - 6, 12); let from = Infinity, to = -Infinity; const sum = [0, 0, 0, 0];
  for (let i = 0; i < mid.data.length; i += 4) { const [R, G, B, A] = mid.data.slice(i, i + 4); if (A < 90 || (B > 185 && R < 80 && G < 90)) continue; const x = (i / 4 % mid.width) / k; from = Math.min(from, x); to = Math.max(to, x); [R, G, B, 1].forEach((v, n) => { sum[n] += v; }); }
  const foot = strip(name.top + 2, 24), edge = (leaf.right - b.left) * k; let toes = 0; for (let i = 3; i < foot.data.length; i += 4) if (foot.data[i] > 90 && Math.abs((i >> 2) % foot.width - edge) < 8 * k) toes++;
  return { name: row.querySelector('b').textContent, wide: to - from, colour: sum.slice(0, 3).map((v) => Math.round(v / sum[3])), toes };
}));
const apart = (x, y) => Math.hypot(...x.map((v, i) => v - y[i]));

await Promise.all([
  check('each segment is level with its note, as thick as the note is long, and in the pencil of its month', async () => {
    for (const [size, light] of [[[1280, 800], 'day'], [[1920, 1080], 'day']]) {
      const p = await open('Winter', { size, light }); await drawn(p, 5); const got = await look(p); equal(got.map((x) => x.name), NOTES.map((x) => x[0]), 'one for each, in their order');
      const most = got[2].wide; got.forEach((x, i) => { const due = (13 + 69 * Math.sqrt(NOTES[i][1] / 1600)) / 82; ok(Math.abs(x.wide / most - due) < .07, `${x.name.slice(0, 9)} at ${size}: ${(x.wide / most).toFixed(2)} of the thickest, ${due.toFixed(2)} by its length`); ok(x.toes > 12, `a foot beside ${x.name.slice(0, 9)}`); });
      const [aug, aug2, jul, jul2, jan] = got.map((x) => x.colour); ok(apart(aug, aug2) < 40 && apart(jul, jul2) < 40, 'one month, one pencil'); for (const [x, y] of [[aug, jul], [jul, jan], [aug, jan]]) ok(apart(x, y) > 45, `another month, another pencil: ${x} and ${y}`);
      await p.context().close();
    }
  }),
  check('a note that has grown makes its segment thicker, and one that is new becomes the head', async () => {
    const p = await open('One', { from: own }); await drawn(p, 1); equal((await look(p)).length, 1); put('One/Second', 900, '2026-09-09', own.dir); await p.waitForFunction(() => document.querySelectorAll('.lg-seg canvas').length === 2, null, { timeout: 30000 });
    const [head, tail] = await look(p); equal([head.name, tail.name], ['Second', 'Alone']); ok(head.wide > tail.wide * 2, `${head.wide} and ${tail.wide}`); await p.context().close();
  }),
  check('of many notes only those near what you see are drawn, and it has a tail only where they end', async () => {
    const p = await open('Many'); await drawn(p, 6); ok(await p.locator('.lg-seg').count() < 40, 'not all of them'); equal(p.asked.length, 2, 'the page asks, and the beast once');
    const last = () => p.evaluate(() => { const s = [...document.querySelectorAll('a.fp-row')].at(-1).querySelector('.lg-seg canvas'); if (!s) return -1; const r = s.closest('a').getBoundingClientRect(), b = s.getBoundingClientRect(), k = s.width / b.width, d = s.getContext('2d').getImageData(0, Math.round((r.bottom - b.top + 45) * k), s.width, Math.round(30 * k)).data; let n = 0; for (let i = 3; i < d.length; i += 4) if (d[i] > 90) n++; return n; });
    const down = async () => { for (let i = 0; i < 6; i++) { await p.evaluate(() => { const f = document.querySelector('.fp'); f.scrollTop = f.scrollHeight; }); await p.waitForTimeout(120); } await p.waitForFunction(() => [...document.querySelectorAll('a.fp-row')].at(-1).querySelector('.lg-seg canvas')); };
    await down(); equal(await last(), 0, 'there are more: no tail'); await p.click('.fp > .mbt'); await p.waitForFunction(() => document.querySelectorAll('a.fp-row').length === 230); await down(); ok(await last() > 200, 'its tail'); equal(p.asked.length, 4, 'one more time each'); await p.context().close();
  }),
  check('it says nothing to a reader of the screen, takes no press, and moves no word', async () => {
    const p = await open('Winter'), q = await open('Winter', { theme: 'mordant' }), words = (p) => p.evaluate(() => [...document.querySelectorAll('.fp h1, a.fp-row')].map((x) => [x.textContent, Math.round(x.getBoundingClientRect().left)])); await drawn(p, 5); equal((await words(p)).map((x) => x[0]), (await words(q)).map((x) => x[0]));
    equal(await p.evaluate(() => [...document.querySelectorAll('.lg-seg')].every((x) => x.getAttribute('aria-hidden') === 'true' && getComputedStyle(x).pointerEvents === 'none' && !x.textContent)), true);
    ok(await p.evaluate(() => { const l = document.querySelector('.nt-leaf').getBoundingClientRect(); return [...document.querySelectorAll('.fp h1, a.fp-row > span')].every((x) => x.getBoundingClientRect().right <= l.right) && document.documentElement.scrollWidth <= innerWidth; }), 'the words stay on their sheet'); await p.context().close(); await q.context().close();
  }),
  check('the wheel and the scrollbar work over the beast as they do over the words, and a long way through it few are kept', async () => {
    for (const size of [[1280, 800], [900, 700]]) {
      const p = await open('Many', { size }); await drawn(p, 6); const at = await p.evaluate(() => { const f = document.querySelector('.fp').getBoundingClientRect(), l = document.querySelector('.nt-leaf').getBoundingClientRect(), y = l.top + 200; return { x: (l.right + f.right) / 2, y, there: [l.right + 20, (l.right + f.right) / 2, f.right - 4].map((x) => !!document.elementFromPoint(x, y)?.closest('.fp')) }; });
      equal(at.there, [true, true, true], `beside the sheet at ${size}`); await p.mouse.move(at.x, at.y); await p.mouse.wheel(0, 500); await p.waitForFunction(() => document.querySelector('.fp').scrollTop > 300);
      let most = 0; for (let i = 0; i < 14; i++) { await p.mouse.wheel(0, 1300); await p.waitForTimeout(60); most = Math.max(most, await p.locator('.lg-seg').count()); } await p.waitForFunction(() => { const f = document.querySelector('.fp').getBoundingClientRect(), rows = [...document.querySelectorAll('a.fp-row')].filter((x) => { const b = x.getBoundingClientRect(); return b.bottom > f.top && b.top < innerHeight; }), n = document.querySelectorAll('.lg-seg').length; return rows.length > 4 && rows.every((x) => x.querySelector('.lg-seg canvas')) && n < 48; }, null, { timeout: 5000 }).catch(() => {}); /* what is in sight is drawn once the page rests, however long that takes here */ const now = await p.locator('.lg-seg').count(); ok(most < 80 && now > 4 && now < 48, `${most} at most, ${now} at the end`);
      ok(await p.evaluate(() => { const f = document.querySelector('.fp').getBoundingClientRect(); return [...document.querySelectorAll('a.fp-row')].filter((x) => { const b = x.getBoundingClientRect(); return b.bottom > f.top && b.top < innerHeight; }).every((x) => x.querySelector('.lg-seg canvas')); }), 'what is in sight is drawn'); await p.context().close();
    }
  }),
  check('in a small window, in an empty folder and in another theme there is none, and nothing is asked for', async () => {
    const p = await open('Winter', { size: [700, 800] }); await p.waitForTimeout(500); equal([await p.locator('.lg-seg').count(), p.asked.length], [0, 1]); await p.setViewportSize({ width: 1280, height: 800 }); await drawn(p, 5); await p.setViewportSize({ width: 700, height: 800 }); await p.waitForFunction(() => ![...document.querySelectorAll('.lg-seg')].some((x) => x.checkVisibility()));
    await p.setViewportSize({ width: 1280, height: 800 }); await drawn(p, 5); await p.evaluate(async () => (await import('/ui/js/themes.js')).setTheme('mordant')); await p.waitForFunction(() => document.documentElement.dataset.theme === 'mordant' && document.querySelector('a.fp-row')); await p.waitForTimeout(300); equal(await p.locator('.lg-seg').count(), 0);
    await p.evaluate(async () => (await import('/ui/js/themes.js')).setTheme('legenda')); await drawn(p, 5); await p.evaluate(() => { location.hash = '#human-memory/trash'; }); await p.waitForFunction(() => !document.querySelector('.lg-seg')); await p.evaluate(() => { location.hash = '#human-memory/f/Bare'; }); await p.waitForSelector('.fp .mbt.main'); await p.waitForTimeout(300); equal(await p.locator('.lg-seg').count(), 0); await p.context().close();
  }),
  check('in forced colours the pen has the colour of the text', async () => {
    const p = await open('Winter', { more: { forcedColors: 'active', colorScheme: 'dark' } }); await drawn(p, 5);
    const [white, pen] = await p.evaluate(() => { const c = document.querySelector('.lg-seg canvas'), d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data; let white = 0, pen = 0; for (let i = 0; i < d.length; i += 4) if (d[i + 3] > 200) { if (d[i] > 235 && d[i + 1] > 235 && d[i + 2] > 235) white++; if (Math.hypot(d[i] - 36, d[i + 1] - 56, d[i + 2] - 200) < 30) pen++; } return [white, pen]; }); ok(white > 1000 && pen < 20, `${white} of the text's colour, ${pen} of the day's blue`); await p.context().close();
  }),
]);
await t.finish();
