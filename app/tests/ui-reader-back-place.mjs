#!/usr/bin/env node
// Leaving the Reader through the left bar (Notes, Graph, Library) and pressing Back returns to the exact same spread
// and first visible word — in facing pages (1920x1080 and 2560x1440) and in scrolled mode.
import assert from 'node:assert/strict';
import {
  authenticateContext,
  createRunner,
  createSampleEpub,
  importEpubApi,
  launchBrowser,
  startRealServer,
} from './ui-harness.mjs';

const runner = createRunner();
const srv = await startRealServer();
const browser = await launchBrowser();
const errors = [];

// Build a long chapter with 36 distinct paragraphs so every spread and scroll stop starts on unique words
// and many spreads begin mid-paragraph (continuing from the previous spread).
const SEEDS = [
  'Albatross', 'Binnacle', 'Capstan', 'Davit', 'Ephemeris', 'Forecastle',
  'Gaff', 'Halyard', 'Iceblink', 'Jibboom', 'Keelson', 'Lanyard',
  'Mizzen', 'Nautilus', 'Oakum', 'Pinnace', 'Quarterdeck', 'Ratline',
  'Sextant', 'Taffrail', 'Underway', 'Vang', 'Windlass', 'Yardarm',
  'Azimuth', 'Bulkhead', 'Catenary', 'Deadeye', 'Escutcheon', 'Fairlead',
  'Gunwale', 'Hawsepipe', 'Inboard', 'Juryrig', 'Kedge', 'Leeward',
];
const body = Array.from({ length: 72 }, (_, i) => {
  const name = SEEDS[i % SEEDS.length];
  return Array.from({ length: 8 }, (_, s) =>
    `${name} entry ${i + 1}-${s + 1} recorded the steady northern swell past the meridian beacon while the lantern trimmed its wick along the quiet oak table of the chartroom.`
  ).join(' ');
});
const epub = createSampleEpub({
  title: 'Meridian Log',
  author: 'Harriet Oakhurst',
  chapters: [
    { title: 'Chapter 1. Soundings', body },
    { title: 'Chapter 2. Bearings', body: body.slice(0, 8) },
  ],
});
const imported = await importEpubApi(srv.baseUrl, epub, 'meridian-back-place.epub');
const textId = imported.texts[0];

async function setState(obj) {
  for (const [key, value] of Object.entries(obj)) {
    const r = await fetch(`${srv.baseUrl}/api/state`, {
      method: 'PUT',
      headers: { ...srv.headers, 'Content-Type': 'application/json' },
      body: JSON.stringify({ key, value }),
    });
    assert.equal(r.ok, true, `PUT /api/state ${key} failed: ${r.status}`);
  }
}

async function firstVisibleWord(page, { turned }) {
  return page.evaluate(async (isTurned) => {
    const { rangeOf, headOf } = await import('/ui/reader/offsets.js');
    const col = document.querySelector('.book .column');
    const scroller = document.querySelector('.page-run');
    const cr = col.getBoundingClientRect();
    const sr = scroller.getBoundingClientRect();
    const lineH = parseFloat(getComputedStyle(col).lineHeight) || 32;
    const yMin = isTurned ? cr.top + 2 : Math.max(cr.top, sr.top + 8) + lineH * 0.6;
    const xMax = isTurned ? cr.left + cr.width / 2 + 12 : cr.right + 2;
    for (const el of col.querySelectorAll('.blk')) {
      if (!el._text) continue;
      const rects = [...el.getClientRects()];
      const vis = isTurned
        ? rects.some((q) => q.right > cr.left + 1 && q.left < xMax && q.bottom > yMin)
        : rects.some((q) => q.bottom > yMin);
      if (!vis) continue;
      const text = el._text;
      // Find first non-whitespace character visible on the left page (turned) or top line (scrolled).
      for (let k = 0; k < text.length; k++) {
        if (/\s|\u00ad/.test(text[k])) continue;
        const rg = rangeOf(el, k, k + 1);
        const q = rg && headOf(rg);
        if (!q || (!q.width && !q.height)) continue;
        const inView = isTurned
          ? q.left >= cr.left - 2 && q.right <= xMax && q.bottom > yMin && q.top < cr.bottom
          : q.bottom > yMin && q.top < sr.bottom;
        if (inView) {
          const rest = text.slice(k, k + 28).replace(/\u00ad/g, '');
          const word = /^\S+/.exec(rest)?.[0] || rest.slice(0, 12);
          return {
            block: el.dataset.block,
            at: k,
            word,
            snippet: rest,
            scrollLeft: Math.round(col.scrollLeft),
            scrollTop: Math.round(scroller.scrollTop),
            footN: document.querySelector('.read-n')?.textContent?.trim() || '',
          };
        }
      }
    }
    return null;
  }, turned);
}

const DESTS = [
  { name: 'Notes', href: '#human-memory', wait: '.page.mind, .page.nts' },
  { name: 'Graph', href: '#graph', wait: '.page.graph, .graph-host, .gr-host, main' },
  { name: 'Library', href: '#library', wait: '.page.library, .st-book' },
];

async function leaveViaRailAndBack(page, dest) {
  const folded = await page.evaluate(() => document.getElementById('head').getBoundingClientRect().left < -5);
  if (folded) {
    await page.locator('#rail-edge').click();
    await page.waitForFunction(() => document.getElementById('head').getBoundingClientRect().left >= -2);
  }
  await page.locator(`#head a[href="${dest.href}"]`).first().click();
  await page.waitForFunction((h) => location.hash.startsWith(h), dest.href);
  await page.waitForTimeout(120);
  await page.locator('#back').click();
  await page.waitForFunction((id) => location.hash.startsWith(`#reader/${id}`), textId);
  await page.waitForSelector('.book .blk');
  await page.waitForTimeout(220);
}

