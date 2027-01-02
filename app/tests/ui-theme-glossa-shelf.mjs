#!/usr/bin/env node
// Glossa Library shelf: double-hairline folio ledge with commentary ticks, rubricated § group
// names, raised sewing bands and manuscript stitches placed ONLY in free space below spine
// lettering (zero overlap on long unplated titles or manuscripts), bounded pasted titulus labels,
// vermilion silk reading ribbon ONLY on the book being read now, no 1-letter orphan word wraps
// on spines or details-pane covers, and manuscripts matching neighboring books' title stature.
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
  for (const title of ['The Cost of a Thing', 'The Pond in Winter', 'On Keeping a Cold Room', 'The Barometric Ledger']) {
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
    'The Measure of Trigonometric Portolans',
    'Notes Toward Rubricated Collation Notes',
    'On Attentive Inferences',
    'Supercalifragilisticexpialidocious',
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
      const isPlated = b.classList.contains('gl-plated');

      // Check every painted raised band / manuscript stitch strictly clears the actual text range
      for (const layer of b.querySelectorAll('.gl-bands[data-bands], .gl-stitches[data-bands]')) {
        const ys = String(layer.dataset.bands || '').split(',').map(Number).filter(Number.isFinite);
        for (const y of ys) {
          if (tr && tr.top < br.top + y + 3 && tr.bottom > br.top + y - 3) {
            bad.push(`${layer.className} at y=${y} crosses title "${label}" (text ${Math.round(tr.top - br.top)}..${Math.round(tr.bottom - br.top)})`);
          }
        }
      }

      // Check no single word breaks mid-word leaving a 1-letter orphan on a second line
      if (span && span.firstChild && span.firstChild.nodeType === 3) {
        const txt = span.firstChild.textContent || '';
        for (const m of txt.matchAll(/\S+/g)) {
          const wr = document.createRange();
          wr.setStart(span.firstChild, m.index);
          wr.setEnd(span.firstChild, m.index + m[0].length);
          const rects = [...wr.getClientRects()].filter(r => r.width > 1 && r.height > 1);
          if (rects.length > 1) {
            bad.push(`single word "${m[0]}" broke across ${rects.length} lines on spine "${label}"`);
          }
        }
      }

      if (!mine) {
        if (isPlated && sr && br.width && br.height) {
          const marginL = sr.left - br.left;
          const marginR = br.right - sr.right;
          const ratioH = sr.height / br.height;
          plated.push({ id: b.id, label, bg: cs.backgroundColor, ink: cs.color, bookBg: bcs.backgroundColor, hasBands: !!b.querySelector('.gl-bands') || b.classList.contains('lib-label') });
          if (marginL < 1.2 || marginR < 1.2) bad.push(`titulus overflows spine horizontally on "${label}"`);
          if (ratioH > 0.68) bad.push(`titulus too tall on "${label}" (${(ratioH * 100).toFixed(0)}%)`);
          const topBand = b.querySelector('.gl-band-top')?.getBoundingClientRect();
          const botBand = b.querySelector('.gl-band-bot')?.getBoundingClientRect();
          if (topBand && sr.top < topBand.bottom + 0.5) bad.push(`titulus meets top headband on "${label}"`);
          if (botBand && sr.bottom > botBand.top - 0.5) bad.push(`titulus meets bottom headband on "${label}"`);
        } else if (!isPlated && sr && br.width && br.height) {
          unplated.push({ id: b.id, label, ink: bcs.color, bookBg: bcs.backgroundColor });
        }
      }
      b.style.transform = turned;
    }
    return { overflow: shelf.scrollWidth - shelf.clientWidth, plated, unplated, bad };
  });

  await runner.check('Glossa row shelf (day & night, 1920x1080 & 1280x800): double-hairline ledge, § rubrics, bands & stitches clear of titles, bounded titulus, single reading ribbon', async () => {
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
            const ticksD = ledge?.querySelector('.gl-ledge-ticks')?.getAttribute('d') || '';
            const ledgeRect = ledge?.getBoundingClientRect();
            const groups = [...shelf.querySelectorAll('.st-group')].map(g => {
              const bef = getComputedStyle(g, '::before');
              return { text: g.textContent.trim(), prefix: bef.content, color: bef.color, top: g.getBoundingClientRect().top };
            });
            const mss = [...shelf.querySelectorAll('.st-book.yours')].map(b => ({
              id: b.id,
              hasStitches: !!b.querySelector('.gl-stitches'),
              spanBg: b.querySelector('.st-spine > span') ? getComputedStyle(b.querySelector('.st-spine > span')).backgroundColor : null,
              bookBg: getComputedStyle(b).backgroundColor,
              fontPx: parseFloat(getComputedStyle(b.querySelector('.st-spine, .st-title')).fontSize) || 0,
            }));
            const bookPx = [...shelf.querySelectorAll('.st-book:not(.yours, .face) .st-spine')].map(s => parseFloat(getComputedStyle(s).fontSize) || 0);
            const ribbons = [...shelf.querySelectorAll('.gl-ribbon')].map(r => r.closest('.st-book')?.id);
            return {
              hasLedge: !!(ledge?.querySelector('.gl-ledge-top') && ledge?.querySelector('.gl-ledge-bot')),
              tickCount: (ticksD.match(/V/g) || []).length,
              ledgeBottom: ledgeRect ? ledgeRect.top + ledgeRect.height : 0,
              groups, mss, avgBookPx: bookPx.length ? bookPx.reduce((a, b) => a + b, 0) / bookPx.length : 0, ribbons,
            };
          });

          const spines = await checkSpines(page);
          const tag = `glossa/${light} ${vp.width}x${vp.height}`;
          ok(spines.overflow <= 1, `${tag}: horizontal overflow ${spines.overflow}px`);
          ok(!spines.bad.length, `${tag}: ${spines.bad.slice(0, 4).join('; ')}`);
          ok(data.hasLedge && data.tickCount >= 4, `${tag}: double-hairline ledge with ticks missing`);
          for (const g of data.groups) {
            ok(g.prefix.includes('§'), `${tag}: group "${g.text}" missing rubricated § prefix`);
            const c = parseRgb(g.color);
            ok(c && c.r > c.b * 1.8, `${tag}: group "${g.text}" § must be vermilion rubric`);
            ok(g.top >= data.ledgeBottom - 4, `${tag}: group "${g.text}" overlaps ledge`);
          }
          ok(spines.plated.length >= 4 && spines.plated.some(p => p.hasBands), `${tag}: expected pasted titulus labels with raised bands`);
          for (const p of spines.plated) {
            const bg = parseRgb(p.bg), ink = parseRgb(p.ink);
            ok(bg && bg.a > 0.9 && p.bg !== p.bookBg, `${tag} ${p.id}: pasted titulus must contrast with spine leather`);
            ok(ink && contrast(ink, bg) >= 6.5, `${tag} ${p.id}: titulus contrast ${contrast(ink, bg).toFixed(2)} < 6.5`);
          }
          ok(data.mss.length >= 2 && data.mss.some(m => m.hasStitches), `${tag}: expected stitched terracotta manuscripts`);
          for (const m of data.mss) {
            const sbg = parseRgb(m.spanBg);
            ok(!sbg || sbg.a === 0, `${tag} ${m.id}: manuscript must not wear pasted leather label`);
            ok(m.fontPx >= data.avgBookPx * 0.92, `${tag} ${m.id}: manuscript title (${m.fontPx.toFixed(1)}px) smaller than books beside it (${data.avgBookPx.toFixed(1)}px)`);
          }
          ok(data.ribbons.length === 1, `${tag}: expected vermilion ribbon on ONLY the one book being read now, got ${JSON.stringify(data.ribbons)}`);
        }
      }
    } finally {
      await page.unroute(/\/api\/corpus\.js/);
    }
  });

  await runner.check('Glossa 40 & 500 books: bands & stitches never cross titles, no 1-letter orphan words on spines or details cover, bounded titulus labels', async () => {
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

        // Scroll through the virtualized shelf rows so separated shelf groups (e.g. Waiting below Finished at 1280x800) are checked too.
        const platedById = new Map(), unplatedById = new Map(), bad = [];
        let overflow = 0;
        const rowStep = await page.evaluate(() => {
          const shelf = document.querySelector('.page.library .shelf.stand');
          const info = shelf?._rows?.();
          return { rowH: info?.rowH || 300, maxScroll: Math.max(0, (shelf?.scrollHeight || 0) - (shelf?.clientHeight || 0)) };
        });
        const stops = [0];
        if (rowStep.maxScroll > 10) {
          stops.push(Math.min(rowStep.maxScroll, Math.round(rowStep.rowH * 1.2)));
          if (rowStep.maxScroll > rowStep.rowH * 2) stops.push(Math.min(rowStep.maxScroll, Math.round(rowStep.rowH * 2.4)));
        }
        for (const y of stops) {
          await page.evaluate((top) => {
            const shelf = document.querySelector('.page.library .shelf.stand');
            if (shelf) shelf.scrollTop = top;
          }, y);
          await page.evaluate(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r))));
          const sp = await checkSpines(page);
          overflow = Math.max(overflow, sp.overflow);
          bad.push(...sp.bad);
          for (const item of sp.plated) platedById.set(item.id, item);
          for (const item of sp.unplated) unplatedById.set(item.id, item);
        }
        if (stops.length > 1) {
          await page.evaluate(() => { const shelf = document.querySelector('.page.library .shelf.stand'); if (shelf) shelf.scrollTop = 0; });
          await page.evaluate(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r))));
        }
        const tag = `glossa/${light} ${count}books ${vp.width}x${vp.height}`;
        ok(overflow <= 1, `${tag}: overflow ${overflow}px`);
        ok(!bad.length, `${tag}: ${bad.slice(0, 5).join('; ')}`);
        ok(platedById.size >= 2 && unplatedById.size >= 2, `${tag}: expected both plated (${platedById.size}) and unplated (${unplatedById.size}) spines`);

        // Click "On Attentive Inferences" (book #5) to open the details flap and confirm its miniature cover never breaks a word mid-word
        if (count === 40 && vp.width === 1280) {
          const target = await page.evaluate(() => {
            const b = [...document.querySelectorAll('.st-book')].find(el => /Inferences|Supercalifragilistic/i.test(el.getAttribute('aria-label') || ''));
            return b?.id || null;
          });
          if (target) {
            await page.locator('#' + target).click();
            await page.waitForSelector('.lib-flap:not([hidden]) .lib-flap-cover .st-title');
            await page.waitForTimeout(120);
            const coverBreak = await page.evaluate(() => {
              const t = document.querySelector('.lib-flap-cover .st-title');
              if (!t || !t.firstChild || t.firstChild.nodeType !== 3) return [];
              const bad = [];
              for (const m of (t.firstChild.textContent || '').matchAll(/\S+/g)) {
                const wr = document.createRange();
                wr.setStart(t.firstChild, m.index);
                wr.setEnd(t.firstChild, m.index + m[0].length);
                const rects = [...wr.getClientRects()].filter(r => r.width > 1 && r.height > 1);
                if (rects.length > 1) bad.push(`details cover word "${m[0]}" broke across ${rects.length} lines`);
              }
              return bad;
            });
            ok(!coverBreak.length, `${tag}: ${coverBreak.join('; ')}`);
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
