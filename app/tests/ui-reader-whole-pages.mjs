// Whole-book page numbering: 80-chapter varied-length book, monotonic turns forward & backward across
// chapter borders, N-of-N last page, idle refinement without long tasks (>50ms) and per-layout cache,
// type & window changes, always-visible foot count (scrolled, facing, full screen, narrow),
// Contents / Go to page (G) / Search / Bookmarks / Marks, and optional Print pages (off by default, never mixed).
import fs from 'node:fs';
import { waitForCondition, waitInPage } from './ui-harness.mjs';
import path from 'node:path';
import { openReader, equal, ok, keepsNothing, ensurePages } from './helpers/reader.mjs';
import { createPageModel, makeBookPages } from '../ui/reader/book-pages.js';

// ---- 1. Pure 80-chapter model invariants (monotonicity, zero visible jump, backward border, N of N, cache) ----
const variedChapters = Array.from({ length: 80 }, (_, i) => {
  const len = i % 11 === 0 ? 320 : i % 7 === 0 ? 18500 : i % 3 === 0 ? 6400 : 2100 + (i * 197) % 5200;
  return { id: `ch-${i + 1}`, chars: len };
});

const t = await openReader(['w-moby-dick']);
const { check } = t.runner;

await check('80-chapter model: monotonic forward, symmetric backward borders, no visible jump on idle refine, last page N of N, cache restore', () => {
  const m = createPageModel(variedChapters, { geoCpp: 1600 });
  // True exact counts with realistic variation (some chapters shorter/longer than estimate).
  const truth = variedChapters.map((c, i) => Math.max(1, Math.round((c.chars / 1600) * (i % 5 === 0 ? 1.25 : i % 4 === 0 ? 0.8 : 1))));

  // Open chapter 40 directly.
  m.record(39, truth[39], 'jump');
  const start40 = m.chapterStart(39);
  ok(start40 > 50 && m.total > start40 + truth[39], `chapter 40 starts mid-book (${start40} of ${m.total})`);
  equal(m.certain, false, 'total is marked uncertain before all chapters are counted');

  // Unmeasured queue counts chapters BEFORE you first (38 down to 0), then after you (40..79).
  const order = m.unmeasuredIndices(39);
  equal(order.slice(0, 39), Array.from({ length: 39 }, (_, k) => 38 - k), 'counts all chapters before current first');
  equal(order.slice(39), Array.from({ length: 40 }, (_, k) => 40 + k), 'then counts chapters after current');

  // Idle refinement of chapters 0..38 must NEVER move chapter 40's displayed start page under the reader's eyes.
  for (let i = 0; i < 39; i++) m.record(i, truth[i], 'idle');
  equal(m.chapterStart(39), start40, 'idle refinement before current chapter never shifts current page');

  // Step backward from chapter 40 page 1 to chapter 39 last page -> exact -1, and forward returns to exact +1.
  m.record(38, truth[38], 'step-back');
  const last39 = m.chapterStart(38) + m.chapterPages(38) - 1;
  equal(last39, start40 - 1, 'stepping backward across chapter border lands at previous page (-1)');
  m.record(39, truth[39], 'step-forward');
  equal(m.chapterStart(39), last39 + 1, 'stepping forward across chapter border returns cleanly (+1)');

  // Walk sequentially from chapter 40 through chapter 80: every border is exact +1 and final page is N of N.
  let prevEnd = m.chapterStart(39) + m.chapterPages(39) - 1;
  for (let i = 40; i < 80; i++) {
    m.record(i, truth[i], 'step-forward');
    const s = m.chapterStart(i);
    equal(s, prevEnd + 1, `chapter ${i + 1} opens at exact +1 (${s} after ${prevEnd})`);
    prevEnd = s + m.chapterPages(i) - 1;
  }
  equal(prevEnd, m.total, 'last page of chapter 80 is exactly N of N');

  // Cache snapshot restores all 80 exact counts immediately on reopen with certain=true.
  const snap = m.snapshot();
  const m2 = createPageModel(variedChapters, { geoCpp: 1600 });
  m2.reset({ cpp: 1600, cached: snap });
  equal([m2.complete, m2.certain], [true, true], 'cached book has all 80 chapters exact and certain at once');
  equal(m2.total, truth.reduce((a, b) => a + b, 0), 'cached total equals exact sum of all 80 chapters');

  // Stepping back inside an already-counted book must never redistribute chapter starts or break locatePage.
  const counted = createPageModel(Array.from({ length: 5 }, (_, i) => ({ id: `c-${i}`, chars: 2000 })), { geoCpp: 1600 });
  counted.reset({ cpp: 1600, cached: [1, 1, 10, 3, 2], keepIndex: 4 });
  counted.record(3, 3, 'step-back');
  equal([0, 1, 2, 3, 4].map((i) => counted.chapterStart(i)), [1, 2, 3, 13, 16], 'step-back preserves exact chapter starts in counted book');
  equal(counted.certain, true, 'counted book stays certain after step-back');
  equal(counted.locatePage(3).index, 2, 'locatePage(3) still maps to chapter 3');

  // Cold open where chapter 0 turns out longer than estimated: stepping back must never increase the page number,
  // even across repeated settle/onChapter/onPlace callbacks, and turning forward returns cleanly to the exact page.
  const cold = createPageModel([{ id: 'c1', chars: 4000 }, { id: 'c2', chars: 500 }], { geoCpp: 1600 });
  cold.record(1, 1, 'jump');
  const ch2Start = cold.chapterStart(1);
  cold.record(0, 6, 'idle');
  equal(cold.chapterStart(1), ch2Start, 'idle count of chapter 0 does not move chapter 1');
  cold.record(0, 6, 'step-back');
  cold.record(0, 6, 'active');
  cold.record(0, 6, 'active');
  const ch1Last = cold.chapterStart(0) + cold.chapterPages(0) - 1;
  equal(ch1Last, ch2Start - 1, `cold-open step-back stays at ${ch2Start - 1} across repeated settlement callbacks`);
  equal(cold.certain, false, 'capped cold-open backstep stays marked uncertain (~) until reopen');
  cold.record(1, 1, 'step-forward');
  equal(cold.chapterStart(1), ch2Start, 'turning forward again returns cleanly to exact starting page');
  const reopened = createPageModel([{ id: 'c1', chars: 4000 }, { id: 'c2', chars: 500 }], { geoCpp: 1600 });
  reopened.reset({ cpp: 1600, cached: cold.snapshot() });
  equal([reopened.total, reopened.certain], [7, true], 'reopening from cache restores exact 7-page total');

  // Same cold-open backward turn through makeBookPages across count -> onChapter -> onPlace settle callbacks + return turn.
  const chA = { id: 'c1', chapter: { blocks: [] }, wordPages: 6, pages: 6, sheets: 6, tail: 0 };
  const chB = { id: 'c2', chapter: { blocks: [] }, wordPages: 1, pages: 1, sheets: 1, tail: 0 };
  const mockFlow = {
    active: chB, sheetIndex: 0, type: { turned: true, edge: 'even' },
    geo: { spread: false, setPage: { read: 20, line: 30, avg: 10, measure: 680, fold: 48, pageH: 900, spread: false, shownChars: 68 }, close: 0 },
    pageOf: (id) => (id === 'c1' ? chA : chB),
  };
  const bp = makeBookPages({
    book: { work: { id: 'w-cold' }, chapters: [{ id: 'c1', chars: 4000 }, { id: 'c2', chars: 500 }], words: async () => {}, blocksOf: () => [] },
    flow: mockFlow, faceId: () => '', local: null, isBusy: () => true,
  });
  bp.sync(chB, 'open');
  const openPos = bp.position(chB);
  // Step back into chA (sheet 5, last page): count -> onChapter -> onPlace all call sync(P, 'settle').
  mockFlow.active = chA; mockFlow.sheetIndex = 5;
  bp.sync(chA, 'settle');
  bp.sync(chA, 'settle');
  bp.sync(chA, 'settle');
  const backPos = bp.position(chA);
  equal([backPos.page, backPos.certain], [openPos.page - 1, false], `makeBookPages backward turn stays at ${openPos.page - 1} after repeated settle (${JSON.stringify(backPos)})`);
  // Return forward into chB: lands back on exact openPos.page.
  mockFlow.active = chB; mockFlow.sheetIndex = 0;
  bp.sync(chB, 'settle');
  bp.sync(chB, 'settle');
  equal(bp.position(chB).page, openPos.page, 'makeBookPages return turn restores exact starting page');
  bp.destroy();
});

