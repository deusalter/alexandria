// Scrolled reading under late arrivals: a keyboard-chosen sentence's margin line follows late webfonts,
// and a late preceding chapter does not make the visible words jump by a line at the next loadingdone event.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { authenticateContext, createRunner, launchBrowser, patient, startRealServer } from './ui-harness.mjs';
import { equal, ok } from './helpers/bare.mjs';
import { press, until } from './helpers/reader-sentence.mjs';

const SEED = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'dev-archive', 'books');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'alex-scrolled-steady-'));
fs.cpSync(path.join(SEED, 'w-moby-dick'), path.join(dir, 'books', 'w-moby-dick'), { recursive: true });

const [srv, browser] = await Promise.all([
  startRealServer({ archiveDir: dir, keepArchive: true }),
  launchBrowser(),
]);
const runner = createRunner(), errors = [];

const beside = (p) => p.evaluate(async () => {
  const { selected, rangeOf } = await import('/ui/reader/offsets.js');
  const x = selected(document.querySelector('.page-run'))?.parts?.[0];
  const q = x ? [...rangeOf(x.el, x.start, x.end).getClientRects()].filter((r) => r.width) : [];
  const l = [...document.querySelectorAll('.passage-line')].map((e) => e.getBoundingClientRect());
  if (!x || !q.length || !l.length) return { n: l.length, dTop: null, dBot: null, off: null };
  return {
    n: l.length,
    dTop: +(l[0].top - Math.min(...q.map((r) => r.top))).toFixed(2),
    dBot: +(l[0].bottom - Math.max(...q.map((r) => r.bottom))).toFixed(2),
    off: Math.round(x.el.getBoundingClientRect().left - l[0].right),
  };
});

const frames = (p, n = 4) => p.evaluate((k) => new Promise((done) => {
  const step = (left) => (left <= 0 ? done() : requestAnimationFrame(() => step(left - 1)));
  step(k);
}), n);

const aligned = (x) => x.n === 1 && x.dTop !== null && Math.abs(x.dTop) < 2 && Math.abs(x.dBot) < 2 && x.off >= 7 && x.off <= 9;

await runner.check('the margin line beside a chosen sentence follows webfonts that arrive after it is drawn', async () => {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, reducedMotion: 'reduce' });
  let holdFonts = true;
  const waiters = [];
  const releaseFonts = () => { holdFonts = false; while (waiters.length) waiters.shift()(); };
  try {
    await authenticateContext(ctx, srv);
    const p = await ctx.newPage();
    p.setDefaultTimeout(patient(15000));
    p.on('pageerror', (e) => errors.push(e.message));

    await p.route('**/ui/fonts/**', async (route) => {
      if (holdFonts && /\.(woff2?|ttf|otf)/i.test(route.request().url())) {
        await new Promise((r) => waiters.push(r));
      }
      await route.continue();
    });

    await p.goto(`${srv.baseUrl}/ui/index.html?fresh&theme=mordant&light=day&nohint#reader/t-moby-dick-8`, { waitUntil: 'domcontentloaded' });
    await p.waitForSelector('.book[data-text="t-moby-dick-8"] .blk');
    await until(() => waiters.length > 0, 'mordant font held');
    await frames(p, 4);

    await press(p, 'j');
    await p.waitForSelector('.passage-line');
    await press(p, 'j');
    releaseFonts();
    await p.evaluate(() => document.fonts.ready);
    await frames(p, 4);

    let x;
    await until(async () => aligned(x = await beside(p)), 'mordant day after late fonts').catch((e) => {
      throw new Error(`${e.message} ${JSON.stringify(x)}`);
    });

    for (const theme of ['lucubration', 'engine']) {
      holdFonts = true;
      await p.evaluate((th) => { window.AX.userSetTheme(th); window.AX.setLight('day'); }, theme);
      await p.waitForFunction((th) => document.documentElement.dataset.theme === th && Boolean(document.querySelector('.passage-line')), theme);
      await until(() => waiters.length > 0, `${theme} font held`);
      await frames(p, 4);
      releaseFonts();
      await p.evaluate(() => document.fonts.ready);
      await frames(p, 4);
      await until(async () => aligned(x = await beside(p)), `${theme} day after late fonts`).catch((e) => {
        throw new Error(`${e.message} ${JSON.stringify(x)}`);
      });
    }

    await p.keyboard.press('Escape');
    equal(await p.locator('.passage-line').count(), 0, 'Escape clears the margin line');
  } finally {
    releaseFonts();
    await ctx.close();
  }
});

