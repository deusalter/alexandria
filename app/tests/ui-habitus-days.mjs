#!/usr/bin/env node
// Habitus: the days beside the daybook are one arm with a barb for each line, as long as the line, and the lines stay what they were.
import fs from 'node:fs';
import path from 'node:path';
import { authenticateContext, createRunner, launchBrowser, startRealServer } from './ui-harness.mjs';
import { arm, barb } from '../ui/themes/habitus/barbs.js';

const points = (d) => [...d.matchAll(/([-\d.]+) ([-\d.]+)/g)].map((m) => m.slice(1).map(Number)), runner = createRunner(), ok = (cond, msg) => { if (!cond) throw new Error(msg); };
await runner.check('a barb ends where its line does, and barbs close together do not cross', () => {
  for (const u of [1, 1.5]) for (const long of [24, 90, 300]) {
    const d = barb(long, { up: false, down: false }, { u, reach: 16 * u, seed: 'a' }), at = [...d.matchAll(/([-\d.]+) ([-\d.]+)/g)].map((m) => m.slice(1).map(Number)), xs = at.map((p) => p[0]); ok(!/NaN|undefined|Infinity/.test(d), 'a hole in one'); ok(Math.abs(Math.max(...xs) - long) < 1.5 && Math.abs(Math.min(...xs) + 16 * u) < 1.5, `${long}: from ${Math.min(...xs)} to ${Math.max(...xs)}`);
    const other = [...barb(300, { up: false, down: false }, { u, reach: 16 * u, seed: 'b' }).matchAll(/([-\d.]+) ([-\d.]+)/g)].map((m) => m.slice(1).map(Number)); for (const [x, y] of at.filter((p) => p[0] > 8 * u)) { const near = other.reduce((a, b) => (Math.abs(b[0] - x) < Math.abs(a[0] - x) ? b : a)); ok(Math.abs(near[0] - x) > 8 * u || Math.abs(near[1] - y) < 3 * u, `at ${x} it is ${near[1] - y} from one that began beside it`); }
  }
  // The page takes the line nearest to the hand, and lines stand 3 pixels apart: along its outer half a barb must lie on its own.
  for (const u of [1, 1.5]) for (const [up, down] of [[false, false], [true, false], [false, true]]) for (const long of [24 * u, 90, 200, 300]) for (const [x, y] of points(barb(long, { up: false, down: false }, { u, reach: 16 * u, seed: 'c' })).concat(points(barb(long, { up, down }, { u, reach: 16 * u, seed: 'c' }).split('Z')[0]))) if (x >= long / 2) ok(Math.abs(y - .5) < 1.5, `of ${long} at ${x} it is drawn at ${y}, on another day`);
  const joints = (n) => arm({ foot: 400, joints: Array.from({ length: n }, (_, i) => 30 * i), u: 1, x: 8 }).length; ok(joints(0) < joints(2) && joints(2) < joints(9), 'months are not on the arm'); ok(!/NaN|undefined|Infinity/.test(arm({ foot: 12, joints: [], u: 1, x: 8 })), 'a hole in a short one');
});

