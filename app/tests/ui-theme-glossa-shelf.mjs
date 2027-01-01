#!/usr/bin/env node
// Glossa Library shelf: double-hairline folio ledge with commentary ticks, rubricated § group
// names, raised sewing bands and contrasting pasted titulus labels on printed standing spines,
// limp terracotta-parchment manuscripts with visible spine stitches, and the vermilion silk
// reading ribbon ONLY on the single volume being read now.
import { authenticateContext, createRunner, createSampleEpub, importEpubApi, launchBrowser, startRealServer } from './ui-harness.mjs';

const runner = createRunner();
const ok = (cond, msg) => { if (!cond) throw new Error(msg); };
const srv = await startRealServer();
const browser = await launchBrowser();

function parseRgb(str) {
  const m = String(str || '').match(/rgba?\(\s*([\d.]+)\s*,\s*([\d.]+)\s*,\s*([\d.]+)(?:\s*,\s*([\d.]+))?\s*\)/);
  return m ? { r: +m[1], g: +m[2], b: +m[3], a: m[4] == null ? 1 : +m[4] } : null;
}
function lum({ r, g, b }) {
  const c = [r, g, b].map(v => { const x = v / 255; return x <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4; });
  return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
}
function contrast(a, b) {
  const la = lum(a), lb = lum(b);
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
}

