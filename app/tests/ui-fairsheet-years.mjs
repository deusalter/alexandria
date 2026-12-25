#!/usr/bin/env node
// Fair Sheet: beside your sources runs a coast of their years, and it says what is so: a light for each at its own year, a
// ring open once for each thing that is missing in the entry, the land furthest out where most of them lie, the chosen lit.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { authenticateContext, startRealServer, launchBrowser, createRunner, patient } from './ui-harness.mjs';

const ok = (yes, what) => { if (!yes) throw new Error(what); }, equal = (a, b, what = '') => ok(JSON.stringify(a) === JSON.stringify(b), `${what}: ${JSON.stringify(a)}, not ${JSON.stringify(b)}`), dir = fs.mkdtempSync(path.join(os.tmpdir(), 'alex-fairsheet-years-')), at = path.join(dir, 'scholar', 'sources'); fs.mkdirSync(at, { recursive: true });
const source = (id, family, year, more = { publisher: 'Pike', 'publisher-place': 'Hull' }) => fs.writeFileSync(path.join(at, id + '.json'), JSON.stringify({ id, type: 'book', title: 'On ' + id, author: [{ family, given: 'A.' }], ...(year && { issued: { 'date-parts': [[year]] } }), ...more }));
source('ebb', 'Ash', 1700); source('flood', 'Birch', 1800, {}); source('slack', 'Cole', 1802, { 'publisher-place': 'Hull' }); source('neap', 'Dale', 1804); source('spring', 'Elm', null);
const runner = createRunner(), [srv, browser] = await Promise.all([startRealServer({ archiveDir: dir, keepArchive: true }), launchBrowser()]), errors = [];
const open = async (o = {}, theme = 'fairsheet') => { const c = await browser.newContext({ viewport: { width: 1280, height: 800 }, reducedMotion: 'reduce', ...o }); await authenticateContext(c, srv); const p = await c.newPage(); p.setDefaultTimeout(patient(15000)); p.on('pageerror', (e) => errors.push(e.message)); await p.goto(`${srv.baseUrl}/ui/index.html?fresh&theme=${theme}&light=day&nohint#sources`); return p; };
const lights = (p, n) => p.waitForFunction((n) => document.querySelectorAll('.fs-years .light').length === n, n);
const seen = (p) => p.evaluate(() => {
  const box = (e) => e.getBoundingClientRect(), svg = document.querySelector('.fs-years'), coast = svg.querySelector('.coast'), long = coast.getTotalLength(), pts = Array.from({ length: 900 }, (_, i) => coast.getPointAtLength(long * i / 899)), out = pts.reduce((a, b) => (b.x > a.x ? b : a));
  return { lights: [...svg.querySelectorAll('.light')].map((l) => { const c = l.querySelector('.lamp'); return { year: +l.dataset.year, y: +c.getAttribute('cy'), off: Math.min(...pts.map((p) => Math.hypot(p.x - c.getAttribute('cx'), p.y - c.getAttribute('cy')))), arcs: l.querySelector('.ring').getAttribute('d').match(/M/g).length, whole: l.querySelector('.ring').getTotalLength() > 6 * l.querySelector('.glow').getAttribute('r'), lit: l.classList.contains('lit') }; }).sort((a, b) => a.year - b.year),
    out: out.y, rounds: [...svg.querySelectorAll('text')].map((t) => [+t.textContent, +t.getAttribute('y')]), over: [...document.querySelectorAll('.src-side > *, .sources .src')].filter((e) => { const a = box(e), b = box(svg); return a.width && a.height && a.right > b.left + 1 && a.left < b.right - 1 && a.bottom > b.top + 1 && a.top < b.bottom - 1; }).map((e) => e.className), hidden: svg.getAttribute('aria-hidden') };
});

