#!/usr/bin/env node
// Lucubration, a folder: a house with a window for each note on the page, in its order. The newer the note the brighter its window, after a year it is shuttered, and the note you point at has somebody in its window.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { authenticateContext, createRunner, launchBrowser, patient, startRealServer } from './ui-harness.mjs';

const runner = createRunner(), dir = fs.mkdtempSync(path.join(os.tmpdir(), 'alex-house-')), at = path.join(dir, 'memory/notes/Harbours'), AGES = [0, 3, 40, 200, 800];
const put = (name, ago) => { const f = path.join(at, name + '.md'), t = new Date(Date.now() - ago * 864e5); fs.writeFileSync(f, `Some words on ${name}.\n`); fs.utimesSync(f, t, t); };
fs.mkdirSync(at, { recursive: true }); AGES.forEach((ago, i) => put('EBDAC'[i] + ' note', ago)); fs.mkdirSync(path.join(dir, 'memory/notes/Empty'));
const srv = await startRealServer({ archiveDir: dir }), browser = await launchBrowser(), errors = [];
const open = async (light, { width = 1280, day = null, folder = day || 'Harbours' } = {}) => {
  const c = await browser.newContext({ viewport: { width, height: 800 }, reducedMotion: 'reduce' }); await authenticateContext(c, srv);
  const p = await c.newPage(); p.setDefaultTimeout(patient(12000)); p.on('pageerror', (e) => errors.push(e.message)); if (day) await p.clock.setFixedTime(new Date(day + 'T12:00:00')); await p.goto(`${srv.baseUrl}/ui/index.html?theme=lucubration&light=${light}&nohint#human-memory/f/${folder}`); return p;
};
const until = (p, n) => p.waitForFunction((n) => (document.querySelector('.luc-beside')?.dataset.stand || '').split(',').filter(Boolean).length === n, n);
const house = (p) => p.evaluate(() => ({ rows: [...document.querySelectorAll('a.fp-row b')].map((b) => b.textContent), lit: document.querySelector('.luc-beside').dataset.stand.split(',').map(Number), at: document.querySelector('.luc-beside').dataset.at ?? null }));
try {
  await Promise.all(['night', 'day'].map((light) => runner.check(`a window for each note, lit as the note is new (${light})`, async () => {
    const p = await open(light); await until(p, 5); const { rows, lit } = await house(p);
    assert.deepEqual(rows, ['E note', 'B note', 'D note', 'A note', 'C note']); assert.equal(lit[0], 100); assert.equal(lit[4], 0); assert.ok(lit.every((v, i) => !i || v < lit[i - 1]) && lit[3] > 0, lit.join());
    // Pointed at by the mouse and by the keyboard, the window of that very note answers, and no other.
    const said = () => house(p).then((h) => h.at), some = () => p.evaluate(() => { const c = document.querySelector('.luc-at'); return c.getContext('2d').getImageData(0, 0, c.width, c.height).data.some((v) => v); });
    assert.equal(await said(), null); assert.equal(await some(), false); await p.locator('a.fp-row').nth(2).hover(); assert.equal(await said(), '2'); assert.equal(await some(), true);
    await p.mouse.move(5, 400); assert.equal(await said(), null); assert.equal(await some(), false); await p.locator('a.fp-row').nth(3).focus(); assert.equal(await said(), '3'); await p.keyboard.press('Shift+Tab'); assert.equal(await said(), '2');
    const lies = await p.evaluate(() => { const a = document.querySelector('.luc-beside'), r = a.getBoundingClientRect(); return [a.getAttribute('aria-hidden'), getComputedStyle(a).pointerEvents, r.left >= document.querySelector('.nt-leaf').getBoundingClientRect().right, r.right <= innerWidth && document.documentElement.scrollWidth <= innerWidth]; });
    assert.deepEqual(lies, ['true', 'none', true, true]); await p.context().close();
  })));
  // On any day of the year: a row of last year says only its month.
  for (const day of ['2026-12-28', '2027-01-01', '2027-01-02', '2027-03-01']) for (const ago of [0, 2, 5, 30, 400]) { const f = path.join(dir, 'memory/notes', day, `${ago} days.md`), t = new Date(day + 'T11:00:00'); t.setDate(t.getDate() - ago); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, 'Some words.\n'); fs.utimesSync(f, t, t); }
  await Promise.all(['2026-12-28', '2027-01-01', '2027-01-02', '2027-03-01'].map((day) => runner.check(`with the clock at ${day} each window is as bright as its note is new`, async () => {
    const p = await open('night', { day }); await until(p, 5); const { rows, lit } = await house(p); assert.deepEqual(rows, ['0 days', '2 days', '5 days', '30 days', '400 days']); assert.deepEqual(lit, [100, 81, 70, 42, 0]); await p.context().close();
  })));
  await runner.check('the windows lie apart, inside the room and in the order of the list, for 1 to 600 notes', async () => {
    const p = await open('night'); const bad = await p.evaluate(async () => {
      const { build } = await import('/ui/themes/lucubration/house.js'), out = [];
      for (const [w, h] of [[348, 716], [220, 700], [560, 1050]]) for (const n of [1, 2, 3, 5, 6, 7, 13, 30, 99, 200, 600]) {
        const { at, foot, low } = build(n, { w, h, u: 1 }), say = (what) => out.push(`${what}: ${n} in ${w}x${h}`); if (at.length !== n) say('count');
        at.forEach((q, i) => { if (q.x - q.W / 2 < 0 || q.x + q.W / 2 > w || q.sill - q.H < 20 || q.sill > foot - low) say('outside'); const b = at[i - 1]; if (b && !(q.sill > b.sill ? q.sill - q.H > b.sill : q.sill === b.sill && q.x - q.W / 2 > b.x + b.W / 2)) say('order'); });
      } return [...new Set(out)];
    }); assert.deepEqual(bad, []); await p.context().close();
  });
  await runner.check('one row counts: the one the mouse went to, else the one with the keyboard, also when the page is drawn again', async () => {
    const many = path.join(dir, 'memory/notes/Many'); fs.mkdirSync(many); for (let i = 0; i < 30; i++) { const f = path.join(many, `N${String(i).padStart(2, '0')}.md`), t = new Date(Date.now() - i * 864e5); fs.writeFileSync(f, 'Some words of it.\n'); fs.utimesSync(f, t, t); }
    const p = await open('night', { day: null, folder: 'Many' }); await until(p, 30); const said = async (n) => { await p.waitForFunction((n) => (document.querySelector('.luc-beside').dataset.at ?? '') === n, n); };
    const rows = p.locator('a.fp-row'); await rows.nth(1).hover(); await said('1'); await rows.nth(2).focus(); await said('2');
    for (let i = 3; i < 14; i++) await p.keyboard.press('Tab'); // the list goes by under the mouse, which rests
    assert.ok(await p.evaluate(() => document.querySelector('.fp').scrollTop) > 0); await p.evaluate(() => new Promise((go) => requestAnimationFrame(() => requestAnimationFrame(go)))); await said('13');
    const box = await p.locator('.fp').boundingBox(); await p.mouse.move(box.x + 150, box.y + 300); await p.waitForFunction(() => document.querySelector('.luc-beside').dataset.at !== '13'); await p.mouse.move(5, 400); await said('13');
    fs.writeFileSync(path.join(many, 'N29.md'), 'Written on again.\n'); await p.waitForFunction(() => document.querySelector('a.fp-row b').textContent === 'N29'); await said('14'); // a row further down than before, and still the same note
    assert.equal(await p.evaluate(() => document.activeElement.querySelector('b').textContent), 'N13'); await p.context().close();
  });
  await runner.check('in a small window there is no house; a note written elsewhere gets its window; an empty folder has none', async () => {
    const p = await open('night', { width: 700 }); await p.waitForSelector('a.fp-row'); await p.waitForFunction(() => document.querySelector('.luc-beside')?.hidden); await p.setViewportSize({ width: 1280, height: 800 }); await until(p, 5);
    put('F note', 1); await until(p, 6); assert.equal((await house(p)).rows[1], 'F note'); // and one that is written on again is bright again, though it keeps its place
    const before = (await house(p)).lit[1]; put('F note', 0); await p.waitForFunction((was) => +document.querySelector('.luc-beside').dataset.stand.split(',')[document.querySelector('a.fp-row b').textContent === 'F note' ? 0 : 1] > was, before); await p.evaluate(() => { location.hash = '#human-memory/f/Empty'; }); await p.getByRole('heading', { name: 'Empty', exact: true }).waitFor(); await p.waitForFunction(() => { const a = document.querySelectorAll('.luc-beside'); return a.length === 1 && a[0].hidden; }); await p.context().close();
  });
  await runner.check('no page had an error', () => assert.deepEqual(errors, []));
} finally { await browser.close(); await srv.stop(false); fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5 }); }
process.exit(runner.finish() ? 1 : 0);
