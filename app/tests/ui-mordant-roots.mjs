#!/usr/bin/env node
// Mordant, the daybook: the days beside your pages are the roots of its plant. Each is as long as what you wrote that day, and leaves
// the middle at the height of its line; today stands above the ground, in bud until you write; and nothing is drawn while you scroll.
import { DAYBOOK } from './helpers/daybook.mjs';
import fs from 'node:fs';
import path from 'node:path';
import { equal, ok, openStudio } from './helpers/studio.mjs';

const t = await openStudio(), check = t.runner.check, a = await t.archive(), now = await t.archive(), many = await t.archive(), two = await t.archive();
const day = (dir, date, letters) => { const f = path.join(dir, 'memory/yours', date + '-entry.md'); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, `---\nid: h-${date}\ndate: ${date}\ntitle: ${date}\nkind: journal\n---\n\n${'stone ice '.repeat(Math.ceil(letters / 10)).slice(0, letters - 1)}.\n`); };
const DAYS = [['2025-11-20', 400], ['2025-08-11', 100], ['2025-08-10', 1600], ['2025-05-02', 25], ['2024-11-14', 900]];
for (const [date, letters] of DAYS) for (const x of [a, now, two]) day(x.dir, date, letters);
for (let i = 0; i < 500; i++) day(many.dir, new Date(Date.UTC(2025, 10, 30) - i * 864e5).toISOString().slice(0, 10), 40 + (i * 37) % 300);

const open = async (from, { light = 'day', theme = 'mordant', size = [1280, 800], more = {} } = {}) => { const p = t.watch(await (await t.context({ viewport: { width: size[0], height: size[1] }, ...more })).newPage()); await p.goto(`${from.base}/ui/index.html?fresh&nohint&theme=${theme}&light=${light}${DAYBOOK}`); await p.waitForSelector('.fe i', { state: 'attached' }); return p; };
const rooted = (p, days = 0) => p.waitForFunction((days) => { if (document.querySelectorAll('.db-day').length < days) return false; const all = [...document.querySelectorAll('.fe i')]; return all.length && all.every((i) => i.querySelectorAll('.m-rootlet').length === 1) && document.querySelectorAll('.m-taproot').length === 1; }, days);
/** For each line: how far its root reaches from the middle, in parts of the room there is; to which side; and how far from its line it begins and ends. */
const look = (p) => p.evaluate(() => {
  const f = document.querySelector('.fe').getBoundingClientRect(), mid = f.left + f.width / 2;
  return [...document.querySelectorAll('.fe i')].map((i) => { const b = i.querySelector('path').getBoundingClientRect(), y = i.getBoundingClientRect().top, right = b.right - mid > mid - b.left; return { far: (right ? b.right - mid : mid - b.left) / (f.width / 2), right, off: Math.max(y - b.top, b.bottom - y), on: i.classList.contains('on'), colour: getComputedStyle(i.querySelector('path')).fill, bare: getComputedStyle(i).backgroundColor }; });
});

