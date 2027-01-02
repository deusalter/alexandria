#!/usr/bin/env node
// UI test: Murmuration under your hand (part B). Near by, whichever way you go on by the arrows, there are birds in sight.
import { must, murmurationSuite } from './helpers/murmuration.mjs';

await murmurationSuite(async ({ check, page }) => {
  await check('whichever way you go on, there are birds in sight', async () => {
    await page.mouse.move(500, 420);
    for (let k = 0; k < 5; k++) await page.keyboard.press('+');
    await page.rests();
    const across = async (key, times) => {
      const seen = new Set();
      for (let k = 0; k < times; k++) {
        await page.keyboard.press(key);
        await page.rests();
        must(await page.inSight(), `no bird in sight on the way (${key})`);
        seen.add(await page.evaluate(() => Math.round(window.MURM.cam.x)));
      }
      return [...seen];
    };
    const [left, right] = [await across('ArrowLeft', 7), await across('ArrowRight', 14)];
    const wide = await page.evaluate(() => Math.max(...window.MURM.homeX) - Math.min(...window.MURM.homeX));
    must(Math.max(...right) - Math.min(...left) > wide * 0.4, 'the arrows stay with one book');
  });
});