try {
  for (const [slug, title, author, year] of [
    ['comedy', 'The Divine Comedy', 'Dante Alighieri', '1320'],
    ['essays', 'Emerson, Essays', 'Ralph Waldo Emerson', '1841'],
    ['frankenstein', 'Frankenstein', 'Mary Shelley', '1818'],
    ['leaves', 'Leaves of Grass', 'Walt Whitman', '1855'],
    ['phaedrus', 'Phaedrus', 'Plato', '1720'],
    ['religio', 'Religio Medici', 'Thomas Browne', '1643'],
    ['origin', 'On the Origin of Species', 'Charles Darwin', '1859'],
    ['walden', 'Walden', 'Henry David Thoreau', '1854'],
    ['moby', 'Moby-Dick', 'Herman Melville', '1851'],
    ['heart', 'Heart of Darkness', 'Joseph Conrad', '1899'],
  ]) {
    await importEpubApi(srv.baseUrl, createSampleEpub({ title, author, year }), `${slug}.epub`);
  }
  for (const title of ['The Cost of a Thing', 'The Pond in Winter']) {
    await fetch(`${srv.baseUrl}/api/manuscripts`, {
      method: 'POST',
      headers: { ...srv.headers, 'Content-Type': 'application/json' },
      body: JSON.stringify({ title, kind: 'novel' }),
    });
  }

  const corpusJs = await (await fetch(`${srv.baseUrl}/api/corpus.js`, { headers: srv.headers })).text();
  // Mark 3 books as status:'reading' with different lastOpened dates so we prove ONLY the one being read now wears the ribbon
  const multiReading = corpusJs + `;(() => {
    const works = ALEXANDRIA.works.filter(w => !w.id.startsWith('ms-'));
    if (works[0]) { works[0].status = 'reading'; works[0].progress = 0.25; works[0].lastOpened = '2026-12-30T10:00:00Z'; }
    if (works[1]) { works[1].status = 'reading'; works[1].progress = 0.42; works[1].lastOpened = '2026-12-31T20:00:00Z'; }
    if (works[2]) { works[2].status = 'reading'; works[2].progress = 0.15; works[2].lastOpened = '2026-12-28T08:00:00Z'; }
  })();`;

  const buildBig = (n) => corpusJs + `;(() => {
    const A = ALEXANDRIA, base = A.works.slice(), get = A.get;
    A.works.length = 0;
    const more = Array.from({ length: ${n} }, (_, i) => {
      const s = base[i % base.length];
      return { ...s, id: (s.id.startsWith('ms-') ? 'ms-' : 'w-') + 'big-' + i, title: s.title + ' ' + (i + 1),
        year: 1700 + (i % 240), status: i < 5 ? 'reading' : i % 5 === 0 ? 'read' : 'unread',
        progress: i < 5 ? 0.35 : 0, lastOpened: i === 0 ? '2026-12-31T20:00:00Z' : '2026-12-01T10:00:00Z' };
    });
    A.works.push(...more);
    A.get = (id) => more.find((w) => w.id === id) || get(id);
  })();`;

  const ctx = await browser.newContext({ viewport: { width: 1920, height: 1080 }, reducedMotion: 'reduce' });
  await authenticateContext(ctx, srv);
  const page = await ctx.newPage();

  await runner.check('Glossa row shelf (day & night, 1920x1080 & 1280x800): double-hairline ledge, § rubrics, raised bands, pasted titulus labels, stitched limp manuscripts, single reading ribbon', async () => {
    await page.route(/\/api\/corpus\.js/, r => r.fulfill({ contentType: 'application/javascript', body: multiReading }));
    try {
    for (const light of ['night', 'day']) {
      for (const vp of [{ width: 1920, height: 1080 }, { width: 1280, height: 800 }]) {
        await page.setViewportSize(vp);
        await page.goto(`${srv.baseUrl}/ui/index.html?fresh&nohint&theme=glossa&light=${light}#library`, { waitUntil: 'domcontentloaded' });
        await page.waitForSelector('.st-book');
        await page.evaluate(() => document.fonts.ready);
        await page.waitForTimeout(160);

        const data = await page.evaluate(() => {
          const shelf = document.querySelector('.page.library .shelf.stand');
          const ledge = shelf?.querySelector('.gl-shelf-ledge');
          const hasTop = !!ledge?.querySelector('.gl-ledge-top');
          const hasBot = !!ledge?.querySelector('.gl-ledge-bot');
          const ticksD = ledge?.querySelector('.gl-ledge-ticks')?.getAttribute('d') || '';
          const tickCount = (ticksD.match(/V/g) || []).length;
          const ledgeRect = ledge?.getBoundingClientRect();

          const groups = [...shelf.querySelectorAll('.st-group')].map(g => {
            const bef = getComputedStyle(g, '::before');
            const r = g.getBoundingClientRect();
            return { text: g.textContent.trim(), prefix: bef.content, color: bef.color, top: r.top };
          });

          const printed = [...shelf.querySelectorAll('.st-book:not(.face, .yours, .offered, .unknown, .lib-stack)')].map(b => {
            const span = b.querySelector('.st-spine > span');
            const cs = span ? getComputedStyle(span) : null;
            const bcs = getComputedStyle(b);
            const range = document.createRange();
            if (span) range.selectNodeContents(span);
            const tr = span ? range.getBoundingClientRect() : null;
            const topBand = b.querySelector('.gl-band-top')?.getBoundingClientRect();
            const botBand = b.querySelector('.gl-band-bot')?.getBoundingClientRect();
            return {
              id: b.id,
              bg: cs?.backgroundColor,
              ink: cs?.color,
              bookBg: bcs.backgroundColor,
              hasBands: b.classList.contains('lib-label') || (bcs.backgroundImage.match(/linear-gradient\(/g) || []).length >= 2,
              hitsTop: !!(tr && topBand && tr.top < topBand.bottom + 0.5),
              hitsBot: !!(tr && botBand && tr.bottom > botBand.top - 0.5),
            };
          });

          const mss = [...shelf.querySelectorAll('.st-book.yours')].map(b => {
            const stitches = b.querySelector('.gl-stitches');
            const span = b.querySelector('.st-spine > span');
            const spanBg = span ? getComputedStyle(span).backgroundColor : null;
            return {
              id: b.id,
              hasStitches: !!(stitches && getComputedStyle(stitches).display !== 'none'),
              spanBg,
              bookBg: getComputedStyle(b).backgroundColor,
            };
          });

          const ribbons = [...shelf.querySelectorAll('.gl-ribbon')].map(r => r.closest('.st-book')?.id);

          return {
            overflow: shelf.scrollWidth - shelf.clientWidth,
            hasLedge: !!(ledge && hasTop && hasBot),
            tickCount,
            ledgeBottom: ledgeRect ? ledgeRect.top + ledgeRect.height : 0,
            groups,
            printed,
            mss,
            ribbons,
          };
        });

        const tag = `glossa/${light} ${vp.width}x${vp.height}`;
        ok(data.overflow <= 1, `${tag}: horizontal overflow ${data.overflow}px`);
        ok(data.hasLedge && data.tickCount >= 4, `${tag}: double-hairline ledge with ticks missing (ticks=${data.tickCount})`);
        ok(data.groups.length >= 2, `${tag}: expected group names`);
        for (const g of data.groups) {
          ok(g.prefix.includes('§'), `${tag}: group "${g.text}" missing rubricated § prefix (got ${g.prefix})`);
          const c = parseRgb(g.color);
          ok(c && c.r > c.b * 1.8, `${tag}: group "${g.text}" § must be vermilion rubric, got ${g.color}`);
          ok(g.top >= data.ledgeBottom - 4, `${tag}: group "${g.text}" overlaps ledge`);
        }
        ok(data.printed.length >= 4, `${tag}: expected standing printed spines, got ${data.printed.length}`);
        for (const p of data.printed) {
          const bg = parseRgb(p.bg), ink = parseRgb(p.ink);
          ok(bg && bg.a > 0.9, `${tag} ${p.id}: pasted titulus label must be opaque, got ${p.bg}`);
          ok(p.bg !== p.bookBg, `${tag} ${p.id}: pasted titulus label must contrast with spine leather (${p.bg} vs ${p.bookBg})`);
          ok(ink && contrast(ink, bg) >= 6.5, `${tag} ${p.id}: titulus contrast ${contrast(ink, bg).toFixed(2)} < 6.5`);
          ok(p.hasBands, `${tag} ${p.id}: missing raised sewing bands`);
          ok(!p.hitsTop && !p.hitsBot, `${tag} ${p.id}: spine text hit headband`);
        }
        ok(data.mss.length >= 1, `${tag}: expected manuscripts`);
        for (const m of data.mss) {
          ok(m.hasStitches, `${tag} ${m.id}: manuscript missing stitched spine tackets`);
          const sbg = parseRgb(m.spanBg);
          ok(!sbg || sbg.a === 0, `${tag} ${m.id}: manuscript should not wear pasted leather label, got ${m.spanBg}`);
          const bbg = parseRgb(m.bookBg);
          ok(bbg && bbg.r > bbg.b * 1.9, `${tag} ${m.id}: manuscript should be warm terracotta parchment, got ${m.bookBg}`);
        }
        ok(data.ribbons.length === 1, `${tag}: expected vermilion ribbon on ONLY the one book being read now, got ${JSON.stringify(data.ribbons)}`);
      }
    }
    } finally {
      await page.unroute(/\/api\/corpus\.js/);
    }
  });

  await runner.check('Glossa 1,500 books: quiet per-row double-hairline ledge and at most one reading ribbon across visible rows', async () => {
    const bigBody = buildBig(1500);
    await page.route(/\/api\/corpus\.js/, r => r.fulfill({ contentType: 'application/javascript', body: bigBody }));
    try {
    await page.setViewportSize({ width: 1920, height: 1080 });
    await page.goto(`${srv.baseUrl}/ui/index.html?fresh&nohint&big=1500&theme=glossa&light=night#library`, { waitUntil: 'domcontentloaded' });
    await page.waitForSelector('.st-row .st-book');
    await page.evaluate(() => document.fonts.ready);
    await page.waitForTimeout(160);

    const res = await page.evaluate(() => {
      const shelf = document.querySelector('.page.library .shelf.stand');
      const filled = [...shelf.querySelectorAll('.st-row')].filter(r => r.querySelector('.st-book'));
      const ledges = filled.map(r => !!r.querySelector('.gl-shelf-ledge.is-case'));
      const ribbons = shelf.querySelectorAll('.gl-ribbon').length;
      return { mode: shelf.dataset.mode, overflow: shelf.scrollWidth - shelf.clientWidth, filled: filled.length, ledges, ribbons };
    });
    ok(res.mode === 'case', `expected case mode for 1,500 books, got ${res.mode}`);
    ok(res.overflow <= 1, `1,500 books overflow ${res.overflow}px`);
    ok(res.filled >= 2 && res.ledges.every(Boolean), `every filled row must carry a quiet double-hairline ledge: ${JSON.stringify(res.ledges)}`);
    ok(res.ribbons <= 1, `at most one book may carry the reading ribbon, got ${res.ribbons}`);
    } finally {
      await page.unroute(/\/api\/corpus\.js/);
    }
  });

  await runner.check('Other themes (TACET, Mordant) do not receive Glossa folio ledge or stitches', async () => {
    for (const theme of ['tacet', 'mordant']) {
      await page.goto(`${srv.baseUrl}/ui/index.html?fresh&nohint&theme=${theme}&light=night#library`, { waitUntil: 'domcontentloaded' });
      await page.waitForSelector('.st-book, .m-book');
      const stray = await page.evaluate(() => document.querySelectorAll('.gl-shelf-ledge, .gl-stitches, .gl-hinge').length);
      ok(stray === 0, `${theme} leaked ${stray} Glossa shelf elements`);
    }
  });
} finally {
  await browser.close();
  await srv.stop();
}
process.exit(runner.finish() ? 1 : 0);
