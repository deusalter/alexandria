#!/usr/bin/env node
// Verifies that Scroll + Full (html.reader-full) hides the #rail-edge unfold cue (matching Facing + Full and Studio only-page)
// while keeping left-edge hover peek functional and restoring the cue when leaving Full.
import { openReader, equal, ok } from './helpers/reader.mjs';

const t = await openReader(['w-moby-dick']);
const { check } = t.runner;

await check('Scroll + Full hides #rail-edge unfold cue while preserving left-edge peek', async () => {
  const p = await t.page('#reader/t-moby-dick-42', { w: 1920, h: 1080, query: '?nav=left&theme=proof&light=night', ready: '.book .blk' });
  if (await p.locator('.book.turned').count()) {
    await p.keyboard.press('p');
    await p.waitForSelector('.book.scrolled .blk');
  }
  const cueVisible = () => p.evaluate(() => {
    const rw = document.getElementById('rail-ways');
    if (rw && !rw.hidden) return getComputedStyle(rw).display !== 'none';
    const svg = document.querySelector('#rail-edge svg');
    return Boolean(svg && getComputedStyle(svg).display !== 'none');
  });
  equal(await cueVisible(), true, 'cue is visible in windowed Scroll reading when bar is folded');

  // Enter Full (Shift+F) -> cue hides cleanly so it never collides with Proof crop marks or margins.
  await p.keyboard.press('Shift+F');
  await p.waitForFunction(() => document.documentElement.classList.contains('reader-full'));
  equal(await cueVisible(), false, 'cue hides in Scroll + Full (html.reader-full)');

  // Left-edge hover still peeks the navigation rail.
  await p.mouse.move(960, 540);
  await p.mouse.move(2, 540);
  await p.waitForFunction(() => document.documentElement.dataset.railPeek === 'true', null, { timeout: 5000 });
  ok(await p.evaluate(() => document.getElementById('head').getBoundingClientRect().right > 150), 'left rail still peeks on edge hover in Scroll + Full');
  await p.keyboard.press('Escape');
  await p.waitForFunction(() => document.documentElement.dataset.railPeek !== 'true', null, { timeout: 5000 });

  // Leave Full -> cue returns cleanly.
  await p.keyboard.press('Shift+F');
  await p.waitForFunction(() => !document.documentElement.classList.contains('reader-full'));
  equal(await cueVisible(), true, 'cue returns when leaving Full');
  await p.close();
});

await t.finish();
