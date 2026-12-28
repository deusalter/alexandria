#!/usr/bin/env node
// Zwischenraum: beside a folder of notes hangs a print for each of them. That the drawing says the truth: which notes,
// how long, how old, what links to what, and which of them you point at; and that it takes no room from the list.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { authenticateContext, createRunner, launchBrowser, startRealServer } from './ui-harness.mjs';

const runner = createRunner(), dir = fs.mkdtempSync(path.join(os.tmpdir(), 'alex-wall-')), DAY = 864e5;
const put = (name, words, ago, links = []) => { const at = path.join(dir, 'memory/notes', name + '.md'), when = new Date(Date.now() - ago * DAY); fs.mkdirSync(path.dirname(at), { recursive: true }); fs.writeFileSync(at, [...Array(words).fill('stone'), ...links.map((l) => `[[${l}]]`)].join(' ') + '\n'); fs.utimesSync(at, when, when); };
put('Weir/Toll book', 300, 0, ['Heron']); put('Weir/Heron', 20, 40, ['Toll book', 'Élan vital']); put('Weir/Élan vital', 90, 400); put('Weir/Reeds', 90, 5, ['Elsewhere']); put('Elsewhere', 10, 3, ['Reeds']); put('One/Alone', 40, 1);
for (const [name, text] of [['長いノート', '川は低く、石がその上に立っていた。'.repeat(340)], ['Empty', ''], ['短い', '川は低い。'], ['見出し', '# 川\n\n川は低い。\n\n' + '石がその上に立っていた。\n\n'.repeat(200)], ['性質', '---\ntags: [river, stone]\nstatus: draft\ncreated: 2026-01-02\n---\n\n川は低い。'], ['Ten words', 'stone '.repeat(10)], ['Three hundred', 'stone '.repeat(300)]]) { const at = path.join(dir, 'memory/notes/Letters', name + '.md'); fs.mkdirSync(path.dirname(at), { recursive: true }); fs.writeFileSync(at, text + '\n'); }
for (let i = 0; i < 90; i++) put(`Many/Note ${i}`, 5 + i * 7, i);
const srv = await startRealServer({ archiveDir: dir, keepArchive: true }), browser = await launchBrowser(), errors = [];
const open = async (place, { theme = 'zwischenraum', light = 'day', width = 1280, height = 800 } = {}) => {
  const c = await browser.newContext({ viewport: { width, height }, reducedMotion: 'reduce' }); await authenticateContext(c, srv); const p = await c.newPage(); p.setDefaultTimeout(8000); p.on('pageerror', (e) => errors.push(e.message));
  await p.goto(`${srv.baseUrl}/ui/index.html?fresh&nohint&theme=${theme}&light=${light}#human-memory/f/${place}`); await p.waitForSelector('.fp-row'); return p;
};
const prints = (p) => p.evaluate(() => [...document.querySelectorAll('.z-print')].map((g) => { const e = g.querySelector('.z-paper'), r = e.getBoundingClientRect(), tone = e.getAttribute('fill').match(/\d+/g).map(Number); return { path: g.dataset.path, area: r.width * r.height, x: r.left, y: r.top, right: r.right, bottom: r.bottom, tone: tone[0] }; }));
const ofRows = (p) => p.evaluate(() => [...document.querySelectorAll('a.fp-row')].map((a) => decodeURIComponent(a.getAttribute('href').split('/n/')[1]) ));
try {
  const p = await open('Weir'); await p.waitForSelector('.z-print');
  await runner.check('a print for every note of the list, in its order', async () => { const all = await prints(p); assert.equal(all.length, 4); assert.deepEqual(all.map((x) => x.path), await ofRows(p)); });
  await runner.check('the longer a note, the larger its print; the older, the darker', async () => {
    const by = Object.fromEntries((await prints(p)).map((x) => [x.path.slice(5, -3), x]));
    assert.ok(by['Toll book'].area > by.Reeds.area && by.Reeds.area > by.Heron.area, JSON.stringify(by)); assert.ok(by['Toll book'].tone > by.Reeds.tone && by.Reeds.tone > by.Heron.tone && by.Heron.tone > by['Élan vital'].tone, JSON.stringify(by));
  });
  await runner.check('one thread between two notes that link, also when both do, and none to a note outside', async () => {
    const list = (await prints(p)).map((x) => x.path.slice(5, -3)), ties = await p.locator('.z-tie').evaluateAll((all) => all.map((t) => t.dataset.of.split(' ').map(Number)));
    assert.deepEqual(ties.map((t) => t.map((i) => list[i]).sort().join(' – ')).sort(), ['Heron – Toll book', 'Heron – Élan vital']);
  });
  await runner.check('the note you point at is marked, by mouse and by keyboard, and nothing else is', async () => {
    const marked = () => p.evaluate(() => { const m = document.querySelector('.z-mark').getBBox(); return m.width ? [...document.querySelectorAll('.z-print')].filter((g) => { const r = g.querySelector('.z-paper').getBBox(), x = r.x + r.width / 2, y = r.y + r.height / 2; return x > m.x && x < m.x + m.width && y > m.y && y < m.y + m.height; }).map((g) => g.dataset.path) : []; });
    const until = (want) => p.waitForFunction((on) => !!document.querySelector('.z-mark').getAttribute('d') === on, want);
    assert.deepEqual(await marked(), []); await p.locator('a.fp-row', { hasText: 'Heron' }).hover(); await until(true); assert.deepEqual(await marked(), ['Weir/Heron.md']); assert.equal(await p.locator('.z-tie.on').count(), 2);
    await p.mouse.move(5, 5); await until(false); await p.locator('.nc-foot a').last().focus();
    for (let i = 0; i < 10 && !(await p.evaluate(() => document.activeElement?.matches('a.fp-row'))); i++) await p.keyboard.press('Tab');
    await until(true); assert.deepEqual(await marked(), [(await ofRows(p))[0]]);
  });
  await runner.check('another note, and the wall has it without a reload', async () => {
    const r = await fetch(srv.baseUrl + '/api/notes/file', { method: 'POST', headers: { ...srv.headers, 'content-type': 'application/json' }, body: JSON.stringify({ path: 'Weir/Sluice.md', content: 'It was open. [[Reeds]]\n' }) }); assert.ok(r.ok, `${r.status}`);
    await p.waitForFunction(() => document.querySelectorAll('.z-print').length === 5); assert.deepEqual((await prints(p)).map((x) => x.path), await ofRows(p)); assert.equal(await p.locator('.z-tie').count(), 3);
  });
  await runner.check('it is no part of what is read out or stepped through, and says no word', async () => { assert.equal(await p.locator('.z-wall').getAttribute('aria-hidden'), 'true'); assert.equal(await p.locator('.z-wall :is(a, button, [tabindex])').count(), 0); assert.equal((await p.locator('.z-wall').textContent()).trim(), ''); });
  await p.context().close();
  await runner.check('a note without spaces between its words is as large as it is long', async () => {
    const q = await open('Letters'); await q.waitForSelector('.z-print'); const by = Object.fromEntries((await prints(q)).map((x) => [x.path.slice(8, -3).normalize('NFC'), x.area]));
    assert.ok(by['長いノート'] > by['Three hundred'] && by['Three hundred'] > by['Ten words'] && by['Ten words'] > by['短い'], JSON.stringify(by)); assert.ok(by['見出し'] > by['Three hundred'], 'a short first paragraph is not the whole note'); assert.ok(by['性質'] < by['Ten words'], 'properties are no words'); assert.ok(by.Empty > 0 && by.Empty < by['短い'], `empty: ${by.Empty}`); await q.context().close();
  });
  await runner.check('the lines of a long note go from edge to edge, down to its foot', async () => {
    const q = await open('Letters'); await q.waitForSelector('.z-print');
    const [across, full] = await q.evaluate(() => { const g = [...document.querySelectorAll('.z-print')].find((x) => x.dataset.path.includes('Three')), a = g.querySelector('.z-paper').getBoundingClientRect(), d = g.querySelector('.z-lines'); return [d.getBoundingClientRect().width / a.width, d.getAttribute('d').match(/M[^M]+/g).filter((m) => Number(m.split('h')[1]) > a.width * 0.6).length]; });
    assert.ok(across > 0.65 && full > 10, `${across} ${full}`); await q.context().close();
  });
  await runner.check('the prints do not wait for the links, and hang there without threads when these cannot be had', async () => {
    for (const fail of [false, true]) {
      const q = await open('Letters'); let go; const held = new Promise((r) => { go = r; }); await q.route('**/api/notes/rows*', async (r) => { await held; await (fail ? r.fulfill({ status: 500, contentType: 'application/json', body: '{"error":"no"}' }) : r.continue()); });
      await q.evaluate(() => { location.hash = '#human-memory/f/Weir'; }); await q.waitForFunction(() => document.querySelectorAll('.z-print').length === 5); assert.equal(await q.locator('.z-tie').count(), 0);
      go(); if (fail) { await q.waitForLoadState('networkidle'); assert.equal(await q.locator('.z-tie').count(), 0); assert.equal(await q.locator('.z-print').count(), 5); } else await q.waitForFunction(() => document.querySelectorAll('.z-tie').length === 3); await q.context().close();
    }
  });
  for (const [width, height] of [[1280, 800], [1920, 1080], [1280, 620]]) await runner.check(`ninety prints hang apart from each other, beside the list and inside the window, at ${width}×${height}`, async () => {
    const q = await open('Many', { width, height, light: 'night' }); await q.waitForSelector('.z-print'); const all = await prints(q), leaf = await q.locator('.nt-leaf').boundingBox(); assert.equal(all.length, (await ofRows(q)).length);
    for (const a of all) assert.ok(a.x > leaf.x + leaf.width && a.right <= width + 0.5 && a.bottom <= height, JSON.stringify(a));
    for (const [i, a] of all.entries()) for (const b of all.slice(i + 1)) assert.ok(a.right <= b.x || b.right <= a.x || a.bottom <= b.y || b.bottom <= a.y, `${a.path} lies on ${b.path}`);
    await q.context().close();
  });
  await runner.check('no wall for one note, in a narrow window, or in another theme', async () => {
    for (const [place, how] of [['One', {}], ['Weir', { width: 700 }], ['Weir', { theme: 'mordant' }]]) { const q = await open(place, how); await q.evaluate(() => document.fonts.ready); await q.waitForLoadState('networkidle'); assert.equal(await q.locator('.z-print').count(), 0, place + JSON.stringify(how)); await q.context().close(); }
  });
  await runner.check('no errors', () => assert.deepEqual(errors, []));
} finally { await browser.close(); await srv.stop(false); fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5 }); }
process.exit(runner.finish() ? 1 : 0);
