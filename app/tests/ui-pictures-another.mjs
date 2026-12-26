#!/usr/bin/env node
// UI test: the pictures of your graph (ui/js/mind/pictures.js): one with a long title stands whole in the window, and one with the title
// of another you threw away is not taken for it. The agent is a stand-in; the graphs, the server and the files are real.
import { must } from './helpers/pictures.mjs';
import { againSuite, LONG } from './helpers/pictures-again.mjs';

await againSuite(async ({ check, page, middle, painted, paints, back, wears }) => {
  await painted(LONG, 'what-the-lamp-leaves-on-the-water-when-the-last-boat-has-gone-ou');
  await middle(LONG.title);

  await check('a long title and a long reason stand whole in the window', async () => {
    await page.setViewportSize({ width: 1280, height: 800 });
    const [foot, sheets] = await page
      .waitForFunction(() => {
        const [a, b] = ['.sh[data-here] .sh-foot', '.sheets'].map(s => document.querySelector(s).getBoundingClientRect().bottom);
        return innerWidth === 1280 && [a, b];
      })
      .then(h => h.jsonValue());
    must(foot <= sheets, `the words end ${Math.round(foot - sheets)} px below the sheets`);
    const others = await page.evaluate(() =>
      [...document.querySelectorAll('.sh:not([data-here]) .sh-foot')].map(f => getComputedStyle(f).opacity),
    );
    must(others.length && others.every(o => o === '0'), `the words of the others stand there as well: ${others}`);
    // Whatever stands there: the largest titles, over as many words as an agent may give, where the letters are large.
    for (const theme of ['engine', 'lucubration', 'zwischenraum', 'mordant', 'tacet']) {
      await page.evaluate(
        t => window.alexandria.direct([{ agent: 'claude', verb: 'theme.switch', params: { theme: t }, reason: 'You asked for it.' }]),
        theme,
      );
      await page.waitForFunction(
        t => document.documentElement.dataset.theme === t && document.querySelector('.pictures[data-ready]'),
        theme,
      );
      await middle(LONG.title);
      const [over, moves] = await page.evaluate(async () => {
        const foot = document.querySelector('.sh[data-here] .sh-foot'),
          title = foot.querySelector('.sh-title'),
          was = [title.textContent, title.dataset.long];
        await document.fonts.ready;
        title.textContent = 'What the Lamp on the Bar Leaves';
        delete title.dataset.long;
        dispatchEvent(new Event('resize'));
        const over = foot.getBoundingClientRect().bottom - document.querySelector('.sheets').getBoundingClientRect().bottom;
        [title.textContent, title.dataset.long] = was;
        dispatchEvent(new Event('resize'));
        return [over, ['.sh-pic', '.sh-foot'].map(s => getComputedStyle(document.querySelector(s)).animationName)];
      });
      must(over <= 0, `in ${theme} the words end ${Math.round(over)} px below the sheets`);
      must(
        moves.every(m => m === 'none'),
        `in ${theme} the sheets move for someone who asked for no motion: ${moves}`,
      );
    }
    // In a small window the picture stays a picture, and the words scroll under it.
    await page.setViewportSize({ width: 900, height: 560 });
    await page.waitForFunction(() => innerWidth === 900 && document.querySelector('.sh[data-tight]'));
    const small = await page.evaluate(() => {
      const [foot, sheets, pic] = ['.sh[data-here] .sh-foot', '.sheets', '.sh[data-here] .sh-pic'].map(s => document.querySelector(s));
      return [foot.getBoundingClientRect().bottom - sheets.getBoundingClientRect().bottom, pic.getBoundingClientRect().width];
    });
    must(small[0] <= 0 && small[1] > 300, `the words end ${small[0]} px below, under a picture ${small[1]} px wide`);
  });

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
    await paints({ ...LONG, colours: { coal: '#200604', moss: '#2c8a5c' }, pane: { colour: 'moss' } });
    await middle(LONG.title);
    must((await src()) !== first, 'it has the address of the old one');
    const green = await wears();
    must(green < 0, `your graph wears the old one still: ${lit}, then ${green}`);
    await back();
  });
});