try {
  for (const vp of [{ width: 1920, height: 1080 }, { width: 2560, height: 1440 }]) {
    await runner.check(`facing pages at ${vp.width}x${vp.height}: 10 spreads return to exact spread and first word via Notes, Graph, and Library`, async () => {
      await setState({
        theme: 'proof',
        light: 'night',
        nav: 'left',
        type: { size: 20, leading: 1.56, chars: 66, edge: 'even', turned: true, numbers: false },
      });
      const ctx = await browser.newContext({ viewport: vp, reducedMotion: 'reduce' });
      await authenticateContext(ctx, srv);
      const page = await ctx.newPage();
      page.setDefaultTimeout(20000);
      page.on('pageerror', (e) => errors.push(e.message));
      await page.goto(`${srv.baseUrl}/#reader/${textId}`, { waitUntil: 'domcontentloaded' });
      await page.waitForSelector('.book.turned .blk');
      await page.waitForTimeout(300);

      const seenWords = new Set();
      for (let i = 0; i < 10; i++) {
        await page.keyboard.press('ArrowRight');
        await page.waitForTimeout(300);
        const before = await firstVisibleWord(page, { turned: true });
        assert.ok(before && before.scrollLeft > 0, `spread ${i + 1} should be past opening: ${JSON.stringify(before)}`);
        seenWords.add(`${before.block}@${before.at}`);

        const dest = DESTS[i % DESTS.length];
        await leaveViaRailAndBack(page, dest);
        const after = await firstVisibleWord(page, { turned: true });
        assert.ok(after, `spread ${i + 1} missing text after ${dest.name} -> Back`);
        assert.equal(after.scrollLeft, before.scrollLeft, `spread ${i + 1} (${dest.name} -> Back) scrollLeft drifted: ${before.scrollLeft} -> ${after.scrollLeft}`);
        assert.equal(after.word, before.word, `spread ${i + 1} (${dest.name} -> Back) first word drifted: "${before.word}" -> "${after.word}"`);
        assert.equal(after.block, before.block, `spread ${i + 1} (${dest.name} -> Back) block drifted`);
        assert.equal(after.at, before.at, `spread ${i + 1} (${dest.name} -> Back) offset drifted`);
        if (before.footN && !before.footN.includes('~') && !after.footN.includes('~')) {
          assert.equal(after.footN, before.footN, `spread ${i + 1} (${dest.name} -> Back) foot page drifted: "${before.footN}" -> "${after.footN}"`);
        }
      }
      assert.equal(seenWords.size, 10, `expected 10 distinct spreads, saw ${seenWords.size}`);
      await ctx.close();
    });
  }

  await runner.check('scrolled mode at 1920x1080: 10 stops return to the exact same first word via Notes, Graph, and Library', async () => {
    await setState({
      theme: 'proof',
      light: 'night',
      nav: 'left',
      type: { size: 20, leading: 1.56, chars: 66, edge: 'even', turned: false, numbers: false },
    });
    const ctx = await browser.newContext({ viewport: { width: 1920, height: 1080 }, reducedMotion: 'reduce' });
    await authenticateContext(ctx, srv);
    const page = await ctx.newPage();
    page.setDefaultTimeout(20000);
    page.on('pageerror', (e) => errors.push(e.message));
    await page.goto(`${srv.baseUrl}/#reader/${textId}`, { waitUntil: 'domcontentloaded' });
    await page.waitForSelector('.book .blk');
    await page.waitForTimeout(300);

    const seenWords = new Set();
    for (let i = 0; i < 10; i++) {
      // Scroll forward by a non-uniform step so stops land mid-paragraph as well as near paragraph starts.
      const step = 420 + (i % 3) * 95;
      await page.evaluate((dy) => { document.querySelector('.page-run').scrollTop += dy; }, step);
      await page.waitForTimeout(320);
      const before = await firstVisibleWord(page, { turned: false });
      assert.ok(before && before.scrollTop > 0, `scroll stop ${i + 1} missing text: ${JSON.stringify(before)}`);
      seenWords.add(`${before.block}@${before.at}`);

      const dest = DESTS[i % DESTS.length];
      await leaveViaRailAndBack(page, dest);
      const after = await firstVisibleWord(page, { turned: false });
      assert.ok(after, `scroll stop ${i + 1} missing text after ${dest.name} -> Back`);
      assert.equal(after.word, before.word, `scroll stop ${i + 1} (${dest.name} -> Back) first word drifted: "${before.word}" -> "${after.word}" (${before.snippet} vs ${after.snippet})`);
      assert.equal(after.block, before.block, `scroll stop ${i + 1} (${dest.name} -> Back) block drifted`);
      assert.equal(after.at, before.at, `scroll stop ${i + 1} (${dest.name} -> Back) offset drifted`);
    }
    assert.equal(seenWords.size, 10, `expected 10 distinct scroll stops, saw ${seenWords.size}`);
    await ctx.close();
  });

  await runner.check('no page threw an error', async () => assert.deepEqual(errors, []));
} finally {
  await browser.close();
  await srv.stop();
}
process.exit(runner.finish() ? 1 : 0);
