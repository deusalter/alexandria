// A passage you came for, from a search, a discovery, a note or the graph: the place where you were reading stays yours.
import { openReader, equal, ok } from './helpers/reader.mjs';
import { makeVisit } from '../ui/reader/visit.js';

const t = await openReader(['w-moby-dick', 'w-phaedrus']), check = t.runner.check, BOOK = 'w-moby-dick', C = 't-moby-dick-';

/** A visit without a browser: a book of 100,000 characters, and what is kept of it. */
const at = (book, read = true) => ({ textId: 'c' + Math.floor(book * 10), book, read });
function visiting(memory, passage = true, textId = 'c5', all = 1e5) { const store = { get: (k, d) => (k in memory ? memory[k] : d) }, v = makeVisit({ store, work: 'w', place: 'place.w', last: 'last.w', all: () => all, upTo: (id) => Number(id.slice(1)) / 10 }); return { v, back: v.comes(passage, textId) }; }
await check('your place stays until you have read a few pages on, back or up to it', () => {
  const kept = { textId: 'c2', block: 'c2:4', book: .21 }; let { v } = visiting({ 'place.w': kept });
  ok(v.holds(at(.5, false)), 'before you are there'); equal(v.arrived(at(.5, false)), kept, 'where it leads back to'); ok(v.holds(at(.5)) && v.holds(at(.535)) && v.holds(at(.47)), 'a look around'); equal([v.holds(at(.545)), v.on], [false, false], 'read on');
  ({ v } = visiting({ 'place.w': kept })); v.arrived(at(.5)); equal(v.holds(at(.455)), false, 'read back');
  ({ v } = visiting({ 'place.w': kept })); v.arrived(at(.19)); equal([v.holds(at(.2)), v.met, v.holds(at(.212)), v.met], [true, false, false, true], 'up to your place');
});
await check('put somewhere else, or over many pages at once, you are still looking: what you read on is counted from there', () => {
  const kept = { textId: 'c4', block: 'c4:4', book: .42 }, { v } = visiting({ 'place.w': kept }, true, 'c9'); v.arrived(at(.9)); ok(v.holds(at(.09, false)) && v.holds(at(.1)), 'back at a passage before it, and a little further');
  ok(v.holds(at(.3)) && v.holds(at(.33)), 'a leap to the end of a chapter'); equal([v.holds(at(.345)), v.met], [false, false], 'and read on from there');
  v.comes(true, null, .09); ok(v.holds(at(.42)), 'before you are there'); v.arrived(at(.1)); equal([v.began, v.holds(at(.12)), v.holds(at(.135))], [.09, true, false], 'a passage you come back to is counted from where you came in');
  const short = visiting({}, true, 'c5', 2000).v; short.arrived(at(.5)); equal([short.holds(at(.7)), short.holds(at(.76))], [true, false], 'a book of two pages');
});
await check('a passage beside your place is no visit; in a book you have not begun there is no way back, and it is one all the same', () => {
  for (const [near, on] of [[.215, false], [.2, false], [.24, false], [.26, true], [.19, true]]) { const { v } = visiting({ 'place.w': { textId: 'c2', book: .21 } }, true, 'c2'); v.arrived(at(near)); equal(v.on, on, String(near)); }
  const { v } = visiting({}); equal([v.arrived(at(.5)), v.on, v.holds(at(.52)), v.holds(at(.56))], [null, true, true, false], 'not begun');
  equal(visiting({ 'last.w': 'c2' }).v.arrived(at(.5)), { textId: 'c2' }, 'only the chapter is known');
});
await check('you come back to a visit by its chapter, not by the book or another chapter; a chapter that did not come changes nothing', () => {
  const memory = { 'place.w': { textId: 'c2', book: .21 }, visiting: { work: 'w', textId: 'c5', block: 'c5:3', began: .5 } };
  const same = visiting(memory, false, 'c5'); equal([same.back, same.v.on], [memory.visiting, true], 'its chapter'); same.v.arrived(at(.51)); equal([same.v.began, same.v.holds(at(.545))], [.5, false], 'counted from where you came in');
  for (const id of [null, 'c6']) equal([visiting(memory, false, id).back, visiting(memory, false, id).v.on], [null, false], String(id)); equal(visiting({ ...memory, visiting: { ...memory.visiting, work: 'w2' } }, false, 'c5').v.on, false, 'another book');
  same.v.comes(false, 'c9'); same.v.failed(); equal(same.v.on, false, 'as it was');
});

