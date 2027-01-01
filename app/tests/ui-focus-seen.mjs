#!/usr/bin/env node
// Where the keyboard is can be seen: on the shelf at once, on the cards and in Search, and on a book just brought in.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { authenticateContext, createRunner, launchBrowser, seedStarterArchive, startRealServer } from './ui-harness.mjs';

const runner = createRunner();
const errors = [];
const must = (ok, what) => { if (!ok) throw new Error(what); };
const THEMES = ['mordant', 'zwischenraum', 'proof', 'habitus', 'engine', 'legenda', 'glossa', 'fairsheet', 'selvedge', 'tacet', 'lucubration'];
let srv = null, browser = null;
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'focus-seen-'));

try {
  const dir = path.join(tmp, 'archive');
  seedStarterArchive(dir);
  srv = await startRealServer({ archiveDir: dir });
  browser = await launchBrowser();
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, reducedMotion: 'reduce' });
  await authenticateContext(ctx, srv);
  const page = await ctx.newPage();
  page.setDefaultTimeout(process.env.CI ? 20000 : 12000);
  page.on('pageerror', e => errors.push(e.message));
  // Listened for from the start: asked for only at the press, the press can be there first.
  const choosers = [];
  page.on('filechooser', c => choosers.push(c));
  const go = async (hash, theme = 'mordant') => {
    await page.goto('about:blank');
    await page.goto(`${srv.baseUrl}/ui/index.html?nohint&theme=${theme}&light=day#${hash}`);
  };
  const book = (name) => {
    const file = path.join(tmp, name + '.txt');
    fs.writeFileSync(file, `CHAPTER ONE\n\nThis is ${name}. ${'The lamp stood on the quay and nobody lit it. '.repeat(40)}\n\nCHAPTER TWO\n\n${'In the morning the tide had turned. '.repeat(40)}\n`);
    return file;
  };
  const tabTo = async sel => {
    for (let i = 0; i < 60; i++) {
      await page.keyboard.press('Tab');
      if (await page.evaluate(s => document.activeElement?.matches(s), sel)) return;
    }
    must(false, 'Tab never reached ' + sel);
  };
  const ringed = () => page.evaluate(() => [...document.querySelectorAll('.shelf [role=option]')].filter(e => getComputedStyle(e).outlineStyle !== 'none' && parseFloat(getComputedStyle(e).outlineWidth) > 0).map(e => e.id));

  await runner.check('a book brought in by keyboard has the focus', async () => {
    await go('library');
    for (const name of ['Alder Road', 'Birch Lane', 'Cedar Walk']) {
      const button = page.locator('button.lib-from:visible, .adding button:visible').first();
      await button.waitFor();
      await button.focus();
      await page.keyboard.press('Enter');
      await page.waitForFunction(() => document.activeElement?.matches('[role=menuitem]') && document.activeElement.textContent.trim() === 'Books from files');
      const chosen = choosers.length;
      await page.keyboard.press('Enter');
      for (let i = 0; i < 200 && choosers.length === chosen; i++) await page.waitForTimeout(100);
      const files = choosers[chosen];
      must(files, 'no file chooser for ' + name);
      await files.setFiles(book(name));
      await page.waitForFunction(n => document.activeElement?.matches('.shelf') && document.getElementById(document.activeElement.getAttribute('aria-activedescendant') || '')?.getAttribute('aria-label')?.includes(n), name).catch(async () => must(false, await page.evaluate(() => JSON.stringify([location.hash, document.activeElement.className, document.activeElement.getAttribute("aria-activedescendant"), [...document.querySelectorAll("[data-cursor]")].map(e => e.id)]))));
      must((await ringed()).length === 1, 'nothing shows which book it is: ' + (await ringed()));
    }
  });

  await runner.check('Tab to the shelf shows where you are, and the first arrow moves', async () => {
    await page.evaluate(() => localStorage.clear());
    await go('morning');
    await go('library');
    await page.waitForSelector('.shelf [role=option]');
    await tabTo('.shelf');
    const before = await ringed();
    must(before.length === 1, 'shown on the shelf: ' + before.length);
    await page.keyboard.press('ArrowRight');
    let after = await ringed();
    if (after[0] === before[0]) { await page.keyboard.press('ArrowLeft'); after = await ringed(); }
    must(after.length === 1 && after[0] !== before[0], `first arrow did not move: ${before} then ${after}`);
  });

  const look = sel => page.$eval(sel, e => { const s = getComputedStyle(e); return [s.boxShadow, s.backgroundImage, s.borderBottomColor, s.outlineStyle + s.outlineColor + s.outlineWidth].join('|'); });

  await runner.check('the Search box shows its focus in every theme', async () => {
    const unseen = [];
    for (const theme of THEMES) {
      await go('library', theme);
      await page.waitForSelector('.shelf');
      await page.keyboard.press('Control+k');
      await page.waitForFunction(() => document.activeElement?.closest('#finder .fi-field'));
      const on = await look('#finder .fi-field');
      await page.evaluate(() => document.activeElement.blur());
      if (await look('#finder .fi-field') === on) unseen.push(theme);
    }
    must(!unseen.length, 'no change in ' + unseen.join(', '));
  });

  await runner.check('the card of Explain shows its focus in every theme', async () => {
    const unseen = [];
    await go('library');
    await page.waitForSelector('.shelf [role=option]');
    const id = (await page.getAttribute('.shelf [role=option]', 'id')).slice(5);
    for (const theme of THEMES) {
      await go('reader/' + id, theme);
      await page.waitForSelector('.reading [data-block], .reading .blk, .blk');
      await page.waitForTimeout(700);
      await page.keyboard.press('j');
      await page.waitForTimeout(200);
      await page.keyboard.press('e');
      await page.waitForFunction(() => document.activeElement?.matches('.ex-card, .ex-leaf, .ex-leaf > .lf-body')).catch(async () => must(false, theme + ': focus on ' + await page.evaluate(() => document.activeElement.className + ' ' + !!document.querySelector('.ex-card, .ex-leaf'))));
      const on = await page.evaluate(() => getComputedStyle(document.activeElement).boxShadow);
      if (on === 'none') unseen.push(theme);
    }
    must(!unseen.length, 'nothing in ' + unseen.join(', '));
  });

  await runner.check('no page errors', async () => must(!errors.length, errors.join(' | ')));
} finally {
  if (browser) await browser.close();
  if (srv) await srv.stop();
  fs.rmSync(tmp, { recursive: true, force: true });
}
process.exit(runner.finish() ? 1 : 0);
