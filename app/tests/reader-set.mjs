// How a book's text is set: nothing added to it, every place in it found again. Runs the modules in a real page.
import { openReader, equal } from './helpers/reader.mjs';

const t = await openReader(['w-divine-comedy-longfellow-s-translation-complete', 'w-moby-dick']);
const p = await t.page('#reader/t-moby-dick-42');
const check = (name, fn, want) => t.runner.check(name, async () => equal(await p.evaluate(fn), want, name));

await check('words are broken only where the language allows, and nothing is lost', async () => {
  const { hyphenatorFor, SHY } = await import('/ui/reader/hyphenate.js'); const hy = await hyphenatorFor('en'), s = 'An extraordinary consideration; Ahab, Nantucketer, hyphenation, water. The considerable';
  const soft = hy.soften(s); return [soft.replaceAll(SHY, '') === s, soft.replaceAll(SHY, '-').split(' ')];
}, [true, ['An', 'ex-tra-or-di-nary', 'con-sid-er-a-tion;', 'Ahab,', 'Nantucketer,', 'hy-phen-ation,', 'water.', 'The', 'considerable']]);

await check('a language without patterns is left whole', async () => { const { hyphenatorFor } = await import('/ui/reader/hyphenate.js'); return (await hyphenatorFor('fi')).soften('kirjastonhoitaja'); }, 'kirjastonhoitaja');

await check('every offset in every kind of block goes to the page and back', async () => {
  const { setBlock } = await import('/ui/reader/set.js'), { offsetAt, rangeOf } = await import('/ui/reader/offsets.js'), { hyphenatorFor } = await import('/ui/reader/hyphenate.js');
  const soften = (await hyphenatorFor('en')).soften, bad = [];
  const blocks = [
    { id: 'a', kind: 'p', text: 'Considerable extraordinary consideration of the hyphenation.', em: [[3, 20]], strong: [[10, 30]], refs: [{ at: 26, id: 'f', mark: '*' }] },
    { id: 'b', kind: 'verse', lines: [{ text: 'Midway upon the journey of our life', indent: 0 }, { text: 'I found myself within a forest dark,', indent: 1 }] },
    { id: 'c', kind: 'speech', speaker: 'Socrates', text: 'Where do you come from, Phaedrus my friend?' },
    { id: 'd', kind: 'letter', dateline: 'London', salutation: 'Dear Sir,', text: 'First paragraph here.\nSecond paragraph here.', signature: 'J.' },
    { id: 'e', kind: 'p', text: 'A text with its own soft\u00ADhyphen\u00ADated words, counted.' },
    { id: 'g', kind: 'p', text: 'שלום considerable 😀 extraordinary' },
  ];
  for (const b of blocks) for (const marks of [[], [{ id: 'm', start: 5, end: 17, note: 'x' }, { id: 'n', start: 12, end: 25 }]]) {
    const el = setBlock(b, { soften, marks, n: 7 }); document.body.append(el); const s = el._text;
    for (let i = 0; i < s.length; i++) { const r = rangeOf(el, i, i + 1); if (offsetAt(el, r.startContainer, r.startOffset) !== i || (s[i] !== '\n' && r.toString().replaceAll(s.includes('\u00AD') ? '\u0000' : '\u00AD', '') !== s[i])) bad.push([b.id, i, r.toString()]); }
    el.remove();
  }
  return bad.slice(0, 5);
}, []);

await check('finding: plain typing finds curly quotes, accents, dashes and broken lines', async () => {
  const { pattern } = await import('/ui/reader/book.js'); const f = (q, s) => [...s.matchAll(pattern(q))].map((m) => m[0]);
  return [f("don't", 'I don’t'), f('cafe', 'the Café'), f('mast-head', 'the mast–head'), f('a b', 'a\nb'), f('c++ (x)', 'in C++ (x)'), pattern('   ')];
}, [['don’t'], ['Café'], ['mast–head'], ['a\nb'], ['C++ (x)'], null]);

await t.runner.check('no words of a chapter are changed, prose or verse', async () => {
  for (const id of ['t-moby-dick-42', 't-divine-comedy-longfellow-s-translation-complete-3']) {
    const diff = await p.evaluate(async (id) => {
      const A = window.AX.A, { runs } = await import('/ui/reader/offsets.js'), { setBlock } = await import('/ui/reader/set.js'), { hyphenatorFor } = await import('/ui/reader/hyphenate.js'), soften = (await hyphenatorFor('en')).soften;
      return A.get(id).blocks.filter((b) => { const el = setBlock(b, { soften, n: 1 }), want = b.lines ? b.lines.map((l) => l.text ?? l).join('\n') : b.text, r = runs(el); return r.length !== want.length || r.list.map((x) => x.node.data).join('').replaceAll('\u00AD', '') !== want.replaceAll('\n', ''); }).map((b) => b.id);
    }, id);
    equal(diff, [], id);
  }
});
await t.finish();
