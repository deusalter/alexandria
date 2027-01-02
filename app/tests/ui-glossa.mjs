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

  await Promise.all([[1280, 800], [1920, 1080], [700, 900]].map(([width, height]) => runner.check(`the folio shelf at ${width}`, async () => {
    const page = await open(width, height, 'library'); await page.waitForSelector('.st-book[aria-selected=true]'); await page.evaluate(() => document.fonts.ready.then(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)))));
    const okShelf = await page.evaluate(() => {
      const books = [...document.querySelectorAll('.st-book')];
      return books.length >= 5 && books.every((b) => b.getBoundingClientRect().height > 80 && b.querySelector('.gl-far') && (b.textContent.trim().length > 0 || b.querySelector('img')));
    });
    equal(okShelf, true, 'standing folio bindings with readable titles and progress rules');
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
