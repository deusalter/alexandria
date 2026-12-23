// Citing while writing, in the running app: a few letters and Enter, the note beside the line, the works at the end, the
// style of the whole piece, and a source mended where it is listed. Every check has its own archive.
import fs from 'node:fs';
import { openStudio, equal, ok } from './helpers/studio.mjs';

const t = await openStudio(), { check } = t.runner;
const y = (n) => ({ 'date-parts': [[n]] });
const PLATO = { id: 'plato-phaedrus', type: 'book', title: 'Phaedrus', author: [{ literal: 'Plato' }], publisher: 'Clarendon Press', 'publisher-place': 'Oxford', issued: y(1892) };
const MELVILLE = { id: 'melville-moby-dick', type: 'book', title: 'Moby-Dick', author: [{ family: 'Melville', given: 'Herman' }], publisher: 'Harper & Brothers', 'publisher-place': 'New York', issued: y(1851) };
const YATES = { id: 'yates-1966', type: 'book', title: 'The Art of Memory', author: [{ family: 'Yates', given: 'Frances A.' }], issued: y(1966) };
const TEXT = 'Writing brings forgetting [@plato-phaedrus, 275a]. So they say[^1].\n\nThe palace came later [@yates-1966, 129].\n\n[^1]: As I do.';
const essay = (text) => ({ title: 'On Shelves', kind: 'essay', chapters: [{ n: 1, title: 'On Shelves', text }] });
async function open(text = TEXT, sources = [PLATO, MELVILLE, YATES]) {
  const a = await t.archive(essay(text)), at = a.dir + '/scholar/sources'; fs.mkdirSync(at, { recursive: true }); for (const s of sources) fs.writeFileSync(`${at}/${s.id}.json`, JSON.stringify(s));
  const p = t.watch(await (await t.context()).newPage()); await p.goto(`${a.base}/ui/index.html?theme=mordant&nohint#studio/${t.MS}/01`, { timeout: 45000 }); await p.waitForFunction(() => window.AX?.state.page?.view); await p.evaluate(() => document.fonts.ready);
  return { a, p, file: () => a.files()['01'], source: async (id) => (await a.api('GET', '/api/scholar/sources')).sources.find((s) => s.id === id) };
}
const put = (p, text) => p.evaluate((text) => { const v = AX.state.page.view, at = v.state.doc.toString().indexOf(text) + text.length; v.dispatch({ selection: { anchor: at }, scrollIntoView: true }); v.focus(); }, text);
const within = async (what, name) => { for (let i = 0; i < 200; i++) { if (await what()) return; await new Promise((r) => setTimeout(r, 50)); } throw new Error('never: ' + name); };
const beside = (p) => p.evaluate(() => [...document.querySelectorAll('.writing-page .margin.right .fnote')].sort((a, b) => a.getBoundingClientRect().top - b.getBoundingClientRect().top).map((x) => x.textContent.trim()));
const works = (p) => p.evaluate(() => [...document.querySelectorAll('.works .work')].map((x) => x.textContent.trim()));

// A press as a slow hand makes it, on something that has come to rest (hover waits for that).
const slowly = async (p, sel) => { await p.hover(sel); await p.mouse.down(); await p.waitForTimeout(150); await p.mouse.up(); };

