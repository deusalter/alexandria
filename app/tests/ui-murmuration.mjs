#!/usr/bin/env node
// UI test: finding your way in Murmuration. A name stands beside its own flock from however near you look, pressing it takes
// you to the book and Esc back, and a title is written as it is. Shared-flock 60-book check is in ui-murmuration-many.mjs.
import { must, murmurationSuite, SIGNS, SIZE } from './helpers/murmuration.mjs';

await murmurationSuite(async ({ check, page }) => {
  await check('every flock has its name, written as it is', async () => {
    const names = (await page.names()).map(n => n.name);
    must(names.length === 6 && names.includes(SIGNS), `named: ${names.join(' | ')}`);
  });

  await check('a name stands beside its own flock, and its line ends there, from far and from near', async () => {
    let seen = 0;
    for (const nearer of [0, 1, 1, 1]) {
      if (nearer) await page.keyboard.press('+');
      await page.rests();
      for (const { name, gap, end } of await page.gaps()) {
        seen++;
        must(gap < 75, `${name} stands ${Math.round(gap)} from its flock`);
        must(end < 14, `the line of ${name} ends ${Math.round(end)} from its flock`);
      }
    }
    must(seen > 8, `only ${seen} names were seen`);
    await page.keyboard.press('0');
    await page.rests();
  });

  await check('a right press on a name shows its book, and Esc goes back to where you were', async () => {
    const view = () => page.evaluate(() => JSON.stringify(window.graph.view())),
      before = await view(),
      { x, y, w, h } = (await page.names()).find(n => n.name === 'Lamplight');
    await page.evaluate(() => (window.chosen = null));
    await page.mouse.move(x + w / 2, y + h / 2);
    await page.rests();
    await page.evaluate(() => new Promise(done => setTimeout(done, 1500))); // resting on it brings the flock down, and it is still the name you mean
    await page.mouse.move(x + w / 2 + 1, y + h / 2);
    await page.rests();
    must((await page.evaluate(() => document.getElementById('gl').style.cursor)) === 'pointer', 'a name does not look as if it could be pressed');
    await page.mouse.down({ button: 'right' });
    await page.mouse.up({ button: 'right' });
    await page.waitForFunction(() => window.chosen);
    await page.rests();
    const chosen = await page.evaluate(() => window.chosen);
    must(chosen.title === 'Lamplight' && chosen.kind === 'work', `chosen: ${chosen.kind} ${chosen.title}`);
    const birds = await page.evaluate(() => window.MURM.members(window.MURM.cl.findIndex(k => k.name === 'Lamplight')).map(i => window.graph.at(i)));
    must(birds.every(at => at && at[0] > 0 && at[0] < SIZE.width - 340 && at[1] > 0), 'not all of the book is in the free part of the window');
    await page.keyboard.press('Escape');
    await page.rests();
    must((await view()) === before, `not back: ${await view()} from ${before}`);
    must((await page.evaluate(() => window.chosen)) === null, 'the book is still chosen');
  });
});
