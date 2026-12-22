// The sources on their own page: found, finished where they are listed, added, taken away and brought back.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { authenticateContext, createRunner, launchBrowser, startRealServer } from './ui-harness.mjs';
import { equal, ok } from './helpers/bare.mjs';

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'alex-src-')), browser = await launchBrowser(), { check, finish } = createRunner(), errors = [], servers = [];
const y = (n) => ({ 'date-parts': [[n]] }), PLATO = { id: 'plato-phaedrus', type: 'book', title: 'Phaedrus', author: [{ literal: 'Plato' }], publisher: 'Clarendon Press', 'publisher-place': 'Oxford', issued: y(1892) }, YATES = { id: 'yates-1966', type: 'book', title: 'The Art of Memory', author: [{ family: 'Yates', given: 'Frances A.' }], issued: y(1966) };
let made = 0;
async function open(sources = [PLATO, YATES], hash = '#sources') {
  const dir = path.join(root, 'a' + made++), at = path.join(dir, 'scholar', 'sources'); fs.mkdirSync(at, { recursive: true }); for (const s of sources) fs.writeFileSync(path.join(at, s.id + '.json'), JSON.stringify(s));
  const server = await startRealServer({ archiveDir: dir, keepArchive: true }); servers.push(server); const c = await browser.newContext({ viewport: { width: 1280, height: 800 }, reducedMotion: 'reduce', acceptDownloads: true }); await authenticateContext(c, server);
  const p = await c.newPage(), asked = []; p.setDefaultTimeout(15000); p.on('pageerror', (e) => errors.push(e.message)); p.on('request', (r) => { if (/^https?:/.test(r.url()) && !r.url().startsWith(server.baseUrl)) asked.push(r.url()); });
  await p.goto(`${server.baseUrl}/ui/index.html?theme=mordant&nohint${hash}`, { timeout: 45000 }); await p.waitForSelector('.page.sources .src, .page.sources .pp-none');
  const kept = (id) => { try { return JSON.parse(fs.readFileSync(path.join(at, id + '.json'), 'utf8')); } catch { return null; } };
  const until = async (fn, what) => { for (let i = 0; i < 200; i++) { if (await fn()) return; await p.waitForTimeout(25); } throw new Error('never: ' + what); };
  return { p, c, kept, until, asked, dir };
}
const checks = [
  () => check('what a source lacks is seen, asked for by itself, and written in by keyboard', async () => {
    const { p, kept, until } = await open(); equal(await p.textContent('.src-gaps'), 'no place, publisher', 'named'); equal(await p.textContent('.src-lacking'), '1 unfinished', 'counted'); await p.click('.src-lacking'); equal(await p.locator('.src.one').count(), 1, 'only those');
    await p.focus('.pp-find'); await p.keyboard.press('ArrowDown'); await p.keyboard.press('Enter'); await p.waitForFunction(() => document.activeElement.dataset.field === 'publisher-place'); await p.keyboard.type('London'); await p.keyboard.press('Tab'); await until(() => kept('yates-1966')?.['publisher-place'] === 'London', 'the place kept');
    await p.waitForFunction(() => document.activeElement.dataset.field === 'publisher'); await p.keyboard.type('Routledge'); await p.keyboard.press('Enter'); await until(() => kept('yates-1966')?.publisher === 'Routledge', 'the publisher kept'); await p.waitForFunction(() => !document.querySelector('.src-open .gap'));
    await p.keyboard.press('Escape'); await p.fill('.pp-find', 'yat'); await p.waitForFunction(() => document.querySelector('.src-lacking').hidden && !document.querySelector('.src-gaps')); await p.fill('.pp-find', ''); equal(await p.locator('.src.one').count(), 2, 'all of them again');
  }),
  () => check('what cannot be kept stays written, and can be kept again', async () => {
    const { p, kept, until } = await open([YATES], '#sources/yates-1966'); await p.waitForFunction(() => document.activeElement.dataset.field === 'publisher-place'); await p.route('**/api/scholar/sources/*', (r) => r.request().method() === 'PATCH' ? r.fulfill({ status: 500, contentType: 'application/json', body: '{"error":"The disk is full."}' }) : r.continue());
    await p.keyboard.type('London'); await p.keyboard.press('Enter'); await p.waitForFunction(() => document.querySelector('.src-said').textContent.includes('The disk is full.')); equal(await p.textContent('[data-field=publisher-place]'), 'London', 'still written'); await p.unroute('**/api/scholar/sources/*');
    await p.focus('[data-field=publisher-place]'); await p.keyboard.press('Enter'); await until(() => kept('yates-1966')?.['publisher-place'] === 'London', 'kept the second time');
  }),
  () => check('one taken away comes back as it was, and what others print is brought in and taken out', async () => {
    const { p, kept, until, asked } = await open([PLATO]); await p.click('.src.one'); await p.click('.src-acts button:has-text("Remove")'); await until(() => !kept('plato-phaedrus'), 'removed'); await p.click('.src-said button'); await until(() => kept('plato-phaedrus'), 'back'); const back = kept('plato-phaedrus'); for (const k of Object.keys(PLATO)) equal(back[k], PLATO[k], k);
    await p.setInputFiles('.src-side input[type=file]', { name: 'ong.bib', mimeType: 'text/plain', buffer: Buffer.from('@book{ong1982, author={Ong, Walter J.}, title={Orality and Literacy}, year={1982}, publisher={Methuen}, address={London}}') }); await p.waitForSelector('.src.open:has-text("Orality and Literacy")'); equal(await p.textContent('.src-said'), '1 source added.', 'said');
    const [file] = await Promise.all([p.waitForEvent('download'), p.click('.src-side button:has-text("Export")')]); equal(file.suggestedFilename(), 'sources.bib', 'name'); const text = fs.readFileSync(await file.path(), 'utf8'); ok(text.includes('Phaedrus') && text.includes('Orality and Literacy'), 'both in it');
    await p.fill('.pp-find', '10.1126/science.1207745'); await p.waitForSelector('.src.ask'); equal(asked, [], 'nothing is asked until you press it');
  }),
  () => check('an empty page takes a first one, Search finds the way, and Esc goes back', async () => {
    const { p, until, dir } = await open([], '#sources'); equal(await p.textContent('.pp-none'), 'No sources yet', 'empty'); await p.fill('.pp-find', 'Orality'); await p.keyboard.press('Enter'); await p.waitForFunction(() => document.activeElement.dataset.field === 'author'); await p.keyboard.type('Ong, Walter J.'); await p.keyboard.press('Enter');
    const dirs = path.join(dir, 'scholar', 'sources'); await until(() => fs.readdirSync(dirs).some((f) => /Ong/.test(fs.readFileSync(path.join(dirs, f), 'utf8'))), 'kept');
    await p.evaluate(() => { location.hash = '#library'; }); await p.waitForSelector('.page.sources', { state: 'detached' }); await p.keyboard.press('Control+k'); await p.keyboard.type('sources'); await p.keyboard.press('Enter'); await p.waitForSelector('.page.sources .src.one'); await p.focus('.pp-find'); await p.keyboard.press('Escape'); await p.keyboard.press('Escape'); await p.waitForSelector('.page.sources', { state: 'detached' });
  }),
  () => check('changing the light keeps what you were writing, and a double press does a thing once', async () => {
    const { p, kept, until, dir } = await open([YATES], '#sources/yates-1966'), files = () => fs.readdirSync(path.join(dir, 'scholar', 'sources')).filter((f) => f.endsWith('.json')); await p.waitForFunction(() => document.activeElement.dataset.field === 'publisher-place');
    const slow = async (r) => { if (r.request().method() !== 'GET') await new Promise((x) => setTimeout(x, 200)); await r.continue(); }; await p.route('**/api/scholar/sources**', slow); await p.route('**/api/scholar/sources/**', slow);
    await p.keyboard.type('London'); await p.keyboard.press('Alt+d'); await until(() => kept('yates-1966')?.['publisher-place'] === 'London', 'kept on the way'); await p.waitForFunction(() => document.querySelector('.page.sources .src')); await p.waitForFunction(() => document.querySelector('.page.sources')?.textContent.includes('London') || document.querySelector('.src-gaps')?.textContent === 'no publisher');
    await p.fill('.pp-find', 'Orality'); await p.keyboard.press('ArrowDown'); await p.evaluate(() => { const b = document.querySelector('.src.new'); b.click(); b.click(); }); await p.waitForSelector('.src.open'); await p.waitForTimeout(500); equal(files().length, 2, 'one new source');
    await p.evaluate(() => { const b = [...document.querySelectorAll('.src-acts button')].find((x) => x.textContent === 'Remove'); b.click(); b.click(); }); await p.waitForSelector('.src-said button'); await p.waitForTimeout(500); equal(await p.textContent('.src-said'), 'Removed. Undo', 'said once'); equal(files().length, 1, 'removed');
    await p.unrouteAll({ behavior: 'wait' }); await p.route('**/api/scholar/sources', (r) => r.request().method() === 'POST' ? r.fulfill({ status: 500, contentType: 'application/json', body: '{"error":"The disk is full."}' }) : r.continue()); await p.click('.src-said button'); await p.waitForFunction(() => /disk is full/.test(document.querySelector('.src-said').textContent)); await p.unrouteAll({ behavior: 'wait' }); await p.click('.src-said button'); await until(() => files().length === 2, 'brought back the second time');
    await p.route('**/api/scholar/sources/*', (r) => r.request().method() === 'PATCH' ? r.fulfill({ status: 500, contentType: 'application/json', body: '{"error":"The disk is full."}' }) : r.continue()); await p.fill('.pp-find', 'yates'); await p.click('.src.one'); await p.focus('[data-field=publisher]'); await p.keyboard.type('Routledge'); await p.keyboard.press('Alt+d'); await p.waitForFunction(() => document.querySelector('[data-field=publisher]')?.textContent === 'Routledge'); equal(kept('yates-1966').publisher ?? null, null, 'not kept yet, and still written');
  }),
];
try { await Promise.all([0, 1].map(async (k) => { for (let i = k; i < checks.length; i += 2) await checks[i](); })); await check('no errors on the page', () => equal(errors, [], 'errors')); }
finally { await browser.close(); for (const s of servers) await s.stop(false); fs.rmSync(root, { recursive: true, force: true, maxRetries: 5 }); }
process.exit(finish() ? 1 : 0);
