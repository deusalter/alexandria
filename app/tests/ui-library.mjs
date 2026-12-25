#!/usr/bin/env node
// The Library at any size (docs/design/frame.md): 3, 10, 80 and 500 books stand in the window at two sizes, are
// reached by keys, and the chosen one is always in sight with its way in below it.
import { authenticateContext, startRealServer, launchBrowser, createRunner, createSampleEpub, importEpubApi, waitForCondition } from './ui-harness.mjs';

const runner = createRunner(), ok = (cond, msg) => { if (!cond) throw new Error(msg); };
const srv = await startRealServer(), browser = await launchBrowser(), pageErrors = [];
const { work: soundings } = await importEpubApi(srv.baseUrl, createSampleEpub(), 'soundings.epub');
const corpus = await (await fetch(`${srv.baseUrl}/api/corpus.js`, { headers: srv.headers })).text();
/** The real archive in memory, with copies of its one book under other names. */
const shelve = (n) => corpus + `;(() => { const A = ALEXANDRIA, one = A.works[0], get = A.get;
  const authors = 'Austen Borges Carson Dante Eliot Freud Goethe Homer Ibsen Joyce Kafka Lucretius Melville Nabokov Ovid Plato Quincey Rilke Sebald Tolstoy Undset Virgil Woolf Xenophon Yourcenar Zola'.split(' ');
  const more = Array.from({ length: ${n} - 1 }, (_, i) => ({ ...one, id: 'w' + i, title: ['The Tides', 'A Short History of Fog and Other Weather', 'Soundings', 'On Lighthouses', 'Kelp'][i % 5] + ' ' + i, short: '', author: authors[i % 26], authorSort: authors[i % 26],
    year: 1500 + i, spineMm: 10 + i % 40, heightMm: 170 + i % 90, annotationCount: i * 7 % 60, timesRead: i % 4, collections: i % 3 ? [] : ['Sea'] }));
  A.works.push(...more); A.get = (id) => more.find((w) => w.id === id) || get(id); })();`;
const open = async (n, size, state = {}, query = '', keys = {}, theme = 'mordant') => {
  const page = await browser.newPage({ viewport: { width: size[0], height: size[1] }, reducedMotion: 'reduce' });
  await authenticateContext(page.context(), srv);
  page.on('pageerror', (e) => pageErrors.push(`${n}: ${e.message}`));
  await page.route('**/api/corpus.js*', (r) => r.fulfill({ contentType: 'text/javascript; charset=utf-8', body: shelve(n) }));
  await page.route('**/api/state', (r) => r.fulfill({ json: { state } }));
  await page.route('**/api/start.js*', (r) => r.fulfill({ contentType: 'text/javascript; charset=utf-8', body: `window.ALEXANDRIA_STATE = ${JSON.stringify(state)}; window.ALEXANDRIA_STATE_META = ${JSON.stringify({ keys })}` }));
  await page.goto(`${srv.baseUrl}/ui/index.html?theme=${theme}&light=day&nohint${query}#library`, { waitUntil: 'load' });
  await page.waitForSelector('.shelf [role=option][aria-selected=true]');
  return page;
};
/** What is wrong with the shelf as it stands, in words. */
const wrong = (page) => page.evaluate(() => {
  const out = [], box = (el) => el.getBoundingClientRect(), shelf = document.querySelector('.shelf'), S = box(shelf), hand = box(document.querySelector('.lib-hand')), act = box(document.querySelector('.lib-go .primary'));
  if (hand.bottom > innerHeight + 1 || act.bottom > innerHeight || act.right > innerWidth || act.height < 40) out.push('the way in is out of sight');
  if (S.bottom > hand.top + 1) out.push('the shelf runs into the book in hand');
  if (document.documentElement.scrollWidth > innerWidth || shelf.scrollWidth > shelf.clientWidth + 1) out.push('wider than the window');
  for (const el of document.querySelectorAll('.lib-hand p, .lib-hand h2, .lib-lead button')) { const r = box(el); if (r.bottom > innerHeight || r.top < 0) out.push('cut off: ' + el.textContent.slice(0, 40)); }
  const chosen = box(shelf.querySelector('[aria-selected=true]')); if (chosen.top < S.top - 1 || chosen.bottom > S.bottom + 1) out.push('the chosen book is out of sight');
  const rows = new Map(); for (const b of shelf.querySelectorAll('[role=option]')) { const r = box(b), k = Math.round(r.bottom / 12); if (!rows.has(k)) rows.set(k, []); rows.get(k).push(r); }
  for (const r of rows.values()) { r.sort((a, b) => a.left - b.left); r.forEach((x, i) => { if (i && x.left < r[i - 1].right - 1) out.push('two books overlap'); }); }
  // A shelf that scrolls stands on whole rows: no book is cut by the edge of the window. What a bent window hides is not hit.
  for (const b of shelf.querySelectorAll('[role=option]')) { const B = box(b); for (const [cut, y] of [[B.top < S.top - 3 && B.bottom > S.top + 3, S.top + 3], [B.bottom > S.bottom + 3 && B.top < S.bottom - 3, S.bottom - 3]]) if (cut && document.elementFromPoint((B.left + B.right) / 2, y)?.closest('[role=option]') === b) out.push('a book is cut by the edge of the shelf: ' + b.getAttribute('aria-label')); }
  for (const t of shelf.querySelectorAll('.m-spine')) if (t.scrollWidth > t.clientWidth + 2 || t.scrollHeight > t.clientHeight + 2) out.push('a title is cut: ' + t.textContent);
  for (const t of shelf.querySelectorAll('.m-title')) if (box(t).bottom > box(t.nextSibling).top + 1 || t.scrollWidth > t.clientWidth + 2) out.push('a title runs into the author: ' + t.textContent);
  return out;
});
const title = (page) => page.locator('.lib-title').innerText();
const onShelf = (page) => page.locator('.shelf [role=option]').evaluateAll((all) => all.sort((a, b) => a.getBoundingClientRect().left - b.getBoundingClientRect().left).map((b) => b.id.replace('book-', '')).join(' '));