// ---- 2. Seed an 80-chapter book with wildly varying lengths + a book with printed page numbers ----
const SENT = 'The long chronometer ticked beside the sextant while the watch measured every sounding across the shelf of dark water. ';
function makeBook(dir, id, title, chapters, extraMeta = {}) {
  const textDir = path.join(dir, 'books', id, 'text');
  fs.mkdirSync(textDir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'books', id, 'meta.json'), JSON.stringify({ id, title, author: 'Test Author', lang: 'en', ...extraMeta }));
  chapters.forEach((ch, idx) => {
    const fname = `${String(idx + 1).padStart(3, '0')}.json`;
    fs.writeFileSync(path.join(textDir, fname), JSON.stringify({ id: ch.id, workId: id, n: idx + 1, title: ch.title, label: `Chapter ${idx + 1}`, lang: 'en', blocks: ch.blocks, footnotes: [] }));
  });
}

const eighty = Array.from({ length: 80 }, (_, i) => {
  // Varied chapter lengths: very short (1 para), medium (6 paras), long (22 paras).
  const paras = i % 10 === 0 ? 1 : i % 7 === 0 ? 22 : i % 3 === 0 ? 9 : 4;
  const blocks = Array.from({ length: paras }, (_, k) => ({
    id: `t-eighty-${i + 1}:${k + 1}`, n: k + 1, kind: 'p',
    text: (k === 0 ? `Beacon${i + 1} opens chapter ${i + 1}. ` : `Paragraph ${k + 1} of chapter ${i + 1}. `) + SENT.repeat(i % 7 === 0 ? 3 : 2),
  }));
  return { id: `t-eighty-${i + 1}`, title: `Stage ${i + 1}`, blocks };
});
makeBook(t.dir, 'w-eighty', 'The Eighty Stages', eighty);

// A book with printed page numbers (EPUB page-list / PDF style: roman front matter + arabic body).
const printedBook = [
  {
    id: 't-printed-1', title: 'Preface',
    blocks: [
      { id: 't-printed-1:1', n: 1, kind: 'p', page: 1, pageLabel: 'iii', text: 'Roman preface first words. ' + SENT.repeat(4) },
      { id: 't-printed-1:2', n: 2, kind: 'p', page: 2, pageLabel: 'iv', text: 'Roman preface second page. ' + SENT.repeat(4) },
    ],
  },
  {
    id: 't-printed-2', title: 'First Discourse',
    blocks: Array.from({ length: 12 }, (_, k) => ({
      id: `t-printed-2:${k + 1}`, n: k + 1, kind: 'p',
      page: k < 4 ? 3 : k < 8 ? 4 : 5,
      pageLabel: k < 4 ? '1' : k < 8 ? '2' : '3',
      text: `Discourse paragraph ${k + 1}. ` + SENT.repeat(3),
    })),
  },
];
makeBook(t.dir, 'w-printed', 'Printed Edition', printedBook, { pageCount: 5 });

// A long single-chapter book with >420 short paragraphs ("Yes.") to verify non-exact estimates stay uncertain in Scrolled and match after Pages measures it.
const shortLines = [{
  id: 't-yes-1', title: 'Many Short Lines',
  blocks: Array.from({ length: 421 }, (_, k) => ({ id: `t-yes-1:${k + 1}`, n: k + 1, kind: 'p', text: 'Yes.' })),
}];
makeBook(t.dir, 'w-yes', 'Many Short Lines', shortLines);

await t.restart();

