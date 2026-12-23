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
    const both = await run(p, () => { pick('Last', 'Noon.'); return clip('copy'); }); equal(both.split('\n').filter((l) => /\[\^/.test(l)), ['Last[^3].', '[^3]: Third.', 'Dawn[^1].', '[^1]: Early.'], 'over two chapters'); await run(p, () => clip('cut')); await p.keyboard.type('On.'); equal(await run(p, () => all()), { '01': 'One[^1].\n\nThe lamp[^2] was out.\n\nOn.\n\n[^1]: First.\n[^2]: Of the *old* pattern.', '02': '' }, 'the hidden end of the first chapter keeps what its numbers need, and you write on before it'); await run(p, () => K.undo(v)); await back(p, TWO, 'over two chapters');
    await run(p, () => fresh({ '01': 'A[^1].\n\n[^1]: a', '02': 'B[^1] c.\n\n[^1]: b' })); equal(await run(p, () => { pick('A[^1].', 'B[^1]'); return clip('copy'); }), 'A[^1].\n\n[^1]: a\n\nC2\nB[^2]\n\n[^2]: b', 'two chapters that both have a footnote 1');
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
    await run(p, () => { pick('c[^2]'); clip('cut'); }); equal(await one(), ' .', 'a footnote of two paragraphs goes whole');
    await run(p, () => fresh({ '01': 'Two here[^1].\n\nNext.\n\n[^1]: Note.' })); await run(p, () => pick('here[^1]')); await p.keyboard.type('x'); equal(await one(), 'Two x.\n\nNext.', 'typed over'); await back(p, { '01': 'Two here[^1].\n\nNext.\n\n[^1]: Note.' }, 'typed over');
  }),
  t.runner.check('a paragraph moved with its line break, or before a colon, or with a long footnote, lands as it stood', async () => {
    const texts = { '01': 'First para[^1].\n\nSecond para.\n\nThird.\n\n[^1]: words', '02': 'Three reasons[^1]: one, two.\n\nEnd.\n\n[^1]: Long.\n\n    Its second.', '03': '' }, p = await open(texts), move = (a, b, to, end) => run(p, ([a, b, to, end]) => { pick(a, b); const c = clip('cut'); at(to, end); clip('paste', c); const out = all(); K.undo(v); K.undo(v); return [out, all()]; }, [a, b, to, end]);
    equal(await move('First para[^1].\n', 'para[^1].\n', 'Second', false), [{ ...texts, '01': '\nFirst para[^1].\nSecond para.\n\nThird.\n\n[^1]: words' }, texts], 'with one line break'); equal(await move('First', 'para[^1].\n\n', 'Third', false), [{ ...texts, '01': 'Second para.\n\nFirst para[^1].\n\nThird.\n\n[^1]: words' }, texts], 'with the empty line');
    equal(await run(p, () => { pick('First', 'para[^1].\n'); const c = clip('cut'); clip('paste', c); const out = all(); K.undo(v); K.undo(v); return out; }), texts, 'cut and put back');
    equal(await move('Three reasons', 'two.', 'Third.', true), [{ ...texts, '01': 'First para[^1].\n\nSecond para.\n\nThird.Three reasons[^2]: one, two.\n\n[^1]: words\n[^2]: Long.\n\n    Its second.', '02': '\n\nEnd.' }, texts], 'a number before a colon, and a footnote of two paragraphs');
    equal(await run(p, () => { pick('End.', 'Its second.'); clip('cut'); const out = all()['02']; K.undo(v); return out; }), 'Three reasons[^1]: one, two.\n\n\n\n[^1]: Long.\n\n    Its second.', 'chosen to the end of the chapter');
  }),
  t.runner.check('a paragraph dragged with the mouse takes its footnote along', async () => {
    const texts = { '01': 'Low.\n\nThe lamp[^1] was out.\n\nHigh.\n\n[^1]: words' }, p = await open(texts);
    const spot = (words, end) => run(p, ([words, end]) => { const c = v.coordsAtPos(find(words, end)); return [c.left, (c.top + c.bottom) / 2]; }, [words, end]); await run(p, () => pick('The lamp', 'was out.')); const [x, y] = await spot('The lamp', false), [x2, y2] = await spot('High.', true);
    await p.mouse.move(x + 20, y); await p.mouse.down(); await p.mouse.move(x + 40, y + 5, { steps: 4 }); await p.mouse.move(x2 + 2, y2, { steps: 8 }); await p.mouse.up(); await p.waitForFunction(() => all()['01'].includes('High.The')); equal(await run(p, () => all()['01']), 'Low.\n\n\n\nHigh.The lamp[^1] was out.\n\n[^1]: words', 'dragged down'); await back(p, texts, 'the drag');
  }),
  t.runner.check('Markdown from anywhere else: footnotes find their place, and what only looks like one stays as it came', async () => {
    const p = await open({ '01': 'Here.\n\nNext.' }), paste = (text, words, end = true) => run(p, ([text, words, end]) => { fresh({ '01': 'Here.\n\nNext.' }); at(words, end); clip('paste', text); const out = all()['01']; K.undo(v); return [out, all()['01']]; }, [text, words, end]), WAS = 'Here.\n\nNext.';
    for (const [text, words, end, want] of [
      [' A[^x] b[^y].\n\n[^x]: ex\n[^y]: why', 'Here.', true, 'Here. A[^x] b[^y].\n\nNext.\n\n[^x]: ex\n[^y]: why'],
      ['A[^1].\n\n[^1]: one\n\nAfter.\n\n', 'Next.', false, 'Here.\n\nA[^1].\n\nAfter.\n\nNext.\n\n[^1]: one'],
      ['A[^1].\n\n[^1]: one\n', 'Next.', false, 'Here.\n\nA[^1].\nNext.\n\n[^1]: one'],
      ['A[^1].\n\n[^1]: one', 'Next.', true, 'Here.\n\nNext.A[^1].\n\n[^1]: one'],
      ['[^1]: no number', 'Next.', true, 'Here.\n\nNext.[^1]: no number'],
      [' A[^1].\n\n[^1]: one\n\n    and more', 'Next.', true, 'Here.\n\nNext. A[^1].\n\n[^1]: one\n\n    and more'],
      [' A[^1].\n\n[^1]: one\n[^1]: again', 'Next.', true, 'Here.\n\nNext. A[^1].\n\n[^1]: one\n[^1]: again'],
    ]) equal(await paste(text, words, end), [want, WAS], JSON.stringify(text));
  }),
  t.runner.check('four thousand cuts, copies and pastes at random: every number has its own words, once, and undo is exact', async () => {
    const p = await open(), wrong = await run(p, async () => {
      const C = await import('/ui/studio/carry.js'), { EditorState } = await import('/ui/vendor/codemirror/state.js'), show = (st) => M.sections(st).map((s) => M.bodyOf(st, s)).join('\n=====\n'); let seed = 20, clip = '', ops = 0;
      const rnd = (n) => { seed = (seed * 1103515245 + 12345) % 2147483648; return Math.floor(seed / 2147483648 * n); }, some = (l) => l[rnd(l.length)];
      const chapter = (from) => { const ps = [], ns = []; for (let i = rnd(5); i > 0; i--) { let x = 'x' + rnd(99); for (let j = rnd(3); j > 0; j--) { const k = ++from.k; x += ` p${k}[^${ns.length + 1}]` + some(['', ' y', ':', '.']); ns.push(`[^${ns.length + 1}]: w${k}` + (rnd(5) ? '' : `\n\n    more${k}`)); } ps.push(x); } return ps.join('\n\n') + (ns.length ? '\n\n' + ns.join('\n') : ''); };
      const places = (st) => M.sections(st).flatMap((s) => { const b = M.bodyOf(st, s), { notes } = C.apart(b), out = []; for (let i = 0; i <= b.length; i++) if (!notes.some((n) => i >= n.from && i <= n.to) && !(/\S/.test(b[i - 1] || '') && /\S/.test(b[i] || ''))) out.push(s.body + i); return out; });   // between words, where a caret can be
      while (ops < 4000) {
        const from = { k: 0 }, texts = { '01': chapter(from), '02': chapter(from), '03': chapter(from) }; let st = EditorState.create({ doc: M.join([1, 2, 3].map((n) => ({ kind: 'chapter', n, title: 'T' })), texts), extensions: [C.follow, M.manuscript, K.history({ newGroupDelay: 0 })] });
        for (let n = 0; n < 5; n++, ops++) {
          const l = places(st), what = some(['cut', 'copy', 'paste', 'paste', 'delete']), a = some(l), b = what === 'paste' && rnd(3) ? a : some(l), was = show(st); st = st.update({ selection: { anchor: Math.min(a, b), head: Math.max(a, b) } }).state; const r = st.selection.main, chosen = st.sliceDoc(r.from, r.to); if (what === 'paste' && chosen && M.sections(st).some((x) => x.end === r.from)) continue;   // from the very end of a chapter: another matter
          if ((what === 'cut' || what === 'copy') && chosen) clip = C.leaving(chosen, st); if (what === 'copy') continue; st = st.update(st.replaceSelection(what === 'paste' ? clip : ''), { userEvent: what === 'paste' ? 'input.paste' : 'delete.cut' }).state; const now = show(st), n0 = (t) => t.split(/x\d/).length - 1; if (now === was) continue; if (n0(now) !== n0(was) - n0(chosen) + (what === 'paste' ? n0(clip) : 0)) return ['words', what, chosen, clip, was, now];
          for (const s of M.sections(st)) { const body = M.bodyOf(st, s), { notes, shown } = C.apart(body); for (const [, k, id] of body.matchAll(/p(\d+)\[\^(\d+)\]/g)) { const d = notes.filter((x) => x.id === id); if (d.length !== 1 || !new RegExp(`: w${k}(\\n|$)`).test(d[0].text)) return [what, chosen, clip, was, now]; } if (notes.some((x) => !shown.has(x.id))) return ['left over', what, chosen, clip, was, now]; }
          let undone = null; K.undo({ state: st, dispatch: (x) => { undone = x.state; } }); if (!undone || show(undone) !== was) return ['undo', what, chosen, clip, was, now];
        }
      }
      return null;
    }); equal(wrong, null, 'the first that went wrong');
  }),
  t.runner.check('the caret passes a number or a note to self in one step, and the first Backspace or Delete chooses it whole', async () => {
    const texts = { '01': 'Lamp[^12] was<!-- ask Ada about the wick --> out.\n\n[^12]: Words.' }, p = await open(texts), where = () => run(p, () => { const s = v.state.selection.main; return v.state.sliceDoc(s.from, s.to) || v.state.sliceDoc(0, s.head).slice(-4); });
    await run(p, () => at('Lamp', true)); await press(p, 'ArrowRight', 'ArrowRight'); equal(await where(), '12] ', 'one step past the number'); await press(p, 'ArrowLeft', 'ArrowLeft'); equal(await where(), 'Lamp', 'and back');
    await run(p, () => at(' was', true)); await press(p, 'ArrowRight', 'ArrowRight'); equal(await where(), '--> ', 'one step past a note'); await press(p, 'ArrowLeft', 'Backspace'); equal([await where(), await run(p, () => all())], ['<!-- ask Ada about the wick -->', texts], 'the first press chooses it');
    await press(p, 'Backspace'); equal(await run(p, () => all()), { '01': 'Lamp[^12] was out.\n\n[^12]: Words.' }, 'the second takes it'); await back(p, texts, 'the note');
    for (const [key, words] of [['Delete', 'Lamp'], ['Backspace', 'Lamp[^12]']]) { await run(p, (w) => at(w, true), words); await press(p, key); equal([await where(), await run(p, () => all())], ['[^12]', texts], key + ' once'); await press(p, key); equal(await run(p, () => all()), { '01': 'Lamp was<!-- ask Ada about the wick --> out.' }, key + ' twice'); await back(p, texts, key); }
  }),
  t.runner.check('a scene goes to another chapter with one break and its footnotes; what another scene shows as well stays there too', async () => {
    const A = 'Dawn[^1].\n\n***\n\nNoon[^2], as said[^1].\n\nLate.\n\n***\n\nDusk.\n\n[^1]: One.\n[^2]: Two.', B = 'Sea[^1].\n\n[^1]: Salt.', p = await open({ '01': A, '02': B, '03': '', '04': 'x' }); await run(p, async () => { window.C = await import('/ui/studio/carry.js'); });
    const go = (from, i, to, at) => run(p, ([from, i, to, at]) => { const s = M.sectionOf(v.state, 'chapter', from), was = JSON.stringify(all()), t = C.carryScene(v.state, s, i, M.sectionOf(v.state, 'chapter', to), at); if (!t) return null; v.dispatch(t); const out = all(), l = v.state.doc.lineAt(caret()).text; K.undo(v); return [out['0' + from], out['0' + to], l, JSON.stringify(all()) === was]; }, [from, i, to, at]);
    equal(await go(1, 1, 2, 0), ['Dawn[^1].\n\n***\n\nDusk.\n\n[^1]: One.', 'Noon[^2], as said[^3].\n\nLate.\n\n***\n\nSea[^1].\n\n[^1]: Salt.\n[^3]: One.\n[^2]: Two.', 'Noon[^2], as said[^3].', true], 'from the middle to the front');
    equal(await go(1, 2, 2, 1), ['Dawn[^1].\n\n***\n\nNoon[^2], as said[^1].\n\nLate.\n\n[^1]: One.\n[^2]: Two.', 'Sea[^1].\n\n***\n\nDusk.\n\n[^1]: Salt.', 'Dusk.', true], 'the last to the end');
    equal(await go(1, 0, 3, 0), ['Noon[^2], as said[^1].\n\nLate.\n\n***\n\nDusk.\n\n[^1]: One.\n[^2]: Two.', 'Dawn[^1].\n\n[^1]: One.', 'Dawn[^1].', true], 'the first into an empty chapter');
    equal(await go(2, 0, 4, 1), ['', 'x\n\n***\n\nSea[^1].\n\n[^1]: Salt.', 'Sea[^1].', true], 'the only one, and a chapter without words stays'); equal(await go(1, 1, 1, 0), null, 'not to its own');
    await run(p, () => fresh({ '01': 'A[^1].\n\n[^1]: a\n***\n\nB.', '02': 'C.' })); equal((await go(1, 0, 2, 1)).slice(0, 2), ['B.', 'C.\n\n***\n\nA[^1].\n\n[^1]: a'], 'a footnote with a break right under it goes along'); equal((await go(1, 1, 2, 1)).slice(0, 2), ['A[^1].\n\n[^1]: a', 'C.\n\n***\n\nB.'], 'and stays when the scene below it goes');
    await run(p, () => fresh({ '01': 'A[^1].\n\n***\n\nM.\n\n[^1]: a\nB.', '02': 'C.' })); equal((await go(1, 1, 2, 1)).slice(0, 2), ['A[^1].\n\n[^1]: a', 'C.\n\n***\n\nM.\n\n[^1]: a\nB.'], 'one that nobody can tell from the words under it is there twice, and not gone');
    await run(p, () => fresh({ '01': 'A[^1].\n\n[^1]: a\n\n#\n\nB[^2].\n\n[^2]: b\n\n    more b', '02': 'C.' })); equal((await go(1, 1, 2, 1)).slice(0, 2), ['A[^1].\n\n[^1]: a', 'C.\n\n#\n\nB[^2].\n\n[^2]: b\n\n    more b'], 'footnotes that stand between scenes, and one of two paragraphs'); equal(await run(p, () => M.scenes(v.state, M.section(v.state, 0)).length), 2, 'the second paragraph of a footnote is no scene');
  }),
]);
await t.finish();
