// Selvedge: beside the contents hangs the cloth of the book or the draft. Its bands are as deep as the chapters are long,
// it is woven as far as the page you are at or as far as you wrote, and no word of the list moves for it.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { equal, ok } from './helpers/bare.mjs';
import { authenticateContext, createRunner, launchBrowser, startRealServer } from './ui-harness.mjs';

const near = (a, b, by, name) => ok(a.length === b.length && a.every((x, i) => Math.abs(x - b[i]) <= by), `${name}: ${a.join(' ')} for ${b.join(' ')}`);
const cloth = (p) => p.evaluate(() => { const el = document.querySelector('.sv-cloth'); if (!el || !el.getClientRects().length) return null; const b = el.getBoundingClientRect(), panel = el.parentNode.getBoundingClientRect(); return { ends: el.dataset.ends.split(' ').map(Number), to: Number(el.dataset.to), here: Number(el.dataset.here), high: b.height, panel: panel.height, right: b.right, hidden: el.getAttribute('aria-hidden') }; });
/** What is painted in a sheet of the cloth, looked at a pixel in every pick: how far down it goes, in shares of the whole. */
const painted = (p, sheet) => p.evaluate((sheet) => { const c = document.querySelector('.sv-cloth .' + sheet), at = c.style.clipPath.match(/[\d.]+(?=%)/g).map(Number), d = c.getContext('2d').getImageData(c.width >> 1, 0, 1, c.height).data; let last = 0; for (let y = 0; y < c.height; y++) if (d[y * 4 + 3] > 200) last = y + 1; return [at[0] / 100, Math.min(1 - at[1] / 100, last / c.height)]; }, sheet);
const until = (p, fn, arg) => p.waitForFunction(fn, arg, { timeout: 15000 });
const words = (p) => p.evaluate(() => [...document.querySelectorAll('.page-panel .pp-t, .page-panel .pp-n')].slice(0, 8).map((x) => { const r = document.createRange(); r.selectNodeContents(x); const b = r.getBoundingClientRect(); return [Math.round(b.left), Math.round(b.top)]; }));

const WALDEN = 'walden-and-on-the-duty-of-civil-disobedience', MS = 'ms-the-salt-road', runner = createRunner(), { check } = runner, dir = fs.mkdtempSync(path.join(os.tmpdir(), 'alex-selvedge-')), errors = [], many = (n) => Array(n).fill('word').join(' ') + '.';
let srv = null, browser = null;
const open = async (hash, theme = 'selvedge') => { const c = await browser.newContext({ viewport: { width: 1280, height: 800 }, reducedMotion: 'reduce' }); await authenticateContext(c, srv); const p = await c.newPage(); p.setDefaultTimeout(20000); p.on('pageerror', (e) => errors.push(e.message)); await p.goto(`${srv.baseUrl}/ui/index.html?theme=${theme}&light=day&nohint#${hash}`, { timeout: 45000 }); return p; };

