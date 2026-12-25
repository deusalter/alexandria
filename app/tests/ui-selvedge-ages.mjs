#!/usr/bin/env node
// Selvedge: among your sources a thread runs from each year, as long as the work is old, in the dye of its hank when the
// book is in your Library, tied off when nothing is missing and frayed into one strand more for each thing that is.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { equal, ok } from './helpers/bare.mjs';
import { authenticateContext, createRunner, launchBrowser, startRealServer } from './ui-harness.mjs';

const runner = createRunner(), dir = fs.mkdtempSync(path.join(os.tmpdir(), 'alex-selvedge-')), errors = [];
const put = (id, family, given, title, year, more = {}) => { const at = path.join(dir, 'scholar/sources', id + '.json'); fs.mkdirSync(path.dirname(at), { recursive: true }); fs.writeFileSync(at, JSON.stringify({ id, type: 'book', title, author: [{ family, given }], ...(year ? { issued: { 'date-parts': [[year]] } } : {}), publisher: 'A house', 'publisher-place': 'London', ...more })); };
let srv = null, browser = null;
const open = async (how = {}) => { const c = await browser.newContext({ viewport: { width: how.w || 1280, height: 800 }, reducedMotion: 'reduce' }); await authenticateContext(c, srv); const p = await c.newPage(); p.setDefaultTimeout(20000); p.on('pageerror', (e) => errors.push(e.message)); await p.goto(`${srv.baseUrl}/ui/index.html?theme=${how.theme || 'selvedge'}&light=${how.light || 'day'}&nohint#sources`, { timeout: 45000 }); await p.waitForSelector('.src.one'); return p; };
const threads = async (p, ready) => { await p.waitForFunction((r) => { const d = document.querySelector('.sv-ages')?.dataset; return d?.long && (!r || (d[r[0]] === r[1])); }, ready || null); return p.evaluate(() => { const { long, loose, dyes } = document.querySelector('.sv-ages').dataset; return { long: long.split(' ').map(Number), loose, dyes }; }); };
/** The words that a thread runs over. */
const touched = (p) => p.evaluate(() => { const boxes = [...document.querySelectorAll('.src :is(.src-who, .src-when, .src-what)')].flatMap((e) => { const w = document.createTreeWalker(e, NodeFilter.SHOW_TEXT), out = []; for (let t; (t = w.nextNode());) { const r = document.createRange(); r.selectNodeContents(t); out.push(...[...r.getClientRects()].map((b) => ({ b, words: t.data }))); } return out; }), out = new Set(); for (const path of document.querySelectorAll('.sv-ages path')) { const m = path.getScreenCTM(), long = path.getTotalLength(); for (let i = 0; i < long; i += 4) { const q = path.getPointAtLength(i).matrixTransform(m); for (const { b, words } of boxes) if (q.x > b.left && q.x < b.right && q.y > b.top && q.y < b.bottom) out.add(words); } } return [...out]; });
const age = (year) => Math.log1p(new Date().getFullYear() - (year < 0 ? year + 1 : year)) / Math.log1p(4000);
const alike = (long, years) => { const k = long.map((x, i) => x / age(years[i])); ok(long.length === years.length && Math.max(...k) - Math.min(...k) < .5, `${long.join(' ')} for ${years.join(' ')}`); return k[0]; };

