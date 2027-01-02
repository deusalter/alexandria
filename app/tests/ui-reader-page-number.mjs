#!/usr/bin/env node
// The foot says which page of the chapter you are on, also while a way back stands in it, and however long the names are.
import { equal, ok, openReader } from './helpers/reader.mjs';

const t = await openReader(), { check } = t.runner, foot = (p) => p.evaluate(() => {
  const pos = AX.state.page.bookPages.position(AX.state.page), fmt = (v) => Number(v).toLocaleString('en-US'), want = `${fmt(pos.page)} of ${fmt(pos.total)}`;
  const n = document.querySelector('.read-n'), box = n?.getBoundingClientRect(), place = document.querySelector('.read-place').getBoundingClientRect(), footRect = document.querySelector('.read-foot').getBoundingClientRect();
  const left = document.querySelector('.read-left'), name = document.querySelector('.read-place > :is(.read-name, .way-back)');
  const near = document.querySelector('.read-foot > .acts').getBoundingClientRect(), far = document.querySelector('.read-foot > .acts.far').getBoundingClientRect();
  const mid = document.querySelector('.read-foot > .middle').getBoundingClientRect();
  const leftVis = Boolean(left && !left.hidden && getComputedStyle(left).display !== 'none' && left.getBoundingClientRect().width > 0);
  const nameVis = Boolean(name && getComputedStyle(name).display !== 'none' && name.getBoundingClientRect().width > 0);
  const nameClipped = Boolean(nameVis && name.scrollWidth > name.clientWidth + 1);
  return {
    back: document.querySelector('.way-back')?.textContent || '',
    backFull: document.querySelector('.way-back')?.dataset?.full || '',
    right: n?.textContent === want,
    whole: !!box && box.width > 0 && box.left >= place.left - 1 && box.right <= place.right + 1 && box.left >= footRect.left - 1 && box.right <= footRect.right + 1,
    clearOfActs: near.right <= mid.left + 1 && mid.right <= far.left + 1,
    leftVis, nameVis, nameClipped,
  };
});
const setZoom = async (p, px) => {
  await p.evaluate((size) => { document.documentElement.style.fontSize = size ? `${size}px` : ''; window.dispatchEvent(new Event('resize')); }, px);
  await p.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
};
const there = (p, id) => p.waitForFunction((id) => AX.state.page?.id === id && document.querySelector('.way-back'), id);

await check('a chapter opened from Contents: its pages are counted beside the way back, and the keyboard stays on that', async () => {
  const p = await t.page('#reader/t-moby-dick-42', { scroll: true }); await p.keyboard.press('c'); await p.click('.pp-row.chapter >> text=The Dart'); await there(p, 't-moby-dick-62'); await p.keyboard.press('Escape');
  const head = await foot(p);
  equal({ back: head.back, right: head.right, whole: head.whole }, { back: 'Back to Chapter 42', right: true, whole: true }, 'at its head'); const first = await p.textContent('.read-n');
  await p.focus('.way-back'); await p.evaluate(() => document.querySelector('.page-run').scrollBy(0, innerHeight * 1.2)); await p.waitForFunction((n) => document.querySelector('.read-n').textContent !== n, first);
  const next = await foot(p);
  equal([{ back: next.back, right: next.right, whole: next.whole }, await p.evaluate(() => document.activeElement.className)], [{ back: 'Back to Chapter 42', right: true, whole: true }, 'way-back'], 'a page on');
  await p.keyboard.press('Enter'); await p.waitForFunction(() => AX.state.page.id === 't-moby-dick-42' && !document.querySelector('.way-back')); ok((await foot(p)).right, 'and back again'); await p.close();
});
await check('a long name in a narrow window gives way, and the number does not', async () => {
  const p = await t.page('#reader/t-moby-dick-pre-2', { w: 560 }); await p.keyboard.press('c'); await p.click('.pp-row.chapter >> text=Loomings'); await there(p, 't-moby-dick-1'); await p.keyboard.press('Escape');
  const is = await foot(p); ok(/^Back to p\.\s*\d+/.test(is.back) && /^Back to EXTRACTS/.test(is.backFull || is.back), JSON.stringify({ back: is.back, backFull: is.backFull })); equal([is.right, is.whole, is.clearOfActs], [true, true, true], 'the number at 100%');
  await setZoom(p, 24);
  const big = await foot(p); equal([big.right, big.whole, big.clearOfActs], [true, true, true], 'the number at 150%');
  await p.close();
});
await check('order of giving way at 100% and 150% text: chapter remainder goes first, then the name shortens, the number never cuts', async () => {
  const p = await t.page('#reader/t-moby-dick-42', { w: 1920, h: 1080, query: '?theme=proof&light=night', scroll: true });
  await p.evaluate(() => document.querySelector('.page-run').scrollBy(0, innerHeight));
  await p.waitForFunction(() => document.querySelector('.read-name')?.textContent);
  for (const [label, px] of [['100%', 0], ['150%', 24]]) {
    await setZoom(p, px);
    for (const [w, h] of [[1920, 1080], [1280, 800], [900, 800], [560, 800]]) {
      await p.setViewportSize({ width: w, height: h });
      await p.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
      const st = await foot(p);
      equal([st.right, st.whole, st.clearOfActs], [true, true, true], `${label} ${w}x${h}: number uncut and clear of buttons (${JSON.stringify(st)})`);
      ok(!(st.nameClipped && st.leftVis), `${label} ${w}x${h}: "left in this chapter" must hide before the chapter name shortens (${JSON.stringify(st)})`);
      if (w === 1920 && !px) ok(st.leftVis && st.nameVis && !st.nameClipped, `100% 1920: full chapter name and remainder visible (${JSON.stringify(st)})`);
    }
  }
  await p.close();
});
await t.finish();
