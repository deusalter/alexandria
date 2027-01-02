#!/usr/bin/env node
// UI test: Murmuration under your hand. The name that stands under a resting pointer is the one that is meant.
// Stepping by the arrows with birds in sight is in ui-murmuration-under-hand-b.mjs.
import { must, murmurationSuite } from './helpers/murmuration.mjs';

await murmurationSuite(async ({ check, page }) => {
  await check('when the view moves under a resting pointer, the name that is there now is meant', async () => {
    const at = n => [n.x + n.w / 2, n.y + n.h / 2],
      on = (n, [x, y]) => x > n.x - 6 && x < n.x + n.w + 6 && y > n.y - 6 && y < n.y + n.h + 6,
      far = await page.names();
    await page.mouse.move(5, 5);
    await page.keyboard.press('+');
    await page.rests();
    // One that stands elsewhere when all of it is seen again, where its own birds do not fly either: they would open it too.
    const moved = (await page.names()).filter(n => far.every(f => f.name !== n.name || !on(f, at(n))));
    must(moved.length, 'every name stays where it is');
    const press = async () => {
      await page.evaluate(() => (window.chosen = null));
      await page.mouse.down({ button: 'right' });
      await page.mouse.up({ button: 'right' });
      await page.rests();
      const title = await page.evaluate(() => window.chosen?.title);
      await page.keyboard.press('Escape');
      await page.keyboard.press('0');
      await page.rests();
      return title;
    };
    let one = null;
    for (const n of moved) {
      await page.keyboard.press('0');
      await page.rests();
      await page.mouse.move(5, 5);
      await page.mouse.move(...at(n));
      await page.rests();
      if ((await press()) !== n.name) { one = n; break; }
    }
    must(one, 'where a name stood, its own birds fly, whichever name it is');
    await page.mouse.move(5, 5);
    await page.keyboard.press('+');
    await page.rests();
    must((await page.names()).some(n => n.name === one.name && on(n, at(one))), `${one.name} does not come back to its place`);
    await page.mouse.move(...at(one));
    await page.rests();
    await page.keyboard.press('0');
    await page.rests();
    must(!(await page.names()).some(n => n.name === one.name && on(n, at(one))), `${one.name} is still there`);
    const title = await press();
    must(title !== one.name, `${one.name} is opened, and it is no longer there`);
    // And what was pressed is heard of here at all.
    await page.mouse.move(5, 5); // off the name that is lit, so that the others are not dim
    await page.rests();
    await page.mouse.move(...at((await page.names()).find(n => n.name === 'Lamplight')));
    await page.rests();
    const last = await press();
    must(last === 'Lamplight', `pressing Lamplight chose ${last}`);
  });
});