await runner.check('each source has its light at its year, its ring open for what is missing, and the land lies where most are', async () => {
  const p = await open(); await lights(p, 4); const s = await seen(p); equal(s.lights.map((l) => l.year), [1700, 1800, 1802, 1804], 'one without a year has none'); ok(s.lights.every((l) => l.off < 2), 'on the coast'); equal([s.hidden, s.over], ['true', []], 'nothing lies on the names or the list');
  const [a, , , d] = s.lights, per = (d.y - a.y) / 104; for (const l of s.lights) ok(Math.abs(l.y - a.y - per * (l.year - 1700)) < .5, 'as far down as its year: ' + l.year); ok(s.rounds.length > 2, 'round years'); const [one, two] = s.rounds; ok(Math.abs((two[1] - one[1]) / (two[0] - one[0]) - per) < .02, 'by the same measure');
  ok(Math.abs(s.out - s.lights[2].y) < 8, 'the furthest land is where three lie'); equal(s.lights.map((l) => [l.arcs, l.whole]), [[1, true], [2, false], [1, false], [1, true]], 'the rings');
});
await runner.check('the chosen one is lit, what you look for is what is drawn, and a source that is mended closes its ring', async () => {
  const p = await open(); await lights(p, 4); await p.focus('.pp-find'); await p.keyboard.press('ArrowDown'); await p.waitForFunction(() => document.querySelectorAll('.fs-years .lit').length === 1); const row = await p.textContent('.src[aria-selected=true] .src-when'); equal((await seen(p)).lights.filter((l) => l.lit).map((l) => l.year), [+row], 'lit');
  await p.fill('.pp-find', 'Birch'); await lights(p, 1); await p.fill('.pp-find', ''); await lights(p, 4); source('flood', 'Birch', 1760); await p.waitForFunction(() => document.querySelector('.fs-years [data-year="1760"][data-gaps="0"]')); equal((await seen(p)).lights.map((l) => l.year), [1700, 1760, 1802, 1804]);
  await p.evaluate(() => AX.userSetTheme('mordant', { quiet: true })); await p.waitForFunction(() => document.documentElement.dataset.theme === 'mordant' && ![...document.querySelectorAll('.fs-years')].some((x) => x.getClientRects().length));
});
await runner.check('there is no coast where there is no room for one, and years before Christ stand before the others', async () => {
  source('flood', 'Birch', -300); const p = await open(); await p.waitForFunction(() => document.querySelector('.fs-years [data-year="-300"]')); equal((await seen(p)).lights.map((l) => l.year), [-300, 1700, 1802, 1804]); const s = await seen(p); ok(s.lights.every((l, i, all) => !i || l.y > all[i - 1].y), 'in order');
  await p.setViewportSize({ width: 1280, height: 420 }); await p.waitForFunction(() => !document.querySelector('.fs-years')); await p.setViewportSize({ width: 700, height: 800 }); await lights(p, 4); equal((await seen(p)).over, [], 'in a small window');
});
await runner.check('a day before the year and a century are no years, the chosen light stands in front, and among very many only its ring is drawn', async () => {
  const p = await open(); await lights(p, 4); equal(await p.evaluate(async () => { const { yearOf } = await import('/ui/themes/fairsheet/years.js'); return ['15 May 1999', '10th century', '370 BC', 'c. 215', 'n.d.'].map(yearOf); }), [1999, null, -370, 215, null]);
  ok((await seen(p)).rounds.every(([y]) => y <= new Date().getFullYear()), 'no year to come'); await p.focus('.pp-find'); await p.keyboard.press('ArrowDown'); await p.waitForFunction(() => document.querySelector('.fs-years .lit') && !document.querySelector('.fs-years .lit').nextSibling);
  for (let i = 0; i < 70; i++) source('x' + i, 'Many ' + i, 2020); await lights(p, 74); const rings = await p.evaluate(() => [...document.querySelectorAll('.fs-years .ring')].filter((r) => r.getClientRects().length && getComputedStyle(r).display !== 'none').length); ok(rings <= 1, 'rings: ' + rings);
});
await runner.check('books of your Library that are no sources yet are not drawn as if you cited them', async () => {
  for (const f of fs.readdirSync(at)) fs.rmSync(path.join(at, f)); fs.cpSync(path.join(import.meta.dirname, '../dev-archive/books/w-moby-dick'), path.join(dir, 'books/w-moby-dick'), { recursive: true });
  await patientShelf(); async function patientShelf() { for (let i = 0; ; i++) { const p = await open(); if (await p.waitForSelector('.src-shelf ~ .src', { timeout: 4000 }).catch(() => null)) { await p.waitForTimeout(400); equal(await p.locator('.fs-years').count(), 0, 'a coast'); return; } ok(i < 5, 'the book is listed'); await p.close(); } }
});
await browser.close(); await srv.stop(false); fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5 }); if (errors.length) console.log('FAIL the page raised errors: ' + errors[0]);
process.exit(runner.finish() || errors.length ? 1 : 0);
