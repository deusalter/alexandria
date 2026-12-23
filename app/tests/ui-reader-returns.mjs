// What you marked in one book, beside the words that answer it in another: found in its place, never in the way, gone when you let it go.
import fs from 'node:fs';
import { openReader, equal, ok } from './helpers/reader.mjs';

const ESSAYS = 'w-essays-by-ralph-waldo-emerson', WALDEN = 'w-walden-and-on-the-duty-of-civil-disobedience', HERE = `t-${WALDEN.slice(2)}-2`;
const t = await openReader([ESSAYS, WALDEN]);
const texts = (w) => fs.readdirSync(`${t.dir}/books/${w}/text`).map((f) => JSON.parse(fs.readFileSync(`${t.dir}/books/${w}/text/${f}`, 'utf8')));
const find = (w, words) => { for (const T of texts(w)) for (const b of T.blocks) { const start = b.text ? b.text.indexOf(words) : -1; if (start >= 0) return { textId: T.id, block: b.id, start, end: start + words.length, quote: words }; } throw new Error('not in the book: ' + words); };
const api = (p, m, u, b) => p.evaluate(async ([m, u, b]) => (await fetch(u, { method: m, headers: { 'content-type': 'application/json' }, body: b && JSON.stringify(b) })).json(), [m, u, b]);
const settled = (p) => p.waitForFunction(() => { const e = document.querySelector('.cf'), y = e?.getBoundingClientRect().top; const same = e && e._was === y; if (e) e._was = y; return same; }, null, { polling: 120 });
const show = async (p) => { await p.waitForSelector('.cf', { state: 'attached' }); await p.evaluate(() => { const s = document.querySelector('.page-run'), e = document.querySelector('.cf'); s.scrollTop += e.getBoundingClientRect().top - s.getBoundingClientRect().top - 260; }); await settled(p); };
const MARK = find(ESSAYS, 'We aim above the mark, to hit the mark.'), ANSWER = find(WALDEN, 'In the long run men hit only what they aim at.');
const next = texts(WALDEN).find((T) => T.id === HERE.replace(/2$/, '3')).blocks.filter((b) => b.kind !== 'heading' && b.text?.length > 300)[1], NEXT = { textId: HERE.replace(/2$/, '3'), block: next.id };

{ const p = await t.page('#reader/' + MARK.textId); const kept = await api(p, 'POST', '/api/annotations', { ...MARK, kind: 'note', note: 'And yet a cabin first.' }); ok(!kept.error, kept.error); await p.close(); }

await Promise.all([t.runner.check('a mark comes back beside the paragraph that answers it, in your own words, level with them', async () => {
  const p = await t.page('#reader/' + HERE); await show(p);
  const is = await p.evaluate((b) => { const e = document.querySelector('.cf'), q = document.querySelector(`[data-block="${b}"]`), r = q.getBoundingClientRect(), c = e.getBoundingClientRect(); return { from: e.querySelector('.cf-from').textContent, quote: e.querySelector('.cf-quote').textContent, note: e.querySelector('.cf-note').textContent, beside: c.top > r.top - 4 && c.top < r.bottom && c.left > r.right, page: q._text }; }, ANSWER.block);
  equal([is.quote, is.note, is.beside], [MARK.quote, 'And yet a cabin first.', true], 'what stands there'); ok(/^cf\. Essays(, \d+)?$/.test(is.from), is.from);
  equal(is.page, texts(WALDEN).flatMap((T) => T.blocks).find((b) => b.id === ANSWER.block).text.replace(/\s+$/, ''), 'the book is untouched');
  equal(await p.evaluate(() => CSS.highlights.get('page-cf').size), 0, 'no word is marked by itself');
  await p.focus('.cf-from'); equal(await p.evaluate(() => [...CSS.highlights.get('page-cf')].map((r) => r.toString())), ['hit', 'aim'], 'the words the two share, while you are at it');
  await p.keyboard.press('Enter'); await p.waitForFunction((id) => AX.state.page?.id === id, MARK.textId); await p.close();
}), t.runner.check('a mark you linked to a paragraph yourself stands beside that paragraph, and a chapter that answers nothing has none', async () => {
  const p = await t.page('#reader/' + NEXT.textId), asked = p.waitForResponse((r) => r.url().includes('for=chapter')); await p.reload(); equal((await (await asked).json()).items, [], 'nothing answers here'); equal(await p.locator('.cf').count(), 0, 'and nothing stands there');
  await api(p, 'POST', '/api/annotations', { ...find(ESSAYS, 'Our strength grows out of our weakness.'), kind: 'mark', links: [NEXT.block] }); await p.reload(); await show(p);
  ok(await p.evaluate((b) => { const e = document.querySelector('.cf').getBoundingClientRect(), r = document.querySelector(`[data-block="${b}"]`).getBoundingClientRect(); return Math.abs(e.top - r.top) < 40 && e.left > r.right; }, NEXT.block), 'at the head of the paragraph');
  await p.focus('.cf-from'); equal(await p.evaluate(() => CSS.highlights.get('page-cf').size), 0, 'no word of it is singled out'); await p.close();
})]);
await t.runner.check('it is there again when you come back, and in a window without room it is in nobody’s way', async () => {
  const p = await t.page('#reader/' + HERE); await show(p); await p.evaluate(() => AX.go('#library')); await p.waitForSelector('.page.library'); await p.evaluate((h) => AX.go(h), '#reader/' + HERE); await show(p); equal(await p.locator('.cf').count(), 1, 'once');
  await p.evaluate((h) => AX.go(h), '#reader/' + HERE.replace(/2$/, '12')); await p.waitForFunction(() => !document.querySelector('.cf')); await p.evaluate((h) => AX.go(h), '#reader/' + HERE); await show(p); equal(await p.locator('.cf').count(), 1, 'also from a chapter far away');
  await p.setViewportSize({ width: 860, height: 760 }); await p.waitForFunction(() => getComputedStyle(document.querySelector('.cf')).visibility === 'hidden'); await p.setViewportSize({ width: 1280, height: 800 }); await p.waitForFunction(() => getComputedStyle(document.querySelector('.cf')).visibility === 'visible'); await p.close();
});
await t.runner.check('let go, it stays away, and Undo brings it back', async () => {
  const p = await t.page('#reader/' + HERE); await show(p); await p.hover('.cf-quote'); await p.click('.cf-acts button'); await p.waitForFunction(() => !document.querySelector('.cf'));
  await p.click('.read-status button:has-text("Undo")'); await show(p); await p.focus('.cf-acts button'); await p.keyboard.press('Enter'); await p.waitForFunction(() => !document.querySelector('.cf')); await p.close();
  const q = await t.page('#reader/' + HERE), asked = q.waitForResponse((r) => r.url().includes('for=chapter')); await q.reload(); equal((await (await asked).json()).items, [], 'let go'); await q.close();
});
await t.finish();
