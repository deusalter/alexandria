#!/usr/bin/env node
// UI test: an agent you stop leaves nothing but your wish, and what you send to one waits neither for what only hangs on the
// wall nor for what you have stopped (ui/js/mind/easel.js). There is one easel, and on a slow computer a graph is long on it:
// here the Planet never comes at all.
// The agent is a stand-in; the graphs, the server and the files are real.
import fs from 'node:fs';
import path from 'node:path';
import { createSampleEpub, startRealServer, launchBrowser, authenticateContext, createRunner, importEpubApi } from './ui-harness.mjs';

const runner = createRunner(),
  errors = [];
let srv = null,
  browser = null;
const must = (ok, what) => {
  if (!ok) throw new Error(what);
};

try {
  srv = await startRealServer();
  await importEpubApi(srv.baseUrl, createSampleEpub({ title: 'Low Tide', author: 'Clara Fenwick', year: '1901' }), 'one.epub');
  browser = await launchBrowser();
  const ctx = await browser.newContext({ viewport: { width: 900, height: 560 }, reducedMotion: 'reduce' });
  await authenticateContext(ctx, srv);
  const page = await ctx.newPage();
  page.setDefaultTimeout(60000);
  page.on('pageerror', e => errors.push(e.message));
  await page.route('**/api/agents', r => r.fulfill({ json: { agents: [{ id: 'claude', installed: true, version: '1' }] } }));
  let asks = 0; // how often the agent was asked: it never answers
  await page.route('**/api/compositions/ask', () => void asks++);
  let planets = 0; // how often it was asked for
  await page.route('**/graphs/planet/index.html*', () => void planets++);
  const planet = async n => {
    for (const end = Date.now() + 60000; planets < n && Date.now() < end;) await page.waitForTimeout(50);
    must(planets >= n, `the Planet was put on the easel ${planets} times, not ${n}`);
  };
  // After forty seconds the easel gives a graph up and says so, and what is behind it comes after all: too late.
  await page.addInitScript(() => {
    window.gaveUp = 0;
    addEventListener('DOMContentLoaded', () =>
      new MutationObserver(() => {
        if (/could not be drawn/.test(document.getElementById('toast')?.textContent)) window.gaveUp++;
      }).observe(document.body, { childList: true, subtree: true }),
    );
  });
  const ask = async () => {
    await page.click('.sh-who button[data-agent=claude]');
    const send = page.locator('.sh-blank >> text=Send it');
    await send.waitFor();
    return page.evaluate(() => window.gaveUp);
  };
  const open = async () => {
    await page.goto('about:blank'); // opened once: a second loading can wait a minute for the drawings of the first
    await page.goto(`${srv.baseUrl}/ui/index.html?fresh&nohint&theme=mordant#graph/pictures`);
    await page.waitForSelector('.pictures[data-ready]');
  };

  await runner.check('stopped, nothing is kept and the wish is still there', async () => {
    await open();
    await page.keyboard.press('Home');
    await page.locator('.sh-blank .choice >> text=Cloisonné').click();
    await page.fill('.sh-blank input.sh-title', 'the sea at night');
    await ask();
    await page.click('.sh-blank >> text=Send it');
    for (const end = Date.now() + 60000; !asks && Date.now() < end;) await page.waitForTimeout(50);
    must(asks === 1, `the agent was asked ${asks} times`);
    await page.click('.sh-stop');
    await page.waitForSelector('.sh-blank:not([data-making])');
    must((await page.inputValue('.sh-blank input.sh-title')) === 'the sea at night', 'the wish has gone');
    const dir = path.join(srv.archiveDir, 'compositions');
    must(!fs.existsSync(dir) || !fs.readdirSync(dir).length, 'something was kept');
  });

  await runner.check('your picture for an agent does not wait for one that only hangs there', async () => {
    await open();
    planets = 0;
    await page.keyboard.press('Home');
    await page.locator('.sh-blank .choice >> text=Cloisonné').click();
    await page.waitForFunction(() => document.querySelector('.sh-under').naturalWidth > 0);
    await page.evaluate(() => document.activeElement.blur());
    for (let i = 0; i < 9 && (await page.getAttribute('.sh[data-here]', 'data-id')) !== 'plain-planet'; i++) {
      await page.keyboard.press('ArrowRight');
      await page.waitForTimeout(150);
    }
    await planet(1);
    await page.keyboard.press('Home');
    must((await ask()) === 0, 'it waited until the easel had given up the Planet');
    await page.click('.sh-stop');
  });

  await runner.check('stopped, an agent can be asked again at once', async () => {
    await open();
    planets = 0;
    await page.keyboard.press('Home');
    await page.locator('.sh-blank .choice >> text=Planet').click();
    await page.click('.sh-who button[data-agent=claude]');
    await planet(1);
    await page.click('.sh-stop');
    await page.waitForSelector('.sh-blank:not([data-making])');
    await page.locator('.sh-blank .choice >> text=Cloisonné').click();
    must((await ask()) === 0, 'it waited until the easel had given up what was stopped');
  });

  await page.unroute('**/graphs/planet/index.html*');
  await runner.check('Paint lays the blank sheet over one of the five, and Wear gives you that one as it is', async () => {
    await page.click('.sh-stop');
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
    must((await page.locator('.gfoot-which').count()) === 0, 'wearing a plain style should not show a painting badge');
  });
  must(!errors.length, errors.join(' | '));
} finally {
  if (browser) await browser.close();
  if (srv) await srv.stop();
}
process.exit(runner.finish() ? 1 : 0);
