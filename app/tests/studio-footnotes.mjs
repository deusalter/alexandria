// A footnote in the Studio stays whole and goes where its number goes: cut, copied, dragged, pasted and deleted. No word
// of a footnote is lost on the way, none is left behind out of sight, and one undo takes any of it back.
import { openBare, equal, ok } from './helpers/bare.mjs';

const t = await openBare(['css/shell.css', 'css/scale.css']);
const TWO = { '01': 'One[^1].\n\nThe lamp[^2] was out.\n\nLast[^3].\n\n[^1]: First.\n[^2]: Of the *old* pattern.\n[^3]: Third.', '02': 'Dawn[^1].\n\nNoon.\n\n[^1]: Early.' };
const open = async (texts = TWO) => {
  const p = await t.page({ body: '<div id="d" style="width:700px;height:600px;overflow:auto"></div>' });
  await p.evaluate(async (texts) => {
    window.M = await import('/ui/studio/text.js'); window.E = await import('/ui/studio/editor.js'); window.K = await import('/ui/vendor/codemirror/commands.js');
    window.fresh = (texts) => { window.ed?.destroy(); window.ed = E.makeEditor({ parent: document.getElementById('d'), doc: M.join(Object.keys(texts).map((k) => ({ kind: 'chapter', n: +k, title: 'C' + +k })), texts) }); window.v = ed.view; v.focus(); };
    window.all = () => Object.fromEntries(M.sections(v.state).map((s) => ['0' + s.n, M.bodyOf(v.state, s)]));
    window.find = (words, end) => { const i = v.state.doc.toString().indexOf(words); if (i < 0) throw new Error('not there: ' + words); return end ? i + words.length : i; };
    window.at = (words, end = false) => v.dispatch({ selection: { anchor: find(words, end) } }); window.pick = (a, b = a) => v.dispatch({ selection: { anchor: find(a), head: find(b, true) } });
    window.clip = (type, text) => { const c = new DataTransfer(); if (text != null) c.setData('text/plain', text); v.contentDOM.dispatchEvent(new ClipboardEvent(type, { clipboardData: c, bubbles: true, cancelable: true })); return c.getData('text/plain'); };
    window.caret = () => v.state.selection.main.head; fresh(texts);
  }, texts); return p;
};
const run = (p, f, arg) => p.evaluate(f, arg), press = async (p, ...k) => { for (const x of k) await p.keyboard.press(x); };
const back = async (p, was, what, n = 1) => equal(await run(p, (n) => { for (let i = 0; i < n; i++) K.undo(v); return all(); }, n), was, what + ', and back');

