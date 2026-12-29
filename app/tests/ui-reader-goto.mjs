// Going to a place in a book: a press on the line at the foot, a share of the book ("37%") and a printed page ("page 214").
import fs from 'node:fs';
import path from 'node:path';
import { openReader, equal, ok } from './helpers/reader.mjs';
import { openBook, sentence } from '../ui/reader/book.js';

const t = await openReader(['w-moby-dick']), check = t.runner.check, dir = path.join(t.dir, 'books', 'w-moby-dick', 'text');
// The seed's file knows no printed pages: every fifth paragraph begins one, the first chapter's in Roman numbers.
let leaf = 0; for (const f of fs.readdirSync(dir).filter((f) => f.endsWith('.json')).sort((a, b) => a.localeCompare(b, 'en', { numeric: true }))) {
  const x = JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8')); x.blocks.forEach((b, i) => { if (i % 5 === 0) leaf++; b.page = leaf; b.pageLabel = leaf <= 4 ? ['i', 'ii', 'iii', 'iv'][leaf - 1] : String(leaf - 4); }); fs.writeFileSync(path.join(dir, f), JSON.stringify(x));
}

const book = async (chapters) => {   // a small book without a browser
  const texts = chapters.map((blocks, i) => ({ id: 't' + i, workId: 'w', title: 'Chapter ' + i, chars: blocks.reduce((n, b) => n + (b.text || '').length, 0), blocks }));
  const b = openBook({ A: { get: (id) => id === 'w' ? { id: 'w' } : texts.find((x) => x.id === id), texts, isWorkTextsLoaded: () => true, annotationsOn: () => [] }, api: async () => ({ texts }) }, 'w'); return b;
};
await check('a sentence begins after the one before it, not after "Mr."', () => {
  const s = 'He came in. “Mr. Starbuck sat down.” Then nobody spoke'; const at = (w) => s.slice(sentence(s, s.indexOf(w))).split(' ')[0];
  equal([at('came'), at('Starbuck'), at('spoke'), sentence('one two three', 9), '夜。雨。'.slice(sentence('夜。雨。', 2))], ['He', '“Mr.', 'Then', 0, '雨。'], 'beginnings');
});
await check('a share of a book is the words that stand there; near its name it is the chapter', async () => {
  const p = (c, n) => ({ id: c + n, kind: 'p', text: `First of ${c}${n} ${'x'.repeat(40)}. Second of ${c}${n} ${'y'.repeat(120)}.` }), b = await book([[p('a', 1), p('a', 2)], [{ id: 'pic', kind: 'fig' }], [p('c', 1), p('c', 2)]]);
  equal(b.share(.5), null, 'before the words are here'); await b.words(); const at = (f, near) => { const x = b.share(f, near); return `${x.textId} ${x.block || 'top'} ${x.quote.split(/\s/).slice(0, 3).join(' ')}`; };
  equal([at(0), at(.2), at(.3), at(.52), at(.65), at(1), at(.11), at(.11, .2)], ['t0 top First of a1', 't0 a1 Second of a1', 't0 a2 First of a2', 't2 top First of c1', 't2 c1 Second of c1', 't2 c2 Second of c2', 't0 a1 Second of a1', 't0 top First of a1'], 'places'); equal(b.page('1'), [], 'a book without printed pages');
  const bare = await book([[{ id: 'pic', kind: 'fig' }]]); await bare.words(); equal(bare.share(.7), { textId: 't0', quote: '' }, 'a book of pictures');
});
await check('a printed page is found by its number and by its name; one that begins with a chapter is the chapter', async () => {
  const b = await book([[{ id: 'h', kind: 'h', text: 'Chapter 0', duplicateTitle: true, page: 3 }, { id: 'a1', kind: 'p', text: 'The first words.', page: 3 }, { id: 'a2', kind: 'fig', page: 4 }, { id: 'a3', kind: 'p', text: 'After a picture.', page: 4 }, { id: 'a4', kind: 'p', text: 'One page ends here. Another begins.', page: 4, pageBreaks: [{ page: 5, offset: 20 }] }],
    [{ id: 'b1', kind: 'p', text: 'Before any page.' }, { id: 'b2', kind: 'p', text: 'An e-book says only the name.', pageLabel: '[16]' }, { id: 'b3', kind: 'p', text: 'Still there.' }]]); await b.words();
  equal([3, 4, 5, '16', '[16]', 17].map((n) => b.page(n)), [[{ textId: 't0', quote: 'The first words.' }], [{ textId: 't0', block: 'a2', at: 0, quote: 'After a picture.' }], [{ textId: 't0', block: 'a4', at: 20, quote: 'Another begins.' }], ...Array(2).fill([{ textId: 't1', block: 'b2', at: 0, quote: 'An e-book says only the name.' }]), []], 'pages');
});
await check('a chapter is found by its number too when only its printed name is shown', () => {
  const texts = [['Chapter 4', 'CHAPTER IV'], ['Chapter 5', 'The Whale'], [null, 'Preface']].map(([label, title], i) => ({ id: 't' + i, workId: 'w', label, title, chars: 9 })), b = openBook({ A: { get: (id) => id === 'w' ? { id: 'w' } : texts.find((x) => x.id === id), texts, isWorkTextsLoaded: () => true } }, 'w');
  equal(['chapter 4', 'iv', 'Chapter 5', '5 the', 'pre', 'chapter 6'].map((q) => b.named(q).map((c) => c.id).join()), ['t0', 't0', 't1', 't1', 't2', ''], 'found'); equal(b.chapters.map((c) => c.label), ['', 'Chapter 5', ''], 'shown once');
});
await check('a chapter is found by its name typed plainly, whatever marks and accents were printed', () => {
  const texts = ['The Harbour–Master’s Wife', 'The “Pequod” meets the Señor'].map((title, i) => ({ id: 't' + i, workId: 'w', title, chars: 9 })), b = openBook({ A: { get: (id) => id === 'w' ? { id: 'w' } : texts.find((x) => x.id === id), texts, isWorkTextsLoaded: () => true } }, 'w');
  equal(["harbour-master's", 'master’s  wife', '"pequod" meets', 'senor', 'SEÑOR', 'the', 'harbor'].map((q) => b.named(q).map((c) => c.id).join()), ['t0', 't0', 't1', 't1', 't1', 't0,t1', '']);
});
await check('a press on the line of the book goes to the words it shows, and there is a way back', async () => {
  const p = await t.page('#reader/t-moby-dick-44'); const line = await p.locator('.read-thread').boundingBox(); await p.mouse.move(line.width * .612, line.y + 1); await p.waitForSelector('.thread-words');
  const shown = await p.textContent('.thread-words'), name = await p.textContent('.thread-name'); ok(shown.length > 20 && shown.endsWith('\u00a0…'), shown);
  await p.waitForFunction(() => { const s = document.querySelector('.page-run'), end = parseFloat(getComputedStyle(s).getPropertyValue('--fade-end')); return end > 0 && s.getBoundingClientRect().bottom - end <= document.querySelector('.thread-label').getBoundingClientRect().top; });   // no line of the text behind it
  await p.mouse.click(line.width * .612, line.y + 1);
  await p.waitForFunction(() => AX.state.page.id !== 't-moby-dick-44' && document.querySelector('.way-back')); const at = await p.evaluate(() => { const x = AX.state.page.flow.place(), el = AX.state.page.flow.active.blocks.get(x.block)?.el; return { book: x.book, words: el?._text.slice(x.at).replace(/\s+/g, ' ') || '', name: AX.state.page.flow.active.title }; });
  ok(Math.abs(at.book - .612) < .01, 'at ' + at.book); ok(name.includes(at.name), name + ' / ' + at.name); ok(at.words.startsWith(shown.slice(0, -2)) && /^\s/.test(at.words.slice(shown.length - 2)), 'whole words: ' + at.words.slice(0, 60) + ' / ' + shown);
  await p.click('.way-back'); await p.waitForFunction(() => AX.state.page.id === 't-moby-dick-44'); await p.close();
});
await check('Find knows "37%" and printed pages ("page 214") when Print pages is on, and says when a book has no such page', async () => {
  const p = await t.page('#reader/t-moby-dick-44'), find = async (q) => { await p.keyboard.press('f'); await p.fill('.pp-find', q); await p.keyboard.press('Enter'); }, shut = () => p.waitForFunction(() => document.querySelector('.page-panel').hidden), place = () => p.evaluate(() => { const x = AX.state.page.flow.place(), P = AX.state.page.flow.active, b = P.blocks.get(x.block)?.b || P.chapter.blocks[0]; return { book: x.book, at: x.at, label: b.pageLabel }; });
  // Enable Print pages in Type so printed page queries use the book's printed page labels (never mixed with digital pages).
  await p.keyboard.press('y'); await p.waitForSelector('.type-line [data-k="printPages"]'); await p.click('.type-line [data-k="printPages"]'); await p.keyboard.press('Escape');
  // Enter at once, before the list has caught up with what was typed, and the first time before the book's words are here.
  await find('37%'); await p.waitForFunction(() => Math.abs(AX.state.page.flow.place().book - .37) < .01); await shut();
  await p.keyboard.press('f'); await p.fill('.pp-find', 'pi'); await p.waitForFunction(() => parseInt(document.querySelector('.pp-count').textContent, 10) > 9 && document.querySelector('.pp-row .pp-line')); await p.keyboard.press('Escape');   // the letters, not page i
  // Page iii is where a chapter begins: there you stand at its opening, before its first paragraph.
  for (const [q, label] of [['page 214', '214'], ['p. 90', '90'], ['page [91]', '91'], ['[92]', '92'], ['iii', 'iii']]) { await find(q); await p.waitForFunction((l) => { const f = AX.state.page.flow, x = f.place(); return (f.active.blocks.get(x.block)?.b || f.active.chapter.blocks[0]).pageLabel === l; }, label); const now = await place(); equal([now.label, now.at], [label, 0], q); await shut(); }
  await p.keyboard.press('f'); await p.fill('.pp-find', 'page 214'); await p.waitForFunction(() => document.querySelector('.pp-row .pp-q')?.textContent.length > 20 && document.querySelector('.pp-head').textContent);
  await find('page 99999'); await p.waitForFunction(() => document.querySelector('.pp-count').textContent === 'Not in this book'); await p.keyboard.press('Escape'); await p.close();
});
await check('Enter at once goes to page 9, though a chapter 9 is found sooner', async () => {
  const p = await t.page('#reader/t-moby-dick-44');
  await p.keyboard.press('y'); await p.waitForSelector('.type-line [data-k="printPages"]'); if (await p.locator('.type-line [data-k="printPages"]').getAttribute('aria-pressed') !== 'true') await p.click('.type-line [data-k="printPages"]'); await p.keyboard.press('Escape');
  await p.keyboard.press('f'); await p.fill('.pp-find', '9'); await p.keyboard.press('Enter');
  await p.waitForFunction(() => { const f = AX.state.page.flow; return document.querySelector('.page-panel').hidden && f.active.blocks.get(f.place().block)?.b.pageLabel === '9'; }); await p.close();
});
await check('Esc from Contents brings you back from far away, and the keyboard with you', async () => {
  const p = await t.page('#reader/t-moby-dick-44'), on = (id) => p.waitForFunction((id) => AX.state.page?.id === id && AX.state.page.flow?.place(), id), spot = () => p.evaluate(() => AX.state.page.flow.place().block);
  await p.mouse.move(640, 400); await p.mouse.wheel(0, 700); await p.waitForFunction(() => AX.state.page.flow.place().block); const was = await spot();
  await p.keyboard.press('c'); await p.waitForSelector('.page-panel:not([hidden])'); for (let i = 0; i < 4; i++) await p.keyboard.press('ArrowDown'); await on('t-moby-dick-48'); await p.waitForFunction(() => !document.querySelector('.book[data-text="t-moby-dick-44"]'));
  await p.keyboard.press('Escape'); await on('t-moby-dick-44'); await p.waitForFunction(() => document.activeElement !== document.body); equal([await spot(), await p.evaluate(() => document.activeElement.closest('.book')?.dataset.text)], [was, 't-moby-dick-44'], 'on the words you were at'); await p.close();
});
await check('pages to turn are measured once, as they will stand', async () => {
  const p = await t.page('#reader/t-moby-dick-44'); for (const turned of [true, false, true]) {
    const is = await p.evaluate(async (turned) => { const f = AX.state.page.flow, own = () => [f.geo.pageH, f.geo.H, f.active.col.offsetHeight]; f.setType({ turned }); const at = own(); for (let i = 0; i < 3; i++) await new Promise((r) => requestAnimationFrame(() => setTimeout(r, 30))); return [at, own()]; }, turned); equal(is[0], is[1], turned ? 'turned' : 'scrolled');
  } await p.close();
});
await t.finish();
