#!/usr/bin/env node
// Every book cover — pictured or bare, across all eleven themes and all ten ready books at "few books"
// size (day & night, 1920x1080 & 1280x800) — carries a visible, readable Title and Author right on the
// cover itself with high contrast, strictly inside the cover face, and with zero overlap.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { authenticateContext, createRunner, launchBrowser, startRealServer } from './ui-harness.mjs';

const SEED = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'dev-archive', 'books');
const THEMES = ['proof', 'mordant', 'legenda', 'fairsheet', 'glossa', 'tacet', 'selvedge', 'habitus', 'engine', 'zwischenraum', 'lucubration'];

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'alex-cover-titles-'));
for (const name of fs.readdirSync(SEED)) fs.cpSync(path.join(SEED, name), path.join(dir, 'books', name), { recursive: true });

const [srv, browser] = await Promise.all([
  startRealServer({ archiveDir: dir, keepArchive: true }),
  launchBrowser(),
]);
const runner = createRunner();
const ok = (cond, msg) => { if (!cond) throw new Error(msg); };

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
  const corpusJs = await (await fetch(srv.baseUrl + '/api/corpus.js', { headers: srv.headers })).text();
  const realJson = await (await fetch(srv.baseUrl + '/api/corpus.json', { headers: srv.headers })).json();
  const readyTen = realJson.works.filter(w => !w.id.startsWith('ms-')).slice(0, 10);
  ok(readyTen.length === 10, `expected 10 ready books in seed archive, got ${readyTen.length}`);

  // Split the 10 ready books into small "few books" groups so every single ready book stands
  // as a large face-out cover across all eleven themes at both 1920x1080 (up to 3) and 1280x800 (up to 2).
  const batchesFor = (w) => {
    const step = w >= 1600 ? 3 : 2;
    const out = [];
    for (let i = 0; i < readyTen.length; i += step) out.push(readyTen.slice(i, i + step));
    return out;
  };
  const withWorks = (works) => corpusJs + `;(() => {
    const A = ALEXANDRIA, list = ${JSON.stringify(works)};
    for (const w of list) { w.status = 'unread'; w.progress = 0; }
    A.works.splice(0, A.works.length, ...list);
    A.manuscripts.splice(0, A.manuscripts.length);
    const prev = A.get;
    A.get = (id) => list.find((w) => w.id === id) || prev(id);
  })();`;

  await runner.check('all ten ready books carry readable title and author on every cover across all eleven themes (day & night, 1920x1080 & 1280x800)', async () => {
    const ctx = await browser.newContext({ viewport: { width: 1920, height: 1080 }, reducedMotion: 'reduce' });
    await authenticateContext(ctx, srv);
    const page = await ctx.newPage();
    let activeBody = withWorks(readyTen.slice(0, 3));
    await page.route('**/api/corpus.js*', r => r.fulfill({ contentType: 'text/javascript; charset=utf-8', body: activeBody }));

    try {
      for (const theme of THEMES) {
        for (const [light, vp] of [['night', { width: 1920, height: 1080 }], ['day', { width: 1280, height: 800 }]]) {
          await page.setViewportSize(vp);
          const batches = batchesFor(vp.width);
          for (let bi = 0; bi < batches.length; bi++) {
            const batch = batches[bi];
            activeBody = withWorks(batch);
            await page.goto(`${srv.baseUrl}/ui/index.html?fresh&nohint&theme=${theme}&light=${light}&b=${bi}#library`, { waitUntil: 'domcontentloaded' });
            await page.waitForSelector('.st-book, .m-book');
            await page.evaluate(() => document.fonts.ready);
            await page.waitForTimeout(120);

            const audit = await page.evaluate(() => {
              const books = [...document.querySelectorAll('.st-book, .m-book')];
              return books.map(book => {
                const turned = book.style.transform;
                if (/rotate|skew/.test(turned)) book.style.transform = turned.replace(/rotate\([^)]*\)|skewX\([^)]*\)/g, '');
                const face = book.querySelector('.p-face') || book.querySelector('.st-bound') || book;
                const fr = face.getBoundingClientRect();
                const band = book.querySelector('.p-cover-band, .st-bound-band');
                const titleEl = book.querySelector('.p-cov-title, .st-bound-title, .st-title, .m-title');
                const authorEl = book.querySelector('.p-cov-author, .st-bound-author, .st-author, .m-author');
                const tr = titleEl?.getBoundingClientRect();
                const ar = authorEl?.getBoundingClientRect();
                const tcs = titleEl ? getComputedStyle(titleEl) : null;
                const acs = authorEl ? getComputedStyle(authorEl) : null;
                const bgEl = band || book;
                const bgCs = getComputedStyle(bgEl);
                const out = {
                  id: book.id,
                  isFace: book.classList.contains('face') || !!book.querySelector('.p-face'),
                  titleText: titleEl?.textContent?.trim() || '',
                  authorText: authorEl?.textContent?.trim() || '',
                  titlePx: tcs ? parseFloat(tcs.fontSize) : 0,
                  authorPx: acs ? parseFloat(acs.fontSize) : 0,
                  titleColor: tcs?.color || '',
                  authorColor: acs?.color || '',
                  bandBg: band ? bgCs.backgroundColor : null,
                  hasBand: !!band,
                  inside: Boolean(tr && tr.width > 4 && tr.height > 4 && tr.left >= fr.left - 2 && tr.right <= fr.right + 2 && tr.top >= fr.top - 2 && tr.bottom <= fr.bottom + 2),
                  authorInside: Boolean(ar && ar.width > 4 && ar.height > 4 && ar.left >= fr.left - 2 && ar.right <= fr.right + 2 && ar.top >= fr.top - 2 && ar.bottom <= fr.bottom + 2),
                  overlap: Boolean(tr && ar && tr.bottom > ar.top + 1),
                };
                book.style.transform = turned;
                return out;
              });
            });

            const tag = `${theme}/${light} ${vp.width}x${vp.height} batch=${bi}`;
            ok(audit.length === batch.length, `${tag}: expected ${batch.length} books, got ${audit.length}`);
            for (const row of audit) {
              ok(row.isFace, `${tag} ${row.id}: expected face-out cover in few-books view`);
              ok(row.titleText.length > 0 && row.inside, `${tag} ${row.id}: cover missing visible title inside cover face`);
              ok(row.authorText.length > 0 && row.authorInside, `${tag} ${row.id}: cover missing visible author inside cover face`);
              ok(!row.overlap, `${tag} ${row.id}: title and author overlap on cover`);
              ok(row.titlePx >= 11, `${tag} ${row.id}: cover title too small (${row.titlePx}px)`);
              ok(row.authorPx >= 10, `${tag} ${row.id}: cover author too small (${row.authorPx}px)`);
              if (row.hasBand && row.bandBg) {
                const bg = parseRgb(row.bandBg), ink = parseRgb(row.titleColor), soft = parseRgb(row.authorColor);
                ok(bg && bg.a > 0.9, `${tag} ${row.id}: cover title band must be opaque, got ${row.bandBg}`);
                ok(ink && contrast(ink, bg) >= 6.5, `${tag} ${row.id}: cover title band contrast ${contrast(ink, bg).toFixed(2)} < 6.5`);
                ok(soft && contrast(soft, bg) >= 4.5, `${tag} ${row.id}: cover author band contrast ${contrast(soft, bg).toFixed(2)} < 4.5`);
              }
            }
          }
        }
      }

      // Also check Proof's details flap on a bare dither cover (Frankenstein) and a pictured cover (Religio Medici)
      activeBody = withWorks(readyTen);
      await page.setViewportSize({ width: 1920, height: 1080 });
      await page.goto(`${srv.baseUrl}/ui/index.html?fresh&nohint&theme=proof&light=night#library`, { waitUntil: 'domcontentloaded' });
      await page.waitForSelector('#book-w-frankenstein .p-plate');
      for (const wid of ['w-frankenstein', 'w-religio-medici-hydriotaphia-and-the-letter-to-a-friend']) {
        await page.locator(`#book-${wid}`).click();
        await page.waitForSelector('.lib-flap:not([hidden]) .lib-flap-cover .p-cover-band');
        const flap = await page.evaluate(() => ({
          title: document.querySelector('.lib-flap-cover .p-cov-title')?.textContent?.trim() || '',
          author: document.querySelector('.lib-flap-cover .p-cov-author')?.textContent?.trim() || '',
        }));
        ok(flap.title.length > 0 && flap.author.length > 0, `Proof details flap cover for ${wid} must show title & author: ${JSON.stringify(flap)}`);
      }
    } finally {
      await ctx.close();
    }
  });
} finally {
  await browser.close();
  await srv.stop(false);
  fs.rmSync(dir, { recursive: true, force: true });
}
process.exit(runner.finish() ? 1 : 0);
