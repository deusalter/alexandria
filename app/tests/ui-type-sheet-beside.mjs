#!/usr/bin/env node
// Reader Type sheet never lies over the words it sets where there is room:
// - Free margin >= 380 px: sheet fits inside the margin (<= 520 px at 1920), 0 px page shift, covers no word.
// - Narrower margin where text + sheet fit side-by-side: page shifts softly aside (same line height, no new line
//   breaks, active facing page stays visible) and returns cleanly when closed.
// - Below ~1100 px: sheet may cover cleanly without overflowing.
// - Stacked letter rows (sample above small name), first line of verse without trailing word from line 2,
//   scrollbar clear of samples, full-width sliders.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  authenticateContext,
  createRunner,
  createSampleEpub,
  importEpubApi,
  launchBrowser,
  startRealServer,
} from './ui-harness.mjs';

const runner = createRunner();
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'alex-type-beside-'));
const errors = [];
let srv = null, browser = null;

try {
  srv = await startRealServer({ archiveDir: dir, keepArchive: true });
  const prose = Array.from({ length: 24 }, (_, i) =>
    `Paragraph ${i + 1}: Along the stone causeway the tide gauge marked every fathom across the harbour soundings while the surveyors recorded each coastal benchmark against the low spring ebb.`
  );
  const proseBook = await importEpubApi(
    srv.baseUrl,
    createSampleEpub({
      title: 'The Northern Soundings',
      author: 'Clara Fenwick',
      year: '1894',
      chapters: [{ title: 'Chapter I. On Benchmarks', body: prose }],
    }),
    'northern-soundings.epub',
  );
  const proseCh = proseBook.texts[0];

  // Create a verse book (stanza blocks with newline-separated lines) to verify verse line sampling and title clearance.
  const verseBook = await importEpubApi(
    srv.baseUrl,
    createSampleEpub({
      title: 'The Divine Comedy',
      author: 'Dante Alighieri',
      year: '1320',
      chapters: [{ title: 'Inferno: Canto I', body: ['Midway upon the journey of our life'] }],
    }),
    'divine-comedy.epub',
  );
  const verseCh = verseBook.texts[0];
  const verseWorkId = verseBook.work?.id || verseBook.id;
  const verseJson = path.join(dir, 'books', verseWorkId, 'text', '001.json');
  const chData = JSON.parse(fs.readFileSync(verseJson, 'utf8'));
  chData.form = 'verse';
  chData.blocks = [
    { id: `${verseCh}:1`, kind: 'stanza', text: 'Midway upon the journey of our life\nI found myself within a forest dark,\nFor the straightforward pathway had been lost.' },
    { id: `${verseCh}:2`, kind: 'stanza', text: 'Ah me! how hard a thing it is to say\nWhat was this forest savage, rough, and stern,\nWhich in the very thought renews the fear.' },
    { id: `${verseCh}:3`, kind: 'stanza', text: 'So bitter is it, death is little more;\nBut of the good to treat, which there I found,\nSpeak will I of the other things I saw there.' },
  ];
  fs.writeFileSync(verseJson, JSON.stringify(chData));

  browser = await launchBrowser();
  const ctx = await browser.newContext({ viewport: { width: 1920, height: 1080 }, reducedMotion: 'reduce' });
  await authenticateContext(ctx, srv);
  const page = await ctx.newPage();
  page.setDefaultTimeout(20000);
  page.on('pageerror', (e) => errors.push(e.message));

  async function openBook(ch, { theme = 'proof', light = 'night', w = 1920, h = 1080, turned = false, keepBar = false, rootFont = '' } = {}) {
    await page.setViewportSize({ width: w, height: h });
    await page.goto(`${srv.baseUrl}/ui/index.html?theme=${theme}&light=${light}&nav=left&nohint&nopharos=1#reader/${ch}`, { waitUntil: 'load' });
    await page.waitForSelector('.book .blk', { timeout: 15000 });
    await page.evaluate(async ([t, keep, fsVal]) => {
      document.documentElement.style.fontSize = fsVal || '';
      const s = window.AX.store;
      s.set('type', { ...(s.get('type', {}) || {}), size: 20, turned: t }, { immediate: true });
      s.set('nav.keep.reader', keep, { immediate: true });
      await s.settled();
    }, [turned, keepBar, rootFont]);
    await page.reload({ waitUntil: 'load' });
    await page.evaluate((fsVal) => { document.documentElement.style.fontSize = fsVal || ''; }, rootFont);
    await page.waitForSelector(turned ? '.book.turned .blk' : '.book.scrolled .blk', { timeout: 15000 });
    await page.evaluate(() => document.fonts.ready);
    await page.waitForTimeout(160);
  }

  await runner.check('1920x1080 & 2560x1440 margin >= 380 px: sheet fits in margin (0 px shift), stacked letters, verse first line, full-width sliders, scrollbar clear', async () => {
    for (const [label, ch, opts, maxW] of [
      ['Proof 1920 verse folded', verseCh, { theme: 'proof', light: 'night', w: 1920, h: 1080, turned: false, keepBar: false }, 522],
      ['Proof 1920 verse bar-open', verseCh, { theme: 'proof', light: 'night', w: 1920, h: 1080, turned: false, keepBar: true }, 522],
      ['Proof 2560 scroll folded', proseCh, { theme: 'proof', light: 'night', w: 2560, h: 1440, turned: false, keepBar: false }, 630],
      ['Mordant 1920 day scroll', proseCh, { theme: 'mordant', light: 'day', w: 1920, h: 1080, turned: false, keepBar: false }, 522],
      ['Legenda 1920 day scroll', proseCh, { theme: 'legenda', light: 'day', w: 1920, h: 1080, turned: false, keepBar: false }, 522],
    ]) {
      await openBook(ch, opts);
      const before = await page.evaluate(() => {
        const col = document.querySelector('.book .column').getBoundingClientRect();
        const title = document.querySelector('.book .book-title, .book .text-title')?.getBoundingClientRect();
        return { colL: col.left, colR: col.right, colT: col.top, titleR: title?.right || col.right };
      });
      await page.keyboard.press('y');
      await page.waitForSelector('.type-sheet:not([hidden]) .face-option b', { timeout: 8000 });
      await page.waitForTimeout(160);
      const during = await page.evaluate(() => {
        const host = document.querySelector('.reading-host');
        const sheet = document.querySelector('.type-sheet');
        const sr = sheet.getBoundingClientRect();
        const col = document.querySelector('.book .column').getBoundingClientRect();
        const title = document.querySelector('.book .book-title, .book .text-title')?.getBoundingClientRect();
        const rowsEl = sheet.querySelector('.faces-rows');
        const rowsRect = rowsEl.getBoundingClientRect();
        const optsEls = [...sheet.querySelectorAll('.face-option')];
        const firstOpt = optsEls[0];
        const bRect = firstOpt.querySelector('b').getBoundingClientRect();
        const spanRect = firstOpt.querySelector('span').getBoundingClientRect();
        const pageGroup = sheet.querySelector('[aria-label=Page]').getBoundingClientRect();
        const dials = sheet.querySelector('.type-dials').getBoundingClientRect();
        const scrollbarW = rowsEl.offsetWidth - rowsEl.clientWidth;
        const sampleRightClear = rowsRect.right - scrollbarW - bRect.right;
        return {
          layout: host.dataset.typeLayout,
          sheetW: Math.round(sr.width),
          sheetL: Math.round(sr.left),
          colL: col.left,
          colR: col.right,
          colT: col.top,
          titleR: title?.right || col.right,
          stacked: spanRect.top >= bRect.bottom - 2,
          sampleText: firstOpt.querySelector('b').textContent.trim(),
          slidersFullWidth: Math.abs(dials.width - pageGroup.width) <= 2,
          sampleRightClear: Math.round(sampleRightClear),
          sheetScrolls: sheet.scrollHeight - sheet.clientHeight,
        };
      });

      assert.equal(during.layout, 'margin', `${label}: expected margin layout, got ${JSON.stringify(during)}`);
      assert.ok(during.sheetW >= 378 && during.sheetW <= maxW, `${label}: sheet width out of bounds: ${JSON.stringify(during)}`);
      assert.ok(Math.abs(during.colL - before.colL) <= 1 && Math.abs(during.colT - before.colT) <= 1, `${label}: page moved despite wide margin`);
      assert.ok(during.colR <= during.sheetL + 1 && during.titleR <= during.sheetL + 1, `${label}: sheet covered text/title: ${JSON.stringify(during)}`);
      assert.equal(during.stacked, true, `${label}: letter rows must stack sample above name: ${JSON.stringify(during)}`);
      assert.equal(during.slidersFullWidth, true, `${label}: sliders must use full width of Page group`);
      assert.ok(during.sampleRightClear >= 6, `${label}: scrollbar stands too close to sample (${during.sampleRightClear}px)`);
      assert.ok(during.sheetScrolls <= 1, `${label}: sheet itself must not scroll (${during.sheetScrolls}px)`);
      if (ch === verseCh) {
        assert.equal(during.sampleText, 'Midway upon the journey of our life', `${label}: verse sample must stop at first line, got ${JSON.stringify(during.sampleText)}`);
      }

      await page.keyboard.press('Escape');
      await page.waitForSelector('.type-sheet', { state: 'hidden', timeout: 5000 });
    }
  });

  await runner.check('1280x800 (Scroll, Pages, bar-open) & 1920x1080 Facing / 150% type: page shifts aside without reflowing and returns on close', async () => {
    for (const [label, opts] of [
      ['Proof 1280 scroll folded', { theme: 'proof', light: 'night', w: 1280, h: 800, turned: false, keepBar: false }],
      ['Proof 1280 scroll bar-open', { theme: 'proof', light: 'night', w: 1280, h: 800, turned: false, keepBar: true }],
      ['Proof 1280 pages folded', { theme: 'proof', light: 'night', w: 1280, h: 800, turned: true, keepBar: false }],
      ['Mordant 1280 day scroll', { theme: 'mordant', light: 'day', w: 1280, h: 800, turned: false, keepBar: false }],
      ['Legenda 1280 day pages', { theme: 'legenda', light: 'day', w: 1280, h: 800, turned: true, keepBar: false }],
      ['Proof 1920 facing folded', { theme: 'proof', light: 'night', w: 1920, h: 1080, turned: true, keepBar: false }],
      ['Proof 1920 facing bar-open', { theme: 'proof', light: 'night', w: 1920, h: 1080, turned: true, keepBar: true }],
      ['Proof 2560 facing folded', { theme: 'proof', light: 'night', w: 2560, h: 1440, turned: true, keepBar: false }],
      ['Proof 1920 scroll 150% type', { theme: 'proof', light: 'night', w: 1920, h: 1080, turned: false, keepBar: false, rootFont: '150%' }],
    ]) {
      await openBook(proseCh, opts);
      const before = await page.evaluate(() => {
        const blk = document.querySelector('.book .blk');
        const col = document.querySelector('.book .column');
        const br = blk.getBoundingClientRect();
        const cr = col.getBoundingClientRect();
        return { bx: br.left, by: br.top, bh: br.height, colL: cr.left, colR: cr.right };
      });
      await page.keyboard.press('y');
      await page.waitForSelector('.type-sheet:not([hidden]) .face-option b', { timeout: 8000 });
      await page.waitForTimeout(160);
      const during = await page.evaluate(() => {
        const host = document.querySelector('.reading-host');
        const sheet = document.querySelector('.type-sheet');
        const head = document.getElementById('head');
        const barOpen = document.documentElement.dataset.railFolded !== 'true';
        const blk = document.querySelector('.book .blk');
        const col = document.querySelector('.book .column');
        const br = blk.getBoundingClientRect();
        const cr = col.getBoundingClientRect();
        const sr = sheet.getBoundingClientRect();
        const spread = Boolean(window.AX.state.page.flow.geo?.spread && window.AX.state.page.flow.type?.turned);
        const measure = window.AX.state.page.flow.geo?.measure || cr.width;
        const activeRight = spread && (br.left < cr.left + cr.width / 2) ? cr.left + measure : cr.right;
        return {
          layout: host.dataset.typeLayout,
          bx: br.left,
          by: br.top,
          bh: br.height,
          colL: cr.left,
          activeRight,
          sheetL: sr.left,
          sheetW: Math.round(sr.width),
          headR: barOpen ? head.getBoundingClientRect().right : 0,
        };
      });

      assert.notEqual(during.layout, 'cover', `${label}: expected margin or shifted layout, got cover (${JSON.stringify(during)})`);
      assert.ok(Math.abs(during.by - before.by) <= 1 && Math.abs(during.bh - before.bh) <= 1, `${label}: line shifted vertically or reflowed: before=${JSON.stringify(before)} during=${JSON.stringify(during)}`);
      assert.ok(during.activeRight <= during.sheetL + 1, `${label}: active page overlapped Type sheet: ${JSON.stringify(during)}`);
      assert.ok(during.colL >= during.headR - 1, `${label}: reading column pushed under left bar: ${JSON.stringify(during)}`);

      await page.keyboard.press('Escape');
      await page.waitForSelector('.type-sheet', { state: 'hidden', timeout: 5000 });
      await page.waitForTimeout(160);
      const after = await page.evaluate(() => {
        const blk = document.querySelector('.book .blk');
        const br = blk.getBoundingClientRect();
        return { bx: br.left, by: br.top, shiftedClass: document.querySelector('.reading-host').classList.contains('type-shifted') };
      });
      assert.ok(Math.abs(after.bx - before.bx) <= 1 && Math.abs(after.by - before.by) <= 1, `${label}: page did not return after close: before=${JSON.stringify(before)} after=${JSON.stringify(after)}`);
      assert.equal(after.shiftedClass, false, `${label}: .type-shifted class lingered after close`);
    }
  });

  await runner.check('Facing pages: fold, folio, and ribbon move by the exact same delta as the words across Proof, Mordant, Legenda, Paper Engine, and Habitus at 1920 and 1280', async () => {
    const cases = [
      ['Proof night 1920 facing', { theme: 'proof', light: 'night', w: 1920, h: 1080, turned: true, keepBar: false, bookmark: true }],
      ['Mordant day 1920 facing', { theme: 'mordant', light: 'day', w: 1920, h: 1080, turned: true, keepBar: false }],
      ['Legenda day 1920 facing', { theme: 'legenda', light: 'day', w: 1920, h: 1080, turned: true, keepBar: false }],
      ['Paper Engine day 1920 facing', { theme: 'engine', light: 'day', w: 1920, h: 1080, turned: true, keepBar: false }],
      ['Habitus day 1920 facing', { theme: 'habitus', light: 'day', w: 1920, h: 1080, turned: true, keepBar: false }],
      ['Proof night 1280 facing', { theme: 'proof', light: 'night', w: 1280, h: 800, turned: true, keepBar: false }],
      ['Mordant day 1280 facing', { theme: 'mordant', light: 'day', w: 1280, h: 800, turned: true, keepBar: false }],
      ['Legenda day 1280 facing', { theme: 'legenda', light: 'day', w: 1280, h: 800, turned: true, keepBar: false }],
      ['Paper Engine day 1280 facing', { theme: 'engine', light: 'day', w: 1280, h: 800, turned: true, keepBar: false }],
      ['Habitus day 1280 facing', { theme: 'habitus', light: 'day', w: 1280, h: 800, turned: true, keepBar: false }],
    ];

    async function measureBook() {
      return page.evaluate(() => {
        const host = document.querySelector('.reading-host');
        const col = document.querySelector('.book .column');
        const cr = col.getBoundingClientRect();
        const fold = document.querySelector('.leaf-bed .leaf-fold');
        const fr = fold?.getBoundingClientRect();
        const folioL = document.querySelector('.leaf-bed .leaf-folio.left:not([hidden])');
        const flr = folioL?.getBoundingClientRect();
        const ribbon = document.querySelector('.reading-host > .ribbon:not([hidden])');
        const rr = ribbon?.getBoundingClientRect();
        const flow = window.AX.state.page.flow;
        const spread = Boolean(flow.geo?.spread && flow.type?.turned);
        const midX = cr.left + cr.width / 2;
        let leftMinX = Infinity, leftMaxX = -Infinity, rightMinX = Infinity, rightMaxX = -Infinity;
        for (const blk of col.querySelectorAll('.blk')) {
          for (const r of blk.getClientRects()) {
            if (r.width < 2 || r.height < 2) continue;
            if (r.right < cr.left - 2 || r.left > cr.right + 2) continue;
            if (!spread || (r.left + r.right) / 2 < midX) {
              leftMinX = Math.min(leftMinX, r.left);
              leftMaxX = Math.max(leftMaxX, r.right);
            } else {
              rightMinX = Math.min(rightMinX, r.left);
              rightMaxX = Math.max(rightMaxX, r.right);
            }
          }
        }
        const sheet = document.querySelector('.type-sheet:not([hidden])');
        return {
          layout: host.dataset.typeLayout || '',
          spread,
          colL: cr.left,
          colR: cr.right,
          foldCx: fr ? (fr.left + fr.right) / 2 : null,
          folioLX: flr && flr.width > 0 ? flr.left : null,
          ribbonX: rr && rr.width > 0 ? rr.left : null,
          leftMinX: Number.isFinite(leftMinX) ? leftMinX : null,
          leftMaxX: Number.isFinite(leftMaxX) ? leftMaxX : null,
          rightMinX: Number.isFinite(rightMinX) ? rightMinX : null,
          rightMaxX: Number.isFinite(rightMaxX) ? rightMaxX : null,
          sheetL: sheet ? sheet.getBoundingClientRect().left : null,
        };
      });
    }

    for (const [label, opts] of cases) {
      await openBook(proseCh, opts);
      if (opts.bookmark) {
        const markBtn = page.locator('.read-foot button[aria-pressed]:has-text("Bookmark")');
        if (await markBtn.count()) {
          await markBtn.first().click();
          await page.waitForSelector('.reading-host > .ribbon:not([hidden])', { timeout: 5000 });
        }
      }
      const before = await measureBook();
      assert.ok(before.foldCx !== null, `${label}: missing .leaf-fold before open`);
      assert.ok(before.leftMinX !== null && before.leftMaxX !== null, `${label}: no visible left-page words before open`);
      if (before.spread) {
        assert.ok(before.rightMinX !== null, `${label}: no visible right-page words before open`);
      }

      await page.keyboard.press('y');
      await page.waitForSelector('.type-sheet:not([hidden]) .face-option b', { timeout: 8000 });
      await page.waitForTimeout(160);
      const during = await measureBook();

      // Distance between the fold and the words of both pages must stay identical with sheet open and closed.
      const beforeLeftToFold = before.foldCx - before.leftMaxX;
      const duringLeftToFold = during.foldCx - during.leftMaxX;
      assert.ok(Math.abs(duringLeftToFold - beforeLeftToFold) <= 1.5,
        `${label}: left-page-to-fold distance changed (${beforeLeftToFold.toFixed(1)} -> ${duringLeftToFold.toFixed(1)}): before=${JSON.stringify(before)} during=${JSON.stringify(during)}`);
      if (before.spread) {
        const beforeFoldToRight = before.rightMinX - before.foldCx;
        const duringFoldToRight = during.rightMinX - during.foldCx;
        assert.ok(Math.abs(duringFoldToRight - beforeFoldToRight) <= 1.5,
          `${label}: fold-to-right-page distance changed (${beforeFoldToRight.toFixed(1)} -> ${duringFoldToRight.toFixed(1)}): before=${JSON.stringify(before)} during=${JSON.stringify(during)}`);
      }
      // Folio "1" under the left page must stay at the exact same offset relative to the left page's words.
      if (before.folioLX !== null && during.folioLX !== null) {
        const beforeFolioRel = before.folioLX - before.leftMinX;
        const duringFolioRel = during.folioLX - during.leftMinX;
        assert.ok(Math.abs(duringFolioRel - beforeFolioRel) <= 1.5,
          `${label}: left folio offset from page shifted (${beforeFolioRel.toFixed(1)} -> ${duringFolioRel.toFixed(1)})`);
      }
      // Bookmark ribbon must move with the leaves by the exact same delta.
      if (before.ribbonX !== null && during.ribbonX !== null) {
        const beforeRibRel = before.ribbonX - before.leftMinX;
        const duringRibRel = during.ribbonX - during.leftMinX;
        assert.ok(Math.abs(duringRibRel - beforeRibRel) <= 1.5,
          `${label}: ribbon offset from page shifted (${beforeRibRel.toFixed(1)} -> ${duringRibRel.toFixed(1)})`);
      }
      // At 1920 facing pages the spread shifts left, so fold must actually move with the page (not stay fixed).
      if (during.layout === 'shifted') {
        assert.ok(during.foldCx < before.foldCx - 10, `${label}: fold did not move when page shifted (${before.foldCx} -> ${during.foldCx})`);
      }

      // Adjusting a slider while shifted must never double-shift .leaf-bed.
      if (opts.bookmark) {
        const dialBtns = page.locator('.type-sheet .dial:has-text("Width") button');
        if ((await dialBtns.count()) >= 2) {
          await dialBtns.first().click();
          await page.waitForTimeout(180);
          const afterDial = await measureBook();
          const leftGap = afterDial.foldCx - afterDial.leftMaxX;
          const rightGap = afterDial.spread && afterDial.rightMinX != null ? afterDial.rightMinX - afterDial.foldCx : leftGap;
          assert.ok(Math.abs(leftGap - rightGap) <= 40 && afterDial.foldCx > afterDial.leftMaxX && (!afterDial.spread || afterDial.foldCx < afterDial.rightMinX),
            `${label}: fold misaligned after adjusting Width while shifted: ${JSON.stringify(afterDial)}`);
          await dialBtns.nth(1).click();
          await page.waitForTimeout(160);
        }
      }

      await page.keyboard.press('Escape');
      await page.waitForSelector('.type-sheet', { state: 'hidden', timeout: 5000 });
      await page.waitForTimeout(160);
      const after = await measureBook();
      assert.ok(Math.abs(after.foldCx - before.foldCx) <= 1.5, `${label}: fold did not return on close (${before.foldCx} -> ${after.foldCx})`);
    }
  });

  await runner.check('Below 1100 px (960x640): Type sheet covers cleanly without shifting or overflowing', async () => {
    await openBook(proseCh, { theme: 'proof', light: 'night', w: 960, h: 640, turned: false, keepBar: false });
    const before = await page.evaluate(() => document.querySelector('.book .blk').getBoundingClientRect().left);
    await page.keyboard.press('y');
    await page.waitForSelector('.type-sheet:not([hidden]) .face-option b', { timeout: 8000 });
    await page.waitForTimeout(120);
    const during = await page.evaluate(() => {
      const host = document.querySelector('.reading-host');
      const sheet = document.querySelector('.type-sheet');
      return {
        layout: host.dataset.typeLayout,
        bx: document.querySelector('.book .blk').getBoundingClientRect().left,
        scrollX: sheet.scrollWidth - sheet.clientWidth,
        rowsH: sheet.querySelector('.faces-rows').getBoundingClientRect().height,
      };
    });
    assert.equal(during.layout, 'cover');
    assert.ok(Math.abs(during.bx - before) <= 1, 'narrow window must not shift page');
    assert.ok(during.scrollX <= 1, `narrow Type sheet overflowed horizontally: ${during.scrollX}`);
    assert.ok(during.rowsH >= 90, `narrow Type sheet faces list too short: ${during.rowsH}`);
    await page.keyboard.press('Escape');
    await page.waitForSelector('.type-sheet', { state: 'hidden', timeout: 5000 });
  });

  await runner.check('Hovering face options in Facing pages keeps Type sheet width and rows steady under the pointer', async () => {
    await openBook(proseCh, { theme: 'proof', light: 'night', w: 1920, h: 1080, turned: true, keepBar: false });
    await page.keyboard.press('y');
    await page.waitForSelector('.type-sheet:not([hidden]) .face-option[aria-pressed="false"]', { timeout: 8000 });
    await page.waitForTimeout(120);
    const snap = () => page.evaluate(() => {
      const sheet = document.querySelector('.type-sheet');
      const rows = [...sheet.querySelectorAll('.face-option')].slice(0, 4).map((el) => {
        const r = el.getBoundingClientRect();
        return { top: Math.round(r.top), left: Math.round(r.left), w: Math.round(r.width) };
      });
      return { sheetW: Math.round(sheet.getBoundingClientRect().width), rows };
    });
    const before = await snap();
    const candidates = page.locator('.type-sheet .face-option[aria-pressed="false"]');
    const count = Math.min(3, await candidates.count());
    assert.ok(count >= 1, 'expected at least one alternate face option');
    for (let i = 0; i < count; i++) {
      await candidates.nth(i).hover();
      await page.waitForTimeout(60);
      const after = await snap();
      assert.deepEqual(after, before, `face preview #${i} shifted Type sheet or rows: before=${JSON.stringify(before)} after=${JSON.stringify(after)}`);
    }
    await page.keyboard.press('Escape');
    await page.waitForSelector('.type-sheet', { state: 'hidden', timeout: 5000 });
  });

  assert.deepEqual(errors, [], `unexpected page errors: ${errors.join('; ')}`);
} finally {
  await browser?.close();
  await srv?.stop(true);
  fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5 });
}
process.exit(runner.finish() ? 1 : 0);
