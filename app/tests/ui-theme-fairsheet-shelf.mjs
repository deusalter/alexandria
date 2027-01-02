#!/usr/bin/env node
// Fair Sheet Library shelf: engraved Admiralty degree scale bar with magenta station diamonds,
// bounded nautical chart cartouches (strictly inside & shorter than spines, with long titles falling
// back to oiled cloth), captain's logbook manuscripts with brass eyelet & ruled log lines strictly
// clear of lettering, compass marks strictly in free cloth below titles, and quiet per-row bars in
// 40 & 500-book cases across day & night at 1920x1080 and 1280x800.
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
    ['phaedrus', 'Phaedrus', 'Plato', '1720'],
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
  const LONG_TITLES = [
    'Phaedrus',
    'Leaves of Grass',
    'The Divine Comedy',
    'The Measure of Trigonometric Portolans',
    'Notes Toward Hydrographic Soundings and Coastal Pilots',
    'On Attentive Inferences',
    'Observations on Modern Coastal Gardening and Winter Lighthouses Along the Estuary',
    'Dialogues on Mnemonic Florilegia',
    'An Account of the Voyages Undertaken for Making Discoveries in the Southern Hemisphere',
    'Moby-Dick',
  ];
  const buildShelf = (n) => corpusJs + `;(() => {
    const A = ALEXANDRIA, base = A.works.slice(), titles = ${JSON.stringify(LONG_TITLES)};
    const more = Array.from({ length: ${n} }, (_, i) => {
      const s = base[i % base.length];
      const mine = s.id.startsWith('ms-');
      return { ...s, id: (mine ? 'ms-' : 'w-') + 'fs-' + i,
        title: mine ? s.title : titles[i % titles.length],
        spineMm: 14 + (i * 7) % 24, heightMm: 185 + (i * 11) % 60,
        year: 1700 + (i % 240), status: i === 0 ? 'reading' : i % 5 === 0 ? 'read' : 'unread',
        progress: i === 0 ? 0.35 : 0, lastOpened: i === 0 ? '2026-12-31T20:00:00Z' : '' };
    });
    A.works.splice(0, A.works.length, ...more);
    if (A.reindex) A.reindex();
  })();`;

  const ctx = await browser.newContext({ viewport: { width: 1920, height: 1080 }, reducedMotion: 'reduce' });
  await authenticateContext(ctx, srv);
  const page = await ctx.newPage();

  const checkSpines = (page) => page.evaluate(() => {
    const shelf = document.querySelector('.page.library .shelf.stand');
    const plated = [], unplated = [], bad = [];
    for (const b of shelf.querySelectorAll('.st-book:not(.face, .offered, .unknown, .lib-stack)')) {
      const turned = b.style.transform;
      if (/rotate|skew/.test(turned)) b.style.transform = turned.replace(/rotate\([^)]*\)|skewX\([^)]*\)/g, '');
      const br = b.getBoundingClientRect();
      const span = b.querySelector('.st-spine > span');
      const range = document.createRange();
      if (span) range.selectNodeContents(span);
      const tr = span ? range.getBoundingClientRect() : null;
      const sr = span?.getBoundingClientRect();
      const cs = span ? getComputedStyle(span) : null;
      const bcs = getComputedStyle(b);
      const label = (span?.textContent || '').trim().slice(0, 34);
      const mine = b.classList.contains('yours');

      // Brass eyelet, cleats, compass diamond, and log lines must strictly clear spine lettering
      for (const el of b.querySelectorAll('.fs-band-top, .fs-band-bot, .fs-eyelet, .fs-compass')) {
        const er = el.getBoundingClientRect();
        if (tr && er.width > 0.5 && er.height > 0.5 && tr.top < er.bottom + 0.5 && tr.bottom > er.top - 0.5) {
          bad.push(`${el.className} meets title "${label}" (text ${Math.round(tr.top - br.top)}..${Math.round(tr.bottom - br.top)} vs el ${Math.round(er.top - br.top)}..${Math.round(er.bottom - br.top)})`);
        }
      }
      for (const layer of b.querySelectorAll('.fs-log-lines[data-bands]')) {
        const ys = String(layer.dataset.bands || '').split(',').map(Number).filter(Number.isFinite);
        for (const y of ys) {
          if (tr && tr.top < br.top + y + 2 && tr.bottom > br.top + y - 2) {
            bad.push(`fs-log-lines at y=${y} crosses title "${label}"`);
          }
        }
      }

      if (!mine) {
        if (b.classList.contains('fs-plated') && sr && br.width && br.height) {
          const marginL = sr.left - br.left;
          const marginR = br.right - sr.right;
          const ratioH = sr.height / br.height;
          plated.push({ id: b.id, label, bg: cs.backgroundColor, ink: cs.color, vellum: b.classList.contains('fs-vellum') });
          if (marginL < 1.2 || marginR < 1.2) bad.push(`cartouche overflows spine horizontally on "${label}"`);
          if (ratioH > 0.68) bad.push(`cartouche too tall on "${label}" (${(ratioH * 100).toFixed(0)}%)`);
        } else if (sr && br.width && br.height) {
          unplated.push({ id: b.id, label, ink: bcs.color, bookBg: bcs.backgroundColor });
        }
      }
      b.style.transform = turned;
    }
    return { overflow: shelf.scrollWidth - shelf.clientWidth, plated, unplated, bad };
  });

  await runner.check('Fair Sheet row shelf (day & night, 1920x1080 & 1280x800): Admiralty degree scale bar, magenta station diamonds, bounded cartouches, captain logbooks', async () => {
    for (const light of ['night', 'day']) {
      for (const vp of [{ width: 1920, height: 1080 }, { width: 1280, height: 800 }]) {
        await page.setViewportSize(vp);
        await page.goto(`${srv.baseUrl}/ui/index.html?fresh&nohint&theme=fairsheet&light=${light}#library`, { waitUntil: 'domcontentloaded' });
        await page.waitForSelector('.st-book');
        await page.evaluate(() => document.fonts.ready);
        await page.waitForTimeout(150);

        const data = await page.evaluate(() => {
          const shelf = document.querySelector('.page.library .shelf.stand');
          const bar = shelf?.querySelector('.fs-scale-bar');
          const stations = bar ? bar.querySelectorAll('.fs-sb-station').length : 0;
          const segD = bar?.querySelector('.fs-sb-seg')?.getAttribute('d') || '';
          const mss = [...shelf.querySelectorAll('.st-book.yours')].map(b => ({
            id: b.id,
            hasEyelet: !!b.querySelector('.fs-eyelet'),
            hasLogs: !!b.querySelector('.fs-log-lines'),
          }));
          const compasses = shelf.querySelectorAll('.fs-compass').length;
          return { hasBar: !!bar, segCount: (segD.match(/Z/g) || []).length, stations, mss, compasses };
        });

        const spines = await checkSpines(page);
        const tag = `fairsheet/${light} ${vp.width}x${vp.height}`;
        ok(spines.overflow <= 1, `${tag}: horizontal overflow ${spines.overflow}px`);
        ok(!spines.bad.length, `${tag}: ${spines.bad.slice(0, 4).join('; ')}`);
        ok(data.hasBar && data.segCount >= 6, `${tag}: Admiralty degree scale bar missing (${data.segCount} segments)`);
        ok(data.stations >= 1, `${tag}: expected magenta diamond station mark(s) between groups`);
        ok(spines.plated.length >= 4, `${tag}: expected bounded nautical cartouches, got ${spines.plated.length}`);
        for (const p of spines.plated) {
          const bg = parseRgb(p.bg), ink = parseRgb(p.ink);
          ok(bg && ink && contrast(ink, bg) >= 6.0, `${tag} ${p.id}: cartouche contrast ${bg && ink ? contrast(ink, bg).toFixed(2) : 'n/a'} < 6.0`);
        }
        ok(data.mss.length >= 2 && data.mss.some(m => m.hasEyelet && m.hasLogs), `${tag}: expected captain's logbook manuscripts with eyelet & ruled log lines`);
      }
    }
  });

  await runner.check('Fair Sheet 40 & 500 books: quiet per-row scale bars, bounded cartouches, long titles on cloth, zero overlap', async () => {
    for (const [count, vp, light] of [
      [40, { width: 1920, height: 1080 }, 'day'],
      [40, { width: 1280, height: 800 }, 'night'],
      [500, { width: 1920, height: 1080 }, 'night'],
    ]) {
      const body = buildShelf(count);
      await page.route(/\/api\/corpus\.js/, r => r.fulfill({ contentType: 'application/javascript', body }));
      try {
        await page.setViewportSize(vp);
        await page.goto(`${srv.baseUrl}/ui/index.html?fresh&nohint&n=${count}&theme=fairsheet&light=${light}#library`, { waitUntil: 'domcontentloaded' });
        await page.waitForSelector('.st-row .st-book');
        await page.evaluate(() => document.fonts.ready);
        await page.waitForTimeout(160);

        const bars = await page.evaluate(() => document.querySelectorAll('.st-row .fs-scale-bar.is-case').length);
        const spines = await checkSpines(page);
        const tag = `fairsheet/${light} ${count}books ${vp.width}x${vp.height}`;
        ok(bars >= 2, `${tag}: expected quiet per-row Admiralty scale bars, got ${bars}`);
        ok(spines.overflow <= 1, `${tag}: horizontal overflow ${spines.overflow}px`);
        ok(!spines.bad.length, `${tag}: ${spines.bad.slice(0, 5).join('; ')}`);
        ok(spines.plated.length >= 2 && spines.unplated.length >= 2, `${tag}: expected mix of bounded cartouches and unplated long titles`);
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
