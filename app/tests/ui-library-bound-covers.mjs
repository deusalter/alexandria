// Bound picture covers across all ten non-Proof themes: spine + hinge, board edge,
// page-block thickness proportional to book length, night paper toning, uncropped / uncoloured-over pictures,
// preserved press/focus/ribbon behaviour, and smooth 1,500-book scrolling.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { authenticateContext, createRunner, launchBrowser, startRealServer } from './ui-harness.mjs';

const SEED = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'dev-archive', 'books');
const THEMES = ['mordant', 'zwischenraum', 'habitus', 'engine', 'legenda', 'glossa', 'fairsheet', 'selvedge', 'tacet', 'lucubration'];

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'alex-bound-covers-'));
for (const name of fs.readdirSync(SEED)) fs.cpSync(path.join(SEED, name), path.join(dir, 'books', name), { recursive: true });

const [srv, browser] = await Promise.all([
  startRealServer({ archiveDir: dir, keepArchive: true }),
  launchBrowser(),
]);
const runner = createRunner();

try {
  const corpusJs = await (await fetch(srv.baseUrl + '/api/corpus.js', { headers: srv.headers })).text();
  const realJson = await (await fetch(srv.baseUrl + '/api/corpus.json', { headers: srv.headers })).json();
  const pictured = realJson.works.filter(w => w.cover && w.binding !== 'cloth');
  const sampleCoverBytes = Buffer.from(await (await fetch(srv.baseUrl + `/api/works/${pictured[0].id}/cover`, { headers: srv.headers })).arrayBuffer());
  const withWorks = (works) => corpusJs + `;(() => { const A = ALEXANDRIA, list = ${JSON.stringify(works)}; A.works.splice(0, A.works.length, ...list); A.manuscripts.splice(0, A.manuscripts.length); const prev = A.get; A.get = (id) => list.find((w) => w.id === id) || prev(id); })();`;

  await runner.check('all ten themes bind picture covers with spine, uncropped image, length-scaled pages, and night toning', async () => {
    const ctx = await browser.newContext({ viewport: { width: 1920, height: 1080 }, reducedMotion: 'reduce' });
    await authenticateContext(ctx, srv);
    const page = await ctx.newPage();
    try {
      // 3 real seed books with real covers (always fits in faces mode across all 10 themes): thin (55p), medium (300p, mid-read), thick (720p).
      const pick = pictured.slice(0, 3);
      const [thinId, medId, thickId] = [pick[0].id, pick[1].id, pick[2].id];
      const three = [
        { ...pick[0], pages: 55, spineMm: 10, heightMm: 220, status: 'unread', progress: 0 },
        { ...pick[1], pages: 300, spineMm: 24, heightMm: 220, status: 'unread', progress: 0.45 },
        { ...pick[2], pages: 720, spineMm: 46, heightMm: 220, status: 'unread', progress: 0 },
      ];
      const threeBody = withWorks(three);
      await page.route('**/api/corpus.js*', r => r.fulfill({ contentType: 'text/javascript; charset=utf-8', body: threeBody }));

      for (const theme of THEMES) {
        for (const light of ['day', 'night']) {
          await page.goto(`${srv.baseUrl}/ui/index.html?theme=${theme}&light=${light}&nohint#library`, { timeout: 30000 });
          await page.waitForSelector('.st-bound-img');
          await page.waitForFunction(() => {
            const imgs = [...document.querySelectorAll('.st-bound-img')];
            return imgs.length === 3 && imgs.every(i => i.complete && i.naturalWidth > 0);
          });

          const audit = await page.evaluate(() => {
            const books = [...document.querySelectorAll('.st-book.st-has-pic, .m-book.st-has-pic')];
            const rows = books.map(book => {
              const bound = book.querySelector('.st-bound');
              const spine = book.querySelector('.st-bound-spine');
              const board = book.querySelector('.st-bound-board');
              const img = book.querySelector('.st-bound-img');
              const pages = book.querySelector('.st-bound-pages');
              const br = book.getBoundingClientRect();
              const sr = spine?.getBoundingClientRect();
              const bor = board?.getBoundingClientRect();
              const ir = img?.getBoundingClientRect();
              const pr = pages?.getBoundingClientRect();
              const cs = img ? getComputedStyle(img) : null;
              const natRatio = img && img.naturalHeight ? img.naturalWidth / img.naturalHeight : 0;
              const renRatio = img && img.offsetHeight ? img.offsetWidth / img.offsetHeight : 0;
              const ribbon = book.querySelector('.lib-ribbon');
              const rr = ribbon?.getBoundingClientRect();
              return {
                id: book.id,
                hasParts: Boolean(bound && spine && board && img && pages),
                spineW: sr ? +sr.width.toFixed(1) : 0,
                pagesW: pr ? +pr.width.toFixed(1) : 0,
                insideBook: sr && pr && sr.left >= br.left - 1 && pr.right <= br.right + 1,
                imgInsideBoard: ir && bor && ir.left >= bor.left - 1 && ir.right <= bor.right + 1 && ir.top >= bor.top - 1 && ir.bottom <= bor.bottom + 1,
                ratioDiff: Math.abs(natRatio - renRatio),
                objectFit: cs?.objectFit,
                blend: cs?.mixBlendMode,
                filter: cs?.filter,
                boardKids: board ? board.children.length : -1,
                ribbonVisible: rr ? rr.width > 1 && rr.height > 4 : false,
              };
            });
            return rows;
          });

          assert.equal(audit.length, 3, `${theme}/${light}: all 3 pictured books bound`);
          for (const row of audit) {
            assert.ok(row.hasParts, `${theme}/${light} ${row.id}: missing bound parts`);
            assert.ok(row.spineW >= 5, `${theme}/${light} ${row.id}: spine too narrow (${row.spineW})`);
            assert.ok(row.insideBook, `${theme}/${light} ${row.id}: bound parts overflow book box`);
            assert.ok(row.imgInsideBoard, `${theme}/${light} ${row.id}: image outside board`);
            assert.equal(row.objectFit, 'contain', `${theme}/${light} ${row.id}: image must not crop`);
            assert.ok(row.ratioDiff < 0.03, `${theme}/${light} ${row.id}: aspect distorted (${row.ratioDiff.toFixed(3)})`);
            assert.equal(row.blend, 'normal', `${theme}/${light} ${row.id}: must not blend/colour over cover`);
            assert.equal(row.boardKids, 1, `${theme}/${light} ${row.id}: no overlay element over cover`);
            if (light === 'night') {
              assert.ok(row.filter && /brightness\(/.test(row.filter), `${theme}/night ${row.id}: expected night paper toning, got ${row.filter}`);
            }
          }
          const thin = audit.find(r => r.id === 'book-' + thinId);
          const med = audit.find(r => r.id === 'book-' + medId);
          const thick = audit.find(r => r.id === 'book-' + thickId);
          assert.ok(thin.pagesW < med.pagesW && med.pagesW < thick.pagesW,
            `${theme}/${light}: page block must scale with length (thin=${thin.pagesW}, med=${med.pagesW}, thick=${thick.pagesW})`);
          assert.ok(med.ribbonVisible, `${theme}/${light}: reading ribbon preserved on mid-read book`);
        }
      }

      // Verify click-to-select and second-press-to-open still work on a bound cover (tacet & mordant).
      for (const theme of ['tacet', 'mordant']) {
        await page.goto(`${srv.baseUrl}/ui/index.html?theme=${theme}&light=night&nohint#library`, { timeout: 30000 });
        await page.waitForSelector(`#book-${thickId} .st-bound-img`);
        await page.locator(`#book-${thickId}`).click();
        await page.waitForSelector(`#book-${thickId}[aria-selected="true"]`);
        await page.waitForSelector('.lib-flap:not([hidden])');
        await page.locator(`#book-${thickId}`).click();
        await page.waitForFunction(() => location.hash.startsWith('#reader'));
      }

      // Verify Proof stays on its own halftone plate (zero .st-bound elements).
      await page.goto(`${srv.baseUrl}/ui/index.html?theme=proof&light=night&nohint#library`, { timeout: 30000 });
      await page.waitForSelector('.st-book .p-plate');
      assert.equal(await page.locator('.st-bound').count(), 0, 'Proof must remain untouched');
    } finally {
      await ctx.close();
    }
  });

  await runner.check('1,500 books with bound picture covers scroll as smoothly as without pictures across stand and Mordant shelves', async () => {
    const colors = ['#2b3b4e', '#5a2d28', '#2f4a3c', '#4a3d52', '#6b5335', '#2c3d3f', '#5e4934', '#38414a'];
    const readingIds = pictured.slice(0, 4).map(w => w.id);
    const makeBigBody = (withPics) => corpusJs + `;(() => {
      const A = ALEXANDRIA, prev = A.get, colors = ${JSON.stringify(colors)};
      const pics = A.works.filter(w => w.cover && w.binding !== 'cloth');
      if (!${withPics}) for (const w of A.works) w.cover = null;
      const more = [];
      for (let i = A.works.length; i < 1500; i++) {
        const base = pics[i % pics.length];
        more.push({
          ...base,
          id: 'w-big-' + i,
          workId: 'w-big-' + i,
          title: 'Chronicle of the Harbour Volume ' + i,
          short: '',
          author: 'Author ' + (i % 47),
          authorSort: 'Author ' + (i % 47),
          year: 1700 + (i % 320),
          pages: 90 + (i * 37) % 680,
          heightMm: 185 + (i * 13) % 65,
          spineMm: 16 + (i * 7) % 34,
          spineColor: colors[i % colors.length],
          binding: undefined,
          status: 'unread',
          progress: 0,
          annotationCount: i % 9 === 0 ? (i % 15) : 0,
          cover: ${withPics} && i % 2 === 0 ? base.cover : null,
        });
      }
      A.works.push(...more);
      const byId = new Map(more.map(w => [w.id, w]));
      A.get = (id) => byId.get(id) || prev(id);
    })();`;

    const measureScroll = async (theme, light, withPics) => {
      const ctx = await browser.newContext({ viewport: { width: 1920, height: 1080 }, reducedMotion: 'no-preference' });
      await ctx.addInitScript((ids) => {
        for (const id of ids) localStorage.setItem('alexandria.said.' + id, JSON.stringify({ status: 'reading' }));
      }, readingIds);
      await authenticateContext(ctx, srv);
      const page = await ctx.newPage();
      const errs = [];
      page.on('pageerror', e => errs.push(e.message));
      try {
        await page.route('**/api/corpus.js*', r => r.fulfill({ contentType: 'text/javascript; charset=utf-8', body: makeBigBody(withPics) }));
        await page.route('**/api/works/w-big-*/cover*', r => r.fulfill({ contentType: 'image/jpeg', body: sampleCoverBytes }));
        await page.goto(`${srv.baseUrl}/ui/index.html?fresh&nohint&theme=${theme}&light=${light}#library`, { waitUntil: 'load', timeout: 30000 });
        await page.waitForFunction(() => {
          const s = document.querySelector('.page.library .lib-shelf-pane > .shelf') || document.querySelector('.page.library .shelf');
          return s && s.dataset.scrolls === 'true' && s.clientHeight > 200 && s.scrollHeight > s.clientHeight + 500 && s.querySelector('.st-book, .m-book');
        });
        await page.evaluate(() => document.fonts.ready);
        await page.waitForTimeout(300);
        const res = await page.evaluate(async () => {
          const live = () => document.querySelector('.page.library .lib-shelf-pane > .shelf') || document.querySelector('.page.library .shelf');
          const frames = [];
          let prev = performance.now();
          let maxBound = live()?.querySelectorAll('.st-bound').length || 0;
          for (let i = 0; i < 32; i++) {
            const s = live();
            if (s) s.scrollTop += 260;
            await new Promise(r => requestAnimationFrame(r));
            const now = performance.now();
            frames.push(now - prev);
            prev = now;
            maxBound = Math.max(maxBound, live()?.querySelectorAll('.st-bound').length || 0);
          }
          const shelf = live();
          frames.sort((a, b) => a - b);
          const avg = frames.reduce((s, x) => s + x, 0) / frames.length;
          const p95 = frames[Math.floor(frames.length * 0.95)];
          return { avg: +avg.toFixed(1), p95: +p95.toFixed(1), boundCount: maxBound, scrollTop: Math.round(shelf?.scrollTop || 0) };
        });
        assert.deepEqual(errs, [], `${theme}/${light} (${withPics ? 'bound' : 'plain'}): uncaught page errors`);
        assert.ok(res.scrollTop > 3000, `${theme}/${light}: scrolled through shelf (${res.scrollTop})`);
        return res;
      } finally {
        await ctx.close();
      }
    };

    for (const [theme, light] of [['tacet', 'night'], ['glossa', 'day'], ['mordant', 'night']]) {
      const plain = await measureScroll(theme, light, false);
      const bound = await measureScroll(theme, light, true);
      console.log(`scroll 1500 ${theme}/${light}: plain=${plain.avg}ms(p95=${plain.p95}) vs bound=${bound.avg}ms(p95=${bound.p95}) boundCount=${bound.boundCount}`);
      assert.ok(bound.boundCount >= 2, `${theme}/${light}: bound covers rendered during scroll (${bound.boundCount})`);
      assert.ok(bound.avg <= Math.max(plain.avg * 1.5, plain.avg + 35),
        `${theme}/${light}: bound covers slowed scrolling (plain=${plain.avg}ms, bound=${bound.avg}ms)`);
    }
  });
} finally {
  await browser.close();
  await srv.stop(false);
  fs.rmSync(dir, { recursive: true, force: true });
}
process.exit(runner.finish());
