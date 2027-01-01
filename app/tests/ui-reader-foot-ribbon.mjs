#!/usr/bin/env node
// Reader layout regressions (gaps/serious-0213):
//   1. Progress thread card (.thread-label) stands above .read-foot when the foot is out, and
//      every button in .read-foot wins over .read-thread's 12 px hit strip (clicks never jump chapters).
//   2. Left-page bookmark ribbon (.ribbon.on-left) keeps clear of top-left navigation buttons
//      (#rail-corner) and body text across all eleven themes, closed and open left bar, and Mac frame.
import assert from 'node:assert/strict';
import {
  authenticateContext,
  createRunner,
  createSampleEpub,
  importEpubApi,
  launchBrowser,
  startRealServer,
  waitForCondition,
} from './ui-harness.mjs';

const THEMES = [
  'mordant', 'proof', 'legenda', 'fairsheet', 'selvedge',
  'habitus', 'glossa', 'tacet', 'zwischenraum', 'lucubration', 'engine',
];

const runner = createRunner();
const errors = [];
const srv = await startRealServer({ env: { ALEXANDRIA_AGENTS: 'none' } });
let browser = null;

function longChapter(title, n) {
  return {
    title,
    body: Array.from({ length: 28 }, (_, i) =>
      `Chapter ${n} paragraph ${i + 1}: The harbour lantern burned steady along the outer breakwater while the evening tide turned slowly beneath the granite wall and the bells counted the watch.`
    ),
  };
}

