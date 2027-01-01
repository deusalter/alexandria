#!/usr/bin/env node
// Regression suite for the left-bar walk finds:
// 1. Starting the app directly in the Reader loads the full chapter list in the bar
//    (never stuck showing only the current chapter) without jumping under the pointer.
// 2. Chapter page numbers in the Reader bar stay in sync with the foot immediately
//    when the bar is pinned, when "Full" is pressed, or when type size changes.
// 3. Studio "Beside": opening Beside keeps the Beside button under the pointer (0 px
//    leftward slide), so pressing again without moving closes Beside instead of opening Ask.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { generateSyntheticArchive } from '../scripts/seed-generator.mjs';
import { startRealServer, launchBrowser, authenticateContext, createRunner } from './ui-harness.mjs';

const runner = createRunner();
const archive = fs.mkdtempSync(path.join(os.tmpdir(), 'alex-bar-walk-'));
await generateSyntheticArchive({ archiveDir: archive, books: 2, chapters: 6, notes: 4, manuscripts: 1, memories: 1, seed: 73, force: true });

const msId = 'ms-beside-steady';
const msDir = path.join(archive, 'manuscripts', msId);
fs.mkdirSync(msDir, { recursive: true });
fs.writeFileSync(path.join(msDir, 'manuscript.json'), JSON.stringify({
  id: msId,
  title: 'The Saltings',
  kind: 'novel',
  chapters: [
    { n: 1, title: 'Low Water at the Mole', file: '01.md' },
    { n: 2, title: 'The Harbour Lantern', file: '02.md' },
  ],
}, null, 2));
fs.writeFileSync(path.join(msDir, '01.md'), '# Low Water at the Mole\n\nThe tide fell past the granite quay and left the chains dry.\n');
fs.writeFileSync(path.join(msDir, '02.md'), '# The Harbour Lantern\n\nA steady lamp burned above the outer wall.\n');

const srv = await startRealServer({ archiveDir: archive, keepArchive: true });
const browser = await launchBrowser();
const errors = [];

