#!/usr/bin/env node
// Where the keyboard is after you have done something: with the choice you made, at the book whose details you close, in the
// one field of a page, on the books you waited for. And what is heard of a thing whose kind the eye sees above it.
import { EAR, listen, stillReading, twice } from './ear.mjs';
import { ownTime } from './helpers/time.mjs';
import { authenticateContext, createRunner, createSampleEpub, importEpubApi, launchBrowser, startRealServer } from './ui-harness.mjs';

const runner = createRunner(), ok = (cond, msg) => { if (!cond) throw new Error(msg); }, equal = (a, b, what) => ok(JSON.stringify(a) === JSON.stringify(b), `${what}: ${JSON.stringify(a)}, not ${JSON.stringify(b)}`);
let srv = await startRealServer(), looked = null;
const errors = [], post = (at, body) => fetch(srv.baseUrl + at, { method: 'POST', headers: { 'Content-Type': 'application/json', ...srv.headers }, body: JSON.stringify(body) }).then((r) => r.json());
for (const title of ['The Northern Soundings', 'The Southern Soundings']) await importEpubApi(srv.baseUrl, createSampleEpub({ title, author: 'Clara Fenwick' }), title + '.epub');
await post('/api/notes/file', { folder: '', title: 'Soundings at noon', content: 'The mark stands clear.' });
const { manuscript } = await post('/api/manuscripts', { title: 'Slack Water', kind: 'novel' });
srv = await srv.restart();

