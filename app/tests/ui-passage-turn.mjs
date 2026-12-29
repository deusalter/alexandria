// A long chapter on facing pages. Only a stand-in hears the question.
import { openReader, keepsNothing, ok, equal } from './helpers/reader.mjs';
import { openChapter, choose, frame } from './looks/passage-turn.mjs';
const t = await openReader(), { check } = t.runner;
const open = async () => {
  const p = await t.page('#library', { w: 1920, h: 1080, query: '?theme=proof&light=night&nohint', init: keepsNothing, ready: '.lib-lead' });
  await openChapter(p);
  return p;
};
const selected = p => p.evaluate(async () => {
  const { selected } = await import('/ui/reader/offsets.js');
  const s = getSelection(), f = AX.state.page.flow, got = selected(f.active.col.closest('.page-run'));
  const block = n => n.parentElement.closest('[data-block]')?.dataset.block;
  const r = s.getRangeAt(0), c = f.active.col.getBoundingClientRect(), mid = c.left + c.width / 2;
  const rects = [...r.getClientRects()].filter(q => q.width && q.left >= c.left - 4 && q.left < c.right);
  const both = rects.some(q => q.left < mid) && rects.some(q => q.left > mid);
  return { both, sheet: f.sheetIndex, quote: got?.quote, first: block(s.anchorNode), last: block(s.focusNode) };
});
const write = 'The white of the whale.';
const visible = p => p.waitForFunction(() => {
  const el = document.querySelector('.note .nt'), r = el?.getBoundingClientRect();
  return r?.width && r.left >= 0 && r.right <= innerWidth && r.top >= 0 && r.bottom <= innerHeight && getComputedStyle(el).visibility === 'visible';
}, null, { timeout: 4000 });

for (const back of [false, true]) for (const kind of ['gutter', 'keyboard gutter', 'turn', 'keyboard']) await check(kind + (back ? ' backwards' : ' forwards'), async () => {
  const p = await open();
  const [a, b] = await choose(p, kind, back), seen = await selected(p);
  if (kind.includes('gutter')) ok(seen.both, 'words on both sides of the fold');
  equal(seen.sheet, kind.includes('gutter') ? 1 : back ? 0 : 2);
  ok(seen.quote?.length > 160 && seen.quote.length < 1800, JSON.stringify(seen).slice(0, 250));
  if (!kind.includes('keyboard')) equal([seen.first, seen.last], [a.block, b.block]);
  if (kind === 'turn' && !back) {
    await p.click('.selbar button:text-is("Note")');
    await visible(p);
    await p.keyboard.insertText(write); await p.keyboard.press('Escape');
    await p.waitForSelector('.note[data-a^="a-"]');
    equal(await p.evaluate(() => AX.state.page.chapter.marks.find(m => m.note)?.quote), seen.quote);
    await p.keyboard.press('PageDown'); await frame(p);
    const tail = await p.evaluate(() => {
      const col = AX.state.page.col, c = col.getBoundingClientRect();
      const r = [...col.querySelectorAll('mark.hl')].flatMap(m => [...m.getClientRects()]).find(r => r.left >= c.left - 2 && r.right <= c.right + 2 && r.width > 20);
      return r && [r.left + 10, r.top + r.height / 2];
    });
    ok(tail, 'last words on the next page');
    await p.mouse.click(...tail); await visible(p);
  }
  if (kind === 'turn' && back) {
    await p.click('.selbar button:text-is("Mark")');
    await p.waitForFunction(() => AX.state.page.chapter.marks.some(m => !m.draft && !m.note));
    equal(await p.evaluate(() => AX.state.page.chapter.marks.filter(m => !m.note).map(m => m.quote).join('\n\n')), seen.quote);
  }
  if (kind === 'keyboard' && back) {
    let heard;
    await p.route('**/api/agents', r => r.fulfill({ json: [{ id: 'claude', installed: true, signedIn: true }] }));
    await p.route('**/api/summon', r => {
      heard = r.request().postDataJSON();
      return r.fulfill({ contentType: 'text/event-stream', body: 'event: delta\ndata: {"text":"The colour of snow."}\n\nevent: done\ndata: {}\n\n' });
    });
    await p.click('.selbar button:text-is("Ask")');
    await p.fill('.dl-line', 'What colour?'); await p.keyboard.press('Enter');
    await p.waitForSelector('.ans-body:has-text("The colour of snow.")', { timeout: 5000 });
    equal(heard.anchor.quote, seen.quote);
  }
});

await check('find the note from Notes and the book, also in larger type', async () => {
  const p = await open();
  for (const route of ['#human-memory/marks', '#library/w-moby-dick/details', '#human-memory/marks/w-moby-dick']) {
    await p.evaluate(route => { location.hash = route; }, route);
    if (route.endsWith('/details')) {
      await p.locator('.bs-tab').filter({ hasText: '1 note' }).click();
      await p.locator('.bs-item').filter({ hasText: write }).click();
    } else {
      await p.fill('.nc-find', 'white whale');
      await p.locator('.db-note').filter({ hasText: write }).locator('.db-quote').click();
    }
    await p.waitForSelector('.book.turned'); await visible(p);
    equal(await p.innerText('.note .nt'), write);
    if (route.endsWith('/marks')) {
      await p.keyboard.press('y'); await p.click('.dial[data-k="size"] button:text-is("+")');
      await p.keyboard.press('Escape');
    } else equal(await p.evaluate(() => AX.state.page.flow.type.size), 21);
  }
});
await t.finish();
