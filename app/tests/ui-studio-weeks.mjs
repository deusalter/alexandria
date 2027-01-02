// What somebody meets in the first weeks of writing in the Studio: small things in Contents, in Find, at the foot and
// beside the page. Every check has its own archive.
import fs from 'node:fs';
import path from 'node:path';
import { openStudio, equal, ok } from './helpers/studio.mjs';
import { patient } from './ui-harness.mjs';

const t = await openStudio(), { check } = t.runner, PANEL = '.desk-panel:not([hidden])', ROW = PANEL + ' .pp-row';
async function open(chapters, n = '01', { theme = 'mordant', ...how } = {}, fill = null) {
  const a = await t.archive({ title: 'Harbours', chapters: chapters.map(([title, text], i) => ({ n: i + 1, title, text })) }); await fill?.(a);
  const p = t.watch(await (await t.context(how)).newPage()); await p.goto(`${a.base}/ui/index.html?theme=${theme}&nohint#studio/${t.MS}/${n}`, { timeout: 45000 }); await p.waitForFunction(() => window.AX?.state.page?.view && document.querySelector('.read-n')?.textContent); await p.evaluate(() => document.fonts.ready); return { a, p };
}
const settle = (p) => p.evaluate(() => new Promise((r) => { let n = 6; const next = () => (n-- ? requestAnimationFrame(next) : r()); next(); }));
const within = async (what, name) => { let why = ''; for (const end = Date.now() + patient(8000); Date.now() < end;) { try { if (await what()) return; why = ''; } catch (e) { why = ' (' + e.message + ')'; } await new Promise((r) => setTimeout(r, 50)); } throw new Error('never: ' + name + why); };
const until = async (look, fits, name) => { let x; try { await within(async () => fits(x = await look()), name); } catch (e) { throw new Error(`${e.message}, but ${JSON.stringify(x)}`); } };
const foot = (p, want) => until(() => p.textContent('.read-n'), (x) => want.test(x), `the foot says ${want}`), closed = (p) => until(() => p.evaluate((s) => [document.querySelector(s)?.ariaLabel || '', AX.state.page.view.hasFocus, document.activeElement?.className], PANEL), ([a, b]) => !a && b, 'closed, and the keys are in the text');
const put = (p, text, whole = true) => p.evaluate(([text, whole]) => { const v = AX.state.page.view, at = v.state.doc.toString().indexOf(text) + (whole ? text.length : 0); v.dispatch({ selection: { anchor: at }, scrollIntoView: true }); v.focus(); }, [text, whole]);
const before = (p) => p.evaluate(() => { const v = AX.state.page.view, h = v.state.selection.main.head; return v.state.sliceDoc(Math.max(0, h - 6), h); }), doc = (p) => p.evaluate(() => AX.state.page.view.state.doc.toString());
const names = (p) => p.$$eval(ROW + ' .pp-t', (l) => l.map((x) => x.firstChild.textContent)), chosen = (p) => p.textContent(ROW + '[aria-selected=true] .pp-t'), keys = async (p, ...l) => { for (const k of l) await p.keyboard.press(k); await settle(p); };
const contents = async (p) => { await p.keyboard.press('Alt+c'); await p.waitForSelector(ROW); }, box = async (p, text) => { const row = p.locator(ROW, { hasText: text }).first(); await row.scrollIntoViewIfNeeded(); const b = await row.boundingBox(); return { ...b, mid: b.y + b.height / 2 }; };
const SCENES = 'The gull came first.\n\n***\n\nThe tide came second.\n\n***\n\nThe boat came third.\n';