const active = (p, id) => p.waitForFunction((id) => AX.state.page?.id === id && AX.state.page.flow?.place(), id), go = (p, hash) => p.evaluate((h) => { location.hash = h; }, hash);
const kept = (p) => p.evaluate((b) => ({ place: AX.store.get('place.' + b, null)?.textId ?? null, last: AX.store.get('last.' + b, null), all: AX.store.get('last.reader', null), visit: AX.store.get('visiting', null)?.textId ?? null }), BOOK);
const roll = async (p, by) => { const was = await p.evaluate(() => AX.state.page.flow.place().book); await p.mouse.move(640, 400); await p.mouse.wheel(0, by); await p.waitForFunction((was) => AX.state.page.flow.place().book !== was, was); await p.evaluate(() => new Promise((r) => requestAnimationFrame(() => setTimeout(r, 60)))); };
const HERE = { place: C + '42', last: C + '42', all: C + '42', visit: null }, AWAY = { ...HERE, visit: C + '100' };
const begun = async () => { const p = await t.page('#reader/' + C + '42'); await active(p, C + '42'); await roll(p, 900); const spot = await p.evaluate(() => AX.state.page.flow.place().block); equal(await kept(p), HERE, 'reading'); return { p, spot }; };
const come = async (p) => { await go(p, '#library'); await p.waitForSelector('.page.library'); await go(p, `#reader/${C}100?at=${C}100:5`); await active(p, C + '100'); await p.waitForSelector('.way-back'); equal(await p.textContent('.way-back'), 'Back to Chapter 42', 'the way back'); };

