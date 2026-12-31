#!/usr/bin/env node
// UI test: the pictures of your graph (ui/js/mind/pictures.js). What hangs there before there is one, and that one is worn until you
// choose something else. How one is made: ui-pictures-made.mjs; one that is kept: -kept; what you stop, and what need not wait: -wait.
import { MADE, must, picturesSuite } from './helpers/pictures.mjs';

await picturesSuite(async ({ check, srv, page, open, middle, painted, red, byName }) => {
  let plain = 0;

  await check('without a painting the five drawings hang there, the one you have in front of you', async () => {
    await page.goto(`${srv.baseUrl}/ui/index.html?fresh&nohint&theme=mordant#graph`);
    await page.waitForSelector('#graph-host[data-state=ready]');
    plain = await byName();
    await open('');
    const all = await page.evaluate(() => [...document.querySelectorAll('.sh')].map(s => s.getAttribute('aria-label')));
    must(all.length === 6 && all[0] === 'A blank sheet' && all[1] === 'Cloisonné', all.join());
    await page.waitForFunction(() => document.querySelector('.sh[data-here] img').naturalWidth === 1600);
    must((await page.locator('.sh[data-here] >> text=Wear').count()) === 0, 'you are to put on what you have on');
  });

  await painted();
  await middle(MADE.title);
  await page.waitForTimeout(760); // a key soon after another is taken for typing

  await check('Enter wears it: the graph is drawn so, says whose it is, and is so again after a restart', async () => {
    await page.keyboard.press('Enter');
    await page.waitForFunction(() => location.hash === '#graph');
    for (const again of [false, true]) {
      if (again)
        await page.goto('about:blank').then(() => page.goto(`${srv.baseUrl}/ui/index.html?nohint#graph`));
      await page.waitForSelector('#graph-host[data-state=ready][data-graph=cloisonne]');
      must(/Embers Under Glass\s*Claude Code/.test(await page.locator('.gfoot-which').innerText()), 'its title is not at the foot');
      await page.waitForTimeout(700); // the picture that stood there until then has gone
      let now = 0;
      for (let i = 0; i < 60 && now <= plain + 15; i++) (await page.waitForTimeout(250), (now = await red())); // a slow computer draws the first one late
      must(now > plain + 15, `it does not wear it${again ? ' after a restart' : ''}: ${now}, and ${plain} without it`);
    }
  });

  await check('a graph chosen by its name takes it off, and Pictures leads to it again', async () => {
    const now = await byName();
    must(Math.abs(now - plain) <= 3, `it is still worn: ${now}, and ${plain} before it was`);
    await page.click('.gfoot >> text=Pictures');
    await page.waitForSelector('.pictures[data-ready]');
    await middle(MADE.title);
  });
});
