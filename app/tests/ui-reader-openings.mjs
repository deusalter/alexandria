// Where a chapter begins, on pages that turn; how a play is set; and a title in signs as wide as they are high.
import fs from 'node:fs';
import path from 'node:path';
import { openReader, equal, ok } from './helpers/reader.mjs';

const BOOK = 'w-heart-of-darkness', t = await openReader([BOOK, 'w-leaves-of-grass']);
/** A small book beside it: its blocks say what they are. */
function book(id, title, language, chapters) {
  const to = path.join(t.dir, 'books', 'w-' + id); fs.mkdirSync(path.join(to, 'text'), { recursive: true });
  const ids = chapters.map((_, i) => `t-${id}-${i + 1}`);
  fs.writeFileSync(path.join(to, 'meta.json'), JSON.stringify({ id: 'w-' + id, title, author: 'A. Writer', language, dir: 'ltr', kind: 'novel', acquired: '2026-01-02', status: 'unread', progress: 0, textIds: ids }));
  chapters.forEach(([name, blocks], i) => fs.writeFileSync(path.join(to, 'text', `00${i + 1}.json`), JSON.stringify({ id: ids[i], workId: 'w-' + id, n: i + 1, title: name, lang: language, blocks: blocks.map((b, n) => ({ id: `${ids[i]}:${n + 1}`, n: n + 1, kind: 'p', ...(typeof b === 'string' ? { text: b } : b) })), footnotes: [] })));
}
const says = (name, text) => ({ text: `${name}. ${text}`, sc: [[0, name.length + 1]] }), long = 'The wind had gone down with the sun and nobody on the quay said a word about the boat. '.repeat(4).trim();
const verse = (n) => ({ kind: 'verse', lines: Array.from({ length: n }, (_, i) => ({ n: i + 1, text: `Person number ${i + 1}` })), text: Array.from({ length: n }, (_, i) => `Person number ${i + 1}`).join('\n') });
book('quay', 'An Evening on the Quay at Low Water', 'en', [
  ['The Persons', ['THE PERSONS IN THE PLAY', verse(10)]],
  ['Act I', ['A quay. Evening.', '[Enter Anna and Tom, with a rope.]', says('Anna', long), says('Tom', 'Yes.'), says('Anna', 'Then hold it.'), says('Tom', long), 'ANNA. It is wet.', says('Tom', 'It is a rope.'), says('Anna', '(quietly) So it is.')]],
  ['Act II', [says('Tom de Vries', long), ...['Yes.', 'No.', 'Now.', 'Then.', 'So.', 'Go.'].map((x, i) => ({ text: `${i % 2 ? 'Anna' : 'Tom de Vries'}. ${x}`, strong: [[0, i % 2 ? 5 : 13]] }))]],
  ['A letter', [long, 'Mr. Smith. He was late.', long, long, 'Then she left.', long, 'No. She stayed.', long]]]);
book('seishun', '坊っちゃん', 'ja', [['一', ['親譲りの無鉄砲で小供の時から損ばかりしている。'.repeat(20)]]]);
await t.restart();

