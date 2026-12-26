// An evening with five books at once: when the app has been closed, each goes on at the words you stopped at.
import { openReader, equal, ok, at } from './helpers/reader.mjs';
import { waitInPage } from './ui-harness.mjs';

const BOOKS = [['w-moby-dick', 41], ['w-frankenstein', 7], ['w-walden-and-on-the-duty-of-civil-disobedience', 5], ['w-heart-of-darkness', 2], ['w-phaedrus', 1]];
const t = await openReader(BOOKS.map(([id]) => id)), check = t.runner.check, turn = (p, on) => p.evaluate((on) => AX.state.page.flow.setType({ turned: on }), on);
const here = (p, id) => p.waitForFunction((id) => { const P = AX.state.page; return P && ALEXANDRIA.get(P.id)?.workId === id && P.flow.place(); }, id), rest = (p, x) => p.waitForFunction((x) => { const k = AX.store.get('place.' + x.work, null); return k?.textId === x.textId && k.block === x.block && k.at === x.at; }, x);

for (const turned of [false, true]) await check('five books, each a little further, and all five where you stopped when the app is opened again' + (turned ? ', with turned pages' : ''), async () => {
  const p = await t.page('#library', { ready: '.shelf [role=option]' }), left = [];
  for (const [work, nth] of BOOKS) {
    const id = await p.evaluate(async ([work, nth]) => (await (await fetch(`/api/works/${work}/texts`)).json()).texts[nth].id, [work, nth]); await p.evaluate((id) => { location.hash = '#reader/' + id; }, id); await here(p, work);
    if (turned) { await turn(p, true); for (let i = 0; i < 2; i++) { const was = await at(p); await p.keyboard.press('PageDown'); await p.waitForFunction((w) => { const x = AX.state.page.flow.place(); return x.sheet !== w.sheet || x.textId !== w.textId; }, was); } }
    else { const was = await at(p); await p.mouse.move(640, 400); await p.mouse.wheel(0, 700 + 90 * nth); await p.waitForFunction((b) => AX.state.page.flow.place().book !== b, was.book); }
    await p.evaluate(() => new Promise((r) => setTimeout(r, 400))); const x = { work, ...(await at(p)) }; ok(x.block || turned, 'at a paragraph of ' + work); /* two pages on may be the opening of the next chapter */ await rest(p, x); left.push(x);
  }
  await waitInPage(p, async (n) => { const s = JSON.stringify(await (await fetch('/api/state')).json()); return n.every((x) => s.includes(x)); }, left.map((x) => x.block || x.textId)); await p.close(); await t.restart();
  const q = await t.page('#library', { ready: '.shelf [role=option]' });
  for (const x of left) {
    await q.evaluate((id) => { location.hash = '#library/' + id; }, x.work); await q.waitForFunction((id) => ALEXANDRIA.get(id) && /^Continue|^Read/.test(document.querySelector('.lib-hand .primary')?.textContent || '') && location.hash.endsWith(id), x.work); await q.click('.lib-hand .primary'); await here(q, x.work); if (turned) await turn(q, true); if (x.block) await q.waitForFunction(() => AX.state.page.flow.place().block); // a chapter opens at its title and goes to the words from there
    const now = await at(q); equal([now.textId, now.block], [x.textId, x.block], x.work); await q.evaluate(() => { location.hash = '#library'; }); await q.waitForSelector('.shelf [role=option]');
  }
  await q.close();
});
await t.finish();
