#!/usr/bin/env node
// An empty archive: adding all ten of the classics it offers, while you close the window, stop it, begin again, and in a second window.
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { authenticateContext, startRealServer, waitForCondition } from './ui-harness.mjs';
import { firstRunSuite, ok, ten } from './helpers/first-run.mjs';

await firstRunSuite(async ({ check, browser, pageErrors }) => {
  // An archive with windows of its own, one after the other, as after closing the app: nothing is kept in the browser.
  const closing = async (what) => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'alex-the-rest-')); let one = null, asked = 0;
    // answers: how many of the ten the server is let answer, then what becomes of the next.
    const start = async (answers, then, hash = '#library') => {
      one = await startRealServer({ archiveDir: dir }); asked = 0;
      const context = await browser.newContext({ viewport: { width: 1280, height: 800 } }), window = await context.newPage(); await authenticateContext(context, one); window.on('pageerror', (e) => pageErrors.push(e.message));
      await window.route('**/api/starters/*', (r) => (asked++ < answers ? r.continue() : then(r)));
      await window.goto(`${one.baseUrl}/ui/index.html?theme=mordant&nohint${hash}`); return window;
    };
    const close = async (window) => { await window.context().close(); await one.stop(); one = null; }, there = async () => (await fs.readdir(path.join(dir, 'books'))).length;
    try { await what({ start, close, there, asked: () => asked, line: (window) => window.locator('.adding').innerText(), toCome: (window) => window.evaluate(async () => (await import('/ui/js/store.js')).store.get('ten.coming', []).length) }); }
    finally { if (one) await one.stop(); await fs.rm(dir, { recursive: true, force: true, maxRetries: 5 }); }
  };
  // Each has an archive, a server and a window of its own: two at a time.
  const checks = [
    () => check('Add all goes on after the window was closed, once and at the next start only', () => closing(async ({ start, close, there, asked, line, toCome }) => {
      let window = await start(2, () => {}); await ten(window); await window.getByRole('button', { name: 'Add all' }).click();
      await waitForCondition(() => asked() === 3, 'it does not come to the third', 30000); ok(/^Adding, 8 left\s+Stop$/.test(await line(window)), await line(window)); await close(window); ok(await there() === 2, `${await there()} are there`);
      window = await start(1, (r) => r.abort(), '#graph'); await waitForCondition(async () => /^7 not added\./.test(await window.locator('#toast').innerText()), 'it does not go on, or does not say what is missing', 30000); ok(asked() === 2 && await there() === 3, `asked ${asked()} times, ${await there()} are there`);
      await window.evaluate(() => { location.hash = '#library/classics'; }); await ten(window); ok(await window.locator('.shelf .offered').count() === 8, 'the missing ones are not offered'); // seven and the guide
      ok(await window.getByRole('button', { name: 'Add the rest' }).getAttribute('aria-disabled') === 'false', 'they cannot be added by hand'); await close(window);
      window = await start(Infinity, null); await waitForCondition(async () => await window.locator('.shelf [role=option]').count() === 10, 'the rest is not on the shelf', 60000); ok(asked() === 7 && await there() === 10, `asked ${asked()} times, ${await there()} are there`); await close(window);
      window = await start(Infinity, null); await window.waitForSelector('.shelf [role=option]'); ok(!await toCome(window) && asked() === 0, 'it asks for them again'); await close(window);
    })),
    () => check('Stop stops them for good: the one on its way still comes, the others are offered', () => closing(async ({ start, close, there, asked, line, toCome }) => {
      let last = null, window = await start(1, (r) => { last = r; }); await ten(window); await window.getByRole('button', { name: 'Add all' }).click(); await waitForCondition(() => last, 'it does not come to the second', 30000);
      await window.getByRole('button', { name: 'Stop' }).click(); ok(await window.locator('.adding').isHidden(), await line(window)); ok(await window.evaluate(() => document.activeElement.matches('.lib-import')), 'the keyboard is left nowhere');
      await last.continue(); await waitForCondition(async () => await window.locator('.shelf .offered').count() === 9, 'the one on its way did not come', 30000); ok(await window.getByRole('button', { name: 'Add the rest' }).getAttribute('aria-disabled') === 'false', 'the others are not offered'); // eight and the guide
      await close(window); window = await start(Infinity, null); await window.waitForSelector('.shelf [role=option]'); ok(!await toCome(window) && asked() === 0 && await there() === 2, `asked ${asked()} times, ${await there()} are there`); await close(window);
    })),
    () => check('Stop, and Add all again at once: every one comes, and is asked for once', () => closing(async ({ start, close, there, asked, toCome }) => {
      // Pressed again while the first is still on its way, and again once it is there and the page is only being told of it.
      let first = null, slow = false; const window = await start(0, (r) => (first ? r.continue() : (first = r))), all = (name) => window.getByRole('button', { name }).click(), stop = () => window.getByRole('button', { name: 'Stop' }).click();
      await window.route('**/api/session/ticket', async (r) => { if (slow) await new Promise((done) => setTimeout(done, 1500)); await r.continue().catch(() => {}); });
      await ten(window); await all('Add all'); await waitForCondition(() => first, 'nothing is asked for'); await stop(); await all('Add all'); await waitForCondition(() => asked() === 3, 'it does not begin again', 30000); await stop();
      slow = true; await first.continue(); await waitForCondition(async () => await there() >= 2, 'the first does not come', 30000); await all('Add the rest'); await window.waitForTimeout(400); slow = false;
      await waitForCondition(async () => await there() === 10 && !await toCome(window) && await window.locator('.adding').isHidden(), 'some never come', 60000); ok(asked() === 10, `asked ${asked()} times`); await close(window);
    })),
    () => check('Stop in another window stops them here too', () => closing(async ({ start, close, there, asked, toCome }) => {
      let last = null; const window = await start(1, (r) => { last = r; }); await ten(window); await window.getByRole('button', { name: 'Add all' }).click(); await waitForCondition(() => last, 'it does not come to the second', 30000);
      const other = await window.context().newPage(); await other.route('**/api/starters/*', () => {}); await other.goto(window.url().replace(/#.*/, '#library')); await other.getByRole('button', { name: 'Stop' }).click(); await waitForCondition(async () => !await toCome(other), 'they are still to come'); await other.evaluate(async () => (await import('/ui/js/store.js')).store.settled());
      await last.continue(); await waitForCondition(() => window.locator('.adding').isHidden(), 'it goes on here', 30000); ok(asked() === 2 && await there() === 2, `asked ${asked()} times, ${await there()} are there`); await close(window);
    })),
    () => check('while they come, everything stands in a narrow window, a menu stays open, and one that is missing is named', () => closing(async ({ start, close, there, asked }) => {
      let window = await start(1, () => {}); await ten(window); await window.getByRole('button', { name: 'Add all' }).click(); await waitForCondition(() => asked() === 2, 'it does not come to the second', 30000);
      for (const width of [680, 860]) { await window.setViewportSize({ width, height: 800 }); const out = await window.locator('.lib-lead').evaluate((e) => [...e.querySelectorAll('h1, button, a')].filter((x) => x.checkVisibility() && (x.getBoundingClientRect().right > innerWidth || x.getBoundingClientRect().left < 0)).map((x) => x.textContent)); ok(!out.length, `${width}: out of the window: ${out}`); }
      await close(window);
      let go; const gate = new Promise((r) => { go = r; }); window = await start(0, async (r) => { await gate; await (asked() === 9 ? r.abort() : r.continue()); }); await waitForCondition(async () => asked() === 1 && await window.locator('.shelf [role=option]').count() === 1, 'not your shelf', 30000); await window.getByRole('button', { name: 'Add from' }).click(); await window.waitForSelector('[role=menu]');
      go(); await waitForCondition(async () => / not added\./.test(await window.locator('#toast').innerText()), 'nothing is said', 60000); const said = await window.locator('#toast').innerText(); ok(/^\D.* not added\./.test(said) && await there() === 9, said); await window.waitForTimeout(700); ok(await window.locator('[role=menu]').isVisible(), 'the menu is closed under your hand');
      await window.keyboard.press('Escape'); await waitForCondition(async () => await window.locator('.shelf [role=option]').count() === 9, 'they are not on the shelf'); await close(window);
    })),
  ];
  await Promise.all([0, 1].map(async () => { while (checks.length) await checks.shift()(); }));
});
