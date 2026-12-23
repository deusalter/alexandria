// Getting work out, in the running app: the real pages, turned and looked at closely, a few choices, and a saved file.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { authenticateContext, createRunner, launchBrowser, startRealServer, waitForCondition } from './ui-harness.mjs';
import { equal, ok } from './helpers/bare.mjs';

const MS = 'ms-the-long-water', root = fs.mkdtempSync(path.join(os.tmpdir(), 'alex-press-')), browser = await launchBrowser(), { check, finish } = createRunner(), errors = [], servers = [];
// Every check has an archive and a server of its own, so that they can run beside each other.
async function archive(ms) {
  const dir = fs.mkdtempSync(path.join(root, 'a-')), at = path.join(dir, 'manuscripts', MS), file = (c) => `${String(c.n).padStart(2, '0')}.md`; fs.mkdirSync(at, { recursive: true }); for (const c of ms.chapters) fs.writeFileSync(path.join(at, file(c)), c.text);
  fs.writeFileSync(path.join(at, 'manuscript.json'), JSON.stringify({ id: MS, title: ms.title, kind: 'novel', parts: [], chapters: ms.chapters.map((c) => ({ id: `${MS}/${String(c.n).padStart(2, '0')}`, n: c.n, title: c.title, file: file(c) })) }));
  const server = await startRealServer({ archiveDir: dir, keepArchive: true }); servers.push(server); return { server, dir, base: server.baseUrl, meta: () => JSON.parse(fs.readFileSync(path.join(at, 'manuscript.json'), 'utf8')) };
}
const TEXT = 'The river ran on past the mill, and nobody at the mill was awake to hear it go. '.repeat(9);
const LONG = { title: 'The Long Water', chapters: ['Rain', 'Mill', 'Weir'].map((title, i) => ({ n: i + 1, title, text: Array.from({ length: 14 }, () => TEXT).join('\n\n') })) };
const ready = (p, format) => p.waitForFunction((f) => { const x = document.querySelector('.press-frame:not(.coming)'); return x && !document.querySelector('.press-frame.coming') && x.src.includes('format=' + f) && AX.state.place.press.info; }, format);
async function open(ms = LONG, how = {}, hash) { const a = await archive(ms), c = await browser.newContext({ viewport: { width: 1280, height: 800 }, reducedMotion: 'reduce', ...how }); await authenticateContext(c, a.server); const p = await c.newPage(); p.setDefaultTimeout(15000); p.on('pageerror', (e) => errors.push(e.message)); await p.goto(`${a.base}/ui/index.html?theme=mordant&nohint${hash || '#export/' + MS}`, { timeout: 45000 }); return { a, p }; }
const press = (p) => p.evaluate(() => { const { at, info } = AX.state.place.press; return { at, count: info.count, starts: info.starts.map((s) => s.title), over: info.over }; });
const saved = async (p) => { const [d] = await Promise.all([p.waitForEvent('download', { timeout: 60000 }), p.click('.press-do .primary')]); return { name: d.suggestedFilename(), head: fs.readFileSync(await d.path()).subarray(0, 5).toString('latin1') }; };

