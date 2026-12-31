// What the suites of ui-library share: a shelf with any number of books, copies of one, and what can be wrong with it.
import { authenticateContext, startRealServer, launchBrowser, createRunner, createSampleEpub, importEpubApi } from '../ui-harness.mjs';

export const runner = createRunner(), ok = (cond, msg) => { if (!cond) throw new Error(msg); };
export const srv = await startRealServer(), browser = await launchBrowser(), pageErrors = [];
export const { work: soundings } = await importEpubApi(srv.baseUrl, createSampleEpub(), 'soundings.epub');
const corpus = await (await fetch(`${srv.baseUrl}/api/corpus.js`, { headers: srv.headers })).text();
/** The real archive in memory, with copies of its one book under other names. */
const shelve = (n) => corpus + `;(() => { const A = ALEXANDRIA, one = A.works[0], get = A.get;
  const authors = 'Austen Borges Carson Dante Eliot Freud Goethe Homer Ibsen Joyce Kafka Lucretius Melville Nabokov Ovid Plato Quincey Rilke Sebald Tolstoy Undset Virgil Woolf Xenophon Yourcenar Zola'.split(' ');
  const more = Array.from({ length: ${n} - 1 }, (_, i) => ({ ...one, id: 'w' + i, title: ['The Tides', 'A Short History of Fog and Other Weather', 'Soundings', 'On Lighthouses', 'Kelp'][i % 5] + ' ' + i, short: '', author: authors[i % 26], authorSort: authors[i % 26],
    year: 1500 + i, spineMm: 10 + i % 40, heightMm: 170 + i % 90, annotationCount: i * 7 % 60, timesRead: i % 4, collections: i % 3 ? [] : ['Sea'] }));
  A.works.push(...more); A.get = (id) => more.find((w) => w.id === id) || get(id); })();`;
let openId = 0;
export const open = async (n, size, state = {}, query = '', keys = {}, theme = 'mordant') => {
  const page = await browser.newPage({ viewport: { width: size[0], height: size[1] }, reducedMotion: 'reduce' });
  await authenticateContext(page.context(), srv);
  page.on('pageerror', (e) => pageErrors.push(`${n}: ${e.message}`));
  const archive = 'shelf-' + ++openId, live = { ...state }, liveKeys = { ...keys };
  await page.route('**/api/corpus.js*', (r) => r.fulfill({ contentType: 'text/javascript; charset=utf-8', body: shelve(n) }));
  await page.route('**/api/state*', (r) => {
    if (r.request().method() === 'PUT') {
      try {
        const body = r.request().postDataJSON();
        const items = Array.isArray(body?.entries) ? body.entries : (body && typeof body.key === 'string' ? [body] : []);
        for (const item of items) {
          if (!item || typeof item.key !== 'string') continue;
          const prevSeq = typeof liveKeys[item.key] === 'number' ? liveKeys[item.key] : 0;
          if (typeof item.seq === 'number' && item.seq < prevSeq) continue;
          if (item.value === undefined) delete live[item.key];
          else live[item.key] = item.value;
          if (typeof item.seq === 'number') liveKeys[item.key] = item.seq;
        }
      } catch {}
    }
    return r.fulfill({ json: { state: live, meta: { archive, keys: liveKeys } } });
  });
  await page.route('**/api/start.js*', (r) => r.fulfill({ contentType: 'text/javascript; charset=utf-8', body: `window.ALEXANDRIA_STATE = ${JSON.stringify(live)}; window.ALEXANDRIA_STATE_META = ${JSON.stringify({ archive, keys: liveKeys })}` }));
  await page.goto(`${srv.baseUrl}/ui/index.html?theme=${theme}&light=day&nohint${query}#library`, { waitUntil: 'load' });
  await page.waitForSelector('.shelf [role=option]');
  return page;
};
/** What is wrong with the shelf as it stands, in words. */
export const wrong = (page) => page.evaluate(() => {
  const out = [], box = (el) => el.getBoundingClientRect(), shelf = document.querySelector('.shelf'), S = box(shelf);
  const flap = document.querySelector('.lib-flap:not([hidden])');
  if (flap) {
    const F = box(flap);
    if (F.right > innerWidth + 1 || F.bottom > innerHeight + 1) out.push('the book flap is out of sight');
    if (S.right > F.left + 2 && S.bottom > F.top + 2) out.push('the shelf runs into the book flap');
    if (flap.scrollWidth > flap.clientWidth + 2) out.push('the book flap overflows horizontally');
  }
  if (document.documentElement.scrollWidth > innerWidth || shelf.scrollWidth > shelf.clientWidth + 1) out.push('wider than the window ' + [document.documentElement.scrollWidth, shelf.scrollWidth, shelf.clientWidth] + ': ' + [...document.querySelectorAll('.library *')].filter(el => box(el).right > innerWidth + 1).map(el => el.className).slice(0, 5));
  for (const el of document.querySelectorAll('.lib-lead button')) { const r = box(el); if (r.bottom > innerHeight || r.top < 0) out.push('cut off: ' + el.textContent.slice(0, 40)); }
  const active = shelf.querySelector('[aria-selected=true]') || shelf.querySelector('[data-cursor=true]');
  if (active) { const chosen = box(active); if (chosen.top < S.top - 1 || chosen.bottom > S.bottom + 1) out.push('the chosen book is out of sight'); }
  const rows = new Map(); for (const b of shelf.querySelectorAll('[role=option]')) { const r = box(b), k = Math.round(r.bottom / 12); if (!rows.has(k)) rows.set(k, []); rows.get(k).push(r); }
  for (const r of rows.values()) { r.sort((a, b) => a.left - b.left); r.forEach((x, i) => { if (i && x.left < r[i - 1].right - 1) out.push('two books overlap'); }); }
  // A shelf that scrolls stands on whole rows: no book is cut by the edge of the window. What a bent window hides is not hit.
  for (const b of shelf.querySelectorAll('[role=option]')) { const B = box(b); for (const [cut, y] of [[B.top < S.top - 3 && B.bottom > S.top + 3, S.top + 3], [B.bottom > S.bottom + 3 && B.top < S.bottom - 3, S.bottom - 3]]) if (cut && document.elementFromPoint((B.left + B.right) / 2, y)?.closest('[role=option]') === b) out.push('a book is cut by the edge of the shelf: ' + b.getAttribute('aria-label')); }
  for (const t of shelf.querySelectorAll('.m-spine')) if (t.scrollWidth > t.clientWidth + 2 || t.scrollHeight > t.clientHeight + 2) out.push('a title is cut: ' + t.textContent);
  for (const t of shelf.querySelectorAll('.m-title')) if (box(t).bottom > box(t.nextSibling).top + 1 || t.scrollWidth > t.clientWidth + 2) out.push('a title runs into the author: ' + t.textContent);
  return out;
});
export const title = (page) => page.locator('.lib-title').innerText();
export const onShelf = (page) => page.locator('.shelf [role=option]').evaluateAll((all) => all.sort((a, b) => a.getBoundingClientRect().left - b.getBoundingClientRect().left).map((b) => b.id.replace('book-', '')).join(' '));

/** The checks of one suite, and then that nothing failed on a page. */
export async function onTheShelf(checks) {
  try {
    await checks();
    await runner.check('zero uncaught page errors', () => ok(!pageErrors.length, pageErrors.join(' | ')));
  } finally { await browser.close(); await srv.stop(); }
  process.exit(runner.finish() ? 1 : 0);
}
