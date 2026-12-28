// What you marked in one book, beside the words that answer it in another: found in its place, never in the way, gone when you let it go.
import fs from 'node:fs';
import { openReader, equal, ok } from './helpers/reader.mjs';

const ESSAYS = 'w-essays-by-ralph-waldo-emerson', WALDEN = 'w-walden-and-on-the-duty-of-civil-disobedience', HERE = `t-${WALDEN.slice(2)}-2`;
const t = await openReader([ESSAYS, WALDEN]);
const texts = (w) => fs.readdirSync(`${t.dir}/books/${w}/text`).map((f) => JSON.parse(fs.readFileSync(`${t.dir}/books/${w}/text/${f}`, 'utf8')));
const find = (w, words) => { for (const T of texts(w)) for (const b of T.blocks) { const start = b.text ? b.text.indexOf(words) : -1; if (start >= 0) return { textId: T.id, block: b.id, start, end: start + words.length, quote: words }; } throw new Error('not in the book: ' + words); };
const api = (p, m, u, b) => p.evaluate(async ([m, u, b]) => (await fetch(u, { method: m, headers: { 'content-type': 'application/json' }, body: b && JSON.stringify(b) })).json(), [m, u, b]);
const items = async (p, id) => (await api(p, 'GET', `/api/scholar/returns?for=chapter&limit=2&textId=${id}`)).items;   // asked for again: what a page got before it was left can no longer be read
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
  const p = await t.page('#reader/' + NEXT.textId); await p.reload({ waitUntil: 'commit' }); await p.waitForResponse((r) => r.url().includes('for=chapter')); equal(await items(p, NEXT.textId), [], 'nothing answers here'); equal(await p.locator('.cf').count(), 0, 'and nothing stands there');
  await api(p, 'POST', '/api/annotations', { ...find(ESSAYS, 'Our strength grows out of our weakness.'), kind: 'mark', links: [NEXT.block] }); await p.reload(); await show(p);
  ok(await p.evaluate((b) => { const e = document.querySelector('.cf').getBoundingClientRect(), r = document.querySelector(`[data-block="${b}"]`).getBoundingClientRect(); return Math.abs(e.top - r.top) < 40 && e.left > r.right; }, NEXT.block), 'at the head of the paragraph');
  await p.focus('.cf-from'); equal(await p.evaluate(() => CSS.highlights.get('page-cf').size), 0, 'no word of it is singled out'); await p.close();
})]);
await t.runner.check('it is there again when you come back, and in a window without room it is in nobody’s way', async () => {
  const p = await t.page('#reader/' + HERE); await show(p); await p.evaluate(() => AX.go('#library')); await p.waitForSelector('.page.library'); await p.evaluate((h) => AX.go(h), '#reader/' + HERE); await show(p); equal(await p.locator('.cf').count(), 1, 'once');
  await p.evaluate((h) => AX.go(h), '#reader/' + HERE.replace(/2$/, '12')); await p.waitForFunction(() => !document.querySelector('.cf')); await p.evaluate((h) => AX.go(h), '#reader/' + HERE); await show(p); equal(await p.locator('.cf').count(), 1, 'also from a chapter far away');
  await p.setViewportSize({ width: 860, height: 760 }); await p.waitForFunction(() => getComputedStyle(document.querySelector('.cf')).visibility === 'hidden'); await p.setViewportSize({ width: 1280, height: 800 }); await p.waitForFunction(() => getComputedStyle(document.querySelector('.cf')).visibility === 'visible'); await p.close();
});
await t.runner.check('on two facing pages one that answers the left page stands in the left margin beside it, with a line and no number', async () => {
  const p = await t.page('#reader/' + HERE); await api(p, 'POST', '/api/annotations', { ...ANSWER, kind: 'note', note: 'Aim, then.' }); await p.setViewportSize({ width: 1920, height: 940 }); await p.reload(); await p.waitForSelector('.cf', { state: 'attached' }); ok(await p.evaluate(() => { const f = AX.state.page.flow; f.setType({ turned: true }); return f.geo.spread; }), 'two pages');
  const stands = () => p.evaluate((b) => { const parts = [...document.querySelector(`.reading-now [data-block="${b}"]`).getClientRects()].filter((r) => r.left >= 0 && r.right <= innerWidth), q = parts[0], e = document.querySelector('.cf'); if (!q || e.hidden) return { seen: false }; return { left: parts.every((r) => r.left < innerWidth / 2), seen: true, inLeft: !!e.closest('.margin.left'), noteInLeft: !!document.querySelector('.margin.left .note'), cf: e.dataset.no || '', note: document.querySelector('.margin.left .note')?.dataset.no || '', text: document.querySelectorAll('.tethers .no.you').length, lines: document.querySelectorAll('.tether.back.on-left').length }; }, ANSWER.block);
  // The window is made lower until the whole of it stands on a left page.
  const lies = () => p.evaluate(async (b) => { await new Promise((r) => requestAnimationFrame(() => setTimeout(r, 80))); const { geo, active } = AX.state.page.flow, from = active.col.getBoundingClientRect().left - active.col.scrollLeft, on = new Set([...document.querySelector(`.reading-now [data-block="${b}"]`).getClientRects()].map((r) => Math.floor((r.left - from + geo.fold / 2) / (geo.measure + geo.fold)))); return geo.spread && on.size === 1 && [...on][0] % 2 === 0; }, ANSWER.block);
  let left = false; for (const size of [19, 21, 23]) { await p.evaluate((size) => AX.state.page.flow.setType({ size }), size); for (let height = 1080; height >= 720 && !left; height -= 24) { await p.setViewportSize({ width: 1920, height }); left = await lies(); } if (left) break; }
  ok(left, 'on a left page'); let is; await p.keyboard.press('Home'); for (let i = 0; i < 70 && !(is = await stands()).seen; i++) { await p.keyboard.press('PageDown'); await p.waitForTimeout(60); } ok(is.seen && is.left, 'found: ' + JSON.stringify(is)); equal([is.inLeft, is.noteInLeft, is.cf, is.note, is.text, is.lines], [true, true, '', '', 0, 1], 'beside the left page with a line and no number: ' + JSON.stringify(is));
  const folded = await p.evaluate(async () => { document.querySelector('.cf-note').textContent += ' It goes on for a while, as notes do, and says the same thing once more in other words.'; const { fold } = await import('/ui/reader/margin.js'), it = AX.state.page.items.right.find((i) => i.kind === 'back'), whole = it.el.offsetHeight; fold(it, true); const s = getComputedStyle(it.el), all = (x) => [...it.el.querySelectorAll(x)].filter((e) => e.offsetHeight).length; return [s.overflow, s.maskImage, all('.cf-from'), all('.cf-quote'), all('.cf-note'), it.el.offsetHeight < whole, Math.round(it.el.offsetHeight / parseFloat(s.lineHeight))]; }); equal(folded, ['visible', 'none', 1, 1, 1, true, 3], 'folded it keeps where it is from and its first words'); await p.close();
});
await t.runner.check('an answer that comes when you have gone on is asked for again when you are back; a mark you take away meanwhile goes', async () => {
  const THIRD = HERE.replace(/2$/, '3'), p = await t.page('#reader/' + THIRD), asked = []; let free; const held = new Promise((r) => { free = r; }); await p.route('**/api/scholar/returns?for=chapter*', async (r) => { if (r.request().url().includes(HERE)) { asked.push(1); if (asked.length === 1) await held; } await r.fallback(); });
  await p.evaluate(() => AX.state.page.flow.setType({ turned: true })); await p.evaluate((h) => AX.go(h), '#reader/' + HERE); for (let i = 0; i < 100 && !asked.length; i++) await p.waitForTimeout(50); equal(asked.length, 1, 'asked');
  await p.evaluate((h) => AX.go(h), '#reader/' + THIRD); await p.waitForFunction((id) => AX.state.page?.id === id, THIRD); const late = p.waitForResponse((r) => r.url().includes(HERE)); free(); await late; await api(p, 'GET', '/api/state');   // one more question and its answer: by then the page has read the late one
  await p.evaluate((h) => AX.go(h), '#reader/' + HERE); await p.waitForSelector('.cf', { state: 'attached' }); equal(asked.length, 2, 'once more');
  const id = await p.evaluate(async (t) => (await (await fetch('/api/scholar/returns?for=chapter&limit=2&textId=' + t)).json()).items[0].annotationId, HERE); await p.evaluate(async (id) => (await import('/ui/js/archive.js')).putNote(id, null), id); await p.waitForFunction(() => !document.querySelector('.cf')); await p.close();
});
await t.runner.check('let go, it stays away, and Undo brings it back', async () => {
  const p = await t.page('#reader/' + HERE); await show(p); await p.hover('.cf-quote'); await p.click('.cf-acts button'); await p.waitForFunction(() => !document.querySelector('.cf'));
  await p.click('.read-status button:has-text("Undo")'); await show(p); await p.focus('.cf-acts button'); await p.keyboard.press('Enter'); await p.waitForFunction(() => !document.querySelector('.cf')); ok(await p.evaluate(() => document.activeElement === AX.state.page.col), 'you are on the page again'); await p.close();
  const q = await t.page('#reader/' + HERE); await q.reload({ waitUntil: 'commit' }); await q.waitForResponse((r) => r.url().includes('for=chapter')); equal(await items(q, HERE), [], 'let go'); equal(await q.locator('.cf').count(), 0, 'and nothing stands there'); await q.close();
});
await t.finish();