await check('80-chapter book: whole-book foot & folios in facing, scrolled, full screen, narrow; borders, last page N of N, type/window change, idle cache', async () => {
  // Start on chapter 43 (index 42, 42 % 7 === 0 -> 22 long paragraphs) so facing pages have full 2-page spreads.
  const p = await t.page('#reader/t-eighty-43', { w: 1920, h: 1080, query: '?theme=proof&light=night', init: keepsNothing, scroll: true });
  await p.evaluate(() => {
    window.__longTasks = [];
    if (typeof PerformanceObserver === 'function') {
      try {
        new PerformanceObserver((list) => {
          for (const e of list.getEntries()) if (e.duration > 50) window.__longTasks.push(Math.round(e.duration));
        }).observe({ type: 'longtask', buffered: true });
      } catch {}
    }
  });

  // Scrolled mode: whole-book count visible at foot with chapter name beside it (with ~ while counting).
  await p.waitForFunction(() => /^[\d,]+ of ~?[\d,]+$/.test(document.querySelector('.read-n')?.textContent || ''));
  const scrolled = await p.evaluate(() => {
    const n = document.querySelector('.read-n'), name = document.querySelector('.read-name'), left = document.querySelector('.read-left');
    const raw = n.textContent;
    const [cur, tot] = raw.replace(/[,~]/g, '').split(' of ').map(Number);
    return { raw, cur, tot, visible: n.getBoundingClientRect().width > 0, name: name?.textContent || '', left: left?.hidden ? '' : left?.textContent || '' };
  });
  ok(scrolled.visible && scrolled.cur > 20 && scrolled.tot > scrolled.cur + 20, `scrolled shows whole-book count (${JSON.stringify(scrolled)})`);
  ok(!scrolled.left || /^\d[\d,]* left in this chapter$/.test(scrolled.left), `chapter remainder says "left in this chapter" (${scrolled.left})`);

  // Switch to facing pages (Proof dark 1920x1080): Pages and Scrolled agree on the EXACT same page and total!
  await p.click('.read-foot button:text-is("Pages")');
  await p.waitForSelector('.book.turned.spread');
  await p.evaluate(() => document.fonts.ready);
  const facing = await p.evaluate(() => {
    const n = document.querySelector('.read-n'), left = document.querySelector('.read-left');
    const raw = n.textContent;
    const [cur, tot] = raw.replace(/[,~]/g, '').split(' of ').map(Number);
    const fl = Number((document.querySelector('.leaf-folio.left .folio-num')?.textContent || '').replace(/,/g, ''));
    const fr = Number((document.querySelector('.leaf-folio.right .folio-num')?.textContent || '').replace(/,/g, ''));
    return { raw, cur, tot, fl, fr, left: left?.hidden ? '' : left?.textContent || '', footVis: getComputedStyle(n).opacity !== '0' && n.getBoundingClientRect().width > 0 };
  });
  equal(facing.cur, scrolled.cur, `Pages and Scrolled agree on current page (${scrolled.raw} vs ${facing.raw})`);
  ok(Math.abs(facing.tot - scrolled.tot) <= 3, `Pages and Scrolled stay within 3 pages on cold open before idle (${scrolled.raw} vs ${facing.raw})`);
  equal([facing.fl, facing.fr], [facing.cur, facing.cur + 1], `facing folios match whole-book foot (${JSON.stringify(facing)})`);
  ok(facing.footVis, 'whole-book count visible in facing pages foot');
  ok(!facing.left || /^\d[\d,]* left in this chapter$/.test(facing.left), `facing remainder says "left in this chapter" (${facing.left})`);

  // Turn forward: folios advance by +2; bars hide completely (nothing across spine) while outer folios carry page + chapter name on left and "<page> of <total>" on right!
  await p.keyboard.press('ArrowRight');
  await p.waitForFunction(() => document.body.classList.contains('book-away'));
  const awayFoot = await p.evaluate(() => {
    const footEl = document.querySelector('.read-foot');
    const flEl = document.querySelector('.leaf-folio.left'), frEl = document.querySelector('.leaf-folio.right');
    const flNum = flEl.querySelector('.folio-num')?.textContent || '';
    const flCh = flEl.querySelector('.folio-ch');
    const frNum = frEl.querySelector('.folio-num')?.textContent || '';
    const frOf = frEl.querySelector('.folio-of');
    const mid = innerWidth / 2;
    return {
      footOp: parseFloat(getComputedStyle(footEl).opacity),
      fl: Number(flNum.replace(/,/g, '')),
      fr: Number(frNum.replace(/,/g, '')),
      leftChText: flCh?.textContent || '',
      leftChShown: flCh ? getComputedStyle(flCh).display !== 'none' : false,
      leftRightEdge: Math.round(flEl.getBoundingClientRect().right),
      rightOfText: frOf?.textContent || '',
      rightOfShown: frOf ? getComputedStyle(frOf).display !== 'none' : false,
      rightLeftEdge: Math.round(frEl.getBoundingClientRect().left),
      rightEdgeDiff: Math.abs(Math.round(frEl.getBoundingClientRect().right - AX.state.page.col.getBoundingClientRect().right)),
      mid,
    };
  });
  equal([awayFoot.fl, awayFoot.fr], [facing.cur + 2, facing.cur + 3], `one facing turn advances folios by +2 (${JSON.stringify(awayFoot)})`);
  equal(awayFoot.footOp, 0, 'foot bar hides completely in quiet / full screen mode (nothing across spine)');
  ok(awayFoot.leftChShown && awayFoot.leftChText.includes('Stage 43'), `left outer foot carries chapter name quietly (${JSON.stringify(awayFoot)})`);
  ok(awayFoot.rightOfShown && /^ of ~?[\d,]+$/.test(awayFoot.rightOfText), `right outer foot carries "of <total>" (${JSON.stringify(awayFoot)})`);
  ok(awayFoot.leftRightEdge < awayFoot.mid - 16 && awayFoot.rightLeftEdge > awayFoot.mid + 16, `outer-foot folios stay clear of the spine (${JSON.stringify(awayFoot)})`);
  ok(awayFoot.rightEdgeDiff <= 2, `right outer foot aligns with the right edge of the text column (diff ${awayFoot.rightEdgeDiff}px)`);

  // Turn back to start of chapter 43, then turn back over the chapter border into chapter 42: exact -1, never a jump forward!
  await p.keyboard.press('ArrowLeft');
  await p.waitForFunction((want) => Number((document.querySelector('.leaf-folio.left .folio-num')?.textContent || '').replace(/,/g, '')) === want, facing.cur);
  await p.keyboard.press('ArrowLeft');
  await p.waitForFunction(() => AX.state.page.id === 't-eighty-42');
  const backBorder = await p.evaluate(() => {
    const [cur, tot] = document.querySelector('.read-n').textContent.replace(/[,~]/g, '').split(' of ').map(Number);
    const fl = Number((document.querySelector('.leaf-folio.left .folio-num')?.textContent || '0').replace(/,/g, ''));
    const fr = Number((document.querySelector('.leaf-folio.right .folio-num')?.textContent || '0').replace(/,/g, ''));
    return { cur, tot, fl, fr, lastVisible: fr || fl };
  });
  equal(backBorder.lastVisible, facing.cur - 1, `turning back across chapter border lands on previous whole-book page (${JSON.stringify(backBorder)} vs ${facing.cur})`);

  // Turn forward back into chapter 43: returns to exact facing.cur!
  await p.keyboard.press('ArrowRight');
  await p.waitForFunction(() => AX.state.page.id === 't-eighty-43');
  equal(await p.evaluate(() => Number((document.querySelector('.leaf-folio.left .folio-num')?.textContent || '').replace(/,/g, ''))), facing.cur, 'turning forward across chapter border returns to exact same page');

  // Narrow window (900x700): whole-book count stays visible on single-page outer foot and adapts cleanly to window size!
  await p.setViewportSize({ width: 900, height: 700 });
  await p.waitForTimeout(160);
  const narrow = await p.evaluate(() => {
    const fr = document.querySelector('.leaf-folio.right');
    const [cur, tot] = document.querySelector('.read-n').textContent.replace(/[,~]/g, '').split(' of ').map(Number);
    return { cur, tot, frW: fr ? fr.getBoundingClientRect().width : 0 };
  });
  ok(narrow.frW > 20 && narrow.cur >= 1 && narrow.tot >= narrow.cur, `narrow window keeps whole-book count visible (${JSON.stringify(narrow)})`);

  // Type change (Size 20 -> 24): total pages increase cleanly!
  await p.setViewportSize({ width: 1920, height: 1080 });
  await p.waitForTimeout(150);
  const beforeSize = await p.evaluate(() => Number(document.querySelector('.read-n').textContent.replace(/[,~]/g, '').split(' of ')[1]));
  await p.evaluate(() => AX.state.page.flow.setType({ size: 24, ownSize: true }));
  await p.waitForTimeout(150);
  const afterSize = await p.evaluate(() => Number(document.querySelector('.read-n').textContent.replace(/[,~]/g, '').split(' of ')[1]));
  ok(afterSize > beforeSize, `larger type increases whole-book page count (${beforeSize} -> ${afterSize})`);
  await p.evaluate(() => AX.state.page.flow.setType({ size: 20, ownSize: false }));
  await p.waitForTimeout(150);

  // Jump to chapter 80 and turn to the very last page: foot says N of N!
  await p.evaluate(() => AX.state.page.flow.go('t-eighty-80'));
  await p.waitForFunction(() => AX.state.page.id === 't-eighty-80');
  await p.keyboard.press('End');
  await p.waitForTimeout(120);
  const lastTurned = await p.evaluate(() => document.querySelector('.read-n').textContent.replace(/[,~]/g, '').split(' of ').map(Number));
  equal(lastTurned[0], lastTurned[1], `last page of chapter 80 in turned mode is N of N (${lastTurned.join(' of ')})`);

  // Switch back to scrolled and go to End: last page is also N of N!
  await p.keyboard.press('p');
  await p.waitForSelector('.book.scrolled');
  await p.keyboard.press('End');
  await p.evaluate(() => { const s = document.querySelector('.page-run'); s.scrollTop = s.scrollHeight; });
  await p.waitForTimeout(150);
  const lastScrolled = await p.evaluate(() => document.querySelector('.read-n').textContent.replace(/[,~]/g, '').split(' of ').map(Number));
  equal(lastScrolled[0], lastScrolled[1], `last page of chapter 80 in scrolled mode is N of N (${lastScrolled.join(' of ')})`);

  await p.waitForFunction(() => AX.state.page.bookPages?.complete, null, { timeout: 15000 });
  await p.waitForFunction(() => window.ALEXANDRIA_PAGE_COUNTS.some(r => r.id === 'w-eighty' && r.exact.every(Boolean)));

});

await check('Moby-Dick Chapter 42 exact count after all chapters are counted: thousands comma, no tilde, Pages and Scrolled match', async () => {
  const p = await t.page('#reader/t-moby-dick-42', { w: 1920, h: 1080, query: '?theme=proof&light=night', scroll: true });
  await p.waitForFunction(() => AX.state.page.bookPages?.complete, null, { timeout: 15000 });
  await p.reload();
  await p.waitForSelector('.book .blk');
  await p.evaluate(() => document.fonts.ready);
  await p.waitForFunction(() => AX.state.page.bookPages?.certain, null, { timeout: 5000 });
  const sc = await p.evaluate(() => ({
    raw: document.querySelector('.read-n')?.textContent || '',
    approx: document.querySelector('.read-n .read-approx') !== null,
    left: document.querySelector('.read-left')?.textContent || '',
    pct: Math.round(AX.state.page.flow.place().book * 1000) / 10,
  }));
  ok(/^[\d,]+ of \d,\d{3}$/.test(sc.raw) && !sc.approx, `exact scrolled count has thousands comma and no tilde: ${sc.raw}`);
  ok(/^\d+ left in this chapter$/.test(sc.left), `chapter remainder wording: ${sc.left}`);

  await p.click('.read-foot button:text-is("Pages")');
  await p.waitForSelector('.book.turned.spread');
  await p.evaluate(() => document.fonts.ready);
  const pg = await p.evaluate(() => ({
    raw: document.querySelector('.read-n')?.textContent || '',
    fl: document.querySelector('.leaf-folio.left .folio-num')?.textContent || '',
    fr: document.querySelector('.leaf-folio.right .folio-num')?.textContent || '',
  }));
  equal(pg.raw, sc.raw, `Pages (${pg.raw}) and Scrolled (${sc.raw}) match exactly on Moby-Dick Ch 42 (thread ${sc.pct}%)`);
  const [cur, tot] = pg.raw.replace(/,/g, '').split(' of ').map(Number);
  const pagePct = Math.round((cur / tot) * 1000) / 10;
  ok(Math.abs(pagePct - sc.pct) < 5, `page share (${pagePct}% = ${pg.raw}) tracks book share (${sc.pct}%) closely`);
  console.log(`MOBY_CH42_EXACT scrolled="${sc.raw}" pages="${pg.raw}" folios="${pg.fl}/${pg.fr}" pagePct=${pagePct}% bookPct=${sc.pct}%`);
  // Restore scrolled default in server state so subsequent checks start in scrolled mode.
  await p.click('.read-foot button:text-is("Pages")');
  await p.waitForSelector('.book.scrolled');
  await waitInPage(p, async () => (await (await fetch('/api/state')).json()).state?.type?.turned === false, null, 'scrolled state restored');
  await p.close();
});

