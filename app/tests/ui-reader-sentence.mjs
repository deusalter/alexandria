// Reading and marking by keyboard alone: a sentence is chosen, said, marked, noted and asked about without a mouse.
import fs from 'node:fs';
import path from 'node:path';
import { openReader, equal, ok, select } from './helpers/reader.mjs';
import { patient } from './ui-harness.mjs';
import { sentences, sentenceAt } from '../ui/reader/offsets.js';

const t = await openReader(), { check } = t.runner;
const until = async (fn, what) => { for (const end = Date.now() + patient(6000); Date.now() < end; await new Promise((r) => setTimeout(r, 40))) if (await fn()) return; throw new Error('never: ' + what); };
const kept = (n) => { let raw = ''; try { raw = fs.readFileSync(path.join(t.dir, 'notes', 'w-moby-dick.jsonl'), 'utf8'); } catch { /* none yet */ } return raw.split('\n').filter(Boolean).map((l) => JSON.parse(l)).filter((a) => a.textId === 't-moby-dick-' + n); };
const said = (p) => p.evaluate(() => document.getElementById('say').textContent);
// What is chosen, in the book's own words, and whether all of it, or its beginning, can be seen.
const chosen = (p) => p.evaluate(async () => {
  const { selected } = await import('/ui/reader/offsets.js'), s = selected(document.querySelector('.page-run')); if (!s) return null;
  const r = s.range.getClientRects()[0], c = document.querySelector('.page-run').getBoundingClientRect(), f = document.querySelector('.read-foot').getBoundingClientRect();
  return { text: s.quote, block: s.parts[0].block, start: s.parts[0].start, book: s.parts[0].el.closest('.book').dataset.text, seen: r.top >= c.top && r.bottom <= f.top && r.left >= c.left && r.right <= c.right };
});
const press = async (p, key) => { const was = JSON.stringify(await chosen(p)); await p.keyboard.press(key); await until(async () => JSON.stringify(await chosen(p)) !== was, key + ' chose nothing new'); return chosen(p); };
const every = (p, id) => p.evaluate(async (id) => { const { sentences } = await import('/ui/reader/offsets.js'); return [...document.querySelectorAll(`.book[data-text="${id}"] [data-block]`)].flatMap((b) => b._text?.trim() ? sentences(b._text).map((s) => b._text.slice(s.start, s.end)) : []); }, id);

