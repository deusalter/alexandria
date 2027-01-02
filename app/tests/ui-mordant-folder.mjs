#!/usr/bin/env node
// Mordant: a folder of notes is a plant in the margin of its list, and what it shows is so: a leaf for every note with words and a
// bud for one without, its colour by when the note was written on and by which folder inside it is in, the roots under the oldest.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { equal, ok } from './helpers/bare.mjs';
import { authenticateContext, createRunner, launchBrowser, startRealServer } from './ui-harness.mjs';

const runner = createRunner(), dir = fs.mkdtempSync(path.join(os.tmpdir(), 'alex-mordant-folder-')), errors = [], DAY = 864e5, NOW = new Date(2027, 5, 20, 12).getTime();
const put = (file, text, ago) => { const at = path.join(dir, 'memory/notes', file), then = new Date(NOW - ago * DAY); fs.mkdirSync(path.dirname(at), { recursive: true }); fs.writeFileSync(at, text); fs.utimesSync(at, then, then); };
const WORDS = 'The hedge was cut back too hard in the spring, and has only now begun to close again from the bottom up.';
put('Garden/Hedges.md', WORDS, 0); put('Garden/Names.md', '', 1); put('Garden/Soil/Clay.md', WORDS, 3); put('Garden/Trees/Pear.md', 'Late.', 40); put('Garden/Soil/Compost.md', WORDS, 120); put('Garden/Of a September.md', WORDS, 635); put('Garden/First plan of all, with a title that is far too long for one line.md', WORDS, 800);
for (let i = 0; i < 230; i++) put(`Many/Note ${i}.md`, WORDS, i);
let srv = null, browser = null, context = null;
const open = async (hash, theme = 'mordant', size = null, now = NOW) => { const p = await context.newPage(); await p.clock.setFixedTime(now); p.setDefaultTimeout(20000); if (size) await p.setViewportSize(size); p.on('pageerror', (e) => errors.push(e.message)); await p.goto(`${srv.baseUrl}/ui/index.html?theme=${theme}&light=day&nohint${hash}`, { timeout: 45000 }); await p.waitForSelector('a.fp-row'); return p; };
const rows = (p) => p.$$eval('a.fp-row', (all) => all.map((r) => { const one = r.querySelector('.m-one'), dye = r.querySelector('.m-dye'); return { name: r.querySelector('b').textContent, leaf: !!one, bud: !!r.querySelector('.m-unopened'), dye: dye?.dataset.dye, much: dye ? +dye.parentNode.getAttribute('opacity') : 0, stem: r.querySelectorAll('.m-up, .m-on').length }; }));