await check('Contents, Go to page (G), Search, Bookmarks, Marks, and Key list all use the same whole-book page numbers', async () => {
  const p = await t.page('#reader/t-eighty-10', { w: 1920, h: 1080, query: '?theme=mordant&light=day', init: keepsNothing, scroll: true });
  await p.waitForFunction(() => /^[\d,]+ of ~?[\d,]+$/.test(document.querySelector('.read-n')?.textContent || ''));

  // Key list includes G for Go to page.
  const hasG = await p.evaluate(async () => {
    const { PLACE_KEYS } = await import('/ui/js/everywhere.js');
    return PLACE_KEYS.reader.some(([k, label]) => k === 'G' && /page/i.test(label));
  });
  equal(hasG, true, 'key list includes G for Go to page');

  // Create a bookmark and a mark on chapter 10 so Bookmarks and Marks tabs have entries.
  await p.keyboard.press('b');
  await p.waitForSelector('.ribbon:not([hidden])');
  await p.evaluate(async () => {
    const { rangeOf } = await import('/ui/reader/offsets.js');
    const blk = document.querySelector('[data-block="t-eighty-10:1"]');
    const s = getSelection(); s.removeAllRanges(); s.addRange(rangeOf(blk, 0, 14));
  });
  await p.keyboard.press('m');
  await p.waitForSelector('[data-block="t-eighty-10:1"] mark.hl');
  const ch10Page = await p.evaluate(() => document.querySelector('.read-n').textContent.split(' of ')[0]);

  // Contents shows page number beside every chapter, matching foot for chapter 10, with clean left margin.
  await p.keyboard.press('c');
  await p.waitForSelector('.page-panel:not([hidden]) .pp-row.chapter .pp-p');
  const tocInfo = await p.evaluate(() => {
    const rows = [...document.querySelectorAll('.pp-row.chapter')];
    const pages = rows.map((r) => Number((r.querySelector('.pp-p')?.textContent || '').replace(/,/g, '')));
    const here = document.querySelector('.pp-row.chapter.here .pp-p')?.textContent;
    const hereName = document.querySelector('.pp-row.chapter.here')?.getAttribute('aria-label') || '';
    const selectable = rows.some(r => getComputedStyle(r.querySelector('.pp-p')).userSelect !== 'none');
    const nums = [...document.querySelectorAll('.pp-row.chapter .pp-n')].map((n) => Math.round(n.getBoundingClientRect().left));
    return { count: rows.length, allPositive: pages.every((n) => Number.isInteger(n) && n >= 1), monotonic: pages.every((n, i) => i === 0 || n > pages[i - 1]), here, hereName, selectable, minNumLeft: Math.min(...nums) };
  });
  equal(tocInfo.count, 80, 'all 80 chapters listed in Contents');
  ok(tocInfo.allPositive && tocInfo.monotonic, 'Contents page numbers are strictly increasing positive integers');
  ok(tocInfo.minNumLeft >= 12, `Contents chapter numbers keep clean left margin (min left ${tocInfo.minNumLeft}px)`);
  equal(tocInfo.here, ch10Page, 'Contents page for current chapter matches foot');
  ok(tocInfo.hereName.endsWith(', page ' + ch10Page), 'Contents names the page after the chapter');
  equal(tocInfo.selectable, false, 'Contents page numbers stay out of text selections');

  // Bookmarks and Marks tabs both show matching page number beside the text.
  await p.getByRole('tab', { name: 'Bookmarks', exact: true }).click();
  equal(await p.locator('.pp-row .pp-p').first().textContent(), ch10Page, 'Bookmark row shows matching whole-book page');
  await p.getByRole('tab', { name: 'Marks', exact: true }).click();
  equal(await p.locator('.pp-row .pp-p').first().textContent(), ch10Page, 'Mark row shows matching whole-book page');

  // Search hit shows page number beside match.
  await p.fill('.pp-find', 'Beacon50');
  await p.waitForSelector('.pp-row.words .pp-line');
  const hitPage = await p.locator('.pp-row.words .pp-p').first().textContent();
  ok(Number(hitPage.replace(/,/g, '')) > Number(ch10Page.replace(/,/g, '')), `Search hit in chapter 50 shows whole-book page (${hitPage})`);
  await p.keyboard.press('Escape');
  await p.waitForSelector('.page-panel', { state: 'hidden' });

  // Go to page (G): type hitPage, Enter -> jumps straight to that exact page even before idle finishes!
  await p.keyboard.press('g');
  await p.waitForSelector('.goto-line:not([hidden]) .goto-input');
  await p.fill('.goto-input', hitPage);
  await p.keyboard.press('Enter');
  await p.waitForFunction(() => document.querySelector('.goto-line')?.hidden && AX.state.page.id === 't-eighty-50');
  const landed = await p.evaluate(() => document.querySelector('.read-n').textContent.split(' of ')[0]);
  equal(landed, hitPage, `Go to page ${hitPage} landed on page ${landed}`);

  // Mid-chapter Go to page in Pages stays on the destination spread after focus settles (never snaps back to chapter opening).
  await p.evaluate(() => AX.state.page.flow.go('t-eighty-43'));
  await p.waitForFunction(() => AX.state.page.id === 't-eighty-43');
  await p.click('.read-foot button:text-is("Pages")');
  await p.waitForSelector('.book.turned.spread');
  const ch43Start = await p.evaluate(() => Number(document.querySelector('.read-n').textContent.replace(/[,~]/g, '').split(' of ')[0]));
  const midTarget = String(ch43Start + 4);
  await p.keyboard.press('g');
  await p.waitForSelector('.goto-line:not([hidden]) .goto-input');
  await p.fill('.goto-input', midTarget);
  await p.keyboard.press('Enter');
  await p.waitForFunction(() => document.querySelector('.goto-line')?.hidden);
  await p.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
  const midTurned = await p.evaluate(() => ({
    sheet: AX.state.page.flow.sheetIndex,
    page: Number(document.querySelector('.read-n').textContent.replace(/[,~]/g, '').split(' of ')[0]),
  }));
  equal(midTurned.sheet, 2, `mid-chapter Go to page ${midTarget} stays on sheet 2 after focus settles (${JSON.stringify(midTurned)})`);
  equal(midTurned.page, ch43Start + 4, `mid-chapter Go to page ${midTarget} stays on page ${ch43Start + 4}`);

  // Mid-chapter Go to page in Scrolled keeps the destination passage when switching immediately to Pages (P).
  await p.keyboard.press('p');
  await p.waitForSelector('.book.scrolled');
  await p.keyboard.press('Home');
  await p.keyboard.press('g');
  await p.waitForSelector('.goto-line:not([hidden]) .goto-input');
  await p.fill('.goto-input', midTarget);
  await p.keyboard.press('Enter');
  await p.waitForFunction(() => document.querySelector('.goto-line')?.hidden);
  await p.keyboard.press('p');
  await p.waitForSelector('.book.turned.spread');
  const switched = await p.evaluate(() => ({
    sheet: AX.state.page.flow.sheetIndex,
    page: Number(document.querySelector('.read-n').textContent.replace(/[,~]/g, '').split(' of ')[0]),
  }));
  ok(switched.sheet >= 1 && Math.abs(switched.page - (ch43Start + 4)) <= 2, `pressing P after scrolled mid-chapter Go to page keeps destination spread (${JSON.stringify(switched)} vs target ${ch43Start + 4})`);
});

