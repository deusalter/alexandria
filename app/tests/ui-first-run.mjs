#!/usr/bin/env node
// An empty archive: the Library offers the guide, ten classics in outline, and your own books and writing beside them.
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { ALL_THEMES, authenticateContext, startRealServer, launchBrowser, createRunner, waitForCondition } from './ui-harness.mjs';

const runner = createRunner(), ok = (cond, msg) => { if (!cond) throw new Error(msg); };
const srv = await startRealServer(), browser = await launchBrowser(), pageErrors = [];
const open = async (theme, size, hash = '') => {
  const page = await browser.newPage({ viewport: { width: size[0], height: size[1] } }); await authenticateContext(page.context(), srv);
  page.setDefaultTimeout(8000); page.on('pageerror', (e) => pageErrors.push(`${theme}: ${e.message}`));
  await page.goto(`${srv.baseUrl}/ui/index.html?theme=${theme}&light=day&nohint${hash}`, { waitUntil: 'load' });
  return page;
};
/** What a book nobody knows is drawn with, where a theme draws one: these are only outlines. */
const OUTLINES = { habitus: '.hb-sp:not(:has(.hb-k))', selvedge: '.sv-outline', fairsheet: '.fs-isle.guessed', tacet: '.t-note .offered' };
const ten = async (page) => { await page.waitForSelector('.shelf [role=option][aria-selected=true]'); return page.locator('.shelf [role=option]'); };
const act = (page) => page.locator('.lib-act');

