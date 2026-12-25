#!/usr/bin/env node
// Every theme's Library at 3, 10, 80 and 500 books and two sizes of window (docs/design/frame.md): its own drawing, and
// in all of them no two books overlap, no title is cut or runs into another, and the chosen book is in sight.
import { authenticateContext, startRealServer, launchBrowser, createRunner, createSampleEpub, importEpubApi, waitForCondition } from './ui-harness.mjs';

const runner = createRunner(), ok = (cond, msg) => { if (!cond) throw new Error(msg); };
const srv = await startRealServer(), browser = await launchBrowser(), pageErrors = [];
await importEpubApi(srv.baseUrl, createSampleEpub(), 'soundings.epub');
const corpus = await (await fetch(`${srv.baseUrl}/api/corpus.js`, { headers: srv.headers })).text();
const NAMES = ['The Tides', 'A Short History of Fog and Other Weather', 'Soundings', 'The Divine Comedy', 'Kelp', 'Bilderatlas Mnemosyne', 'The Marriage of Heaven and Hell', 'On the Origin of Species', 'Athanasius Kircher’s Theatre of the World', 'Donaudampfschifffahrtsgesellschaft',
  'On the Origin of Species by Means of Natural Selection, or the Preservation of Favoured Races', 'An Account of the Voyages Undertaken by the Order of His Present Majesty for Making Discoveries in the Southern Hemisphere'];
const shelve = (n) => corpus + `;(() => { const A = ALEXANDRIA, one = A.works[0], get = A.get, names = ${JSON.stringify(NAMES)};
  const authors = 'Austen Borges Carson Dante Eliot Freud Goethe Homer Ibsen Joyce Kafka Lucretius Melville Nabokov Ovid Plato Quincey Rilke Sebald Tolstoy Undset Virgil Woolf Xenophon Yourcenar Zola'.split(' ');
  const more = Array.from({ length: ${n} - 1 }, (_, i) => ({ ...one, id: 'w' + i, title: names[i % 12] + (i > 11 ? ' ' + i : ''), short: '', author: 'Abraham ' + authors[i % 26], authorSort: authors[i % 26],
    year: 1500 + i, spineMm: 10 + i % 40, heightMm: 170 + i % 90, annotationCount: i * 7 % 60, timesRead: i % 4 }));
  A.works.push(...more); A.get = (id) => more.find((w) => w.id === id) || get(id); })();`;

/** What is wrong with the shelf as it stands, in words. */
const wrong = (page) => page.evaluate(() => {
  const out = [], box = (el) => el.getBoundingClientRect(), shelf = document.querySelector('.shelf'), S = box(shelf), hand = box(document.querySelector('.lib-hand')), books = [...shelf.querySelectorAll('.st-book')];
  if (!books.length) return ['no books'];
  if (S.bottom > hand.top + 1 || hand.bottom > innerHeight + 1) out.push('the shelf runs into the book in hand');
  if (document.documentElement.scrollWidth > innerWidth || shelf.scrollWidth > shelf.clientWidth + 1) out.push('wider than the window');
  const it = shelf.querySelector('[aria-selected=true]'), chosen = it && box(it); if (!it || chosen.top < S.top - 2 || chosen.bottom > S.bottom + 2) out.push('the chosen book is out of sight' + (it ? '' : ', and not drawn'));
  // A shelf that scrolls stands on whole rows: no book is cut by the edge of the window. What a bent window hides is not hit; the frame of the keyboard lies over the first pixels.
  for (const b of shelf.querySelectorAll('[role=option]')) { const B = box(b); for (const [cut, y] of [[B.top < S.top - 3 && B.bottom > S.top + 5, S.top + 5], [B.bottom > S.bottom + 3 && B.top < S.bottom - 5, S.bottom - 5]]) if (cut && document.elementFromPoint((B.left + B.right) / 2, y)?.closest('[role=option]') === b) out.push('a book is cut by the edge of the shelf: ' + b.getAttribute('aria-label')); }
  const words = (el) => { const r = document.createRange(); r.selectNodeContents(el); return box(r); }, places = [];
  for (const b of books) {
    const said = [...b.querySelectorAll('span')].filter((s) => s.textContent.trim() && !s.querySelector('span') && s.offsetHeight), name = b.getAttribute('aria-label');
    if (!said.length && !b.querySelector('img')) out.push('no title: ' + name);
    const turned = b.style.transform; if (/rotate/.test(turned)) b.style.transform = 'none'; else places.push(box(b)); // a bent shelf turns its books: look at the words along the book
    const B = box(b), at = said.map(words);
    at.forEach((r, i) => {
      const near = 2 + parseFloat(getComputedStyle(said[i]).fontSize) * .2; // letters are given more room than their line
      if (r.left < B.left - near || r.right > B.right + near || r.top < B.top - near || r.bottom > B.bottom + near) out.push(`runs out of its place: ${name} (${said[i].className}) ${[r.left - B.left, B.right - r.right, r.top - B.top, B.bottom - r.bottom].map(Math.round)}`);
      at.slice(i + 1).forEach((q) => { if (Math.min(r.right, q.right) - Math.max(r.left, q.left) > 2 && Math.min(r.bottom, q.bottom) - Math.max(r.top, q.top) > r.height * .25) out.push('two lines of words overlap: ' + name); });
    });
    b.style.transform = turned;
  }
  places.forEach((r, i) => { const q = places[i + 1]; if (q && Math.min(r.right, q.right) - Math.max(r.left, q.left) > 2 && Math.min(r.bottom, q.bottom) - Math.max(r.top, q.top) > 2) out.push('two books overlap'); });
  return [...new Set(out)];
});