await check('Long >420-block chapter keeps estimate uncertain in Scrolled, then matches exact count after Pages measures it', async () => {
  const p = await t.page('#reader/t-yes-1', { w: 1920, h: 1080, query: '?theme=proof&light=night', init: keepsNothing, scroll: true });
  await p.waitForSelector('.book.scrolled');
  await p.waitForFunction(() => /^[\d,]+ of ~?[\d,]+$/.test(document.querySelector('.read-n')?.textContent || ''));
  const scEst = await p.evaluate(() => ({
    raw: document.querySelector('.read-n').textContent,
    approx: document.querySelector('.read-n .read-approx') !== null,
    certain: AX.state.page.bookPages.certain,
    total: AX.state.page.bookPages.total,
  }));
  equal(scEst.certain, false, 'scrolled >420-block chapter does not pretend an estimate is exact');
  ok(scEst.approx && scEst.total >= 14, `421 short paragraphs produce realistic uncertain estimate (${JSON.stringify(scEst)})`);

  // Switch to Pages: count(P) measures exact pages -> certain becomes true and tilde drops.
  await p.click('.read-foot button:text-is("Pages")');
  await p.waitForSelector('.book.turned.spread');
  const pgExact = await p.evaluate(() => ({
    raw: document.querySelector('.read-n').textContent,
    approx: document.querySelector('.read-n .read-approx') !== null,
    certain: AX.state.page.bookPages.certain,
    total: AX.state.page.bookPages.total,
  }));
  equal(pgExact.certain, true, 'Pages mode measures >420-block chapter exactly');
  ok(!pgExact.approx && pgExact.total >= 14, `exact Pages total (${JSON.stringify(pgExact)})`);

  // Switch back to Scrolled: reuses exact measured count from Pages and stays certain.
  await p.keyboard.press('p');
  await p.waitForSelector('.book.scrolled');
  const scExact = await p.evaluate(() => ({
    raw: document.querySelector('.read-n').textContent,
    certain: AX.state.page.bookPages.certain,
    total: AX.state.page.bookPages.total,
  }));
  equal([scExact.certain, scExact.total], [true, pgExact.total], `Scrolled reuses exact measured count after Pages (${JSON.stringify(scExact)} vs ${JSON.stringify(pgExact)})`);
  await p.close();
});

await check('Printed page numbers are a choice in Type, off by default, and never mixed with whole-book digital pages', async () => {
  // Book WITHOUT print pages: Print pages toggle is absent from Type.
  const plain = await t.page('#reader/t-eighty-1', { w: 1280, h: 800, init: keepsNothing });
  await plain.keyboard.press('y');
  await plain.waitForSelector('.type-line:not([hidden])');
  equal(await plain.locator('.type-line [data-k="printPages"]').count(), 0, 'book without printed pages shows no Print pages choice');
  await plain.close();

  // Book WITH print pages (iii, iv, 1, 2, 3): starts OFF by default -> digital whole-book pages!
  const p = await t.page('#reader/t-printed-1', { w: 1920, h: 1080, init: keepsNothing });
  await p.waitForFunction(() => /^[\d,]+ of ~?[\d,]+$/.test(document.querySelector('.read-n')?.textContent || ''));
  ok(/^[\d,]+ of ~?[\d,]+$/.test(await p.textContent('.read-n')), 'starts in digital whole-book page mode by default (not mixed with roman iii)');

  // Open Type: Print pages toggle is present and OFF by default.
  await p.keyboard.press('y');
  await p.waitForSelector('.type-line [data-k="printPages"]');
  equal(await p.locator('.type-line [data-k="printPages"]').getAttribute('aria-pressed'), 'false', 'Print pages is off by default');

  // Enable Print pages -> foot switches to "p. iii", Contents shows printed labels (iii, 1), Go to page jumps by printed label ("2")!
  await p.click('.type-line [data-k="printPages"]');
  equal(await p.locator('.type-line [data-k="printPages"]').getAttribute('aria-pressed'), 'true', 'Print pages turned on');
  await p.keyboard.press('Escape');
  await p.waitForFunction(() => /^p\.\siii\b/.test(document.querySelector('.read-n')?.textContent || ''));
  await p.keyboard.press('c');
  await p.waitForSelector('.page-panel:not([hidden]) .pp-row.chapter .pp-p');
  const tocLabels = await p.locator('.pp-row.chapter .pp-p').evaluateAll((els) => els.map((e) => e.textContent));
  equal(tocLabels, ['iii', '1'], 'Contents shows printed page labels when Print pages is on (never mixed)');
  await p.keyboard.press('Escape');

  await p.keyboard.press('g');
  await p.waitForSelector('.goto-line:not([hidden]) .goto-input');
  await p.fill('.goto-input', '2');
  await p.keyboard.press('Enter');
  await p.waitForFunction(() => document.querySelector('.goto-line')?.hidden && AX.state.page.id === 't-printed-2');
  ok(/^p\.\s2\b/.test(await p.textContent('.read-n')), 'Go to page in Print pages mode jumps to printed page 2');
});

await check('the Library and Reader use the same settled count after a change of port', async () => {
  const before = t.base;
  const p = await t.page('#reader/t-eighty-1', { init: keepsNothing });
  await p.waitForFunction(() => AX.state.page.bookPages?.certain, null, { timeout: 30000 });
  const total = await p.evaluate(() => AX.state.page.bookPages.total);
  const file = path.join(t.dir, '.alexandria', 'book-pages.json');
  await p.waitForFunction(() => window.ALEXANDRIA_PAGE_COUNTS.some(r => r.id === 'w-eighty' && r.exact.every(Boolean)));
  const key = await p.evaluate(() => window.ALEXANDRIA_PAGE_COUNTS.find(r => r.id === 'w-eighty').key);
  await waitForCondition(() => fs.existsSync(file) && JSON.parse(fs.readFileSync(file, 'utf8')).some(r =>
    r.id === 'w-eighty' && r.key === key && r.exact.every(Boolean)), 'the archive kept the measured layout');
  await p.close();
  await t.restart({ newPort: true });
  ok(t.base !== before, 'different origin');
  const q = await t.page('#library/w-eighty/details', { ready: '.bs-facts' });
  const facts = await q.locator('.bs-facts').innerText();
  const loaded = await q.evaluate(async () => {
    const { countKey, createBookPageModel } = await import('/ui/js/places/book-pages-count.js');
    const w = window.ALEXANDRIA.get('w-eighty');
    return [countKey(w), createBookPageModel(w).total, window.ALEXANDRIA_PAGE_COUNTS.filter(r => r.id === w.id).map(r => [r.key, r.pages.length])];
  });
  equal(loaded.slice(0, 2), [key, total], JSON.stringify(loaded));
  ok(facts.includes(total.toLocaleString('en-US') + ' pages') && !facts.includes('~'), facts);
  await q.evaluate(() => { location.hash = '#reader/t-eighty-1'; });
  await q.waitForSelector('.book .blk');
  equal(await q.evaluate(() => [AX.state.page.bookPages.total, AX.state.page.bookPages.certain]), [total, true], 'exact before idle measurement');
  await q.close();
});

