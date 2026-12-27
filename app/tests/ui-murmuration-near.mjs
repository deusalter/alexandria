#!/usr/bin/env node
// UI test: Murmuration from as near as you can come, wherever you look.
import { must, murmurationSuite } from './helpers/murmuration.mjs';

await murmurationSuite(async ({ check, page }) => {
  await check('wherever you look closely, there are birds in sight', async () => {
    for (const [x, y] of [[500, 200], [80, 60], [500, 420]]) {
      await page.mouse.move(x, y);
      for (let k = 0; k < 13; k++) await page.mouse.wheel(0, -240);
      await page.rests();
      must(await page.inSight(), `no bird in sight after looking closely at ${x}, ${y}`);
      await page.keyboard.press('0');
      await page.rests();
    }
  });
});
