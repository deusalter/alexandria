// A press on the page you write on: a hand moves a little while the button is down, and the page may be set anew just then.
// A click chooses nothing, wherever it falls; a double click has its word; a drag has the words it went over and no others.
import fs from 'node:fs';
import path from 'node:path';
import { openStudio, equal, ok } from './helpers/studio.mjs';

const t = await openStudio(), { check } = t.runner;
const LONG = Array.from({ length: 12 }, (_, i) => `Mornings ${i + 1} the ferry crossed before anybody was awake, and the bell on the far side was heard over the water twice.`).join('\n\n');
const TIDE = { title: 'Tide', parts: [{ n: 1, title: 'Out' }, { n: 2, title: 'In' }], chapters: [{ n: 1, title: 'Low', part: 1, text: '' }, { n: 2, title: 'Ebb', part: 1, text: 'The water went.' }, { n: 3, title: 'Neap', part: 2, text: '' }, { n: 4, title: 'Spring', part: 2, text: LONG }] };
const NOTED = { ...TIDE, chapters: TIDE.chapters.map((c) => (c.n === 2 ? { ...c, text: 'The water went.[^1]\n\n[^1]: Further than anybody had seen.' } : c)) };
async function open({ w = 1280, h = 800, chapter = '01', book = TIDE } = {}) {
  const a = await t.archive(book), scenes = path.join(a.dir, 'templates', 'chapter'); fs.mkdirSync(scenes, { recursive: true }); fs.writeFileSync(path.join(scenes, 'Scene.md'), 'Where: {{chapter}}\n{{cursor}}\n');
  const p = t.watch(await (await t.context({ viewport: { width: w, height: h } })).newPage()); await p.goto(`${a.base}/ui/index.html?theme=mordant&nohint#studio/${t.MS}/${chapter}`, { timeout: 45000 }); await p.waitForFunction(() => AX.state.page?.view); await p.evaluate(() => document.fonts.ready); await settle(p); return p;
}
const settle = (p) => p.evaluate(() => new Promise((r) => { let n = 6; const next = () => (n-- ? requestAnimationFrame(next) : r()); next(); }));
const chosen = (p) => p.evaluate(() => { const st = AX.state.page.view.state, { from, to, head } = st.selection.main; return { words: st.sliceDoc(from, to), line: st.doc.lineAt(head).text }; });
// Where a piece of a line stands. pane: '.second' for the one beside the page
const spot = (p, line, piece, pane = '') => p.evaluate(([line, piece, pane]) => {
  const el = [...document.querySelectorAll(`${pane || '.writing-page:not(.second)'} .cm-line`)].find((x) => x.textContent.includes(line)), walk = document.createTreeWalker(el, NodeFilter.SHOW_TEXT), r = document.createRange();
  for (let n; (n = walk.nextNode());) { const i = n.data.indexOf(piece); if (i >= 0) { r.setStart(n, i); r.setEnd(n, i + piece.length); break; } } const b = r.getClientRects()[0]; return { x: b.x, y: b.y + b.height / 2, w: b.width };
}, [line, piece, pane]);
const look = (p, line) => p.evaluate(async (line) => { const { EditorView } = await import('/ui/vendor/codemirror/view.js'), v = AX.state.page.view; v.dispatch({ effects: EditorView.scrollIntoView(v.state.doc.toString().indexOf(line), { y: 'center' }) }); }, line);
// Until it stands there: a chapter asked for just before may still be on its way, and takes the page along.
const see = async (p, line) => { const y = () => p.evaluate((line) => { const el = [...document.querySelectorAll('.writing-page:not(.second) .cm-line')].find((x) => x.textContent.includes(line)), b = el?.getBoundingClientRect(); return b && b.top > 0 && b.bottom < innerHeight ? b.top : null; }, line);
  for (let i = 0; i < 20; i++) { await look(p, line); await settle(p); const at = await y(); await settle(p); if (at !== null && at === await y()) return; } throw new Error('never in sight: ' + line); };