const srv = await startRealServer(), browser = await launchBrowser(), errors = [];
try {
  const day = (ago) => { const d = new Date(Date.now() - ago * 864e5); return new Date(d - d.getTimezoneOffset() * 6e4).toISOString().slice(0, 10); }, dir = path.join(srv.archiveDir, 'memory/yours'); fs.mkdirSync(dir, { recursive: true });
  [1, 2, 3, 40, 41, 100, 400].forEach((ago, i) => fs.writeFileSync(path.join(dir, `${day(ago)}-entry.md`), `---\nid: h-${day(ago)}\ndate: ${day(ago)}\ntitle: ${day(ago)}\nkind: journal\n---\n\n${'Rain on the water. '.repeat([2, 30, 9, 4, 60, 1, 12][i])}\n`));
  const context = await browser.newContext({ viewport: { width: 1280, height: 800 }, reducedMotion: 'reduce' }); await authenticateContext(context, srv);
  const page = await context.newPage(); page.on('pageerror', (e) => errors.push(e.message));
  const open = async (theme = 'habitus') => { await page.goto('about:blank'); await page.goto(`${srv.baseUrl}/ui/index.html?theme=${theme}&light=day&nohint#human-memory`, { waitUntil: 'load' }); await page.waitForSelector('.db-day'); };
  const lines = () => page.evaluate(() => { const all = [...document.querySelectorAll('.fe i')], room = document.querySelector('.fe').clientWidth - parseFloat(getComputedStyle(document.querySelector('.fe')).paddingLeft); return all.map((i) => { const r = i.getBoundingClientRect(), b = i.querySelector('.hb-barb path')?.getBoundingClientRect(); return { share: r.width / room, set: parseFloat(i.style.width) / 100, end: r.right, barb: b?.right, n: i.childElementCount, on: i.classList.contains('on'), colour: getComputedStyle(i).color, bare: getComputedStyle(i).backgroundColor }; }); });
  await runner.check('a barb for each line, as long as the line, which is as long as the page made it', async () => {
    await open(); await page.waitForSelector('.hb-arm', { state: 'attached' }); const all = await lines(); ok(all.length === 7 && all.every((l) => l.n === 1), JSON.stringify(all)); for (const l of all) ok(Math.abs(l.end - l.barb) < 2.5 && Math.abs(l.share - l.set) < .01, JSON.stringify(l));
    const longest = all.reduce((a, b) => (b.share > a.share ? b : a)); ok(all.indexOf(longest) === 4, 'the longest day has not the longest barb');
  });
  await runner.check('the days in sight are in the colour of the place you are in, and pressing one still goes there', async () => {
    const all = await lines(), colours = (on) => new Set(all.filter((l) => l.on === on).map((l) => l.colour)); if (all.some((l) => l.on) && all.some((l) => !l.on)) ok(![...colours(true)].some((c) => colours(false).has(c)), 'they look alike'); ok(all.every((l) => /, 0\)|transparent/.test(l.bare)), 'the old line is still there');
    const last = page.locator('.fe i').last(), box = await last.boundingBox(); await page.mouse.click(box.x + 20, box.y); await page.waitForFunction(() => [...document.querySelectorAll('.fe i')].at(-1).classList.contains('on'));
    await page.locator('.fe-month').first().focus(); ok(await page.evaluate(() => document.activeElement.matches('.fe-month')), 'a month cannot be reached');
  });
  await runner.check('it is out of the way of hand and ear, and of the words', async () => {
    const it = await page.evaluate(() => { const s = document.querySelector('.hb-arm'), r = Math.min(...[...s.querySelectorAll('path')].map((p) => p.getBoundingClientRect().left)); return { ear: [s, ...document.querySelectorAll('.hb-barb')].every((x) => x.getAttribute('aria-hidden') === 'true' && getComputedStyle(x).pointerEvents === 'none'), clear: r > document.querySelector('.nt-leaf').getBoundingClientRect().right, wide: document.documentElement.scrollWidth <= innerWidth }; }); ok(it.ear && it.clear && it.wide, JSON.stringify(it));
  });
  await runner.check('with very many days in a low window all of the arm is in sight', async () => {
    for (let ago = 5; ago < 1500; ago++) fs.writeFileSync(path.join(dir, `${day(ago)}-entry.md`), `---\nid: h-${day(ago)}\ndate: ${day(ago)}\ntitle: ${day(ago)}\nkind: journal\n---\n\n${'Rain. '.repeat(1 + ago * 7 % 40)}\n`);
    await page.setViewportSize({ width: 1280, height: 560 }); await open(); await page.waitForFunction(() => document.querySelectorAll('.hb-barb').length > 60, null, { timeout: 20000 }); const over = await page.evaluate(() => Math.max(...[...document.querySelectorAll('.hb-arm path')].map((p) => p.getBoundingClientRect().bottom)) - innerHeight); ok(over <= 0, `${over} pixels are cut off`); await page.setViewportSize({ width: 1280, height: 800 });
  });
  await runner.check('drawn afresh it is still one arm, and another theme has its lines as before', async () => {
    await page.setViewportSize({ width: 1500, height: 900 }); await page.waitForFunction(() => document.querySelectorAll('.hb-arm').length === 1 && [...document.querySelectorAll('.fe i')].every((i) => i.childElementCount === 1)); await page.setViewportSize({ width: 1280, height: 800 });
    await open('mordant'); await page.waitForSelector('.fe i', { state: 'attached' }); ok(!(await page.locator('.hb-arm, .hb-barb').count()), 'in Mordant'); ok(await page.evaluate(() => (() => { const fe = document.createElement('div'), i = document.createElement('i'); fe.className = 'fe'; fe.append(i); document.querySelector('.nt-side').append(fe); const c = getComputedStyle(i), seen = parseFloat(c.height) >= 1 && !/, 0\)|transparent/.test(c.backgroundColor); fe.remove(); return seen; })()), 'a plain line is not seen in Mordant');
  });
  await runner.check('no page threw an error', async () => ok(!errors.length, errors.join('; ')));
} finally { await browser.close(); await srv.stop(); }
process.exit(runner.finish() ? 1 : 0);