await Promise.all([
  check('there are as many roots as days, each as long as what you wrote, on either side in turn', async () => {
    for (const size of [[1280, 800], [1920, 1080]]) {
      const p = await open(a, { size }); await rooted(p); const all = await look(p); equal(all.length, DAYS.length);
      all.forEach((x, i) => { const due = .14 + .86 * Math.sqrt(DAYS[i][1] / 1600); ok(Math.abs(x.far - due) < .05, `${DAYS[i][0]} at ${size}: ${x.far.toFixed(2)}, ${due.toFixed(2)} by what is written`); equal(x.right, i % 2 === 1); ok(x.off < 12, `it leaves its line by ${x.off}`); });
      equal(all.reduce((m, x, i) => (x.far > all[m].far ? i : m), 0), 2, 'the longest day'); await p.context().close();
    }
  }),
  check('the days in sight are told apart, a press on a root goes to its day, and a month is reached by keyboard', async () => {
    const p = await open(many); await rooted(p, 500); const all = await look(p), of = (on) => new Set(all.filter((x) => x.on === on).map((x) => x.colour)); equal([of(true).size, of(false).size], [1, 1]); ok(![...of(true)].some((c) => of(false).has(c)), 'they look alike'); ok(all.every((x) => /, 0\)|transparent/.test(x.bare)), 'the plain line is still there');
    const at = await p.evaluate(() => { const b = [...document.querySelectorAll('.fe i')][60].getBoundingClientRect(); return [b.left + 40, b.top]; }); await p.mouse.click(...at); await p.waitForFunction(() => { const on = [...document.querySelectorAll('.fe i')].flatMap((x, i) => (x.classList.contains('on') ? [i] : [])); return on.some((i) => Math.abs(i - 60) < 3); });
    await p.locator('.fe-year').nth(1).focus(); equal(await p.evaluate(() => document.activeElement.textContent), '2024'); await p.context().close();
  }),
  check('with 500 days in a low window all of it is in sight, clear of the page, and silent', async () => {
    const p = await open(many, { size: [1280, 560], light: 'night' }); await rooted(p, 500);
    equal(await p.evaluate(() => { const s = document.querySelector('.m-taproot'), all = [...s.querySelectorAll('path')].map((x) => x.getBoundingClientRect()); return [Math.max(...all.map((b) => b.bottom)) <= innerHeight, Math.min(...all.map((b) => b.left)) > document.querySelector('.nt-leaf').getBoundingClientRect().right, [s, ...document.querySelectorAll('.m-rootlet')].every((x) => x.getAttribute('aria-hidden') === 'true' && getComputedStyle(x).pointerEvents === 'none')]; }), [true, true, true]); await p.context().close();
  }),
  check('today is a bud until you write, then a flower with a root of its own', async () => {
    const p = await open(now, { size: [1280, 560] }); await rooted(p); equal(await p.locator('.m-taproot .m-bud').count(), 1); await p.locator('.today .db-write').first().fill('stone ice '.repeat(30)); await p.waitForFunction((n) => document.querySelectorAll('.fe i').length === n, DAYS.length + 1); await rooted(p); equal([await p.locator('.m-taproot .m-open').count(), await p.locator('.m-taproot .m-bud').count()], [1, 0]);
    await p.context().close();
  }),
  check('what you wrote today in another window opens the bud too', async () => {
    const p = await open(two), date = await p.locator('.db-day.today').getAttribute('data-date'); await rooted(p); equal(await p.locator('.m-taproot .m-bud').count(), 1); await p.locator('.today .db-write').focus(); await two.api('POST', '/api/memory', { date, title: 'From elsewhere', body: 'Stone and ice.' }); await p.waitForSelector('.m-taproot .m-open', { state: 'attached' }); equal(await p.locator('.db-day.today textarea').first().inputValue(), ''); await p.context().close();
  }),
  check('scrolling draws nothing', async () => {
    const p = await open(a, { size: [1280, 560] }); await rooted(p); await p.waitForTimeout(400);
    const [moved, changes] = await p.evaluate(async () => { let n = 0; new MutationObserver((l) => { for (const m of l) n += m.addedNodes.length; /* what goes is the flat colour of a leaf, once it is painted */ }).observe(document.querySelector('.nt-side'), { childList: true, subtree: true }); const s = document.querySelector('.db'); for (let i = 0; i < 12; i++) { s.scrollTop += 30; await new Promise(requestAnimationFrame); } return [s.scrollTop, n]; }); ok(moved > 0, 'the page goes on'); equal(changes, 0); await p.context().close();
  }),
  check('a narrow window has no room for them, and when it is wide again they are there', async () => {
    const p = await open(a), wrong = []; p.on('console', (m) => m.type() === 'error' && wrong.push(m.text())); await rooted(p); await p.setViewportSize({ width: 700, height: 800 }); await p.waitForFunction(() => !document.querySelector('.nt-side').offsetWidth); await p.waitForTimeout(300); await p.setViewportSize({ width: 1280, height: 800 }); await p.waitForFunction(() => document.querySelector('.nt-side').offsetWidth); await rooted(p); equal(wrong, []); await p.context().close();
  }),
  check('in forced colours the roots have the colour of the text, and nothing of them stays in another theme', async () => {
    const q = await open(a, { more: { forcedColors: 'active', colorScheme: 'dark' } }); await rooted(q); equal((await look(q)).find((x) => !x.on)?.colour ?? 'rgb(255, 255, 255)', 'rgb(255, 255, 255)'); equal(await q.evaluate(() => getComputedStyle(document.querySelector('.m-taproot')).color), 'rgb(255, 255, 255)'); await q.context().close();
    const p = await open(a); await rooted(p); await p.evaluate(async () => (await import('/ui/js/themes.js')).setTheme('glossa')); await p.waitForFunction(() => document.documentElement.dataset.theme === 'glossa' && document.querySelector('.fe i') && ![...document.querySelectorAll('.m-taproot, .m-rootlet')].some((x) => x.getClientRects().length)); ok(await p.evaluate(() => (() => { const fe = document.createElement('div'), i = document.createElement('i'); fe.className = 'fe'; fe.append(i); document.querySelector('.nt-side').append(fe); const c = getComputedStyle(i), seen = parseFloat(c.height) >= 1 && !/, 0\)|transparent/.test(c.backgroundColor); fe.remove(); return seen; })()), 'a plain line is seen again');
    await p.evaluate(async () => (await import('/ui/js/themes.js')).setTheme('mordant')); await rooted(p); await p.context().close();
  }),
]);
await t.finish();