await t.runner.check('in a play each speech hangs from its name, and directions stand in; prose stays prose', async () => {
  const p = await t.page('#reader/t-quay-2'), got = await p.locator('.book[data-text="t-quay-2"] p.blk').evaluateAll((all) => all.map((el) => (el.matches('.speech') ? 's' : el.matches('.stage') ? 'd' : '-') + (parseFloat(getComputedStyle(el).textIndent) < 0 ? '<' : '')));
  equal(got, ['-', 'd', 's<', 's<', 's<', 's<', 's<', 's<', 's<']);
  const q = await t.page('#reader/t-quay-3'); equal(await q.locator('.book[data-text="t-quay-3"] p.blk').evaluateAll((all) => all.map((el) => el.matches('.speech') && parseFloat(getComputedStyle(el).textIndent) < 0)), Array(7).fill(true), 'also the first of a scene, a name of three words, and names in bold'); await q.close();
  equal(await p.evaluate(async () => { const { markPlay } = await import('/ui/reader/set.js'); return markPlay(['Ebb', 'Fathom', 'Gale', 'Halyard', 'Jib', 'Keel', 'Leeward'].map((w) => [{ kind: 'p', text: w + '. A word of the sea.', strong: [[0, w.length + 1]] }, document.createElement('p')])); }), false, 'a list of words');
  equal(await p.evaluate(async () => { const { markPlay } = await import('/ui/reader/set.js'); const el = () => document.createElement('p'), b = (text) => [{ kind: 'p', text }, el()]; return markPlay([b('Mr. Smith. He was late.'), ...Array.from({ length: 9 }, (_, i) => b('No. She stayed. ' + i))]); }), false, 'prose'); await p.close();
});
await t.runner.check('a line of verse that was cut where its book was typed in is one line again, and every letter keeps its place', async () => {
  const p = await t.page('#reader/t-leaves-of-grass-16'), got = await p.evaluate(async () => {
    const { rangeOf, offsetAt } = await import('/ui/reader/offsets.js'), el = document.querySelector('.book[data-text="t-leaves-of-grass-16"] .stanza'), text = el._text, off = [];
    for (let i = 0; i < text.length; i++) if (text[i] !== '\n') { const r = rangeOf(el, i, i + 1); if (r.toString() !== text[i] || offsetAt(el, r.startContainer, r.startOffset) !== i) off.push(i); }
    const s = getSelection(); s.selectAllChildren(el.querySelectorAll('.line')[3]); return { typed: text.split('\n').length, drawn: el.querySelectorAll('.line').length, off, line: s.toString().trim() };
  });
  equal(got, { typed: 12, drawn: 8, off: [], line: 'Finding my occupation, poverty, notoriety, foibles, crimes, less important than I thought,' }); await p.close();
});
await t.runner.check('what a poet set in stays a line of its own', async () => {
  const p = await t.page('#reader/' + BOOK.replace('w-', 't-') + '-1'); equal(await p.evaluate(async () => {
    const { cutVerse } = await import('/ui/reader/set.js'), verse = (...l) => ({ kind: 'verse', lines: l.map((x) => ({ text: x.trim(), indent: x.startsWith(' ') ? 1 : 0 })) });
    return [cutVerse([verse('How doth the little crocodile', '  Improve his shining tail,', 'And pour the waters of the Nile', '  on every golden scale!')]), cutVerse([verse('no line here', '  is long', 'and this one, which is as long as a line that somebody had to cut would be,', '  goes on', 'as does', '  this')])];
  }), [false, false]); await p.close();
});
await t.runner.check('a title of five wide signs is on one line, in every theme, however narrow its letters are', async () => {
  await t.together(['mordant', 'zwischenraum', 'selvedge', 'proof', 'glossa', 'tacet'].flatMap((theme) => [[1280, 800], [1920, 1080]].map(([w, h]) => async () => {
    const p = await t.page('#reader/t-seishun-1', { w, h, query: `?theme=${theme}` }), lines = await p.locator('.book-title').evaluate((el) => { return [Math.round(el.getBoundingClientRect().height / parseFloat(getComputedStyle(el).lineHeight)), el.scrollWidth - el.clientWidth]; });
    equal(lines, [1, 0], `${theme} ${w}`); await p.close();
  })));
});
await t.runner.check('on pages that turn no opening holds only names, and no large letter is cut in two', async () => {
  const set = await t.page('#reader/t-quay-1'); await set.evaluate(() => AX.store.set('type', { turned: true, size: 20 })); await set.reload(); await set.waitForSelector('.book.turned .blk'); await set.waitForTimeout(600); await set.close();
  await t.together(['mordant', 'glossa', 'habitus', 'lucubration'].flatMap((theme) => ['t-quay-1', 't-seishun-1', 't-heart-of-darkness-1'].map((id) => async () => {
    const p = await t.page('#reader/' + id, { query: `?theme=${theme}` }); await p.waitForFunction(() => AX.state.page.flow?.place());
    const got = await p.evaluate((list) => { const { page } = AX.state, c = page.col.getBoundingClientRect(), here = (r) => r.left < c.right, el = page.col.querySelector(list ? '.stanza' : 'p.blk'), box = [...el.getClientRects()].filter(here)[0], n = el.matches('.drop') ? Math.round(parseFloat(getComputedStyle(el, '::first-letter').initialLetter)) : 2; return { lines: box ? Math.round(Math.min(box.height, c.bottom - box.top) / page.flow.geo.line) : 0, least: n, empty: +((c.bottom - [...el.previousElementSibling.getClientRects()].at(-1).bottom) / c.height).toFixed(2) }; }, id === 't-quay-1');
    ok(got.lines >= got.least || (id === 't-quay-1' && got.empty < .22), `${theme} ${id}: ${JSON.stringify(got)}`); await p.close();
  })));
});
await t.finish();
