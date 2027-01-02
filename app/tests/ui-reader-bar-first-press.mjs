// A visible control in the navigation bar always answers the first press (part A: Proof night 1920x1080 + Full mode).
// Mordant day 1280x800 + top bar are in ui-reader-bar-first-press-b.mjs.
import { openReader, keepsNothing } from './helpers/reader.mjs';
import { pressControlOnce, runThemeFirstPressChecks } from './helpers/reader-bar-first-press.mjs';

const t = await openReader(['w-moby-dick']);
const { check } = t.runner;

await runThemeFirstPressChecks(t, {
  label: 'Proof night 1920x1080',
  query: '?theme=proof&light=night&nav=left',
  w: 1920,
  h: 1080,
});

await check('Full mode with peeking left bar answers first press on Library', async () => {
  const p = await t.page('#reader/t-moby-dick-42', { w: 1280, h: 800, query: '?theme=proof&light=night&nav=left', reduced: false, init: keepsNothing });
  await p.click('.read-foot button:text-is("Pages")');
  await p.waitForSelector('.book.turned.spread');
  await p.evaluate(() => document.documentElement.classList.add('reader-full'));
  await p.mouse.move(640, 400);
  await p.keyboard.press('ArrowRight');
  await p.waitForFunction(() => !document.querySelector('.leaf-stage.active') && document.body.classList.contains('book-away'), null, { timeout: 6000 });

  await p.mouse.move(2, 360, { steps: 6 });
  await p.waitForFunction(() => (
    document.documentElement.dataset.railPeek === 'true'
    && document.getElementById('head').getBoundingClientRect().left >= -1
    && parseFloat(getComputedStyle(document.getElementById('head')).opacity) > 0.1
  ), null, { timeout: 4000 });
  await pressControlOnce(p, '#places a[href="#library"]');
  await p.waitForSelector('.page.library', { timeout: 5000 });
  await p.close();
});

await t.finish();