await check('from a search you look at a passage: the shelf and the book still know where you were reading', async () => {
  const { p, spot } = await begun(); await come(p); equal(await kept(p), AWAY, 'at the passage'); await roll(p, 500); equal(await kept(p), AWAY, 'a little further'); ok(await p.locator('.way-back').count(), 'in sight');
  await go(p, '#library/' + BOOK); await p.waitForSelector(`#book-${BOOK}[aria-selected=true]`); await p.click(`#book-${BOOK}`); await active(p, C + '42');
  equal([await p.evaluate(() => AX.state.page.flow.place().block), await p.locator('.way-back').count()], [spot, 0], 'where you were'); equal(await kept(p), HERE, 'and nothing is left of the visit'); await p.close();
});
await check('you go to your notes and come back by the bar, or close the window: the passage is there, and the way back', async () => {
  const { p, spot } = await begun(); await come(p); await roll(p, 400); const passage = await p.evaluate(() => AX.state.page.flow.place().block), there = async (how) => { await active(p, C + '100'); await p.waitForSelector('.way-back'); equal([await p.evaluate(() => AX.state.page.flow.place().block), await p.textContent('.way-back')], [passage, 'Back to Chapter 42'], how); equal(await kept(p), AWAY, how); };
  await go(p, '#human-memory'); await p.waitForFunction(() => document.body.dataset.place !== 'reader' && !document.querySelector('.page.reader')); await p.evaluate(() => document.querySelector('a[href^="#reader"]').click()); await there('by the bar'); await p.reload(); await there('after closing');
  await p.click('.way-back'); await active(p, C + '42'); await p.waitForFunction(() => !document.querySelector('.way-back')); equal(await p.evaluate(() => AX.state.page.flow.place().block), spot, 'the very words'); equal(await kept(p), HERE, 'back'); await p.close();
});
await check('once you have read on for a few pages this is your place; choosing a chapter in Contents stays a visit until you read on from it', async () => {
  const { p } = await begun(); await come(p); for (let i = 0; i < 14 && (await kept(p)).place !== C + '100' && (await kept(p)).visit; i++) await roll(p, 700); const now = await kept(p); equal([now.visit, now.place === now.last && now.last === now.all, now.place !== C + '42'], [null, true, true], JSON.stringify(now)); await p.close();
  const q = (await begun()).p; await come(q); await q.keyboard.press('c'); await q.click('.pp-row.chapter >> text=The Dart'); await active(q, C + '62');
  equal(await kept(q), { ...HERE, visit: C + '62' }, 'Contents jump keeps your reading place until you move on');
  for (let i = 0; i < 14 && (await kept(q)).visit; i++) await roll(q, 700);
  const moved = await kept(q);
  equal([moved.visit, moved.place === moved.last && moved.last === moved.all, moved.place !== C + '42'], [null, true, true], 'reading on from the chosen chapter makes it yours: ' + JSON.stringify(moved));
  await q.close();
});
await check('from one passage to a second and back to the first, step by step: your place is still yours, and the last step leads to it', async () => {
  const { p, spot } = await begun(); await come(p); await go(p, `#reader/${C}20?at=${C}20:5`); await active(p, C + '20'); const first = { ...HERE, visit: C + '100' };
  equal([await p.textContent('.way-back'), await kept(p)], ['Back to Chapter 100', { ...HERE, visit: C + '20' }], 'the second'); await p.click('.way-back'); await active(p, C + '100'); await p.waitForFunction(() => /42/.test(document.querySelector('.way-back')?.textContent)); equal(await kept(p), first, 'the first');
  await roll(p, 300); equal(await kept(p), first, 'and a little further'); await p.click('.way-back'); await active(p, C + '42'); await p.waitForFunction(() => !document.querySelector('.way-back')); equal([await kept(p), await p.evaluate(() => AX.state.page.flow.place().block)], [HERE, spot], 'your place'); await p.close();
});
await check('the app’s Back leaves a passage of the chapter you are reading, also when you have looked around there', async () => {
  const { p, spot } = await begun(), at = (b, yes = true) => p.waitForFunction(([b, yes]) => (AX.state.page.flow.place().block === b) === yes, [b, yes]);
  for (const around of [0, 300]) {
    await p.waitForFunction((b) => AX.state.route.state?.block === b, spot); await go(p, `#reader/${C}42?at=${C}42:20`); await at(spot, false); await p.waitForSelector('.way-back');
    if (around) { await roll(p, around); await p.waitForFunction(() => !location.hash.includes('?')); equal((await kept(p)).visit, C + '42', 'looking around'); }
    await p.evaluate(() => history.back()); await at(spot); await p.waitForFunction(() => !document.querySelector('.way-back')); equal(await kept(p), HERE, 'your place again');
  }
  // The opening of a chapter is a place too, also when you had not rested there before you looked something up.
  for (const [n, rests] of [[100, true] /* the passage is so near that it is no visit */, [104, true], [104, false]]) {
    const id = C + n, own = { place: id, last: id, all: id, visit: null }, says = n + (rests ? '' : ', at once');
    if (rests) { await go(p, '#reader/' + id); await active(p, id); await p.waitForFunction((id) => { const r = AX.state.route; return r.arg === id && r.state && 'block' in r.state && r.state.block === null; }, id); await go(p, `#reader/${id}?at=${id}:6`); }
    else await p.evaluate((id) => new Promise((done) => { location.hash = '#reader/' + id; const on = () => { if (AX.state.page?.id === id && AX.store.get('place.w-moby-dick')?.textId === id) { location.hash = `#reader/${id}?at=${id}:6`; done(); } else requestAnimationFrame(on); }; on(); }), id);
    await p.waitForFunction(() => AX.state.page.flow.place().block && location.hash.includes('?at=')); if (n === 104) equal((await kept(p)).visit, id, says);
    await p.evaluate(() => history.back()); await at(null); await p.waitForFunction(() => !AX.store.get('visiting', null)); equal([await p.evaluate(() => AX.state.page.id), await kept(p)], [id, own], 'the opening of ' + says); ok(!/where you were/.test(await p.textContent('.read-foot')), 'nothing leads back to the passage of ' + says);
  } await p.close();
});
await check('two passages of the chapter you are reading, one after the other, and the app’s Back twice: nothing leads back from your own place', async () => {
  for (const around of [0, 260]) {
    const { p, spot } = await begun(), at = (b) => p.waitForFunction((b) => AX.state.page.flow.place().block === b, b), way = () => p.locator('.way-back').count();
    await p.waitForFunction((b) => AX.state.route.state?.block === b, spot); const seen = [];
    for (const n of [20, 12]) { const was = await p.evaluate(() => AX.state.page.flow.place().block); await go(p, `#reader/${C}42?at=${C}42:${n}`); await p.waitForFunction((b) => AX.state.page.flow.place().block !== b, was); if (around) { await roll(p, around); await p.waitForFunction(() => !location.hash.includes('?')); } seen.push(await p.evaluate(() => AX.state.page.flow.place().block)); }
    await p.evaluate(() => history.back()); await at(seen[0]); equal(await way(), 1, 'the first passage'); await p.evaluate(() => history.back()); await at(spot); await p.waitForFunction(() => !document.querySelector('.way-back')); equal(await kept(p), HERE, 'your place');
    await p.evaluate(() => history.forward()); await at(seen[0]); await p.waitForSelector('.way-back'); await p.evaluate(() => history.forward()); await at(seen[1]); equal(await way(), 1, 'and forward again'); await p.click('.way-back'); await at(seen[0]); await p.click('.way-back'); await at(spot); equal(await way(), 0, 'by the word at the foot'); await p.close();
  }
});
await check('a book you have not begun stays so when you look something up in it', async () => {
  const p = await t.page('#library', { ready: '.page.library' }); await go(p, '#reader/t-phaedrus-1?at=t-phaedrus-1:40'); await active(p, 't-phaedrus-1'); await p.waitForFunction(() => AX.store.get('visiting', null)); equal(await p.evaluate(() => [AX.store.get('place.w-phaedrus', null), AX.store.get('last.w-phaedrus', null)]), [null, null], 'nothing kept');
  await go(p, '#library/w-phaedrus'); await p.waitForSelector('#book-w-phaedrus[aria-selected=true]'); await p.click('#book-w-phaedrus'); await active(p, 't-phaedrus-1'); await p.waitForFunction(() => AX.state.page.flow.place().book < .01); await p.close();
});
await check('another book in between, and back in the history: it is still a passage you came for', async () => {
  const { p } = await begun(); await come(p); await roll(p, 300); await p.waitForFunction((h) => location.hash === h, '#reader/' + C + '100'); await go(p, '#library'); await p.waitForSelector('.page.library'); await go(p, '#reader/t-phaedrus-1'); await active(p, 't-phaedrus-1'); await p.waitForFunction(() => !AX.store.get('visiting', null) && AX.store.get('last.reader') === 't-phaedrus-1');
  await p.evaluate(() => history.go(-2)); await active(p, C + '100'); await p.waitForSelector('.way-back'); await roll(p, 200); equal([await p.textContent('.way-back'), await kept(p)], ['Back to Chapter 42', { ...AWAY, all: 't-phaedrus-1' }], 'as it was');
  await go(p, '#reader/' + BOOK); await active(p, C + '42'); await p.waitForFunction(() => !document.querySelector('.way-back')); equal(await kept(p), HERE, 'the book itself, asked for from here'); await p.close();
});
await t.finish();
