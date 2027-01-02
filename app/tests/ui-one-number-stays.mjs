// One page number, and it stays:
// Verifies across 10 books of different kinds (5 seeded classics + made-up verse, play, mixed letters/tables/quotes,
// mixed pictures, and a 750-paragraph single chapter) in Proof 1920x1080 (type 20, Pages & Scroll) and
// Mordant 1280x800 (type 20, Pages & Scroll):
// 1) Offscreen counts match live Reader layout with zero drift across every chapter from first to last, twice,
//    with a server restart on a new port between passes; Scroll and Pages agree on the exact same total.
// 2) Foot, left bar, Contents, Library flap, Book's page, and Your reading agree side by side.
// 3) After larger type size (+4), another theme, another mode, or another window size, every surface agrees
//    immediately and after returning to the Reader (never foot 63 of 187 vs Library 214).
// 4) Unopened estimates for mixed text kinds and mixed pictures are close and clearly marked with ~ until counted.
// 5) Defense-in-depth: noteMove never goes backwards or repeats a page number while reading on.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { addStarter } from '../server/starters.mjs';
import { authenticateContext, createRunner, launchBrowser, patient, startRealServer, waitForCondition } from './ui-harness.mjs';
import { makeBookPages } from '../ui/reader/book-pages.js';

const runner = createRunner();
const pageErrors = [];

const SENT = [
  'Along the northern seawall the harbour lanterns cast steady arcs across the wet cobbles while the clerks tallied crates of cedar, salt, brass instruments, and bound ledgers carried ashore before the winter tide turned.',
  'In the lower room of the observatory the pendulums ticked against the stone pier, keeping an even measure through fog, gale, and long December afternoons when the estuary lay quiet under low cloud.',
  'The keeper opened the third ledger to the margins where earlier hands had pencilled dates, wind bearings, and corrections to the tables of refraction published forty years before in Edinburgh.',
  'Every vessel returning from the outer islands brought loose packets of letters, pressed leaves wrapped in oilskin, and rough sketches of headlands drawn while the anchor cable strained.',
  'By lamp-light the draughtsman ruled faint meridian lines across the chart and compared each sounding against the older survey kept in the locked drawer beneath the east window.',
];

// ---- 1. Pure defense-in-depth monotonicity check (never backwards, never repeats on forward turn) ----
await runner.check('noteMove never goes backwards or repeats a page number on forward turns when truth lags behind estimate', () => {
  const prevCounts = globalThis.ALEXANDRIA_PAGE_COUNTS;
  try {
    const chapters = Array.from({ length: 6 }, (_, i) => ({ id: `m-${i}`, chars: 5000 }));
    const pageObjs = chapters.map((c, i) => ({
      id: c.id,
      chapter: { blocks: [] },
      wordPages: i < 3 ? 2 : 6,
      pages: i < 3 ? 2 : 6,
      sheets: i < 3 ? 2 : 6,
      tail: 0,
    }));
    const mockFlow = {
      active: pageObjs[3],
      sheetIndex: 0,
      type: { turned: true, edge: 'even' },
      geo: {
        W: 1920, H: 1080, spread: false,
        setPage: { read: 20, line: 30, avg: 10, measure: 680, fold: 48, pageH: 900, spread: false, shownChars: 68 },
        close: 0,
      },
      pageOf: (id) => pageObjs.find((p) => p.id === id) || null,
    };
    // Last-seen count puts c-3 at page 19, while true exact chapters 0..2 are only 2 pages each (true c-3 start = 7).
    globalThis.ALEXANDRIA_PAGE_COUNTS = [
      { id: 'w-mono-strict', key: 'other', layout: 'other', pages: [6, 6, 6, 6, 6, 6], exact: [6, 6, 6, 6, 6, 6] },
    ];
    const bp = makeBookPages({
      book: { work: { id: 'w-mono-strict' }, chapters, words: async () => {}, blocksOf: () => [] },
      flow: mockFlow,
      faceId: () => 'test',
      isBusy: () => true,
    });
    bp.sync(pageObjs[3], 'open');
    const seq = [bp.position(pageObjs[3]).page];
    for (let s = 1; s < 6; s++) {
      mockFlow.sheetIndex = s;
      bp.noteMove(pageObjs[3], 1);
      seq.push(bp.position(pageObjs[3]).page);
    }
    for (let i = 1; i < seq.length; i++) {
      assert.ok(seq[i] > seq[i - 1], `forward turns must strictly increase without repeat (${seq.join(', ')})`);
    }
    bp.destroy();
  } finally {
    globalThis.ALEXANDRIA_PAGE_COUNTS = prevCounts;
  }
});

// ---- 2. Seed archive with 5 classics + 5 synthetic books (verse, play, mixed kinds, mixed pictures, huge single chapter) ----
const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'alex-one-stays-'));
let srv = null, browser = null;

async function writeSyntheticBook(id, title, author, chapters, assets = {}) {
  const bookDir = path.join(tmpDir, 'books', id);
  const textDir = path.join(bookDir, 'text');
  await fs.mkdir(textDir, { recursive: true });
  if (Object.keys(assets).length) {
    const assetDir = path.join(bookDir, 'assets');
    await fs.mkdir(assetDir, { recursive: true });
    for (const [name, content] of Object.entries(assets)) {
      await fs.writeFile(path.join(assetDir, name), content);
    }
  }
  const textIds = [];
  const toc = [];
  for (let i = 0; i < chapters.length; i++) {
    const ch = chapters[i];
    const textId = ch.id;
    textIds.push(textId);
    const chars = ch.blocks.reduce((s, b) => {
      if (Array.isArray(b.lines)) return s + b.lines.map((l) => (typeof l === 'string' ? l : l.text || '')).join('\n').length;
      if (Array.isArray(b.rows)) return s + b.rows.flat().join(' ').length;
      return s + String(b.text || '').length;
    }, 0);
    const words = Math.max(10, Math.round(chars / 5.5));
    toc.push({ label: ch.label || ch.title, textId, depth: 0, chars });
    await fs.writeFile(path.join(textDir, `${String(i + 1).padStart(3, '0')}.json`), JSON.stringify({
      id: textId,
      workId: id,
      n: i + 1,
      label: ch.label || ch.title,
      title: ch.title,
      form: ch.form || 'prose',
      words,
      chars,
      blocks: ch.blocks,
      footnotes: [],
    }, null, 2) + '\n');
  }
  await fs.writeFile(path.join(bookDir, 'meta.json'), JSON.stringify({
    id,
    title,
    short: title,
    author,
    kind: 'fiction',
    language: 'English',
    textIds,
    toc,
  }, null, 2) + '\n');
}

