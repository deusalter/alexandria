#!/usr/bin/env node
// Library, By shelf density & invariants:
// 1. Short shelves that fit beside each other share a row in shelf order (never reordered), with their headings
//    never touching each other.
// 2. A shelf that needs more than one row never starts mid-row (#2752 invariant preserved).
// 3. No bookcase row is left with a single thin book on a continuation row when it fits in the row above.
// 4. Pressing a book moves no other book against its neighbours.
// Checked across 5, 12, 40 and 200 books over 3, 8 and 15 shelves at 1280x800 and 1920x1080
// in Proof (night), Mordant (day), Habitus (night) and Legenda (night).
import assert from 'node:assert/strict';
import { authenticateContext, createRunner, createSampleEpub, importEpubApi, launchBrowser, startRealServer } from './ui-harness.mjs';

const runner = createRunner();
const srv = await startRealServer();
const browser = await launchBrowser();
const errors = [];

const TITLES = [
  'Walden',
  'The Tide Tables of Bruges',
  'Northern Voyages',
  'Glassmaker Ledger',
  'On Cloud Atlases',
  'Salt Marsh Almanac',
  'Chronicles of the Estuary',
  'Harbour Monologues',
  'Treatise on Pendulums',
  'Letters from Gothenburg',
  'The Brass Astrolabe',
  'Cantos of Aarhus',
];
const AUTHORS = [
  'Henry David Thoreau', 'Sabine Bellini', 'Thomas Orlov', 'Clara Vane',
  'Theodora of Cyrene', 'Willem van Dijk', 'Celia Alverstone', 'Arthur Pendennis',
];
const CLOTHS = ['#2F4F3A', '#1F3F5F', '#7E1F22', '#5A3A26', '#4B2A45', '#2A6A6F', '#5C7C90', '#55643A'];

function makeCounts(total, nShelves) {
  if (nShelves === 3) {
    if (total === 3) return [1, 1, 1];
    if (total === 5) return [1, 2, 2];
    if (total === 12) return [1, 5, 6];
    if (total === 40) return [1, 6, 33];
    return [4, 6, total - 10];
  }
  const out = [1];
  let rem = total - 1;
  for (let i = 1; i < nShelves; i++) {
    const left = nShelves - i;
    const base = Math.max(1, Math.floor(rem / left));
    const take = i === nShelves - 1 ? rem : Math.max(1, Math.min(rem - (left - 1), base + ((i % 3) - 1)));
    out.push(take);
    rem -= take;
  }
  return out;
}

// Build a synthetic corpus whose "By shelf" groups match the desired shelf counts cleanly:
// Group 0 -> Reading, Group 1 -> Finished (when <=5), Group 2 -> Waiting (when <=6),
// remaining groups -> distinct century/era buckets (each >=5 books or grouped by year).
function corpusFor(baseCorpus, total, nShelves) {
  const counts = makeCounts(total, nShelves);
  return baseCorpus + `;(() => {
    const A = ALEXANDRIA, base = A.works[0], prevGet = A.get;
    const titles = ${JSON.stringify(TITLES)};
    const authors = ${JSON.stringify(AUTHORS)};
    const cloths = ${JSON.stringify(CLOTHS)};
    const counts = ${JSON.stringify(counts)};
    const works = [];
    let idx = 0;
    const eraYears = [350, 1150, 1620, 1730, 1820, 1865, 1910, 1935, 1955, 1975, 1995, 2015, 2024];
    for (let g = 0; g < counts.length; g++) {
      const n = counts[g];
      for (let j = 0; j < n; j++) {
        idx++;
        const id = 'w-d-' + idx;
        let status = 'unread', progress = 0, year = eraYears[Math.min(eraYears.length - 1, Math.max(0, g - 2))] + (j % 4);
        if (g === 0) { status = 'reading'; progress = 0.32; year = 1854; }
        else if (g === 1 && n <= 5 && counts.length > 3) { status = 'read'; progress = 1; year = 1880 + j; }
        else if ((g === 1 && counts.length === 3 && n <= 6) || (g === 2 && n <= 6 && counts.length > 3)) { status = 'unread'; progress = 0; year = 1920 + j; }
        works.push({
          ...base,
          id,
          workId: id,
          title: titles[(idx - 1) % titles.length] + (idx > titles.length ? ' ' + idx : ''),
          short: '',
          author: authors[(idx - 1) % authors.length],
          authorSort: authors[(idx - 1) % authors.length],
          year,
          pages: 180 + (idx * 47) % 480,
          heightMm: 192 + (idx * 13) % 48,
          spineMm: 18 + (idx * 7) % 24,
          spineColor: cloths[(idx - 1) % cloths.length],
          status,
          progress,
          lastOpened: status === 'reading' ? '2026-06-20T10:00:00Z' : null,
          acquired: '2026-05-' + String(Math.max(1, 28 - (idx % 27))).padStart(2, '0'),
          annotationCount: idx % 5 === 0 ? (idx % 12) : 0,
          description: '',
        });
      }
    }
    A.works.splice(0, A.works.length, ...works);
    A.manuscripts.splice(0, A.manuscripts.length);
    const by = new Map(works.map(w => [w.id, w]));
    A.get = (id) => by.get(id) || prevGet(id);
  })();`;
}

