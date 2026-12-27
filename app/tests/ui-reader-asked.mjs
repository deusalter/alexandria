#!/usr/bin/env node
// What an agent answered stands beside the words you asked about, also when the book is opened another day: on the page where those words are, and not where their paragraph began.
import fs from 'node:fs';
import path from 'node:path';
import { equal, keepsNothing, ok, openReader } from './helpers/reader.mjs';

const T = 't-moby-dick-41', t = await openReader(), { check } = t.runner, date = '2026-12-20T10:00:00.000Z';
const settle = (p) => p.evaluate(() => new Promise((r) => requestAnimationFrame(() => setTimeout(r, 60))));
// Every copy begins at the first page: the place of the one before is not kept.
const open = async (o) => { const p = await t.page('#reader/' + T, { ...o, init: keepsNothing }); await p.evaluate(async (turned) => { const { flow } = AX.state.page; await flow.setType({ ...flow.type, turned }); }, o.turned); await settle(p); return p; };
function asked(all) {
  const dir = path.join(t.dir, 'summons'); fs.rmSync(dir, { recursive: true, force: true }); fs.mkdirSync(dir, { recursive: true });
  for (const [id, { block, quote }] of Object.entries(all)) fs.writeFileSync(path.join(dir, `s-${id}.json`), JSON.stringify({ id: 's-' + id, agent: 'claude', date, prompt: 'Which?', anchor: { textId: T, block, quote }, response: ['An answer.'], turns: [{ id: 't1', by: 'you', text: 'Which?', date, status: 'done' }, { id: 't2', by: 'claude', text: 'An answer.', date, status: 'done' }] }));
}
// The first paragraph that goes on over a turn of the page, with five words from both sides of it.
const across = (p) => p.evaluate(async () => {
  const { rangeOf } = await import('/ui/reader/offsets.js'), P = AX.state.page, { left, right } = P.col.getBoundingClientRect();
  for (const { el } of P.blocks.values()) {
    if (!el._text || el.dataset.shy === 'own') continue;
    const words = [...el._text.matchAll(/\S+/g)], x = (w) => rangeOf(el, w.index, w.index + 1).getClientRects()[0]?.left ?? 0, i = words.findIndex((w) => x(w) >= right);
    if (i < 12 || i > words.length - 40 || x(words[0]) < left) continue;
    const five = (n) => el._text.slice(words[n].index, words[n + 4].index + words[n + 4][0].length);
    if ([0, i - 6, i + 1].every((n) => el._text.indexOf(five(n)) === words[n].index)) return { block: el.dataset.block, head: five(0), before: five(i - 6), after: five(i + 1) };
  }
  return null;
});
/** Where it stands: whether it is in sight, and how far its top is from the line of these words, or from the head of the paragraph. */
const stands = (p, id, { block, quote }) => p.evaluate(async ([id, block, quote]) => {
  const { rangeOf } = await import('/ui/reader/offsets.js'), P = AX.state.page, it = P.items.left.find((x) => x.said === id), { el } = P.blocks.get(block), i = quote ? el._text.indexOf(quote) : -1;
  if (!it) return 'not there'; if (it.el.hidden) return 'out of sight'; return Math.round(it._y + P.body.getBoundingClientRect().top - (quote ? rangeOf(el, i, i + 1) : el).getClientRects()[0].top);
}, ['s-' + id, block, quote]);
const turn = async (p, by) => { const was = await p.evaluate(() => AX.state.page.flow.place().sheet); await p.keyboard.press(by > 0 ? 'ArrowRight' : 'ArrowLeft'); await p.waitForFunction((n) => AX.state.page.flow.place().sheet === n, was + by); await settle(p); };

