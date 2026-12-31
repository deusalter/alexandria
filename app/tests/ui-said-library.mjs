#!/usr/bin/env node
// The Library, Search and Settings by ear: each book of the shelf is said once as you go along it, in every theme and
// on a shelf of several rows; a hit in Search is not said again when more of them come in.
import { EAR, listen, twice } from './ear.mjs';
import { ownTime } from './helpers/time.mjs';
import { ALL_THEMES, authenticateContext, createRunner, createSampleEpub, importEpubApi, launchBrowser, nav, startRealServer, dressAll } from './ui-harness.mjs';

const runner = createRunner(), ok = (cond, msg) => { if (!cond) throw new Error(msg); };
const srv = await startRealServer(), browser = await launchBrowser({ args: EAR }), pageErrors = [];
await importEpubApi(srv.baseUrl, createSampleEpub(), 'soundings.epub');
const corpus = await (await fetch(`${srv.baseUrl}/api/corpus.js`, { headers: srv.headers })).text();
/** The real archive in memory, with copies of its one book under other names. */
const shelve = (n) => corpus + `;(() => { const A = ALEXANDRIA, one = A.works[0], get = A.get;
  const more = Array.from({ length: ${n} - 1 }, (_, i) => ({ ...one, id: 'w' + i, title: 'Volume ' + i, short: '', author: 'Author ' + i, authorSort: 'Author ' + i, acquired: '2026-01-' + String(1 + i % 28).padStart(2, '0'), spineMm: 10 + i % 40, heightMm: 170 + i % 90 }));
  A.works.push(...more); A.get = (id) => more.find((w) => w.id === id) || get(id); })();`;
