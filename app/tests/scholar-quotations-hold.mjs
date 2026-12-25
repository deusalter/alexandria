// A quotation in a draft, after its book was read in again from a better edition: it is found at its words, or said to be gone,
// and what is offered instead of it is what the book says there now.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { keepNumbers } from '../server/import/keep-numbers.mjs';
import { passageNow, wordsOfBook } from '../server/import/same-words.mjs';
import { copyQuotationFromReader, resolveQuotationTarget, verifyQuotations } from '../server/scholar/quotations.mjs';

let failed = 0; const check = async (name, fn) => { try { await fn(); console.log(`ok   ${name}`); } catch (e) { failed++; console.log(`FAIL ${name} — ${e.stack || e}`); } };
const base = await fs.mkdtemp(path.join(os.tmpdir(), 'alx-hold-')); let n = 0;
const PAGE = ['The ferry came in at dusk with nobody to take the rope, and the captain said--"it isn\'t mine."', 'She counted eleven lamps along the quay before the first went out, and wrote it down in the book.', 'In the morning the whole town smelled of tar and of bread, and nobody spoke of the ferry.', 'A tide table is the only calendar the harbour believes in, and the pilot kept his in a tin.'];
const QUOTES = ['the captain said--"it isn\'t mine.', 'eleven lamps along the quay', 'the whole town smelled of tar', 'the only calendar the harbour believes in'];
const curly = (s) => s.replace('--"', '—“').replace(/"/g, '”').replace(/'/g, '’'), RAIN = 'It had rained all day. ';
const book = (chapters) => chapters.map((c, i) => ({ data: { id: `t-x-${i + 1}`, n: i + 1, title: `Chapter ${i + 1}`, blocks: c.map((text, k) => ({ id: `t-x-${i + 1}:${k + 1}`, n: k + 1, kind: 'p', text })) } }));
/** A draft that quotes the book four times, and then the book as `chapters`. */
async function after(chapters, { say = (q) => q } = {}) {
  const dir = path.join(base, String(++n)), home = path.join(dir, 'books', 'w-x');
  const lay = async (meta, texts) => { await fs.rm(path.join(home, 'text'), { recursive: true, force: true }); await fs.mkdir(path.join(home, 'text'), { recursive: true }); await fs.writeFile(path.join(home, 'meta.json'), JSON.stringify(meta)); for (const { data } of texts) await fs.writeFile(path.join(home, 'text', data.id + '.json'), JSON.stringify(data)); };
  await lay({ id: 'w-x', title: 'The Harbour Year' }, book([PAGE])); let markdown = ''; const markers = [];
  for (const [i, quote] of QUOTES.entries()) { const { marker } = await copyQuotationFromReader(dir, { workId: 'w-x', textId: 't-x-1', blockId: `t-x-1:${i + 1}`, quote, sourceId: 'x' }); markers.push(marker); markdown += `They wrote “${say(quote)}” [@x]${marker} there.\n\n`; }
  const { meta, texts } = await keepNumbers(dir, { id: 'w-x', title: 'The Harbour Year' }, book(chapters)); await lay(meta, texts);
  const said = new Map(texts.flatMap((t) => t.data.blocks.map((b) => [b.id, b.text]))), { results } = await verifyQuotations(dir, { markdown }), goes = await Promise.all(markers.map((m) => resolveQuotationTarget(dir, m)));
  const records = (await verifyQuotations(dir)).results.map((r) => r.status);
  return { results, status: results.map((r) => r.status), records, there: results.map((r) => r.foundEnd && said.get(r.blockId).slice(r.foundStart, r.foundEnd)), goes: goes.map((g) => g.exists && said.get(g.blockId).slice(g.start, g.end)) };
}
const GOOD = ['exact', 'exact', 'exact', 'exact'];

await check('a sentence more before it, another chapter, or both: the quotation is the book’s, and leads to its words', async () => {
  for (const chapters of [[PAGE], [PAGE.map((p) => RAIN + p)], [[PAGE[0]], PAGE.slice(1)], [['Before all this.'], [PAGE[3], PAGE[2]], PAGE.slice(0, 2).map((p) => RAIN + p)]]) { const r = await after(chapters); assert.deepEqual([r.status, r.records, r.goes], [GOOD, GOOD, QUOTES]); }
});
await check('a better printing: the same words with other signs are the same quotation', async () => {
  const r = await after([PAGE.map((p) => RAIN + curly(p))]); assert.deepEqual(r.status, ['whitespace_diff', 'exact', 'exact', 'exact']); assert.deepEqual(r.records, r.status); assert.deepEqual(r.goes, QUOTES.map(curly)); assert.equal(r.results[0].expected, curly(QUOTES[0]));
});
await check('a word that was mended in the book: what stands there now is offered, no more and no less', async () => {
  const r = await after([PAGE.map((p) => RAIN + p.replace('eleven', 'twelve').replace('smelled', 'smelt'))]); assert.deepEqual(r.status, ['exact', 'changed', 'changed', 'exact']); assert.deepEqual([r.results[1].expected, r.results[2].expected], ['twelve lamps along the quay', 'the whole town smelt of tar']); assert.deepEqual(r.there.slice(1, 3), [r.results[1].expected, r.results[2].expected]);
});
await check('a mended word where the first and the last of the quotation stand elsewhere in the paragraph too', () => {
  const words = 'The sea and the sky were grey, and I am content to die. I am resigned to the fate awaiting me. Learn from me, and from me alone, what the sea is.', quote = 'I am resigned to the fate awayting me';
  for (const [is, was] of [['I am resigned to the fate awaiting me', quote], ['I am content to die', 'I am contented to die'], ['Learn from me, and from me alone', 'Learned from me, and from me alone'], ['what the sea is', 'what that sea is'], ['The sea and the sky were grey', 'The sea and sky were grey']]) {
    const p = passageNow({ block: 'b', start: words.indexOf(is) + 9, quote: was }, { blocks: new Map([['b', { textId: 't', words }]]), all: () => wordsOfBook([{ id: 'b', textId: 't', words }]) }); assert.equal(p?.quote, is); assert.ok(p.mended);
  }
});
await check('words that go on in the next paragraph: after a dash, after a quotation mark, where they stand twice, and with a table between', () => {
  const parts = ['He began to speak of the harbour—', '“and of the lamps,” she said, “of the lamps again.”', 'Nobody knew the way home', 'and nobody asked for it.', 'Nobody knew the way home', 'and nobody asked for it.', 'The tides of that week were these.', 'Day Hour Monday 6.10 Tuesday 6.55', 'And so it was until the spring.'].map((words, i) => ({ id: `t:${i}`, textId: 't', words, table: words.startsWith('Day') })), blocks = new Map(parts.map((p) => [p.id, p])), book = wordsOfBook(parts);
  for (const [block, quote, to, until] of [['t:0', 'of the harbour—\n“and of the lamps,”', 't:1', '“and of the lamps,”'], ['t:4', 'the way home\n\nand nobody asked', 't:5', 'and nobody asked'], ['t:6', 'that week were these.\nMonday\t6.10\nTuesday\t6.55\nAnd so it was', 't:8', 'And so it was']]) {
    const p = passageNow({ block, start: blocks.get(block).words.indexOf(quote.split('\n')[0]), quote }, { blocks, all: () => book }); assert.ok(p?.apart, quote); assert.deepEqual([p.target, blocks.get(block).words.slice(p.start), p.to, blocks.get(p.to).words.slice(0, p.until)], [block, quote.split('\n')[0], to, until]);
  }
});
await check('a verse with a line that was mended is not said to be as it was', () => {
  const quote = 'The lamps go out along the quay,\nThe tyde is at the door,\nAnd nobody will ask of me\nWhat I was waiting for.', here = quote.replace('tyde', 'tide'), look = (words) => { const parts = words.map((w, i) => ({ id: `t:${i}`, textId: 't', words: w })); return passageNow({ block: 't:0', start: 0, quote }, { blocks: new Map(parts.map((p) => [p.id, p])), all: () => wordsOfBook(parts) }); };
  const p = look([here, 'Another stanza stands here.']); assert.ok(p.mended && !p.apart); assert.equal(p.quote, here.slice(0, -1) + '.');
  const again = look([here, 'Another one,\nWhat I was waiting for.']); assert.ok(again.mended && !again.apart, 'nor where the next stanza ends with the same line');
  assert.equal(look([here.split('\n')[0], 'Something else.', 'What I was waiting for.']), null, 'the first line and the last, far from each other, are not the verse');
});
await check('words that stand twice in the book are the book’s, though their own paragraph has them no more', async () => {
  const r = await after([[PAGE[0], 'Of that night nothing else is known to anybody who was there.', PAGE[2], PAGE[3], 'Eleven lamps along the quay.', 'He dreamt of eleven lamps along the quay.']]); assert.notEqual(r.status[1], 'source_missing');
});
await check('words that you changed are still told from the book’s, wherever these are', async () => {
  const r = await after([[PAGE[0]], PAGE.slice(1).map((p) => RAIN + p)], { say: (q) => q.replace('lamps', 'boats').replace('captain', 'pilot') }); assert.deepEqual(r.status, ['changed', 'changed', 'exact', 'exact']); assert.deepEqual(r.results.map((x) => x.expected), QUOTES);
});
await check('a paragraph cut in the middle of the quotation: it is the book’s, and leads to where it begins', async () => {
  const cut = (p, at) => { const i = p.indexOf(at); return [p.slice(0, i - 1), p.slice(i)]; }, r = await after([[PAGE[0], ...cut(PAGE[1], 'along the quay'), PAGE[2], ...cut(PAGE[3], 'the harbour')]]); assert.deepEqual(r.status, GOOD); assert.deepEqual(r.goes, [QUOTES[0], 'eleven lamps', QUOTES[2], 'the only calendar']);
});
await check('words that are gone from the book are said to be gone, and nothing is offered instead', async () => {
  const r = await after([[PAGE[0], RAIN + 'Then nothing was written for a year.', PAGE[2], 'The pilot had died in March.']]); assert.deepEqual(r.status, ['exact', 'source_missing', 'exact', 'source_missing']); for (const i of [1, 3]) { assert.equal(r.results[i].expected, null); assert.equal(r.goes[i], false); }
});

await fs.rm(base, { recursive: true, force: true }); console.log(`failed: ${failed}`); process.exit(failed ? 1 : 0);
