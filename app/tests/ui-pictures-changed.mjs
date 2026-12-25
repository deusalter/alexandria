#!/usr/bin/env node
// UI test: a picture of your graph changed by an agent, one that is stopped, and the blank sheet laid over one of the five
// (ui/js/mind/pictures.js). The agent is a stand-in; the graphs, the server and the files are real.
import { MADE, must, picturesSuite } from './helpers/pictures.mjs';

await picturesSuite(async ({ check, page, asked, says, middle, kept, painted }) => {
  await painted();

  await check(
    'Change lays the sheet over a picture: an agent gets that one and what should be different, and the first stays',
    async () => {
      const n = await page.evaluate(() => window.asked.length),
        before = kept();
      await page.keyboard.press('Home');
      await page.keyboard.press('ArrowRight');
      await page.click('.sh[data-here] >> text=Change');
      await page.waitForSelector('.sh-blank[data-here][data-over]');
      await page.waitForFunction(() => document.querySelector('.sh-under').naturalWidth > 0);
      await page.keyboard.type('colder');
      await page.click('.sh-who button[data-agent=claude]');
      await page.click('.sh-blank >> text=Send it');
      const { from, wish, graph, composition } = await asked(n + 1);
      must(/^embers-under-glass/.test(from) && wish === 'colder' && graph === 'cloisonne' && !composition, `${from}, ${wish}, ${graph}`);
      await says('done', { composition: { ...MADE, title: 'Cold Glass', colours: { coal: '#041022', ember: '#2060e0' } } });
      must((await asked(n + 2)).from === from, 'at its second look it does not know what it was to change');
      await says('done', { done: true });
      await middle('Cold Glass');
      must(kept() === `cold-glass.jpg,cold-glass.json,${before}`, kept());
      must((await page.locator('.sh-blank[data-over]').count()) === 0, 'the sheet still lies on it');
    },
  );

  await check('stopped, nothing is kept and the wish is still there', async () => {
    await page.keyboard.press('Home');
    const before = kept(),
      n = await page.evaluate(() => window.asked.length);
    await page.fill('.sh-blank input.sh-title', 'the sea at night');
    await page.click('.sh-who button[data-agent=antigravity]');
    await page.click('.sh-blank >> text=Send it');
    await asked(n + 1);
    await page.click('.sh-stop');
    await page.waitForSelector('.sh-blank:not([data-making])');
    must((await page.inputValue('.sh-blank input.sh-title')) === 'the sea at night', 'the wish has gone');
    must(kept() === before, 'something was kept');
  });

  await check('Paint lays the blank sheet over one of the five, and Wear gives you that one as it is', async () => {
    await page.click('.sh-blank .choice >> text=Planet');
    await page.evaluate(() => document.activeElement.blur());
    await page.waitForTimeout(760);
    await page.keyboard.press('End');
    await page.click('.sh[data-here] >> text=Paint');
    await page.waitForFunction(() => /Pixelfield/.test(document.querySelector('.sh-blank .choice [aria-checked=true]')?.textContent));
    await page.evaluate(() => document.activeElement.blur());
    await page.waitForTimeout(760);
    await page.keyboard.press('End');
    await page.click('.sh[data-here] >> text=Wear');
    await page.waitForSelector('#graph-host[data-state=ready][data-graph=pixelfield]');
    must(/^Pixelfield/.test(await page.locator('.gfoot-which').innerText()), 'its name is not at the foot');
  });
});
