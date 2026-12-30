#!/usr/bin/env node
// UI test: while the page moves (ui/js/mind/travel.js, turn in ui/js/themes.js). What you press goes to the new page, the last word counts, and nothing of the
// old one is left. That it never makes you wait is in ui-moves-slow.mjs.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { authenticateContext, createRunner, createSampleEpub, importEpubApi, launchBrowser, patient, startRealServer } from './ui-harness.mjs';

const app = path.resolve(import.meta.dirname, '..'), dir = fs.mkdtempSync(path.join(os.tmpdir(), 'alex-moves-meanwhile-')), runner = createRunner(), errors = [];
const seeded = spawnSync(process.execPath, ['scripts/seed.mjs', '--archive', dir, '--books', '30'], { cwd: app, encoding: 'utf8' }); assert.equal(seeded.status, 0, seeded.stderr);
const SECRET = 'Nobody but me knows where the second key is kept'; fs.mkdirSync(path.join(dir, 'memory/notes'), { recursive: true }); fs.writeFileSync(path.join(dir, 'memory/notes/Key.md'), `---\nprivate: true\n---\n${`${SECRET}, and it is not under the stone.\n\n`.repeat(60)}`);
const srv = await startRealServer({ archiveDir: dir, keepArchive: true }), browser = await launchBrowser(), { work } = await importEpubApi(srv.baseUrl, createSampleEpub({ title: 'A Long Walk', author: 'Ann Pell', chapters: [{ title: 'The Road', body: Array(40).fill('We went along the shore, past the boats and the nets and the men who mended them.') }] }), 'walk.epub');
const rests = (p) => p.waitForFunction(() => !document.documentElement.dataset.moves && !document.querySelector('.comes') && !document.getAnimations().some((a) => /view-transition/.test(a.effect?.pseudoElement || '')));
async function open(hash = '#library') {
  const c = await browser.newContext({ viewport: { width: 1280, height: 800 }, reducedMotion: 'no-preference' }); await authenticateContext(c, srv); const p = await c.newPage(); p.setDefaultTimeout(patient(20000)); p.on('pageerror', (e) => errors.push(e.message));
  await p.goto(`${srv.baseUrl}/ui/index.html?fresh&theme=mordant&light=day&nohint${hash}`); await p.waitForSelector('#main .page'); await p.evaluate(async () => { const { dress, fetchScreen } = await import('/ui/js/loader.js'), { places } = await import('/ui/js/places/index.js'), { themeOrder } = await import('/ui/js/themes.js'); await Promise.all([...Object.keys(places).map((n) => fetchScreen(n).catch(() => {})), ...themeOrder.map((id) => dress(id))]); }); await rests(p); return p;
}

