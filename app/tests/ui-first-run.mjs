#!/usr/bin/env node
// An empty archive: the Library offers the guide, ten classics in outline, and your own books and writing beside them. How they look in
// every theme: -looks; all ten at once, while you close the window or begin again: -adding; stopped: -stopping.
import { authenticateContext, startRealServer, waitForCondition } from './ui-harness.mjs';
import { act, firstRunSuite, ok, ten } from './helpers/first-run.mjs';

await firstRunSuite(async ({ check, srv, browser, pageErrors, open }) => {
  let words = '';
  await check('with no book yet, every look is still shown with words set in it', async () => {
    const page = await open('glossa', [1280, 800], '#settings'); await page.waitForSelector('.look-lectern .look-words'); words = (await page.locator('.look-lectern .look-words > span').allTextContents()).map((l) => l.trim()).filter(Boolean).slice(0, 6).join('\n');   // without the room between the stanzas
    ok(await page.locator('.look').count() >= 11 && words.length > 40, 'some have none');
    ok(await page.evaluate(() => { const b = document.querySelector('.look-lectern'), w = b.querySelector('.look-words'), r = w.getBoundingClientRect(), R = b.getBoundingClientRect(); return r.top >= R.top && Math.min(r.bottom, R.bottom) - r.top > 60 && w.scrollWidth <= w.clientWidth; }), 'they are cut'); await page.close();
  });
  const page = await open('mordant', [1280, 800]); await ten(page);
  await check('the arrows choose and Enter adds; the book is then there to be read, and the others stay', async () => {
    await page.locator('.shelf').focus(); await page.keyboard.press('ArrowLeft'); // from the guide round to the last
    const title = await page.locator('.lib-title').innerText(); ok(title === 'Heart of Darkness', title);
    await page.keyboard.press('Enter'); await waitForCondition(async () => await act(page).innerText() === 'Read', 'it was not added');
    ok(await page.locator('.shelf [role=option]').count() === 11 && await page.locator('.m-book.offered').count() === 10, 'the others have gone'); ok(await page.evaluate(() => location.hash) === '#library/classics', 'the address does not say where you are');
    ok(await page.locator('.lib-title').innerText() === title, 'another book is chosen');
    ok(await page.locator('.lib-do .lib-import').innerText() === 'Add' && await page.locator('.lib-hand .lib-own').count() === 0 && await page.locator('.primary').count() === 1, 'not where they stand in the Library');
  });
  await check('Read opens it, and Back returns to the ten', async () => {
    await act(page).click(); await page.waitForSelector('.page.reader .blk'); await waitForCondition(() => page.evaluate(() => /^#reader\/t-heart/.test(location.hash)), 'another page is open'); // the Reader names the chapter once the page has settled
    await page.keyboard.press('Alt+ArrowLeft'); await ten(page); ok(await page.locator('.m-book.offered').count() === 10, 'not the ten');
  });
  await check('Library is now your own shelf, and Search finds the ten again', async () => {
    await page.keyboard.press('1'); await waitForCondition(async () => await page.locator('.shelf [role=option]').count() === 1, 'not one book');
    const came = page.waitForResponse('**/api/starters'); await page.keyboard.press('/'); await page.keyboard.type('ten classics'); await came; await page.waitForSelector('#hits[aria-busy=false]');
    if (!/^Ten classics/.test((await page.locator('#hits .fi-hit').first().innerText()).trim())) throw new Error('one of the ten stands before their page: ' + await page.locator('#hits .fi-hit').first().innerText()); // also when Search knows the ten by now
    await page.keyboard.press('Enter'); await page.waitForFunction(() => /^#library\/classics(\?|$)/.test(location.hash)); await ten(page);
  });
  await check('Add the rest goes on when you leave, and adds each once', async () => {
    // A click ends the preceding run of keys. Leave immediately, with an addition still in flight.
    let release;
    const held = new Promise(resolve => { release = resolve; });
    await page.route('**/api/starters/*', async route => { await held; await route.continue(); }, { times: 1 });
    try {
      const started = page.waitForRequest('**/api/starters/*');
      await page.getByRole('button', { name: 'Add the rest' }).click();
      await page.keyboard.press('5');
      await started;
      await page.waitForURL('**#graph');
      await page.waitForSelector('.page.graph');
    } finally { release(); }
    const have = async () => (await (await fetch(srv.baseUrl + '/api/starters', { headers: srv.headers })).json()).books.filter((b) => b.workId).length;
    await waitForCondition(async () => await have() === 10, 'not all ten were added', 60000);
    await page.keyboard.press('1'); await waitForCondition(async () => await page.locator('.shelf [role=option]').count() === 10, 'they are not on the shelf', 30000);
  });
  await check('those words are the book\'s own', async () => {
    const get = async (at) => (await fetch(srv.baseUrl + at, { headers: srv.headers })).json(), { workId } = (await get('/api/starters')).books.find((b) => b.title === 'The Divine Comedy');
    const its = (await get(`/api/works/${workId}/texts?include=blocks`)).texts.flatMap((t) => (t.blocks || []).map((b) => b.text)).join('\n').split('\n').map((l) => l.trim()).filter(Boolean), at = its.indexOf(words.split('\n')[0]);
    ok(words && at >= 0 && its.slice(at, at + 6).join('\n') === words, at < 0 ? 'the first line is not in the book' : its.slice(at, at + 6).join(' / '));
  });
  await Promise.all(['habitus', 'glossa', 'proof'].map((theme) => check(`one you add is drawn as yours where it stands, and the arrows go every way, in ${theme}`, async () => {
    const one = await startRealServer(), other = await browser.newPage({ viewport: { width: 1280, height: 800 } }); let last = '';
    try {
      await authenticateContext(other.context(), one); await other.route('**/api/starters', async (r) => { try { const { books, guide } = await (await r.fetch()).json(); last = books[5].title; await r.fulfill({ json: { books: books.slice(0, 6), guide } }); } catch (e) { if (!other.isClosed()) throw e; } }); // two rows are enough here
      await other.goto(`${one.baseUrl}/ui/index.html?theme=${theme}&light=day&nohint#library`); await ten(other);
      const yet = () => other.locator('.shelf .offered, .ten button:not(.here)').count(), title = () => other.locator('.lib-title').innerText(); ok(await yet() === 7, 'not all in outline');
      await other.locator('.shelf').focus(); await other.keyboard.press('End'); ok(await title() === last, 'End'); await other.keyboard.press('Home'); ok(await title() === 'The Guide', 'Home'); await other.keyboard.press('ArrowRight'); ok(/^Phaedrus/.test(await title()), 'the ten come after it');
      if (theme === 'proof') { await other.keyboard.press('ArrowDown'); ok(await title() !== 'Phaedrus', 'down does nothing'); await other.keyboard.press('ArrowUp'); ok(await title() === 'Phaedrus', 'up does not come back'); }
      await act(other).click(); await waitForCondition(async () => await act(other).innerText() === 'Read' && await yet() === 6, 'it is still an outline', 30000); ok(await other.evaluate(() => document.activeElement.classList.contains('lib-act')), 'the keyboard is left nowhere');
      await other.getByRole('button', { name: 'Add the rest' }).click(); await other.keyboard.press('d'); // the page is drawn anew while they come
      await waitForCondition(async () => await other.locator('.shelf [role=option]').count() === 7 && await yet() === 1, 'some are still outlines', 60000); await other.keyboard.press('End');
      await waitForCondition(async () => await act(other).innerText() === 'Read' && !await other.getByRole('button', { name: 'Add the rest' }).isVisible(), 'they are there, and it still offers to add them', 30000);
    } finally { await other.close(); await one.stop(); }
  })));
  await check('keyboard down moves to the next shelf in a multi-row Habitus bookcase', async () => {
    const other = await browser.newPage({ viewport: { width: 1280, height: 800 } }); await authenticateContext(other.context(), srv);
    try {
      await other.route('**/api/starters', async (r) => {
        const { books, guide } = await (await r.fetch()).json();
        const many = Array.from({ length: 30 }, (_, i) => ({ ...books[i % books.length], name: `${books[i % books.length].name}-${i}`, title: `${books[i % books.length].title} ${i + 1}`, short: `${books[i % books.length].short} ${i + 1}`, workId: null }));
        await r.fulfill({ json: { books: many, guide } });
      });
      await other.goto(`${srv.baseUrl}/ui/index.html?theme=habitus&light=day&nohint#library/classics`);
      await waitForCondition(async () => await other.locator('.shelf .st-row').count() >= 2, 'habitus bookcase did not form two shelves', 8000);
      const title = () => other.locator('.lib-title').innerText();
      await other.locator('.shelf').focus(); await other.keyboard.press('Home'); await other.keyboard.press('ArrowRight');
      const first = await title(); ok(first.startsWith('Phaedrus'), 'expected Phaedrus on first shelf, got: ' + first);
      await other.keyboard.press('ArrowDown'); const below = await title(); ok(below !== first, 'down does nothing');
      await other.keyboard.press('ArrowUp'); ok(await title() === first, 'up does not come back');
    } finally { await other.close(); }
  });
  await check('an empty Reader has them too', async () => {
    const one = await startRealServer(), other = await browser.newPage();
    try { await authenticateContext(other.context(), one); await other.goto(`${one.baseUrl}/ui/index.html?theme=mordant&nohint#reader`); await other.waitForSelector('.first-row'); ok(await other.locator('.first-row').count() === 11, 'not all of them'); } finally { await other.close(); await one.stop(); }
  });
  await check('a book that cannot be added says so and can be tried again', async () => {
    const other = await browser.newPage(); await authenticateContext(other.context(), srv); let refuse = true;
    await other.route('**/api/starters', (r) => r.fulfill({ json: { books: [{ name: 'phaedrus', title: 'Phaedrus', short: 'Phaedrus', author: 'Plato', authorSort: 'Plato', yearLabel: 'c. 370 BC', heightMm: 196, spineMm: 12, spineColor: '#D0AE45', workId: null }] } }));
    await other.route('**/api/starters/phaedrus', (r) => (refuse ? r.fulfill({ status: 507, json: { error: 'There is no room left on this disk.' } }) : r.continue()));
    await other.goto(`${srv.baseUrl}/ui/index.html?theme=mordant&nohint#library/classics`); await ten(other); await act(other).click();
    await waitForCondition(async () => /no room left/.test(await other.locator('#toast').innerText()), 'it does not say why'); ok(await act(other).innerText() === 'Add' && await act(other).isEnabled(), 'it cannot be tried again'); await other.close();
  });
  await check('the guide opens from the first shelf, and the ten are still offered after it', async () => {
    const one = await startRealServer(), other = await browser.newPage({ viewport: { width: 1280, height: 800 } }); other.on('pageerror', (e) => pageErrors.push(e.message));
    try {
      await authenticateContext(other.context(), one); await other.goto(`${one.baseUrl}/ui/index.html?theme=mordant&nohint#library`); await ten(other); await act(other).click(); await other.waitForSelector('.page.reader .blk'); ok(await other.evaluate(() => /^#reader\/t-the-guide/.test(location.hash)), await other.evaluate(() => location.hash));
      await other.keyboard.press('1'); await ten(other); ok(await other.locator('.shelf .offered').count() === 10 && await other.locator('.lib-own .primary').innerText() === 'Add your own' && await other.locator('.primary').count() === 1, 'the first shelf has gone');
      await other.keyboard.press('/'); await other.keyboard.type('the guide'); await other.keyboard.press('Enter'); await other.waitForSelector('.page.reader .blk'); await waitForCondition(() => other.evaluate(() => /^#reader\/t-the-guide/.test(location.hash)), 'Search does not open it');
    } finally { await other.close(); await one.stop(); }
  });
  await check('while the list of the ten is on its way there is no button without words', async () => {
    const page = await browser.newPage(); await authenticateContext(page.context(), srv); let go; const come = new Promise((r) => { go = r; }); await page.route('**/api/starters', async (r) => { await come; await r.continue(); });
    await page.goto(`${srv.baseUrl}/ui/index.html?theme=mordant&light=day&nohint#library/classics`, { waitUntil: 'load' }); await page.waitForSelector('.lib-lead h1');
    const bare = await page.$$eval('#main button', (all) => all.filter((e) => e.checkVisibility() && !(e.getAttribute('aria-label') || e.textContent).trim()).map((e) => e.outerHTML)); go(); ok(!bare.length, bare.join()); await ten(page); await page.close();
  });
});