try {
  for (const [theme, size] of [['mordant', [1280, 800]], ['proof', [1280, 800]], ['tacet', [1920, 1080]]]) await runner.check(`the guide and ten books, all in sight, in ${theme} at ${size.join('×')}`, async () => {
    const page = await open(theme, size), books = await ten(page); ok(await books.count() === 11, `${await books.count()} books`); ok(/^The Guide/.test(await page.locator('.lib-title').innerText()) && await act(page).innerText() === 'Read', 'the guide does not come first');
    const bad = await page.evaluate(() => { const S = document.querySelector('.shelf').getBoundingClientRect(), out = [];
      for (const b of document.querySelectorAll('.shelf [role=option]')) { const r = b.getBoundingClientRect(); if (r.top < S.top - 1 || r.bottom > S.bottom + 1 || r.right > innerWidth) out.push(b.textContent); if (b.scrollWidth > b.clientWidth + 2 && !b.querySelector('.m-spine')) out.push('cut: ' + b.textContent); }
      for (const b of document.querySelectorAll('.lib-hand button, .lib-hand a')) if (b.getBoundingClientRect().bottom > innerHeight) out.push('out of sight: ' + b.textContent);
      return out; });
    ok(!bad.length, bad.join('; ')); ok(await page.locator('.primary').count() === 1 && await page.locator('.primary').innerText() === 'Add your own', 'one thing stands out: your own books'); await page.close();
  });

  await runner.check('in every theme they are drawn as they would stand there, faint, and the chosen one in full', async () => {
    const page = await open('mordant', [1280, 800]), wrong = [], one = { habitus: '.hb-body svg', proof: '.p-plate', fairsheet: '.fs-isle', selvedge: '.sv-silk', tacet: '.t-note' }; await ten(page);
    for (const theme of ALL_THEMES.filter((t) => !['mordant', 'glossa'].includes(t))) {
      await page.evaluate((t) => window.AX.userSetTheme(t, { quiet: true }), theme); await page.waitForFunction((t) => document.documentElement.dataset.theme === t && document.querySelector('.shelf .st-book[aria-selected=true]'), theme); await page.waitForTimeout(600);
      if (theme === 'legenda') await page.waitForFunction(() => [...document.querySelectorAll('.shelf .st-book')].every((b) => /blob:/.test(getComputedStyle(b).backgroundImage))); // their skins are drawn one after another
      const s = await page.evaluate(([sel, outlines]) => { const all = [...document.querySelectorAll('.shelf .st-book')], strong = (b) => getComputedStyle(b.querySelector(sel) || b).opacity + (b.querySelector('.land') ? getComputedStyle(b.querySelector('.fs-isle > .land:not(.islet)')).fill : ''), look = (b) => { const c = getComputedStyle(b); return c.backgroundColor + c.backgroundImage; }; return { bare: document.querySelectorAll('.shelf .unknown').length + document.querySelectorAll(outlines).length, drawn: sel ? all.filter((b) => b.querySelector(sel)).length : all.length, full: sel ? all.filter((b) => strong(b) === strong(all.find((x) => x.getAttribute('aria-selected') === 'true'))).length : 1, kinds: new Set(all.map(look)).size }; }, [one[theme], Object.values(OUTLINES).join()]);
      if (s.bare || s.drawn !== 11 || s.full !== (theme === 'proof' ? 11 : 1) || /* there a thin print, not a faint one: ui-theme-proof */ (!one[theme] && s.kinds < (theme === 'legenda' ? 3 : 4) /* there by its beast: ui-legenda */)) wrong.push(theme + ' ' + JSON.stringify(s));
    }
    ok(!wrong.length, wrong.join('; ')); await page.close();
  });

  await runner.check('the title on a light cloth can be read, faint, looked at and chosen, by day and by night; a book nobody knows has an outline', async () => {
    const page = await open('mordant', [1280, 800]), wrong = []; await ten(page);
    // The colour of the letters against what is most of the spine.
    const reads = async (el) => { const shot = (await el.screenshot()).toString('base64'); return el.evaluate(async (el, shot) => { const m = await createImageBitmap(new Blob([Uint8Array.from(atob(shot), (x) => x.charCodeAt(0))])), c = new OffscreenCanvas(m.width, m.height).getContext('2d'), light = (r, g, b) => [r, g, b].map((v) => ((v /= 255) <= .04045 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4)).reduce((s, v, i) => s + v * [.2126, .7152, .0722][i], 0); c.drawImage(m, 0, 0);
      const d = c.getImageData(m.width * .2, m.height * .1, m.width * .6, m.height * .8).data, all = []; for (let i = 0; i < d.length; i += 4) all.push(light(d[i], d[i + 1], d[i + 2])); const ink = light(...getComputedStyle(el.querySelector('.st-spine') || el).color.match(/[\d.]+/g).slice(0, 3).map(Number)), ground = all.sort((a, b) => a - b)[all.length >> 1]; return (Math.max(ink, ground) + .05) / (Math.min(ink, ground) + .05); }, shot); };
    for (const theme of ['lucubration', 'zwischenraum', 'engine']) for (const light of ['night', 'day']) {
      await page.evaluate((t) => { window.AX.userSetTheme(t, { quiet: true }); }, theme); await page.waitForFunction((t) => document.documentElement.dataset.theme === t, theme); // a look comes when it is chosen
      await page.evaluate((l) => { if (document.documentElement.dataset.light !== l) window.AX.toggleLight(); }, light); await page.waitForFunction((l) => document.documentElement.dataset.light === l, light);
      for (const title of ['Walden', 'Phaedrus']) { const el = page.locator('.shelf .st-book').filter({ hasText: title }), at = {}; await page.locator('.shelf .st-book').first().click(); await page.mouse.move(2, 2); await page.waitForTimeout(500); at.faint = await reads(el); await el.hover(); await page.waitForTimeout(500); at.hovered = await reads(el); await el.click(); await page.mouse.move(2, 2); await page.waitForTimeout(500); at.chosen = await reads(el); for (const [k, v] of Object.entries(at)) if (v < 4.4) wrong.push(`${theme} by ${light}: ${title} ${k} ${v.toFixed(2)}`); }
    }
    await page.evaluate(() => window.AX.userSetTheme('proof', { quiet: true })); await page.waitForSelector('.shelf .p-plate'); const line = await page.evaluate(() => { const b = document.querySelector('.shelf .st-book:not([aria-selected=true])'); b.classList.add('unknown'); const s = getComputedStyle(b.querySelector('.p-plate')); return s.outlineStyle + s.opacity; }); if (line !== 'dashed1') wrong.push('proof: a book nobody knows ' + line);
    ok(!wrong.length, wrong.join('; ')); await page.close();
  });

  await runner.check('of a book nobody knows there is only an outline, chosen or not', async () => {
    const page = await browser.newPage({ viewport: { width: 1280, height: 800 } }), wrong = []; await authenticateContext(page.context(), srv); page.setDefaultTimeout(8000); page.on('pageerror', (e) => pageErrors.push('outlines: ' + e.message));
    await page.route('**/api/starters', async (r) => { if (r.request().method() !== 'GET') return r.continue(); const was = await r.fetch(), got = await was.json(); for (const b of [...got.books, got.guide]) delete b?.pages; await r.fulfill({ response: was, json: got }); });
    await page.goto(srv.baseUrl + '/ui/index.html?theme=habitus&light=day&nohint', { waitUntil: 'load' }); await ten(page);
    for (const [theme, at] of Object.entries(OUTLINES)) {
      await page.evaluate((t) => window.AX.userSetTheme(t, { quiet: true }), theme); await page.waitForFunction((t) => document.documentElement.dataset.theme === t, theme);
      await page.waitForFunction((at) => document.querySelectorAll('.shelf .st-book.unknown').length === 11 && [...document.querySelectorAll('.shelf .st-book')].every((b) => b.querySelector(at)), at, { timeout: 4000 }).catch(() => wrong.push(theme));
    }
    ok(!wrong.length, wrong.join(', ')); await page.close();
  });

  let words = '';
  await runner.check('with no book yet, every look is still shown with words set in it', async () => {
    const page = await open('glossa', [1280, 800], '#settings'); await page.waitForSelector('.look[aria-checked=true] .look-words'); words = (await page.locator('.look[aria-checked=true] .look-words > span').allTextContents()).join('\n');
    ok(await page.locator('.look').count() === await page.locator('.look .look-words').count(), 'some have none');
    ok(await page.evaluate(() => { const b = document.querySelector('.look[aria-checked=true]'), w = b.querySelector('.look-words'), r = w.getBoundingClientRect(), R = b.getBoundingClientRect(); return r.height > 60 && r.bottom < R.bottom && w.scrollWidth <= w.clientWidth; }), 'they are cut'); await page.close();
  });
  const page = await open('mordant', [1280, 800]); await ten(page);
  await runner.check('the arrows choose and Enter adds; the book is then there to be read, and the others stay', async () => {
    await page.locator('.shelf').focus(); await page.keyboard.press('ArrowLeft'); // from the guide round to the last
    const title = await page.locator('.lib-title').innerText(); ok(title === 'Heart of Darkness', title);
    await page.keyboard.press('Enter'); await waitForCondition(async () => await act(page).innerText() === 'Read', 'it was not added');
    ok(await page.locator('.shelf [role=option]').count() === 11 && await page.locator('.m-book.offered').count() === 10, 'the others have gone'); ok(await page.evaluate(() => location.hash) === '#library/classics', 'the address does not say where you are');
    ok(await page.locator('.lib-title').innerText() === title, 'another book is chosen');
    ok(await page.locator('.lib-do .lib-import').innerText() === 'Add books' && await page.locator('.lib-hand .lib-own').count() === 0 && await page.locator('.primary').count() === 1, 'not where they stand in the Library');
  });
  await runner.check('Read opens it, and Back returns to the ten', async () => {
    await act(page).click(); await page.waitForSelector('.page.reader .blk'); await waitForCondition(() => page.evaluate(() => /^#reader\/t-heart/.test(location.hash)), 'another page is open'); // the Reader names the chapter once the page has settled
    await page.keyboard.press('Alt+ArrowLeft'); await ten(page); ok(await page.locator('.m-book.offered').count() === 10, 'not the ten');
  });
  await runner.check('Library is now your own shelf, and Search finds the ten again', async () => {
    await page.keyboard.press('1'); await waitForCondition(async () => await page.locator('.shelf [role=option]').count() === 1, 'not one book');
    const came = page.waitForResponse('**/api/starters'); await page.keyboard.press('/'); await page.keyboard.type('ten classics'); await came; await page.waitForSelector('#hits[aria-busy=false]');
    if (!/^Ten classics/.test((await page.locator('#hits .fi-hit').first().innerText()).trim())) throw new Error('one of the ten stands before their page: ' + await page.locator('#hits .fi-hit').first().innerText()); // also when Search knows the ten by now
    await page.keyboard.press('Enter'); await page.waitForFunction(() => /^#library\/classics(\?|$)/.test(location.hash)); await ten(page);
  });
  await runner.check('Add the rest goes on when you leave, and adds each once', async () => {
    await page.getByRole('button', { name: 'Add the rest' }).click(); await page.keyboard.press('5'); await page.waitForSelector('.page.discovery, [data-place=discovery], #main');
    const have = async () => (await (await fetch(srv.baseUrl + '/api/starters', { headers: srv.headers })).json()).books.filter((b) => b.workId).length;
    await waitForCondition(async () => await have() === 10, 'not all ten were added', 60000);
    await page.keyboard.press('1'); await waitForCondition(async () => await page.locator('.shelf [role=option]').count() === 10, 'they are not on the shelf', 30000);
  });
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
  await runner.check('Add all goes on after the window was closed, once and at the next start only', () => closing(async ({ start, close, there, asked, line, toCome }) => {
    let window = await start(2, () => {}); await ten(window); await window.getByRole('button', { name: 'Add all' }).click();
    await waitForCondition(() => asked() === 3, 'it does not come to the third', 30000); ok(/^Adding, 8 left\s+Stop$/.test(await line(window)), await line(window)); await close(window); ok(await there() === 2, `${await there()} are there`);
    window = await start(1, (r) => r.abort(), '#graph'); await waitForCondition(async () => /^7 not added\./.test(await window.locator('#toast').innerText()), 'it does not go on, or does not say what is missing', 30000); ok(asked() === 2 && await there() === 3, `asked ${asked()} times, ${await there()} are there`);
    await window.evaluate(() => { location.hash = '#library/classics'; }); await ten(window); ok(await window.locator('.shelf .offered').count() === 8, 'the missing ones are not offered'); // seven and the guide
    ok(await window.getByRole('button', { name: 'Add the rest' }).getAttribute('aria-disabled') === 'false', 'they cannot be added by hand'); await close(window);
    window = await start(Infinity, null); await waitForCondition(async () => await window.locator('.shelf [role=option]').count() === 10, 'the rest is not on the shelf', 60000); ok(asked() === 7 && await there() === 10, `asked ${asked()} times, ${await there()} are there`); await close(window);
    window = await start(Infinity, null); await window.waitForSelector('.shelf [role=option]'); ok(!await toCome(window) && asked() === 0, 'it asks for them again'); await close(window);
  }));
  await runner.check('Stop stops them for good: the one on its way still comes, the others are offered', () => closing(async ({ start, close, there, asked, line, toCome }) => {
    let last = null, window = await start(1, (r) => { last = r; }); await ten(window); await window.getByRole('button', { name: 'Add all' }).click(); await waitForCondition(() => last, 'it does not come to the second', 30000);
    await window.getByRole('button', { name: 'Stop' }).click(); ok(await window.locator('.adding').isHidden(), await line(window)); ok(await window.evaluate(() => document.activeElement.matches('.lib-import')), 'the keyboard is left nowhere');
    await last.continue(); await waitForCondition(async () => await window.locator('.shelf .offered').count() === 9, 'the one on its way did not come', 30000); ok(await window.getByRole('button', { name: 'Add the rest' }).getAttribute('aria-disabled') === 'false', 'the others are not offered'); // eight and the guide
    await close(window); window = await start(Infinity, null); await window.waitForSelector('.shelf [role=option]'); ok(!await toCome(window) && asked() === 0 && await there() === 2, `asked ${asked()} times, ${await there()} are there`); await close(window);
  }));
  await runner.check('Stop, and Add all again at once: every one comes, and is asked for once', () => closing(async ({ start, close, there, asked, toCome }) => {
    // Pressed again while the first is still on its way, and again once it is there and the page is only being told of it.
    let first = null, slow = false; const window = await start(0, (r) => (first ? r.continue() : (first = r))), all = (name) => window.getByRole('button', { name }).click(), stop = () => window.getByRole('button', { name: 'Stop' }).click();
    await window.route('**/api/session/ticket', async (r) => { if (slow) await new Promise((done) => setTimeout(done, 1500)); await r.continue().catch(() => {}); });
    await ten(window); await all('Add all'); await waitForCondition(() => first, 'nothing is asked for'); await stop(); await all('Add all'); await waitForCondition(() => asked() === 3, 'it does not begin again', 30000); await stop();
    slow = true; await first.continue(); await waitForCondition(async () => await there() >= 2, 'the first does not come', 30000); await all('Add the rest'); await window.waitForTimeout(400); slow = false;
    await waitForCondition(async () => await there() === 10 && !await toCome(window) && await window.locator('.adding').isHidden(), 'some never come', 60000); ok(asked() === 10, `asked ${asked()} times`); await close(window);
  }));
  await runner.check('Stop in another window stops them here too', () => closing(async ({ start, close, there, asked, toCome }) => {
    let last = null; const window = await start(1, (r) => { last = r; }); await ten(window); await window.getByRole('button', { name: 'Add all' }).click(); await waitForCondition(() => last, 'it does not come to the second', 30000);
    const other = await window.context().newPage(); await other.route('**/api/starters/*', () => {}); await other.goto(window.url().replace(/#.*/, '#library')); await other.getByRole('button', { name: 'Stop' }).click(); await waitForCondition(async () => !await toCome(other), 'they are still to come'); await other.evaluate(async () => (await import('/ui/js/store.js')).store.settled());
    await last.continue(); await waitForCondition(() => window.locator('.adding').isHidden(), 'it goes on here', 30000); ok(asked() === 2 && await there() === 2, `asked ${asked()} times, ${await there()} are there`); await close(window);
  }));
  await runner.check('while they come, everything stands in a narrow window, a menu stays open, and one that is missing is named', () => closing(async ({ start, close, there, asked }) => {
    let window = await start(1, () => {}); await ten(window); await window.getByRole('button', { name: 'Add all' }).click(); await waitForCondition(() => asked() === 2, 'it does not come to the second', 30000);
    for (const width of [680, 860]) { await window.setViewportSize({ width, height: 800 }); const out = await window.locator('.lib-lead').evaluate((e) => [...e.querySelectorAll('h1, button, a')].filter((x) => x.checkVisibility() && (x.getBoundingClientRect().right > innerWidth || x.getBoundingClientRect().left < 0)).map((x) => x.textContent)); ok(!out.length, `${width}: out of the window: ${out}`); }
    await close(window);
    let go; const gate = new Promise((r) => { go = r; }); window = await start(0, async (r) => { await gate; await (asked() === 9 ? r.abort() : r.continue()); }); await waitForCondition(async () => asked() === 1 && await window.locator('.shelf [role=option]').count() === 1, 'not your shelf', 30000); await window.getByRole('button', { name: 'Add from' }).click(); await window.waitForSelector('[role=menu]');
    go(); await waitForCondition(async () => / not added\./.test(await window.locator('#toast').innerText()), 'nothing is said', 60000); const said = await window.locator('#toast').innerText(); ok(/^\D.* not added\./.test(said) && await there() === 9, said); await window.waitForTimeout(700); ok(await window.locator('[role=menu]').isVisible(), 'the menu is closed under your hand');
    await window.keyboard.press('Escape'); await waitForCondition(async () => await window.locator('.shelf [role=option]').count() === 9, 'they are not on the shelf'); await close(window);
  }));
  await runner.check('those words are the book\'s own', async () => {
    const get = async (at) => (await fetch(srv.baseUrl + at, { headers: srv.headers })).json(), { workId } = (await get('/api/starters')).books.find((b) => b.title === 'The Divine Comedy');
    const its = (await get(`/api/works/${workId}/texts?include=blocks`)).texts.flatMap((t) => (t.blocks || []).map((b) => b.text)).join('\n').split('\n').map((l) => l.trim()).filter(Boolean), at = its.indexOf(words.split('\n')[0]);
    ok(words && at >= 0 && its.slice(at, at + 6).join('\n') === words, at < 0 ? 'the first line is not in the book' : its.slice(at, at + 6).join(' / '));
  });
  await Promise.all(['habitus', 'glossa', 'proof'].map((theme) => runner.check(`one you add is drawn as yours where it stands, and the arrows go every way, in ${theme}`, async () => {
    const one = await startRealServer(), other = await browser.newPage({ viewport: { width: 1280, height: 800 } }); let last = '';
    try {
      await authenticateContext(other.context(), one); await other.route('**/api/starters', async (r) => { try { const { books, guide } = await (await r.fetch()).json(); last = books[5].title; await r.fulfill({ json: { books: books.slice(0, 6), guide } }); } catch (e) { if (!other.isClosed()) throw e; } }); // two rows are enough here
      await other.goto(`${one.baseUrl}/ui/index.html?theme=${theme}&light=day&nohint#library`); await ten(other);
      const yet = () => other.locator('.shelf .offered, .ten button:not(.here)').count(), title = () => other.locator('.lib-title').innerText(); ok(await yet() === 7, 'not all in outline');
      await other.locator('.shelf').focus(); await other.keyboard.press('End'); ok(await title() === last, 'End'); await other.keyboard.press('Home'); ok(await title() === 'The Guide', 'Home'); await other.keyboard.press('ArrowRight'); ok(/^Phaedrus/.test(await title()), 'the ten come after it');
      if (theme === 'habitus') { await other.keyboard.press('ArrowDown'); ok(await title() !== 'Phaedrus', 'down does nothing'); await other.keyboard.press('ArrowUp'); ok(await title() === 'Phaedrus', 'up does not come back'); }
      await act(other).click(); await waitForCondition(async () => await act(other).innerText() === 'Read' && await yet() === 6, 'it is still an outline', 30000); ok(await other.evaluate(() => document.activeElement.classList.contains('lib-act')), 'the keyboard is left nowhere');
      await other.getByRole('button', { name: 'Add the rest' }).click(); await other.keyboard.press('d'); // the page is drawn anew while they come
      await waitForCondition(async () => await other.locator('.shelf [role=option]').count() === 7 && await yet() === 1, 'some are still outlines', 60000); await other.keyboard.press('End');
      await waitForCondition(async () => await act(other).innerText() === 'Read' && !await other.getByRole('button', { name: 'Add the rest' }).isVisible(), 'they are there, and it still offers to add them', 30000);
    } finally { await other.close(); await one.stop(); }
  })));
  await runner.check('an empty Reader has them too', async () => {
    const one = await startRealServer(), other = await browser.newPage();
    try { await authenticateContext(other.context(), one); await other.goto(`${one.baseUrl}/ui/index.html?theme=mordant&nohint#reader`); await other.waitForSelector('.first-row'); ok(await other.locator('.first-row').count() === 11, 'not all of them'); } finally { await other.close(); await one.stop(); }
  });
  await runner.check('a book that cannot be added says so and can be tried again', async () => {
    const other = await browser.newPage(); await authenticateContext(other.context(), srv); let refuse = true;
    await other.route('**/api/starters', (r) => r.fulfill({ json: { books: [{ name: 'phaedrus', title: 'Phaedrus', short: 'Phaedrus', author: 'Plato', authorSort: 'Plato', yearLabel: 'c. 370 BC', heightMm: 196, spineMm: 12, spineColor: '#D0AE45', workId: null }] } }));
    await other.route('**/api/starters/phaedrus', (r) => (refuse ? r.fulfill({ status: 507, json: { error: 'There is no room left on this disk.' } }) : r.continue()));
    await other.goto(`${srv.baseUrl}/ui/index.html?theme=mordant&nohint#library/classics`); await ten(other); await act(other).click();
    await waitForCondition(async () => /no room left/.test(await other.locator('#toast').innerText()), 'it does not say why'); ok(await act(other).innerText() === 'Add' && await act(other).isEnabled(), 'it cannot be tried again'); await other.close();
  });
  await runner.check('the guide opens from the first shelf, and the ten are still offered after it', async () => {
    const one = await startRealServer(), other = await browser.newPage({ viewport: { width: 1280, height: 800 } }); other.on('pageerror', (e) => pageErrors.push(e.message));
    try {
      await authenticateContext(other.context(), one); await other.goto(`${one.baseUrl}/ui/index.html?theme=mordant&nohint#library`); await ten(other); await act(other).click(); await other.waitForSelector('.page.reader .blk'); ok(await other.evaluate(() => /^#reader\/t-the-guide/.test(location.hash)), await other.evaluate(() => location.hash));
      await other.keyboard.press('1'); await ten(other); ok(await other.locator('.shelf .offered').count() === 10 && await other.locator('.lib-own .primary').innerText() === 'Add your own' && await other.locator('.primary').count() === 1, 'the first shelf has gone');
      await other.keyboard.press('/'); await other.keyboard.type('the guide'); await other.keyboard.press('Enter'); await other.waitForSelector('.page.reader .blk'); ok(await other.evaluate(() => /^#reader\/t-the-guide/.test(location.hash)), 'Search does not open it');
    } finally { await other.close(); await one.stop(); }
  });
  await runner.check('while the list of the ten is on its way there is no button without words', async () => {
    const page = await browser.newPage(); await authenticateContext(page.context(), srv); let go; const come = new Promise((r) => { go = r; }); await page.route('**/api/starters', async (r) => { await come; await r.continue(); });
    await page.goto(`${srv.baseUrl}/ui/index.html?theme=mordant&light=day&nohint#library/classics`, { waitUntil: 'load' }); await page.waitForSelector('.lib-lead h1');
    const bare = await page.$$eval('#main button', (all) => all.filter((e) => e.checkVisibility() && !(e.getAttribute('aria-label') || e.textContent).trim()).map((e) => e.outerHTML)); go(); ok(!bare.length, bare.join()); await ten(page); await page.close();
  });

  await runner.check('no page errors', () => ok(!pageErrors.length, pageErrors.join('; ')));
} finally { await browser.close(); await srv.stop(); }
process.exit(runner.finish() ? 1 : 0);