/** Groups as an agent may name them: long, without a space, with slashes. A name stands just above its own books, runs into nothing, and has three lines at most. */
const PLATES = ['proof', 'habitus', 'glossa', 'fairsheet', 'selvedge', 'tacet'];
const names = (page) => page.evaluate(async () => {
  const { A } = await import('/ui/js/archive.js'), ids = A.works.map((w) => w.id), said = ['Voyages', '天体観測と海と山と川の本をあつめた棚のなかの本', 'Pre-1900/Post-1900/Undated/Unknown', 'Natural things and weather', 'A name that goes on for four lines or more, though it stands over a single book and no other', 'Weather الطقس والبحر والجبال والأنهار والمدن القديمة كلها في كتاب واحد', 'Natur\u00adwissen\u00adschaft\u00adliche Be\u00adob\u00adach\u00adtungen', 'Everything that is left'];
  let at = 0; const groups = [1, 1, 1, 2, 1, 1, 1, 99].map((n, i) => ({ name: said[i], ids: ids.slice(at, at += n) })).filter((g) => g.ids.length);
  await window.alexandria.direct([{ agent: 'claude', verb: 'library.group', target: { surface: 'library' }, params: { title: 'By what they look at', groups }, reason: 'Because.' }]);
  for (const end = Date.now() + 8000; !document.querySelector('.st-group') && Date.now() < end;) await new Promise((r) => setTimeout(r, 50));
  await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
  const out = [], box = (el) => el.getBoundingClientRect(), all = [...document.querySelectorAll('.st-group')].map((el) => { const r = document.createRange(); r.selectNodeContents(el); const [T, E] = [box(r), box(el)]; return { name: el.textContent.slice(0, 24), left: T.left, right: Math.min(T.right, E.right + 2), top: E.top, bottom: E.bottom, lines: Math.round(E.height / parseFloat(getComputedStyle(el).lineHeight)) }; });
  if (all.length < 3) out.push('only ' + all.length + ' names'); const books = [...document.querySelectorAll('.st-book')].map(box), over = (a, b) => a.left < b.right - 1 && b.left < a.right - 1 && a.top < b.bottom - 1 && b.top < a.bottom - 1;
  for (const a of all) {
    if (a.lines > 3) out.push(`${a.name}: ${a.lines} lines`); if (a.right > innerWidth) out.push(a.name + ' passes the edge of the window'); if (books.some((b) => over(a, b))) out.push(a.name + ' runs into a book');
    for (const b of all) { if (a === b) continue; if (over(a, b)) out.push(`${a.name} runs into ${b.name}`); if (Math.abs(a.bottom - b.bottom) > 2 && Math.abs(a.bottom - b.bottom) < 30) out.push(`${a.name} does not stand on the line of ${b.name}`); }
  }
  return out;
});

// On a busy machine the browser that is steered loses a turn of the wheel now and then, before the page hears of it: it is turned again.
const turn = async (page, by) => {
  const heard = () => page.evaluate(() => { if (window.turns === undefined) { window.turns = 0; addEventListener('wheel', () => { window.turns++; }, { capture: true, passive: true }); } return window.turns; });
  for (let i = 0, was = await heard(); i < 5; i++) { await page.mouse.wheel(0, by); try { await waitForCondition(async () => await heard() > was, '', 2000); return; } catch { /* once more */ } }
  throw new Error('the browser never passed the wheel on');
};

