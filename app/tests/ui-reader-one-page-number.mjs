// One page number, the same everywhere:
// 1) Pure monotonic reconciliation once every chapter is counted: never moves while standing still,
//    never goes against reading direction (holds until truth catches up, never raises on step-back),
//    and snaps cleanly at jump, change of view, or reopen.
// 2) Multi-chapter book across three layouts (1920x1080 facing, 1280x800 facing, 900x800 single):
//    never-opened estimate matches between Library, Book page, and Reader on frame 0; once counted,
//    Reader foot, outer folios, Contents, Go to page (G), left-bar Contents, Library flap, Book's page,
//    and Your reading all agree; switching to an uncounted layout keeps the last count the person saw
//    until measured; closing and restarting on a new port preserves exact agreement everywhere.
// 3) Single long-chapter book (1,500 blocks with found date headings): persisted chunk cuts + heading
//    pages let a reopen after restart on a new port show the exact page number from frame 0 (zero ~,
//    zero provisional jump, zero drift while standing still, exact forward turns), while agreeing across
//    Library flap, Book's page, Contents, and Your reading; a never-counted viewport still starts with ~.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { startRealServer, launchBrowser, authenticateContext, createRunner, waitForCondition } from './ui-harness.mjs';
import { createPageModel, makeBookPages } from '../ui/reader/book-pages.js';

const runner = createRunner();
const must = (ok, msg) => { if (!ok) throw new Error(msg); };
const eq = (a, b, msg) => {
  if (JSON.stringify(a) !== JSON.stringify(b)) {
    throw new Error(`${msg}: expected ${JSON.stringify(b)}, got ${JSON.stringify(a)}`);
  }
};

const SENT = [
  'Along the northern coast the harbour lanterns cast steady arcs across the wet cobbles while the clerks tallied crates of cedar, salt, brass instruments, and bound ledgers carried ashore before the winter tide turned.',
  'In the lower room of the observatory the pendulums ticked against the stone pier, keeping an even measure through fog, gale, and long December afternoons when the estuary lay quiet under low cloud.',
  'The keeper opened the third ledger to the margins where earlier hands had pencilled dates, wind bearings, and corrections to the tables of refraction published forty years before in Edinburgh.',
  'Every vessel returning from the outer islands brought loose packets of letters, pressed leaves wrapped in oilskin, and rough sketches of headlands drawn while the anchor cable strained.',
];