const checks = [
  () => check('with no sources and no books, @ is a sign like any other', async () => {
    const { p, file } = await open('Write to me.', []); await put(p, 'to me'); await p.keyboard.type(' @home, now'); await within(() => file() === 'Write to me @home, now.', 'typed: ' + file()); equal(await p.locator('.cite-offer:not([hidden])').count(), 0, 'nothing is offered');
  }),
  () => check('three letters and Enter put a citation in the line, and it is kept', async () => {
    const { p, file } = await open('Ishmael went to sea.', [PLATO, MELVILLE]); await put(p, 'to sea'); await p.keyboard.type(' @mel, 42', { delay: 10 }); await p.waitForSelector('.cite-offer:not([hidden])'); await p.keyboard.press('Enter');
    await within(() => file() === 'Ishmael went to sea [@melville-moby-dick, 42].', 'the words in the file'); await p.keyboard.press('End'); await within(async () => /Melville, Moby-Dick.*42/.test((await beside(p)).join()), 'the note beside it'); equal(await p.evaluate(() => document.querySelector('.cite-offer')?.hidden), true, 'the offer has gone');
  }),
  () => check('an @ that is not a citation is left alone, and Esc closes the offer without losing a letter', async () => {
    const { p, file } = await open('Write to me.', [PLATO, MELVILLE]); await put(p, 'to me'); await p.keyboard.type('@home and @pla', { delay: 10 }); await p.waitForSelector('.cite-offer:not([hidden])'); await p.keyboard.press('Escape'); await p.waitForSelector('.cite-offer', { state: 'hidden' });
    await p.keyboard.press('Enter'); await within(() => /^Write to me@home and @pla\n+\.$/.test(file()), 'exactly what was typed');
  }),
  () => check('what stands below a citation is reached by Tab, and a slow press on it works', async () => {
    const { p } = await open('As he says [@melville-moby-dick, 42].', [{ ...MELVILLE, 'x-alexandria': { workId: 'w-one' } }]); await p.click('.ed-cite'); await p.waitForSelector('.cite-offer:not([hidden]) .cite-acts button'); const names = await p.locator('.cite-acts button').allTextContents(), focused = () => p.evaluate(() => document.activeElement.textContent); equal(names, ['Read', 'Change'], 'both');
    for (const name of names) { await p.keyboard.press('Tab'); await p.waitForTimeout(100); equal(await focused(), name, 'reached'); } await p.keyboard.press('Tab'); ok(await p.evaluate(() => AX.state.page.view.hasFocus), 'and back');
    await slowly(p, '.cite-acts >> text=Change'); await p.waitForSelector('.src.open'); await p.keyboard.press('Alt+s'); await put(p, 'As he'); await p.click('.ed-cite'); await p.waitForSelector('.cite-offer:not([hidden])'); await p.keyboard.press('Tab'); await p.waitForFunction(() => document.activeElement.textContent === 'Read'); await p.focus('.read-foot button'); await p.waitForSelector('.cite-offer', { state: 'hidden' });
  }),
  () => check('what is missing is listed also when Sources is opened before the citations have been read', async () => {
    const { p } = await open('It was said.', [PLATO]); await p.route('**/api/manuscripts/*/citations', async (r) => { await new Promise((x) => setTimeout(x, 900)); await r.continue(); }); await put(p, 'was said'); await p.keyboard.type(' [@nobody-1900]'); await p.keyboard.press('Alt+s'); await p.waitForSelector('.src.one'); equal(await p.locator('.src.lost').count(), 0, 'not known yet'); await p.waitForSelector('.src.lost'); ok(await p.evaluate(() => document.activeElement.matches('.pp-find')), 'you are still in Find');
  }),
  () => check('a source that was missing leaves the list once it is there, while you go on writing in it', async () => {
    const { p } = await open('It was said [@nobody-1900].', [PLATO]); await p.keyboard.press('Alt+s'); await p.click('.src.lost'); await p.waitForFunction(() => document.activeElement.dataset.field); await p.focus('[data-field=title]'); await p.keyboard.type('Found'); await p.keyboard.press('Tab'); await p.waitForSelector('.src.lost', { state: 'detached' }); ok(await p.evaluate(() => !!document.activeElement.closest('.src-panel')), 'still there');
  }),
  () => check('two numbers in a row have a comma between them, whichever kind they are', async () => {
    const { p } = await open('One [@plato-phaedrus] [@melville-moby-dick]. Two[^1][^2]. Three [@plato-phaedrus][^3]. Four[^4] [@melville-moby-dick]. Five [@plato-phaedrus].\n\n[^1]: a\n[^2]: b\n[^3]: c\n[^4]: d', [PLATO, MELVILLE]); const marks = () => p.evaluate(() => [...document.querySelectorAll('.writing-page .cm-content :is(.cite-no, .ed-ref)')].map((x) => ['::before', '::after'].map((s) => getComputedStyle(x, s).content.replace(/"|none|normal/g, '')).join(x.textContent)).join(' '));
    await within(async () => await marks() === '1 ,2 3 ,4 5, 6 7 ,8 9', 'commas').catch(async (e) => { throw new Error(e.message + ': ' + await marks()); });
  }),
  () => check('the number of a citation is never torn from its word and the point behind it, at any width', async () => {
    const { p } = await open('Thoreau keeps accounts the way other people keep a diary [@plato-phaedrus, 31]. The nails are there, and the lime [@yates-1966], and the two casements with glass. So it was said long ago and is still said now[^1] [@melville-moby-dick]. And then @yates-1966 went, and so did @plato-phaedrus [p. 14], who had come [@yates-1966][^2]. One more [@yates-1966].[^3] Two of them [@yates-1966] [@plato-phaedrus], and a word to yourself <!-- on the way -->[^4], and the end.\n\n[^1]: As I do.\n[^2]: b\n[^3]: c\n[^4]: d'); const text = () => p.evaluate(() => AX.state.page.view.state.doc.toString()), was = await text(); await p.waitForFunction(() => document.querySelectorAll('.cm-content :is(.cite-no, .ed-ref)').length >= 13);
    const got = await p.evaluate(() => { const c = document.querySelector('.cm-content'), line = c.querySelector('.cite-no').closest('.cm-line'), out = new Set(), g = document.createRange(), mid = (r) => (r.top + r.bottom) / 2; let moved = 0, was = '';
      for (let w = 200; w <= 700; w += 3) { c.style.width = w + 'px'; const walk = document.createTreeWalker(line, NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT), marks = []; let n; while ((n = walk.nextNode())) { if (n.nodeType === 1) { if (n.matches('.ed-mark')) marks.push(['sign', '◆', mid(n.getBoundingClientRect())]); continue; } if (n.parentElement.closest('.cite-no, .ed-ref')) { marks.push(['no', n.data, mid(n.parentElement.getBoundingClientRect())]); continue; } for (let i = 0; i < n.length; i++) { g.setStart(n, i); g.setEnd(n, i + 1); marks.push([/\s/.test(n.data[i]) ? 'gap' : 'sign', n.data[i], mid(g.getBoundingClientRect())]); } }
        marks.forEach((m, i) => { const b = marks[i - 1]; if (b && (m[0] === 'no' || /[.,]/.test(m[1])) && b[0] !== 'gap' && Math.abs(m[2] - b[2]) > 14) out.add(b[1] + '|' + m[1] + ' at ' + w); }); const now = marks.filter((m) => m[0] === 'no').map((m) => Math.round(m[2])).join(); if (now !== was) moved++; was = now; }
      return { out: [...out], moved, seen: line.textContent }; });
    equal(got.out, [], 'torn'); ok(got.moved > 5, 'the lines did break anew: ' + got.moved); equal(await text(), was, 'the words');
  }),
  () => check('notes and footnotes are numbered in one run, and the works are listed after the words', async () => {
    const { p } = await open(); await within(async () => (await beside(p)).length === 3, 'three notes'); const n = await beside(p); equal(n.map((x) => x[0]), ['1', '2', '3'], 'numbers'); ok(/Plato/.test(n[0]) && /As I do/.test(n[1]) && /Yates/.test(n[2]), 'in the order they are read: ' + n.join(' | '));
    await within(async () => (await works(p)).length === 2, 'two works');
  }),
  () => check('a citation inside a sentence of your footnote gives up its full stop, and one that ends it keeps it', async () => {
    const { p } = await open('It is so[^1].\n\n[^1]: See [@yates-1966, 129], which began it, and [@plato-phaedrus, 275a]. Then [@melville-moby-dick, 42]'); await within(async () => { const [n = '@'] = await beside(p); return !n.includes('@'); }, 'the footnote as it prints'); const [n] = await beside(p);
    ok(n.includes('129, which began it') && /275a\. Then/.test(n) && n.endsWith('42.'), n);
    await p.keyboard.press('Alt+s'); await p.waitForSelector('.src.one'); await p.click('.src-style button'); await p.click('[role=menuitemradio]:has-text("MLA")'); await within(async () => /\(Plato/.test((await beside(p))[0]), 'and in another style');
  }),
  () => check('another style changes every citation at once and is kept; the words in the file are not touched', async () => {
    const { a, p, file } = await open(); await within(async () => (await beside(p)).length === 3, 'notes'); await p.keyboard.press('Alt+s'); await p.waitForSelector('.src.one'); await within(() => p.evaluate(() => /Chicago/.test(document.querySelector('.src-style button').textContent)), 'the style it has'); await p.click('.src-style button'); await p.click('[role=menuitemradio]:has-text("MLA")');
    await within(() => p.evaluate(() => [...document.querySelectorAll('.ed-cite')].some((x) => /\(Plato/.test(x.textContent))), 'in the line'); await within(async () => (await beside(p)).length === 1, 'only the footnote beside it'); await within(() => a.meta().style === 'mla', 'kept'); equal(file(), TEXT, 'the file');
  }),
  () => check('a source that lacks something says what, and is mended where it is listed', async () => {
    const { p, source } = await open(); await p.keyboard.press('Alt+s'); await p.waitForSelector('.src-gaps'); equal(await p.textContent('.src-gaps'), 'no place, publisher', 'what is missing'); await p.click('.src.one:has-text("Art of Memory")');
    await p.keyboard.type('London'); await p.keyboard.press('Tab'); await within(async () => (await source('yates-1966'))['publisher-place'] === 'London', 'the place kept'); await within(() => p.evaluate(() => document.activeElement.dataset.field === 'publisher'), 'on to the next'); await p.keyboard.type('Routledge'); await p.keyboard.press('Enter');
    await within(async () => (await source('yates-1966')).publisher === 'Routledge', 'the publisher kept'); await within(async () => (await works(p)).join().includes('London: Routledge, 1966'), 'printed so'); equal(await p.evaluate(() => document.querySelector('.src-gaps')), null, 'nothing missing');
    await p.keyboard.press('Escape'); await p.keyboard.press('Escape'); await p.waitForSelector('.src-panel', { state: 'hidden' });
  }),
  () => check('a citation of something that is not among the sources says so, and removing a source can be undone', async () => {
    const { p, source } = await open('It was said [@nobody-1900].', [PLATO]); await p.keyboard.press('Alt+s'); await p.waitForSelector('.src.lost'); ok((await p.textContent('.src.lost')).includes('@nobody-1900'), 'named'); await p.click('.src.one'); await p.click('.src-acts button:has-text("Remove")');
    await within(async () => !(await source('plato-phaedrus')), 'removed'); await p.click('.read-foot button:has-text("Undo")'); await within(async () => (await source('plato-phaedrus'))?.publisher === 'Clarendon Press', 'as it was');
  }),
  () => check('references pasted from another program are added, and nothing asks the network', async () => {
    const { p } = await open('Words.', []); const out = []; p.on('request', (r) => { if (!r.url().startsWith('http://127.0.0.1')) out.push(r.url()); }); await p.keyboard.press('Alt+s'); await p.waitForSelector('.src-panel .pp-none'); await p.evaluate(() => navigator.clipboard.writeText('@book{ong1982, author={Ong, Walter J.}, title={Orality and Literacy}, year={1982}, publisher={Methuen}, address={London}}')); await p.focus('.src-panel .pp-find'); await p.keyboard.press('Control+v');
    await p.waitForSelector('.src.open:has-text("Orality and Literacy")'); equal(out.filter((u) => !/^(data|blob):/.test(u)), [], 'the network');
  }),
  () => check('typing @ in a chapter or part title offers nothing and inserts no citation', async () => {
    const a = await t.archive({ title: 'On Shelves', kind: 'novel', parts: [{ n: 1, title: 'First Part' }], chapters: [{ n: 1, part: 1, title: 'Opening Chapter', text: 'Body line.' }] });
    const at = a.dir + '/scholar/sources'; fs.mkdirSync(at, { recursive: true }); for (const s of [PLATO, MELVILLE]) fs.writeFileSync(`${at}/${s.id}.json`, JSON.stringify(s));
    const p = t.watch(await (await t.context()).newPage()); await p.goto(`${a.base}/ui/index.html?theme=mordant&nohint#studio/${t.MS}/01`, { timeout: 45000 }); await p.waitForFunction(() => window.AX?.state.page?.view); await p.evaluate(() => document.fonts.ready);

    // Chapter title: @mel offers nothing, Enter and Tab insert no citation
    await put(p, 'Opening Chapter');
    await p.keyboard.type(' @mel', { delay: 10 });
    await p.waitForTimeout(200);
    equal(await p.evaluate(() => document.querySelector('.cite-offer')?.hidden), true, 'no offer in chapter title');
    await p.keyboard.press('Tab');
    await p.waitForTimeout(100);
    await p.keyboard.press('Enter');
    await within(() => a.meta().chapters[0].title.includes('@mel'), 'chapter title keeps raw @mel');
    ok(!a.meta().chapters[0].title.includes('[@melville'), 'no citation inserted in chapter title');
    ok(!a.files()['01'].includes('[@melville'), 'no citation leaked to body from chapter title');

    // Part title: @mel offers nothing and Sources Cite button does not insert into part title
    await put(p, 'First Part');
    await p.keyboard.type(' @mel', { delay: 10 });
    await p.waitForTimeout(200);
    equal(await p.evaluate(() => document.querySelector('.cite-offer')?.hidden), true, 'no offer in part title');
    await p.keyboard.press('Enter');
    await within(() => a.meta().parts[0].title.includes('@mel'), 'part title keeps raw @mel');
    ok(!a.meta().parts[0].title.includes('[@melville'), 'no citation inserted in part title');
    await put(p, 'First Part @mel');
    await p.keyboard.press('Alt+s'); await p.waitForSelector('.src.one:has-text("Moby-Dick")');
    await p.click('.src.one:has-text("Moby-Dick")'); await p.click('.src-acts button:has-text("Cite")');
    await p.waitForSelector('.src-panel', { state: 'hidden' });
    await p.waitForTimeout(150);
    ok(!a.meta().parts[0].title.includes('[@melville'), 'Sources Cite does not insert in part title');
    ok(!a.files()['01'].includes('[@melville'), 'Sources Cite from part title does not insert in body');

    // Caret at very start of chapter body still offers and inserts citation normally
    await p.evaluate(() => { const v = AX.state.page.view, at = v.state.doc.toString().indexOf('Body line.'); v.dispatch({ selection: { anchor: at }, scrollIntoView: true }); v.focus(); });
    await p.keyboard.type('@mel', { delay: 10 });
    await p.waitForSelector('.cite-offer:not([hidden])');
    await p.keyboard.press('Enter');
    await within(() => a.files()['01'].startsWith('[@melville-moby-dick]'), 'citation works at start of chapter body');
  }),
];
await Promise.all([0, 1, 2].map(async () => { while (checks.length) await checks.shift()(); }));
await t.finish();