const SIZES = [[1280, 800], [1920, 1080]];
for (const [w, h] of SIZES) await check(`where pages turn, the answer stands on the page of its words: ${w}×${h}`, async () => {
  asked({}); await t.restart(); let p = await open({ w, h, turned: true }); const x = await across(p), { block } = x; await p.close(); ok(x, 'no paragraph goes on over the turn');
  const it = { head: { block, quote: x.head }, before: { block, quote: x.before }, after: { block, quote: x.after }, lost: { block, quote: 'words that are not in it' }, long: { block, quote: x.after.replaceAll(' ', '\n') } };
  asked(it); await t.restart(); p = await open({ w, h, turned: true }); await p.waitForFunction(() => document.querySelectorAll('.margin.left .gloss').length === 5);
  const all = async () => Object.fromEntries(await Promise.all(Object.entries(it).map(async ([id, a]) => [id, await stands(p, id, id === 'long' ? it.after : id === 'head' || id === 'lost' ? { block } : a)])));
  const first = await p.evaluate(() => AX.state.page.flow.place().sheet), here = { head: 0, before: 0, after: 'out of sight', lost: 0, long: 'out of sight' }, next = { head: 'out of sight', before: 'out of sight', after: 0, lost: 'out of sight', long: 0 };
  equal(first, 1, 'the first page'); equal(await all(), here, 'where the paragraph begins'); await turn(p, 1); equal(await all(), next, 'where it goes on');
  // Opened there and closed again it is where it was.
  await p.locator('.margin.left .gloss:not([hidden]) .gloss-toggle').first().click(); await p.waitForSelector('.dlg'); /* where no agent is installed there is no line to write in */ await p.keyboard.press('Escape'); await p.waitForSelector('.dlg', { state: 'detached' }); await settle(p);
  equal(await p.locator('.margin.left .gloss:not([hidden])').count(), 2, 'both are still there'); await turn(p, -1); equal(await p.locator('.margin.left .gloss:not([hidden])').count(), 3, 'and the others on the page before');
});
await check('on two pages, the number of an answer stands before the line of its words, outside of the text', async () => {
  asked({}); await t.restart(); const size = { w: 1920, h: 1080, turned: true }; let p = await open(size);
  const x = await p.evaluate(async () => { const { rangeOf } = await import('/ui/reader/offsets.js'), P = AX.state.page, c = P.col.getBoundingClientRect(), mid = (c.left + c.right) / 2;
    for (const { el } of P.blocks.values()) { const words = [...(el._text || '').matchAll(/\S+/g)], in_ = words.map((w) => { const r = rangeOf(el, w.index, w.index + 1).getClientRects()[0]; return r && r.left > mid && r.left < c.right ? r : null; }), a = in_.findIndex((r) => r && r.left > mid + 150), b = in_.findIndex((r, i) => i > a && r && r.left > mid + 150 && r.top > in_[a].top + 150);
      const five = (n) => el._text.slice(words[n].index, words[Math.min(n + 7, words.length - 1)].index); if (a > 0 && b > 0) return { block: el.dataset.block, one: five(a), two: five(b) }; } });
  await p.close(); ok(x, 'a long paragraph on the right page'); asked({ one: { block: x.block, quote: x.one }, two: { block: x.block, quote: x.two } }); await t.restart(); p = await open(size); await p.waitForFunction(() => document.querySelectorAll('.margin.left .gloss').length === 2);
  const got = await p.evaluate(async ([block, ...quotes]) => { const { rangeOf } = await import('/ui/reader/offsets.js'), P = AX.state.page, { el } = P.blocks.get(block), c = P.col.getBoundingClientRect(), edge = [...el.getClientRects()].find((r) => r.left > (c.left + c.right) / 2).left;
    const nos = [...P.tethers.querySelectorAll('.no')].map((n) => ({ n: n.textContent, r: n.getBoundingClientRect() })).sort((a, b) => a.r.top - b.r.top); return nos.map(({ n, r }, i) => { const at = el._text.indexOf(quotes[i]), line = rangeOf(el, at, at + 1).getClientRects()[0]; return [n, r.right <= edge, r.top < line.bottom && r.bottom > line.top]; }); }, [x.block, x.one, x.two]);
  equal(got, [['1', true, true], ['2', true, true]], 'number, clear of the text, on the line');
});
await check('where the text scrolls it stands beside its words too, and at the head of the paragraph when they are not found', async () => {
  asked({}); await t.restart(); let p = await open({ turned: true }); const x = await across(p), { block } = x; await p.close();
  asked({ after: { block, quote: x.after }, lost: { block, quote: 'words that are not in it' } }); await t.restart(); p = await open({ turned: false }); await p.waitForFunction(() => document.querySelectorAll('.margin.left .gloss').length === 2);
  equal([await stands(p, 'after', { block, quote: x.after }), await stands(p, 'lost', { block })], [0, 0], 'the lines');
});
await check('the words are found whatever their spaces and soft hyphens are; of two paragraphs it is the end of the first', async () => {
  const p = await open({ turned: false });
  equal(await p.evaluate(async () => { const { wordsIn, offsetAt } = await import('/ui/reader/offsets.js');
    const at = (text, quote, own) => { const b = document.createElement('p'); b.textContent = text; b._text = text; if (own) b.dataset.shy = 'own'; const r = wordsIn(b, quote); return r && offsetAt(b, r.startContainer, r.startOffset); };
    return [at('The sea, the\u00a0grey sea', 'the grey'), at('The for\u00adty bar\u00adrels, the bar\u00adrels', 'barrels, the', true), at('the end is not the end', 'the end\n\nAnd then'), at('The sea', 'The'), at('The sea', 'land'), at('The sea', ''), at('', 'sea')]; }), [9, 11, 15, null, null, null, null], 'offsets');
});
await t.finish();
