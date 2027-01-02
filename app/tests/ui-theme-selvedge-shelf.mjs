#!/usr/bin/env node
// Selvedge Library shelf: calm natural-dye woven linen cloths (indigo, madder, weld, walnut, undyed),
// stitched undyed linen title tapes ONLY on some volumes (strictly inside & shorter than spines),
// vertical ochre-linen running stitch ONLY on manuscripts strictly clear of lettering, woven undyed
// linen selvedge shelf tape (quiet per-row in 40 & 500 books), day & night at 1920x1080 and 1280x800.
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
    'Observations on Modern Coastal Gardening and Winter Lighthouses Along the Estuary',
    'On Attentive Inferences',
    'Dialogues on Mnemonic Florilegia',
    'An Account of the Voyages Undertaken for Making Discoveries in the Southern Hemisphere',
    'Moby-Dick',
    'Walden',
  ];
  const buildShelf = (n) => corpusJs + `;(() => {
    const A = ALEXANDRIA, base = A.works.slice(), titles = ${JSON.stringify(LONG_TITLES)};
    const more = Array.from({ length: ${n} }, (_, i) => {
      const s = base[i % base.length];
      const mine = s.id.startsWith('ms-');
      const title = i === 1 ? 'The Book of Copperplate Graticules' : (mine ? s.title : titles[i % titles.length]);
      return { ...s, id: (mine ? 'ms-' : 'w-') + 'sv-' + i,
        title,
        author: i === 1 ? 'Ingrid Vargas' : s.author,
        spineMm: 15 + (i * 7) % 24, heightMm: 185 + (i * 11) % 60,
        year: 1700 + (i % 240), status: i < 4 ? 'reading' : i % 5 === 0 ? 'read' : 'unread',
        progress: i < 4 ? 0.35 : 0 };
    });
    A.works.splice(0, A.works.length, ...more);
    if (A.reindex) A.reindex();
  })();`;

  const ctx = await browser.newContext({ viewport: { width: 1920, height: 1080 }, reducedMotion: 'reduce' });
  await authenticateContext(ctx, srv);
  const page = await ctx.newPage();

  const checkSpines = (page) => page.evaluate(() => {
    const shelf = document.querySelector('.page.library .shelf.stand');
    const taped = [], untaped = [], bad = [];
    // Check stitched cover frame (.sv-frame) stays strictly outside title & author on every pictureless cover (including .lib-pocket)
    for (const face of shelf.querySelectorAll('.st-book.face:not(.offered, .unknown, .st-has-pic)')) {
      const frame = face.querySelector('.sv-frame');
      if (!frame || getComputedStyle(frame).display === 'none') continue;
      const turned = face.style.transform;
      if (/rotate|skew/.test(turned)) face.style.transform = turned.replace(/rotate\([^)]*\)|skewX\([^)]*\)/g, '');
      const fr = frame.getBoundingClientRect();
      for (const who of ['.st-title', '.st-author']) {
        const el = face.querySelector(who);
        if (!el || !el.textContent.trim()) continue;
        const range = document.createRange();
        range.selectNodeContents(el);
        const tr = range.getBoundingClientRect();
        if (!tr.width || !tr.height) continue;
        const pad = 1.5;
        if (tr.left < fr.left + pad || tr.right > fr.right - pad || tr.top < fr.top + pad || tr.bottom > fr.bottom - pad) {
          bad.push(`sv-frame meets ${who} on cover ${face.id} ("${el.textContent.trim().slice(0, 28)}"): text=[${Math.round(tr.left)},${Math.round(tr.top)},${Math.round(tr.right)},${Math.round(tr.bottom)}] vs frame=[${Math.round(fr.left)},${Math.round(fr.top)},${Math.round(fr.right)},${Math.round(fr.bottom)}]`);
        }
      }
      face.style.transform = turned;
    }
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
      const label = (span?.textContent || '').trim().slice(0, 34);
      const mine = b.classList.contains('yours');

      const runStitch = b.querySelector('.sv-run-stitch');
      if (runStitch) {
        if (!mine) bad.push(`non-manuscript "${label}" must not carry running stitch`);
        const rr = runStitch.getBoundingClientRect();
        if (tr && rr.top < tr.bottom + 0.5) {
          bad.push(`sv-run-stitch meets title on "${label}" (titleBot=${Math.round(tr.bottom - br.top)} vs stitchTop=${Math.round(rr.top - br.top)})`);
        }
      }

      if (!mine) {
        if (b.classList.contains('sv-taped') && sr && br.width && br.height) {
          const marginL = sr.left - br.left;
          const marginR = br.right - sr.right;
          const ratioH = sr.height / br.height;
          taped.push({ id: b.id, label, bg: cs.backgroundColor, ink: cs.color });
          if (marginL < 1.2 || marginR < 1.2) bad.push(`linen tape overflows spine horizontally on "${label}"`);
          if (ratioH > 0.66) bad.push(`linen tape too tall on "${label}" (${(ratioH * 100).toFixed(0)}%)`);
        } else if (sr && br.width && br.height) {
          untaped.push({ id: b.id, label });
        }
      } else if (b.classList.contains('sv-taped')) {
        bad.push(`manuscript "${label}" must not wear a title tape`);
      }
      b.style.transform = turned;
    }
    return { overflow: shelf.scrollWidth - shelf.clientWidth, taped, untaped, bad };
  });

  await runner.check('Selvedge row shelf (day & night, 1920x1080 & 1280x800): woven linen shelf tape, selective stitched title tapes, running stitch ONLY on manuscripts', async () => {
    for (const light of ['night', 'day']) {
      for (const vp of [{ width: 1920, height: 1080 }, { width: 1280, height: 800 }]) {
        await page.setViewportSize(vp);
        await page.goto(`${srv.baseUrl}/ui/index.html?fresh&nohint&theme=selvedge&light=${light}#library`, { waitUntil: 'domcontentloaded' });
        await page.waitForSelector('.st-book');
        await page.evaluate(() => document.fonts.ready);
        await page.waitForTimeout(150);

        const data = await page.evaluate(() => {
          const shelf = document.querySelector('.page.library .shelf.stand');
          const tape = shelf?.querySelector('.sv-shelf-tape');
          const mss = [...shelf.querySelectorAll('.st-book.yours')].map(b => ({
            id: b.id,
            hasStitch: !!b.querySelector('.sv-run-stitch'),
          }));
          return { hasTape: !!tape, mss };
        });

        const spines = await checkSpines(page);
        const tag = `selvedge/${light} ${vp.width}x${vp.height}`;
        ok(spines.overflow <= 1, `${tag}: horizontal overflow ${spines.overflow}px`);
        ok(!spines.bad.length, `${tag}: ${spines.bad.slice(0, 4).join('; ')}`);
        ok(data.hasTape, `${tag}: woven linen selvedge shelf tape missing`);
        // Selective tape: some books wear it, most stay directly on natural-dye cloth
        ok(spines.taped.length >= 1 && spines.untaped.length >= 3, `${tag}: expected selective linen tape (taped=${spines.taped.length}, untaped=${spines.untaped.length})`);
        for (const t of spines.taped) {
          const bg = parseRgb(t.bg), ink = parseRgb(t.ink);
          ok(bg && ink && contrast(ink, bg) >= 7.0, `${tag} ${t.id}: linen tape contrast ${bg && ink ? contrast(ink, bg).toFixed(2) : 'n/a'} < 7.0`);
        }
        ok(data.mss.length >= 2 && data.mss.some(m => m.hasStitch), `${tag}: expected madder manuscripts with vertical running stitch`);
      }
    }
  });

  await runner.check('Selvedge 40 & 500 books: quiet per-row woven shelf tapes, selective tapes, zero overlap', async () => {
    for (const [count, vp, light] of [
      [40, { width: 1920, height: 1080 }, 'day'],
      [40, { width: 1280, height: 800 }, 'night'],
      [500, { width: 1920, height: 1080 }, 'night'],
    ]) {
      const body = buildShelf(count);
      await page.route(/\/api\/corpus\.js/, r => r.fulfill({ contentType: 'application/javascript', body }));
      try {
        await page.setViewportSize(vp);
        await page.goto(`${srv.baseUrl}/ui/index.html?fresh&nohint&n=${count}&theme=selvedge&light=${light}#library`, { waitUntil: 'domcontentloaded' });
        await page.waitForSelector('.st-row .st-book');
        await page.evaluate(() => document.fonts.ready);
        await page.waitForTimeout(160);

        const tapes = await page.evaluate(() => document.querySelectorAll('.st-row .sv-shelf-tape.is-case').length);
        const spines = await checkSpines(page);
        const tag = `selvedge/${light} ${count}books ${vp.width}x${vp.height}`;
        ok(tapes >= 2, `${tag}: expected quiet per-row woven shelf tapes, got ${tapes}`);
        ok(spines.overflow <= 1, `${tag}: horizontal overflow ${spines.overflow}px`);
        ok(!spines.bad.length, `${tag}: ${spines.bad.slice(0, 5).join('; ')}`);
        ok(spines.taped.length >= 1 && spines.untaped.length >= 4, `${tag}: expected selective linen tape on 40/500 shelf`);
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
