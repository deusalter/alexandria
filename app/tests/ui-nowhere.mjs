#!/usr/bin/env node
// UI test: an address that is none, an archive that is closed and a server that is away are pages in the look you wear, not the browser's.
import assert from 'node:assert/strict';
import { authenticateContext, createRunner, launchBrowser, startRealServer, waitForCondition } from './ui-harness.mjs';

const runner = createRunner(), { check } = runner;
let srv, browser;
try {
  [srv, browser] = await Promise.all([startRealServer(), launchBrowser()]);
  const open = async () => { const context = await browser.newContext({ viewport: { width: 1280, height: 800 }, reducedMotion: 'reduce' }); await authenticateContext(context, srv); const page = await context.newPage(); page.setDefaultTimeout(10000); return { context, page }; };
  const says = (page, words) => page.getByRole('heading', { name: words, exact: true }).waitFor();

  await check('an address that is none is a page of the app, with a way on', async () => {
    const { context, page } = await open();
    for (const at of ['/nothing', '/nothing/at/all.html', '/ui/nothing.html', '/ui/nothing/']) {
      await page.goto(srv.baseUrl + at); await says(page, 'There is no such page.'); assert.ok(await page.locator('#head').isVisible(), at);
    }
    await page.waitForSelector('.nothing .is-drawn'); await page.getByRole('main').getByRole('link', { name: 'Library' }).click(); await page.waitForSelector('html[data-surface=library]');
    assert.notEqual(await page.evaluate(() => window.ALEXANDRIA_STATE?.lastPlace), '#nowhere', 'it is not where you left off'); await context.close();
  });
  await check('whatever is no page is told plainly that it is not there', async () => {
    for (const [at, headers] of [['/nothing', {}], ['/ui/nothing.js', { 'sec-fetch-dest': 'script', 'sec-fetch-site': 'same-origin' }], ['/ui/nothing.html', { accept: 'text/html' }]]) {
      const res = await fetch(srv.baseUrl + at, { headers, redirect: 'manual' }); assert.equal(res.status, 404, at); assert.deepEqual(await res.json(), { error: 'Not found.' });
    }
  });
  await check('a closed archive stands in the look that was worn last', async () => {
    const { context, page } = await open(); await page.goto(`${srv.baseUrl}/ui/index.html?fresh&nohint&theme=tacet&light=night#library`); await page.waitForSelector('html[data-surface=library]');
    const ground = await page.evaluate(() => getComputedStyle(document.body).backgroundColor), look = await page.evaluate(() => localStorage.getItem('alexandria.look')); assert.equal(look, 'tacet night'); await context.close();
    const other = await browser.newContext(), closed = await other.newPage(); await closed.addInitScript((v) => localStorage.setItem('alexandria.look', v), look); await closed.goto(srv.baseUrl + '/'); await closed.getByText('Open this archive using the link').waitFor();
    await waitForCondition(() => closed.evaluate((g) => getComputedStyle(document.body).backgroundColor === g, ground)); assert.equal(await closed.evaluate(() => document.documentElement.dataset.theme), 'tacet');
    await closed.addInitScript(() => localStorage.setItem('alexandria.look', '"><img src=x> day')); await closed.reload(); await closed.waitForSelector('html[data-theme=mordant] .no-said'); assert.equal(await closed.locator('img').count(), 0); await other.close();
  });
  await check('a page that cannot come says so in words of its own, keeps the keyboard, and comes when it can', async () => {
    const { context, page } = await open(); await page.goto(`${srv.baseUrl}/ui/index.html?fresh&nohint#library`); await page.waitForSelector('html[data-surface=library]');
    let away = true; const refuse = (r) => (away ? r.abort() : r.continue()); await page.route('**/js/places/sources.js', refuse); await page.route('**/js/places/questions.js', refuse);
    await page.evaluate(() => { location.hash = '#sources'; }); await says(page, 'This page could not be opened.'); assert.doesNotMatch(await page.locator('#main').innerText(), /http|import|module/i);
    await page.route('**/ui/icon.png', refuse); await page.evaluate(() => { location.hash = '#questions'; }); await says(page, 'Could not reach the local server.');
    const again = page.getByRole('button', { name: 'Try again' }); await again.focus(); const asked = page.waitForRequest('**/js/places/questions.js'); await page.keyboard.press('Enter'); await asked; await page.waitForRequest('**/ui/icon.png');
    assert.equal(await again.evaluate((b) => b === document.activeElement), true, 'the keyboard stays'); away = false; await again.click(); await page.waitForSelector('html[data-surface=questions]'); assert.equal(await page.locator('#main > .err').count(), 0); await context.close();
  });
} finally { await browser?.close(); await srv?.stop(); }
process.exit(runner.finish() ? 1 : 0);
