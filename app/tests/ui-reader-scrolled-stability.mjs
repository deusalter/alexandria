// Stability suite for long scrolled chapters (2,000-paragraph chapter + two short following chapters):
// Covers the four review regressions (wheel-up after jumps at 1920x1080 & 1280x800, returning from
// Library and reload, Back from a search hit, and dragging the scrollbar to the very bottom into
// the following chapters), exact Go-to-page landing, 20 seeded random jumps with returns, and
// background band height measurement + persistence when banded.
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
  'By midwinter the sea-ice reached the inner buoy and the post boat was hauled onto the shingle above the boathouse slip, where oars, hemp coils, and painted buoys waited under tarred canvas.',
];

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'alex-scrolled-stab-'));
const bookId = 'w-stab', ch1Id = 't-stab-1', ch2Id = 't-stab-2', ch3Id = 't-stab-3';
const bookDir = path.join(tmp, 'books', bookId), textDir = path.join(bookDir, 'text');
fs.mkdirSync(textDir, { recursive: true });

const ch1Blocks = [];
for (let i = 1; i <= 2000; i++) {
  if (i === 1) {
    ch1Blocks.push({ id: `${ch1Id}:b1`, n: 1, kind: 'h', level: 1, text: 'A Winter Chronicle of the Northern Soundings' });
  } else if (i === 2) {
    ch1Blocks.push({ id: `${ch1Id}:b2`, n: 2, kind: 'h', level: 2, text: 'Chapter 1: The Harbour Lanterns' });
  } else if (i % 100 === 0) {
    const chNo = i / 100 + 1;
    ch1Blocks.push({ id: `${ch1Id}:b${i}`, n: i, kind: 'h', level: 2, text: `Chapter ${chNo}: The Reach Beyond Point ${chNo}` });
  } else if (i === 1750) {
    ch1Blocks.push({ id: `${ch1Id}:b1750`, n: 1750, kind: 'p', text: 'By the solstice the astrolabe of Skelligmore stood dry in its cedar chest while the barometer held steady at thirty inches.' });
  } else {
    const s1 = SENTENCES[(i * 3) % SENTENCES.length];
    const s2 = SENTENCES[(i * 5 + 1) % SENTENCES.length];
    const s3 = SENTENCES[(i * 7 + 2) % SENTENCES.length];
    const text = i % 5 === 0 ? `${s1} ${s2} ${s3.split(', ')[0]}.` : (i % 2 === 0 ? `${s1} ${s2.split(', ')[0]}.` : s1);
    const refs = (i === 6 || i === 1505) ? [{ at: 40, id: `${ch1Id}:fn${i}`, mark: String(i === 6 ? 1 : 2) }] : undefined;
    ch1Blocks.push({ id: `${ch1Id}:b${i}`, n: i, kind: 'p', text, ...(refs ? { refs } : {}) });
  }
}

const makeShortChapter = (id, title, heading, n = 24) => {
  const blocks = [{ id: `${id}:b1`, n: 1, kind: 'h', level: 2, text: heading }];
  for (let i = 2; i <= n; i++) {
    const s1 = SENTENCES[(i * 3 + title.length) % SENTENCES.length];
    const s2 = SENTENCES[(i * 5 + 2) % SENTENCES.length];
    blocks.push({ id: `${id}:b${i}`, n: i, kind: 'p', text: `${title} paragraph ${i}. ${s1} ${s2}` });
  }
  return { id, workId: bookId, title, label: title, blocks, footnotes: [] };
};

const ch2 = { ...makeShortChapter(ch2Id, 'Chapter 22: After the Gale', 'Chapter 22: After the Gale'), seq: 2 };
const ch3 = { ...makeShortChapter(ch3Id, 'Chapter 23: The Clear Morning', 'Chapter 23: The Clear Morning'), seq: 3 };

fs.writeFileSync(path.join(bookDir, 'meta.json'), JSON.stringify({
  id: bookId,
  title: 'A Winter Chronicle of the Northern Soundings',
  short: 'Winter Chronicle',
  author: 'Arthur Venn',
  authorSort: 'Venn, Arthur',
  year: 1894,
  kind: 'natural history',
  pages: 480,
  status: 'reading',
  progress: 0.01,
  acquired: '2026-01-10',
  spineColor: '#2B3BD9',
  chapters: [
    { id: ch1Id, file: '01-chapter.json', title: 'Section 1', seq: 1 },
    { id: ch2Id, file: '02-chapter.json', title: 'Chapter 22: After the Gale', seq: 2 },
    { id: ch3Id, file: '03-chapter.json', title: 'Chapter 23: The Clear Morning', seq: 3 },
  ],
}, null, 2));