await Promise.all([
  t.runner.check('cut from one chapter and pasted into another, a paragraph brings its footnote and leaves nothing behind', async () => {
    const p = await open(); const cut = await run(p, () => { pick('The lamp', 'was out.'); return clip('cut'); });
    equal(cut, 'The lamp[^2] was out.\n\n[^2]: Of the *old* pattern.', 'what is in the clipboard'); equal((await run(p, () => all()))['01'], 'One[^1].\n\n\n\nLast[^3].\n\n[^1]: First.\n[^3]: Third.', 'the chapter it left');
    const now = await run(p, (cut) => { at('Noon.', true); K.insertNewlineAndIndent(v); clip('paste', cut); return all()['02']; }, cut); equal(now, 'Dawn[^1].\n\nNoon.\nThe lamp[^2] was out.\n\n[^1]: Early.\n[^2]: Of the *old* pattern.', 'the chapter it came to');
    equal(await run(p, () => v.state.sliceDoc(caret() - 8, caret())), 'was out.', 'the caret stands after the words'); await back(p, TWO, 'all three', 3);
  }),
  t.runner.check('a number that is taken already gets another one, and each keeps its own words', async () => {
    const p = await open(), cut = await run(p, () => { pick('One[^1].'); return clip('cut'); });
    equal(await run(p, (cut) => { at('Noon.', true); clip('paste', ' ' + cut); return all(); }, cut), { '01': '\n\nThe lamp[^2] was out.\n\nLast[^3].\n\n[^2]: Of the *old* pattern.\n[^3]: Third.', '02': 'Dawn[^1].\n\nNoon. One[^2].\n\n[^1]: Early.\n[^2]: First.' }, 'moved'); await back(p, TWO, 'both', 2);
    const both = await run(p, () => { pick('Last', 'Noon.'); return clip('copy'); }); equal(both.split('\n').filter((l) => /\[\^/.test(l)), ['Last[^3].', '[^3]: Third.', 'Dawn[^1].', '[^1]: Early.'], 'over two chapters'); await run(p, () => clip('cut')); await p.keyboard.type('On.'); equal(await run(p, () => all()), { '01': 'One[^1].\n\nThe lamp[^2] was out.\n\nOn.\n\n[^1]: First.\n[^2]: Of the *old* pattern.', '02': '\n' }, 'the hidden end of the first chapter keeps what its numbers need, and you write on before it'); await run(p, () => K.undo(v)); await back(p, TWO, 'over two chapters');
    await run(p, () => fresh({ '01': 'A[^1].\n\n[^1]: a', '02': 'B[^1] c.\n\n[^1]: b' })); equal(await run(p, () => { pick('A[^1].', 'B[^1]'); return clip('copy'); }), 'A[^1].\n\n[^1]: a\nC2\nB[^2]\n\n[^2]: b', 'two chapters that both have a footnote 1');
  }),
  t.runner.check('copied within its chapter it is a second footnote; dragged, the same one', async () => {
    const p = await open(), copy = await run(p, () => { pick('One[^1].'); return clip('copy'); });
    equal((await run(p, (copy) => { at('was out.', true); clip('paste', ' ' + copy); return all(); }, copy))['01'], 'One[^1].\n\nThe lamp[^2] was out. One[^4].\n\nLast[^3].\n\n[^1]: First.\n[^2]: Of the *old* pattern.\n[^3]: Third.\n[^4]: First.', 'copied'); await back(p, TWO, 'the copy');
    const drag = (to) => run(p, (to) => { pick('The lamp[^2]'); const { from, to: end } = v.state.selection.main, text = v.state.facet(E2.clipboardOutputFilter).reduce((s, f) => f(s, v.state), v.state.sliceDoc(from, end)), pos = find(to, true); v.dispatch({ changes: [{ from, to: end }, { from: pos, insert: text }], userEvent: 'move.drop' }); return all(); }, to);
    await run(p, async () => { window.E2 = (await import('/ui/vendor/codemirror/view.js')).EditorView; }); equal((await drag('Last[^3].'))['01'], 'One[^1].\n\n was out.\n\nLast[^3].The lamp[^2]\n\n[^1]: First.\n[^2]: Of the *old* pattern.\n[^3]: Third.', 'dragged within the chapter'); await back(p, TWO, 'the drag');
    equal(await drag('Noon.'), { '01': 'One[^1].\n\n was out.\n\nLast[^3].\n\n[^1]: First.\n[^3]: Third.', '02': 'Dawn[^1].\n\nNoon.The lamp[^2]\n\n[^1]: Early.\n[^2]: Of the *old* pattern.' }, 'dragged into another'); await back(p, TWO, 'that drag');
  }),
  t.runner.check('the words go with the last number that shows them, not before, and never when anything of them would be lost', async () => {
    const p = await open({ '01': 'A[^1] b[^1] c[^2].\n\n[^1]: Twice.\n[^2]: Long.\n\n    Its second paragraph.' }), one = () => run(p, () => all()['01']);
    await run(p, () => { pick('A[^1]'); clip('cut'); }); ok((await one()).includes('[^1]: Twice.'), 'another number still shows them'); await run(p, () => { pick(' b[^1]'); clip('cut'); }); ok(!(await one()).includes('Twice.'), 'the last one is gone');
    await run(p, () => { pick('c[^2]'); clip('cut'); }); ok((await one()).includes('[^2]: Long.\n\n    Its second paragraph.'), 'a footnote of two paragraphs stays');
    await run(p, () => fresh({ '01': 'Two here[^1].\n\nNext.\n\n[^1]: Note.' })); await run(p, () => pick('here[^1]')); await p.keyboard.type('x'); equal(await one(), 'Two x.\n\nNext.\n', 'typed over'); await back(p, { '01': 'Two here[^1].\n\nNext.\n\n[^1]: Note.' }, 'typed over');
  }),
  t.runner.check('Markdown from anywhere else: footnotes find their place, and what only looks like one stays as it came', async () => {
    const p = await open({ '01': 'Here.\n\nNext.' }), paste = (text, words, end = true) => run(p, ([text, words, end]) => { fresh({ '01': 'Here.\n\nNext.' }); at(words, end); clip('paste', text); const out = all()['01']; K.undo(v); return [out, all()['01']]; }, [text, words, end]), WAS = 'Here.\n\nNext.';
    for (const [text, words, end, want] of [
      [' A[^x] b[^y].\n\n[^x]: ex\n[^y]: why', 'Here.', true, 'Here. A[^x] b[^y].\n\nNext.\n\n[^x]: ex\n[^y]: why'],
      ['A[^1].\n\n[^1]: one\n\nAfter.\n\n', 'Next.', false, 'Here.\n\nA[^1].\n\n\nAfter.\n\nNext.\n\n[^1]: one'],
      ['A[^1].\n\n[^1]: one\n', 'Next.', false, 'Here.\n\nA[^1].\nNext.\n\n[^1]: one'],
      ['A[^1].\n\n[^1]: one', 'Next.', true, 'Here.\n\nNext.A[^1].\n\n[^1]: one'],
      ['[^1]: no number', 'Next.', true, 'Here.\n\nNext.[^1]: no number'],
      [' A[^1].\n\n[^1]: one\n\n    and more', 'Next.', true, 'Here.\n\nNext. A[^1].\n\n[^1]: one\n\n    and more'],
      [' A[^1].\n\n[^1]: one\n[^1]: again', 'Next.', true, 'Here.\n\nNext. A[^1].\n\n[^1]: one\n[^1]: again'],
    ]) equal(await paste(text, words, end), [want, WAS], JSON.stringify(text));
  }),
  t.runner.check('the caret passes a number or a note to self in one step, and the first Backspace or Delete chooses it whole', async () => {
    const texts = { '01': 'Lamp[^12] was<!-- ask Ada about the wick --> out.\n\n[^12]: Words.' }, p = await open(texts), where = () => run(p, () => { const s = v.state.selection.main; return v.state.sliceDoc(s.from, s.to) || v.state.sliceDoc(0, s.head).slice(-4); });
    await run(p, () => at('Lamp', true)); await press(p, 'ArrowRight', 'ArrowRight'); equal(await where(), '12] ', 'one step past the number'); await press(p, 'ArrowLeft', 'ArrowLeft'); equal(await where(), 'Lamp', 'and back');
    await run(p, () => at(' was', true)); await press(p, 'ArrowRight', 'ArrowRight'); equal(await where(), '--> ', 'one step past a note'); await press(p, 'ArrowLeft', 'Backspace'); equal([await where(), await run(p, () => all())], ['<!-- ask Ada about the wick -->', texts], 'the first press chooses it');
    await press(p, 'Backspace'); equal(await run(p, () => all()), { '01': 'Lamp[^12] was out.\n\n[^12]: Words.' }, 'the second takes it'); await back(p, texts, 'the note');
    for (const [key, words] of [['Delete', 'Lamp'], ['Backspace', 'Lamp[^12]']]) { await run(p, (w) => at(w, true), words); await press(p, key); equal([await where(), await run(p, () => all())], ['[^12]', texts], key + ' once'); await press(p, key); equal(await run(p, () => all()), { '01': 'Lamp was<!-- ask Ada about the wick --> out.\n' }, key + ' twice'); await back(p, texts, key); }
  }),
  t.runner.check('a scene goes to another chapter with one break and its footnotes; what another scene shows as well stays there too', async () => {
    const A = 'Dawn[^1].\n\n***\n\nNoon[^2], as said[^1].\n\nLate.\n\n***\n\nDusk.\n\n[^1]: One.\n[^2]: Two.', B = 'Sea[^1].\n\n[^1]: Salt.', p = await open({ '01': A, '02': B, '03': '', '04': 'x' }); await run(p, async () => { window.C = await import('/ui/studio/carry.js'); });
    const go = (from, i, to, at) => run(p, ([from, i, to, at]) => { const s = M.sectionOf(v.state, 'chapter', from), was = JSON.stringify(all()), t = C.carryScene(v.state, s, i, M.sectionOf(v.state, 'chapter', to), at); if (!t) return null; v.dispatch(t); const out = all(), l = v.state.doc.lineAt(caret()).text; K.undo(v); return [out['0' + from], out['0' + to], l, JSON.stringify(all()) === was]; }, [from, i, to, at]);
    equal(await go(1, 1, 2, 0), ['Dawn[^1].\n\n***\n\nDusk.\n\n[^1]: One.', 'Noon[^2], as said[^3].\n\nLate.\n\n***\n\nSea[^1].\n\n[^1]: Salt.\n[^3]: One.\n[^2]: Two.', 'Noon[^2], as said[^3].', true], 'from the middle to the front');
    equal(await go(1, 2, 2, 1), ['Dawn[^1].\n\n***\n\nNoon[^2], as said[^1].\n\nLate.\n\n[^1]: One.\n[^2]: Two.', 'Sea[^1].\n\n***\n\nDusk.\n\n[^1]: Salt.', 'Dusk.', true], 'the last to the end');
    equal(await go(1, 0, 3, 0), ['Noon[^2], as said[^1].\n\nLate.\n\n***\n\nDusk.\n\n[^1]: One.\n[^2]: Two.', 'Dawn[^1].\n\n[^1]: One.', 'Dawn[^1].', true], 'the first into an empty chapter');
    equal(await go(2, 0, 4, 1), ['\n', 'x\n\n***\n\nSea[^1].\n\n[^1]: Salt.', 'Sea[^1].', true], 'the only one, and a chapter without words stays'); equal(await go(1, 1, 1, 0), null, 'not to its own');
    await run(p, () => fresh({ '01': 'A[^1].\n\n[^1]: a\n\n#\n\nB[^2].\n\n[^2]: b\n\n    more b', '02': 'C.' })); equal((await go(1, 1, 2, 1)).slice(0, 2), ['A[^1].\n\n[^1]: a', 'C.\n\n#\n\nB[^2].\n\n[^2]: b\n\n    more b'], 'footnotes that stand between scenes, and one of two paragraphs');
  }),
]);
await t.finish();
