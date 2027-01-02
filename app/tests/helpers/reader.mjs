// A small archive with one or two real books from the seed, and the Reader open in it.
import { AsyncLocalStorage } from 'node:async_hooks';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { authenticateContext, startRealServer, launchBrowser, createRunner, patient } from '../ui-harness.mjs';
export { equal, ok } from './bare.mjs';

const SEED = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', 'dev-archive', 'books');

// Each check closes the copies of the app it opened: kept until the end of the suite they take gigabytes.
const own = new AsyncLocalStorage();
function makeRunner() {
  const runner = createRunner();
  return { ...runner, check: (name, fn) => runner.check(name, async () => { const mine = []; try { await own.run(mine, fn); } finally { await Promise.allSettled(mine.map((c) => c.close())); } }) };
}

// In the page itself: what it sends as it closes goes past the routes of a whole browser.
export const keepsNothing = () => { const real = window.fetch; window.fetch = (u, o) => String(u?.url ?? u).includes('/api/state') && (o?.method ?? u?.method) === 'PUT' ? Promise.resolve(Response.json({ ok: true })) : real.call(window, u, o); };

/** Ensures a Reader page is in Pages (turned) or Scroll mode without toggling off what is already set. */
export async function ensurePages(p, want = true, { spread = false } = {}) {
  const cur = await p.evaluate(() => Boolean(document.querySelector('.book.turned')));
  if (cur !== want) {
    if (await p.evaluate(() => document.body.classList.contains('book-away'))) {
      await p.keyboard.press('Escape');
      await p.waitForFunction(() => !document.body.classList.contains('book-away')).catch(() => {});
    }
    await p.click('.read-foot button:text-is("Pages")');
  }
  await p.waitForSelector(want ? (spread ? '.book.turned.spread' : '.book.turned') : '.book.scrolled');
}

// `beside` is another of these whose browser and count of failures are shared; only the first is finished.
export async function openReader(books = ['w-moby-dick'], beside = null) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'alex-reader-'));
  for (const b of books) fs.cpSync(path.join(SEED, b), path.join(dir, 'books', b), { recursive: true });
  let [srv, browser] = await Promise.all([
    startRealServer({ archiveDir: dir, keepArchive: true }),
    beside?.browser ? Promise.resolve(beside.browser) : launchBrowser(),
  ]);
  const runner = beside?.runner || makeRunner(), errors = beside?.errors || [], also = []; beside?.also.push({ stop: () => srv.stop(false), dir });
  let aside = false;   // pages open side by side: what one saves (its place, its type) would move the others, so nothing of it is kept
  const t = {
    dir, browser, runner, errors, also, get base() { return srv.baseUrl; },
    async page(hash, { w = 1280, h = 800, query = '', reduced = true, ready = '.book .blk', init = null, scroll = false, asNew = false } = {}) {
      const c = await browser.newContext({ timezoneId: t.timezoneId, viewport: { width: w, height: h }, reducedMotion: reduced ? 'reduce' : 'no-preference', permissions: ['clipboard-read', 'clipboard-write'] });
      own.getStore()?.push(c); if (init) await c.addInitScript(init); await authenticateContext(c, srv, { asNew }); if (aside) await c.addInitScript(keepsNothing); const p = await c.newPage(); p.setDefaultTimeout(patient(15000)); p.on('pageerror', (e) => errors.push(e.message));
      if (scroll) {
        await p.route('**/api/start.js*', async (route) => {
          const res = await route.fetch({ headers: { ...route.request().headers(), ...srv.headers } });
          const body = (await res.text()) + '\nwindow.ALEXANDRIA_STATE.type = { ...(window.ALEXANDRIA_STATE.type || {}), turned: false };\n';
          const headers = { ...res.headers() };
          delete headers['content-length'];
          await route.fulfill({ status: res.status(), headers, body });
        });
      }
      await p.goto(`${srv.baseUrl}/ui/index.html${query}${hash}`, { timeout: 30000 }); await p.waitForSelector(ready); await p.evaluate(() => document.fonts.ready.then(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)))));
      return p;
    },
    // Several checks at once, but only a few copies of the app open at a time.
    async together(checks, most = 4) { const left = checks.slice(); aside = true; try { await Promise.all(Array.from({ length: most }, async () => { while (left.length) await left.shift()(); })); } finally { aside = false; } for (const c of browser.contexts()) await c.close(); },
    async restart(options) { srv = await srv.restart(options); },
    async finish() { if (errors.length) { console.log('FAIL the page raised errors: ' + [...new Set(errors)].slice(0, 3).join(' | ')); } await browser.close(); for (const x of [{ stop: () => srv.stop(false), dir }, ...also]) { await x.stop(); fs.rmSync(x.dir, { recursive: true, force: true }); } process.exit(runner.finish() || errors.length ? 1 : 0); },
  };
  return t;
}
// The paragraph and offset at the top of the page, as the Reader itself reports it.
export const at = (p) => p.evaluate(() => { const f = window.AX.state.page.flow, x = f.place(); return { textId: x.textId, block: x.block, at: x.at, sheet: x.sheet, sheets: x.sheets, book: x.book }; });
// Waits until the server has kept a state that holds these words, whether that was a moment ago or is still to come.
export async function kept(p, words) {
  for (const end = Date.now() + patient(8000); Date.now() < end; await new Promise((r) => setTimeout(r, 25))) if (await p.evaluate(async (w) => JSON.stringify(await (await fetch('/api/state')).json()).includes(w), words)) return;
  throw new Error('never kept: ' + words);
}
// Selects words of a paragraph (counted in the book's own text).
export const select = (p, block, words) => p.evaluate(async ([id, w]) => {
  const { rangeOf } = await import('/ui/reader/offsets.js'); const el = document.querySelector(`[data-block="${id}"]`), s = el._text.indexOf(w); if (s < 0) throw new Error('not in the paragraph: ' + w);
  const sel = getSelection(); sel.removeAllRanges(); sel.addRange(rangeOf(el, s, s + w.length)); return s;
}, [block, words]);
