#!/usr/bin/env node
// Lucubration, the daybook: beside each day the moon as it truly stood that evening, and today's in the empty sky. Held to new and full moons that everybody could see.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { authenticateContext, createRunner, launchBrowser, patient, startRealServer } from './ui-harness.mjs';

const runner = createRunner(), dir = fs.mkdtempSync(path.join(os.tmpdir(), 'alex-moon-'));
// Two eclipses of the sun, two of the moon, a half moon growing and one waning: the moments are those of the almanacs, in universal time.
const KNOWN = [['2024-04-08T18:21Z', 0], ['2026-08-12T17:37Z', 0], ['2025-03-14T06:55Z', 180], ['2025-09-07T18:09Z', 180], ['2024-04-15T19:13Z', 90], ['2024-05-01T11:27Z', 270], ['2000-01-06T18:14Z', 0], ['2000-01-21T04:40Z', 180]];
const DAYS = { '2024-04-08': 0, '2024-04-15': 90, '2025-09-07': 180, '2024-05-01': 270 }, off = (a, b) => Math.abs(((a - b) % 360 + 540) % 360 - 180);
fs.mkdirSync(path.join(dir, 'memory/yours'), { recursive: true });
for (const day of Object.keys(DAYS)) fs.writeFileSync(path.join(dir, `memory/yours/${day}-entry.md`), `---\nid: h-${day}\ndate: ${day}\ntitle: ${day}\nkind: journal\n---\n\nLooked up for a while.\n`);
const srv = await startRealServer({ archiveDir: dir }), browser = await launchBrowser(), errors = [];
const open = async (light, width = 1280, hash = '#human-memory', now = null) => {
  const c = await browser.newContext({ viewport: { width, height: 800 }, reducedMotion: 'reduce', timezoneId: 'UTC' }); await authenticateContext(c, srv);
  const p = await c.newPage(); p.setDefaultTimeout(patient(12000)); p.on('pageerror', (e) => errors.push(e.message)); if (now) await p.clock.setFixedTime(now); await p.goto(`${srv.baseUrl}/ui/index.html?theme=lucubration&light=${light}&nohint${hash}`); return p;
};
try {
  await runner.check('the phase is right to a degree at new, half and full moons that are known', async () => {
    const p = await open('night'), got = await p.evaluate(async (all) => { const { phase } = await import('/ui/themes/lucubration/moon.js'); return all.map(([t]) => phase(new Date(t))); }, KNOWN);
    got.forEach((at, i) => assert.ok(off(at, KNOWN[i][1]) < 1, `${KNOWN[i]}: ${at}`)); await p.context().close();
  });
  await runner.check('a new moon is dark, a growing one is lit at the right, a full one all over, a waning one at the left', async () => {
    const p = await open('night'), got = await p.evaluate(async () => {
      const { NIGHT, paint } = await import('/ui/themes/lucubration/moon.js'), pen = Object.assign(document.createElement('canvas'), { width: 60, height: 60 }).getContext('2d'), side = (x) => { const d = pen.getImageData(x, 20, 12, 20).data; let s = 0; for (let i = 0; i < d.length; i += 4) s += d[i]; return s / (d.length / 4) > 120 ? 1 : 0; };
      return [0, 90, 180, 270].map((at) => { paint(pen, 0, 60, at, NIGHT); return `${side(8)}${side(40)}`; });
    }); assert.deepEqual(got, ['00', '01', '11', '10']); await p.context().close();
  });
  await Promise.all(['night', 'day'].map((light) => runner.check(`each day has the moon of its own evening, and the controls stay where they are (${light})`, async () => {
    const p = await open(light); await p.waitForSelector('.luc-tonight canvas'); const got = await p.evaluate(() => [...document.querySelectorAll('.db-day')].map((d) => [d.dataset.date, d.querySelector('.luc-moon')?.dataset.at, d.classList.contains('today')]));
    for (const [day, at] of got.filter((x) => !x[2])) assert.ok(off(+at, DAYS[day]) < 8, `${day}: ${at}`); assert.equal(got.length, 5); // by ten in the evening it has gone on for at most half a day
    const now = await p.evaluate(async () => { const { phaseOf } = await import('/ui/themes/lucubration/moon.js'); return [document.querySelector('.luc-tonight').dataset.at, document.querySelector('.today .luc-moon').dataset.at, phaseOf(document.querySelector('.today').dataset.date).toFixed(1)]; }); assert.equal(new Set(now).size, 1, now.join());
    const lies = await p.evaluate(() => {
      const r = (e) => e.getBoundingClientRect(), meet = (a, b) => a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom, words = (e) => { const x = document.createRange(); x.selectNodeContents(e); return r(x); }, big = r(document.querySelector('.luc-tonight'));
      return { over: [...document.querySelectorAll('.db-date')].some((d) => [...d.querySelectorAll('b, span, button')].some((w) => meet(words(w), r(d.querySelector('.luc-moon'))))), under: [...document.querySelectorAll('.fe > *')].some((l) => meet(r(l), big)), beside: big.left > r(document.querySelector('.nt-leaf')).right && big.right < innerWidth && big.bottom < innerHeight, silent: [...document.querySelectorAll('.luc-moon, .luc-tonight')].every((e) => e.getAttribute('aria-hidden') === 'true' && getComputedStyle(e).pointerEvents === 'none') };
    }); assert.deepEqual(lies, { over: false, under: false, beside: true, silent: true });
    await p.locator('.fe .fe-year').last().click(); await p.waitForFunction(() => document.querySelector('.db').scrollTop > 0); await p.context().close();
  })));
  await runner.check('a day with a time after it has its moon, and a date that names no day has none and takes none from the others', async () => {
    const put = (name, date) => fs.writeFileSync(path.join(dir, 'memory/yours', name + '.md'), `---\nid: h-${name}\ndate: ${date}\ntitle: ${name}\nkind: journal\n---\n\nSome words.\n`), odd = ['2025-06', '7 June 2025', '2025', '2025/06/07']; put('timed', '2025-09-07T10:30'); odd.forEach((d, i) => put('odd' + i, d));
    const p = await open('night'); await p.waitForSelector('.luc-tonight canvas'); const got = await p.evaluate(() => [...document.querySelectorAll('.db-day')].filter((d) => d.querySelector('.db-date')).map((d) => [d.dataset.date, d.querySelector('.luc-moon')?.dataset.at ?? null]));
    const named = got.filter(([d]) => /^\d{4}-\d\d-\d\d/.test(d)); assert.ok(named.length >= 5 && named.every(([, at]) => at), JSON.stringify(got)); for (const [d, at] of got) if (d.startsWith('2025-09-07')) assert.ok(off(+at, 180) < 8, d + at); assert.ok(got.filter(([d]) => odd.includes(d)).every(([, at]) => at === null), JSON.stringify(got));
    assert.deepEqual(await p.evaluate(async () => { const { phaseOf } = await import('/ui/themes/lucubration/moon.js'); return ['2025-06', '7 June 2025', '2025', '2025/06/07', '2025-02-31', '2025-06-071', '', undefined].map((d) => phaseOf(d)); }), Array(8).fill(null)); await p.context().close();
    for (const f of fs.readdirSync(path.join(dir, 'memory/yours'))) if (/^(odd|timed)/.test(f)) fs.rmSync(path.join(dir, 'memory/yours', f));
  });
  await runner.check('after midnight the large moon is that of the new day, as the small one is', async () => {
    const p = await open('night', 1280, '#human-memory', new Date()); await p.waitForSelector('.luc-tonight canvas'); const both = () => p.evaluate(() => [document.querySelector('.luc-tonight').dataset.at, document.querySelector('.today .luc-moon')?.dataset.at]), [was] = await both();
    await p.clock.setFixedTime(new Date(Date.now() + 864e5)); await p.locator('.nc-find').focus(); await p.evaluate(() => dispatchEvent(new Event('focus'))); await p.waitForFunction((was) => (document.querySelector('.luc-tonight')?.dataset.at ?? was) !== was, was); const [large, small] = await both(); assert.equal(large, small); assert.ok(off(+large, +was) > 10); await p.context().close();
  });
  await runner.check('as your days grow more the large moon only grows smaller, then stays away, and lies on no line', async () => {
    const p = await open('night'), sizes = await p.evaluate(async () => { const { large } = await import('/ui/themes/lucubration/moon.js'); return [[348, 709, 1], [464, 946, 1.2], [240, 709, 1]].map(([w, h, u]) => Array.from({ length: 800 }, (_, n) => large({ lines: n + 1, months: Math.ceil((n + 1) / 30), years: Math.ceil((n + 1) / 365) }, { w, h, u })?.D || 0)); });
    for (const s of sizes) { assert.ok(s[0] > 96 && s.at(-1) === 0); assert.ok(s.every((D, i) => i < 2 || D <= s[i - 1]), 'never larger again'); } await p.context().close();
    const add = [...Array(120)].map((_, i) => new Date(Date.now() - (i + 1) * 864e5).toISOString().slice(0, 10)), file = (d) => path.join(dir, 'memory/yours', d + '-many.md');
    for (const [from, to] of [[0, 25], [25, 70], [70, 120]]) {
      add.slice(from, to).forEach((d) => fs.writeFileSync(file(d), `---\nid: h-${d}-m\ndate: ${d}\ntitle: ${d}\nkind: journal\n---\n\nSome words.\n`));
      const q = await open('night'); await q.waitForFunction((n) => document.querySelectorAll('.db-day').length > n, to); await q.waitForSelector('.luc-moon'); await q.waitForSelector('.fe > i', { state: 'attached' }); if (to === 25) await q.waitForSelector('.luc-tonight canvas');
      const on = await (await q.waitForFunction((n) => { const m = document.querySelector('.luc-tonight'); if (!m || document.querySelectorAll('.db-day').length <= n) return null; /* the days are drawn once more when the files have been seen */ if (m.hidden) return []; const b = m.getBoundingClientRect(); return [...document.querySelectorAll('.fe > *')].filter((l) => l.getBoundingClientRect().bottom > b.top).map((l) => l.textContent); }, to)).jsonValue(); assert.deepEqual(on, [], `${to} days`); await q.context().close();
    }
    add.forEach((d) => fs.rmSync(file(d)));
  });
  await runner.check('in a small window the moons stand after the dates, and the large one has no room; on other pages there are none', async () => {
    const p = await open('night', 700); await p.waitForSelector('.luc-moon'); assert.equal(await p.locator('.luc-tonight').isVisible(), false);
    // The days are drawn once more when it has been seen that the many are gone: what counts is the page that stays.
    await p.waitForFunction(() => { const all = [...document.querySelectorAll('.db-date')]; return all.length > 0 && all.length < 25 && all.every((d) => { const m = d.querySelector('.luc-moon')?.getBoundingClientRect(); return m?.width > 10 && [...d.querySelectorAll('b, span')].every((w) => w.getBoundingClientRect().right <= m.left); }); });
    for (const at of ['marks', 'trash']) { await p.evaluate((at) => { location.hash = '#human-memory/' + at; }, at); await p.getByText(/No marks yet|trash is empty/i).waitFor(); assert.equal(await p.locator('.luc-moon, .luc-tonight').count(), 0, at); } await p.context().close();
  });
  await runner.check('no page had an error', () => assert.deepEqual(errors, []));
} finally { await browser.close(); await srv.stop(false); fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5 }); }
process.exit(runner.finish() ? 1 : 0);
