#!/usr/bin/env node
// Planet: the names of the books stay where they are while the pointer goes over the land and to them, and pressing one opens the card of
// that book, near the land and from afar.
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

    const summit = (await names()).find(n => n.kind === 'summit' && n.x > 300);
    const at = [summit.x + 12, summit.y + summit.h / 2];
    await page.mouse.move(...at);
    await rest();
    const after = (await names()).find(n => n.text === summit.text);
    must(after && Math.hypot(after.x - summit.x, after.y - summit.y) < 1.5, `${summit.text} moved away from under the pointer`);
    await page.mouse.click(...at);
    await page.waitForSelector('.gc');
    must((await page.locator('.gc').innerText()).includes(summit.text), `not the card of ${summit.text}`);
    await page.keyboard.press('Escape');
    await rest();
  });

  await check('pressing the name of a book opens its card', async () => {
    await page.keyboard.press('0');
    await rest();
    await page.mouse.move(640, 20);
    // beside the globe, where there is nothing but the name
    const book = (await names()).filter(n => n.kind === 'massif' && n.book && n.x > 40).sort((a, b) => a.x - b.x)[0];
    const at = [book.x + 12, book.y + book.h / 2];
    await page.mouse.move(...at);
    await graph.waitForFunction(() => document.querySelector('#gl').style.cursor === 'pointer');
    await rest();
    const after = (await names()).find(n => n.text === book.text);
    must(after && Math.abs(after.x - book.x) < 1 && Math.abs(after.y - book.y) < 1, 'the name moved away from under the pointer');
    await page.mouse.click(...at);
    await page.waitForSelector('.gc');
    const card = await page.locator('.gc').innerText();
    must(card.includes(book.text), `${book.text}: ${card.slice(0, 80)}`);
  });
});
