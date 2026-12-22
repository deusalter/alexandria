// The Studio in the running app, as a writer uses it: a manuscript begun and written, its chapters moved, words found and
// changed, notes beside them, versions, and a server that will not take the words. Every check has its own archive.
import fs from 'node:fs';
import { openStudio, equal, ok } from './helpers/studio.mjs';

const t = await openStudio(), { check } = t.runner;
async function open(a, hash = '', c = null, how = {}) {
  const p = t.watch(await (c || await t.context(how)).newPage()); await p.goto(`${a.base}/ui/index.html?theme=mordant&nohint#studio${hash}`, { timeout: 45000 }); await p.waitForFunction(() => document.querySelector('.writing-page .cm-content, .begin-title, .desk-gone')); await p.evaluate(() => document.fonts.ready); return p;
}
const here = (p) => p.waitForFunction(() => AX.state.page?.view);
// What is on the page, chapter by chapter; and where the caret is.
const words = (p) => p.evaluate(() => AX.state.page.view.state.doc.toString().split(/\uE000[^\uE001]*\uE001/).slice(1));
const caret = (p) => p.evaluate(() => { const v = AX.state.page.view, h = v.state.selection.main.head; return v.state.sliceDoc(Math.max(0, h - 8), h); });
const settle = (p) => p.evaluate(() => new Promise((r) => { let n = 6; const next = () => (n-- ? requestAnimationFrame(next) : r()); next(); }));
const within = async (what, name) => { for (let i = 0; i < 160; i++) { if (what()) return; await new Promise((r) => setTimeout(r, 50)); } throw new Error('never: ' + name); };
const put = (p, text) => p.evaluate((text) => { const v = AX.state.page.view, at = v.state.doc.toString().indexOf(text) + text.length; v.dispatch({ selection: { anchor: at }, scrollIntoView: true }); v.focus(); }, text);

