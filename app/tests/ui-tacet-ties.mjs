#!/usr/bin/env node
// Tacet's folders: notes that lead to one another are tied in the margin, one that leads elsewhere has an open tie, and no other.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { authenticateContext, createRunner, launchBrowser, startRealServer } from './ui-harness.mjs';

const runner = createRunner(), dir = fs.mkdtempSync(path.join(os.tmpdir(), 'alex-ties-')), notes = path.join(dir, 'memory/notes');
const put = (file, text, ago) => { const at = path.join(notes, file); fs.mkdirSync(path.dirname(at), { recursive: true }); fs.writeFileSync(at, text + '\n'); const t = new Date(Date.now() - ago * 6e7); fs.utimesSync(at, t, t); };
put('Harbour/Quay.md', 'Leads to [[Mole]] twice, [[Mole|the mole]], and to itself: [[Quay]].', 1);
put('Harbour/Mole.md', 'Leads nowhere.', 2);
put('Harbour/Buoy.md', 'Leads to [[Quay]] and out of the folder, to [[Orchard]].', 3);
put('Harbour/Lamp.md', 'Leads only out of the folder: [[Orchard]].', 4);
put('Harbour/Rope.md', 'Leads to [[A note nobody wrote]].', 5);
put('Garden/Orchard.md', 'Leads to [[Quay]].', 6);
for (let i = 0; i < 40; i++) put(`Crowd/Crowd ${i}.md`, `See [[Crowd ${(i + 1) % 40}]], [[Crowd ${(i * 7 + 3) % 40}]] and [[Crowd ${(i + 19) % 40}]].`, 10 + i);
const srv = await startRealServer({ archiveDir: dir, keepArchive: true }), browser = await launchBrowser();
try {
  const context = await browser.newContext({ viewport: { width: 1280, height: 800 }, reducedMotion: 'reduce' }); await authenticateContext(context, srv);
  const page = await context.newPage(); page.setDefaultTimeout(8000);
  const open = async (folder, theme = 'tacet') => { await page.goto('about:blank'); await page.goto(`${srv.baseUrl}/ui/index.html?fresh&theme=${theme}&light=day#human-memory/f/${folder}`); await page.waitForSelector('a.fp-row'); if (theme === 'tacet') await page.waitForSelector('.t-tied', { state: 'attached' }); };
  /** What is drawn, by the names of the notes. */
  const drawn = () => page.evaluate(() => { const names = [...document.querySelectorAll('a.fp-row b')].map((b) => b.textContent); return {
    ties: [...new Set([...document.querySelectorAll('[data-tie]')].map((p) => p.dataset.tie.split(' ').map((i) => names[i]).sort().join(' – ')))].sort(),
    open: [...document.querySelectorAll('[data-open]')].map((p) => names[p.dataset.open]).sort(), heads: [...document.querySelectorAll('[data-head]')].map((p) => names[p.dataset.head]).sort() }; });

  await runner.check('the ties are the links between the notes, once each, and the open ones lead elsewhere', async () => {
    await open('Harbour'); assert.deepEqual(await drawn(), { ties: ['Buoy – Quay', 'Mole – Quay'], open: ['Buoy', 'Lamp'], heads: ['Buoy', 'Lamp', 'Mole', 'Quay'] });
  });
  await runner.check('a tie runs on from row to row without a step, and ends at its two notes', async () => {
    const got = await page.evaluate(() => {
      const ends = (p) => { const b = p.getBoundingClientRect(), svg = p.ownerSVGElement, box = svg.getBoundingClientRect(), pts = p.getAttribute('d').slice(1, -1).split('L').map((s) => s.split(' ').map(Number)); return { top: box.top, bottom: box.bottom, first: pts[0][0], last: pts[12][0], b }; };
      return [...new Set([...document.querySelectorAll('[data-tie]')].map((p) => p.dataset.tie))].map((tie) => { const [a, b] = tie.split(' '), head = (i) => { const r = document.querySelector(`[data-head="${i}"]`).getBoundingClientRect(); return r.top + r.height / 2; }; return { pieces: [...document.querySelectorAll(`[data-tie="${tie}"]`)].map(ends), from: head(a), to: head(b) }; });
    });
    assert.equal(got.length, 2);
    for (const { pieces, from, to } of got) {
      assert.ok(Math.abs(pieces[0].top - from) < 3 && Math.abs(pieces.at(-1).bottom - to) < 3, JSON.stringify([pieces[0].top, from, pieces.at(-1).bottom, to]));
      pieces.slice(1).forEach((p, i) => { assert.ok(Math.abs(p.top - pieces[i].bottom) <= 1.5); assert.ok(Math.abs(p.first - pieces[i].last) < .1, `${p.first} after ${pieces[i].last}`); });
    }
  });
  await runner.check('the note that has the keyboard shows what it is tied to', async () => {
    await page.locator('a.fp-row', { hasText: 'Mole' }).last().focus();
    assert.deepEqual(await page.evaluate(() => { const names = [...document.querySelectorAll('a.fp-row b')].map((b) => b.textContent); return [...document.querySelectorAll('[data-head].on')].map((p) => names[p.dataset.head]).sort(); }), ['Mole', 'Quay']);
    await page.evaluate(() => document.activeElement.blur()); assert.equal(await page.locator('.t-tie .on, .t-tied .on').count(), 0);
  });
  await runner.check('among many never more than four run side by side, and the rest are left open', async () => {
    await open('Crowd'); const { most, tied, heads } = await page.evaluate(() => ({ most: Math.max(...[...document.querySelectorAll('.t-tie')].map((s) => s.childElementCount)), tied: document.querySelectorAll('[data-open]').length, heads: document.querySelectorAll('[data-head]').length }));
    assert.ok(most > 1 && most <= 4, String(most)); assert.ok(tied > 0); assert.equal(heads, 40);
  });
  await runner.check('a tie is broken only where it finds no place among four, and no two share one', async () => {
    const got = await page.evaluate(async () => {
      const { laneOf } = await import('/ui/themes/tacet/ties.js'), most = (all) => Math.max(0, ...Array.from({ length: 60 }, (_, k) => all.filter(([a, b]) => a <= k && b > k).length)), bad = [];
      let seed = 7; const dice = (n) => (seed = (seed * 1103515245 + 12345) % 2147483648) % n;
      for (let round = 0; round < 300; round++) {
        const seen = new Set(), pairs = []; for (let i = 0; i < 2 + round % 40; i++) { const a = dice(30), b = a + 1 + dice(1 + round % 25), k = a + ' ' + b; if (!seen.has(k)) { seen.add(k); pairs.push([a, b]); } }
        const lanes = laneOf(pairs), kept = [...lanes.keys()];
        if (kept.some((p) => !(lanes.get(p) >= 0 && lanes.get(p) < 4)) || most(kept) > 4) bad.push('too many ' + JSON.stringify(pairs));
        if (kept.some((p, i) => kept.some((q, j) => i < j && lanes.get(p) === lanes.get(q) && p[0] < q[1] && q[0] < p[1]))) bad.push('one on another ' + JSON.stringify(pairs));
        for (const p of pairs) if (!lanes.has(p) && new Set(kept.filter((q) => q[0] < p[1] && q[1] > p[0]).map((q) => lanes.get(q))).size < 4) bad.push('broken with a place free ' + JSON.stringify([p, pairs]));
      }
      const tiles = [[0, 2], [1, 3], [2, 4], [3, 5], [4, 6], [5, 7], [6, 8]]; return { bad: bad.slice(0, 2), tiles: laneOf(tiles).size, inside: [...laneOf([[0, 9], [1, 5], [2, 4]]).entries()].map(([[a], l]) => [a, l]).sort() };
    });
    assert.deepEqual(got, { bad: [], tiles: 7, inside: [[0, 2], [1, 1], [2, 0]] });
  });
  await runner.check('the note with the keyboard keeps its colour: after the hand has gone, when the folder is drawn again, and when you come back', async () => {
    const lit = () => page.evaluate(() => { const names = [...document.querySelectorAll('a.fp-row b')].map((b) => b.textContent); return [...document.querySelectorAll('[data-head].on')].map((p) => names[p.dataset.head]).sort().join(); }), is = (said) => page.waitForFunction((s) => { const names = [...document.querySelectorAll('a.fp-row b')].map((b) => b.textContent); return [...document.querySelectorAll('[data-head].on')].map((p) => names[p.dataset.head]).sort().join() === s; }, said);
    await open('Harbour'); await page.locator('a.fp-row', { hasText: 'Leads nowhere' }).focus(); await is('Mole,Quay');
    await page.locator('a.fp-row', { hasText: 'Leads only out' }).hover(); await is('Lamp'); await page.mouse.move(5, 5); await is('Mole,Quay');
    const asked = []; const listen = (r) => { if (r.url().includes('/api/notes/links')) asked.push(decodeURIComponent(r.url().split('path=')[1])); }; page.on('request', listen);
    fs.appendFileSync(path.join(notes, 'Harbour/Lamp.md'), 'And to [[Mole]].\n'); await is('Lamp,Mole,Quay');
    assert.deepEqual([...new Set(asked)], ['Harbour/Lamp.md'], 'only the note that was written in is asked for again'); page.off('request', listen);
    fs.writeFileSync(path.join(notes, 'Harbour/Lamp.md'), 'Leads only out of the folder: [[Orchard]].\n'); await is('Mole,Quay');
    await page.keyboard.press('Enter'); await page.waitForFunction(() => /\/n\//.test(location.hash)); await page.goBack(); await page.waitForSelector('a.fp-row');
    await page.waitForSelector('.t-tied', { state: 'attached' }); await page.locator('a.fp-row', { hasText: 'Leads nowhere' }).focus(); await is('Mole,Quay'); assert.equal(await lit(), 'Mole,Quay');
  });
  await runner.check('links that could not be had once are asked for again, and the note is not taken for one without any', async () => {
    const ask = '**/api/notes/links?path=*Quay*', tied = () => page.waitForFunction(() => { const names = [...document.querySelectorAll('a.fp-row b')].map((b) => b.textContent); return [...document.querySelectorAll('[data-tie]')].some((p) => p.dataset.tie.split(' ').map((i) => names[i]).sort().join() === 'Mole,Quay'); });
    await page.route(ask, (r) => r.abort()); await open('Harbour'); await page.waitForSelector('[data-head]', { state: 'attached' }); assert.ok(!(await drawn()).ties.includes('Mole – Quay'));
    await page.unroute(ask); const lamp = path.join(notes, 'Harbour/Lamp.md'), before = fs.readFileSync(lamp, 'utf8'); fs.appendFileSync(lamp, 'Oil.\n'); await tied(); fs.writeFileSync(lamp, before);
  });
  await runner.check('no tie lies on a word, and a narrow sheet has none', async () => {
    for (const width of [1920, 1280, 900]) {
      await page.setViewportSize({ width, height: 800 }); await open('Harbour');
      const over = await page.evaluate(() => [...document.querySelectorAll('a.fp-row')].filter((row) => { const words = [...row.querySelectorAll('b, .fp-opening')].map((e) => { const r = document.createRange(); r.selectNodeContents(e); return r.getBoundingClientRect().right; }); return [...row.querySelectorAll('.t-tie path, .t-tied > *')].some((p) => p.getBoundingClientRect().left < Math.max(...words)); }).length);
      assert.equal(over, 0, String(width));
    }
    await page.setViewportSize({ width: 700, height: 800 }); assert.equal(await page.locator('.t-tie:visible, .t-tied:visible').count(), 0); await page.setViewportSize({ width: 1280, height: 800 });
  });
  await runner.check('when a link is written the tie comes, with the page open', async () => {
    await open('Harbour'); const r = await fetch(srv.baseUrl + '/api/notes/file', { method: 'POST', headers: { ...srv.headers, 'content-type': 'application/json' }, body: JSON.stringify({ path: 'Harbour/Net.md', content: 'See [[Rope]].\n' }) }); assert.ok(r.ok, String(r.status));
    await page.waitForFunction(() => { const names = [...document.querySelectorAll('a.fp-row b')].map((b) => b.textContent); return [...document.querySelectorAll('[data-tie]')].some((p) => p.dataset.tie.split(' ').map((i) => names[i]).sort().join() === 'Net,Rope'); });
    assert.deepEqual((await drawn()).ties, ['Buoy – Quay', 'Mole – Quay', 'Net – Rope']);
  });
  await runner.check('another theme has no ties', async () => { await open('Harbour', 'mordant'); await page.waitForTimeout(300); assert.equal(await page.locator('.t-tie, .t-tied').count(), 0); });
} finally { await browser.close(); await srv.stop(); fs.rmSync(dir, { recursive: true, force: true }); }
process.exit(runner.finish() ? 1 : 0);
