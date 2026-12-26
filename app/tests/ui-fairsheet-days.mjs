#!/usr/bin/env node
// Fair Sheet: the days you wrote on are a coast, and it says what is so: an island for every month, the land out to the end of
// each day's line, a bay between days that lie apart and none between two that follow each other. It changes as you write.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { authenticateContext, startRealServer, launchBrowser, createRunner, patient } from './ui-harness.mjs';

const ok = (yes, what) => { if (!yes) throw new Error(what); }, dir = fs.mkdtempSync(path.join(os.tmpdir(), 'alex-fairsheet-days-')), yours = path.join(dir, 'memory', 'yours'); fs.mkdirSync(yours, { recursive: true });
const DAYS = [['2025-05-20', 9], ['2025-05-19', 8], ['2025-05-04', 8], ['2025-05-03', 3], ['2025-03-02', 5]];   // two that follow each other, fifteen days without a word, two again; and one alone
for (const [d, n] of DAYS) fs.writeFileSync(path.join(yours, d + '-entry.md'), `---\nid: h-${d}\ndate: ${d}\ntitle: ${d}\nkind: journal\n---\n\n${'The tide went out. '.repeat(n)}\n`);
const runner = createRunner(), [srv, browser] = await Promise.all([startRealServer({ archiveDir: dir, keepArchive: true }), launchBrowser()]), errors = [];
const open = async (light, height = 800) => { const c = await browser.newContext({ viewport: { width: 1280, height }, reducedMotion: 'reduce' }); await authenticateContext(c, srv); const p = await c.newPage(); p.setDefaultTimeout(patient(15000)); p.on('pageerror', (e) => errors.push(e.message)); await p.goto(`${srv.baseUrl}/ui/index.html?fresh&theme=fairsheet&light=${light}&nohint#human-memory`); return p; };
/** How far the land reaches at a height of the window, and where the lines and the names stand. */
const seen = (p) => p.evaluate(() => {
  const lands = [...document.querySelectorAll('.fs-days .land')], box = (el) => el.getBoundingClientRect(), left = box(document.querySelector('.fe')).left;
  const reach = (y) => { let far = 0; for (const l of lands) { const b = box(l), clip = box(l.ownerSVGElement), m = l.getScreenCTM().inverse(); if (y < b.top || y > b.bottom || y < clip.top) continue; for (let x = b.left; x <= b.right + 1; x += .5) if (l.isPointInFill(Object.assign(l.ownerSVGElement.createSVGPoint(), { x, y }).matrixTransform(m))) far = Math.max(far, x - left); } return far; };
  const lines = [...document.querySelectorAll('.fe i')].map((i) => { const b = box(i); return { y: b.top + b.height / 2, long: b.width }; });
  return { lines: lines.map((l) => ({ ...l, reach: [-.4, -.2, 0, .2, .4].map((d) => reach(l.y + d)).sort((a, b) => Math.abs(a - l.long) - Math.abs(b - l.long))[0] })), between: lines.slice(1).map((l, i) => { let least = 1e9; for (let y = lines[i].y; y <= l.y; y += .1) least = Math.min(least, reach(y)); return least; }), islands: lands.length,
    wet: [...document.querySelectorAll('.fe-year')].filter((n) => { const b = box(n); return lands.some((l) => { const c = l.closest('svg').getAttribute('y') * 1 + box(document.querySelector('.fs-days')).top, h = l.closest('svg').height.baseVal.value; return c < b.bottom - .5 && c + h > b.top + .5; }); }).length, words: document.querySelector('.fs-days').textContent, hidden: document.querySelector('.fs-days').getAttribute('aria-hidden') };
});
const drawn = (p, n) => p.waitForFunction((n) => document.querySelectorAll('.fe i').length === n && document.querySelectorAll('.fs-days').length === 1, n).catch(async () => { throw new Error(`${n} lines never come: ${await p.evaluate(() => [document.querySelectorAll('.fe i').length, 'lines,', document.querySelectorAll('.fs-days').length, 'drawings; the keyboard is at', document.activeElement.outerHTML.slice(0, 160), ' ', document.querySelector('.db')?.innerText.slice(0, 400)].join(' '))}`); });

