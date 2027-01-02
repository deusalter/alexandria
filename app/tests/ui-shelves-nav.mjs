#!/usr/bin/env node
// Keyboard shelf navigation: Down/Up/Left/Right across 30 volumes (with facing covers and
// unequal group lengths) in every theme with standing shelves — Down then Up returns to the
// exact book you came from, and horizontal movement resets the vertical walking column.
import { authenticateContext, createRunner, createSampleEpub, importEpubApi, launchBrowser, startRealServer } from './ui-harness.mjs';

const STAND_THEMES = ['habitus', 'selvedge', 'fairsheet', 'glossa', 'tacet', 'legenda', 'engine', 'zwischenraum', 'lucubration', 'mordant'];
const TITLES = [
  'Leaves of Grass', 'Phaedrus', 'Emerson, Essays', 'Frankenstein', 'Heart of Darkness',
  'The Divine Comedy', 'Moby-Dick; or, The Whale', 'Walden', 'The Pond in Winter',
  'Religio Medici', 'On the Origin of Species', 'The Anatomy of Melancholy',
];

const runner = createRunner();
const ok = (cond, msg) => { if (!cond) throw new Error(msg); };
const srv = await startRealServer();
const browser = await launchBrowser();

try {
  await importEpubApi(srv.baseUrl, createSampleEpub({ title: 'The Northern Soundings', author: 'Clara Fenwick', year: '1842' }), 'soundings.epub');
  const corpus = await (await fetch(`${srv.baseUrl}/api/corpus.js`, { headers: srv.headers })).text();
  // 30 volumes spanning Reading (facing covers), Waiting, and older/newer eras so groups have different lengths.
  const shelve30 = corpus + `;(() => { const A = ALEXANDRIA, one = A.works[0], get = A.get, names = ${JSON.stringify(TITLES)};
    const more = Array.from({ length: 29 }, (_, i) => ({
      ...one,
      id: 'w' + i,
      title: names[i % names.length] + ' ' + (i + 1),
      short: '',
      author: ['Walt Whitman', 'Plato', 'Ralph Waldo Emerson', 'Mary Shelley'][i % 4],
      authorSort: ['Whitman', 'Plato', 'Emerson', 'Shelley'][i % 4],
      year: i < 2 ? 1950 : i < 7 ? 1890 : i < 19 ? 1820 : 1680,
      spineMm: 12 + (i * 9) % 34,
      heightMm: 175 + (i * 17) % 75,
      status: i < 2 ? 'reading' : i < 8 ? 'read' : 'unread',
      progress: i < 2 ? 0.4 : i < 8 ? 1 : 0,
      annotationCount: (i * 5) % 25,
      timesRead: i % 3,
    }));
    A.works.push(...more); A.get = (id) => more.find((w) => w.id === id) || get(id);
  })();`;

  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, reducedMotion: 'reduce' });
  await authenticateContext(ctx, srv);
  const page = await ctx.newPage();
  await page.route(/\/api\/corpus\.js/, (r) => r.fulfill({ contentType: 'application/javascript', body: shelve30 }));

  const selected = () => page.evaluate(() => document.querySelector('.shelf [role=option][aria-selected=true], .shelf [role=option][data-cursor=true]')?.id || '');

  for (const theme of STAND_THEMES) {
    await runner.check(`${theme}: Down/Up/Left/Right on 30 standing volumes returns to the book you came from`, async () => {
      await page.goto(`${srv.baseUrl}/ui/index.html?fresh&nohint&theme=${theme}&light=day#library`, { waitUntil: 'domcontentloaded' });
      await page.waitForSelector('.shelf [role=option]');
      await page.waitForFunction(() => document.querySelectorAll('.shelf .st-row, .shelf .m-row').length >= 2, null, { timeout: 8000 });
      await page.locator('.shelf').focus();

      // Start at Home, move Right across several books (past facing covers into narrow spines).
      await page.keyboard.press('Home');
      const home = await selected();
      ok(home, `${theme}: no Home selection`);

      await page.keyboard.press('ArrowRight');
      const second = await selected();
      ok(second && second !== home, `${theme}: Right did not move off Home`);

      await page.keyboard.press('ArrowLeft');
      ok(await selected() === home, `${theme}: Left did not return to Home`);

      // Test Down then Up from multiple positions on row 0 (facing cover + narrow spines).
      for (const steps of [0, 1, 2, 4]) {
        await page.keyboard.press('Home');
        for (let k = 0; k < steps; k++) await page.keyboard.press('ArrowRight');
        const start = await selected();
        await page.keyboard.press('ArrowDown');
        const down1 = await selected();
        ok(down1 && down1 !== start, `${theme} (step ${steps}): Down did not move to next shelf`);
        await page.keyboard.press('ArrowUp');
        const back = await selected();
        ok(back === start, `${theme} (step ${steps}): Up returned to ${back} instead of ${start}`);
      }

      // Horizontal step after Down resets the vertical walking column.
      await page.keyboard.press('Home');
      await page.keyboard.press('ArrowDown');
      const row1First = await selected();
      await page.keyboard.press('ArrowRight');
      const row1Next = await selected();
      ok(row1Next && row1Next !== row1First, `${theme}: Right on row 1 did not move`);
      await page.keyboard.press('ArrowUp');
      const row0AboveNext = await selected();
      ok(row0AboveNext && row0AboveNext !== row1Next, `${theme}: Up after Right on row 1 did not move`);
    });
  }

  await runner.check('Zwischenraum trailing runs frame snugly and Paper Engine centers non-scrolling arcs beside the details flap', async () => {
    const shelve12 = corpus + `;(() => { const A = ALEXANDRIA, one = A.works[0], get = A.get, names = ${JSON.stringify(TITLES)};
      const more = Array.from({ length: 11 }, (_, i) => ({
        ...one,
        id: 'w' + i,
        title: names[i % names.length],
        short: '',
        author: ['Walt Whitman', 'Plato', 'Ralph Waldo Emerson', 'Mary Shelley'][i % 4],
        authorSort: ['Whitman', 'Plato', 'Emerson', 'Shelley'][i % 4],
        year: i < 1 ? 1950 : i < 7 ? 1890 : 1820,
        spineMm: 18 + (i * 7) % 24,
        heightMm: 195 + (i * 13) % 50,
        status: i < 1 ? 'reading' : 'unread',
        progress: i < 1 ? 0.4 : 0,
        annotationCount: 0,
        timesRead: 0,
      }));
      A.works.push(...more); A.get = (id) => more.find((w) => w.id === id) || get(id);
    })();`;
    const p2 = await ctx.newPage();
    await p2.route(/\/api\/corpus\.js/, (r) => r.fulfill({ contentType: 'application/javascript', body: shelve12 }));

    await p2.setViewportSize({ width: 1920, height: 1080 });
    await p2.goto(`${srv.baseUrl}/ui/index.html?fresh&theme=zwischenraum&light=night&nav=left&nohint&nopharos=1#library/w0`, { waitUntil: 'load' });
    await p2.waitForSelector('.lib-flap:not([hidden]) .lib-flap-title');
    await p2.waitForSelector('.page.library .shelf .z-photo');
    await p2.waitForTimeout(250);
    const zPhotos = await p2.evaluate(() => [...document.querySelectorAll('.z-photo')].map(p => {
      const r = p.getBoundingClientRect();
      const row = p.closest('.st-row') || p.closest('.st-stage');
      const rb = [...(row?.querySelectorAll('.st-book') || [])].map(b => b.getBoundingClientRect()).filter(b => b.left >= r.left - 25 && b.right <= r.right + 25);
      const span = rb.length ? Math.max(...rb.map(b => b.right)) - Math.min(...rb.map(b => b.left)) : 0;
      return { w: Math.round(r.width), books: rb.length, fillPct: r.width ? Math.round(span * 100 / r.width) : 0 };
    }));
    ok(zPhotos.length > 0, 'Zwischenraum must draw .z-photo frames');
    for (const p of zPhotos) {
      ok(p.fillPct >= 55, `Zwischenraum .z-photo should not leave a mostly-empty frame: ${JSON.stringify(p)}`);
    }

    // Paper Engine non-scrolling case shelf beside details flap: centered vertically at 1920, zero top clipping at 1280.
    for (const [w, h] of [[1920, 1080], [1280, 800]]) {
      await p2.setViewportSize({ width: w, height: h });
      await p2.goto(`${srv.baseUrl}/ui/index.html?fresh&theme=engine&light=day&nav=left&nohint&nopharos=1#library/w0`, { waitUntil: 'load' });
      await p2.waitForSelector('.lib-flap:not([hidden]) .lib-flap-title');
      await p2.waitForSelector('.page.library .shelf .st-book');
      await p2.waitForTimeout(250);
      const em = await p2.evaluate(() => {
        const shelf = document.querySelector('.page.library .shelf');
        const sr = shelf.getBoundingClientRect();
        const st = shelf.querySelector('.st-stage').getBoundingClientRect();
        return {
          mode: shelf.dataset.mode,
          scrolls: shelf.dataset.scrolls,
          topGap: Math.round(st.top - sr.top),
          botGap: Math.round(sr.bottom - st.bottom),
        };
      });
      ok(em.topGap >= -1, `Paper Engine ${w}x${h} must not clip top of stage: ${JSON.stringify(em)}`);
      if (em.mode === 'case' && em.scrolls === 'false') {
        ok(Math.abs(em.topGap - em.botGap) <= 24, `Paper Engine ${w}x${h} non-scrolling case should center vertically: ${JSON.stringify(em)}`);
      }
    }
    await p2.close();
  });
} finally {
  await browser.close();
  await srv.stop();
}
process.exit(runner.finish() ? 1 : 0);