try {
  fs.cpSync(path.join(import.meta.dirname, '../dev-archive/books/w-' + WALDEN), path.join(dir, 'books/w-' + WALDEN), { recursive: true });
  const ms = path.join(dir, 'manuscripts', MS), chapters = [100, 300, 200].map((n, i) => ({ id: `${MS}/0${i + 1}`, n: i + 1, title: 'Name ' + (i + 1), file: `0${i + 1}-name.md`, long: n })); fs.mkdirSync(ms, { recursive: true });
  for (const c of chapters) fs.writeFileSync(path.join(ms, c.file), many(c.long) + '\n'); fs.writeFileSync(path.join(ms, 'manuscript.json'), JSON.stringify({ id: MS, title: 'The Salt Road', kind: 'novel', parts: [], chapters: chapters.map(({ long, ...c }) => c) }));
  srv = await startRealServer({ archiveDir: dir, keepArchive: true }); browser = await launchBrowser();
await check('a draft: as deep as each chapter is long, bare below for what is missing, and true again after you write', async () => {
  const p = await open(`studio/${MS}/02`); await until(p, () => window.AX?.state.page?.view); await p.keyboard.press('Alt+c'); await until(p, () => document.querySelector('.sv-cloth')?.dataset.ends);
  let c = await cloth(p); near(c.ends, [1 / 6, 4 / 6, 1], .002, 'the bands'); equal([c.to, c.here, c.hidden], [1, 1, 'true']); equal(Math.round(c.high), Math.round(c.panel), 'from top to bottom'); near(await painted(p, 'here'), [1 / 6, 4 / 6], .01, 'the marigold');
  await p.locator('.pp-book-home').dblclick(); await p.fill('[aria-label="Words you want in the whole"]', '1200'); await p.keyboard.press('Tab'); await until(p, () => document.querySelector('.sv-cloth')?.dataset.to === '0.5000'); c = await cloth(p); near(c.ends, [1 / 12, 4 / 12, 6 / 12], .002, 'with 1200 wanted'); near(await painted(p, 'woven'), [0, .5], .01, 'woven');
  await p.evaluate((w) => { const v = AX.state.page.view; v.dispatch({ changes: { from: v.state.doc.toString().indexOf('word'), insert: w + ' ' } }); }, many(300).slice(0, -1)); await until(p, () => document.querySelector('.sv-cloth')?.dataset.to === '0.7500'); c = await cloth(p); near(c.ends, [4 / 12, 7 / 12, 9 / 12], .002, 'after 300 words more in the first');
});

await check('a book: the bands are its chapters, woven as far as the page you are at, and the list is where it was', async () => {
  const p = await open(`reader/t-${WALDEN}-6`); await p.waitForSelector('.book .blk'); await p.keyboard.press('c'); await until(p, () => document.querySelector('.sv-cloth')?.dataset.ends);
  const texts = path.join(dir, 'books/w-' + WALDEN, 'text'), long = fs.readdirSync(texts).map((f) => JSON.parse(fs.readFileSync(path.join(texts, f), 'utf8'))).sort((a, b) => Number(a.id.split('-').at(-1)) - Number(b.id.split('-').at(-1))).map((t) => t.chars), sum = long.reduce((a, b) => a + b, 0), shares = long.map((_, i) => long.slice(0, i + 1).reduce((a, b) => a + b, 0) / sum);
  const c = await cloth(p), at = await p.evaluate(() => Number(document.querySelector('.read-thread').style.getPropertyValue('--at'))); near(c.ends, shares, .001, 'the bands'); equal(c.to, at, 'the line at the foot says the same'); near(await painted(p, 'woven'), [0, at], .01, 'woven');
  const on = await words(p); await p.evaluate(() => document.querySelector('.page-panel').classList.remove('sv-woven')); equal(on, await words(p), 'no word moved'); ok(on.every(([x]) => x >= c.right), 'none lies under the cloth');
  for (let i = 0; i < 3; i++) await p.keyboard.press('ArrowDown'); await until(p, (to) => Number(document.querySelector('.sv-cloth')?.dataset.to) > to && document.querySelector('.sv-cloth').dataset.to === Number(document.querySelector('.read-thread').style.getPropertyValue('--at')).toFixed(4), c.to);
  await p.fill('[aria-label="Find in this book"]', 'solitude'); await until(p, () => !document.querySelector('.sv-woven')); equal(await cloth(p), null, 'what was found is no list of chapters');
  await p.keyboard.press('Escape'); await until(p, () => !document.querySelector('.sv-cloth'));
});
  equal([...new Set(errors)], [], 'errors on the pages');
} catch (err) { console.log('FAIL ' + (err?.stack || err)); process.exitCode = 1; } finally { await browser?.close(); await srv?.stop(false); fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5 }); if (runner.finish()) process.exitCode = 1; }