await check('doubled TOC entry opened in chapter 5 agrees across Reader foot, Contents, Library book page, and Your reading before and after a restart', async () => {
  const file = path.join(t.dir, '.alexandria', 'book-pages.json');
  const sessionsDir = path.join(t.dir, 'reading', 'sessions');
  fs.mkdirSync(sessionsDir, { recursive: true });
  const now = new Date();
  const stamp = now.toISOString();
  const endStamp = new Date(now.getTime() + 1200 * 1000).toISOString();
  const monthFile = path.join(sessionsDir, `${stamp.slice(0, 7)}.jsonl`);
  fs.writeFileSync(monthFile, JSON.stringify({
    id: 'r-moby-ch5', book: 'w-moby-dick', chapter: 't-moby-dick-5',
    start: stamp, end: endStamp, seconds: 1200, words: 450, paceWords: 450, paceSeconds: 1200,
    from: 0, to: 450, pages: 450 / 250, printed: false, kind: 'read',
  }) + '\n');

  // Clear any prior cached counts for w-moby-dick so this measures cold from chapter 5.
  if (fs.existsSync(file)) {
    const kept = JSON.parse(fs.readFileSync(file, 'utf8')).filter(r => r.id !== 'w-moby-dick');
    fs.writeFileSync(file, JSON.stringify(kept));
  }
  await t.restart();

  // Cold-open Moby-Dick (whose toc duplicates t-moby-dick-135: 139 unique vs 140 texts) in its 5th chapter.
  const p = await t.page('#reader/t-moby-dick-5', { w: 1920, h: 1080, query: '?theme=proof&light=night' });
  await p.waitForFunction(() => AX.state.page.bookPages?.complete, null, { timeout: 25000 });
  const expected = await p.evaluate(() => {
    const row = window.ALEXANDRIA_PAGE_COUNTS.find(r => r.id === 'w-moby-dick' && r.exact.every(Boolean));
    const w = window.ALEXANDRIA.get('w-moby-dick');
    const uniqueToc = new Set((w.toc || []).map(x => x.textId)).size;
    return {
      key: row?.key || '',
      chapters: row?.exact.length || 0,
      uniqueToc,
      pageChapters: w.pageChapters?.length || 0,
      total: row ? row.exact.reduce((a, b) => a + b, 0) : 0,
    };
  });
  ok(expected.uniqueToc < expected.chapters, `fixture has doubled TOC entry (${expected.uniqueToc} unique vs ${expected.chapters} chapters)`);
  equal(expected.pageChapters, expected.chapters, 'index attaches full pageChapters when TOC duplicates a textId');
  await waitForCondition(() => fs.existsSync(file) && JSON.parse(fs.readFileSync(file, 'utf8')).some(r =>
    r.id === 'w-moby-dick' && r.key === expected.key && r.exact.every(Boolean)), 'measured Moby-Dick counts persisted');

  const checkEverywhere = async (page, phase) => {
    const totalStr = expected.total.toLocaleString('en-US');

    // 1. Library book page (#library/w-moby-dick/details)
    await page.evaluate(() => { location.hash = '#library/w-moby-dick/details'; });
    await page.waitForSelector('.bs-facts');
    const lib = await page.evaluate(async () => {
      const { createBookPageModel } = await import('/ui/js/places/book-pages-count.js');
      const w = window.ALEXANDRIA.get('w-moby-dick');
      const pm = createBookPageModel(w);
      return {
        facts: document.querySelector('.bs-facts')?.innerText || '',
        total: pm.total,
        complete: pm.complete,
        chCount: pm.chapters.length,
        ch5Page: pm.chapterStart('t-moby-dick-5'),
      };
    });
    equal([lib.total, lib.complete, lib.chCount], [expected.total, true, expected.chapters], `${phase} Library model matches (${JSON.stringify(lib)})`);
    ok(lib.facts.includes(`${totalStr} pages`) && !lib.facts.includes('~'), `${phase} Library facts show exact total (${lib.facts})`);

    // 2. Your reading (#your-reading)
    await page.evaluate(() => { location.hash = '#your-reading'; });
    const wantPage = lib.ch5Page.toLocaleString('en-US');
    const wantLeft = String(expected.total - lib.ch5Page);
    await page.waitForFunction(({ wantPage, wantLeft }) => {
      const callouts = (document.querySelector('.cd-callouts')?.innerText || '').replace(/\u00a0/g, ' ');
      const left = document.querySelector('.cd-book-pages, .cd-book-info .cd-book-left')?.innerText || '';
      return callouts.includes(`p. ${wantPage}`) && left.includes(`${wantLeft} page`);
    }, { wantPage, wantLeft });
    const yr = await page.evaluate(() => ({
      callouts: (document.querySelector('.cd-callouts')?.innerText || '').replace(/\u00a0/g, ' '),
      left: document.querySelector('.cd-book-pages, .cd-book-info .cd-book-left')?.innerText || '',
    }));
    ok(yr.callouts.includes(`p. ${wantPage}`), `${phase} Your reading evening shows exact chapter-5 page (${yr.callouts})`);
    ok(yr.left.includes(`${wantLeft} page`), `${phase} Your reading remaining pages match exact total - page (${yr.left}, want ${wantLeft})`);

    // 3. Reader foot & 4. Contents (#reader/t-moby-dick-5)
    await page.evaluate(() => { location.hash = '#reader/t-moby-dick-5'; });
    await page.waitForFunction(() => AX.state.page?.id === 't-moby-dick-5' && AX.state.page.bookPages?.certain, null, { timeout: 10000 });
    const reader = await page.evaluate(() => ({
      foot: document.querySelector('.read-n')?.textContent || '',
      approx: document.querySelector('.read-n .read-approx') !== null,
      total: AX.state.page.bookPages.total,
      certain: AX.state.page.bookPages.certain,
    }));
    const wantFoot = `${lib.ch5Page.toLocaleString('en-US')} of ${totalStr}`;
    equal([reader.foot, reader.approx, reader.total, reader.certain], [wantFoot, false, expected.total, true],
      `${phase} Reader foot matches (${JSON.stringify(reader)} vs ${wantFoot})`);

    await page.keyboard.press('c');
    await page.waitForSelector('.page-panel:not([hidden]) .pp-row.chapter.here .pp-p');
    const tocPage = await page.locator('.page-panel .pp-row.chapter.here .pp-p').textContent();
    equal(tocPage, lib.ch5Page.toLocaleString('en-US'), `${phase} Contents chapter 5 page matches Reader foot & Library`);
    await page.keyboard.press('Escape');
    await page.waitForSelector('.page-panel', { state: 'hidden' });
  };

  // Before restart: all four places agree on exact page & total.
  await checkEverywhere(p, 'before restart');
  await p.close();

  // After restart on a new port: Library opened first, then Your reading, Reader foot, Contents — all agree!
  const prevOrigin = t.base;
  await t.restart({ newPort: true });
  ok(t.base !== prevOrigin, 'restarted on a new port');
  const q = await t.page('#library/w-moby-dick/details', { w: 1920, h: 1080, query: '?theme=proof&light=night', ready: '.bs-facts' });
  await checkEverywhere(q, 'after restart');

  // Leaving the Reader in Facing Pages for Library, the book's page, or Your reading must never overwrite cached counts
  // from a detached 0x0 scroller — neither in memory nor across a restart on a new port.
  await q.evaluate(() => { location.hash = '#reader/t-moby-dick-42'; });
  await q.waitForFunction(() => AX.state.page?.id === 't-moby-dick-42');
  await ensurePages(q, true, { spread: true });
  await q.waitForFunction(() => AX.state.page.bookPages?.complete && AX.state.page.bookPages?.certain, null, { timeout: 25000 });
  // Switching to Facing Pages in the middle of the book uses the shared counter for every chapter (including the opening
  // chapter), so the page number in the foot, the spread folios, and Contents all agree right away.
  const afterSwitch = await q.evaluate(() => {
    const bp = AX.state.page.bookPages, fl = AX.state.page.flow;
    const pos = bp.position(fl.active);
    const counted0 = bp.countedPages('t-moby-dick-pre-1');
    const foot = document.querySelector('.read-n')?.textContent?.trim() || '';
    const hasApprox = Boolean(document.querySelector('.read-n .read-approx'));
    const folios = [...document.querySelectorAll('.leaf-folio .folio-num')].map(e => e.textContent.trim()).filter(Boolean);
    const chLabel = bp.chapterLabel('t-moby-dick-42');
    return { page: pos.page, total: pos.total, counted0, foot, hasApprox, folios, chLabel };
  });
  ok(afterSwitch.counted0 >= 1, `opening chapter counted (${afterSwitch.counted0})`);
  equal(afterSwitch.hasApprox, false, `foot has no ~ after switching to Facing Pages (${afterSwitch.foot})`);
  equal(afterSwitch.foot, `${afterSwitch.page.toLocaleString('en-US')} of ${afterSwitch.total.toLocaleString('en-US')}`,
    `foot matches exact position right after switch (${JSON.stringify(afterSwitch)})`);
  ok(afterSwitch.folios.includes(afterSwitch.page.toLocaleString('en-US')),
    `spread folios show the same page number (${JSON.stringify(afterSwitch)})`);
  equal(afterSwitch.chLabel, afterSwitch.page.toLocaleString('en-US'),
    `Contents agrees with the foot right after switch (${JSON.stringify(afterSwitch)})`);
  const facingTotal = afterSwitch.total;
  const facingStr = facingTotal.toLocaleString('en-US');
  await waitForCondition(() => JSON.parse(fs.readFileSync(file, 'utf8')).some(r =>
    r.id === 'w-moby-dick' && r.exact.every(Boolean) && r.exact.reduce((a, b) => a + b, 0) === facingTotal), 'facing count persisted');

  for (const [label, dest, waitSel] of [
    ['Library shelf', '#library', '.page.library .shelf [role=option]'],
    ['book page', '#library/w-moby-dick/details', '.bs-facts'],
    ['Your reading', '#your-reading', '.cd-book-title'],
  ]) {
    await q.evaluate((h) => { location.hash = h; }, dest);
    await q.waitForSelector(waitSel);
    await q.waitForTimeout(150);
    const snap = await q.evaluate(async () => {
      const { createBookPageModel } = await import('/ui/js/places/book-pages-count.js');
      const pm = createBookPageModel(window.ALEXANDRIA.get('w-moby-dick'));
      const rows = window.ALEXANDRIA_PAGE_COUNTS.filter(r => r.id === 'w-moby-dick');
      return {
        total: pm.total,
        complete: pm.complete,
        anyTinyLayout: rows.some(r => /:120x/.test(r.layout)),
        facts: document.querySelector('.bs-facts')?.innerText || '',
      };
    });
    equal([snap.total, snap.complete, snap.anyTinyLayout], [facingTotal, true, false],
      `leaving Facing Pages to ${label} keeps exact count intact (${JSON.stringify(snap)})`);
    if (dest.endsWith('/details')) ok(snap.facts.includes(`${facingStr} pages`) && !snap.facts.includes('~'), `book page shows ${facingStr} pages (${snap.facts})`);
    // Return to Facing Pages before testing the next destination.
    await q.evaluate(() => { location.hash = '#reader/t-moby-dick-42'; });
    await q.waitForSelector('.book.turned.spread');
    await q.waitForFunction((want) => AX.state.page?.id === 't-moby-dick-42' && AX.state.page.bookPages?.total === want && AX.state.page.bookPages?.certain, facingTotal);
  }

  // Going from a chapter in Facing Pages to Notes and pressing Back must keep the exact same spread numbers.
  await q.keyboard.press('ArrowRight');
  await q.waitForFunction(() => AX.state.page.flow.sheetIndex === 1 && !AX.state.page.flow.leafBusy);
  const spreadBefore = await q.evaluate(() => ({
    sheet: AX.state.page.flow.sheetIndex,
    fl: document.querySelector('.leaf-folio.left .folio-num')?.textContent || '',
    fr: document.querySelector('.leaf-folio.right .folio-num')?.textContent || '',
    foot: document.querySelector('.read-n')?.textContent || '',
  }));
  ok(spreadBefore.fl && spreadBefore.foot.startsWith(spreadBefore.fl + ' of '),
    `folio and foot agree in the same frame right after turning (${JSON.stringify(spreadBefore)})`);
  await q.evaluate(() => { location.hash = '#human-memory'; });
  await q.waitForSelector('.page.mind.nts');
  await q.waitForTimeout(150);
  await q.goBack();
  await q.waitForSelector('.book.turned.spread');
  await q.waitForFunction(() => AX.state.page?.id === 't-moby-dick-42' && AX.state.page.bookPages?.certain);
  const spreadAfter = await q.evaluate(() => ({
    sheet: AX.state.page.flow.sheetIndex,
    fl: document.querySelector('.leaf-folio.left .folio-num')?.textContent || '',
    fr: document.querySelector('.leaf-folio.right .folio-num')?.textContent || '',
    foot: document.querySelector('.read-n')?.textContent || '',
  }));
  equal(spreadAfter, spreadBefore, `Notes -> Back keeps the exact same spread and page numbers (${JSON.stringify(spreadBefore)} vs ${JSON.stringify(spreadAfter)})`);
  await q.close();

  // Disk cache must still hold the exact facing layout after leaving, and agree after a new-port restart.
  const savedAfterLeave = JSON.parse(fs.readFileSync(file, 'utf8')).filter(r => r.id === 'w-moby-dick');
  ok(savedAfterLeave.length > 0 && savedAfterLeave.every(r => !/:120x/.test(r.layout)),
    `no detached 0x0 layout saved on disk (${JSON.stringify(savedAfterLeave.map(r => r.layout))})`);
  const originBefore2 = t.base;
  await t.restart({ newPort: true });
  ok(t.base !== originBefore2, 'restarted on another new port');
  const q2 = await t.page('#library/w-moby-dick/details', { w: 1920, h: 1080, query: '?theme=proof&light=night', ready: '.bs-facts' });
  const afterFacts = await q2.locator('.bs-facts').innerText();
  ok(afterFacts.includes(`${facingStr} pages`) && !afterFacts.includes('~'), `after restart, book page still shows exact ${facingStr} pages (${afterFacts})`);
  await q2.evaluate(() => { location.hash = '#reader/t-moby-dick-42'; });
  await q2.waitForSelector('.book.turned.spread');
  equal(await q2.evaluate(() => [AX.state.page.bookPages.total, AX.state.page.bookPages.certain]), [facingTotal, true],
    'after restart, Facing Pages hits exact cache immediately');

  // Opening the same book in 5 other themes/sizes with partial counts must never evict a settled complete layout.
  const settledRow = JSON.parse(fs.readFileSync(file, 'utf8')).find(r => r.id === 'w-moby-dick' && r.exact.every(n => n != null));
  ok(settledRow, 'settled complete row exists on disk');
  for (let i = 0; i < 5; i++) {
    const partialExact = settledRow.exact.map((n, idx) => (idx === 0 ? n : null));
    const status = await q2.evaluate(async (payload) =>
      (await fetch('/api/book-pages', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      })).status,
    {
      id: settledRow.id,
      key: `[999,"other-fp",${1200 + i * 20},800,1,20,1.56,66]`,
      layout: `sp:${500 + i * 10}x640:200:310:justified:other${i}:139:1000`,
      pages: settledRow.pages,
      exact: partialExact,
    });
    equal(status, 200, `partial layout ${i} saved`);
  }
  const afterPartials = JSON.parse(fs.readFileSync(file, 'utf8')).filter(r => r.id === 'w-moby-dick');
  ok(afterPartials.some(r => r.key === settledRow.key && r.exact.every(n => n != null)),
    `settled complete layout survived 5 partial visits (${afterPartials.map(r => r.exact.filter(n => n == null).length)})`);

  // If a cached offscreen count differs from live Facing Pages P.wordPages, opening the chapter reconciles it everywhere at once.
  const ch42Idx = await q2.evaluate(() => AX.state.page.bookPages.locatePage(AX.state.page.bookPages.position().first).index);
  const realCh42 = settledRow.exact[ch42Idx];
  const skewedExact = settledRow.exact.slice();
  skewedExact[ch42Idx] = realCh42 + 1;
  const skewedPages = settledRow.pages.slice();
  skewedPages[ch42Idx] = realCh42 + 1;
  const skewStatus = await q2.evaluate(async (payload) =>
    (await fetch('/api/book-pages', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    })).status,
  { ...settledRow, pages: skewedPages, exact: skewedExact });
  equal(skewStatus, 200, 'skewed layout saved');
  await q2.close();
  const q3 = await t.page('#reader/t-moby-dick-42', { w: 1920, h: 1080, query: '?theme=proof&light=night', ready: '.book.turned.spread' });
  await q3.waitForFunction((want) => AX.state.page?.id === 't-moby-dick-42' && AX.state.page.bookPages?.total === want, facingTotal, { timeout: 10000 });
  const diskReconciled = JSON.parse(fs.readFileSync(file, 'utf8')).find(r => r.id === 'w-moby-dick' && r.key === settledRow.key);
  equal(diskReconciled?.exact?.[ch42Idx], realCh42, `live Facing Pages reconciled cached count (${diskReconciled?.exact?.[ch42Idx]} vs ${realCh42})`);
  await q3.close();
});