try {
  const epub = createSampleEpub({
    title: 'Harbour Soundings',
    author: 'Clara Fenwick',
    year: '1894',
    chapters: [
      longChapter('Chapter 1. Loomings', 1),
      longChapter('Chapter 2. The Carpet-Bag', 2),
      longChapter('Chapter 3. The Spouter-Inn', 3),
      longChapter('Chapter 4. The Counterpane', 4),
      longChapter('Chapter 5. Breakfast', 5),
    ],
  });
  const imp = await importEpubApi(srv.baseUrl, epub, 'harbour.epub', srv.token);
  const workId = imp.work?.id || imp.id;
  const textsRes = await fetch(`${srv.baseUrl}/api/works/${encodeURIComponent(workId)}/texts`, { headers: srv.headers });
  const { texts } = await textsRes.json();
  const ch1 = texts[0].id;

  browser = await launchBrowser();
  const ctx = await browser.newContext({ viewport: { width: 1920, height: 1080 }, reducedMotion: 'reduce' });
  await authenticateContext(ctx, srv);
  const page = await ctx.newPage();
  page.setDefaultTimeout(process.env.CI ? 20000 : 10000);
  page.on('pageerror', (e) => errors.push(e.message));

  const openBook = async (theme, light, w, h, { turned = true, folded = true, mac = false } = {}) => {
    await page.setViewportSize({ width: w, height: h });
    await page.goto(`${srv.baseUrl}/ui/index.html?theme=${theme}&light=${light}&nohint#reader/${encodeURIComponent(ch1)}`, { waitUntil: 'load' });
    await page.waitForSelector('.reading-host .book .blk');
    await page.evaluate(({ turned: wantTurned, folded: wantFolded, mac: wantMac }) => {
      document.documentElement.classList.toggle('desktop-mac', wantMac);
      document.documentElement.classList.remove('desktop-fullscreen');
      const p = window.AX.state.page;
      if (p?.flow && Boolean(p.flow.type.turned) !== wantTurned) {
        p.flow.setType({ ...p.flow.type, turned: wantTurned });
      }
      document.body.classList.remove('book-away');
      if (wantFolded) {
        if (document.documentElement.dataset.railFolded !== 'true') document.getElementById('rail-fold')?.click();
      } else {
        if (document.documentElement.dataset.railFolded === 'true') document.getElementById('rail-fold')?.click();
      }
      p?.flow?.syncRibbon?.();
    }, { turned, folded, mac });
    await waitForCondition(
      () => page.evaluate((wantTurned) => Boolean(window.AX.state.page?.flow?.type?.turned) === wantTurned && document.querySelectorAll('.book .blk').length > 0, turned),
      'reader did not settle into expected mode',
      8000,
    );
    await page.evaluate(() => {
      document.body.classList.remove('book-away');
      window.AX.state.page?.flow?.syncRibbon?.();
    });
  };

  // 1. Progress thread card stands above .read-foot and foot buttons beat .read-thread's 12 px strip
  await runner.check('Progress thread card clears .read-foot and foot buttons win over the 12 px thread strip', async () => {
    for (const cfg of [
      { theme: 'proof', light: 'night', w: 1920, h: 1080, turned: true },
      { theme: 'mordant', light: 'day', w: 1280, h: 800, turned: true },
      { theme: 'proof', light: 'night', w: 1280, h: 800, turned: false },
    ]) {
      await openBook(cfg.theme, cfg.light, cfg.w, cfg.h, { turned: cfg.turned, folded: true });
      const tag = `${cfg.theme}/${cfg.light}/${cfg.w}x${cfg.h}/${cfg.turned ? 'pages' : 'scroll'}`;

      // Every visible button/link inside .read-foot must win hit-testing at its bottom edge (inside the 12 px strip).
      const footHits = await page.evaluate(() => {
        const foot = document.querySelector('.read-foot');
        const out = [];
        for (const el of foot.querySelectorAll('button, a')) {
          const r = el.getBoundingClientRect();
          if (r.width < 2 || r.height < 2) continue;
          const cx = r.left + r.width / 2;
          const by = Math.floor(r.bottom - 1);
          const hit = document.elementFromPoint(cx, by);
          out.push({
            text: (el.textContent || el.getAttribute('aria-label') || '').trim(),
            hitThread: Boolean(hit?.closest?.('.read-thread')),
            hitSelf: Boolean(hit && (hit === el || el.contains(hit))),
            bottom: Math.round(r.bottom),
            vh: window.innerHeight,
          });
        }
        return out;
      });
      assert.ok(footHits.length >= 5, `${tag}: expected foot controls, got ${footHits.length}`);
      const stolen = footHits.filter((x) => x.hitThread || !x.hitSelf);
      assert.deepEqual(stolen, [], `${tag}: .read-thread stole clicks from foot buttons: ${JSON.stringify(stolen)}`);

      // Clicking the very bottom edge (bottom - 2 px) of Contents opens Contents and does NOT jump chapters.
      const beforeId = await page.evaluate(() => window.AX.state.page?.flow?.active?.id);
      const contentsBox = await page.locator('.read-foot button', { hasText: 'Contents' }).boundingBox();
      assert.ok(contentsBox, `${tag}: missing Contents button`);
      await page.mouse.click(contentsBox.x + contentsBox.width / 2, contentsBox.y + contentsBox.height - 2);
      await page.waitForSelector('.page-panel:not([hidden])');
      const afterContentsId = await page.evaluate(() => window.AX.state.page?.flow?.active?.id);
      assert.equal(afterContentsId, beforeId, `${tag}: clicking lower edge of Contents jumped chapters`);
      await page.keyboard.press('Escape');
      await page.waitForSelector('.page-panel', { state: 'hidden' });
      await page.evaluate(() => document.body.classList.remove('book-away'));

      // Hovering .read-thread along the bottom edge (below the buttons) reveals .thread-label ABOVE .read-foot.
      const threadBox = await page.locator('.read-thread').boundingBox();
      assert.ok(threadBox && threadBox.width > 100, `${tag}: missing .read-thread`);
      await page.mouse.move(threadBox.x + threadBox.width * 0.68, threadBox.y + threadBox.height - 1);
      await page.waitForSelector('.thread-label:not([hidden])');
      const cardGeom = await page.evaluate(() => {
        const lbl = document.querySelector('.thread-label').getBoundingClientRect();
        const foot = document.querySelector('.read-foot').getBoundingClientRect();
        const place = document.querySelector('.read-foot .read-place')?.getBoundingClientRect();
        return {
          lblTop: Math.round(lbl.top),
          lblBottom: Math.round(lbl.bottom),
          footTop: Math.round(foot.top),
          placeTop: place ? Math.round(place.top) : null,
        };
      });
      assert.ok(
        cardGeom.lblBottom <= cardGeom.footTop + 1,
        `${tag}: .thread-label (${cardGeom.lblTop}..${cardGeom.lblBottom}) overlaps .read-foot (top ${cardGeom.footTop})`,
      );

      // Clicking the bottom 2 px strip of .read-thread itself still jumps to a later chapter.
      await page.mouse.click(threadBox.x + threadBox.width * 0.72, threadBox.y + threadBox.height - 1);
      await waitForCondition(
        () => page.evaluate((prev) => window.AX.state.page?.flow?.active?.id !== prev, beforeId),
        `${tag}: clicking .read-thread did not jump to a later chapter`,
        8000,
      );
    }
  });

  // 2. Left-page bookmark ribbon (.ribbon.on-left) clears #rail-corner and text across all 11 themes
  await runner.check('Left-page bookmark ribbon stays clear of navigation buttons and text across all 11 themes, widths, and bar states', async () => {
    const checkRibbonClear = async (tag) => {
      const res = await page.evaluate(() => {
        const rib = document.querySelector('.ribbon');
        if (!rib || rib.hidden) return { hidden: true };
        const rr = rib.getBoundingClientRect();
        const hr = document.querySelector('.reading-host').getBoundingClientRect();
        const inter = (a, b, pad = 0.5) => {
          const ox = Math.min(a.right, b.right) - Math.max(a.left, b.left);
          const oy = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top);
          return ox > pad && oy > pad ? { ox: Math.round(ox), oy: Math.round(oy) } : null;
        };
        const navHits = [];
        const corner = document.getElementById('rail-corner');
        if (corner && !corner.hidden) {
          const cr = corner.getBoundingClientRect();
          if (cr.width > 0 && cr.height > 0) {
            const h = inter(rr, cr, 0.5);
            if (h) navHits.push({ el: '#rail-corner', ...h, cr: [Math.round(cr.left), Math.round(cr.top), Math.round(cr.right), Math.round(cr.bottom)] });
          }
          for (const b of corner.querySelectorAll('button')) {
            const br = b.getBoundingClientRect();
            if (br.width > 0 && br.height > 0) {
              const h = inter(rr, br, 0.5);
              if (h) navHits.push({ el: b.id || b.className, ...h });
            }
          }
        }
        const textHits = [];
        for (const el of document.querySelectorAll('.book .blk, .book .text-head')) {
          for (const tr of el.getClientRects()) {
            if (tr.width < 1 || tr.height < 1 || tr.right < hr.left || tr.left > hr.right) continue;
            const h = inter(rr, tr, 1);
            if (h) textHits.push({ cls: el.className, ...h, tr: [Math.round(tr.left), Math.round(tr.top), Math.round(tr.right), Math.round(tr.bottom)] });
          }
        }
        return {
          hidden: false,
          onLeft: rib.classList.contains('on-left'),
          spread: Boolean(window.AX.state.page?.flow?.geo?.spread),
          rr: [Math.round(rr.left), Math.round(rr.top), Math.round(rr.right), Math.round(rr.bottom)],
          hr: [Math.round(hr.left), Math.round(hr.top), Math.round(hr.right), Math.round(hr.bottom)],
          navHits,
          textHits,
        };
      });
      assert.equal(res.hidden, false, `${tag}: bookmark ribbon should be visible`);
      assert.deepEqual(res.navHits, [], `${tag}: ribbon ${JSON.stringify(res.rr)} overlaps nav: ${JSON.stringify(res.navHits)}`);
      assert.deepEqual(res.textHits, [], `${tag}: ribbon ${JSON.stringify(res.rr)} overlaps text: ${JSON.stringify(res.textHits)}`);
      assert.ok(res.rr[0] >= res.hr[0] - 1 && res.rr[2] <= res.hr[2] + 1, `${tag}: ribbon ${JSON.stringify(res.rr)} clipped outside host ${JSON.stringify(res.hr)}`);
      if (res.spread && res.onLeft) {
        assert.ok(res.rr[0] < res.hr[0] + (res.hr[2] - res.hr[0]) / 2, `${tag}: left-page ribbon should sit on left half of spread: ${JSON.stringify(res.rr)} in ${JSON.stringify(res.hr)}`);
      }
    };

    // Open in facing pages, advance one spread so we're on body text, bookmark the left page
    await openBook('mordant', 'day', 1280, 800, { turned: true, folded: true });
    await page.keyboard.press('ArrowRight');
    await waitForCondition(() => page.evaluate(() => (window.AX.state.page?.flow?.sheetIndex || 0) >= 1), 'did not turn to spread 2', 5000);
    await page.keyboard.press('b');
    await page.waitForSelector('.ribbon.on-left:not([hidden])');

    // Sweep all 11 themes at 1280x800 (closed & open left bar) and 1920x1080 (closed & open left bar) + 1440x900 Mac frame
    const matrix = [
      { w: 1280, h: 800, folded: true, mac: false },
      { w: 1280, h: 800, folded: false, mac: false },
      { w: 1440, h: 900, folded: true, mac: true },
      { w: 1920, h: 1080, folded: true, mac: false },
      { w: 1920, h: 1080, folded: false, mac: false },
    ];
    for (const theme of THEMES) {
      await page.evaluate(async (t) => {
        const { wear } = await import('/ui/js/themes.js');
        wear(t);
        await document.fonts.ready;
      }, theme);
      for (const m of matrix) {
        await page.setViewportSize({ width: m.w, height: m.h });
        await page.evaluate(async ({ folded, mac }) => {
          document.documentElement.classList.toggle('desktop-mac', mac);
          document.documentElement.classList.remove('desktop-fullscreen');
          document.body.classList.remove('book-away');
          if (folded) {
            if (document.documentElement.dataset.railFolded !== 'true') document.getElementById('rail-fold')?.click();
          } else {
            if (document.documentElement.dataset.railFolded === 'true') document.getElementById('rail-fold')?.click();
          }
          window.AX.state.page?.flow?.reflow?.();
          window.AX.state.page?.flow?.syncRibbon?.();
          await document.fonts.ready;
          await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
        }, m);
        // Reflowing across widths/themes can move the bookmarked paragraph off the current spread; wait for layout then re-bookmark if hidden.
        await waitForCondition(
          async () => {
            const vis = await page.evaluate(() => {
              const r = document.querySelector('.ribbon');
              return Boolean(r && !r.hidden && r.getBoundingClientRect().width > 0);
            });
            if (vis) return true;
            await page.evaluate(() => {
              const btn = [...document.querySelectorAll('.read-foot button')].find((b) => /^Bookmark/i.test(b.textContent.trim()));
              if (btn && btn.getAttribute('aria-pressed') !== 'true') btn.click();
            });
            return false;
          },
          `${theme}/${m.w}x${m.h}: ribbon missing`,
          5000,
        );
        await checkRibbonClear(`${theme}/${m.w}x${m.h}/${m.folded ? 'closed' : 'open'}${m.mac ? '/mac' : ''}`);
      }
    }
  });

  await runner.check('No page errors', () => assert.deepEqual(errors, []));
} finally {
  if (browser) await browser.close();
  await srv.stop(true);
}
process.exit(runner.finish() ? 1 : 0);