try {
  srv = await startRealServer({ archiveDir: dir, keepArchive: true }); browser = await launchBrowser();
  context = await browser.newContext({ viewport: { width: 1280, height: 800 }, reducedMotion: 'reduce' }); await authenticateContext(context, srv);

  await runner.check('every note has its leaf, one without words a bud, and the longer ago it was written on the less colour it has', async () => {
    const p = await open('#human-memory/f/Garden'); await p.waitForSelector('.m-foot', { state: 'attached' }); const all = await rows(p), of = (name) => all.find((r) => r.name.startsWith(name));
    equal(all.length, 4, 'notes in Garden itself');
    equal(await p.locator('.fp-dir').allTextContents(), ['Soil2 notes', 'Trees1 note'], 'each branch once');
    for (const name of ['Soil', 'Trees']) {
      await p.locator('.fp-dir', { hasText: name }).click();
      await p.waitForSelector(`.fp[data-held="folder Garden/${name}"] .m-foot`, { state: 'attached' });
      all.push(...await rows(p));
      await p.locator('.nc-crumb[data-dest="Garden"]').click();
      await p.locator('.nc-way .nc-here').click();
    }
    equal(all.length, 7, 'notes'); ok(all.every((r) => r.stem === 2 && r.leaf !== r.bud), 'a stem and a leaf or a bud: ' + JSON.stringify(all)); equal(all.filter((r) => r.bud).map((r) => r.name), ['Names'], 'in bud');
    const much = ['Hedges', 'Clay', 'Pear', 'Compost', 'First plan'].map((name) => of(name).much); ok(much[0] === 1 && much[1] === 1 && much[2] < 1 && much[3] < much[2] && much[4] < much[3] && much[4] > 0, 'colour by age: ' + much);
    equal(of('Clay').dye, of('Compost').dye, 'one folder, one dye'); equal(new Set(['Hedges', 'Clay', 'Pear'].map((name) => of(name).dye)).size, 3, 'three folders, three dyes'); equal(of('First plan').dye, of('Hedges').dye, 'the folder itself'); await p.close();
    // Across a new year the row keeps its exact calendar date even when the printed words omit the year or the day.
    const q = await open('#human-memory/f/Garden', 'mordant', null, new Date(2028, 0, 1, 12).getTime()); await q.waitForSelector('.m-foot', { state: 'attached' });
    equal(await q.locator('a.fp-row [data-days]').first().getAttribute('data-days'), '195', 'exact days since 20 June of the year before');
    await q.locator('.fp-dir', { hasText: 'Trees' }).click();
    equal(await q.locator('.fp[data-held="folder Garden/Trees"] [data-days]').first().getAttribute('data-days'), '235', 'exact days since 11 May of the year before'); await q.close();
  });
  await runner.check('nothing of it lies on a word, in three windows, and the stem goes on from row to row', async () => {
    for (const size of [{ width: 1280, height: 800 }, { width: 1920, height: 1080 }, { width: 900, height: 800 }]) {
      const p = await open('#human-memory/f/Garden', 'mordant', size); await p.waitForSelector('.m-foot', { state: 'attached' });
      const bad = await p.evaluate(() => {
        const box = (r) => [r.left, r.top, r.right, r.bottom], words = [...document.querySelectorAll('.fp :is(b, .fp-opening, .fp-dir span, .fp-when, .ns-title)')].filter((e) => e.textContent).map((e) => { const r = document.createRange(); r.selectNodeContents(e); const end = e.getBoundingClientRect().bottom; return [e.textContent, ...[...r.getClientRects()].filter((c) => c.top < end - 2).map(box)]; }), out = [];
        for (const e of document.querySelectorAll('.m-one, .m-unopened, .m-up > path, .m-on > path, .m-roots > path')) { const g = box(e.getBoundingClientRect()); for (const [text, ...at] of words) for (const w of at) if (g[0] < w[2] - 1 && g[2] > w[0] + 1 && g[1] < w[3] - 5 && g[3] > w[1] + 5) out.push(text.slice(0, 20)); }
        const all = [...document.querySelectorAll('a.fp-row')]; all.slice(1).forEach((r, i) => { const end = all[i].querySelector('.m-on > path').getBoundingClientRect(), on = r.querySelector('.m-up > path').getBoundingClientRect(); if (Math.abs(end.bottom - on.top) > 1.5) out.push('a gap above ' + r.querySelector('b').textContent); }); return out;
      }); equal(bad, [], `at ${size.width}`); await p.close();
    }
  });
  await runner.check('it has roots only where the oldest note is in sight of the list, and grows on with the rest', async () => {
    const p = await open('#human-memory/f/Many'); await p.waitForFunction(() => document.querySelectorAll('a.fp-row .m-on').length === 200); equal(await p.locator('.m-foot').count(), 0, 'roots with thirty more to come');
    await p.getByRole('button', { name: '30 more' }).click(); await p.waitForSelector('.m-foot', { state: 'attached' }); equal(await p.evaluate(() => [document.querySelectorAll('a.fp-row').length, document.querySelectorAll('.m-on').length, document.querySelectorAll('.m-foot').length, document.querySelector('.m-foot').previousElementSibling.querySelector('b').textContent]), [230, 230, 1, 'Note 229'], 'rows, stems, roots');
    const [w, of] = await p.evaluate(() => [document.querySelector('.m-roots').getBoundingClientRect().width, document.querySelector('.m-up, .m-on').parentElement.getBoundingClientRect().width]); ok(w > 60 && w < of / 3, `the roots are ${Math.round(w)} wide in a list of ${Math.round(of)}`);
    equal(await p.evaluate(async () => { let n = 0; const seen = new MutationObserver((l) => { n += l.length; }); seen.observe(document.querySelector('.nt-leaf'), { childList: true, subtree: true }); document.querySelector('.fp').append(document.createElement('i')); await new Promise((f) => setTimeout(f, 200)); seen.disconnect(); return n; }), 1, 'it is not drawn again for something else on the page'); await p.close();
  });
  await runner.check('it is for the eyes alone, and gone in a small window and in another theme', async () => {
    const p = await open('#human-memory/f/Garden'); await p.waitForSelector('.m-foot', { state: 'attached' }); equal(await p.evaluate(() => [...document.querySelectorAll('.m-grown')].every((e) => e.closest('[aria-hidden=true]') && getComputedStyle(e).pointerEvents === 'none')), true, 'hidden from the ear and the mouse');
    await p.setViewportSize({ width: 700, height: 800 }); equal(await p.locator('.m-grown').filter({ visible: true }).count(), 0, 'at 700'); await p.setViewportSize({ width: 1280, height: 800 });
    await p.evaluate(() => AX.userSetTheme('tacet', { quiet: true })); await p.waitForFunction(() => document.documentElement.dataset.theme === 'tacet' && document.querySelector('a.fp-row')); equal(await p.locator('.m-grown').filter({ visible: true }).count(), 0, 'in Tacet'); await p.close();
  });
  equal([...new Set(errors)], [], 'errors on the pages');
} catch (err) { console.log('FAIL ' + (err?.stack || err)); process.exitCode = 1; } finally { await browser?.close(); await srv?.stop(false); fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5 }); if (runner.finish()) process.exitCode = 1; }
