#!/usr/bin/env node
// UI test: movement never makes you wait (ui/js/mind/travel.js, turn in ui/js/themes.js). On a processor six times slower, with five hundred books, a place, a
// light and a book are there when they would be without it; or it leaves itself out.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { authenticateContext, createRunner, createSampleEpub, importEpubApi, launchBrowser, patient, startRealServer } from './ui-harness.mjs';

const app = path.resolve(import.meta.dirname, '..'), dir = fs.mkdtempSync(path.join(os.tmpdir(), 'alex-moves-slow-')), runner = createRunner(), errors = [];
const seeded = spawnSync(process.execPath, ['scripts/seed.mjs', '--archive', dir, '--books', '500'], { cwd: app, encoding: 'utf8' }); assert.equal(seeded.status, 0, seeded.stderr);
const srv = await startRealServer({ archiveDir: dir, keepArchive: true }), browser = await launchBrowser(), { work } = await importEpubApi(srv.baseUrl, createSampleEpub({ title: 'A Long Walk', author: 'Ann Pell', chapters: [{ title: 'The Road', body: Array(40).fill('We went along the shore, past the boats and the nets and the men who mended them.') }] }), 'walk.epub');
const rests = (p) => p.waitForFunction(() => !document.documentElement.dataset.moves && !document.querySelector('.comes') && !document.getAnimations().some((a) => /view-transition/.test(a.effect?.pseudoElement || '')));
async function open(hash = '#library') {
  const c = await browser.newContext({ viewport: { width: 1280, height: 800 }, reducedMotion: 'no-preference' }); await authenticateContext(c, srv); const p = await c.newPage(); p.setDefaultTimeout(patient(20000)); p.on('pageerror', (e) => errors.push(e.message));
  await p.goto(`${srv.baseUrl}/ui/index.html?fresh&theme=mordant&light=day&nohint${hash}`); await p.waitForSelector('#main .page'); await p.evaluate(async () => { const { dress, fetchScreen } = await import('/ui/js/loader.js'), { places } = await import('/ui/js/places/index.js'), { themeOrder } = await import('/ui/js/themes.js'); await Promise.all([...Object.keys(places).map((n) => fetchScreen(n).catch(() => {})), ...themeOrder.map((id) => dress(id))]); }); await rests(p); return p;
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
      while (performance.now() - from < at + 500) { await frame(); const now = performance.now(); gap = Math.max(gap, now - last); last = now; } return [at, gap, moved]; }, [what, to]);
    // The same app, with the same transitions, and only what this measures left out: no page is quick enough.
    const moves = (on) => p.evaluate(async (on) => { const { pace } = await import('/ui/js/themes.js'); pace.long = on ? 120 : -1; }, on);
    const WAYS = { 'to Notes': [['place', 'human-memory'], ['place', 'library']], 'to the Library': [['place', 'library'], ['place', 'human-memory']], 'to night': [['light', 'night'], ['light', 'day']], 'into a book': [['book', '#reader/' + id], ['place', 'library']] };
    for (const [name, [way, back]] of Object.entries(WAYS)) {
      // The quickest says what it costs: another program on the same machine makes a change slower, and never quicker. So three rounds, and two more only where that is not enough to say.
      const got = { without: [], with: [] }, all = (m, k) => got[m].map((x) => Math.round(x[k])), least = (m, k) => Math.min(...got[m].filter((x) => m === 'without' || x[2]).map((x) => Math.round(x[k]))),
        // Where it mostly left itself out, few were moved, and the best of one is as slow as any: it is held against the best of as many without. Moved every time, against the best of all.
        fair = () => got.without.map((x) => Math.round(x[0])).sort((a, b) => b - a)[Math.min(got.with.filter((x) => x[2]).length, got.without.length) - 1], later = () => least('with', 0) > fair() * 1.25 + 60;
      if (name === 'to the Library') await once('place', 'human-memory'); else await once('place', 'library');
      for (let i = 0; i < 5 && (i < 2 || got.with.some((x) => x[2]) && (i < 3 || later())); i++) for (const how of ['without', 'with']) { await moves(how === 'with'); got[how].push(await once(...way)); await rests(p); await moves(false); await once(...back); await rests(p); }
      if (!got.with.some((x) => x[2])) { said.push(`${name}: it leaves itself out (${got.with.map((x) => Math.round(x[0])).join(', ')} ms; without ${got.without.map((x) => Math.round(x[0])).join(', ')})`); continue; }
      said.push(`${name}: ${least('without', 0)} ms, with movement ${least('with', 0)} ms (${all('without', 0).join(', ')}; with ${got.with.map((x) => Math.round(x[0]) + (x[2] ? ' moved' : '')).join(', ')}); longest without a picture ${least('without', 1)} ms, with movement ${least('with', 1)} ms`);
      if (later()) late.push(said.at(-1));
    }
    console.log(said.join('\n')); assert.deepEqual(late, []); await p.context().close();
  });

  await runner.check('and nothing went wrong meanwhile', () => assert.deepEqual([...new Set(errors)], []));
} finally { await browser.close(); await srv.stop(false); fs.rmSync(dir, { recursive: true, force: true }); }
process.exit(runner.finish() ? 1 : 0);
