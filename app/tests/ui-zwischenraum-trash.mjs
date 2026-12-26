#!/usr/bin/env node
// Zwischenraum: beside the trash is the wall its prints were taken from. That it says the truth: a bare place for each
// thing in the trash, blacker the later it was thrown away, wide for a folder, and none for what you put back.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { authenticateContext, createRunner, launchBrowser, startRealServer } from './ui-harness.mjs';

const runner = createRunner(), dir = fs.mkdtempSync(path.join(os.tmpdir(), 'alex-bare-')), DAY = 864e5, NAMES = ['Weir', 'Heron', 'Toll book', 'Reeds', 'Mill'], AGES = [700, 100, 20, 2, 0];
const note = (name) => { const at = path.join(dir, 'memory/notes', name + '.md'); fs.mkdirSync(path.dirname(at), { recursive: true }); fs.writeFileSync(at, 'The river was low.\n'); };
for (const n of NAMES.slice(0, 4)) note(n); note('Mill/Wheel'); note('Mill/Race'); note('Kept'); for (let i = 0; i < 70; i++) note(`Many ${i}`);
const srv = await startRealServer({ archiveDir: dir, keepArchive: true }), browser = await launchBrowser(), errors = [];
const throwAway = async (p) => { const r = await fetch(srv.baseUrl + '/api/notes/trash', { method: 'POST', headers: { ...srv.headers, 'content-type': 'application/json' }, body: JSON.stringify({ path: p }) }); assert.ok(r.ok, `${p}: ${r.status}`); };
const open = async ({ theme = 'zwischenraum', light = 'day', width = 1280, height = 800 } = {}) => {
  const c = await browser.newContext({ viewport: { width, height }, reducedMotion: 'reduce' }); await authenticateContext(c, srv); const p = await c.newPage(); p.setDefaultTimeout(8000); p.on('pageerror', (e) => errors.push(e.message));
  await p.goto(`${srv.baseUrl}/ui/index.html?fresh&nohint&theme=${theme}&light=${light}#human-memory/trash`); await p.waitForSelector('.tr-row, .nothing'); return p;
};
const places = (p) => p.evaluate(() => [...document.querySelectorAll('.z-bare-place')].map((g) => { const r = g.querySelector('.z-black').getBoundingClientRect(); return { left: Number(g.dataset.left), x: r.left, y: r.top, right: r.right, bottom: r.bottom, w: r.width, h: r.height }; }));
const names = (p) => p.locator('.tr-row b').allTextContents();
try {
  for (const n of NAMES) await throwAway(n === 'Mill' ? n : n + '.md');
  // They were thrown away on different days.
  const list = path.join(dir, 'trash/notes/manifest.jsonl'), lines = fs.readFileSync(list, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)); assert.equal(lines.length, 5);
  fs.writeFileSync(list, lines.map((l, i) => JSON.stringify({ ...l, trashedAt: new Date(Date.now() - AGES[i] * DAY).toISOString() })).join('\n') + '\n');
  const p = await open(); await p.waitForSelector('.z-bare-place');
  await runner.check('a bare place for each thing in the trash, and the blacker the later it was thrown away', async () => {
    assert.deepEqual(await names(p), [...NAMES].reverse()); const all = await places(p); assert.equal(all.length, 5);
    assert.ok(all[0].left > .99, `${all[0].left}`); for (const [i, a] of all.slice(1).entries()) assert.ok(a.left < all[i].left, JSON.stringify(all)); assert.ok(all[4].left > .1, 'the oldest can still be seen');
  });
  await runner.check('the place of a folder is a wide one, those of notes are alike', async () => { const [mill, ...rest] = await places(p); assert.ok(mill.w > mill.h); for (const r of rest) { assert.ok(r.w < r.h); assert.ok(Math.abs(r.w - rest[0].w) < .5); } });
  await runner.check('the one you point at is marked, by mouse and by keyboard', async () => {
    const at = (i) => p.waitForFunction((n) => { const m = document.querySelector('.z-crop').getBoundingClientRect(), r = document.querySelectorAll('.z-bare-place')[n].querySelector('.z-black').getBoundingClientRect(); return m.width && Math.abs(m.left + m.width / 2 - r.left - r.width / 2) < 2 && Math.abs(m.top + m.height / 2 - r.top - r.height / 2) < 2; }, i);
    await p.locator('.tr-row', { hasText: 'Reeds' }).hover(); await at(1); await p.mouse.move(5, 5); await p.waitForFunction(() => !document.querySelector('.z-crop').getAttribute('d'));
    await p.locator('.tr-row a').first().focus(); await p.keyboard.press('Shift+Tab'); await at(0); await p.keyboard.press('Tab'); await at(1);
  });
  await runner.check('it says no word and is no part of what is read out or stepped through', async () => { assert.equal(await p.locator('.z-bare').getAttribute('aria-hidden'), 'true'); assert.equal((await p.locator('.z-bare').textContent()).trim(), ''); assert.equal(await p.locator('.z-bare :is(a, button, [tabindex])').count(), 0); });
  await runner.check('what you put back has no place there any more', async () => {
    await p.locator('.tr-row', { hasText: 'Heron' }).getByRole('button', { name: 'Put back' }).click(); await p.waitForFunction(() => document.querySelectorAll('.tr-row').length === 4 && document.querySelectorAll('.z-bare-place').length === 4);
    assert.deepEqual(await names(p), ['Mill', 'Reeds', 'Toll book', 'Weir']); const all = await places(p); assert.ok(all.every((a, i) => !i || a.left < all[i - 1].left)); assert.equal(await p.locator('.z-bare').count(), 1);
  });
  await p.context().close();
  await runner.check('a place belongs to its own row, also when the trash is another by the time the wall is asked for', async () => {
    const c = await browser.newContext({ viewport: { width: 1280, height: 800 }, reducedMotion: 'reduce' }); await authenticateContext(c, srv); const q = await c.newPage(); let asked = 0, real; const load = async () => { asked = 0; await q.goto('about:blank'); await q.goto(`${srv.baseUrl}/ui/index.html?fresh&nohint&theme=zwischenraum#human-memory/trash`); await q.waitForSelector('.tr-row'); };
    let second = (items) => items; await q.route('**/api/notes/trash', async (r) => { if (r.request().method() !== 'GET') return r.continue(); const got = await r.fetch(); real = await got.json(); await r.fulfill({ json: { items: ++asked === 1 ? real.items : second(real.items) } }); });
    second = (items) => [{ id: 'tr-new', originalPath: 'Newer.md', isDir: false, trashedAt: new Date().toISOString(), title: 'Newer' }, ...items]; await load(); await q.waitForSelector('.z-bare-place');
    assert.deepEqual(await q.locator('.z-bare-place').evaluateAll((all) => all.map((g) => g.dataset.id)), real.items.map((t) => t.id), 'one more: the others keep their rows');
    second = (items) => [{ ...items[0], id: 'tr-other', originalPath: 'Other.md', title: 'Other' }, ...items.slice(1)]; await load(); await q.waitForLoadState('networkidle'); assert.equal(asked, 2); assert.equal(await q.locator('.z-bare').count(), 0, 'as many, but another');
    await q.unroute('**/api/notes/trash'); asked = 0; await q.route('**/api/notes/trash', (r) => (++asked === 1 ? r.continue() : r.fulfill({ status: 500, json: { error: 'no' } }))); await load(); await q.waitForLoadState('networkidle'); assert.equal(asked, 2); assert.equal(await q.locator('.z-bare').count(), 0, 'nothing stays behind when it cannot be asked');
    await c.close();
  });
  for (let i = 0; i < 70; i++) await throwAway(`Many ${i}.md`); fs.writeFileSync(path.join(dir, 'memory/notes/Mill plan.canvas'), '{"nodes":[],"edges":[]}'); await throwAway('Mill plan.canvas'); // a canvas is called by its whole name in the list
  for (const [width, height] of [[1280, 800], [1920, 1080], [1280, 620]]) await runner.check(`seventy-five places lie apart, beside the list and inside the window, at ${width}×${height}`, async () => {
    const q = await open({ width, height, light: 'night' }); await q.waitForSelector('.z-bare-place'); const all = await places(q), leaf = await q.locator('.nt-leaf').boundingBox(), wide = await q.evaluate(() => [document.documentElement.scrollWidth, document.querySelector('.nts').scrollWidth - document.querySelector('.nts').clientWidth]); assert.equal(all.length, 75);
    for (const a of all) assert.ok(a.x > leaf.x + leaf.width && a.right <= width && a.bottom <= height, JSON.stringify(a)); assert.deepEqual(wide, [width, 0]);
    for (const [i, a] of all.entries()) for (const b of all.slice(i + 1)) assert.ok(a.right <= b.x || b.right <= a.x || a.bottom <= b.y || b.bottom <= a.y, 'one lies on another');
    await q.context().close();
  });
  await runner.check('no wall in a narrow window or in another theme', async () => { for (const how of [{ width: 700 }, { theme: 'mordant' }]) { const q = await open(how); await q.waitForLoadState('networkidle'); assert.equal(await q.locator('.z-bare-place').count(), 0, JSON.stringify(how)); await q.context().close(); } });
  await runner.check('no errors', () => assert.deepEqual(errors, []));
} finally { await browser.close(); await srv.stop(false); fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5 }); }
process.exit(runner.finish() ? 1 : 0);
