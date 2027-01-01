// Unopened book page estimates: structural model (body chars, paragraphs, verse, headings, pictures),
// cross-book calibration at the same setting, quiet background sampling without jumping while visible,
// accuracy within 3% across all ten classics at normal and type 20 (1920 wide, Pages and Scroll),
// and total stability once a book has been counted at a setting.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { addStarter, listStarters } from '../server/starters.mjs';
import { authenticateContext, createRunner, launchBrowser, patient, startRealServer } from './ui-harness.mjs';
import {
  configureCounts,
  countKey,
  createBookPageModel,
  estimateWorkChapters,
  recordQuietSample,
} from '../ui/js/places/book-pages-count.js';
import { createPageModel } from '../ui/reader/book-pages.js';

const runner = createRunner();
const pageErrors = [];

// ---- 1. Pure structural & calibration unit checks ----
await runner.check('verse, headings, and pictures raise the estimate over equal-length prose, and footnotes do not inflate it', () => {
  const prevCounts = globalThis.ALEXANDRIA_PAGE_COUNTS;
  globalThis.ALEXANDRIA_PAGE_COUNTS = [];
  try {
    configureCounts(
      () => [1920, 1080, 1, 20, 1.56, 66, 'even', '', 'proof', false, false],
      null,
      () => ({ avgRatio: 0.455, macLights: false, works: [] }),
    );
    const makeWork = (id, chChars, shape) => ({
      id,
      fingerprint: id,
      toc: [{ textId: `${id}-1`, label: 'Chapter 1', chars: chChars }],
      pageShape: [shape],
    });
    const prose = createBookPageModel(makeWork('w-u-prose', 40000, [40000, 40]));
    const footnoted = createBookPageModel(makeWork('w-u-fn', 55000, [40000, 40]));
    const verse = createBookPageModel(makeWork('w-u-verse', 40000, [0, 0, 320, 960, 40, 10]));
    const headed = createBookPageModel(makeWork('w-u-head', 40000, [40000, 40, 0, 0, 0, 0, 35, 0]));
    const illustrated = createBookPageModel(makeWork('w-u-pic', 40000, [40000, 40, 0, 0, 0, 0, 0, 12]));

    assert.equal(footnoted.total, prose.total, `footnotes should not inflate body estimate (${footnoted.total} vs ${prose.total})`);
    assert.ok(verse.total > prose.total * 1.4, `verse (${verse.total}) should exceed equal-char prose (${prose.total})`);
    assert.ok(headed.total > prose.total + 2, `headings (${headed.total}) should raise estimate over prose (${prose.total})`);
    assert.ok(illustrated.total >= prose.total + 5, `pictures (${illustrated.total}) should raise estimate over prose (${prose.total})`);
  } finally {
    globalThis.ALEXANDRIA_PAGE_COUNTS = prevCounts;
  }
});

await runner.check('counted peer books calibrate unopened books at the same setting, and quiet samples refine without claiming certainty', () => {
  const prevCounts = globalThis.ALEXANDRIA_PAGE_COUNTS;
  try {
    const peer = {
      id: 'w-u-peer',
      fingerprint: 'peer',
      toc: Array.from({ length: 10 }, (_, i) => ({ textId: `p-${i}`, label: `Ch ${i + 1}`, chars: 20000 })),
      pageShape: Array.from({ length: 10 }, () => [20000, 25]),
    };
    const unopened = {
      id: 'w-u-fresh',
      fingerprint: 'fresh',
      toc: Array.from({ length: 10 }, (_, i) => ({ textId: `f-${i}`, label: `Ch ${i + 1}`, chars: 20000 })),
      pageShape: Array.from({ length: 10 }, () => [20000, 25]),
    };
    let curSize = 20;
    configureCounts(
      () => [1920, 1080, 1, curSize, 1.56, 66, 'even', '', 'proof', false, curSize !== 20],
      null,
      () => ({ avgRatio: 0.455, macLights: false, works: [peer, unopened] }),
    );
    globalThis.ALEXANDRIA_PAGE_COUNTS = [];
    const baseEst = createBookPageModel(unopened).total;

    // Peer book was counted 15% longer at this exact setting (e.g. wider typeface).
    const peerExact = estimateWorkChapters(peer).map(n => Math.max(1, Math.round(n * 1.15)));
    globalThis.ALEXANDRIA_PAGE_COUNTS = [{
      id: peer.id,
      key: countKey(peer),
      layout: 'sp:614x840:225:350:even::10:200000',
      pages: peerExact,
      exact: peerExact,
    }];
    const calibrated = createBookPageModel(unopened);
    assert.equal(calibrated.complete, false, 'peer-calibrated unopened book remains an estimate');
    assert.ok(calibrated.total > baseEst * 1.08, `peer calibration should move estimate toward peer (${baseEst} -> ${calibrated.total})`);

    // Different setting (size 22) must NOT reuse size 20's peer calibration.
    curSize = 22;
    const at22NoPeer = createBookPageModel(unopened).total;
    recordQuietSample(unopened, new Map([[0, 22], [4, 22], [8, 22]]));
    const at22Sampled = createBookPageModel(unopened);
    assert.equal(at22Sampled.complete, false, 'quiet-sampled book remains an estimate');
    assert.ok(at22Sampled.total !== at22NoPeer, `quiet sample should refine estimate (${at22NoPeer} -> ${at22Sampled.total})`);
  } finally {
    globalThis.ALEXANDRIA_PAGE_COUNTS = prevCounts;
  }
});