const checks = [
  () => check('stars between two scenes do not change how high the rest is taken to be, and a chapter pressed in Contents stands where it should', async () => {
    const P = 'The mole was built twice, the second time by people who had watched the first one go, and out of worse stone. '.repeat(3), { p } = await open(['One', 'Two', 'Three', 'Four', 'Five', 'Six'].map((n) => ['The ' + n, Array.from({ length: 5 }, () => P).join('\n\n***\n\n')]), '01', { theme: 'legenda' });
    const high = () => p.evaluate(() => { const v = AX.state.page.view; return [Math.round(v.defaultLineHeight), Math.round(parseFloat(getComputedStyle(document.querySelector('.writing-page')).getPropertyValue('--line')))]; }), same = async (when) => { const [a, b] = await high(); equal(a, b, when); }, drawn = () => p.$$eval('.writing-page .ed-break', (l) => l.length);
    await same('as it opens'); await contents(p); for (const n of ['Five', 'Two', 'Six', 'Three']) {
      await p.locator(ROW + '.chapter', { hasText: 'The ' + n }).click(); await until(() => p.evaluate((n) => { const v = AX.state.page.view, at = v.state.doc.toString().indexOf('The ' + n), r = v.coordsAtPos(at), b = document.querySelector('.writing-page').getBoundingClientRect(); return r && Math.round((r.top - b.top) / b.height * 100); }, n), (x) => x > 2 && x < 30, 'The ' + n + ' at the head of the page');
      await settle(p); await same('at ' + n);
    }
    await p.evaluate(() => { const s = AX.state.page.view.scrollDOM; s.scrollTop += 260; }); await until(drawn, (n) => n > 0, 'stars are in sight'); await settle(p); await same('with stars in sight');
  }),
  () => check('Contents: a scene is called by what is read in it: a caption, the cells of a table, the words of a link, and signs that belong to a word', async () => {
    const { p } = await open([['One', '![A *lamp* room](pictures/lamp.png)\n\nIt burned.\n\n***\n\n[The almanac](https://example.org/tide) says **so**.\n\n***\n\n| Place | Depth |\n| --- | --- |\n| Bar | two |\n\n***\n\n> - Snake_case and C# \\*stay\\*[^1].\n\n***\n\n![](pictures/lamp.png)\n\n[^1]: Here.\n']]);
    await contents(p); equal(await names(p), ['One', 'A lamp room', 'The almanac says so.', 'Place Depth Bar two', 'Snake_case and C# *stay*.', 'Scene 5']);
  }),
  () => check('Contents: a double press goes there and closes, also when what stood above has folded in between', async () => {
    const many = Array.from({ length: 8 }, (_, i) => `Scene ${i + 1} is here.`).join('\n\n***\n\n'), { p } = await open([['One', many], ['Two', 'Two here.'], ['Three', 'Three here.'], ['Four', 'Four here.']]);
    await contents(p); const b = await box(p, 'Four'); await p.mouse.dblclick(b.x + 60, b.mid); await closed(p); await p.keyboard.type('Yes. '); ok((await doc(p)).includes('Yes. Four here.'), 'and you write there');
  }),
  () => check('Contents: undo leaves you on what you had moved, a scene or a heading, and doing it again too', async () => {
    const { p } = await open([['One', SCENES], ['Two', 'Begin.\n\n## Bow\n\nA.\n\n## Stern\n\nB.\n']]);
    await contents(p); await keys(p, 'ArrowDown', 'Alt+ArrowDown', 'Alt+ArrowDown'); equal((await names(p))[3], 'The gull came first.', 'moved twice');
    for (const [key, at] of [['Control+z', 2], ['Control+z', 1], ['Control+y', 2]]) { await keys(p, key); equal([await chosen(p), (await names(p)).indexOf('The gull came first.')], ['The gull came first.', at], key); }
    await p.locator(ROW + '.chapter', { hasText: 'Two' }).click(); await p.waitForSelector(ROW + '.head'); await keys(p, 'ArrowDown', 'Alt+ArrowDown'); equal([await chosen(p), (await names(p)).slice(-2)], ['Bow', ['Stern', 'Bow']], 'a heading'); await keys(p, 'Control+z'); equal([await chosen(p), (await names(p)).slice(-2)], ['Bow', ['Bow', 'Stern']], 'and back');
  }),
  () => check('Contents: a scene carried from chapter to chapter stays the one that is chosen, however often you take it back', async () => {
    const { a, p } = await open([['One', SCENES], ['Two', 'Two here.'], ['Three', 'Three here.']]), where = async () => { const l = await names(p), at = l.indexOf('The gull came first.'); return [await chosen(p), l.slice(0, at).findLast((x) => /^(One|Two|Three)$/.test(x))]; }; await contents(p); await keys(p, 'ArrowDown');
    for (const [key, at] of [['Alt+PageDown', 'Two'], ['Alt+PageDown', 'Three'], ['Control+z', 'Two'], ['Control+z', 'One'], ['Control+y', 'Two'], ['Control+y', 'Three'], ['Control+z', 'Two'], ['Alt+PageUp', 'One'], ['Control+z', 'Two'], ['Control+z', 'One']]) { await keys(p, key); equal(await where(), ['The gull came first.', at], key + ' to ' + at); }
    await within(() => a.files()['01'] === SCENES && a.files()['02'] === 'Two here.' && a.files()['03'] === 'Three here.', 'all as it was');
  }),
  () => check('Contents: Esc leads back to your word, also when another scene was moved past it', async () => {
    const { a, p } = await open([['One', SCENES]]); await put(p, 'The boat'); await contents(p); await keys(p, 'ArrowDown', 'ArrowDown', 'Alt+ArrowDown'); await within(() => a.files()['01'] === 'The gull came first.\n\n***\n\nThe boat came third.\n\n***\n\nThe tide came second.\n', 'moved past it'); await keys(p, 'Escape'); equal(await before(p), 'e boat', 'where you were');
  }),
  () => check('Contents: what is carried out at the side is let go, and nothing moves', async () => {
    const { p } = await open([['One', SCENES], ['Two', 'Two here.']]), was = await doc(p); await contents(p); const from = await box(p, 'The gull'), to = await box(p, 'The boat'), pane = await p.locator(PANEL).boundingBox();
    const carry = async (x) => { await p.mouse.move(from.x + 60, from.mid); await p.mouse.down(); await p.mouse.move(from.x + 60, from.mid + 9); await p.mouse.move(to.x + 60, to.y + to.height - 2); equal(await p.isVisible(PANEL + ' .pp-gap'), true, 'it would go here'); await p.mouse.move(x, to.y + to.height - 2); };
    await carry(pane.x + pane.width + 120); equal(await p.isVisible(PANEL + ' .pp-gap'), false, 'and nowhere out there'); await p.mouse.up(); await settle(p); equal(await doc(p), was, 'nothing has moved');
    await carry(pane.x + pane.width + 120); await p.mouse.move(to.x + 60, to.y + to.height - 2); await p.mouse.up(); await settle(p); equal((await names(p)).slice(1, 4), ['The tide came second.', 'The boat came third.', 'The gull came first.'], 'brought back in, it goes');
  }),
  () => check('Find says which one of how many, goes back with Shift, and a press on a line leaves the list open', async () => {
    const { p } = await open([['One', 'A gull. Two gulls. No gull at all.']]), which = () => p.$eval(PANEL + ' .pp-count', (el) => [...el.children].map((x) => x.firstChild?.data || '').join('')), at = () => p.evaluate(() => AX.state.page.view.state.selection.main.from), text = await doc(p), hit = (n) => { let k = -1; for (let i = 0; i < n; i++) k = text.indexOf('gull', k + 1); return k; }, there = (n) => p.waitForFunction((x) => AX.state.page.view.state.selection.main.from === x, hit(n));
    await put(p, 'A gull', false); await p.keyboard.press('Control+f'); await p.keyboard.type('gull'); await p.waitForFunction((s) => document.querySelectorAll(s).length === 3, ROW); equal(await which(), '1 of 3');
    await p.keyboard.press('F3'); await there(1); await p.keyboard.press('F3'); await there(2); equal(await which(), '2 of 3', 'on'); await p.keyboard.press('Shift+F3'); await there(1); await p.keyboard.press('Shift+F3'); await there(3); equal(await which(), '3 of 3', 'back, and round');
    await p.click(ROW + ' >> nth=1'); await there(2); equal([await p.isVisible(PANEL), await which(), await p.evaluate(() => document.activeElement.getAttribute('aria-label'))], [true, '2 of 3', 'Find'], 'the list stays'); await p.keyboard.press('Escape'); await p.waitForFunction((s) => !document.querySelector(s), PANEL); equal(await at(), hit(2), 'and so do you');
    await p.evaluate(() => AX.state.page.view.focus()); await p.keyboard.press('Shift+F3'); await there(1); await p.keyboard.press('F3'); await there(2); await p.keyboard.press('Control+Shift+g'); await there(1);
    await p.keyboard.press('Control+f'); await p.waitForSelector(ROW); await p.dblclick(ROW + ' >> nth=2'); await p.waitForFunction((s) => !document.querySelector(s), PANEL); await there(3); equal(await p.evaluate(() => AX.state.page.view.hasFocus), true, 'pressed twice, it goes there');
  }),
  () => check('what is not in the manuscript is looked for everywhere from there, with the same words, and Escape brings you back', async () => {
    const { p } = await open([['One', 'A gull.']]), far = p.locator(PANEL + ' .pp-far'); await put(p, 'A gull'); await p.keyboard.press('Control+f'); equal(await far.isVisible(), false, 'nothing asked yet'); await p.keyboard.type('gull'); await p.waitForSelector(ROW); equal(await far.isVisible(), false, 'it is in it');
    await p.keyboard.type(' lantern '); await far.waitFor(); equal(await p.textContent(PANEL + ' .pp-count [role=status]'), 'Not in it');
    for (let i = 0; i < 9 && !(await far.evaluate((e) => e === document.activeElement)); i++) await p.keyboard.press('Tab'); await p.keyboard.press('Enter'); await until(() => p.evaluate(() => [document.activeElement.getAttribute('aria-label') || document.activeElement.placeholder, document.activeElement.value]), ([a, b]) => a === 'Search' && b === 'gull lantern', 'Search, with the words');
    await p.keyboard.press('Escape'); await closed(p); equal(await before(p), 'A gull', 'where you were');
    const { p: q } = await open([['One', 'A gull. A tern. A gull.']]); await put(q, 'A tern'); await q.keyboard.press('Control+f'); await q.keyboard.type('gull'); await q.waitForSelector(ROW); await q.keyboard.press('ArrowDown'); await q.keyboard.press('ArrowDown'); await until(() => before(q), (x) => x.endsWith('gull'), 'looked at'); await q.fill(PANEL + ' [aria-label="Find"]', 'lantern'); await q.click(PANEL + ' .pp-far'); await q.waitForSelector('#finder .fi-list'); await q.keyboard.press('Escape'); await closed(q); equal(await before(q), 'A tern', 'also when you had gone through what was found');
  }),
  () => check('Find: Enter or an arrow straight after the last letter goes to the whole word, and not to what the letters before it had found', async () => {
    const { p } = await open([['One', 'A gulp. A gull. Then a gust, and a gull again.']]), at = () => p.evaluate(() => { const v = AX.state.page.view, s = v.state.selection.main; return [v.state.sliceDoc(s.from, s.to), v.state.sliceDoc(s.from - 2, s.from)]; }), field = PANEL + ' [aria-label="Find"]';
    // Both keys come before the page has a moment to itself, as in a long book it has none.
    const quick = (key) => p.evaluate(([s, key]) => { const el = document.querySelector(s); el.value = 'gull'; el.dispatchEvent(new Event('input', { bubbles: true })); el.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true })); }, [field, key]);
    await put(p, 'A', false); await p.keyboard.press('Control+f'); await p.keyboard.type('gu'); await p.waitForFunction((s) => document.querySelectorAll(s).length === 4, ROW); await quick('Enter'); await closed(p); equal(await at(), ['gull', 'A '], 'Enter');
    await put(p, 'A', false); await p.keyboard.press('Control+f'); await p.fill(field, 'gu'); await p.waitForFunction((s) => document.querySelectorAll(s).length === 4, ROW); await quick('ArrowDown'); await until(at, ([a]) => a === 'gull', 'Arrow Down'); equal(await p.locator(ROW).count(), 2, 'the list is that of the whole word');
  }),
  () => check('an older version shows a list as the page does: dots and numbers, one item under another further in, and what is new in it marked', async () => {
    const LIST = 'Before.\n\n- a gull\n- a tern\n  - its young\n\n1. First.\n2. Second.\n\nAfter.\n', { p } = await open([['One', LIST]]); await p.keyboard.press('Alt+v'); await p.click(PANEL + ' .pp-keep-trigger'); await p.fill(PANEL + ' .pp-find', 'first'); await p.keyboard.press('Enter'); await p.waitForSelector(PANEL + ' .vs-when'); await p.keyboard.press('Escape'); await closed(p);
    await put(p, '- a tern'); await p.keyboard.press('Enter'); await p.keyboard.press('Alt+v'); await p.waitForFunction(() => [...document.querySelectorAll('.then-in ins .ed-before')].some((x) => x.textContent === '•')); /* an item with nothing in it yet */ await p.keyboard.press('Escape'); await closed(p);
    await p.keyboard.type('a boat'); await p.keyboard.press('Alt+v'); await p.waitForFunction(() => /a boat/.test(document.querySelector('.then-in')?.textContent || ''));
    const rows = () => p.$$eval('.then-in .cm-line', (l) => l.filter((x) => x.checkVisibility()).map((x) => { const s = x.querySelector('.ed-before'), r = document.createRange(); r.selectNodeContents(x.lastChild); return [x.innerText.trim(), !!s?.closest('ins'), s ? Math.round(r.getClientRects()[0].left - x.getBoundingClientRect().left) : null]; })), all = await rows();
    equal(all.map((x) => x[0]), ['Before.', '•a gull', '•a tern', '•a boat', '•its young', '1.First.', '2.Second.', 'After.'], 'its signs'); equal(all.filter((x) => x[1]).map((x) => x[0]), ['•a boat'], 'what is new'); const [, a, , , deep] = all.map((x) => x[2]); ok(deep > a + 15, `further in: ${a}, ${deep}`);
    await p.click(PANEL + ' button[aria-pressed]:text-is("Changes")'); equal((await rows()).map((x) => x[0]), ['Before.', '•a gull', '•a tern', '•its young', '1.First.', '2.Second.', 'After.'], 'as it was');
  }),
  () => check('in a chapter beside the page the marks of a footnote and of a note to yourself say what stands there', async () => {
    const { p } = await open([['One', 'A gull[^1] cried.<!-- was it a tern? -->\n\n[^1]: Seen *from* the bar.\n'], ['Two', 'Two here.']], '02'); await put(p, 'Two here'); await p.keyboard.press('Alt+b'); await p.locator('.beside-kinds button', { hasText: 'Chapters' }).click(); await p.keyboard.press('Enter');
    const says = (mark) => p.evaluate((s) => { const e = document.querySelector(s); return e.title || e.getAttribute('aria-description') || e.getAttribute('aria-label'); }, '.second ' + mark);   // while the pointer rests on it the page draws its name, and the title is lent
    for (const [mark, want] of [['.ed-ref', 'Seen from the bar.'], ['.ed-mark', 'was it a tern?']]) { await p.hover('.second ' + mark); await until(() => says(mark), (x) => x === want, want); }
    await p.evaluate(() => { const v = AX.state.page.view, at = v.state.doc.toString().indexOf('the bar.'); v.dispatch({ changes: { from: at, to: at + 7, insert: 'the mole' } }); }); await p.hover('.beside-head'); await p.hover('.second .ed-ref'); await until(() => says('.ed-ref'), (x) => x === 'Seen from the mole.', 'as it is now');
  }),
  () => check('a chapter called "1. Arrival" keeps its whole name over an older version', async () => {
    const { p } = await open([['1. Arrival', 'A gull.']]); await p.keyboard.press('Alt+v'); await p.click(PANEL + ' .pp-keep-trigger'); await p.fill(PANEL + ' .pp-find', 'first'); await p.keyboard.press('Enter'); await p.waitForSelector(PANEL + ' .vs-when'); await p.keyboard.press('Escape'); await closed(p); await put(p, 'A gull.'); await p.keyboard.type(' More.'); await p.keyboard.press('Alt+v'); await p.waitForSelector('.then-in ins'); equal(await p.textContent('.then-in .ed-opening'), '1. Arrival');
  }),
  () => check('Contents: a chapter called 1986 is found by it, and one without a name by the words it is shown by', async () => {
    const { p } = await open([['One', 'A gull.'], ['1986', 'It rained.'], ['', 'Lanterns were lit.'], ['Four', 'Fog.']]); await contents(p); for (const [q, want] of [['1986', '1986'], ['lant', 'Lanterns were lit.'], ['4', 'Four']]) { await p.keyboard.type(q); await until(() => chosen(p), (x) => x.startsWith(want), want); await p.waitForTimeout(1100); }
  }),
  () => check('the line under the longest chapter ends where its number ends, and no line leaves the names', async () => {
    const { p } = await open([['The Weighbridge at the End of the Road', 'word '.repeat(1200)], ['Two', 'word '.repeat(90)], ['Three', '']]); await contents(p);
    for (const [width, theme] of [[1280, 'mordant'], [1920, 'glossa'], [1000, 'selvedge']]) {
      await p.setViewportSize({ width, height: 800 }); await p.evaluate((x) => AX.userSetTheme(x), theme); await p.evaluate(() => document.fonts.ready); await settle(p);
      await until(() => p.$$eval(ROW + '.chapter', (l) => l.map((e) => { const r = (s) => e.querySelector(s).getBoundingClientRect(), a = r('.pp-rule'), b = r('.pp-t'), m = e.querySelector('.pp-more')?.getBoundingClientRect(), c = m && m.width ? m : r('.pp-w'); return [a.left - b.left, a.right - c.right, a.top - b.bottom].map(Math.round); })), (x) => x.length === 3 && x.every(([a, b, c]) => Math.abs(a) <= 1 && Math.abs(b) <= 1 && c >= 0 && c < 10), theme + ' at ' + width);
    }
  }),
  () => check('among many chapters you go to one by its number or by letters of its name, in Contents and in Search', async () => {
    const names = ['Low Water', 'Rope', 'The Auction', 'Émigrés', 'Rain', '', 'The Letter', 'Fog', 'Slack', 'The Left Hand', 'Flood', 'Rain Again'], { p } = await open(names.map((n, i) => [n, 'Words of ' + (i + 1) + '.'])), on = (want) => until(() => p.evaluate((s) => document.querySelector(s)?.innerText.replace(/\s+/g, ' ').trim(), ROW + '[aria-selected=true]'), (x) => x?.startsWith(want), want), pause = () => p.waitForTimeout(1100);
    await contents(p); await p.keyboard.type('12'); await on('12 Rain Again'); await pause(); await p.keyboard.type('auc'); await on('3 The Auction'); await pause(); await p.keyboard.type('emi'); await on('4 Émigrés'); await pause(); await p.keyboard.type('the l'); await on('7 The Letter'); await p.keyboard.type('ef'); await on('10 The Left Hand'); await pause();
    await p.keyboard.type('r'); await on('12 Rain Again'); await p.keyboard.type('r'); await on('2 Rope'); await p.keyboard.type('r'); await on('5 Rain'); await pause(); await p.keyboard.type('99'); await on('9 Slack'); await pause(); await p.keyboard.type('zz'); await on('9 Slack');
    equal((await doc(p)).includes('auc'), false, 'nothing of it is written'); await p.keyboard.press('Escape'); await closed(p); equal(await p.evaluate(() => AX.state.page.view.state.selection.main.head < 40), true, 'Escape brings you back');
    const first = async (q) => { await p.keyboard.press('Control+k'); await p.keyboard.type(q); await p.waitForSelector('.fi-list[aria-busy=false]'); const x = await p.$$eval('#finder .fi-hit', (l) => l.map((r) => r.innerText.replace(/\s+/g, ' ').trim())); return x; };
    ok((await first('chapter 3')).some((x) => x === 'The Auction Chapter 3, Harbours'), 'in Search'); await p.keyboard.press('Enter'); await p.waitForFunction(() => location.hash.endsWith('/03'));
  }),
  () => check('a word that stands in a long book forty thousand times is replaced without a wait, and one undo takes it back', async () => {
    const { p } = await open(Array.from({ length: 40 }, (_, i) => ['Night ' + i, Array.from({ length: 100 }, () => 'the tide '.repeat(10).trim() + '.').join('\n\n')])), was = await doc(p);
    await put(p, 'the', false); await p.keyboard.press('Control+h'); await p.fill(PANEL + ' [aria-label="Find"]', 'the'); await until(() => p.textContent(PANEL + ' .pp-do'), (x) => /40,000$/.test(x), 'found'); await p.fill(PANEL + ' [aria-label="Replace with"]', 'that');
    // Beside the same replacement made without Find, so that a slow computer is not taken for a slow page.
    const [ms, bare] = await p.evaluate((s) => {
      const v = AX.state.page.view, text = v.state.doc.toString(), changes = [...text.matchAll(/the /g)].map((m) => ({ from: m.index, to: m.index + 3, insert: 'that' })), time = (f) => { const from = performance.now(); f(); return performance.now() - from; };
      const ms = time(() => document.querySelector(s).click()), now = v.state.doc.toString(); [...document.querySelectorAll('.read-status button')].find((b) => b.textContent === 'Undo').click(); const bare = time(() => v.dispatch({ changes, userEvent: 'input.replace' })); if (v.state.doc.toString() !== now) throw new Error('not the same replacement'); return [ms, bare];
    }, PANEL + ' .pp-do'); ok(ms < 6 * bare + 500, `${Math.round(ms)} ms, and ${Math.round(bare)} without Find`);
    equal(await doc(p), was.replaceAll('the ', 'that '), 'replaced'); await p.evaluate(() => AX.state.page.view.focus()); await p.keyboard.press('Control+z'); await within(async () => (await doc(p)) === was, 'undone');
  }),
  () => check('the numbers at the foot are whole in every window, and those of today stay longest', async () => {
    const { p } = await open([['The Weighbridge at the End of the Road', Array.from({ length: 1200 }, (_, i) => 'word' + i).join(' ')]]); await contents(p); await p.click('.pp-book-more'); const field = '.pp-goal[aria-label="Words you want in a day"]'; await p.fill(field, '1500'); await p.locator(field).blur(); await p.keyboard.press('Escape'); await p.waitForFunction(() => /today$/.test(document.querySelector('.read-n').textContent));
    let less = 0; for (const width of [1600, 1360, 1280, 1200, 1140, 1080, 1020, 960, 900]) {
      await p.setViewportSize({ width, height: 800 }); await p.waitForFunction((w) => document.querySelector('.writing-page').clientWidth <= w, width); await settle(p); let x = null; const look = () => p.evaluate(() => { const n = document.querySelector('.read-n'), m = document.querySelector('.desk-host .middle'), a = n.getBoundingClientRect(), b = n.parentNode.getBoundingClientRect(); return { says: n.textContent, seen: m.checkVisibility(), cut: Math.round(Math.max(a.right - b.right, b.left - a.left)) }; });
      await within(async () => { x = await look(); return !x.seen || x.cut <= 1; }, 'whole at ' + width); if (width === 1600) equal(x.says, '1,200 words  ·  0 of 1,500 today', 'all of it'); if (!x.seen) continue; ok(/0 of 1,500 today$/.test(x.says), `${width}: ${x.says}`); if (!/words/.test(x.says)) less++;
    }
    console.log('     in ' + less + ' of them the words of the chapter gave way'); await p.setViewportSize({ width: 1600, height: 800 }); await p.waitForFunction(() => /words.*today$/.test(document.querySelector('.read-n').textContent));
    // Writing updates today's count immediately without waiting for save or reload, and stays accurate after save.
    await put(p, 'word0', false);
    await p.keyboard.insertText('seven crisp new words written right now ');
    await p.waitForFunction(() => /7 of 1,500 today$/.test(document.querySelector('.read-n').textContent), null, { timeout: 600 });
    await p.waitForTimeout(1600);
    await p.waitForFunction(() => /7 of 1,500 today$/.test(document.querySelector('.read-n').textContent), null, { timeout: 4000 });
  }),
  () => check('Backspace takes the number of an item whole, and those below count back', async () => {
    const LIST = '1. One.\n2. Two.\n3. Three.\n\n1986. That was the year.', { a, p } = await open([['One', LIST]]), now = async (want, name) => equal((await doc(p)).split('\n').slice(1).join('\n').trim(), want, name);
    await put(p, '1. One.'); await keys(p, 'Enter'); await now(LIST.replace('2. Two.\n3. Three.', '2. \n3. Two.\n4. Three.'), 'Enter'); await keys(p, 'Backspace'); await now(LIST.replace('2. Two', '\n2. Two'), 'the number goes'); await keys(p, 'Backspace'); await now(LIST, 'and it is as it was');
    await put(p, '2. '); await keys(p, 'Backspace'); await now(LIST.replace('2. Two.\n3.', 'Two.\n2.'), 'an item with words'); await keys(p, 'Control+z'); await now(LIST, 'one undo'); await put(p, '1986. '); await keys(p, 'Backspace'); await now(LIST.replace('1986. T', '1986.T'), 'a year is words'); await within(() => a.files()['01'].includes('1986.That'), 'saved');
  }),
  () => check('chosen down into the next name, the last paragraph is what is chosen: counted without the footnotes out of sight, and moved', async () => {
    const { a, p } = await open([['One', 'A gull[^1].\n\nThree more words.\n\n[^1]: Seen from the bar at noon.\n'], ['Two', 'Two here.']]); await put(p, 'Three', false); await keys(p, 'Shift+ArrowDown'); equal(await p.evaluate(() => { const { from, to } = AX.state.page.view.state.selection.main; return AX.state.page.view.state.sliceDoc(from, to).includes('Seen from'); }), true, 'the footnote lies in between');
    await foot(p, /^[34] chosen/); /* the name is a word too, when the choice goes over it; the footnote would be six more */ await keys(p, 'Alt+ArrowUp'); await within(() => a.files()['01'] === 'Three more words.\n\nA gull[^1].\n\n[^1]: Seen from the bar at noon.\n', 'moved'); equal(a.files()['02'], 'Two here.', 'and nothing else');
    await p.evaluate(() => { const v = AX.state.page.view, d = v.state.doc.toString(); v.dispatch({ selection: { anchor: d.indexOf('A gull'), head: d.indexOf('noon.') + 5 } }); }); await foot(p, /^8 chosen/);   // a footnote is chosen with its number
  }),
  () => check('beside the page a picture and a canvas stand under their names, and another chapter has no edge of its own in any theme that draws one', async () => {
    const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64'), { p } = await open([['One', 'Nobody spoke.'], ['Two', 'Two here.']], '01', { theme: 'zwischenraum', viewport: { width: 1500, height: 800 } }, async (a) => { await a.api('POST', '/api/notes/file', { folder: 'Coast', title: 'Log', content: 'See [[kelp.png]] and [[Chart.canvas]].\n' }); const at = path.join(a.dir, 'memory', 'notes', 'Coast'); fs.writeFileSync(path.join(at, 'kelp.png'), PNG); fs.writeFileSync(path.join(at, 'Chart.canvas'), JSON.stringify({ nodes: [{ id: 'a', type: 'text', text: 'Bar', x: 0, y: 0, width: 200, height: 80 }], edges: [] })); });
    const take = async (word) => { await p.click('.beside-name'); await p.waitForSelector('.beside-book'); await p.keyboard.type(word); await p.waitForFunction((w) => document.querySelector('.beside-book .begin-name')?.textContent.toLowerCase() === w, word); await p.keyboard.press('Enter'); }, says = (n) => p.waitForFunction((n) => document.querySelector('.beside-name').textContent === n, n);
    await put(p, 'Nobody'); await p.keyboard.press('Alt+b'); await p.waitForSelector('.beside-book'); await p.keyboard.type('two'); await p.keyboard.press('Enter'); await p.waitForSelector('.second .cm-content'); equal(await p.evaluate(() => ['::before', '::after'].map((x) => getComputedStyle(document.querySelector('.writing-page.second'), x).display)), ['none', 'none'], 'one sheet');
    for (const [i, name] of [[0, 'kelp.png'], [1, 'Chart']]) { await take('log'); await p.waitForSelector('.note-beside a.wl'); await p.locator('.note-beside a.wl').nth(i).click(); await says(name); }
  }),
  () => check('Contents: twice in the empty space goes nowhere, and a press that ends beside the list is let go', async () => {
    const { p } = await open([['One', 'One here.'], ['Two', 'Two here.'], ['Three', 'Three here.']]); await contents(p); const two = await box(p, 'Two'), list = await p.locator(PANEL + ' .pp-list').boundingBox(), low = list.y + list.height - 12;
    await p.mouse.click(two.x + 60, two.mid); await until(() => chosen(p), (x) => x === 'Two', 'Two is chosen'); await settle(p); ok(low > (await box(p, 'Three')).y + 60, 'there is room below the rows'); await p.mouse.dblclick(two.x + 60, low); await settle(p); equal([await p.isVisible(PANEL), await chosen(p)], [true, 'Two'], 'it stays');
    const one = await box(p, 'One'); await p.mouse.move(one.x + 60, one.mid); await p.mouse.down(); await p.mouse.move(list.x + list.width + 90, one.mid + 1, { steps: 4 }); await p.mouse.up(); await p.mouse.move(one.x + 60, one.mid + 30, { steps: 4 }); await settle(p); equal(await p.locator(PANEL + ' .dragged').count(), 0, 'nothing is carried');
    await p.evaluate(() => { const v = AX.state.page.view, name = v.state.doc.toString().indexOf('Three'); v.dispatch({ changes: { from: name, to: name + 5, insert: 'Four' } }); }); await until(() => names(p), (l) => l.includes('Four'), 'and the list is drawn anew');
  }),
  () => check('Find: from a word you had chosen it goes to the next at once, however quickly you press, and counts again when there is one', async () => {
    const { p } = await open([['One', 'A gull. Two gulls. No gull at all.']]), which = () => p.$eval(PANEL + ' .pp-count', (el) => [...el.children].map((x) => x.firstChild?.data || '').join('')), text = await doc(p), from = text.indexOf('gull', text.indexOf('gull') + 1);
    for (const [anchor, head] of [[from, from + 4], [from + 4, from]]) { await p.evaluate(([anchor, head]) => { const v = AX.state.page.view; v.dispatch({ selection: { anchor, head } }); v.focus(); }, [anchor, head]); await p.keyboard.press('Control+f'); await p.waitForFunction((s) => document.querySelectorAll(s).length === 3, ROW); equal(await which(), '2 of 3', 'the one you had chosen'); await p.keyboard.press('F3'); equal(await which(), '3 of 3'); await p.keyboard.press('Escape'); await p.waitForFunction((s) => !document.querySelector(s), PANEL); }
    await put(p, 'A gull', false); await p.keyboard.press('Control+f'); await p.fill(PANEL + ' .pp-find', 'gull'); await until(which, (x) => x === '1 of 3', 'from the beginning'); await p.evaluate(() => { for (let i = 0; i < 2; i++) document.activeElement.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true, cancelable: true })); }); equal(await which(), '2 of 3', 'twice in one breath');
    await p.fill(PANEL + ' .pp-find', 'heron'); await until(which, (x) => x === 'Not in it', 'none'); await p.evaluate(() => { const v = AX.state.page.view; v.dispatch({ changes: { from: v.state.doc.length, insert: ' A heron.' } }); }); await until(which, (x) => x === '1 of 1', 'and now one');
  }),
  () => check('Find: another word than the one you had chosen begins at its own first place, also when you pressed Down while there was none', async () => {
    const { p } = await open([['One', 'A gull. A tern, a tern, a tern.']]), field = PANEL + ' .pp-find', which = () => p.$eval(PANEL + ' .pp-count', (el) => [...el.children].map((x) => x.firstChild?.data || '').join('')), text = await doc(p), from = text.indexOf('gull');
    await p.evaluate(([anchor, head]) => { const v = AX.state.page.view; v.dispatch({ selection: { anchor, head } }); v.focus(); }, [from, from + 4]); await p.keyboard.press('Control+f'); await until(which, (x) => x === '1 of 1', 'the one you had chosen');
    for (const none of [null, 'heron']) { if (none) { await p.fill(field, none); await p.waitForFunction((s) => !document.querySelector(s), ROW); await p.keyboard.press('ArrowDown'); } await p.fill(field, 'tern'); await until(which, (x) => x === '1 of 3', 'the other word'); await p.keyboard.press('ArrowDown'); await settle(p); equal(await which(), '1 of 3', 'its first place'); await p.keyboard.press('ArrowDown'); equal(await which(), '2 of 3', 'and on'); }
  }),
  () => check('Esc after Enter in Find lets go of the word, and you write on behind it; pressed again it leaves the text', async () => {
    const { p } = await open([['One', 'A gull and a tern.']]); await put(p, 'A', false); await p.keyboard.press('Control+f'); await p.fill(PANEL + ' .pp-find', 'gull'); await p.waitForSelector(ROW); await p.keyboard.press('Enter'); await p.waitForFunction((s) => !document.querySelector(s), PANEL);
    const chose = () => p.evaluate(() => { const { state } = AX.state.page.view, { main } = state.selection; return [state.sliceDoc(main.from, main.to), !!document.activeElement.closest('.cm-content')]; }); await until(chose, (x) => x[0] === 'gull' && x[1], 'the word is chosen');
    await p.keyboard.press('Escape'); equal(await chose(), ['', true], 'nothing is chosen, and the caret is in the text'); await p.keyboard.type('s'); ok((await doc(p)).includes('A gulls and'), 'the word is still there'); await p.keyboard.press('Escape'); equal((await chose())[1], false, 'it leaves the text');
    await put(p, 'tern', false); await p.keyboard.type('a'); await p.waitForSelector('.desk-host.away', { state: 'attached' }); await p.keyboard.press('Shift+ArrowRight'); equal(await chose(), ['t', true], 'chosen while the page is quiet'); await p.keyboard.press('Escape'); equal(await chose(), ['', true], 'let go, and the foot is back'); await p.waitForSelector('.desk-host:not(.away)');
  }),
  () => check('Contents: a table without edges is read by its cells, a footnote names nothing, and what is removed is called as you see it', async () => {
    const { p } = await open([['One', 'Place | Depth\n--- | ---\nBar | two\n\n***\n\n[^1]: Just a note.\n\n    Its second paragraph, ' + 'as long as this. '.repeat(40) + '\n\nThe tide[^1] came.\n'], ['The *long* night', 'Two here.']]); await contents(p); equal((await names(p)).slice(0, 3), ['One', 'Place Depth Bar two', 'The tide came.']);
    await p.locator(ROW + '.chapter', { hasText: 'night' }).click(); await settle(p); await p.locator(PANEL + ' .pp-list').focus(); await p.keyboard.press('Delete'); await until(() => p.locator('.desk-host .read-status').textContent().catch(() => ''), (x) => x.startsWith('Removed The long night.'), 'without signs');
  }),
];
await Promise.all([0, 1, 2, 3].map(async () => { while (checks.length) await checks.shift()(); }));
await t.finish();