const checks = [
  () => check('the book lies open at its first chapter, and turns by key, by hand and along its length', async () => {
    const { p } = await open(); await ready(p, 'pdf'); let x = await press(p); equal(x.starts, ['Rain', 'Mill', 'Weir'], 'chapters'); equal(x.over, 0, 'nothing runs off a page'); equal(await p.textContent('.press-where'), 'Rain', 'where'); const was = x.at;
    await p.keyboard.press('ArrowRight'); equal((await press(p)).at, was + 1, 'on'); await p.keyboard.press('End'); equal((await press(p)).at, x.count, 'the end'); await p.keyboard.press('Home'); equal((await press(p)).at, 1, 'the start');
    const box = await p.locator('.press-hold').boundingBox(); await p.mouse.click(box.x + box.width * .8, box.y + 200); equal((await press(p)).at, 2, 'a page pressed'); const r = await p.locator('.press-track').boundingBox(); await p.mouse.click(r.x + r.width - 1, r.y + r.height / 2); equal((await press(p)).at, x.count, 'along it');
    const seen = () => p.evaluate(() => document.querySelector('.press-frame').checkVisibility({ opacityProperty: true })); await p.keyboard.press('z'); equal([await p.textContent('.press-near'), await seen()], ['Whole', true], 'closer, and there to be seen'); await p.keyboard.press('Escape'); equal(await p.textContent('.press-near'), 'Enlarge', 'Esc steps back'); ok(await p.evaluate(() => location.hash.startsWith('#export')), 'and stays');
  }),
  () => check('another size sets the book again, at the same chapter, and is remembered', async () => {
    const { p } = await open(); await ready(p, 'pdf'); const a = await press(p); 
    await p.focus('.press-track'); while (await p.textContent('.press-where') !== 'Mill') await p.keyboard.press('ArrowRight'); await p.click('.press-ask:has-text("Size") button'); await p.click('.press-ask [role=menuitemradio]:has-text("5 × 8 in")'); await p.waitForFunction((n) => AX.state.place.press.info.count > n, a.count);
    equal(await p.textContent('.press-where'), 'Mill', 'the same chapter'); await p.reload(); await ready(p, 'pdf'); ok((await p.textContent('.press-ask')).includes('5 × 8 in'), 'remembered');
  }),
  () => check('another light, another format and a way out and back: the same page, as near as it was', async () => {
    const { p } = await open(); await ready(p, 'pdf'); await p.focus('.press-track'); while (await p.textContent('.press-where') !== 'Weir') await p.keyboard.press('ArrowRight'); for (let i = 0; i < 3; i++) await p.keyboard.press('ArrowRight'); await p.keyboard.press('z'); await p.keyboard.press('ArrowLeft'); await p.keyboard.press('ArrowDown'); await p.keyboard.press('ArrowDown');
    const now = () => p.evaluate(() => { const f = document.querySelector('.press-frame:not(.coming)'), r = f.contentDocument.querySelector('#open .left').getBoundingClientRect(); return [AX.state.place.press.at, document.querySelector('.press-where').textContent, document.querySelector('.press-near').textContent, r.right > r.width * .5 ? 'left page' : 'right page', Math.round(r.top)]; }), was = await now(); equal(was.slice(1, 4), ['Weir', 'Whole', 'left page'], 'close up in the last chapter'); ok(was[4] < -100, 'and down the page: ' + was[4]);
    await p.keyboard.press('Alt+d'); await p.waitForFunction(() => document.querySelector('.press-frame:not(.coming)')?.src.includes('night=1')); await ready(p, 'pdf'); equal(await now(), was, 'by night');
    await p.click('.press-kinds [data-id=epub]'); await ready(p, 'epub'); await p.click('.press-kinds [data-id=pdf]'); await ready(p, 'pdf'); equal(await now(), was, 'after the e-book');
    await p.evaluate(() => { location.hash = '#library'; }); await p.waitForSelector('.press', { state: 'detached' }); await p.evaluate((id) => { location.hash = '#export/' + id; }, MS); await ready(p, 'pdf'); equal(await now(), was, 'and on coming back');
  }),
  () => check('keys pressed while other pages are drawn do no harm, and pages that could not be drawn come back where you were', async () => {
    const { p, a } = await open(), pages = '**/api/export/preview/**', where = () => p.textContent('.press-where'); await ready(p, 'pdf'); await p.focus('.press-track'); while (await where() !== 'Weir') await p.keyboard.press('ArrowRight');
    let go; const held = new Promise((r) => { go = r; }); await p.route(pages, async (r) => { await held; await r.continue(); }); await p.click('.press-kinds [data-id=epub]'); await p.waitForSelector('.press-frame.coming', { state: 'attached' }); await p.focus('.press-hold'); for (const k of ['ArrowRight', 'ArrowDown', 'z', 'End']) await p.keyboard.press(k); go(); await ready(p, 'epub'); equal(errors, [], 'no harm'); await p.unroute(pages);
    const size = async (name) => { await p.click('.press-ask:has-text("Size") button'); await p.click(`.press-ask [role=menuitemradio]:has-text("${name}")`); }; await p.click('.press-kinds [data-id=pdf]'); await ready(p, 'pdf'); equal(await where(), 'Weir', 'back in the pages');
    await p.route(pages, (r) => r.fulfill({ status: 500, json: { error: 'No.' } })); await size('5 × 8 in'); await p.waitForSelector('.press.failed'); await p.unroute(pages); await size('6 × 9 in'); await p.waitForSelector('.press:not(.failed)'); await ready(p, 'pdf'); equal(await where(), 'Weir', 'where you were');
    // A chapter that comes in before it does not put you in its neighbour.
    await p.evaluate(() => { location.hash = '#library'; }); await p.waitForSelector('.press', { state: 'detached' }); const m = a.meta(), at = path.join(a.dir, 'manuscripts', MS); fs.writeFileSync(path.join(at, '04.md'), TEXT);
    fs.writeFileSync(path.join(at, 'manuscript.json'), JSON.stringify({ ...m, chapters: [{ id: `${MS}/04`, n: 1, title: 'Dawn', file: '04.md' }, ...m.chapters.map((c) => ({ ...c, n: c.n + 1 }))] })); await p.evaluate((id) => { location.hash = '#export/' + id; }, MS); await ready(p, 'pdf'); equal([(await press(p)).starts, await where()], [['Dawn', 'Rain', 'Mill', 'Weir'], 'Weir'], 'the same chapter');
  }),
  () => check('you come back to the very chapter you were in, when others have its name or none has one', async () => {
    const names = ['', 'Interlude', 'Rain', 'Interlude', 'Mill', 'Interlude'], { p, a } = await open({ title: 'The Long Water', chapters: names.map((title, i) => ({ n: i + 1, title, text: TEXT + '\n\n' + TEXT })) }), at = path.join(a.dir, 'manuscripts', MS);
    const id = () => p.evaluate(() => { const { at, info } = AX.state.place.press; return info.starts.findLast((s) => s.page <= at)?.id; }), to = async (file) => { await p.focus('.press-hold'); await p.keyboard.press('Home'); for (let i = 0; i < 40 && await id() !== file; i++) await p.keyboard.press('ArrowRight'); equal(await id(), file, 'in it'); };
    await ready(p, 'pdf'); await p.focus('.press-hold'); await p.keyboard.press('End'); equal(await id(), '06.md', 'in the last'); await p.click('.press-kinds [data-id=epub]'); await ready(p, 'epub'); await to('01.md'); await p.evaluate(() => { location.hash = '#library'; }); await p.waitForSelector('.press', { state: 'detached' });
    const m = a.meta(); fs.writeFileSync(path.join(at, '07.md'), TEXT); fs.writeFileSync(path.join(at, 'manuscript.json'), JSON.stringify({ ...m, chapters: [{ id: `${MS}/07`, n: 7, title: '', file: '07.md' }, ...m.chapters] }));
    await p.evaluate((x) => { location.hash = '#export/' + x; }, MS); await ready(p, 'epub'); equal(await id(), '01.md', 'the first that had no name, not the new one'); await p.click('.press-kinds [data-id=pdf]'); await ready(p, 'pdf'); equal(await id(), '06.md', 'the third of its name');
  }),
  () => check('close up, another window still shows a whole page, and what you do while pages are drawn is kept', async () => {
    const { p } = await open(LONG, { viewport: { width: 1920, height: 1080 } }), pages = '**/api/export/preview/**'; await ready(p, 'pdf'); await p.focus('.press-hold'); for (let i = 0; i < 4; i++) await p.keyboard.press('ArrowRight'); await p.keyboard.press('z');
    const seen = () => p.evaluate(() => { const f = document.querySelector('.press-frame:not(.coming)'), r = f.contentDocument.querySelector('#open .right').getBoundingClientRect(), W = f.contentWindow.innerWidth; return (Math.min(W, r.right) - Math.max(0, r.left)) / Math.min(W, r.width); });
    ok(await seen() > .97, 'the right page'); await p.evaluate(() => { location.hash = '#library'; }); await p.waitForSelector('.press', { state: 'detached' }); await p.setViewportSize({ width: 1280, height: 800 }); await p.evaluate((x) => { location.hash = '#export/' + x; }, MS); await ready(p, 'pdf'); ok(await seen() > .97, 'and in a smaller window: ' + await seen());
    const held = async (act, meanwhile) => { let go; const wait = new Promise((r) => { go = r; }); await p.route(pages, async (r) => { await wait; await r.continue(); }); await act(); await p.waitForSelector('.press-frame.coming', { state: 'attached' }); await p.focus('.press-hold'); await meanwhile(); go(); };
    await held(async () => { await p.click('.press-ask:has-text("Size") button'); await p.click('.press-ask [role=menuitemradio]:has-text("5 × 8 in")'); }, () => p.keyboard.press('End')); await ready(p, 'pdf'); await p.unroute(pages); const x = await press(p); ok(x.count - x.at <= 1, 'the end, turned to meanwhile: ' + x.at + ' of ' + x.count);
    await held(() => p.click('.press-kinds [data-id=epub]'), () => p.keyboard.press('Escape')); await ready(p, 'epub'); equal([await p.evaluate(() => location.hash.startsWith('#export')), await p.textContent('.press-near')], [true, 'Enlarge'], 'Esc steps back from the page, not out');
  }),
  () => check('e-book, Word and Markdown show their own pages and are saved as files', async () => {
    const { p } = await open(); await ready(p, 'pdf'); for (const [id, ext, head] of [['epub', '.epub', 'PK'], ['docx', '.docx', 'PK'], ['markdown', '.md', '---']]) { await p.click(`.press-kinds [data-id=${id}]`); await ready(p, id); ok((await press(p)).count >= 1, id); const f = await saved(p); ok(f.name.endsWith(ext) && f.head.startsWith(head), f.name + ' ' + f.head); await p.waitForFunction((n) => document.querySelector('.press-say').textContent === n, f.name); }
  }),
  () => check('Word names the face it uses, and the face follows the layout until you choose one', async () => {
    const { p } = await open(); await ready(p, 'pdf'); await p.click('.press-kinds [data-id=docx]'); const face = () => p.textContent('.press-ask:has-text("Face") button'), take = async (name, word) => { await p.click(`.press-ask:has-text("${name}") button`); await p.click(`.press-ask [role=menuitemradio]:has-text("${word}")`); };
    ok((await face()).includes('Times'), 'a manuscript in Times'); await take('Layout', 'Essay'); ok((await face()).includes('Georgia'), 'an essay in Georgia'); await take('Face', 'Garamond'); await take('Layout', 'Manuscript'); ok((await face()).includes('Garamond'), 'yours stays');
  }),
  () => check('the book is saved as a PDF, with the pages that were shown', async () => { const { p } = await open(); await ready(p, 'pdf'); const n = (await press(p)).count, [r, f] = await Promise.all([p.waitForResponse((x) => x.request().method() === 'POST' && x.url().includes('/api/export/manuscript/'), { timeout: 60000 }), saved(p)]); equal(f.head, '%PDF-', 'a PDF'); equal(Number(r.headers()['x-export-page-count']), n, 'pages'); }),
  () => check('your name is written once, is kept, and stands on the title page', async () => {
    const { a, p } = await open(); await ready(p, 'pdf'); await p.fill('.press-by', 'Ada Marsh'); await p.keyboard.press('Enter'); await p.waitForFunction(() => [...document.querySelectorAll('.press-frame:not(.coming)')].some((f) => f.contentDocument.documentElement.outerHTML.includes('Ada Marsh') || f.contentWindow.stage)); await waitForCondition(() => a.meta().byline === 'Ada Marsh', 'byline was not kept', 15_000); equal(a.meta().byline, 'Ada Marsh', 'kept');
    await p.keyboard.press('Home'); await p.waitForFunction(() => { const f = document.querySelector('.press-frame:not(.coming)'); if (!f || document.querySelector('.press-frame.coming')) return false; f.contentWindow.stage.show(3); return /Ada Marsh/i.test(f.contentDocument.getElementById('open').textContent); });
  }),
  () => check('a server that cannot: it says so, and the choices stay; a piece that is not there leads back', async () => {
    const { p } = await open(LONG, {}, '#export/ms-none'); await p.waitForSelector('.live-empty a[href="#studio"]'); await p.route('**/api/export/manuscript/**', (r) => r.fulfill({ status: 500, contentType: 'application/json', body: '{"error":"The disk is full."}' })); await p.evaluate((id) => { location.hash = '#export/' + id; }, MS); await ready(p, 'pdf');
    await p.click('.press-do .primary'); await p.waitForFunction(() => /could not be saved\. The disk is full\./.test(document.querySelector('.press-say').textContent)); ok(await p.isEnabled('.press-do .primary'), 'again'); await p.route('**/api/export/preview/**', (r) => r.fulfill({ status: 500, contentType: 'application/json', body: '{"error":"No."}' })); await p.click('.press-kinds [data-id=epub]'); await p.waitForFunction(() => /could not be drawn/.test(document.querySelector('.press-say').textContent)); equal(await p.locator('.press-kinds button').count(), 4, 'the choices');
  }),
  () => check('a list of choices opens inside the column, and choosing gives the focus back', async () => {
    const { p } = await open(); await ready(p, 'pdf'); for (const name of ['Size', 'Face']) {
      const word = p.locator(`.press-ask:has-text("${name}") button`); ok((await word.boundingBox()).height >= 28, name + ' is tall enough to press'); await word.click();
      const x = await p.evaluate(() => { const s = document.querySelector('.press-side'), l = s.querySelector('[role=menu]').getBoundingClientRect(), r = s.getBoundingClientRect(); return { slid: s.scrollLeft, wide: s.scrollWidth - s.clientWidth, over: Math.max(l.right - r.right, r.left - l.left) }; }); equal([x.slid, x.wide], [0, 0], name + ' keeps the column still'); ok(x.over <= 0, name + ' is whole');
      await p.keyboard.press('ArrowDown'); await p.keyboard.press('Enter'); ok((await p.evaluate(() => document.activeElement.getAttribute('aria-label') || '')).startsWith(name), name + ' has the focus again');
    }
  }),
  () => check('close up, the arrows read the left page, then the right, then turn', async () => {
    const { p } = await open(); await ready(p, 'pdf'); await p.keyboard.press('ArrowRight'); const at = (await press(p)).at, x = () => p.evaluate(() => { const r = document.querySelector('.press-frame:not(.coming)').contentDocument.querySelector('#open .left').getBoundingClientRect(); return r.right > r.width * .5; });
    await p.keyboard.press('z'); equal(await x(), false, 'the right page first'); await p.keyboard.press('ArrowLeft'); equal([await x(), (await press(p)).at], [true, at], 'then the left, on the same opening'); await p.keyboard.press('ArrowRight'); equal([await x(), (await press(p)).at], [false, at], 'and back'); await p.keyboard.press('ArrowRight'); equal(await x(), true, 'the next opening begins at its left'); ok((await press(p)).at > at, 'turned');
    const seen = () => p.evaluate(() => { const f = document.querySelector('.press-frame:not(.coming)'); return [...f.contentDocument.querySelectorAll('#open .side')].some((s) => { const r = s.getBoundingClientRect(); return Math.min(r.right, f.clientWidth) - Math.max(r.left, 0) > f.clientWidth / 2; }); }); for (const key of ['Home', 'End', 'Home']) { await p.keyboard.press(key); ok(await seen(), key + ' shows a page'); }
  }),
  () => check('why the pages could not be drawn is told in the server’s own words', async () => {
    const { a, p } = await open(); await ready(p, 'pdf'); fs.rmSync(path.join(a.dir, 'manuscripts', MS), { recursive: true }); await p.click('.press-kinds [data-id=epub]'); await p.waitForFunction(() => /could not be drawn/.test(document.querySelector('.press-say').textContent)); ok(/not found/i.test(await p.textContent('.press-say')), await p.textContent('.press-say'));
  }),
  () => check('Markdown leaves quote links out by default and keeps them when Quote links is set to Kept', async () => {
    const MARKED = { title: 'Quoted Draft', chapters: [{ n: 1, title: 'One', text: 'He said “memory” [@plato, 275a]<!-- ax-quote id="q-1" work="w-plato" text="t-plato-1" block="t-plato-1:1" -->.\n' }] };
    const { p } = await open(MARKED); await ready(p, 'pdf'); await p.click('.press-kinds [data-id=markdown]'); await ready(p, 'markdown');
    const [d1] = await Promise.all([p.waitForEvent('download', { timeout: 30000 }), p.click('.press-do .primary')]);
    const cleanMd = fs.readFileSync(await d1.path(), 'utf8');
    ok(!cleanMd.includes('ax-quote'), 'default Markdown export strips ax-quote');
    await p.click('.press-ask:has-text("Quote links") button'); await p.click('.press-ask [role=menuitemradio]:has-text("Kept")'); await ready(p, 'markdown');
    const [d2] = await Promise.all([p.waitForEvent('download', { timeout: 30000 }), p.click('.press-do .primary')]);
    const keptMd = fs.readFileSync(await d2.path(), 'utf8');
    ok(keptMd.includes('<!-- ax-quote id="q-1"'), 'Quote links: Kept preserves ax-quote');
  }),
  () => check('Markdown by chapter shows each file on pages of its own', async () => {
    const { p } = await open({ title: 'Two Files', chapters: [{ n: 1, title: 'One', text: 'The first words.\n' }, { n: 2, title: 'Two', text: 'The second words.\n' }] }); await ready(p, 'pdf'); await p.click('.press-kinds [data-id=markdown]'); await ready(p, 'markdown'); equal((await press(p)).count, 1, 'one file'); await p.click('.press-ask:has-text("Files") button'); await p.click('.press-ask [role=menuitemradio]:has-text("By chapter")'); await ready(p, 'markdown');
    equal((await press(p)).count, 3, 'three files'); const frame = () => p.frames().find((f) => /format=markdown/.test(f.url()) && /layout=chapters/.test(f.url())), names = await frame().evaluate(async () => { const s = await window.stage.ready; return s.starts.map((x) => x.title); }); ok(names[0] === 'README.md' && names.length === 3 && names.slice(1).every((x) => /\.md$/.test(x)), 'named: ' + names);
  }),
  () => check('a name that could not be kept is said, once, and nothing is saved without it', async () => {
    const { p } = await open(); await ready(p, 'pdf'); let asked = 0, made = 0; await p.route('**/api/manuscripts/**', (r) => r.request().method() === 'PATCH' ? (asked++, r.fulfill({ status: 500, contentType: 'application/json', body: '{"error":"The disk is full."}' })) : r.continue()); p.on('request', (r) => { if (r.url().includes('/api/export/manuscript/')) made++; });
    await p.fill('.press-by', 'Ada Marsh'); await p.click('.press-do .primary'); await p.waitForFunction(() => /name could not be kept\. The disk is full/.test(document.querySelector('.press-say').textContent)); await p.waitForTimeout(200); equal([asked, made], [1, 0], 'asked once, nothing saved');
  }),
];
await Promise.all([0, 1, 2].map(async () => { while (checks.length) await checks.shift()(); }));
if (errors.length) console.log('FAIL the page raised errors: ' + [...new Set(errors)].slice(0, 3).join(' | '));
await browser.close(); for (const s of servers) await s.stop(false); fs.rmSync(root, { recursive: true, force: true }); process.exit(finish() || errors.length ? 1 : 0);
