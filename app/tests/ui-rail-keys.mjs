#!/usr/bin/env node
// The left bar opened over a small window is walked with Tab, and Escape puts it away.
import { authenticateContext, createRunner, launchBrowser, startRealServer } from './ui-harness.mjs';

const runner = createRunner();
const errors = [];
const must = (ok, what) => { if (!ok) throw new Error(what); };
let srv = null, browser = null;

try {
  srv = await startRealServer();
  browser = await launchBrowser();
  const ctx = await browser.newContext({ viewport: { width: 760, height: 600 }, reducedMotion: 'reduce' });
  await authenticateContext(ctx, srv);
  const page = await ctx.newPage();
  page.setDefaultTimeout(process.env.CI ? 20000 : 12000);
  page.on('pageerror', e => errors.push(e.message));
  await page.goto(`${srv.baseUrl}/ui/index.html?nohint&theme=mordant&light=day#library`);
  await page.waitForSelector('#rail-fold:not([hidden])');

  const at = () => page.evaluate(() => {
    const e = document.activeElement;
    return { id: e.id, label: e.getAttribute('aria-label') || '', where: e.closest('#head') ? 'bar' : e.closest('#rail-corner') ? 'top' : e.closest('#main') ? 'page' : e.id };
  });
  const open = async () => {
    await page.focus('#rail-fold');
    await page.keyboard.press('Enter');
    await page.waitForFunction(() => document.documentElement.dataset.railPeek === 'true');
    await page.focus('#rail-fold');
  };

  await runner.check('Tab goes from the button into the bar, not to the page behind it', async () => {
    await open();
    const walked = [];
    for (let i = 0; i < 60; i++) {
      await page.keyboard.press('Tab');
      const now = await at();
      walked.push(now);
      if (now.where === 'page') break;
    }
    const first = walked.findIndex(x => x.where === 'bar');
    must(first >= 0 && walked.slice(0, first).every(x => x.where === 'top'), 'before the bar: ' + JSON.stringify(walked.slice(0, 5)));
    must(walked.slice(first, -1).every(x => x.where === 'bar') && walked.at(-1).where === 'page', 'left the bar early: ' + JSON.stringify(walked));
    must(!await page.evaluate(() => document.documentElement.dataset.railPeek), 'the bar stayed over the page');
    await open();
    await page.keyboard.press('Tab');
    for (let i = 0; i < 4 && (await at()).where !== 'bar'; i++) await page.keyboard.press('Tab');
    await page.keyboard.press('Shift+Tab');
    must((await at()).where === 'top', 'Shift Tab from the top of the bar went to ' + JSON.stringify(await at()));
    await page.keyboard.press('Escape');
  });

  await runner.check('Escape puts the bar away and gives the focus back', async () => {
    await open();
    await page.keyboard.press('Tab');
    await page.keyboard.press('Tab');
    await page.keyboard.press('Tab');
    await page.keyboard.press('Escape');
    await page.waitForFunction(() => !document.documentElement.dataset.railPeek);
    must((await at()).id === 'rail-fold', 'focus went to ' + JSON.stringify(await at()));
    must(page.url().endsWith('#library'), 'Escape also went to ' + page.url());
  });

  await runner.check('Show navigation is in the Tab order once', async () => {
    const count = await page.evaluate(() => [...document.querySelectorAll('button[aria-label="Show navigation"]')].filter(b => !b.closest('[inert], [hidden]') && b.tabIndex >= 0).length);
    must(count === 1, 'in the order ' + count + ' times');
  });

  await runner.check('no page errors', async () => must(!errors.length, errors.join(' | ')));
} finally {
  if (browser) await browser.close();
  if (srv) await srv.stop();
}
process.exit(runner.finish() ? 1 : 0);
