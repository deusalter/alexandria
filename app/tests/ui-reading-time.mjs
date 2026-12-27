import { openReader, equal, ok } from './helpers/reader.mjs';
import { prepare } from './looks/reading-time.mjs';

const t = await openReader(), { check } = t.runner;
prepare(t.dir);
const chapter = '#reader/t-moby-dick-42';
await check('time beside the place uses only this book, cycles by keyboard and can be put away', async () => {
  const p = await t.page(chapter);
  const text = () => p.textContent('.read-time');
  ok((await text()).endsWith('in this chapter'), await text());
  await p.focus('.read-time');
  await p.keyboard.press('Enter');
  ok((await text()).endsWith('in this book'), await text());
  await p.keyboard.press('Space');
  ok((await text()).endsWith('on this page'), await text());
  await p.click('.read-time');
  await p.keyboard.press('y');
  await p.click('[data-k="time"]');
  await p.keyboard.press('Escape');
  equal(await p.locator('.read-time').count(), 0, 'hidden');
  await p.keyboard.press('y');
  await p.click('[data-k="time"]');
  await p.keyboard.press('Escape');
  await p.waitForSelector('.read-time');
});
for (const [w, turned] of [[1150, false], [960, true], [2200, true]]) {
  await check('words actually in sight, width ' + w, async () => {
    const p = await t.page(chapter, { w, h: 930 });
    const result = await p.evaluate(async turned => {
      const { inSight } = await import('/ui/reader/in-sight.js');
      const { wordsAt } = await import('/ui/studio/count.js');
      const { rangeOf, headOf } = await import('/ui/reader/offsets.js');
      const f = AX.state.page.flow;
      f.setType({ turned });
      const frame = () => new Promise(requestAnimationFrame);
      await frame(); await frame();
      await f.turn(1); await frame(); await frame();
      const P = f.active, s = (turned ? P.col : document.querySelector('.page-run')).getBoundingClientRect();
      const actual = inSight(f, s);
      // A slower independent census. Look at every word, including each half of a broken paragraph.
      let from, to, length = 0;
      for (const { el } of P.blocks.values()) for (const w of wordsAt(el._text || '')) {
        const r = headOf(rangeOf(el, w.at, w.at + 1)), x = (r.left + r.right) / 2, y = (r.top + r.bottom) / 2;
        if (x >= s.left && x <= s.right && y >= s.top && y <= s.bottom) { from ??= length; to = length + 1; }
        length++;
      }
      // Making a mark sets a paragraph anew, keeping the same entry in the map.
      const middle = [...P.blocks].find(([, x]) => x.el._text && [...x.el.getClientRects()].some(r =>
        r.top > s.top && r.bottom < s.bottom && r.left >= s.left - 1 && r.right <= s.right + 1));
      if (middle) {
        const [key, item] = middle, old = item.el;
        f.replaceBlock(P, key);
        if (item.el === old) throw new Error('Expected a new paragraph');
      }
      return { actual, after: middle && inSight(f, s), expected: { chapter: P.id, from, to, length }, spread: f.geo.spread };
    }, turned);
    equal(result.spread, w === 2200, 'facing pages');
    ok(result.expected.from > 0 && result.expected.to < result.expected.length, JSON.stringify(result));
    equal(result.actual, result.expected, 'word range');
    if (result.after !== undefined || !turned) equal(result.after, result.expected, 'word range after marking');
  });
}
await check('one choice stops the clock across windows', async () => {
  const p = await t.page('#settings/archive', { ready: '[aria-label="Reading time"]' });
  const choice = p.locator('[aria-label="Reading time"]');
  await choice.getByText('Do not keep', { exact: true }).click();
  await choice.locator('[aria-checked=true][data-id=no]').waitFor();
  const other = await t.page(chapter);
  const off = await other.evaluate(async () => (await import('/ui/js/archive.js')).api('POST', '/api/reading/clock', { event: 'focus' }));
  equal(off, { off: true }, 'no clock');
  equal(await other.locator('.read-time').count(), 0, 'no pace');
});
await t.finish();