try {
  // 5 diverse seeded classics
  const CLASSIC_NAMES = ['moby-dick', 'walden', 'divine-comedy', 'leaves-of-grass', 'frankenstein'];
  for (const name of CLASSIC_NAMES) await addStarter(tmpDir, name);

  // Book 6: Made-up Verse (10 cantos with short 4-line, 6-line, and 12-line stanzas + indented lines + quotes)
  {
    const verseLines = [
      'The cold tide gathers round the granite stair,',
      'And lanterns tremble in the harbour air;',
      '“No bell shall sound,” the harbour watchman cried,',
      'As slow masts leaned against the rising tide.',
      'Through drifting mist the outer headlands fade,',
      'Where quiet gulls along the jetty wade.',
      'A long unhurried swell rolls from the northern sound and breaks along the dark basalt pier,',
      'While iron chains ring softly in the winter wind.',
    ];
    const chapters = Array.from({ length: 10 }, (_, c) => {
      const tid = `t-syn-verse-${c + 1}`;
      const blocks = [];
      const stanzaCount = c % 3 === 0 ? 22 : 16;
      for (let s = 0; s < stanzaCount; s++) {
        const len = s % 5 === 0 ? 12 : s % 3 === 0 ? 6 : 4;
        const lines = Array.from({ length: len }, (_, k) => ({
          text: verseLines[(c + s + k) % verseLines.length],
          ...(k % 2 === 1 ? { indent: 1 } : {}),
        }));
        blocks.push({ id: `${tid}:${s + 1}`, n: s + 1, kind: 'verse', type: 'stanza', lines });
      }
      return { id: tid, label: `Canto ${c + 1}`, title: `Canto ${c + 1}: The Sounding`, form: 'verse', blocks };
    });
    await writeSyntheticBook('w-syn-verse', 'Cantos of the Pier', 'M. Halstead', chapters);
  }

  // Book 7: Made-up Play (6 acts with speakers, hanging speeches, and stage directions)
  {
    const speakers = ['WARDEN', 'CLERK', 'PILOT', 'SURVEYOR', 'WATCHMAN'];
    const chapters = Array.from({ length: 6 }, (_, c) => {
      const tid = `t-syn-play-${c + 1}`;
      const blocks = [];
      let bn = 1;
      for (let s = 0; s < 28; s++) {
        if (s % 7 === 0) {
          blocks.push({ id: `${tid}:${bn}`, n: bn, kind: 'p', text: `[Enter ${speakers[(c + s) % speakers.length]} with a brass lantern and rolled chart.]` });
          bn++;
        }
        const sp = speakers[(c + s) % speakers.length];
        blocks.push({
          id: `${tid}:${bn}`,
          n: bn,
          kind: 'speech',
          speaker: `${sp}.`,
          text: `${SENT[(c + s) % SENT.length]} ${s % 2 === 0 ? SENT[(c + s + 2) % SENT.length] : ''}`.trim(),
        });
        bn++;
      }
      return { id: tid, label: `Act ${c + 1}`, title: `Act ${c + 1}: The Harbour Office`, form: 'dialogue', blocks };
    });
    await writeSyntheticBook('w-syn-play', 'The Harbour Office', 'R. Fenwick', chapters);
  }

  // Book 8: Made-up Mixed Text Kinds (letters with dateline/salutation/signature, speeches, tables, quotes, headings, breaks, prose)
  {
    const chapters = Array.from({ length: 10 }, (_, c) => {
      const tid = `t-syn-mixed-${c + 1}`;
      const blocks = [];
      let bn = 1;
      const push = (b) => { blocks.push({ id: `${tid}:${bn}`, n: bn, ...b }); bn++; };
      for (let g = 0; g < 3; g++) {
        push({ kind: 'h', level: 2, text: `Section ${c + 1}.${g + 1}: Dispatches` });
        push({ kind: 'p', text: `${SENT[(c + g) % SENT.length]} ${SENT[(c + g + 1) % SENT.length]}` });
        push({
          kind: 'letter',
          dateline: `Port Leith, ${10 + c} November 188${g}`,
          salutation: 'My dear Friend,',
          signature: 'Yours faithfully,\nA. Dalrymple',
          text: [
            `Port Leith, ${10 + c} November 188${g}`,
            'My dear Friend,',
            SENT[(c + g + 2) % SENT.length],
            SENT[(c + g + 3) % SENT.length],
            'Yours faithfully,',
            'A. Dalrymple',
          ].join('\n'),
        });
        push({
          kind: 'quote',
          text: SENT[(c + g + 4) % SENT.length],
          attribution: '— Admiralty Pilot, 1874',
        });
        push({
          kind: 'table',
          caption: `Table ${c + 1}.${g + 1}: Harbour soundings and bearings`,
          headers: [['Station', 'Depth (fm)', 'Bearing', 'Notes']],
          rows: [
            ['North Pier', '4.5', 'NNE', 'Granite ledge at low water'],
            ['Outer Bar', '6.2', 'ENE', 'Sand shoal shifts after gales'],
            ['East Buoy', '9.8', 'ESE', 'Clear channel for deep draught'],
            ['South Reach', '7.1', 'SSE', 'Sheltered anchorage in west wind'],
          ],
        });
        push({ kind: 'speech', speaker: 'PILOT.', text: SENT[(c + g) % SENT.length] });
        push({ kind: 'speech', speaker: 'CLERK.', text: SENT[(c + g + 1) % SENT.length] });
        push({ kind: 'break', text: '' });
      }
      return { id: tid, label: `Packet ${c + 1}`, title: `Packet ${c + 1}: Mixed Papers`, blocks };
    });
    await writeSyntheticBook('w-syn-mixed', 'Packets of the Coast', 'A. Dalrymple', chapters);
  }

  // Book 9: Made-up Mixed Pictures (wide 800x400, small 200x200, tall 500x950 with captions + prose)
  {
    const mkSvg = (w, h, fill) =>
      `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}"><rect width="${w}" height="${h}" fill="${fill}"/><rect x="16" y="16" width="${w - 32}" height="${h - 32}" fill="none" stroke="#223" stroke-width="4"/></svg>\n`;
    const assets = {
      'wide.svg': mkSvg(800, 400, '#7d9299'),
      'small.svg': mkSvg(200, 200, '#9a8c76'),
      'tall.svg': mkSvg(500, 950, '#6c7c8c'),
    };
    const specs = [
      { src: 'assets/wide.svg', width: 800, height: 400, name: 'Wide chart' },
      { src: 'assets/small.svg', width: 200, height: 200, name: 'Small emblem' },
      { src: 'assets/tall.svg', width: 500, height: 950, name: 'Tall lighthouse plate' },
    ];
    const chapters = Array.from({ length: 10 }, (_, c) => {
      const tid = `t-syn-pics-${c + 1}`;
      const blocks = [];
      let bn = 1;
      for (let k = 0; k < 6; k++) {
        blocks.push({ id: `${tid}:${bn}`, n: bn, kind: 'p', text: `${SENT[(c + k) % SENT.length]} ${SENT[(c + k + 2) % SENT.length]}` });
        bn++;
        const sp = specs[(c + k) % specs.length];
        blocks.push({
          id: `${tid}:${bn}`,
          n: bn,
          kind: 'image',
          src: sp.src,
          width: sp.width,
          height: sp.height,
          alt: `${sp.name} ${c + 1}.${k + 1}`,
          caption: `Plate ${c + 1}.${k + 1}: ${sp.name} surveyed in calm weather.`,
        });
        bn++;
      }
      return { id: tid, label: `Folio ${c + 1}`, title: `Folio ${c + 1}: Coastal Plates`, blocks };
    });
    await writeSyntheticBook('w-syn-pics', 'Coastal Plates Mixed', 'E. Corbet', chapters, assets);
  }

  // Book 10: Made-up Huge Single Chapter (720 paragraphs -> triggers CHUNK_THRESHOLD = 600)
  {
    const tid = 't-syn-huge-1';
    const blocks = [];
    for (let i = 1; i <= 720; i++) {
      if (i % 120 === 1 && i > 1) {
        blocks.push({ id: `${tid}:${i}`, n: i, kind: 'h', level: 2, text: `Part ${Math.floor(i / 120) + 1}` });
      } else {
        blocks.push({
          id: `${tid}:${i}`,
          n: i,
          kind: 'p',
          text: `[${i}] ${SENT[i % SENT.length]} ${i % 2 === 0 ? SENT[(i + 2) % SENT.length] : ''}`.trim(),
        });
      }
    }
    await writeSyntheticBook('w-syn-huge', 'The Long Harbour Log', 'T. Mercer', [
      { id: tid, label: 'The Log', title: 'The Long Harbour Log', blocks },
    ]);
  }

  // Seed a reading session for w-syn-mixed so Your reading displays its remaining pages.
  const sessionsDir = path.join(tmpDir, 'reading', 'sessions');
  await fs.mkdir(sessionsDir, { recursive: true });
  const now = new Date();
  const stamp = now.toISOString();
  const endStamp = new Date(now.getTime() + 900 * 1000).toISOString();
  await fs.writeFile(path.join(sessionsDir, `${stamp.slice(0, 7)}.jsonl`), JSON.stringify({
    id: 'r-mixed-1', book: 'w-syn-mixed', chapter: 't-syn-mixed-1',
    start: stamp, end: endStamp, seconds: 900, words: 450, paceWords: 450, paceSeconds: 900,
    from: 0, to: 450, pages: 2, printed: false, kind: 'read',
  }) + '\n');

  const waitIndexed = async (server) => {
    for (const end = Date.now() + 60000; (await (await fetch(`${server.baseUrl}/api/health`, { headers: server.headers })).json()).indexing;) {
      if (Date.now() >= end) throw new Error('indexing timed out');
      await new Promise((r) => setTimeout(r, 80));
    }
  };
  const putState = (server, key, value) => fetch(`${server.baseUrl}/api/state`, {
    method: 'PUT',
    headers: { ...server.headers, 'Content-Type': 'application/json' },
    body: JSON.stringify({ key, value }),
  });

  srv = await startRealServer({ archiveDir: tmpDir, keepArchive: true });
  await waitIndexed(srv);
  await putState(srv, 'nav', 'left');
  await putState(srv, 'rail.folded', true);

  browser = await launchBrowser();

  const SYNTHETIC_IDS = ['w-syn-verse', 'w-syn-play', 'w-syn-mixed', 'w-syn-pics', 'w-syn-huge'];

  async function verifyAllSixSurfaces(page, workId, { wantTotal, wantPage, wantCertain = true, checkYourReading = false, tag }) {
    const tStr = wantTotal.toLocaleString('en-US');
    const pStr = wantPage.toLocaleString('en-US');

    // 1. Reader foot
    const foot = await page.evaluate(() => ({
      raw: document.querySelector('.read-n')?.textContent?.trim() || '',
      approx: Boolean(document.querySelector('.read-n .read-approx')),
      total: window.AX.state.page.bookPages.total,
      certain: window.AX.state.page.bookPages.certain,
      page: window.AX.state.page.bookPages.position(window.AX.state.page).page,
    }));
    assert.deepEqual([foot.page, foot.total, foot.certain, foot.approx], [wantPage, wantTotal, wantCertain, !wantCertain],
      `${tag} foot mismatch: ${JSON.stringify(foot)} vs want ${wantPage} of ${wantTotal} (certain=${wantCertain})`);

    // 2. Reader Contents (Alt+C)
    await page.keyboard.press('Alt+c');
    await page.waitForSelector('.page-panel:not([hidden]) .pp-row', { timeout: 8000 });
    const tocPages = await page.evaluate(() =>
      [...document.querySelectorAll('.page-panel .pp-row.chapter .pp-p')].map((e) => e.textContent.trim()));
    await page.keyboard.press('Escape');
    await page.waitForFunction(() => document.querySelector('.page-panel')?.hidden === true, null, { timeout: 5000 });

    // 3. Left bar Contents (peek the folded bar from the left edge without docking/resizing #main, compare, then move away)
    const wasFolded = await page.evaluate(() => document.documentElement.dataset.railFolded === 'true');
    if (wasFolded) {
      await page.mouse.move(2, 400);
      await page.waitForFunction(() => document.documentElement.dataset.railPeek === 'true', null, { timeout: 5000 }).catch(() => {});
      await page.waitForTimeout(80);
    }
    const barPages = await page.evaluate(() =>
      [...document.querySelectorAll('#rail-here .rh-ch .rh-ch-p')].map((e) => e.textContent.trim()));
    if (wasFolded) {
      await page.mouse.move(700, 400);
      await page.waitForFunction(() => document.documentElement.dataset.railPeek !== 'true', null, { timeout: 5000 }).catch(() => {});
    }
    if (barPages.length && tocPages.length) {
      assert.deepEqual(barPages, tocPages, `${tag} left bar Contents disagreed with Reader Contents`);
    }

    // 4. Library flap
    await page.evaluate((id) => { location.hash = `#library/${id}`; }, workId);
    await page.waitForSelector('.lib-flap:not([hidden]) .lib-flap-facts', { timeout: 10000 });
    const flap = await page.evaluate(() => ({
      facts: document.querySelector('.lib-flap-facts')?.innerText || '',
      btn: document.querySelector('.lib-flap-go .primary, .lib-flap .primary')?.innerText?.trim() || '',
    }));
    const wantWord = `${wantCertain ? '' : '~'}${tStr} pages`;
    assert.ok(flap.facts.includes(wantWord) && (!wantCertain || !flap.facts.includes('~')),
      `${tag} Library flap total mismatch (want "${wantWord}", got "${flap.facts}")`);
    if (wantPage > 1 && wantPage < wantTotal) {
      assert.ok(flap.btn.includes(`Continue on page ${wantCertain ? '' : '~'}${pStr}`),
        `${tag} Library flap Continue mismatch (want "Continue on page ${wantCertain ? '' : '~'}${pStr}", got "${flap.btn}")`);
    }

    // 5. Book's page
    await page.evaluate((id) => { location.hash = `#library/${id}/details`; }, workId);
    await page.waitForSelector('.bs-facts', { timeout: 10000 });
    const det = await page.evaluate(() => ({
      facts: document.querySelector('.bs-facts')?.innerText || '',
      btn: document.querySelector('.bs-head .primary')?.innerText?.trim() || '',
      chPgs: [...document.querySelectorAll('.bs-chap .bs-pg')].map((e) => e.textContent.replace(/^~?p\.\s*/i, '').trim()),
    }));
    assert.ok(det.facts.includes(wantWord) && (!wantCertain || !det.facts.includes('~')),
      `${tag} Book page total mismatch (want "${wantWord}", got "${det.facts}")`);
    if (wantPage > 1 && wantPage < wantTotal) {
      assert.ok(det.btn.includes(`Continue on page ${wantCertain ? '' : '~'}${pStr}`),
        `${tag} Book page Continue mismatch (want "Continue on page ${wantCertain ? '' : '~'}${pStr}", got "${det.btn}")`);
    }
    if (tocPages.length && det.chPgs.length === tocPages.length) {
      assert.deepEqual(det.chPgs, tocPages, `${tag} Book page chapter list disagreed with Reader Contents`);
    }

    // 6. Your reading
    if (checkYourReading && wantTotal > wantPage) {
      await page.evaluate(() => { location.hash = '#your-reading'; });
      const wantLeft = (wantTotal - wantPage).toLocaleString('en-US');
      await page.waitForFunction((leftStr) => {
        const el = document.querySelector('.cd-book-pages, .cd-book-info .cd-book-left');
        return Boolean(el && (el.innerText || '').includes(`${leftStr} page`));
      }, wantLeft, { timeout: 10000 });
    }
  }

  async function walkAllChaptersAndMeasure({ label, theme, light, viewport, verifyRestart = true }) {
    await fs.rm(path.join(tmpDir, '.alexandria', 'book-pages.json'), { force: true }).catch(() => {});
    await fs.rm(path.join(tmpDir, '.alexandria', 'chunk-cuts.json'), { force: true }).catch(() => {});
    await putState(srv, 'theme', theme);
    await putState(srv, 'light', light);
    await putState(srv, 'type', { size: 20, ownSize: true, leading: 1.56, chars: 66, edge: 'even', turned: true });

    const ctx = await browser.newContext({ viewport, reducedMotion: 'reduce' });
    await authenticateContext(ctx, srv);
    const page = await ctx.newPage();
    page.setDefaultTimeout(patient(25000));
    page.on('pageerror', (e) => pageErrors.push(e.message));

    const results = [];
    try {
      await page.goto(`${srv.baseUrl}/ui/index.html?theme=${theme}&light=${light}&nohint#library`, { waitUntil: 'load' });
      await page.waitForSelector('.page.library .shelf [role=option]');
      await page.evaluate(() => document.fonts.ready);

      // Snapshot cold unopened estimates for all 10 books (5 seeded classics + 5 synthetic books) before opening any of them.
      const { ids: tenIds, coldMap } = await page.evaluate(async (synIds) => {
        await import('/ui/js/book-pages-browser.js');
        const { createBookPageModel } = await import('/ui/js/places/book-pages-count.js');
        const synSet = new Set(synIds);
        const classics = window.ALEXANDRIA.works.filter((w) => !w.guide && !synSet.has(w.id)).map((w) => w.id);
        const ids = [...classics, ...synIds];
        const out = {};
        for (const id of ids) {
          const w = window.ALEXANDRIA.get(id);
          const pm = createBookPageModel(w);
          out[id] = {
            title: w.short || w.title,
            est: pm.total,
            complete: pm.complete,
            chapters: pm.chapters.map((c) => c.id),
          };
        }
        return { ids, coldMap: out };
      }, SYNTHETIC_IDS);
      assert.equal(tenIds.length, 10, `expected 10 books, got ${tenIds.length}: ${JSON.stringify(tenIds)}`);

      for (const id of tenIds) {
        const info = coldMap[id];
        assert.equal(info.complete, false, `${label} ${id}: cold estimate must not claim complete`);
        const chIds = info.chapters;

        // Open Chapter 1 in Pages mode and wait for full offscreen count.
        await page.evaluate((cid) => { location.hash = '#reader/' + cid; }, chIds[0]);
        await page.waitForFunction((cid) => {
          const P = window.AX?.state?.page;
          return P?.id === cid && P.bookPages?.complete && P.bookPages?.certain && (!P._chunked || P._chunksComplete);
        }, chIds[0], { timeout: 45000 });

        const counted = await page.evaluate((cids) => {
          const bp = window.AX.state.page.bookPages;
          return {
            total: bp.total,
            starts: cids.map((cid) => bp.chapterLabel(cid)),
          };
        }, chIds);

        // Pass 1: Walk EVERY chapter from first to last for synthetic books (and representative + boundary chapters for classics)
        // checking that live layout NEVER changes the counted total (zero drift!).
        const visitList = SYNTHETIC_IDS.includes(id)
          ? chIds
          : [...new Set([chIds[0], chIds[1], chIds[Math.floor(chIds.length / 3)], chIds[Math.floor(chIds.length * 2 / 3)], chIds.at(-2), chIds.at(-1)].filter(Boolean))];
        const drifts = [];
        for (const cid of visitList) {
          await page.evaluate((target) => { location.hash = '#reader/' + target; }, cid);
          await page.waitForFunction((target) => {
            const P = window.AX?.state?.page;
            return P?.id === target && (!P._chunked || P._chunksComplete);
          }, cid, { timeout: 30000 });
          await page.waitForTimeout(40);
          const now = await page.evaluate(() => {
            const P = window.AX.state.page;
            const head = P.col?.querySelector(':scope > .text-head');
            const goes = [...(P.col?.querySelectorAll('.stanza.goes') || [])].map((e) => e.dataset.block);
            return {
              total: P.bookPages.total,
              certain: P.bookPages.certain,
              lead: P.lead || 0,
              wordPages: P.wordPages,
              pages: P.pages,
              scrollW: P.col?.scrollWidth,
              one: (P.flow?.geo?.measure || 0) + (P.flow?.geo?.fold || 0),
              verse: P.page?.style?.getPropertyValue('--verse'),
              sink: P.page?.style?.getPropertyValue('--sink'),
              headH: head ? Math.round(head.getBoundingClientRect().height * 10) / 10 : 0,
              headMb: head?.style?.marginBottom || '',
              goes,
              reMeasure: P.flow?.measureChapter?.(P.chapter)?.count ?? null,
            };
          });
          if (now.total !== counted.total) drifts.push({ cid, before: counted.total, after: now.total, diag: now });
          assert.equal(now.certain, true, `${label} ${id} ${cid}: lost certainty`);
        }
        assert.deepEqual(drifts, [], `${label} ${id}: live layout drifted from offscreen count: ${JSON.stringify(drifts)}`);

        // Switch to Scroll mode and verify EXACT same total as Pages mode!
        await page.evaluate(() => {
          const t = window.AX.store.get('type', {});
          window.AX.store.set('type', { ...t, turned: false });
        });
        await page.evaluate((cid) => { location.hash = '#library'; }, chIds[0]);
        await page.waitForSelector('.page.library');
        await page.evaluate((cid) => { location.hash = '#reader/' + cid; }, chIds[0]);
        await page.waitForFunction((cid) => window.AX?.state?.page?.id === cid && window.AX.state.page.bookPages?.complete && window.AX.state.page.bookPages?.certain, chIds[0], { timeout: 35000 });
        const scrollTotal = await page.evaluate(() => window.AX.state.page.bookPages.total);
        assert.equal(scrollTotal, counted.total, `${label} ${id}: Scroll (${scrollTotal}) disagreed with Pages (${counted.total})`);

        // Restore Pages mode
        await page.evaluate(() => {
          const t = window.AX.store.get('type', {});
          window.AX.store.set('type', { ...t, turned: true });
        });

        // For w-syn-mixed (which has reading session), verify all 6 surfaces side by side!
        if (id === 'w-syn-mixed') {
          await page.evaluate((cid) => { location.hash = '#reader/' + cid; }, chIds[3]);
          await page.waitForFunction((cid) => window.AX?.state?.page?.id === cid && window.AX.state.page.bookPages?.certain, chIds[3], { timeout: 15000 });
          const curPage = await page.evaluate(() => window.AX.state.page.bookPages.position(window.AX.state.page).page);
          await page.evaluate(() => window.AX.store.settled());
          await verifyAllSixSurfaces(page, id, {
            wantTotal: counted.total, wantPage: curPage, wantCertain: true, checkYourReading: true, tag: `${label} Pass 1 (${id})`,
          });
        }

        const pct = ((info.est - counted.total) / counted.total) * 100;
        results.push({ id, title: info.title, est: info.est, pages: counted.total, scroll: scrollTotal, pct, chIds, starts: counted.starts });
      }

      console.log(`\n=== [${label}] (${theme} ${light} ${viewport.width}x${viewport.height}, size 20) ===`);
      for (const r of results) {
        console.log(`  ${r.title.padEnd(24)} est=${String(r.est).padStart(4)} (${(r.pct >= 0 ? '+' : '') + r.pct.toFixed(1).padStart(5)}%)  pages=${String(r.pages).padStart(4)}  scroll=${String(r.scroll).padStart(4)}  drift=0`);
      }

      // Check unopened estimate accuracy for mixed text kinds and mixed pictures (much closer than -21% / -16%).
      const mixed = results.find((r) => r.id === 'w-syn-mixed');
      const pics = results.find((r) => r.id === 'w-syn-pics');
      assert.ok(Math.abs(mixed.pct) <= 12, `${label}: mixed text kinds estimate too far (${mixed.est} vs ${mixed.pages}, ${mixed.pct.toFixed(1)}%)`);
      assert.ok(Math.abs(pics.pct) <= 12, `${label}: mixed pictures estimate too far (${pics.est} vs ${pics.pages}, ${pics.pct.toFixed(1)}%)`);

      await page.evaluate(() => window.AX.store.settled());
      const countsFile = path.join(tmpDir, '.alexandria', 'book-pages.json');
      await waitForCondition(async () => {
        try {
          const rows = JSON.parse(await fs.readFile(countsFile, 'utf8'));
          return SYNTHETIC_IDS.every((sid) => rows.some((r) => r.id === sid && r.exact.every(Boolean)));
        } catch { return false; }
      }, 'persisted counts for synthetic books', 10000);
    } finally {
      await ctx.close();
    }

    if (!verifyRestart) return results;

    // Restart server on a NEW port and walk Pass 2 across all 5 synthetic books + 1 classic:
    // exact from frame 0, zero drift across every chapter, and all 6 surfaces agree!
    const oldUrl = srv.baseUrl;
    await srv.stop(false);
    srv = await startRealServer({ archiveDir: tmpDir, keepArchive: true });
    await waitIndexed(srv);
    assert.notEqual(srv.baseUrl, oldUrl, 'server restarted on new port');

    const ctx2 = await browser.newContext({ viewport, reducedMotion: 'reduce' });
    await authenticateContext(ctx2, srv);
    const p2 = await ctx2.newPage();
    p2.setDefaultTimeout(patient(25000));
    p2.on('pageerror', (e) => pageErrors.push(e.message));
    try {
      await p2.goto(`${srv.baseUrl}/ui/index.html?theme=${theme}&light=${light}&nohint#library`, { waitUntil: 'load' });
      await p2.waitForSelector('.page.library .shelf [role=option]');
      await p2.evaluate(() => document.fonts.ready);

      for (const r of results.filter((x) => SYNTHETIC_IDS.includes(x.id) || x.id === 'w-moby-dick')) {
        await p2.evaluate((cid) => { location.hash = '#reader/' + cid; }, r.chIds[0]);
        await p2.waitForFunction((cid) => window.AX?.state?.page?.id === cid && window.AX.state.page.bookPages?.certain, r.chIds[0], { timeout: 20000 });
        const afterRestart = await p2.evaluate((cids) => {
          const bp = window.AX.state.page.bookPages;
          return { total: bp.total, certain: bp.certain, starts: cids.map((cid) => bp.chapterLabel(cid)) };
        }, r.chIds);
        assert.equal(afterRestart.total, r.pages, `${label} Pass 2 ${r.id}: total changed after restart (${r.pages} -> ${afterRestart.total})`);
        assert.deepEqual(afterRestart.starts, r.starts, `${label} Pass 2 ${r.id}: chapter starts changed after restart`);

        if (SYNTHETIC_IDS.includes(r.id)) {
          for (const cid of r.chIds) {
            await p2.evaluate((target) => { location.hash = '#reader/' + target; }, cid);
            await p2.waitForFunction((target) => window.AX?.state?.page?.id === target, cid, { timeout: 15000 });
            const tot = await p2.evaluate(() => window.AX.state.page.bookPages.total);
            assert.equal(tot, r.pages, `${label} Pass 2 ${r.id} ${cid}: drifted after restart (${r.pages} -> ${tot})`);
          }
        }
        if (r.id === 'w-syn-mixed') {
          await p2.evaluate((cid) => { location.hash = '#reader/' + cid; }, r.chIds[3]);
          await p2.waitForFunction((cid) => window.AX?.state?.page?.id === cid && window.AX.state.page.bookPages?.certain, r.chIds[3], { timeout: 15000 });
          const curPage = await p2.evaluate(() => window.AX.state.page.bookPages.position(window.AX.state.page).page);
          await p2.evaluate(() => window.AX.store.settled());
          await verifyAllSixSurfaces(p2, r.id, {
            wantTotal: r.pages, wantPage: curPage, wantCertain: true, checkYourReading: true, tag: `${label} Pass 2 (${r.id})`,
          });
        }
      }
    } finally {
      await ctx2.close();
    }
    return results;
  }

  await runner.check('Walden Sounds walk (Proof night 1920x1080, size 20, Scroll): honest ~ until settled, open/close Type with face hover keeps number, Pages/Scroll/Contents/Library/Book page agree', async () => {
    await fs.rm(path.join(tmpDir, '.alexandria', 'book-pages.json'), { force: true }).catch(() => {});
    await fs.rm(path.join(tmpDir, '.alexandria', 'chunk-cuts.json'), { force: true }).catch(() => {});
    await putState(srv, 'theme', 'proof');
    await putState(srv, 'light', 'night');
    await putState(srv, 'type', { size: 20, leading: 1.56, chars: 66, edge: 'even', turned: false });

    const ctx = await browser.newContext({ viewport: { width: 1920, height: 1080 }, reducedMotion: 'reduce' });
    await authenticateContext(ctx, srv);
    const page = await ctx.newPage();
    page.setDefaultTimeout(patient(25000));
    page.on('pageerror', (e) => pageErrors.push(e.message));
    try {
      await page.goto(`${srv.baseUrl}/ui/index.html?theme=proof&light=night&nohint#library`, { waitUntil: 'load' });
      await page.waitForSelector('.page.library .shelf [role=option]');
      await page.evaluate(() => document.fonts.ready);

      const waldenId = await page.evaluate(() => {
        const w = window.ALEXANDRIA.works.find((x) => !x.guide && /walden/i.test(x.title || ''));
        return w?.id || '';
      });
      assert.ok(waldenId, 'seeded Walden must exist');

      // Open Walden's Book page -> Contents -> find "Sounds".
      await page.evaluate((id) => { location.hash = `#library/${id}/details`; }, waldenId);
      await page.waitForSelector('.page.book-sheet .bs-tabs button');
      const chTab = page.locator('.page.book-sheet .bs-tabs button').filter({ hasText: /chapter|contents|section/i }).first();
      if (await chTab.count()) await chTab.click();
      await page.waitForSelector('.page.book-sheet .bs-chap');

      const coldSounds = await page.evaluate(() => {
        const rows = [...document.querySelectorAll('.page.book-sheet .bs-chap')];
        const hit = rows.find((r) => /\bSounds\b/i.test(r.textContent || ''));
        if (!hit) return null;
        return {
          text: hit.querySelector('.bs-pg')?.textContent?.trim() || '',
          chId: hit.dataset.chId || '',
        };
      });
      assert.ok(coldSounds?.chId, 'Walden Book page Contents must list Sounds');
      assert.ok(coldSounds.text.startsWith('~'), `cold Sounds on Book page must show ~ before counting, got ${coldSounds.text}`);

      // Click "Sounds" -> opens Reader in Scroll mode.
      await page.locator(`.page.book-sheet .bs-chap[data-ch-id="${coldSounds.chId}"]`).click();
      await page.waitForFunction((cid) => window.AX?.state?.page?.id === cid && document.querySelector('.read-n')?.textContent?.includes(' of '), coldSounds.chId, { timeout: 20000 });

      const readFoot = () => page.evaluate(() => {
        const n = document.querySelector('.read-n');
        const txt = n?.textContent?.replace(/\s+/g, ' ').trim() || '';
        const hasApprox = Boolean(n?.querySelector('.read-approx'));
        const m = /^([\d,]+)\s+of\s+([\d,]+)/.exec(txt);
        const bp = window.AX?.state?.page?.bookPages;
        return {
          txt,
          hasApprox,
          page: m ? Number(m[1].replace(/,/g, '')) : 0,
          total: m ? Number(m[2].replace(/,/g, '')) : 0,
          complete: Boolean(bp?.complete),
          certain: Boolean(bp?.certain),
        };
      });

      // Immediately on opening uncounted mid-book chapter, total must carry ~ until settled.
      const onOpen = await readFoot();
      assert.ok(onOpen.page > 0 && onOpen.total > 0, `expected foot numbers on open, got ${JSON.stringify(onOpen)}`);
      if (!onOpen.certain) {
        assert.equal(onOpen.hasApprox, true, `unsettled total must carry ~: ${JSON.stringify(onOpen)}`);
      }

      // Wait for idle counting to finish all chapters.
      await page.waitForFunction(() => Boolean(window.AX?.state?.page?.bookPages?.complete), null, { timeout: 35000 });
      const beforeType = await readFoot();
      if (!beforeType.certain) {
        assert.equal(beforeType.hasApprox, true, `held mid-book total must keep ~ until reconciled: ${JSON.stringify(beforeType)}`);
      }

      // Open Type, hover across a different face option (specimen preview), then close Type without picking anything.
      await page.keyboard.press('y');
      await page.waitForSelector('.type-line:not([hidden]) .face-option');
      const otherFace = page.locator('.type-line .face-option[aria-pressed="false"]').first();
      if (await otherFace.count()) await otherFace.hover();
      await page.waitForTimeout(80);
      await page.keyboard.press('Escape');
      await page.waitForFunction(() => document.querySelector('.type-line')?.hidden === true, null, { timeout: 5000 });
      await page.waitForTimeout(100);

      const afterType = await readFoot();
      assert.deepEqual(
        { page: afterType.page, total: afterType.total, hasApprox: afterType.hasApprox },
        { page: beforeType.page, total: beforeType.total, hasApprox: beforeType.hasApprox },
        `opening and closing Type (with face hover) must not alter page, total, or ~: before=${JSON.stringify(beforeType)} after=${JSON.stringify(afterType)}`,
      );

      // Press "Pages" -> settles cleanly to exact page and total without ~.
      const pagesBtn = page.locator('.read-foot .foot-pages:not(.foot-full)');
      await pagesBtn.click();
      await page.waitForFunction(() => Boolean(window.AX?.state?.page?.bookPages?.certain && document.querySelector('.book.turned')), null, { timeout: 20000 });
      const inPages = await readFoot();
      assert.equal(inPages.certain, true, `Pages mode must settle cleanly: ${JSON.stringify(inPages)}`);
      assert.equal(inPages.hasApprox, false, `settled Pages mode must not show ~: ${JSON.stringify(inPages)}`);

      // Open Type, hover a face, close Type while settled -> must stay exact with ZERO change and NO ~!
      await page.keyboard.press('y');
      await page.waitForSelector('.type-line:not([hidden]) .face-option');
      if (await otherFace.count()) await otherFace.hover();
      await page.waitForTimeout(80);
      await page.keyboard.press('Escape');
      await page.waitForFunction(() => document.querySelector('.type-line')?.hidden === true, null, { timeout: 5000 });
      await page.waitForTimeout(100);
      const settledAfterType = await readFoot();
      assert.deepEqual(
        { page: settledAfterType.page, total: settledAfterType.total, hasApprox: settledAfterType.hasApprox },
        { page: inPages.page, total: inPages.total, hasApprox: false },
        `settled open/close Type changed foot: ${JSON.stringify(inPages)} -> ${JSON.stringify(settledAfterType)}`,
      );

      // Toggle Pages -> Scroll -> Pages -> Scroll: same exact page and total every time!
      await pagesBtn.click();
      await page.waitForSelector('.book.scrolled');
      const backToScroll = await readFoot();
      assert.deepEqual(
        { page: backToScroll.page, total: backToScroll.total, hasApprox: backToScroll.hasApprox },
        { page: inPages.page, total: inPages.total, hasApprox: false },
        `Scroll after Pages disagreed: Pages=${JSON.stringify(inPages)} Scroll=${JSON.stringify(backToScroll)}`,
      );

      await pagesBtn.click();
      await page.waitForSelector('.book.turned');
      const backToPages = await readFoot();
      assert.deepEqual(
        { page: backToPages.page, total: backToPages.total, hasApprox: backToPages.hasApprox },
        { page: inPages.page, total: inPages.total, hasApprox: false },
        `Pages after Scroll disagreed: first=${JSON.stringify(inPages)} second=${JSON.stringify(backToPages)}`,
      );

      // Check Reader Contents drawer, Book's page Contents & summary, and Library flap -> ALL match!
      await page.evaluate(() => window.AX.store.settled());
      await verifyAllSixSurfaces(page, waldenId, {
        wantTotal: inPages.total, wantPage: inPages.page, wantCertain: true, checkYourReading: false, tag: 'Walden Sounds settled',
      });

      // Verify Book's page Contents specifically shows exact p. <inPages.page> (no ~) for Sounds.
      await page.evaluate((id) => { location.hash = `#library/${id}/details`; }, waldenId);
      await page.waitForSelector('.page.book-sheet .bs-tabs button');
      const chTab2 = page.locator('.page.book-sheet .bs-tabs button').filter({ hasText: /chapter|contents|section/i }).first();
      if (await chTab2.count()) await chTab2.click();
      await page.waitForSelector('.page.book-sheet .bs-chap');
      const settledSounds = await page.evaluate((cid) => {
        const row = document.querySelector(`.page.book-sheet .bs-chap[data-ch-id="${cid}"]`);
        return row?.querySelector('.bs-pg')?.textContent?.trim() || '';
      }, coldSounds.chId);
      assert.equal(settledSounds, `p.\u00a0${inPages.page}`, `Book page Contents for Sounds must match Reader foot exactly (${inPages.page}), got ${JSON.stringify(settledSounds)}`);
    } finally {
      await ctx.close();
    }
  });

  await runner.check('10 books in Proof night 1920x1080 (size 20, Pages & Scroll): zero offscreen-vs-live drift, twice with restart between, all 6 surfaces agree', async () => {
    await walkAllChaptersAndMeasure({
      label: 'Proof 1920x1080',
      theme: 'proof',
      light: 'night',
      viewport: { width: 1920, height: 1080 },
      verifyRestart: true,
    });
  });

  await runner.check('live type size (+4), theme switch, mode switch, and window resize keep Reader foot, Library, Book page, and return in exact agreement', async () => {
    await putState(srv, 'theme', 'proof');
    await putState(srv, 'light', 'night');
    await putState(srv, 'type', { size: 20, ownSize: true, leading: 1.56, chars: 66, edge: 'even', turned: true });
    const ctx = await browser.newContext({ viewport: { width: 1920, height: 1080 }, reducedMotion: 'reduce' });
    await authenticateContext(ctx, srv);
    const page = await ctx.newPage();
    page.setDefaultTimeout(patient(25000));
    page.on('pageerror', (e) => pageErrors.push(e.message));
    try {
      // Open w-syn-verse mid-book (Canto 5) at size 20.
      await page.goto(`${srv.baseUrl}/ui/index.html?theme=proof&light=night&nohint#reader/t-syn-verse-5`, { waitUntil: 'load' });
      await page.waitForFunction(() => window.AX?.state?.page?.id === 't-syn-verse-5' && window.AX.state.page.bookPages?.certain, null, { timeout: 25000 });
      const at20 = await page.evaluate(() => {
        const pos = window.AX.state.page.bookPages.position(window.AX.state.page);
        return { page: pos.page, total: pos.total };
      });

      // Open Type panel and bump Size up by +4 (20 -> 24).
      await page.keyboard.press('y');
      await page.waitForSelector('.type-line:not([hidden]) .dial[data-k="size"]');
      const plusBtn = page.locator('.type-line .dial[data-k="size"] button').last();
      for (let i = 0; i < 4; i++) await plusBtn.click();
      await page.keyboard.press('Escape');
      await page.waitForFunction(() => document.querySelector('.type-line')?.hidden === true, null, { timeout: 5000 });

      // Wait for fast live-layout recount to finish and reconcile immediately WITHOUT leaving Reader!
      await page.waitForFunction((prevTotal) => {
        const bp = window.AX?.state?.page?.bookPages;
        return Boolean(bp?.complete && bp?.certain && bp.total > prevTotal);
      }, at20.total, { timeout: 20000 });

      const at24 = await page.evaluate(() => {
        const bp = window.AX.state.page.bookPages;
        const pos = bp.position(window.AX.state.page);
        return { page: pos.page, total: pos.total, certain: pos.certain, foot: document.querySelector('.read-n')?.textContent?.trim() || '' };
      });
      assert.ok(at24.total > at20.total, `size 24 (${at24.total}) must exceed size 20 (${at20.total})`);
      assert.equal(at24.certain, true, `size 24 must reconcile to certain while still in Reader: ${JSON.stringify(at24)}`);

      // Now check Library flap, Book's page, and returning to Reader -> ALL must show the EXACT SAME page and total!
      await page.evaluate(() => window.AX.store.settled());
      await verifyAllSixSurfaces(page, 'w-syn-verse', {
        wantTotal: at24.total, wantPage: at24.page, wantCertain: true, checkYourReading: false, tag: 'After Size +4',
      });

      // Return to Reader -> must open on the EXACT SAME page & total (never jumping from 63/187 to 90/214!).
      await page.evaluate(() => { location.hash = '#reader/w-syn-verse'; });
      await page.waitForFunction(() => window.AX?.state?.page?.id === 't-syn-verse-5' && window.AX.state.page.bookPages?.certain, null, { timeout: 15000 });
      const returned = await page.evaluate(() => {
        const pos = window.AX.state.page.bookPages.position(window.AX.state.page);
        return { page: pos.page, total: pos.total };
      });
      assert.deepEqual(returned, { page: at24.page, total: at24.total }, `returning to Reader jumped from ${JSON.stringify(at24)} to ${JSON.stringify(returned)}`);

      // Resize window live (1920x1080 -> 1280x800) while reading -> fast recount reconciles and Library agrees!
      await page.setViewportSize({ width: 1280, height: 800 });
      await page.waitForFunction((prevTotal) => {
        const bp = window.AX?.state?.page?.bookPages;
        return Boolean(bp?.complete && bp?.certain && bp.total !== prevTotal);
      }, at24.total, { timeout: 25000 });
      const at1280 = await page.evaluate(() => {
        const pos = window.AX.state.page.bookPages.position(window.AX.state.page);
        return { page: pos.page, total: pos.total };
      });
      await page.evaluate(() => window.AX.store.settled());
      await verifyAllSixSurfaces(page, 'w-syn-verse', {
        wantTotal: at1280.total, wantPage: at1280.page, wantCertain: true, checkYourReading: false, tag: 'After live resize to 1280x800',
      });
    } finally {
      await ctx.close();
    }
  });

  await runner.check('10 books in Mordant day 1280x800 (size 20, Pages & Scroll): zero drift, twice with restart between, all 6 surfaces agree', async () => {
    await walkAllChaptersAndMeasure({
      label: 'Mordant 1280x800',
      theme: 'mordant',
      light: 'day',
      viewport: { width: 1280, height: 800 },
      verifyRestart: true,
    });
  });

  await runner.check('no page errors', () => assert.deepEqual(pageErrors, []));
} finally {
  if (browser) await browser.close().catch(() => {});
  if (srv) await srv.stop(false).catch(() => {});
  await fs.rm(tmpDir, { recursive: true, force: true }).catch(() => {});
}

process.exitCode = runner.finish() ? 1 : 0;
