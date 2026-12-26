#!/usr/bin/env node
// UI test: the pictures of your graph (ui/js/mind/pictures.js), once you have some and do other things as well: one that is done
// while you are elsewhere, one that fails. A long title, and the title of another: -another. The agent is a stand-in; the graphs, the server
// and the files are real.
import { MADE, must } from './helpers/pictures.mjs';
import { againSuite, LONG } from './helpers/pictures-again.mjs';

await againSuite(async ({ check, page, open, until, middle, wishes, paints, library, back }) => {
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

  await check('you are told of one that failed while you were elsewhere, and find your wish again', async () => {
    await wishes('a storm');
    await paints(null, library);
    await until('the word of it', () => /reached its limit/.test(document.getElementById('toast').textContent));
    await page.click('#toast button');
    await page.waitForSelector('.pictures[data-ready] .sh-blank[data-here] .sh-failed');
    must((await page.inputValue('.sh-blank input.sh-title')) === 'a storm', 'the wish has gone');
    await page.fill('.sh-blank input.sh-title', '');
  });

  await check('you are told of one that failed while you looked at another picture, and are taken to your wish', async () => {
    await wishes('a frost');
    await paints(null, async () => {
      await page.waitForTimeout(760); // a key soon after another is taken for typing
      await page.keyboard.press('ArrowRight');
      await middle(LONG.title);
    });
    await until('the word of it', () => /reached its limit/.test(document.getElementById('toast').textContent));
    await page.click('#toast button');
    await page.waitForSelector('.sh-blank[data-here] .sh-failed');
    await page.fill('.sh-blank input.sh-title', '');
    const why = await page.evaluate(async () =>
      (await import('/ui/js/mind/compositions.js'))
        .takeIn(new File(['{"graph":"toString","title":"Bad"}'], 'bad.json'))
        .catch(e => e.message),
    );
    must(why === 'That file is not a picture of a graph.', `a file that is none is taken for one: ${why}`);
  });

  await check('arrows go from graph to graph, and the keyboard stays there', async () => {
    const on = () => page.evaluate(() => (document.activeElement.closest('.sh-blank .choice') ? document.activeElement.textContent : null));
    await page.locator('.sh-blank .choice [aria-checked=true]').focus();
    const seen = [await on()];
    for (let i = 0; i < 2; i++) {
      await page.keyboard.press('ArrowRight');
      await page.waitForTimeout(150);
      seen.push(await on());
    }
    must(seen.every(Boolean) && new Set(seen).size === 3, `it is on ${seen}`);
  });
});
