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
          assert.ok(thick.pagesW >= thin.pagesW * 2.2 && thick.pagesW - thin.pagesW >= 10,
            `${theme}/${light}: page edge must clearly show length (thin=${thin.pagesW}px, thick=${thick.pagesW}px)`);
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

  await runner.check('pictured books bind in their own cover colours (old bindings, loud paperbacks, scans) and size to cover aspect ratio with even bands across all ten themes', async () => {
    const svgXml = (w, h, bg, fg, label) =>
      `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}">` +
      `<rect width="${w}" height="${h}" fill="${bg}"/>` +
      `<rect x="${Math.round(w * .14)}" y="${Math.round(h * .14)}" width="${Math.round(w * .72)}" height="${Math.round(h * .72)}" fill="none" stroke="${fg}" stroke-width="6"/>` +
      `<text x="${w / 2}" y="${h / 2}" text-anchor="middle" fill="${fg}" font-size="36" font-family="serif">${label}</text></svg>`;
    const svgs = {
      'w-own-green': svgXml(630, 1000, '#2a4728', '#e5dec8', 'GREEN'),
      'w-own-oxblood': svgXml(800, 1000, '#6e1d16', '#f2e4cc', 'OXBLOOD'),
      'w-own-loud': svgXml(560, 1000, '#ff2a00', '#fff7cc', 'LOUD'),
      'w-own-scan': svgXml(950, 1000, '#f5f2e8', '#22201c', 'SCAN'),
    };
    const pick = pictured.slice(0, 4);
    // Deliberately set an unrelated spineColor (#203860 blue) on w-own-oxblood to prove cover picture edge sampling wins.
    const pairA = [
      { ...pick[0], id: 'w-own-green', workId: 'w-own-green', title: 'Old Green Binding', pages: 410, spineMm: 27, heightMm: 225, spineColor: '#2a4728', status: 'unread', progress: 0,
        cover: { file: 'cover.svg', width: 630, height: 1000 } },
      { ...pick[1], id: 'w-own-oxblood', workId: 'w-own-oxblood', title: 'Wide Oxblood Quarto', pages: 230, spineMm: 16, heightMm: 225, spineColor: '#203860', status: 'unread', progress: 0,
        cover: { file: 'cover.svg', width: 800, height: 1000 } },
    ];
    const pairB = [
      { ...pick[2], id: 'w-own-loud', workId: 'w-own-loud', title: 'Loud Modern Paperback', pages: 310, spineMm: 21, heightMm: 225, spineColor: '#ff2a00', status: 'unread', progress: 0,
        cover: { file: 'cover.svg', width: 560, height: 1000 } },
      { ...pick[3], id: 'w-own-scan', workId: 'w-own-scan', title: 'Square Pale Scan', pages: 760, spineMm: 46, heightMm: 225, spineColor: '#f5f2e8', status: 'unread', progress: 0,
        cover: { file: 'cover.svg', width: 950, height: 1000 } },
    ];
    let activeBody = withWorks(pairA);
    const parseRgb = (str) => {
      const s = String(str || '');
      const srgb = s.match(/color\(\s*srgb\s+([\d.eE+-]+)\s+([\d.eE+-]+)\s+([\d.eE+-]+)/);
      if (srgb) return [+srgb[1], +srgb[2], +srgb[3]];
      const m = s.match(/rgba?\(\s*([\d.]+)\s*[,\s]\s*([\d.]+)\s*[,\s]\s*([\d.]+)/);
      return m ? [+m[1] / 255, +m[2] / 255, +m[3] / 255] : null;
    };
    const satOf = ([r, g, b]) => { const mx = Math.max(r, g, b), mn = Math.min(r, g, b), d = mx - mn, l = (mx + mn) / 2; return d ? (l > .5 ? d / (2 - mx - mn) : d / (mx + mn)) : 0; };
    const lumOf = ([r, g, b]) => { const c = [r, g, b].map(v => v <= .03928 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4); return .2126 * c[0] + .7152 * c[1] + .0722 * c[2]; };

    const ctx = await browser.newContext({ viewport: { width: 1920, height: 1080 }, reducedMotion: 'reduce' });
    await authenticateContext(ctx, srv);
    const page = await ctx.newPage();
    try {
      await page.route('**/api/corpus.js*', r => r.fulfill({ contentType: 'text/javascript; charset=utf-8', body: activeBody }));
      await page.route('**/api/works/w-own-*/cover*', r => {
        const m = r.request().url().match(/\/api\/works\/(w-own-[^/]+)\/cover/);
        const body = m && svgs[m[1]];
        return body ? r.fulfill({ contentType: 'image/svg+xml', body }) : r.continue();
      });

      const inspectPair = async (pair, pairTag, theme, light) => {
        activeBody = withWorks(pair);
        await page.goto(`${srv.baseUrl}/ui/index.html?theme=${theme}&light=${light}&pair=${pairTag}&nohint#library`, { timeout: 30000 });
        await page.waitForSelector(`#book-${pair[1].id} .st-bound-img`);
        await page.waitForFunction((n) => {
          const bounds = [...document.querySelectorAll('.st-bound')];
          const imgs = [...document.querySelectorAll('.st-bound-img')];
          return bounds.length === n && imgs.length === n
            && imgs.every(i => i.complete && i.naturalWidth > 0)
            && bounds.every(b => b.dataset.colorSource === 'picture');
        }, pair.length);
        return page.evaluate(() => [...document.querySelectorAll('.st-book.st-has-pic, .m-book.st-has-pic')].map(book => {
          const board = book.querySelector('.st-bound-board');
          const spine = book.querySelector('.st-bound-spine');
          const img = book.querySelector('.st-bound-img');
          const topBand = img.offsetTop;
          const botBand = board.clientHeight - (img.offsetTop + img.offsetHeight);
          const leftBand = img.offsetLeft;
          const rightBand = board.clientWidth - (img.offsetLeft + img.offsetWidth);
          return { id: book.id, boardBg: getComputedStyle(board).backgroundColor, spineBg: getComputedStyle(spine).backgroundColor, topBand, botBand, leftBand, rightBand };
        }));
      };

      for (const theme of THEMES) {
        for (const light of ['day', 'night']) {
          const rows = [
            ...(await inspectPair(pairA, 'a', theme, light)),
            ...(await inspectPair(pairB, 'b', theme, light)),
          ];
          assert.equal(rows.length, 4, `${theme}/${light}: all 4 varied covers should face out`);
          for (const r of rows) {
            assert.ok(Math.abs(r.topBand - r.leftBand) <= 3.5 && Math.abs(r.botBand - r.rightBand) <= 3.5,
              `${theme}/${light} ${r.id}: uneven cover bands top=${r.topBand} bot=${r.botBand} left=${r.leftBand} right=${r.rightBand}`);
            assert.ok(r.topBand <= 10 && r.leftBand <= 10,
              `${theme}/${light} ${r.id}: overly wide board band (${r.topBand}px / ${r.leftBand}px)`);
          }

          const byId = Object.fromEntries(rows.map(r => [r.id, parseRgb(r.boardBg)]));
          const mono = theme === 'zwischenraum' || theme === 'engine';
          if (mono) {
            for (const [id, rgb] of Object.entries(byId)) {
              const s = satOf(rgb);
              assert.ok(s <= (theme === 'zwischenraum' ? 0.16 : 0.30), `${theme}/${light} ${id}: monochrome range exceeded (sat=${s.toFixed(2)})`);
            }
          } else {
            const [gr, gg, gb] = byId['book-w-own-green'];
            assert.ok(gg > gr && gg > gb, `${theme}/${light}: green cover got non-green board rgb(${[gr, gg, gb].map(v => Math.round(v * 255))})`);
            const [or, og, ob] = byId['book-w-own-oxblood'];
            assert.ok(or > og * 1.25 && or > ob * 1.25, `${theme}/${light}: oxblood cover got non-oxblood board rgb(${[or, og, ob].map(v => Math.round(v * 255))})`);
            const loud = byId['book-w-own-loud'];
            assert.ok(loud[0] > loud[2] * 1.25, `${theme}/${light}: loud paperback lost its hue`);
            assert.ok(satOf(loud) <= (light === 'night' ? 0.45 : 0.56), `${theme}/${light}: loud paperback too saturated (${satOf(loud).toFixed(2)})`);
            if (light === 'night') assert.ok(lumOf(loud) <= 0.14, `${theme}/night: loud paperback board too bright (${lumOf(loud).toFixed(3)})`);
            const scan = byId['book-w-own-scan'];
            assert.ok(lumOf(scan) <= (light === 'night' ? 0.16 : 0.55), `${theme}/${light}: pale scan board too bright (${lumOf(scan).toFixed(3)})`);
          }
        }
      }
    } finally {
      await ctx.close();
    }
  });

  await runner.check('bare face-out covers keep title (1 to 5 lines) and author strictly clear of every ruled frame across all ten themes at 1920x1080 and 1280x800', async () => {
    const titles = [
      { id: 'w-f1', title: 'Fog', author: 'Clara Fenwick' },
      { id: 'w-f2', title: 'Cantos of Bruges', author: 'Sabine Bellini' },
      { id: 'w-f3', title: 'On Cloud Atlases and Salvage Cases', author: 'Theodora of Cyrene' },
      { id: 'w-f4', title: 'A Short History of Northern Fog and Harbour Soundings', author: 'Gaspard De Vries' },
      { id: 'w-f5', title: 'Observations on Coastal Lighthouses, Tides, Barometric Ledgers and Winter Charts', author: 'Balthasar Langston' },
    ];
    const base = realJson.works[0];
    const bareBody = corpusJs + `;(() => {
      const A = ALEXANDRIA, prev = A.get, one = A.works[0], specs = ${JSON.stringify(titles)};
      const list = specs.map((s, i) => ({
        ...one, id: s.id, workId: s.id, title: s.title, short: '', author: s.author, authorSort: s.author,
        cover: null, binding: 'cloth', status: 'unread', progress: 0, year: 1840 + i * 11,
        pages: 220 + i * 60, heightMm: 230, spineMm: 24, spineColor: ['#2b3b4e', '#5a2d28', '#2f4a3c', '#4a3d52', '#6b5335'][i],
      }));
      A.works.splice(0, A.works.length, ...list);
      A.manuscripts.splice(0, A.manuscripts.length);
      const byId = new Map(list.map(w => [w.id, w]));
      A.get = (id) => byId.get(id) || prev(id);
    })();`;
    void base;

    for (const [w, h] of [[1920, 1080], [1280, 800]]) {
      const ctx = await browser.newContext({ viewport: { width: w, height: h }, reducedMotion: 'reduce' });
      await authenticateContext(ctx, srv);
      const page = await ctx.newPage();
      try {
        await page.route('**/api/corpus.js*', r => r.fulfill({ contentType: 'text/javascript; charset=utf-8', body: bareBody }));
        await page.route('**/api/state', r => r.fulfill({ json: { state: {} } }));
        for (const theme of THEMES) {
          await page.goto(`${srv.baseUrl}/ui/index.html?fresh&nohint&theme=${theme}&light=day#library`, { waitUntil: 'load', timeout: 30000 });
          await page.waitForSelector('.st-book.face:not(.st-has-pic), .m-book.face:not(.st-has-pic)');
          await page.evaluate(() => document.fonts.ready);
          // Test every book with both data-board="stamp" and data-board="series" as well as its natural board.
          for (const forceBoard of [null, 'stamp', 'series']) {
            const bad = await page.evaluate((fb) => {
              const issues = [];
              const parsePx = (v) => { const n = parseFloat(v); return Number.isFinite(n) ? n : 0; };
              for (const b of document.querySelectorAll('.st-book.face:not(.st-has-pic), .m-book.face:not(.st-has-pic)')) {
                if (fb) b.dataset.board = fb;
                const turned = b.style.transform;
                if (/rotate|skew/.test(turned)) b.style.transform = turned.replace(/rotate\([^)]*\)|skewX\([^)]*\)/g, '');
                const br = b.getBoundingClientRect();
                if (!br.width || !br.height) { b.style.transform = turned; continue; }

                // Collect inner boundary of every visible frame rule on this cover (element frames + ::before/::after frames).
                let frameTop = br.top, frameBot = br.bottom, frameLeft = br.left, frameRight = br.right;
                for (const sel of ['.t-score-frame', '.gl-rings', '.fs-neat-cover', '.sv-frame', '.hb-cover-rule', '.lg-leaf']) {
                  const f = b.querySelector(sel);
                  if (!f || getComputedStyle(f).display === 'none') continue;
                  const cs = getComputedStyle(f), fr = f.getBoundingClientRect();
                  const off = parsePx(cs.outlineOffset), ow = cs.outlineStyle !== 'none' ? parsePx(cs.outlineWidth) : 0;
                  const innerExtra = off < 0 ? Math.abs(off) + ow : 0;
                  frameTop = Math.max(frameTop, fr.top + parsePx(cs.borderTopWidth) + innerExtra);
                  frameBot = Math.min(frameBot, fr.bottom - parsePx(cs.borderBottomWidth) - innerExtra);
                  frameLeft = Math.max(frameLeft, fr.left + parsePx(cs.borderLeftWidth) + innerExtra);
                  frameRight = Math.min(frameRight, fr.right - parsePx(cs.borderRightWidth) - innerExtra);
                }
                for (const pseudo of ['::before', '::after']) {
                  const cs = getComputedStyle(b, pseudo);
                  if (!cs || cs.content === 'none' || cs.display === 'none') continue;
                  const bt = parsePx(cs.borderTopWidth), bb = parsePx(cs.borderBottomWidth), bl = parsePx(cs.borderLeftWidth), brw = parsePx(cs.borderRightWidth);
                  if (!bt && !bb && !bl && !brw) continue;
                  const top = parsePx(cs.top), bot = parsePx(cs.bottom), left = parsePx(cs.left), right = parsePx(cs.right);
                  const off = parsePx(cs.outlineOffset), ow = cs.outlineStyle !== 'none' ? parsePx(cs.outlineWidth) : 0;
                  const innerExtra = off < 0 ? Math.abs(off) + ow : 0;
                  const bgBand = b.dataset.board === 'series' && pseudo === '::before' ? parsePx(cs.backgroundSize.split(/\s+/)[1]) : 0;
                  if (bt) frameTop = Math.max(frameTop, br.top + top + bt + innerExtra + bgBand);
                  if (bb) frameBot = Math.min(frameBot, br.bottom - bot - bb - innerExtra);
                  if (bl) frameLeft = Math.max(frameLeft, br.left + left + bl + innerExtra);
                  if (brw) frameRight = Math.min(frameRight, br.right - right - brw - innerExtra);
                }

                for (const [who, el] of [['title', b.querySelector('.st-title, .m-title')], ['author', b.querySelector('.st-author, .m-author')]]) {
                  if (!el || !el.textContent.trim()) continue;
                  const range = document.createRange();
                  range.selectNodeContents(el);
                  const rects = [...range.getClientRects()].filter(q => q.width > 0.5 && q.height > 0.5);
                  if (!rects.length) continue;
                  const top = Math.min(...rects.map(q => q.top));
                  const bot = Math.max(...rects.map(q => q.bottom));
                  const left = Math.min(...rects.map(q => q.left));
                  const right = Math.max(...rects.map(q => q.right));
                  if (top < frameTop + 2) issues.push(`${b.id} (${b.dataset.board || 'plain'}) ${who} top ${Math.round(top - br.top)} <= frame ${Math.round(frameTop - br.top)}`);
                  if (bot > frameBot - 2) issues.push(`${b.id} (${b.dataset.board || 'plain'}) ${who} bot ${Math.round(bot - br.top)} >= frame ${Math.round(frameBot - br.top)}`);
                  if (left < frameLeft + 2) issues.push(`${b.id} (${b.dataset.board || 'plain'}) ${who} left ${Math.round(left - br.left)} <= frame ${Math.round(frameLeft - br.left)}`);
                  if (right > frameRight - 2) issues.push(`${b.id} (${b.dataset.board || 'plain'}) ${who} right ${Math.round(right - br.left)} >= frame ${Math.round(frameRight - br.left)}`);
                }
                b.style.transform = turned;
              }
              return issues;
            }, forceBoard);
            assert.deepEqual(bad, [], `${theme} ${w}x${h} (board=${forceBoard || 'auto'}): words crossed frame`);
          }
        }
      } finally {
        await ctx.close();
      }
    }
  });

  await runner.check('colour precedence: person-chosen spine colour wins over sampled picture colour (shelf, facing pile, reload, day & night), and unsampleable pictures fall back to theme dye', async () => {
    const parseRgb = (str) => {
      const s = String(str || '');
      const srgb = s.match(/color\(\s*srgb\s+([\d.eE+-]+)\s+([\d.eE+-]+)\s+([\d.eE+-]+)/);
      if (srgb) return [+srgb[1] * 255, +srgb[2] * 255, +srgb[3] * 255];
      const m = s.match(/rgba?\(\s*([\d.]+)\s*[,\s]\s*([\d.]+)\s*[,\s]\s*([\d.]+)/);
      return m ? [+m[1], +m[2], +m[3]] : null;
    };
    const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
    // Pick a real pictured seed book (prefer The Divine Comedy, else first pictured)
    const target = pictured.find(w => /divine-comedy/i.test(w.id)) || pictured[0];
    const wid = target.id;

    const ctx = await browser.newContext({ viewport: { width: 1920, height: 1080 }, reducedMotion: 'reduce' });
    await authenticateContext(ctx, srv);
    const page = await ctx.newPage();
    try {
      // Ensure target stands face-out on the 10-book shelf by marking it reading (without touching spineColor).
      await fetch(`${srv.baseUrl}/api/works/${encodeURIComponent(wid)}`, {
        method: 'PATCH',
        headers: { ...srv.headers, 'Content-Type': 'application/json' },
        body: JSON.stringify({ status: 'reading' }),
      });

      // 1. Before choosing a colour: open the shelf in Mordant day and record the picture-sampled binding colour.
      await page.goto(`${srv.baseUrl}/ui/index.html?fresh&nohint&theme=mordant&light=day#library`, { timeout: 30000 });
      await page.waitForSelector(`#book-${wid}.face .st-bound-img`);
      await page.waitForFunction((id) => {
        const img = document.querySelector(`#book-${id} .st-bound-img`);
        const b = document.querySelector(`#book-${id} .st-bound`);
        return img && img.complete && img.naturalWidth > 0 && b && b.dataset.colorSource === 'picture';
      }, wid);
      const beforeShelf = await page.evaluate((id) => ({
        board: getComputedStyle(document.querySelector(`#book-${id} .st-bound-board`)).backgroundColor,
        source: document.querySelector(`#book-${id} .st-bound`).dataset.colorSource,
      }), wid);
      assert.equal(beforeShelf.source, 'picture', 'Unedited pictured book should bind from sampled picture');

      // 2. Open Edit details -> Spine -> choose a swatch contrasting with the sampled colour (exact review flow).
      await page.goto(`${srv.baseUrl}/ui/index.html?theme=mordant&light=day&nohint#library/${wid}/details`, { timeout: 30000 });
      await page.waitForSelector('button.bs-edit-btn');
      await page.locator('button.bs-edit-btn').first().click();
      await page.waitForSelector('.det-cloth button[role="radio"]');
      const beforeRgb = parseRgb(beforeShelf.board);
      const wantName = beforeRgb && beforeRgb[1] > beforeRgb[0] && beforeRgb[1] > beforeRgb[2] ? 'Oxblood' : 'Moss';
      const swatch = page.locator(`.det-cloth button[aria-label="${wantName}"], .det-cloth button[title="${wantName}"]`).first();
      const chosenBtn = (await swatch.count()) ? swatch : page.locator('.det-cloth button[role="radio"]').last();
      const chosenHex = await chosenBtn.getAttribute('data-id');
      await Promise.all([
        page.waitForResponse(r => r.url().includes(`/api/works/${encodeURIComponent(wid)}`) && r.request().method() === 'PATCH' && r.ok()),
        chosenBtn.click(),
      ]);

      // Helper to read face-out shelf bound board colour & source
      const checkShelf = async (theme, light, stage) => {
        await page.goto(`${srv.baseUrl}/ui/index.html?theme=${theme}&light=${light}&nohint#library`, { timeout: 30000 });
        await page.waitForSelector(`#book-${wid}.face .st-bound-img`);
        await page.waitForTimeout(200);
        const res = await page.evaluate((id) => {
          const shelfBound = document.querySelector(`#book-${id} .st-bound`);
          const shelfBoard = document.querySelector(`#book-${id} .st-bound-board`);
          const w = window.ALEXANDRIA?.get?.(id);
          return {
            edited: Boolean(w?.spineColorEdited),
            spineColor: w?.spineColor || '',
            source: shelfBound?.dataset.colorSource || null,
            bg: shelfBoard ? getComputedStyle(shelfBoard).backgroundColor : null,
          };
        }, wid);
        assert.equal(res.edited, true, `${stage} ${theme}/${light}: spineColorEdited must be true`);
        assert.equal(res.spineColor.toLowerCase(), chosenHex.toLowerCase(), `${stage} ${theme}/${light}: spineColor mismatch`);
        assert.equal(res.source, 'chosen', `${stage} ${theme}/${light}: shelf face must use chosen colour, got ${res.source}`);
        const rgb = parseRgb(res.bg);
        assert.ok(rgb, `${stage} ${theme}/${light}: shelf board colour readable`);
        if (light === 'day' && theme === 'mordant') {
          assert.ok(dist(rgb, beforeRgb) >= 14,
            `${stage} ${theme}/${light}: chosen colour (${res.bg}) did not override sampled picture colour (${beforeShelf.board})`);
        }
      };

      // Check immediately (without reload) on shelf, day & night, Mordant & Legenda
      await checkShelf('mordant', 'day', 'before-reload');
      await checkShelf('legenda', 'night', 'before-reload');

      // Check after full reload on shelf, day & night, Mordant & Legenda
      await page.reload({ waitUntil: 'load', timeout: 30000 });
      await checkShelf('mordant', 'day', 'after-reload');
      await checkShelf('mordant', 'night', 'after-reload');
      await checkShelf('legenda', 'day', 'after-reload');
      await checkShelf('legenda', 'night', 'after-reload');

      // Check facing pile (few books -> faces mode) with real reloaded corpus: target stands face-out in facing pile
      const reloadedCorpus = await (await fetch(srv.baseUrl + '/api/corpus.js', { headers: srv.headers })).text();
      const pileBody = reloadedCorpus + `;(() => {
        const A = ALEXANDRIA, keep = A.works.filter(w => w.id === ${JSON.stringify(wid)} || (w.cover && w.id !== ${JSON.stringify(wid)})).slice(0, 3);
        A.works.splice(0, A.works.length, ...keep);
        if (A.reindex) A.reindex();
      })();`;
      await page.route('**/api/corpus.js*', r => r.fulfill({ contentType: 'text/javascript; charset=utf-8', body: pileBody }));
      for (const [theme, light] of [['mordant', 'day'], ['mordant', 'night'], ['legenda', 'day'], ['legenda', 'night']]) {
        await page.goto(`${srv.baseUrl}/ui/index.html?theme=${theme}&light=${light}&nohint#library`, { timeout: 30000 });
        await page.waitForSelector(`#book-${wid}.face .st-bound-img`);
        await page.waitForTimeout(180);
        const pile = await page.evaluate((id) => {
          const b = document.querySelector(`#book-${id} .st-bound`);
          const board = document.querySelector(`#book-${id} .st-bound-board`);
          return { source: b?.dataset.colorSource || null, bg: board ? getComputedStyle(board).backgroundColor : null };
        }, wid);
        assert.equal(pile.source, 'chosen', `facing-pile ${theme}/${light}: chosen colour must win on face-out shelf book`);
        if (theme === 'mordant' && light === 'day') {
          assert.ok(dist(parseRgb(pile.bg), beforeRgb) >= 14,
            `facing-pile ${theme}/${light}: chosen colour (${pile.bg}) did not override sampled picture colour (${beforeShelf.board})`);
        }
      }
      await page.unroute('**/api/corpus.js*');

      // 2b. Reopen Edit details -> "As it came" is still available and returns the volume to reading its cover picture colour
      // (and once known, reloading paints with data-color-source="picture" immediately without flashing theme dye).
      await page.goto(`${srv.baseUrl}/ui/index.html?theme=mordant&light=day&nohint#library/${wid}/details`, { timeout: 30000 });
      await page.waitForSelector('button.bs-edit-btn');
      await page.locator('button.bs-edit-btn').first().click();
      await page.waitForSelector('.det-cloth button[aria-label="As it came"]');
      await Promise.all([
        page.waitForResponse(r => r.url().includes(`/api/works/${encodeURIComponent(wid)}`) && r.request().method() === 'PATCH' && r.ok()),
        page.locator('.det-cloth button[aria-label="As it came"]').click(),
      ]);
      assert.equal(await page.locator('.det-cloth button[aria-label="As it came"]').getAttribute('aria-checked'), 'true',
        'As it came must be marked checked after resetting');
      await page.goto(`${srv.baseUrl}/ui/index.html?theme=mordant&light=day&nohint#library`, { timeout: 30000 });
      await page.waitForSelector(`#book-${wid}.face .st-bound`);
      const afterReset = await page.evaluate((id) => {
        const b = document.querySelector(`#book-${id} .st-bound`);
        const board = document.querySelector(`#book-${id} .st-bound-board`);
        return {
          edited: Boolean(window.ALEXANDRIA?.get?.(id)?.spineColorEdited),
          source: b?.dataset.colorSource || null,
          bg: board ? getComputedStyle(board).backgroundColor : null,
        };
      }, wid);
      assert.equal(afterReset.edited, false, 'As it came must clear spineColorEdited');
      assert.equal(afterReset.source, 'picture', 'known cover must paint from cached picture colour immediately after reset (no theme flash)');
      assert.equal(afterReset.bg, beforeShelf.board, `As it came must restore sampled picture board colour (${afterReset.bg} vs ${beforeShelf.board})`);

      // 3. Tier 3 fallback: unsampleable (fully transparent) cover picture with no user choice falls back to theme dye.
      const clearSvg = '<svg xmlns="http://www.w3.org/2000/svg" width="600" height="900" viewBox="0 0 600 900"></svg>';
      const tier3Work = [{
        ...target, id: 'w-clear-pic', workId: 'w-clear-pic', title: 'Transparent Plate', pages: 240,
        spineMm: 18, heightMm: 225, spineColor: '#203860', spineColorEdited: false, status: 'unread', progress: 0,
        cover: { file: 'cover.svg', width: 600, height: 900 },
      }];
      await page.route('**/api/corpus.js*', r => r.fulfill({ contentType: 'text/javascript; charset=utf-8', body: withWorks(tier3Work) }));
      await page.route('**/api/works/w-clear-pic/cover*', r => r.fulfill({ contentType: 'image/svg+xml', body: clearSvg }));
      const dyeBgs = {};
      for (const theme of ['legenda', 'fairsheet']) {
        await page.goto(`${srv.baseUrl}/ui/index.html?theme=${theme}&light=day&nohint#library`, { timeout: 30000 });
        await page.waitForSelector('#book-w-clear-pic.face .st-bound-img');
        await page.waitForTimeout(200);
        const info = await page.evaluate(() => ({
          source: document.querySelector('#book-w-clear-pic .st-bound')?.dataset.colorSource || null,
          bg: getComputedStyle(document.querySelector('#book-w-clear-pic .st-bound-board')).backgroundColor,
        }));
        assert.equal(info.source, 'theme', `${theme}: unsampleable transparent picture must fall back to theme dye`);
        dyeBgs[theme] = parseRgb(info.bg);
      }
      assert.ok(dist(dyeBgs.legenda, dyeBgs.fairsheet) >= 8,
        `Tier 3 theme dye fallback must reflect each theme's own dye (legenda=${dyeBgs.legenda}, fairsheet=${dyeBgs.fairsheet})`);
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
        if (theme === 'mordant') {
          await page.waitForFunction(() => !document.querySelector('.m-shelf [data-dry]'), null, { timeout: 15000 }).catch(() => {});
        }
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
