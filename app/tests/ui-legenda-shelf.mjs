#!/usr/bin/env node
// Legenda's shelf: pencil as far as you have read and no farther, pen alone for a book you have not begun or do not have yet,
// a cover left as it is, and the drawing of a manuscript inside its own sheet.
import { openStudio, equal, ok } from './helpers/studio.mjs';

const t = await openStudio(), a = await t.archive(), p = t.watch(await (await t.context()).newPage());
await p.goto(`${a.base}/ui/index.html?fresh&nohint&theme=legenda&light=day#library`); await p.waitForSelector('.st-book');
/** A shelf of made-up books, drawn by the theme; how each looks, before its tiles are there and after. */
const shelf = (works, chosen) => p.evaluate(async ([works, chosen]) => {
  const { currentTheme } = await import('/ui/js/themes.js'), el = document.createElement('div'); document.getElementById('try')?.remove(); el.id = 'try'; el.style.cssText = 'position:fixed;inset:100px 40px 100px;z-index:99;background:var(--leaf)'; document.body.append(el);
  const noop = () => {}, room = () => ({ row: 560, case: 560 });
  currentTheme().slots.shelf(el, { all: works, works, groups: [{ name: '', ids: works.map((w) => w.id) }], selected: chosen, matches: null, select: noop, open: noop, onMode: noop, room });
  const asked = performance.now(), drawn = () => el.querySelectorAll('.st-book').length === works.length && [...el.querySelectorAll('.st-book')].every((b) => /blob:/.test(getComputedStyle(b).backgroundImage)); while (!drawn() && performance.now() - asked < 8000) await new Promise((r) => setTimeout(r, 20));
  return Object.fromEntries([...el.querySelectorAll('.st-book')].map((b) => {
    const B = b.getBoundingClientRect(), part = (s) => { const x = b.querySelector(s)?.getBoundingClientRect(); return x ? { wide: Math.round(x.width / B.width * 100), high: Math.round(x.height / B.height * 100) } : null; };
    return [b.id.slice(5), { hatch: part('.lg-hatch'), head: part('.lg-head'), wash: part('.lg-wash'), label: part('.st-spine > span'), far: part('.lg-far'), pen: getComputedStyle(b).backgroundImage.includes('url("blob:'), face: b.classList.contains('face') }];
  }));
}, [works, chosen]);
const book = (id, more) => ({ id, title: 'The ' + id, short: 'The ' + id, author: 'Somebody', kind: 'novel', progress: 0, status: 'unread', heightMm: 220, spineMm: 30, ...more }), near = (x, n) => Math.abs(x - n) <= 2;

await t.runner.check('pencil goes as far up a spine as you have read, also over its label; a book not begun has pen, and its kind at the head', async () => {
  const got = await shelf([book('begun', { progress: .5, kind: 'poetry' }), book('new'), book('read', { progress: 1, kind: 'essays' }), ...Array.from({ length: 24 }, (_, i) => book('other' + i))], 'other8');
  ok(!got.begun.face && !got.new.face && !got.read.face, 'they show their spines'); ok(near(got.begun.hatch.high, 50) && near(got.begun.wash.high, 50), 'half: ' + JSON.stringify(got.begun)); ok(near(got.read.hatch.high, 100), 'whole: ' + got.read.hatch.high);
  equal([got.new.hatch.high, got.new.wash], [0, null], 'not begun'); for (const id of ['begun', 'new', 'read']) ok(got[id].pen && got[id].head && got[id].label.wide >= 90, id + ': ' + JSON.stringify(got[id]));
});
await t.runner.check('a book you may add has its kind at the head like one of yours; one nobody knows is drawn in pen alone', async () => { const got = await shelf([book('offered', { offered: true, pages: 300 }), book('unknown', { offered: true }), book('mine')], 'mine'); equal([got.offered.pen, !!got.offered.head, got.unknown.pen, got.unknown.hatch, got.unknown.head, !!got.mine.head], [true, true, true, null, null, true], 'offered, unknown, and yours'); });
await t.runner.check('a skin that cannot be made keeps no other waiting, and is made with the next shelf', async () => {
  const [first, second, again] = await p.evaluate(async () => {
    const { skin } = await import('/ui/themes/legenda/skins.js'), to = HTMLCanvasElement.prototype.toBlob, ask = (kind) => new Promise((r) => { skin(kind, ['--lg-tomato', '--lg-yolk'], 'a third light', () => r('made')); setTimeout(() => r('none'), 1500); });
    HTMLCanvasElement.prototype.toBlob = function (give) { HTMLCanvasElement.prototype.toBlob = to; give(null); }; const both = await Promise.all([ask('chart'), ask('mem')]); return [...both, await ask('chart')];
  });
  equal([first, second, again], ['none', 'made', 'made'], 'the one that failed, the next, and the first again');
});
await t.runner.check('the lines in the picture of a manuscript stay on its sheet', async () => {
  for (const id of ['ms-the-pond-in-winter', 'ms-a', 'ms-the-salt-road', 'ms-zoe', 'ms-the-long-way-round']) {
    await shelf([book(id, { chapters: Array(9).fill({}) })], id); const out = await p.evaluate(() => { const s = document.querySelector('#try .lg-beast svg'), sheet = [...s.querySelectorAll('rect')].at(-1).getBBox(), bars = [...s.querySelectorAll('line')].map((x) => x.getBBox()); return [bars.length, bars.filter((b) => b.x < sheet.x || b.x + b.width > sheet.x + sheet.width || b.y > sheet.y + sheet.height).length]; });
    equal(out, [9, 0], id);
  }
});
await t.finish();
