#!/usr/bin/env node
// The whole archive on an earlier day: which pages are not as they were, the way to each, the whole day brought back and undone, and the ways in.
import fs from 'node:fs';
import path from 'node:path';
import { authenticateContext, createRunner, launchBrowser, startRealServer } from './ui-harness.mjs';
import { captureArchiveSnapshot } from '../server/history/engine.mjs';

const runner = createRunner(), errors = [];
const must = (ok, what) => { if (!ok) throw new Error(what); };
let srv = null, browser = null;
try {
  srv = await startRealServer();
  const root = path.join(srv.archiveDir, 'memory', 'notes', 'Bar'), file = n => path.join(root, n + '.md'), is = n => (fs.existsSync(file(n)) ? fs.readFileSync(file(n), 'utf8') : null);
  const put = (n, text) => fs.writeFileSync(file(n), text), day = n => new Date(Date.now() - n * 864e5).toISOString().slice(0, 10);
  const take = n => captureArchiveSnapshot(srv.archiveDir, { auto: true, day: day(n) });
  fs.mkdirSync(root, { recursive: true });
  put('One', 'First.\n'); put('Two', 'First.\n'); put('Later', 'Early words.\n'); await take(9);
  put('One', 'Second.\n'); put('Lost', 'Two posts in line.\n'); await take(5);
  await take(4); // nothing changed
  for (let i = 0; i < 45; i++) put('Many ' + i, 'Old.\n');
  put('Later', 'Middle words.\n'); await take(3);
  put('Later', 'Last words.\n');
  put('One', 'Third.\n'); fs.unlinkSync(file('Lost')); await take(2);
  put('New', 'Written since.\n');

  browser = await launchBrowser();
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, reducedMotion: 'reduce' });
  await authenticateContext(ctx, srv);
  const page = await ctx.newPage();
  page.setDefaultTimeout(process.env.CI ? 20000 : 9000);
  page.on('pageerror', e => errors.push(e.message));
  const rows = () => page.locator('.ad-row').evaluateAll(x => x.map(r => r.querySelector('b').textContent + ':' + r.querySelector('i').textContent));
  const button = name => page.getByRole('button', { name, exact: true });
  const said = words => page.waitForFunction(w => !document.querySelector('#toast').hidden && document.querySelector('#toast').textContent.includes(w), words);
  const settled = () => page.waitForSelector('.ad-text:not(.old) > *');

  await runner.check('a day on which nothing changed is no line; the newest is open, and says that all is as it was', async () => {
    await page.goto(`${srv.baseUrl}/ui/index.html?fresh&nohint&theme=mordant#days`);
    await page.waitForSelector('.eg-row'); await settled();
    must((await page.locator('.eg-row').count()) === 4, 'lines: ' + await page.locator('.eg-row').count());
    must(/Everything is as it was/.test(await page.textContent('.ad-text')) && !(await button('Bring this day back').count()), 'the newest day: ' + await page.textContent('.ad-text'));
  });
  await runner.check('an earlier day says what is gone and what has changed, and leaves out what is new', async () => {
    await page.keyboard.press('ArrowDown'); await page.keyboard.press('ArrowDown');
    await page.waitForFunction(d => location.hash.includes(d), 'v=' + day(5));
    await page.waitForFunction(() => document.querySelectorAll('.ad-text:not(.old) .ad-row').length === 3);
    must((await rows()).join() === 'Lost:Gone,Later:Changed,One:Changed', (await rows()).join());
    must((await page.textContent('.ad-text h2')) === 'Notes', 'the place');
  });
  await runner.check('a page there leads to itself on that day, and Back to the day', async () => {
    await page.locator('.ad-row').first().press('Enter');
    await page.waitForFunction(() => /Two posts in line/.test(document.querySelector('.tw-text')?.textContent));
    must((await page.getByRole('link', { name: 'All pages' }).count()) === 1, 'no way back to all pages');
    await page.goBack(); await page.waitForFunction(() => document.querySelectorAll('.ad-row').length === 3);
  });
  await runner.check('a page that did not change on that day opens with the words it had on it, not with later ones', async () => {
    await page.locator('.eg-list').press('Enter'); // from the day to its pages
    must(await page.evaluate(() => document.activeElement.matches('.ad-row')), 'Enter does not lead to the pages');
    await page.locator('.ad-row', { hasText: 'Later' }).press('Enter');
    await page.waitForFunction(() => document.querySelector('.tw-fork')); const said = await page.textContent('.tw-text');
    must(/Early/.test(said) && !/Middle/.test(said), said);
    await page.goBack(); await page.waitForFunction(() => document.querySelectorAll('.ad-row').length === 3);
  });
  await runner.check('the whole day comes back, what you wrote since stays, and Undo is exact', async () => {
    await button('Bring this day back').press('Enter'); await said('is back');
    must(is('One') === 'Second.\n' && is('Lost') === 'Two posts in line.\n' && is('New') === 'Written since.\n' && is('Many 3') === 'Old.\n', 'not as that day: ' + is('One') + is('Lost'));
    await page.waitForFunction(() => /Everything is as it was/.test(document.querySelector('.ad-text').textContent));
    await page.locator('#toast button').click(); await said('As it was');
    must(is('One') === 'Third.\n' && is('Lost') === null && is('New') === 'Written since.\n', 'not undone: ' + is('One') + is('Lost'));
    await page.waitForFunction(() => document.querySelectorAll('.ad-text:not(.old) .ad-row').length === 3);
  });
  await runner.check('many pages of one place are not all drawn at once', async () => {
    for (let i = 0; i < 45; i++) put('Many ' + i, 'Newer.\n');
    await page.reload(); await page.waitForSelector('.eg-list'); await settled();
    await page.locator('.eg-row').first().click();
    await page.waitForFunction(() => document.querySelectorAll('.ad-text:not(.old) .ad-row').length === 40);
    const more = page.locator('.ad-more'), left = parseInt(await more.textContent(), 10); await more.press('Enter');
    await page.waitForFunction(n => document.querySelectorAll('.ad-row').length === n && document.activeElement.classList.contains('ad-row'), 40 + left);
    must(left >= 5, 'left: ' + left);
  });
  await runner.check('the trash and the settings lead there', async () => {
    await page.evaluate(() => { location.hash = '#settings/archive'; });
    await page.getByRole('link', { name: 'Go back' }).press('Enter'); await page.waitForSelector('.eg-row');
    await page.evaluate(async () => { const { api } = await import('/ui/js/archive.js'); await api('POST', '/api/notes/trash', { path: 'Bar/Two.md' }); location.hash = '#human-memory/trash'; });
    await page.locator('.tr-row').getByRole('link', { name: 'Earlier days' }).press('Enter');
    await page.waitForFunction(() => /First\./.test(document.querySelector('.tw-text')?.textContent));
  });
  await runner.check('no errors on the page', async () => must(!errors.length, errors.join('; ')));
} catch (e) {
  await runner.check('the page could be driven', () => { throw e; });
} finally {
  if (browser) await browser.close();
  if (srv) await (srv.close ? srv.close() : srv.stop());
}
process.exit(runner.finish() ? 1 : 0);
