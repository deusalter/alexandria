// Citing while writing, in the running app: a few letters and Enter, the note beside the line, the works at the end, the
// style of the whole piece, and a source mended where it is listed. Every check has its own archive.
import fs from 'node:fs';
import { signsApart } from './helpers/lines.mjs';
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
const within = async (what, name) => { for (let i = 0; i < 200; i++) { if (await what()) return; await new Promise((r) => setTimeout(r, 50)); } throw new Error('never: ' + (typeof name === 'function' ? await name() : name)); };
const beside = (p) => p.evaluate(() => [...document.querySelectorAll('.writing-page .margin.right .fnote')].sort((a, b) => a.getBoundingClientRect().top - b.getBoundingClientRect().top).map((x) => x.textContent.trim()));
const works = (p) => p.evaluate(() => [...document.querySelectorAll('.works .work')].map((x) => x.textContent.trim()));

// A press as a slow hand makes it, on something that has come to rest (hover waits for that).
const slowly = async (p, sel) => { await p.hover(sel); await p.mouse.down(); await p.waitForTimeout(150); await p.mouse.up(); };

const checks = [
  () => check('with no sources and no books, @ is a sign like any other', async () => {
    const { p, file } = await open('Write to me.', []); await put(p, 'to me'); await p.keyboard.type(' @home, now'); await within(() => file() === 'Write to me @home, now.', 'typed: ' + file()); equal(await p.locator('.cite-offer:not([hidden])').count(), 0, 'nothing is offered');
  }),
  () => check('three letters and Enter put a citation in the line, and it is kept', async () => {
    const { p, file } = await open('Ishmael went to sea.', [PLATO, MELVILLE]); await put(p, 'to sea'); await p.keyboard.type(' @mel, 42', { delay: 10 }); await p.waitForSelector('.cite-offer:not([hidden])'); await within(() => p.evaluate(() => { const b = document.querySelector('.cite-offer').getBoundingClientRect(), t = document.querySelector('.cm-content').getBoundingClientRect(); return b.left < t.left && b.right > t.right; }), 'no letter stands out beside the offer'); await p.keyboard.press('Enter');
    await within(() => file() === 'Ishmael went to sea [@melville-moby-dick, 42].', 'the words in the file'); await p.keyboard.press('End'); await within(async () => /Melville, Moby-Dick.*42/.test((await beside(p)).join()), 'the note beside it'); equal(await p.evaluate(() => document.querySelector('.cite-offer')?.hidden), true, 'the offer has gone');
  }),
  () => check('a bracket you have begun by hand is closed, and no second one is put into it', async () => {
    const { p, file } = await open('Ishmael went to sea.', [PLATO, MELVILLE]); await put(p, 'to sea');
    for (const [keys, is] of [[' [@mel', ' [@melville-moby-dick]'], [' [@mel, 42', ' [@melville-moby-dick, 42]'], [' [-@mel', ' [-@melville-moby-dick]']]) {
      await put(p, 'to sea'); await p.keyboard.type(keys, { delay: 10 }); await p.waitForSelector('.cite-offer:not([hidden])'); await p.keyboard.press('Enter'); await p.waitForSelector('.cite-offer', { state: 'hidden' }); await p.keyboard.type(' now'); const want = 'Ishmael went to sea' + is + ' now.'; await within(() => file() === want, `${keys}: ${file()}`);
      await p.evaluate((want) => { const v = AX.state.page.view, i = v.state.doc.toString().indexOf(want); v.dispatch({ changes: { from: i + 19, to: i + want.length - 1 } }); }, want); await within(() => file() === 'Ishmael went to sea.', async () => `taken out again: ${file()} on the page: ${await p.evaluate(() => AX.state.page.view.state.doc.toString())} said: ${await p.evaluate(() => document.querySelector('.read-status')?.textContent)}`);
    }
  }),
  () => check('an @ that is not a citation is left alone, and Esc closes the offer without losing a letter', async () => {
    const { p, file } = await open('Write to me.', [PLATO, MELVILLE]); await put(p, 'to me'); await p.keyboard.type('@home and @pla', { delay: 10 }); await p.waitForSelector('.cite-offer:not([hidden])'); await p.keyboard.press('Escape'); await p.waitForSelector('.cite-offer', { state: 'hidden' });
    await p.keyboard.press('Enter'); await within(() => /^Write to me@home and @pla\n+\.$/.test(file()), 'exactly what was typed');
  }),
  () => check('in a citation whose note is in the margin, Read and Change hang under the note, and only what is below it moves', async () => {
    const { p, file } = await open('First [@plato-phaedrus, 275a] and then [@melville-moby-dick, 42] and [@yates-1966, 129] and [@plato-phaedrus, 276].', [PLATO, { ...MELVILLE, 'x-alexandria': { workId: 'w-one' } }, YATES]); await within(async () => (await beside(p)).length === 4, 'four notes');
    const still = () => p.waitForFunction(() => !document.getAnimations().some((a) => a.transitionProperty === 'translate' || a.transitionProperty === 'opacity')), tops = async () => { await still(); return p.evaluate(() => [...document.querySelectorAll('.writing-page .margin.right .fnote')].map((x) => x.getBoundingClientRect()).sort((a, b) => a.top - b.top).map((r) => [Math.round(r.top), Math.round(r.bottom)])); }, was = await tops(), under = '.fnote.stood > .cite-acts', caret = () => p.evaluate(() => AX.state.page.view.state.selection.main.head);
    await p.locator('.ed-cite').nth(1).click(); await p.waitForSelector(under + ' button'); equal(await p.locator('.cite-offer:not([hidden])').count(), 0, 'no box over the words'); ok(/Melville/.test(await p.textContent('.fnote.stood .nt')), 'under its own note'); equal(await p.locator(under + ' button').allTextContents(), ['Read', 'Change'], 'both');
    await within(async () => (await tops())[2][0] > was[2][0], 'the next one makes room'); const now = await tops(), acts = await p.locator(under).boundingBox(); ok(now.slice(0, 2).every((r, i) => Math.abs(r[0] - was[i][0]) <= 1), 'the one above and the note itself stay: ' + JSON.stringify([was, now])); ok(acts.y + acts.height <= now[2][0], 'nothing lies on the words: ' + [acts.y + acts.height, now[2][0]]); ok(now[3][0] >= now[2][1], 'nor the notes on each other');
    const at = await caret(); await p.keyboard.press('Tab'); await p.waitForFunction(() => document.activeElement.textContent === 'Read'); await p.keyboard.press('Escape'); ok(await p.evaluate(() => AX.state.page.view.hasFocus), 'back in the words'); equal(await caret(), at, 'where you were');
    await p.keyboard.type('0'); await within(async () => /420/.test(await p.textContent('.fnote.stood .nt').catch(() => '')), 'the page you change, in the note'); equal(await p.locator(under + ' button').count(), 2, 'and the two words with it'); await within(() => file().includes('[@melville-moby-dick, 420]'), 'kept');
    await p.keyboard.press('Escape'); await p.waitForSelector(under, { state: 'detached' }); await within(async () => JSON.stringify(await tops()) === JSON.stringify(was), 'all as it was');
    await p.setViewportSize({ width: 760, height: 800 }); await p.waitForSelector('.writing-page.narrow'); await p.locator('.ed-cite').nth(1).click(); await p.waitForSelector('.cite-offer:not([hidden]) .cite-acts button'); equal(await p.locator(under).count(), 0, 'without a margin the box stays');
  }),
  () => check('with only the page in sight, Read and Change stand below the citation', async () => {
    const { p } = await open('As he says [@melville-moby-dick, 42] and goes on.', [{ ...MELVILLE, 'x-alexandria': { workId: 'w-one' } }]); await p.waitForSelector('.fnote.cited'); await p.click('.ed-cite'); await p.waitForSelector('.fnote .cite-acts button');
    await p.keyboard.press('Control+k'); await p.keyboard.type('Only the page'); await p.keyboard.press('Enter'); await p.waitForSelector('.desk-host.only'); await p.waitForSelector('.cite-offer:not([hidden]) .cite-acts button');
    await p.waitForFunction(() => /Melville/.test(document.querySelector('.cite-offer .cite-print')?.textContent)); await p.keyboard.press('Tab'); await p.waitForFunction(() => document.activeElement.textContent === 'Read');
    const below = '.cite-offer:not([hidden]) .cite-acts button', beside = async () => { await p.waitForSelector('.fnote.stood > .cite-acts button'); await p.waitForSelector('.cite-offer', { state: 'hidden' }); }, reached = async () => { await p.keyboard.press('Tab'); await p.waitForFunction(() => document.activeElement.textContent === 'Read'); await p.keyboard.press('Escape'); await p.waitForFunction(() => AX.state.page.view.hasFocus); };
    await p.keyboard.press('Escape'); for (let i = 0; i < 2; i++) { await p.keyboard.press('Alt+p'); await p.waitForSelector('.desk-host:not(.only)'); await beside(); await reached(); await p.keyboard.press('Alt+p'); await p.waitForSelector('.desk-host.only'); await p.waitForSelector(below); await reached(); }
  }),
  () => check('in a window too low for the note and what hangs under it, they stand below the citation', async () => {
    const { p } = await open('As he says [@melville-moby-dick, 42] and goes on.', [{ ...MELVILLE, title: 'Moby-Dick; or, The Whale, with everything that was ever said about whales by those who had seen one and by those who had not', 'x-alexandria': { workId: 'w-one' } }]); await p.waitForSelector('.fnote.cited'); await p.click('.ed-cite'); await p.waitForSelector('.fnote.stood > .cite-acts button');
    const height = await p.evaluate(() => { const bottom = (s) => document.querySelector(s).getBoundingClientRect().bottom, page = innerHeight - bottom('.writing-page'), view = AX.state.page.view, low = Math.ceil(view.coordsAtPos(view.state.selection.main.head).bottom + 56), note = bottom('.fnote.stood'); if (note + 48 <= low) throw new Error('the note is too short: ' + [note, low]); return low + page; }); await p.setViewportSize({ width: 1280, height: Math.ceil(height) }); await p.waitForSelector('.cite-offer:not([hidden]) .cite-acts button');
    await p.setViewportSize({ width: 1280, height: 800 }); await p.waitForSelector('.fnote.stood > .cite-acts button'); await p.waitForSelector('.cite-offer', { state: 'hidden' });
  }),
  () => check('what stands below a citation is reached by Tab, and a slow press on it works', async () => {
    const { p } = await open('As he says [@melville-moby-dick, 42].', [{ ...MELVILLE, 'x-alexandria': { workId: 'w-one' } }]); await p.waitForSelector('.fnote.cited'); await p.click('.ed-cite'); await p.waitForSelector('.fnote .cite-acts button'); const names = await p.locator('.cite-acts button').allTextContents(), focused = () => p.evaluate(() => document.activeElement.textContent); equal(names, ['Read', 'Change'], 'both');
    for (const name of names) { await p.keyboard.press('Tab'); await p.waitForTimeout(100); equal(await focused(), name, 'reached'); } await p.keyboard.press('Tab'); ok(await p.evaluate(() => AX.state.page.view.hasFocus), 'and back');
    await slowly(p, '.cite-acts >> text=Change'); await p.waitForSelector('.src.open'); await p.keyboard.press('Alt+s'); await put(p, 'As he'); await p.click('.ed-cite'); await p.waitForSelector('.fnote .cite-acts'); await p.keyboard.press('Tab'); await p.waitForFunction(() => document.activeElement.textContent === 'Read'); await p.focus('.read-foot button'); await p.waitForSelector('.fnote .cite-acts', { state: 'detached' });
  }),
  () => check('what is missing is listed also when Sources is opened before the citations have been read', async () => {
    const { p } = await open('It was said.', [PLATO]);
    let release;
    const hold = new Promise(resolve => { release = resolve; });
    await p.route('**/api/manuscripts/*/citations*', async r => { await hold; await r.continue(); });
    try {
      await put(p, 'was said'); await p.keyboard.type(' [@nobody-1900]'); await p.keyboard.press('Alt+s');
      await p.waitForSelector('.src.one'); equal(await p.locator('.src.lost').count(), 0, 'not known yet');
    } finally { release(); }
    await p.waitForSelector('.src.lost'); ok(await p.evaluate(() => document.activeElement.matches('.pp-find')), 'you are still in Find');
  }),
  () => check('a source that was missing leaves the list once it is there, while you go on writing in it', async () => {
    const { p } = await open('It was said [@nobody-1900].', [PLATO]); await p.keyboard.press('Alt+s'); await p.click('.src.lost'); await p.waitForFunction(() => document.activeElement.dataset.field); await p.focus('[data-field=title]'); await p.keyboard.type('Found'); await p.keyboard.press('Tab'); await p.waitForSelector('.src.lost', { state: 'detached' }); ok(await p.evaluate(() => !!document.activeElement.closest('.src-panel')), 'still there');
  }),
  () => check('two numbers in a row have a comma between them, whichever kind they are', async () => {
    const { p } = await open('One [@plato-phaedrus] [@melville-moby-dick]. Two[^1][^2]. Three [@plato-phaedrus][^3]. Four[^4] [@melville-moby-dick]. Five [@plato-phaedrus].\n\n[^1]: a\n[^2]: b\n[^3]: c\n[^4]: d', [PLATO, MELVILLE]); const marks = () => p.evaluate(() => [...document.querySelectorAll('.writing-page .cm-content :is(.cite-no, .ed-ref)')].map((x) => ['::before', '::after'].map((s) => getComputedStyle(x, s).content.replace(/"|none|normal/g, '')).join(x.textContent)).join(' '));
    await within(async () => await marks() === '1 ,2 3 ,4 5, 6 7 ,8 9', 'commas').catch(async (e) => { throw new Error(e.message + ': ' + await marks()); });
  }),
  () => check('the number of a source can be read on its page, where the colour of the theme is a light one too', async () => {
    const { p } = await open(); await p.goto(p.url().replace('theme=mordant', 'theme=selvedge&light=day')); await p.waitForSelector('.writing-page .cite-no');
    const far = await p.evaluate(() => { const pen = new OffscreenCanvas(1, 1).getContext('2d'), bright = (c) => { pen.clearRect(0, 0, 1, 1); pen.fillStyle = c; pen.fillRect(0, 0, 1, 1); const d = pen.getImageData(0, 0, 1, 1).data; return d[3] < 250 ? null : [.2126, .7152, .0722].reduce((s, w, i) => s + w * (d[i] <= 10 ? d[i] / 3294.6 : ((d[i] / 255 + .055) / 1.055) ** 2.4), 0); };
      const no = document.querySelector('.writing-page .cite-no'), ink = bright(getComputedStyle(no).color); let on = no, ground = null; while (on && ground === null) { ground = bright(getComputedStyle(on).backgroundColor); on = on.parentElement; } return (Math.max(ink, ground) + .05) / (Math.min(ink, ground) + .05); });
    ok(far >= 4.5, 'the number stands out ' + far.toFixed(2) + ' to 1');
  }),
  () => check('the number of a source stays on the line of its word and its stop, at any width', async () => {
    const { p } = await open('Thoreau keeps accounts the way other people keep a diary [@yates-1966, 31]. The nails are there, and the lime.\n\nHe said “so it goes” [@plato-phaedrus], and more of it later [@melville-moby-dick, 42]; and then an end[^1]. He told it [@yates-1966] twice.\n\nThe words went over the hill and then, as @plato-phaedrus says in his book, came home. Three [@plato-phaedrus][^1]. Then two *at once* [@plato-phaedrus, 275a] [@melville-moby-dick, 42]. A thought<!-- to myself --> [@yates-1966]. And more, which @long-1900 had said before.\n\n[^1]: a', [PLATO, MELVILLE, YATES, { id: 'long-1900', type: 'book', title: 'A Life', author: [{ family: 'Featherstonehaugh Cholmondeley', given: 'A.' }], issued: y(1900) }]); await within(() => p.evaluate(() => document.querySelectorAll('.writing-page .cm-content :is(.cite-no, .ed-ref, .ed-mark)').length === 13), 'thirteen signs');
    const whole = async (style) => { const [n, bad] = await signsApart(p); ok(n > 100, n + ' signs seen'); ok(!bad.length, style + ': ' + bad.length + ' of ' + n + ', such as ' + bad.slice(0, 4).join(', ')); }; await whole('as notes');
    await p.keyboard.press('Alt+s'); await p.waitForSelector('.src.one'); await p.click('.src-style button'); await p.click('[role=menuitemradio]:has-text("MLA")'); await within(() => p.evaluate(() => [...document.querySelectorAll('.ed-cite')].some((x) => /\(Plato/.test(x.textContent))), 'in the line'); await p.keyboard.press('Escape'); await whole('in the line');
  }),
  () => check('notes to one line stand beside it in the order of their numbers, whichever kind they are', async () => {
    const { p } = await open('One[^1] two [@plato-phaedrus] three[^2] four [@yates-1966].\n\nFive [@melville-moby-dick] six[^3] seven [@plato-phaedrus] eight[^4].\n\n[^1]: a\n[^2]: b\n[^3]: c\n[^4]: d'); await within(async () => (await beside(p)).length === 8, 'eight notes');
    for (const theme of ['mordant', 'glossa', 'tacet', 'selvedge']) { await p.evaluate((x) => AX.userSetTheme(x), theme); await p.waitForFunction((x) => document.documentElement.dataset.theme === x, theme); await p.evaluate(() => document.fonts.ready); await within(async () => (await beside(p)).map((x) => x[0]).join('') === '12345678', theme).catch(async (e) => { throw new Error(e.message + ': ' + (await beside(p)).map((x) => x[0]).join('')); }); }
  }),
  () => check('notes and footnotes are numbered in one run, and the works are listed after the words', async () => {
    const { p } = await open(); await within(async () => (await beside(p)).length === 3, 'three notes'); const n = await beside(p); equal(n.map((x) => x[0]), ['1', '2', '3'], 'numbers'); ok(/Plato/.test(n[0]) && /As I do/.test(n[1]) && /Yates/.test(n[2]), 'in the order they are read: ' + n.join(' | '));
    await within(async () => (await works(p)).length === 2, 'two works');
  }),
  () => check('a source named in your sentence has its note beside it too, and is printed inside your footnotes', async () => {
    const { p, file } = await open('One [@yates-1966, 129]. @plato-phaedrus [275a] doubts it, and @melville-moby-dick does not[^1].\n\n[^1]: Compare @yates-1966 [130], and [@plato-phaedrus, 276].'), was = file();
    await within(async () => (await beside(p)).length === 4, 'four notes').catch(async (e) => { throw new Error(e.message + ': ' + JSON.stringify(await beside(p))); }); const n = await beside(p);
    equal(n.map((x) => x[0]), ['1', '2', '3', '4'], 'none is left out'); ok(/^2 Plato.*275a/.test(n[1]) && /^3 Herman Melville/.test(n[2]), n.join(' | ')); ok(/^4 Compare .*Yates.*130, and Plato.*276\.$/.test(n[3]) && !n[3].includes('@'), n[3]);
    equal(file(), was, 'the words in the file');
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
    await within(async () => (await source('yates-1966')).publisher === 'Routledge', 'the publisher kept'); await within(async () => (await works(p)).join().includes('London: Routledge, 1966'), 'printed so'); await within(() => p.evaluate(() => !document.querySelector('.src-gaps')), 'nothing missing');
    await p.keyboard.press('Escape'); await p.keyboard.press('Escape'); await p.waitForSelector('.src-panel', { state: 'hidden' });
  }),
  () => check('a citation of something that is not among the sources says so, and removing a source can be undone', async () => {
    const { p, source } = await open('It was said [@nobody-1900].', [PLATO]); await p.keyboard.press('Alt+s'); await p.waitForSelector('.src.lost'); ok((await p.textContent('.src.lost')).includes('@nobody-1900'), 'named'); await p.click('.src.one'); await p.click('.src-acts button:has-text("Remove")');
    await within(async () => !(await source('plato-phaedrus')), 'removed'); await p.click('.read-foot button:has-text("Undo")'); await within(async () => (await source('plato-phaedrus'))?.publisher === 'Clarendon Press', 'as it was');
  }),
  () => check('a book of your Library is found beside your draft too, and is a source when you choose it', async () => {
    const { a, p } = await open('Words.', [PLATO]), walden = 'w-walden-and-on-the-duty-of-civil-disobedience';
    fs.cpSync(new URL('../dev-archive/books/' + walden, import.meta.url), `${a.dir}/books/${walden}`, { recursive: true });
    await p.reload(); await p.waitForFunction(() => window.AX?.state.page?.view);
    await p.keyboard.press('Alt+s'); await p.fill('.src-panel .pp-find', 'wald'); await p.waitForSelector('.src-panel .src.shelf'); equal(await p.locator('.src-panel .src').first().locator('.src-what').textContent(), 'Walden', 'the book stands before a new one');
    await p.focus('.src-panel .pp-find'); await p.keyboard.press('Enter'); await p.waitForSelector('.src-panel .src.open'); const { sources } = await a.api('GET', '/api/scholar/sources'), mine = sources.filter((s) => s.title === 'Walden');
    equal([mine.length, mine[0]?.author?.[0]?.family], [1, 'Thoreau'], 'with who wrote it');
  }),
  () => check('you write on while a book is cited for the first time, and every letter stands where you typed it', async () => {
    const { a, p, file } = await open('The joke is old', [PLATO]), walden = 'w-walden-and-on-the-duty-of-civil-disobedience';
    fs.cpSync(new URL('../dev-archive/books/' + walden, import.meta.url), `${a.dir}/books/${walden}`, { recursive: true });
    await p.reload(); await p.waitForFunction(() => window.AX?.state.page?.view); let go; const held = new Promise((r) => { go = r; }); await p.route('**/api/works/*/source', async (route) => { await held; await route.continue(); });
    await put(p, 'is old'); await p.keyboard.type(' @wald', { delay: 10 }); await p.waitForSelector('.cite-offer:not([hidden])'); await Promise.all([p.waitForRequest('**/api/works/*/source'), p.keyboard.press('Enter')]);
    await p.keyboard.type(', and'); go(); await p.waitForFunction(() => /\[@thoreau/.test(AX.state.page.view.state.doc.toString())); await p.keyboard.type(' new.');
    await within(() => /^The joke is old \[@thoreau[\w-]*\], and new\.$/.test(file()), () => file());
  }),
  () => check('a book put into a bracket that has its page already leaves you behind the bracket', async () => {
    const { a, p, file } = await open('A store [@, 45]', [PLATO]), walden = 'w-walden-and-on-the-duty-of-civil-disobedience';
    fs.cpSync(new URL('../dev-archive/books/' + walden, import.meta.url), `${a.dir}/books/${walden}`, { recursive: true });
    await p.reload(); await p.waitForFunction(() => window.AX?.state.page?.view); await put(p, '[@'); await p.keyboard.type('wald', { delay: 10 }); await p.waitForSelector('.cite-offer:not([hidden])'); await p.keyboard.press('Enter');
    await p.waitForFunction(() => /\[@thoreau/.test(AX.state.page.view.state.doc.toString())); await p.keyboard.type(' and so on');
    await within(() => /^A store \[@thoreau[\w-]*, 45\] and so on$/.test(file()), () => file());
    // And at once, before the book is a source.
    const b = await open('A store [@, 45]', [PLATO]); fs.cpSync(new URL('../dev-archive/books/' + walden, import.meta.url), `${b.a.dir}/books/${walden}`, { recursive: true });
    await b.p.reload(); await b.p.waitForFunction(() => window.AX?.state.page?.view); let go; const held = new Promise((r) => { go = r; }); await b.p.route('**/api/works/*/source', async (route) => { await held; await route.continue(); });
    await put(b.p, '[@'); await b.p.keyboard.type('wald', { delay: 10 }); await b.p.waitForSelector('.cite-offer:not([hidden])'); await Promise.all([b.p.waitForRequest('**/api/works/*/source'), b.p.keyboard.press('Enter')]);
    await b.p.keyboard.type(' and 5'); go(); await b.p.waitForFunction(() => /\[@thoreau/.test(AX.state.page.view.state.doc.toString())); await b.p.keyboard.type(' more');
    await within(() => /^A store \[@thoreau[\w-]*, 45\] and 5 more$/.test(b.file()), () => b.file());
  }),
  () => check('references pasted from another program are added, and nothing asks the network', async () => {
    const { p } = await open('Words.', []); const out = []; p.on('request', (r) => { if (!r.url().startsWith('http://127.0.0.1')) out.push(r.url()); }); await p.keyboard.press('Alt+s'); await p.waitForSelector('.src-panel .pp-none'); await p.evaluate(() => navigator.clipboard.writeText('@book{ong1982, author={Ong, Walter J.}, title={Orality and Literacy}, year={1982}, publisher={Methuen}, address={London}}')); await p.focus('.src-panel .pp-find'); await p.keyboard.press('Control+v');
    await p.waitForSelector('.src.open:has-text("Orality and Literacy")'); equal(out.filter((u) => !/^(data|blob):/.test(u)), [], 'the network');
  }),
  () => check('a list pasted again gives a source what it lacks, says so, and one Undo takes it out for good, but not what you changed since', async () => {
    const { a, p, source } = await open('Words.', []), one = (id, title, more = '') => `@book{${id}, author={Yates, Frances A.}, title={${title}}, year={1966}${more}}`, more = ', publisher={Routledge}, address={London}';
    await a.api('POST', '/api/scholar/import', { content: one('yates', 'The Art of Memory') + one('bruno', 'Giordano Bruno') }); await p.keyboard.press('Alt+s'); await p.waitForSelector('.src.one');
    const paste = async (text, says) => { await p.evaluate((x) => navigator.clipboard.writeText(x), text); await p.focus('.src-panel .pp-find'); await p.keyboard.press('Control+v'); await p.waitForSelector('text=' + says); };
    await paste(one('yates', 'The Art of Memory', more), '1 completed'); let s = await source('yates'); equal([s.publisher, s['publisher-place']], ['Routledge', 'London'], 'what it lacked');
    await p.click('button:text-is("Undo")'); await p.waitForSelector('text=1 source is as before.'); s = await source('yates'); equal([s.publisher, s['publisher-place'], s.title], [undefined, undefined, 'The Art of Memory'], 'all of it, and only that'); await paste(one('yates', 'The Art of Memory', more), '1 was here already');
    await paste(one('bruno', 'Giordano Bruno', more), '1 completed'); await a.api('PATCH', '/api/scholar/sources/bruno', { publisher: 'Pimlico' }); await p.click('button:text-is("Undo")'); await within(async () => !(await source('bruno'))['publisher-place'], 'taken out again'); equal((await source('bruno')).publisher, 'Pimlico', 'yours stays');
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
  () => check('a year before Christ stays on one line, in the note beside the page and among the works', async () => {
    const { p } = await open('As he says [@plato-phaedrus, 275a].', [{ ...PLATO, issued: y(-370) }]); await within(async () => /370 BC/.test((await beside(p)).join()) && /370 BC/.test((await works(p)).join()), 'the year');
    // A copy of it, set at every width: how often the year stands on two lines, and on how many lines the whole.
    const parted = (sel) => p.evaluate((sel) => { const el = document.querySelector(sel), box = document.createElement('div'), r = document.createRange(), high = new Set(); box.innerHTML = el.innerHTML; box.style.cssText = 'position: absolute; font: 16px serif; text-wrap: wrap'; el.closest('.writing-page').append(box);
      const walk = document.createTreeWalker(box, NodeFilter.SHOW_TEXT); let n, twice = 0; while ((n = walk.nextNode()) && !n.data.includes('370 BC')); const i = n.data.indexOf('370 BC'); r.setStart(n, i); r.setEnd(n, i + 6);
      for (let w = 90; w <= 420; w += 3) { box.style.width = w + 'px'; high.add(box.offsetHeight); if (new Set([...r.getClientRects()].map((x) => Math.round(x.top))).size > 1) twice++; } box.remove(); return { twice, ways: high.size }; }, sel);
    for (const sel of ['.fnote.cited .nt', '.works .work']) { const got = await parted(sel); ok(got.ways > 2, `${sel} was set at several widths: ${got.ways}`); equal(got.twice, 0, `${sel}: the year on two lines`); }
    ok(!(await p.evaluate(() => AX.state.page.view.state.doc.toString())).includes('span'), 'nothing of it comes into your words');
  }),
];
await Promise.all([0, 1, 2].map(async () => { while (checks.length) await checks.shift()(); }));
await t.finish();
