#!/usr/bin/env node
// UI test: the pictures of your graph (ui/js/mind/pictures.js): one with the title of another you threw
// away is not taken for it, and your graph wears the new one. The agent is a stand-in; the graphs, the server and the files are real.
import { must } from './helpers/pictures.mjs';
import { againSuite, LONG } from './helpers/pictures-again.mjs';

await againSuite(async ({ check, page, middle, painted, paints, back, wears }) => {
  await painted(LONG, 'what-the-lamp-leaves-on-the-water-when-the-last-boat-has-gone-ou');
  await middle(LONG.title);

  await check('one with the title of one you threw away has its own picture, and your graph wears that', async () => {
    const src = () => page.evaluate(() => document.querySelector('.sh[data-here] img').currentSrc);
    const first = await src(),
      lit = await wears();
    must(lit > 30, `it is not worn: ${lit}`);
    await back();
    await middle(LONG.title);
    await page.waitForTimeout(760);
    await page.keyboard.press('Delete');
    await page.waitForFunction(t => ![...document.querySelectorAll('.sh-title')].some(e => e.textContent === t), LONG.title);
    // The word of it lies over the choice of a graph in a window this small, and goes after eight seconds.
    await page.waitForFunction(() => /is in the trash/.test(document.getElementById('toast').textContent));
    await page.evaluate(() => (document.getElementById('toast').hidden = true));
    await paints({ ...LONG, colours: { coal: '#200604', moss: '#2c8a5c' }, pane: { colour: 'moss' } });
    await middle(LONG.title);
    must((await src()) !== first, 'it has the address of the old one');
    const green = await wears();
    must(green < 0, `your graph wears the old one still: ${lit}, then ${green}`);
  });
});