fs.writeFileSync(path.join(textDir, '01-chapter.json'), JSON.stringify({
  id: ch1Id,
  workId: bookId,
  seq: 1,
  title: 'Section 1',
  label: 'Section 1',
  blocks: ch1Blocks,
  footnotes: [
    { id: `${ch1Id}:fn6`, mark: '1', block: `${ch1Id}:b6`, paragraphs: ['Recorded in the harbour master log for November 1893.'] },
    { id: `${ch1Id}:fn1505`, mark: '2', block: `${ch1Id}:b1505`, paragraphs: ['Compared against the Edinburgh refraction table of 1854.'] },
  ],
}));
fs.writeFileSync(path.join(textDir, '02-chapter.json'), JSON.stringify(ch2));
fs.writeFileSync(path.join(textDir, '03-chapter.json'), JSON.stringify(ch3));

const parseFoot = (s) => {
  const m = /(\d[\d,]*)\s+of\s+~?(\d[\d,]*)/.exec(String(s || ''));
  return m ? { page: Number(m[1].replace(/,/g, '')), total: Number(m[2].replace(/,/g, '')) } : { page: 0, total: 0 };
};

async function readView(page) {
  return page.evaluate(() => {
    const s = document.querySelector('.page-run');
    const sr = s.getBoundingClientRect();
    const flow = window.AX?.state?.page?.flow;
    const place = flow?.place?.() || null;
    const el = place?.block ? document.querySelector(`[data-block="${place.block}"]`) : null;
    const er = el?.getBoundingClientRect() || null;
    const footText = document.querySelector('.read-n')?.textContent?.trim() || '';
    const activeId = flow?.active?.id || '';
    return {
      activeId,
      block: place?.block || null,
      at: place?.at || 0,
      top: er ? Math.round((er.top - sr.top) * 10) / 10 : null,
      scrollTop: Math.round(s.scrollTop),
      scrollHeight: Math.round(s.scrollHeight),
      clientHeight: Math.round(s.clientHeight),
      footText,
    };
  });
}

