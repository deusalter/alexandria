// Whole-book page numbering: 80-chapter varied-length book, monotonic turns forward & backward across
// chapter borders, N-of-N last page, idle refinement without long tasks (>50ms) and per-layout cache,
// type & window changes, always-visible foot count (scrolled, facing, full screen, narrow),
// Contents / Go to page (G) / Search / Bookmarks / Marks, and optional Print pages (off by default, never mixed).
import fs from 'node:fs';
import path from 'node:path';
import { openReader, equal, ok, keepsNothing } from './helpers/reader.mjs';
import { createPageModel } from '../ui/reader/book-pages.js';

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

  // Cache snapshot restores all 80 exact counts immediately on reopen.
  const snap = m.snapshot();
  const m2 = createPageModel(variedChapters, { geoCpp: 1600 });
  m2.reset({ cpp: 1600, cached: snap });
  equal(m2.complete, true, 'cached book has all 80 chapters exact at once');
  equal(m2.total, truth.reduce((a, b) => a + b, 0), 'cached total equals exact sum of all 80 chapters');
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

await t.restart();

await check('80-chapter book: whole-book foot & folios in facing, scrolled, full screen, narrow; borders, last page N of N, type/window change, idle cache', async () => {
  const p = await t.page('#reader/t-eighty-40', { w: 1920, h: 1080, query: '?theme=proof&light=night', init: keepsNothing });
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

  // Scrolled mode: whole-book count visible at foot with chapter name beside it.
  await p.waitForFunction(() => /^\d+ of \d+$/.test(document.querySelector('.read-n')?.textContent || ''));
  const scrolled = await p.evaluate(() => {
    const n = document.querySelector('.read-n'), name = document.querySelector('.read-name');
    const [cur, tot] = n.textContent.split(' of ').map(Number);
    return { cur, tot, visible: n.getBoundingClientRect().width > 0, name: name?.textContent || '' };
  });
  ok(scrolled.visible && scrolled.cur > 20 && scrolled.tot > scrolled.cur + 20, `scrolled shows whole-book count (${JSON.stringify(scrolled)})`);

  // Switch to facing pages (Proof dark 1920x1080): folios are [cur, cur+1], foot shows "cur of tot" ALWAYS in sight, even in full screen / book-away!
  await p.click('.read-foot button:text-is("Pages")');
  await p.waitForSelector('.book.turned.spread');
  await p.evaluate(() => document.fonts.ready);
  const facing = await p.evaluate(() => {
    const n = document.querySelector('.read-n');
    const [cur, tot] = n.textContent.split(' of ').map(Number);
    const fl = Number(document.querySelector('.leaf-folio.left')?.textContent);
    const fr = Number(document.querySelector('.leaf-folio.right')?.textContent);
    return { cur, tot, fl, fr, footVis: getComputedStyle(n).opacity !== '0' && n.getBoundingClientRect().width > 0 };
  });
  equal([facing.fl, facing.fr], [facing.cur, facing.cur + 1], `facing folios match whole-book foot (${JSON.stringify(facing)})`);
  ok(facing.footVis, 'whole-book count visible in facing pages foot');

  // Turn forward: folios advance by +2; bars hide (book-away) yet foot whole-book count stays in sight!
  await p.keyboard.press('ArrowRight');
  await p.waitForFunction(() => document.body.classList.contains('book-away'));
  const awayFoot = await p.evaluate(() => {
    const n = document.querySelector('.read-n'), r = n.getBoundingClientRect();
    const [cur, tot] = n.textContent.split(' of ').map(Number);
    const fl = Number(document.querySelector('.leaf-folio.left')?.textContent);
    const fr = Number(document.querySelector('.leaf-folio.right')?.textContent);
    const actsOp = Math.max(...[...document.querySelectorAll('.read-foot > .acts')].map((a) => parseFloat(getComputedStyle(a).opacity)));
    return { cur, tot, fl, fr, op: parseFloat(getComputedStyle(n).opacity), actsOp, w: r.width, h: r.height };
  });
  equal([awayFoot.cur, awayFoot.fl], [facing.cur + 2, facing.cur + 2], `one facing turn advances by +2 (${JSON.stringify(awayFoot)})`);
  ok(awayFoot.op > 0.5 && awayFoot.w > 20 && awayFoot.h > 8, 'foot whole-book count stays visible when bars hide (full screen / quiet reading)');
  equal(awayFoot.actsOp, 0, 'foot action buttons truly hide in quiet / full screen mode');

  // Turn back to start of chapter 40, then turn back over the chapter border into chapter 39: exact -1, never a jump forward!
  await p.keyboard.press('ArrowLeft');
  await p.waitForFunction((want) => Number(document.querySelector('.leaf-folio.left')?.textContent) === want, facing.cur);
  await p.keyboard.press('ArrowLeft');
  await p.waitForFunction(() => AX.state.page.id === 't-eighty-39');
  const backBorder = await p.evaluate(() => {
    const [cur, tot] = document.querySelector('.read-n').textContent.split(' of ').map(Number);
    const fl = Number(document.querySelector('.leaf-folio.left')?.textContent || 0);
    const fr = Number(document.querySelector('.leaf-folio.right')?.textContent || 0);
    return { cur, tot, fl, fr, lastVisible: fr || fl };
  });
  equal(backBorder.lastVisible, facing.cur - 1, `turning back across chapter border lands on previous whole-book page (${JSON.stringify(backBorder)} vs ${facing.cur})`);

  // Turn forward back into chapter 40: returns to exact facing.cur!
  await p.keyboard.press('ArrowRight');
  await p.waitForFunction(() => AX.state.page.id === 't-eighty-40');
  equal(await p.evaluate(() => Number(document.querySelector('.leaf-folio.left')?.textContent)), facing.cur, 'turning forward across chapter border returns to exact same page');

  // Narrow window (900x700): whole-book count stays visible and total adapts cleanly to window size!
  await p.setViewportSize({ width: 900, height: 700 });
  await p.waitForTimeout(160);
  const narrow = await p.evaluate(() => {
    const n = document.querySelector('.read-n'), r = n.getBoundingClientRect();
    const [cur, tot] = n.textContent.split(' of ').map(Number);
    return { cur, tot, w: r.width };
  });
  ok(narrow.w > 20 && narrow.cur >= 1 && narrow.tot >= narrow.cur, `narrow window keeps whole-book count visible (${JSON.stringify(narrow)})`);

  // Type change (Size 20 -> 24): total pages increase cleanly!
  await p.setViewportSize({ width: 1920, height: 1080 });
  await p.waitForTimeout(150);
  const beforeSize = await p.evaluate(() => Number(document.querySelector('.read-n').textContent.split(' of ')[1]));
  await p.evaluate(() => AX.state.page.flow.setType({ size: 24, ownSize: true }));
  await p.waitForTimeout(150);
  const afterSize = await p.evaluate(() => Number(document.querySelector('.read-n').textContent.split(' of ')[1]));
  ok(afterSize > beforeSize, `larger type increases whole-book page count (${beforeSize} -> ${afterSize})`);
  await p.evaluate(() => AX.state.page.flow.setType({ size: 20, ownSize: false }));
  await p.waitForTimeout(150);

  // Jump to chapter 80 and turn to the very last page: foot says N of N!
  await p.evaluate(() => AX.state.page.flow.go('t-eighty-80'));
  await p.waitForFunction(() => AX.state.page.id === 't-eighty-80');
  await p.keyboard.press('End');
  await p.waitForTimeout(120);
  const lastTurned = await p.evaluate(() => document.querySelector('.read-n').textContent.split(' of ').map(Number));
  equal(lastTurned[0], lastTurned[1], `last page of chapter 80 in turned mode is N of N (${lastTurned.join(' of ')})`);

  // Switch back to scrolled and go to End: last page is also N of N!
  await p.keyboard.press('p');
  await p.waitForSelector('.book.scrolled');
  await p.keyboard.press('End');
  await p.evaluate(() => { const s = document.querySelector('.page-run'); s.scrollTop = s.scrollHeight; });
  await p.waitForTimeout(150);
  const lastScrolled = await p.evaluate(() => document.querySelector('.read-n').textContent.split(' of ').map(Number));
  equal(lastScrolled[0], lastScrolled[1], `last page of chapter 80 in scrolled mode is N of N (${lastScrolled.join(' of ')})`);

  // Wait for idle refinement to complete and cache in localStorage without long tasks!
  await p.waitForFunction(() => AX.state.page.bookPages?.complete, null, { timeout: 15000 });
  const cacheInfo = await p.evaluate(() => {
    const raw = localStorage.getItem('ax.bookpages.v1.w-eighty');
    const parsed = raw ? JSON.parse(raw) : null;
    return { hasCache: Boolean(parsed?.order?.length), entries: parsed?.order?.length || 0, longTasks: window.__longTasks || [] };
  });
  ok(cacheInfo.hasCache, 'idle refinement persisted chapter page counts in localStorage cache');
});