try {
  await runner.check('what you press while it moves goes to the new page, and of two quick changes the last one counts', async () => {
    const p = await open(), now = () => p.evaluate(() => [document.documentElement.dataset.surface, document.documentElement.dataset.light, document.documentElement.dataset.theme]);
    await p.evaluate(async () => { (await import('/ui/js/themes.js')).pace.long = 1e9; }); // never left out here
    // A key right after a place was asked for is that place's; a click finds what stands there now.
    await p.evaluate(() => window.AX.go('#human-memory/daybook')); const hit = await p.evaluate(() => { const b = document.querySelector('#main button, #main a[href], #main textarea'), r = b.getBoundingClientRect(); return b.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2)) && document.querySelector('.comes') !== null; }); assert.ok(hit, 'the new place cannot be used while it comes');
    await p.evaluate(() => { window.AX.go('#library'); window.AX.go('#settings'); }); await rests(p); assert.equal((await now())[0], 'settings');
    // The light turns, and turns back before it is over; and a place is asked for meanwhile.
    await p.evaluate(() => window.AX.toggleLight()); await p.waitForTimeout(90); await p.evaluate(() => window.AX.toggleLight()); await rests(p); assert.equal((await now())[1], 'day'); assert.equal(await p.evaluate(() => window.AX.store.get('light', null)), 'day');
    await p.evaluate(() => window.AX.toggleLight()); await p.waitForTimeout(60); await p.evaluate(() => window.AX.go('#library')); await p.waitForFunction(() => document.documentElement.dataset.surface === 'library'); await rests(p); assert.deepEqual((await now()).slice(0, 2), ['library', 'night']);
    // A click while the light turns: the book that stands there is taken up. Also in the first moment, when the page is neither the old one nor the new.
    await p.waitForSelector('.shelf [role=option]'); await p.evaluate(() => document.addEventListener('click', (e) => { window.there = e.target.closest?.('[role=option]')?.id; }, true));
    for (const to of ['day', 'night']) {
      const { x, y } = await p.evaluate(() => { window.there = null; for (const o of document.querySelectorAll('.shelf [role=option][aria-selected=false]')) { const r = o.getBoundingClientRect(), x = r.x + r.width / 2, y = r.y + r.height / 2; if (o.contains(document.elementFromPoint(x, y))) return { x, y }; } });
      await p.evaluate(() => window.AX.toggleLight()); if (to === 'night') await p.waitForFunction(() => document.documentElement.dataset.light === 'night'); await p.keyboard.down('Control'); await p.mouse.click(x, y); await p.keyboard.up('Control');
      assert.ok(await p.evaluate(() => !!document.documentElement.dataset.moves), 'it was over before the click'); await rests(p); const there = await p.evaluate(() => window.there); assert.ok(there, 'the click went to nobody'); assert.deepEqual([await p.getAttribute('[role=option][aria-selected=true]', 'id'), (await now())[1]], [there, to]);
    }
    // A book is opened, and another place asked for in the same moment; then it is opened, and left again before its page has grown.
    await p.evaluate(async (to) => { const { opens } = await import('/ui/js/mind/travel.js'); opens(document.querySelector('.shelf [role=option]'), () => window.AX.go(to)); window.AX.go('#human-memory'); }, `#reader/t-${work.id.slice(2)}-1`); await rests(p); assert.equal((await now())[0], 'human-memory'); await p.evaluate(() => window.AX.go('#library')); await p.waitForSelector('.shelf [role=option]'); await rests(p);
    await p.evaluate(async (to) => { const { opens } = await import('/ui/js/mind/travel.js'); opens(document.querySelector('.shelf [role=option]'), () => window.AX.go(to)); }, `#reader/t-${work.id.slice(2)}-1`); await p.waitForFunction(() => document.documentElement.dataset.surface === 'reader'); await p.evaluate(() => window.AX.go('#human-memory')); await rests(p); assert.equal((await now())[0], 'human-memory'); await p.context().close();
  });

  await runner.check('of a long private page nothing is left once it is over', async () => {
    const p = await open('#human-memory/n/Key.md'); await p.getByText(SECRET).first().waitFor(); await p.evaluate(() => { const s = [...document.querySelectorAll('#main *')].find((x) => x.scrollHeight > x.clientHeight + 400); if (s) s.scrollTop = 900; });
    // Without the ornament, the left bar's drawn face, the live graph plate, and the twig under the chosen word: curves and canvases are not smoothed alike each time they are drawn.
    const take = async () => (await p.screenshot({ style: '#ornament, #toast, #rail-face, .set-nav svg, .sgp-canvas { visibility: hidden !important; }' })).toString('base64'), shot = async () => { for (let was = '', now = await take(); ; was = now, now = await take()) if (was === now) return now; else await p.waitForTimeout(60); };
    for (const way of ['place', 'light and place', 'theme and place']) {
      await p.evaluate((way) => { if (way[0] === 'l') window.AX.toggleLight(); if (way[0] === 't') window.AX.commands.run('theme'); window.AX.go('#settings/look'); }, way); await p.waitForFunction(() => document.documentElement.dataset.surface === 'settings'); await rests(p);
      assert.ok(!(await p.evaluate(() => document.body.innerText)).includes(SECRET), way + ': its words are still in the page'); const after = await shot(); await p.evaluate(() => window.AX.render()); await rests(p); assert.equal(await shot() === after, true, way + ': something of it can be seen'); await p.evaluate(() => window.AX.go('#human-memory/n/Key.md')); await p.getByText(SECRET).first().waitFor(); await rests(p);
    }
    await p.context().close();
  });

  await runner.check('and nothing went wrong meanwhile', () => assert.deepEqual([...new Set(errors)], []));
} finally { await browser.close(); await srv.stop(false); fs.rmSync(dir, { recursive: true, force: true }); }
process.exit(runner.finish() ? 1 : 0);
