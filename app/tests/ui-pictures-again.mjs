#!/usr/bin/env node
// UI test: the pictures of your graph (ui/js/mind/pictures.js), once you have some and do other things as well: one that is done
// while you are elsewhere, and the sheet you come back to. One that fails: -failed; the title of another: -another. The agent is a
// stand-in; the graphs, the server and the files are real.
import { MADE, must } from './helpers/pictures.mjs';
import { againSuite, LONG } from './helpers/pictures-again.mjs';

await againSuite(async ({ check, page, open, middle, wishes, paints, library, back }) => {
  await open();

  await check('it is there when it is done, though you have been somewhere else, and another theme came meanwhile', async () => {
    await paints(MADE);
    await middle(MADE.title);
    await wishes('a lamp');
    await paints(LONG, async () => {
      await library();
      await back();
      await page.evaluate(() =>
        window.alexandria.direct([{ agent: 'claude', verb: 'theme.switch', params: { theme: 'tacet' }, reason: 'You asked for it.' }]),
      );
      await page.waitForFunction(() => document.documentElement.dataset.theme === 'tacet');
      await page.waitForSelector('.pictures[data-ready] .sh-blank[data-making]');
    });
    await middle(LONG.title);
    must((await page.inputValue('.sh-blank input.sh-title')) === '', 'the wish still stands on the blank sheet');
  });

  await check('the sheet you leafed to is the one you come back to, however fast you went away', async () => {
    const [was, next] = await page.evaluate(() =>
      [document.querySelector('.sh[data-here]'), document.querySelector('.sh[data-here]').nextElementSibling].map(s => s.dataset.id),
    );
    // you leaf on and go away before the sheets have come to rest
    await page.evaluate(id => {
      const strip = document.querySelector('.sheets'),
        to = document.querySelector(`.sh[data-id="${id}"]`);
      strip.scrollTo({ left: to.offsetLeft + to.offsetWidth / 2 - strip.clientWidth / 2, behavior: 'instant' });
      location.hash = '#library';
    }, next);
    await page.waitForFunction(() => document.documentElement.dataset.surface === 'library' && !document.querySelector('.pictures'));
    await page.waitForTimeout(400); // whatever the closed page still had to say
    await back();
    const here = await page.evaluate(() => document.querySelector('.sh[data-here]').dataset.id);
    must(here === was || here === next, `you come back to ${here}`);
    if (here !== was) await page.evaluate(id => document.querySelector(`.sh[data-id="${id}"] img`).click(), was);
    await middle(LONG.title);
  });
});
