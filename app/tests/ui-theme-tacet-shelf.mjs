#!/usr/bin/env node
// TACET Library shelf: engraved five-line musical staff with system brace and group barlines,
// score-paper title plates on printed standing spines, oxblood manuscripts with vermilion tab,
// quiet per-row staves in 1,500-book case mode, and zero horizontal overflow or band collision.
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
  // Seed printed books across groups + two manuscripts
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
  const buildBig = (n) => corpusJs + `;(() => {
    const A = ALEXANDRIA, base = A.works.slice(), get = A.get;
    A.works.length = 0;
    const more = Array.from({ length: ${n} }, (_, i) => {
      const s = base[i % base.length];
      return { ...s, id: (s.id.startsWith('ms-') ? 'ms-' : 'w-') + 'big-' + i, title: s.title + ' ' + (i + 1),
        year: 1700 + (i % 240), status: i < 2 ? 'reading' : i % 5 === 0 ? 'read' : 'unread', progress: i < 2 ? 0.4 : 0 };
    });
    A.works.push(...more);
    A.get = (id) => more.find((w) => w.id === id) || get(id);
  })();`;

  const ctx = await browser.newContext({ viewport: { width: 1920, height: 1080 }, reducedMotion: 'reduce' });
  await authenticateContext(ctx, srv);
  const page = await ctx.newPage();

  await runner.check('TACET row shelf (day & night, 1920x1080 & 1280x800): five-line staff with brace & group barlines, score-paper plates, oxblood manuscript tabs, clean group labels', async () => {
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
          const lineCount = (linesD.match(/M0\s/g) || []).length;
          const braceD = staff?.querySelector('.t-staff-brace')?.getAttribute('d') || '';
          const barsD = staff?.querySelector('.t-staff-bars')?.getAttribute('d') || '';
          const barCount = (barsD.match(/V/g) || []).length;
          const endLine = !!staff?.querySelector('.t-staff-end');
          const staffRect = staff?.getBoundingClientRect();

          // Check group labels sit below the 5th staff line
          const groups = [...shelf.querySelectorAll('.st-group')].map(g => {
            const r = g.getBoundingClientRect();
            return { text: g.textContent.trim(), top: r.top, bottom: r.bottom };
          });

          // Check standing printed spines wear score-paper plates with crisp contrast and clear bands
          const printed = [...shelf.querySelectorAll('.st-book:not(.face, .yours, .offered, .unknown, .lib-stack)')].map(b => {
            const span = b.querySelector('.st-spine > span');
            const cs = span ? getComputedStyle(span) : null;
            const bcs = getComputedStyle(b);
            const range = document.createRange();
            if (span) range.selectNodeContents(span);
            const tr = span ? range.getBoundingClientRect() : null;
            const topBand = b.querySelector('.t-stave-top')?.getBoundingClientRect();
            const botBand = b.querySelector('.t-stave-bot')?.getBoundingClientRect();
            return {
              id: b.id,
              bg: cs?.backgroundColor,
              ink: cs?.color,
              bookBg: bcs.backgroundColor,
              hitsTop: !!(tr && topBand && tr.top < topBand.bottom + 0.5),
              hitsBot: !!(tr && botBand && tr.bottom > botBand.top - 0.5),
            };
          });

          // Check manuscripts wear oxblood cloth (no score-paper plate) and vermilion tab above head
          const mss = [...shelf.querySelectorAll('.st-book.yours')].map(b => {
            const tab = b.querySelector('.t-ms-tab');
            const br = b.getBoundingClientRect();
            const tabR = tab?.getBoundingClientRect();
            const span = b.querySelector('.st-spine > span');
            const spanBg = span ? getComputedStyle(span).backgroundColor : null;
            return {
              id: b.id,
              hasTab: !!(tabR && tabR.width >= 3 && tabR.height >= 2 && tabR.top < br.top),
              spanBg,
              bookBg: getComputedStyle(b).backgroundColor,
            };
          });

          return {
            overflow: shelf.scrollWidth - shelf.clientWidth,
            hasStaff: !!staff,
            lineCount,
            hasBrace: braceD.length > 10,
            barCount,
            endLine,
            staffBottom: staffRect ? staffRect.top + (staffRect.height - 4) : 0,
            groups,
            printed,
            mss,
          };
        });

        const tag = `tacet/${light} ${vp.width}x${vp.height}`;
        ok(data.overflow <= 1, `${tag}: horizontal overflow ${data.overflow}px`);
        ok(data.hasStaff && data.lineCount === 5, `${tag}: expected 5-line staff, got ${data.lineCount}`);
        ok(data.hasBrace && data.endLine, `${tag}: missing system brace or final barline`);
        ok(data.barCount >= 3, `${tag}: expected start + group + end barlines, got ${data.barCount}`);
        ok(data.printed.length >= 4, `${tag}: expected standing printed spines, got ${data.printed.length}`);
        for (const p of data.printed) {
          const bg = parseRgb(p.bg), ink = parseRgb(p.ink), bookBg = parseRgb(p.bookBg);
          ok(bg && bg.a > 0.9, `${tag} ${p.id}: score-paper plate must be opaque, got ${p.bg}`);
          ok(lum(bg) > 0.6, `${tag} ${p.id}: score-paper plate must be pale score stock, got ${p.bg}`);
          ok(bookBg && lum(bookBg) < 0.25, `${tag} ${p.id}: Urtext cloth spine must contrast behind plate, got ${p.bookBg}`);
          ok(ink && contrast(ink, bg) >= 7, `${tag} ${p.id}: plate text contrast ${contrast(ink, bg).toFixed(2)} < 7`);
          ok(!p.hitsTop && !p.hitsBot, `${tag} ${p.id}: spine text hit stave band`);
        }
        ok(data.mss.length >= 1, `${tag}: expected at least one manuscript`);
        for (const m of data.mss) {
          ok(m.hasTab, `${tag} ${m.id}: manuscript missing vermilion conductor tab above head`);
          const sbg = parseRgb(m.spanBg);
          ok(!sbg || sbg.a === 0, `${tag} ${m.id}: manuscript should not wear score-paper plate, got ${m.spanBg}`);
          const bbg = parseRgb(m.bookBg);
          ok(bbg && bbg.r > bbg.b * 2.2, `${tag} ${m.id}: manuscript should be oxblood cloth, got ${m.bookBg}`);
        }
        for (const g of data.groups) {
          ok(g.top >= data.staffBottom - 4, `${tag}: group "${g.text}" overlaps staff (${g.top} < ${data.staffBottom})`);
        }
      }
    }
  });

  await runner.check('TACET 1,500 books: each visible row stands on its own quiet five-line staff without horizontal overflow', async () => {
    const bigBody = buildBig(1500);
    await page.route(/\/api\/corpus\.js/, r => r.fulfill({ contentType: 'application/javascript', body: bigBody }));
    await page.setViewportSize({ width: 1920, height: 1080 });
    await page.goto(`${srv.baseUrl}/ui/index.html?fresh&nohint&theme=tacet&light=night#library`, { waitUntil: 'domcontentloaded' });
    await page.waitForSelector('.st-row .st-book');
    await page.evaluate(() => document.fonts.ready);
    await page.waitForTimeout(160);

    const res = await page.evaluate(() => {
      const shelf = document.querySelector('.page.library .shelf.stand');
      const filledRows = [...shelf.querySelectorAll('.st-row')].filter(r => r.querySelector('.st-book'));
      const staves = filledRows.map(r => {
        const s = r.querySelector('.t-shelf-staff.is-case');
        const d = s?.querySelector('.t-staff-lines')?.getAttribute('d') || '';
        return (d.match(/M0\s/g) || []).length;
      });
      return {
        mode: shelf.dataset.mode,
        overflow: shelf.scrollWidth - shelf.clientWidth,
        filled: filledRows.length,
        staves,
      };
    });
    ok(res.mode === 'case', `expected case mode for 1,500 books, got ${res.mode}`);
    ok(res.overflow <= 1, `1,500 books overflow ${res.overflow}px`);
    ok(res.filled >= 2, `expected >= 2 filled rows, got ${res.filled}`);
    ok(res.staves.every(n => n === 5), `every filled row must carry a quiet 5-line staff: ${JSON.stringify(res.staves)}`);
    await page.unroute(/\/api\/corpus\.js/);
  });

  await runner.check('Other themes (Glossa, Mordant) do not receive TACET staff or tabs', async () => {
    for (const theme of ['glossa', 'mordant']) {
      await page.goto(`${srv.baseUrl}/ui/index.html?fresh&nohint&theme=${theme}&light=night#library`, { waitUntil: 'domcontentloaded' });
      await page.waitForSelector('.st-book, .m-book');
      const stray = await page.evaluate(() => document.querySelectorAll('.t-shelf-staff, .t-ms-tab, .t-quarter').length);
      ok(stray === 0, `${theme} leaked ${stray} TACET shelf elements`);
    }
  });
} finally {
  await browser.close();
  await srv.stop();
}
process.exit(runner.finish() ? 1 : 0);
