#!/usr/bin/env node
// Left navigation column (behind Settings → Look → Navigation: Top / Left):
// - Default is Top (existing top bar unchanged, left-rail controls hidden).
// - Settings → Look → Navigation toggles Top / Left and persists across reload.
// - One column holds Back, wordmark, Places (evenly spaced), contextual contents (#rail-here), and Search / Ask / Settings (aligned in every theme).
// - Nothing twice: duplicate page controls hide while the column is open and return when folded (Library, Studio writing, Studio home on one line, Graph).
// - Reading: facing pages auto-folds; edge hover waits ~250ms at rest with no button down (never opens while dragging/marking/turning) and peeks with 0px text shift.
// - Studio with 60 chapters & long names: chapters scroll in their own pane while the words below them (People, Notes, History, Export) stay in sight.
// - Small windows (1280x800, 1024x720) overlay instead of pressing #main.
// - Keyboard-only navigation across places in both Top and Left modes, Skip to the page, Ctrl+\, Escape.
// - Agent layout.arrange (chrome: quiet) and Step back work cleanly.
// - All eleven themes render cleanly in left mode with aligned Search / Ask / Settings and zero errors.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import * as filled from '../scripts/look-full.mjs';
import { REPO_ROOT, authenticateContext, createRunner, launchBrowser, seedStarterArchive, startRealServer } from './ui-harness.mjs';

const runner = createRunner();
const app = path.join(REPO_ROOT, 'app');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'alex-left-nav-'));
const themes = fs.readdirSync(path.join(app, 'ui', 'themes'));
const errors = [];
let srv = null, browser = null;

