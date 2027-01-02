#!/usr/bin/env node
// Lucubration, the trash: a candle for everything you threw away, no more and no fewer. Today's smokes, an old one is cold, and the longer ago it was the lower it stands.
import { openDaybook } from './helpers/daybook.mjs';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { authenticateContext, createRunner, launchBrowser, patient, startRealServer } from './ui-harness.mjs';

const runner = createRunner(), dir = fs.mkdtempSync(path.join(os.tmpdir(), 'alex-putout-')), NOON = 'T12:00:00';
const AGES = [['Today', 0], ['Two days', 2], ['Three weeks', 21], ['Long ago', 500], ['Longer ago', 503]], TODAY = new Date().toLocaleDateString('sv');
fs.mkdirSync(path.join(dir, 'memory/notes'), { recursive: true }); for (const [name] of [...AGES, ['Kept']]) fs.writeFileSync(path.join(dir, 'memory/notes', name + '.md'), 'Some words of it.\n');
const srv = await startRealServer({ archiveDir: dir }), browser = await launchBrowser(), errors = [];
const post = async (url, body) => { const r = await fetch(srv.baseUrl + url, { method: 'POST', headers: { ...srv.headers, 'Content-Type': 'application/json' }, body: JSON.stringify(body) }); assert.ok(r.ok, `${url} ${r.status}`); };
/** Sets the day on which each was thrown away, seen from this one. */
const asOf = (day) => { const at = path.join(dir, 'trash/notes'), file = path.join(at, fs.readdirSync(at).find((f) => f.endsWith('.jsonl')));
  fs.writeFileSync(file, fs.readFileSync(file, 'utf8').trim().split('\n').map((l) => { const e = JSON.parse(l), at = new Date(day + NOON); at.setDate(at.getDate() - AGES.find(([n]) => e.originalPath === n + '.md')[1]); return JSON.stringify({ ...e, trashedAt: at.toISOString() }); }).join('\n') + '\n'); };
const open = async (light, { width = 1280, day = TODAY, late = null } = {}) => {
  const c = await browser.newContext({ viewport: { width, height: 800 }, reducedMotion: 'reduce' }); await authenticateContext(c, srv);
  const p = await c.newPage(); p.setDefaultTimeout(patient(12000)); p.on('pageerror', (e) => errors.push(e.message)); await p.clock.setFixedTime(new Date(day + NOON)); if (late) await p.route('**/putout.js*', async (r) => { await late; await r.continue(); }); await p.goto(`${srv.baseUrl}/ui/index.html?theme=lucubration&light=${light}&nohint#human-memory/trash`); return p;
};
/** Of each candle, in the order of the list: how much is left of it, how much it glows, and whether it smokes. */
const candles = (p) => p.evaluate(() => (document.querySelector('.luc-beside')?.dataset.stand || '').split(',').filter(Boolean).map((s) => s.split(' ').map(Number)));
const until = (p, n) => p.waitForFunction((n) => (document.querySelector('.luc-beside')?.dataset.stand || '').split(',').filter(Boolean).length === n, n);
try {
  for (const [name] of AGES) await post('/api/notes/trash', { path: name + '.md' });
  // On any day of the year: a row of last year says only its month.
  for (const day of [TODAY, '2026-12-28', '2027-01-01', '2027-01-02', '2027-03-01']) { asOf(day); await Promise.all(['night', 'day'].map((light) => runner.check(`each stands as long ago as it was, and only today's smokes (${day === TODAY ? 'today' : day}, ${light})`, async () => {
    const p = await open(light, { day }); await until(p, 5); const at = await candles(p);
    assert.deepEqual(at.map((c) => c[2]), [1, 0, 0, 0, 0]); assert.ok(at[0][1] > at[1][1] && at[1][1] > 0, 'after two days there is still a glow'); assert.deepEqual(at.slice(2).map((c) => c[1]), [0, 0, 0]);
    assert.ok(at.every((c, i) => !i || (i < 4 ? c[0] < at[i - 1][0] : c[0] <= at[i - 1][0])) && at[4][0] > 0, JSON.stringify(at));
    const lies = await p.evaluate(() => { const a = document.querySelector('.luc-beside'), r = a.getBoundingClientRect(), leaf = document.querySelector('.nt-leaf').getBoundingClientRect(), c = a.querySelector('canvas'); return { hidden: a.getAttribute('aria-hidden'), press: getComputedStyle(a).pointerEvents, beside: r.left >= leaf.right, inside: r.right <= innerWidth && document.documentElement.scrollWidth <= innerWidth, drawn: c.getContext('2d').getImageData(0, 0, c.width, c.height).data.some((v) => v) }; });
    assert.deepEqual(lies, { hidden: 'true', press: 'none', beside: true, inside: true, drawn: true }); await p.context().close();
  }))); }
  asOf(TODAY);
  await runner.check('in a small window there is none, and there is one again when it is wide', async () => {
    const p = await open('night', { width: 700 }); await p.waitForSelector('.tr-row'); await p.waitForFunction(() => document.querySelector('.luc-beside')?.hidden); await p.setViewportSize({ width: 1280, height: 800 }); await until(p, 5); await p.context().close();
  });
  await runner.check('there and back again before the drawing has come, there is one drawing', async () => {
    let go; const late = new Promise((done) => { go = done; }), p = await open('night', { late }); await p.waitForSelector('.tr-row'); await openDaybook(p); await p.evaluate(() => { location.hash = '#human-memory/trash'; }); await p.waitForSelector('.tr-row');
    go(); await until(p, 5); assert.deepEqual(await p.evaluate(() => [document.querySelectorAll('.luc-beside').length, document.querySelectorAll('.luc-beside canvas').length]), [1, 1]); await p.context().close();
  });
  await runner.check('the drawing that is kept is not empty when you come back from another place', async () => {
    const p = await open('night'); await until(p, 5); await p.evaluate(() => { location.hash = '#library'; }); await p.waitForSelector('.page.library'); await p.evaluate(() => { location.hash = '#human-memory/trash'; }); await p.waitForSelector('.tr-row'); await until(p, 5);
    assert.ok(await p.evaluate(() => document.querySelector('.luc-beside canvas').width) > 100, 'nothing is drawn any more'); await p.context().close();
  });
  await runner.check('what is put back takes its candle along, and an empty trash has none', async () => {
    const p = await open('night');
    for (let n = 5; n > 1; n--) { await until(p, n); if (n === 5) await p.evaluate(() => { window.before = document.querySelector('.luc-beside canvas'); }); if (n === 4) assert.equal(await p.evaluate(() => window.before === document.querySelector('.luc-beside canvas')), true, 'the others stay as they were drawn'); await p.locator('.tr-row > button').first().click(); }
    await until(p, 1); assert.equal((await candles(p))[0][2], 0, 'the oldest is the one that stays'); await p.locator('.tr-row > button').first().click(); await p.getByText('The trash is empty').waitFor(); assert.equal((await candles(p)).length, 0);
    await openDaybook(p); assert.equal(await p.locator('.luc-beside').count(), 0); await p.context().close();
  });
  await runner.check('no page had an error', () => assert.deepEqual(errors, []));
} finally { await browser.close(); await srv.stop(false); fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5 }); }
process.exit(runner.finish() ? 1 : 0);