// Four at a time: each opens the whole app.
const checks = [
  () => check('nothing written yet: a title begins a manuscript, and what you type is a file', async () => {
    const a = await t.archive(null), p = await open(a); equal(await p.getAttribute('.begin-bring', 'href'), '#bring-in', 'the way in for a draft'); await p.fill('.begin-title', 'The Salt Bench'); await p.keyboard.press('Enter'); await here(p); await p.waitForFunction(() => document.activeElement.closest('.cm-content'));
    await p.keyboard.type('Low Water'); await p.keyboard.press('Enter'); await p.keyboard.type('The "tide" went out.'); await p.keyboard.press('Enter'); await p.keyboard.type('Nobody saw it.');
    await p.waitForFunction(() => document.querySelector('.read-n')?.textContent === '7 words'); const dir = a.dir + '/manuscripts/' + fs.readdirSync(a.dir + '/manuscripts')[0], file = () => fs.readdirSync(dir).filter((f) => f.endsWith('.md')).map((f) => fs.readFileSync(dir + '/' + f, 'utf8'))[0];
    await within(() => file()?.trim() === 'The “tide” went out.\n\nNobody saw it.', 'the words in the file'); await within(() => JSON.parse(fs.readFileSync(dir + '/manuscript.json')).chapters[0]?.title === 'Low Water', 'its name');
    await p.reload(); await here(p); equal(await caret(p), 'saw it.'.padStart(8), 'the caret where it was'); equal(await p.evaluate(() => location.hash.endsWith('/01')), true, 'the address');
  }),
  () => check('another theme, a wider window, another place and back: the same line stays where it was', async () => {
    const long = { title: 'Long', chapters: Array.from({ length: 12 }, (_, i) => ({ n: i + 1, title: 'Chapter ' + (i + 1), text: Array.from({ length: 30 }, (_, k) => `Line ${i + 1}.${k} ` + 'said the ferryman to nobody at all, '.repeat(8)).join('\n\n') })) }, a = await t.archive(long), p = await open(a, `/${t.MS}/07`); await here(p);
    const sight = () => p.waitForFunction(() => { const v = AX.state.page.view, r = v.coordsAtPos(v.state.selection.main.head); return r && r.top > 60 && r.top < 760; });
    await p.evaluate(() => { const v = AX.state.page.view, face = () => document.fonts.dispatchEvent(new Event('loadingdone')); face(); v.dispatch({ selection: { anchor: v.state.doc.toString().indexOf('Line 3.20') }, scrollIntoView: true }); face(); }); await settle(p); await sight();   // a face that comes while you go somewhere does not lead you back
    await put(p, 'Line 7.12'); await settle(p); await sight();
    const at = () => p.evaluate(() => { const v = AX.state.page.view, d = v.state.doc; let l = d.lineAt(v.lineBlockAtHeight(v.scrollDOM.getBoundingClientRect().top + 90 - v.documentTop).from); while (!l.text.trim() && l.number < d.lines) l = d.line(l.number + 1); return l.text.slice(0, 9); }); const was = await at(); ok(/^Line 7/.test(was), 'opened at ' + was);
    const near = async (theme) => { const x = await at(), n = (l) => Number(/^Line 7\.(\d+)/.exec(l)?.[1] ?? NaN); ok(Math.abs(n(x) - n(was)) <= 1, `${theme}: ${x} instead of ${was}`); };   // another face breaks its lines elsewhere
    for (const theme of ['glossa', 'proof', 'mordant']) { await p.evaluate((x) => AX.userSetTheme(x), theme); await p.waitForTimeout(350); await near(theme); } equal(await caret(p), 'ine 7.12', 'the caret');
    await p.evaluate(() => { location.hash = '#library'; }); await p.waitForSelector('.page.library'); await p.keyboard.press('Alt+ArrowLeft'); await here(p); await p.waitForTimeout(200); equal(await caret(p), 'ine 7.12', 'after the Library'); ok(await p.evaluate(() => { const v = AX.state.page.view, r = v.coordsAtPos(v.state.selection.main.head); return r && r.top > 60 && r.top < 700; }), 'and in sight');
  }),
  () => check('a number key brings you here and the next one takes you on; once you write, numbers are words', async () => {
    const a = await t.archive(), p = await open(a, `/${t.MS}/01`); await here(p); await p.evaluate(() => { location.hash = '#library'; }); await p.waitForSelector('.page.library'); await p.evaluate(() => document.activeElement?.blur());
    const inText = () => p.waitForFunction(() => document.activeElement?.closest('.cm-content')); const was = (await words(await (async () => { await p.waitForTimeout(800); await p.keyboard.press('3'); await here(p); await inText(); return p; })())).join('|');
    await p.waitForTimeout(800); await p.keyboard.press('4'); await p.waitForFunction(() => AX.state.route.surface === 'human-memory' && !document.querySelector('.writing-page')); await p.evaluate(() => document.activeElement?.blur()); await p.waitForTimeout(800); await p.keyboard.press('3'); await here(p); await inText(); equal((await words(p)).join('|'), was, 'nothing written');
    await put(p, 'Nobody spoke.'); await p.keyboard.type(' 3 4'); await within(() => a.files()['01'].includes('Nobody spoke. 3 4'), 'numbers in the text');
  }),
  () => check('contents: chapters are added, named, moved, joined and taken away by keyboard', async () => {
    const a = await t.archive(), p = await open(a, `/${t.MS}/01`), order = () => a.meta().chapters.map((c) => c.title); await here(p); await p.keyboard.press('Alt+c'); await p.waitForSelector('.desk-panel .pp-row.here'); equal(await p.$$eval('.pp-out a', (l) => l.map((x) => x.getAttribute('href'))), ['#questions/' + t.MS, '#export/' + t.MS], 'the ways out');
    await p.keyboard.press('Insert'); await p.keyboard.type('Bridge'); await p.keyboard.press('Enter'); await p.keyboard.type('On the bridge.'); await within(() => order().join() === 'The Weighbridge,Bridge,Toll,Sea', 'added'); await within(() => a.files()['04'] === 'On the bridge.', 'its words');
    await p.keyboard.press('Alt+c'); await p.waitForSelector('.desk-panel .pp-row.here'); await p.keyboard.press('Alt+ArrowDown'); await within(() => order().join() === 'The Weighbridge,Toll,Bridge,Sea', 'moved');
    await p.click('.pp-acts button:has-text("Join")'); await within(() => order().join() === 'The Weighbridge,Toll,Sea', 'joined'); await p.keyboard.press('Escape'); ok((await words(p)).some((w) => /Third\.\n\nOn the bridge\.\s*$/.test(w)), 'its words with them');
    equal(await p.evaluate(() => document.querySelector('.desk-panel:not([hidden])')), null, 'closed');
    const chapter = () => p.evaluate(() => { const v = AX.state.page.view, d = v.state.doc.toString(); return (d.slice(0, v.state.selection.main.head).match(/\uE000\uE003/g) || []).length; }), row = (name) => p.locator('.desk-panel .pp-row.chapter', { hasText: name });
    await p.keyboard.press('Alt+c'); await row('Weighbridge').click(); await settle(p); await p.keyboard.press('Escape'); equal(await chapter(), 1, 'a click goes there, and Escape only closes'); await p.keyboard.press('Alt+c'); await p.waitForSelector('.desk-panel .pp-row.here'); await p.keyboard.press('ArrowDown'); await settle(p); await p.keyboard.press('Escape'); await settle(p); equal(await chapter(), 1, 'what you only looked at with the arrows is taken back');
  }),
  () => check('find and replace: every place shown, one left out, and one undo', async () => {
    const a = await t.archive(), p = await open(a, `/${t.MS}/01`); await here(p); await p.keyboard.press('Control+h'); await p.keyboard.type('line'); await p.waitForFunction(() => document.querySelectorAll('.pp-row.words').length === 1);
    await p.fill('[aria-label="Replace with"]', 'row'); await p.waitForFunction(() => document.querySelector('.pp-line b')?.textContent === 'Windows' || document.querySelector('.pp-line b')); await p.click('.pp-do'); ok((await words(p)).some((w) => w.includes('Windows row.')), 'changed'); await within(() => a.files()['03'] === 'Windows row.\r\n\r\nAnother.\r\n', 'in the file');
    await p.keyboard.press('Escape'); await p.evaluate(() => AX.state.page.view.focus()); await p.keyboard.press('Control+z'); ok((await words(p)).some((w) => w.includes('Windows line.')), 'undone');
  }),
  () => check('a note to self and a footnote stand beside the line, and are written in the text', async () => {
    const a = await t.archive(), p = await open(a, `/${t.MS}/01`); await here(p); await put(p, 'before light'); await p.click('.read-foot button:has-text("Note")'); await p.keyboard.type('what time was it?'); await p.keyboard.press('Enter'); await put(p, 'Nobody spoke'); await p.keyboard.press('Control+Alt+f'); await p.keyboard.type('They were tired.'); await p.keyboard.press('Enter');
    await within(() => a.files()['01'] === 'The lorries came down before light<!-- what time was it? -->.\n\nNobody spoke[^1].\n\n[^1]: They were tired.', 'the file'); equal(await p.evaluate(() => [...document.querySelectorAll('.writing-page .margin.right > *')].map((x) => x.textContent.trim())), ['what time was it?', '1 They were tired.'], 'beside it');
    ok(await p.evaluate(() => { const [x, y] = [...document.querySelectorAll('.writing-page .margin.right > *')].map((e) => e.getBoundingClientRect()); return y.top >= x.bottom && x.left > document.querySelector('.writing-page .cm-content').getBoundingClientRect().right - 8; }), 'and not over it');
  }),
  () => check('a version is kept, compared and brought back, and the present is not lost by it', async () => {
    const a = await t.archive(), p = await open(a, `/${t.MS}/01`); await here(p); await p.keyboard.press('Alt+v'); await p.fill('.pp-new input', 'First draft'); await p.keyboard.press('Enter'); await p.waitForSelector('.pp-row.then'); await p.keyboard.press('Escape'); await p.keyboard.press('Escape');
    await p.evaluate(() => { const v = AX.state.page.view, at = v.state.doc.toString().indexOf('Nobody'); v.dispatch({ changes: { from: at, to: at + 6, insert: 'No one at all' }, userEvent: 'input.type' }); }); await within(() => a.files()['01'].includes('No one at all'), 'saved');
    await p.keyboard.press('Alt+v'); await p.click('.pp-row.then'); await p.waitForSelector('.desk-then:not([hidden]) del'); equal(await p.evaluate(() => [document.querySelector('.desk-then del').textContent, document.querySelector('.desk-then ins').textContent]), ['Nobody', 'No one at all'], 'what changed');
    await p.click('.desk-panel button:has-text("Bring back")'); await within(() => a.files()['01'].includes('Nobody spoke.'), 'brought back'); ok((await a.api('GET', `/api/manuscripts/${t.MS}/versions`)).some((v) => v.name === 'Before bringing back'), 'the present is a version');
  }),
  () => check('the archive will not take the words: it says so, they stay through the Library, and go in when it can', async () => {
    const a = await t.archive(), p = await open(a, `/${t.MS}/01`); await here(p); await p.route('**/draft', (r) => r.request().method() === 'PUT' ? r.fulfill({ status: 500, contentType: 'application/json', body: '{"error":"Disk full"}' }) : r.continue()); await put(p, 'Nobody spoke.'); await p.keyboard.type(' Not a word.');
    await p.waitForFunction(() => /Not saved/.test(document.querySelector('.read-status').textContent)); await p.evaluate(() => { location.hash = '#library'; }); await p.waitForSelector('.page.library'); await p.evaluate(() => { location.hash = '#studio'; }); await here(p); ok((await words(p))[1].includes('Not a word.'), 'there again'); ok(!a.files()['01'].includes('Not a word'), 'not in the file'); await p.unroute('**/draft'); await put(p, 'Not a word.'); await p.keyboard.type(' None.'); await within(() => a.files()['01'].endsWith('Nobody spoke. Not a word. None.'), 'in the file');
  }),
  () => check('addresses that lead nowhere, a window too small for margins, and Ask beside the words', async () => {
    const a = await t.archive(); let p = await open(a, '/ms-none/01'); ok(await p.evaluate(() => !!document.querySelector('.begin-title, .desk-gone')), 'no such manuscript'); await p.evaluate((id) => { location.hash = `#studio/${id}/99`; }, t.MS); await here(p); ok((await words(p)).length === 4, 'no such chapter: the manuscript'); await p.close();
    p = await open(a, `/${t.MS}/01`, null, { viewport: { width: 700, height: 700 } }); await here(p); await put(p, 'before light'); await p.keyboard.press('Control+Alt+m'); await p.keyboard.type('tide?'); ok(await p.evaluate(() => { const r = document.querySelector('.desk-dock .note').getBoundingClientRect(); return r.bottom <= innerHeight && document.documentElement.scrollWidth <= innerWidth; }), 'the note is written at the foot'); await p.close();
    p = await open(a, `/${t.MS}/01`); await here(p); await put(p, 'before light'); await p.click('#ask'); await p.waitForSelector('.summon'); ok(/lorries came down/.test(await p.textContent('.summon')), 'about the sentence'); await p.waitForFunction(() => { const r = document.querySelector('.summon').getBoundingClientRect(); return r.width > 100 && r.top > 40 && r.top < 700; }); await p.keyboard.press('Escape'); await p.waitForFunction(() => !document.querySelector('.summon'));
  }),
];
await Promise.all([0, 1, 2, 3].map(async () => { while (checks.length) await checks.shift()(); }));
await t.finish();
