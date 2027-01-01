#!/usr/bin/env node
// Glossa Library shelf: double-hairline folio ledge with commentary ticks, rubricated § group
// names, raised sewing bands and bounded pasted titulus labels (strictly inside and shorter than
// the spine for 1-, 2-, and 3-line titles, falling back cleanly to calfskin when too long),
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
  const multiReading = corpusJs + `;(() => {
    const works = ALEXANDRIA.works.filter(w => !w.id.startsWith('ms-'));
    if (works[0]) { works[0].status = 'reading'; works[0].progress = 0.25; works[0].lastOpened = '2026-12-30T10:00:00Z'; }
    if (works[1]) { works[1].status = 'reading'; works[1].progress = 0.42; works[1].lastOpened = '2026-12-31T20:00:00Z'; }
    if (works[2]) { works[2].status = 'reading'; works[2].progress = 0.15; works[2].lastOpened = '2026-12-28T08:00:00Z'; }
  })();`;

  const LONG_TITLES = [
    'Phaedrus',
    'Leaves of Grass',
    'The Divine Comedy',
    'A Treatise on Critical Palimpsests and Marginalia of the Northern Provinces',
    'Notes Toward Admiralty Customs Ledgers',
    'On the Origin of Species by Means of Natural Selection, or the Preservation of Favoured Races',
    'The Book of Metallurgical Bloomeries and Coastal Foundries in Winter',
    'Observations on Modern Coastal Gardening and Winter Lighthouses Along the Estuary',
    'Dialogues on Mnemonic Florilegia',
    'An Account of the Voyages Undertaken for Making Discoveries in the Southern Hemisphere',
  ];
  const buildShelf = (n) => corpusJs + `;(() => {
    const A = ALEXANDRIA, base = A.works.slice(), get = A.get, titles = ${JSON.stringify(LONG_TITLES)};
    A.works.length = 0;
    const more = Array.from({ length: ${n} }, (_, i) => {
      const s = base[i % base.length];
      const mine = s.id.startsWith('ms-');
      return { ...s, id: (mine ? 'ms-' : 'w-') + 'g-' + i,
        title: mine ? s.title : titles[i % titles.length],
        spineMm: 14 + (i * 7) % 24, heightMm: 185 + (i * 11) % 60,
        year: 1700 + (i % 240), status: i < 5 ? 'reading' : i % 5 === 0 ? 'read' : 'unread',
        progress: i < 5 ? 0.35 : 0, lastOpened: i === 0 ? '2026-12-31T20:00:00Z' : '2026-12-01T10:00:00Z' };
    });
    A.works.push(...more);
    A.get = (id) => more.find((w) => w.id === id) || get(id);
  })();`;

  const ctx = await browser.newContext({ viewport: { width: 1920, height: 1080 }, reducedMotion: 'reduce' });
  await authenticateContext(ctx, srv);
  const page = await ctx.newPage();

  const checkLabels = (page) => page.evaluate(() => {
    const shelf = document.querySelector('.page.library .shelf.stand');
    const plated = [], unplated = [], bad = [];
    for (const b of shelf.querySelectorAll('.st-book:not(.face, .yours, .offered, .unknown, .lib-stack)')) {
      const turned = b.style.transform;
      if (/rotate|skew/.test(turned)) b.style.transform = turned.replace(/rotate\([^)]*\)|skewX\([^)]*\)/g, '');
      const br = b.getBoundingClientRect();
      const span = b.querySelector('.st-spine > span');
      const sr = span?.getBoundingClientRect();
      const cs = span ? getComputedStyle(span) : null;
      const bcs = getComputedStyle(b);
      const isPlated = b.classList.contains('gl-plated');
      const label = (span?.textContent || '').trim().slice(0, 34);
      const hasBands = b.classList.contains('lib-label') || (bcs.backgroundImage.match(/linear-gradient\(/g) || []).length >= 2;
      if (!hasBands) bad.push(`missing raised sewing bands on "${label}"`);
      if (isPlated && sr && br.width && br.height) {
        const marginL = sr.left - br.left;
        const marginR = br.right - sr.right;
        const ratioH = sr.height / br.height;
        plated.push({ id: b.id, label, bg: cs.backgroundColor, ink: cs.color, bookBg: bcs.backgroundColor, marginL, marginR, ratioH });
        if (marginL < 1.2 || marginR < 1.2) {
          bad.push(`titulus overflows spine horizontally on "${label}" (L=${marginL.toFixed(1)}, R=${marginR.toFixed(1)}, lblW=${sr.width.toFixed(1)}, bookW=${br.width.toFixed(1)})`);
        }
        if (ratioH > 0.68) {
          bad.push(`titulus too tall on "${label}" (${(ratioH * 100).toFixed(0)}% of spine height)`);
        }
        const topBand = b.querySelector('.gl-band-top')?.getBoundingClientRect();
        const botBand = b.querySelector('.gl-band-bot')?.getBoundingClientRect();
        if (topBand && sr.top < topBand.bottom + 0.5) bad.push(`titulus meets top headband on "${label}"`);
        if (botBand && sr.bottom > botBand.top - 0.5) bad.push(`titulus meets bottom headband on "${label}"`);
      } else if (!isPlated && sr && br.width && br.height) {
        unplated.push({ id: b.id, label, ink: bcs.color, bookBg: bcs.backgroundColor });
      }
      b.style.transform = turned;
    }
    return { overflow: shelf.scrollWidth - shelf.clientWidth, plated, unplated, bad };
  });

  await runner.check('Glossa row shelf (day & night, 1920x1080 & 1280x800): double-hairline ledge, § rubrics, raised bands, bounded titulus labels, stitched limp manuscripts, single reading ribbon', async () => {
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
              return { text: g.textContent.trim(), prefix: bef.content, color: bef.color, top: g.getBoundingClientRect().top };
            });
            const mss = [...shelf.querySelectorAll('.st-book.yours')].map(b => {
              const stitches = b.querySelector('.gl-stitches');
              const span = b.querySelector('.st-spine > span');
              return {
                id: b.id,
                hasStitches: !!(stitches && getComputedStyle(stitches).display !== 'none'),
                spanBg: span ? getComputedStyle(span).backgroundColor : null,
                bookBg: getComputedStyle(b).backgroundColor,
              };
            });
            const ribbons = [...shelf.querySelectorAll('.gl-ribbon')].map(r => r.closest('.st-book')?.id);
            return { hasLedge: !!(ledge && hasTop && hasBot), tickCount, ledgeBottom: ledgeRect ? ledgeRect.top + ledgeRect.height : 0, groups, mss, ribbons };
          });

          const labels = await checkLabels(page);
          const tag = `glossa/${light} ${vp.width}x${vp.height}`;
          ok(labels.overflow <= 1, `${tag}: horizontal overflow ${labels.overflow}px`);
          ok(!labels.bad.length, `${tag}: ${labels.bad.slice(0, 4).join('; ')}`);
          ok(data.hasLedge && data.tickCount >= 4, `${tag}: double-hairline ledge with ticks missing`);
          ok(data.groups.length >= 2, `${tag}: expected group names`);
          for (const g of data.groups) {
            ok(g.prefix.includes('§'), `${tag}: group "${g.text}" missing rubricated § prefix`);
            const c = parseRgb(g.color);
            ok(c && c.r > c.b * 1.8, `${tag}: group "${g.text}" § must be vermilion rubric, got ${g.color}`);
            ok(g.top >= data.ledgeBottom - 4, `${tag}: group "${g.text}" overlaps ledge`);
          }
          ok(labels.plated.length >= 4, `${tag}: expected pasted titulus labels on classics, got ${labels.plated.length}`);
          for (const p of labels.plated) {
            const bg = parseRgb(p.bg), ink = parseRgb(p.ink);
            ok(bg && bg.a > 0.9 && p.bg !== p.bookBg, `${tag} ${p.id}: pasted titulus must contrast with spine leather`);
            ok(ink && contrast(ink, bg) >= 6.5, `${tag} ${p.id}: titulus contrast ${contrast(ink, bg).toFixed(2)} < 6.5`);
          }
          ok(data.mss.length >= 1, `${tag}: expected manuscripts`);
          for (const m of data.mss) {
            ok(m.hasStitches, `${tag} ${m.id}: manuscript missing stitched spine tackets`);
            const sbg = parseRgb(m.spanBg);
            ok(!sbg || sbg.a === 0, `${tag} ${m.id}: manuscript must not wear pasted leather label`);
            const bbg = parseRgb(m.bookBg);
            ok(bbg && bbg.r > bbg.b * 1.9, `${tag} ${m.id}: manuscript should be warm terracotta parchment`);
          }
          ok(data.ribbons.length === 1, `${tag}: expected vermilion ribbon on ONLY the one book being read now, got ${JSON.stringify(data.ribbons)}`);
        }
      }
    } finally {
      await page.unroute(/\/api\/corpus\.js/);
    }
  });

  await runner.check('Glossa 40 & 500 books with 1-, 2-, and 3-line long titles: every titulus stays inside and shorter than its spine; long titles sit cleanly on calfskin; quiet per-row ledges and at most one reading ribbon', async () => {
    for (const [count, vp, light] of [
      [40, { width: 1920, height: 1080 }, 'day'],
      [40, { width: 1280, height: 800 }, 'night'],
      [500, { width: 1920, height: 1080 }, 'night'],
    ]) {
      const body = buildShelf(count);
      await page.route(/\/api\/corpus\.js/, r => r.fulfill({ contentType: 'application/javascript', body }));
      try {
        await page.setViewportSize(vp);
        await page.goto(`${srv.baseUrl}/ui/index.html?fresh&nohint&n=${count}&theme=glossa&light=${light}#library`, { waitUntil: 'domcontentloaded' });
        await page.waitForSelector('.st-row .st-book');
        await page.evaluate(() => document.fonts.ready);
        await page.waitForTimeout(160);

        const labels = await checkLabels(page);
        const rows = await page.evaluate(() => {
          const shelf = document.querySelector('.page.library .shelf.stand');
          const filled = [...shelf.querySelectorAll('.st-row')].filter(r => r.querySelector('.st-book'));
          return {
            ledges: filled.map(r => !!r.querySelector('.gl-shelf-ledge.is-case')),
            ribbons: shelf.querySelectorAll('.gl-ribbon').length,
          };
        });
        const tag = `glossa/${light} ${count}books ${vp.width}x${vp.height}`;
        ok(labels.overflow <= 1, `${tag}: overflow ${labels.overflow}px`);
        ok(!labels.bad.length, `${tag}: ${labels.bad.slice(0, 5).join('; ')}`);
        ok(labels.plated.length >= 2, `${tag}: short/medium titles should wear pasted titulus labels`);
        ok(labels.unplated.length >= 2, `${tag}: long 3-line titles should fall back cleanly to calfskin spine`);
        for (const u of labels.unplated) {
          const bg = parseRgb(u.bookBg), ink = parseRgb(u.ink);
          ok(ink && bg && contrast(ink, bg) >= 6.0, `${tag} unplated "${u.label}": leather ink contrast ${contrast(ink, bg).toFixed(2)} < 6.0`);
        }
        ok(rows.ledges.length >= 2 && rows.ledges.every(Boolean), `${tag}: quiet double-hairline ledge missing`);
        ok(rows.ribbons <= 1, `${tag}: at most one reading ribbon allowed, got ${rows.ribbons}`);
      } finally {
        await page.unroute(/\/api\/corpus\.js/);
      }
    }
  });

  await runner.check('Other themes (TACET, Mordant) do not receive Glossa folio ledge or stitches', async () => {
    for (const theme of ['tacet', 'mordant']) {
      await page.goto(`${srv.baseUrl}/ui/index.html?fresh&nohint&theme=${theme}&light=night#library`, { waitUntil: 'domcontentloaded' });
      await page.waitForSelector('.st-book, .m-book');
      const stray = await page.evaluate(() => document.querySelectorAll('.gl-shelf-ledge, .gl-stitches, .gl-hinge, .gl-plated').length);
      ok(stray === 0, `${theme} leaked ${stray} Glossa shelf elements`);
    }
  });
} finally {
  await browser.close();
  await srv.stop();
}
process.exit(runner.finish() ? 1 : 0);