await check('a title or an initial does not end a sentence', async () => {
  const text = ' “Is Mr. Starbuck here?” asked J. Coffin. Nobody spoke. It was I. He left.';
  equal(sentences(text).map((s) => text.slice(s.start, s.end)), ['“Is Mr. Starbuck here?” asked J. Coffin.', 'Nobody spoke.', 'It was I.', 'He left.']);
  const at = sentenceAt(text, text.indexOf('Starbuck')); equal(text.slice(at.start, at.end), '“Is Mr. Starbuck here?” asked J. Coffin.'); equal(sentences('  '), []); equal(sentenceAt('', 0), { start: 0, end: 0 });
});
await t.together([
  () => check('J goes through the chapter sentence by sentence, says each, and keeps it in view; K goes back', async () => {
    const p = await t.page('#reader/t-moby-dick-2'), all = await every(p, 't-moby-dick-2'), went = [];
    for (let i = 0; i < 25; i++) { const c = await press(p, 'j'); went.push(c.text); ok(c.seen, 'out of view: ' + c.text.slice(0, 40)); if (i < 3) equal(await said(p), c.text.replace(/\s+/g, ' '), 'said'); }
    equal(went, all.slice(0, 25), 'in order, none left out'); equal((await press(p, 'k')).text, all[23], 'back'); ok(await p.locator('.selbar').isVisible(), 'what can be done with it');
    await p.keyboard.press('Shift+ArrowRight'); await p.keyboard.press('Shift+ArrowRight'); const more = await chosen(p); ok(more.text.length > all[23].length || more.block !== (await press(p, 'k')).block, 'Shift with an arrow makes it longer');
    await p.keyboard.press('Escape'); equal(await chosen(p), null, 'let go');
  }),
  () => check('M marks the sentence, it stays chosen, M takes the mark away, and J goes on from there', async () => {
    const p = await t.page('#reader/t-moby-dick-3'); await p.keyboard.press('m'); await until(() => chosen(p), 'the first M chooses'); equal(kept(3).length, 0, 'and marks nothing yet'); const one = await press(p, 'j');
    await p.keyboard.press('m'); await until(() => kept(3).length === 1, 'marked'); equal(kept(3)[0].quote, one.text); equal(await said(p), 'Marked.'); equal((await chosen(p)).text, one.text, 'still chosen');
    const next = await press(p, 'j'); ok(next.text !== one.text); equal((await press(p, 'k')).text, one.text); ok((await said(p)).endsWith(' (marked)'), 'says it is marked: ' + await said(p));
    await p.keyboard.press('m'); await until(() => kept(3).length === 0, 'the mark is gone'); equal((await chosen(p)).text, one.text, 'still chosen');
  }),
  () => check('N writes a note on it and M leaves that note alone; A asks about it', async () => {
    const p = await t.page('#reader/t-moby-dick-4'); await press(p, 'j'); const c = await press(p, 'j'); await p.keyboard.press('n'); await p.waitForFunction(() => document.activeElement.classList.contains('nt')); await p.keyboard.type('Mine'); await p.keyboard.press('Escape');
    await until(() => kept(4)[0]?.note === 'Mine', 'kept'); equal(kept(4)[0].quote, c.text); await press(p, 'j'); equal((await press(p, 'k')).text, c.text, 'J goes on from the note'); ok((await said(p)).endsWith(' (your note)'), await said(p));
    await p.keyboard.press('m'); await until(async () => await said(p) === 'There is a note on it.', 'says why not'); equal(kept(4).length, 1, 'the note is there');
    const free = await press(p, 'j'); await p.keyboard.press('a'); await p.waitForSelector('.dlg'); equal((await p.locator('.asked').textContent()).replaceAll('\u00AD', ''), free.text, 'Ask is about these words');
  }),
  () => check('from the last sentence of a chapter to the first of the next, and back; from where the mouse has chosen', async () => {
    const p = await t.page('#reader/t-moby-dick-5'), here = await every(p, 't-moby-dick-5'); await p.keyboard.press('End');
    await p.evaluate(async () => { const { sentences, rangeOf } = await import('/ui/reader/offsets.js'), b = [...document.querySelectorAll('.book[data-text="t-moby-dick-5"] [data-block]')].filter((x) => x._text?.trim()).at(-1), s = sentences(b._text).at(-1), g = getSelection(); g.removeAllRanges(); g.addRange(rangeOf(b, s.start, s.start + 6)); });
    const on = await press(p, 'j'), next = await every(p, 't-moby-dick-6'); equal([on.book, on.text, on.seen], ['t-moby-dick-6', next[0], true]); const back = await press(p, 'k'); equal([back.book, back.text, back.seen], ['t-moby-dick-5', here.at(-1), true]);
  }),
  () => check('where pages turn, the page with the sentence is turned to', async () => {
    const p = await t.page('#reader/t-moby-dick-7'); await p.keyboard.press('y'); await p.click('.type-line >> text=Turn'); await p.keyboard.press('Escape'); await p.waitForSelector('.book.turned');
    const sheet = () => p.evaluate(() => AX.state.page.flow.place().sheet), was = await sheet(), all = await every(p, 't-moby-dick-7'); let c; for (let i = 0; i < 30 && await sheet() === was; i++) { c = await press(p, 'j'); ok(c.seen, 'out of view: ' + c.text.slice(0, 40)); }
    ok(await sheet() > was, 'turned'); ok(all.includes(c.text)); for (let i = 0; i < 3; i++) ok((await press(p, 'k')).seen, 'and back');
  }),
], 3);
process.exit(await t.finish());
