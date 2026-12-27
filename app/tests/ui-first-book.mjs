#!/usr/bin/env node
// The first book you bring yourself, in an archive that has none: it stands on your shelf and in your hand, whichever hears of it
// first, what adds it or the page of the ten classics. Each check holds answers back, so that the order is certain.
import { closing, openedContext, openedServer } from './helpers/opened.mjs';
import { authenticateContext, createRunner, createSampleEpub, launchBrowser, startRealServer, waitForCondition } from './ui-harness.mjs';

const runner = closing(createRunner()), ok = (cond, msg) => { if (!cond) throw new Error(msg); };
const browser = await launchBrowser(), servers = [], pageErrors = [];
const epub = (title) => ({ name: title + '.epub', mimeType: 'application/epub+zip', buffer: Buffer.from(createSampleEpub({ title, author: 'Henry Aldridge', year: '1902', chapters: [{ title: 'Chapter I', body: [title + ' lay under fog until the bells of the evening boat.'] }] })) });
/** Holds back the answers of an address: seen, once one is asked for; free(), to let them go. */
async function held(page, glob) {
  let free, came; const go = new Promise((r) => { free = r; }), seen = new Promise((r) => { came = r; });
  await page.route(glob, async (route) => { came(); await go; await route.continue().catch(() => {}); });
  return { free, seen };
}
/** An empty archive with the ten in sight. ready: what the page waits for. */
async function empty({ before = null, ready = '.lib-start .lib-title' } = {}) {
  const srv = await startRealServer(); openedServer(servers, srv);
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 } }); openedContext(page.context()); await authenticateContext(page.context(), srv);
  page.setDefaultTimeout(15000); page.on('pageerror', (e) => pageErrors.push(e.message));
  const kept = before && await before(page);
  await page.goto(`${srv.baseUrl}/ui/index.html?theme=mordant&light=day&nohint#library`, { waitUntil: 'load' }); await page.waitForSelector(ready, { state: 'attached' });
  return { srv, page, kept, bring: (title) => page.locator('.lib-picker').first().setInputFiles(epub(title)) };
}
const stands = (page) => page.evaluate(() => ({ hash: location.hash, ten: document.querySelector('.lib-lead h1')?.textContent === 'Ten classics', title: document.querySelector('.lib-title')?.textContent || '', on: document.activeElement?.className || '' }));
const onShelf = async (page, title) => { let at; await waitForCondition(async () => { at = await stands(page); return !at.ten && at.title === title && !/classics/.test(at.hash); }, `${title} is not on the shelf`, 15000).catch((e) => { throw new Error(`${e.message}: ${JSON.stringify(at)}`); }); };

