// A question, a claim or a word you looked up leads to its words in the book, also when the book has another edition by now.
import fs from 'node:fs';
import path from 'node:path';
import { inBook } from '../ui/desk/table.js';
import { equal, ok, openReader } from './helpers/reader.mjs';

const BLOCK = 't-phaedrus-2:358', WORDS = 'this discovery of yours will create forgetfulness', RAIN = 'It had rained all day. ';
const t = await openReader(['w-phaedrus']), { check } = t.runner, T = path.join(t.dir, 'books', 'w-phaedrus', 'text');
const files = fs.readdirSync(T).map((f) => path.join(T, f)), read = (f) => JSON.parse(fs.readFileSync(f, 'utf8')), file = files.find((f) => read(f).id === 't-phaedrus-2'), chapter = read(file), i = chapter.blocks.findIndex((b) => b.id === BLOCK), text = chapter.blocks[i].text, start = text.indexOf(WORDS);
const link = { textId: 't-phaedrus-2', blockId: BLOCK, start, end: start + WORDS.length, quote: WORDS };
const other = text.slice(0, 60).trim(), longer = { ...link, start: text.length - 50, end: 40, endBlockId: chapter.blocks[i + 1].id, quote: text.slice(-50) + '\n' + chapter.blocks[i + 1].text.slice(0, 40) };
// As a better edition would have them: a sentence more in one paragraph, one cut in two, and one that says something else.
chapter.blocks[i].text = RAIN + text; const last = chapter.blocks.at(-2); last.text = last.text.replace(/\W*$/, '—'); const dash = { ...link, blockId: last.id, start: last.text.length - 20, end: 15, endBlockId: chapter.blocks.at(-1).id, quote: last.text.slice(-20) + '\n' + chapter.blocks.at(-1).text.slice(0, 15) };
chapter.blocks[1].text = 'Of this nothing is left.'; fs.writeFileSync(file, JSON.stringify(chapter));

/** What is lit when you come to an address, and what the foot of the page says. */
async function comes(hash) {
  const p = await t.page('#library', { ready: '.page.library' }); await p.evaluate(() => { window.lit = []; window.told = []; new MutationObserver(() => { const x = document.querySelector('.read-foot.saying .read-status')?.textContent; if (x && !window.told.includes(x)) window.told.push(x); }).observe(document.body, { subtree: true, childList: true, attributes: true, attributeFilter: ['class'] }); const set = Highlight.prototype.add; Highlight.prototype.add = function (r) { window.lit.push(r.toString().replaceAll('\u00ad', '')); return set.call(this, r); }; });
  await p.evaluate((h) => AX.go(h), hash); await p.waitForSelector('.book .blk.came, .book .flash, .read-foot.saying'); return { p, lit: await p.evaluate(() => window.lit), said: await p.evaluate(() => new Promise((r) => requestAnimationFrame(() => setTimeout(() => r(window.told.join(' ')), 60)))) };
}
await t.together([
  () => check('a passage is lit at its words, though a sentence stands before them now', async () => { const { p, lit, said } = await comes(inBook(link)); ok(lit.includes(WORDS), JSON.stringify(lit)); equal(said, '', 'nothing to say'); ok(await p.evaluate((b) => { const r = document.querySelector(`[data-block="${b}"]`).getBoundingClientRect(); return r.bottom > 0 && r.top < innerHeight; }, BLOCK), 'in sight'); }),
  () => check('one that goes on in the next paragraph is lit in both', async () => { const { lit } = await comes(inBook(longer)); for (const part of longer.quote.split('\n')) ok(lit.some((x) => x.trim() === part.trim()), JSON.stringify([part, lit])); }),
  () => check('of words that are gone the page says so, and lights no others', async () => { const { p, lit, said } = await comes(inBook({ ...link, quote: 'these are words that Plato has never written anywhere' })); equal(lit.filter((x) => x.length < 200), [], 'nothing lit'); equal(said, 'These words are not in the book any more.', 'said'); equal(await p.locator('.book .flash').count(), 0, 'nor a paragraph'); }),
  () => check('also when the first of the two ends with a dash', async () => { const { lit, said } = await comes(inBook(dash)); equal(said, '', 'they are there'); for (const part of dash.quote.split('\n')) ok(lit.some((x) => x.trim() === part.trim()), JSON.stringify([part, lit])); }),
  () => check('an address without words goes where it says', async () => { const { lit } = await comes(`#reader/t-phaedrus-2?at=${BLOCK}&start=${RAIN.length}&end=${RAIN.length + other.length}`); ok(lit.includes(other), JSON.stringify(lit)); }),
]);
await t.finish();
