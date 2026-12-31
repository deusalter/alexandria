// Single-chapter 2,000-paragraph (~420-page) book in facing pages (Proof night, 1920x1080):
// first two pages stand quickly, background page measurement runs in slices with no single
// long task > 100 ms after opening, and turning pages, choosing words, Contents, and jumping
// to late blocks all work at once meanwhile.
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

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'alex-single-long-'));
const bookId = 'w-single-long', textId = 't-single-long-1';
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
  } else {
    const s1 = SENTENCES[(i * 3) % SENTENCES.length];
    const s2 = SENTENCES[(i * 5 + 1) % SENTENCES.length];
    blocks.push({ id: `${textId}:b${i}`, n: i, kind: 'p', text: i % 2 === 0 ? `${s1} ${s2.split(', ')[0]}.` : s1 });
  }
}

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
  footnotes: [],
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
  await putState('type', { size: 20, turned: true, edge: 'even' });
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

  await runner.check('opens 2,000-paragraph chapter quickly with sliced measurement and no >100 ms tasks after first spread', async () => {
    await page.goto(`${srv.baseUrl}/ui/index.html?theme=proof&light=night&nohint#library`, { waitUntil: 'load' });
    await page.waitForSelector('.page.library .shelf', { timeout: 25000 });
    await page.waitForTimeout(300);

    await page.evaluate(() => {
      window.__tOpen = performance.now();
      window.__tFirst = 0;
      window.__longTasks = [];
      window.__totalHistory = [];
      window.__readNObs = new MutationObserver(() => {
        const el = document.querySelector('.read-n');
        if (!el) return;
        const text = el.textContent || '';
        const m = /of\s+([\d,]+)$/.exec(text);
        if (!m) return;
        const total = Number(m[1].replace(/,/g, ''));
        const approx = Boolean(el.querySelector('.read-approx'));
        const last = window.__totalHistory.at(-1);
        if (!last || last.total !== total || last.approx !== approx) {
          window.__totalHistory.push({ total, approx });
        }
      });
      window.__readNObs.observe(document.body, { subtree: true, childList: true, characterData: true });
      window.__po = new PerformanceObserver((list) => {
        for (const e of list.getEntries()) {
          window.__longTasks.push({
            start: Math.round(e.startTime - window.__tOpen),
            dur: Math.round(e.duration * 10) / 10,
          });
        }
      });
      window.__po.observe({ entryTypes: ['longtask'] });
      location.hash = '#reader/t-single-long-1';
    });

    await page.waitForFunction(() => {
      const col = document.querySelector('.book.turned.spread .column');
      const blk = col?.querySelector('.blk');
      if (!blk) return false;
      const r = blk.getBoundingClientRect();
      return r.width > 50 && r.height > 10 && getComputedStyle(col.closest('.book')).visibility !== 'hidden';
    }, null, { timeout: 15000 });

    const opened = await page.evaluate(() => {
      window.__tFirst = performance.now() - window.__tOpen;
      const P = window.AX.state.page.flow.active;
      return {
        firstMs: Math.round(window.__tFirst),
        mountedBlocks: P.blocks.size,
        totalBlocks: P.chapter.blocks.length,
        pages: P.pages,
        chunked: Boolean(P._chunked),
        readN: document.querySelector('.read-n')?.textContent || '',
      };
    });
    must(opened.chunked && opened.mountedBlocks < 100 && opened.totalBlocks === 2000, `expected windowed mount, got ${JSON.stringify(opened)}`);
    const openLimit = process.env.CI ? 1800 : 450;
    must(opened.firstMs <= openLimit, `first spread took ${opened.firstMs} ms (limit ${openLimit} ms)`);
    must(opened.pages > 350 && opened.pages < 550, `unexpected initial page estimate: ${opened.pages}`);

    // Immediately turn a page while background slicing is running.
    await page.keyboard.press('ArrowRight');
    await page.waitForFunction(() => window.AX.state.page.flow.sheetIndex === 1, null, { timeout: 5000 });

    // Immediately choose words on the open spread and verify the selection bar stands.
    const selBox = await page.evaluate(() => {
      const flow = window.AX.state.page.flow;
      const colRect = flow.active.col.getBoundingClientRect();
      for (const el of flow.active.col.querySelectorAll('p.blk')) {
        const r = el.getBoundingClientRect();
        if (r.left >= colRect.left - 4 && r.right <= colRect.right + 4 && r.height > 20) {
          return { x1: r.left + 12, x2: r.left + 180, y: r.top + 12 };
        }
      }
      return null;
    });
    must(selBox, 'could not locate visible paragraph on spread 2');
    await page.mouse.move(selBox.x1, selBox.y);
    await page.mouse.down();
    await page.mouse.move(selBox.x2, selBox.y, { steps: 6 });
    await page.mouse.up();
    await page.waitForSelector('.selbar:not([hidden])', { timeout: 5000 });
    await page.keyboard.press('Escape');
    await page.waitForFunction(() => {
      const bar = document.querySelector('.selbar');
      return !bar || bar.hidden;
    }, null, { timeout: 5000 });

    // Immediately open and close Contents while background slicing runs.
    await page.keyboard.press('Alt+c');
    await page.waitForSelector('.page-panel:not([hidden]) .pp-row', { timeout: 5000 });
    await page.keyboard.press('Escape');
    await page.waitForFunction(() => document.querySelector('.page-panel')?.hidden === true, null, { timeout: 5000 });

    // Wait for background sliced measurement of all 2,000 paragraphs to complete.
    await page.waitForFunction(() => Boolean(window.AX.state.page.flow.active?._chunksComplete), null, { timeout: 15000 });

    const settled = await page.evaluate(() => {
      window.__readNObs?.disconnect();
      const P = window.AX.state.page.flow.active;
      const afterFirst = window.__longTasks.filter((t) => t.start > window.__tFirst + 20);
      const readNEl = document.querySelector('.read-n');
      return {
        pages: P.pages,
        sheets: P.sheets,
        chunks: P._chunks?.length || 0,
        readN: readNEl?.textContent || '',
        approxNow: Boolean(readNEl?.querySelector('.read-approx')),
        totalHistory: window.__totalHistory || [],
        afterFirstOver100: afterFirst.filter((t) => t.dur > 100),
        maxAfterFirst: afterFirst.reduce((m, t) => Math.max(m, t.dur), 0),
      };
    });
    const postTaskLimit = process.env.CI ? 150 : 100;
    const overLimit = settled.afterFirstOver100.filter((t) => t.dur > postTaskLimit);
    must(overLimit.length === 0, `long tasks > ${postTaskLimit} ms after first spread: ${JSON.stringify(overLimit)}`);
    must(settled.pages > 350 && settled.pages < 550, `unexpected settled pages: ${settled.pages}`);
    must(!settled.approxNow, `expected exact page count without ~ once slices complete, got "${settled.readN}"`);
    const distinctTotals = [...new Set(settled.totalHistory.map((h) => h.total))];
    must(distinctTotals.length <= 2, `page total should hold first estimate and change at most once, got ${JSON.stringify(settled.totalHistory)}`);
    if (settled.totalHistory.length >= 2) {
      must(settled.totalHistory[0].approx === true && settled.totalHistory.at(-1).approx === false, `expected ~ while measuring then exact at end, got ${JSON.stringify(settled.totalHistory)}`);
    }
  });

  await runner.check('resize round-trip 1920 -> 1366 -> 1920 settles on the exact same page count, and found chapters show their own title and pages left', async () => {
    // Check found chapter title and pages left at Chapter 1 (Chunk 0) and Chapter 12 (late chunk).
    await page.evaluate(async () => {
      await window.AX.state.page.flow.go('t-single-long-1', { block: 't-single-long-1:b3', at: 0 });
    });
    await page.waitForFunction(() => Boolean(window.AX.state.page.flow.active?._chunksComplete), null, { timeout: 15000 });
    const ch1Foot = await page.evaluate(() => ({
      name: document.querySelector('.read-name')?.textContent?.trim() || '',
      left: document.querySelector('.read-left')?.textContent?.trim() || '',
      pages: window.AX.state.page.flow.active.pages,
    }));
    must(/Chapter 1/.test(ch1Foot.name) && !/Section 1/.test(ch1Foot.name), `expected found chapter 1 title in foot, got ${JSON.stringify(ch1Foot)}`);
    const ch1LeftNum = parseInt(ch1Foot.left, 10);
    must(Number.isFinite(ch1LeftNum) && ch1LeftNum > 0 && ch1LeftNum < 60, `expected pages left in Chapter 1 (<60, not whole book), got ${JSON.stringify(ch1Foot)}`);

    // Jump to Chapter 12 (block b1100, inside a later chunk) and verify foot title and pages left to Chapter 13.
    await page.evaluate(async () => {
      await window.AX.state.page.flow.go('t-single-long-1', { block: 't-single-long-1:b1102', at: 0 });
    });
    await page.waitForFunction(() => window.AX.state.page.flow.active.blocks.has('t-single-long-1:b1102'), null, { timeout: 10000 });
    await page.waitForTimeout(150);
    const ch12Foot = await page.evaluate(() => ({
      chunkIdx: window.AX.state.page.flow.active._chunkIdx,
      name: document.querySelector('.read-name')?.textContent?.trim() || '',
      left: document.querySelector('.read-left')?.textContent?.trim() || '',
      readN: document.querySelector('.read-n')?.textContent?.trim() || '',
    }));
    must(ch12Foot.chunkIdx > 5, `expected b1102 in later chunk, got ${JSON.stringify(ch12Foot)}`);
    must(/Chapter 12/.test(ch12Foot.name), `expected found Chapter 12 title in foot, got ${JSON.stringify(ch12Foot)}`);
    const ch12LeftNum = parseInt(ch12Foot.left, 10);
    must(Number.isFinite(ch12LeftNum) && ch12LeftNum > 0 && ch12LeftNum < 60, `expected pages left in Chapter 12 (<60), got ${JSON.stringify(ch12Foot)}`);

    // Stand on Chunk 1 (~page 13+), record settled 1920 page + total, resize 1920 -> 1366x800 -> 1920, verify exact same page + total immediately.
    await page.evaluate(async () => {
      await window.AX.state.page.flow.go('t-single-long-1', { block: 't-single-long-1:b55', at: 0 });
    });
    await page.waitForFunction(() => window.AX.state.page.flow.active._chunkIdx === 1 && window.AX.state.page.flow.active._chunksComplete, null, { timeout: 15000 });
    await page.waitForTimeout(100);
    const before1920 = await page.evaluate(() => ({
      pages: window.AX.state.page.flow.active.pages,
      sheet: window.AX.state.page.flow.sheetIndex,
      readN: document.querySelector('.read-n')?.textContent?.trim() || '',
    }));

    await page.setViewportSize({ width: 1366, height: 800 });
    await page.waitForFunction(() => window.AX.state.page.flow.geo.W <= 1366 && Boolean(window.AX.state.page.flow.active?._chunksComplete), null, { timeout: 15000 });
    const total1366 = await page.evaluate(() => window.AX.state.page.flow.active.pages);
    must(total1366 > before1920.pages, `expected more pages at 1366x800 (${total1366}) than at 1920x1080 (${before1920.pages})`);

    await page.setViewportSize({ width: 1920, height: 1080 });
    await page.waitForFunction(() => window.AX.state.page.flow.geo.W >= 1800 && Boolean(window.AX.state.page.flow.active?._chunksComplete), null, { timeout: 15000 });
    await page.waitForTimeout(100);
    const after1920 = await page.evaluate(() => ({
      pages: window.AX.state.page.flow.active.pages,
      sheet: window.AX.state.page.flow.sheetIndex,
      readN: document.querySelector('.read-n')?.textContent?.trim() || '',
      approx: Boolean(document.querySelector('.read-n .read-approx')),
    }));
    must(after1920.pages === before1920.pages && after1920.sheet === before1920.sheet && after1920.readN === before1920.readN && !after1920.approx,
      `expected identical 1920x1080 page and count after resize round-trip: before=${JSON.stringify(before1920)}, after=${JSON.stringify(after1920)}`);
  });

  await runner.check('crossing chunk boundaries forward/back, jumping to paragraph 1500, and switching Scroll/Pages work cleanly', async () => {
    // Ensure we start cleanly on Chunk 0 regardless of Check 1 state.
    await page.evaluate(async () => {
      await window.AX.state.page.flow.go('t-single-long-1', { block: 't-single-long-1:b2', at: 0 });
    });
    await page.waitForFunction(() => window.AX.state.page.flow.active._chunkIdx === 0, null, { timeout: 10000 });
    // Turn forward across the end of Chunk 0 into Chunk 1 and back.
    const chunk0End = await page.evaluate(() => {
      const P = window.AX.state.page.flow.active;
      return { chunkIdx: P._chunkIdx, sheets: P._chunkSheets, start: P._chunkSheetStart, cur: window.AX.state.page.flow.sheetIndex };
    });
    must(chunk0End.chunkIdx === 0 && chunk0End.sheets >= 2, `unexpected chunk 0 state: ${JSON.stringify(chunk0End)}`);
    for (let s = chunk0End.cur + 1; s < chunk0End.sheets; s++) {
      await page.evaluate(() => window.AX.state.page.flow.turn(1));
      await page.waitForFunction((want) => window.AX.state.page.flow.sheetIndex === want && !window.AX.state.page.flow.leafBusy, s, { timeout: 10000 });
    }
    await page.evaluate(() => window.AX.state.page.flow.turn(1));
    await page.waitForFunction(() => window.AX.state.page.flow.active._chunkIdx === 1, null, { timeout: 10000 });
    const inChunk1 = await page.evaluate(() => ({
      chunkIdx: window.AX.state.page.flow.active._chunkIdx,
      sheetIndex: window.AX.state.page.flow.sheetIndex,
      headHidden: window.AX.state.page.flow.active.col.querySelector('.text-head')?.style.display === 'none',
    }));
    must(inChunk1.chunkIdx === 1 && inChunk1.sheetIndex === chunk0End.sheets && inChunk1.headHidden, `unexpected chunk 1 state: ${JSON.stringify(inChunk1)}`);

    // Turn back to Chunk 0 last spread.
    await page.evaluate(() => window.AX.state.page.flow.turn(-1));
    await page.waitForFunction(() => window.AX.state.page.flow.active._chunkIdx === 0, null, { timeout: 10000 });
    const back0 = await page.evaluate(() => window.AX.state.page.flow.sheetIndex);
    must(back0 === chunk0End.sheets - 1, `expected sheet ${chunk0End.sheets - 1} turning back, got ${back0}`);

    // Jump directly to paragraph 1502 (note anchored there) and confirm block + margin note appear.
    await page.evaluate(async () => {
      await window.AX.state.page.flow.go('t-single-long-1', { block: 't-single-long-1:b1502', at: 0 });
    });
    await page.waitForFunction(() => window.AX.state.page.flow.active.blocks.has('t-single-long-1:b1502'), null, { timeout: 10000 });
    const at1502 = await page.evaluate(() => {
      const P = window.AX.state.page.flow.active;
      const shownNotes = [...P.items.right, ...P.items.left].filter((it) => it.block === 't-single-long-1:b1502' && it._shown);
      return { chunkIdx: P._chunkIdx, sheet: window.AX.state.page.flow.sheetIndex, noteCount: shownNotes.length };
    });
    must(at1502.chunkIdx > 10 && at1502.sheet > 100 && at1502.noteCount === 1, `unexpected state at b1502: ${JSON.stringify(at1502)}`);

    // Switch to Scroll (mounts all 2,000 blocks) and back to Pages (re-chunks cleanly).
    await page.evaluate(() => window.AX.state.page.flow.setType({ turned: false }));
    await page.waitForFunction(() => !window.AX.state.page.flow.active._chunked && window.AX.state.page.flow.active.blocks.size === 2000, null, { timeout: 15000 });
    await page.evaluate(() => window.AX.state.page.flow.setType({ turned: true }));
    await page.waitForFunction(() => Boolean(window.AX.state.page.flow.active._chunked) && window.AX.state.page.flow.active.blocks.size < 100, null, { timeout: 15000 });
  });

  await ctx.close();
  must(pageErrors.length === 0, `page errors: ${pageErrors.join('; ')}`);
} finally {
  if (browser) await browser.close().catch(() => {});
  if (srv) await srv.stop(false).catch(() => {});
  fs.rmSync(tmp, { recursive: true, force: true });
}

runner.finish();