try {
  const checks = [
    ['it is there though what adds it has heard nothing yet', async () => {
      const { page, bring } = await empty(); await held(page, '**/api/import/events');
      await bring('Northern Soundings'); await onShelf(page, 'Northern Soundings');
    }],
    ['the ten that step aside are found again: by name in Search, and under Add from', async () => {
      const { page, bring } = await empty(); await bring('Northern Soundings'); await onShelf(page, 'Northern Soundings');
      await page.keyboard.press('/'); await page.locator('#finder input').fill('moby'); const row = page.locator('#finder .fi-hit', { hasText: 'Ten classics' }); await row.first().waitFor(); ok(/^Moby-Dick/.test((await row.first().innerText()).trim()), 'found as ' + await row.first().innerText());
      await page.keyboard.press('Enter'); await page.waitForFunction(() => /^Moby-Dick/.test(document.querySelector('.lib-title')?.textContent || '')); ok((await stands(page)).ten, 'where it can be added'); await page.locator('.lib-act').click(); await page.waitForFunction(() => ALEXANDRIA.works.some((w) => /^Moby-Dick/.test(w.title)));
      await page.evaluate(() => { location.hash = '#library'; }); await page.waitForFunction(() => document.querySelector('.lib-lead h1')?.textContent !== 'Ten classics'); await page.locator('.lib-from').click(); await page.getByRole('menuitem', { name: 'Ten classics' }).click(); await waitForCondition(async () => (await stands(page)).ten, 'the ten are not back');
      await page.keyboard.press('/'); await page.locator('#finder input').fill('moby'); await page.waitForTimeout(500); ok(await page.locator('#finder .fi-hit', { hasText: 'Ten classics' }).count() === 0, 'it is one of your books now'); await page.locator('#finder input').fill('help'); await page.locator('#finder .fi-hit', { hasText: 'The guide' }).first().waitFor();
    }],
    ['it is there when the ten are answered after it, under a menu that is open', async () => {
      const { page, bring } = await empty(), told = await held(page, '**/api/import/events'), ten = await held(page, '**/api/starters');
      await bring('Northern Soundings'); await ten.seen; await page.locator('.lib-from').click(); await page.waitForSelector('[role=menu]'); const from = () => page.evaluate(() => Math.round(document.querySelector('.lib-from').getBoundingClientRect().left)), stood = await from();
      const done = page.waitForRequest((r) => /\/api\/import\/imp-/.test(r.url())); await page.evaluate(() => { window.was = ALEXANDRIA.works; }); told.free(); await done; await page.waitForFunction(() => ALEXANDRIA.works !== window.was); await page.waitForTimeout(400); // what adds it has read the archive again, and waits for the menu
      const answered = page.waitForResponse((r) => r.url().endsWith('/api/starters')); ten.free(); await (await answered).finished(); await page.waitForTimeout(400);
      ok(await page.locator('[role=menu]').isVisible(), 'the menu was taken away'); ok(await from() === stood, `the word of the menu went from ${stood} to ${await from()}`); await page.keyboard.press('Escape'); await onShelf(page, 'Northern Soundings');
    }],
    ['it is there when the ten have not been answered at all', async () => {
      const { page, bring, kept } = await empty({ before: (p) => held(p, '**/api/starters'), ready: '.lib-picker' });
      await bring('Northern Soundings'); await onShelf(page, 'Northern Soundings'); kept.free(); await page.waitForTimeout(300); await onShelf(page, 'Northern Soundings');
    }],
    ['it is there once you have written the address of the next, and the keyboard is where it was', async () => {
      const { page, bring } = await empty(), way = await held(page, '**/api/import/queue*');
      await bring('Northern Soundings'); await way.seen; await page.locator('.lib-from').click(); await page.getByRole('menuitem', { name: 'A web page' }).click(); await page.keyboard.type('exam');
      way.free(); await page.waitForRequest((r) => /\/api\/import\/imp-/.test(r.url())); await page.waitForTimeout(600); // drawn by then, if it were not for what you write
      ok(await page.locator('.adding-url-in').inputValue() === 'exam', 'what you write was taken away'); await page.keyboard.press('Escape');
      await onShelf(page, 'Northern Soundings'); await waitForCondition(async () => /lib-from/.test((await stands(page)).on), 'the keyboard has lost its place');
    }],
    ['it is there though it came while you were adding one of the ten', async () => {
      const { page, bring } = await empty(); await held(page, '**/api/import/events'); const one = await held(page, '**/api/starters/*');
      await page.locator('.shelf').focus(); await page.keyboard.press('ArrowRight'); await page.locator('.lib-act').click(); await one.seen;
      await bring('Northern Soundings'); await page.waitForFunction(() => ALEXANDRIA.works.some((w) => w.title === 'Northern Soundings')); one.free();
      await onShelf(page, 'Northern Soundings'); ok(await page.locator('.shelf [role=option]').count() >= 2, 'the one of the ten is not beside it');
    }],
    ['nothing moves under a menu that is open when one of the ten has come, and it does once the menu is closed', async () => {
      const { page } = await empty(), one = await held(page, '**/api/starters/*'), from = () => page.evaluate(() => Math.round(document.querySelector('.lib-from').getBoundingClientRect().left)), words = () => page.locator('.lib-do').innerText();
      await page.locator('.shelf').focus(); await page.keyboard.press('ArrowRight'); await page.locator('.lib-act').click(); await one.seen; await page.locator('.lib-from').click(); await page.waitForSelector('[role=menu]'); const stood = await from();
      one.free(); await waitForCondition(async () => (await page.locator('.lib-act').innerText()) === 'Read', 'it was not added', 15000); await page.waitForTimeout(300);
      ok(await page.locator('[role=menu]').isVisible(), 'the menu was taken away'); ok(await from() === stood && !/Start writing/.test(await words()), `the word of the menu went from ${stood} to ${await from()}`);
      await page.keyboard.press('Escape'); await waitForCondition(async () => /Start writing/.test(await words()), 'the words of the Library do not come', 6000); const at = await stands(page); ok(at.hash === '#library/classics' && /lib-from/.test(at.on), JSON.stringify(at));
    }],
    ['a press that closes the menu does what it is on, also when one of the ten has come meanwhile', async () => {
      const { page } = await empty(), one = await held(page, '**/api/starters/*');
      await page.locator('.shelf').focus(); await page.keyboard.press('ArrowRight'); await page.locator('.lib-act').click(); await one.seen; await page.locator('.lib-from').click(); await page.waitForSelector('[role=menu]');
      one.free(); await waitForCondition(async () => (await page.locator('.lib-act').innerText()) === 'Read', 'it was not added', 15000); await page.waitForTimeout(300);
      await page.locator('.lib-own a').click({ delay: 250 }); await waitForCondition(async () => /^#studio/.test((await stands(page)).hash), 'the press was lost', 6000);
    }],
    ['beside one of the ten, the first shelf does not come back under a menu when one of your own comes', async () => {
      const { srv, page, bring } = await empty(), { books } = await (await fetch(srv.baseUrl + '/api/starters', { headers: srv.headers })).json();
      await fetch(`${srv.baseUrl}/api/starters/${books[3].name}`, { method: 'POST', headers: srv.headers }); await page.waitForFunction(() => location.hash === '#library/classics' && !document.querySelector('.lib-own'));
      const told = await held(page, '**/api/import/events'), ten = await held(page, '**/api/starters'); await bring('Northern Soundings'); await ten.seen; await page.locator('.lib-from').click(); await page.waitForSelector('[role=menu]');
      told.free(); await page.waitForFunction(() => /^#library\/w-/.test(location.hash)); ten.free(); await page.waitForTimeout(600);
      ok(await page.locator('[role=menu]').isVisible(), 'the menu was taken away'); ok(!await page.locator('.lib-own, .lib-start').count(), 'the first shelf came back'); await page.keyboard.press('Escape'); await onShelf(page, 'Northern Soundings');
    }],
    ['a book of the ten is not taken for one of your own by a list from before it came', async () => {
      const { srv, page } = await empty(), { books } = await (await fetch(srv.baseUrl + '/api/starters', { headers: srv.headers })).json(), add = (b) => fetch(`${srv.baseUrl}/api/starters/${b.name}`, { method: 'POST', headers: srv.headers });
      let free, free2, came, n = 0; const go = new Promise((r) => { free = r; }), go2 = new Promise((r) => { free2 = r; }), seen = new Promise((r) => { came = r; });
      await page.route('**/api/starters', async (route) => { if (n++) { await go2; return route.continue().catch(() => {}); } const old = await route.fetch(); came(); await go; return route.fulfill({ response: old }); });
      await add(books[3]); await seen; await add(books[6]); await page.waitForFunction(() => ALEXANDRIA.works.filter((w) => !w.guide).length === 2);
      free(); await page.waitForTimeout(500); let at = await stands(page); ok(at.ten, 'the old list took it for one of your own: ' + JSON.stringify(at));
      free2(); await waitForCondition(async () => { at = await stands(page); return at.ten && at.hash === '#library/classics'; }, 'it does not stand beside the others', 15000).catch((e) => { throw new Error(`${e.message}: ${JSON.stringify(at)}`); });
    }],
    ['a book of the ten stays beside the others, wherever it was added; one of your own then goes to your shelf', async () => {
      const { srv, page, bring } = await empty(), { books } = await (await fetch(srv.baseUrl + '/api/starters', { headers: srv.headers })).json();
      const got = await fetch(`${srv.baseUrl}/api/starters/${books[3].name}`, { method: 'POST', headers: srv.headers }); ok(got.ok, 'not added: ' + got.status);
      let at; await waitForCondition(async () => { at = await stands(page); return at.hash !== '#library' || !at.ten; }, 'the page has not heard of it', 15000); await page.waitForTimeout(300);
      at = await stands(page); ok(at.ten && await page.locator('.shelf [role=option]').count() >= 10, 'it left the others: ' + JSON.stringify(at));
      await bring('Northern Soundings'); await onShelf(page, 'Northern Soundings');
    }],
  ], lane = async () => { for (let c; (c = checks.shift());) await runner.check(...c); };
  await Promise.all([lane(), lane(), lane()]); // three windows at a time
  await runner.check('no page errors', () => ok(!pageErrors.length, pageErrors.join('; ')));
} finally { await browser.close(); await Promise.all(servers.map((s) => s.stop())); }
process.exit(runner.finish() ? 1 : 0);
