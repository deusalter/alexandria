#!/usr/bin/env node
// Shelf spine & cover clearance: across all eleven themes, no spine title touches or overlaps
// a head/foot band or binder's ornament (10 books in row mode and 60 books in case mode),
// and no Habitus cover specimen overlaps the title or author on a bare cover.
import { authenticateContext, createRunner, createSampleEpub, importEpubApi, launchBrowser, startRealServer } from './ui-harness.mjs';

const THEMES = ['mordant', 'legenda', 'proof', 'fairsheet', 'glossa', 'tacet', 'selvedge', 'habitus', 'engine', 'zwischenraum', 'lucubration'];
const TITLES = [
  'Leaves of Grass', 'Phaedrus', 'Emerson, Essays', 'Frankenstein', 'Heart of Darkness',
  'The Divine Comedy', 'Moby-Dick; or, The Whale', 'Walden', 'The Pond in Winter',
  'A Treatise Concerning the Principles of Human Knowledge', 'Religio Medici',
  'On the Origin of Species', 'The Anatomy of Melancholy', 'Observations on Modern Gardening',
  'The Compleat Angler', 'Letters from an American Farmer', 'Reflections on the Revolution in France',
  'An Enquiry Concerning Human Understanding', 'The Confessions of Saint Augustine',
  'The Natural History and Antiquities of Selborne',
];
const AUTHORS = ['Walt Whitman', 'Plato', 'Ralph Waldo Emerson', 'Mary Wollstonecraft Shelley', 'Joseph Conrad', 'Dante Alighieri'];

const runner = createRunner();
const ok = (cond, msg) => { if (!cond) throw new Error(msg); };
const srv = await startRealServer();
const browser = await launchBrowser();

