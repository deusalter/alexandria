#!/usr/bin/env node
// Selvedge: a sheet in Notes is a cloth with a woven edge, which is that of its folder, by day and by night.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { equal, ok } from './helpers/bare.mjs';
import { authenticateContext, createRunner, launchBrowser, startRealServer } from './ui-harness.mjs';

const runner = createRunner(), dir = fs.mkdtempSync(path.join(os.tmpdir(), 'alex-selvedge-')), errors = [];
const put = (file, text) => { const at = path.join(dir, file); fs.mkdirSync(path.dirname(at), { recursive: true }); fs.writeFileSync(at, text); };
let srv = null, browser = null, context = null;
const open = async (hash, wait) => { const p = await context.newPage(); p.setDefaultTimeout(20000); p.on('pageerror', (e) => errors.push(e.message)); await p.goto(`${srv.baseUrl}/ui/index.html?theme=selvedge&light=day&nohint${hash}`, { timeout: 45000 }); await p.waitForSelector(wait); return p; };
const edge = (p) => p.waitForFunction(() => document.querySelector('.nt-leaf')?.style.getPropertyValue('--sv-day')).then((x) => x.jsonValue());

try {
  put('memory/notes/Essays/On ponds.md', '# On ponds\n\nStill water.\n'); put('memory/notes/Essays/On ice.md', '# On ice\n\nIt rings.\n'); put('memory/notes/Travel/The ferry.md', '# The ferry\n\nLate again.\n');
  srv = await startRealServer({ archiveDir: dir, keepArchive: true }); browser = await launchBrowser();
  context = await browser.newContext({ viewport: { width: 1280, height: 800 }, reducedMotion: 'reduce' }); await authenticateContext(context, srv);

  await runner.check('a sheet in Notes has the woven edge of its folder, by day and by night, and no word lies on it', async () => {
    const p = await open('#human-memory/n/Essays/On%20ponds.md', '.nt-leaf .ns-title'), first = await edge(p);
    equal(await p.evaluate(() => { const leaf = document.querySelector('.nt-leaf'), wide = parseFloat(getComputedStyle(leaf, '::before').width), from = leaf.getBoundingClientRect().left; return wide > 4 && [...leaf.querySelectorAll('.ns-title, .sheet')].every((e) => e.getBoundingClientRect().left >= from + wide); }), true, 'words clear of the edge');
const drawn = () => p.evaluate(() => { const leaf = document.querySelector('.nt-leaf'); return { band: getComputedStyle(leaf, '::before').backgroundImage, rod: getComputedStyle(leaf).backgroundImage }; });
    const day = await drawn(); await p.evaluate(() => { document.documentElement.dataset.light = 'night'; }); const night = await drawn(); // as while you write: the sheet is not drawn anew
    ok(/^url/.test(day.band) && /^url/.test(night.band) && day.band !== night.band, 'the edge by night is that of the day'); ok(day.rod.startsWith('linear') && night.rod !== day.rod, 'the rod'); await p.evaluate(() => { document.documentElement.dataset.light = 'day'; });
    await p.keyboard.press('Tab'); await p.locator('.nt-leaf').evaluate((e) => { e.tabIndex = -1; e.focus({ focusVisible: true }); }); equal((await drawn()).rod, day.rod, 'the rod, with the keyboard on the sheet');
    const { weave } = await import('../ui/themes/selvedge/band.js'), dyes = (a) => weave(a).dyes.join();
    equal(dyes('n/Essays/On%20ice.md'), dyes('n/Essays/On%20ponds.md'), 'two notes of one folder'); equal(dyes('f/Essays'), dyes('n/Essays/Deeper/On%20ice.md'), 'a folder and what lies deeper in it'); equal(weave('n/Essays/On%20ice.md'), weave('n/Essays/On%20ice.md'), 'the same every time'); equal(dyes('new/Essays'), dyes('f/Essays'), 'a new note of a folder'); equal(dyes('new'), dyes(null), 'a new note in no folder'); equal(dyes('n/100%.md'), dyes(null), 'a note in no folder, and the daybook');
    await p.locator('.nc-crumb', { hasText: 'Notes' }).click();
    await p.locator('.nc-day', { hasText: 'Daybook' }).click(); await p.waitForSelector('.nt-leaf .db'); ok(await edge(p) !== first, 'the daybook has the edge of Essays'); await p.close();
  });
  await runner.check('a note, a folder and what lies in the trash are not set in blackletter when their name is in capitals', async () => {
    const face = (p, sel) => p.locator(sel).first().evaluate((e) => getComputedStyle(e).fontFamily), p = await open('#human-memory/n/Essays/On%20ponds.md', '.nt-leaf .ns-title'), black = await face(p, '.ns-title');
    await p.locator('.ns-title').fill('TO DO'); ok(await face(p, '.ns-title') !== black, 'while you name it'); await p.keyboard.press('Enter'); await p.waitForFunction(() => location.hash.endsWith('TO%20DO.md'));
    await p.locator('.ns-head .nc-more').click(); await p.getByText('Move to the trash').click(); await p.waitForFunction(() => !location.hash.includes('TO')); await p.close(); put('memory/notes/PLANS/One.md', 'Words.\n');
    const q = await open('#human-memory/trash', '.tr-row b'); equal(await q.locator('.tr-row b').first().innerText(), 'TO DO', 'in the trash'); ok(await face(q, '.tr-row b') !== black, 'the trash'); equal(await face(q, '.ns-title'), black, 'other names stay as they are'); await q.close();
    const f = await open('#human-memory/f/PLANS', '.fp .ns-title'); ok(await face(f, '.fp .ns-title') !== black, 'a folder'); await f.close();
  });
  equal([...new Set(errors)], [], 'errors on the pages');
} catch (err) { console.log('FAIL ' + (err?.stack || err)); process.exitCode = 1; } finally { await browser?.close(); await srv?.stop(false); fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5 }); if (runner.finish()) process.exitCode = 1; }