await runner.check('the land reaches to the end of every line, with a bay where days without a word lie between', async () => {
  const p = await open('day'); await drawn(p, 5); const s = await seen(p); ok(s.islands === 2, 'an island for each month: ' + s.islands); ok(s.wet === 0 && !s.words && s.hidden === 'true', 'names lie clear of the sea, and none is added');
  for (const l of s.lines) ok(l.reach > l.long - 5 && l.reach < l.long + 1.5, `the land ends at ${l.reach}, the line at ${l.long}`);
  const [together, apart, again] = s.between, low = (i) => Math.min(s.lines[i].reach, s.lines[i + 1].reach); ok(together > low(0) - 3, 'no bay between two days that follow each other: ' + together); ok(apart < low(1) * .5, 'a deep one after fifteen days without a word: ' + apart); ok(again > low(2) - 3, 'and none again: ' + again);
});
await runner.check('the first words of today make a new island, and more words more land', async () => {
  const p = await open('night'); await drawn(p, 5); await p.click('.db-day.today .db-text, .db-day.today .db-new'); await p.keyboard.type('Low water.'); await drawn(p, 6); await p.waitForFunction(() => document.querySelectorAll('.fs-days .land').length === 3); const was = (await seen(p)).lines[0];
  await p.keyboard.type(' The boats lie on the sand, and nobody is in a hurry to be anywhere else today.'); await p.waitForFunction((w) => document.querySelector('.fe i').getBoundingClientRect().width > w + 20, was.long); await drawn(p, 6); const now = (await seen(p)).lines[0]; ok(now.reach > was.reach + 15, `it was ${was.reach} and is ${now.reach}`);
});
await runner.check('an earlier day that is emptied takes its own land away and leaves the bays of the others', async () => {
  const p = await open('day'); await drawn(p, 6); const bays = () => p.evaluate(() => [...document.querySelectorAll('.fs-days .land')].reduce((n, l) => n + l.getAttribute('d').match(/C/g).length, 0)), was = await bays();
  const day = p.locator('.db-day[data-date="2025-03-02"]'); await day.locator('.db-text').first().click(); await day.locator('.md-edit:focus').waitFor(); await p.keyboard.press('Control+a'); await p.keyboard.press('Delete'); await drawn(p, 5); await p.waitForTimeout(300); const now = await bays(); ok(was - now === 2, `only the two sides of its own island go: ${was}, then ${now}`);
  await p.keyboard.type('The tide went out. The tide went out. The tide went out. The tide went out. The tide went out.'); await drawn(p, 6); await p.waitForTimeout(300); ok(await bays() === was, 'as it was');
});
await runner.check('scrolling draws nothing, and in another theme the lines are as they were', async () => {
  const p = await open('day', 560); await drawn(p, 6); await p.evaluate(() => { window.changes = 0; new MutationObserver((l) => { changes += l.length; }).observe(document.querySelector('.nt-side'), { childList: true, subtree: true }); }); await p.evaluate(async () => { for (let i = 0; i < 12; i++) { document.querySelector('.db.scroller').scrollTop += 30; // found anew each time: the page may be drawn again for what the check before wrote
    await new Promise(requestAnimationFrame); } }); ok(await p.evaluate(() => document.querySelector('.db.scroller').scrollTop) > 0, 'the page goes on'); ok(await p.evaluate(() => changes) === 0, 'something was drawn while it was scrolled');
  await p.evaluate(() => AX.userSetTheme('mordant', { quiet: true })); await p.waitForFunction(() => document.documentElement.dataset.theme === 'mordant' && ![...document.querySelectorAll('.fs-days')].some((x) => x.getClientRects().length) && document.querySelector('.fe i') && (() => { const fe = document.createElement('div'), i = document.createElement('i'); fe.className = 'fe'; fe.append(i); document.querySelector('.nt-side').append(fe); const c = getComputedStyle(i), seen = parseFloat(c.height) >= 1 && !/, 0\)|transparent/.test(c.backgroundColor); fe.remove(); return seen; })());
});
await browser.close(); await srv.stop(false); fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5 }); if (errors.length) console.log('FAIL the page raised errors: ' + errors[0]);
process.exit(runner.finish() || errors.length ? 1 : 0);