try {
  const cases = [3, 10, 80, 500].flatMap((n) => [[1280, 800], [1920, 1080]].map((size) => [n, size]));
  await Promise.all([0, 1].map(async (half) => { for (const [n, size] of cases.filter((_, i) => i % 2 === half)) await runner.check(`${n} books stand well at ${size.join('×')}`, async () => {
    const page = await open(n, size, { libSort: 'author' }), said = await wrong(page); ok(!said.length, [...new Set(said)].slice(0, 4).join('; '));
    ok(await page.evaluate(() => document.querySelector('.page.library').dataset.shelf) === (n === 3 ? 'faces' : n === 10 ? 'row' : 'case'), 'the wrong kind of shelf');
    const scrolls = await page.locator('.shelf').evaluate((e) => e.scrollHeight > e.clientHeight + 4); ok(n !== 500 || scrolls, '500 books do not fit a window');
    ok(await page.locator('.lib-index').isVisible() === scrolls, `the letters belong beside a shelf that scrolls, and only there: ${await page.locator('.shelf').evaluate((e) => [e.scrollHeight, e.clientHeight, e.querySelectorAll('.m-row').length].join())}`);
    await page.close();
  }); }));

  await runner.check('it opens by what you had open last, once you have opened something, and by nothing you did not choose', async () => {
    const day = (n) => (Date.now() - n * 864e5) * 1000, place = { textId: 't', block: null, at: 0, book: 0 }, order = (p) => p.locator('.lib-lead h1 button').last().innerText();
    let p = await open(5, [1280, 800], {}); ok(/by date added/.test(await order(p)), 'nothing opened yet: ' + await order(p)); await p.close();
    const read = { 'place.w1': place, 'place.w3': place, 'place.w0': place, libSel: 'w2' }, keys = { 'place.w1': day(3), 'place.w3': day(0), 'place.w0': day(90), libSel: day(2) };
    p = await open(5, [1280, 800], read, '', keys); ok(/last opened first/.test(await order(p)), await order(p)); const shelf = await onShelf(p); ok(/^w3 w1 w0 w2 /.test(shelf), shelf + ': one you have read, on a day nobody knows, stands before those you have not');
    ok(await p.locator('.shelf [aria-selected=true]').getAttribute('id') === 'book-w3', 'what you opened since you chose is in hand');
    ok(/Today[^]*This week[^]*Earlier[^]*Not opened yet/.test(await p.locator('.shelf').innerText()), await p.locator('.shelf').innerText());
    await p.getByRole('button', { name: /^Which books/ }).click(); await p.getByRole('menuitemradio', { name: 'Not opened yet' }).click(); await waitForCondition(async () => !/w[0-3]\b/.test(await onShelf(p)), 'opened books are not among them'); await p.close();
    p = await open(5, [1280, 800], read, '', keys); await p.getByRole('button', { name: /^Order/ }).click(); await p.getByRole('menuitemradio', { name: 'by title' }).click(); await p.waitForFunction(() => /by title/.test(document.querySelector('.lib-lead').innerText)); ok(await p.locator('.shelf [aria-selected=true]').getAttribute('id') === 'book-w3', 'in another order it is still in hand'); await p.close();
    p = await open(5, [1280, 800], { ...read, libSort: 'title' }, '', keys); ok(/by title/.test(await order(p)), 'what you chose stays'); ok(await p.locator('.shelf [aria-selected=true]').getAttribute('id') === 'book-w2', 'and so does the book in hand'); await p.close();
  });

  const page = await open(500, [1280, 800], { libSort: 'author' });
  await runner.check('End, Home and the arrows go through all 500, and the shelf follows', async () => {
    await page.locator('.shelf').focus(); await page.keyboard.press('End'); const last = await title(page); ok(/Zola/.test(await page.locator('.lib-by').innerText()), last);
    await waitForCondition(async () => !(await wrong(page)).length, 'the last book is not brought into sight');
    await page.keyboard.press('ArrowLeft'); ok(await title(page) !== last, 'the arrow did nothing'); await page.keyboard.press('Home');
    await waitForCondition(async () => !(await wrong(page)).length, 'the first book is not brought into sight');
    const at = () => page.locator('.shelf [aria-selected=true]').evaluate((e) => e.getBoundingClientRect().top), before = await at();
    await page.keyboard.press('ArrowDown'); await waitForCondition(async () => await at() > before + 60, 'down did not go down a row');
  });
  await runner.check('at the end of the shelf a smaller window keeps the book you chose in sight, after a letter whose books cannot come to the top', async () => {
    const lost = [];
    for (const [theme, up, tall, less] of [['mordant', 2, 800, 700], ['tacet', 1, 1600, 1150]]) {
      const at = await open(500, [1280, tall], { libSort: 'author' }, '', {}, theme), shelf = at.locator('.shelf');
      const now = () => shelf.evaluate((e) => { const S = e.getBoundingClientRect(), it = e.querySelector('[aria-selected=true]'), r = it && it.getBoundingClientRect(); return { inSight: !!r && r.top > S.top - 2 && r.bottom < S.bottom + 2, atEnd: e.scrollHeight - e.clientHeight - e.scrollTop < 2, top: r && Math.round(r.top - S.top), row: r && Math.round(r.height), shelf: e.clientHeight }; });
      const there = async (what) => { let got; await waitForCondition(async () => { got = await now(); return got.inSight && got.atEnd; }, '').catch(() => { throw new Error(`${theme}, ${what}: ${JSON.stringify(got)}`); }); };
      await shelf.focus(); await at.keyboard.press('End'); await there('the end');
      await at.locator('.lib-index button').last().click(); await there('the last letter');
      await shelf.focus(); for (let i = 0; i < up; i++) await at.keyboard.press('ArrowUp'); await there(`${up} up`);
      await at.evaluate(() => { window.before = document.querySelector('.shelf')._rows().p; }); await at.setViewportSize({ width: 1280, height: less }); await at.waitForFunction(() => { const r = document.querySelector('.shelf')._rows(); return r && r.p !== window.before; }, null, { timeout: 5000 });
      if (!(await now()).inSight) lost.push(theme); await at.close();
    }
    ok(!lost.length, 'the book you chose is out of sight in ' + lost.join(' and '));
  });
  await runner.check('at the end of the shelf a larger window keeps the book you chose in sight, and a jump leaves no empty shelf', async () => {
    const at = await open(500, [1920, 980], { libSort: 'author' }), set = (height, width = 1920) => at.setViewportSize({ width, height });
    const larger = async (height, width) => { await at.evaluate(() => { window.before = document.querySelector('.shelf')._rows().p; }); await set(height, width); await at.waitForFunction(() => { const r = document.querySelector('.shelf')._rows(); return r && r.p !== window.before; }, null, { timeout: 5000 }); };
    const end = async () => { await at.locator('.shelf').focus(); await at.keyboard.press('End'); await waitForCondition(async () => !(await wrong(at)).length, 'the end'); return title(at); };
    let last = await end(); await larger(1080); let bad = await wrong(at); ok(!bad.length && await title(at) === last, 'a hundred higher: ' + bad.join('; '));
    // By its corner: a step, and the next before you have done anything.
    await larger(800, 1280); last = await end(); for (const [h, w] of [[856, 1408], [912, 1536], [968, 1664], [1024, 1792], [1080, 1920]]) await larger(h, w);
    bad = await wrong(at); ok(!bad.length && await title(at) === last, 'larger by its corner: ' + bad.join('; '));
    await at.keyboard.press('Home'); await waitForCondition(async () => !(await wrong(at)).length, 'the beginning');
    const seen = await at.evaluate(() => { const shelf = document.querySelector('.shelf'); document.activeElement.dispatchEvent(new KeyboardEvent('keydown', { key: 'End', bubbles: true, cancelable: true })); const S = shelf.getBoundingClientRect(); return [shelf.scrollTop, [...shelf.querySelectorAll('[role=option]')].filter((b) => { const B = b.getBoundingClientRect(); return B.top > S.top - 3 && B.bottom < S.bottom + 3; }).length]; });
    ok(seen[0] > 1000 && seen[1] > 20, `right after a jump to ${seen[0]} the shelf shows ${seen[1]} books`); await at.close();
  });
  await runner.check('no notch of the wheel is lost, also one that comes while the shelf still glides, and it rests on whole rows', async () => {
    const moving = await open(500, [1280, 800], { libSort: 'author' }); await moving.emulateMedia({ reducedMotion: 'no-preference' }); await moving.locator('.shelf').focus(); await moving.keyboard.press('Home'); await moving.waitForFunction(() => document.querySelector('.shelf').scrollTop < 1);
    const at = () => moving.locator('.shelf').evaluate((e) => [e.scrollTop, e.querySelector('.m-row').getBoundingClientRect().height]); await moving.mouse.move(640, 420);
    for (let i = 0; i < 6; i++) { await moving.mouse.wheel(0, 100); await moving.waitForTimeout(40); }
    // A notch is 100 px. When they come quickly their ways are added up; when there is time to rest between two, each is a row.
    let s = 0, h = 1; await waitForCondition(async () => { [s, h] = await at(); return s > 598 && s < h * 6.02 && Math.abs(s / h - Math.round(s / h)) < .02; }, 'six notches', 15000).catch(() => { throw new Error(`six notches went ${s.toFixed(0)} px, ${(s / h).toFixed(2)} rows`); });
    // Pressed while it glides, it goes on once you let go; and in a window of another size it stands on whole rows again.
    const whole = async () => { [s, h] = await at(); return Math.abs(s / h - Math.round(s / h)) < .02; }, from = s; await moving.mouse.wheel(0, 100); await waitForCondition(async () => (await at())[0] > from + 60, 'a seventh notch');
    await moving.mouse.down(); await moving.mouse.up(); await waitForCondition(async () => await whole() && s > from + 60, 'whole rows after a press');
    for (const height of [720, 1000, 800]) {
      await moving.evaluate(() => { window.before = document.querySelector('.shelf')._rows().p; }); await moving.setViewportSize({ width: 1280, height }); await moving.waitForFunction(() => { const r = document.querySelector('.shelf')._rows(); return r && r.p !== window.before; }, null, { timeout: 5000 });
      await waitForCondition(async () => await whole() && s > h, 'whole rows').catch(() => { throw new Error(`at ${height} it stands ${(s / h).toFixed(2)} rows down`); }); // on a slow machine the last notch still glides
    }
    await moving.close();
  });
  await runner.check('a notch of the wheel that comes while the shelf glides to the next row goes a row further', async () => {
    // Rows of this window are more than two notches tall, so a second, small notch does not pass the first row by itself.
    const moving = await open(500, [1000, 700], { libSort: 'author' }); await moving.emulateMedia({ reducedMotion: 'no-preference' }); await moving.locator('.shelf').focus(); await moving.keyboard.press('Home'); await moving.waitForFunction(() => document.querySelector('.shelf').scrollTop < 1);
    const at = () => moving.locator('.shelf').evaluate((e) => e.scrollTop / e.querySelector('.m-row').getBoundingClientRect().height); await moving.mouse.move(500, 380);
    ok(await moving.locator('.shelf').evaluate((e) => e.querySelector('.m-row').getBoundingClientRect().height > 215), 'the rows are not tall enough to tell');
    await moving.evaluate(() => { const now = performance.now.bind(performance), start = now(); performance.now = () => start + (now() - start) / 8; }); // a glide lasts two seconds, so that the second notch comes early in it
    await moving.mouse.wheel(0, 100); await moving.waitForFunction(() => document.querySelector('.shelf').scrollTop > 104, null, { polling: 'raf' }); // on its way to the next row
    await moving.mouse.wheel(0, 60); // a small notch, as some mice send: alone it does not reach past where the glide was going
    let n = 0; await waitForCondition(async () => { n = await at(); return Math.abs(n - 2) < .05; }, 'two rows', 10000).catch(() => { throw new Error(`two notches went ${n.toFixed(2)} rows`); });
    await moving.close();
  });
  // The page hears of a notch before the shelf has moved by it, and where it is busy by a good while before.
  for (const theme of ['mordant', 'engine']) await runner.check('a notch that comes just as the shelf goes on to a whole row counts too: ' + theme, async () => {
    const p = await open(500, [1280, 800], { libSort: 'author' }, '', {}, theme); await p.emulateMedia({ reducedMotion: 'no-preference' }); await p.waitForFunction(() => document.querySelector('.shelf')._rows?.());
    await p.evaluate(async () => { await document.fonts.ready; const laid = () => document.querySelector('.shelf')._rows()?.p; for (let p = laid(), n = 0; n < 30; n++) { await new Promise((r) => requestAnimationFrame(r)); if (laid() !== p) { p = laid(); n = 0; } } }); // a letter that comes late lays the shelf anew, which ends every way it is on
    const least = await p.evaluate(async () => {
      const now = performance.now.bind(performance), start = now(); performance.now = () => start + (now() - start) / 8; // a glide lasts two seconds, so that a slow machine too has more than one step of it
      const el = document.querySelector('.shelf'), { over, rowH } = el._rows(), goesOn = async () => { const from = el.scrollTop, end = now() + 5000; for (let last = from; now() < end; last = el.scrollTop) { await new Promise((r) => requestAnimationFrame(() => setTimeout(r))); if (el.scrollTop > from + 1 && el.scrollTop > last) return; } }; // until a step has moved it, and before the page is told of that
      el.scrollTop = over + 2.7 * rowH; await goesOn(); // to the third row, which is less than a notch away
      const to = el.scrollTop + 100; el.dispatchEvent(new WheelEvent('wheel', { deltaY: 100 })); await goesOn(); el.scrollTop += 100; return to; // heard of; it goes on; and only now has it moved the shelf
    }), at = () => p.evaluate(() => { const el = document.querySelector('.shelf'), { over, rowH } = el._rows(); return [el.scrollTop, (el.scrollTop - over) / rowH]; });
    let s, row; await waitForCondition(async () => { [s, row] = await at(); return s > least - 2 && Math.abs(row - Math.round(row)) < .02; }, 'the notch', 10000).catch(() => { throw new Error(`it stands at ${s.toFixed()} px, ${row.toFixed(2)} rows, and the notch went to ${least.toFixed()}`); });
    await p.close();
  });
  await runner.check('a notch right after the shelf has jumped counts from where it jumped to, and a last word of the browser does not leave it between two rows', async () => {
    const p = await open(500, [1280, 800], { libSort: 'author' }), row = () => p.evaluate(() => { const el = document.querySelector('.shelf'), { over, rowH } = el._rows(); return (el.scrollTop - over) / rowH; }), rests = async (want, why) => { let r; await waitForCondition(async () => Math.abs((r = await row()) - want) < .02, why).catch(() => { throw new Error(`${why}: ${r.toFixed(2)} rows down, not ${want}`); }); };
    await p.locator('.shelf').focus(); await p.keyboard.press('End'); await p.waitForFunction(() => document.querySelector('.shelf').scrollTop > 1500); await p.waitForTimeout(300);
    await p.evaluate(() => { const el = document.querySelector('.shelf'); el.dispatchEvent(new KeyboardEvent('keydown', { key: 'Home', bubbles: true })); el.dispatchEvent(new WheelEvent('wheel', { deltaY: 100 })); }); await rests(1, 'a notch after Home');
    await p.evaluate(async () => { const el = document.querySelector('.shelf'), { over, rowH } = el._rows(), end = new Promise((r) => el.addEventListener('scrollend', r, { once: true })); el.scrollTop = over + 2.5 * rowH; await end; el.dispatchEvent(new Event('scroll')); }); await rests(3, 'one more scroll after it stood');
    await p.close();
  });
  await runner.check('a letter beside the shelf goes to its first author, and Page Down to the next', async () => {
    await page.locator('.lib-index button', { hasText: /^M$/ }).click(); ok(/Melville/.test(await page.locator('.lib-by').innerText()), 'not Melville');
    await waitForCondition(async () => !(await wrong(page)).length, 'Melville is not in sight'); ok(await page.locator('.lib-index .on').innerText() === 'M', 'M is not marked');
    await page.keyboard.press('PageDown'); ok(/Nabokov/.test(await page.locator('.lib-by').innerText()), 'not the next letter'); await page.keyboard.press('PageUp'); ok(/Melville/.test(await page.locator('.lib-by').innerText()), 'not back');
  });
  await runner.check('the shelf stands as you left it when you come back, in another theme too, and not in another order', async () => {
    const at = () => page.locator('.shelf').evaluate((e) => Math.round(e.scrollTop)), chosen = () => page.locator('.shelf [aria-selected=true]').getAttribute('id');
    for (const theme of ['mordant', 'another theme']) {
      if (theme !== 'mordant') { await page.waitForTimeout(800); await page.keyboard.press('t'); await page.waitForFunction(() => document.documentElement.dataset.theme !== 'mordant' && document.querySelector('.shelf')?._rows?.()); }
      await page.locator('.lib-index button', { hasText: /^M$/ }).click(); await waitForCondition(async () => !(await wrong(page)).length, theme + ': Melville is not in sight'); const stood = await at(), book = await chosen(); ok(stood > 100, 'M is at the top');
      await page.keyboard.press('Control+,'); await page.waitForSelector('.page.settings'); await page.goBack(); await page.waitForSelector('.shelf [aria-selected=true]'); await page.waitForFunction(() => document.querySelector('.shelf')._rows?.());
      ok(await chosen() === book, 'another book is chosen'); ok(Math.abs(await at() - stood) < 3, `${theme}: it stood at ${stood} and stands at ${await at()}`);
    }
    await page.getByRole('button', { name: /^Order/ }).click(); await page.getByRole('menuitemradio', { name: 'by title' }).click(); await page.waitForFunction(() => document.querySelector('.shelf')?._rows?.()); await waitForCondition(async () => !(await wrong(page)).length, 'in another order the chosen book is out of sight');
  });
  await page.close();

  await runner.check('beside the shelf a long name of a group is cut and told whole, and the wheel there moves the shelf', async () => {
    const p = await open(500, [1280, 800]), names = ['Voyages', '天体観測と海と山と川の本をあつめた棚のなかの本', 'Pre-1900/Post-1900/Undated/Unknown', 'A name that goes on for four lines or more, though it stands over a hundred books and no other', 'Everything that is left'];
    await p.evaluate(async (names) => { const { A } = await import('/ui/js/archive.js'), ids = A.works.map((w) => w.id);
      await window.alexandria.direct([{ agent: 'claude', verb: 'library.group', target: { surface: 'library' }, params: { title: 'By what they look at', groups: names.map((name, i) => ({ name, ids: ids.slice(i * 100, i * 100 + 100) })) }, reason: 'Because.' }]); }, names);
    await p.waitForFunction(() => /^Voyages/.test(document.querySelector('.lib-index:not([hidden]) button')?.textContent || ''));
    const list = await p.evaluate(() => { const all = [...document.querySelectorAll('.lib-index button')], nav = document.querySelector('.lib-index'); return { wide: nav.offsetWidth, most: 150 * parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--ax-scale')), said: all.map((b) => b.textContent), titles: all.map((b) => b.title), out: all.filter((b) => b.offsetLeft < 0 || b.offsetLeft + b.offsetWidth > nav.offsetWidth + 1).length }; });
    ok(list.wide <= list.most + 1 && !list.out, `the names take ${list.wide} of ${list.most} px`); ok(list.said.join('|') === names.join('|'), 'not whole for a screen reader: ' + list.said);
    ok(list.titles.join('|') === ['', ...names.slice(1)].join('|'), 'the titles are ' + list.titles.join('|'));
    await p.locator('.shelf').focus(); await p.keyboard.press('Home'); await p.waitForFunction(() => document.querySelector('.shelf').scrollTop < 1);
    const at = await p.locator('.lib-index button', { hasText: 'Undated' }).boundingBox(); await p.mouse.move(at.x + at.width / 2, at.y + at.height / 2); await p.mouse.wheel(0, 100);
    let s = 0, h = 1; await waitForCondition(async () => { [s, h] = await p.locator('.shelf').evaluate((e) => [e.scrollTop, e.querySelector('.m-row').getBoundingClientRect().height]); return s > 98 && Math.abs(s / h - Math.round(s / h)) < .02; }, 'the wheel').catch(() => { throw new Error(`one notch over the names went ${s.toFixed(0)} px, ${(s / h).toFixed(2)} rows`); });
    await p.close();
  });

  await runner.check('which books: all, or one of your collections, and the choice is kept', async () => {
    const p = await open(10, [1280, 800]); await p.getByRole('button', { name: /^Which books/ }).click(); await p.getByRole('menuitemradio', { name: 'Sea', exact: true }).click();
    await p.waitForFunction(() => document.querySelectorAll('.shelf [role=option]').length === 3); ok(!(await wrong(p)).length, (await wrong(p)).join()); await p.close();
    const q = await open(10, [1280, 800], { libShow: 'in:Sea' }); ok(await q.locator('.shelf [role=option]').count() === 3, 'not kept'); await q.close();
  });

  await runner.check('a book you ask for is shown, whatever the shelf was narrowed to; and once you go on, it stays behind', async () => {
    const p = await open(10, [1280, 800], { libShow: 'in:Sea' }), chosen = () => p.locator('.shelf [aria-selected=true]').getAttribute('id');
    await p.keyboard.press('/'); await p.keyboard.type('Soundings 7'); await p.waitForFunction(() => /Soundings 7/.test(document.querySelector('#goto, #finder').innerText)); await p.keyboard.press('Enter');
    await p.waitForFunction(() => location.hash !== '#library'); await p.goto(srv.baseUrl + '/ui/index.html?theme=mordant&light=day&nohint#library/w7'); await p.waitForSelector('#book-w7[aria-selected=true]'); await p.reload(); await p.waitForSelector('#book-w7[aria-selected=true]');
    ok(await p.locator('.shelf [role=option]').count() === 10, 'the others are still away');
    await p.getByRole('button', { name: /^Order/ }).click(); await p.getByRole('menuitemradio', { name: 'by author' }).click(); await p.waitForFunction(() => location.hash === '#library'); ok(await chosen() === 'book-w7', 'another order let go of it');
    await p.locator('.shelf').focus(); await p.keyboard.press('ArrowRight'); const next = await chosen(); ok(next !== 'book-w7', 'the arrow did nothing'); ok(await p.evaluate(() => location.hash) === '#library', 'the address still names it');
    await p.getByRole('button', { name: /^Order/ }).click(); await p.keyboard.press('ArrowRight'); ok(await chosen() === next, 'an arrow in a menu moved the shelf'); await p.getByRole('menuitemradio', { name: 'by title' }).click();
    await p.waitForFunction((id) => document.getElementById(id).getAttribute('aria-selected') === 'true', next); await p.close();
  });

  await runner.check('yours stand after the books with no author, and a menu with one choice is a word', async () => {
    const p = await open(3, [1280, 800], { libSort: 'author' });
    const said = await p.evaluate(async () => { const { redraw } = await import('./js/router.js'), A = ALEXANDRIA, ms = (id, title) => ({ id, title, chapters: [], characters: [] }), get = A.get;
      A.manuscripts.push(ms('ms-a', 'Alpha'), ms('ms-z', 'Zebra')); A.get = (id) => A.manuscripts.find((m) => m.id === id) || get(id); Object.assign(A.works[1], { title: 'Middle', author: '', authorSort: '' }); redraw(); return [...document.querySelectorAll('.shelf [role=option]')].map((e) => e.id); });
    await p.waitForFunction(() => document.querySelectorAll('.shelf [role=option]').length === 5); const ids = await p.locator('.shelf [role=option]').evaluateAll((all) => all.sort((a, b) => a.getBoundingClientRect().left - b.getBoundingClientRect().left).map((e) => e.id));
    ok(ids.slice(-3).join() === 'book-w0,book-ms-a,book-ms-z', ids.join() + said); await p.close();
    const q = await open(3, [1280, 800]); await q.evaluate(async () => { ALEXANDRIA.works.forEach((w) => Object.assign(w, { annotationCount: 0, collections: [], status: '', lastOpened: null, progress: 0, timesRead: 0 })); (await import('./js/router.js')).redraw(); });
    ok(await q.getByRole('button', { name: /^Which books/ }).count() === 0 && /^All books/.test(await q.locator('.lib-lead h1').innerText()), 'a menu of one'); await q.close();
  });

  await runner.check('a long title and a long note stay inside the strip', async () => {
    const p = await open(10, [1280, 800]);
    await p.evaluate(() => { const w = ALEXANDRIA.get('w3'); w.title = 'The Personal History, Adventures, Experience and Observation of David Copperfield the Younger of Blunderstone Rookery'; w.note = 'A sentence about it. '.repeat(60); });
    await p.locator('#book-w3').click(); await p.waitForFunction(() => /Copperfield/.test(document.querySelector('.lib-title').textContent)); await waitForCondition(async () => !(await wrong(p)).length, 'something is cut').catch(async () => ok(false, (await wrong(p)).join('; '))); await p.close();
    const q = await open(200, [1280, 800]); await q.evaluate(() => { Object.assign(ALEXANDRIA.get('w3'), { title: 'The Personal History, Adventures, Experience and Observation of David Copperfield the Younger of Blunderstone Rookery', author: 'Dante Alighieri', translator: 'Henry Wadsworth Longfellow' }); }); await q.locator('#book-w3').click();
    await q.waitForFunction(() => /Copperfield/.test(document.querySelector('.lib-title').textContent)); ok(await q.locator('.lib-book').evaluate((e) => e.scrollWidth <= e.clientWidth && e.scrollHeight <= e.clientHeight + 1), 'the title is cut in the low strip'); ok(await q.locator('.lib-title').evaluate((e) => e.getBoundingClientRect().height <= document.querySelector('.lib-hand').clientHeight), 'the title is taller than the strip'); await q.close();
  });

  await runner.check('a title of three hundred letters, one word of it eighty, stays on its cover, and the strip has it whole', async () => {
    const long = 'The Collected Histories, Being a True and Faithful Account of Everything That Happened in the Northern Parishes Between the Great Frost and the Second Flood, With Notes, Tables, Maps, a Glossary and an Appendix on ' + 'pneumonoultramicroscopic'.repeat(4);
    for (const n of [3, 200]) for (const theme of ['mordant', n === 3 ? 'engine' : 'lucubration']) {
      const p = await open(n, n === 3 ? [1280, 800] : [1024, 720]); await p.evaluate(async ([long, theme]) => { const { redraw } = await import('./js/router.js'), { setTheme } = await import('./js/themes.js'); Object.assign(ALEXANDRIA.get('w1'), { title: long, short: '', author: 'Dante Alighieri', translator: 'Henry Wadsworth Longfellow' }); (await import('./js/store.js')).store.set('libSel', 'w1'); setTheme(theme); redraw(); }, [long, theme]);
      await p.waitForSelector('#book-w1:not(.face)'); // no cover holds that word whole, and it shows its spine
      await waitForCondition(async () => await p.locator('.lib-title').innerText() === long, 'the strip has another');
      const out = () => p.evaluate(() => { const strip = document.querySelector('.lib-hand').getBoundingClientRect(), book = document.querySelector('#book-w1'), b = book.getBoundingClientRect(), said = book.querySelector('.m-title, .st-title'), a = document.querySelector('.lib-book'), t = said && said.getBoundingClientRect(), s = document.querySelector('.lib-title').getBoundingClientRect();
        const spine = book.querySelector('.m-spine, .st-spine'), r = document.createRange(); if (spine) r.selectNodeContents(spine); const q = spine && r.getBoundingClientRect();
        return [spine && (q.left < b.left - 3 || q.right > b.right + 3 || b.width > 140) && 'it leaves its spine', said && (t.bottom > b.bottom - 30 || t.right > b.right + 1 || said.scrollWidth > said.clientWidth + 1) && 'it leaves its cover', (s.bottom > strip.bottom || a.scrollHeight > a.clientHeight + 1 || a.scrollWidth > a.clientWidth + 1) && 'the strip cuts it'].filter(Boolean).join('; '); });
      await waitForCondition(async () => !await out(), 'cut').catch(async () => ok(false, theme + ', ' + n + ': ' + await out())); await p.close();
    }
  });

  await runner.check('a book opens again where you left it', async () => {
    const p = await browser.newPage({ viewport: { width: 1280, height: 800 } });
    await authenticateContext(p.context(), srv);
    p.on('pageerror', (e) => pageErrors.push(e.message));
    await p.goto(`${srv.baseUrl}/ui/index.html?theme=mordant&nohint&fresh#library`); await p.waitForSelector('.lib-go .primary'); ok(await p.locator('.lib-go .primary').innerText() === 'Read', 'a new book says ' + await p.locator('.lib-go .primary').innerText());
    await p.locator('.lib-go .primary').click(); await p.waitForSelector('.page.reader .blk'); await p.waitForFunction(() => location.hash.startsWith('#reader/t-')); const first = await p.evaluate(() => location.hash); // the chapter, not the book
    await p.keyboard.press(']'); await p.waitForFunction((h) => location.hash !== h && document.querySelector('.page.reader .blk'), first); const second = await p.evaluate(() => location.hash);
    await p.click('#places a[href="#library"]'); await p.waitForSelector('.lib-go .primary'); ok(/^Continue/.test(await p.locator('.lib-go .primary').innerText()), await p.locator('.lib-go .primary').innerText());
    await p.keyboard.press('Enter'); await p.waitForFunction((h) => location.hash.split('?')[0] === h.split('?')[0], second); await p.close();
  });
  await runner.check('a book that faces you shows its picture', async () => {
    const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAIAAAADCAIAAAA2iEnWAAAAEUlEQVR4nGNo0jJo0jJgQKEAOCUFKfDJARcAAAAASUVORK5CYII=', 'base64'), headers = { ...srv.headers, 'Content-Type': 'image/png' };
    ok((await fetch(`${srv.baseUrl}/api/works/${soundings.id}/cover`, { method: 'PUT', headers, body: png })).ok, 'the cover was refused');
    const p = await browser.newPage({ viewport: { width: 1280, height: 800 } }); await authenticateContext(p.context(), srv); p.on('pageerror', (e) => pageErrors.push(e.message));
    await p.goto(`${srv.baseUrl}/ui/index.html?theme=mordant&nohint&fresh#library`); await p.waitForFunction(() => { const i = document.querySelector('.m-book.face img'); return i && i.naturalWidth === 2; }); await p.close();
  });
  await runner.check('zero uncaught page errors', () => ok(!pageErrors.length, pageErrors.join(' | ')));
} finally { await browser.close(); await srv.stop(); }
process.exit(runner.finish() ? 1 : 0);
