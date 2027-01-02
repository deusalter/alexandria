#!/usr/bin/env node
// Mordant: what you threw away lies in the trash as a fallen leaf, and its colour says for how long: green, yellow, red, only veins.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { equal, ok } from './helpers/bare.mjs';
import { authenticateContext, createRunner, launchBrowser, startRealServer } from './ui-harness.mjs';

const runner = createRunner(), dir = fs.mkdtempSync(path.join(os.tmpdir(), 'alex-mordant-trash-')), errors = [], DAY = 864e5, NOW = new Date(2027, 5, 20, 12).getTime(), all = [];
const put = (file, text) => { const at = path.join(dir, file); fs.mkdirSync(path.dirname(at), { recursive: true }); fs.writeFileSync(at, text); };
const WORDS = 'The hedge was cut back too hard in the spring, and has only now begun to close again from the bottom up.';
for (const [name, ago, text] of [['Today', 0, WORDS], ['Without words', 1, ''], ['A fortnight', 14, WORDS], ['With a title that is far too long to stand on one line of the trash', 30, WORDS], ['Ten weeks', 70, 'Late.'], ['Half a year', 180, WORDS], ['Long ago', 900, WORDS]]) {
  const then = NOW - ago * DAY, id = `tr-${then}-0a1b2c3d`; put(`trash/notes/${id}/${name}.md`, text); all.unshift({ id, originalPath: `Garden/${name}.md`, trashRelPath: `${id}/${name}.md`, isDir: false, trashedAt: new Date(then).toISOString(), rules: [] });
}
put('trash/notes/manifest.jsonl', all.map((e) => JSON.stringify(e)).join('\n') + '\n'); put('memory/notes/Garden/Still here.md', WORDS);
let srv = null, browser = null, context = null;
const open = async (size = { width: 1280, height: 800 }, now = NOW) => { const p = await context.newPage(); await p.clock.setFixedTime(now); p.setDefaultTimeout(20000); await p.setViewportSize(size); p.on('pageerror', (e) => errors.push(e.message)); await p.goto(`${srv.baseUrl}/ui/index.html?theme=mordant&light=day&nohint#human-memory/trash`, { timeout: 45000 }); await p.waitForSelector('.tr-row .m-fallen', { state: 'attached' }); return p; };

try {
  srv = await startRealServer({ archiveDir: dir, keepArchive: true }); browser = await launchBrowser();
  context = await browser.newContext({ reducedMotion: 'reduce' }); await authenticateContext(context, srv);

  await runner.check('each thing in the trash is one leaf, as dry as it has lain there long', async () => {
    const p = await open(), of = await p.$$eval('.tr-row', (rows) => rows.map((r) => [r.querySelector('b').textContent.slice(0, 13), r.querySelectorAll('.m-one').length, r.querySelector('.m-dye')?.dataset.dye || 'dry', r.querySelectorAll('.m-net').length]));
    equal(of, [['Today', 1, 'green', 0], ['Without words', 1, 'green', 0], ['A fortnight', 1, 'ochre', 0], ['With a title ', 1, 'russet', 0], ['Ten weeks', 1, 'russet', 0], ['Half a year', 1, 'dry', 1], ['Long ago', 1, 'dry', 1]], 'the leaves');
    const much = await p.$$eval('.tr-row .m-dye[data-dye=russet]', (l) => l.map((e) => +e.parentNode.getAttribute('opacity'))); ok(much[0] > much[1] && much[1] > 0, 'red goes pale: ' + much); await p.close();
    // Across a new year each row keeps its exact calendar date even when the printed words omit the year.
    const q = await open(undefined, new Date(2028, 0, 1, 12).getTime()); equal(await q.$eval('.tr-row .m-one', (e) => e.dataset.days), '195', 'exact days since 20 June of the year before'); await q.close();
  });
  await runner.check('no leaf lies on a word, on “Put back” or on another leaf, and none is cut, in two windows', async () => {
    for (const size of [{ width: 1280, height: 800 }, { width: 1920, height: 1080 }]) {
      const p = await open(size);
      equal(await p.evaluate(() => {
        const box = (r) => [r.left, r.top, r.right, r.bottom], page = document.querySelector('.fp').getBoundingClientRect(), out = [], leaves = [...document.querySelectorAll('.m-one')].map((e) => box(e.getBoundingClientRect())), over = (a, b, by) => a[0] < b[2] - 1 && a[2] > b[0] + 1 && a[1] < b[3] - by && a[3] > b[1] + by;
        const words = [...document.querySelectorAll('.fp :is(b, .fp-opening, .fp-in, .fp-when, .mbt)')].filter((e) => e.textContent).flatMap((e) => { const r = document.createRange(); r.selectNodeContents(e); return [...r.getClientRects()].map((c) => [e.textContent.slice(0, 20), box(c)]); });
        leaves.forEach((l, i) => { if (l[0] < page.left) out.push(`leaf ${i} is cut`); for (const [text, w] of words) if (over(l, w, 5)) out.push(`leaf ${i} on ${text}`); leaves.forEach((m, k) => k > i && over(l, m, 1) && out.push(`leaf ${i} on leaf ${k}`)); }); return out;
      }), [], `at ${size.width}`); await p.close();
    }
  });
  await runner.check('what you put back takes its leaf along, and has one in its folder again', async () => {
    const p = await open(); await p.locator('.tr-row', { hasText: 'A fortnight' }).getByRole('button', { name: 'Put back' }).click(); await p.waitForFunction(() => document.querySelectorAll('.tr-row').length === 6 && document.querySelectorAll('.tr-row .m-fallen').length === 6);
    await p.evaluate(() => { location.hash = '#human-memory/f/Garden'; }); await p.waitForFunction(() => document.querySelectorAll('a.fp-row .m-one').length === 2); await p.close();
  });
  await runner.check('it is left out of a small window, where there is no margin', async () => { for (const width of [900, 700]) { const p = await open({ width, height: 800 }); equal(await p.locator('.m-fallen').filter({ visible: true }).count(), 0, `leaves at ${width}`); await p.close(); } });
  equal([...new Set(errors)], [], 'errors on the pages');
} catch (err) { console.log('FAIL ' + (err?.stack || err)); process.exitCode = 1; } finally { await browser?.close(); await srv?.stop(false); fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5 }); if (runner.finish()) process.exitCode = 1; }