try {
  const themes = process.argv[2] ? process.argv.slice(2) : ['zwischenraum', 'proof', 'habitus', 'engine', 'legenda']; // the other five are in ui-shelves-b.mjs, and Mordant's has a test of its own
  for (const n of [3, 10, 80, 500]) {
    const pages = await Promise.all([[1280, 800], [1920, 1080]].map(async ([width, height]) => {
      const page = await browser.newPage({ viewport: { width, height }, reducedMotion: 'reduce' }); await authenticateContext(page.context(), srv);
      page.on('pageerror', (e) => pageErrors.push(`${n}: ${e.message}`));
      await page.route('**/api/corpus.js*', (r) => r.fulfill({ contentType: 'text/javascript; charset=utf-8', body: shelve(n) }));
      await page.route('**/api/state', (r) => r.fulfill({ json: { state: {} } }));
      return { page, width };
    }));
    for (const theme of themes) await Promise.all(pages.map(({ page, width }) => runner.check(`${theme}: ${n} books at ${width}`, async () => {
      await page.goto(`${srv.baseUrl}/ui/index.html?theme=${theme}&light=day&nohint#library`, { waitUntil: 'load' }); await page.waitForSelector('.st-book[aria-selected=true]');
      await page.evaluate(() => document.fonts.ready); const first = await wrong(page); ok(!first.length, first.slice(0, 5).join('; '));
      const id = () => page.locator('.shelf [aria-selected=true]').getAttribute('id');
      await page.locator('.shelf').focus(); await page.keyboard.press('Home'); const start = await id(); await page.keyboard.press('End'); ok(await id() !== start, 'End did nothing');
      let left = []; await waitForCondition(async () => !(left = await wrong(page)).length, 'after End', 3000).catch(() => { throw new Error('after End: ' + left.slice(0, 5).join('; ')); });
      if (n > 10) { const end = await id(); await page.keyboard.press('ArrowUp'); ok(await id() !== end, 'up did nothing'); await page.keyboard.press('ArrowDown'); await waitForCondition(async () => !(await wrong(page)).length, 'after up and down'); }
      if (n > 80) {
        // One notch of the wheel goes on by a whole row, and one back returns.
        const top = () => page.locator('.shelf').evaluate((e) => e.scrollTop); let bad = [], was = 0;
        await page.keyboard.press('Home'); await waitForCondition(async () => await top() < 1, 'Home is not the top'); await page.mouse.move(200, 420);
        for (const by of [100, 100, -100]) {
          let now = was, still = 0; await turn(page, by);
          await waitForCondition(async () => { const s = await top(); still = s === now ? still + 1 : 0; now = s; bad = (await wrong(page)).filter((x) => !/out of sight/.test(x)); return Math.sign(s - was) === Math.sign(by) && Math.abs(s - was) > 60 && still > 3 && !bad.length; }, '').catch(() => { throw new Error(`the wheel by ${by}, from ${was} to ${now}: ${bad.slice(0, 3).join('; ')}`); });
          was = now;
        }
        // A window of another size, after you have scrolled and chosen a book there: whole rows again, and the book you chose.
        await turn(page, 300); await waitForCondition(async () => await top() > was + 200 && !(await wrong(page)).filter((x) => !/out of sight/.test(x)).length, 'scrolled further');
        const full = page.viewportSize(), chosen = await page.evaluate(() => { const shelf = document.querySelector('.shelf'), S = shelf.getBoundingClientRect(), mid = [...shelf.querySelectorAll('[role=option]')].map((b) => [b, Math.abs((b.getBoundingClientRect().top + b.getBoundingClientRect().bottom - S.top - S.bottom) / 2)]).sort((a, b) => a[1] - b[1])[0][0]; mid.click(); return mid.id; });
        const windowAt = async (size) => { await page.evaluate(() => { window.before = document.querySelector('.shelf')._rows().p; }); await page.setViewportSize(size); await page.waitForFunction(() => { const r = document.querySelector('.shelf')._rows(); return r && r.p !== window.before; }, null, { timeout: 5000 }); };
        for (const size of [{ ...full, height: full.height - 80 }, { width: full.width - 140, height: full.height - 30 }, full]) {
          await windowAt(size); bad = await wrong(page); ok(!bad.length, `the window at ${size.width}×${size.height}: ${bad.slice(0, 3).join('; ')}`); ok(await id() === chosen, 'another book is chosen');
        }
        // From the end of the shelf too, where a larger window has no room below for where it stood.
        for (const by of [100, 280]) {
          await windowAt({ ...full, height: full.height - by }); await page.locator('.shelf').focus(); await page.keyboard.press('Home'); await page.keyboard.press('End');
          await waitForCondition(async () => !(bad = await wrong(page)).length, '', 5000).catch(() => { throw new Error(`the end, ${by} lower: ${bad.slice(0, 3).join('; ')}`); });
          const last = await id(); await windowAt(full); bad = await wrong(page); ok(!bad.length, `from the end, ${by} higher: ${bad.slice(0, 3).join('; ')}`); ok(await id() === last, 'another book is chosen at the end');
        }
      }
      if ((n === 10 || n === 80) && PLATES.includes(theme)) { const said = await names(page); ok(!said.length, 'names of groups: ' + said.slice(0, 5).join('; ')); }
      if (n === 80 && width === 1280) { // the list of names beside a shelf that scrolls leaves the shelf its room, in the smallest window too
        await names(page); await page.setViewportSize({ width: 600, height: 480 }); await page.waitForSelector('.lib-index:not([hidden]) button');
        let list; await waitForCondition(async () => { list = await page.evaluate(() => { const i = document.querySelector('.lib-index').getBoundingClientRect(), s = document.querySelector('.shelf').getBoundingClientRect(); return [i.left, i.width, innerWidth, s.width].map(Math.round); }); return list[2] === 600 && list[1] < 190 && list[0] > 360; }, '').catch(() => { throw new Error('the list of names takes ' + list); });
        await page.setViewportSize({ width: 1280, height: 800 });
      }
    })));
    await Promise.all(pages.map(({ page }) => page.close()));
  }
  if (themes.includes('habitus')) await runner.check('habitus: twelve novels of one age and one length are twelve creatures, read or not, and so is every other book; tomorrow they are the same', async () => {
    const page = await browser.newPage({ viewport: { width: 1280, height: 800 }, reducedMotion: 'reduce' }); await authenticateContext(page.context(), srv); let progress = 0;
    await page.route('**/api/corpus.js*', (r) => r.fulfill({ contentType: 'text/javascript; charset=utf-8', body: shelve(18) + `;ALEXANDRIA.works.forEach((w, i) => Object.assign(w, { kind: i < 12 ? 'novel' : ['essays', 'poetry', 'reference'][i % 3], year: 1850, pages: 200, progress: ${progress}, annotationCount: 0, timesRead: 0 }));` }));
    await page.route('**/api/state', (r) => r.fulfill({ json: { state: {} } }));
    const drawn = async () => { await page.goto(`${srv.baseUrl}/ui/index.html?theme=habitus&light=day&nohint#library`, { waitUntil: 'load' }); await page.waitForSelector('.st-book[aria-selected=true] .hb-morph'); return page.locator('.shelf .hb-morph').evaluateAll((all) => all.map((x) => x.innerHTML)); };
    // How far from its middle the body and the dotted or the inked lines of a creature reach: the same however it is turned.
    const reach = (svg, cls) => [...svg.matchAll(/<path class="(\w+)" d="([^"]+)"/g)].filter((m) => cls.includes(m[1])).flatMap(([, , d]) => [...d.matchAll(/[ML](-?[\d.]+) (-?[\d.]+)(?:a([\d.]+))?|C(?:-?[\d.]+ ){4}(-?[\d.]+) (-?[\d.]+)/g)].map((m) => m[4] ? Math.hypot(m[4], m[5]) : Math.hypot(Number(m[1]) + Number(m[3] || 0), m[2])));
    const same = (x, y) => [[x, y], [y, x]].every(([p, q]) => p.every((r) => q.some((o) => Math.abs(o - r) < .3))), kinds = (list, cls) => { const met = []; for (const x of list) { const r = reach(x, cls); if (!met.some((m) => same(m, r))) met.push(r); } return met.length; };
    for (const [now, name, cls] of [[0, 'unread', ['mg', 'md']], [1, 'read', ['mg', 'mk', 'mgk', 'mh']]]) { progress = now; const first = await drawn(), again = await drawn(); ok(first.length === 18, first.length + ' books are drawn'); const n = kinds(first, cls); ok(n === 18, `${name}: 18 books, and ${n} creatures`); ok(first.join() === again.join(), 'another one on another day'); }
    await page.close();
  });
  await runner.check('no page threw an error', async () => ok(!pageErrors.length, [...new Set(pageErrors)].slice(0, 5).join('; ')));
} finally { await browser.close(); await srv.stop(); }
process.exit(runner.finish() ? 1 : 0);
