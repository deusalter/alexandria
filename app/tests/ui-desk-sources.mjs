// The sources on their own page: found, finished where they are listed, added, taken away and brought back.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { authenticateContext, createRunner, launchBrowser, startRealServer } from './ui-harness.mjs';
import { equal, ok } from './helpers/bare.mjs';
import { brokenWords } from './narrow.mjs';

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'alex-src-')), browser = await launchBrowser(), { check, finish } = createRunner(), errors = [], servers = [];
const y = (n) => ({ 'date-parts': [[n]] }), PLATO = { id: 'plato-phaedrus', type: 'book', title: 'Phaedrus', author: [{ literal: 'Plato' }], publisher: 'Clarendon Press', 'publisher-place': 'Oxford', issued: y(1892) }, YATES = { id: 'yates-1966', type: 'book', title: 'The Art of Memory', author: [{ family: 'Yates', given: 'Frances A.' }], issued: y(1966) };
let made = 0;
const BOOKS = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'dev-archive', 'books');
async function open(sources = [PLATO, YATES], hash = '#sources', books = []) {
  const dir = path.join(root, 'a' + made++), at = path.join(dir, 'scholar', 'sources'); fs.mkdirSync(at, { recursive: true }); for (const s of sources) fs.writeFileSync(path.join(at, s.id + '.json'), JSON.stringify(s));
  for (const b of books) fs.cpSync(path.join(BOOKS, b), path.join(dir, 'books', b), { recursive: true });
  const server = await startRealServer({ archiveDir: dir, keepArchive: true }); servers.push(server); const c = await browser.newContext({ viewport: { width: 1280, height: 800 }, reducedMotion: 'reduce', acceptDownloads: true }); await authenticateContext(c, server);
  const p = await c.newPage(), asked = []; p.setDefaultTimeout(15000); p.on('pageerror', (e) => errors.push(e.message)); p.on('request', (r) => { if (/^https?:/.test(r.url()) && !r.url().startsWith(server.baseUrl)) asked.push(r.url()); });
  await p.goto(`${server.baseUrl}/ui/index.html?theme=mordant&nohint${hash}`, { timeout: 45000 }); await p.waitForSelector('.page.sources .src, .page.sources .nothing');
  const kept = (id) => { try { return JSON.parse(fs.readFileSync(path.join(at, id + '.json'), 'utf8')); } catch { return null; } };
  const until = async (fn, what) => { for (let i = 0; i < 200; i++) { if (await fn()) return; await p.waitForTimeout(25); } throw new Error('never: ' + what); };
  return { p, c, kept, until, asked, dir };
}
const checks = [
  () => check('what a source lacks is seen, asked for by itself, and written in by keyboard', async () => {
    const { p, kept, until } = await open(); equal(await p.textContent('.src-gaps'), 'no place, publisher', 'named'); equal(await p.textContent('.src-lacking'), '1 unfinished', 'counted'); await p.click('.src-lacking'); equal(await p.locator('.src.one').count(), 1, 'only those');
    await p.focus('.pp-find'); await p.keyboard.press('ArrowDown'); await p.keyboard.press('Enter'); await p.waitForFunction(() => document.activeElement.dataset.field === 'publisher-place'); await p.keyboard.type('London'); await p.keyboard.press('Tab'); await until(() => kept('yates-1966')?.['publisher-place'] === 'London', 'the place kept');
    await p.waitForFunction(() => document.activeElement.dataset.field === 'publisher'); await p.route('**/api/scholar/sources/*', async (r) => { const x = await r.fetch(); await new Promise((y) => setTimeout(y, 400)); await r.fulfill({ response: x }); }); await p.keyboard.type('Routledge'); await p.keyboard.press('Enter'); await until(() => kept('yates-1966')?.publisher === 'Routledge', 'the publisher kept'); equal(await p.locator('.src-open .gap').count(), 0, 'no gap left'); // and you go on before the answer is here
    await p.keyboard.press('Escape'); await p.fill('.pp-find', 'yat'); await p.waitForFunction(() => document.querySelector('.src-lacking').hidden && !document.querySelector('.src-gaps')); await p.fill('.pp-find', ''); equal(await p.locator('.src.one').count(), 2, 'all of them again');
  }),
  () => check('what a source lacks stands right under its title, however long the names beside it are', async () => {
    const { p } = await open([{ ...YATES, author: ['Montgomery-Featherstone', 'Wolstenholme-Elmy', 'Third'].map((family) => ({ family })) }]); ok((await p.textContent('.src-who')).includes('et\u00a0al.'), 'et al. in one piece');
    const [title, gaps, who] = await p.evaluate(() => [() => { const x = document.createRange(); x.selectNode(document.querySelector('.src-what').firstChild); return x; }, () => document.querySelector('.src-what .src-lack'), () => document.querySelector('.src-who')].map((s) => { const b = s().getBoundingClientRect(); return { top: b.top, bottom: b.bottom }; })); ok(gaps.top - title.bottom < 8, `${gaps.top - title.bottom} px apart, names ${who.bottom - who.top}`);
  }),
  () => check('what is missing is marked where it is missing; a name that comes again is a dash, and still said; the years stand on one line', async () => {
    const { p } = await open([{ id: 'none', type: 'book', title: 'On Ice' }, YATES, { ...YATES, id: 'yates-1979', title: 'The Occult Philosophy', issued: y(1979), publisher: 'Routledge', 'publisher-place': 'London' }]);
    const at = (title) => p.locator('.src.one', { hasText: title }); equal([await at('On Ice').locator('.src-who .src-lack span').allTextContents(), await at('On Ice').locator('.src-when .src-lack span').allTextContents(), await at('On Ice').locator('.src-what .src-lack span').allTextContents()], [['author/'], ['year/'], ['place/', 'publisher/']], 'each in its place');
    const [one, two] = [await at('Art of Memory').ariaSnapshot(), await at('Occult').ariaSnapshot()]; ok(/Yates ?, Frances/.test(one) && /1966/.test(one), one); ok(/Yates ?, Frances/.test(two), two); ok(!/publisher\//.test(await at('On Ice').ariaSnapshot()) && /no author, place, publisher, year/.test(await at('On Ice').ariaSnapshot()), 'said once, in words');
    equal(await at('Occult').evaluate((e) => e.classList.contains('again')), true, 'a dash'); await p.waitForSelector('.src-axis g path', { state: 'attached' }); const line = await p.evaluate(() => [...document.querySelectorAll('.src-when')].map((e) => Math.round(e.getBoundingClientRect().right))); equal(new Set(line).size, 1, 'on one line: ' + line);
    await at('Occult').click(); await p.waitForFunction(() => document.querySelectorAll('.src-axis > g').length === 1); await p.fill('.pp-find', 'ice'); await p.waitForFunction(() => document.querySelectorAll('.src.one').length === 1); equal(await p.evaluate(() => document.activeElement.className), 'pp-find', 'and you go on typing');
  }),
  () => check('three long entries never lie on each other, nor two who share a name under one dash; a year in words keeps to its column', async () => {
    const by = (id, family, given, title, issued, more = {}) => ({ id, type: 'book', title, author: [{ family, given }], issued, ...more }), { p } = await open([by('a', 'James', 'Henry', 'The Portrait of a Lady: A Novel in Three Volumes, with the Preface of the New York Edition', y(1881)), by('b', 'James', 'William', 'The Principles of Psychology, Advanced Course, in Two Volumes with Everything He Said', y(1890)), by('c', 'Montgomery-Featherstone', 'Ann', 'Household Ledgers and the Literary Diary in New England, a Reconsideration', { literal: 'forthcoming' })]);
    for (const size of [{ width: 1280, height: 520 }, { width: 760, height: 520 }, { width: 1280, height: 800 }]) {
      await p.setViewportSize(size); const seen = await p.evaluate(() => { const r = (e) => { const x = document.createRange(); x.selectNodeContents(e); return x.getBoundingClientRect(); }, all = [...document.querySelectorAll('.src.one')], list = document.querySelector('.pp-list'); list.scrollTop = 0; return { first: r(all[0]).top - list.getBoundingClientRect().top, rows: all.map((e) => [Math.min(r(e.querySelector('.src-who')).top, r(e.querySelector('.src-what')).top), Math.max(r(e.querySelector('.src-who')).bottom, r(e.querySelector('.src-what')).bottom)]), years: all.map((e) => { const t = r(e.querySelector('.src-when')), row = e.getBoundingClientRect(), who = r(e.querySelector('.src-who')); return t.left >= row.left && (t.left >= who.right || t.right <= who.left); }) }; });
      ok(seen.rows.every((x, i) => !i || x[0] >= seen.rows[i - 1][1]), size.width + ' × ' + size.height + ', on each other: ' + JSON.stringify(seen.rows)); ok(seen.first >= 0, 'the first can be reached: ' + seen.first); equal(seen.years, [true, true, true], 'the years, ' + size.width);
    }
    equal(await p.locator('.src.again').count(), 0, 'Henry is not William');
  }),
  () => check('the name, the field and the words under it start on one line', async () => {
    const { p } = await open([YATES]); await p.waitForSelector('.src-lacking:not([hidden])'); const at = await p.evaluate(() => ['h1', '.pp-find', '.src-lacking', '.pp-foot button'].map((s) => { const e = document.querySelector('.src-side ' + s); return Math.round(e.getBoundingClientRect().left + parseFloat(getComputedStyle(e).paddingLeft)); })); equal(at, at.map(() => at[0]), 'from the left'); await p.waitForSelector('.src-style button'); equal(await p.evaluate(() => Math.round(document.querySelector('.src-style button').getBoundingClientRect().left)), at[0], 'and so does the rule under the style');
  }),
  () => check('in the smallest window a source can be read, open and closed', async () => {
    const { p } = await open(); await p.setViewportSize({ width: 600, height: 800 }); equal(await brokenWords(p, '.page.sources'), [], 'closed'); await p.click('.src.one'); await p.waitForSelector('.src.open'); equal(await brokenWords(p, '.page.sources'), [], 'open');
  }),
  () => check('what cannot be kept stays written, and can be kept again', async () => {
    const { p, kept, until } = await open([YATES], '#sources/yates-1966'); await p.waitForFunction(() => document.activeElement.dataset.field === 'publisher-place'); await p.route('**/api/scholar/sources/*', (r) => r.request().method() === 'PATCH' ? r.fulfill({ status: 500, contentType: 'application/json', body: '{"error":"The disk is full."}' }) : r.continue());
    await p.keyboard.type('London'); await p.keyboard.press('Enter'); await p.waitForFunction(() => document.querySelector('.src-said').textContent.includes('The disk is full.')); equal(await p.textContent('[data-field=publisher-place]'), 'London', 'still written'); await p.unroute('**/api/scholar/sources/*');
    await p.focus('[data-field=publisher-place]'); await p.keyboard.press('Enter'); await until(() => kept('yates-1966')?.['publisher-place'] === 'London', 'kept the second time');
  }),
  () => check('one taken away comes back as it was, and what others print is brought in and taken out', async () => {
    const { p, kept, until, asked } = await open([PLATO]); await p.click('.src.one'); await p.click('.src-acts button:has-text("Remove")'); await until(() => !kept('plato-phaedrus'), 'removed'); await p.click('.src-said button'); await until(() => kept('plato-phaedrus'), 'back'); const back = kept('plato-phaedrus'); for (const k of Object.keys(PLATO)) equal(back[k], PLATO[k], k);
    await p.setInputFiles('.src-side input[type=file]', { name: 'ong.bib', mimeType: 'text/plain', buffer: Buffer.from('@book{ong1982, author={Ong, Walter J.}, title={Orality and Literacy}, year={1982}, publisher={Methuen}, address={London}}') }); await p.waitForSelector('.src.open:has-text("Orality and Literacy")'); equal(await p.textContent('.src-said'), '1 source added.', 'said');
    const before = await p.locator('.src').count(); await p.setInputFiles('.src-side input[type=file]', { name: 'Ong.pdf', mimeType: 'application/pdf', buffer: Buffer.from('%PDF-1.4') }); await p.waitForFunction(() => /^Ong\.pdf is not a list of sources\. Add it to the Library/.test(document.querySelector('.src-said').textContent)); equal(await p.locator('.src').count(), before, 'nothing added');
    const [file] = await Promise.all([p.waitForEvent('download'), p.click('.src-side button:has-text("Bibliography")')]); equal(file.suggestedFilename(), 'sources.bib', 'name'); const text = fs.readFileSync(await file.path(), 'utf8'); ok(text.includes('Phaedrus') && text.includes('Orality and Literacy'), 'both in it');
    await p.fill('.pp-find', '10.1126/science.1207745'); await p.waitForSelector('.src.ask'); equal(asked, [], 'nothing is asked until you press it');
  }),
  () => check('a list that answers late does not bring back what you have taken away meanwhile', async () => {
    const { p, kept, until } = await open([PLATO, YATES]), remove = async (title) => { await p.click(`.src.one:has-text("${title}")`); await p.click('.src-acts button:has-text("Remove")'); };
    await remove('Phaedrus'); await until(() => !kept('plato-phaedrus'), 'removed');
    // The archive answers with both; the answer is on its way while the second is taken away.
    let release, asked = 0; const held = new Promise((x) => { release = x; });
    await p.route('**/api/scholar/sources', async (r) => { if (r.request().method() !== 'GET') return r.continue(); const answer = await r.fetch(); asked++; await held; await r.fulfill({ response: answer }); });
    await p.click('.src-said button'); await until(() => asked === 1, 'asked for the list'); await remove('Art of Memory'); await p.waitForTimeout(500); release();
    await until(() => !kept('yates-1966'), 'the second is taken away'); await p.waitForSelector('.src.one:has-text("Phaedrus")'); await p.waitForTimeout(500);
    equal(await p.locator('.src.one:has-text("Art of Memory")').count(), 0, 'and stays away'); ok(kept('plato-phaedrus'), 'the first is back');
  }),
  () => check('an empty page takes a first one, Search finds the way, and Esc goes back', async () => {
    const { p, until, dir } = await open([], '#sources'); equal(await p.textContent('.pp-list .nothing p'), 'No sources yet', 'empty'); await p.fill('.pp-find', 'Orality'); await p.keyboard.press('Enter'); await p.waitForFunction(() => document.activeElement.dataset.field === 'author'); await p.keyboard.type('Ong, Walter J.'); await p.keyboard.press('Enter');
    const dirs = path.join(dir, 'scholar', 'sources'); await until(() => fs.readdirSync(dirs).some((f) => f.endsWith('.json') && /Ong/.test(fs.readFileSync(path.join(dirs, f), 'utf8'))), 'kept');
    await p.evaluate(() => { location.hash = '#library'; }); await p.waitForSelector('.page.sources', { state: 'detached' }); await p.keyboard.press('Control+k'); await p.keyboard.type('sources'); await p.keyboard.press('Enter'); await p.waitForSelector('.page.sources .src.one'); await p.focus('.pp-find'); await p.keyboard.press('Escape'); await p.keyboard.press('Escape'); await p.waitForSelector('.page.sources', { state: 'detached' });
  }),
  () => check('with no sources yet the books of the Library stand there, and the one you choose is a source', async () => {
    const { p } = await open([], '#sources', ['w-phaedrus', 'w-walden-and-on-the-duty-of-civil-disobedience', 'w-moby-dick']), names = () => p.locator('.src.one .src-what').allTextContents(), all = async () => (await names()).map((x) => x.slice(0, 4));
    equal(await p.textContent('.src-shelf'), 'In your Library', 'its head'); equal(await all(), ['Moby', 'Phae', 'Wald'], 'by surname'); await p.waitForFunction(() => document.querySelector('.page.sources svg path')); ok(await p.evaluate(() => { const under = document.querySelector('.src-shelf').getBoundingClientRect().bottom; return [...document.querySelectorAll('.pp-list svg path')].every((x) => x.getBoundingClientRect().top >= under - 4); }), 'the thread begins under its head'); equal(await p.locator('.src-gaps, .src-lack, .pp-none').count(), 0, 'nothing is missing in them'); equal(await p.isVisible('.src-lacking'), false, 'nor unfinished');
    ok(await p.evaluate(() => { const w = document.querySelectorAll('.src-when')[1], r = document.createRange(); r.selectNodeContents(w); return /370 BC/.test(w.textContent) && r.getBoundingClientRect().left >= w.closest('.src').querySelector('.src-who b').getBoundingClientRect().right - 1 || w.closest('[data-many=few]') && r.getBoundingClientRect().left >= w.closest('.src').getBoundingClientRect().left; }), 'the whole year is seen');
    await p.focus('.pp-find'); await p.keyboard.press('ArrowDown'); await p.keyboard.press('ArrowDown'); await p.keyboard.press('Enter'); await p.waitForSelector('.src.open');
    equal(await p.locator('.src.open + .src-shelf').count(), 1, 'the source comes first'); equal((await all()).slice(1), ['Moby', 'Wald'], 'the others stay for the next one');
    await p.click('.src-acts button:has-text("Remove")'); await p.waitForFunction(() => document.querySelectorAll('.src.one').length === 3 && !document.querySelector('.src.open')); equal(await all(), ['Moby', 'Phae', 'Wald'], 'and back');
    await p.click('.src-said button'); await p.waitForSelector('.src.open'); await p.evaluate(() => { location.hash = '#library'; }); await p.waitForSelector('.page.sources', { state: 'detached' }); await p.evaluate(() => { location.hash = '#sources'; }); await p.waitForSelector('.src.one'); equal([await all(), await p.locator('.src-shelf').count()], [['Phae'], 0], 'the next time only your sources');
  }),
  () => check('changing the light keeps what you were writing, and a double press does a thing once', async () => {
    const { p, kept, until, dir } = await open([YATES], '#sources/yates-1966'), files = () => fs.readdirSync(path.join(dir, 'scholar', 'sources')).filter((f) => f.endsWith('.json')); await p.waitForFunction(() => document.activeElement.dataset.field === 'publisher-place');
    const slow = async (r) => { if (r.request().method() !== 'GET') await new Promise((x) => setTimeout(x, 200)); await r.continue(); }; await p.route('**/api/scholar/sources**', slow); await p.route('**/api/scholar/sources/**', slow);
    await p.keyboard.type('Lon'); await p.keyboard.press('Alt+d'); await p.waitForTimeout(600); await p.keyboard.type('don'); await p.keyboard.press('Tab'); await p.keyboard.press('Alt+d'); await until(() => kept('yates-1966')?.['publisher-place'] === 'London', 'kept on the way'); await p.waitForFunction(() => document.querySelector('.page.sources .src')); await p.waitForFunction(() => document.querySelector('.page.sources')?.textContent.includes('London') || document.querySelector('.src-gaps')?.textContent === 'no publisher');
    await p.fill('.pp-find', 'Orality'); await p.keyboard.press('ArrowDown'); await p.evaluate(() => { const b = document.querySelector('.src.new'); b.click(); b.click(); }); await p.waitForSelector('.src.open'); await p.waitForTimeout(500); equal(files().length, 2, 'one new source');
    await p.evaluate(() => { const b = [...document.querySelectorAll('.src-acts button')].find((x) => x.textContent === 'Remove'); b.click(); b.click(); }); await p.waitForSelector('.src-said button'); await p.waitForTimeout(500); equal(await p.textContent('.src-said'), 'Removed. Undo', 'said once'); equal(files().length, 1, 'removed');
    await p.unrouteAll({ behavior: 'wait' }); await p.route('**/api/scholar/sources', (r) => r.request().method() === 'POST' ? r.fulfill({ status: 500, contentType: 'application/json', body: '{"error":"The disk is full."}' }) : r.continue()); await p.click('.src-said button'); await p.waitForFunction(() => /disk is full/.test(document.querySelector('.src-said').textContent)); await p.unrouteAll({ behavior: 'wait' }); await p.click('.src-said button'); await until(() => files().length === 2, 'brought back the second time');
    await p.route('**/api/scholar/sources/*', (r) => r.request().method() === 'PATCH' ? r.fulfill({ status: 500, contentType: 'application/json', body: '{"error":"The disk is full."}' }) : r.continue()); await p.fill('.pp-find', 'yates'); await p.click('.src.one'); await p.focus('[data-field=publisher]'); await p.keyboard.type('Routledge'); await p.keyboard.press('Alt+d'); await p.waitForFunction(() => document.querySelector('[data-field=publisher]')?.textContent === 'Routledge'); equal(kept('yates-1966').publisher ?? null, null, 'not kept yet, and still written');
  }),
  () => check('New stands open until it has a title, and is kept with all of it', async () => {
    const { p, until, dir } = await open([PLATO]), at = path.join(dir, 'scholar', 'sources'), files = () => fs.readdirSync(at).filter((f) => f.endsWith('.json')); await p.click('.src-side button:has-text("New")'); await p.waitForFunction(() => document.activeElement.dataset.field === 'author'); await p.keyboard.type('Ong, Walter J.'); await p.keyboard.press('Tab');
    equal(files().length, 1, 'nothing to keep yet'); equal((await p.textContent('.src-line')).startsWith('Ong, Walter J. '), true, 'one full stop'); await p.click('.src-side button:has-text("New")'); equal(await p.textContent('[data-field=author]'), 'Ong, Walter J.', 'New again loses nothing'); await p.keyboard.type('Orality and Literacy'); await p.keyboard.press('Tab'); await p.keyboard.type('London'); await p.keyboard.press('Tab'); await p.keyboard.type('Methuen'); await p.keyboard.press('Enter');
    const made = () => files().map((f) => JSON.parse(fs.readFileSync(path.join(at, f), 'utf8'))).find((s) => s.title === 'Orality and Literacy'); await until(() => made()?.publisher === 'Methuen', 'kept'); equal([made().author[0].family, made()['publisher-place'], files().length], ['Ong', 'London', 2], 'all of it, once');
  }),
  () => check('a new one taken away while its title is being kept is gone, and can come back', async () => {
    const { p, until, dir } = await open([PLATO]), at = path.join(dir, 'scholar', 'sources'), files = () => fs.readdirSync(at).filter((f) => f.endsWith('.json')); let releaseGet = null, holdGet = false; await p.route('**/api/scholar/sources', async (r) => { if (r.request().method() === 'POST') { await new Promise((x) => setTimeout(x, 300)); await r.continue(); return; } if (r.request().method() === 'GET' && holdGet) { holdGet = false; const res = await r.fetch(); await new Promise((x) => { releaseGet = x; }); await r.fulfill({ response: res }); return; } await r.continue(); });
    await p.click('.src-side button:has-text("New")'); await p.waitForFunction(() => document.activeElement.dataset.field === 'author'); await p.keyboard.press('Tab'); await p.keyboard.type('Ghost Book'); await p.click('.src-acts button:has-text("Remove")'); await p.waitForSelector('.src-said button'); equal([files().length, await p.locator('.src.one').count()], [1, 1], 'gone'); holdGet = true; await p.click('.src-said button'); await until(() => files().length === 2, 'back');
    await p.click('.src-side button:has-text("New")'); await p.waitForFunction(() => document.activeElement.dataset.field === 'author'); await p.keyboard.type('Nobody'); await until(() => releaseGet, 'undo load'); releaseGet(); await p.waitForFunction(() => !document.querySelector('.src-lacking').hidden); equal(await p.textContent('[data-field=author]'), 'Nobody', 'draft kept while undo finished'); await p.click('.src-acts button:has-text("Remove")'); await until(async () => files().length === 2 && await p.locator('.src.one').count() === 2, 'an untitled one just goes, and the other is back'); equal([files().length, await p.locator('.src.one').count()], [2, 2], 'nothing kept');
  }),
  () => check('words that could not be kept wait, and Esc gives back what was there', async () => {
    const { p, kept } = await open([{ ...PLATO, issued: y(-370) }, YATES]); equal(await p.textContent('.src.one:has-text("Phaedrus") .src-when'), '370 BC', 'a year as it is said'); await p.route('**/api/scholar/sources/*', (r) => r.request().method() === 'PATCH' ? r.fulfill({ status: 500, contentType: 'application/json', body: '{"error":"The disk is full."}' }) : r.continue()); const london = () => p.waitForFunction(() => document.querySelector('[data-field=publisher-place]')?.textContent === 'London');
    await p.click('.src.one:has-text("Art of Memory")'); await p.keyboard.type('London'); await p.keyboard.press('Enter'); await p.waitForFunction(() => /disk is full/.test(document.querySelector('.src-said').textContent)); await p.click('.src.one:has-text("Phaedrus")'); await p.click('.src.one:has-text("Art of Memory")'); await london(); await p.click('.src-more button:has-text("editor")'); await london(); await p.fill('.pp-find', 'plato'); await p.fill('.pp-find', 'yates'); await p.click('.src.one'); await london(); await p.focus('.pp-find'); await p.keyboard.press('Alt+d'); await p.waitForTimeout(600); await london(); equal(await p.inputValue('.pp-find'), 'yates', 'what you look for');
    await p.fill('.pp-find', ''); await p.click('.src.one:has-text("Phaedrus")'); await p.fill('[data-field=title]', ''); await p.keyboard.press('Enter'); await p.waitForTimeout(150); await p.focus('[data-field=title]'); await p.keyboard.press('Escape'); equal([await p.textContent('[data-field=title]'), kept('plato-phaedrus').title], ['Phaedrus', 'Phaedrus'], 'the title');
  }),
  () => check('words that fail to be kept while you are away are there when you are back in their field', async () => {
    const { p } = await open([PLATO, YATES]); let fail; const held = new Promise((d) => { fail = d; }); await p.route('**/api/scholar/sources/*', async (r) => { if (r.request().method() !== 'PATCH') return r.continue(); await held; await r.fulfill({ status: 500, contentType: 'application/json', body: '{"error":"The disk is full."}' }); });
    await p.click('.src.one:has-text("Art of Memory")'); await p.keyboard.type('London'); await p.click('.src.one:has-text("Phaedrus")'); await p.click('.src.one:has-text("Art of Memory")'); await p.focus('[data-field=publisher-place]'); equal(await p.textContent('[data-field=publisher-place]'), '', 'not kept yet'); fail(); await p.waitForFunction(() => document.querySelector('[data-field=publisher-place]')?.textContent === 'London'); await p.keyboard.type(', 1966'); equal(await p.textContent('[data-field=publisher-place]'), 'London, 1966', 'and you go on after them');
  }),
  () => check('while a word is being kept, everything you press next still works', async () => {
    const { p, kept, until } = await open([PLATO, YATES]); await p.route('**/api/scholar/sources/*', async (r) => { if (r.request().method() === 'PATCH') await new Promise((x) => setTimeout(x, 300)); await r.continue(); }); const press = async (sel) => { const b = await p.locator(sel).boundingBox(); await p.mouse.move(b.x + Math.min(30, b.width / 2), b.y + b.height / 2); await p.mouse.down(); await p.waitForTimeout(350); await p.mouse.up(); };
    await p.click('.src.one:has-text("Phaedrus")'); await p.click('[data-field=title]'); await p.keyboard.press('End'); await p.keyboard.type('!'); await p.keyboard.press('Enter'); await p.keyboard.type('yates'); await until(() => kept('plato-phaedrus').title === 'Phaedrus!', 'kept'); await p.waitForTimeout(100); equal(await p.inputValue('.pp-find'), 'yates', 'typed where you were'); await p.fill('.pp-find', '');
    await p.click('.src.one:has-text("Art of Memory")'); await p.keyboard.type('London'); await p.keyboard.press('Tab'); await p.keyboard.type('Rout'); await p.waitForFunction(() => document.querySelectorAll('.src-open').length === 1 && !document.querySelector('.src.open > .src-gaps')?.textContent.includes('place')); await p.keyboard.type('ledge'); equal([await p.textContent('[data-field=publisher]'), await p.locator('[data-field=publisher].gap').count()], ['Routledge', 0], 'typed on');
    await press('.src.one:has-text("Phaedrus")'); await p.waitForFunction(() => document.querySelector('.src.open')?.textContent.includes('Clarendon')); await until(() => kept('yates-1966').publisher === 'Routledge', 'and the other is kept'); await p.waitForTimeout(100); ok((await p.textContent('.src.open')).includes('Clarendon'), 'the one you pressed stays open');
    await p.click('.src-more button:has-text("translator")'); await p.keyboard.type('Jowett, Benjamin'); await press('.src-more button:has-text("editor")'); await until(() => kept('plato-phaedrus').translator?.[0].family === 'Jowett', 'the translator'); await p.waitForTimeout(100); equal(await p.evaluate(() => [document.activeElement.dataset.field, document.querySelector('[data-field=translator]').textContent]), ['editor', 'Jowett, Benjamin'], 'both parts');
    await p.click('[data-field=title]'); await p.keyboard.press('End'); await p.keyboard.type('?'); await press('.src-acts button:has-text("Remove")'); await until(() => !kept('plato-phaedrus'), 'removed'); await p.waitForSelector('.src-said button'); /* said when the answer has come, and still there after a while */ await p.waitForTimeout(400); equal(await p.textContent('.src-said'), 'Removed. Undo', 'and can come back'); await p.click('.src-said button'); await until(() => kept('plato-phaedrus')?.title === 'Phaedrus!?', 'with the last word');
  }),
  () => check('a citation style can be brought in; an ISBN is known however it is written', async () => {
    const { p } = await open([]); equal(await p.locator('.src-side button:has-text("Bibliography")').count() && await p.isVisible('.src-side button:has-text("Bibliography")'), false, 'nothing to export'); await p.setInputFiles('.src-side input[type=file]', { name: 'mine.csl', mimeType: 'text/plain', buffer: Buffer.from('<?xml version="1.0" encoding="utf-8"?><style xmlns="http://purl.org/net/xbiblio/csl" class="in-text" version="1.0"><info><title>My Own Style</title><id>my-own</id><updated>2020-01-01T00:00:00+00:00</updated></info><citation><layout><text variable="title"/></layout></citation><bibliography><layout><text variable="title"/></layout></bibliography></style>') });
    await p.waitForFunction(() => /added/.test(document.querySelector('.src-said').textContent)); for (const t of ['ISBN-13: 978-0-415-28129-4', '0415281296']) { await p.fill('.pp-find', t); equal(await p.textContent('.src.ask'), 'Ask Open Library', t); }
  }),
  () => check('closing the window while still in a field keeps what was typed, while Esc still puts it back', async () => {
    const waitDisk = async (fn, what) => { for (let i = 0; i < 200; i++) { if (fn()) return; await new Promise((r) => setTimeout(r, 25)); } throw new Error('never: ' + what); };
    const { p, kept } = await open([PLATO, YATES], '#sources/yates-1966');
    await p.waitForFunction(() => document.activeElement.dataset.field === 'publisher-place');
    await p.keyboard.type('Edinburgh');
    await p.close();
    await waitDisk(() => kept('yates-1966')?.['publisher-place'] === 'Edinburgh', 'existing source kept on close');

    const b = await open([PLATO]);
    const at = path.join(b.dir, 'scholar', 'sources'), files = () => fs.readdirSync(at).filter((f) => f.endsWith('.json'));
    await b.p.click('.src-side button:has-text("New")');
    await b.p.waitForFunction(() => document.activeElement.dataset.field === 'author');
    await b.p.keyboard.type('Ong, Walter J.'); await b.p.keyboard.press('Tab');
    await b.p.waitForFunction(() => document.activeElement.dataset.field === 'title');
    await b.p.keyboard.type('Presence of the Word');
    await b.p.close();
    const made = () => files().map((f) => JSON.parse(fs.readFileSync(path.join(at, f), 'utf8'))).find((s) => s.title === 'Presence of the Word');
    await waitDisk(() => made()?.author?.[0]?.family === 'Ong', 'new source kept on close');

    const c = await open([PLATO], '#sources/plato-phaedrus');
    await c.p.click('[data-field=publisher-place]');
    await c.p.keyboard.press('Control+a'); await c.p.keyboard.type('Athens');
    await c.p.keyboard.press('Escape');
    equal(await c.p.textContent('[data-field=publisher-place]'), 'Oxford', 'Esc reverted the field');
    await c.p.close();
    await new Promise((r) => setTimeout(r, 150));
    equal(c.kept('plato-phaedrus')?.['publisher-place'], 'Oxford', 'Esc did not save reverted edit');

    const WHO = { id: 'who', type: 'book', title: 'Guide\u00a0to Care', author: [{ literal: 'World Health\u00a0Organization' }], publisher: 'WHO ', 'publisher-place': 'Geneva', issued: y(2010) };
    const d = await open([WHO, PLATO], '#sources/who');
    await d.p.waitForSelector('.src.open [data-field=author]');
    await d.p.click('.src.one:has-text("Phaedrus")');
    await d.p.click('.src.one:has-text("Guide")');
    await d.p.focus('[data-field=author]');
    await d.p.close();
    await new Promise((r) => setTimeout(r, 150));
    equal(d.kept('who')?.author, WHO.author, 'untouched literal author with NBSP stays intact');
    equal(d.kept('who')?.title, WHO.title, 'untouched title with NBSP stays intact');
    equal(d.kept('who')?.publisher, WHO.publisher, 'untouched publisher with trailing space stays intact');
  }),
];
try { await Promise.all([0, 1].map(async (k) => { for (let i = k; i < checks.length; i += 2) await checks[i](); })); await check('no errors on the page', () => equal(errors, [], 'errors')); }
finally { await browser.close(); for (const s of servers) await s.stop(false); fs.rmSync(root, { recursive: true, force: true, maxRetries: 5 }); }
process.exit(finish() ? 1 : 0);