try {
  fs.cpSync(path.join(import.meta.dirname, '../dev-archive/books/w-moby-dick'), path.join(dir, 'books/w-moby-dick'), { recursive: true });
  put('browne', 'Browne', 'Thomas', 'Urn Burial', 1658, { publisher: undefined }); put('carr1', 'Carruthers', 'Mary', 'The Book of Memory', 1990); put('carr2', 'Carruthers', 'Mary', 'The Craft of Thought', 1998); put('melville', 'Melville', 'Herman', 'Moby-Dick', 1851, { 'x-alexandria': { workId: 'w-moby-dick' } }); put('nemo', 'Nemo', 'No', 'Without a year', 0); put('plato', 'Plato', '', 'Phaedrus', -370, { publisher: undefined, 'publisher-place': undefined });
  srv = await startRealServer({ archiveDir: dir, keepArchive: true }); browser = await launchBrowser();

  await runner.check('as long as the work is old, by one measure; the dye of your own book; a strand for each thing that is missing', async () => {
    const p = await open(), { long, loose, dyes } = await threads(p, ['dyes', 'raw raw raw lapis raw']); alike(long, [1658, 1990, 1998, 1851, -370]); equal([loose, dyes], ['1 0 0 0 2', 'raw raw raw lapis raw'], 'one without a year has none');
    equal(await p.evaluate(() => document.querySelector('.sv-ages').getAttribute('aria-hidden')), 'true'); equal(await touched(p), [], 'words under a thread');
  });
  await runner.check('it follows what you add, what you look for, and the night', async () => {
    const p = await open(); await threads(p, ['loose', '1 0 0 0 2']); put('homer', 'Homer', '', 'Odyssey', -700); put('browne', 'Browne', 'Thomas', 'Urn Burial', 1658);
    const now = await threads(p, ['loose', '0 0 0 0 0 2']); alike(now.long, [1658, 1990, 1998, -700, 1851, -370]); equal(await touched(p), []);
    await p.fill('.pp-find', 'carruthers'); alike((await threads(p, ['loose', '0 0'])).long, [1990, 1998]); await p.fill('.pp-find', ''); await threads(p, ['loose', '0 0 0 0 0 2']);
    const ink = () => p.evaluate(() => document.querySelector('.sv-ages path').getAttribute('stroke')), day = await ink(); await p.evaluate(async () => (await import('/ui/js/themes.js')).toggleLight()); await p.waitForFunction((was) => { const l = document.querySelector('.sv-ages path'); return l && l.getAttribute('stroke') !== was; }, day);
  });
  await runner.check('a work of this year has no thread and takes none from the others, and a day before the year is no year', async () => {
    const p = await open(), rows = () => p.evaluate(() => document.querySelectorAll('.src.one').length), drawn = () => p.evaluate(() => Math.round(document.querySelector('.sv-ages path[data-dye=raw]').getTotalLength())); await threads(p, ['loose', '0 0 0 0 0 2']); const was = await drawn(), n = await rows(); ok(was > 400, String(was));
    put('aaa', 'Abbott', 'Ann', 'New', new Date().getFullYear()); await p.waitForFunction((n) => document.querySelectorAll('.src.one').length === n, n + 1); await p.waitForTimeout(200); ok(Math.abs(await drawn() - was) < 60, `${await drawn()} for ${was}`); alike((await threads(p, ['loose', '0 0 0 0 0 2'])).long, [1658, 1990, 1998, -700, 1851, -370]);
    equal(await p.evaluate(async (now) => { const { ageOf } = await import('/ui/themes/selvedge/ages.js'), a = (x) => ageOf(x, now); return [a('15 May 1999') === a('1999'), a('c. 215') === a('3 March 215'), a('370 BC') > a('215'), a(String(now)), a('n.d.')]; }, new Date().getFullYear()), [true, true, true, 0, null]); fs.rmSync(path.join(dir, 'scholar/sources/aaa.json'));
  });
  await runner.check('a long name keeps its room, a small window has none for threads, and no other theme has them', async () => {
    put('long', 'Wolfeschlegelsteinhausenbergerdorff', 'Hubert Blaine', 'A long name', 1902); put('names', 'The Society for the Diffusion of Useful Knowledge', '', 'The Penny Magazine', 1832);
    const p = await open(); await p.waitForFunction(() => document.querySelectorAll('.src.one').length === 9); await threads(p); await p.waitForTimeout(300); equal(await touched(p), []); const { long } = await threads(p); ok(long.length >= 6 && Math.max(...long) > 100, long.join(' '));
    const small = await open({ w: 700 }); await small.waitForTimeout(600); equal(await touched(small), []); const other = await open({ theme: 'mordant' }); await other.waitForTimeout(300); equal(await other.locator('.sv-ages').count(), 0);
  });
  equal([...new Set(errors)], [], 'errors on the pages');
} catch (err) { console.log('FAIL ' + (err?.stack || err)); process.exitCode = 1; } finally { await browser?.close(); await srv?.stop(false); fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5 }); if (runner.finish()) process.exitCode = 1; }