async function waitScrollQuiet(page, maxMs = 450) {
  await page.evaluate((limit) => new Promise((resolve) => {
    const s = document.querySelector('.page-run');
    if (!s) return resolve();
    let last = s.scrollTop, same = 0, done = false;
    const start = performance.now();
    const finish = () => { if (!done) { done = true; s.removeEventListener('scrollend', onEnd); resolve(); } };
    const onEnd = () => requestAnimationFrame(() => requestAnimationFrame(finish));
    s.addEventListener('scrollend', onEnd, { once: true });
    const tick = () => {
      if (done) return;
      if (Math.abs(s.scrollTop - last) < 0.5) same++;
      else { last = s.scrollTop; same = 0; }
      if (same >= 5 || performance.now() - start >= limit) finish();
      else requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  }), maxMs);
}

async function gotoPage(page, num) {
  await page.keyboard.press('g');
  await page.waitForSelector('.goto-line:not([hidden]) .goto-input', { timeout: 5000 });
  await page.fill('.goto-line .goto-input', String(num));
  await page.keyboard.press('Enter');
  await page.waitForFunction(() => document.querySelector('.goto-line')?.hidden, null, { timeout: 5000 });
  await waitScrollQuiet(page, 400);
  await page.waitForTimeout(80);
}

async function wheelUpAndMeasure(page, delta) {
  const before = await page.evaluate(() => {
    const s = document.querySelector('.page-run');
    const sr = s.getBoundingClientRect();
    const flow = window.AX.state.page.flow;
    const place = flow.place();
    const el = place?.block ? document.querySelector(`[data-block="${place.block}"]`) : null;
    if (!el) return null;
    return {
      block: place.block,
      top: el.getBoundingClientRect().top,
      scrollTop: s.scrollTop,
      cx: Math.round(sr.left + sr.width * 0.5),
      cy: Math.round(sr.top + sr.height * 0.5),
    };
  });
  must(before, 'could not locate anchor block before wheel step');
  await page.mouse.move(before.cx, before.cy);
  await page.mouse.wheel(0, -delta);
  await waitScrollQuiet(page, 500);
  const after = await page.evaluate((block) => {
    const s = document.querySelector('.page-run');
    const el = document.querySelector(`[data-block="${block}"]`);
    return { top: el ? el.getBoundingClientRect().top : null, scrollTop: s.scrollTop };
  }, before.block);
  const expected = Math.min(delta, before.scrollTop);
  const movedWords = after.top != null ? after.top - before.top : NaN;
  const err = Math.abs(movedWords - expected);
  return { before, after, expected, movedWords: Math.round(movedWords), err: Math.round(err) };
}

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
  await putState(`place.${bookId}`, { textId: ch1Id, block: `${ch1Id}:b3`, at: 0, book: 0 });
  for (const bi of [4, 240, 1501]) {
    const b = ch1Blocks[bi];
    await fetch(`${srv.baseUrl}/api/annotations`, {
      method: 'POST',
      headers: { ...srv.headers, 'Content-Type': 'application/json' },
      body: JSON.stringify({ textId: ch1Id, block: b.id, start: 0, end: 36, quote: b.text.slice(0, 36), kind: 'note', note: `Margin note at paragraph ${bi + 1}.` }),
    });
  }

  browser = await launchBrowser();

  async function runViewportChecks({ label, width, height, theme, light, returnPage }) {
    await putState('theme', theme);
    await putState('light', light);
    await putState(`place.${bookId}`, { textId: ch1Id, block: `${ch1Id}:b3`, at: 0, book: 0 });
    const ctx = await browser.newContext({ viewport: { width, height } });
    await authenticateContext(ctx, srv);
    const page = await ctx.newPage();
    page.on('pageerror', (e) => pageErrors.push(`${label}: ${e.message}`));
    try {
      await page.goto(`${srv.baseUrl}/ui/index.html?theme=${theme}&light=${light}&nohint#reader/${ch1Id}`, { waitUntil: 'load' });
      await page.waitForFunction(() => {
        const blk = document.querySelector('.book.scrolled .column .blk');
        return blk && blk.getBoundingClientRect().height > 10 && Boolean(document.querySelector('.read-n')?.textContent?.trim());
      }, null, { timeout: 20000 });
      await page.waitForTimeout(250);

      // Case 1: Go to pages [200, 330, 110, 260, 400] (clamped safely inside chapter 1),
      // verify exact page landed, then wheel UP 8x500 + 8x700 (= 80 steps). 0 of 80 wrong!
      const v0 = await readView(page);
      const { total } = parseFoot(v0.footText);
      const jumpPages = [200, 330, 110, 260, 400].map((p) => Math.max(25, Math.min(total - 25, p)));
      const wrongSteps = [];
      const pageMismatch = [];
      for (const jp of jumpPages) {
        await gotoPage(page, jp);
        const landed = await readView(page);
        const landedPg = parseFoot(landed.footText).page;
        if (Math.abs(landedPg - jp) > 0) pageMismatch.push({ asked: jp, got: landedPg, foot: landed.footText });
        for (const step of [500, 500, 500, 500, 500, 500, 500, 500, 700, 700, 700, 700, 700, 700, 700, 700]) {
          const r = await wheelUpAndMeasure(page, step);
          if (r.err > 30) wrongSteps.push({ jump: jp, step, expected: r.expected, moved: r.movedWords, err: r.err });
        }
      }
      must(wrongSteps.length === 0, `${label}: ${wrongSteps.length} of 80 wheel-up steps wrong: ${JSON.stringify(wrongSteps.slice(0, 8))}`);
      must(pageMismatch.length === 0, `${label}: Go to page landed on wrong page number: ${JSON.stringify(pageMismatch)}`);

      // Case 2: Go to returnPage (360 at 1920 / 251 at 1280), scroll a little, open Library, return, then reload.
      const rp = Math.max(30, Math.min(total - 30, returnPage));
      await gotoPage(page, rp);
      const srMid = await page.evaluate(() => {
        const s = document.querySelector('.page-run').getBoundingClientRect();
        return { cx: Math.round(s.left + s.width * 0.5), cy: Math.round(s.top + s.height * 0.5) };
      });
      await page.mouse.move(srMid.cx, srMid.cy);
      await page.mouse.wheel(0, 320);
      await waitScrollQuiet(page, 400);
      await page.waitForTimeout(260);
      const beforeLeave = await readView(page);
      const beforeLeavePg = parseFoot(beforeLeave.footText).page;

      // Navigate to Library and return.
      await page.evaluate(() => { location.hash = '#library'; });
      await page.waitForSelector('.page.library .shelf', { timeout: 15000 });
      await page.waitForTimeout(150);
      await page.evaluate((id) => { location.hash = `#reader/${id}`; }, ch1Id);
      await page.waitForFunction(() => document.querySelector('.book.scrolled .column .blk')?.getBoundingClientRect().height > 10, null, { timeout: 15000 });
      await page.waitForTimeout(300);

      const afterLib = await page.evaluate((blk) => {
        const s = document.querySelector('.page-run');
        const sr = s.getBoundingClientRect();
        const el = document.querySelector(`[data-block="${blk}"]`);
        return {
          blockTop: el ? Math.round((el.getBoundingClientRect().top - sr.top) * 10) / 10 : null,
          curBlock: window.AX.state.page.flow.place()?.block || null,
          footText: document.querySelector('.read-n')?.textContent?.trim() || '',
        };
      }, beforeLeave.block);
      const libDrift = afterLib.blockTop != null && beforeLeave.top != null ? Math.abs(afterLib.blockTop - beforeLeave.top) : 9999;
      must(libDrift <= 45, `${label}: returning from Library drifted by ${libDrift} px (was ${beforeLeave.block}@${beforeLeave.top}, now ${afterLib.curBlock}, target@${afterLib.blockTop}, foot ${afterLib.footText} vs ${beforeLeave.footText})`);
      must(Math.abs(parseFoot(afterLib.footText).page - beforeLeavePg) <= 1, `${label}: returning from Library changed page (${afterLib.footText} vs ${beforeLeave.footText})`);

      // Reload keeps the exact same line too.
      await page.reload({ waitUntil: 'load' });
      await page.waitForFunction(() => document.querySelector('.book.scrolled .column .blk')?.getBoundingClientRect().height > 10, null, { timeout: 20000 });
      await page.waitForTimeout(350);
      const afterReload = await page.evaluate((blk) => {
        const s = document.querySelector('.page-run');
        const sr = s.getBoundingClientRect();
        const el = document.querySelector(`[data-block="${blk}"]`);
        return {
          blockTop: el ? Math.round((el.getBoundingClientRect().top - sr.top) * 10) / 10 : null,
          curBlock: window.AX.state.page.flow.place()?.block || null,
          footText: document.querySelector('.read-n')?.textContent?.trim() || '',
        };
      }, beforeLeave.block);
      const reloadDrift = afterReload.blockTop != null && beforeLeave.top != null ? Math.abs(afterReload.blockTop - beforeLeave.top) : 9999;
      must(reloadDrift <= 60, `${label}: reload drifted by ${reloadDrift} px (was ${beforeLeave.block}@${beforeLeave.top}, now ${afterReload.curBlock}, target@${afterReload.blockTop}, foot ${afterReload.footText} vs ${beforeLeave.footText})`);
      must(Math.abs(parseFoot(afterReload.footText).page - beforeLeavePg) <= 1, `${label}: reload changed page (${afterReload.footText} vs ${beforeLeave.footText})`);

      return { page, ctx, total };
    } catch (e) {
      await ctx.close();
      throw e;
    }
  }

  await runner.check('1920x1080 Proof night: 0/80 wheel-up errors, exact Library return & reload, Back from search hit, scrollbar bottom into next chapters, and 20 random jumps with returns', async () => {
    const { page, ctx, total } = await runViewportChecks({ label: '1920x1080 Proof night', width: 1920, height: 1080, theme: 'proof', light: 'night', returnPage: 360 });
    try {
      // Case 3: From page 40, search far on ("Skelligmore"), open hit, press Back -> exact same line & page 40.
      await gotoPage(page, 40);
      await page.waitForTimeout(260);
      const at40 = await readView(page);
      must(parseFoot(at40.footText).page === 40, `expected page 40 before search, got ${at40.footText}`);
      await page.keyboard.press('Alt+f');
      await page.waitForSelector('.page-panel:not([hidden]) input', { timeout: 5000 });
      await page.fill('.page-panel input', 'Skelligmore');
      await page.waitForSelector('.page-panel .pp-row.words', { timeout: 8000 });
      await page.click('.page-panel .pp-row.words');
      await page.waitForFunction(() => {
        const el = document.querySelector('[data-block="t-stab-1:b1750"]');
        if (!el) return false;
        const r = el.getBoundingClientRect();
        return r.top >= -100 && r.bottom <= window.innerHeight + 100;
      }, null, { timeout: 10000 });
      await page.keyboard.press('Escape');
      await page.waitForSelector('.way-back', { timeout: 5000 });
      await page.click('.way-back');
      await waitScrollQuiet(page, 400);
      await page.waitForTimeout(250);
      const back40 = await page.evaluate((blk) => {
        const s = document.querySelector('.page-run');
        const sr = s.getBoundingClientRect();
        const el = document.querySelector(`[data-block="${blk}"]`);
        return {
          blockTop: el ? Math.round((el.getBoundingClientRect().top - sr.top) * 10) / 10 : null,
          curBlock: window.AX.state.page.flow.place()?.block || null,
          footText: document.querySelector('.read-n')?.textContent?.trim() || '',
        };
      }, at40.block);
      const backDrift = back40.blockTop != null && at40.top != null ? Math.abs(back40.blockTop - at40.top) : 9999;
      must(backDrift <= 45, `Back from search hit drifted by ${backDrift} px (was ${at40.block}@${at40.top}, now ${back40.curBlock}, target@${back40.blockTop}, foot ${back40.footText})`);
      must(parseFoot(back40.footText).page === 40, `Back from search hit changed page: ${back40.footText}`);

      // Case 4: Go to page 400, drag scrollbar to the very end -> words on screen (never empty) and continues into Chapters 2 & 3.
      await gotoPage(page, Math.min(total - 20, 400));
      await page.evaluate(() => {
        const s = document.querySelector('.page-run');
        s.scrollTop = s.scrollHeight;
      });
      await waitScrollQuiet(page, 450);
      await page.waitForTimeout(300);
      const atBottom = await page.evaluate(() => {
        const s = document.querySelector('.page-run');
        const sr = s.getBoundingClientRect();
        const visBlocks = [...document.querySelectorAll('.book [data-block]')].filter((el) => {
          const r = el.getBoundingClientRect();
          return r.height > 4 && r.bottom > sr.top + 4 && r.top < sr.bottom - 4;
        });
        const chapters = [...document.querySelectorAll('.book')].map((b) => ({
          id: b.dataset.text,
          top: Math.round(b.getBoundingClientRect().top - sr.top),
          bot: Math.round(b.getBoundingClientRect().bottom - sr.top),
        }));
        return {
          visCount: visBlocks.length,
          sampleText: visBlocks.slice(0, 2).map((el) => el.textContent.slice(0, 40)),
          chapters,
          activeId: window.AX.state.page.flow.active?.id || '',
        };
      });
      must(atBottom.visCount >= 2, `dragging scrollbar to bottom left empty screen: ${JSON.stringify(atBottom)}`);

      // Wheel down further to make sure Chapters 2 and 3 mount and show on screen cleanly.
      const mid = await page.evaluate(() => {
        const r = document.querySelector('.page-run').getBoundingClientRect();
        return { cx: Math.round(r.left + r.width * 0.5), cy: Math.round(r.top + r.height * 0.5) };
      });
      await page.mouse.move(mid.cx, mid.cy);
      for (let k = 0; k < 12; k++) {
        const hasCh3 = await page.evaluate((id3) => {
          const p = document.querySelector(`.book[data-text="${id3}"]`);
          const s = document.querySelector('.page-run').getBoundingClientRect();
          if (!p) return false;
          const r = p.getBoundingClientRect();
          return r.top < s.bottom - 20 && r.bottom > s.top + 20;
        }, ch3Id);
        if (hasCh3) break;
        await page.mouse.wheel(0, 700);
        await waitScrollQuiet(page, 350);
      }
      const reachedCh3 = await page.evaluate(([id2, id3]) => {
        const s = document.querySelector('.page-run').getBoundingClientRect();
        const vis = [...document.querySelectorAll('.book [data-block]')].filter((el) => {
          const r = el.getBoundingClientRect();
          return r.height > 4 && r.bottom > s.top + 4 && r.top < s.bottom - 4;
        });
        return {
          hasCh2: Boolean(document.querySelector(`.book[data-text="${id2}"]`)),
          hasCh3: Boolean(document.querySelector(`.book[data-text="${id3}"]`)),
          visCount: vis.length,
          activeId: window.AX.state.page.flow.active?.id || '',
        };
      }, [ch2Id, ch3Id]);
      must(reachedCh3.hasCh2 && reachedCh3.hasCh3 && reachedCh3.visCount >= 2, `next chapters did not come after bottom drag: ${JSON.stringify(reachedCh3)}`);

      // Case 5: 20 seeded random jumps with returns across the long chapter.
      let seed = 20260401;
      const nextRand = () => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return seed / 4294967296; };
      await gotoPage(page, 50);
      for (let i = 0; i < 20; i++) {
        // Clear any leftover way-back stack before recording origin for this hop.
        while (await page.locator('.way-back').count()) {
          await page.click('.way-back');
          await waitScrollQuiet(page, 300);
        }
        const originPage = Math.max(10, Math.min(total - 25, Math.floor(nextRand() * (total - 35)) + 10));
        await gotoPage(page, originPage);
        // Wheel a little off the exact Go-to-page stop on half of the hops.
        if (i % 2 === 0) {
          await page.mouse.move(mid.cx, mid.cy);
          await page.mouse.wheel(0, i % 4 === 0 ? 280 : -280);
          await waitScrollQuiet(page, 350);
        }
        await page.waitForTimeout(160);
        const origin = await readView(page);
        let destPage = Math.max(10, Math.min(total - 25, Math.floor(nextRand() * (total - 35)) + 10));
        if (Math.abs(destPage - originPage) < 30) destPage = originPage > total / 2 ? originPage - 80 : originPage + 80;
        await gotoPage(page, destPage);
        const landed = await readView(page);
        must(parseFoot(landed.footText).page === destPage, `random hop ${i}: Go to page ${destPage} landed on ${landed.footText}`);
        // Return via way-back (alternating with Library round-trip every 5th hop).
        if (i % 5 === 4) {
          await page.evaluate(() => { location.hash = '#library'; });
          await page.waitForSelector('.page.library .shelf', { timeout: 15000 });
          await page.evaluate((id) => { location.hash = `#reader/${id}`; }, ch1Id);
          await page.waitForFunction(() => document.querySelector('.book.scrolled .column .blk')?.getBoundingClientRect().height > 10, null, { timeout: 15000 });
          await page.waitForTimeout(220);
          const backDest = await page.evaluate((blk) => {
            const sr = document.querySelector('.page-run').getBoundingClientRect();
            const el = document.querySelector(`[data-block="${blk}"]`);
            return el ? Math.round((el.getBoundingClientRect().top - sr.top) * 10) / 10 : null;
          }, landed.block);
          const d = backDest != null && landed.top != null ? Math.abs(backDest - landed.top) : 9999;
          must(d <= 45, `random hop ${i}: Library return drifted by ${d} px (${landed.block}@${landed.top} -> ${backDest})`);
        } else {
          await page.waitForSelector('.way-back', { timeout: 5000 });
          await page.click('.way-back');
          await waitScrollQuiet(page, 400);
          await page.waitForTimeout(160);
          const backOrigin = await page.evaluate((blk) => {
            const sr = document.querySelector('.page-run').getBoundingClientRect();
            const el = document.querySelector(`[data-block="${blk}"]`);
            return el ? Math.round((el.getBoundingClientRect().top - sr.top) * 10) / 10 : null;
          }, origin.block);
          const d = backOrigin != null && origin.top != null ? Math.abs(backOrigin - origin.top) : 9999;
          must(d <= 45, `random hop ${i}: way-back drifted by ${d} px (${origin.block}@${origin.top} -> ${backOrigin})`);
        }
      }

      // If banded long-scroll is active, verify all bands finish measuring in quiet moments and hydrate on reload.
      const isBanded = await page.evaluate(() => Boolean(window.AX?.state?.page?.flow?.active?._scrollLazy));
      if (isBanded) {
        await page.waitForFunction(() => Boolean(window.AX?.state?.page?.flow?.active?._bandsComplete), null, { timeout: 20000 });
        await page.waitForTimeout(250);
        await page.reload({ waitUntil: 'load' });
        await page.waitForFunction(() => Boolean(window.AX?.state?.page?.flow?.active?._scrollLazy), null, { timeout: 15000 });
        const hydrated = await page.evaluate(() => Boolean(window.AX?.state?.page?.flow?.active?._bandsComplete));
        must(hydrated, 'expected band heights to hydrate immediately from cache on reload');
      }
    } finally {
      await ctx.close();
    }
  });

  await runner.check('1280x800 Mordant day: 0/80 wheel-up errors, exact Library return and reload', async () => {
    const { ctx } = await runViewportChecks({ label: '1280x800 Mordant day', width: 1280, height: 800, theme: 'mordant', light: 'day', returnPage: 251 });
    await ctx.close();
  });

  must(pageErrors.length === 0, `page errors: ${pageErrors.join('; ')}`);
} finally {
  if (browser) await browser.close().catch(() => {});
  if (srv) await srv.stop(false).catch(() => {});
  fs.rmSync(tmp, { recursive: true, force: true });
}

runner.finish();
