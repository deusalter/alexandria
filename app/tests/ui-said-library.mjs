#!/usr/bin/env node
// The Library, Search and Settings by ear: each book of the shelf is said once as you go along it, in every theme and
// on a shelf of several rows; a hit in Search is not said again when more of them come in.
import { EAR, listen, twice } from './ear.mjs';
import { ALL_THEMES, authenticateContext, createRunner, createSampleEpub, importEpubApi, launchBrowser, startRealServer } from './ui-harness.mjs';

const runner = createRunner(), ok = (cond, msg) => { if (!cond) throw new Error(msg); };
const srv = await startRealServer(), browser = await launchBrowser({ args: EAR }), pageErrors = [];
await importEpubApi(srv.baseUrl, createSampleEpub(), 'soundings.epub');
const corpus = await (await fetch(`${srv.baseUrl}/api/corpus.js`, { headers: srv.headers })).text();
/** The real archive in memory, with copies of its one book under other names. */
const shelve = (n) => corpus + `;(() => { const A = ALEXANDRIA, one = A.works[0], get = A.get;
  const more = Array.from({ length: ${n} - 1 }, (_, i) => ({ ...one, id: 'w' + i, title: 'Volume ' + i, short: '', author: 'Author ' + i, authorSort: 'Author ' + i, acquired: '2026-01-' + String(1 + i % 28).padStart(2, '0'), spineMm: 10 + i % 40, heightMm: 170 + i % 90 }));
  A.works.push(...more); A.get = (id) => more.find((w) => w.id === id) || get(id); })();`;
const open = async (n) => {
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 }, reducedMotion: 'reduce' }), ear = await listen(page);
  await authenticateContext(page.context(), srv);
  page.on('pageerror', (e) => pageErrors.push(`${n}: ${e.message}`));
  await page.route('**/api/corpus.js*', (r) => r.fulfill({ contentType: 'text/javascript; charset=utf-8', body: shelve(n) }));
  await page.goto(`${srv.baseUrl}/ui/index.html?theme=mordant&light=day&nohint#library`, { waitUntil: 'load' });
  await page.waitForSelector('.shelf[aria-activedescendant]');
  return { page, ear };
};
const once = (heard, like, what) => ok(heard.length === 1 && like.test(heard[0]) && !twice(heard).length, `${what}: ${JSON.stringify(heard)}`);

try {
  await runner.check('Each book of the shelf is said once, with where it stands, in every theme', async () => {
    const { page, ear } = await open(6);
    for (const theme of ALL_THEMES) {
      await page.evaluate((t) => { document.getElementById('main').focus(); window.AX.userSetTheme(t); }, theme);
      await page.waitForSelector('.shelf[aria-activedescendant]');
      await ear.said();
      await page.locator('.shelf').focus();
      once(await ear.said(), /^Your books, listbox › .+, option, chosen, .*[1-6] of 6$/, `${theme}, on the shelf`);
      for (const key of ['ArrowRight', 'ArrowRight', 'ArrowLeft']) once(await ear.press(key), /^[^›]+, option, chosen, .*[1-6] of 6$/, `${theme}, ${key}`);
    }
    ok(!ear.kept.length, 'The screen reader keeps ' + ear.kept.join(' '));
    await page.close();
  });

  await runner.check('On a shelf of many rows a book is said that was not drawn yet', async () => {
    const { page, ear } = await open(300);
    await page.locator('.shelf').focus();
    await ear.said();
    once(await ear.press('Home', { quiet: 400 }), /, option, chosen, (.*, )?1 of 300$/, 'Home');
    once(await ear.press('End', { quiet: 400 }), /, option, chosen, .*300 of 300$/, 'End');
    await page.keyboard.press('Tab');
    once(await ear.said(), /^Read .+, button$/, 'The way in');
    once(await ear.press('ArrowRight'), /^Read .+, button$/, 'Another book, from the way in');
    await page.locator('#to-search').focus();
    await ear.said();
    once(await ear.press('ArrowRight'), /^¶ .+/, 'Another book, from the bar');
    await page.close();
  });

  await runner.check('In Search a hit is said once for each letter, and Settings once', async () => {
    const { page, ear } = await open(6);
    await page.keyboard.press('Control+k');
    await ear.said();
    for (const letter of 'tide') { const heard = await ear.press(letter, { quiet: 300 }); ok(heard.length === 1 && !twice(heard).length, `"${letter}": ${JSON.stringify(heard)}`); }
    const line = () => page.locator('.fi-field').evaluate((e) => getComputedStyle(e).boxShadow);
    ok(await line() !== 'none', 'nothing shows that the field has the focus');
    await page.keyboard.press('Tab');
    ok(await line() === 'none', 'the line stays when the focus has gone on');
    await page.keyboard.press('Escape');
    await page.evaluate(() => window.AX.go('#settings'));
    await page.waitForSelector('.page.settings');
    await ear.said();
    await page.keyboard.press('Tab');
    once(await ear.said(), /^Settings, navigation › Look, link, current$/, 'Settings');
    await page.close();
  });

  await runner.check('No errors in the page', async () => ok(!pageErrors.length, pageErrors.join('; ')));
} finally { await browser.close(); await srv.stop(true); }
process.exit(runner.finish() ? 1 : 0);
