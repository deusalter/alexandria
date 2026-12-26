#!/usr/bin/env node
// Glossa, the daybook: the days beside your pages are verses in your own words, each as long as what you wrote on it.
import fs from 'node:fs';
import path from 'node:path';
import { openStudio, ok } from './helpers/studio.mjs';

const t = await openStudio(), check = t.runner.check, [a, many] = [await t.archive(), await t.archive()];
const day = (dir, date, letters) => { const f = path.join(dir, 'memory/yours', date + '-entry.md'); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, `---\nid: h-${date}\ndate: ${date}\ntitle: ${date}\nkind: journal\n---\n\n${'stone ice '.repeat(Math.ceil(letters / 10)).slice(0, letters - 1)}.\n`); };
const DAYS = [['2025-11-20', 400], ['2025-11-11', 90], ['2025-08-30', 1600], ['2025-08-02', 25], ['2024-11-14', 900]]; // when, and how many letters
for (const [date, letters] of DAYS) day(a.dir, date, letters); for (let i = 0; i < 300; i++) day(many.dir, new Date(Date.UTC(2025, 10, 30) - i * 864e5).toISOString().slice(0, 10), 40 + (i * 37) % 900);

const open = async (at, light = 'day', o = {}) => { const p = t.watch(await (await t.context(o)).newPage()); await p.goto(`${at.base}/ui/index.html?fresh&theme=glossa&light=${light}&nohint#human-memory`); return p; };
const drawn = (p, n) => p.waitForFunction((n) => document.querySelectorAll('.fe i').length === n && document.querySelector('.gl-verses > canvas') && [...document.querySelectorAll('.fe i')].every((i) => getComputedStyle(i).opacity === '0'), n);
/** The place may be drawn afresh when the archive has news: it waits until the drawing is there. */
const there = (p) => p.waitForFunction(() => document.querySelector('.fe i') && document.querySelector('.gl-verses > canvas') && document.querySelector('.gl-seen').style.clipPath);
/** How far each line is painted, read from the drawing itself, and how long the line is. */
const reach = async (p) => { await there(p); return p.evaluate(() => {
  const c = document.querySelector('.gl-verses > canvas'), g = c.getContext('2d'), b = c.getBoundingClientRect(), k = c.width / b.width, tops = [...document.querySelectorAll('.fe i')].map((i) => i.getBoundingClientRect().top), half = Math.max(1, Math.floor(Math.min(...tops.slice(1).map((y, i) => y - tops[i])) / 2 - 1)), rows = Array.from({ length: 2 * half + 1 }, (_, l) => l);
  return [...document.querySelectorAll('.fe i')].map((i) => { const r = i.getBoundingClientRect(), row = g.getImageData(0, Math.round((r.top + .5 - b.top) * k) - half, c.width, rows.length).data; let far = 0; for (let x = 0; x < c.width; x++) if (rows.some((l) => row[(l * c.width + x) * 4 + 3] > 60)) far = x; return { long: r.width, reach: far / k + b.left - r.left, y: r.top }; });
}); };