try {
  await importEpubApi(srv.baseUrl, createSampleEpub({
    title: 'Walden',
    author: 'Henry David Thoreau',
    description: '<p>I went to the woods because I wished to live deliberately.</p>',
  }), 'walden.epub');
  const baseCorpus = await (await fetch(`${srv.baseUrl}/api/corpus.js`, { headers: srv.headers })).text();

  const ctx = await browser.newContext({ viewport: { width: 1920, height: 1080 }, reducedMotion: 'reduce' });
  await authenticateContext(ctx, srv);
  const page = await ctx.newPage();
  page.setDefaultTimeout(25000);
  page.on('pageerror', (e) => errors.push(e.message));

  let curTotal = 40, curShelves = 8, curSort = 'room', navSeq = 0;
  await page.route('**/api/corpus.js*', (r) => r.fulfill({ contentType: 'text/javascript; charset=utf-8', body: corpusFor(baseCorpus, curTotal, curShelves) }));
  await page.route('**/api/start.js*', (r) => r.fulfill({
    contentType: 'text/javascript; charset=utf-8',
    body: `window.ALEXANDRIA_STATE = ${JSON.stringify({ nav: 'left', textSize: 17, libSort: curSort, libShow: 'all' })}; window.ALEXANDRIA_STATE_META = ${JSON.stringify({ archive: 'dens-' + navSeq, keys: {} })};`,
  }));
  await page.route('**/api/state*', (r) => r.fulfill({ json: { state: { nav: 'left', textSize: 17, libSort: curSort, libShow: 'all' }, meta: { archive: 'dens-' + navSeq, keys: {} } } }));

  async function inspect({ theme, light, width, height, total, shelves, sort = 'room' }) {
    curTotal = total;
    curShelves = shelves;
    curSort = sort;
    navSeq++;
    await page.setViewportSize({ width, height });
    await page.goto(`${srv.baseUrl}/ui/index.html?theme=${theme}&light=${light}&nohint&v=${navSeq}#library`, { waitUntil: 'load', timeout: 45000 });
    await page.waitForSelector('.page.library .shelf [role=option]');
    await page.evaluate(() => document.fonts.ready);
    await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));

    return page.evaluate(() => {
      const shelf = document.querySelector('.page.library .shelf');
      const sr = shelf.getBoundingClientRect();
      const rowsInfo = shelf._rows?.();
      const plan = rowsInfo?.p;
      const mode = shelf.dataset.mode || plan?.mode || '';
      const scrolls = shelf.dataset.scrolls === 'true';

      // Count books actually visible in the viewport on the first screen
      const domBooks = [...shelf.querySelectorAll('[role=option]')];
      let visibleDom = 0;
      for (const el of domBooks) {
        const r = el.getBoundingClientRect();
        if (r.width > 0 && r.height > 0 && r.bottom > sr.top + 4 && r.top < sr.bottom - 4) visibleDom++;
      }

      // Check DOM heading overlaps across rendered rows
      const nameOverlaps = [];
      for (const rowEl of shelf.querySelectorAll('.st-row, .m-row, .st-stage, .m-stage')) {
        if (rowEl.matches('.st-stage, .m-stage') && rowEl.querySelector('.st-row, .m-row')) continue;
        const ns = [...rowEl.querySelectorAll(':scope > .st-group, :scope > .m-name')]
          .map((el) => ({ text: el.textContent.trim(), r: el.getBoundingClientRect() }))
          .filter((n) => n.r.width > 0 && n.r.height > 0)
          .sort((a, b) => a.r.left - b.r.left);
        for (let i = 1; i < ns.length; i++) {
          if (ns[i].r.left < ns[i - 1].r.right - 0.5) {
            nameOverlaps.push(`${ns[i - 1].text} (${Math.round(ns[i - 1].r.right)}) overlaps ${ns[i].text} (${Math.round(ns[i].r.left)})`);
          }
        }
      }

      // Check #2752 invariant & row metrics on the plan when in case mode
      const violations = [];
      let singleThinOrphans = 0;
      let sharedRows = 0;
      let planVis = visibleDom;
      let totalRows = 1;
      if (plan?.rows) {
        totalRows = plan.rows.length;
        const visRows = plan.scrolls ? (plan.shown || 1) : plan.rows.length;
        planVis = plan.rows.slice(0, visRows).reduce((s, r) => s + r.books.length, 0);
        let col0Group = null;
        for (let ri = 0; ri < plan.rows.length; ri++) {
          const r = plan.rows[ri];
          if (!r.books.length) continue;
          if ((r.names || []).length >= 2) sharedRows++;
          const first = r.books[0];
          const ownHead = (r.names || []).find((n) => Math.abs(n.x - first.x) <= 4);
          if (ownHead) {
            col0Group = ownHead.name;
          } else if (col0Group && r.group && r.group !== col0Group) {
            violations.push(`row ${ri}: ${r.group} stands under ${col0Group} without heading`);
          }
          if (r.continued && r.books.length === 1 && !r.books[0].face && !r.books[0].flat) {
            singleThinOrphans++;
          }
        }
      }

      return { mode, scrolls, totalRows, planVis, visibleDom, sharedRows, violations, nameOverlaps, singleThinOrphans };
    });
  }

  await runner.check('Proof night at 1280x800 and 1920x1080: cover-only dense rows across 5, 12, 40 and 200 books over 3, 8 and 15 shelves with zero violations or touching names', async () => {
    for (const [width, height] of [[1280, 800], [1920, 1080]]) {
      for (const [total, shelves] of [[5, 3], [12, 3], [12, 8], [40, 3], [40, 8], [40, 15], [200, 3], [200, 8], [200, 15]]) {
        const sort = shelves >= 8 ? 'year' : 'room';
        const res = await inspect({ theme: 'proof', light: 'night', width, height, total, shelves, sort });
        console.log(`proof/night ${width}x${height} ${total}b/${shelves}sh (${sort}): vis=${res.planVis} (dom=${res.visibleDom}) rows=${res.totalRows} scrolls=${res.scrolls} shared=${res.sharedRows}`);
        assert.deepEqual(res.violations, [], `Proof ${width}x${height} ${total}b/${shelves}sh: #2752 violation`);
        assert.deepEqual(res.nameOverlaps, [], `Proof ${width}x${height} ${total}b/${shelves}sh: shelf name overlap`);
        if (total === 12 && shelves === 3) {
          assert.equal(res.scrolls, false, `Proof ${width}x${height} 12b/3sh should fit on one screen without scrolling`);
        }
        if (total === 40 && width === 1280) {
          assert.ok(res.planVis >= (shelves === 3 ? 6 : 10), `Proof 1280 40b/${shelves}sh: too sparse (vis=${res.planVis})`);
        }
        if (total === 40 && width === 1920) {
          assert.ok(res.planVis >= 14, `Proof 1920 40b/${shelves}sh: too sparse (vis=${res.planVis})`);
        }
      }
    }
  });

  await runner.check('Proof covers carry whole titles without side labels, hit target cover heights (12/40/200 at 1280 and 1920), keep shelf names close above covers, and hold cover size when details open', async () => {
    const measureProof = async (width, height, total, shelves) => {
      curTotal = total;
      curShelves = shelves;
      curSort = 'room';
      navSeq++;
      await page.setViewportSize({ width, height });
      const longCorpus = corpusFor(baseCorpus, total, shelves) + `;(() => {
        const A = ALEXANDRIA;
        if (A.works[1]) { A.works[1].title = 'The Measure of Trigonometric Portolans'; A.works[1].author = 'Alvaro Q. Bouchard'; A.works[1].authorSort = 'Bouchard, Alvaro Q.'; }
        if (A.works[2]) { A.works[2].title = 'Notes Toward Rubricated Collation Notes'; A.works[2].author = 'Joachim Hargreaves'; A.works[2].authorSort = 'Hargreaves, Joachim'; }
        if (A.works[3]) { A.works[3].title = 'Principles of Solar Observatories'; A.works[3].author = 'Theodora of Cyrene'; A.works[3].authorSort = 'Theodora of Cyrene'; }
      })();`;
      await page.route('**/api/corpus.js*', (r) => r.fulfill({ contentType: 'text/javascript; charset=utf-8', body: longCorpus }));
      await page.goto(`${srv.baseUrl}/ui/index.html?theme=proof&light=night&nohint&v=${navSeq}#library`, { waitUntil: 'load', timeout: 45000 });
      await page.waitForSelector('.page.library .shelf .p-plate');
      await page.evaluate(() => document.fonts.ready);
      await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
      return page.evaluate(() => {
        const shelf = document.querySelector('.page.library .shelf');
        const sideWords = shelf.querySelectorAll('.p-words').length;
        const plates = [...shelf.querySelectorAll('.p-plate')].map((c) => c.getBoundingClientRect());
        const avgH = Math.round(plates.reduce((s, r) => s + r.height, 0) / Math.max(1, plates.length));
        const titles = [...shelf.querySelectorAll('.p-cov-title')];
        const authors = [...shelf.querySelectorAll('.p-cov-author')];
        const ellipsisTitles = titles.filter((t) => t.textContent.includes('…')).map((t) => t.textContent);
        const clippedTitles = titles.filter((t) => t.scrollHeight > t.clientHeight + 2 || t.scrollWidth > t.clientWidth + 2).map((t) => t.textContent);
        const ellipsisAuthors = authors.filter((a) => a.textContent.includes('…')).map((a) => a.textContent);
        const nameGaps = [];
        for (const row of shelf.querySelectorAll('.st-row')) {
          const firstFace = row.querySelector('.p-face')?.getBoundingClientRect();
          if (!firstFace) continue;
          for (const g of row.querySelectorAll(':scope > .st-group')) {
            const gr = g.getBoundingClientRect();
            if (gr.width > 0 && gr.height > 0) nameGaps.push(Math.round(firstFace.top - gr.bottom));
          }
        }
        return {
          sideWords,
          avgH,
          scrolls: shelf.dataset.scrolls === 'true',
          ellipsisTitles,
          clippedTitles,
          ellipsisAuthors,
          minGap: nameGaps.length ? Math.min(...nameGaps) : null,
          maxGap: nameGaps.length ? Math.max(...nameGaps) : null,
          t1: document.querySelector('#book-w-d-2 .p-cov-title')?.textContent || '',
          t2: document.querySelector('#book-w-d-3 .p-cov-title')?.textContent || '',
        };
      });
    };

    try {
      const m1920_12 = await measureProof(1920, 1080, 12, 3);
      const m1920_40 = await measureProof(1920, 1080, 40, 8);
      const m1920_200 = await measureProof(1920, 1080, 200, 15);
      const m1280_40 = await measureProof(1280, 800, 40, 8);
      const m1280_200 = await measureProof(1280, 800, 200, 15);
      console.log('Proof cover-only metrics:', JSON.stringify({ m1920_12, m1920_40, m1920_200, m1280_40, m1280_200 }));

      for (const [label, m, lo, hi] of [
        ['1920 12b', m1920_12, 220, 310],
        ['1920 40b', m1920_40, 195, 260],
        ['1920 200b', m1920_200, 195, 260],
        ['1280 40b', m1280_40, 160, 210],
        ['1280 200b', m1280_200, 160, 210],
      ]) {
        assert.equal(m.sideWords, 0, `${label}: must not render side labels`);
        assert.ok(m.avgH >= lo && m.avgH <= hi, `${label}: cover height ${m.avgH}px outside ${lo}–${hi}px`);
        assert.deepEqual(m.ellipsisTitles, [], `${label}: cover titles must not contain ellipsis`);
        assert.deepEqual(m.clippedTitles, [], `${label}: cover titles must not clip`);
        assert.deepEqual(m.ellipsisAuthors, [], `${label}: cover authors must not contain ellipsis`);
        if (m.minGap != null) {
          assert.ok(m.minGap >= 4 && m.maxGap <= 34, `${label}: shelf name gap out of range (${m.minGap}..${m.maxGap}px)`);
        }
      }
      assert.equal(m1920_12.scrolls, false, '1920 12b should fit on one screen without scrolling');
      assert.equal(m1920_40.t1, 'The Measure of Trigonometric Portolans');
      assert.equal(m1920_40.t2, 'Notes Toward Rubricated Collation Notes');

      // Clicking a book to open details keeps Proof cover size unchanged (#2731) and fits the flap cleanly.
      for (const [w, h] of [[1920, 1080], [1280, 800]]) {
        await measureProof(w, h, 40, 8);
        const beforeH = await page.evaluate(() => Math.round(document.querySelector('.page.library .shelf .p-plate').getBoundingClientRect().height));
        await page.locator('.page.library .shelf [role=option]').first().click();
        await page.waitForSelector('.lib-flap:not([hidden]) .lib-flap-title');
        await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
        const after = await page.evaluate(() => {
          const pl = document.querySelector('.page.library .shelf .p-plate').getBoundingClientRect();
          const shelf = document.querySelector('.page.library .shelf').getBoundingClientRect();
          const flap = document.querySelector('.lib-flap:not([hidden])').getBoundingClientRect();
          return {
            h: Math.round(pl.height),
            flapFits: flap.right <= window.innerWidth + 1 && flap.bottom <= window.innerHeight + 1,
            overlap: shelf.right > flap.left + 2 && shelf.bottom > flap.top + 2,
          };
        });
        assert.ok(Math.abs(after.h - beforeH) <= 3, `Proof ${w}x${h}: cover height changed on details open (${beforeH}px -> ${after.h}px)`);
        assert.equal(after.flapFits, true, `Proof ${w}x${h}: details flap overflowed viewport`);
        assert.equal(after.overlap, false, `Proof ${w}x${h}: shelf overlapped details flap`);
      }
    } finally {
      await page.unroute('**/api/corpus.js*');
      await page.route('**/api/corpus.js*', (r) => r.fulfill({ contentType: 'text/javascript; charset=utf-8', body: corpusFor(baseCorpus, curTotal, curShelves) }));
    }
  });

  await runner.check('Mordant, Habitus, Legenda at 1280x800 and 1920x1080: short shelves share rows cleanly, no touching names, no single-thin-book orphan rows', async () => {
    for (const [theme, light] of [['mordant', 'day'], ['habitus', 'night'], ['legenda', 'night']]) {
      for (const [width, height] of [[1280, 800], [1920, 1080]]) {
        for (const [total, shelves] of [[5, 3], [12, 3], [40, 3], [40, 8], [200, 8], [200, 15]]) {
          const sort = shelves >= 8 ? 'year' : 'room';
          const res = await inspect({ theme, light, width, height, total, shelves, sort });
          console.log(`${theme}/${light} ${width}x${height} ${total}b/${shelves}sh (${sort}): vis=${res.planVis} (dom=${res.visibleDom}) rows=${res.totalRows} scrolls=${res.scrolls} shared=${res.sharedRows} orphans=${res.singleThinOrphans}`);
          assert.deepEqual(res.violations, [], `${theme} ${width}x${height} ${total}b/${shelves}sh: #2752 violation`);
          assert.deepEqual(res.nameOverlaps, [], `${theme} ${width}x${height} ${total}b/${shelves}sh: shelf name overlap`);
          assert.equal(res.singleThinOrphans, 0, `${theme} ${width}x${height} ${total}b/${shelves}sh: single-thin-book orphan row`);
          if (total === 40 && width === 1280) {
            assert.ok(res.planVis >= (shelves === 3 ? 20 : 24), `${theme} 1280 40b/${shelves}sh: too sparse (vis=${res.planVis})`);
          }
          if (total === 40 && width === 1920) {
            assert.equal(res.planVis, 40, `${theme} 1920 40b/${shelves}sh: all 40 books should be visible without scrolling`);
          }
        }
      }
    }
  });

  await runner.check('Pressing a book moves no other book against its neighbours across Proof, Mordant, Habitus and Legenda', async () => {
    for (const [theme, light] of [['proof', 'night'], ['mordant', 'day'], ['habitus', 'night'], ['legenda', 'night']]) {
      await inspect({ theme, light, width: 1280, height: 800, total: 40, shelves: 8, sort: 'room' });
      const snap = () => page.evaluate(() => {
        const shelf = document.querySelector('.page.library .shelf');
        const books = [...shelf.querySelectorAll('[role=option]')].slice(0, 10);
        const first = books[0]?.getBoundingClientRect();
        return books.map((el) => {
          const r = el.getBoundingClientRect();
          return { id: el.id, dx: Math.round(r.left - first.left), dy: Math.round(r.top - first.top) };
        });
      });
      const before = await snap();
      assert.ok(before.length >= 6, `${theme}: expected books on shelf`);
      await page.locator(`#${before[2].id}`).click();
      await page.waitForSelector('.lib-flap:not([hidden])');
      await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
      const after = await snap();
      for (let i = 0; i < Math.min(before.length, after.length); i++) {
        assert.equal(after[i].id, before[i].id, `${theme}: book order changed on press`);
        assert.ok(Math.abs(after[i].dx - before[i].dx) <= 2,
          `${theme}: book ${before[i].id} shifted horizontally relative to neighbour (${JSON.stringify(before[i])} -> ${JSON.stringify(after[i])})`);
        if (i !== 2) {
          assert.ok(Math.abs(after[i].dy - before[i].dy) <= 2,
            `${theme}: unpressed book ${before[i].id} shifted vertically (${JSON.stringify(before[i])} -> ${JSON.stringify(after[i])})`);
        }
      }
    }
  });

  await runner.check('500 books at 1280x800 in Mordant, Tacet and Habitus keep Reading covers large with whole titles (no ellipsis)', async () => {
    const readingTitles = [
      'Sensations of Palermo',
      'Snowlines of Palermo',
      'The Book of Rubricated Charters',
      'Studies in Salvage & Average',
    ];
    const big500 = corpusFor(baseCorpus, 500, 15) + `;(() => {
      const A = ALEXANDRIA, titles = ${JSON.stringify(readingTitles)};
      for (let i = 0; i < 4; i++) {
        if (A.works[i]) {
          A.works[i].title = titles[i];
          A.works[i].short = '';
          A.works[i].status = 'reading';
          A.works[i].progress = 0.25 + i * 0.15;
          A.works[i].lastOpened = '2026-06-2' + i + 'T00:00:00Z';
        }
      }
    })();`;
    await page.route('**/api/corpus.js*', (r) => r.fulfill({ contentType: 'text/javascript; charset=utf-8', body: big500 }));
    try {
      for (const theme of ['mordant', 'tacet', 'habitus']) {
        curSort = 'room';
        navSeq++;
        await page.setViewportSize({ width: 1280, height: 800 });
        await page.goto(`${srv.baseUrl}/ui/index.html?theme=${theme}&light=day&nohint&v=${navSeq}#library`, { waitUntil: 'load', timeout: 45000 });
        await page.waitForSelector('.page.library .shelf [role=option]');
        await page.evaluate(() => document.fonts.ready);
        await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
        const got = await page.evaluate(() => {
          const faces = [...document.querySelectorAll('.page.library .shelf .m-book.face, .page.library .shelf .st-book.face')].slice(0, 4);
          return faces.map((el) => {
            const t = el.querySelector('.m-title, .st-title');
            const r = el.getBoundingClientRect();
            return { id: el.id, h: Math.round(r.height), text: t?.textContent?.trim() || '' };
          });
        });
        assert.equal(got.length, 4, `${theme} 500b 1280: expected 4 facing Reading covers, got ${JSON.stringify(got)}`);
        for (const item of got) {
          assert.ok(item.h >= 190, `${theme} 500b 1280 ${item.id}: Reading cover too small (${item.h}px)`);
          assert.ok(item.text.length > 0 && !item.text.includes('…'), `${theme} 500b 1280 ${item.id}: Reading cover title cut with ellipsis (${JSON.stringify(item)})`);
          assert.ok(readingTitles.includes(item.text), `${theme} 500b 1280 ${item.id}: title not whole (${JSON.stringify(item)})`);
        }
      }
    } finally {
      await page.unroute('**/api/corpus.js*');
      await page.route('**/api/corpus.js*', (r) => r.fulfill({ contentType: 'text/javascript; charset=utf-8', body: corpusFor(baseCorpus, curTotal, curShelves) }));
    }
  });

  await runner.check('Proof at 1280x800: a 150-character title shortens at a word with ellipsis, keeps the author visible, and preserves the full title in tooltip and accessible name', async () => {
    const t150 = 'The Life and Opinions of Tristram Shandy, Gentleman, Including Sundry Digressions on Fortifications, Hobby-Horses, and the Siege of Namur in Nine Volumes';
    const t120 = 'An Account of the Voyages Undertaken by the Order of His Present Majesty for Making Discoveries in the Southern Hemisphere';
    const longBody = corpusFor(baseCorpus, 40, 8) + `;(() => {
      const A = ALEXANDRIA;
      if (A.works[0]) { A.works[0].title = ${JSON.stringify(t150)}; A.works[0].short = ''; A.works[0].author = 'Laurence Sterne'; A.works[0].authorSort = 'Sterne, Laurence'; }
      if (A.works[1]) { A.works[1].title = ${JSON.stringify(t120)}; A.works[1].short = ''; A.works[1].author = 'Bartholomew Alexander Pendennis'; A.works[1].authorSort = 'Pendennis, Bartholomew Alexander'; }
    })();`;
    await page.route('**/api/corpus.js*', (r) => r.fulfill({ contentType: 'text/javascript; charset=utf-8', body: longBody }));
    try {
      curSort = 'room';
      navSeq++;
      await page.setViewportSize({ width: 1280, height: 800 });
      await page.goto(`${srv.baseUrl}/ui/index.html?theme=proof&light=night&nohint&v=${navSeq}#library`, { waitUntil: 'load', timeout: 45000 });
      await page.waitForSelector('#book-w-d-1 .p-cover-band');
      await page.evaluate(() => document.fonts.ready);
      await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
      const res = await page.evaluate(() => ['book-w-d-1', 'book-w-d-2'].map((id) => {
        const opt = document.getElementById(id);
        const book = opt?.querySelector('.p-book');
        const face = opt?.querySelector('.p-face');
        const band = opt?.querySelector('.p-cover-band');
        const title = opt?.querySelector('.p-cov-title');
        const author = opt?.querySelector('.p-cov-author');
        const fr = face?.getBoundingClientRect();
        const br = band?.getBoundingClientRect();
        const ar = author?.getBoundingClientRect();
        return {
          id,
          ariaLabel: opt?.getAttribute('aria-label') || '',
          tooltip: book?.getAttribute('title') || '',
          shownTitle: title?.textContent || '',
          shownAuthor: author?.textContent || '',
          bandOverflow: band ? band.scrollHeight - band.clientHeight : -1,
          authorVisible: Boolean(ar && br && fr && ar.height >= 10 && ar.bottom <= br.bottom + 1.5 && ar.bottom <= fr.bottom + 1.5),
        };
      }));
      for (const [idx, fullTitle, surname] of [[0, t150, 'Sterne'], [1, t120, 'Pendennis']]) {
        const item = res[idx];
        assert.ok(item.bandOverflow <= 2, `${item.id}: cover band silently clipped (overflow=${item.bandOverflow}px): ${JSON.stringify(item)}`);
        assert.equal(item.authorVisible, true, `${item.id}: author pushed off or clipped: ${JSON.stringify(item)}`);
        assert.ok(item.shownAuthor.includes(surname) && !item.shownAuthor.includes('…'), `${item.id}: expected visible author surname ${surname}, got ${JSON.stringify(item)}`);
        assert.ok(item.ariaLabel.includes(fullTitle), `${item.id}: accessible name must carry full title`);
        if (item.shownTitle !== fullTitle) {
          assert.ok(item.shownTitle.endsWith('…'), `${item.id}: shortened title must end with ellipsis: ${JSON.stringify(item)}`);
          assert.equal(item.tooltip, fullTitle, `${item.id}: tooltip must carry full title when shortened`);
        }
      }
    } finally {
      await page.unroute('**/api/corpus.js*');
      await page.route('**/api/corpus.js*', (r) => r.fulfill({ contentType: 'text/javascript; charset=utf-8', body: corpusFor(baseCorpus, curTotal, curShelves) }));
    }
  });

  await runner.check('3, 5 and 12 books in Mordant keep the exact same cover height when details open at 1280x800 and 1920x1080', async () => {
    for (const [width, height] of [[1280, 800], [1920, 1080]]) {
      for (const total of [3, 5, 12]) {
        await inspect({ theme: 'mordant', light: 'day', width, height, total, shelves: 3, sort: 'room' });
        const coverHeights = () => page.evaluate(() => {
          const shelf = document.querySelector('.page.library .shelf');
          const books = [...shelf.querySelectorAll('[role=option]')];
          return books.map((el) => ({ id: el.id, face: el.classList.contains('face'), h: Math.round(el.getBoundingClientRect().height) }));
        });
        const before = await coverHeights();
        assert.ok(before.length === total, `Mordant ${width}x${height} ${total}b: expected ${total} books, got ${before.length}`);
        await page.locator(`#${before[0].id}`).click();
        await page.waitForSelector('.lib-flap:not([hidden]) .lib-flap-title');
        await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
        const after = await coverHeights();
        assert.equal(after.length, before.length, `Mordant ${width}x${height} ${total}b: book count changed on details open`);
        for (let i = 0; i < before.length; i++) {
          assert.ok(Math.abs(after[i].h - before[i].h) <= 2,
            `Mordant ${width}x${height} ${total}b: ${before[i].id} changed height when details opened (${before[i].h}px -> ${after[i].h}px)`);
        }
      }
    }
  });

  assert.deepEqual([...new Set(errors)], [], 'no page errors');
} finally {
  await browser.close();
  await srv.stop(false);
}
process.exit(runner.finish());
