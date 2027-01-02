// A visible control in the navigation bar always answers the first press (part B: Mordant day 1280x800 + top bar).
// Proof night 1920x1080 + Full mode are in ui-reader-bar-first-press.mjs.
import { openReader, ok, keepsNothing } from './helpers/reader.mjs';
import { runThemeFirstPressChecks } from './helpers/reader-bar-first-press.mjs';

const t = await openReader(['w-moby-dick']);
const { check } = t.runner;

await runThemeFirstPressChecks(t, {
  label: 'Mordant day 1280x800',
  query: '?theme=mordant&light=day&nav=left',
  w: 1280,
  h: 800,
});

await check('Top bar faded wakes only on first press; once visible, first press on Library navigates', async () => {
  const p = await t.page('#reader/t-moby-dick-42', { w: 1280, h: 800, query: '?theme=mordant&light=day&nav=top', reduced: false, init: keepsNothing });
  await p.click('.read-foot button:text-is("Pages")');
  await p.waitForSelector('.book.turned.spread');
  await p.mouse.move(640, 400);
  await p.keyboard.press('ArrowRight');
  await p.waitForFunction(() => !document.querySelector('.leaf-stage.active') && document.body.classList.contains('book-away') && parseFloat(getComputedStyle(document.getElementById('head')).opacity) <= 0.01, null, { timeout: 6000 });

  const libBox = await p.locator('#places a[href="#library"]').boundingBox();
  const lx = Math.round(libBox.x + libBox.width / 2), ly = Math.round(libBox.y + libBox.height / 2);
  await p.mouse.click(lx, ly);
  await p.waitForFunction(() => !document.body.classList.contains('book-away'), null, { timeout: 4000 });
  ok(await p.evaluate(() => location.hash.startsWith('#reader/')), 'first press on faded top bar wakes only');

  await p.waitForFunction(() => parseFloat(getComputedStyle(document.getElementById('head')).opacity) >= 0.9, null, { timeout: 3000 });
  await p.mouse.click(lx, ly);
  await p.waitForSelector('.page.library', { timeout: 5000 });
  await p.close();
});

await t.finish();
