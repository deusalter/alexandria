#!/usr/bin/env node
// Verifies that toggling Pages (p) between Facing pages and Scroll preserves the reader's mid-chapter place in both directions.
import { openReader, ok } from './helpers/reader.mjs';

const t = await openReader(['w-moby-dick']);
const { check } = t.runner;

await check('toggling Pages between Facing and Scroll keeps your mid-chapter reading place in both directions', async () => {
  const p = await t.page('#reader/t-moby-dick-42', { w: 1920, h: 1080, query: '?theme=proof&light=night', ready: '.book .blk' });
  const visibleBlocks = () => p.evaluate(() => {
    const vw = window.innerWidth, vh = window.innerHeight;
    return [...document.querySelectorAll('.book .blk')]
      .filter((b) => {
        const r = b.getBoundingClientRect();
        return r.width > 10 && r.height > 5 && r.right > 5 && r.left < vw - 5 && r.bottom > 20 && r.top < vh - 20;
      })
      .map((b) => b.dataset.block);
  });

  if (!(await p.locator('.book.turned').count())) {
    await p.keyboard.press('p');
    await p.waitForSelector('.book.turned.spread');
  }
  for (let i = 0; i < 3; i++) {
    await p.keyboard.press('ArrowRight');
    await p.waitForFunction(() => !document.querySelector('.leaf-stage.active'));
  }
  const facingBefore = await visibleBlocks();
  ok(facingBefore.length > 0 && !facingBefore.includes('t-moby-dick-42:1'), `advanced deep into chapter 42 (${JSON.stringify(facingBefore)})`);

  // Facing -> Scroll must land on the exact same paragraphs, never back at paragraph 1.
  await p.keyboard.press('p');
  await p.waitForSelector('.book.scrolled .blk');
  await p.waitForTimeout(200);
  const scrolledMid = await visibleBlocks();
  ok(scrolledMid.some((id) => facingBefore.includes(id)), `Facing -> Scroll kept place (facing=${JSON.stringify(facingBefore)}, scroll=${JSON.stringify(scrolledMid)})`);
  ok(!scrolledMid.includes('t-moby-dick-42:1'), `Facing -> Scroll did not jump back to paragraph 1 (${JSON.stringify(scrolledMid)})`);

  // Scroll further down and switch Scroll -> Facing: must keep the new scrolled paragraph!
  await p.evaluate(() => { document.querySelector('.page-run').scrollBy(0, 750); });
  await p.waitForTimeout(200);
  const scrolledLower = await visibleBlocks();
  ok(scrolledLower.length > 0 && !scrolledLower.includes('t-moby-dick-42:1'), `scrolled deeper in chapter 42 (${JSON.stringify(scrolledLower)})`);

  await p.keyboard.press('p');
  await p.waitForSelector('.book.turned.spread');
  await p.waitForTimeout(200);
  const facingBack = await visibleBlocks();
  ok(facingBack.some((id) => scrolledLower.includes(id)), `Scroll -> Facing kept place (scroll=${JSON.stringify(scrolledLower)}, facing=${JSON.stringify(facingBack)})`);
  ok(!facingBack.includes('t-moby-dick-42:1'), `Scroll -> Facing did not jump back to paragraph 1 (${JSON.stringify(facingBack)})`);
  await p.close();
});

await t.finish();