await check('opening chapter count matches live pages across themes in single-page and facing layouts', async () => {
  const cases = [
    ['mordant', 'day', 1920, 1080, true],
    ['mordant', 'day', 960, 800, false],
    ['proof', 'night', 1920, 1080, true],
    ['proof', 'night', 960, 800, false],
    ['legenda', 'day', 1920, 1080, true],
    ['legenda', 'day', 960, 800, false],
    ['habitus', 'day', 1920, 1080, true],
    ['habitus', 'day', 960, 800, false],
  ];
  for (const [theme, light, w, h, wantSpread] of cases) {
    const label = `${theme}/${light} ${w}x${h} (${wantSpread ? 'facing' : 'single'})`;
    const p = await t.page('#reader/t-moby-dick-5', { w, h, query: `?theme=${theme}&light=${light}&fresh=1` });
    await ensurePages(p, true, { spread: wantSpread });
    await p.waitForFunction(() => {
      const fl = AX.state.page?.flow, bp = AX.state.page?.bookPages;
      return Boolean(fl?.order?.length >= 3 && bp?.countedPages?.(fl.order[0]) != null && bp?.countedPages?.(fl.order[1]) != null);
    }, null, { timeout: 25000 });
    const before = await p.evaluate(() => {
      const fl = AX.state.page.flow, bp = AX.state.page.bookPages;
      const [id0, id1, id2] = fl.order;
      return {
        spread: Boolean(fl.geo?.spread),
        id0, id1, id2,
        counted0: bp.countedPages(id0),
        counted1: bp.countedPages(id1),
      };
    });
    equal(before.spread, wantSpread, `${label}: layout spread mode`);
    ok(before.counted0 >= 1, `${label}: opening chapter counted (${before.counted0})`);

    // In facing pages, jumping from mid-book to order[2] must already know its side from the counted chapters before it.
    if (wantSpread) {
      await p.evaluate((id) => { location.hash = `#reader/${id}`; }, before.id2);
      await p.waitForFunction((id) => AX.state.page?.id === id && !AX.state.page.flow.leafBusy, before.id2, { timeout: 15000 });
      const lead = await p.evaluate(() => AX.state.page.flow.leadOf(AX.state.page.flow.active));
      equal(lead, (before.counted0 + before.counted1) & 1,
        `${label}: ${before.id2} side matches counted chapters before it (${JSON.stringify({ ...before, lead })})`);
    }

    // Open the opening chapter itself and verify the live wordPages equals the background counter's exact count.
    await p.evaluate((id) => { location.hash = `#reader/${id}`; }, before.id0);
    await p.waitForFunction((id) => AX.state.page?.id === id && AX.state.page.flow.active?.wordPages >= 1 && !AX.state.page.flow.leafBusy, before.id0, { timeout: 15000 });
    const live0 = await p.evaluate(() => AX.state.page.flow.active.wordPages);
    equal(live0, before.counted0, `${label}: opening chapter live pages (${live0}) must equal counted pages (${before.counted0})`);
    await p.close();
  }
});