await runner.check('createPageModel never squeezes a measured chapter and sums measured chapters plus estimates for the rest', () => {
  const chs = Array.from({ length: 10 }, (_, i) => ({ id: `c-${i}`, chars: 6000 }));
  const m = createPageModel(chs, { geoCpp: 1000 });
  m.reset({ cpp: 1000, cached: [6, 6, 6, 6, 6, 6, 6, 6, 6, 8] });
  assert.equal(m.total, 62);
  // Walking through all chapters when the live Reader lays out 8 pages each updates each chapter cleanly without squeezing others.
  m.record(0, 8, 'open');
  assert.equal(m.chapterPages(0), 8, 'chapter 0 keeps its live 8 pages');
  assert.equal(m.total, 64, 'total is 8 + remaining 56');
  for (let i = 1; i < 10; i++) {
    const prevEnd = m.chapterStart(i - 1) + m.chapterPages(i - 1) - 1;
    m.record(i, 8, 'step-forward');
    assert.equal(m.chapterPages(i), 8, `chapter ${i} keeps its live 8 pages`);
    assert.equal(m.chapterStart(i), prevEnd + 1, `chapter ${i} opens strictly at previous end + 1`);
  }
  assert.equal(m.total, 80, 'total arrives cleanly at 80');
  assert.equal(m.certain, true, 'certainty stays true');
});

