// The Studio's editor by itself: the words are kept to the character, chapters cannot be broken by typing, and every
// change can be taken back. Runs on an empty page, with chapters of a real book where size matters.
import { openBare, chapters, equal, ok } from './helpers/bare.mjs';

const t = await openBare(['css/shell.css', 'css/scale.css']);
const TWO = { manuscript: { parts: [{ n: 1, title: 'The Bench' }], chapters: [{ n: 4, title: 'Before' }, { n: 1, title: 'Salt', part: 1 }, { n: 2, title: '', part: 1 }] }, texts: { '04': 'One line.', '01': 'First paragraph here.\n\nSecond *paragraph* here.\n\n***\n\nThird.\n', '02': '' } };
const open = async (from = TWO, more = {}) => {
  const p = await t.page({ body: '<div id="d" style="width:700px;height:600px;overflow:auto"></div>' });
  await p.evaluate(async ([from, more]) => {
    window.M = await import('/ui/studio/text.js'); window.E = await import('/ui/studio/editor.js'); window.K = await import('/ui/vendor/codemirror/commands.js');
    window.ed = E.makeEditor({ parent: document.getElementById('d'), doc: M.join(M.orderOf(from.manuscript), from.texts), ...more }); window.v = ed.view;
    window.all = () => M.sections(v.state).map((s) => [s.kind[0] + s.n, s.title, M.bodyOf(v.state, s)]);
    window.at = (words, off = 0) => { const i = v.state.doc.toString().indexOf(words); if (i < 0) throw new Error('not there: ' + words); v.dispatch({ selection: { anchor: i + off } }); v.focus(); };
    window.pick = (a, b) => { const s = v.state.doc.toString(); v.dispatch({ selection: { anchor: s.indexOf(a), head: s.indexOf(b) + b.length } }); v.focus(); };
  }, [from, more]); return p;
};
const all = (p) => p.evaluate(() => all()), ch = async (p, id) => (await all(p)).find((x) => x[0] === id)[2], press = async (p, ...k) => { for (const x of k) await p.keyboard.press(x); };
const WAS = [['c4', 'Before', 'One line.'], ['p1', 'The Bench', ''], ['c1', 'Salt', 'First paragraph here.\n\nSecond *paragraph* here.\n\n***\n\nThird.\n'], ['c2', '', '']];

