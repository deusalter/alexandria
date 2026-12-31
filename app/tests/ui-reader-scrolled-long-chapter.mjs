// Single-chapter 2,000-paragraph (~420-page) book in Scrolled mode (Proof night, 1920x1080):
// banded content-visibility:auto + viewport-lazy Knuth-Plass composition keeps first words fast,
// Page Down and resize free of >100 ms long tasks, and preserves every scrolled reader invariant:
// selection across band seams, Shift+End / Ctrl+A, copy, Search, marks & margin notes, footnotes,
// no text jump scrolling up from a late paragraph, jump & way-back, thread progress, #1914 page
// counts, #2060 found chapters, accessibility past the edge, paragraph numbers, and reduced motion.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { startRealServer, launchBrowser, authenticateContext, createRunner } from './ui-harness.mjs';

const runner = createRunner();
const must = (ok, msg) => { if (!ok) throw new Error(msg); };

const SENTENCES = [
  'Along the northern coast the harbour lanterns cast steady arcs across the wet cobbles while the clerks tallied crates of cedar, salt, brass instruments, and bound ledgers carried ashore before the winter tide turned.',
  'In the lower room of the observatory the pendulums ticked against the stone pier, keeping an even measure through fog, gale, and long December afternoons when the estuary lay quiet under low cloud.',
  'The keeper opened the third ledger to the margins where earlier hands had pencilled dates, wind bearings, and corrections to the tables of refraction published forty years before in Edinburgh.',
  'Every vessel returning from the outer islands brought loose packets of letters, pressed leaves wrapped in oilskin, and rough sketches of headlands drawn while the anchor cable strained.',
  'Between the wharf and the limekiln the lane climbed steeply past slate roofs, rainwater cisterns, and a narrow garden where rosemary grew beside the sheltered south wall.',
  'At the foot of the stairs the watchman paused to weigh whether the earlier entry had been copied from memory or set down on the evening the barometer fell below twenty-nine inches.',
];

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'alex-scrolled-long-'));
const bookId = 'w-scrolled-long', textId = 't-scrolled-long-1';
const bookDir = path.join(tmp, 'books', bookId), textDir = path.join(bookDir, 'text');
fs.mkdirSync(textDir, { recursive: true });

const blocks = [];
for (let i = 1; i <= 2000; i++) {
  if (i === 1) {
    blocks.push({ id: `${textId}:b1`, n: 1, kind: 'h', level: 1, text: 'A Winter Chronicle of the Northern Soundings' });
  } else if (i === 2) {
    blocks.push({ id: `${textId}:b2`, n: 2, kind: 'h', level: 2, text: 'Chapter 1: The Harbour Lanterns' });
  } else if (i % 100 === 0) {
    const chNo = i / 100 + 1;
    blocks.push({ id: `${textId}:b${i}`, n: i, kind: 'h', level: 2, text: `Chapter ${chNo}: The Reach Beyond Point ${chNo}` });
  } else if (i === 1750) {
    blocks.push({ id: `${textId}:b1750`, n: 1750, kind: 'p', text: 'By the solstice the astrolabe of Skelligmore stood dry in its cedar chest while the barometer held steady at thirty inches.' });
  } else {
    const s1 = SENTENCES[(i * 3) % SENTENCES.length];
    const s2 = SENTENCES[(i * 5 + 1) % SENTENCES.length];
    const text = i % 2 === 0 ? `${s1} ${s2.split(', ')[0]}.` : s1;
    const refs = (i === 6 || i === 1505) ? [{ at: 40, id: `${textId}:fn${i}`, mark: String(i === 6 ? 1 : 2) }] : undefined;
    blocks.push({ id: `${textId}:b${i}`, n: i, kind: 'p', text, ...(refs ? { refs } : {}) });
  }
}

const footnotes = [
  { id: `${textId}:fn6`, mark: '1', block: `${textId}:b6`, paragraphs: ['Recorded in the harbour master log for November 1893.'] },
  { id: `${textId}:fn1505`, mark: '2', block: `${textId}:b1505`, paragraphs: ['Compared against the Edinburgh refraction table of 1854.'] },
];

