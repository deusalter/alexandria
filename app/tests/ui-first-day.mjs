#!/usr/bin/env node
// UI test: the Daybook with nothing in it yet. The number of the day is made by the theme, as on the morning page, and
// nothing of it lies on the name of the day or on the line you write on. From the second day on it is a day like the others.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { ALL_THEMES, authenticateContext, createRunner, launchBrowser, startRealServer } from './ui-harness.mjs';

const runner = createRunner(), dirs = [], servers = [], errors = [];
let browser = null;
async function archive(files = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'alex-first-day-')); dirs.push(dir);
  for (const [name, text] of Object.entries(files)) { fs.mkdirSync(path.dirname(path.join(dir, name)), { recursive: true }); fs.writeFileSync(path.join(dir, name), text); }
  const srv = await startRealServer({ archiveDir: dir, keepArchive: true }); servers.push(srv); return srv;
}
async function open(srv, [width, height], before = () => {}) {
  const c = await browser.newContext({ viewport: { width, height }, reducedMotion: 'reduce' }); await authenticateContext(c, srv);
  const p = await c.newPage(); p.setDefaultTimeout(20000); p.on('pageerror', (e) => errors.push(e.message)); await before(p);
  await p.goto(`${srv.baseUrl}/ui/index.html?theme=mordant&light=day&nohint#human-memory`, { timeout: 45000 }); await p.waitForSelector('.today .db-write'); return p;
}
const drawn = (p) => p.waitForFunction(() => { const n = document.querySelector('.db-num.is-drawn'), is = document.documentElement.dataset; return n && n._key?.startsWith(`${is.theme} ${is.light} `) && n.querySelector('canvas, svg'); });
/** What is wrong with the page as it stands: ink on the words, a number that is cut off or has no ink. */
const look = (p) => p.evaluate(() => {
  const num = document.querySelector('.db-num'), day = num.closest('.db-day'), leaf = document.querySelector('.nt-leaf').getBoundingClientRect(), wrong = [], over = (a, b) => a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top;
  const textOf = (el) => { const r = document.createRange(); r.selectNodeContents(el); return r.getBoundingClientRect(); }, name = textOf(day.querySelector('.db-date > span')), line = day.querySelector('.db-write').getBoundingClientRect(), month = textOf(document.querySelector('.db-month'));
  let ink = 0;
  for (const c of num.querySelectorAll('canvas')) {
    const b = c.getBoundingClientRect(), k = c.width / b.width, data = c.getContext('2d').getImageData(0, 0, c.width, c.height).data;
    const count = (r) => { let n = 0; for (let y = Math.max(b.top, r.top); y < Math.min(b.bottom, r.bottom); y += 1) for (let x = Math.max(b.left, r.left); x < Math.min(b.right, r.right); x += 1) if (data[(Math.floor((y - b.top) * k) * c.width + Math.floor((x - b.left) * k)) * 4 + 3] > 90) n++; return n; };
    ink += count(num.getBoundingClientRect()); for (const [what, r] of [['the name of the day', name], ['the line you write on', line], ['the month', month]]) if (over(b, r) && count(r) > r.width * r.height * .004) wrong.push('ink on ' + what);
  }
  if (ink < 1500) wrong.push(`hardly any ink: ${ink}`);
  const box = num.getBoundingClientRect(); if (box.left < leaf.left || box.right > leaf.right || line.bottom > innerHeight) wrong.push('it does not fit');
  if (num.textContent !== String(new Date().getDate())) wrong.push('its words are ' + num.textContent);
  return wrong;
});

try {
  browser = await launchBrowser(); const srv = await archive();
  await Promise.all([
    ...[[1280, 800], [900, 700], [1920, 1080]].map((size) => runner.check(`your first day at ${size.join(' by ')}: every theme makes its number, and the words are free of it`, async () => {
      const p = await open(srv, size), wrong = [];
      for (const theme of ALL_THEMES) for (const light of ['day', 'night']) {
        await p.evaluate(async ([t, l]) => { const m = await import('/ui/js/themes.js'); m.setTheme(t); m.setLight(l); }, [theme, light]);
        await p.waitForFunction(([t, l]) => document.documentElement.dataset.theme === t && document.documentElement.dataset.light === l, [theme, light]); await drawn(p);
        const got = await look(p); if (got.length) wrong.push(`${theme} by ${light}: ${got}`);
      }
      assert.deepEqual(wrong, []); await p.context().close();
    })),
    runner.check('a drawing that does not come leaves the number as it is on every day', async () => {
      const p = await open(srv, [1280, 800], (page) => page.route('**/themes/*/morning.js*', (r) => r.abort()));
      await p.waitForLoadState('networkidle'); const b = p.locator('.db-num b'); assert.equal(await b.textContent(), String(new Date().getDate())); assert.ok(await b.isVisible()); assert.equal(await p.locator('.db-num.is-drawn').count(), 0);
      assert.ok(await b.evaluate((el) => el.getBoundingClientRect().height > 80 && getComputedStyle(el).opacity === '1'), 'as large as it was'); await p.context().close();
    }),
    runner.check('with an earlier day it is a day like the others, and nothing is fetched for it', async () => {
      const asked = [], p = await open(await archive({ 'memory/yours/2025-01-02-first.md': '---\nid: h-2025-01-02\ndate: 2025-01-02\ntitle: First\n---\n\nThe year began with rain.\n' }), [1280, 800], (page) => page.on('request', (r) => { if (/\/morning(-lines)?\.js/.test(r.url()) && !/\/js\/morning\.js/.test(r.url()) && !/places\/morning\.js/.test(r.url())) asked.push(r.url()); }));
      await p.waitForSelector('[data-id="h-2025-01-02"]'); await p.waitForLoadState('networkidle'); assert.equal(await p.locator('.db-num').count(), 0); assert.deepEqual(asked, []); await p.context().close();
    }),
  ]);
  await runner.check('and nothing went wrong meanwhile', () => assert.deepEqual(errors, []));
} finally {
  if (browser) await browser.close(); for (const s of servers) await s.stop(false); for (const d of dirs) fs.rmSync(d, { recursive: true, force: true });
}
process.exit(runner.finish() ? 1 : 0);