const open = async (n) => {
  const own = await browser.newContext({ viewport: { width: 1280, height: 800 }, reducedMotion: 'reduce' }); await ownTime(own);
  const page = await own.newPage(), ear = await listen(page, { held: true });
  await authenticateContext(page.context(), srv);
  page.on('pageerror', (e) => pageErrors.push(`${n}: ${e.message}`));
  await page.route('**/api/corpus.js*', (r) => r.fulfill({ contentType: 'text/javascript; charset=utf-8', body: shelve(n) }));
  await page.goto(`${srv.baseUrl}/ui/index.html?theme=mordant&light=day&nohint#library`, { waitUntil: 'load' });
  await page.waitForSelector('.shelf[aria-activedescendant]');
  await dressAll(page);   // a theme put on below is read at once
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
      once(await ear.said(), /^Your books, listbox › .+, option, (?:chosen, )?.*[1-6] of 6$/, `${theme}, on the shelf`);
      for (const key of ['ArrowRight', 'ArrowRight', 'ArrowLeft']) once(await ear.press(key), /^[^›]+, option, (?:chosen, )?.*[1-6] of 6$/, `${theme}, ${key}`);
    }
    ok(!ear.kept.length, 'The screen reader keeps ' + ear.kept.join(' '));
    await page.close();
  });

  await runner.check('On a shelf of many rows a book is said that was not drawn yet', async () => {
    const { page, ear } = await open(300);
    await page.locator('.shelf').focus();
    await ear.said({ some: true });
    const end = await ear.press('End', { quiet: 400, some: true }), where = end.length ? '' : await page.evaluate(() => ` (keys at ${document.activeElement.tagName} ${document.activeElement.className}, shelf points at ${document.querySelector('.shelf').getAttribute('aria-activedescendant')})`);   // silence alone does not say why
    once(end, /, option, (?:chosen, )?.*300 of 300$/, 'End' + where);
    once(await ear.press('Home', { quiet: 400, some: true }), /, option, (?:chosen, )?(.*, )?1 of 300$/, 'Home');
    once(await ear.press('End', { quiet: 400, some: true }), /, option, (?:chosen, )?.*300 of 300$/, 'End again');
    await page.keyboard.press('Enter');
    await page.waitForSelector('.lib-flap:not([hidden]) .lib-title');
    await ear.said({ quiet: 300 });
    const last = await page.locator('.lib-title').textContent();
    await page.locator('.lib-flap .lib-about').focus();
    once(await ear.said({ some: true }), /^(?:.+, complementary › )?About .+, link$/, 'About the chosen book');
    once(await ear.press('ArrowRight', { some: true }), /^About .+, link$/, 'Another book, from About');
    const there = await ear.press('ArrowLeft', { some: true });
    ok(there.length === 1 && there[0] === 'About ' + last + ', link', 'Another book, from About: ' + JSON.stringify(there));
    await page.locator('#to-search').focus();
    await ear.said({ some: true });
    once(await ear.press('ArrowRight', { some: true }), /^¶ .+/, 'Another book, from the bar');
    await page.close();
  });

  await runner.check('A book is said the moment it is chosen, also one whose row is not drawn yet', async () => {
    const { page } = await open(900);
    for (const [theme, row] of [['mordant', '.m-row'], ['zwischenraum', '.st-row']]) {
      await page.setViewportSize({ width: 1280, height: 800 });
      await page.evaluate((t) => window.AX.userSetTheme(t), theme);
      await page.waitForSelector(`.shelf[aria-activedescendant] ${row}`);
      await page.locator('.shelf').focus();
      await page.keyboard.press('Home');
      await page.setViewportSize({ width: 1200, height: 800 });   // drawn anew at the top: the rows far below are empty
      await page.waitForFunction((row) => { const s = document.querySelector('.shelf'); return s.scrollTop === 0 && s.clientWidth <= 1200 && !s.querySelector(`${row}:last-of-type [role=option]`) && !![...s.querySelectorAll(row)].at(-1) && ![...s.querySelectorAll(row)].at(-1).childElementCount; }, row);
      // Read in the same moment as the key, before any frame: a row drawn a frame later is heard late, or not at all.
      const said = await page.evaluate(() => { const s = document.querySelector('.shelf'); s.dispatchEvent(new KeyboardEvent('keydown', { key: 'End', code: 'End', bubbles: true, cancelable: true })); return document.getElementById(s.getAttribute('aria-activedescendant'))?.getAttribute('aria-posinset') ?? null; });
      ok(said === '900', `${theme}: End chose the last book and the shelf points at ${said}`);
    }
    await page.context().close();
  });
  await runner.check('With no books yet, adding a classic is said, and so is adding the rest', async () => {
    const empty = await startRealServer(), ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, reducedMotion: 'reduce' }); await ownTime(ctx);
    try {
      await authenticateContext(ctx, empty);
      const page = await ctx.newPage(), ear = await listen(page, { held: true });
      page.on('pageerror', (e) => pageErrors.push('empty: ' + e.message));
      const until = async (what, n) => { const heard = []; for (let i = 0; i < 150 && !heard.some((l) => what.test(l)); i++) heard.push(...await ear.said({ quiet: 200 })); ok(heard.filter((l) => what.test(l)).length === n && !twice(heard).length, `${what}: ${JSON.stringify(heard)}`); return heard; };
      await page.goto(`${empty.baseUrl}/ui/index.html?theme=mordant&light=day&nohint#library`, { waitUntil: 'load' });
      await page.waitForSelector('.shelf[aria-activedescendant]');
      await page.locator('.shelf').focus();
      await page.keyboard.press('ArrowRight'); // the guide stands before the ten
      await page.waitForSelector('.lib-act[aria-label^="Add "]');
      const title = (await page.locator('.lib-title').innerText()).trim();
      await ear.said();
      await page.keyboard.press('Enter');
      const heard = await until(/added to your books/, 1);
      ok(heard.filter((l) => l === `¶ Adding ${title}.`).length === 1 && heard.includes(`¶ ${title} added to your books.`), 'one: ' + JSON.stringify(heard));
      await page.waitForSelector('.lib-act[aria-label^="Read "]'); // the page is drawn anew with the book in it, and has the focus back
      await ear.said({ quiet: 500 });
      await page.keyboard.press('ArrowRight');
      await page.waitForSelector('.lib-act[aria-label^="Add "]');
      await page.locator('.lib-hand .lib-act').focus();
      await ear.said({ quiet: 400 });
      await page.keyboard.press('Enter');
      const pressed = await until(/^Read .+, button$/, 1);
      ok(!pressed.some((l) => l.startsWith('¶')), 'the button says it, and it is said besides: ' + JSON.stringify(pressed));
      await page.waitForTimeout(1500); // the page is drawn anew when the archive tells of the book
      ok(await page.evaluate(() => document.activeElement.matches('.lib-act')), 'the focus is gone');
      await page.getByRole('button', { name: 'Add the rest' }).focus();
      await ear.said();
      await page.keyboard.press('Enter');
      const rest = await until(/8 books added to your books/, 1);
      ok(rest.includes('¶ Adding 8 books.') && await page.evaluate(() => document.activeElement.matches('.shelf')), 'the rest: ' + JSON.stringify(rest));
    } finally { await ctx.close(); await empty.stop(true); }
  });

  await runner.check('In Search a hit is said once for each letter, and Settings once', async () => {
    const { page, ear } = await open(6);
    await page.keyboard.press('Control+k');
    await ear.said();
    for (const letter of 'tide') { const heard = await ear.press(letter, { quiet: 300 }); for (let i = 0; i < 20 && !heard.length; i++) heard.push(...await ear.said({ quiet: 200 })); ok(heard.length === 1 && !twice(heard).length, `"${letter}": ${JSON.stringify(heard)}`); }
    const line = () => page.locator('.fi-field').evaluate((e) => getComputedStyle(e).boxShadow);
    ok(await line() !== 'none', 'nothing shows that the field has the focus');
    await page.keyboard.press('Tab');
    ok(await line() === 'none', 'the line stays when the focus has gone on');
    await page.keyboard.press('Escape');
    await page.evaluate(() => window.AX.go('#settings'));
    await page.waitForSelector('.page.settings');
    await ear.said();
    await page.keyboard.press('Tab');
    if (await nav.isRailOpen(page)) {
      once(await ear.said(), /^Try Mordant on your page, button$/, 'Settings');
      await page.keyboard.press('Tab');
      once(await ear.said(), /^Theme, radiogroup › Mordant, radio, chosen$/, 'Settings theme');
    } else {
      once(await ear.said(), /^Settings, navigation › Look, link, current$/, 'Settings');
    }
    await page.close();
  });

  await runner.check('No errors in the page', async () => ok(!pageErrors.length, pageErrors.join('; ')));
} finally { await browser.close(); await srv.stop(true); }
process.exit(runner.finish() ? 1 : 0);
