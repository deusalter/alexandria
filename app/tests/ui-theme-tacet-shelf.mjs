#!/usr/bin/env node
// TACET Library shelf: engraved five-line musical staff with open spacing, tapered system brace,
// and group barlines; score-paper title plates strictly inside the spine and clearly shorter than it
// for 1-, 2-, and 3-line titles (falling back cleanly to cloth when a long title won't fit);
// oxblood manuscripts with a real vermilion index tab; quiet per-row staves in 500/1,500 books.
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
  const LONG_TITLES = [
    'Phaedrus',
    'Leaves of Grass',
    'The Divine Comedy',
    'A Treatise on Critical Palimpsests',
    'Notes Toward Admiralty Customs Ledgers',
    'On the Origin of Species by Means of Natural Selection',
    'The Book of Metallurgical Bloomeries and Coastal Foundries',
    'Observations on Modern Coastal Gardening and Winter Lighthouses',
    'Dialogues on Mnemonic Florilegia',
    'The Thessaloniki Judgments Ledger',
  ];
  const buildShelf = (n) => corpusJs + `;(() => {
    const A = ALEXANDRIA, base = A.works.slice(), get = A.get, titles = ${JSON.stringify(LONG_TITLES)};
    A.works.length = 0;
    const more = Array.from({ length: ${n} }, (_, i) => {
      const s = base[i % base.length];
      const mine = s.id.startsWith('ms-');
      return { ...s, id: (mine ? 'ms-' : 'w-') + 's-' + i,
        title: mine ? s.title : titles[i % titles.length],
        spineMm: 14 + (i * 7) % 24, heightMm: 185 + (i * 11) % 60,
        year: 1700 + (i % 240), status: i < 2 ? 'reading' : i % 4 === 0 ? 'read' : 'unread', progress: i < 2 ? 0.4 : 0 };
    });
    A.works.push(...more);
    A.get = (id) => more.find((w) => w.id === id) || get(id);
  })();`;

  const ctx = await browser.newContext({ viewport: { width: 1920, height: 1080 }, reducedMotion: 'reduce' });
  await authenticateContext(ctx, srv);
  const page = await ctx.newPage();

  const checkPlates = (page) => page.evaluate(() => {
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
      const isPlated = b.classList.contains('t-plated');
      const label = (span?.textContent || '').trim().slice(0, 34);
      if (isPlated && sr && br.width && br.height) {
        const marginL = sr.left - br.left;
        const marginR = br.right - sr.right;
        const ratioH = sr.height / br.height;
        plated.push({ id: b.id, label, bg: cs.backgroundColor, ink: cs.color, bookBg: bcs.backgroundColor, marginL, marginR, ratioH });
        if (marginL < 1.2 || marginR < 1.2) {
          bad.push(`plate overflows spine horizontally on "${label}" (L=${marginL.toFixed(1)}, R=${marginR.toFixed(1)}, plateW=${sr.width.toFixed(1)}, bookW=${br.width.toFixed(1)})`);
        }
        if (ratioH > 0.68) {
          bad.push(`plate too tall on "${label}" (${(ratioH * 100).toFixed(0)}% of spine height)`);
        }
        const topBand = b.querySelector('.t-stave-top')?.getBoundingClientRect();
        const botBand = b.querySelector('.t-stave-bot')?.getBoundingClientRect();
        if (topBand && sr.top < topBand.bottom + 0.5) bad.push(`plate meets top stave on "${label}"`);
        if (botBand && sr.bottom > botBand.top - 0.5) bad.push(`plate meets bottom stave on "${label}"`);
      } else if (!isPlated && sr && br.width && br.height) {
        unplated.push({ id: b.id, label, spanBg: cs.backgroundColor, ink: bcs.color, bookBg: bcs.backgroundColor });
      }
      b.style.transform = turned;
    }
    return { overflow: shelf.scrollWidth - shelf.clientWidth, plated, unplated, bad };
  });

  await runner.check('TACET row shelf (day & night, 1920x1080 & 1280x800): open five-line staff & brace, bounded score-paper plates, real oxblood manuscript tabs, clear group labels', async () => {
    for (const light of ['night', 'day']) {
      for (const vp of [{ width: 1920, height: 1080 }, { width: 1280, height: 800 }]) {
        await page.setViewportSize(vp);
        await page.goto(`${srv.baseUrl}/ui/index.html?fresh&nohint&theme=tacet&light=${light}#library`, { waitUntil: 'domcontentloaded' });
        await page.waitForSelector('.st-book');
        await page.evaluate(() => document.fonts.ready);
        await page.waitForTimeout(160);

        const data = await page.evaluate(() => {
          const shelf = document.querySelector('.page.library .shelf.stand');
          const staff = shelf?.querySelector('.t-shelf-staff');
          const linesD = staff?.querySelector('.t-staff-lines')?.getAttribute('d') || '';
          const ys = [...linesD.matchAll(/M0\s+([\d.]+)/g)].map(m => +m[1]);
          const spacing = ys.length >= 2 ? ys[1] - ys[0] : 0;
          const brace = staff?.querySelector('.t-staff-brace');
          const braceBox = brace?.getBoundingClientRect();
          const barsD = staff?.querySelector('.t-staff-bars')?.getAttribute('d') || '';
          const barCount = (barsD.match(/V/g) || []).length;
          const endLine = !!staff?.querySelector('.t-staff-end');
          const staffRect = staff?.getBoundingClientRect();
          const groups = [...shelf.querySelectorAll('.st-group')].map(g => ({ text: g.textContent.trim(), top: g.getBoundingClientRect().top }));
          const mss = [...shelf.querySelectorAll('.st-book.yours')].map(b => {
            const tab = b.querySelector('.t-ms-tab');
            const br = b.getBoundingClientRect(), tr = tab?.getBoundingClientRect();
            const span = b.querySelector('.st-spine > span');
            return {
              id: b.id,
              tabW: tr?.width || 0, tabH: tr?.height || 0, aboveHead: !!(tr && tr.top < br.top - 4),
              spanBg: span ? getComputedStyle(span).backgroundColor : null,
              bookBg: getComputedStyle(b).backgroundColor,
            };
          });
          return { lineCount: ys.length, spacing, braceH: braceBox?.height || 0, barCount, endLine, staffBottom: staffRect ? staffRect.top + (ys.at(-1) || 0) : 0, groups, mss };
        });

        const plates = await checkPlates(page);
        const tag = `tacet/${light} ${vp.width}x${vp.height}`;
        ok(plates.overflow <= 1, `${tag}: horizontal overflow ${plates.overflow}px`);
        ok(!plates.bad.length, `${tag}: ${plates.bad.slice(0, 4).join('; ')}`);
        ok(data.lineCount === 5 && data.spacing >= 3.8, `${tag}: expected 5 open staff lines (spacing >= 3.8px), got ${data.lineCount} lines at ${data.spacing.toFixed(1)}px`);
        ok(data.braceH >= 15 && data.endLine && data.barCount >= 3, `${tag}: brace (${data.braceH.toFixed(1)}px) or barlines (${data.barCount}) missing`);
        ok(plates.plated.length >= 4, `${tag}: expected mounted score-paper plates on classics, got ${plates.plated.length}`);
        for (const p of plates.plated) {
          const bg = parseRgb(p.bg), ink = parseRgb(p.ink), bookBg = parseRgb(p.bookBg);
          ok(bg && lum(bg) > 0.6 && bookBg && lum(bookBg) < 0.25, `${tag} ${p.id}: pale plate must contrast with dark Urtext cloth`);
          ok(ink && contrast(ink, bg) >= 7, `${tag} ${p.id}: plate ink contrast ${contrast(ink, bg).toFixed(2)} < 7`);
        }
        ok(data.mss.length >= 1, `${tag}: expected manuscripts`);
        for (const m of data.mss) {
          ok(m.aboveHead && m.tabW >= 10 && m.tabH >= 7, `${tag} ${m.id}: manuscript tab too small (${m.tabW.toFixed(1)}x${m.tabH.toFixed(1)})`);
          const sbg = parseRgb(m.spanBg);
          ok(!sbg || sbg.a === 0, `${tag} ${m.id}: manuscript must not wear score-paper plate`);
        }
        for (const g of data.groups) {
          ok(g.top >= data.staffBottom + 1, `${tag}: group "${g.text}" overlaps 5th staff line (${g.top.toFixed(1)} < ${data.staffBottom.toFixed(1)})`);
        }
      }
    }
  });

  await runner.check('TACET 40 books & 500 books with 1-, 2-, and 3-line long titles: every plate fits inside spine and stays clearly shorter than it; long 3-line titles stay on cloth', async () => {
    for (const [count, vp, light] of [
      [40, { width: 1920, height: 1080 }, 'day'],
      [40, { width: 1280, height: 800 }, 'night'],
      [500, { width: 1920, height: 1080 }, 'night'],
    ]) {
      const body = buildShelf(count);
      await page.route(/\/api\/corpus\.js/, r => r.fulfill({ contentType: 'application/javascript', body }));
      try {
        await page.setViewportSize(vp);
        await page.goto(`${srv.baseUrl}/ui/index.html?fresh&nohint&n=${count}&theme=tacet&light=${light}#library`, { waitUntil: 'domcontentloaded' });
        await page.waitForSelector('.st-row .st-book');
        await page.evaluate(() => document.fonts.ready);
        await page.waitForTimeout(160);

        const plates = await checkPlates(page);
        const staves = await page.evaluate(() => {
          const filled = [...document.querySelectorAll('.st-row')].filter(r => r.querySelector('.st-book'));
          return filled.map(r => (r.querySelector('.t-shelf-staff.is-case .t-staff-lines')?.getAttribute('d')?.match(/M0\s/g) || []).length);
        });
        const tag = `tacet/${light} ${count}books ${vp.width}x${vp.height}`;
        ok(plates.overflow <= 1, `${tag}: overflow ${plates.overflow}px`);
        ok(!plates.bad.length, `${tag}: ${plates.bad.slice(0, 5).join('; ')}`);
        ok(plates.plated.length >= 2, `${tag}: short/medium titles should still wear plates (got ${plates.plated.length})`);
        ok(plates.unplated.length >= 2, `${tag}: long 3-line titles should fall back cleanly to bare cloth (got ${plates.unplated.length})`);
        for (const u of plates.unplated) {
          const bg = parseRgb(u.bookBg), ink = parseRgb(u.ink);
          ok(ink && bg && contrast(ink, bg) >= 5.5, `${tag} unplated "${u.label}": cloth ink contrast ${contrast(ink, bg).toFixed(2)} < 5.5`);
        }
        ok(staves.length >= 2 && staves.every(n => n === 5), `${tag}: quiet 5-line staff per row missing: ${JSON.stringify(staves)}`);
      } finally {
        await page.unroute(/\/api\/corpus\.js/);
      }
    }
  });

  await runner.check('Other themes (Glossa, Mordant) do not receive TACET staff or tabs', async () => {
    for (const theme of ['glossa', 'mordant']) {
      await page.goto(`${srv.baseUrl}/ui/index.html?fresh&nohint&theme=${theme}&light=night#library`, { waitUntil: 'domcontentloaded' });
      await page.waitForSelector('.st-book, .m-book');
      const stray = await page.evaluate(() => document.querySelectorAll('.t-shelf-staff, .t-ms-tab, .t-quarter, .t-plated').length);
      ok(stray === 0, `${theme} leaked ${stray} TACET shelf elements`);
    }
  });
} finally {
  await browser.close();
  await srv.stop();
}
process.exit(runner.finish() ? 1 : 0);