try {
  await importEpubApi(srv.baseUrl, createSampleEpub({ title: 'The Northern Soundings', author: 'Clara Fenwick', year: '1842' }), 'soundings.epub');
  const corpus = await (await fetch(`${srv.baseUrl}/api/corpus.js`, { headers: srv.headers })).text();
  const buildCorpus = (n) => corpus + `;(() => { const A = ALEXANDRIA, one = A.works[0], get = A.get, names = ${JSON.stringify(TITLES)}, authors = ${JSON.stringify(AUTHORS)};
    const more = Array.from({ length: ${n} - 1 }, (_, i) => ({ ...one, id: 'w' + i, title: names[i % names.length] + (i >= names.length ? ' ' + (Math.floor(i / names.length) + 1) : ''), short: '', author: authors[i % authors.length], authorSort: authors[i % authors.length],
      year: i % 2 === 0 ? 1720 + i * 2 : 1860 + i * 2, spineMm: 14 + (i * 7) % 34, heightMm: 175 + (i * 19) % 85, status: i < 3 ? 'reading' : i < 12 ? 'read' : 'unread', progress: i < 3 ? 0.35 : i < 12 ? 1 : 0, annotationCount: (i * 7) % 45, timesRead: i % 4 }));
    A.works.push(...more); A.get = (id) => more.find((w) => w.id === id) || get(id); })();`;

  const measureClearance = (page) => page.evaluate(() => {
    const issues = [];
    for (const b of document.querySelectorAll('.st-book, .m-book')) {
      const turned = b.style.transform;
      if (/rotate|skew/.test(turned)) b.style.transform = turned.replace(/rotate\([^)]*\)|skewX\([^)]*\)/g, '');
      const br = b.getBoundingClientRect();
      if (!br.width || !br.height) { b.style.transform = turned; continue; }

      if (b.classList.contains('face') && !b.querySelector('img')) {
        const plate = b.querySelector('.hb-plate svg');
        if (plate) {
          const pr = plate.getBoundingClientRect();
          for (const [who, sel] of [['title', '.st-title, .m-title'], ['author', '.st-author, .m-author']]) {
            const el = b.querySelector(sel);
            if (!el) continue;
            const r = el.getBoundingClientRect();
            if (r.width && r.height && pr.top < r.bottom - 0.5 && pr.bottom > r.top + 0.5 && pr.left < r.right - 0.5 && pr.right > r.left + 0.5) {
              issues.push(`cover plate overlaps ${who} on ${b.id}: plate=${Math.round(pr.top - br.top)}..${Math.round(pr.bottom - br.top)} vs ${who}=${Math.round(r.top - br.top)}..${Math.round(r.bottom - br.top)}`);
            }
          }
        }
        b.style.transform = turned;
        continue;
      }

      if (b.classList.contains('lib-stack')) { b.style.transform = turned; continue; }
      const spine = b.querySelector('.st-spine > span, .m-spine > span');
      if (!spine || !spine.textContent.trim()) { b.style.transform = turned; continue; }
      const range = document.createRange();
      range.selectNodeContents(spine);
      const tr = range.getBoundingClientRect();
      if (!tr.width || !tr.height) { b.style.transform = turned; continue; }

      const isLabel = b.classList.contains('lib-label');
      const label = spine.textContent.trim().slice(0, 26);

      // Theme-drawn head/foot bands and tabs
      for (const band of b.querySelectorAll('.sv-head, .sv-foot, .fs-band-top, .fs-band-bot, .gl-band-top, .gl-band-bot, .hb-spine-top, .hb-spine-bot, .hb-mark, .t-stave-top, .t-stave-bot, .lg-head')) {
        if (getComputedStyle(band).display === 'none') continue;
        const dr = band.getBoundingClientRect();
        if (dr.width < 1 || dr.height < 1) continue;
        if (tr.top < dr.bottom + 0.5 && tr.bottom > dr.top - 0.5 && tr.left < dr.right && tr.right > dr.left) {
          issues.push(`"${label}" meets ${band.className} (text ${Math.round(tr.top - br.top)}..${Math.round(tr.bottom - br.top)} vs band ${Math.round(dr.top - br.top)}..${Math.round(dr.bottom - br.top)})`);
        }
      }

      // Shared binder's tooling (.lib-tool) head/foot rules, raised bands, and ornaments
      const tool = b.querySelector('.lib-tool');
      if (tool && getComputedStyle(tool).display !== 'none') {
        const paths = [...tool.querySelectorAll('path')];
        if (!isLabel) {
          const topBandBot = br.top + br.height * (6.2 / 220);
          const botBandTop = br.top + br.height * (213.8 / 220);
          if (tr.top < topBandBot + 0.5) issues.push(`"${label}" meets top lib-tool band (${Math.round(tr.top - br.top)} < ${Math.round(topBandBot - br.top)})`);
          if (tr.bottom > botBandTop - 0.5) issues.push(`"${label}" meets bottom lib-tool band (${Math.round(tr.bottom - br.top)} > ${Math.round(botBandTop - br.top)})`);
        } else {
          const upBandBot = br.top + br.height * (41.2 / 220);
          const loBandTop = br.top + br.height * (160.8 / 220);
          if (tr.top < upBandBot + 0.5) issues.push(`"${label}" (label) meets upper raised band (${Math.round(tr.top - br.top)} < ${Math.round(upBandBot - br.top)})`);
          if (tr.bottom > loBandTop - 0.5) issues.push(`"${label}" (label) meets lower raised band (${Math.round(tr.bottom - br.top)} > ${Math.round(loBandTop - br.top)})`);
          for (let pi = 1; pi < paths.length; pi++) {
            const pr = paths[pi].getBoundingClientRect();
            if (tr.top < pr.bottom + 0.5 && tr.bottom > pr.top - 0.5) {
              issues.push(`"${label}" (label) meets ornament #${pi} (text ${Math.round(tr.top - br.top)}..${Math.round(tr.bottom - br.top)} vs orn ${Math.round(pr.top - br.top)}..${Math.round(pr.bottom - br.top)})`);
            }
          }
        }
      }
      b.style.transform = turned;
    }
    return issues;
  });

  const ctx = await browser.newContext({ viewport: { width: 1920, height: 1080 }, reducedMotion: 'reduce' });
  await authenticateContext(ctx, srv);
  const page = await ctx.newPage();

  await runner.check('Habitus bare cover keeps its specimen clear of title and author', async () => {
    await page.goto(`${srv.baseUrl}/ui/index.html?fresh&nohint&theme=habitus&light=day#library`, { waitUntil: 'domcontentloaded' });
    await page.waitForSelector('.st-book.face .hb-plate svg');
    const issues = await measureClearance(page);
    ok(!issues.length, issues.join('; '));
  });

  let activeBody = buildCorpus(10);
  await page.route(/\/api\/corpus\.js/, r => r.fulfill({ contentType: 'application/javascript', body: activeBody }));

  await runner.check('10 books in row mode at 1920x1080: no spine title touches head band or ornament in any theme', async () => {
    activeBody = buildCorpus(10);
    for (const theme of THEMES) {
      await page.goto(`${srv.baseUrl}/ui/index.html?fresh&nohint&theme=${theme}&light=day#library`, { waitUntil: 'domcontentloaded' });
      await page.waitForSelector('.st-book, .m-book');
      await page.waitForTimeout(160);
      const issues = await measureClearance(page);
      ok(!issues.length, `${theme} (10 books): ${issues.slice(0, 4).join('; ')}`);
    }
  });

  await runner.check('60 books in case mode at 1920x1080: no spine title touches band or ornament in any theme', async () => {
    activeBody = buildCorpus(60);
    for (const theme of THEMES) {
      await page.goto(`${srv.baseUrl}/ui/index.html?fresh&nohint&theme=${theme}&light=day#library`, { waitUntil: 'domcontentloaded' });
      await page.waitForSelector('.st-book, .m-book');
      await page.waitForTimeout(160);
      const issues = await measureClearance(page);
      ok(!issues.length, `${theme} (60 books): ${issues.slice(0, 4).join('; ')}`);
    }
  });
} finally {
  await browser.close();
  await srv.stop();
}
process.exit(runner.finish() ? 1 : 0);
