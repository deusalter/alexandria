#!/usr/bin/env node
// The foot says which page of the chapter you are on, also while a way back stands in it, and however long the names are.
import { equal, ok, openReader } from './helpers/reader.mjs';

const t = await openReader(), { check } = t.runner, foot = (p) => p.evaluate(() => { const pos = AX.state.page.bookPages.position(AX.state.page), fmt = (v) => Number(v).toLocaleString('en-US'), want = `${fmt(pos.page)} of ${pos.certain ? '' : '~'}${fmt(pos.total)}`, n = document.querySelector('.read-n'), box = n?.getBoundingClientRect(), place = document.querySelector('.read-place').getBoundingClientRect(); return { back: document.querySelector('.way-back')?.textContent || '', right: n?.textContent === want, whole: !!box && box.width > 0 && box.left >= place.left - 1 && box.right <= place.right + 1 }; });
const there = (p, id) => p.waitForFunction((id) => AX.state.page?.id === id && document.querySelector('.way-back'), id);

await check('a chapter opened from Contents: its pages are counted beside the way back, and the keyboard stays on that', async () => {
  const p = await t.page('#reader/t-moby-dick-42'); await p.keyboard.press('c'); await p.click('.pp-row.chapter >> text=The Dart'); await there(p, 't-moby-dick-62'); await p.keyboard.press('Escape');
  equal(await foot(p), { back: 'Back to Chapter 42', right: true, whole: true }, 'at its head'); const first = await p.textContent('.read-n');
  await p.focus('.way-back'); await p.evaluate(() => document.querySelector('.page-run').scrollBy(0, innerHeight * 1.2)); await p.waitForFunction((n) => document.querySelector('.read-n').textContent !== n, first);
  equal([await foot(p), await p.evaluate(() => document.activeElement.className)], [{ back: 'Back to Chapter 42', right: true, whole: true }, 'way-back'], 'a page on');
  await p.keyboard.press('Enter'); await p.waitForFunction(() => AX.state.page.id === 't-moby-dick-42' && !document.querySelector('.way-back')); ok((await foot(p)).right, 'and back again'); await p.close();
});
await check('a long name in a narrow window gives way, and the number does not', async () => {
  const p = await t.page('#reader/t-moby-dick-pre-2', { w: 560 }); await p.keyboard.press('c'); await p.click('.pp-row.chapter >> text=Loomings'); await there(p, 't-moby-dick-1'); await p.keyboard.press('Escape');
  const is = await foot(p); ok(/^Back to EXTRACTS/.test(is.back), is.back); equal([is.right, is.whole], [true, true], 'the number'); await p.close();
});
await t.finish();