// ---- 2. Live ten-classics accuracy + picture book + no-jump + stability checks ----
const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'alex-page-est-'));
let srv = null, browser = null;
try {
  const starters = await listStarters(tmpDir);
  for (const s of starters) await addStarter(tmpDir, s.name);

  // Seed a synthetic picture book: 10 chapters of 18 blocks, six tall pictures (600x900) each.
  {
    const bookDir = path.join(tmpDir, 'books', 'w-plates');
    const textDir = path.join(bookDir, 'text');
    const assetDir = path.join(bookDir, 'assets');
    await fs.mkdir(textDir, { recursive: true });
    await fs.mkdir(assetDir, { recursive: true });
    await fs.writeFile(path.join(assetDir, 'plate.svg'),
      '<svg xmlns="http://www.w3.org/2000/svg" width="600" height="900" viewBox="0 0 600 900"><rect width="600" height="900" fill="#8b9a9c"/><rect x="40" y="40" width="520" height="820" fill="none" stroke="#223" stroke-width="6"/></svg>\n');
    const paraText = (ch, n) => `Along the northern seawall in plate chapter ${ch}, paragraph ${n}, the tide moved steadily past the granite steps and the harbour lanterns stayed lit until dawn broke over the shoals. `.repeat(2).trim();
    const textIds = [];
    const toc = [];
    for (let c = 1; c <= 10; c++) {
      const textId = `t-plates-${c}`;
      textIds.push(textId);
      const blocks = [];
      let picNo = 0;
      for (let b = 1; b <= 18; b++) {
        if (b % 3 === 0) {
          picNo++;
          blocks.push({
            id: `${textId}:${b}`,
            n: b,
            kind: 'image',
            src: 'assets/plate.svg',
            width: 600,
            height: 900,
            alt: `Coastal plate ${c}.${picNo}`,
            caption: `Plate ${c}.${picNo}: North headland at low water.`,
          });
        } else {
          blocks.push({ id: `${textId}:${b}`, n: b, kind: 'p', text: paraText(c, b) });
        }
      }
      const chars = blocks.reduce((s, x) => s + (x.text ? x.text.length : 0), 0);
      const words = blocks.reduce((s, x) => s + (x.text ? x.text.split(/\s+/).filter(Boolean).length : 0), 0);
      toc.push({ label: `Plate ${c}`, textId, depth: 0, chars });
      await fs.writeFile(path.join(textDir, `${String(c).padStart(3, '0')}.json`), JSON.stringify({
        id: textId,
        workId: 'w-plates',
        label: `Plate ${c}`,
        title: `Survey of Reach ${c}`,
        form: 'prose',
        words,
        chars,
        blocks,
        footnotes: [],
      }, null, 2) + '\n');
    }
    await fs.writeFile(path.join(bookDir, 'meta.json'), JSON.stringify({
      id: 'w-plates',
      title: 'Plates of the Coast',
      short: 'Plates of the Coast',
      author: 'H. M. Lind',
      kind: 'essay',
      language: 'English',
      textIds,
      toc,
    }, null, 2) + '\n');
  }

  srv = await startRealServer({ archiveDir: tmpDir, keepArchive: true });
  for (const end = Date.now() + 60000; (await (await fetch(`${srv.baseUrl}/api/health`, { headers: srv.headers })).json()).indexing;) {
    if (Date.now() >= end) throw new Error('indexing timed out');
    await new Promise(r => setTimeout(r, 100));
  }
  const putState = (key, value) => fetch(`${srv.baseUrl}/api/state`, {
    method: 'PUT',
    headers: { ...srv.headers, 'Content-Type': 'application/json' },
    body: JSON.stringify({ key, value }),
  });
  await putState('theme', 'proof');
  await putState('light', 'night');
  await putState('nav', 'left');
  await putState('rail.folded', true);

  browser = await launchBrowser();

  const clearPageCounts = async (page) => {
    await fs.rm(path.join(tmpDir, '.alexandria', 'book-pages.json'), { force: true }).catch(() => {});
    await page.evaluate(() => { window.ALEXANDRIA_PAGE_COUNTS = []; });
  };

  async function measureTen({ label, theme = 'proof', light = 'night', typeSetting, defaultTurned, verifyOtherModeIds }) {
    await putState('theme', theme);
    await putState('light', light);
    await putState('type', { leading: 1.56, chars: 66, edge: 'even', turned: defaultTurned, ...typeSetting });
    const ctx = await browser.newContext({ viewport: { width: 1920, height: 1080 }, reducedMotion: 'reduce' });
    await authenticateContext(ctx, srv);
    const page = await ctx.newPage();
    page.setDefaultTimeout(patient(20000));
    page.on('pageerror', e => pageErrors.push(e.message));
    try {
      await page.goto(`${srv.baseUrl}/ui/index.html?theme=${theme}&light=${light}&nohint#library`, { waitUntil: 'load' });
      await page.waitForSelector('.page.library .shelf [role=option]');
      await page.evaluate(() => document.fonts.ready);
      await clearPageCounts(page);

      // Snapshot cold unopened estimates for ALL ten classics BEFORE opening any book at this setting.
      const { cold, boxInfo } = await page.evaluate(async () => {
        await import('/ui/js/book-pages-browser.js');
        const { createBookPageModel, pageBoxOf } = await import('/ui/js/places/book-pages-count.js');
        const list = window.ALEXANDRIA.works.filter(w => !w.guide && w.id !== 'w-plates');
        const box = pageBoxOf(list[0]);
        return {
          boxInfo: { read: box.read, line: box.line, linesPerPage: box.linesPerPage, cpl: +box.cpl.toFixed(1), avgRatio: +box.avgRatio.toFixed(3), close: +box.close.toFixed(3) },
          cold: list.map(w => {
            const pm = createBookPageModel(w);
            return {
              id: w.id,
              title: w.short || w.title,
              firstCh: pm.chapters[0]?.id || '',
              est: pm.total,
              complete: pm.complete,
            };
          }),
        };
      });
      assert.equal(cold.length, 10, `expected 10 classics, got ${cold.length}`);

      const rows = [];
      let peerCalEst = null;
      for (let i = 0; i < cold.length; i++) {
        const b = cold[i];
        // After the first book is counted, also capture the peer-calibrated unopened estimate for the remaining books.
        const preOpenEst = i === 0 ? b.est : await page.evaluate(async (id) => {
          const { createBookPageModel } = await import('/ui/js/places/book-pages-count.js');
          return createBookPageModel(window.ALEXANDRIA.get(id)).total;
        }, b.id);

        await page.evaluate((chId) => { location.hash = '#reader/' + chId; }, b.firstCh);
        await page.waitForFunction((chId) => window.AX?.state?.page?.id === chId && window.AX.state.page.bookPages?.complete, b.firstCh, { timeout: 35000 });
        const actual = await page.evaluate(() => window.AX.state.page.bookPages.total);

        let otherModeActual = actual;
        if (verifyOtherModeIds.includes(b.id)) {
          const wantTurned = !defaultTurned;
          const btnName = wantTurned ? 'Pages' : 'Scroll';
          const footBtn = page.locator(`.read-foot button:text-is("${btnName}")`);
          if (await footBtn.count()) {
            await footBtn.click();
          } else {
            await page.evaluate((turned) => {
              const t = window.AX.store.get('type', {});
              window.AX.store.set('type', { ...t, turned });
            }, wantTurned);
            await page.evaluate((chId) => { location.hash = '#library'; }, b.firstCh);
            await page.waitForSelector('.page.library');
            await page.evaluate((chId) => { location.hash = '#reader/' + chId; }, b.firstCh);
          }
          await page.waitForFunction((chId) => window.AX?.state?.page?.id === chId && window.AX.state.page.bookPages?.complete, b.firstCh, { timeout: 25000 });
          otherModeActual = await page.evaluate(() => window.AX.state.page.bookPages.total);
          assert.equal(otherModeActual, actual, `${label} ${b.title}: Pages vs Scroll disagreed (${actual} vs ${otherModeActual})`);
          // Restore default mode for next book
          await page.evaluate((turned) => {
            const t = window.AX.store.get('type', {});
            window.AX.store.set('type', { ...t, turned });
          }, defaultTurned);
        }

        const coldPct = ((b.est - actual) / actual) * 100;
        const calPct = ((preOpenEst - actual) / actual) * 100;
        rows.push({ title: b.title, cold: b.est, cal: preOpenEst, actual, coldPct, calPct });
        if (i === 1) peerCalEst = preOpenEst;
      }

      console.log(`\n[${label}] ${JSON.stringify(boxInfo)}`);
      for (const r of rows) {
        console.log(`  ${r.title.padEnd(24)} cold=${String(r.cold).padStart(4)} (${(r.coldPct >= 0 ? '+' : '') + r.coldPct.toFixed(2)}%)  cal=${String(r.cal).padStart(4)} (${(r.calPct >= 0 ? '+' : '') + r.calPct.toFixed(2)}%)  actual=${String(r.actual).padStart(4)}`);
      }
      const bad = rows.filter(r => Math.abs(r.coldPct) > 3 || Math.abs(r.calPct) > 3);
      assert.equal(bad.length, 0, `${label}: outside 3% tolerance:\n` + bad.map(r => `  ${r.title}: cold=${r.cold} (${r.coldPct.toFixed(2)}%), cal=${r.cal} (${r.calPct.toFixed(2)}%), actual=${r.actual}`).join('\n'));
      assert.ok(peerCalEst > 0, 'peer calibration ran');
    } finally {
      await ctx.close();
    }
  }

  await runner.check('never jumps the displayed page count while you look at an unopened book card during quiet sampling', async () => {
    await putState('type', { size: 20, leading: 1.56, chars: 66, edge: 'even', turned: true });
    await fs.rm(path.join(tmpDir, '.alexandria', 'book-pages.json'), { force: true }).catch(() => {});
    const ctx = await browser.newContext({ viewport: { width: 1920, height: 1080 }, reducedMotion: 'reduce' });
    await authenticateContext(ctx, srv);
    const page = await ctx.newPage();
    page.on('pageerror', e => pageErrors.push(e.message));
    try {
      await page.goto(`${srv.baseUrl}/ui/index.html?theme=proof&light=night&nohint#library/w-moby-dick`, { waitUntil: 'load' });
      await page.waitForSelector('.lib-flap:not([hidden]) .lib-flap-facts');
      await page.evaluate(() => document.fonts.ready);
      const initialFacts = await page.locator('.lib-flap-facts').innerText();
      assert.match(initialFacts, /~[\d,]+\s+pages/, `expected initial estimate on card: ${initialFacts}`);
      // Wait past quiet sample delay (1400ms + fetch + idle measure) and verify the displayed card never jumps.
      await page.waitForTimeout(2600);
      const afterFacts = await page.locator('.lib-flap-facts').innerText();
      assert.equal(afterFacts, initialFacts, `card jumped while looking at it: "${initialFacts}" -> "${afterFacts}"`);
    } finally {
      await ctx.close();
    }
  });

  await runner.check('ten classics within 3% at 1920 wide normal setting (Pages and Scroll, Proof)', async () => {
    await measureTen({
      label: '1920x1080 normal Proof (Pages + Scroll)',
      theme: 'proof',
      light: 'night',
      typeSetting: { size: 20, ownSize: false },
      defaultTurned: true,
      verifyOtherModeIds: ['w-moby-dick', 'w-walden', 'w-divine-comedy', 'w-leaves-of-grass'],
    });
  });

  await runner.check('ten classics within 3% at 1920 wide type 20 (Scroll and Pages, Mordant)', async () => {
    await measureTen({
      label: '1920x1080 type 20 Mordant (Scroll + Pages)',
      theme: 'mordant',
      light: 'day',
      typeSetting: { size: 20, ownSize: true },
      defaultTurned: false,
      verifyOtherModeIds: ['w-moby-dick', 'w-walden', 'w-divine-comedy', 'w-leaves-of-grass'],
    });
  });

  await runner.check('ten classics within 3% at 1920 wide normal setting (Mordant, auto-grown read)', async () => {
    await measureTen({
      label: '1920x1080 normal Mordant (Pages)',
      theme: 'mordant',
      light: 'day',
      typeSetting: { size: 20, ownSize: false },
      defaultTurned: true,
      verifyOtherModeIds: ['w-moby-dick', 'w-walden'],
    });
  });

  await runner.check('a book counted once at a setting keeps that exact total across chapters, turns, mode switches, and reopen', async () => {
    await putState('theme', 'proof');
    await putState('light', 'night');
    await putState('type', { size: 20, leading: 1.56, chars: 66, edge: 'even', turned: true, ownSize: false });
    const ctx = await browser.newContext({ viewport: { width: 1920, height: 1080 }, reducedMotion: 'reduce' });
    await authenticateContext(ctx, srv);
    const page = await ctx.newPage();
    page.setDefaultTimeout(patient(20000));
    page.on('pageerror', e => pageErrors.push(e.message));
    try {
      // Open Moby-Dick at its opening chapter (index 0) and wait until all 140 chapters are counted and certain.
      await page.goto(`${srv.baseUrl}/ui/index.html?theme=proof&light=night&nohint#reader/w-moby-dick`, { waitUntil: 'load' });
      await page.waitForFunction(() => window.AX?.state?.page?.bookPages?.complete && window.AX.state.page.bookPages?.certain, null, { timeout: 35000 });
      const lockedTotal = await page.evaluate(() => window.AX.state.page.bookPages.total);
      assert.ok(lockedTotal > 500, `unexpected Moby-Dick total: ${lockedTotal}`);

      // Visit 12 chapters across the book in Pages mode (where live Knuth-Plass previously nudged total from 1,051 -> 1,057).
      const chaptersToVisit = [2, 3, 5, 10, 20, 35, 42, 60, 80, 100, 120, 135];
      for (const n of chaptersToVisit) {
        const chId = `t-moby-dick-${n}`;
        await page.evaluate((id) => { location.hash = '#reader/' + id; }, chId);
        await page.waitForFunction((id) => window.AX?.state?.page?.id === id, chId, { timeout: 15000 });
        await page.waitForTimeout(120);
        const now = await page.evaluate(() => ({
          total: window.AX.state.page.bookPages.total,
          certain: window.AX.state.page.bookPages.certain,
        }));
        assert.equal(now.total, lockedTotal, `chapter ${n} drifted total from ${lockedTotal} to ${now.total}`);
        assert.equal(now.certain, true, `chapter ${n} lost certainty`);
      }

      // Turn pages forward inside chapter 135 and verify total never moves.
      for (let k = 0; k < 3; k++) {
        await page.keyboard.press('ArrowRight');
        await page.waitForTimeout(120);
        const tot = await page.evaluate(() => window.AX.state.page.bookPages.total);
        assert.equal(tot, lockedTotal, `turn ${k + 1} drifted total from ${lockedTotal} to ${tot}`);
      }

      // Switch to Scroll, back to Library, and reopen in Pages: total stays identical.
      await page.evaluate(() => {
        const t = window.AX.store.get('type', {});
        window.AX.store.set('type', { ...t, turned: false });
      });
      await page.evaluate(() => { location.hash = '#library/w-moby-dick/details'; });
      await page.waitForSelector('.bs-facts');
      const facts = await page.locator('.bs-facts').innerText();
      assert.ok(facts.includes(`${lockedTotal.toLocaleString('en-US')} pages`) && !facts.includes('~'),
        `Book page disagreed with locked total ${lockedTotal}: "${facts}"`);

      await page.evaluate(() => { location.hash = '#reader/t-moby-dick-42'; });
      await page.waitForFunction(() => window.AX?.state?.page?.id === 't-moby-dick-42' && window.AX.state.page.bookPages?.certain, null, { timeout: 15000 });
      const reopenedScrollTotal = await page.evaluate(() => window.AX.state.page.bookPages.total);
      assert.equal(reopenedScrollTotal, lockedTotal, `reopened Scroll total drifted (${reopenedScrollTotal} vs ${lockedTotal})`);
    } finally {
      await ctx.close();
    }
  });

  await runner.check('picture book (10 chapters, 6 tall pictures each): offscreen matches live, no folio repeats walking all pages, Contents/Library/foot agree before and after', async () => {
    await putState('theme', 'proof');
    await putState('light', 'night');
    await putState('type', { size: 20, leading: 1.56, chars: 66, edge: 'even', turned: true, ownSize: false });
    await fs.rm(path.join(tmpDir, '.alexandria', 'book-pages.json'), { force: true }).catch(() => {});
    const ctx = await browser.newContext({ viewport: { width: 1920, height: 1080 }, reducedMotion: 'reduce' });
    await authenticateContext(ctx, srv);
    const page = await ctx.newPage();
    page.setDefaultTimeout(patient(20000));
    page.on('pageerror', e => pageErrors.push(e.message));
    try {
      // Unopened estimate on Library before opening the picture book.
      await page.goto(`${srv.baseUrl}/ui/index.html?theme=proof&light=night&nohint#library/w-plates`, { waitUntil: 'load' });
      await page.waitForSelector('.lib-flap:not([hidden]) .lib-flap-facts');
      await page.evaluate(() => document.fonts.ready);
      const coldFacts = await page.locator('.lib-flap-facts').innerText();
      const coldMatch = /~([\d,]+)\s+pages/.exec(coldFacts);
      assert.ok(coldMatch, `expected unopened page estimate on picture book card: ${coldFacts}`);
      const coldEst = Number(coldMatch[1].replace(/,/g, ''));

      // Open Chapter 1 and wait for offscreen measurement of chapters 2..10 to finish.
      await page.goto(`${srv.baseUrl}/ui/index.html?theme=proof&light=night&nohint#reader/t-plates-1`, { waitUntil: 'load' });
      await page.waitForSelector('.book.turned.spread');
      await page.waitForFunction(() => window.AX?.state?.page?.id === 't-plates-1' && window.AX.state.page.bookPages?.complete && window.AX.state.page.bookPages?.certain, null, { timeout: 30000 });
      await page.waitForTimeout(120);

      const readBefore = await page.evaluate(() => {
        const P = window.AX.state.page;
        const bp = P.bookPages;
        const starts = Array.from({ length: 10 }, (_, i) => bp.chapterLabel(`t-plates-${i + 1}`));
        return { total: bp.total, ch1Own: P.wordPages, ch1Shown: bp.position(P).chapterPages, starts };
      });
      assert.ok(readBefore.total >= 70 && readBefore.total <= 95, `expected ~80 total for tall picture book, got ${readBefore.total}`);
      assert.ok(Math.abs(coldEst - readBefore.total) / readBefore.total <= 0.15,
        `unopened estimate (${coldEst}) should be near counted total (${readBefore.total})`);

      // Check Book page agrees before walking.
      await page.evaluate(() => { location.hash = '#library/w-plates/details'; });
      await page.waitForSelector('.bs-facts');
      const factsBefore = await page.locator('.bs-facts').innerText();
      assert.ok(factsBefore.includes(`${readBefore.total} pages`) && !factsBefore.includes('~'),
        `Book page before walk should say ${readBefore.total} pages: "${factsBefore}"`);

      // Reopen Chapter 1 and walk through EVERY spread of ALL 10 chapters with ArrowRight.
      await page.evaluate(() => { location.hash = '#reader/t-plates-1'; });
      await page.waitForSelector('.book.turned.spread');
      await page.waitForFunction(() => window.AX?.state?.page?.id === 't-plates-1' && !window.AX.state.page.flow.leafBusy);
      await page.waitForTimeout(120);

      const readSpread = () => page.evaluate(() => {
        const P = window.AX.state.page;
        const bp = P.bookPages;
        const pos = bp.position(P);
        const fl = document.querySelector('.leaf-folio.left .folio-num')?.textContent?.trim() || '';
        const fr = document.querySelector('.leaf-folio.right .folio-num')?.textContent?.trim() || '';
        const n = (s) => (s ? Number(s.replace(/,/g, '')) : 0);
        return {
          id: P.id,
          sheet: P.flow.sheetIndex,
          left: n(fl),
          right: n(fr),
          ownPages: P.wordPages || P.pages || 1,
          shownPages: pos.chapterPages,
          total: pos.total,
          inEnd: pos.inEnd,
        };
      });

      const seenFolios = [];
      const seenChapters = new Map();
      let guard = 120;
      while (guard-- > 0) {
        await page.waitForFunction(() => !window.AX.state.page.flow.leafBusy);
        const st = await readSpread();
        if (st.inEnd) break;
        seenChapters.set(st.id, { own: st.ownPages, shown: st.shownPages });
        assert.equal(st.shownPages, st.ownPages, `${st.id} must never be squeezed (shown ${st.shownPages} vs live ${st.ownPages})`);
        if (st.left) seenFolios.push(st.left);
        if (st.right) seenFolios.push(st.right);
        if (st.id === 't-plates-10' && Math.max(st.left, st.right) >= st.total) break;
        const prevId = st.id, prevSheet = st.sheet;
        await page.keyboard.press('ArrowRight');
        await page.waitForFunction(
          ([id, sh]) => !window.AX.state.page.flow.leafBusy && (window.AX.state.page.id !== id || window.AX.state.page.flow.sheetIndex !== sh),
          [prevId, prevSheet],
          { timeout: 15000 },
        );
        if (await page.evaluate((id) => window.AX.state.page.id !== id, prevId)) await page.waitForTimeout(100);
      }

      assert.equal(seenChapters.size, 10, `expected to visit all 10 chapters, saw ${seenChapters.size}`);
      for (let i = 1; i < seenFolios.length; i++) {
        assert.equal(seenFolios[i], seenFolios[i - 1] + 1,
          `folio must advance by +1 with no repeats at index ${i}: ${seenFolios.slice(Math.max(0, i - 3), i + 2).join(', ')}`);
      }
      assert.equal(seenFolios[0], 1, 'walk starts on page 1');
      assert.equal(seenFolios.at(-1), readBefore.total, `walk ends on final page ${readBefore.total} (got ${seenFolios.at(-1)})`);

      const readAfter = await page.evaluate(() => {
        const bp = window.AX.state.page.bookPages;
        const starts = Array.from({ length: 10 }, (_, i) => bp.chapterLabel(`t-plates-${i + 1}`));
        return { total: bp.total, starts, foot: document.querySelector('.read-place .read-n')?.textContent?.trim() || '' };
      });
      assert.equal(readAfter.total, readBefore.total, `total changed across walk (${readBefore.total} -> ${readAfter.total})`);
      assert.deepEqual(readAfter.starts, readBefore.starts, `Contents starts changed (${JSON.stringify(readBefore.starts)} -> ${JSON.stringify(readAfter.starts)})`);

      // Library flap & Book page agree after walking all pages.
      await page.evaluate(() => { location.hash = '#library/w-plates'; });
      await page.waitForSelector('.lib-flap:not([hidden]) .lib-flap-facts');
      const libAfter = await page.locator('.lib-flap-facts').innerText();
      assert.ok(libAfter.includes(`${readAfter.total} pages`) && !libAfter.includes('~'),
        `Library after walk should say ${readAfter.total} pages: "${libAfter}"`);
      await page.evaluate(() => { location.hash = '#library/w-plates/details'; });
      await page.waitForSelector('.bs-facts');
      const factsAfter = await page.locator('.bs-facts').innerText();
      assert.ok(factsAfter.includes(`${readAfter.total} pages`) && !factsAfter.includes('~'),
        `Book page after walk should say ${readAfter.total} pages: "${factsAfter}"`);

      // Now simulate a stale, too-small cached count (62 instead of 80): live Reader must win on every chapter without squeezing or repeating folios.
      const cacheFile = path.join(tmpDir, '.alexandria', 'book-pages.json');
      const rows = JSON.parse(await fs.readFile(cacheFile, 'utf8'));
      const plateRow = rows.find(r => r.id === 'w-plates');
      assert.ok(plateRow, 'w-plates cache row exists on disk');
      const stale = [6, 6, 6, 6, 6, 6, 6, 6, 6, 8];
      const putRes = await page.evaluate(async (payload) =>
        (await fetch('/api/book-pages', {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload),
        })).status,
      { ...plateRow, pages: stale, exact: stale });
      assert.equal(putRes, 200, 'stale cache row saved');

      await page.goto(`${srv.baseUrl}/ui/index.html?theme=proof&light=night&nohint#reader/t-plates-1`, { waitUntil: 'load' });
      await page.waitForSelector('.book.turned.spread');
      await page.waitForFunction(() => window.AX?.state?.page?.id === 't-plates-1' && !window.AX.state.page.flow.leafBusy);
      await page.waitForTimeout(120);

      const staleFolios = [];
      let staleGuard = 120;
      while (staleGuard-- > 0) {
        await page.waitForFunction(() => !window.AX.state.page.flow.leafBusy);
        const st = await readSpread();
        if (st.inEnd) break;
        assert.equal(st.shownPages, st.ownPages, `stale-cache walk: ${st.id} squeezed (${st.shownPages} vs ${st.ownPages})`);
        if (st.left) staleFolios.push(st.left);
        if (st.right) staleFolios.push(st.right);
        if (st.id === 't-plates-10' && Math.max(st.left, st.right) >= st.total) break;
        const prevId = st.id, prevSheet = st.sheet;
        await page.keyboard.press('ArrowRight');
        await page.waitForFunction(
          ([id, sh]) => !window.AX.state.page.flow.leafBusy && (window.AX.state.page.id !== id || window.AX.state.page.flow.sheetIndex !== sh),
          [prevId, prevSheet],
          { timeout: 15000 },
        );
        if (await page.evaluate((id) => window.AX.state.page.id !== id, prevId)) await page.waitForTimeout(100);
      }
      for (let i = 1; i < staleFolios.length; i++) {
        assert.equal(staleFolios[i], staleFolios[i - 1] + 1,
          `stale-cache walk folio repeated or skipped at index ${i}: ${staleFolios.slice(Math.max(0, i - 3), i + 2).join(', ')}`);
      }
      const recoveredTotal = await page.evaluate(() => window.AX.state.page.bookPages.total);
      assert.equal(recoveredTotal, readAfter.total, `live Reader should recover full total ${readAfter.total} from stale 62 (got ${recoveredTotal})`);
    } finally {
      await ctx.close();
    }
  });

  await runner.check('no page errors', () => assert.deepEqual(pageErrors, []));
} finally {
  await browser?.close().catch(() => {});
  await srv?.stop().catch(() => {});
  await fs.rm(tmpDir, { recursive: true, force: true }).catch(() => {});
}
process.exitCode = runner.finish() ? 1 : 0;