await runner.check('a late preceding chapter does not shift scrolled words at the next typeface event', async () => {
  for (const theme of ['mordant', 'lucubration']) {
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, reducedMotion: 'reduce' });
    let releasePrev, releaseFonts, prevHeld = false, fontHeld = false;
    try {
      await authenticateContext(ctx, srv);
      const p = await ctx.newPage();
      p.setDefaultTimeout(patient(15000));
      p.on('pageerror', (e) => errors.push(e.message));

      const prevGate = new Promise((r) => { releasePrev = r; });
      const fontGate = new Promise((r) => { releaseFonts = r; });
      await p.route('**/api/texts**', async (route) => {
        const url = route.request().url();
        if (url.includes('ids=') && url.includes('t-moby-dick-7')) {
          const u = new URL(url);
          const ids = (u.searchParams.get('ids') || '').split(',').filter((x) => x && x !== 't-moby-dick-7');
          if (ids.length) {
            u.searchParams.set('ids', ids.join(','));
            await route.continue({ url: u.toString() });
            return;
          }
          prevHeld = true;
          await prevGate;
          await route.continue();
          return;
        }
        if (url.includes('/api/texts/t-moby-dick-7')) {
          prevHeld = true;
          await prevGate;
        }
        await route.continue();
      });
      await p.route('**/ui/fonts/**', async (route) => {
        if (/\.(woff2?|ttf|otf)/i.test(route.request().url())) { fontHeld = true; await fontGate; }
        await route.continue();
      });

      await p.goto(`${srv.baseUrl}/ui/index.html?fresh&theme=${theme}&light=day&nohint#reader/t-moby-dick-8`, { waitUntil: 'domcontentloaded' });
      await p.waitForSelector('.book[data-text="t-moby-dick-8"] .blk');
      await until(() => fontHeld, `${theme} font held`);
      await frames(p, 4);

      await p.evaluate(() => { document.querySelector('.page-run').scrollTop += 450; });
      await until(() => p.evaluate(() => {
        const pl = window.AX.state.page.flow.place();
        return Boolean(pl && pl.textId === 't-moby-dick-8' && pl.block);
      }), `${theme} scrolled into chapter 8`);
      await until(() => prevHeld, `${theme} prev chapter held`);
      await frames(p, 4);

      const anchor = await p.evaluate(() => {
        const pl = window.AX.state.page.flow.place();
        return { block: pl.block, at: pl.at };
      });
      const wordTop = () => p.evaluate(async (a) => {
        const { rangeOf } = await import('/ui/reader/offsets.js');
        const run = document.querySelector('.page-run');
        const el = document.querySelector(`.book[data-text="t-moby-dick-8"] [data-block="${a.block}"]`);
        const rg = el ? rangeOf(el, a.at, a.at + 1) : null;
        const wr = rg ? [...rg.getClientRects()].find((r) => r.width || r.height) : null;
        return wr ? +(wr.top - run.getBoundingClientRect().top).toFixed(1) : null;
      }, anchor);

      const before = await wordTop();
      ok(before !== null, `${theme}: measured anchor word before prev`);
      equal(await p.locator('.book[data-text="t-moby-dick-7"]').count(), 0, `${theme}: prev is still held before release`);

      await p.evaluate((a) => {
        window.__diag = [];
        const run = document.querySelector('.page-run');
        const desc = Object.getOwnPropertyDescriptor(Element.prototype, 'scrollTop');
        const snap = () => {
          const p8 = document.querySelector('.book[data-text="t-moby-dick-8"]');
          const el = p8?.querySelector(`[data-block="${a.block}"]`);
          return {
            st: +desc.get.call(run).toFixed(1),
            off: p8 ? p8.offsetTop : -1,
            bt: el ? +(el.getBoundingClientRect().top - run.getBoundingClientRect().top).toFixed(1) : null,
          };
        };
        Object.defineProperty(run, 'scrollTop', {
          get() { return desc.get.call(this); },
          set(v) {
            const b = snap();
            desc.set.call(this, v);
            const st = (new Error().stack || '').split('\n').slice(1, 4).map((s) => s.trim()).join(' <- ');
            window.__diag.push(`st ${b.st}->${+v.toFixed(1)} off=${b.off} bt=${b.bt}->${snap().bt} [${st}]`);
          },
        });
        document.fonts.addEventListener('loadingdone', (e) => {
          window.__diag.push(`loadingdone ${(e.fontfaces || []).map((f) => f.family + ':' + f.style).join(',')} ${JSON.stringify(snap())}`);
        }, true);
      }, anchor);

      releasePrev();
      await p.waitForSelector('.book[data-text="t-moby-dick-7"]', { timeout: patient(10000) });
      await frames(p, 6);
      const afterPrev = await wordTop();
      ok(Math.abs(afterPrev - before) < 3, `${theme}: after late prev ${afterPrev} vs ${before}`);

      releaseFonts();
      await p.evaluate(() => document.fonts.ready);
      await frames(p, 6);
      const afterFonts = await wordTop();
      if (Math.abs(afterFonts - before) >= 3) {
        const diag = await p.evaluate(() => ({ diag: window.__diag, pl: window.AX.state.page.flow.place() }));
        console.log('DIAG', theme, anchor, JSON.stringify(diag, null, 2));
      }
      ok(Math.abs(afterFonts - before) < 3, `${theme}: after fonts loadingdone ${afterFonts} vs ${before}`);

      await p.evaluate(() => document.fonts.dispatchEvent(new Event('loadingdone')));
      await frames(p, 4);
      const afterSecond = await wordTop();
      ok(Math.abs(afterSecond - before) < 3, `${theme}: after second loadingdone ${afterSecond} vs ${before}`);
    } finally {
      releasePrev?.();
      releaseFonts?.();
      await ctx.close();
    }
  }
});

if (errors.length) console.log('FAIL the page raised errors: ' + [...new Set(errors)].slice(0, 3).join(' | '));
await browser.close();
await srv.stop(false);
fs.rmSync(dir, { recursive: true, force: true });
process.exit(runner.finish() || errors.length ? 1 : 0);