const browser = await launchBrowser({ args: EAR });
try {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, reducedMotion: 'reduce' }); await ownTime(ctx);
  await authenticateContext(ctx, srv);
  const page = await ctx.newPage(), ear = await listen(page, { held: true });
  page.setDefaultTimeout(process.env.CI ? 30000 : 8000);
  page.on('pageerror', (e) => errors.push(e.message));
  await page.route('**/api/import/calibre/where', (r) => r.fulfill({ json: { folder: '' } }));
  await page.route('**/api/import/calibre/colours', (r) => r.fulfill({ json: { colours: {} } }));
  await page.route('**/api/import/calibre/dry-run', async (r) => { await new Promise((done) => { looked = done; }); await r.fulfill({ json: { folder: 'D:/Calibre', tags: [], books: ['Emma', 'Persuasion'].map((title, i) => ({ id: i + 1, state: 'ready', title, author: 'Jane Austen', tags: [], format: 'EPUB', availableFormats: ['EPUB'], spineColor: '#345', heightMm: 190 })) } }); });
  await page.goto(`${srv.baseUrl}/ui/index.html?theme=mordant&light=day&nohint#library`, { waitUntil: 'load' });
  await page.waitForSelector('.page.library');
  const heard = async () => (await ear.said({ quiet: 500, some: true })).filter((l) => !stillReading(l));
  const go = async (hash, sel) => { await ear.said(); await page.evaluate((h) => window.AX.go(h), hash); await page.waitForSelector(sel); return heard(); };
  const focused = (like) => page.waitForFunction((s) => new RegExp(s).test((document.activeElement.getAttribute('aria-label') || document.activeElement.textContent).trim()), like.source).catch(async () => { throw new Error(`${like} has not the keyboard, but ${await page.evaluate(() => document.activeElement.outerHTML.slice(0, 120))}`); });

  await runner.check('What you choose in the Library leaves you with the choice', async () => {
    for (const [name, now] of [['Order', /^Order: by title/], ['Which books', /^Which books: (?!All)/], ['Which books', /^Which books: All/]]) {
      await page.locator('.lib-lead .menu-word button', { hasText: name + ':' }).first().focus(); await page.keyboard.press('Enter'); await page.waitForSelector('.menu-list');
      await page.locator('.menu-list button', { hasText: { 0: 'by title', 1: 'All' }[now.source.includes('title') ? 0 : 1] }).first().waitFor();
      if (now.source.includes('(?!')) { await page.keyboard.press('End'); while (await page.evaluate(() => /Waiting|drafts/i.test(document.activeElement.textContent))) await page.keyboard.press('ArrowUp'); }
      else await page.locator('.menu-list button', { hasText: now.source.includes('title') ? 'by title' : 'All' }).first().focus();
      await page.keyboard.press('Enter'); await focused(now);
    }
  });

  await runner.check('So does the style of your citations, also when it takes a second to be kept', async () => {
    await page.route('**/api/**', async (r) => { if (r.request().method() !== 'GET') await new Promise((then) => setTimeout(then, 1000)); await r.fallback(); });
    await go('#sources', '.src-styled, .sources .menu-word button'); await page.locator('.sources .menu-word button', { hasText: 'Style:' }).focus(); await page.keyboard.press('Enter'); await page.waitForSelector('.menu-list'); await page.keyboard.press('ArrowDown'); const name = await page.evaluate(() => document.activeElement.textContent); await page.keyboard.press('Enter');
    await focused(new RegExp('^Style: ' + name + '$')); await page.unroute('**/api/**'); await go('#library', '.shelf [role=option]');
  });

  await runner.check('Closing the details of a book leaves you at the book', async () => {
    await page.locator('.shelf [role=option]').first().click();
    await page.waitForSelector('.lib-flap:not([hidden]) .lib-title');
    const title = await page.$eval('.lib-title', (e) => e.textContent); await page.locator('.lib-flap').getByRole('link', { name: 'About ' + title }).focus(); await page.keyboard.press('Enter'); await page.waitForSelector('.page.book-sheet .bs-title'); await page.keyboard.press('Escape');
    await page.waitForSelector('.page.library:not(.details)'); await page.waitForSelector('.shelf:focus');
    equal(await page.locator('.shelf').getAttribute('aria-activedescendant'), await page.locator('.shelf [aria-selected=true]').getAttribute('id'), 'the selected book has the keyboard');
    equal(await page.locator('.lib-title').textContent(), title, 'the same book');
  });

  await runner.check('A Calibre library is said by its name, asks where it is, and gives you its books', async () => {
    const said = await go('#library/calibre', '.cal-where'); ok(said.includes('¶ Library · A Calibre library') && !twice(said).length, JSON.stringify(said)); await focused(/^Where your Calibre library is$/);
    await page.keyboard.type('D:/Calibre'); await page.keyboard.press('Enter'); await page.waitForSelector('[role=status]'); await ear.said(); looked(); await page.waitForSelector('.cal-all');
    const books = await heard(); ok(/^The books in this Calibre library, listbox \/ Emma, .*, 1 of 2$/.test(books.join(' / ').replace(' › ', ' / ')), JSON.stringify(books));
    for (const [hash, sel, name] of [['#library/classics', '.lib-lead', '¶ Library · Ten classics'], ['#library/waiting', '.lib-lead', '¶ Library · Waiting for their book']]) { const l = await go(hash, sel); ok(l.includes(name), `${hash}: ${JSON.stringify(l)}`); }
  });

  await runner.check('Search says what kind of thing each hit is', async () => {
    await go('#library', '.shelf[aria-activedescendant]'); await page.keyboard.press('Control+k'); await page.waitForSelector('.fi-list'); await page.keyboard.type('soundings'); await page.waitForSelector('.fi-hit[aria-description=Notes]');
    const kinds = await page.$$eval('.fi-list > :is(.fi-group, .fi-hit)', (all) => { let head = ''; return all.map((e) => (e.matches('.fi-group') ? ((head = e.textContent), null) : e.ariaDescription === head)).filter((x) => x !== null); });
    ok(kinds.length > 2 && kinds.every(Boolean), JSON.stringify(kinds)); await page.keyboard.press('Escape');
  });

  await runner.check('A manuscript that names nobody says so', async () => {
    await go(`#studio/${manuscript.id}/01`, '.cm-content'); await page.keyboard.press('Alt+o'); await page.waitForSelector('.pl-none');
    const l = await heard(); ok(l.filter((x) => /Nobody is named yet/.test(x)).length === 1, JSON.stringify(l)); equal(await page.$eval('.pl-list', (e) => e.ariaDescription), 'Nobody is named yet.', 'and later');
  });

  await runner.check('No errors in the page', () => ok(!errors.length, errors.join('; ')));
} finally {
  await browser.close();
  await srv.stop(true);
}
process.exit(runner.finish() ? 1 : 0);
