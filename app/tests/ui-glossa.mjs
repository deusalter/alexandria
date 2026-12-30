#!/usr/bin/env node
// Glossa: its Library is a printed catalogue. In each row all titles stand on one line and all authors on another, whoever
// wrote them; a year is never broken, an author has one line, the accent of a capital keeps clear of the rule above. In
// the margin of a book what you asked is in your ink, not in the agent's. Moving in from Obsidian stands on the ruled sheet.
import { authenticateContext, createRunner, createSampleEpub, importEpubApi, launchBrowser, startRealServer } from './ui-harness.mjs';

const runner = createRunner(), errors = [], equal = (a, b, what) => { if (JSON.stringify(a) !== JSON.stringify(b)) throw new Error(`${what}: ${JSON.stringify(a)} instead of ${JSON.stringify(b)}`); };
const srv = await startRealServer(), browser = await launchBrowser();
const BOOKS = [['Phaedrus', 'Plato', 'c. 370 BC'], ['On the Origin of Species by Means of Natural Selection', 'Charles Darwin', '1859'], ['Ő', 'Žofie Příhodová-Šťastná and Jean-François Désiré de la Rochefoucauld-Liancourt', '1874'], ['Études', 'Mary Wollstonecraft Shelley', '1818'], ['Moby-Dick', 'Herman Melville', '1851']];

try {
  await importEpubApi(srv.baseUrl, createSampleEpub(), 'soundings.epub');
  const corpus = await (await fetch(`${srv.baseUrl}/api/corpus.js`, { headers: srv.headers })).text();
  const body = corpus + `;(() => { const A = ALEXANDRIA, one = A.works[0], get = A.get, more = ${JSON.stringify(BOOKS)}.map(([title, author, yearLabel], i) => ({ ...one, id: i ? 'w' + i : 'ms-w0', title, short: '', author, authorSort: author, yearLabel })); A.works.push(...more); A.get = (id) => more.find((w) => w.id === id) || get(id); })();`;
  const open = async (width, height, at) => {
    const page = await (await browser.newContext({ viewport: { width, height }, reducedMotion: 'reduce' })).newPage(); await authenticateContext(page.context(), srv); page.on('pageerror', (e) => errors.push(e.message));
    await page.route('**/api/corpus.js*', (r) => r.fulfill({ contentType: 'text/javascript; charset=utf-8', body }));
    await page.route('**/api/import/found*', (r) => r.fulfill({ json: { obsidian: [] } }));
    await page.goto(`${srv.baseUrl}/ui/index.html?fresh&theme=glossa&light=day&nohint#${at}`); return page;
  };

  await Promise.all([[1280, 800], [1920, 1080], [700, 900]].map(([width, height]) => runner.check(`the catalogue at ${width}`, async () => {
    const page = await open(width, height, 'library'); await page.waitForSelector('.st-book[aria-selected=true]'); await page.evaluate(() => document.fonts.ready.then(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)))));
    const [rows, broken, touching] = await page.evaluate(() => {
      const box = (el) => el.getBoundingClientRect(), rows = new Map(), broken = [], touching = [], pen = document.createElement('canvas').getContext('2d');
      const lines = (el) => { const r = document.createRange(); r.selectNodeContents(el); let n = 0, last = -99; for (const y of [...r.getClientRects()].map((q) => q.top).sort((a, b) => a - b)) { if (y > last + 5) n++; last = y; } return n; }; // two faces on one line begin a little apart
      for (const b of document.querySelectorAll('.st-book')) {
        const title = b.querySelector('.gl-ti'), name = title.firstElementChild || title, foot = document.createElement('i'); foot.style.cssText = 'display:inline-block;width:0;height:0'; name.append(foot); const base = box(foot).bottom; foot.remove();
        const css = getComputedStyle(name); pen.font = `${css.fontStyle} ${css.fontWeight} ${css.fontSize} ${css.fontFamily}`;
        if (lines(name) === 1 && base - pen.measureText(name.textContent).actualBoundingBoxAscent < box(b).top + 1) touching.push(name.textContent);
        for (const el of b.querySelectorAll('.gl-au, .gl-au > i')) if (lines(el) > 1 && el.textContent) broken.push(el.textContent);
        const at = Math.round(box(b).top), row = rows.get(at) || rows.set(at, { titles: new Set(), authors: new Set() }).get(at); row.titles.add(Math.round(base)); row.authors.add(Math.round(box(b.querySelector('.gl-au')).top));
      }
      return [[...rows.values()].map((r) => [Math.max(...r.titles) - Math.min(...r.titles) <= 1, Math.max(...r.authors) - Math.min(...r.authors) <= 1]), broken, touching];
    });
    equal(rows, rows.map(() => [true, true]), 'Titles and authors that share a line, row by row'); equal(broken, [], 'Authors and years in pieces'); equal(touching, [], 'Titles that touch the rule');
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

} finally { await browser.close(); await srv.stop?.(); }
if (errors.length) console.log('FAIL the page raised errors: ' + [...new Set(errors)].slice(0, 3).join(' | '));
process.exit(runner.finish() || errors.length ? 1 : 0);