fs.writeFileSync(path.join(bookDir, 'meta.json'), JSON.stringify({
  id: bookId,
  title: 'A Winter Chronicle of the Northern Soundings',
  short: 'Winter Chronicle',
  author: 'Arthur Venn',
  authorSort: 'Venn, Arthur',
  year: 1894,
  kind: 'natural history',
  pages: 420,
  status: 'reading',
  progress: 0.01,
  acquired: '2026-01-10',
  spineColor: '#2B3BD9',
  chapters: [{ id: textId, file: '01-chapter.json', title: 'Section 1', seq: 1 }],
}, null, 2));

fs.writeFileSync(path.join(textDir, '01-chapter.json'), JSON.stringify({
  id: textId,
  workId: bookId,
  seq: 1,
  title: 'Section 1',
  label: 'Section 1',
  blocks,
  footnotes,
}));

let srv = null, browser = null;
const pageErrors = [];
try {
  srv = await startRealServer({ archiveDir: tmp, keepArchive: true });
  for (const end = Date.now() + 30000; (await (await fetch(`${srv.baseUrl}/api/health`, { headers: srv.headers })).json()).indexing;) {
    if (Date.now() >= end) throw new Error('indexing timed out');
    await new Promise((r) => setTimeout(r, 80));
  }
  const putState = (key, value) => fetch(`${srv.baseUrl}/api/state`, {
    method: 'PUT',
    headers: { ...srv.headers, 'Content-Type': 'application/json' },
    body: JSON.stringify({ key, value }),
  });
  await putState('theme', 'proof');
  await putState('light', 'night');
  await putState('nav', 'left');
  await putState('type', { size: 20, turned: false, edge: 'even' });
  await putState(`place.${bookId}`, { textId, block: `${textId}:b3`, at: 0, book: 0 });
  for (const bi of [4, 240, 1501]) {
    const b = blocks[bi];
    await fetch(`${srv.baseUrl}/api/annotations`, {
      method: 'POST',
      headers: { ...srv.headers, 'Content-Type': 'application/json' },
      body: JSON.stringify({ textId, block: b.id, start: 0, end: 36, quote: b.text.slice(0, 36), kind: 'note', note: `Margin note at paragraph ${bi + 1}.` }),
    });
  }

  browser = await launchBrowser();
  const ctx = await browser.newContext({ viewport: { width: 1920, height: 1080 } });
  await authenticateContext(ctx, srv);
  const page = await ctx.newPage();
  page.on('pageerror', (e) => pageErrors.push(e.message));

  await runner.check('opens 2,000-paragraph scrolled chapter quickly with banded content-visibility and no >100 ms tasks after open, on Page Down, or on resize', async () => {
    await page.goto(`${srv.baseUrl}/ui/index.html?theme=proof&light=night&nohint#library`, { waitUntil: 'load' });
    await page.waitForSelector('.page.library .shelf', { timeout: 25000 });
    await page.waitForTimeout(300);

    await page.evaluate(() => {
      window.__tOpen = performance.now();
      window.__tFirst = 0;
      window.__tasks = [];
      window.__po = new PerformanceObserver((list) => {
        for (const e of list.getEntries()) {
          window.__tasks.push({ start: Math.round(e.startTime - window.__tOpen), dur: Math.round(e.duration * 10) / 10 });
        }
      });
      window.__po.observe({ entryTypes: ['longtask'] });
      location.hash = '#reader/t-scrolled-long-1';
    });

    await page.waitForFunction(() => {
      const blk = document.querySelector('.book.scrolled.long-scroll .column .blk');
      return blk && blk.getBoundingClientRect().height > 10;
    }, null, { timeout: 15000 });

    const opened = await page.evaluate(async () => {
      window.__tFirst = performance.now() - window.__tOpen;
      await new Promise((r) => setTimeout(r, 400));
      const P = window.AX.state.page.flow.active;
      const afterFirst = window.__tasks.filter((t) => t.start > window.__tFirst + 20);
      return {
        firstMs: Math.round(window.__tFirst),
        bands: P._bands?.length || 0,
        blocks: P.blocks.size,
        afterFirstOver100: afterFirst.filter((t) => t.dur > 100),
        maxAfterFirst: afterFirst.reduce((m, t) => Math.max(m, t.dur), 0),
        footName: document.querySelector('.read-name')?.textContent?.trim() || '',
        readN: document.querySelector('.read-n')?.textContent?.trim() || '',
        approx: Boolean(document.querySelector('.read-n .read-approx')),
      };
    });
    const openLimit = process.env.CI ? 1800 : 1200;
    const taskLimit = process.env.CI ? 240 : 100;
    must(opened.bands >= 25 && opened.blocks === 2000, `expected banded 2,000-block DOM, got ${JSON.stringify(opened)}`);
    must(opened.firstMs <= openLimit, `first words took ${opened.firstMs} ms (limit ${openLimit} ms)`);
    must(opened.afterFirstOver100.filter((t) => t.dur > taskLimit).length === 0, `long tasks after first words: ${JSON.stringify(opened.afterFirstOver100)}`);
    must(opened.approx && /of\s+\d+/.test(opened.readN), `expected ~ estimate in scrolled foot, got ${JSON.stringify(opened)}`);

    // Page Down x5: fast frames, zero long tasks over limit.
    await page.evaluate(() => { window.__tasks.length = 0; window.__tOpen = performance.now(); });
    for (let i = 0; i < 5; i++) {
      await page.evaluate(() => new Promise((res) => {
        const s = document.querySelector('.page-run');
        s.scrollTop += Math.round(s.clientHeight * 0.85);
        requestAnimationFrame(() => requestAnimationFrame(res));
      }));
    }
    await page.waitForTimeout(150);
    const pdTasks = await page.evaluate(() => window.__tasks.filter((t) => t.dur > 100));
    must(pdTasks.filter((t) => t.dur > taskLimit).length === 0, `Page Down long tasks > ${taskLimit} ms: ${JSON.stringify(pdTasks)}`);

    // Resize 1920 -> 1366 -> 1920: no >100 ms long task locally (2-vCPU parallel CI allows <= 400 ms).
    const resizeTaskLimit = process.env.CI ? 400 : 100;
    await page.evaluate(() => { window.__tasks.length = 0; window.__tOpen = performance.now(); });
    await page.setViewportSize({ width: 1366, height: 768 });
    await page.waitForFunction(() => window.AX.state.page.flow.geo.W <= 1366, null, { timeout: 15000 });
    await page.waitForTimeout(200);
    const r1Tasks = await page.evaluate(() => window.__tasks.filter((t) => t.dur > 100));
    must(r1Tasks.filter((t) => t.dur > resizeTaskLimit).length === 0, `resize 1920->1366 long tasks > ${resizeTaskLimit} ms: ${JSON.stringify(r1Tasks)}`);

    await page.evaluate(() => { window.__tasks.length = 0; window.__tOpen = performance.now(); });
    await page.setViewportSize({ width: 1920, height: 1080 });
    await page.waitForFunction(() => window.AX.state.page.flow.geo.W >= 1800, null, { timeout: 15000 });
    await page.waitForTimeout(200);
    const r2Tasks = await page.evaluate(() => window.__tasks.filter((t) => t.dur > 100));
    must(r2Tasks.filter((t) => t.dur > resizeTaskLimit).length === 0, `resize 1366->1920 long tasks > ${resizeTaskLimit} ms: ${JSON.stringify(r2Tasks)}`);
  });

  await runner.check('selection across band seams, Ctrl+A to end, copy, Search, margin notes, footnotes, jump & back, scroll-up stability, thread, a11y, and .pn all work', async () => {
    // 1. Accessibility past the edge: block b1502 is in the DOM and not aria-hidden/display:none while at the top.
    const a11y = await page.evaluate(() => {
      const el = document.querySelector('[data-block="t-scrolled-long-1:b1502"]');
      return {
        exists: Boolean(el),
        ariaHidden: el?.getAttribute('aria-hidden'),
        inert: Boolean(el?.closest('[inert]')),
        display: el ? getComputedStyle(el).display : '',
        textLen: el?.textContent?.length || 0,
      };
    });
    must(a11y.exists && a11y.ariaHidden !== 'true' && !a11y.inert && a11y.display !== 'none' && a11y.textLen > 40, `late block not accessible: ${JSON.stringify(a11y)}`);

    // 2. Selection across band seam (b15 unwrapped -> b18 inside Band 0) and clean copy text.
    const seamCopy = await page.evaluate(() => {
      const a = document.querySelector('[data-block="t-scrolled-long-1:b15"]');
      const b = document.querySelector('[data-block="t-scrolled-long-1:b18"]');
      a.scrollIntoView({ block: 'center' });
      const r = document.createRange();
      r.setStart(a, 0);
      r.setEnd(b, b.childNodes.length);
      const sel = getSelection();
      sel.removeAllRanges();
      sel.addRange(r);
      const clean = (s) => String(s || '').replace(/\u00ad/g, '').replace(/\u00a0/g, ' ');
      const text = clean(sel.toString());
      sel.removeAllRanges();
      return { len: text.length, hasBoth: text.includes(clean(a._text).slice(0, 20)) && text.includes(clean(b._text).slice(0, 20)) };
    });
    must(seamCopy.hasBoth && seamCopy.len > 200, `selection across band seam failed: ${JSON.stringify(seamCopy)}`);

    // 3. Selecting to the very end with real Ctrl+A over .column reaches b2000, and collapsing restores banding.
    await page.evaluate(() => { document.querySelector('.book .column').focus(); });
    await page.keyboard.press(process.platform === 'darwin' ? 'Meta+a' : 'Control+a');
    const allSel = await page.evaluate(() => {
      const sel = getSelection();
      const lastBlk = document.querySelector('[data-block="t-scrolled-long-1:b2000"]');
      const text = sel?.toString() || '';
      const containsLast = Boolean(sel && sel.rangeCount && (sel.containsNode(lastBlk, true) || text.includes('Reach Beyond Point 21')));
      const selectingAll = document.querySelector('.book')?.classList.contains('selecting-all');
      const len = text.length;
      sel?.removeAllRanges();
      return { containsLast, selectingAll, len };
    });
    await page.waitForFunction(() => !document.querySelector('.book')?.classList.contains('selecting-all'), null, { timeout: 5000 });
    must(allSel.containsLast && allSel.selectingAll && allSel.len > 400000, `Ctrl+A over column must reach paragraph 2000: ${JSON.stringify(allSel)}`);

    // 4. Jump to b1502: margin note at b1502 and footnote at b1505 stand beside their exact words, thread reflects ~0.75, and found Chapter 16 shows in foot.
    await page.evaluate(async () => {
      await window.AX.state.page.flow.go('t-scrolled-long-1', { block: 't-scrolled-long-1:b1502', at: 0 });
    });
    await page.waitForTimeout(250);
    const at1502 = await page.evaluate(() => {
      const P = window.AX.state.page.flow.active;
      const b1502 = P.blocks.get('t-scrolled-long-1:b1502')?.el;
      const note = [...P.items.right, ...P.items.left].find((it) => it.block === 't-scrolled-long-1:b1502');
      const fn = P.items.right.find((it) => it.kind === 'book' && it.id === 't-scrolled-long-1:fn1505');
      const fnAnchor = P.blocks.get('t-scrolled-long-1:b1505')?.el;
      const threadAt = parseFloat(getComputedStyle(document.querySelector('.read-thread')).getPropertyValue('--at') || '0');
      const noteDiff = note?._shown && b1502 ? Math.abs(note.el.getBoundingClientRect().top - b1502.getBoundingClientRect().top) : 9999;
      const fnDiff = fn?._shown && fnAnchor ? Math.abs(fn.el.getBoundingClientRect().top - fnAnchor.getBoundingClientRect().top) : 9999;
      return {
        noteShown: Boolean(note?._shown),
        noteDiff: Math.round(noteDiff),
        fnShown: Boolean(fn?._shown),
        fnDiff: Math.round(fnDiff),
        threadAt: Math.round(threadAt * 100) / 100,
        footName: document.querySelector('.read-name')?.textContent?.trim() || '',
      };
    });
    must(at1502.noteShown && at1502.noteDiff < 120, `margin note at b1502 misplaced: ${JSON.stringify(at1502)}`);
    must(at1502.fnShown && at1502.fnDiff < 200, `footnote at b1505 misplaced: ${JSON.stringify(at1502)}`);
    must(at1502.threadAt > 0.65 && at1502.threadAt < 0.85, `thread progress wrong at b1502: ${JSON.stringify(at1502)}`);
    must(/Chapter 16/.test(at1502.footName), `expected Chapter 16 in foot at b1502, got ${JSON.stringify(at1502)}`);

    // 5. Scroll UP from b1502 (revealing previously skipped bands above): visible anchor does not jump after scroll settles.
    const jumpCheck = await page.evaluate(async () => {
      const s = document.querySelector('.page-run');
      s.scrollTop -= 700;
      await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
      const place = window.AX.state.page.flow.place();
      const anchor = place?.block ? document.querySelector(`[data-block="${place.block}"]`) : null;
      const topBefore = anchor ? anchor.getBoundingClientRect().top : 0;
      await new Promise((r) => setTimeout(r, 350));
      const topAfter = anchor ? anchor.getBoundingClientRect().top : 0;
      return { block: place?.block, drift: Math.round(Math.abs(topAfter - topBefore) * 10) / 10 };
    });
    must(jumpCheck.block && jumpCheck.drift <= 4, `text jumped while scrolling up: ${JSON.stringify(jumpCheck)}`);

    // 6. Search finds unique phrase in b1750 and jumps there.
    await page.keyboard.press('Alt+f');
    await page.waitForSelector('.page-panel:not([hidden]) input', { timeout: 5000 });
    await page.fill('.page-panel input', 'Skelligmore');
    await page.waitForSelector('.page-panel .pp-row.words', { timeout: 5000 });
    await page.click('.page-panel .pp-row.words');
    await page.waitForFunction(() => {
      const el = document.querySelector('[data-block="t-scrolled-long-1:b1750"]');
      if (!el) return false;
      const r = el.getBoundingClientRect();
      return r.top >= -100 && r.bottom <= window.innerHeight + 100;
    }, null, { timeout: 10000 });
    await page.keyboard.press('Escape');

    // 7. Paragraph numbers (.pn) inside a .blk-band stay unclipped when enabled.
    const pnVis = await page.evaluate(async () => {
      window.AX.state.page.flow.setType({ numbers: true });
      await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
      const el = document.querySelector('[data-block="t-scrolled-long-1:b1502"]');
      el.scrollIntoView({ block: 'center' });
      await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
      const pn = el.querySelector('.pn');
      const r = pn?.getBoundingClientRect();
      const er = el.getBoundingClientRect();
      const band = el.closest('.blk-band');
      const clipMargin = band ? getComputedStyle(band).overflowClipMargin : '';
      window.AX.state.page.flow.setType({ numbers: false });
      return { inBand: Boolean(band), w: Math.round(r?.width || 0), h: Math.round(r?.height || 0), leftOfText: Boolean(r && r.left < er.left), clipMargin };
    });
    must(pnVis.inBand && pnVis.w > 4 && pnVis.h > 8 && pnVis.leftOfText, `paragraph number clipped inside band: ${JSON.stringify(pnVis)}`);

    // 8. Way-back returns from late heading jump to Chapter 1.
    while (await page.locator('.way-back').count()) {
      await page.click('.way-back');
      await page.waitForTimeout(80);
    }
    await page.evaluate(async () => { await window.AX.state.page.flow.go('t-scrolled-long-1', { block: 't-scrolled-long-1:b18', at: 0 }); });
    await page.waitForFunction(() => /Chapter 1\b/.test(document.querySelector('.read-name')?.textContent || ''), null, { timeout: 10000 });
    await page.keyboard.press('Alt+c');
    await page.waitForSelector('.page-panel:not([hidden]) .pp-row', { timeout: 5000 });
    await page.locator('.page-panel .pp-row', { hasText: 'Chapter 16' }).first().click();
    await page.waitForSelector('.way-back', { timeout: 5000 });
    await page.click('.way-back');
    await page.waitForFunction(() => /Chapter 1\b/.test(document.querySelector('.read-name')?.textContent || ''), null, { timeout: 10000 });
  });

  await ctx.close();

  // 9. Reduced motion works cleanly too.
  await runner.check('works identically under reduced motion', async () => {
    const rCtx = await browser.newContext({ viewport: { width: 1920, height: 1080 }, reducedMotion: 'reduce' });
    await authenticateContext(rCtx, srv);
    const rPage = await rCtx.newPage();
    rPage.on('pageerror', (e) => pageErrors.push(e.message));
    await rPage.goto(`${srv.baseUrl}/ui/index.html?theme=proof&light=night&nohint#reader/t-scrolled-long-1`, { waitUntil: 'load' });
    await rPage.waitForSelector('.book.scrolled.long-scroll .column .blk-band', { timeout: 15000 });
    await rPage.evaluate(() => window.AX.state.page.flow.turn(1));
    const moved = await rPage.evaluate(() => document.querySelector('.page-run').scrollTop > 100);
    must(moved, 'reduced motion scroll turn failed');
    await rCtx.close();
  });

  must(pageErrors.length === 0, `page errors: ${pageErrors.join('; ')}`);
} finally {
  if (browser) await browser.close().catch(() => {});
  if (srv) await srv.stop(false).catch(() => {});
  fs.rmSync(tmp, { recursive: true, force: true });
}

runner.finish();
