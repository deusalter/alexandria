#!/usr/bin/env node
// UI test: movement never makes you wait (ui/js/mind/travel.js, turn in ui/js/themes.js). On a processor six times slower, with five hundred books, a place, a
// light and a book are there when they would be without it. What you press meanwhile goes to the new page, the last word counts, and nothing of the old one is left.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { authenticateContext, createRunner, createSampleEpub, importEpubApi, launchBrowser, patient, startRealServer } from './ui-harness.mjs';

const app = path.resolve(import.meta.dirname, '..'), dir = fs.mkdtempSync(path.join(os.tmpdir(), 'alex-moves-slow-')), runner = createRunner(), errors = [];
const seeded = spawnSync(process.execPath, ['scripts/seed.mjs', '--archive', dir, '--books', '500'], { cwd: app, encoding: 'utf8' }); assert.equal(seeded.status, 0, seeded.stderr);
const SECRET = 'Nobody but me knows where the second key is kept'; fs.mkdirSync(path.join(dir, 'memory/notes'), { recursive: true }); fs.writeFileSync(path.join(dir, 'memory/notes/Key.md'), `---\nprivate: true\n---\n${`${SECRET}, and it is not under the stone.\n\n`.repeat(60)}`);
const srv = await startRealServer({ archiveDir: dir, keepArchive: true }), browser = await launchBrowser(), { work } = await importEpubApi(srv.baseUrl, createSampleEpub({ title: 'A Long Walk', author: 'Ann Pell', chapters: [{ title: 'The Road', body: Array(40).fill('We went along the shore, past the boats and the nets and the men who mended them.') }] }), 'walk.epub');
const rests = (p) => p.waitForFunction(() => !document.documentElement.dataset.moves && !document.querySelector('.comes') && !document.getAnimations().some((a) => /view-transition/.test(a.effect?.pseudoElement || '')));
async function open(hash = '#library') {
  const c = await browser.newContext({ viewport: { width: 1280, height: 800 }, reducedMotion: 'no-preference' }); await authenticateContext(c, srv); const p = await c.newPage(); p.setDefaultTimeout(patient(20000)); p.on('pageerror', (e) => errors.push(e.message));
  await p.goto(`${srv.baseUrl}/ui/index.html?fresh&theme=mordant&light=day&nohint${hash}`); await p.waitForSelector('#main .page'); await rests(p); return p;
}