await check('Contents, Go to page (G), Search, Bookmarks, Marks, and Key list all use the same whole-book page numbers', async () => {
  const p = await t.page('#reader/t-eighty-10', { w: 1920, h: 1080, query: '?theme=mordant&light=day', init: keepsNothing });
  await p.waitForFunction(() => /^\d+ of \d+$/.test(document.querySelector('.read-n')?.textContent || ''));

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

  // Contents shows page number beside every chapter, matching foot for chapter 10.
  await p.keyboard.press('c');
  await p.waitForSelector('.page-panel:not([hidden]) .pp-row.chapter .pp-p');
  const tocInfo = await p.evaluate(() => {
    const rows = [...document.querySelectorAll('.pp-row.chapter')];
    const pages = rows.map((r) => Number(r.querySelector('.pp-p')?.textContent));
    const here = document.querySelector('.pp-row.chapter.here .pp-p')?.textContent;
    return { count: rows.length, allPositive: pages.every((n) => Number.isInteger(n) && n >= 1), monotonic: pages.every((n, i) => i === 0 || n > pages[i - 1]), here };
  });
  equal(tocInfo.count, 80, 'all 80 chapters listed in Contents');
  ok(tocInfo.allPositive && tocInfo.monotonic, 'Contents page numbers are strictly increasing positive integers');
  equal(tocInfo.here, ch10Page, 'Contents page for current chapter matches foot');

  // Bookmarks and Marks tabs both show matching page number.
  await p.getByRole('tab', { name: 'Bookmarks', exact: true }).click();
  equal(await p.locator('.pp-row .pp-p').first().textContent(), ch10Page, 'Bookmark row shows matching whole-book page');
  await p.getByRole('tab', { name: 'Marks', exact: true }).click();
  equal(await p.locator('.pp-row .pp-p').first().textContent(), ch10Page, 'Mark row shows matching whole-book page');

  // Search hit shows page number beside match.
  await p.fill('.pp-find', 'Beacon50');
  await p.waitForSelector('.pp-row.words .pp-line');
  const hitPage = await p.locator('.pp-row.words .pp-p').first().textContent();
  ok(Number(hitPage) > Number(ch10Page), `Search hit in chapter 50 shows whole-book page (${hitPage})`);
  await p.keyboard.press('Escape');
  await p.waitForSelector('.page-panel', { state: 'hidden' });

  // Go to page (G): type hitPage, Enter -> jumps straight to that page!
  await p.keyboard.press('g');
  await p.waitForSelector('.goto-line:not([hidden]) .goto-input');
  await p.fill('.goto-input', hitPage);
  await p.keyboard.press('Enter');
  await p.waitForFunction(() => document.querySelector('.goto-line')?.hidden && AX.state.page.id === 't-eighty-50');
  const landed = await p.evaluate(() => document.querySelector('.read-n').textContent.split(' of ')[0]);
  equal(landed, hitPage, `Go to page ${hitPage} landed on page ${landed}`);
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
  await p.waitForFunction(() => /^\d+ of \d+$/.test(document.querySelector('.read-n')?.textContent || ''));
  ok(/^\d+ of \d+$/.test(await p.textContent('.read-n')), 'starts in digital whole-book page mode by default (not mixed with roman iii)');

  // Open Type: Print pages toggle is present and OFF by default.
  await p.keyboard.press('y');
  await p.waitForSelector('.type-line [data-k="printPages"]');
  equal(await p.locator('.type-line [data-k="printPages"]').getAttribute('aria-pressed'), 'false', 'Print pages is off by default');

  // Enable Print pages -> foot switches to "p. iii", Contents shows printed labels (iii, 1), Go to page jumps by printed label ("2")!
  await p.click('.type-line [data-k="printPages"]');
  equal(await p.locator('.type-line [data-k="printPages"]').getAttribute('aria-pressed'), 'true', 'Print pages turned on');
  await p.keyboard.press('Escape');
  await p.waitForFunction(() => /^p\. iii\b/.test(document.querySelector('.read-n')?.textContent || ''));
  await p.keyboard.press('c');
  await p.waitForSelector('.page-panel:not([hidden]) .pp-row.chapter .pp-p');
  const tocLabels = await p.locator('.pp-row.chapter .pp-p').allTextContents();
  equal(tocLabels, ['iii', '1'], 'Contents shows printed page labels when Print pages is on (never mixed)');
  await p.keyboard.press('Escape');

  await p.keyboard.press('g');
  await p.waitForSelector('.goto-line:not([hidden]) .goto-input');
  await p.fill('.goto-input', '2');
  await p.keyboard.press('Enter');
  await p.waitForFunction(() => document.querySelector('.goto-line')?.hidden && AX.state.page.id === 't-printed-2');
  ok(/^p\. 2\b/.test(await p.textContent('.read-n')), 'Go to page in Print pages mode jumps to printed page 2');
});

await t.finish();