for (const light of ['day', 'night']) await check(`every day is drawn as long as what you wrote on it, by ${light}`, async () => {
  const p = await open(a, light); await drawn(p, DAYS.length); const all = await reach(p);
  for (const l of all) ok(Math.abs(l.reach - l.long) < 4, `drawn as far as ${l.reach}, and it is ${l.long} long`);
  const by = (list, of) => list.map((x, i) => i).sort((x, y) => of(list[x]) - of(list[y])).join(); ok(by(all, (l) => l.reach) === by(DAYS, (d) => d[1]), 'the longest is the longest, and the shortest the shortest');
});
await check('three hundred days have room, and no name lies on a day', async () => {
  const p = await open(many); await p.waitForFunction(() => document.querySelector('.gl-verses > canvas')); const s = await p.evaluate(() => { const box = (e) => e.getBoundingClientRect(), lines = [...document.querySelectorAll('.fe i')].map(box), fe = box(document.querySelector('.fe')); return { low: lines.at(-1).bottom - fe.bottom, least: Math.min(...lines.slice(1).map((l, i) => l.top - lines[i].top)), over: [...document.querySelectorAll('.fe-year')].filter((n) => lines.some((l) => l.top > box(n).top && l.top < box(n).bottom)).length, days: document.querySelectorAll('.fe i').length }; });
  ok(s.low <= 0 && s.least >= 2.9 && !s.over && s.days > 60, JSON.stringify(s)); for (const l of await reach(p)) ok(Math.abs(l.reach - l.long) < 4, `drawn as far as ${l.reach}, and it is ${l.long} long`);
});
await check('red is beside the days you see, going on draws nothing, and a press leads to the day', async () => {
  const p = await open(a, 'day', { viewport: { width: 1280, height: 640 } }); await drawn(p, DAYS.length);
  await there(p); const red = () => p.evaluate(() => { const c = document.querySelector('.gl-seen'), [top, , low] = c.style.clipPath.match(/-?[\d.]+px/g).map(parseFloat), b = c.getBoundingClientRect(), on = [...document.querySelectorAll('.fe i.on')].map((i) => i.getBoundingClientRect().top), off = [...document.querySelectorAll('.fe i:not(.on)')].map((i) => i.getBoundingClientRect().top), inside = (y) => y > b.top + top && y < b.bottom - low; return { on: on.length, all: on.every(inside), off: off.filter(inside).length, c: c.style.clipPath }; });
  const was = await red(); ok(was.on && was.all && !was.off, JSON.stringify(was)); await p.evaluate(() => { window.changes = 0; new MutationObserver((l) => { changes += l.length; }).observe(document.querySelector('.gl-verses'), { childList: true, subtree: true }); });
  const last = await p.evaluate(() => { const r = [...document.querySelectorAll('.fe i')].at(-1).getBoundingClientRect(); return [r.left + 10, r.top + 1]; }); await p.mouse.click(...last);
  await p.waitForFunction(() => document.querySelector('.db').scrollTop > 0 && [...document.querySelectorAll('.fe i')].at(-1).classList.contains('on')); await p.waitForFunction((c) => document.querySelector('.gl-seen').style.clipPath !== c, was.c);
  const now = await red(); ok(now.all && !now.off, JSON.stringify(now)); ok(await p.evaluate(() => changes) === 0, 'something was drawn while you moved'); ok(await p.evaluate(() => document.querySelector('.gl-verses').getAttribute('aria-hidden')) === 'true', 'it is not read out');
  await p.focus('.fe-year:last-of-type'); await p.keyboard.press('Enter'); ok(await p.evaluate(() => !!document.activeElement.closest('.db-day')), 'by keyboard you come to the day');
});
await check('what you write today is drawn when you rest, and marked', async () => {
  const at = await t.archive(); for (const [date, letters] of DAYS) day(at.dir, date, letters); const p = await open(at); await drawn(p, DAYS.length); ok(await p.evaluate(() => document.querySelector('.gl-verses').dataset.today === ''), 'today has no words yet');
  await p.click('.db-day.today .db-text, .db-day.today .db-new'); await p.keyboard.type('Low water, and the boats lie on the sand.'); await drawn(p, DAYS.length + 1); await p.waitForFunction(() => document.querySelector('.gl-verses').dataset.today === '0'); const [first] = await reach(p); ok(Math.abs(first.reach - first.long) < 4, JSON.stringify(first));
});
await check('forced colours show the plain lines, and another look has nothing of it', async () => {
  const p = await open(a, 'day', { forcedColors: 'active' }); await p.waitForFunction(() => document.querySelector('.gl-verses')); ok(await p.evaluate(() => getComputedStyle(document.querySelector('.gl-verses')).display === 'none' && getComputedStyle(document.querySelector('.fe i')).opacity !== '0'), 'the lines are seen');
  const q = await open(a); await drawn(q, DAYS.length); await q.evaluate(() => AX.userSetTheme('mordant', { quiet: true })); await q.waitForFunction(() => document.documentElement.dataset.theme === 'mordant' && ![...document.querySelectorAll('.gl-verses')].some((x) => x.getClientRects().length) && [...document.querySelectorAll('.fe i')].length && [...document.querySelectorAll('.fe i')].every((i) => getComputedStyle(i).opacity !== '0'));
});
await check('no script and no mark of Markdown takes a day away, and the words stay as they are', async () => {
  const at = await t.archive(), files = [['2025-05-20', 'نزل المطر طوال الليل ولم نخرج من البيت.'], ['2025-05-18', '一晩中雨が降り、私たちは家から出なかった。'], ['2025-04-05', 'रात भर बारिश होती रही।'], ['2025-03-05', '- [ ] **tea** [[Notes/Salt|salt]]'], ['2025-02-04', '![[photo.png]]']].map(([d, words]) => { day(at.dir, d, 10); const f = path.join(at.dir, 'memory/yours', d + '-entry.md'); fs.writeFileSync(f, fs.readFileSync(f, 'utf8').replace(/stone[^]*$/, words + '\n')); return [f, fs.readFileSync(f, 'utf8')]; });
  const p = await open(at); await p.waitForFunction(() => document.querySelector('.gl-verses > canvas')); const all = await reach(p); ok(all.length >= 4, 'a line for every day with words: ' + all.length); for (const l of all) ok(l.reach > l.long * .8 && l.reach < l.long + 4, JSON.stringify(l));
  for (const [f, was] of files) ok(fs.readFileSync(f, 'utf8') === was, 'a file was changed');
});
await check('a verse says whose words it is, and today keeps its first words while you write further down', async () => {
  const at = await t.archive(), today = new Date().toLocaleDateString('sv'), put = (date, more, words) => { day(at.dir, date, 10); const f = path.join(at.dir, 'memory/yours', date + '-entry.md'); fs.writeFileSync(f, fs.readFileSync(f, 'utf8').replace('kind: journal\n', 'kind: journal\n' + more).replace(/stone[^]*$/, words + '\n')); };
  put('2025-05-20', '', 'My own words, and [a link](https://example.org/tide).'); put('2025-05-18', 'voice: claude\n', 'I looked at the tables for you.'); put(today, '', 'First words of the day.\n\nSecond words.');
  const c = await t.context(); await c.addInitScript(() => { window.set = []; const f = window.CanvasRenderingContext2D.prototype.fillText; window.CanvasRenderingContext2D.prototype.fillText = function (text, ...r) { if (document.querySelector('.gl-verses')) set.push([text, this.font, this.fillStyle, (parseFloat(this.letterSpacing) || 0) / parseFloat(this.font.match(/([\d.]+)px/)[1])]); return f.call(this, text, ...r); }; });
  const p = t.watch(await c.newPage()); await p.goto(`${at.base}/ui/index.html?fresh&theme=glossa&light=day&nohint#human-memory`); await drawn(p, 3); const face = async (word) => (await p.evaluate((w) => set.filter(([t]) => t.includes(w)).at(-1), word)) || [];
  ok(/Alegreya/.test((await face('own'))[1]), 'yours in your letter'); ok(/Plex Sans/.test((await face('looked'))[1]), 'an agent in its own: ' + await face('looked')); ok(!(await face('https'))[0], 'no address of a link');
  const inks = await p.evaluate(() => { const of = (w) => new Set(set.filter(([t]) => t.includes(w)).map((x) => x[2])).size; return { yours: of('own'), agent: of('looked'), apart: Math.max(...set.map((x) => x[3])) }; }); ok(inks.yours === 2 && inks.agent === 1, 'your words turn red where you are, and those of an agent keep its ink: ' + JSON.stringify(inks)); ok(inks.apart < .12, 'no word is pulled apart: ' + JSON.stringify(await p.evaluate(() => set.filter((x) => !(x[3] < .12)))));
  await p.click('.db-day.today .sheet > :last-child'); await p.evaluate(() => { set.length = 0; }); await p.keyboard.press('End'); await p.keyboard.type(' And many more of them, so that the day is longer than it was.'); await p.waitForFunction(() => set.some(([t]) => t.startsWith('irst words'))); ok(!(await face('econd words'))[0]?.startsWith('S'), 'the day begins as it began');
});
await t.finish();