try {
  await runner.check('six times slower, with five hundred books, nothing is there later than without movement', async () => {
    const p = await open(), cdp = await p.context().newCDPSession(p), id = `t-${work.id.slice(2)}-1`, said = [], late = []; await p.waitForSelector('.shelf [role=option]'); await cdp.send('Emulation.setCPUThrottlingRate', { rate: 6 });
    // From the press to the first picture of the new page, and the longest that no picture came in the second after it.
    const once = (what, to) => p.evaluate(async ([what, to]) => {
      const { go } = await import('/ui/js/router.js'), { opens } = await import('/ui/js/mind/travel.js'), root = document.documentElement, frame = () => new Promise((r) => requestAnimationFrame(r)), painted = async () => { await frame(); await new Promise((r) => { const c = new MessageChannel(); c.port1.onmessage = r; c.port2.postMessage(0); }); };
      const there = { place: () => root.dataset.surface === to && document.querySelector('#main .page'), light: () => root.dataset.light === to, book: () => document.querySelector('#main .reader .blk') }[what], from = performance.now(); let gap = 0, last = from, moved = false;
      if (what === 'place') go('#' + to); else if (what === 'light') window.AX.toggleLight(); else opens(document.querySelector('.shelf [role=option]'), () => go(to));
      while (!there()) await new Promise((r) => { const c = new MessageChannel(); c.port1.onmessage = r; c.port2.postMessage(0); }); moved = !!root.dataset.moves || !!document.querySelector('.comes'); await painted(); const at = performance.now() - from; last = performance.now();
      while (performance.now() - from < at + 700) { await frame(); const now = performance.now(); gap = Math.max(gap, now - last); last = now; } return [at, gap, moved]; }, [what, to]);
    // The same app, with the same transitions, and only what this measures left out: no page is quick enough.
    const moves = (on) => p.evaluate(async (on) => { const { pace } = await import('/ui/js/themes.js'); pace.long = on ? 120 : -1; }, on);
    const middle = (all) => all.sort((a, b) => a - b)[all.length >> 1];
    const WAYS = { 'to Notes': [['place', 'human-memory'], ['place', 'library']], 'to the Library': [['place', 'library'], ['place', 'human-memory']], 'to night': [['light', 'night'], ['light', 'day']], 'into a book': [['book', '#reader/' + id], ['place', 'library']] };
    for (const [name, [way, back]] of Object.entries(WAYS)) {
      const got = { without: [], with: [] }; if (name === 'to the Library') await once('place', 'human-memory'); else await once('place', 'library');
      for (let i = 0; i < 5; i++) for (const how of ['without', 'with']) { await moves(how === 'with'); got[how].push(await once(...way)); await rests(p); await moves(false); await once(...back); await rests(p); }
      const [plain, moved] = ['without', 'with'].map((m) => [0, 1].map((k) => Math.round(middle(got[m].map((x) => x[k]))))); said.push(`${name}: ${plain[0]} ms, with movement ${moved[0]} ms; longest without a picture ${plain[1]} ms, with movement ${moved[1]} ms (${got.with.map((x) => `${Math.round(x[0])}${x[2] ? ' moved' : ''}`).join(', ')})`);
      if (moved[0] > plain[0] * 1.25 + 60) late.push(said.at(-1));
    }
    console.log(said.join('\n')); assert.deepEqual(late, []); await p.context().close();
  });

  await runner.check('what you press while it moves goes to the new page, and of two quick changes the last one counts', async () => {
    const p = await open(), now = () => p.evaluate(() => [document.documentElement.dataset.surface, document.documentElement.dataset.light, document.documentElement.dataset.theme]);
    await p.evaluate(async () => { (await import('/ui/js/themes.js')).pace.long = 1e9; }); // never left out here
    // A key right after a place was asked for is that place's; a click finds what stands there now.
    await p.evaluate(() => window.AX.go('#human-memory')); const hit = await p.evaluate(() => { const b = document.querySelector('#main button, #main a[href]'), r = b.getBoundingClientRect(); return b.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2)) && document.querySelector('.comes') !== null; }); assert.ok(hit, 'the new place cannot be used while it comes');
    await p.evaluate(() => { window.AX.go('#library'); window.AX.go('#settings'); }); await rests(p); assert.equal((await now())[0], 'settings');
    // The light turns, and turns back before it is over; and a place is asked for meanwhile.
    await p.evaluate(() => window.AX.toggleLight()); await p.waitForTimeout(90); await p.evaluate(() => window.AX.toggleLight()); await rests(p); assert.equal((await now())[1], 'day'); assert.equal(await p.evaluate(() => window.AX.store.get('light', null)), 'day');
    await p.evaluate(() => window.AX.toggleLight()); await p.waitForTimeout(60); await p.evaluate(() => window.AX.go('#library')); await p.waitForFunction(() => document.documentElement.dataset.surface === 'library'); await rests(p); assert.deepEqual((await now()).slice(0, 2), ['library', 'night']);
    // A click while the light turns: the book under it is taken up.
    await p.waitForSelector('.shelf [role=option]'); await p.evaluate(() => { window.hits = []; for (const t of ['pointerdown', 'click']) document.addEventListener(t, (e) => window.hits.push(`${t} ${Math.round(performance.now() - window.t0)} ms ${e.target.tagName} ${e.target.id || e.target.className}`), true); const was = document.startViewTransition.bind(document); document.startViewTransition = (f) => { window.t0 = performance.now(); const v = was(f); v.updateCallbackDone.then(() => window.hits.push(`changed ${Math.round(performance.now() - window.t0)}`)); v.ready.then(() => window.hits.push(`ready ${Math.round(performance.now() - window.t0)}`)); v.finished.then(() => window.hits.push(`over ${Math.round(performance.now() - window.t0)}`)); return v; }; }); const box = await p.locator('.shelf [role=option]').nth(4).boundingBox(), third = await p.locator('.shelf [role=option]').nth(4).getAttribute('id'); await p.evaluate(() => window.AX.toggleLight()); await p.waitForFunction(() => document.documentElement.dataset.light === 'day'); await p.mouse.click(box.x + box.width / 2, box.y + box.height / 2); assert.ok(await p.evaluate(() => !!document.documentElement.dataset.moves), 'it was over before the click'); await rests(p); assert.equal(await p.getAttribute('[role=option][aria-selected=true]', 'id'), third, (await p.evaluate(() => window.hits)).join(', '));
    // A book is opened, and left again before its page has grown.
    await p.evaluate(async (to) => { const { opens } = await import('/ui/js/mind/travel.js'); opens(document.querySelector('.shelf [role=option]'), () => window.AX.go(to)); }, `#reader/t-${work.id.slice(2)}-1`); await p.waitForFunction(() => document.documentElement.dataset.surface === 'reader'); await p.evaluate(() => window.AX.go('#human-memory')); await rests(p); assert.equal((await now())[0], 'human-memory'); await p.context().close();
  });

  await runner.check('of a long private page nothing is left once it is over', async () => {
    const p = await open('#human-memory/n/Key.md'); await p.getByText(SECRET).first().waitFor(); await p.evaluate(() => { const s = [...document.querySelectorAll('#main *')].find((x) => x.scrollHeight > x.clientHeight + 400); if (s) s.scrollTop = 900; });
    const shot = async () => { for (let was = '', now = (await p.screenshot()).toString('base64'); ; was = now, now = (await p.screenshot()).toString('base64')) if (was === now) return now; else await p.waitForTimeout(60); };
    for (const way of ['place', 'light and place', 'theme and place']) {
      await p.evaluate((way) => { if (way[0] === 'l') window.AX.toggleLight(); if (way[0] === 't') window.AX.commands.run('theme'); window.AX.go('#settings/look'); }, way); await p.waitForFunction(() => document.documentElement.dataset.surface === 'settings'); await rests(p);
      assert.ok(!(await p.evaluate(() => document.body.innerText)).includes(SECRET), way + ': its words are still in the page'); const after = await shot(); await p.evaluate(() => window.AX.render()); await rests(p); assert.equal(await shot() === after, true, way + ': something of it can be seen'); await p.evaluate(() => window.AX.go('#human-memory/n/Key.md')); await p.getByText(SECRET).first().waitFor(); await rests(p);
    }
    await p.context().close();
  });

  await runner.check('and nothing went wrong meanwhile', () => assert.deepEqual([...new Set(errors)], []));
} finally { await browser.close(); await srv.stop(false); fs.rmSync(dir, { recursive: true, force: true }); }
process.exit(runner.finish() ? 1 : 0);