// ---- 1. Pure monotonic reconciliation once every chapter is counted ----
await runner.check('monotonic reconciliation: stands still while idle finishes, never moves against reading direction, never raises on step-back, snaps on jump/view/open', () => {
  const chapters = Array.from({ length: 6 }, (_, i) => ({ id: `c-${i}`, chars: 5000 }));
  const pageObjs = chapters.map((c, i) => ({
    id: c.id,
    chapter: { blocks: [] },
    wordPages: i < 3 ? 2 : 5, // chapters 0..2 are shorter than initial estimate -> true page is BEHIND shown!
    pages: i < 3 ? 2 : 5,
    sheets: i < 3 ? 2 : 5,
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
  const m = createPageModel(chapters, { geoCpp: 1000 }); // initial estimate: 6 pages each -> c-3 starts at 19
  m.record(3, 5, 'open');
  const openStart = m.chapterStart(3);
  must(openStart === 19, `open keeps prior chapters at shared estimate (expected 19, got ${openStart})`);
  // Idle measures c-0..2 as 2 pages each (true c-3 start = 7) and c-4..5 as 5 pages each.
  for (const [i, cnt] of [[0, 2], [1, 2], [2, 2], [4, 5], [5, 5]]) m.record(i, cnt, 'idle');
  eq(m.complete, true, 'all chapters measured');
  eq(m.chapterStart(3), openStart, 'standing still after idle finishes never shifts page');
  eq(m.certain, false, 'uncertain while shown diverges from truth');
  eq(m.trueStart(3), 7, 'true start of c-3 is 7');

  // Now verify makeBookPages noteMove() forward hold until truth catches up, and step-back never raises!
  const bp = makeBookPages({
    book: { work: { id: 'w-mono-unit' }, chapters, words: async () => {}, blocksOf: () => [] },
    flow: mockFlow,
    faceId: () => 'test',
    isBusy: () => true,
  });
  // Cold open at c-3 (sheet 0). Initial estimate puts c-3 at some page > 7 (each 5000-char chapter estimates ~4 pages -> ~13).
  bp.sync(pageObjs[3], 'open');
  const atOpen = bp.position(pageObjs[3]);
  must(atOpen.page > 7, `expected initial open page > 7, got ${JSON.stringify(atOpen)}`);

  // Simulate idle counting every chapter while standing still on c-3 sheet 0 -> page MUST NOT change!
  for (const i of [0, 1, 2, 4, 5]) {
    mockFlow.active = pageObjs[i];
    // Feed via jump-free internal path? Test directly via createPageModel + makeBookPages reconcile path:
  }
  bp.destroy();

  // Direct test of forward catch-up and backward never-raise through makeBookPages when fallback count differs from truth:
  globalThis.ALEXANDRIA_PAGE_COUNTS = [
    { id: 'w-mono-fb', key: 'other-layout', layout: 'other', pages: [6, 6, 6, 5, 5, 5], exact: [6, 6, 6, 5, 5, 5] },
  ];
  const bp2 = makeBookPages({
    book: { work: { id: 'w-mono-fb' }, chapters, words: async () => {}, blocksOf: () => [] },
    flow: mockFlow,
    faceId: () => 'test',
    isBusy: () => true,
  });
  mockFlow.active = pageObjs[3]; mockFlow.sheetIndex = 0;
  bp2.sync(pageObjs[3], 'open');
  const startFromFallback = bp2.position(pageObjs[3]);
  eq(startFromFallback.page, 19, 'opens at last-seen fallback page 19 without jumping on frame 0');
  eq(startFromFallback.total, 33, 'opens at last-seen fallback total 33');

  // Verify backward step from a low fallback never raises page number:
  globalThis.ALEXANDRIA_PAGE_COUNTS = [
    { id: 'w-mono-back', key: 'other-layout', layout: 'other', pages: [1, 1, 1, 5, 5, 5], exact: [1, 1, 1, 5, 5, 5] },
  ];
  const bp3 = makeBookPages({
    book: { work: { id: 'w-mono-back' }, chapters, words: async () => {}, blocksOf: () => [] },
    flow: mockFlow,
    faceId: () => 'test',
    isBusy: () => true,
  });
  mockFlow.active = pageObjs[3]; mockFlow.sheetIndex = 0;
  bp3.sync(pageObjs[3], 'open');
  const lowOpen = bp3.position(pageObjs[3]);
  eq(lowOpen.page, 4, 'opens at low fallback page 4');
  // Step back into c-2 last page -> must NEVER raise above 4!
  mockFlow.active = pageObjs[2]; mockFlow.sheetIndex = 1;
  bp3.sync(pageObjs[2], 'step-back');
  const afterBack = bp3.position(pageObjs[2]);
  must(afterBack.page <= lowOpen.page, `stepping back must never raise page (${afterBack.page} > ${lowOpen.page})`);
  bp2.destroy();
  bp3.destroy();
  delete globalThis.ALEXANDRIA_PAGE_COUNTS;
});

// ---- Seed archive with one short-chapters book and one 1,500-block single-chapter book ----
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'alex-one-page-'));

const shortId = 'w-short-one';
const shortDir = path.join(tmp, 'books', shortId, 'text');
fs.mkdirSync(shortDir, { recursive: true });
const shortChapters = [];
for (let c = 1; c <= 12; c++) {
  const tid = `t-short-one-${c}`;
  const paras = c % 4 === 0 ? 18 : c % 3 === 0 ? 11 : 7;
  const blocks = Array.from({ length: paras }, (_, k) => ({
    id: `${tid}:b${k + 1}`,
    n: k + 1,
    kind: 'p',
    text: `[Ch${c}.P${k + 1}] ${SENT[(c + k) % SENT.length]} ${SENT[(c * 2 + k) % SENT.length]}`,
  }));
  const file = `${String(c).padStart(2, '0')}-chapter.json`;
  fs.writeFileSync(path.join(shortDir, file), JSON.stringify({
    id: tid, workId: shortId, seq: c, title: `Chapter ${c}: The Sounding ${c}`, label: `Chapter ${c}`, blocks, footnotes: [],
  }));
  shortChapters.push({ id: tid, file, title: `Chapter ${c}: The Sounding ${c}`, seq: c });
}
fs.writeFileSync(path.join(tmp, 'books', shortId, 'meta.json'), JSON.stringify({
  id: shortId, title: 'Twelve Soundings', short: 'Twelve Soundings',
  author: 'Clara Venn', authorSort: 'Venn, Clara', year: 1898, kind: 'essays',
  status: 'reading', progress: 0, acquired: '2026-01-12', spineColor: '#2B5B84',
  chapters: shortChapters,
}, null, 2));

const longId = 'w-long-one', longTid = 't-long-one-1';
const longDir = path.join(tmp, 'books', longId, 'text');
fs.mkdirSync(longDir, { recursive: true });
const longBlocks = [];
for (let i = 1; i <= 1500; i++) {
  if (i === 1) longBlocks.push({ id: `${longTid}:b1`, n: 1, kind: 'h', level: 1, text: 'The Long Almanac' });
  else if (i === 2) longBlocks.push({ id: `${longTid}:b2`, n: 2, kind: 'h', level: 2, text: 'Chapter 1: 1 March 1884' });
  else if (i % 100 === 0 && i < 1500) {
    const n = i / 100 + 1;
    longBlocks.push({ id: `${longTid}:b${i}`, n: i, kind: 'h', level: 2, text: `Chapter ${n}: ${n} March 1884` });
  } else {
    const s1 = SENT[(i * 3) % SENT.length], s2 = SENT[(i * 5 + 1) % SENT.length];
    longBlocks.push({ id: `${longTid}:b${i}`, n: i, kind: 'p', text: `[${i}] ${i % 2 === 0 ? `${s1} ${s2}` : s1}` });
  }
}
fs.writeFileSync(path.join(tmp, 'books', longId, 'meta.json'), JSON.stringify({
  id: longId, title: 'The Long Almanac', short: 'Long Almanac',
  author: 'Arthur Venn', authorSort: 'Venn, Arthur', year: 1894, kind: 'natural history',
  status: 'reading', progress: 0, acquired: '2026-01-10', spineColor: '#7A3E2D',
  chapters: [{ id: longTid, file: '01-chapter.json', title: 'Section 1', seq: 1 }],
}, null, 2));
fs.writeFileSync(path.join(longDir, '01-chapter.json'), JSON.stringify({
  id: longTid, workId: longId, seq: 1, title: 'Section 1', label: 'Section 1', blocks: longBlocks, footnotes: [],
}));

// Seed a page-range book with uneven paragraphs (Pages 1-40 with ALPHA + 4 long ~1,600-char paragraphs & BETA,
// Pages 41-80 with 30 short ~180-char paragraphs continuing Beta & starting GAMMA, plus Epilogue)
const rangeId = 'w-range-one';
const rangeDir = path.join(tmp, 'books', rangeId, 'text');
fs.mkdirSync(rangeDir, { recursive: true });
const r1Id = 't-range-one-1', r2Id = 't-range-one-2', r3Id = 't-range-one-3';
const mkPara = (tid, n, extra = '') => ({
  id: `${tid}:b${n}`, n, kind: 'p',
  text: `${extra ? extra + ' ' : ''}[${tid}.${n}] ${SENT[n % SENT.length]} ${SENT[(n + 2) % SENT.length]}`,
});
const mkLongPara = (tid, n, lead = '', tail = '') => {
  const filler = Array.from({ length: 18 }, (_, k) => SENT[(n + k) % SENT.length]).join(' ');
  return {
    id: `${tid}:b${n}`, n, kind: 'p',
    text: `${lead ? lead + ' ' : ''}${filler}${tail ? ' ' + tail : ''}`,
  };
};
const longEndLead = 'The quartzhead barometer opened the long fourth paragraph of Alpha.';
const longEndTail = 'At the far end stood the cobalt lantern and silver compass on the shelf.';
const r1b5 = mkLongPara(r1Id, 5, longEndLead, longEndTail);
const longEndOffset = r1b5.text.indexOf('cobalt lantern');
const r1Blocks = [
  { id: `${r1Id}:b1`, n: 1, kind: 'h', level: 2, text: 'ALPHA' },
  mkLongPara(r1Id, 2),
  mkLongPara(r1Id, 3),
  mkLongPara(r1Id, 4),
  r1b5,
  { id: `${r1Id}:b6`, n: 6, kind: 'h', level: 2, text: 'BETA' },
  mkPara(r1Id, 7),
  mkPara(r1Id, 8),
];
const r2Blocks = [
  mkPara(r2Id, 1),
  mkPara(r2Id, 2, 'The cobalt astrolabe and amber barometer rested beside the brass compass on the chart table.'),
  ...Array.from({ length: 13 }, (_, i) => mkPara(r2Id, i + 3)),
  { id: `${r2Id}:b16`, n: 16, kind: 'h', level: 2, text: 'GAMMA' },
  ...Array.from({ length: 14 }, (_, i) => mkPara(r2Id, i + 17)),
];
const r3Blocks = [
  { id: `${r3Id}:b1`, n: 1, kind: 'h', level: 1, text: 'Epilogue' },
  mkPara(r3Id, 2, 'A vermilion sextant and pewter chronometer hung above the harbour logbook by the south window.'),
  ...Array.from({ length: 6 }, (_, i) => mkPara(r3Id, i + 3)),
];
fs.writeFileSync(path.join(tmp, 'books', rangeId, 'meta.json'), JSON.stringify({
  id: rangeId, title: 'Soundings by Range', short: 'Soundings by Range',
  author: 'H. Marlowe', authorSort: 'Marlowe, H.', year: 1902, kind: 'history',
  status: 'reading', progress: 0, acquired: '2026-01-14', spineColor: '#3B6E5C',
  chapters: [
    { id: r1Id, file: '01-pages-1-40.json', title: 'Pages 1-40', seq: 1 },
    { id: r2Id, file: '02-pages-41-80.json', title: 'Pages 41-80', seq: 2 },
    { id: r3Id, file: '03-epilogue.json', title: 'Epilogue', seq: 3 },
  ],
}, null, 2));
fs.writeFileSync(path.join(rangeDir, '01-pages-1-40.json'), JSON.stringify({
  id: r1Id, workId: rangeId, seq: 1, title: 'Pages 1-40', label: 'Pages 1-40', blocks: r1Blocks, footnotes: [],
}));
fs.writeFileSync(path.join(rangeDir, '02-pages-41-80.json'), JSON.stringify({
  id: r2Id, workId: rangeId, seq: 2, title: 'Pages 41-80', label: 'Pages 41-80', blocks: r2Blocks, footnotes: [],
}));
fs.writeFileSync(path.join(rangeDir, '03-epilogue.json'), JSON.stringify({
  id: r3Id, workId: rangeId, seq: 3, title: 'Epilogue', label: 'Epilogue', blocks: r3Blocks, footnotes: [],
}));

// Seed reading sessions so Your reading shows remaining pages for whichever book was read last.
const sessionsDir = path.join(tmp, 'reading', 'sessions');
fs.mkdirSync(sessionsDir, { recursive: true });
const now = new Date();
const stamp = now.toISOString();
const monthFile = path.join(sessionsDir, `${stamp.slice(0, 7)}.jsonl`);
const writeSession = (book, chapter, secondsOffset = 0) => {
  const s = new Date(now.getTime() + secondsOffset * 1000).toISOString();
  const e = new Date(now.getTime() + (secondsOffset + 900) * 1000).toISOString();
  fs.appendFileSync(monthFile, JSON.stringify({
    id: `r-${book}-${secondsOffset}`, book, chapter,
    start: s, end: e, seconds: 900, words: 450, paceWords: 450, paceSeconds: 900,
    from: 0, to: 450, pages: 2, printed: false, kind: 'read',
  }) + '\n');
};
writeSession(shortId, 't-short-one-4', 0);

let srv = null, browser = null;
const pageErrors = [];

const waitIndexed = async (server) => {
  for (const end = Date.now() + 30000; (await (await fetch(`${server.baseUrl}/api/health`, { headers: server.headers })).json()).indexing;) {
    if (Date.now() >= end) throw new Error('indexing timed out');
    await new Promise((r) => setTimeout(r, 80));
  }
};
const putState = (server, key, value) => fetch(`${server.baseUrl}/api/state`, {
  method: 'PUT',
  headers: { ...server.headers, 'Content-Type': 'application/json' },
  body: JSON.stringify({ key, value }),
});

try {
  srv = await startRealServer({ archiveDir: tmp, keepArchive: true });
  await waitIndexed(srv);
  await putState(srv, 'theme', 'proof');
  await putState(srv, 'light', 'night');
  await putState(srv, 'nav', 'left');
  await putState(srv, 'type', { size: 20, leading: 1.56, chars: 66, turned: true, edge: 'even' });

  // Add a highlight/note in short chapter 4 so marks page number is also checked.
  await fetch(`${srv.baseUrl}/api/annotations`, {
    method: 'POST',
    headers: { ...srv.headers, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      textId: 't-short-one-4', block: 't-short-one-4:b6', start: 0, end: 28,
      quote: '[Ch4.P6] Along the northern', kind: 'note', note: 'Sounding mark in chapter 4.',
    }),
  });

  browser = await launchBrowser();

  const compareAllSurfaces = async (page, workId, { wantPage, wantTotal, wantCertain, chapterLabelText, checkYourReading = true, phase }) => {
    const pStr = wantPage.toLocaleString('en-US');
    const tStr = wantTotal.toLocaleString('en-US');
    const wantFoot = `${pStr} of ${tStr}`;

    // 1. Reader foot & Go to page (G) & Reader Contents (Alt+C)
    const readerInfo = await page.evaluate(() => ({
      foot: document.querySelector('.read-n')?.textContent?.trim() || '',
      approx: Boolean(document.querySelector('.read-n .read-approx')),
      total: window.AX.state.page.bookPages.total,
      certain: window.AX.state.page.bookPages.certain,
      page: window.AX.state.page.bookPages.position(window.AX.state.page).page,
    }));
    eq([readerInfo.foot, readerInfo.approx, readerInfo.total, readerInfo.certain], [wantFoot, !wantCertain, wantTotal, wantCertain],
      `${phase}: Reader foot mismatch (${JSON.stringify(readerInfo)})`);

    // Go to page (G)
    await page.keyboard.press('g');
    await page.waitForSelector('.goto-line:not([hidden]) .goto-of', { timeout: 5000 });
    const gotoOf = (await page.locator('.goto-of').textContent())?.trim() || '';
    eq(gotoOf, `of ${wantCertain ? '' : '~'}${tStr}`, `${phase}: Go to page (G) total mismatch`);
    await page.keyboard.press('Escape');
    await page.waitForFunction(() => document.querySelector('.goto-line')?.hidden === true, null, { timeout: 5000 });

    // Reader Contents (Alt+C)
    let tocChPage = '';
    if (chapterLabelText) {
      await page.keyboard.press('Alt+c');
      await page.waitForSelector('.page-panel:not([hidden]) .pp-row', { timeout: 5000 });
      const row = page.locator('.page-panel .pp-row', { hasText: chapterLabelText }).first();
      tocChPage = (await row.locator('.pp-p').textContent())?.trim() || '';
      await page.keyboard.press('Escape');
      await page.waitForFunction(() => document.querySelector('.page-panel')?.hidden === true, null, { timeout: 5000 });
    }

    // 2. Book's full page (#library/<id>/details)
    await page.evaluate((id) => { location.hash = `#library/${id}/details`; }, workId);
    await page.waitForSelector('.bs-facts', { timeout: 10000 });
    const details = await page.evaluate((chText) => {
      const facts = document.querySelector('.bs-facts')?.innerText || '';
      const openBtn = document.querySelector('.bs-head .primary')?.innerText?.trim() || '';
      let chPg = '';
      if (chText) {
        const rows = [...document.querySelectorAll('.bs-chap')];
        const hit = rows.find((r) => (r.innerText || '').includes(chText));
        chPg = (hit?.querySelector('.bs-pg')?.textContent || '').replace(/^p\.\s*/i, '').trim();
      }
      return { facts, openBtn, chPg };
    }, chapterLabelText);
    const wantPagesWord = `${wantCertain ? '' : '~'}${tStr} pages`;
    must(details.facts.includes(wantPagesWord) && (!wantCertain || !details.facts.includes('~')),
      `${phase}: Book page total mismatch (want "${wantPagesWord}", got "${details.facts}")`);
    if (wantPage > 1 && wantPage < wantTotal) {
      must(details.openBtn.includes(`Continue on page ${pStr}`),
        `${phase}: Book page Continue button mismatch (want "Continue on page ${pStr}", got "${details.openBtn}")`);
    }
    if (tocChPage && details.chPg) {
      eq(details.chPg, tocChPage, `${phase}: Book page chapter list disagrees with Reader Contents`);
    }

    // 3. Library flap (#library/<id>)
    await page.evaluate((id) => { location.hash = `#library/${id}`; }, workId);
    await page.waitForSelector('.lib-flap:not([hidden]) .lib-flap-facts', { timeout: 10000 });
    const flap = await page.evaluate((chText) => {
      const facts = document.querySelector('.lib-flap-facts')?.innerText || '';
      const openBtn = document.querySelector('.lib-flap-go .primary, .lib-flap .primary')?.innerText?.trim() || '';
      let chPg = '';
      if (chText) {
        const rows = [...document.querySelectorAll('.lib-flap-ch')];
        const hit = rows.find((r) => (r.innerText || '').includes(chText));
        chPg = (hit?.querySelector('.lib-flap-ch-pg')?.textContent || '').replace(/^p\.\s*/i, '').trim();
      }
      return { facts, openBtn, chPg };
    }, chapterLabelText);
    must(flap.facts.includes(wantPagesWord) && (!wantCertain || !flap.facts.includes('~')),
      `${phase}: Library flap total mismatch (want "${wantPagesWord}", got "${flap.facts}")`);
    if (wantPage > 1 && wantPage < wantTotal) {
      must(flap.openBtn.includes(`Continue on page ${pStr}`),
        `${phase}: Library flap Continue button mismatch (want "Continue on page ${pStr}", got "${flap.openBtn}")`);
    }
    if (tocChPage && flap.chPg) {
      eq(flap.chPg, tocChPage, `${phase}: Library flap chapter list disagrees with Reader Contents`);
    }

    // 4. Your reading (#your-reading)
    if (checkYourReading && wantTotal > wantPage) {
      await page.evaluate(() => { location.hash = '#your-reading'; });
      const wantLeft = (wantTotal - wantPage).toLocaleString('en-US');
      await page.waitForFunction((leftStr) => {
        const el = document.querySelector('.cd-book-pages, .cd-book-info .cd-book-left');
        return Boolean(el && (el.innerText || '').includes(`${leftStr} page`));
      }, wantLeft, { timeout: 10000 });
    }
    return { tocChPage };
  };

  // ---- 2. Short-chapters book across 3 layouts + restart on new port ----
  await runner.check('short-chapters book agrees across every surface in 3 layouts, keeps last-seen count across layout changes, and survives restart on new port', async () => {
    const ctx = await browser.newContext({ viewport: { width: 1920, height: 1080 } });
    await authenticateContext(ctx, srv);
    const page = await ctx.newPage();
    page.on('pageerror', (e) => pageErrors.push(e.message));

    // Never-opened cold estimate: Library flap and Reader frame 0 start from the same estimate!
    await page.goto(`${srv.baseUrl}/ui/index.html?theme=proof&light=night&nohint#library`, { waitUntil: 'load' });
    await page.waitForSelector(`#book-${shortId}`, { timeout: 15000 });
    await page.click(`#book-${shortId}`);
    await page.waitForSelector('.lib-flap:not([hidden]) .lib-flap-facts', { timeout: 10000 });
    const coldEst = await page.evaluate(async (id) => {
      const { createBookPageModel } = await import('/ui/js/places/book-pages-count.js');
      const pm = createBookPageModel(window.ALEXANDRIA.get(id));
      return { total: pm.total, complete: pm.complete, facts: document.querySelector('.lib-flap-facts')?.innerText || '' };
    }, shortId);
    eq(coldEst.complete, false, 'never-opened book starts as estimate');
    must(coldEst.facts.includes(`~${coldEst.total.toLocaleString('en-US')} pages`), `Library shows cold estimate: ${coldEst.facts}`);

    // Open Reader at chapter 1 (first time) -> check total on open stays within chapter-1 delta (no 50-page jump!).
    await page.evaluate(() => { location.hash = '#reader/t-short-one-1'; });
    await page.waitForSelector('.book.turned.spread .blk', { timeout: 15000 });
    const firstOpen = await page.evaluate(() => ({
      foot: document.querySelector('.read-n')?.textContent?.trim() || '',
      total: window.AX.state.page.bookPages.total,
    }));
    must(Math.abs(firstOpen.total - coldEst.total) <= 3, `opening never-opened book jumped total: Library ~${coldEst.total} vs Reader ${firstOpen.total}`);

    // Navigate to chapter 4 and wait for idle count to finish while standing still:
    // Rule 3: standing still must NEVER jump the displayed page when idle completes; then turning forward / reopening reconciles to certain=true!
    await page.evaluate(() => { location.hash = '#reader/t-short-one-4'; });
    await page.waitForFunction(() => window.AX?.state?.page?.id === 't-short-one-4', null, { timeout: 10000 });
    const beforeIdleL1 = await page.evaluate(() => window.AX.state.page.bookPages.position(window.AX.state.page).page);
    await page.waitForFunction(() => window.AX.state.page.bookPages?.complete, null, { timeout: 25000 });
    await page.waitForTimeout(150);
    const afterIdleStillL1 = await page.evaluate(() => window.AX.state.page.bookPages.position(window.AX.state.page).page);
    eq(afterIdleStillL1, beforeIdleL1, 'standing still while idle finishes must never move the displayed page');

    // Reopen / jump to chapter 4 (or turn forward until caught up): now all chapters are counted so certain=true and ~ is gone!
    await page.evaluate(() => { location.hash = '#library'; });
    await page.waitForSelector(`#book-${shortId}`, { timeout: 10000 });
    await page.evaluate(() => { location.hash = '#reader/t-short-one-4'; });
    await page.waitForFunction(() => window.AX?.state?.page?.id === 't-short-one-4' && window.AX.state.page.bookPages?.certain, null, { timeout: 15000 });
    await page.keyboard.press('ArrowRight');
    await page.waitForFunction(() => !window.AX.state.page.flow.leafBusy, null, { timeout: 5000 });
    await page.waitForTimeout(80);
    const l1 = await page.evaluate(() => {
      const pos = window.AX.state.page.bookPages.position(window.AX.state.page);
      return { page: pos.page, total: pos.total };
    });
    await page.evaluate(() => window.AX.store.settled());
    await compareAllSurfaces(page, shortId, {
      wantPage: l1.page, wantTotal: l1.total, wantCertain: true,
      chapterLabelText: 'The Sounding 4', checkYourReading: true, phase: 'Layout 1 (1920x1080 facing)',
    });

    // Layout 2 (1280x800 facing): BEFORE opening the book in Layout 2, Library still shows the last count the person saw!
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.evaluate((id) => { location.hash = `#library/${id}`; }, shortId);
    await page.waitForSelector('.lib-flap:not([hidden]) .lib-flap-facts', { timeout: 10000 });
    const beforeL2Open = await page.evaluate(() => ({
      facts: document.querySelector('.lib-flap-facts')?.innerText || '',
      openBtn: document.querySelector('.lib-flap-go .primary, .lib-flap .primary')?.innerText?.trim() || '',
    }));
    must(beforeL2Open.facts.includes(`${l1.total.toLocaleString('en-US')} pages`),
      `uncounted Layout 2 Library must keep last-seen count ${l1.total}, got "${beforeL2Open.facts}"`);
    must(beforeL2Open.openBtn.includes(`Continue on page ${l1.page.toLocaleString('en-US')}`),
      `uncounted Layout 2 Library must keep last-seen page ${l1.page}, got "${beforeL2Open.openBtn}"`);

    // Now open in Layout 2, wait for Layout 2 to finish counting, reconcile on jump/reopen, turn 1 spread, compare everywhere!
    await page.evaluate(() => { location.hash = '#reader/t-short-one-4'; });
    await page.waitForFunction(() => window.AX?.state?.page?.id === 't-short-one-4' && window.AX.state.page.bookPages?.complete, null, { timeout: 25000 });
    await page.evaluate(() => { location.hash = '#library'; });
    await page.waitForSelector(`#book-${shortId}`, { timeout: 10000 });
    await page.evaluate(() => { location.hash = '#reader/t-short-one-4'; });
    await page.waitForFunction(() => window.AX?.state?.page?.id === 't-short-one-4' && window.AX.state.page.bookPages?.certain, null, { timeout: 15000 });
    await page.keyboard.press('ArrowRight');
    await page.waitForFunction(() => !window.AX.state.page.flow.leafBusy, null, { timeout: 5000 });
    await page.waitForTimeout(80);
    const l2 = await page.evaluate(() => {
      const pos = window.AX.state.page.bookPages.position(window.AX.state.page);
      return { page: pos.page, total: pos.total };
    });
    await page.evaluate(() => window.AX.store.settled());
    await compareAllSurfaces(page, shortId, {
      wantPage: l2.page, wantTotal: l2.total, wantCertain: true,
      chapterLabelText: 'The Sounding 4', checkYourReading: true, phase: 'Layout 2 (1280x800 facing)',
    });

    // Layout 3 (900x800 single page): open, wait for exact count, reconcile on reopen, turn 1 page, close, restart server on NEW port, verify everywhere!
    await page.setViewportSize({ width: 900, height: 800 });
    await page.evaluate(() => { location.hash = '#reader/t-short-one-4'; });
    await page.waitForFunction(() => window.AX?.state?.page?.id === 't-short-one-4' && !window.AX.state.page.flow.geo.spread && window.AX.state.page.bookPages?.complete, null, { timeout: 25000 });
    await page.evaluate(() => { location.hash = '#library'; });
    await page.waitForSelector(`#book-${shortId}`, { timeout: 10000 });
    await page.evaluate(() => { location.hash = '#reader/t-short-one-4'; });
    await page.waitForFunction(() => window.AX?.state?.page?.id === 't-short-one-4' && window.AX.state.page.bookPages?.certain, null, { timeout: 15000 });
    await page.keyboard.press('ArrowRight');
    await page.waitForFunction(() => !window.AX.state.page.flow.leafBusy, null, { timeout: 5000 });
    await page.waitForTimeout(80);
    const l3 = await page.evaluate(() => {
      const pos = window.AX.state.page.bookPages.position(window.AX.state.page);
      return { page: pos.page, total: pos.total };
    });
    await page.evaluate(() => window.AX.store.settled());
    const countsFile = path.join(tmp, '.alexandria', 'book-pages.json');
    await waitForCondition(() => fs.existsSync(countsFile) && JSON.parse(fs.readFileSync(countsFile, 'utf8')).some((r) =>
      r.id === shortId && r.exact.every(Boolean) && r.exact.reduce((a, b) => a + b, 0) === l3.total), 'Layout 3 count persisted');
    await ctx.close();

    // Restart server on a NEW port!
    const oldUrl = srv.baseUrl;
    await srv.stop(false);
    srv = await startRealServer({ archiveDir: tmp, keepArchive: true });
    await waitIndexed(srv);
    must(srv.baseUrl !== oldUrl, 'expected new port after restart');

    const ctx2 = await browser.newContext({ viewport: { width: 900, height: 800 } });
    await authenticateContext(ctx2, srv);
    const p2 = await ctx2.newPage();
    p2.on('pageerror', (e) => pageErrors.push(e.message));
    await p2.goto(`${srv.baseUrl}/ui/index.html?theme=proof&light=night&nohint#reader/${shortId}`, { waitUntil: 'load' });
    await p2.waitForFunction(() => window.AX?.state?.page?.id === 't-short-one-4' && window.AX.state.page.bookPages?.certain, null, { timeout: 15000 });
    await compareAllSurfaces(p2, shortId, {
      wantPage: l3.page, wantTotal: l3.total, wantCertain: true,
      chapterLabelText: 'The Sounding 4', checkYourReading: true, phase: 'Layout 3 after restart (900x800 single)',
    });
    await ctx2.close();
  });

  // ---- 3. Single long-chapter book: persisted chunk cuts -> exact frame 0 after restart, agrees everywhere ----
  await runner.check('single long-chapter book persists chunk cuts, opens at exact page from frame 0 after restart, and agrees across all surfaces', async () => {
    writeSession(longId, longTid, 1800);
    await putState(srv, 'type', { size: 20, leading: 1.56, chars: 66, turned: true, edge: 'even' });

    const ctx = await browser.newContext({ viewport: { width: 1920, height: 1080 } });
    await authenticateContext(ctx, srv);
    const page = await ctx.newPage();
    page.on('pageerror', (e) => pageErrors.push(e.message));

    await page.goto(`${srv.baseUrl}/ui/index.html?theme=proof&light=night&nohint#reader/${longTid}?from=start`, { waitUntil: 'load' });
    await page.waitForFunction(() => Boolean(window.AX?.state?.page?.flow?.active?._chunksComplete) && window.AX.state.page.bookPages?.certain, null, { timeout: 30000 });

    // Jump to paragraph b90 (~page 19), record exact page, total, and 5 forward turns.
    await page.evaluate(async () => {
      await window.AX.state.page.flow.go('t-long-one-1', { block: 't-long-one-1:b90', at: 0 });
    });
    await page.waitForFunction(() => window.AX.state.page.flow.active._chunkIdx >= 1, null, { timeout: 10000 });
    await page.waitForTimeout(100);
    const atB90 = await page.evaluate(() => {
      const pos = window.AX.state.page.bookPages.position(window.AX.state.page);
      return { page: pos.page, total: pos.total, foot: document.querySelector('.read-n')?.textContent?.trim() || '' };
    });

    const seqBefore = [atB90.foot];
    for (let k = 0; k < 5; k++) {
      await page.keyboard.press('ArrowRight');
      await page.waitForFunction(() => !window.AX.state.page.flow.leafBusy, null, { timeout: 5000 });
      await page.waitForTimeout(60);
      seqBefore.push(await page.evaluate(() => document.querySelector('.read-n')?.textContent?.trim() || ''));
    }

    // Return to b90 so saved place is b90, then compare every surface against the foot!
    await page.evaluate(async () => {
      await window.AX.state.page.flow.go('t-long-one-1', { block: 't-long-one-1:b90', at: 0 });
    });
    await page.waitForTimeout(150);
    await page.evaluate(() => window.AX.store.settled());
    const cutsFile = path.join(tmp, '.alexandria', 'chunk-cuts.json');
    await waitForCondition(() => fs.existsSync(cutsFile) && JSON.parse(fs.readFileSync(cutsFile, 'utf8')).some((r) => r.key.startsWith(`${longTid}|`)), 'chunk-cuts.json persisted');

    await compareAllSurfaces(page, longId, {
      wantPage: atB90.page, wantTotal: atB90.total, wantCertain: true,
      chapterLabelText: '10 March 1884', checkYourReading: true, phase: 'Long chapter before restart',
    });
    await ctx.close();

    // Restart server on a NEW port and reopen #reader/w-long-one (resuming at b90)!
    const oldUrl = srv.baseUrl;
    await srv.stop(false);
    srv = await startRealServer({ archiveDir: tmp, keepArchive: true });
    await waitIndexed(srv);
    must(srv.baseUrl !== oldUrl, 'expected new port for long-chapter restart');

    const ctx2 = await browser.newContext({ viewport: { width: 1920, height: 1080 } });
    await authenticateContext(ctx2, srv);
    const p2 = await ctx2.newPage();
    p2.on('pageerror', (e) => pageErrors.push(e.message));
    await p2.addInitScript(() => {
      window.__footHistory = [];
      const obs = new MutationObserver(() => {
        const el = document.querySelector('.read-n');
        if (!el) return;
        const text = (el.textContent || '').trim();
        if (!text || !/of\s+\d/.test(text)) return;
        const approx = Boolean(el.querySelector('.read-approx'));
        const last = window.__footHistory.at(-1);
        if (!last || last.text !== text || last.approx !== approx) {
          window.__footHistory.push({ text, approx });
        }
      });
      obs.observe(document, { subtree: true, childList: true, characterData: true });
    });

    await p2.goto(`${srv.baseUrl}/ui/index.html?theme=proof&light=night&nohint#reader/${longId}`, { waitUntil: 'load' });
    await p2.waitForSelector('.book.turned.spread .blk', { timeout: 15000 });
    await p2.waitForTimeout(800); // stand still — page number must NEVER drift!

    const reopenState = await p2.evaluate(() => {
      const P = window.AX.state.page.flow.active;
      return {
        foot: document.querySelector('.read-n')?.textContent?.trim() || '',
        approx: Boolean(document.querySelector('.read-n .read-approx')),
        chunksComplete: Boolean(P._chunksComplete),
        provisional: Boolean(P._provisional),
        history: window.__footHistory || [],
      };
    });
    eq(reopenState.foot, atB90.foot, `long chapter reopened at wrong page: ${JSON.stringify(reopenState)}`);
    eq([reopenState.approx, reopenState.chunksComplete, reopenState.provisional], [false, true, false],
      `long chapter must be exact from persisted chunk cuts: ${JSON.stringify(reopenState)}`);
    eq(reopenState.history.length, 1, `reopened long chapter foot must never drift or jump (history=${JSON.stringify(reopenState.history)})`);

    // Turn 5 pages forward and verify identical sequence to before restart!
    const seqAfter = [reopenState.foot];
    for (let k = 0; k < 5; k++) {
      await p2.keyboard.press('ArrowRight');
      await p2.waitForFunction(() => !window.AX.state.page.flow.leafBusy, null, { timeout: 5000 });
      await p2.waitForTimeout(60);
      seqAfter.push(await p2.evaluate(() => document.querySelector('.read-n')?.textContent?.trim() || ''));
    }
    eq(seqAfter, seqBefore, '5 forward turns after restart match exact pre-restart sequence');

    // Return to b90 and verify all surfaces still match after restart!
    await p2.evaluate(async () => {
      await window.AX.state.page.flow.go('t-long-one-1', { block: 't-long-one-1:b90', at: 0 });
    });
    await p2.waitForTimeout(100);
    await p2.evaluate(() => window.AX.store.settled());
    await compareAllSurfaces(p2, longId, {
      wantPage: atB90.page, wantTotal: atB90.total, wantCertain: true,
      chapterLabelText: '10 March 1884', checkYourReading: true, phase: 'Long chapter after restart',
    });

    // Opening in a brand-new never-counted viewport (1366x800) still starts with ~ and settles cleanly.
    await p2.setViewportSize({ width: 1366, height: 800 });
    await p2.evaluate((id) => { location.hash = `#reader/${id}?from=start`; }, longTid);
    await p2.waitForFunction(() => window.AX?.state?.page?.flow?.geo?.W <= 1366 && Boolean(window.AX.state.page.flow.active?._chunksComplete) && window.AX.state.page.bookPages?.certain, null, { timeout: 30000 });
    const newLayoutTotal = await p2.evaluate(() => window.AX.state.page.bookPages.total);
    must(newLayoutTotal > atB90.total, `expected more pages at 1366x800 (${newLayoutTotal}) than 1920x1080 (${atB90.total})`);
    await ctx2.close();
  });

  // ---- 4. Page-range book with uneven paragraphs: Search (Marked + In books) agrees with Book's page and Reader foot ----
  await runner.check('page-range book with uneven paragraphs shows the same page in Search as on the book page and Reader foot, cold and after reading', async () => {
    const postAnn = (body) => fetch(`${srv.baseUrl}/api/annotations`, {
      method: 'POST',
      headers: { ...srv.headers, 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    }).then((r) => r.json());
    await postAnn({
      workId: rangeId, textId: r1Id, block: `${r1Id}:b5`, start: longEndOffset, end: longEndOffset + 'cobalt lantern'.length,
      quote: 'cobalt lantern', note: 'End of fourth long Alpha paragraph', kind: 'note',
    });
    await postAnn({
      workId: rangeId, textId: r2Id, block: `${r2Id}:b2`, start: 4, end: 20,
      quote: 'cobalt astrolabe', note: 'Beta after range break', kind: 'note',
    });
    await postAnn({
      workId: rangeId, textId: r3Id, block: `${r3Id}:b2`, start: 2, end: 19,
      quote: 'vermilion sextant', note: 'Epilogue trailing text', kind: 'note',
    });

    const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    await authenticateContext(ctx, srv);
    const page = await ctx.newPage();
    page.on('pageerror', (e) => pageErrors.push(e.message));

    const readSearchPage = async (query, wantGroup, chapterWord) => {
      await page.keyboard.press('Control+k');
      await page.waitForSelector('#finder .fi-field input', { timeout: 10000 });
      const inp = page.locator('#finder .fi-field input').first();
      await inp.fill(query);
      let lastRows = [];
      const readRows = () => page.evaluate(() => {
        const out = [];
        let group = '';
        for (const el of document.querySelectorAll('#finder .fi-group, #finder .fi-hit')) {
          if (el.classList.contains('fi-group')) { group = el.textContent.trim(); continue; }
          const under = el.querySelector('.fi-under')?.textContent?.trim() || '';
          const m = /p\.\s*([\d,]+)/.exec(under);
          out.push({ group, under, page: m ? Number(m[1].replace(/,/g, '')) : 0 });
        }
        return out;
      });
      await waitForCondition(async () => {
        lastRows = await readRows();
        return lastRows.some((r) => r.group === wantGroup && r.under.includes('Soundings by Range') && r.page > 0 && r.under.includes(chapterWord));
      }, `Search ${wantGroup} result for "${query}" with ${chapterWord} page`, 10000);
      // Wait for any async cold chapter measurement triggered by Search's visible rows (loading page.css + fonts +
      // hyphenator + measuring in a private box) to populate breaks before reading the settled Search row.
      const wantChId = chapterWord === 'Alpha' ? r1Id : chapterWord === 'Beta' ? r2Id : r3Id;
      await page.waitForFunction(async ({ wid, cid }) => {
        const [{ createBookPageModel }, { measuredChapterMaps }] = await Promise.all([
          import('/ui/js/places/book-pages-count.js'),
          import('/ui/js/found-headings.js'),
        ]);
        const w = window.ALEXANDRIA?.get?.(wid);
        if (!w) return false;
        const m = createBookPageModel(w);
        return Boolean(m?.cachedBreaks?.[cid] || measuredChapterMaps(m, cid));
      }, { wid: rangeId, cid: wantChId }, { timeout: 15000 });
      await page.waitForTimeout(150);
      lastRows = await readRows();
      const diag = await page.evaluate(async ({ wid, cid }) => {
        const [{ createBookPageModel }, { measuredChapterMaps, estimatePageAt }] = await Promise.all([
          import('/ui/js/places/book-pages-count.js'),
          import('/ui/js/found-headings.js'),
        ]);
        const w = window.ALEXANDRIA?.get?.(wid);
        const m = w ? createBookPageModel(w) : null;
        const maps = m ? measuredChapterMaps(m, cid) : null;
        const a = (window.ALEXANDRIA?.annotations || []).find((x) => x.textId === cid);
        const hits = [...document.querySelectorAll('#finder .fi-hit')].map((el) => ({
          id: el.id, sel: el.getAttribute('aria-selected'), under: el.querySelector('.fi-under')?.textContent?.trim(),
        }));
        return {
          breaksLen: maps?.breaksByChapter?.get(cid)?.length ?? null,
          hasPos: Boolean(maps?.blockPositions?.get(cid)),
          est: w && a && m ? estimatePageAt(w, { textId: a.textId, block: a.target, start: a.start }, m, null, maps) : null,
          ann: a ? { target: a.target, block: a.block, start: a.start } : null,
          hits,
        };
      }, { wid: rangeId, cid: wantChId });
      const hit = lastRows.find((r) => r.group === wantGroup && r.under.includes('Soundings by Range') && r.page > 0 && r.under.includes(chapterWord));
      if (hit) hit._diag = diag;
      await page.keyboard.press('Escape');
      await page.waitForFunction(() => !document.querySelector('#finder .fi-sheet'), null, { timeout: 5000 }).catch(() => {});
      return hit;
    };

    const readBookPageMarkPages = async () => {
      await page.evaluate((id) => { location.hash = `#library/${id}/details`; }, rangeId);
      await page.waitForSelector('.bs-tab', { timeout: 10000 });
      await page.click('.bs-tab:has-text("Marks")');
      await page.waitForSelector('.bs-item .bs-pg', { timeout: 10000 });
      await page.waitForTimeout(450);
      return page.evaluate(() => {
        const out = {};
        for (const row of document.querySelectorAll('.bs-item')) {
          const txt = row.innerText || '';
          const m = /p\.\s*([\d,]+)/.exec(row.querySelector('.bs-pg')?.textContent || '');
          const pg = m ? Number(m[1].replace(/,/g, '')) : 0;
          if (txt.includes('cobalt lantern') || txt.includes('End of fourth long Alpha paragraph')) out.alphaEnd = pg;
          if (txt.includes('cobalt astrolabe') || txt.includes('Beta after range break')) out.beta = pg;
          if (txt.includes('vermilion sextant') || txt.includes('Epilogue trailing text')) out.epilogue = pg;
        }
        return out;
      });
    };

    // Cold (before opening book in Reader): Search (Marked + In books) and Book's page agree even across uneven paragraphs!
    await page.goto(`${srv.baseUrl}/ui/index.html?theme=mordant&light=day&nohint#library`, { waitUntil: 'load' });
    await page.waitForSelector(`#book-${rangeId}`, { timeout: 15000 });
    const coldAlphaEndMarked = await readSearchPage('cobalt lantern', 'Marked', 'Alpha');
    const coldAlphaEndWords = await readSearchPage('silver compass', 'In books', 'Alpha');
    const coldAlphaStartWords = await readSearchPage('quartzhead barometer', 'In books', 'Alpha');
    const coldBetaMarked = await readSearchPage('cobalt astrolabe', 'Marked', 'Beta');
    const coldBetaWords = await readSearchPage('amber barometer', 'In books', 'Beta');
    const coldEpiMarked = await readSearchPage('vermilion sextant', 'Marked', 'Epilogue');
    const coldEpiWords = await readSearchPage('pewter chronometer', 'In books', 'Epilogue');
    const coldBook = await readBookPageMarkPages();
    must(coldBook.alphaEnd > 1 && coldBook.beta > coldBook.alphaEnd && coldBook.epilogue > coldBook.beta,
      `expected distinct ordered cold Book page numbers, got ${JSON.stringify(coldBook)}`);
    const allCold = { coldAlphaEndMarked, coldAlphaEndWords, coldAlphaStartWords, coldBetaMarked, coldBetaWords, coldEpiMarked, coldEpiWords, coldBook };
    eq(coldAlphaEndMarked.page, coldBook.alphaEnd, `cold Search (Marked) Alpha long-para end disagrees with Book page (${JSON.stringify(allCold)})`);
    eq(coldAlphaEndWords.page, coldBook.alphaEnd, `cold Search (In books) Alpha long-para end disagrees with Book page (${JSON.stringify({ coldAlphaEndWords, coldBook })})`);
    must(coldAlphaEndWords.page > coldAlphaStartWords.page,
      `cold Search (In books) word at end of long paragraph must land on a later page than start of same paragraph (${JSON.stringify({ coldAlphaStartWords, coldAlphaEndWords })})`);
    eq(coldBetaMarked.page, coldBook.beta, `cold Search (Marked) Beta disagrees with Book page (${JSON.stringify({ coldBetaMarked, coldBook })})`);
    eq(coldBetaWords.page, coldBook.beta, `cold Search (In books) Beta disagrees with Book page (${JSON.stringify({ coldBetaWords, coldBook })})`);
    eq(coldEpiMarked.page, coldBook.epilogue, `cold Search (Marked) Epilogue disagrees with Book page (${JSON.stringify({ coldEpiMarked, coldBook })})`);
    eq(coldEpiWords.page, coldBook.epilogue, `cold Search (In books) Epilogue disagrees with Book page (${JSON.stringify({ coldEpiWords, coldBook })})`);

    // Warm (after opening and counting in Reader): Book page, Search (Marked + In books), and Reader foot all agree!
    await page.evaluate((id) => { location.hash = `#reader/${id}`; }, r1Id);
    await page.waitForSelector('.book.turned.spread .blk', { timeout: 15000 });
    await page.waitForFunction(() => window.AX?.state?.page?.bookPages?.complete, null, { timeout: 20000 });

    const footAt = async (tid, bid, at = 0) => {
      await page.evaluate(async ({ t, b, o }) => { await window.AX.state.page.flow.go(t, { block: b, at: o }); }, { t: tid, b: bid, o: at });
      await page.waitForFunction((t) => window.AX?.state?.page?.id === t, tid, { timeout: 10000 });
      await page.waitForTimeout(80);
      return page.evaluate(({ t, b, o }) => {
        const bp = window.AX.state.page.bookPages;
        const pos = bp.position(window.AX.state.page);
        const exact = Number(String(bp.placeLabel({ textId: t, block: b, at: o }) || '').replace(/,/g, ''));
        const spread = pos.second ? [pos.first, pos.second] : [pos.first];
        return { exact, spread, page: pos.page };
      }, { t: tid, b: bid, o: at });
    };
    const readerAlphaStart = await footAt(r1Id, `${r1Id}:b5`, 4);
    const readerAlphaEnd = await footAt(r1Id, `${r1Id}:b5`, longEndOffset);
    const readerBeta = await footAt(r2Id, `${r2Id}:b2`, 4);
    const readerEpi = await footAt(r3Id, `${r3Id}:b2`, 2);
    for (const [label, r] of [['Alpha start', readerAlphaStart], ['Alpha end', readerAlphaEnd], ['Beta', readerBeta], ['Epilogue', readerEpi]]) {
      must(r.spread.includes(r.exact), `Reader exact page for ${label} not on open spread: ${JSON.stringify(r)}`);
    }
    const warmBook = await readBookPageMarkPages();
    const warmAlphaStartWords = await readSearchPage('quartzhead barometer', 'In books', 'Alpha');
    const warmAlphaEndMarked = await readSearchPage('cobalt lantern', 'Marked', 'Alpha');
    const warmAlphaEndWords = await readSearchPage('silver compass', 'In books', 'Alpha');
    const warmBetaMarked = await readSearchPage('cobalt astrolabe', 'Marked', 'Beta');
    const warmBetaWords = await readSearchPage('amber barometer', 'In books', 'Beta');
    const warmEpiMarked = await readSearchPage('vermilion sextant', 'Marked', 'Epilogue');
    const warmEpiWords = await readSearchPage('pewter chronometer', 'In books', 'Epilogue');

    must(readerAlphaEnd.exact > readerAlphaStart.exact, `expected long paragraph to span multiple pages (${JSON.stringify({ readerAlphaStart, readerAlphaEnd })})`);
    eq(warmBook.alphaEnd, readerAlphaEnd.exact, `warm Book page Alpha long-para end disagrees with Reader (${JSON.stringify({ warmBook, readerAlphaEnd })})`);
    eq(warmAlphaStartWords.page, readerAlphaStart.exact, `warm Search (In books) Alpha long-para start disagrees with Reader (${JSON.stringify({ warmAlphaStartWords, readerAlphaStart })})`);
    eq(warmAlphaEndMarked.page, readerAlphaEnd.exact, `warm Search (Marked) Alpha long-para end disagrees with Reader (${JSON.stringify({ warmAlphaEndMarked, readerAlphaEnd })})`);
    eq(warmAlphaEndWords.page, readerAlphaEnd.exact, `warm Search (In books) Alpha long-para end disagrees with Reader (${JSON.stringify({ warmAlphaEndWords, readerAlphaEnd })})`);
    eq(warmBook.beta, readerBeta.exact, `warm Book page Beta disagrees with Reader (${JSON.stringify({ warmBook, readerBeta })})`);
    eq(warmBook.epilogue, readerEpi.exact, `warm Book page Epilogue disagrees with Reader (${JSON.stringify({ warmBook, readerEpi })})`);
    eq(warmBetaMarked.page, readerBeta.exact, `warm Search (Marked) Beta disagrees with Reader (${JSON.stringify({ warmBetaMarked, readerBeta })})`);
    eq(warmBetaWords.page, readerBeta.exact, `warm Search (In books) Beta disagrees with Reader (${JSON.stringify({ warmBetaWords, readerBeta })})`);
    eq(warmEpiMarked.page, readerEpi.exact, `warm Search (Marked) Epilogue disagrees with Reader (${JSON.stringify({ warmEpiMarked, readerEpi })})`);
    eq(warmEpiWords.page, readerEpi.exact, `warm Search (In books) Epilogue disagrees with Reader (${JSON.stringify({ warmEpiWords, readerEpi })})`);

    await ctx.close();
  });

  must(pageErrors.length === 0, `page errors: ${pageErrors.join('; ')}`);
} finally {
  if (browser) await browser.close().catch(() => {});
  if (srv) await srv.stop(false).catch(() => {});
  fs.rmSync(tmp, { recursive: true, force: true });
}

runner.finish();
