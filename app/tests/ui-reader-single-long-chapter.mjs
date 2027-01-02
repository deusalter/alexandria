// Single-chapter 2,000-paragraph (~450-page) book in turned pages:
// 1) First two pages stand quickly, background continuous chunk chaining runs in slices with no >100 ms
//    long task after opening, and turning, choosing words, and Contents work immediately meanwhile.
// 2) Every single page (first word, last word, and total page count) matches the full unchunked chapter
//    on a 2,000-block mixed book with pictures, footnotes, verse, tables, found chapters, and giant
//    paragraphs across 1920x1080 facing, 1280x800 facing, and 900x800 single.
// 3) Dragging a selection over the outer edge at the last opening of a chunk turns smoothly into the
//    next chunk with selection spanning the boundary and page number matching the shown spread.
// 4) Ctrl+A + copy copies the whole chapter; Contents lists the exact page of every found chapter;
//    resizing 1920 -> 1366x800 -> 1920 and leaving/returning preserve the exact page number and total.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { startRealServer, launchBrowser, authenticateContext, createRunner } from './ui-harness.mjs';
import { measureMachinePace } from './helpers/machine-pace.mjs';

const runner = createRunner();
const must = (ok, msg) => { if (!ok) throw new Error(msg); };

function makePng(w, h, r, g, b) {
  const crcTable = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let k = 0; k < 8; k++) c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
    crcTable[i] = c >>> 0;
  }
  const crc32 = (buf) => {
    let c = 0xffffffff;
    for (let i = 0; i < buf.length; i++) c = crcTable[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
    return (c ^ 0xffffffff) >>> 0;
  };
  const chunk = (type, data) => {
    const t = Buffer.from(type, 'ascii');
    const len = Buffer.alloc(4); len.writeUInt32BE(data.length, 0);
    const body = Buffer.concat([t, data]);
    const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(body), 0);
    return Buffer.concat([len, body, crc]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4);
  ihdr[8] = 8; ihdr[9] = 2; ihdr[10] = 0; ihdr[11] = 0; ihdr[12] = 0;
  const row = Buffer.alloc(1 + w * 3);
  row[0] = 0;
  for (let x = 0; x < w; x++) { row[1 + x * 3] = r; row[2 + x * 3] = g; row[3 + x * 3] = b; }
  const raw = Buffer.concat(Array.from({ length: h }, () => row));
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk('IHDR', ihdr),
    chunk('IDAT', zlib.deflateSync(raw)),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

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
const bookDir = path.join(tmp, 'books', bookId), textDir = path.join(bookDir, 'text'), assetsDir = path.join(bookDir, 'assets');
fs.mkdirSync(textDir, { recursive: true });
fs.mkdirSync(assetsDir, { recursive: true });
fs.writeFileSync(path.join(assetsDir, 'chart-tall.png'), makePng(360, 420, 64, 88, 122));
fs.writeFileSync(path.join(assetsDir, 'chart-wide.png'), makePng(480, 260, 92, 74, 58));

const blocks = [];
const footnotes = [];
for (let i = 1; i <= 2000; i++) {
  if (i === 1) {
    blocks.push({ id: `${textId}:b1`, n: 1, kind: 'h', level: 1, text: 'A Winter Chronicle of the Northern Soundings' });
  } else if (i === 2) {
    blocks.push({ id: `${textId}:b2`, n: 2, kind: 'h', level: 2, text: 'Chapter 1: 1 March 1884' });
  } else if (i % 100 === 0 && i < 2000) {
    const chNo = i / 100 + 1;
    blocks.push({ id: `${textId}:b${i}`, n: i, kind: 'h', level: 2, text: `Chapter ${chNo}: ${chNo} March 1884` });
  } else if (i % 175 === 45) {
    blocks.push({
      id: `${textId}:b${i}`, n: i, kind: 'image',
      src: i % 2 === 0 ? 'assets/chart-tall.png' : 'assets/chart-wide.png',
      alt: `Survey plate ${i}`,
      caption: `Plate ${i}: Soundings taken along the eastern bar.`,
      width: i % 2 === 0 ? 360 : 480,
      height: i % 2 === 0 ? 420 : 260,
    });
  } else if (i % 190 === 70) {
    blocks.push({
      id: `${textId}:b${i}`, n: i, kind: 'verse',
      lines: [
        `Stanza ${i} line one across the northern tide,`,
        'Where harbour bells repeat the watchman call,',
        'The cedar chests are lashed along the side,',
        'And slate roofs darken by the granite wall,',
        'While lantern glass holds steady through the rain,',
        'Until the estuary lies calm again,',
        'And morning shows the channel markers plain,',
        'Above the shoals and outer shingle bar.',
      ],
    });
  } else if (i % 230 === 95) {
    blocks.push({
      id: `${textId}:b${i}`, n: i, kind: 'table',
      rows: [
        ['Station', 'Bearing', 'Depth (ft)', 'Barometer'],
        [`North ${i}`, 'NNE 14°', '28.5', '29.82'],
        [`South ${i}`, 'SSW 08°', '19.0', '29.79'],
        [`Outer ${i}`, 'ENE 31°', '41.2', '29.85'],
      ],
    });
  } else if (i % 260 === 130) {
    const longText = Array.from({ length: 8 }, (_, k) => `[P${i}.${k + 1}] ${SENTENCES[(i + k) % SENTENCES.length]}`).join(' ');
    blocks.push({ id: `${textId}:b${i}`, n: i, kind: 'p', text: longText });
  } else {
    const s1 = SENTENCES[(i * 3) % SENTENCES.length];
    const s2 = SENTENCES[(i * 5 + 1) % SENTENCES.length];
    const text = i === 2000
      ? 'Final entry 2000: The soundings book closes at the outer beacon with every bearing verified.'
      : `[${i}] ${i % 2 === 0 ? `${s1} ${s2.split(', ')[0]}.` : s1}`;
    const hasFn = i % 85 === 12;
    const refs = hasFn ? [{ at: 28, id: `${textId}:fn${i}`, mark: String(footnotes.length + 1) }] : undefined;
    if (hasFn) footnotes.push({ id: `${textId}:fn${i}`, mark: String(footnotes.length + 1), block: `${textId}:b${i}`, paragraphs: [`Survey log note for entry ${i}.`] });
    blocks.push({ id: `${textId}:b${i}`, n: i, kind: 'p', text, ...(refs ? { refs } : {}) });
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
  pages: 450,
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
  await putState('type', { size: 20, leading: 1.56, chars: 66, turned: true, edge: 'even' });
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
  const pace = await measureMachinePace(browser);
  const ctx = await browser.newContext({ viewport: { width: 1920, height: 1080 } });
  await authenticateContext(ctx, srv);
  const page = await ctx.newPage();
  page.on('pageerror', (e) => pageErrors.push(e.message));

  await runner.check('opens 2,000-paragraph mixed chapter quickly with sliced measurement and no >100 ms tasks after first spread', async () => {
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
    must(opened.chunked && opened.mountedBlocks < 120 && opened.totalBlocks === 2000, `expected windowed mount, got ${JSON.stringify(opened)}`);
    const openLimit = Math.max(process.env.CI ? 1800 : 600, Math.round(600 * pace.scale));
    must(opened.firstMs <= openLimit, `first spread took ${opened.firstMs} ms (limit ${openLimit} ms, pace ${pace.scale.toFixed(2)}x, median ${pace.medianMs} ms)`);
    must(opened.pages > 350 && opened.pages < 600, `unexpected initial page estimate: ${opened.pages}`);

    // Immediately turn a page while background slicing is running.
    await page.keyboard.press('ArrowRight');
    await page.waitForFunction(() => window.AX.state.page.flow.sheetIndex === 1 && !document.querySelector('.leaf-stage.active'), null, { timeout: 5000 });

    // Immediately choose words on the open spread and verify the selection bar stands.
    const selBox = await page.evaluate(() => {
      const flow = window.AX.state.page.flow;
      const colRect = flow.active.col.getBoundingClientRect();
      for (const el of flow.active.col.querySelectorAll('p.blk')) {
        const w = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
        for (let tn; (tn = w.nextNode());) {
          if (tn.data.trim().length < 24) continue;
          const range = document.createRange();
          range.selectNodeContents(tn);
          for (const r of range.getClientRects()) {
            if (r.left >= colRect.left - 4 && r.right <= colRect.right + 4 && r.top >= colRect.top && r.bottom <= colRect.bottom && r.width > 160 && r.height > 8) {
              const x1 = r.left + 8, x2 = Math.min(r.right - 8, r.left + 170), y = r.top + r.height / 2;
              if (document.elementFromPoint(x1, y)?.closest('.column')) return { x1, x2, y };
            }
          }
        }
      }
      return null;
    });
    must(selBox, 'could not locate visible paragraph on spread 2');
    await page.mouse.move(selBox.x1, selBox.y);
    await page.mouse.down();
    await page.mouse.move(selBox.x2, selBox.y, { steps: 6 });
    await page.mouse.up();
    await page.waitForSelector('.selbar:not([hidden])', { timeout: 5000 }).catch((e) => {
      throw new Error(`selection bar (.selbar) did not open after dragging on spread 2: ${e.message}`);
    });
    await page.keyboard.press('Escape');
    await page.waitForFunction(() => {
      const bar = document.querySelector('.selbar');
      return !bar || bar.hidden;
    }, null, { timeout: 5000 });

    // Immediately open and close Contents while background slicing runs.
    await page.keyboard.press('Alt+c');
    await page.waitForSelector('.page-panel:not([hidden]) .pp-row', { timeout: 5000 }).catch((e) => {
      throw new Error(`Contents rows (.page-panel .pp-row) did not appear after Alt+c: ${e.message}`);
    });
    await page.keyboard.press('Escape');
    await page.waitForFunction(() => document.querySelector('.page-panel')?.hidden === true, null, { timeout: 5000 });

    // Wait for background continuous chaining of all 2,000 paragraphs to complete.
    await page.waitForFunction(() => Boolean(window.AX.state.page.flow.active?._chunksComplete), null, { timeout: 30000 });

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
    const postTaskLimit = Math.round(100 * pace.scale);
    const overLimit = settled.afterFirstOver100.filter((t) => t.dur > postTaskLimit);
    must(overLimit.length === 0, `long tasks > ${postTaskLimit} ms (pace ${pace.scale.toFixed(2)}x, median ${pace.medianMs} ms) after first spread: ${JSON.stringify(overLimit)}`);
    must(settled.pages > 350 && settled.pages < 600, `unexpected settled pages: ${settled.pages}`);
    must(!settled.approxNow, `expected exact page count without ~ once slices complete, got "${settled.readN}"`);
    const distinctTotals = [...new Set(settled.totalHistory.map((h) => h.total))];
    must(distinctTotals.length <= 2, `page total should hold first estimate and change at most once, got ${JSON.stringify(settled.totalHistory)}`);
    if (settled.totalHistory.length >= 2) {
      must(settled.totalHistory[0].approx === true && settled.totalHistory.at(-1).approx === false, `expected ~ while measuring then exact at end, got ${JSON.stringify(settled.totalHistory)}`);
    }
  });

  await runner.check('every page matches the unchunked full chapter (first word, last word, total) across 1920x1080 facing, 1280x800 facing, and 900x800 single', async () => {
    const compareWithOracle = async (targetPage, workId) => targetPage.evaluate(async (wid) => {
      const flow = window.AX.state.page.flow;
      const P = flow.active;
      const g = flow.geo;
      const one = g.measure + g.fold;

      const extractCols = (colEl, colStart, colEnd) => {
        const cRect = colEl.getBoundingClientRect();
        const scroll = colEl.scrollLeft;
        const colOf = (r) => Math.floor(((r.left - cRect.left + scroll) + 2) / one);
        const pages = Array.from({ length: colEnd - colStart }, () => ({ first: '', last: '' }));
        const range = document.createRange();
        for (const el of colEl.children) {
          const bid = el.dataset?.block;
          if (!bid) continue;
          const rects = [...el.getClientRects()].filter((r) => r.width > 0.5 || r.height > 0.5);
          if (!rects.length) continue;
          const c0 = colOf(rects[0]), c1 = colOf(rects.at(-1));
          if (c1 < colStart || c0 >= colEnd) continue;
          if (!el._text) {
            const tag = el.classList.contains('plate') ? `[FIG:${bid}]` : el.classList.contains('table') ? `[TBL:${bid}]` : `[BLK:${bid}]`;
            for (let c = Math.max(colStart, c0); c <= Math.min(colEnd - 1, c1); c++) {
              const slot = pages[c - colStart];
              if (!slot.first) slot.first = tag;
              slot.last = tag;
            }
            continue;
          }
          const w = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
          let tn;
          while ((tn = w.nextNode())) {
            if (!tn.data.trim() || tn.parentElement?.closest('[data-x], .pn, .leaf-no, .fnref')) continue;
            const s = tn.data, re = /\S+/g;
            let m;
            while ((m = re.exec(s))) {
              const word = m[0].replace(/\u00ad/g, '');
              if (!word) continue;
              range.setStart(tn, m.index);
              range.setEnd(tn, m.index + m[0].length);
              const r = range.getClientRects()[0];
              if (!r) continue;
              const col = colOf(r);
              if (col < colStart || col >= colEnd) continue;
              const slot = pages[col - colStart];
              const tok = `${bid}:${word}`;
              if (!slot.first) slot.first = tok;
              slot.last = tok;
            }
          }
        }
        return pages;
      };

      const chunkedPages = [];
      for (let ci = 0; ci < P._chunks.length; ci++) {
        const c = P._chunks[ci];
        if (P._chunkIdx !== ci) {
          await flow.go(P.id, { localPage: c.globalColStart + c.showStart + 1 });
        }
        while (P._chunkHeadOnly) await new Promise((r) => setTimeout(r, 10));
        const cImgs = [...P.col.querySelectorAll('img')].filter((im) => !im.complete || !im.naturalHeight);
        for (const im of cImgs) if (im.loading === 'lazy') im.loading = 'eager';
        if (cImgs.length) await Promise.all(cImgs.map((im) => im.decode().catch(() => {})));
        await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
        const extracted = extractCols(P.col, c.showStart, c.showEnd);
        for (let k = 0; k < extracted.length; k++) {
          chunkedPages.push({ page: c.globalColStart + c.showStart + k + 1, ci, ...extracted[k] });
        }
      }
      const chunkTotalPages = P.wordPages;

      const { makeFlow } = await import('/ui/reader/flow.js');
      const host = document.querySelector('.reading-host');
      const cloneHost = document.createElement('div');
      cloneHost.className = host.className;
      cloneHost.style.cssText = 'position:fixed;left:0;top:0;visibility:hidden;pointer-events:none;z-index:-1;';
      cloneHost.style.width = host.clientWidth + 'px';
      cloneHost.style.height = host.clientHeight + 'px';
      const cloneScroller = document.createElement('div');
      cloneScroller.className = 'page-run';
      cloneScroller.style.cssText = 'width:100%;height:100%;';
      cloneHost.append(cloneScroller);
      document.body.append(cloneHost);

      const oracleFlow = makeFlow(cloneScroller, {
        chapters: [{ id: P.id, title: P.title, label: P.chapter.label, chars: 100000 }],
        load: async () => P.chapter,
        book: { title: 'A Winter Chronicle of the Northern Soundings', author: 'Arthur Venn' },
        type: { ...flow.type },
        scale: () => g.scale,
        asset: (src) => `/api/works/${encodeURIComponent(wid)}/${src}`,
        chunkThreshold: Infinity,
      });
      await oracleFlow.go(P.id, { start: true });
      const OP = oracleFlow.active;
      const imgs = [...OP.col.querySelectorAll('img')];
      for (const im of imgs) if (im.loading === 'lazy') im.loading = 'eager';
      if (imgs.length) await Promise.all(imgs.map((im) => im.decode().catch(() => {})));
      oracleFlow.reflow();
      const oracleTotalPages = OP.wordPages;
      const oraclePages = extractCols(OP.col, 0, oracleTotalPages).map((x, idx) => ({ page: idx + 1, ...x }));
      oracleFlow.destroy();
      cloneHost.remove();

      const diffs = [];
      const maxP = Math.max(chunkedPages.length, oraclePages.length);
      for (let i = 0; i < maxP; i++) {
        const a = chunkedPages[i], b = oraclePages[i];
        if (!a || !b || a.first !== b.first || a.last !== b.last) {
          diffs.push({ page: i + 1, ci: a?.ci, chunked: a ? [a.first, a.last] : null, oracle: b ? [b.first, b.last] : null });
          if (diffs.length >= 5) break;
        }
      }
      return { spread: g.spread, chunkTotalPages, oracleTotalPages, diffCount: diffs.length, diffs };
    }, workId);

    // 1. 1920x1080 facing (Proof night)
    const r1920 = await compareWithOracle(page, bookId);
    must(r1920.spread === true && r1920.chunkTotalPages === r1920.oracleTotalPages && r1920.diffCount === 0,
      `1920x1080 facing mismatch: ${JSON.stringify(r1920)}`);

    // 2. 1280x800 facing (Mordant day)
    await putState('theme', 'mordant');
    await putState('light', 'day');
    await putState('type', { size: 20, leading: 1.56, chars: 60, turned: true, edge: 'even' });
    const ctx1280 = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    await authenticateContext(ctx1280, srv);
    const p1280 = await ctx1280.newPage();
    p1280.on('pageerror', (e) => pageErrors.push(e.message));
    await p1280.goto(`${srv.baseUrl}/ui/index.html?theme=mordant&light=day&nohint#reader/${textId}`, { waitUntil: 'load' });
    await p1280.waitForFunction(() => Boolean(window.AX?.state?.page?.flow?.active?._chunksComplete), null, { timeout: 30000 });
    const r1280 = await compareWithOracle(p1280, bookId);
    await ctx1280.close();
    must(r1280.spread === true && r1280.chunkTotalPages === r1280.oracleTotalPages && r1280.diffCount === 0,
      `1280x800 facing mismatch: ${JSON.stringify(r1280)}`);

    // 3. 900x800 single (Proof night)
    await putState('theme', 'proof');
    await putState('light', 'night');
    await putState('type', { size: 20, leading: 1.56, chars: 66, turned: true, edge: 'even' });
    const ctxSingle = await browser.newContext({ viewport: { width: 900, height: 800 } });
    await authenticateContext(ctxSingle, srv);
    const pSingle = await ctxSingle.newPage();
    pSingle.on('pageerror', (e) => pageErrors.push(e.message));
    await pSingle.goto(`${srv.baseUrl}/ui/index.html?theme=proof&light=night&nohint#reader/${textId}`, { waitUntil: 'load' });
    await pSingle.waitForFunction(() => Boolean(window.AX?.state?.page?.flow?.active?._chunksComplete), null, { timeout: 30000 });
    const rSingle = await compareWithOracle(pSingle, bookId);
    await ctxSingle.close();
    must(rSingle.spread === false && rSingle.chunkTotalPages === rSingle.oracleTotalPages && rSingle.diffCount === 0,
      `900x800 single mismatch: ${JSON.stringify(rSingle)}`);
  });

  await runner.check('dragging a selection over the outer edge at a chunk end turns into the next chunk, and Ctrl+A copies the whole chapter', async () => {
    await page.evaluate(async () => {
      await window.AX.state.page.flow.go('t-single-long-1', { block: 't-single-long-1:b3', at: 0 });
    });
    await page.waitForFunction(() => window.AX.state.page.flow.active._chunkIdx === 0 && window.AX.state.page.flow.active._chunksComplete, null, { timeout: 15000 });

    // Stand on the very last opening of Chunk 0.
    const lastChunk0 = await page.evaluate(() => {
      const flow = window.AX.state.page.flow;
      const P = flow.active;
      const lastSheet = P._chunkSheetEnd - 1;
      const c = P._chunks[0];
      return { lastSheet, showEnd: c.showEnd };
    });
    await page.evaluate(async (s) => {
      const flow = window.AX.state.page.flow;
      await flow.go('t-single-long-1', { localPage: s * 2 + 1 });
    }, lastChunk0.lastSheet);
    await page.waitForFunction((s) => window.AX.state.page.flow.sheetIndex === s, lastChunk0.lastSheet, { timeout: 10000 });
    await page.waitForTimeout(100);

    const beforeDrag = await page.evaluate(() => {
      const flow = window.AX.state.page.flow;
      const col = flow.active.col;
      const cr = col.getBoundingClientRect();
      const mid = cr.left + cr.width / 2;
      let startPt = null;
      for (const el of col.querySelectorAll('p.blk')) {
        for (const r of el.getClientRects()) {
          if (r.left >= mid && r.right <= cr.right + 4 && r.height > 15 && r.top >= cr.top + 20) {
            startPt = { x: r.left + 12, y: r.top + 12, bid: el.dataset.block };
            break;
          }
        }
        if (startPt) break;
      }
      return {
        sheet: flow.sheetIndex,
        scrollLeft: Math.round(col.scrollLeft),
        readN: document.querySelector('.read-n')?.textContent?.trim() || '',
        startPt,
      };
    });
    must(beforeDrag.startPt, `could not find right-page paragraph on last sheet of chunk 0: ${JSON.stringify(beforeDrag)}`);

    // Drag from the right page of Chunk 0's last opening to the far right edge of the window and hold.
    await page.mouse.move(beforeDrag.startPt.x, beforeDrag.startPt.y);
    await page.mouse.down();
    await page.mouse.move(1916, beforeDrag.startPt.y, { steps: 10 });
    await page.waitForFunction((prevS) => window.AX.state.page.flow.sheetIndex > prevS, beforeDrag.sheet, { timeout: 5000 });
    await page.mouse.move(beforeDrag.startPt.x + 80, beforeDrag.startPt.y + 40, { steps: 6 });
    await page.mouse.up();

    const afterDrag = await page.evaluate(() => {
      const flow = window.AX.state.page.flow;
      const col = flow.active.col;
      const sel = getSelection();
      return {
        sheet: flow.sheetIndex,
        scrollLeft: Math.round(col.scrollLeft),
        readN: document.querySelector('.read-n')?.textContent?.trim() || '',
        chunkHi: flow.active._chunkHi,
        selLen: sel ? sel.toString().length : 0,
      };
    });
    must(afterDrag.sheet === beforeDrag.sheet + 1, `expected sheet to advance by 1, got ${JSON.stringify({ beforeDrag, afterDrag })}`);
    must(afterDrag.scrollLeft > beforeDrag.scrollLeft + 200, `expected page to actually turn across chunk boundary, got ${JSON.stringify({ beforeDrag, afterDrag })}`);
    must(afterDrag.chunkHi >= 1 && afterDrag.selLen > 100, `expected selection to continue into chunk 1: ${JSON.stringify(afterDrag)}`);
    await page.keyboard.press('Escape');

    // Ctrl+A selects the chapter and copying produces the full 2,000-paragraph chapter text.
    await page.evaluate(() => document.querySelector('.book .column').focus());
    await page.keyboard.press(process.platform === 'darwin' ? 'Meta+a' : 'Control+a');
    const copied = await page.evaluate(() => {
      let plain = '';
      const dt = { setData(type, val) { if (type === 'text/plain') plain = val; } };
      const ev = new Event('copy', { bubbles: true, cancelable: true });
      Object.defineProperty(ev, 'clipboardData', { value: dt });
      document.querySelector('.book .column').dispatchEvent(ev);
      getSelection()?.removeAllRanges();
      return {
        len: plain.length,
        hasStart: plain.includes('Chapter 1: 1 March 1884'),
        hasEnd: plain.includes('Final entry 2000: The soundings book closes at the outer beacon'),
      };
    });
    must(copied.hasStart && copied.hasEnd && copied.len > 400000, `Ctrl+A copy must give whole chapter text: ${JSON.stringify(copied)}`);
  });

  await runner.check('Contents lists exact page for found chapters, headings stand above text, resize round-trip keeps exact page & total, and Scroll/Pages switch cleanly', async () => {
    await page.evaluate(async () => {
      await window.AX.state.page.flow.go('t-single-long-1', { block: 't-single-long-1:b3', at: 0 });
    });
    await page.waitForFunction(() => Boolean(window.AX.state.page.flow.active?._chunksComplete), null, { timeout: 15000 });

    // Open Contents, read the exact page listed for Chapter 16: 16 March 1884, click it, and verify landing matches.
    await page.keyboard.press('Alt+c');
    await page.waitForSelector('.page-panel:not([hidden]) .pp-row', { timeout: 5000 });
    const row16 = page.locator('.page-panel .pp-row', { hasText: '16 March 1884' }).first();
    const listedPage = (await row16.locator('.pp-p').textContent())?.trim() || '';
    await row16.click();
    await page.waitForFunction(() => window.AX.state.page.flow.active.blocks.has('t-single-long-1:b1500'), null, { timeout: 10000 });
    await page.waitForTimeout(150);

    const atCh16 = await page.evaluate(() => {
      const flow = window.AX.state.page.flow;
      const P = flow.active;
      const h = P.blocks.get('t-single-long-1:b1500')?.el;
      const nextP = P.blocks.get('t-single-long-1:b1501')?.el;
      const cr = P.col.getBoundingClientRect();
      const hr = h?.getBoundingClientRect();
      const nr = nextP?.getBoundingClientRect();
      const inView = (r) => Boolean(r && r.right > cr.left + 2 && r.left < cr.right - 2);
      const readN = document.querySelector('.read-n')?.textContent?.trim() || '';
      const name = document.querySelector('.read-name')?.textContent?.trim() || '';
      const wayBackEl = document.querySelector('.way-back');
      const wayBack = wayBackEl?.textContent?.trim() || '';
      const wayBackFull = wayBackEl?.dataset?.full?.trim() || wayBack;
      const left = document.querySelector('.read-left')?.textContent?.trim() || '';
      const sheet = flow.sheetIndex;
      const spreadPages = flow.geo.spread ? [sheet * 2 + 1, sheet * 2 + 2] : [sheet + 1];
      return {
        headingInView: inView(hr),
        nextParaInView: inView(nr),
        name,
        wayBack,
        wayBackFull,
        left,
        readN,
        spreadPages,
      };
    });
    const listedNum = Number(listedPage.replace(/,/g, ''));
    must(atCh16.headingInView && atCh16.nextParaInView, `16 March 1884 must stand above its text, not alone on an empty opening: ${JSON.stringify(atCh16)}`);
    must(atCh16.spreadPages.includes(listedNum), `Contents listed page ${listedPage} for 16 March 1884, but jump landed on spread ${JSON.stringify(atCh16.spreadPages)} (${atCh16.readN})`);
    must((/1 March 1884/.test(atCh16.wayBackFull) && (/1 March 1884/.test(atCh16.wayBack) || /^Back to p\.\s*1\b/.test(atCh16.wayBack))) || /16 March 1884/.test(atCh16.name), `expected way-back or 16 March 1884 in foot, got ${JSON.stringify(atCh16)}`);
    const ch16Left = parseInt(atCh16.left, 10);
    must(Number.isFinite(ch16Left) && ch16Left > 0 && ch16Left < 60, `expected pages left in Chapter 16 (<60), got ${JSON.stringify(atCh16)}`);

    // After returning to the chapter directly at b1500 (no jump trail), the foot names the found chapter.
    await page.evaluate(() => { location.hash = '#library'; });
    await page.waitForSelector('.page.library', { timeout: 10000 });
    // A link to words is a visit, with its way back in the foot. Here b1500 is your own place, and you come to it anew.
    await page.evaluate(() => { window.AX.store.set('visiting', null); window.AX.store.set('place.w-single-long', { textId: 't-single-long-1', block: 't-single-long-1:b1500', at: 0, book: 0.75 }); location.hash = '#reader/t-single-long-1'; });
    await page.evaluate(() => window.AX.store.flush?.());
    await page.reload();   // a new start, with no way back left over from before
    await page.waitForFunction(() => Boolean(window.AX?.state?.page?.flow?.active?._chunksComplete) && /16 March 1884/.test(document.querySelector('.read-name')?.textContent || ''), null, { timeout: 15000 });

    // Stand on Chunk 1 (~page 19), record exact page & total, resize 1920 -> 1366x800 -> 1920, verify exact same page & total.
    await page.evaluate(async () => {
      await window.AX.state.page.flow.go('t-single-long-1', { block: 't-single-long-1:b90', at: 0 });
    });
    await page.waitForFunction(() => window.AX.state.page.flow.active._chunkIdx >= 1 && window.AX.state.page.flow.active._chunksComplete, null, { timeout: 15000 });
    await page.waitForTimeout(100);
    const before1920 = await page.evaluate(() => ({
      pages: window.AX.state.page.flow.active.pages,
      sheet: window.AX.state.page.flow.sheetIndex,
      readN: document.querySelector('.read-n')?.textContent?.trim() || '',
    }));

    await page.setViewportSize({ width: 1366, height: 800 });
    await page.waitForFunction(() => window.AX.state.page.flow.geo.W <= 1366 && Boolean(window.AX.state.page.flow.active?._chunksComplete), null, { timeout: 25000 });
    const total1366 = await page.evaluate(() => window.AX.state.page.flow.active.pages);
    must(total1366 > before1920.pages, `expected more pages at 1366x800 (${total1366}) than at 1920x1080 (${before1920.pages})`);

    await page.setViewportSize({ width: 1920, height: 1080 });
    await page.waitForFunction(() => window.AX.state.page.flow.geo.W >= 1800 && Boolean(window.AX.state.page.flow.active?._chunksComplete), null, { timeout: 15000 });
    await page.waitForTimeout(150);
    const after1920 = await page.evaluate(() => ({
      pages: window.AX.state.page.flow.active.pages,
      sheet: window.AX.state.page.flow.sheetIndex,
      readN: document.querySelector('.read-n')?.textContent?.trim() || '',
      approx: Boolean(document.querySelector('.read-n .read-approx')),
    }));
    must(after1920.pages === before1920.pages && after1920.sheet === before1920.sheet && after1920.readN === before1920.readN && !after1920.approx,
      `expected identical 1920x1080 page and count after resize round-trip: before=${JSON.stringify(before1920)}, after=${JSON.stringify(after1920)}`);

    // Leave to Library and come back: exact same page number and total.
    await page.evaluate(() => { location.hash = '#library'; });
    await page.waitForSelector('.page.library', { timeout: 10000 });
    await page.evaluate(() => { location.hash = '#reader/t-single-long-1'; });
    await page.waitForFunction(() => Boolean(window.AX?.state?.page?.flow?.active?._chunksComplete), null, { timeout: 15000 });
    await page.waitForTimeout(100);
    const afterReturn = await page.evaluate(() => ({
      pages: window.AX.state.page.flow.active.pages,
      sheet: window.AX.state.page.flow.sheetIndex,
      readN: document.querySelector('.read-n')?.textContent?.trim() || '',
    }));
    must(afterReturn.pages === before1920.pages && afterReturn.sheet === before1920.sheet && afterReturn.readN === before1920.readN,
      `expected identical page and count after leaving and returning: before=${JSON.stringify(before1920)}, after=${JSON.stringify(afterReturn)}`);

    // Margin note at b1502 appears, and switching Scroll <-> Pages works cleanly.
    await page.evaluate(async () => {
      await window.AX.state.page.flow.go('t-single-long-1', { block: 't-single-long-1:b1502', at: 0 });
    });
    await page.waitForFunction(() => window.AX.state.page.flow.active.blocks.has('t-single-long-1:b1502'), null, { timeout: 10000 });
    const noteCount = await page.evaluate(() => {
      const P = window.AX.state.page.flow.active;
      return [...P.items.right, ...P.items.left].filter((it) => it.block === 't-single-long-1:b1502' && it._shown).length;
    });
    must(noteCount === 1, `expected margin note at b1502, got ${noteCount}`);

    await page.evaluate(() => window.AX.state.page.flow.setType({ turned: false }));
    await page.waitForFunction(() => !window.AX.state.page.flow.active._chunked && window.AX.state.page.flow.active.blocks.size === 2000, null, { timeout: 15000 });
    await page.evaluate(() => window.AX.state.page.flow.setType({ turned: true }));
    await page.waitForFunction(() => Boolean(window.AX.state.page.flow.active._chunked) && window.AX.state.page.flow.active.blocks.size < 120, null, { timeout: 15000 });
  });

  await runner.check('a returning "back" sign (getter-only anchor) survives jumps, resizes, and turns across chunk cuts without page errors', async () => {
    const rCtx = await browser.newContext({ viewport: { width: 1920, height: 1080 } });
    await authenticateContext(rCtx, srv);
    const rPage = await rCtx.newPage();
    rPage.on('pageerror', (e) => pageErrors.push(e.message));
    await rPage.route('**/api/scholar/returns**', async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          items: [{
            annotationId: 'ann-return-1',
            work: { id: bookId, title: 'A Winter Chronicle of the Northern Soundings' },
            chapter: { n: 1, title: 'Section 1' },
            place: { route: `#reader/${textId}?at=${textId}:b4` },
            quote: 'Harbour lanterns cast steady arcs',
            note: 'Returning cross-reference note.',
            at: { blockId: `${textId}:b6`, words: [[0, 24]] },
          }],
        }),
      });
    });

    await rPage.goto(`${srv.baseUrl}/ui/index.html?theme=proof&light=night&nohint#reader/${textId}?from=start`, { waitUntil: 'load' });
    await rPage.waitForFunction(() => Boolean(window.AX?.state?.page?.flow?.active?._chunksComplete), null, { timeout: 30000 });
    // Wait for makeReturns (SETTLED = 900 ms) to attach the getter-only "back" sign in the margin.
    await rPage.waitForFunction(() => window.AX.state.page.flow.active.items.right.some((it) => it.kind === 'back'), null, { timeout: 10000 });
    const hasGetter = await rPage.evaluate(() => {
      const it = window.AX.state.page.flow.active.items.right.find((x) => x.kind === 'back');
      const d = it && Object.getOwnPropertyDescriptor(it, 'anchor');
      return Boolean(d && typeof d.get === 'function' && !d.set);
    });
    must(hasGetter, 'expected real returns.js item with getter-only anchor');

    // Jump inside the long chapter (across chunks), resize, and turn across a chunk cut.
    await rPage.evaluate(async () => {
      await window.AX.state.page.flow.go('t-single-long-1', { block: 't-single-long-1:b1500', at: 0 });
    });
    await rPage.waitForFunction(() => window.AX.state.page.flow.active._chunkIdx >= 10, null, { timeout: 10000 });
    await rPage.evaluate(async () => {
      await window.AX.state.page.flow.go('t-single-long-1', { block: 't-single-long-1:b3', at: 0 });
    });
    const lastSheet0 = await rPage.evaluate(() => window.AX.state.page.flow.active._chunkSheetEnd - 1);
    await rPage.evaluate(async (s) => {
      await window.AX.state.page.flow.go('t-single-long-1', { localPage: s * 2 + 1 });
    }, lastSheet0);
    await rPage.keyboard.press('ArrowRight');
    await rPage.waitForFunction(() => window.AX.state.page.flow.active._chunkIdx >= 1, null, { timeout: 10000 });

    await rPage.setViewportSize({ width: 1366, height: 800 });
    await rPage.waitForFunction(() => window.AX.state.page.flow.geo.W <= 1366 && Boolean(window.AX.state.page.flow.active?._chunksComplete), null, { timeout: 25000 });
    await rPage.setViewportSize({ width: 1920, height: 1080 });
    await rPage.waitForFunction(() => window.AX.state.page.flow.geo.W >= 1800 && Boolean(window.AX.state.page.flow.active?._chunksComplete), null, { timeout: 15000 });

    // Also jump back to b6 and trigger replaceBlock while the getter-only "back" sign is present.
    await rPage.evaluate(async () => {
      await window.AX.state.page.flow.go('t-single-long-1', { block: 't-single-long-1:b6', at: 0 });
      const P = window.AX.state.page.flow.active;
      window.AX.state.page.flow.replaceBlock(P, 't-single-long-1:b6');
    });
    await rCtx.close();
    must(pageErrors.length === 0, `page errors with returning sign: ${pageErrors.join('; ')}`);
  });

  await runner.check('continuous pointer movement over a mid-chapter open does not stall chunk completion or shift the page on resting', async () => {
    await putState('type', { size: 21, leading: 1.56, chars: 66, turned: true, edge: 'even' });
    await putState(`place.${bookId}`, { textId, block: `${textId}:b1000`, at: 0, book: 0.5 });

    const mCtx = await browser.newContext({ viewport: { width: 1920, height: 1080 } });
    await authenticateContext(mCtx, srv);
    const mPage = await mCtx.newPage();
    mPage.on('pageerror', (e) => pageErrors.push(e.message));

    await mPage.goto(`${srv.baseUrl}/ui/index.html?theme=proof&light=night&nohint#library`, { waitUntil: 'load' });
    await mPage.waitForSelector('.page.library .shelf', { timeout: 25000 });
    await mPage.waitForTimeout(200);
    await mPage.evaluate((id) => { location.hash = `#reader/${id}`; }, textId);
    await mPage.waitForFunction(() => {
      const col = document.querySelector('.book.turned.spread .column');
      const blk = col?.querySelector('.blk');
      if (!blk) return false;
      const r = blk.getBoundingClientRect();
      return r.width > 50 && r.height > 10 && getComputedStyle(col.closest('.book')).visibility !== 'hidden';
    }, null, { timeout: 15000 });

    const readLeftTop = () => mPage.evaluate(() => {
      const flow = window.AX.state.page.flow;
      const P = flow.active;
      const colRect = P.col.getBoundingClientRect();
      let firstBlock = null, firstTop = Infinity, firstWords = '';
      for (const el of P.col.querySelectorAll('.blk[data-b]')) {
        for (const r of el.getClientRects()) {
          if (r.width < 2 || r.height < 2) continue;
          if (r.right < colRect.left + 2 || r.left > colRect.left + colRect.width * 0.45) continue;
          if (r.bottom < colRect.top + 2 || r.top > colRect.bottom - 2) continue;
          if (r.top < firstTop) {
            firstTop = r.top;
            firstBlock = el.dataset.b;
            firstWords = (el.textContent || '').trim().slice(0, 60);
          }
        }
      }
      const range = document.caretRangeFromPoint?.(colRect.left + 12, colRect.top + 12);
      const topLine = range?.startContainer?.nodeType === 3
        ? (range.startContainer.textContent || '').slice(Math.max(0, range.startOffset - 4), range.startOffset + 40)
        : '';
      const readNEl = document.querySelector('.read-n');
      return {
        readN: readNEl?.textContent?.trim() || '',
        approx: Boolean(readNEl?.querySelector('.read-approx')),
        complete: Boolean(P._chunksComplete),
        headOnly: Boolean(P._chunkHeadOnly),
        sheet: flow.sheetIndex,
        firstBlock,
        firstWords,
        topLine,
      };
    });

    // Keep moving the pointer continuously over the page while turning six pages 600 ms apart.
    let moving = true;
    const moveStart = Date.now();
    const moveLoop = (async () => {
      let step = 0;
      while (moving) {
        const x = 520 + (step % 10) * 40;
        const y = 320 + ((step * 3) % 8) * 35;
        step++;
        await mPage.mouse.move(x, y).catch(() => {});
        await new Promise((r) => setTimeout(r, 80));
      }
    })();

    try {
      for (let i = 0; i < 6; i++) {
        await mPage.keyboard.press('ArrowRight');
        await new Promise((r) => setTimeout(r, 600));
      }
      const deadline = moveStart + (process.env.CI ? 10000 : 5000);
      let whileMoving = await readLeftTop();
      while ((!whileMoving.complete || whileMoving.approx || whileMoving.headOnly) && Date.now() < deadline) {
        await new Promise((r) => setTimeout(r, 120));
        whileMoving = await readLeftTop();
      }
      must(whileMoving.complete && !whileMoving.approx && !whileMoving.headOnly,
        `chapter did not reach exact count while pointer moved (${Date.now() - moveStart} ms): ${JSON.stringify(whileMoving)}`);

      moving = false;
      await moveLoop;

      // Capture exact state at the moment the pointer comes to rest, then rest for 3 seconds.
      const beforeRest = await readLeftTop();
      await mPage.waitForTimeout(3000);
      const afterRest = await readLeftTop();

      must(afterRest.readN === beforeRest.readN,
        `foot changed on resting pointer: before=${JSON.stringify(beforeRest)} after=${JSON.stringify(afterRest)}`);
      must(afterRest.sheet === beforeRest.sheet && afterRest.firstBlock === beforeRest.firstBlock && afterRest.firstWords === beforeRest.firstWords && afterRest.topLine === beforeRest.topLine,
        `text moved on resting pointer: before=${JSON.stringify(beforeRest)} after=${JSON.stringify(afterRest)}`);
    } finally {
      moving = false;
      await moveLoop;
      await mCtx.close();
    }
    must(pageErrors.length === 0, `page errors during moving-pointer check: ${pageErrors.join('; ')}`);
  });

  await ctx.close();
  must(pageErrors.length === 0, `page errors: ${pageErrors.join('; ')}`);
} finally {
  if (browser) await browser.close().catch(() => {});
  if (srv) await srv.stop(false).catch(() => {});
  fs.rmSync(tmp, { recursive: true, force: true });
}

runner.finish();
