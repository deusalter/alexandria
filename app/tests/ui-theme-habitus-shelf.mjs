#!/usr/bin/env node
// Habitus Library shelf: engraved archival millimeter specimen ruler, botanical cabinet buckram
// spines with taped cream collector's specimen slips carrying the book's year horizontally strictly
// in free space >= 8 px below the drawn last letter after fonts load (and NO slip when a book has
// no year or no free room), oxblood herbarium-portfolio manuscripts with paired natural-linen ribbon
// ties strictly clear of titles, across 5, 40, and 500 books in all sort orders, day & night,
// 1920x1080 and 1280x800.
import { authenticateContext, createRunner, createSampleEpub, importEpubApi, launchBrowser, startRealServer } from './ui-harness.mjs';

const runner = createRunner();
const ok = (cond, msg) => { if (!cond) throw new Error(msg); };
const srv = await startRealServer();
const browser = await launchBrowser();

function parseRgb(str) {
  const s = String(str || '');
  const srgb = s.match(/color\(\s*srgb\s+([\d.eE+-]+)\s+([\d.eE+-]+)\s+([\d.eE+-]+)/);
  if (srgb) return { r: +srgb[1] * 255, g: +srgb[2] * 255, b: +srgb[3] * 255, a: 1 };
  const m = s.match(/rgba?\(\s*([\d.]+)\s*[,\s]\s*([\d.]+)\s*[,\s]\s*([\d.]+)(?:\s*[,/]\s*([\d.]+))?\s*\)/);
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
    ['phaedrus', 'Phaedrus', 'Plato', ''],
    ['religio', 'Religio Medici', 'Thomas Browne', '1643'],
    ['origin', 'On the Origin of Species', 'Charles Darwin', '1859'],
    ['walden', 'Walden', 'Henry David Thoreau', '1854'],
    ['moby', 'Moby-Dick', 'Herman Melville', '1851'],
    ['heart', 'Heart of Darkness', 'Joseph Conrad', '1899'],
  ]) {
    await importEpubApi(srv.baseUrl, createSampleEpub({ title, author, year }), `${slug}.epub`);
  }
  for (const title of ['The Cost of a Thing', 'The Pond in Winter', 'On Keeping a Cold Room', 'The Barometric Ledger']) {
    await fetch(`${srv.baseUrl}/api/manuscripts`, {
      method: 'POST',
      headers: { ...srv.headers, 'Content-Type': 'application/json' },
      body: JSON.stringify({ title, kind: 'novel' }),
    });
  }

  const corpusJs = await (await fetch(`${srv.baseUrl}/api/corpus.js`, { headers: srv.headers })).text();
  // Realistic publication years and spine thicknesses for the 10 sample books (leaving Phaedrus explicitly yearless)
  const META = {
    'The Divine Comedy': { year: 1320, spineMm: 30, heightMm: 230 },
    'Emerson, Essays': { year: 1841, spineMm: 24, heightMm: 215 },
    'Frankenstein': { year: 1818, spineMm: 22, heightMm: 218 },
    'Leaves of Grass': { year: 1855, spineMm: 28, heightMm: 235 },
    'Phaedrus': { year: null, spineMm: 18, heightMm: 195 },
    'Religio Medici': { year: 1643, spineMm: 20, heightMm: 205 },
    'On the Origin of Species': { year: 1859, spineMm: 34, heightMm: 225 },
    'Walden': { year: 1854, spineMm: 26, heightMm: 220 },
    'Moby-Dick': { year: 1851, spineMm: 36, heightMm: 238 },
    'Heart of Darkness': { year: 1899, spineMm: 18, heightMm: 200 },
  };
  const rowCorpus = corpusJs + `;(() => {
    const meta = ${JSON.stringify(META)};
    for (const w of ALEXANDRIA.works) {
      if (Object.prototype.hasOwnProperty.call(meta, w.title)) Object.assign(w, meta[w.title]);
    }
  })();`;
  const STRESS_TITLES = [
    'Cantos of Aarhus',
    'On Isotherms and Glaciers',
    'The Mercantile Registries',
    'On Metallurgical Crucibles',
    'On Illuminated Stemma',
    'The Measure of Trigonometric Portolans',
    'Observations on Modern Coastal Gardening and Winter Lighthouses Along the Estuary',
    'On Attentive Inferences',
    'Woodland Canopies',
    'Phaedrus',
    'Moby-Dick',
    'Walden',
  ];
  const buildShelf = (n) => corpusJs + `;(() => {
    const A = ALEXANDRIA, base = A.works.slice(), titles = ${JSON.stringify(STRESS_TITLES)};
    const more = Array.from({ length: ${n} }, (_, i) => {
      const s = base[i % base.length];
      const mine = s.id.startsWith('ms-');
      return { ...s, id: (mine ? 'ms-' : 'w-') + 'hb-' + i,
        title: mine ? s.title : titles[i % titles.length],
        author: mine ? s.author : ('Author ' + String.fromCharCode(65 + (i % 26)) + ' ' + i),
        authorSort: mine ? s.authorSort : (String.fromCharCode(65 + (i % 26)) + ' ' + i),
        spineMm: 16 + (i * 7) % 24, heightMm: 180 + (i * 11) % 62,
        year: i % 5 === 0 ? null : (1480 + (i * 19) % 520),
        acquired: '2026-0' + ((i % 9) + 1) + '-15',
        annotationCount: (i * 13) % 40,
        status: i === 0 ? 'reading' : i % 5 === 0 ? 'read' : 'unread',
        progress: i === 0 ? 0.35 : 0 };
    });
    A.works.splice(0, A.works.length, ...more);
    if (A.reindex) A.reindex();
  })();`;

  const ctx = await browser.newContext({ viewport: { width: 1920, height: 1080 }, reducedMotion: 'reduce' });
  await authenticateContext(ctx, srv);
  const page = await ctx.newPage();

  const checkSpines = (page) => page.evaluate(() => {
    const shelf = document.querySelector('.page.library .shelf.stand');
    const slips = [], bad = [];
    for (const b of shelf.querySelectorAll('.st-book:not(.face, .offered, .unknown, .lib-stack)')) {
      const turned = b.style.transform;
      if (/rotate|skew/.test(turned)) b.style.transform = turned.replace(/rotate\([^)]*\)|skewX\([^)]*\)/g, '');
      const br = b.getBoundingClientRect();
      const span = b.querySelector('.st-spine > span');
      const range = document.createRange();
      if (span) range.selectNodeContents(span);
      const tr = span ? range.getBoundingClientRect() : null;
      const label = (span?.textContent || '').trim().slice(0, 34);
      const work = window.ALEXANDRIA?.get?.(b.id.replace(/^book-/, ''));

      const slip = b.querySelector('.hb-slip');
      if (slip) {
        const sr = slip.getBoundingClientRect();
        const cs = getComputedStyle(slip);
        const yrText = slip.textContent.trim();
        slips.push({ id: b.id, label, yrText, bg: cs.backgroundColor, ink: cs.color, writingMode: cs.writingMode });
        if (!yrText) bad.push(`empty specimen slip on "${label}"`);
        if (work && (work.year == null || work.year === '')) bad.push(`yearless book "${label}" rendered a slip`);
        if (cs.writingMode !== 'horizontal-tb') bad.push(`specimen slip not horizontal on "${label}": ${cs.writingMode}`);
        // Must clear the drawn last letter by at least 8 px (allowing 0.5px subpixel rounding)
        if (tr && sr.top < tr.bottom + 7.5) {
          bad.push(`specimen slip too close to title "${label}" (gap=${(sr.top - tr.bottom).toFixed(1)}px, titleBot=${Math.round(tr.bottom - br.top)} vs slipTop=${Math.round(sr.top - br.top)})`);
        }
        if (sr.left < br.left + 0.5 || sr.right > br.right - 0.5) bad.push(`specimen slip overflows spine width on "${label}"`);
        if (slip.scrollWidth > slip.clientWidth + 2) bad.push(`year "${yrText}" clipped inside slip on "${label}" (${slip.scrollWidth} > ${slip.clientWidth})`);
      }

      for (const layer of b.querySelectorAll('.hb-ties[data-bands]')) {
        const ys = String(layer.dataset.bands || '').split(',').map(Number).filter(Number.isFinite);
        for (const y of ys) {
          if (tr && br.top + y - 3 < tr.bottom + 7) {
            bad.push(`hb-ties at y=${y} too close to manuscript title "${label}" (titleBot=${Math.round(tr.bottom - br.top)})`);
          }
        }
      }
      b.style.transform = turned;
    }
    return { overflow: shelf.scrollWidth - shelf.clientWidth, slips, bad };
  });

  await runner.check('Habitus row shelf (day & night, 1920x1080 & 1280x800): archival millimeter ruler, horizontal year slips >= 8px below last letter (none on yearless books), linen-tied herbarium portfolios', async () => {
    await page.route(/\/api\/corpus\.js/, r => r.fulfill({ contentType: 'application/javascript', body: rowCorpus }));
    try {
      for (const light of ['night', 'day']) {
        for (const vp of [{ width: 1920, height: 1080 }, { width: 1280, height: 800 }]) {
          await page.setViewportSize(vp);
          await page.goto(`${srv.baseUrl}/ui/index.html?fresh&nohint&theme=habitus&light=${light}#library`, { waitUntil: 'domcontentloaded' });
          await page.waitForSelector('.st-book');
          await page.evaluate(() => document.fonts.ready);
          await page.waitForTimeout(160);

          const data = await page.evaluate(() => {
            const shelf = document.querySelector('.page.library .shelf.stand');
            const ruler = shelf?.querySelector('.hb-ruler');
            const majorD = ruler?.querySelector('.hb-rl-major')?.getAttribute('d') || '';
            const phaedrus = [...shelf.querySelectorAll('.st-book')].find(b => /Phaedrus/i.test(b.getAttribute('aria-label') || ''));
            const mss = [...shelf.querySelectorAll('.st-book.yours')].map(b => ({
              id: b.id,
              hasTies: !!b.querySelector('.hb-ties'),
              hasSlip: !!b.querySelector('.hb-slip'),
            }));
            return {
              mode: shelf?.dataset?.mode || 'row',
              hasRuler: !!ruler,
              majorCount: (majorD.match(/V/g) || []).length,
              phaedrusSlip: !!phaedrus?.querySelector('.hb-slip'),
              mss,
            };
          });

          const spines = await checkSpines(page);
          const tag = `habitus/${light} ${vp.width}x${vp.height}`;
          ok(spines.overflow <= 1, `${tag}: horizontal overflow ${spines.overflow}px`);
          ok(!spines.bad.length, `${tag}: ${spines.bad.slice(0, 4).join('; ')}`);
          ok(data.hasRuler && data.majorCount >= 8, `${tag}: archival millimeter ruler missing (${data.majorCount} major ticks)`);
          ok(!data.phaedrusSlip, `${tag}: yearless book (Phaedrus) must NOT carry a specimen slip`);
          // In case mode (1280x800 with 14 volumes), 3 Waiting books stack flat and 2 face out, leaving fewer standing dated spines than a single row.
          const minSlips = data.mode === 'row' ? 4 : 3;
          ok(spines.slips.length >= minSlips, `${tag}: expected >= ${minSlips} taped year specimen slips (${data.mode}), got ${spines.slips.length}`);
          for (const s of spines.slips) {
            const bg = parseRgb(s.bg), ink = parseRgb(s.ink);
            ok(bg && ink && contrast(ink, bg) >= 7.0, `${tag} ${s.id}: slip contrast ${bg && ink ? contrast(ink, bg).toFixed(2) : 'n/a'} < 7.0`);
          }
          ok(data.mss.length >= 2 && data.mss.some(m => m.hasTies) && data.mss.every(m => !m.hasSlip),
            `${tag}: expected linen-tied herbarium manuscripts without year slips: ${JSON.stringify(data.mss)}`);
          // At 1280x800, also verify author order (no flat Waiting stack) renders >= 4 crisp year slips.
          if (data.mode !== 'row') {
            await page.evaluate(async () => {
              const { store } = await import('/ui/js/store.js');
              const { redraw } = await import('/ui/js/router.js');
              store.set('libSort', 'author');
              redraw({ keepScroll: false });
            });
            await page.waitForSelector('.st-book');
            await page.evaluate(() => document.fonts.ready);
            await page.evaluate(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r))));
            const byAuthor = await checkSpines(page);
            ok(!byAuthor.bad.length, `${tag} author: ${byAuthor.bad.slice(0, 4).join('; ')}`);
            ok(byAuthor.slips.length >= 4, `${tag} author: expected >= 4 taped year specimen slips, got ${byAuthor.slips.length}`);
          }
        }
      }
    } finally {
      await page.unroute(/\/api\/corpus\.js/);
    }
  });

  await runner.check('Habitus 5, 40 and 500 books across all sort orders (day & night, 1920x1080 & 1280x800): every slip clears the drawn title by >= 8 px, yearless books carry no slip', async () => {
    const ORDERS = ['room', 'author', 'title', 'year', 'acquired', 'marked'];
    for (const [count, vp, light] of [
      [5, { width: 1920, height: 1080 }, 'night'],
      [40, { width: 1920, height: 1080 }, 'night'],
      [40, { width: 1280, height: 800 }, 'day'],
      [500, { width: 1920, height: 1080 }, 'night'],
    ]) {
      const body = buildShelf(count);
      await page.route(/\/api\/corpus\.js/, r => r.fulfill({ contentType: 'application/javascript', body }));
      try {
        await page.setViewportSize(vp);
        await page.goto(`${srv.baseUrl}/ui/index.html?fresh&nohint&n=${count}&theme=habitus&light=${light}#library`, { waitUntil: 'domcontentloaded' });
        await page.waitForSelector('.st-book');
        await page.evaluate(() => document.fonts.ready);

        for (const order of ORDERS) {
          await page.evaluate(async (ord) => {
            const { store } = await import('/ui/js/store.js');
            const { redraw } = await import('/ui/js/router.js');
            store.set('libSort', ord);
            redraw({ keepScroll: false });
          }, order);
          await page.waitForSelector('.st-book');
          await page.evaluate(() => document.fonts.ready);
          await page.evaluate(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r))));

          const tag = `habitus/${light} ${count}books order=${order} ${vp.width}x${vp.height}`;
          const spines = await checkSpines(page);
          ok(spines.overflow <= 1, `${tag}: horizontal overflow ${spines.overflow}px`);
          ok(!spines.bad.length, `${tag}: ${spines.bad.slice(0, 5).join('; ')}`);
          if (count === 40 && vp.width === 1920) {
            ok(spines.slips.length >= 2, `${tag}: expected year slips on spines with free cloth below wrapped titles, got ${spines.slips.length}`);
          }
          if (count >= 40) {
            const rulers = await page.evaluate(() => document.querySelectorAll('.st-row .hb-ruler.is-case').length);
            ok(rulers >= 2, `${tag}: expected quiet per-row millimeter rulers, got ${rulers}`);
          }
        }
      } finally {
        await page.unroute(/\/api\/corpus\.js/);
      }
    }
  });
} finally {
  await browser.close();
  await srv.stop();
}
process.exit(runner.finish() ? 1 : 0);
