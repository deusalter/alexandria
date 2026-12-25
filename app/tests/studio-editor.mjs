// The Studio's editor by itself: the words are kept to the character, chapters cannot be broken by typing, and every
// change can be taken back. Runs on an empty page, with chapters of a real book where size matters.
import { openBare, chapters, equal, ok } from './helpers/bare.mjs';
import { signsApart } from './helpers/lines.mjs';

const t = await openBare(['css/shell.css', 'css/scale.css', 'css/desk.css']);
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
  t.runner.check('the arrows stop at every name, also at one that nobody has given yet', async () => {
    const from = { manuscript: { parts: [{ n: 1, title: '' }], chapters: [{ n: 1, title: 'Salt' }, { n: 2, title: '', part: 1 }, { n: 3, title: '', part: 1 }] }, texts: { '01': 'One line here.', '02': 'Two lines here.', '03': 'Three.' } }, p = await open(from);
    await p.evaluate((from) => { ed.destroy(); const page = document.getElementById('d').parentNode; page.classList.add('writing-page'); page.style.cssText = '--write: 20px; --line: 32px'; window.ed = E.makeEditor({ parent: document.getElementById('d'), doc: M.join(M.orderOf(from.manuscript), from.texts), unnamed: (i) => 'Chapter ' + i }); window.v = ed.view; }, from);   // its place says "Chapter 3" and has air above and below, as in the Studio
    const names = async () => (await all(p)).map((x) => x[1]), here = () => p.evaluate(() => { const s = v.state.selection.main, e = M.section(v.state, M.indexAt(v.state, s.head)); return [e.kind[0] + e.n, s.head <= e.head ? 'name' : s.head - e.body, s.empty]; });
    const way = async (key, n) => { const out = []; for (let i = 0; i < n; i++) { await press(p, key); out.push(await here()); } return out.map((x) => x[0] + ' ' + (x[1] === 'name' ? 'name' : 'words')); };
    await p.evaluate(() => at('Three.', 3)); equal(await way('ArrowUp', 6), ['c3 name', 'c2 words', 'c2 name', 'p1 name', 'c1 words', 'c1 name'], 'up'); equal(await way('ArrowDown', 6), ['c1 words', 'p1 name', 'c2 name', 'c2 words', 'c3 name', 'c3 words'], 'and down the same way');
    await p.evaluate(() => at('Three.', 3)); await press(p, 'Shift+ArrowUp'); equal(await here(), ['c3', 'name', false], 'chosen as far as the name'); await press(p, 'ArrowRight', 'ArrowUp'); await p.keyboard.type('Quay'); equal(await names(), ['Salt', '', '', 'Quay'], 'what is written there is the name'); equal(await ch(p, 'c2'), 'Two lines here.', 'and not the words before');
  }),
  t.runner.check('a chapter that says its name once more as a heading shows it once, keeps it in its file, and lets it go with the name', async () => {
    const from = { manuscript: { chapters: [{ n: 1, title: 'Low Water' }, { n: 2, title: 'Slack' }, { n: 3, title: 'Flood' }, { n: 4, title: 'Ebb' }] }, texts: { '01': '# Low Water\n\nThe tide went out.\n\n# Low Water\n\nAnd in.', '02': '---\ntold: Anselm\n---\n\n# *Slack* #\n\n\nNobody rang.', '03': '# Another\n\nWords.', '04': '# Ebb' } };
    const p = await open(from), shown = () => p.evaluate(() => [...v.contentDOM.querySelectorAll('.cm-line')].filter((l) => !l.classList.contains('ed-hidden') && l.textContent.trim()).map((l) => l.textContent.replace(/[\uE000-\uF8FF]\S*\s?/g, '').replace(/^# /, ''))), text = (n) => ch(p, 'c' + n);
    const lines = await shown(), many = (w) => lines.filter((l) => l.includes(w)).length; equal([many('Low Water'), many('Slack'), many('Another'), many('Ebb')], [2, 1, 1, 2], 'names on the page: ' + lines.join(' | '));
    equal(Object.fromEntries((await all(p)).map((x) => ['0' + x[0].slice(1), x[2]])), from.texts, 'the files');
    // From the name into the text and back, nothing stops at what is not shown, and Backspace takes nothing.
    await p.evaluate(() => { const s = M.section(v.state, 0); v.dispatch({ selection: { anchor: s.head } }); v.focus(); }); await press(p, 'Enter'); await p.keyboard.type('X'); ok((await text(1)).startsWith('# Low Water\n\nXThe tide'), 'Enter leads into the words: ' + await text(1));
    await press(p, 'Backspace', 'Backspace'); equal(await text(1), from.texts['01'], 'Backspace before the first word'); await press(p, 'ArrowLeft'); ok(await p.evaluate(() => v.state.selection.main.head === M.section(v.state, 0).head), 'back to the name');
    ok(await p.evaluate(() => { const st = v.state, s = M.section(st, 0); return st.sliceDoc(M.scenes(st, s)[0].from, M.scenes(st, s)[0].from + 8) === 'The tide'; }), 'the first scene begins with its words');
    await p.keyboard.type('s'); equal((await all(p))[0].slice(1), ['Low Waters', 'The tide went out.\n\n# Low Water\n\nAnd in.'], 'another name'); await press(p, 'Control+z'); equal((await all(p))[0].slice(1), ['Low Water', from.texts['01']], 'one step back');
    // One you write yourself is there as long as you are in it.
    await p.evaluate(() => at('# Another', 2)); await p.evaluate(() => v.dispatch({ changes: { from: v.state.selection.main.head, to: v.state.selection.main.head + 7, insert: 'Flood' }, selection: { anchor: v.state.selection.main.head + 5 }, userEvent: 'input.type' }));
    const flood = async () => (await shown()).filter((l) => l.includes('Flood')).length; equal(await flood(), 2, 'while you write it'); await p.evaluate(() => at('Words.', 2)); equal(await flood(), 1, 'when you go on');
  }),
  t.runner.check('nothing reaches a heading that is not shown: not Find, not Replace, not a paragraph you move, not Backspace, not what you paste into the name', async () => {
    const from = { manuscript: { chapters: [{ n: 1, title: 'Low Water' }, { n: 2, title: 'Slack' }, { n: 3, title: 'Flood' }] }, texts: { '01': '# Low Water\n\nLow water it was.\n\nAnd in.', '02': '---\ntold: Anselm\n---\n\n# Slack\n\nNobody rang.\n\nSlack rope.', '03': '# Flood\n\nThe water rose.' } };
    const p = await open(from), texts = async () => (await all(p)).map((x) => x[2]), names = async () => (await all(p)).map((x) => x[1]), was = Object.values(from.texts), back = async (what) => { await press(p, 'Control+z'); equal([await names(), await texts()], [['Low Water', 'Slack', 'Flood'], was], what + ', one step back'); };
    const find = (q) => p.evaluate(async (q) => { const { search } = await import('/ui/studio/find.js'); return search(v.state, q).map((x) => (x.name ? 'name ' : 'words ') + x.n); }, q);
    equal([await find('low water'), await find('slack'), await find('anselm')], [['name 1', 'words 1'], ['name 2', 'words 2'], ['words 2']], 'found');
    await p.evaluate(async () => { const { search } = await import('/ui/studio/find.js'); v.focus(); v.dispatch({ changes: search(v.state, 'low water').map((x) => ({ from: x.from, to: x.to, insert: 'High Tide' })), userEvent: 'input.replace' }); });
    equal([(await names())[0], (await texts())[0]], ['High Tide', 'High Tide it was.\n\nAnd in.'], 'replaced in the name and the words'); await back('replaced');
    await p.evaluate(() => at('Low water it')); await press(p, 'Alt+ArrowUp'); equal(await texts(), was, 'the first paragraph has nothing above it');
    await p.evaluate(() => at('And in.')); await press(p, 'Alt+ArrowDown'); equal((await texts())[1], '---\ntold: Anselm\n---\n\n# Slack\n\nAnd in.\n\nNobody rang.\n\nSlack rope.', 'into the next chapter, below its heading'); await back('moved on');
    await p.evaluate(() => at('The water rose.')); await press(p, 'Alt+ArrowUp', 'Alt+ArrowDown'); equal(await texts(), [...was.slice(0, 2), '# Flood\n\nThe water rose.'], 'out of a chapter and in again'); await press(p, 'Control+z', 'Control+z');
    const kinds = () => p.evaluate(async () => { const { lines } = await import('/ui/studio/setting.js'), s = M.section(v.state, 1), of = (from) => lines(v.state, from, s.end, -1).map((x) => (x.hidden ? '(' + x.kind + ')' : x.kind)); return [of(s.body), of(v.state.doc.toString().indexOf('Nobody'))]; });
    const [whole, middle] = await kinds(); equal(whole.slice(4), ['(gap)', '(again)', '(gap)', 'p', '(gap)', 'p'], 'no empty line where the heading is'); equal(middle, whole.slice(-middle.length), 'the same from the middle');
    await p.evaluate(() => at('Nobody rang.')); await press(p, 'Backspace'); equal(await texts(), was, 'Backspace below properties and a heading'); await p.evaluate(() => { const s = v.state.doc.toString(); v.dispatch({ selection: { anchor: s.indexOf('\n---\n\n# Slack') + 4 } }); }); await press(p, 'Delete'); equal(await texts(), was, 'and Delete above them');
    const paste = (words) => p.evaluate((words) => v.dispatch(v.state.replaceSelection(v.state.toText(words)), { userEvent: 'input.paste' }), words), name = (a, b) => p.evaluate(([a, b]) => { const s = M.section(v.state, 0); v.dispatch({ selection: { anchor: a ? s.head : s.name, head: b ? s.head : s.name } }); v.focus(); }, [a, b]);
    await name(false, true); await paste('New Name\n\nPasted lead paragraph.'); equal([(await names())[0], (await texts())[0]], ['New Name', 'Pasted lead paragraph.\n\nLow water it was.\n\nAnd in.'], 'a name and words pasted over the name'); await back('pasted');
    await name(true, true); await paste('It was a long evening, and nobody came.\n\nThen somebody did.'); equal([(await names())[0], (await texts())[0]], ['Low Water', '# Low Water\n\nIt was a long evening, and nobody came.\n\nThen somebody did.\n\nLow water it was.\n\nAnd in.'], 'words pasted at the name'); await back('words pasted');
    equal(await p.evaluate(() => [M.unheaded('# Low Water\n\nWords.', 'Low Water'), M.unheaded('---\na: b\n---\n\n# Slack\n\nWords.', 'Slack'), M.unheaded('# Other\n\nWords.', 'Slack'), M.unheaded('# Slack', 'Slack'), M.unheaded('---\nnever closed', 'Slack'), M.unheaded('', '')]), ['Words.', '---\na: b\n---\n\nWords.', '# Other\n\nWords.', '# Slack', '---\nnever closed', ''], 'as Versions sets it');
  }),
  t.runner.check('nor does choosing everything, copying, joining, dividing, choosing on from the name, or moving the only words out: it stays in the file and out of sight', async () => {
    const from = { manuscript: { chapters: [{ n: 1, title: 'Low Water' }, { n: 2, title: 'Slack' }, { n: 3, title: 'Flood' }] }, texts: { '01': '# Low Water\n\nLow water it was.\n\nAnd in.', '02': '---\ntold: Anselm\n---\n\n# Slack\n\nNobody rang.\n\n***\n\nSlack rope.', '03': '# Flood\n\nThe water rose.[^1]\n\n[^1]: High tide.' } };
    const p = await open(from), texts = async () => (await all(p)).map((x) => x[2]), was = Object.values(from.texts), back = async (what) => { await press(p, 'Control+z'); equal(await texts(), was, what + ', one step back'); };
    const chosen = () => p.evaluate(async () => { const { leaving } = await import('/ui/studio/carry.js'), { from, to } = v.state.selection.main; return leaving(v.state.sliceDoc(from, to), v.state); }), twice = async (name) => (await p.evaluate(() => [...document.querySelectorAll('.cm-line')].filter((l) => !l.matches('.ed-hidden')).map((l) => l.innerText.trim()))).filter((l) => l.replace('# ', '') === name).length;
    await p.evaluate(() => at('And in.')); await press(p, 'Control+a'); equal(await chosen(), 'Low water it was.\n\nAnd in.', 'everything in a chapter');
    await press(p, 'Control+a'); const whole = await chosen(); equal([/# Low Water|# Slack|# Flood/.test(whole), whole.startsWith('Low water it was.'), /\nSlack\n---\ntold: Anselm\n---\n\nNobody rang\./.test(whole), /\nFlood\nThe water rose/.test(whole)], [false, true, true, true], 'everything: ' + whole);
    await p.evaluate(() => at('And in.')); await press(p, 'Control+a'); await p.keyboard.type('New.'); equal((await texts())[0], '# Low Water\n\nNew.', 'written over'); await back('written over');
    for (const [i, now] of [[1, '# Low Water\n\nLow water it was.\n\nAnd in.\n\n---\ntold: Anselm\n---\n\nNobody rang.\n\n***\n\nSlack rope.'], [2, '---\ntold: Anselm\n---\n\n# Slack\n\nNobody rang.\n\n***\n\nSlack rope.\n\nThe water rose.[^1]\n\n[^1]: High tide.']]) {
      await p.evaluate((i) => v.dispatch(M.joinUp(v.state, i)), i); equal((await texts())[i - 1], now, 'joined'); await back('joined');
    }
    await p.evaluate(() => at('Low water it')); await p.evaluate(() => v.dispatch(M.split(v.state, 9))); equal((await all(p)).slice(0, 2).map((x) => x.slice(1)), [['Low Water', '# Low Water\n\n'], ['', 'Low water it was.\n\nAnd in.']], 'divided'); await p.evaluate(() => at('And in.')); equal(await twice('Low Water'), 1, 'the name stands twice'); await back('divided');
    const end = () => p.evaluate(() => { v.dispatch({ selection: { anchor: M.section(v.state, 0).head } }); v.focus(); });
    await end(); await press(p, 'Shift+ArrowRight', 'Backspace'); equal(await texts(), was, 'Backspace over nothing that shows');
    await end(); await press(p, 'Shift+ArrowRight'); await p.keyboard.type('X'); equal((await texts())[0], '# Low Water\n\nXLow water it was.\n\nAnd in.', 'a letter put there'); await back('a letter');
    await end(); await p.evaluate(() => { const s = M.section(v.state, 0); v.dispatch({ selection: { anchor: s.head, head: v.state.doc.toString().indexOf('\n\nAnd in.') } }); v.dispatch(v.state.replaceSelection(v.state.toText('One, and it was long enough.\n\nTwo.')), { userEvent: 'input.paste' }); }); equal((await texts())[0], '# Low Water\n\nOne, and it was long enough.\n\nTwo.\n\nAnd in.', 'pasted over the first words'); await back('pasted');
    await p.evaluate(() => at('The water rose.')); await press(p, 'Alt+ArrowUp'); equal((await texts())[2], '# Flood\n\n', 'the only words moved out, with their footnote'); await press(p, 'Control+z');
    await p.evaluate(async () => { const { carryScene } = await import('/ui/studio/carry.js'); at('The water rose.'); const s = M.section(v.state, 2), on = M.onset(v.state, s); v.dispatch({ changes: { from: on, to: s.end }, annotations: M.structural.of(true) }); v.dispatch(carryScene(v.state, M.section(v.state, 1), 0, M.section(v.state, 2), 0)); }); equal((await texts())[2], '# Flood\n\nNobody rang.', 'a scene into a chapter without words');
    const q = await open({ manuscript: { parts: [{ n: 1, title: 'The Bench' }], chapters: [{ n: 1, title: 'Low Water', part: 1 }] }, texts: { '01': was[0] } });
    await q.evaluate(() => { v.dispatch({ selection: { anchor: M.section(v.state, 0).head, head: M.section(v.state, 1).head } }); v.dispatch(v.state.replaceSelection(v.state.toText('Pasted first, and it was long.\n\nPasted second.')), { userEvent: 'input.paste' }); }); equal((await all(q)).at(-1)[2], '# Low Water\n\nPasted first, and it was long.\n\nPasted second.\n\nLow water it was.\n\nAnd in.', 'pasted from the end of a part');
  }),
  t.runner.check('Enter makes a paragraph, Backspace joins it again; the empty line between is never stood in', async () => {
    const p = await open(); await p.evaluate(() => at('paragraph here.', 9)); await press(p, 'Enter'); await p.keyboard.type('Now'); equal((await ch(p, 'c1')).slice(0, 27), 'First paragraph\n\nNowhere.\n\n', 'split, without the space');
    await press(p, 'Home', 'Backspace'); equal((await ch(p, 'c1')).slice(0, 26), 'First paragraphNowhere.\n\nS', 'joined'); await press(p, 'End', 'ArrowRight'); equal(await p.evaluate(() => v.state.sliceDoc(v.state.selection.main.head, v.state.selection.main.head + 6)), 'Second', 'one step to the next paragraph');
    await press(p, 'ArrowLeft'); await press(p, 'Delete'); ok((await ch(p, 'c1')).startsWith('First paragraphNowhere.Second'), 'Delete joins too'); await press(p, 'Shift+Enter'); ok((await ch(p, 'c1')).startsWith('First paragraphNowhere.\nSecond'), 'a single break');
  }),
  t.runner.check('Enter in a list goes on with the next item, counts on, and in an empty item comes out of the list', async () => {
    const goes = async (text, at, keys, want, what, last, then = 'After.') => {
      const p = await open(last ? { manuscript: { chapters: [{ n: 1, title: 'One' }] }, texts: { '01': text } } : { manuscript: { chapters: [{ n: 1, title: 'One' }, { n: 2, title: 'Two' }] }, texts: { '01': text, '02': then } }); await p.evaluate(([at]) => window.at(at, at.length), [at]);
      for (const k of keys) await (k === 'Enter' ? press(p, k) : p.keyboard.type(k)); equal((await all(p)).map((x) => x[2]), last ? [want] : [want, then], what); return p;
    };
    await Promise.all([
      goes('He took:', 'He took:', ['Enter', '- bread', 'Enter', 'salt', 'Enter', 'a lamp', 'Enter', 'Enter', 'And no more.'], 'He took:\n\n- bread\n- salt\n- a lamp\n\nAnd no more.', 'a list as you write it'),
      goes('He took:', 'He took:', ['Enter', '1. bread', 'Enter', 'salt', 'Enter', 'Enter', 'No more.'], 'He took:\n\n1. bread\n2. salt\n\nNo more.', 'also where the manuscript ends', true),
      goes('1. one\n\n2. two\n\n3. three\n\nText.', 'one', ['Enter', 'new'], '1. one\n\n2. new\n\n3. two\n\n4. three\n\nText.', 'as far apart as the others, and those below count on').then(async (p) => { await press(p, 'Control+z', 'Control+z', 'Control+z'); equal(await ch(p, 'c1'), '1. one\n\n2. two\n\n3. three\n\nText.', 'and undone'); }),
      goes('1. one\n   - deep\n2. two', 'deep', ['Enter', 'Enter', 'next'], '1. one\n   - deep\n2. next\n3. two', 'one step out'),
      goes('1. one\n   1. deep\n2. two\n   2. low', 'deep', ['Enter', 'x'], '1. one\n   1. deep\n   2. x\n2. two\n   2. low', 'the numbers of another item stay'),
      goes('- one two\n- three', 'one', ['Enter'], '- one\n- two\n- three', 'the words after the caret go along'),
      goes('- one\n- three', 'one', ['Enter', 'Enter', 'Between.'], '- one\n\nBetween.\n\n- three', 'words between two items'),
      goes('- one\n  more', 'more', ['Enter', 'two'], '- one\n  more\n- two', 'after a second line of an item'),
      goes('1986. That was the year.', 'year.', ['Enter', 'Now'], '1986. That was the year.\n\nNow', 'a year begins no list'),
      goes('He took:', 'He took:', ['Enter', '1. bread', 'Enter', 'salt'], 'He took:\n\n1. bread\n2. salt', 'the next chapter begins with a number, and keeps it', false, '2. The Second Day\n\nWe left.'),
      goes('1. one\n   - deep', 'deep', ['Enter', 'Enter', 'two'], '1. one\n   - deep\n2. two', 'also one step out', false, 'It was May\n2. and cold.'),
      goes('- one', 'one', ['Enter', 'two'], '- one\n- two', 'and does not tell how far apart they stand', false, '- other'),
      ...['## Tuesday', '***', 'Then it was May.', '> He wrote:'].map((t) => goes(`1. bread\n${t}\n2. May was cold.`, 'bread', ['Enter', 'salt'], `1. bread\n2. salt\n${t}\n2. May was cold.`, 'no further than the list goes: ' + t)),
      goes('- a\n- b\n\n1. c\n2. d', 'c', ['Enter', 'x'], '- a\n- b\n\n1. c\n2. x\n3. d', 'a list below another'),
      goes('1. one\n\n   More of it.\n\n2. two', 'one', ['Enter', 'x'], '1. one\n\n2. x\n\n   More of it.\n\n3. two', 'past a second paragraph of an item'),
    ]);
  }),
  t.runner.check('the sign of a note stays on the line of its word and its stop, at any width', async () => {
    const p = await open({ manuscript: { chapters: [{ n: 1, title: 'A' }] }, texts: { '01': 'Thoreau keeps accounts the way other people keep a diary.[^1] The nails are there, and the lime.\n\nTwo words, and a mark[^2], then more of it “so he said.”[^3][^4] And on, with *another one.*[^5] The end.\n\n' + 'x'.repeat(160) + '.[^6] After.\n\nA thought beside a word<!-- to myself -->[^3]. Two of them[^a-very-long-name-of-a-note-1][^2]. In *italics[^4]*[^5] too, and a word[^1]b[^2] in two halves.' } });
    await p.addStyleTag({ url: '/ui/css/desk.css' });
    await p.evaluate(() => { const d = document.getElementById('d'), w = document.body.appendChild(Object.assign(document.createElement('div'), { className: 'writing-page' })); w.style.cssText = '--write:20px;--line:32px;--f-you:serif;--f-label:sans-serif;width:900px'; d.style.width = '900px'; w.append(d); });
    const [n, bad] = await signsApart(p); ok(n > 400, n + ' signs seen'); ok(!bad.length, bad.length + ' of ' + n + ', such as ' + bad.slice(0, 4).join(', '));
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
  t.runner.check('wherever the caret is left, what you type next is whole, and no opening breaks', async () => {
    const p = await open(), A = [{ kind: 'chapter', n: 1, title: 'A' }, { kind: 'chapter', n: 2, title: 'B' }], T = { '01': '1234567890', '02': 'Second' };
    const fresh = (doc) => p.evaluate(([o, x]) => { ed.destroy(); window.ed = E.makeEditor({ parent: document.getElementById('d'), doc: M.join(o, x) }); window.v = ed.view; ed.focus(); }, doc), run = (f) => p.evaluate((f) => { v.dispatch(new Function('M', 's', 'return ' + f)(M, v.state)); v.focus(); }, f);
    const type = async (s, want, what) => { await p.keyboard.type(s); equal(await all(p), want, what); ok(await p.evaluate(() => M.sections(v.state).every((s) => s.pos === v.state.doc.lineAt(s.pos).from) && !/[\uE000-\uE0FF]/.test(v.contentDOM.innerText)), what + ': a mark shows'); };
    await fresh([A, T]); await type('Oh ', [['c1', 'Oh A', T['01']], ['c2', 'B', 'Second']], 'newly opened');
    await fresh([A, T]); await p.evaluate(() => v.dispatch({ changes: { from: 0, insert: 'X' }, userEvent: 'input.type' })); equal((await all(p))[0], ['c1', 'XA', T['01']], 'put in at the very beginning');
    await fresh([A, T]); await run('M.remove(s, 0)'); await type('Boom ', [['c2', 'B', 'Boom Second']], 'the chapter you were in was removed');
    await fresh([A, T]); await p.evaluate(() => at('Second', 3)); await run('M.remove(s, 1)'); await type('!', [['c1', 'A', '1234567890!']], 'the last one was removed');
    await fresh([A, T]); await p.evaluate(() => at('Second', 3)); await run('M.replace(s, [{ kind: "chapter", n: 1, title: "A" }], { "01": "Hello" })'); await type('Oh ', [['c1', 'A', 'Oh Hello']], 'other words without your chapter');
    await fresh([A, T]); await p.evaluate(() => at('7890')); await run('M.replace(s, M.structure(s).map((c) => ({ kind: "chapter", ...c })), { "01": "x", "02": "Second" })'); await type('!', [['c1', 'A', 'x!'], ['c2', 'B', 'Second']], 'your chapter is shorter now');
    await fresh([A, T]); await run('M.add(s, -1, "part", 9, "Prelude")'); await type('!', [['p9', 'Prelude!', ''], ['c1', 'A', T['01']], ['c2', 'B', 'Second']], 'a part before everything');
    await fresh([A, T]); await run('M.add(s, -1, "chapter", 9, "Prologue")'); await press(p, 'Enter'); await type('Yes', [['c9', 'Prologue', 'Yes'], ['c1', 'A', T['01']], ['c2', 'B', 'Second']], 'a chapter before everything');
    await fresh([[{ kind: 'part', n: 1, title: 'Only' }], {}]); await press(p, 'Control+a', 'Control+a'); await type('Part', [['p1', 'Part', '']], 'only a part'); await run('M.remove(s, 0)'); equal(await all(p), [], 'and none'); await press(p, 'Control+a');
    equal(await p.evaluate(() => { const u = E.packUndo(v.state); ed.destroy(); window.ed = E.makeEditor({ parent: document.getElementById('d'), doc: M.join([{ kind: 'chapter', n: 1, title: 'A' }], { '01': 'x'.repeat(99) }), undo: u }); window.v = ed.view; return [K.undo(v), all()[0][1]]; }), [false, 'A'], 'a history of other words is dropped');
  }),
  t.runner.check('the caret goes to no line you cannot see: the empty ones after the last words, and a footnote a chapter begins with', async () => {
    const T = { '01': 'One.\n\nTwo.\n', '02': '[^1]: Note.\n\nWords[^1].\n\n\n\n', '03': '[^1]: Only.', '04': 'Last.\n' }, from = { manuscript: { chapters: ['A', 'B', 'C', 'D'].map((title, i) => ({ n: i + 1, title })) }, texts: T }, p = await open(from);
    const put = (f, ...keys) => p.evaluate(([f, from]) => { ed.destroy(); window.ed = E.makeEditor({ parent: document.getElementById('d'), doc: M.join(M.orderOf(from.manuscript), from.texts) }); window.v = ed.view; ed.focus(); new Function(f)(); v.focus(); }, [f, from]).then(() => press(p, ...keys));
    const types = async (what, id, want, f, ...keys) => { await put(f, ...keys); await p.keyboard.type('X'); equal(Object.fromEntries((await all(p)).filter((x, i) => x[2] !== T['0' + (i + 1)] || x[1] !== 'ABCD'[i]).map((x) => [x[0], x[2]])), { [id]: want }, what); };
    await types('to the end of the manuscript', 'c4', 'Last.X\n', 'at("One")', 'Control+End'); await types('and a new paragraph there', 'c4', 'Last.\n\nX\n', 'at("One")', 'Control+End', 'Enter');
    await types('after everything was chosen', 'c1', 'One.\n\nTwo.X\n', 'at("Two")', 'Control+a', 'ArrowRight'); await types('and before it, past the footnote', 'c2', T['02'].replace('Words', 'XWords'), 'at("Words")', 'Control+a', 'ArrowLeft');
    await types('Enter at the name', 'c2', T['02'].replace('Words', 'XWords'), 'at("B\\n")', 'Enter'); await types('a step from the name', 'c2', T['02'].replace('Words', 'XWords'), 'at("B\\n", 1)', 'ArrowRight'); await types('going to the chapter', 'c2', T['02'].replace('Words', 'XWords'), 'v.dispatch({ selection: { anchor: M.section(v.state, 1).body } })');
    await types('Enter where there is only a footnote', 'c3', 'X\n\n[^1]: Only.', 'at("C\\n")', 'Enter'); await put('v.dispatch(M.remove(v.state, 0))'); await p.keyboard.type('X'); equal((await all(p))[0], ['c2', 'B', T['02'].replace('Words', 'XWords')], 'the chapter before was removed');
    await put('at("D\\n"); v.dispatch(M.remove(v.state, 3))'); await p.keyboard.type('X'); equal((await all(p)).at(-1), ['c3', 'CX', '[^1]: Only.'], 'the last one was removed, and before it stands only a footnote');
    const tops = () => p.evaluate(() => [...document.querySelectorAll('.cm-line')].slice(0, 6).map((l) => l.className.replace(/cm-\w+ ?|ed-hidden/g, '').trim() + (l.matches('.ed-hidden') ? ' hidden' : '')).join(', '));
    equal(await tops(), 'ed-opening, ed-p, ed-gap hidden, ed-p ind, ed-gap hidden, ed-opening', 'as it stands'); await put('at("One.", 4)', 'Shift+Enter'); equal(await tops(), 'ed-opening, ed-p, ed-line, ed-gap hidden, ed-p ind, ed-gap hidden', 'the line you have just broken off shows');
    await p.keyboard.type('X'); equal([(await all(p))[0][2], await tops()], ['One.\nX\n\nTwo.\n', 'ed-opening, ed-p, ed-line, ed-gap hidden, ed-p ind, ed-gap hidden'], 'and keeps its place as you type');
  }),
  t.runner.check('after words pasted with their footnote you go on writing after the words, not in the footnote, and what followed them stays in the text', async () => {
    const p = await open({ manuscript: { parts: [{ n: 1, title: 'New' }], chapters: [{ n: 1, title: 'A' }] }, texts: { '01': 'One.\n\nTwo here.' } }), WITH = 'Alpha[^7].\n\n[^7]: Its note.', before = await all(p);
    const paste = async (f, text = WITH) => { await p.evaluate(([f, text]) => { new Function(f)(); v.focus(); v.dispatch(v.state.replaceSelection(text), { userEvent: 'input.paste' }); }, [f, text]); await p.keyboard.type('X'); const now = await all(p); await p.evaluate(() => { while (K.undo(v)); }); return now; };
    equal((await paste('at("One.", 4)'))[0][2], 'One.Alpha[^7].X\n\nTwo here.\n\n[^7]: Its note.', 'at the end of a paragraph'); equal(await all(p), before, 'taken back');
    equal((await paste('at("Two here", 4)'))[0][2], 'One.\n\nTwo Alpha[^7].Xhere.\n\n[^7]: Its note.', 'within one'); equal(await all(p), before, 'taken back');
    const ALONE = 'Alpha.\n\n[^7]: Its note.'; for (const end of ['', '\n']) equal((await paste('at("Two here", 4)', ALONE + end))[0][2], end ? 'One.\n\nTwo Alpha.\n\n[^7]: Its note.\n\nXhere.' : 'One.\n\nTwo Alpha.X\n\n[^7]: Its note.\n\nhere.', 'words of a footnote whose number did not come');
    equal((await paste('const s = M.sectionOf(v.state, "chapter", 1); v.dispatch({ selection: { anchor: s.head, head: s.body + 2 } })', ALONE))[0][2], 'Alpha.X\n\n[^7]: Its note.\n\ne.\n\nTwo here.', 'over the end of a name and the first words'); equal(await all(p), before, 'taken back');
    equal((await paste('v.dispatch({ selection: { anchor: M.sectionOf(v.state, "part", 1).head } })')).at(-1)[2], 'Alpha[^7].X\n\n[^7]: Its note.', 'at the name of a part');
    const q = await open({ manuscript: { chapters: [{ n: 1, title: 'A' }] }, texts: { '01': '[^1]: Opening.\n\nWords here.' } }); await q.evaluate(() => { const i = v.state.doc.toString().indexOf('Words'); v.dispatch({ selection: { anchor: i, head: v.state.doc.length } }); v.focus(); }); await press(q, 'Backspace', 'Backspace', 'Backspace'); await q.keyboard.type('Fresh.'); equal((await all(q))[0][2], '[^1]: Opening.\n\nFresh.', 'an empty line stays below a footnote');
  }),
  t.runner.check('paragraphs pasted at the name of a part without chapters become a chapter of it', async () => {
    const from = { manuscript: { parts: [{ n: 1, title: 'One' }, { n: 2, title: '' }, { n: 3, title: 'Three' }], chapters: [{ n: 1, title: 'A' }, { n: 5, title: 'E', part: 3 }] }, texts: { '01': 'x', '05': 'Old.' } }, TEXT = 'It was a long day, and nobody spoke.\n\nThen it rained.', p = await open(from), before = await all(p);
    const paste = (at, text) => p.evaluate(([at, text]) => { v.dispatch({ selection: { anchor: new Function('return ' + at)() } }); v.focus(); v.dispatch(v.state.replaceSelection(text), { userEvent: 'input.paste' }); return all(); }, [at, text]), undo = async () => { equal(await p.evaluate(() => { K.undo(v); return all(); }), before, 'one undo'); };
    equal(await paste('M.sectionOf(v.state, "part", 1).head', TEXT), [before[0], before[1], ['c6', '', TEXT], ...before.slice(2)], 'a new chapter'); await p.keyboard.type('!'); equal((await all(p))[2][2], TEXT + '!', 'and you are at its end'); await press(p, 'Backspace'); equal((await all(p))[2][2], TEXT, 'the letter gone'); await p.evaluate(() => { while (M.sectionOf(v.state, 'chapter', 6)) K.undo(v); }); equal(await all(p), before, 'and the chapter with it');
    equal(await paste('M.sectionOf(v.state, "part", 2).head', 'The Sea\n\n' + TEXT), [before[0], before[1], ['p2', 'The Sea', ''], ['c6', '', TEXT], ...before.slice(3)], 'its first line names a part without a name'); await undo();
    equal(await paste('M.sectionOf(v.state, "part", 3).head', TEXT), [...before.slice(0, 4), ['c5', 'E', TEXT + '\n\nOld.']], 'a part with a chapter'); await undo();
    equal(await paste('M.sectionOf(v.state, "part", 1).head', ' and\nTwo'), [before[0], ['p1', 'One and Two', ''], ...before.slice(2)], 'a name over two lines stays a name'); await undo();
    const last = await open({ manuscript: { parts: [{ n: 1, title: 'End' }], chapters: [{ n: 1, title: 'A' }] }, texts: { '01': 'x' } }); await last.evaluate((t) => { v.dispatch({ selection: { anchor: M.sectionOf(v.state, 'part', 1).name } }); v.focus(); v.dispatch(v.state.replaceSelection(t), { userEvent: 'input.paste' }); }, TEXT); equal(await all(last), [['c1', 'A', 'x'], ['p1', 'End', ''], ['c2', '', TEXT]], 'the last part of all');
  }),
  t.runner.check('the keys work after a footnote, wherever its words stand', async () => {
    const one = { manuscript: { chapters: [{ n: 1, title: 'A' }, { n: 2, title: 'B' }] }, texts: { '01': 'One[^1].\n\n[^1]: First note.\n[^2]: Second note.\n\nTwo here.', '02': 'Three.' } }, NOTES = '[^1]: First note.\n[^2]: Second note.';
    for (const [key, want] of [['Enter', `One[^1].\n\n${NOTES}\n\n\n\nTwo here.`], ['Shift+Enter', `One[^1].\n\n${NOTES}\n\n\nTwo here.`], ['Backspace', one.texts['01']]]) { const p = await open(one); await p.evaluate(() => at('Two')); await press(p, key); equal(await ch(p, 'c1'), want, key); await p.close(); }
    const p = await open(one); await p.evaluate(() => at('One[^1].', 8)); await press(p, 'Delete'); equal(await ch(p, 'c1'), one.texts['01'], 'Delete takes no footnote'); await p.evaluate(() => at('Two here.', 9)); await press(p, 'Delete', 'Control+i'); await p.keyboard.type('x'); equal(await ch(p, 'c1'), one.texts['01'] + '*x*', 'italics at the end');
    await p.evaluate(() => { v.dispatch({ changes: { from: M.section(v.state, 0).body, to: M.section(v.state, 0).end, insert: 'One[^1].\n\n[^1]: Note.' } }); v.dispatch(M.joinUp(v.state, 1)); v.focus(); }); await press(p, 'Enter'); await p.keyboard.type('Z'); equal(await all(p), [['c1', 'A', 'One[^1].\n\n[^1]: Note.\n\n\n\nZThree.']], 'after a chapter ran on');
  }),
  t.runner.check('footnotes go with their numbers when a chapter is split, and keep apart when two are joined', async () => {
    const p = await open({ manuscript: { chapters: [{ n: 1, title: 'A' }, { n: 2, title: 'B' }] }, texts: { '01': 'One[^1]. Two[^2].\n\n[^1]: First.\n[^2]: Second.', '02': 'Three[^1].\n\n[^1]: Third.' } }), was = await all(p);
    await p.evaluate(() => { at('One[^1].', 8); v.dispatch(M.split(v.state, 9)); }); equal((await all(p)).slice(0, 2).map((x) => x[2].trim()), ['One[^1].\n\n[^1]: First.', 'Two[^2].\n\n[^2]: Second.'], 'split'); await p.evaluate(() => K.undo(v)); equal(await all(p), was, 'one undo');
    await p.evaluate(() => v.dispatch(M.joinUp(v.state, 1))); equal((await all(p))[0][2], 'One[^1]. Two[^2].\n\n[^1]: First.\n[^2]: Second.\n\nThree[^3].\n\n[^3]: Third.', 'joined'); await p.evaluate(() => K.undo(v)); equal(await all(p), was, 'one undo');
  }),
  t.runner.check('paragraphs pasted where the name stands go into the chapter, whole and in order, and one undo takes them back', async () => {
    const P1 = 'The tide was out, and nobody had thought to say so to the men who stood along the wall with their hands in their coats, waiting.', P2 = 'Ada counted them twice.';
    const go = (p, text, at) => p.evaluate(([text, at]) => {
      const { v, M } = window, s = () => M.sectionOf(v.state, 'chapter', 1), seen = () => ({ title: s().title, body: M.bodyOf(v.state, s()), n: M.sections(v.state).length }), before = JSON.stringify(seen());
      if (at === 'empty') v.dispatch({ changes: { from: s().name, to: s().head }, userEvent: 'delete' }); const from = JSON.stringify(seen());
      v.dispatch({ selection: at === 'all' ? { anchor: s().name, head: s().head } : { anchor: s().head } }); v.dispatch(v.state.replaceSelection(text), { userEvent: 'input.paste' });
      const out = { ...seen(), caret: M.bodyOf(v.state, s()).slice(0, v.state.selection.main.head - s().body) }; K.undo(v); out.undone = JSON.stringify(seen()) === from; if (at === 'empty') K.undo(v); out.back = JSON.stringify(seen()) === before; return out;
    }, [text, at]);
    const p = await open(), was = await p.evaluate(() => { const s = M.sectionOf(v.state, 'chapter', 1); return { title: s.title, body: M.bodyOf(v.state, s), n: M.sections(v.state).length }; }), rest = was.body.trim() ? '\n\n' + was.body : was.body, two = P1 + '\n\n' + P2;
    for (const [text, at, title, body] of [
      [two, 'empty', '', two], [two + '\n', 'empty', '', two], [P2 + '\r\n' + P1, 'empty', '', P2 + '\n' + P1], ['Low Water\n\n' + two, 'empty', 'Low Water', two], ['Low Water\n' + P1, 'empty', 'Low Water', P1],
      [two, 'end', was.title, two], ['Low Water\n\n' + P2, 'end', was.title, 'Low Water\n\n' + P2], ['Low Water\n\n' + P2, 'all', 'Low Water', P2], ['Shall I\ncompare thee\nto a summer’s day\nThou art\nmore lovely', 'empty', '', 'Shall I\ncompare thee\nto a summer’s day\nThou art\nmore lovely'],
    ]) { const r = await go(p, text, at); equal(r, { title, body: body + rest, n: was.n, caret: body, undone: true, back: true }, at + ': ' + text.slice(0, 30)); }
    equal((await go(p, 'Low Water\n', 'empty')).title, 'Low Water', 'a name copied with its line break');
  }),
  t.runner.check('what you type or paste over a selection that begins at the very end of a chapter stands there, and one undo gives all of it back', async () => {
    const p = await open(), over = (to, words) => p.evaluate(([to, words]) => { const s = (n) => M.sectionOf(v.state, 'chapter', n), d = v.state.doc.toString(); v.dispatch({ selection: { anchor: s(4).end, head: to === 'body' ? s(1).body : to === 'all' ? s(2).end : d.indexOf(to) + to.length } }); v.focus(); if (words) v.dispatch(v.state.replaceSelection(words), { userEvent: 'input.paste' }); }, [to, words]), undone = async (what) => { await p.evaluate(() => K.undo(v)); equal(await all(p), WAS, what + ', undone'); }, rest = WAS[2][2];
    await over('First'); await p.keyboard.type('N'); equal(await all(p), [['c4', 'Before', 'One line.N'], ['p1', 'The Bench', ''], ['c1', 'Salt', rest.slice(5)], WAS[3]], 'typed'); equal(await p.evaluate(() => v.state.selection.main.head === M.sectionOf(v.state, 'chapter', 4).end), true, 'the caret after it'); await undone('typed');
    await over('First', ' New.\n\nMore.'); equal((await all(p)).map((x) => x[2]), ['One line. New.\n\nMore.', '', rest.slice(5), ''], 'pasted'); await undone('pasted'); await over('body', '!'); equal(await all(p), [['c4', 'Before', 'One line.!'], ...WAS.slice(1)], 'over the name alone, which stays'); await undone('over the name');
    await over('all', '!'); equal(await all(p), [['c4', 'Before', 'One line.!'], ['p1', 'The Bench', ''], ['c1', 'Salt', ''], WAS[3]], 'over whole chapters'); await undone('over whole chapters');
    const q = await open({ manuscript: { chapters: [1, 2, 3].map((n) => ({ n, title: 'T' + n })) }, texts: { '01': 'one', '02': 'two', '03': 'three' } }), whole = (from) => q.evaluate((from) => { const s = (n) => M.sectionOf(v.state, 'chapter', n); v.dispatch({ selection: { anchor: from === 'head' ? s(2).head : s(1).end, head: s(2).end } }); v.dispatch(v.state.replaceSelection('new'), { userEvent: 'input.paste' }); const out = all().map((x) => x.slice(1).join(': ')); K.undo(v); return out; }, from);
    equal([await whole('end'), await whole('head')], [['T1: onenew', 'T2: ', 'T3: three'], ['T1: one', 'T2: new', 'T3: three']], 'to the end of a chapter with another after it');
  }),
  t.runner.check('what you put in place of a selection that begins where a name ends stands there, whole, and nothing is left behind it', async () => {
    const TWO_P = 'The tide was out, and nobody had said so.\n\nAda counted them twice.';
    const go = (p, n, a, b, text, event = 'input.paste') => p.evaluate(([n, a, b, text, event]) => {
      const s = (k, n) => M.sectionOf(v.state, k, n), was = JSON.stringify(all()), spot = { name: () => s('chapter', n).name, head: () => s('chapter', n).head, end: () => s('chapter', n).end, part: () => s('part', 1).head }, where = (x) => typeof x === 'number' ? s('chapter', n).body + x : x === 'name2' ? s('chapter', n).name + 2 : spot[x]();
      const from = where(a), to = where(b); v.dispatch({ selection: { anchor: from, head: to } }); v.dispatch(v.state.replaceSelection(text), { userEvent: event }); const c = all().find((x) => x[0] === 'c' + n), h = v.state.selection.main.head, out = { title: c[1], body: c[2], caret: v.state.sliceDoc(Math.max(0, h - 4), h), n: all().length }; K.undo(v); out.back = JSON.stringify(all()) === was; return out;
    }, [n, a, b, text, event]);
    const p = await open(), rest = ' paragraph here.\n\nSecond *paragraph* here.\n\n***\n\nThird.\n', whole = 'First' + rest;
    for (const [args, want] of [
      [[1, 'head', 5, TWO_P], { title: 'Salt', body: TWO_P + rest, caret: 'ice.' }], [[1, 'head', 5, 'Last'], { title: 'Salt', body: 'Last' + rest, caret: 'Last' }], [[1, 'head', 5, 'X', 'input.type'], { title: 'Salt', body: 'X' + rest, caret: 'X' }],
      [[1, 'part', 'name2', TWO_P], { title: 'lt', body: TWO_P + '\n\n' + whole, caret: 'ice.' }], [[1, 'part', 5, TWO_P], { title: 'Salt', body: TWO_P + '\n\n' + rest, caret: 'ice.' }],
      [[1, 'name', 'end', TWO_P], { title: '', body: TWO_P, caret: 'ice.' }], [[1, 'head', 'end', TWO_P], { title: 'Salt', body: TWO_P, caret: 'ice.' }],
      [[2, 'head', 'head', '\n\nLow Water\n'], { title: 'Low Water', body: '', caret: 'ater' }], [[1, 'name', 'name', 'Low Water\n'], { title: 'Low Water Salt', body: whole }],
      ...['The tide was out, *waiting.*', 'So they say.[^1]', '(He never came.)', '潮が引いていた。'].map((x) => [[2, 'head', 'head', x + '\n\nNobody spoke.'], { title: '', body: x + '\n\nNobody spoke.' }]), [[2, 'head', 'head', 'The House (1890)\n\nNobody spoke.'], { title: 'The House (1890)', body: 'Nobody spoke.' }],
    ]) { const { caret, n, back, ...got } = await go(p, ...args), { caret: c, ...w } = want; equal(got, w, args.slice(0, 3).join(' ') + ': ' + args[3].slice(0, 24)); if (c) ok(caret.endsWith(c), 'the caret after it: ' + caret + ', ' + args.slice(0, 3).join(' ')); ok(back && n === 4, 'one undo, and every chapter stays: ' + args.slice(0, 3).join(' ')); }
    const q = await open({ manuscript: { chapters: [{ n: 1, title: '' }] }, texts: { '01': '' } }); await q.evaluate((x) => v.dispatch({ changes: { from: 0, insert: x }, userEvent: 'input.paste' }), 'Low Water\n\n' + TWO_P); equal(await all(q), [['c1', 'Low Water', TWO_P]], 'at the very beginning');
  }),
  t.runner.check('what a program puts before a name goes into it on one line, and the clipboard and an empty manuscript keep words whole', async () => {
    const p = await open(), odd = '\uE000\uE003\uE011\uE001like a mark'; await p.evaluate(() => v.dispatch({ changes: { from: 0, insert: 'Foo\nBar ' }, userEvent: 'input.paste' })); equal((await all(p))[0], ['c4', 'Foo Bar Before', 'One line.'], 'on one line');
    await p.evaluate(() => { v.dispatch({ changes: { from: M.section(v.state, 0).body, insert: 'a' }, selection: { anchor: 0 } }); v.focus(); }); await p.keyboard.type('Z'); equal((await all(p))[0].slice(1), ['ZFoo Bar Before', 'aOne line.'], 'the caret stands after the mark');
    equal(await p.evaluate((s) => { const d = M.join([{ kind: 'chapter', n: 1, title: 'A' }], { '01': s }); return [M.copied(d.sliceString(d.line(2).from)), M.copied(d.toString())]; }, odd), [odd, 'A\n' + odd], 'copied');
    equal(await p.evaluate(() => { ed.destroy(); window.ed = E.makeEditor({ parent: document.getElementById('d'), doc: M.join([], {}) }); window.v = ed.view; v.dispatch(M.putBack(v.state, { n: 3, title: 'Again', text: 'Body', after: [2] })); return all(); }), [['c3', 'Again', 'Body']], 'put back into nothing');
  }),
  t.runner.check('italics leave headings, quotations, breaks and names as they are; a rule and a note written by hand stay', async () => {
    const p = await open({ manuscript: { chapters: [{ n: 1, title: 'Salt ' }] }, texts: { '01': '# Head\n\n> Quoted\n\n***\n\nEnd' } }); await p.evaluate(() => pick('# Head', 'End')); await press(p, 'Control+i'); const italic = '# *Head*\n\n> *Quoted*\n\n***\n\n*End*'; equal(await ch(p, 'c1'), italic, 'italics');
    for (const [w, off] of [['***', 1], ['# ', 0], ['> ', 0]]) { await p.evaluate(([w, off]) => at(w, off), [w, off]); await press(p, 'Control+i', 'Control+b'); } equal(await ch(p, 'c1'), italic, 'nor is anything put into a break or a sign');
    await p.evaluate(() => { const s = M.section(v.state, 0); v.dispatch({ selection: { anchor: s.head } }); }); await press(p, 'Control+i'); equal((await all(p))[0][1], 'Salt ', 'a name'); await p.evaluate(() => { v.dispatch({ selection: { anchor: v.state.doc.length } }); }); await press(p, 'Shift+Enter'); await p.keyboard.type('---'); ok((await ch(p, 'c1')).endsWith('\n---'), 'a rule'); await press(p, 'Shift+Enter'); await p.keyboard.type('<!-- later -->'); ok((await ch(p, 'c1')).endsWith('<!-- later -->'), 'a note: ' + await ch(p, 'c1'));
  }),
  t.runner.check('Alt with an arrow moves the paragraph you are in, on into the next chapter, with its footnote, and one undo each', async () => {
    const texts = { '01': 'One.\n\nTwo[^1]\nand on.\n\n***\n\n> Three.\n\n[^1]: Note.\n', '02': '', '03': 'Four[^1].\n\n[^1]: Other.' }, p = await open({ manuscript: { parts: [{ n: 1, title: 'P' }], chapters: [{ n: 1, title: 'A' }, { n: 2, title: 'B', part: 1 }, { n: 3, title: 'C', part: 1 }] }, texts }), was = await all(p), now = async () => (await all(p)).filter((x) => x[0][0] === 'c').map((x) => x[2]), N = '\n\n[^1]: Note.\n';
    const here = () => p.evaluate(() => v.state.sliceDoc(v.state.selection.main.from, v.state.selection.main.to || undefined) || v.state.sliceDoc(v.state.selection.main.head, v.state.selection.main.head + 3)), undo = (n) => p.evaluate((n) => { for (let i = 0; i < n; i++) K.undo(v); return all(); }, n);
    await p.evaluate(() => at('and on.', 4)); await press(p, 'Alt+ArrowUp'); equal((await now())[0], 'Two[^1]\nand on.\n\nOne.\n\n***\n\n> Three.' + N, 'up, both its lines'); equal(await here(), 'on.', 'the caret in the same word'); await press(p, 'Alt+ArrowUp'); equal((await now())[0].slice(0, 3), 'Two', 'nothing before the first chapter');
    await press(p, 'Alt+ArrowDown', 'Alt+ArrowDown', 'Alt+ArrowDown'); equal((await now())[0], 'One.\n\n***\n\n> Three.\n\nTwo[^1]\nand on.' + N, 'down, past a break and a quotation'); await press(p, 'Alt+ArrowDown'); equal(await now(), ['One.\n\n***\n\n> Three.\n', 'Two[^1]\nand on.\n\n[^1]: Note.', texts['03']], 'on into an empty chapter'); equal(await here(), 'on.', 'and the caret');
    await press(p, 'Alt+ArrowDown'); equal((await now()).slice(1), ['', 'Two[^2]\nand on.\n\nFour[^1].\n\n[^1]: Other.\n[^2]: Note.'], 'and into the one after it'); await press(p, 'Alt+ArrowDown', 'Alt+ArrowDown'); equal((await now())[2], 'Four[^1].\n\nTwo[^2]\nand on.\n\n[^1]: Other.\n[^2]: Note.', 'to the end, and no further');
    equal(await undo(7), was, 'back, one undo each'); await p.evaluate(() => pick('Two', '***')); await press(p, 'Alt+ArrowUp'); equal((await now())[0], 'Two[^1]\nand on.\n\n***\n\nOne.\n\n> Three.' + N, 'all that is chosen'); equal((await here()).replace(/\s+/g, ' '), 'Two[^1] and on. ***', 'and chosen still'); equal(await undo(1), was, 'back');
    await p.evaluate(() => at('Four')); await press(p, 'Alt+ArrowUp'); equal((await now()).slice(1), ['Four[^1].\n\n[^1]: Other.', ''], 'up into the chapter before'); await press(p, 'Alt+ArrowUp'); equal((await now())[0], texts['01'].trimEnd().replace('[^1]: Note.', 'Four[^2].\n\n[^1]: Note.\n[^2]: Other.'), 'over a part, to the end of that one'); equal(await undo(2), was, 'back');
    // Chosen line by line with Shift and an arrow, the choice ends where the next paragraph begins: that one is not in it.
    await p.evaluate(() => { const t = v.state.doc.toString(), a = t.indexOf('One.'); v.dispatch({ selection: { anchor: a, head: t.indexOf('Two[^1]') } }); }); await press(p, 'Alt+ArrowDown'); equal((await now())[0], 'Two[^1]\nand on.\n\nOne.\n\n***\n\n> Three.' + N, 'only the one that is chosen'); equal(await undo(1), was, 'back');
    await p.evaluate(() => { const t = v.state.doc.toString(); v.dispatch({ selection: { anchor: t.indexOf('One.') + 4, head: t.indexOf('and on.') } }); }); await press(p, 'Alt+ArrowUp', 'Alt+ArrowUp'); equal((await now())[0], 'Two[^1]\nand on.\n\nOne.\n\n***\n\n> Three.' + N, 'nor one it begins at the end of'); equal(await undo(1), was, 'back');
  }),
  t.runner.check('italics, quotes and dashes', async () => {
    const p = await open(); await p.evaluate(() => at('First', 2)); await press(p, 'Control+i'); ok((await ch(p, 'c1')).startsWith('*First* paragraph'), 'the word'); await press(p, 'Control+i'); ok((await ch(p, 'c1')).startsWith('First paragraph'), 'and off');
    equal(await p.evaluate(() => { at('Third'); return document.querySelector('.ed-em')?.textContent; }), 'paragraph', 'signs hidden'); await p.evaluate(() => at('One')); await p.keyboard.type('"Don\'t--" '); ok((await ch(p, 'c4')).startsWith('“Don’t—” One'), 'curled: ' + await ch(p, 'c4'));
  }),
  t.runner.check('a list and a quotation stand as they print, and not a letter of them is changed', async () => {
    const T = 'Before.\n\n- one\n- two\n  - three\n\nAfter.\n\nMore.\n\n1. first\n2. second\n\n# Name\n\n> quoted\n\nIn the year\n1986. Not a list.', p = await open({ manuscript: { chapters: [{ n: 1, title: 'A' }] }, texts: { '01': T } });
    const seen = () => p.evaluate(() => [...document.querySelectorAll('.cm-line:not(.ed-hidden, .ed-opening)')].map((l) => [l.textContent, l.className.replace(/cm-line|cm-activeLine/g, '').trim()].join(' | ')));
    await p.evaluate(() => at('Before.')); const was = await seen();
    equal(was, ['Before. | ed-p', '• one | ed-li apart', '• two | ed-li', '  • three | ed-li deep1', 'After. | ed-p apart', 'More. | ed-p ind', '1. first | ed-li apart', '2. second | ed-li', 'Name | ed-h', 'quoted | ed-q apart', 'In the year | ed-p apart', '1986. Not a list. | ed-line'], 'each line');
    await p.evaluate(() => at('two')); equal((await seen())[2], '- two | ed-li', 'the sign itself, where the caret is'); equal(await ch(p, 'c1'), T, 'the words');
    await press(p, 'Backspace'); equal((await ch(p, 'c1')).slice(0, 19), 'Before.\n\n- one\ntwo\n', 'Backspace before its first letter takes the sign'); await press(p, 'Control+z'); equal(await ch(p, 'c1'), T, 'and one undo gives it back');
  }),
  t.runner.check('a number a paragraph begins with is never taken by a key', async () => {
    const T = 'When was it?\n\n1986. That was the year.\n\n+ 5 degrees.', p = await open({ manuscript: { chapters: [{ n: 1, title: 'A' }] }, texts: { '01': T } }), go = async (words, off, key) => { await p.evaluate(([w, o]) => at(w, o), [words, off]); await press(p, key); const now = await ch(p, 'c1'); await press(p, 'Control+z'); equal(await ch(p, 'c1'), T, 'one undo'); return now; };
    equal(await go('1986', 0, 'Backspace'), 'When was it?1986. That was the year.\n\n+ 5 degrees.', 'Backspace before it'); equal(await go('it?', 3, 'Delete'), 'When was it?1986. That was the year.\n\n+ 5 degrees.', 'Delete above it');
    equal(await go('year.', 5, 'Delete'), 'When was it?\n\n1986. That was the year.+ 5 degrees.', 'nor a plus'); equal(await go('+ 5', 0, 'Backspace'), 'When was it?\n\n1986. That was the year.+ 5 degrees.', 'by either key');
  }),
  t.runner.check('the lines of an item stand under each other, with the caret there or not; what prints as no list shows as none', async () => {
    const long = ' and so it goes on, over the edge of the page and on to a second line, and then perhaps to a third one as well', T = ['Top.', '- alpha' + long + '\n- beta' + long + '\n  - gamma' + long + '\n    - theta' + long + '\n      - iota' + long + '\n\t- kappa' + long + '\n    12. lambda' + long, '7. delta' + long + '\n12. zeta' + long + '\n   eta' + long, '1986. epsilon' + long, 'Low.'].join('\n\n'), p = await open({ manuscript: { chapters: [{ n: 1, title: 'A' }] }, texts: { '01': T } });
    // where the words of the first line begin, and those of the lines under it
    await p.evaluate(() => { document.getElementById('d').className = 'writing-page'; v.requestMeasure(); }); const lefts = (w) => p.evaluate((w) => { const n = document.createTreeWalker(document.querySelector('.cm-content'), 4); while (n.nextNode()) { const i = n.currentNode.data.indexOf(w); if (i < 0) continue; const r = document.createRange(); r.setStart(n.currentNode, i); r.setEnd(n.currentNode, n.currentNode.length); return [...new Set([...r.getClientRects()].filter((x) => x.width > 1).map((x) => Math.round(x.left)))]; } }, w);
    for (const w of ['alpha', 'beta', 'gamma', 'theta', 'iota', 'kappa', 'lambda', 'delta', 'zeta', 'epsilon']) { await p.evaluate(() => at('Top.')); const off = await lefts(w); equal(off.length, 1, w + ' stands in one line with what is under it: ' + off); await p.evaluate((w) => at(w, 2), w); equal(await lefts(w), off, w + ' stays where it is when the caret comes'); }
    const q = await open({ manuscript: { chapters: [{ n: 1, title: 'A' }] }, texts: { '01': '- one\n  goes on\n  and on\nnot this\n\n- - -\n\n    - far in\n\nLow.' } });
    equal(await q.evaluate(() => { at('Low.'); return [...document.querySelectorAll('.cm-line:not(.ed-hidden, .ed-opening)')].map((l) => l.textContent.trim() + ' | ' + l.className.match(/ed-\w+|in-li/g).join(' ')); }), ['• one | ed-li', 'goes on | ed-line in-li', 'and on | ed-line in-li', 'not this | ed-p', '- - - | ed-p', '- far in | ed-p', 'Low. | ed-p'], 'as they print');
  }),
  t.runner.check('the undo history outlives the editor', async () => {
    const p = await open(); await p.evaluate(() => at('One')); await p.keyboard.type('Kept. '); await press(p, 'Control+a', 'Delete');
    equal(await p.evaluate((m) => { const u = JSON.parse(JSON.stringify(E.packUndo(v.state))), doc = v.state.doc; ed.destroy(); window.ed = E.makeEditor({ parent: document.getElementById('d'), doc, undo: u }); window.v = ed.view; while (K.undo(v)); const r = all(); ed.destroy(); window.ed = E.makeEditor({ parent: document.getElementById('d'), doc, undo: { selection: { nothing: 1 }, history: 5 } }); window.v = ed.view; return [r, all().length]; }), [WAS, 4], 'undone after closing; a broken history is dropped');
  }),
  t.runner.check('two hundred thousand words: opens at once and never lags', async () => {
    const book = chapters('w-moby-dick', 130), texts = {}; book.forEach((c, i) => { texts[String(i + 1).padStart(2, '0')] = c.blocks.map((b) => b.text || '').join('\n\n'); });
    const p = await open({ manuscript: { chapters: book.map((c, i) => ({ n: i + 1, title: c.title })) }, texts });
    const r = await p.evaluate(async () => { const N = 60, ms = []; const s = M.sections(v.state)[70]; v.dispatch({ selection: { anchor: s.body }, scrollIntoView: true }); await new Promise((r) => setTimeout(r, 60)); for (let i = 0; i < N; i++) { const a = performance.now(); v.dispatch({ changes: { from: v.state.selection.main.head, insert: 'x' }, selection: { anchor: v.state.selection.main.head + 1 }, userEvent: 'input.type' }); v.contentDOM.offsetHeight; ms.push(performance.now() - a); } ms.sort((a, b) => a - b); const a = performance.now(); v.dispatch(M.move(v.state, 3, 100)); return [M.sections(v.state).length, v.state.doc.length > 1e6, ms[N >> 1], performance.now() - a]; });
    console.log(`  a keystroke ${r[2].toFixed(1)} ms, moving a chapter ${r[3].toFixed(0)} ms`); equal(r.slice(0, 2), [130, true], 'the whole book'); ok(r[2] < 10_000, 'a keystroke took ' + r[2]);
  }),
]);
await t.finish();