try {
  seedStarterArchive(dir);
  await filled.files(dir, app);

  // Add a second manuscript with a long title so project switching and non-truncation are tested.
  const ms2Dir = path.join(dir, 'manuscripts', 'ms-letters-north');
  fs.mkdirSync(ms2Dir, { recursive: true });
  fs.writeFileSync(path.join(ms2Dir, 'manuscript.json'), JSON.stringify({
    id: 'ms-letters-north',
    title: 'Letters from the Northern Archipelago in Late Winter',
    kind: 'essays',
    chapters: [{ n: 1, title: 'On Winter Light', file: '01-on-winter-light.md' }],
  }, null, 2));
  fs.writeFileSync(path.join(ms2Dir, '01-on-winter-light.md'), 'In December the sun barely clears the spruce ridge.');

  // Add a 60-chapter manuscript with long chapter titles to verify split-pane scrolling.
  const ms60Dir = path.join(dir, 'manuscripts', 'ms-sixty-chapters');
  fs.mkdirSync(ms60Dir, { recursive: true });
  const sixtyChapters = [];
  for (let i = 1; i <= 60; i++) {
    const nn = String(i).padStart(2, '0');
    const file = `${nn}-chapter.md`;
    const title = i % 7 === 0
      ? `Soundings Across the Outer Reef and Shoals of Passage ${i}`
      : `Watch ${i}: Bearings on the Eastern Headland`;
    sixtyChapters.push({ n: i, title, file });
    fs.writeFileSync(path.join(ms60Dir, file), `Entry ${i} in the logbook. The tide turned before dawn along the outer shoal.`);
  }
  fs.writeFileSync(path.join(ms60Dir, 'manuscript.json'), JSON.stringify({
    id: 'ms-sixty-chapters',
    title: 'The Sixty-Chapter Hydrographic Atlas of Coastal Passages',
    kind: 'novel',
    chapters: sixtyChapters,
  }, null, 2));

  // Seed real reading evenings in reading/sessions so Your reading (Candles) renders live candles
  const sessDir = path.join(dir, 'reading', 'sessions');
  fs.mkdirSync(sessDir, { recursive: true });
  const nowDate = new Date();
  const ym = `${nowDate.getUTCFullYear()}-${String(nowDate.getUTCMonth() + 1).padStart(2, '0')}`;
  const allBookDirs = fs.readdirSync(path.join(dir, 'books'));
  const sessLines = ['walden', 'frankenstein', 'phaedrus'].map((name, i) => {
    const bId = allBookDirs.find(x => x.includes(name)) || allBookDirs[0];
    const tDir = path.join(dir, 'books', bId, 'text');
    const ch = JSON.parse(fs.readFileSync(path.join(tDir, fs.readdirSync(tDir).find(f => f.endsWith('.json'))), 'utf8'));
    const words = Math.min(ch.words || 1200, (i + 2) * 800), seconds = Math.round(words * 60 / 220);
    const endMs = Date.now() - (2 - i) * 86400000;
    return JSON.stringify({
      id: 'sess-' + i, book: bId, chapter: ch.id,
      start: new Date(endMs - seconds * 1000).toISOString(), end: new Date(endMs).toISOString(),
      kind: 'read', from: 0, to: words, seconds, words, paceWords: words, paceSeconds: seconds, pages: words / 250, printed: false,
    });
  });
  fs.writeFileSync(path.join(sessDir, `${ym}.jsonl`), sessLines.join('\n') + '\n');

  [srv, browser] = await Promise.all([startRealServer({ archiveDir: dir, keepArchive: false }), launchBrowser()]);

  const corpusRes = await fetch(srv.baseUrl + '/api/corpus.json', { headers: srv.headers });
  const corpus = await corpusRes.json();
  const work = corpus.works.find(w => /walden/i.test(w.id) || /walden/i.test(w.title)) || corpus.works[0];
  const textsRes = await fetch(`${srv.baseUrl}/api/works/${encodeURIComponent(work.id)}/texts`, { headers: srv.headers });
  const firstTextId = (await textsRes.json()).texts?.[0]?.id || (work.anchorTexts || [])[0];
  const ms1 = corpus.manuscripts.find(m => m.id !== 'ms-letters-north' && m.id !== 'ms-sixty-chapters') || corpus.manuscripts[0];
  const ms1Ch1 = `${ms1.id}/${String(ms1.chapters?.[0]?.n || 1).padStart(2, '0')}`;

  const ctx = await browser.newContext({ viewport: { width: 1920, height: 1080 }, hasTouch: true });
  await authenticateContext(ctx, srv);
  const page = await ctx.newPage();
  page.on('pageerror', e => errors.push('pageerror: ' + e.message));

  await page.goto(`${srv.baseUrl}/ui/index.html?theme=proof&light=night&nopharos=1#library`, { waitUntil: 'domcontentloaded' });
  await page.waitForSelector('.page.library .shelf', { timeout: 15000 });

  await runner.check('default navigation is Left, Settings → Look names Left first, and switching to Top and back persists', async () => {
    const info = await page.evaluate(() => {
      const html = document.documentElement;
      const head = document.getElementById('head').getBoundingClientRect();
      const main = document.getElementById('main').getBoundingClientRect();
      const places = [...document.querySelectorAll('#places .place')].map(el => el.getBoundingClientRect());
      const steps = places.slice(1).map((r, i) => Math.round((r.top - places[i].top) * 10) / 10);
      return {
        nav: html.dataset.nav || null,
        headLeft: Math.round(head.left),
        headTop: Math.round(head.top),
        headH: Math.round(head.height),
        headW: Math.round(head.width),
        mainTop: Math.round(main.top),
        mainLeft: Math.round(main.left),
        hereHidden: document.getElementById('rail-here').hidden,
        foldHidden: document.getElementById('rail-fold').hidden,
        steps,
      };
    });
    assert.equal(info.nav, 'left');
    assert.equal(info.headLeft, 0);
    assert.equal(info.headTop, 0);
    assert.equal(info.headH, 1080);
    assert.ok(info.headW >= 240 && info.headW <= 340, `unexpected rail width ${info.headW}`);
    assert.equal(info.mainTop, 0);
    assert.ok(Math.abs(info.mainLeft - info.headW) <= 2, `main should dock beside rail: ${JSON.stringify(info)}`);
    assert.equal(info.hereHidden, false);
    assert.equal(info.foldHidden, false);
    const maxDiff = Math.max(...info.steps) - Math.min(...info.steps);
    assert.ok(maxDiff <= 1, `uneven place spacing: ${JSON.stringify(info.steps)}`);

    // Settings → Look names Left first, hides duplicate .set-nav, and Top persists across reload
    await page.locator('#to-settings').click();
    await page.waitForSelector('.page.settings .looks', { timeout: 15000 });
    const setInfo = await page.evaluate(() => ({
      navButtons: [...document.querySelectorAll('.choice[aria-label="Navigation"] button')].map(b => b.textContent.trim()),
      setNavDisplay: getComputedStyle(document.querySelector('.page.settings > .set-nav')).display,
      railLinks: [...document.querySelectorAll('#rail-here .rh-item')].map(x => x.textContent.trim()),
    }));
    assert.deepEqual(setInfo.navButtons, ['Left', 'Top'], `Navigation choice must list Left first: ${JSON.stringify(setInfo.navButtons)}`);
    assert.equal(setInfo.setNavDisplay, 'none');
    assert.ok(setInfo.railLinks.includes('Look') && setInfo.railLinks.includes('Keys'));

    // Resize left bar via keyboard + double-click reset, and verify #main follows
    const startW = await page.evaluate(() => Math.round(document.getElementById('head').getBoundingClientRect().width));
    await page.locator('#rail-resize').focus();
    await page.keyboard.press('Shift+ArrowRight');
    await page.keyboard.press('Shift+ArrowRight');
    const wider = await page.evaluate(() => ({
      w: Math.round(document.getElementById('head').getBoundingClientRect().width),
      mainL: Math.round(document.getElementById('main').getBoundingClientRect().left),
    }));
    assert.ok(wider.w >= startW + 60, `resizing bar wider failed: start=${startW}, wider=${JSON.stringify(wider)}`);
    assert.ok(Math.abs(wider.mainL - wider.w) <= 2, `main must follow resized bar: ${JSON.stringify(wider)}`);
    await page.locator('#rail-resize').dblclick();
    const resetW = await page.evaluate(() => Math.round(document.getElementById('head').getBoundingClientRect().width));
    assert.ok(Math.abs(resetW - startW) <= 2, `double-click resize handle must reset width: start=${startW}, reset=${resetW}`);

    // Switching to Top persists across reload and hides left-rail controls
    await page.locator('.choice[aria-label="Navigation"] button:has-text("Top")').click();
    await page.waitForFunction(() => !document.documentElement.dataset.nav);
    await page.evaluate(() => window.AX.store.settled());
    await page.reload({ waitUntil: 'domcontentloaded' });
    await page.waitForSelector('.page.settings .looks', { timeout: 15000 });
    const topState = await page.evaluate(() => {
      const head = document.getElementById('head').getBoundingClientRect();
      return {
        nav: document.documentElement.dataset.nav || null,
        headW: Math.round(head.width),
        headH: Math.round(head.height),
        hereHidden: document.getElementById('rail-here').hidden,
        foldHidden: document.getElementById('rail-fold').hidden,
      };
    });
    assert.equal(topState.nav, null);
    assert.ok(topState.headW >= 1900 && topState.headH <= 90, `unexpected top bar rect: ${JSON.stringify(topState)}`);
    assert.equal(topState.hereHidden, true);
    assert.equal(topState.foldHidden, true);

    // Switch back to Left and verify persistence
    await page.locator('.choice[aria-label="Navigation"] button:has-text("Left")').click();
    await page.waitForFunction(() => document.documentElement.dataset.nav === 'left');
    await page.evaluate(() => window.AX.store.settled());
    await page.reload({ waitUntil: 'domcontentloaded' });
    await page.waitForSelector('.page.settings .looks', { timeout: 15000 });
    assert.equal(await page.evaluate(() => document.documentElement.dataset.nav), 'left');
  });

  await runner.check('Library shows shelves, order & Add in the column, hides duplicate header controls, and restores them on fold', async () => {
    await page.locator('#places a[href="#library"]').click();
    await page.waitForSelector('.page.library .shelf', { timeout: 15000 });
    const openState = await page.evaluate(() => {
      const vis = sel => {
        const el = document.querySelector(sel);
        if (!el) return false;
        const cs = getComputedStyle(el);
        return cs.display !== 'none' && cs.clipPath !== 'inset(50%)';
      };
      return {
        items: [...document.querySelectorAll('#rail-here .rh-item')].map(x => x.textContent.trim()),
        hasAdd: !!document.querySelector('#rail-here .rh-foot :is(.rh-act, .lib-from)'),
        h1Vis: vis('.page.library .lib-lead > h1'),
        yrVis: vis('.page.library .lib-lead > a[href="#your-reading"]'),
        addVis: vis('.page.library .lib-lead .lib-from'),
        findVis: vis('.page.library .lib-lead > .lib-find'),
      };
    });
    assert.ok(openState.items.includes('All books') && openState.items.includes('Your reading') && openState.items.includes('By shelf'));
    assert.equal(openState.hasAdd, true);
    assert.equal(openState.h1Vis, false, 'Library h1 should hide when column is open');
    assert.equal(openState.yrVis, false, 'Library Your reading link should hide when column is open');
    assert.equal(openState.addVis, false, 'Library Add button should hide when column is open');
    assert.equal(openState.findVis, true, 'Find a book must stay visible');

    // Folding retains the page controls
    await page.locator('#rail-fold').click();
    await page.waitForFunction(() => document.documentElement.dataset.railFolded === 'true');
    const foldedState = await page.evaluate(() => {
      const vis = sel => {
        const el = document.querySelector(sel);
        if (!el) return false;
        const cs = getComputedStyle(el);
        return cs.display !== 'none' && cs.clipPath !== 'inset(50%)';
      };
      return {
        h1Vis: vis('.page.library .lib-lead > h1'),
        yrVis: vis('.page.library .lib-lead > a[href="#your-reading"]'),
        addVis: vis('.page.library .lib-lead .lib-from'),
        findVis: vis('.page.library .lib-lead > .lib-find'),
      };
    });
    assert.deepEqual(foldedState, { h1Vis: true, yrVis: true, addVis: true, findVis: true });
    await page.locator('#rail-edge').click();
    await page.waitForFunction(() => !document.documentElement.dataset.railFolded);

    // Your reading hides the unused Order list in the rail and starts at the column edge
    await page.locator('#rail-here a[href="#your-reading"]').click();
    await page.waitForSelector('.cd-page .cd-head', { timeout: 15000 });
    const yrGeo = await page.evaluate(() => {
      const h = document.getElementById('head').getBoundingClientRect();
      const m = document.getElementById('main').getBoundingClientRect();
      const ch = document.querySelector('.cd-head').getBoundingClientRect();
      const labels = [...document.querySelectorAll('#rail-here .rh-label')].map(x => x.textContent.trim());
      return { headR: Math.round(h.right), mainL: Math.round(m.left), mainT: Math.round(m.top), cdL: Math.round(ch.left), cdT: Math.round(ch.top), labels };
    });
    assert.equal(yrGeo.mainT, 0);
    assert.ok(Math.abs(yrGeo.mainL - yrGeo.headR) <= 2, `Your reading #main must start at column edge: ${JSON.stringify(yrGeo)}`);
    assert.ok(yrGeo.cdL >= yrGeo.headR && yrGeo.cdT === 0, `Your reading header must start at top and clear column: ${JSON.stringify(yrGeo)}`);
    assert.equal(yrGeo.labels.includes('Order'), false, `Your reading must not show the unused Order list: ${JSON.stringify(yrGeo.labels)}`);

    await page.evaluate(id => window.AX.go(`#library/${id}/details`), work.id);
    await page.waitForSelector('.book-sheet .bs-head', { timeout: 15000 });
    const bsGeo = await page.evaluate(() => {
      const h = document.getElementById('head').getBoundingClientRect();
      const m = document.getElementById('main').getBoundingClientRect();
      const bh = document.querySelector('.bs-head').getBoundingClientRect();
      return { headR: Math.round(h.right), mainL: Math.round(m.left), mainT: Math.round(m.top), bsL: Math.round(bh.left), bsT: Math.round(bh.top) };
    });
    assert.equal(bsGeo.mainT, 0);
    assert.ok(Math.abs(bsGeo.mainL - bsGeo.headR) <= 2, `Book details #main must start at column edge: ${JSON.stringify(bsGeo)}`);
    assert.ok(bsGeo.bsL >= bsGeo.headR && bsGeo.bsT === 0, `Book details header must start at top and clear column: ${JSON.stringify(bsGeo)}`);

    // Library rail Add menu opens above #head and closes cleanly on outside click
    await page.locator('#places a[href="#library"]').click();
    await page.waitForSelector('.page.library .shelf', { timeout: 15000 });
    await page.locator('#rail-here .rh-foot :is(.rh-act, .lib-from)').click();
    await page.waitForSelector('.menu-list', { timeout: 5000 });
    await page.mouse.click(960, 540);
    await page.waitForFunction(() => !document.querySelector('.menu-list'), null, { timeout: 4000 });
  });

  await runner.check('Reader facing pages auto-folds, refuses hover-peek while button is down or grazing, and peeks after ~250ms at rest with 0px shift', async () => {
    await page.evaluate(async () => {
      const s = window.AX.store;
      s.set('type', { ...(s.get('type', {}) || {}), size: 20, turned: true }, { immediate: true });
      await s.settled();
    });
    await page.evaluate(id => window.AX.go('#reader/' + id), firstTextId);
    await page.waitForSelector('.book.turned .blk', { timeout: 15000 });
    await page.waitForFunction(() => document.documentElement.dataset.railFolded === 'true');

    const before = await page.evaluate(() => {
      const main = document.getElementById('main').getBoundingClientRect();
      const blk = document.querySelector('.book .blk').getBoundingClientRect();
      return { mainLeft: Math.round(main.left), mainW: Math.round(main.width), x: Math.round(blk.x), y: Math.round(blk.y), w: Math.round(blk.width) };
    });
    assert.equal(before.mainLeft, 0);
    assert.equal(before.mainW, 1920);

    // 1. Pointer held down while moving to left edge must NOT open peek
    await page.mouse.move(400, 420);
    await page.mouse.down();
    await page.mouse.move(2, 420);
    await page.waitForTimeout(320);
    assert.equal(await page.evaluate(() => !!document.documentElement.dataset.railPeek), false, 'peek must not open while button is down');
    await page.mouse.up();
    await page.keyboard.press('Escape');
    await page.evaluate(() => window.getSelection?.()?.removeAllRanges());
    await page.mouse.move(400, 420);
    await page.waitForTimeout(650);

    // 2. Brief graze (< 120ms) at edge must NOT open peek
    await page.mouse.move(2, 420);
    await page.waitForTimeout(100);
    await page.mouse.move(400, 420);
    await page.waitForTimeout(260);
    assert.equal(await page.evaluate(() => !!document.documentElement.dataset.railPeek), false, 'brief edge graze must not open peek');

    // 3. Resting at left edge for >250ms with no button down opens peek with 0px text shift,
    // fits within the facing-page margin (or least width 220px), and never truncates the wordmark
    await page.mouse.move(2, 420);
    await page.waitForFunction(() => document.documentElement.dataset.railPeek === 'true', null, { timeout: 2500 });
    const during = await page.evaluate(() => {
      const blk = document.querySelector('.book .blk').getBoundingClientRect();
      const headR = document.getElementById('head').getBoundingClientRect();
      const col = document.querySelector('.book.turned .column').getBoundingClientRect();
      const wm = document.querySelector('#head .wordmark');
      const text = document.getElementById('rail-here').textContent;
      return {
        x: Math.round(blk.x), y: Math.round(blk.y), w: Math.round(blk.width),
        headW: Math.round(headR.width), colLeft: Math.round(col.left),
        wmScroll: wm ? Math.ceil(wm.scrollWidth) : 0, wmClient: wm ? Math.ceil(wm.clientWidth) : 0,
        hasNull: /\bnull\b/.test(text),
      };
    });
    assert.deepEqual({ x: during.x, y: during.y, w: during.w }, { x: before.x, y: before.y, w: before.w });
    assert.equal(during.hasNull, false, 'Reader rail must not render literal null');
    assert.ok(during.headW <= Math.max(220, Math.floor(during.colLeft - 12)) + 2, `Facing-pages hover peek should fit margin or least width: ${JSON.stringify(during)}`);
    assert.ok(during.wmScroll <= during.wmClient + 1, `Narrow wordmark must not truncate with ellipsis: ${JSON.stringify(during)}`);

    await page.mouse.move(960, 540);
    await page.waitForFunction(() => !document.documentElement.dataset.railPeek, null, { timeout: 4000 });

    // Edge-button press opens at the exact same peek width as hover-peek
    await page.locator('#rail-edge').click({ force: true });
    await page.waitForFunction(() => document.documentElement.dataset.railPeek === 'true', null, { timeout: 2500 });
    const clickPeekW = await page.evaluate(() => Math.round(document.getElementById('head').getBoundingClientRect().width));
    assert.ok(Math.abs(clickPeekW - during.headW) <= 1, `Hover peek (${during.headW}) and #rail-edge click (${clickPeekW}) must use the same width`);
    await page.locator('#rail-fold').click();
    await page.waitForFunction(() => !document.documentElement.dataset.railPeek, null, { timeout: 2500 });

    // 4. Press on #rail-edge opens the bar by mouse, touch, and keyboard; next press beside closes it without turning the page
    await page.keyboard.press('ArrowRight');
    await page.waitForFunction(() => document.body.classList.contains('book-away') && !document.documentElement.dataset.railPeek);
    const sheetBeforeEdge = await page.evaluate(() => window.AX.state.page.flow.sheetIndex);

    // Mouse: move slowly to edge, wait for bar to slide out under resting pointer, click there over a row ->
    // keeps bar open without triggering the row, leaves .read-foot completely still (0px shift), stays open when moving away, and leaves on press beside / Esc / fold / Ctrl+\
    const hashBeforeEdge = await page.evaluate(() => location.hash);
    const footBeforePeek = await page.evaluate(() =>
      [...document.querySelectorAll('.reading-host > .read-foot button, .reading-host > .read-foot .read-place > *')]
        .filter(el => !el.hidden && getComputedStyle(el).display !== 'none' && el.getBoundingClientRect().width > 0)
        .map(el => ({ t: el.textContent.trim(), l: Math.round(el.getBoundingClientRect().left), y: Math.round(el.getBoundingClientRect().top) })),
    );
    await page.mouse.move(960, 540);
    await page.mouse.move(4, 540, { steps: 10 });
    await page.waitForFunction(() => document.documentElement.dataset.railPeek === 'true' && document.getElementById('head').getBoundingClientRect().left >= -1, null, { timeout: 2500 });
    const footDuringPeek = await page.evaluate(() =>
      [...document.querySelectorAll('.reading-host > .read-foot button, .reading-host > .read-foot .read-place > *')]
        .filter(el => !el.hidden && getComputedStyle(el).display !== 'none' && el.getBoundingClientRect().width > 0)
        .map(el => ({ t: el.textContent.trim(), l: Math.round(el.getBoundingClientRect().left), y: Math.round(el.getBoundingClientRect().top) })),
    );
    assert.deepEqual(footDuringPeek, footBeforePeek, 'Peeking left bar must move 0px of Reader foot controls');
    await page.mouse.click(4, 540);
    await page.mouse.move(960, 540, { steps: 10 });
    await page.waitForTimeout(320);
    assert.equal(await page.evaluate(() => document.documentElement.dataset.railPeek), 'true', 'mouse press at edge after peek slid out must keep bar open when pointer moves away');
    assert.equal(await page.evaluate(() => location.hash), hashBeforeEdge, 'first press after peek slid in must not trigger a row underneath');
    await page.mouse.click(960, 540);
    await page.waitForFunction(() => !document.documentElement.dataset.railPeek);
    assert.equal(await page.evaluate(() => document.getElementById('head').contains(document.activeElement)), false, 'press beside must move focus out of hidden #head');
    assert.equal(await page.evaluate(() => window.AX.state.page.flow.sheetIndex), sheetBeforeEdge, 'press beside must not turn the page');

    // Same at 1280x800 directly over another chapter link: first press keeps bar open without switching chapters,
    // and pressing the outer left margin outside the compact handle still turns the page back.
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.waitForTimeout(150);
    await page.keyboard.press('ArrowRight');
    await page.waitForFunction(() => document.body.classList.contains('book-away') && !document.documentElement.dataset.railPeek);
    const chY = await page.evaluate(() => {
      const other = [...document.querySelectorAll('#rail-here .rh-ch:not(.on)')].find((el) => {
        const r = el.getBoundingClientRect();
        return r.height > 0 && r.top > 260 && r.bottom < 700;
      });
      if (!other) return 460;
      const r = other.getBoundingClientRect();
      return Math.round((r.top + r.bottom) / 2);
    });
    const hashBefore1280 = await page.evaluate(() => location.hash);
    await page.mouse.move(4, chY, { steps: 10 });
    await page.waitForFunction(() => document.documentElement.dataset.railPeek === 'true' && document.getElementById('head').getBoundingClientRect().left >= -1, null, { timeout: 2500 });
    const narrow1280 = await page.evaluate(() => {
      const headR = document.getElementById('head').getBoundingClientRect();
      const wm = document.querySelector('#head .wordmark');
      return { headW: Math.round(headR.width), wmScroll: wm ? Math.ceil(wm.scrollWidth) : 0, wmClient: wm ? Math.ceil(wm.clientWidth) : 0 };
    });
    assert.ok(narrow1280.headW <= 222, `1280 facing-pages peek should take least width (220px), got ${JSON.stringify(narrow1280)}`);
    assert.ok(narrow1280.wmScroll <= narrow1280.wmClient + 1, `1280 narrow wordmark must not truncate: ${JSON.stringify(narrow1280)}`);
    await page.mouse.click(4, chY);
    await page.mouse.move(640, 400, { steps: 10 });
    await page.waitForTimeout(320);
    assert.equal(await page.evaluate(() => document.documentElement.dataset.railPeek), 'true', '1280x800 press at edge over chapter row must keep bar open');
    assert.equal(await page.evaluate(() => location.hash), hashBefore1280, '1280x800 first press after peek slid in must not open chapter underneath');
    await page.keyboard.press('Escape');
    await page.waitForFunction(() => !document.documentElement.dataset.railPeek);

    // Pressing left outer margin outside the centered handle turns the page back at 1280x800
    const sheetBeforeBackTurn = await page.evaluate(() => window.AX.state.page.flow.sheetIndex);
    if (sheetBeforeBackTurn > 0) {
      await page.mouse.click(24, 150);
      await page.waitForFunction((prev) => window.AX.state.page.flow.sheetIndex < prev, sheetBeforeBackTurn, { timeout: 4000 });
      assert.equal(await page.evaluate(() => !!document.documentElement.dataset.railPeek), false, 'back-turn press on outer margin must not open rail');
    }
    await page.setViewportSize({ width: 1920, height: 1080 });
    await page.waitForTimeout(150);
    const sheetBeforeTouch = await page.evaluate(() => window.AX.state.page.flow.sheetIndex);

    // Touch tap on #rail-edge opens; next touch tap beside closes
    const edgeBox = await page.locator('#rail-edge').boundingBox();
    assert.ok(edgeBox && edgeBox.width > 0, '#rail-edge must be visible when folded');
    await page.touchscreen.tap(Math.max(2, edgeBox.x + edgeBox.width / 2), edgeBox.y + edgeBox.height / 2);
    await page.waitForFunction(() => document.documentElement.dataset.railPeek === 'true');
    await page.touchscreen.tap(960, 540);
    await page.waitForFunction(() => !document.documentElement.dataset.railPeek);
    assert.equal(await page.evaluate(() => window.AX.state.page.flow.sheetIndex), sheetBeforeTouch, 'touch tap beside must not turn the page');

    // Keyboard activation of #rail-edge opens with focus in #head; next press beside closes
    await page.evaluate(() => document.getElementById('rail-edge').focus());
    await page.keyboard.press('Enter');
    await page.waitForFunction(() => document.documentElement.dataset.railPeek === 'true');
    assert.equal(await page.evaluate(() => document.getElementById('head').contains(document.activeElement)), true, 'keyboard #rail-edge must move focus into #head');
    await page.mouse.click(960, 540);
    await page.waitForFunction(() => !document.documentElement.dataset.railPeek);

    // Bring foot bar back into view for the next check
    await page.mouse.move(960, 1060, { steps: 6 });
    await page.waitForFunction(() => !document.body.classList.contains('book-away'));
  });

  await runner.check('Reader scrolled starts folded for full reading width, hover-peek moves 0px, and keeping it open docks panels and text clear of the bar', async () => {
    await page.locator('.read-foot button.foot-pages:has-text("Pages")').click();
    await page.waitForSelector('.book.scrolled .blk', { timeout: 15000 });
    await page.waitForFunction(() => document.documentElement.dataset.railFolded === 'true');
    await page.waitForTimeout(250);

    // Hover-peek overlays without moving text (track the same visible paragraph node across peek)
    await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
    const foldedBefore = await page.evaluate(() => {
      const blks = [...document.querySelectorAll('.book .blk')];
      const el = blks.find((b) => {
        const r = b.getBoundingClientRect();
        return r.top >= 0 && r.bottom <= window.innerHeight && r.height > 10;
      }) || blks.find((b) => {
        const r = b.getBoundingClientRect();
        return r.bottom > 40 && r.top < window.innerHeight - 40 && r.height > 10;
      }) || blks[0];
      window.__peekBlk = el;
      const r = el.getBoundingClientRect();
      return { x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width), h: Math.round(r.height) };
    });
    await page.mouse.move(2, 420);
    await page.waitForFunction(() => document.documentElement.dataset.railPeek === 'true', null, { timeout: 2500 });
    const duringPeek = await page.evaluate(() => {
      const r = (window.__peekBlk?.isConnected ? window.__peekBlk : document.querySelector('.book .blk')).getBoundingClientRect();
      delete window.__peekBlk;
      return { x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width), h: Math.round(r.height) };
    });
    assert.deepEqual(duringPeek, foldedBefore, 'hover-peek in scrolled Reader must move 0px of text');
    await page.mouse.move(960, 540);
    await page.waitForFunction(() => !document.documentElement.dataset.railPeek, null, { timeout: 4000 });

    // Opening with #rail-edge pins it open and docks #main cleanly beside the bar
    await page.locator('#rail-edge').click();
    await page.waitForFunction(() => !document.documentElement.dataset.railFolded && document.getElementById('head').getBoundingClientRect().left >= -1, null, { timeout: 3000 });
    const hasLink = await page.locator('#rail-here .rh-link:has-text("Notes on this book")').isVisible();
    assert.equal(hasLink, true);
    const dockedGeo = await page.evaluate(() => {
      const h = document.getElementById('head').getBoundingClientRect();
      const m = document.getElementById('main').getBoundingClientRect();
      return { headR: Math.round(h.right), mainL: Math.round(m.left) };
    });
    assert.ok(Math.abs(dockedGeo.mainL - dockedGeo.headR) <= 2, `kept-open scrolled Reader must dock beside bar: ${JSON.stringify(dockedGeo)}`);

    // While the left bar is open, Reader foot hides duplicate Contents; pressing C focuses the bar's contents without laying a sheet over it
    const footContentsHidden = await page.evaluate(() => {
      const btn = document.querySelector('.reading-host > .read-foot button[title^="Contents"]');
      return !btn || getComputedStyle(btn).display === 'none';
    });
    assert.equal(footContentsHidden, true, 'Reader foot Contents button must hide while left bar is open');
    await page.keyboard.press('c');
    const contentsState = await page.evaluate(() => ({
      panelOpen: Boolean(document.querySelector('.page-panel:not([hidden])')),
      focusInRail: Boolean(document.getElementById('rail-here')?.contains(document.activeElement)),
    }));
    assert.equal(contentsState.panelOpen, false, 'Contents must not lay a duplicate sheet over an open left bar');
    assert.equal(contentsState.focusInRail, true, 'Contents must move focus into the bar contents list');

    // #1507 Word leaf stays clear of the open left column and inside the viewport
    await page.evaluate(() => {
      const p = document.querySelector('.book .column p.blk, .book .column .blk');
      if (!p) return;
      const walker = document.createTreeWalker(p, NodeFilter.SHOW_TEXT);
      let node;
      while ((node = walker.nextNode())) {
        const m = /[A-Za-z]{5,}/.exec(node.nodeValue || '');
        if (m) {
          const range = document.createRange();
          range.setStart(node, m.index);
          range.setEnd(node, m.index + m[0].length);
          const sel = window.getSelection();
          sel.removeAllRanges();
          sel.addRange(range);
          break;
        }
      }
    });
    await page.keyboard.press('w');
    await page.waitForSelector('.at-leaf:not([hidden])', { timeout: 10000 });
    const leafGeo = await page.evaluate(() => {
      const h = document.getElementById('head').getBoundingClientRect();
      const leafEl = document.querySelector('.at-leaf:not([hidden])');
      const l = leafEl.getBoundingClientRect();
      const bodyCs = getComputedStyle(leafEl.querySelector('.lf-body'));
      return { headR: Math.round(h.right), left: Math.round(l.left), top: Math.round(l.top), bottom: Math.round(l.bottom), vh: window.innerHeight, outlineOffset: bodyCs.outlineOffset };
    });
    assert.ok(leafGeo.left >= leafGeo.headR, `Word leaf must not lie under open left column: ${JSON.stringify(leafGeo)}`);
    assert.ok(leafGeo.top >= 0 && leafGeo.bottom <= leafGeo.vh, `Word leaf must stay inside viewport: ${JSON.stringify(leafGeo)}`);
    assert.ok(parseFloat(leafGeo.outlineOffset) <= 0, `Word leaf focus outline must not stick out over leaf edges: ${JSON.stringify(leafGeo)}`);
    await page.keyboard.press('Escape');
    await page.waitForFunction(() => !document.querySelector('.at-leaf:not([hidden])'), null, { timeout: 4000 });

    await page.locator('#rail-fold').click();
    await page.waitForFunction(() => document.documentElement.dataset.railFolded === 'true');
    const backToFull = await page.evaluate(() => Math.round(document.getElementById('main').getBoundingClientRect().left));
    assert.equal(backToFull, 0, 'folding scrolled Reader restores full width');
    await page.locator('#rail-edge').click();
    await page.waitForFunction(() => !document.documentElement.dataset.railFolded);
    await page.locator('#rail-fold').click();
    await page.waitForFunction(() => document.documentElement.dataset.railFolded === 'true');
  });

  await runner.check('Studio dashboard hides duplicate header links while open, restores them on fold, and aligns Notes in Project', async () => {
    await page.evaluate(id => window.AX.go(`#studio/${id}/home`), ms1.id);
    await page.waitForSelector('.page.studio-table .tb-head .tb-write-btn', { timeout: 15000 });
    const homeOpen = await page.evaluate(() => {
      const vis = sel => {
        const el = document.querySelector(sel);
        if (!el) return false;
        const cs = getComputedStyle(el);
        return cs.display !== 'none' && cs.clipPath !== 'inset(50%)';
      };
      const title = document.querySelector('.tb-title-text')?.getBoundingClientRect();
      const stats = document.querySelector('.tb-stats')?.getBoundingClientRect();
      const cont = document.querySelector('.tb-write-btn')?.getBoundingClientRect();
      const head = document.querySelector('.tb-head')?.getBoundingClientRect();
      const railItems = [...document.querySelectorAll('#rail-here .rh-item')].map(x => x.textContent.trim());
      return {
        toolsVis: [...document.querySelectorAll('.tb-ways .tb-way')].some(el => getComputedStyle(el).display !== 'none'),
        sameLine: !!title && !!stats && !!cont && Math.abs(title.top - cont.top) < 28 && Math.abs(stats.bottom - title.bottom) < 24 && head.height < 84,
        railItems,
      };
    });
    assert.equal(homeOpen.toolsVis, false, 'Studio dashboard .tb-ways links must hide while left bar is open');
    assert.equal(homeOpen.sameLine, true, 'Studio home title, words, and Write must stay on one line');
    for (const needed of ['People', 'Notes', 'History', 'Export']) {
      assert.ok(homeOpen.railItems.includes(needed), `Studio rail missing ${needed}: ${homeOpen.railItems.join(', ')}`);
    }
    for (const gone of ['Days', 'Versions', 'All projects']) assert.equal(homeOpen.railItems.includes(gone), false, `Studio rail still says ${gone}`);

    // With no notes folder attached yet, clicking Notes in the bar opens the folder chooser leaf and attaches cleanly
    await page.waitForSelector('.page.studio-table .tb-way-notes', { state: 'attached', timeout: 8000 });
    await page.locator('#rail-here .rh-studio-notes').click();
    await page.waitForSelector('.page.studio-table .tb-notes-leaf:not([hidden]) .tb-new-folder-input', { timeout: 8000 });
    assert.equal(await page.locator('#rail-here .rh-studio-notes').getAttribute('aria-expanded'), 'true');
    await page.fill('.tb-new-folder-input', 'Harbour Dossier');
    await page.click('.tb-new-folder-btn');
    await page.waitForSelector('.tb-notes-leaf', { state: 'hidden', timeout: 8000 });
    await page.waitForFunction(() => document.querySelector('#rail-here .rh-studio-notes')?.getAttribute('href')?.includes('Harbour%20Dossier'), null, { timeout: 8000 });

    // Folding restores .tb-ways links
    await page.locator('#rail-fold').click();
    await page.waitForFunction(() => document.documentElement.dataset.railFolded === 'true');
    const homeFolded = await page.evaluate(() => ({
      toolsVis: [...document.querySelectorAll('.tb-ways .tb-way')].every(el => getComputedStyle(el).display !== 'none'),
    }));
    assert.deepEqual(homeFolded, { toolsVis: true });
    await page.locator('#rail-edge').click();
    await page.waitForFunction(() => !document.documentElement.dataset.railFolded);

    // Blank sheet (no manuscripts yet) counts as writing: starts folded so first typed words do not jump the sheet
    await page.evaluate(async () => {
      const { A } = await import('/ui/js/archive.js');
      window.__savedMs = A.manuscripts;
      A.manuscripts = [];
      window.AX.go('#studio/new');
    });
    await page.waitForSelector('#main .writing-page.blank-sheet', { timeout: 10000 });
    await page.waitForFunction(() => document.documentElement.dataset.railFolded === 'true');
    const blankFolded = await page.evaluate(async () => {
      const res = {
        folded: document.documentElement.dataset.railFolded === 'true',
        mainLeft: Math.round(document.getElementById('main').getBoundingClientRect().left),
      };
      if (window.__savedMs) {
        const { A } = await import('/ui/js/archive.js');
        A.manuscripts = window.__savedMs;
        delete window.__savedMs;
      }
      return res;
    });
    assert.deepEqual(blankFolded, { folded: true, mainLeft: 0 }, 'Blank sheet must start folded at full width');

    // Focusing #ask inside #head while Studio writing opens slowly keeps #head usable & focused (never inert) until focus leaves
    await page.evaluate(id => window.AX.go(`#studio/${id}/home`), ms1.id);
    await page.waitForSelector('.page.studio-table .tb-write-btn', { timeout: 10000 });
    await page.waitForFunction(() => !document.documentElement.dataset.railFolded);
    let releaseSlow = null;
    let slowHit = null;
    const hitPromise = new Promise((resolve) => { slowHit = resolve; });
    const slowMs = '**/api/manuscripts/ms-sixty-chapters/draft';
    await page.route(slowMs, async (route) => {
      slowHit();
      await new Promise((resolve) => { releaseSlow = resolve; });
      await route.continue();
    }, { times: 1 });
    await page.locator('#to-settings').focus();
    await page.evaluate(h => window.AX.go(h), `#studio/ms-sixty-chapters/01`);
    await hitPromise;
    await page.locator('#ask').focus();
    releaseSlow();
    await page.unroute(slowMs);
    await page.waitForSelector('.writing-page .cm-content', { timeout: 15000 });
    await page.waitForTimeout(120);
    const focusedDuringAutoFold = await page.evaluate(() => ({
      activeId: document.activeElement?.id || '',
      headInert: document.getElementById('head').inert,
      peek: document.documentElement.dataset.railPeek === 'true',
    }));
    assert.equal(focusedDuringAutoFold.activeId, 'ask', 'Auto-fold must never steal keyboard focus out of #head');
    assert.equal(focusedDuringAutoFold.headInert, false, '#head must never become inert while it holds focus');
    assert.equal(focusedDuringAutoFold.peek, true, '#head must stay visible while focused during auto-fold');
    // Leaving #head folds the bar softly
    await page.locator('.writing-page .cm-content').click();
    await page.waitForFunction(() => !document.documentElement.dataset.railPeek && document.getElementById('head').inert, null, { timeout: 4000 });
    await page.waitForTimeout(450);
  });

  await runner.check('Studio writing folds while you write, and when opened embeds Chapters/Notes drawer and stands beside Find, Ask, Contents, Versions and the page', async () => {
    await page.evaluate(h => window.AX.go(h), `#studio/ms-sixty-chapters/01`);
    await page.waitForSelector('.writing-page .cm-content', { timeout: 15000 });
    await page.waitForFunction(() => document.documentElement.dataset.railFolded === 'true');

    // Starts folded while you write: full-width page and Contents/Ask remain in the foot
    const foldedStart = await page.evaluate(() => ({
      folded: document.documentElement.dataset.railFolded === 'true',
      mainLeft: Math.round(document.getElementById('main').getBoundingClientRect().left),
      footBtns: [...document.querySelectorAll('.desk-host > .read-foot button')].filter(b => getComputedStyle(b).display !== 'none' && !b.hidden).map(b => b.textContent.trim()),
    }));
    assert.equal(foldedStart.folded, true, 'Studio writing must start folded');
    assert.equal(foldedStart.mainLeft, 0, 'Studio writing starts at left: 0 while folded');
    assert.ok(foldedStart.footBtns.includes('Contents') && foldedStart.footBtns.includes('Ask'), `folded Studio foot must show Contents and Ask: ${foldedStart.footBtns.join(', ')}`);

    // Peeking by resting pointer at the left edge moves 0px of the writing column; moving away folds back with 0px shift
    const colBeforePeek = await page.evaluate(() => Math.round(document.querySelector('.writing-page .cm-content').getBoundingClientRect().x));
    await page.mouse.move(4, 420, { steps: 10 });
    await page.waitForFunction(() => document.documentElement.dataset.railPeek === 'true', null, { timeout: 2500 });
    await page.waitForTimeout(160);
    const colDuringPeek = await page.evaluate(() => Math.round(document.querySelector('.writing-page .cm-content').getBoundingClientRect().x));
    assert.equal(colDuringPeek, colBeforePeek, `peeking in Studio must move writing column 0px (was ${colBeforePeek}, now ${colDuringPeek})`);
    await page.mouse.move(960, 540, { steps: 10 });
    await page.waitForFunction(() => !document.documentElement.dataset.railPeek, null, { timeout: 4000 });
    const colAfterFold = await page.evaluate(() => Math.round(document.querySelector('.writing-page .cm-content').getBoundingClientRect().x));
    assert.equal(colAfterFold, colBeforePeek, `folding peek back in Studio must move writing column 0px (was ${colBeforePeek}, now ${colAfterFold})`);

    // Human hand: move slowly to edge over a chapter row, wait for peek, click right there, move away ->
    // keeps bar open (docked beside #main), embeds Chapters/Notes drawer via placeIn, and never opens the chapter underneath
    const studioHashBefore = await page.evaluate(() => location.hash);
    await page.mouse.move(4, 460, { steps: 10 });
    await page.waitForFunction(() => document.documentElement.dataset.railPeek === 'true' && document.getElementById('head').getBoundingClientRect().left >= -1, null, { timeout: 2500 });
    await page.mouse.click(4, 460);
    await page.waitForFunction(() => !document.documentElement.dataset.railFolded && document.documentElement.dataset.rail === 'dock');
    await page.waitForSelector('#rail-here .pp-toc.embedded .pp-tabs', { timeout: 10000 });
    await page.mouse.move(960, 540, { steps: 10 });
    await page.waitForTimeout(320);
    assert.equal(await page.evaluate(() => !document.documentElement.dataset.railFolded), true, 'mouse press at edge after peek slid out in Studio must keep bar open when moving away');
    assert.equal(await page.evaluate(() => location.hash), studioHashBefore, 'Studio edge press after peek slid in must not open chapter underneath');

    const desk = await page.evaluate(() => {
      const head = document.getElementById('head').getBoundingClientRect();
      const main = document.getElementById('main').getBoundingClientRect();
      const pageEl = document.querySelector('.writing-page').getBoundingClientRect();
      const footBtns = [...document.querySelectorAll('.desk-host > .read-foot button')].filter(b => getComputedStyle(b).display !== 'none' && !b.hidden).map(b => b.textContent.trim());
      const drawer = document.querySelector('#rail-here .rh-studio-drawer');
      const list = document.querySelector('#rail-here .pp-toc.embedded .pp-list');
      const pinned = document.querySelector('#rail-here .rh-pinned');
      const drRect = drawer?.getBoundingClientRect();
      const pinRect = pinned?.getBoundingClientRect();
      const projTexts = [...document.querySelectorAll('#rail-here .rh-proj-list .rh-item')].map(x => x.textContent.trim());
      const tabTexts = [...document.querySelectorAll('#rail-here .pp-tabs [role="tab"]')].map(x => x.textContent.trim());
      const emb = document.querySelector('#rail-here .desk-panel.pp-toc.embedded');
      const embCs = emb ? getComputedStyle(emb) : null;
      return {
        headRight: Math.round(head.right),
        mainLeft: Math.round(main.left),
        pageLeft: Math.round(pageEl.left),
        footBtns,
        tabTexts,
        chCount: document.querySelectorAll('#rail-here .pp-toc.embedded .pp-row.chapter').length,
        chScrolls: !!list && list.scrollHeight > list.clientHeight + 200,
        pinnedInSight: !!pinRect && !!drRect && pinRect.top >= drRect.bottom - 2 && pinRect.bottom <= window.innerHeight + 1,
        projTexts,
        embBg: embCs?.backgroundColor || '',
        embBorder: embCs?.borderRightWidth || '',
      };
    });
    assert.ok(desk.mainLeft >= desk.headRight - 1, `open Studio bar must dock beside #main, not cover it: ${JSON.stringify(desk)}`);
    assert.ok(desk.pageLeft >= desk.headRight - 1, `writing page must stand beside open bar: ${JSON.stringify(desk)}`);
    assert.ok(desk.tabTexts.some(t => /^Chapters|^Sections/.test(t)) && desk.tabTexts.some(t => /^Notes/.test(t)), `Studio drawer tabs missing: ${desk.tabTexts.join(', ')}`);
    assert.equal(desk.embBg, 'rgba(0, 0, 0, 0)', `embedded Studio drawer must share column paper, got ${desk.embBg}`);
    assert.equal(desk.embBorder, '0px', `embedded Studio drawer must not draw a nested box border, got ${desk.embBorder}`);
    assert.equal(desk.chCount, 60, `expected 60 chapters in embedded drawer, got ${desk.chCount}`);
    assert.equal(desk.chScrolls, true, '60 chapters must scroll inside embedded drawer .pp-list');
    assert.equal(desk.pinnedInSight, true, 'Project and Projects must stay in sight below embedded drawer');
    assert.deepEqual(desk.projTexts, [], 'other projects stand at the title, not in the bar');
    assert.equal(desk.footBtns.some(t => /^Contents\b/.test(t)), false, `Contents should hide in Studio foot while bar is open: ${desk.footBtns.join(', ')}`);
    assert.equal(desk.footBtns.some(t => /^Ask\b/.test(t)), false, `Ask should hide in Studio foot while bar is open: ${desk.footBtns.join(', ')}`);
    assert.ok(desk.footBtns.includes('Beside') && desk.footBtns.includes('Find') && desk.footBtns.includes('Insert') && desk.footBtns.includes('Type'), `expected foot buttons missing: ${desk.footBtns.join(', ')}`);

    // Switching to Notes tab inside the embedded Studio left column works cleanly
    await page.locator('#rail-here .pp-tabs button:has-text("Notes")').click();
    await page.waitForSelector('#rail-here .pp-notes-pane:not([hidden])', { timeout: 5000 });
    await page.locator('#rail-here .pp-tabs button:has-text("Chapters")').click();
    await page.waitForSelector('#rail-here .pp-list:not([hidden])', { timeout: 5000 });

    // Opening the left bar on a later chapter scrolls the active chapter into view inside #rail-here
    await page.locator('#rail-fold').click();
    await page.waitForFunction(() => document.documentElement.dataset.railFolded === 'true');
    const msId = await page.evaluate(() => location.hash.split('/')[1]);
    await page.evaluate((id) => { location.hash = `#studio/${id}/35`; }, msId);
    await page.waitForFunction(() => location.hash.endsWith('/35'));
    await page.locator('#rail-edge').click();
    await page.waitForSelector('#rail-here.is-studio .pp-list .pp-row.here');
    await page.waitForFunction(() => {
      const list = document.querySelector('#rail-here.is-studio .pp-list');
      const row = list?.querySelector('.pp-row.here');
      if (!list || !row) return false;
      const lr = list.getBoundingClientRect();
      const rr = row.getBoundingClientRect();
      return rr.height > 0 && rr.top >= lr.top - 2 && rr.bottom <= lr.bottom + 2;
    }, null, { timeout: 4000 });

    // #1539 Insert menu stays clear of the open left column and closes cleanly
    await page.locator('.desk-host > .read-foot button:has-text("Insert")').click();
    await page.waitForSelector('.menu-list', { timeout: 5000 });
    const menuGeo = await page.evaluate(() => {
      const h = document.getElementById('head').getBoundingClientRect();
      const m = document.querySelector('.menu-list').getBoundingClientRect();
      return { headR: Math.round(h.right), menuL: Math.round(m.left) };
    });
    assert.ok(menuGeo.menuL >= menuGeo.headR, `Studio Insert menu must clear left column: ${JSON.stringify(menuGeo)}`);
    await page.keyboard.press('Escape');
    await page.waitForFunction(() => !document.querySelector('.menu-list'), null, { timeout: 4000 });

    const assertBesideRail = async (sel, label) => {
      await page.waitForSelector(sel, { timeout: 10000 });
      await page.waitForFunction((s) => {
        const el = document.querySelector(s);
        if (!el) return false;
        const head = document.getElementById('head').getBoundingClientRect();
        const r = el.getBoundingClientRect();
        const anims = typeof el.getAnimations === 'function' ? el.getAnimations() : [];
        return r.width > 0 && r.left >= head.right - 1 && anims.every((a) => a.playState !== 'running');
      }, sel, { timeout: 4000 });
      const box = await page.evaluate((s) => {
        const head = document.getElementById('head').getBoundingClientRect();
        const el = document.querySelector(s)?.getBoundingClientRect();
        return { headRight: Math.round(head.right), left: el ? Math.round(el.left) : -1, width: el ? Math.round(el.width) : 0 };
      }, sel);
      assert.ok(box.width > 0 && box.left >= box.headRight - 1, `${label} must stand beside open bar, not under it: ${JSON.stringify(box)}`);
    };

    // Find stands beside the open bar
    await page.keyboard.press('Control+f');
    await assertBesideRail('#main .desk-panel:not([hidden])', 'Studio Find');
    await page.keyboard.press('Escape');
    await page.waitForFunction(() => !document.querySelector('#main .desk-panel:not([hidden])'));

    // Ask stands beside the open bar
    await page.keyboard.press('Alt+k');
    await assertBesideRail('#main .thr-asking:not([hidden])', 'Studio Ask');
    await page.keyboard.press('Escape');
    await page.waitForFunction(() => !document.querySelector('#main .thr-asking:not([hidden])'));

    // People and History in the column open in 1 click, beside the open bar; Versions by its key
    await page.locator('#rail-here .rh-pinned button:has-text("People")').click();
    await assertBesideRail('#main .people-page:not([hidden])', 'Studio People');
    await page.keyboard.press('Escape');
    await page.locator('#rail-here .rh-pinned a:has-text("History")').click();
    await assertBesideRail('#main .desk-panel[aria-label="History"]:not([hidden])', 'Studio History');
    await page.keyboard.press('Escape');
    await page.keyboard.press('Alt+v');
    await assertBesideRail('#main .ver-panel:not([hidden]), #main .desk-panel:not([hidden])', 'Studio Versions');
    await page.keyboard.press('Escape');

    // At 1280x800, opening Find with the bar open still stands beside the bar
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.keyboard.press('Control+f');
    await assertBesideRail('#main .desk-panel:not([hidden])', 'Studio Find at 1280x800');
    await page.keyboard.press('Escape');
    await page.setViewportSize({ width: 1920, height: 1080 });

    // Only the page auto-folds and restores
    await page.keyboard.press('Alt+p');
    await page.waitForFunction(() => document.body.classList.contains('only-page') && document.documentElement.dataset.railFolded === 'true');
    await page.keyboard.press('Alt+p');
    await page.waitForFunction(() => !document.body.classList.contains('only-page') && !document.documentElement.dataset.railFolded);

    // Folding with Ctrl+\ restores full width and foot buttons
    await page.keyboard.press('Control+\\');
    await page.waitForFunction(() => document.documentElement.dataset.railFolded === 'true');
    const foldedAfter = await page.evaluate(() => ({
      mainLeft: Math.round(document.getElementById('main').getBoundingClientRect().left),
      footBtns: [...document.querySelectorAll('.desk-host > .read-foot button')].filter(b => getComputedStyle(b).display !== 'none' && !b.hidden).map(b => b.textContent.trim()),
    }));
    assert.equal(foldedAfter.mainLeft, 0);
    assert.ok(foldedAfter.footBtns.includes('Contents') && foldedAfter.footBtns.includes('Ask'));
    await page.keyboard.press('Control+\\');
    await page.waitForFunction(() => !document.documentElement.dataset.railFolded);
    await page.keyboard.press('Control+\\');
    await page.waitForFunction(() => document.documentElement.dataset.railFolded === 'true');
  });

  await runner.check('Opening a Studio chapter from Library, Search, Notes, or the bar never unfolds and refolds the bar', async () => {
    const startWatch = () => page.evaluate(() => {
      window.__barTrace?.stop();
      const html = document.documentElement, head = document.getElementById('head'), main = document.getElementById('main');
      const folds = [html.dataset.railFolded === 'true'];
      const headWidths = [Math.round(head.getBoundingClientRect().width)];
      const mainLefts = [Math.round(main.getBoundingClientRect().left)];
      const recordFold = () => {
        const cur = html.dataset.railFolded === 'true';
        if (folds[folds.length - 1] !== cur) folds.push(cur);
        const ml = Math.round(main.getBoundingClientRect().left);
        if (mainLefts[mainLefts.length - 1] !== ml) mainLefts.push(ml);
      };
      const mo = new MutationObserver(recordFold);
      mo.observe(html, { attributes: true, attributeFilter: ['data-rail-folded'] });
      const ro = new ResizeObserver(() => {
        const hw = Math.round(head.getBoundingClientRect().width);
        if (headWidths[headWidths.length - 1] !== hw) headWidths.push(hw);
        recordFold();
      });
      ro.observe(head); ro.observe(main);
      window.__barTrace = {
        stop() { mo.disconnect(); ro.disconnect(); },
        read() { recordFold(); mo.disconnect(); ro.disconnect(); return { folds, headWidths, mainLefts, folded: html.dataset.railFolded === 'true' }; },
      };
    });
    const finishAndCheck = async (label, expectAlreadyFolded) => {
      await page.waitForSelector('.writing-page .cm-content', { timeout: 15000 });
      await page.waitForFunction(() => document.documentElement.dataset.railFolded === 'true');
      await page.locator('.writing-page .cm-content').click();
      await page.keyboard.type(' ');
      await page.keyboard.press('Backspace');
      const res = await page.evaluate(() => window.__barTrace.read());
      assert.equal(res.folded, true, `${label}: bar must be folded while writing`);
      assert.equal(res.headWidths.length, 1, `${label}: #head width must not change: ${JSON.stringify(res)}`);
      assert.deepEqual(res.folds, expectAlreadyFolded ? [true] : [false, true], `${label}: bar must not unfold and refold: ${JSON.stringify(res)}`);
      assert.ok(res.mainLefts.at(-1) === 0 && res.mainLefts.length <= (expectAlreadyFolded ? 1 : 2), `${label}: #main left edge bounced: ${JSON.stringify(res)}`);
    };

    // 1. From Library: open a manuscript chapter
    await page.evaluate(() => window.AX.go('#library'));
    await page.waitForSelector('.page.library .shelf [id^="book-"]', { timeout: 15000 });
    await page.evaluate(() => window.AX.go('#library/ms-sixty-chapters'));
    await page.waitForSelector('.page.library .shelf #book-ms-sixty-chapters', { timeout: 8000 });
    await page.waitForFunction(() => !document.documentElement.dataset.railFolded);
    await startWatch();
    await page.locator('#book-ms-sixty-chapters').click();
    await finishAndCheck('from Library', false);

    // 2. From Search (starting folded in Reader): open a Studio chapter
    await page.evaluate(h => window.AX.go(h), `#reader/${firstTextId}`);
    await page.waitForSelector('.book .blk', { timeout: 15000 });
    await page.waitForFunction(() => document.documentElement.dataset.railFolded === 'true');
    await startWatch();
    await page.keyboard.press('Control+k');
    await page.locator('#finder input').fill('Watch 2: Bearings');
    await page.waitForSelector('.fi-list[aria-busy=false]');
    await page.keyboard.press('Enter');
    await finishAndCheck('from Search', true);

    // 3. From Notes: press the Studio chapter resume link in the bar
    await page.evaluate(() => window.AX.go('#human-memory'));
    await page.waitForSelector('#rail-here.is-notes > .nt-col', { timeout: 15000 });
    await page.waitForFunction(() => !document.documentElement.dataset.railFolded);
    await page.waitForSelector('#places .rail-resume[data-resume="studio"]:not([hidden])', { timeout: 8000 });
    await startWatch();
    await page.locator('#places .rail-resume[data-resume="studio"]').click();
    await finishAndCheck('from Notes', false);

    // 4. From the bar itself (Studio dashboard -> chapter in #rail-here)
    await page.evaluate(() => window.AX.go('#studio/ms-sixty-chapters/home'));
    await page.waitForSelector('#rail-here a[href="#studio/ms-sixty-chapters/03"]', { timeout: 15000 });
    await page.waitForFunction(() => !document.documentElement.dataset.railFolded);
    await startWatch();
    await page.locator('#rail-here a[href="#studio/ms-sixty-chapters/03"]').click();
    await finishAndCheck('from the bar', false);
    await page.keyboard.press('Control+\\');
    await page.waitForFunction(() => !document.documentElement.dataset.railFolded);
    await page.keyboard.press('Control+\\');
    await page.waitForFunction(() => document.documentElement.dataset.railFolded === 'true');
  });

  await runner.check('Notes adopts its live .nt-col into #rail-here with no duplicate left column', async () => {
    await page.evaluate(() => window.AX.go('#human-memory'));
    await page.waitForSelector('#rail-here.is-notes > .nt-col', { timeout: 15000 });
    const counts = await page.evaluate(() => {
      const footBtns = [...document.querySelectorAll('#rail-here .nc-foot button, #rail-here .nc-foot a')].filter(b => b.offsetParent !== null);
      const footGap = footBtns.length >= 2 ? Math.round(footBtns[1].getBoundingClientRect().left - footBtns[0].getBoundingClientRect().right) : null;
      return {
        inRail: document.querySelectorAll('#rail-here > .nt-col').length,
        inMain: document.querySelectorAll('#main .nt-col').length,
        footGap,
      };
    });
    assert.deepEqual({ inRail: counts.inRail, inMain: counts.inMain }, { inRail: 1, inMain: 0 });
    assert.ok(counts.footGap == null || counts.footGap >= 8, `Notes rail foot buttons must have clear spacing: ${JSON.stringify(counts)}`);

    // On a small window (1100x700) when folded, Notes restores its folder column on the page and Settings restores .set-nav
    await page.setViewportSize({ width: 1100, height: 700 });
    await page.waitForFunction(() => document.documentElement.dataset.railFolded === 'true');
    const notesSmall = await page.evaluate(() => ({
      inMain: document.querySelectorAll('#main .nts > .nt-col').length,
      inRail: document.querySelectorAll('#rail-here > .nt-col').length,
    }));
    assert.deepEqual(notesSmall, { inMain: 1, inRail: 0 }, 'folded small-window Notes must restore .nt-col on the page');
    await page.evaluate(() => window.AX.go('#settings/look'));
    await page.waitForSelector('.page.settings .looks', { timeout: 15000 });
    const setNavSmall = await page.evaluate(() => getComputedStyle(document.querySelector('.page.settings > .set-nav')).display);
    assert.notEqual(setNavSmall, 'none', 'folded small-window Settings must keep .set-nav visible');
    await page.setViewportSize({ width: 1920, height: 1080 });
    await page.waitForFunction(() => !document.documentElement.dataset.railFolded);
    await page.locator('#places a[href="#human-memory"]').click();
    await page.waitForSelector('#rail-here.is-notes > .nt-col', { timeout: 15000 });
  });

  await runner.check('Graph shows views in the rail, keeps only Find in the foot while open, and restores on fold', async () => {
    await page.locator('#places a[href="#graph"]').click();
    await page.waitForFunction(() => {
      const host = document.getElementById('graph-host');
      const items = [...document.querySelectorAll('#rail-here .rh-item')].map(x => x.textContent.trim());
      return Boolean(host?.classList.contains('on'))
        && items.includes('Pictures')
        && items.includes('Days')
        && document.querySelectorAll('.gfoot > *').length > 0;
    }, null, { timeout: 15000 });
    const info = await page.evaluate(() => {
      const head = document.getElementById('head').getBoundingClientRect();
      const host = document.getElementById('graph-host').getBoundingClientRect();
      const items = [...document.querySelectorAll('#rail-here .rh-item')].map(x => x.textContent.trim());
      const gfootVisible = [...document.querySelectorAll('.gfoot > *')]
        .filter(el => getComputedStyle(el).display !== 'none' && !el.hidden)
        .map(el => el.querySelector('input')?.placeholder || el.textContent.trim());
      return { headRight: Math.round(head.right), hostLeft: Math.round(host.left), hostTop: Math.round(host.top), items, gfootVisible };
    });
    assert.equal(info.hostTop, 0);
    assert.ok(Math.abs(info.hostLeft - info.headRight) <= 2, `graph host should dock beside rail: ${JSON.stringify(info)}`);
    assert.ok(info.items.includes('Pictures') && info.items.includes('Days') && info.items.includes('Legend'), `Graph rail should list Views: ${JSON.stringify(info.items)}`);
    assert.equal(info.items.includes('Uranographia'), false, `Graph rail must not list Drawing styles (moved to Settings): ${JSON.stringify(info.items)}`);
    assert.equal(info.gfootVisible.length, 1, `Graph foot should keep only Find while rail is open, got: ${JSON.stringify(info.gfootVisible)}`);
    assert.match(info.gfootVisible[0], /^Find/i);

    await page.locator('#rail-fold').click();
    await page.waitForFunction(() => document.documentElement.dataset.railFolded === 'true');
    const foldedFoot = await page.evaluate(() => [...document.querySelectorAll('.gfoot > *')].filter(el => getComputedStyle(el).display !== 'none' && !el.hidden).length);
    assert.ok(foldedFoot >= 3, `Graph foot controls should return when folded, got ${foldedFoot}`);
    await page.locator('#rail-edge').click();
    await page.waitForFunction(() => !document.documentElement.dataset.railFolded);
  });

  await runner.check('Keyboard-only navigation switches places, skips to page, folds and closes peek', async () => {
    await page.locator('#places a[href="#library"]').click();
    await page.waitForSelector('.page.library .shelf', { timeout: 15000 });
    await page.evaluate(() => document.getElementById('skip').focus());
    await page.keyboard.press('Enter');
    assert.equal(await page.evaluate(() => document.getElementById('main').contains(document.activeElement)), true);

    // Keys 1-5 (and Alt+1 while editing a note) navigate places without pointer
    await page.keyboard.press('4');
    await page.waitForSelector('#rail-here.is-notes > .nt-col', { timeout: 10000 });
    await page.keyboard.press('Alt+1');
    await page.waitForSelector('.page.library .shelf', { timeout: 10000 });

    // Fold with Ctrl+\ makes #head inert; #rail-edge Enter reveals peek, Escape dismisses it
    await page.keyboard.press('Control+\\');
    await page.waitForFunction(() => document.documentElement.dataset.railFolded === 'true');
    assert.equal(await page.evaluate(() => document.getElementById('head').inert), true, 'folded #head must be inert');
    await page.evaluate(() => document.getElementById('rail-edge')?.focus());
    await page.keyboard.press('Enter');
    await page.waitForFunction(() => !document.documentElement.dataset.railFolded);
    assert.equal(await page.evaluate(() => document.getElementById('head').inert), false, 'open #head must not be inert');
  });

  await runner.check('1280x800 docks open while narrow windows (1100x700 and 1024x720) overlay instead of pressing #main', async () => {
    await page.locator('#places a[href="#library"]').click();
    await page.waitForSelector('.page.library .shelf', { timeout: 15000 });
    try {
      await page.setViewportSize({ width: 1280, height: 800 });
      await page.waitForFunction(() => document.documentElement.dataset.rail === 'dock' && !document.documentElement.dataset.railFolded);
      const dock1280 = await page.evaluate(() => ({
        headW: Math.round(document.getElementById('head').getBoundingClientRect().width),
        mainL: Math.round(document.getElementById('main').getBoundingClientRect().left),
      }));
      assert.ok(Math.abs(dock1280.mainL - dock1280.headW) <= 2, `1280x800 must dock beside rail: ${JSON.stringify(dock1280)}`);

      for (const vp of [{ width: 1100, height: 700 }, { width: 1024, height: 720 }]) {
        await page.setViewportSize(vp);
        await page.waitForFunction(() => document.documentElement.dataset.rail === 'over' && document.documentElement.dataset.railFolded === 'true');
        const closedLeft = await page.evaluate(() => Math.round(document.getElementById('main').getBoundingClientRect().left));
        assert.equal(closedLeft, 0);
        await page.locator('#rail-edge').click();
        await page.waitForFunction(() => document.documentElement.dataset.railPeek === 'true');
        const openState = await page.evaluate(() => ({
          left: Math.round(document.getElementById('main').getBoundingClientRect().left),
          addOnPage: !!document.querySelector('.page.library .lib-lead .lib-from'),
          addInRail: !!document.querySelector('#rail-here .rh-foot :is(.rh-act, .lib-from)'),
        }));
        assert.equal(openState.left, 0, `rail must overlay at ${vp.width}x${vp.height}, not push #main`);
        assert.equal(openState.addOnPage, true, `floating overlay must not hide or steal Library header Add at ${vp.width}x${vp.height}`);
        assert.equal(openState.addInRail, true, `floating overlay still offers Add in rail at ${vp.width}x${vp.height}`);
        // Focus inside overlay then fold with Ctrl+\: focus must leave #head so Enter does not activate a hidden link
        await page.evaluate(() => document.querySelector('#places a[href="#reader"]')?.focus());
        await page.keyboard.press('Control+\\');
        await page.waitForFunction(() => !document.documentElement.dataset.railPeek);
        assert.equal(await page.evaluate(() => document.getElementById('head').contains(document.activeElement)), false, 'folding must move focus out of hidden #head');
      }
    } finally {
      await page.setViewportSize({ width: 1920, height: 1080 });
      await page.waitForFunction(() => document.documentElement.dataset.rail === 'dock');
    }
  });

  await runner.check('Agent chrome-quiet arrangement folds rail and Step back restores it', async () => {
    await page.evaluate(() => window.alexandria.direct([{
      agent: 'claude',
      verb: 'layout.arrange',
      target: { region: 'chrome' },
      params: { state: 'quiet' },
      reason: 'Quiet chrome while reading.',
    }]));
    await page.waitForFunction(() => document.body.classList.contains('chrome-quiet') && document.documentElement.dataset.railFolded === 'true');
    const stampState = await page.evaluate(() => {
      const s = document.getElementById('stamp');
      const r = s.getBoundingClientRect();
      const cs = getComputedStyle(s);
      return {
        hidden: s.hidden,
        floating: s.parentElement === document.body && s.classList.contains('stamp-floating'),
        visible: cs.visibility === 'visible' && parseFloat(cs.opacity) > 0.9 && r.width > 40 && r.height > 16,
        inert: Boolean(s.closest('[inert]')),
      };
    });
    assert.deepEqual(stampState, { hidden: false, floating: true, visible: true, inert: false }, 'Signed stamp and Step back must stay visible & reachable while bar is folded');
    await page.locator('#stamp .st-back').click();
    await page.waitForFunction(() => !document.body.classList.contains('chrome-quiet') && !document.documentElement.dataset.railFolded);
  });

  await runner.check('All eleven themes align Search / Ask / Settings to the column text lines with zero errors', async () => {
    for (const id of themes) {
      await page.evaluate(t => window.AX.userSetTheme(t, { quiet: true }), id);
      const m = await page.evaluate(() => {
        const textBox = el => {
          const r = el.getBoundingClientRect();
          const cs = getComputedStyle(el);
          return {
            left: r.left + parseFloat(cs.paddingLeft),
            right: r.right - parseFloat(cs.paddingRight),
          };
        };
        const head = document.getElementById('head').getBoundingClientRect();
        const place = textBox(document.querySelector('#places .place'));
        const search = textBox(document.getElementById('to-search'));
        const settings = textBox(document.getElementById('to-settings'));
        const label = textBox(document.querySelector('#rail-here .rh-label'));
        return {
          nav: document.documentElement.dataset.nav,
          w: Math.round(head.width),
          h: Math.round(head.height),
          leftDiffPlace: Math.abs(search.left - place.left),
          leftDiffLabel: Math.abs(search.left - label.left),
          rightDiffPlace: Math.abs(settings.right - place.right),
        };
      });
      assert.equal(m.nav, 'left');
      assert.equal(m.h, 1080);
      assert.ok(m.w >= 240 && m.w <= 340, `theme ${id} unexpected rail width ${m.w}`);
      assert.ok(m.leftDiffPlace <= 1.5, `theme ${id} Search left misaligned with Places: ${JSON.stringify(m)}`);
      assert.ok(m.leftDiffLabel <= 1.5, `theme ${id} Search left misaligned with column labels: ${JSON.stringify(m)}`);
      assert.ok(m.rightDiffPlace <= 1.5, `theme ${id} Settings right misaligned with Places: ${JSON.stringify(m)}`);
    }
  });

  await runner.check('At 1366x768 and 1280x800 Library fits shelves and order without clipping and overflowing Studio lists fade softly', async () => {
    for (const [vw, vh] of [[1366, 768], [1280, 800]]) {
      await page.setViewportSize({ width: vw, height: vh });
      for (const [theme, light] of [['mordant', 'day'], ['proof', 'night'], ['legenda', 'night'], ['lucubration', 'night']]) {
        await page.evaluate(([th, lt]) => { window.AX.userSetTheme(th, { quiet: true }); window.AX.setLight(lt); }, [theme, light]);
        await page.goto(`${srv.baseUrl}/ui/index.html#library`);
        await page.waitForSelector('#rail-here .rh-scroll', { timeout: 15000 });
        await page.evaluate(() => document.fonts.ready.then(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)))));
        const lib = await page.evaluate(() => {
          const sc = document.querySelector('#rail-here .rh-scroll');
          const sr = sc.getBoundingClientRect();
          const clipped = [...sc.querySelectorAll('.rh-item')].filter((el) => {
            const r = el.getBoundingClientRect();
            return r.top < sr.bottom - 1 && r.bottom > sr.bottom + 1;
          }).map((el) => el.textContent.trim());
          return { overflow: sc.scrollHeight - sc.clientHeight, clipped };
        });
        assert.ok(lib.overflow <= 2, `${theme}/${light} ${vw}x${vh} Library rail overflowed by ${lib.overflow}px`);
        assert.deepEqual(lib.clipped, [], `${theme}/${light} ${vw}x${vh} Library rail clipped items: ${lib.clipped}`);
      }
    }
    await page.setViewportSize({ width: 1366, height: 768 });

    await page.goto(`${srv.baseUrl}/ui/index.html#studio/ms-sixty-chapters/1`);
    await page.waitForSelector('.writing-page .cm-content', { timeout: 15000 });
    await page.locator('#rail-edge').click();
    await page.waitForSelector('#rail-here.is-studio .pp-list .pp-row', { timeout: 15000 });
    await page.waitForFunction(() => {
      const sc = document.querySelector('#rail-here.is-studio .desk-panel.pp-toc.embedded.scroll-end')
        || document.querySelector('#rail-here.is-studio .pp-list');
      return Boolean(sc?.classList.contains('rh-fade-down'));
    });
    const fades = await page.evaluate(() => {
      const list = document.querySelector('#rail-here.is-studio .desk-panel.pp-toc.embedded.scroll-end')
        || document.querySelector('#rail-here.is-studio .pp-list');
      const atTop = { up: list.classList.contains('rh-fade-up'), down: list.classList.contains('rh-fade-down') };
      list.scrollTop = 120;
      list.dispatchEvent(new Event('scroll'));
      const mid = { up: list.classList.contains('rh-fade-up'), down: list.classList.contains('rh-fade-down') };
      list.scrollTop = list.scrollHeight;
      list.dispatchEvent(new Event('scroll'));
      const end = { up: list.classList.contains('rh-fade-up'), down: list.classList.contains('rh-fade-down') };
      return { atTop, mid, end };
    });
    assert.deepEqual(fades.atTop, { up: false, down: true }, 'top of overflowing list fades down only');
    assert.deepEqual(fades.mid, { up: true, down: true }, 'middle of overflowing list fades both ways');
    assert.deepEqual(fades.end, { up: true, down: false }, 'bottom of overflowing list clears bottom fade');

    await page.setViewportSize({ width: 1920, height: 1080 });
    await page.locator('#places a[href="#library"]').click();
    await page.waitForSelector('.page.library .shelf', { timeout: 15000 });
  });

  await runner.check('At 2560x1440 and 1280x800 in Proof night, wordmark stands whole and Search / Ask / Settings stay on one line', async () => {
    try {
      await page.evaluate(() => { window.AX.userSetTheme('proof', { quiet: true }); window.AX.setLight('night'); });
      for (const [vw, vh] of [[2560, 1440], [1280, 800]]) {
        await page.setViewportSize({ width: vw, height: vh });
        await page.evaluate(() => document.fonts.ready.then(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)))));
        const geo = await page.evaluate(() => {
          const wm = document.querySelector('#head .wordmark');
          const tools = ['#to-search', '#ask', '#to-settings'].map(s => document.querySelector(s)?.getBoundingClientRect());
          return {
            wmText: wm?.textContent?.trim() || '',
            wmScroll: wm ? Math.ceil(wm.scrollWidth) : 0,
            wmClient: wm ? Math.ceil(wm.clientWidth) : 0,
            tops: tools.map(r => r ? Math.round(r.top) : -1),
            bottoms: tools.map(r => r ? Math.round(r.bottom) : -1),
          };
        });
        assert.equal(geo.wmText, 'Alexandria');
        assert.ok(geo.wmScroll <= geo.wmClient + 1, `Proof night ${vw}x${vh} wordmark truncated: ${JSON.stringify(geo)}`);
        assert.ok(Math.max(...geo.tops) - Math.min(...geo.tops) <= 2, `Proof night ${vw}x${vh} #tools wrapped onto two lines: ${JSON.stringify(geo)}`);
      }
    } finally {
      await page.setViewportSize({ width: 1920, height: 1080 });
    }
  });

  await runner.check('Folded in Reader, a new mark changes nothing in #rail-here until the bar opens, then shows the new mark', async () => {
    try {
      await page.evaluate(id => window.AX.go('#reader/' + id), firstTextId);
      await page.waitForSelector('.book .blk', { timeout: 15000 });
      await page.waitForFunction(() => document.documentElement.dataset.railFolded === 'true' && !document.documentElement.dataset.railPeek);
      await page.evaluate(() => {
        window.__railMuts = 0;
        const host = document.getElementById('rail-here');
        window.__railObs = new MutationObserver((list) => { window.__railMuts += list.length; });
        window.__railObs.observe(host, { childList: true, subtree: true, attributes: true, characterData: true });
      });
      const wordPos = await page.evaluate(() => {
        const p = [...document.querySelectorAll('.book .column p.blk, .book .column .blk')].find((el) => {
          const r = el.getBoundingClientRect();
          return r.width > 40 && r.height > 10 && r.top >= 40 && r.bottom <= window.innerHeight - 80;
        });
        if (!p) return null;
        const walker = document.createTreeWalker(p, NodeFilter.SHOW_TEXT);
        for (let n; (n = walker.nextNode());) {
          const m = n.nodeValue?.match(/[A-Za-z]{4,}/);
          if (!m) continue;
          const rg = document.createRange();
          rg.setStart(n, m.index);
          rg.setEnd(n, m.index + m[0].length);
          const r = rg.getBoundingClientRect();
          if (r.width > 4 && r.height > 4) return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) };
        }
        return null;
      });
      assert.ok(wordPos, 'expected a visible word to mark in Reader');
      await page.mouse.dblclick(wordPos.x, wordPos.y);
      await page.waitForSelector('.reading-host .selbar:not([hidden])', { timeout: 8000 });
      await page.locator('.reading-host .selbar button', { hasText: /^Mark$/i }).first().click();
      await page.waitForSelector('.book .column mark.hl', { timeout: 8000 });
      await page.waitForTimeout(200);
      const whileFolded = await page.evaluate(() => {
        window.__railObs?.disconnect();
        return {
          muts: window.__railMuts,
          hasMarksTab: [...document.querySelectorAll('#rail-here [role="tab"]')].some(b => /Marks/i.test(b.textContent)),
        };
      });
      assert.equal(whileFolded.muts, 0, `Folded Reader rail must do zero DOM work on new mark: ${JSON.stringify(whileFolded)}`);
      assert.equal(whileFolded.hasMarksTab, false, 'Folded Reader rail must defer redraw until opened');

      await page.locator('#rail-edge').click({ force: true });
      await page.waitForFunction(() => [...document.querySelectorAll('#rail-here [role="tab"]')].some(b => /Marks/i.test(b.textContent)), null, { timeout: 3000 });
      await page.locator('#rail-fold').click();
      await page.waitForFunction(() => document.documentElement.dataset.railFolded === 'true' && !document.documentElement.dataset.railPeek);
    } finally {
      await page.evaluate(() => window.AX.go('#library'));
      await page.waitForSelector('.page.library .shelf', { timeout: 15000 });
    }
  });

  await runner.check('Unknown addresses such as #search end at #library with Library’s full left bar', async () => {
    const assertLibraryAndBar = async (p, label) => {
      await p.waitForFunction(() => {
        const shelves = [...document.querySelectorAll('#rail-here .rh-item')].map(el => el.textContent.trim());
        return location.hash === '#library'
          && document.documentElement.dataset.surface === 'library'
          && Boolean(document.querySelector('.page.library .shelf'))
          && shelves.some(t => /^All books\b/i.test(t))
          && Boolean(document.querySelector('#rail-here .rh-label'));
      }, null, { timeout: 15000 });
      const info = await p.evaluate(() => ({
        hash: location.hash,
        surface: document.documentElement.dataset.surface,
        place: document.documentElement.dataset.place,
        railItems: [...document.querySelectorAll('#rail-here .rh-item')].map(el => el.textContent.trim()),
      }));
      assert.equal(info.hash, '#library', `${label}: hash must normalize to #library`);
      assert.equal(info.surface, 'library', `${label}: surface must be library`);
      assert.equal(info.place, 'library', `${label}: place must be library`);
      assert.ok(info.railItems.some(t => /^All books\b/i.test(t)), `${label}: lower rail must show Library shelves, got ${JSON.stringify(info.railItems)}`);
    };

    // 1. In-app hash navigation from Notes -> #search
    await page.locator('#places a[href="#human-memory"]').click();
    await page.waitForSelector('#rail-here.is-notes > .nt-col', { timeout: 15000 });
    await page.evaluate(() => { location.hash = '#search'; });
    await assertLibraryAndBar(page, 'hashchange #search from Notes');

    // 2. Programmatic go() to another unknown surface from Graph
    await page.locator('#places a[href="#graph"]').click();
    await page.waitForSelector('#graph-host.on', { timeout: 15000 });
    await page.evaluate(() => window.AX.go('#no-such-place/sub'));
    await assertLibraryAndBar(page, 'AX.go unknown surface from Graph');

    // 3. Cold load directly on #search
    const p2 = await ctx.newPage();
    p2.on('pageerror', err => errors.push(`pageerror(#search): ${err.message}`));
    try {
      await p2.goto(`${srv.baseUrl}/ui/index.html?nav=left&theme=mordant&light=day&nopharos=1#search`, { waitUntil: 'domcontentloaded' });
      await assertLibraryAndBar(p2, 'cold load #search');
    } finally {
      await p2.close();
    }
  });

  await runner.check('Switching back to Top restores top bar cleanly', async () => {
    await page.locator('#to-settings').click();
    await page.waitForSelector('.page.settings .looks', { timeout: 15000 });
    await page.locator('.choice[aria-label="Navigation"] button:has-text("Top")').click();
    await page.waitForFunction(() => !document.documentElement.dataset.nav);
    const topState = await page.evaluate(() => {
      const head = document.getElementById('head').getBoundingClientRect();
      const setNav = document.querySelector('.page.settings > .set-nav');
      return { headW: Math.round(head.width), headH: Math.round(head.height), setNavDisplay: getComputedStyle(setNav).display };
    });
    assert.ok(topState.headW >= 1900 && topState.headH <= 90);
    assert.notEqual(topState.setNavDisplay, 'none');
  });

  assert.deepEqual(errors, [], `Unexpected page errors:\n${errors.join('\n')}`);
} finally {
  if (browser) await browser.close();
  if (srv) await srv.stop(true);
  else fs.rmSync(dir, { recursive: true, force: true });
}

runner.finish();