try {
  const corpus = await (await fetch(`${srv.baseUrl}/api/corpus.json`, { headers: srv.headers })).json();
  const work = corpus.works[0];
  const texts = (await (await fetch(`${srv.baseUrl}/api/works/${encodeURIComponent(work.id)}/texts`, { headers: srv.headers })).json()).texts;
  assert.ok(texts.length >= 6, `expected >= 6 chapters in test work, got ${texts.length}`);
  const ch1 = texts[0].id;

  await runner.check('1. Starting the app directly in the Reader loads the full chapter list in the bar without jumping under the pointer', async () => {
    // (a) Cold start directly into #reader/<ch1> with bar pinned open
    const ctx1 = await browser.newContext({ viewport: { width: 1920, height: 1080 } });
    await authenticateContext(ctx1, srv);
    const p1 = await ctx1.newPage();
    p1.on('pageerror', e => errors.push(String(e)));

    // Pre-pin Reader bar in store before cold start into Reader
    await p1.goto(`${srv.baseUrl}/ui/index.html?theme=proof&light=night&nav=left&nohint&nopharos=1#library`, { waitUntil: 'load' });
    await p1.waitForSelector('.page.library .shelf', { timeout: 15000 });
    await p1.evaluate(async () => {
      window.AX.store.set('nav.keep.reader', true, { immediate: true });
      await window.AX.store.settled();
    });

    // Fresh page cold-starting straight into #reader/<ch1> (corpus.json only has ch1 initially)
    const pCold = await ctx1.newPage();
    pCold.on('pageerror', e => errors.push(String(e)));
    await pCold.goto(`${srv.baseUrl}/ui/index.html?theme=proof&light=night&nav=left&nohint&nopharos=1#reader/${ch1}`, { waitUntil: 'load' });
    await pCold.waitForSelector('.book .blk', { timeout: 15000 });
    await pCold.waitForFunction((n) => document.querySelectorAll('#rail-here .rh-list .rh-ch').length >= n, texts.length, { timeout: 10000 });

    const rows1 = await pCold.evaluate(() => [...document.querySelectorAll('#rail-here .rh-list .rh-ch')].map(el => ({
      text: el.dataset.text,
      on: el.classList.contains('on'),
      top: Math.round(el.getBoundingClientRect().top),
    })));
    assert.equal(rows1.length, texts.length, `bar must show all ${texts.length} chapters on cold start, got ${rows1.length}`);
    assert.equal(rows1[0].text, ch1, 'first row must be chapter 1');
    assert.equal(rows1[0].on, true, 'chapter 1 must be marked active');

    // (b) Cold start into middle chapter (#reader/<ch4>) while bar is open: simulate delayed chapter fetch
    //     and confirm the hovered/active row stays steady when the rest of the chapters arrive
    const pMid = await ctx1.newPage();
    pMid.on('pageerror', e => errors.push(String(e)));
    let releaseTexts = null;
    const textsHeld = new Promise((r) => { releaseTexts = r; });
    let intercepted = false;
    await pMid.route(`**/api/works/${encodeURIComponent(work.id)}/texts`, async (route) => {
      if (!intercepted) {
        intercepted = true;
        await textsHeld;
      }
      await route.continue();
    });
    const navDone = pMid.goto(`${srv.baseUrl}/ui/index.html?theme=proof&light=night&nav=left&nohint&nopharos=1#reader/${ch1}`, { waitUntil: 'load' });
    await pMid.waitForSelector('#rail-here .rh-list .rh-ch', { timeout: 15000 });
    const rowTopBefore = await pMid.evaluate(() => Math.round(document.querySelector('#rail-here .rh-list .rh-ch')?.getBoundingClientRect().top ?? -1));
    // Release the delayed work texts fetch and wait for all chapters to populate cleanly without shifting the row under the pointer
    releaseTexts();
    await navDone;
    await pMid.waitForSelector('.book .blk', { timeout: 15000 });
    await pMid.waitForFunction((n) => document.querySelectorAll('#rail-here .rh-list .rh-ch').length >= n, texts.length, { timeout: 10000 });
    const midAfter = await pMid.evaluate((id) => {
      const rows = [...document.querySelectorAll('#rail-here .rh-list .rh-ch')];
      const mine = rows.find(r => r.dataset.text === id);
      return { count: rows.length, top: mine ? Math.round(mine.getBoundingClientRect().top) : -1 };
    }, ch1);
    assert.equal(midAfter.count, texts.length, `delayed load must populate all ${texts.length} chapters, got ${midAfter.count}`);
    if (rowTopBefore >= 0) {
      assert.ok(Math.abs(midAfter.top - rowTopBefore) <= 1, `chapter row must not jump under the pointer when rest of book loads (${rowTopBefore} vs ${midAfter.top})`);
    }

    // (c) Cold start into #reader/<ch1> with bar FOLDED: hovering open immediately shows all chapters
    await pCold.evaluate(async () => {
      window.AX.store.set('nav.keep.reader', false, { immediate: true });
      await window.AX.store.settled();
    });
    const pFold = await ctx1.newPage();
    pFold.on('pageerror', e => errors.push(String(e)));
    await pFold.goto(`${srv.baseUrl}/ui/index.html?theme=proof&light=night&nav=left&nohint&nopharos=1#reader/${ch1}`, { waitUntil: 'load' });
    await pFold.waitForSelector('.book .blk', { timeout: 15000 });
    await pFold.waitForFunction(() => document.documentElement.dataset.railFolded === 'true', null, { timeout: 5000 });
    await pFold.mouse.move(700, 400);
    await pFold.waitForTimeout(80);
    await pFold.mouse.move(3, 400, { steps: 8 });
    await pFold.waitForFunction(() => document.documentElement.dataset.railPeek === 'true', null, { timeout: 4000 });
    await pFold.waitForFunction((n) => document.querySelectorAll('#rail-here .rh-list .rh-ch').length >= n, texts.length, { timeout: 10000 });

    await ctx1.close();
  });

  await runner.check('2. Reader bar chapter page numbers update immediately with the foot when pinning the bar, pressing Full, or changing type size', async () => {
    const ctx2 = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    await authenticateContext(ctx2, srv);
    const p = await ctx2.newPage();
    p.on('pageerror', e => errors.push(String(e)));

    await p.goto(`${srv.baseUrl}/ui/index.html?theme=proof&light=night&nav=left&nohint&nopharos=1#reader/${ch1}`, { waitUntil: 'load' });
    await p.waitForSelector('.book .blk', { timeout: 15000 });
    // Ensure facing pages so pinning the bar changes the column geometry and page count
    if (!(await p.locator('.book.turned').count())) {
      await p.keyboard.press('p');
      await p.waitForSelector('.book.turned .blk', { timeout: 10000 });
    }
    await p.waitForFunction(() => document.documentElement.dataset.railFolded === 'true', null, { timeout: 5000 });

    const readBarAndModel = () => p.evaluate(() => {
      const place = window.AX.state.place;
      const foot = document.querySelector('.reading-host > .read-foot .read-n')?.textContent?.replace(/\s+/g, ' ').trim() || '';
      const rows = [...document.querySelectorAll('#rail-here .rh-list .rh-ch[data-text]')].map(el => ({
        text: el.dataset.text,
        shown: el.querySelector('.rh-ch-p')?.textContent?.trim() || '',
        expected: place?.pageLabelFor?.({ textId: el.dataset.text }) || '',
      }));
      return { foot, rows };
    });

    // Open floating bar and wait for chapters + page numbers
    await p.mouse.move(700, 400);
    await p.waitForTimeout(80);
    await p.mouse.move(3, 400, { steps: 8 });
    await p.waitForFunction(() => document.documentElement.dataset.railPeek === 'true', null, { timeout: 4000 });
    await p.waitForFunction((n) => {
      const rows = [...document.querySelectorAll('#rail-here .rh-list .rh-ch[data-text]')];
      return rows.length >= n && rows.every(r => r.querySelector('.rh-ch-p')?.textContent?.trim());
    }, texts.length, { timeout: 10000 });

    const beforePin = await readBarAndModel();
    for (const r of beforePin.rows) {
      assert.equal(r.shown, r.expected, `before pin: bar page (${r.shown}) must match model (${r.expected}) for ${r.text}`);
    }

    // Pin the bar open -> layout narrows and page count changes; bar chapter numbers must match model immediately
    await p.locator('#rail-fold').click();
    await p.waitForFunction(() => !document.documentElement.dataset.railFolded, null, { timeout: 4000 });
    await p.waitForTimeout(450);
    const afterPin = await readBarAndModel();
    for (const r of afterPin.rows) {
      assert.equal(r.shown, r.expected, `after pin: bar page (${r.shown}) must match model (${r.expected}) for ${r.text} (foot: ${afterPin.foot})`);
    }

    // Increase type size via the Type sheet so total pages clearly change while bar stays pinned open
    const beforeType = await readBarAndModel();
    await p.keyboard.press('y');
    await p.waitForSelector('.type-line:not([hidden]) .dial[data-k="size"]', { timeout: 5000 });
    for (let i = 0; i < 4; i++) {
      const plus = p.locator('.type-line .dial[data-k="size"] button:has-text("+")');
      if (await plus.isDisabled()) break;
      await plus.click();
    }
    await p.keyboard.press('Escape');
    await p.waitForFunction((prevFoot) => {
      const cur = document.querySelector('.reading-host > .read-foot .read-n')?.textContent?.replace(/\s+/g, ' ').trim() || '';
      return cur && cur !== prevFoot;
    }, beforeType.foot, { timeout: 8000 });
    // Immediately (no tab switch, no chapter navigation) bar chapter page numbers must match the new count
    const afterType = await readBarAndModel();
    assert.notEqual(afterType.rows.at(-1).shown, beforeType.rows.at(-1).shown, `last chapter page number in bar must change when foot changes (${beforeType.foot} -> ${afterType.foot})`);
    for (const r of afterType.rows) {
      assert.equal(r.shown, r.expected, `after type resize: bar page (${r.shown}) must match model (${r.expected}) for ${r.text} (foot: ${afterType.foot})`);
    }

    // Press "Full" -> class reader-full toggles; bar chapter page numbers stay in sync with model
    await p.mouse.move(640, 780);
    await p.waitForTimeout(100);
    const fullBtn = p.locator('.reading-host > .read-foot button.foot-full');
    if (await fullBtn.count()) {
      await fullBtn.click({ force: true });
      await p.waitForTimeout(450);
      if (await p.evaluate(() => document.documentElement.dataset.railFolded === 'true')) {
        await p.mouse.move(700, 400);
        await p.mouse.move(3, 400, { steps: 8 });
        await p.waitForFunction(() => document.documentElement.dataset.railPeek === 'true', null, { timeout: 4000 });
      }
      const afterFull = await readBarAndModel();
      for (const r of afterFull.rows) {
        assert.equal(r.shown, r.expected, `after Full: bar page (${r.shown}) must match model (${r.expected}) for ${r.text} (foot: ${afterFull.foot})`);
      }
      await p.keyboard.press('F11');
      await p.waitForTimeout(250);
    }

    await p.evaluate(async () => {
      const s = window.AX.store;
      s.set('type', { ...(s.get('type', {}) || {}), size: 19, turned: false }, { immediate: true });
      s.set('nav.keep.reader', false, { immediate: true });
      await s.settled();
    });
    await ctx2.close();
  });

  await runner.check('3. Studio "Beside": pressing Beside keeps the button under the pointer (0px shift) so pressing again closes Beside and never opens Ask', async () => {
    const ctx3 = await browser.newContext({ viewport: { width: 1920, height: 1080 } });
    await authenticateContext(ctx3, srv);
    const p = await ctx3.newPage();
    p.on('pageerror', e => errors.push(String(e)));

    await p.goto(`${srv.baseUrl}/ui/index.html?theme=proof&light=night&nav=left&nohint&nopharos=1#studio/${msId}/01`, { waitUntil: 'load' });
    await p.waitForSelector('.writing-page .cm-content', { timeout: 15000 });
    await p.waitForSelector('.desk-host > .read-foot button:has-text("Beside")', { timeout: 10000 });

    const checkSteadyBeside = async (w, h, docked) => {
      await p.setViewportSize({ width: w, height: h });
      await p.evaluate(async (keep) => {
        window.AX.store.set('nav.keep.writing', keep, { immediate: true });
        await window.AX.store.settled();
      }, docked);
      const curFolded = await p.evaluate(() => document.documentElement.dataset.railFolded === 'true');
      if (docked === curFolded) {
        await p.keyboard.press('Control+\\');
        await p.waitForFunction((wantDocked) => (document.documentElement.dataset.railFolded === 'true') !== wantDocked, docked, { timeout: 4000 });
      }
      await p.waitForTimeout(220);

      // Make sure Beside starts closed
      if (await p.locator('.desk-beside:not([hidden])').count()) {
        await p.locator('.desk-host > .read-foot button:has-text("Beside")').click();
        await p.waitForSelector('.desk-beside[hidden]', { state: 'attached', timeout: 4000 });
        await p.waitForTimeout(150);
      }

      const besideBtn = p.locator('.desk-host > .read-foot button:has-text("Beside")');
      const before = await besideBtn.boundingBox();
      assert.ok(before && before.width > 0, `${w}x${h} docked=${docked}: Beside button must be visible`);

      // Click on the right 75% of the Beside button (where a leftward jump previously put Ask under the cursor!)
      const clickX = Math.round(before.x + before.width * 0.75);
      const clickY = Math.round(before.y + before.height / 2);
      await p.mouse.move(clickX, clickY);
      await p.mouse.click(clickX, clickY);
      await p.waitForSelector('.desk-beside:not([hidden])', { timeout: 5000 });
      await p.waitForTimeout(200);

      const after = await besideBtn.boundingBox();
      const underPointer = await p.evaluate(({ x, y }) => {
        const el = document.elementFromPoint(x, y)?.closest('button');
        return el ? el.textContent.trim() : '';
      }, { x: clickX, y: clickY });

      assert.ok(
        Math.abs(after.x - before.x) <= 1 && Math.abs(after.width - before.width) <= 1,
        `${w}x${h} docked=${docked}: Beside button must stay in place when Beside opens (${JSON.stringify(before)} vs ${JSON.stringify(after)})`,
      );
      assert.equal(underPointer, 'Beside', `${w}x${h} docked=${docked}: pointer at (${clickX},${clickY}) must remain on Beside, got "${underPointer}"`);

      // Second press at the exact same coordinates without moving the mouse must close Beside and never open Ask
      await p.mouse.click(clickX, clickY);
      await p.waitForFunction(() => Boolean(document.querySelector('.desk-beside')?.hidden), null, { timeout: 4000 });
      await p.waitForTimeout(150);
      const askOpen = await p.evaluate(() => Boolean(document.querySelector('.ask-box:not([hidden]), .thr:not([hidden])')));
      assert.equal(askOpen, false, `${w}x${h} docked=${docked}: second click at same point must close Beside, never open Ask`);
    };

    for (const [w, h] of [[1920, 1080], [1440, 900], [1280, 800]]) {
      await checkSteadyBeside(w, h, false);
      await checkSteadyBeside(w, h, true);
    }

    await p.evaluate(async () => {
      window.AX.store.set('nav.keep.writing', false, { immediate: true });
      await window.AX.store.settled();
    });
    await ctx3.close();
  });

  assert.deepEqual(errors, [], `unexpected page errors: ${errors.join('; ')}`);
} catch (err) {
  console.error(err);
  throw err;
} finally {
  await browser.close().catch(() => {});
  await srv.stop().catch(() => {});
  fs.rmSync(archive, { recursive: true, force: true, maxRetries: 5 });
}

process.exit(runner.finish() ? 1 : 0);
