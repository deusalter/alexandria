#!/usr/bin/env node
// Planet: near the land the names of the books stay where they are while the pointer goes over it and to them, and pressing one opens the
// card of that book.
import { must, planetBooksSuite } from './helpers/planet-books.mjs';

await planetBooksSuite(async ({ check, page, graph, rest, names, down }) => {
  await down(2);
  await check('the names stay while the pointer goes over the land', async () => {
    const all = (await names()).map(n => n.text);
    const dot = await graph.evaluate(() => {
      const { S, W } = window.__planet,
        f = window.frameElement.getBoundingClientRect();
      for (let k = 0; k < S.pick.length; k += 3) {
        const [i, x, y] = S.pick.slice(k, k + 3);
        if (W.head[i] !== i && x > 300 && x < innerWidth - 300 && y > 150 && y < innerHeight - 150 && !window.__planet.L.at(x, y)) return [x + f.left, y + f.top];
      }
    });
    await page.mouse.move(...dot);
    await graph.waitForFunction(() => window.__planet.S.hover >= 0);
    await rest();
    const now = new Set((await names()).map(n => n.text)),
      gone = all.filter(n => !now.has(n));
    must(gone.length < all.length / 3, `${gone.length} of ${all.length} names went: ${gone.slice(0, 6).join('; ')}`);

    const summit = (await names()).find(n => n.kind === 'summit' && n.x > 40 && n.y > 100 && n.y < 700); // clear of the edges, the bar and the foot
    const at = [summit.x + 12, summit.y + summit.h / 2];
    await page.mouse.move(...at);
    await rest();
    const after = (await names()).find(n => n.text === summit.text);
    must(after && Math.hypot(after.x - summit.x, after.y - summit.y) < 1.5, `${summit.text} moved away from under the pointer`);
    await page.mouse.click(...at, { button: 'right' });
    await page.waitForSelector('.gc');
    must((await page.locator('.gc').innerText()).includes(summit.text), `not the card of ${summit.text}`);
    await page.keyboard.press('Escape');
    await rest();
  });
});