// The button goes down, a face of the page arrives, and in the same moment the hand moves by so much.
const down = (p, x, y, clickCount = 1) => p.mouse.move(x, y).then(() => p.mouse.down({ clickCount }));
const stir = (p, x, y) => p.evaluate(([x, y]) => { document.fonts.dispatchEvent(new Event('loadingdone')); document.elementFromPoint(x, y).dispatchEvent(new MouseEvent('mousemove', { bubbles: true, cancelable: true, clientX: x, clientY: y, buttons: 1 })); }, [x, y]);
async function press(p, x, y, clickCount = 1) { await down(p, x, y, clickCount); await stir(p, x + 2, y + 1); await settle(p); await p.mouse.move(x + 2, y + 1); await p.mouse.move(x - 2, y - 1); await p.mouse.up({ clickCount }); }

const WINDOWS = [[1280, 800], [820, 460]];
await Promise.all([
  ...WINDOWS.map(([w, h]) => check(`a click chooses nothing, at ${w} × ${h}`, async () => {
    const p = await open({ w, h });
    for (const [line, piece, dx, what] of [['The water went.', 'e', 1, 'under an empty chapter, on half a letter'], ['The water went.', 'went.', 200, 'beside the last line of a part'], ['Mornings 1 ', 'ferry', 7, 'in a line'], ['Mornings 1 ', 'Mornings', -14, 'before a line'], ['Mornings 12 ', 'twice.', 60, 'after the last line of all']]) {
      for (const from of ['01', '02']) { // from an empty chapter, whose templates go, and from one with words
        await p.evaluate(([id, n]) => { location.hash = `#studio/${id}/${n}`; }, [t.MS, from]); await settle(p); await see(p, line);
        const at = await spot(p, line, piece), top = at.y; for (let i = 0; i < 4; i++) { const x = at.x + (dx > 20 ? at.w + 40 : dx) + i * 1.5; await press(p, x, at.y); const is = await chosen(p); equal(is.words, '', `${what}, from ${from}`); ok(is.line.includes(line), `${what}: the caret went to ${JSON.stringify(is.line)}`); await settle(p); }
        const now = (await spot(p, line, piece)).y; ok(Math.abs(now - top) < 1, `${what}: the page moved by ${now - top}`);
      }
    }
  })),
  check('a double click has its word, a third its line, and a drag what it went over', async () => {
    const p = await open({ chapter: '04' }), line = 'Mornings 2 '; await see(p, line); const at = await spot(p, line, 'ferry'), x = at.x + at.w / 2;
    await press(p, x, at.y); await press(p, x, at.y, 2); equal((await chosen(p)).words, 'ferry', 'the word'); await press(p, x, at.y, 3); ok(/ferry/.test((await chosen(p)).words) && !/\n./.test((await chosen(p)).words), 'the line'); const rest = async () => { await new Promise((r) => setTimeout(r, 600)); await press(p, at.x - 20, at.y); await new Promise((r) => setTimeout(r, 600)); }; await rest();   // a press on chosen words would carry them off
    const a = await spot(p, line, 'ferry'), b = await spot(p, line, 'before'); await down(p, a.x, a.y); await stir(p, a.x + 30, a.y); await p.mouse.move(b.x, b.y, { steps: 5 }); await p.mouse.up(); equal((await chosen(p)).words, 'ferry crossed ', 'dragged over');
    await rest(); await down(p, a.x, a.y); await stir(p, a.x + a.w, a.y); await p.mouse.up(); equal((await chosen(p)).words, 'ferry', 'let go while the page was being set'); await rest();
    const m = await spot(p, line, 'Mornings'); await down(p, m.x - 14, m.y); await stir(p, b.x, b.y); await p.mouse.up(); equal((await chosen(p)).words, 'Mornings 2 the ferry crossed ', 'dragged from beside the line'); await rest();
    const l = await spot(p, line, 'b'); await down(p, l.x, l.y); await p.mouse.move(l.x + l.w, l.y); await p.mouse.up(); equal((await chosen(p)).words, 'b', 'a single letter'); await p.keyboard.down('Shift'); await press(p, a.x, a.y); await p.keyboard.up('Shift'); ok((await chosen(p)).words.length > 1, 'Shift and a click choose as far as there');
  }),
  check('the empty chapter you leave out of sight does not take the page along', async () => {
    const p = await open(), line = 'Mornings 1 ', to = async (n) => { await p.evaluate(([id, n]) => { location.hash = `#studio/${id}/${n}`; }, [t.MS, n]); await settle(p); };
    for (let i = 0; i < 2; i++) { // the first time something in sight changes too, which hides it
      await to('02'); await to('01'); await see(p, line); const at = await spot(p, line, 'ferry');
      await down(p, at.x, at.y); await p.mouse.move(at.x + at.w, at.y); await p.mouse.up(); equal((await chosen(p)).words, 'ferry', 'dragged over'); await settle(p); const y = (await spot(p, line, 'ferry')).y; ok(Math.abs(y - at.y) < 1, 'the page moved by ' + (y - at.y));
    }
  }),
  check('with the line held, the page waits under your button and comes with your next letter', async () => {
    const p = await open({ chapter: '04' }); await p.getByRole('button', { name: 'Type', exact: true }).click(); await p.getByRole('button', { name: 'Hold the line' }).or(p.getByRole('checkbox', { name: 'Hold the line' })).or(p.getByRole('switch', { name: 'Hold the line' })).first().click(); await p.keyboard.press('Escape'); await settle(p);
    const line = 'Mornings 4 '; await see(p, line); const a = await spot(p, line, 'ferry'), b = await spot(p, line, 'before'); await down(p, a.x, a.y); await settle(p); await p.mouse.move(b.x, b.y, { steps: 5 }); await p.mouse.up(); equal((await chosen(p)).words, 'ferry crossed ', 'dragged over');
    await settle(p); await new Promise((r) => setTimeout(r, 600)); const c = await spot(p, line, 'awake'); await p.mouse.dblclick(c.x + c.w / 2, c.y, { delay: 60 }); equal((await chosen(p)).words, 'awake', 'the word you clicked twice');
    await p.keyboard.press('ArrowRight'); await p.keyboard.type('n'); await settle(p); const far = await p.evaluate(() => { const v = AX.state.page.view, box = document.querySelector('.writing-page').getBoundingClientRect(); return (v.coordsAtPos(v.state.selection.main.head).top - box.top) / box.height; }); ok(Math.abs(far - .42) < .03, 'the line is not at its height: ' + far);
  }),
  check('a face that arrives when much of the end has just gone finds the page as it is', async () => {
    const p = await open({ chapter: '04' }), wrong = await p.evaluate(async () => {
      const v = AX.state.page.view, said = [], hear = (e) => said.push(e.message), frames = (n) => new Promise((r) => { const next = () => (n-- ? requestAnimationFrame(next) : r()); next(); }); addEventListener('error', hear); addEventListener('unhandledrejection', (e) => said.push(String(e.reason)));
      v.scrollDOM.scrollTop = v.scrollDOM.scrollHeight; await frames(8); const n = v.state.doc.length; v.dispatch({ changes: { from: v.state.doc.toString().indexOf('Mornings 2 '), to: n }, userEvent: 'delete' }); document.fonts.dispatchEvent(new Event('loadingdone')); await frames(8); return said;
    }); equal(wrong, [], 'what went wrong');
  }),
  check('the empty page around a chapter’s name is not its name: what you write there is a text', async () => {
    const p = await open({ chapter: '02' }), here = () => p.evaluate(async () => { const { indexAt, section } = await import('/ui/studio/text.js'), st = AX.state.page.view.state, s = section(st, indexAt(st, st.selection.main.head)); return [s.title, st.selection.main.head >= s.body ? 'words' : 'name', st.selection.main.empty]; });
    const name = (n) => p.evaluate((n) => { const l = [...document.querySelectorAll('.cm-line')].find((x) => x.textContent.endsWith(n)), r = l.getBoundingClientRect(), css = getComputedStyle(l); return { top: r.top + parseFloat(css.paddingTop), bottom: r.bottom - parseFloat(css.paddingBottom), over: parseFloat(css.paddingTop), under: parseFloat(css.paddingBottom) }; }, n);
    const click = async (x, y, n = 1) => { await press(p, x, y, n); await settle(p); return here(); }, apart = () => new Promise((r) => setTimeout(r, 600));
    await see(p, 'The water went.'); await p.evaluate(() => { const v = AX.state.page.view; v.dispatch({ selection: { anchor: v.state.doc.toString().indexOf('The water went.') + 15 } }); v.focus(); }); await p.keyboard.press('Control+Enter'); await p.keyboard.type('Slack'); await settle(p); await see(p, 'Slack');
    let l = await name('Slack'); ok(l.under > 20 && l.over > 20, 'there is no air: ' + JSON.stringify(l));
    for (const x of [500, 1000]) for (const y of [2, l.under / 2, l.under - 2]) { l = await name('Slack'); await p.evaluate(() => { const v = AX.state.page.view; v.dispatch({ selection: { anchor: v.state.doc.toString().indexOf('Slack') + 5 } }); }); equal(await click(x, l.bottom + y), ['Slack', 'words', true], `${y} under the name`); await apart(); } l = await name('Slack');
    equal(await click(1000, l.bottom - 6), ['Slack', 'name', true], 'beside the name'); await apart(); equal(await click(500, l.bottom + 20), ['Slack', 'words', true], 'and under it'); equal(await click(500, l.bottom + 20, 2), ['Slack', 'words', true], 'clicked twice'); await p.keyboard.type('Nobody came.');
    await apart(); equal(await click(500, l.top - l.over / 2), ['Ebb', 'words', true], 'above the name you are in the chapter before'); await p.keyboard.type(' It stayed.'); const text = await p.evaluate(() => AX.state.page.view.state.doc.toString()); ok(/The water went\. It stayed\.\n+.{2,6}Slack\n+Nobody came\./su.test(text), text.slice(0, 200));
    await see(p, 'Nobody came.'); l = await name('Slack'); const to = await spot(p, 'Nobody came.', 'came'); await apart(); await down(p, to.x, l.bottom + 20); await p.mouse.move(to.x, to.y, { steps: 4 }); await p.mouse.up(); equal((await chosen(p)).words, 'Nobody ', 'dragged from the air into the words');
  }),
  check('nor when the hand slips there, beside the templates, or after a chapter that ends with footnotes', async () => {
    const p = await open({ chapter: '02', book: NOTED }), here = () => p.evaluate(async () => { const { indexAt, section } = await import('/ui/studio/text.js'), st = AX.state.page.view.state, s = section(st, indexAt(st, st.selection.main.head)); return [s.title, st.selection.main.head >= s.body ? 'words' : 'name', st.sliceDoc(st.selection.main.from, st.selection.main.to)]; });
    const text = () => p.evaluate(() => AX.state.page.view.state.doc.toString()), apart = () => new Promise((r) => setTimeout(r, 600)), named = () => p.evaluate(() => { const v = AX.state.page.view; v.dispatch({ selection: { anchor: v.state.doc.toString().indexOf('Slack') + 5 } }); v.focus(); });
    const air = () => p.evaluate(() => { const l = [...document.querySelectorAll('.cm-line')].find((x) => x.textContent.endsWith('Slack')), r = l.getBoundingClientRect(), css = getComputedStyle(l); return { over: r.top + parseFloat(css.paddingTop) / 2, under: r.bottom - parseFloat(css.paddingBottom) / 2 }; });
    await see(p, 'The water went.'); await p.evaluate(() => { const v = AX.state.page.view; v.dispatch({ selection: { anchor: v.state.doc.toString().indexOf('The water went.') + 19 } }); v.focus(); }); await p.keyboard.press('Control+Enter'); await p.keyboard.type('Slack'); await p.waitForSelector('.ed-under:not(.kept) button'); await see(p, 'Slack');
    let y = await air(); for (const [dx, dy] of [[6, 0], [-9, 1], [4, 5]]) { await named(); await down(p, 560, y.under); await p.mouse.move(560 + dx, y.under + dy, { steps: 3 }); await p.mouse.up(); equal(await here(), ['Slack', 'words', ''], 'a slip under the name, by ' + [dx, dy]); await apart(); }
    const box = await p.evaluate(() => { const u = document.querySelector('.ed-under:not(.kept)').getBoundingClientRect(), b = document.querySelector('.ed-under:not(.kept) button').getBoundingClientRect(); return { x: b.x + 4, right: u.right - 20, top: u.top + 6, line: b.y + b.height / 2, high: b.y - u.y }; }); ok(box.high > 12, 'no air above the templates');
    for (const [x, at, where] of [[box.x, box.top, 'above the templates'], [box.right, box.line, 'beside a template']]) { await named(); await press(p, x, at); await settle(p); equal(await here(), ['Slack', 'words', ''], where); await apart(); }
    await p.keyboard.type('Nobody came.'); ok(/Slack\n+Nobody came\./.test(await text()), 'the first sentence went astray: ' + (await text()).slice(0, 200));
    await see(p, 'Slack'); y = await air(); for (const dx of [0, 7]) { await named(); await down(p, 560, y.over); await p.mouse.move(560 + dx, y.over, { steps: 3 }); await p.mouse.up(); await settle(p); equal(await here(), ['Ebb', 'words', ''], 'above the name'); await apart(); }
    const to = await spot(p, 'The water went.', 'went'); await down(p, 560, y.over); await p.mouse.move(to.x, to.y, { steps: 4 }); await p.mouse.up(); ok(/^went\.[^\n]*$/.test((await here())[2]), 'dragged up from the air: ' + JSON.stringify((await here())[2])); await apart();
    await named(); await p.mouse.move(560, y.over); await p.mouse.down(); await p.mouse.up(); await p.keyboard.type(' It stayed.'); ok(/The water went\.\[\^1\] It stayed\.\n+\[\^1\]: Further than anybody had seen\.\n/.test(await text()), 'the chapter before: ' + (await text()).slice(0, 200));
  }),
  check('beside the page it is the same', async () => {
    const p = await open({ w: 1500, chapter: '02' }); await p.keyboard.press('Alt+b'); await p.click('.beside-kinds button:text-is("Chapters")'); await p.waitForSelector('.beside-book'); await p.locator('.beside-book', { hasText: 'Spring' }).click(); await p.waitForSelector('.second .cm-line'); await settle(p);
    const line = 'Mornings 1 ', mine = () => p.evaluate(() => getSelection().toString()); const at = await spot(p, line, 'ferry', '.second');
    for (let i = 0; i < 4; i++) { await press(p, at.x + i * 3, at.y); equal(await mine(), '', 'a click in the pane'); await settle(p); } await new Promise((r) => setTimeout(r, 600));
    const now = await spot(p, line, 'ferry', '.second'), to = await spot(p, line, 'before', '.second'); await down(p, now.x, now.y); await p.mouse.move(to.x, to.y, { steps: 5 }); await p.mouse.up(); equal((await mine()).trim(), 'ferry crossed', 'dragged over in the pane');
  }),
]);
await t.finish();
