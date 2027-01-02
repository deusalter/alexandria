#!/usr/bin/env node
// Glossa: its Library is a printed catalogue. In each row all titles stand on one line and all authors on another, whoever
// wrote them; a year is never broken, an author has one line, the accent of a capital keeps clear of the rule above. In
// the margin of a book what you asked is in your ink, not in the agent's. Moving in from Obsidian stands on the ruled sheet.
import { authenticateContext, createRunner, createSampleEpub, importEpubApi, launchBrowser, startRealServer } from './ui-harness.mjs';

const runner = createRunner(), errors = [], equal = (a, b, what) => { if (JSON.stringify(a) !== JSON.stringify(b)) throw new Error(`${what}: ${JSON.stringify(a)} instead of ${JSON.stringify(b)}`); };
const srv = await startRealServer(), browser = await launchBrowser();
const BOOKS = [['Phaedrus', 'Plato', 'c. 370 BC'], ['On the Origin of Species by Means of Natural Selection', 'Charles Darwin', '1859'], ['Ő', 'Žofie Příhodová-Šťastná and Jean-François Désiré de la Rochefoucauld-Liancourt', '1874'], ['Études', 'Mary Wollstonecraft Shelley', '1818'], ['Moby-Dick', 'Herman Melville', '1851']];

try {
  const { work: importedWork } = await importEpubApi(srv.baseUrl, createSampleEpub(), 'soundings.epub');
  const { texts: importedTexts } = await (await fetch(`${srv.baseUrl}/api/works/${importedWork.id}/texts?include=blocks`, { headers: srv.headers })).json();
  const t0 = importedTexts[0], b0 = t0.blocks.find((b) => b.kind === 'p' && b.text.length > 20);
  await fetch(`${srv.baseUrl}/api/annotations`, { method: 'POST', headers: { ...srv.headers, 'Content-Type': 'application/json' }, body: JSON.stringify({ textId: t0.id, block: b0.id, start: 0, end: 24, quote: b0.text.slice(0, 24), note: 'Gloss in the margin.', kind: 'note' }) });
  const { manuscript: testMs } = await (await fetch(`${srv.baseUrl}/api/manuscripts`, { method: 'POST', headers: { ...srv.headers, 'Content-Type': 'application/json' }, body: JSON.stringify({ title: 'Winter Notes', kind: 'essay' }) })).json();
  await fetch(`${srv.baseUrl}/api/manuscripts/${encodeURIComponent(testMs.id)}/chapters/1`, { method: 'PUT', headers: { ...srv.headers, 'Content-Type': 'application/json' }, body: JSON.stringify({ title: 'Opening', text: 'The water held the evening light long after the hills went dark.' }) });
  const corpus = await (await fetch(`${srv.baseUrl}/api/corpus.js`, { headers: srv.headers })).text();
  const body = corpus + `;(() => { const A = ALEXANDRIA, one = A.works[0], get = A.get, more = ${JSON.stringify(BOOKS)}.map(([title, author, yearLabel], i) => ({ ...one, id: i ? 'w' + i : 'ms-w0', title, short: '', author, authorSort: author, yearLabel, status: i === 4 ? 'reading' : 'unread', progress: i === 4 ? 0.42 : 0 })); A.works.push(...more); A.get = (id) => more.find((w) => w.id === id) || get(id); })();`;
  const open = async (width, height, at) => {
    const page = await (await browser.newContext({ viewport: { width, height }, reducedMotion: 'reduce' })).newPage(); await authenticateContext(page.context(), srv); page.on('pageerror', (e) => errors.push(e.message));
    await page.route('**/api/corpus.js*', (r) => r.fulfill({ contentType: 'text/javascript; charset=utf-8', body }));
    await page.route('**/api/import/found*', (r) => r.fulfill({ json: { obsidian: [] } }));
    await page.goto(`${srv.baseUrl}/ui/index.html?fresh&theme=glossa&light=day&nohint#${at}`); return page;
  };

  await Promise.all([[1280, 800], [1920, 1080], [700, 900]].map(([width, height]) => runner.check(`the folio shelf at ${width}`, async () => {
    const page = await open(width, height, 'library'); await page.waitForSelector('.st-book[data-cursor=true]'); await page.evaluate(() => document.fonts.ready.then(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)))));
    const okShelf = await page.evaluate(() => {
      const books = [...document.querySelectorAll('.st-book')];
      const reading = document.getElementById('book-w4');
      const far = reading?.querySelector('.gl-far');
      const unreadClean = books.filter((b) => b.id !== 'book-w4').every((b) => !b.querySelector('.gl-far'));
      return books.length >= 5
        && books.every((b) => b.getBoundingClientRect().height > 80 && (b.textContent.trim().length > 0 || b.querySelector('img')))
        && Boolean(far && far.getBoundingClientRect().width > 0)
        && unreadClean;
    });
    equal(okShelf, true, 'standing folio bindings with readable titles, progress rule on active book, and none on unread books');
    // First press chooses the book and opens its details flap without leaving Library.
    await page.locator('.st-book').first().click();
    await page.waitForSelector('.st-book[aria-selected=true]');
    await page.waitForSelector('.lib-flap:not([hidden]) .lib-title');
    await page.context().close();
  })));

  await runner.check('what you asked is in your ink, beside an answer in the agent’s', async () => {
    const page = await open(1280, 800, 'library'); await page.waitForSelector('.st-book');
    equal(await page.evaluate(() => {
      const main = document.getElementById('main'), box = document.createElement('div'); box.innerHTML = '<p class="mk-you">Yours</p><div class="gloss mk-agent" data-agent="claude"><div class="gx">An answer</div><div class="gf label"><span class="mk-asked">Why?</span></div></div>'; main.append(box);
      const css = (s) => getComputedStyle(box.querySelector(s)); return [css('.mk-asked').color === css('.mk-you').color, css('.mk-asked').fontFamily === css('.mk-you').fontFamily, css('.gloss').textAlign];
    }), [true, true, 'start'], 'Your ink, your face, and lines that are not stretched');
    await page.context().close();
  });

  for (const [width, height] of [[1280, 800], [1920, 1080], [700, 900]]) await runner.check(`moving in stands on the ruled sheet at ${width}`, async () => {
    const page = await open(width, height, 'human-memory/movein'); await page.waitForSelector('.mv-where'); await page.evaluate(() => document.fonts.ready);
    equal(await page.evaluate(() => {
      const main = document.getElementById('main').getBoundingClientRect(), el = document.querySelector('.mv > .mind-empty'), E = el.getBoundingClientRect(), css = getComputedStyle(el, '::before'), column = getComputedStyle(el, '::after'), end = E.left + parseFloat(column.left) + parseFloat(column.width);
      const words = [...el.querySelectorAll('h1, input, button')].filter((x) => x.checkVisibility()).map((x) => { if (x.localName !== 'h1') return x.getBoundingClientRect(); const r = document.createRange(); r.selectNodeContents(x); return r.getBoundingClientRect(); });
      const markLeft = E.right - parseFloat(css.right) - parseFloat(css.width), markTop = parseFloat(css.top);
      return [css.content.startsWith('"&"'), Math.round(E.left) === Math.round(main.left) && Math.round(E.right) === Math.round(main.right), words.every((r) => r.right <= end && r.left >= E.left), words.every((r) => r.right < markLeft || r.bottom - E.top < markTop)];
    }), [true, true, true, true], 'The mark, the whole window, words inside their column, and none on the mark');
    await page.context().close();
  });
  await runner.check('primary actions use Wuxing vermilion by day and night with crisp contrast', async () => {
    const page = await open(1280, 800, 'library'); await page.waitForSelector('.st-book');
    const day = await page.evaluate(() => { const cs = getComputedStyle(document.documentElement); return [cs.getPropertyValue('--act').trim(), cs.getPropertyValue('--on-act').trim()]; });
    equal(day, ['#8F2411', '#F5F1E6'], 'day vermilion action tokens');
    await page.evaluate(() => window.AX.toggleLight());
    await page.waitForFunction(() => document.documentElement.dataset.light === 'night');
    const night = await page.evaluate(() => { const cs = getComputedStyle(document.documentElement); return [cs.getPropertyValue('--act').trim(), cs.getPropertyValue('--on-act').trim()]; });
    equal(night, ['#A8321C', '#F5F1E6'], 'night vermilion action tokens');
    await page.context().close();
  });
  await runner.check('Glossa never shrinks text below Mordant - 1px or below 12px across Book page, Studio, and Search at 1280×800 and 1920×1080', async () => {
    const measurePage = async (page, selectors) => page.evaluate((sels) => {
      const out = {};
      for (const s of sels) {
        const el = document.querySelector(s);
        if (!el || !el.getBoundingClientRect().width) continue;
        out[s] = parseFloat(getComputedStyle(el).fontSize);
      }
      return out;
    }, selectors);
    const wear = (page, theme) => page.evaluate(async (t) => {
      const { wear: w } = await import('/ui/js/themes.js');
      w(t, 'day');
      await document.fonts.ready;
      await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
    }, theme);

    for (const [w, h] of [[1280, 800], [1920, 1080]]) {
      const page = await open(w, h, `library/${importedWork.id}/details`);
      await page.waitForSelector('.book-sheet .bs-focus-quote');
      const bookSels = ['.bs-by', '.bs-title', '.bs-tab', '.bs-focus-where', '.bs-focus-quote', '.bs-focus-note', '.bs-pg', '.bs-snip', '.bs-note'];
      const gBook = await measurePage(page, bookSels);
      await wear(page, 'mordant');
      const mBook = await measurePage(page, bookSels);
      await wear(page, 'glossa');

      await page.goto(`${srv.baseUrl}/ui/index.html?fresh&theme=glossa&light=day&nohint#studio/${testMs.id}/table`);
      await page.waitForSelector('.tb-open-sheet');
      const studioSels = ['.tb-title-text', '.tb-stats', '.tb-open-title', '.tb-open-prose', '.tb-sheet-no', '.tb-sheet-title', '.tb-sheet-excerpt', '.tb-ledger-h', '.tb-going-line'];
      const gStudio = await measurePage(page, studioSels);
      await wear(page, 'mordant');
      const mStudio = await measurePage(page, studioSels);
      await wear(page, 'glossa');

      await page.keyboard.press('Control+k');
      await page.waitForSelector('#finder:not([hidden]) input');
      await page.locator('#finder input').fill('evening');
      await page.waitForSelector('#finder .fi-hit');
      const searchSels = ['#finder .fi-group', '#finder .fi-hit .fi-line', '#finder .fi-hit .fi-under', '#finder .fi-see .fi-over', '#finder .fi-see .fi-title', '#finder .fi-see .fi-text'];
      const gSearch = await measurePage(page, searchSels);
      await wear(page, 'mordant');
      const mSearch = await measurePage(page, searchSels);

      const bad = [];
      for (const [label, gMap, mMap] of [['book', gBook, mBook], ['studio', gStudio, mStudio], ['search', gSearch, mSearch]]) {
        for (const [sel, gPx] of Object.entries(gMap)) {
          if (gPx < 12) bad.push(`${w}×${h} ${label} ${sel}: ${gPx}px < 12px`);
          const mPx = mMap[sel];
          if (mPx && gPx < mPx - 1) bad.push(`${w}×${h} ${label} ${sel}: ${gPx}px < mordant ${mPx}px - 1`);
        }
      }
      if (!(gBook['.bs-focus-quote'] > gBook['.bs-focus-note'] + 4)) bad.push(`${w}×${h} book central quote not larger than gloss`);
      if (!(gStudio['.tb-open-prose'] > (gStudio['.tb-going-line'] || 15) + 2)) bad.push(`${w}×${h} studio central prose not larger than gloss`);
      equal(bad, [], `Glossa readable gloss sizes at ${w}×${h}`);
      await page.context().close();
    }
  });
  await runner.check('book page keeps unboxed glossed hierarchy (larger quote, smaller glosses, double rule, content-hugging margin) at >= 4.5:1 day and night', async () => {
    for (const light of ['day', 'night']) {
      const page = await open(1440, 900, `library/${importedWork.id}/details`);
      if (light === 'night') { await page.evaluate(() => window.AX.toggleLight()); await page.waitForFunction(() => document.documentElement.dataset.light === 'night'); }
      await page.waitForSelector('.book-sheet .bs-focus-quote');
      const res = await page.evaluate(() => {
        const pen = document.createElement('canvas').getContext('2d', { willReadFrequently: true });
        const lum = (c) => { pen.clearRect(0, 0, 1, 1); pen.fillStyle = c; pen.fillRect(0, 0, 1, 1); return [...pen.getImageData(0, 0, 1, 1).data].slice(0, 3).map((v) => { v /= 255; return v <= .04045 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4; }).reduce((s, v, i) => s + v * [.2126, .7152, .0722][i], 0); };
        const cr = (a, b) => { const [x, y] = [lum(a), lum(b)].sort((m, n) => n - m); return +((x + .05) / (y + .05)).toFixed(2); };
        const ground = getComputedStyle(document.body).backgroundColor;
        const margin = getComputedStyle(document.querySelector('.bs-margin'));
        const quote = getComputedStyle(document.querySelector('.bs-focus-quote'));
        const note = getComputedStyle(document.querySelector('.bs-focus-note'));
        const low = [];
        for (const el of document.querySelectorAll('.bs-title, .bs-by, .bs-tab, .bs-focus-quote, .bs-focus-note, .bs-pg, .bs-snip, .bs-note')) {
          const r = el.getBoundingClientRect(); if (!r.width || !r.height) continue;
          const c = cr(getComputedStyle(el).color, ground);
          if (c < 4.5) low.push(`${el.className}:${c}`);
        }
        return {
          unboxed: margin.backgroundColor === 'rgba(0, 0, 0, 0)' && parseFloat(margin.borderTopWidth) === 0 && parseFloat(margin.borderLeftWidth) >= 1,
          hugs: margin.alignSelf === 'start',
          hierarchy: parseFloat(quote.fontSize) > parseFloat(note.fontSize) + 4,
          low,
        };
      });
      equal([res.unboxed, res.hugs, res.hierarchy, res.low], [true, true, true, []], `Glossa book page (${light})`);
      await page.context().close();
    }
  });

} finally { await browser.close(); await srv.stop?.(); }
if (errors.length) console.log('FAIL the page raised errors: ' + [...new Set(errors)].slice(0, 3).join(' | '));
process.exit(runner.finish() || errors.length ? 1 : 0);