await check('turning forward over two chapter ends, back over one, and switching Pages -> Scroll -> Pages keeps book order and reading place', async () => {
  const layouts = [
    ['facing pages (1440x900)', 1440, 900, true],
    ['single page (960x800)', 960, 800, false],
  ];
  for (const [label, w, h, wantSpread] of layouts) {
    const p = await t.page('#reader/t-eighty-5', { w, h, query: '?theme=proof&light=night&fresh=1' });
    await ensurePages(p, true, { spread: wantSpread });
    equal(await p.evaluate(() => Boolean(AX.state.page.flow.geo?.spread)), wantSpread, `${label}: spread mode`);

    const stepTurn = async (key) => {
      await p.keyboard.press(key);
      await p.waitForFunction(() => !AX.state.page?.flow?.leafBusy, null, { timeout: 5000 });
      await p.waitForTimeout(40);
      return p.evaluate(() => ({ id: AX.state.page?.id || '', sheet: AX.state.page?.flow?.sheetIndex ?? 0 }));
    };

    // Turn forward across two chapter boundaries: ch 5 -> ch 6 -> ch 7.
    let sawSix = false, cur = { id: 't-eighty-5', sheet: 0 };
    for (let i = 0; i < 30 && cur.id !== 't-eighty-7'; i++) {
      cur = await stepTurn('ArrowRight');
      if (cur.id === 't-eighty-6') sawSix = true;
    }
    ok(sawSix && cur.id === 't-eighty-7', `${label}: turned forward over two chapter ends (sawSix=${sawSix}, cur=${JSON.stringify(cur)})`);

    // Turn back across one chapter boundary: ch 7 -> ch 6.
    for (let i = 0; i < 20 && cur.id !== 't-eighty-6'; i++) {
      cur = await stepTurn('ArrowLeft');
    }
    equal(cur.id, 't-eighty-6', `${label}: turned back into ch 6 (${JSON.stringify(cur)})`);
    // Wait briefly so facing.js near() can mount both ch 5 and ch 7 partners in facing mode before switching to Scroll.
    await p.waitForTimeout(550);

    const beforeScroll = await p.evaluate(() => {
      const pl = AX.state.page.flow.place();
      return { id: AX.state.page.id, block: pl?.block || null, at: pl?.at || 0 };
    });
    equal(beforeScroll.id, 't-eighty-6', `${label}: captured reading place before Scroll (${JSON.stringify(beforeScroll)})`);

    // Press P to switch to Scroll and wait for neighbours to mount in book order.
    await p.keyboard.press('p');
    await p.waitForSelector('.book.scrolled .blk');
    await p.waitForFunction(() => {
      const ids = [...document.querySelectorAll('.page-run > .book[data-text]')].map((el) => el.dataset.text);
      return ids.includes('t-eighty-5') && ids.includes('t-eighty-6') && ids.includes('t-eighty-7');
    }, null, { timeout: 10000 });
    await p.waitForTimeout(150);

    const inScroll = await p.evaluate((wantBlock) => {
      const order = AX.state.page.flow.order;
      const books = [...document.querySelectorAll('.page-run > .book[data-text]')];
      const ids = books.map((el) => el.dataset.text);
      const indices = ids.map((id) => order.indexOf(id));
      const tops = books.map((el) => Math.round(el.getBoundingClientRect().top));
      const pl = AX.state.page.flow.place();
      const sc = document.querySelector('.page-run').getBoundingClientRect();
      const targetEl = wantBlock
        ? document.querySelector(`.book[data-text="t-eighty-6"] [data-block="${wantBlock}"]`)
        : document.querySelector('.book[data-text="t-eighty-6"] .text-title, .book[data-text="t-eighty-6"] .blk');
      const tr = targetEl ? targetEl.getBoundingClientRect() : null;
      const targetVisible = Boolean(tr && tr.bottom > sc.top - 4 && tr.top < sc.bottom + 4);
      return { ids, indices, tops, activeId: AX.state.page.id, block: pl?.block || null, targetVisible };
    }, beforeScroll.block);

    ok(inScroll.indices.every((idx, i) => i === 0 || idx > inScroll.indices[i - 1]),
      `${label}: Scroll chapters must stand in strict book order (${JSON.stringify(inScroll)})`);
    ok(inScroll.tops.every((top, i) => i === 0 || top > inScroll.tops[i - 1]),
      `${label}: Scroll chapter vertical positions must increase in book order (${JSON.stringify(inScroll)})`);
    const slice = inScroll.ids.filter((id) => ['t-eighty-5', 't-eighty-6', 't-eighty-7'].includes(id));
    equal(slice, ['t-eighty-5', 't-eighty-6', 't-eighty-7'],
      `${label}: chapters 5, 6, 7 must stand in order 5, 6, 7 in Scroll (${JSON.stringify(inScroll.ids)})`);
    equal(inScroll.activeId, 't-eighty-6', `${label}: active chapter stays ch 6 in Scroll`);
    ok(inScroll.targetVisible && (beforeScroll.block == null ? inScroll.block === null : true),
      `${label}: reading place stays visible in Scroll (${JSON.stringify({ beforeScroll, inScroll })})`);

    // Press P to switch back to Pages and verify active chapter and place stay intact.
    await p.keyboard.press('p');
    await p.waitForSelector('.book.turned .blk');
    await p.waitForFunction(() => !AX.state.page?.flow?.leafBusy, null, { timeout: 5000 });
    const backInPages = await p.evaluate((wantBlock) => {
      const pl = AX.state.page.flow.place();
      const P = AX.state.page.flow.active;
      const el = wantBlock ? P?.blocks?.get(wantBlock)?.el : P?.col?.querySelector('.text-title, .blk');
      const col = P?.col?.getBoundingClientRect();
      const rects = el ? [...el.getClientRects()] : [];
      const inView = Boolean(col && rects.some((r) => r.right > col.left + 1 && r.left < col.right - 1));
      return { id: AX.state.page.id, block: pl?.block || null, inView };
    }, beforeScroll.block);
    equal(backInPages.id, 't-eighty-6', `${label}: switching back to Pages stays on ch 6`);
    ok(backInPages.inView && backInPages.block === beforeScroll.block,
      `${label}: switching back to Pages keeps the same reading place (${JSON.stringify({ beforeScroll, backInPages })})`);

    await p.close();
  }
});

await t.finish();