await Promise.all([
  t.runner.check('what was opened comes back to the character, whatever is in it', async () => {
    const odd = { '01': '\n\n  indented\ttab  \n\n\n\nlast\n\n', '02': '\uE000\uE003\uE011\uE001 like a mark\n\uE004\uE000x', '03': '# x\n> y\n[^1]: note\n<!-- z', '04': '' }, m = { chapters: [1, 2, 3, 4].map((n) => ({ n, title: 'T' + n })) };
    const p = await open({ manuscript: m, texts: odd }); equal(Object.fromEntries((await all(p)).map((x) => ['0' + x[0].slice(1), x[2]])), odd, 'texts');
    equal(await p.evaluate(() => ['a\r\nb\r\n', 'a\nb', 'a\r\nb\nc'].map(M.endings)), ['\r\n', '\n', '\n'], 'line endings');
  }),
  t.runner.check('Enter makes a paragraph, Backspace joins it again; the empty line between is never stood in', async () => {
    const p = await open(); await p.evaluate(() => at('paragraph here.', 9)); await press(p, 'Enter'); await p.keyboard.type('Now'); equal((await ch(p, 'c1')).slice(0, 27), 'First paragraph\n\nNowhere.\n\n', 'split, without the space');
    await press(p, 'Home', 'Backspace'); equal((await ch(p, 'c1')).slice(0, 26), 'First paragraphNowhere.\n\nS', 'joined'); await press(p, 'End', 'ArrowRight'); equal(await p.evaluate(() => v.state.sliceDoc(v.state.selection.main.head, v.state.selection.main.head + 6)), 'Second', 'one step to the next paragraph');
    await press(p, 'ArrowLeft'); await press(p, 'Delete'); ok((await ch(p, 'c1')).startsWith('First paragraphNowhere.Second'), 'Delete joins too'); await press(p, 'Shift+Enter'); ok((await ch(p, 'c1')).startsWith('First paragraphNowhere.\nSecond'), 'a single break');
  }),
  t.runner.check('typing cannot break a chapter’s opening', async () => {
    const p = await open(); await p.evaluate(() => at('First')); await press(p, 'Backspace', 'Backspace'); equal(await all(p), WAS, 'Backspace at the beginning');
    await p.evaluate(() => at('Salt')); await press(p, 'Backspace', 'Delete'); await press(p, 'End', 'Delete'); equal((await all(p))[2].slice(0, 2), ['c1', 'alt'], 'only the letter'); await p.keyboard.type('!'); await press(p, 'Enter'); await p.keyboard.type('X'); equal((await all(p))[2][2].slice(0, 6), 'XFirst', 'Enter goes on to the words');
    await press(p, 'Control+a'); await p.keyboard.type('Y'); equal((await all(p)).map((x) => x[2]), ['One line.', '', 'Y', ''], 'the first Ctrl A is this chapter'); await press(p, 'Control+a', 'Control+a', 'Delete'); equal(await all(p), [['c4', 'Before', ''], ['p1', 'The Bench', ''], ['c1', 'alt!', ''], ['c2', '', '']], 'all the words, no chapter');
    for (let i = 0; i < 30; i++) await press(p, 'Control+z'); equal(await all(p), WAS, 'and all of it back');
  }),
  t.runner.check('a selection over two chapters is cut from both, and pasted marks do nothing', async () => {
    const p = await open(); await p.evaluate(() => pick('line.', 'First ')); const cut = await p.evaluate(() => v.state.sliceDoc(v.state.selection.main.from, v.state.selection.main.to)); await press(p, 'Delete'); equal((await all(p)).map((x) => x.slice(1)).slice(0, 3), [['Before', 'One '], ['The Bench', ''], ['Salt', 'paragraph here.\n\nSecond *paragraph* here.\n\n***\n\nThird.\n']], 'cut');
    await p.evaluate((s) => v.dispatch(v.state.replaceSelection(s), { userEvent: 'input.paste' }), cut); equal((await all(p)).map((x) => x[0]), ['c4', 'p1', 'c1', 'c2'], 'no second chapter');
    await p.evaluate(() => { v.dispatch({ selection: { anchor: M.sectionOf(v.state, 'chapter', 1).name } }); v.dispatch(v.state.replaceSelection('two\n lines '), { userEvent: 'input.paste' }); }); equal((await all(p))[2][1], 'two lines Salt', 'a name is one line');
  }),
  t.runner.check('chapters and parts move with their words; one undo each', async () => {
    const p = await open(); const go = (f) => p.evaluate((f) => { const s = new Function('M', 's', 'return ' + f)(M, v.state); if (s) v.dispatch(s); return all().map((x) => x[0] + ':' + x[2].length).join(' '); }, f), undo = () => p.evaluate(() => { K.undo(v); return all(); });
    const L = WAS[2][2].length; equal(await go('M.move(s, 2, 0)'), `c1:${L} c4:9 p1:0 c2:0`, 'a chapter to the front'); equal(await undo(), WAS, 'back');
    equal(await go('M.move(s, 1, 0)'), `p1:0 c1:${L} c2:0 c4:9`, 'a part with its chapters'); equal(await undo(), WAS, 'back'); equal(await go('M.move(s, 0, 4)'), `p1:0 c1:${L} c2:0 c4:9`, 'to the end'); equal(await undo(), WAS, 'back');
    equal(await go('M.add(s, 3, "chapter", 9, "New")'), `c4:9 p1:0 c1:${L} c2:0 c9:0`, 'added'); equal(await undo(), WAS, 'back'); equal(await go('M.remove(s, 1)'), `c4:9 c1:${L} c2:0`, 'a part goes, its chapters stay'); equal(await undo(), WAS, 'back');
    equal(await p.evaluate(() => { at('Second'); v.dispatch(M.split(v.state, 9)); const a = all().slice(2, 4); v.dispatch(M.joinUp(v.state, 3)); return [a, all()[2][2]]; }), [[['c1', 'Salt', 'First paragraph here.'], ['c9', '', 'Second *paragraph* here.\n\n***\n\nThird.\n']], WAS[2][2]], 'split and joined');
  }),
  t.runner.check('italics, quotes and dashes', async () => {
    const p = await open(); await p.evaluate(() => at('First', 2)); await press(p, 'Control+i'); ok((await ch(p, 'c1')).startsWith('*First* paragraph'), 'the word'); await press(p, 'Control+i'); ok((await ch(p, 'c1')).startsWith('First paragraph'), 'and off');
    equal(await p.evaluate(() => { at('Third'); return document.querySelector('.ed-em')?.textContent; }), 'paragraph', 'signs hidden'); await p.evaluate(() => at('One')); await p.keyboard.type('"Don\'t--" '); ok((await ch(p, 'c4')).startsWith('“Don’t—” One'), 'curled: ' + await ch(p, 'c4'));
  }),
  t.runner.check('the undo history outlives the editor', async () => {
    const p = await open(); await p.evaluate(() => at('One')); await p.keyboard.type('Kept. '); await press(p, 'Control+a', 'Delete');
    equal(await p.evaluate((m) => { const u = JSON.parse(JSON.stringify(E.packUndo(v.state))), doc = v.state.doc; ed.destroy(); window.ed = E.makeEditor({ parent: document.getElementById('d'), doc, undo: u }); window.v = ed.view; while (K.undo(v)); const r = all(); ed.destroy(); window.ed = E.makeEditor({ parent: document.getElementById('d'), doc, undo: { selection: { nothing: 1 }, history: 5 } }); window.v = ed.view; return [r, all().length]; }), [WAS, 4], 'undone after closing; a broken history is dropped');
  }),
  t.runner.check('two hundred thousand words: opens at once and never lags', async () => {
    const book = chapters('w-moby-dick', 130), texts = {}; book.forEach((c, i) => { texts[String(i + 1).padStart(2, '0')] = c.blocks.map((b) => b.text || '').join('\n\n'); });
    const p = await open({ manuscript: { chapters: book.map((c, i) => ({ n: i + 1, title: c.title })) }, texts });
    const r = await p.evaluate(async () => { const N = 60, ms = []; const s = M.sections(v.state)[70]; v.dispatch({ selection: { anchor: s.body }, scrollIntoView: true }); await new Promise((r) => setTimeout(r, 60)); for (let i = 0; i < N; i++) { const a = performance.now(); v.dispatch({ changes: { from: v.state.selection.main.head, insert: 'x' }, selection: { anchor: v.state.selection.main.head + 1 }, userEvent: 'input.type' }); v.contentDOM.offsetHeight; ms.push(performance.now() - a); } ms.sort((a, b) => a - b); const a = performance.now(); v.dispatch(M.move(v.state, 3, 100)); return [M.sections(v.state).length, v.state.doc.length > 1e6, ms[N >> 1], performance.now() - a]; });
    console.log(`  a keystroke ${r[2].toFixed(1)} ms, moving a chapter ${r[3].toFixed(0)} ms`); equal(r.slice(0, 2), [130, true], 'the whole book'); ok(r[2] < (process.env.CI ? 150 : 30), 'a keystroke took ' + r[2]);   // GitHub's machines run several suites at once
  }),
]);
await t.finish();
