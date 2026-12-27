#!/usr/bin/env node
// What can be done with the words you select stands beside them: never on them, and never out of sight.
import { equal, ok, openReader } from './helpers/reader.mjs';

const t = await openReader(), { check } = t.runner, C = 't-moby-dick-42', settled = (p) => p.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
// Selects from one line of the page to another, counted from its first, or from words above what you see. Tells whether the menu lies on them, and whether all of it is in sight.
async function choose(p, from, to) {
  await p.evaluate(([from, to, C]) => {
    const col = document.querySelector(`.book[data-text="${C}"] .column`), s = document.querySelector('.page-run').getBoundingClientRect(), x = col.getBoundingClientRect().left + 40, step = parseFloat(getComputedStyle(col.querySelector('.blk')).lineHeight), top = Math.max(s.top, col.getBoundingClientRect().top);   // an open book has a margin above its first line
    const at = (n, more) => { const q = document.caretPositionFromPoint(x + more, top + 14 + n * step); return [q.offsetNode, q.offset]; };
    const above = () => [document.createTreeWalker([...col.querySelectorAll('.blk')].findLast((b) => b._text && b.getBoundingClientRect().top < s.top - 60), 4).nextNode(), 1];
    getSelection().setBaseAndExtent(...(from === 'above' ? above() : at(from, 0)), ...at(to, 200));
  }, [from, to, C]);
  await p.waitForSelector('.selbar:not([hidden])'); await settled(p);
  const is = await p.evaluate(() => {
    const b = document.querySelector('.selbar').getBoundingClientRect(), run = document.querySelector('.page-run').getBoundingClientRect(), on = [...getSelection().getRangeAt(0).getClientRects()].filter((q) => q.width > 1 && q.left < b.right && q.right > b.left && q.top < b.bottom - 1 && q.bottom > b.top + 1);
    return { covers: on.length, inSight: b.top >= run.top && b.bottom <= run.bottom && b.left >= 0 && b.right <= innerWidth };
  });
  await p.evaluate(() => getSelection().removeAllRanges()); await p.waitForSelector('.selbar', { state: 'hidden' }); return is;
}
async function open(type, w, h) {
  const p = await t.page('#reader/' + C, { w, h });
  await p.evaluate(async ([type, C]) => { const { flow } = AX.state.page; flow.setType({ ...flow.type, ...type }); await flow.go(C, { block: C + ':8', at: 300, top: 0 }); }, [type, C]); await settled(p); return p;
}

for (const [how, type, w, h] of [['scrolled', {}, 1280, 800], ['turned', { turned: true }, 1280, 800], ['on two pages', { turned: true }, 1920, 1080]]) await check(`words at the head of the page, ${how}: the menu stands under the last line of them`, async () => {
  const p = await open(type, w, h);
  for (const [from, to] of [[1, 1], [1, 2], [1, 6], [9, 12]]) equal(await choose(p, from, to), { covers: 0, inSight: true }, `lines ${from} to ${to}`);
  await p.close();
});
await check('words that begin above what you see: the menu is in sight', async () => {
  const p = await open({}, 1280, 800); equal(await choose(p, 'above', 5), { covers: 0, inSight: true }, 'up to the sixth line'); ok((await choose(p, 'above', 20)).inSight, 'nearly all of the page'); await p.close();
});
await t.finish();
