#!/usr/bin/env node
// Left navigation column (behind Settings → Look → Navigation: Top / Left):
// - Default is Top (existing top bar unchanged, left-rail controls hidden).
// - Settings → Look → Navigation toggles Top / Left and persists across reload.
// - One column holds Back, wordmark, Places (evenly spaced), contextual contents (#rail-here), and Search / Ask / Settings (aligned in every theme).
// - Nothing twice: duplicate page controls hide while the column is open and return when folded (Library, Studio writing, Studio home on one line, Graph).
// - Reading: facing pages auto-folds; edge hover waits ~250ms at rest with no button down (never opens while dragging/marking/turning) and peeks with 0px text shift.
// - Studio with 60 chapters & long names: chapters scroll in their own pane while Project (People, Days, Versions, Sources, Questions, Export) and Projects stay in sight.
// - Small windows (1280x800, 1024x720) overlay instead of pressing #main.
// - Keyboard-only navigation across places in both Top and Left modes, Skip to the page, Ctrl+\, Escape.
// - Agent layout.arrange (chrome: quiet) and Step back work cleanly.
// - All eleven themes render cleanly in left mode with aligned Search / Ask / Settings and zero errors.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import * as filled from '../scripts/look-full.mjs';
import { REPO_ROOT, authenticateContext, createRunner, launchBrowser, startRealServer } from './ui-harness.mjs';

const runner = createRunner();
const app = path.join(REPO_ROOT, 'app');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'alex-left-nav-'));
const themes = fs.readdirSync(path.join(app, 'ui', 'themes'));
const errors = [];
let srv = null, browser = null;

try {
  const seed = spawnSync(process.execPath, ['scripts/seed.mjs', '--archive', dir], { cwd: app, encoding: 'utf8' });
  assert.equal(seed.status, 0, seed.stderr);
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

  srv = await startRealServer({ archiveDir: dir, keepArchive: false });
  browser = await launchBrowser();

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

  await runner.check('default navigation is Top, places work in Top mode, and left-rail controls stay hidden', async () => {
    const info = await page.evaluate(() => {
      const html = document.documentElement;
      const head = document.getElementById('head').getBoundingClientRect();
      return {
        nav: html.dataset.nav || null,
        headW: Math.round(head.width),
        headH: Math.round(head.height),
        hereHidden: document.getElementById('rail-here').hidden,
        foldHidden: document.getElementById('rail-fold').hidden,
      };
    });
    assert.equal(info.nav, null);
    assert.ok(info.headW >= 1900 && info.headH <= 90, `unexpected top bar rect: ${JSON.stringify(info)}`);
    assert.equal(info.hereHidden, true);
    assert.equal(info.foldHidden, true);

    // Verify places switch cleanly in Top mode too
    await page.locator('#places a[href="#human-memory"]').click();
    await page.waitForSelector('.nts > .nt-col', { timeout: 15000 });
    await page.locator('#places a[href="#library"]').click();
    await page.waitForSelector('.page.library .shelf', { timeout: 15000 });
  });

  await runner.check('Settings → Look → Navigation switches to Left, hides duplicate .set-nav, and persists across reload', async () => {
    await page.locator('#to-settings').click();
    await page.waitForSelector('.page.settings .looks', { timeout: 15000 });
    const navGroup = page.locator('.choice[aria-label="Navigation"]');
    await navGroup.locator('button:has-text("Left")').click();
    await page.waitForFunction(() => document.documentElement.dataset.nav === 'left');

    const state = await page.evaluate(() => {
      const head = document.getElementById('head').getBoundingClientRect();
      const main = document.getElementById('main').getBoundingClientRect();
      const setNav = document.querySelector('.page.settings > .set-nav');
      const places = [...document.querySelectorAll('#places .place')].map(el => el.getBoundingClientRect());
      const steps = places.slice(1).map((r, i) => Math.round((r.top - places[i].top) * 10) / 10);
      return {
        headLeft: Math.round(head.left),
        headTop: Math.round(head.top),
        headH: Math.round(head.height),
        headW: Math.round(head.width),
        mainTop: Math.round(main.top),
        mainLeft: Math.round(main.left),
        setNavDisplay: getComputedStyle(setNav).display,
        railLinks: [...document.querySelectorAll('#rail-here .rh-item')].map(x => x.textContent.trim()),
        steps,
      };
    });
    assert.equal(state.headLeft, 0);
    assert.equal(state.headTop, 0);
    assert.equal(state.headH, 1080);
    assert.ok(state.headW >= 240 && state.headW <= 340, `unexpected rail width ${state.headW}`);
    assert.equal(state.mainTop, 0);
    assert.ok(Math.abs(state.mainLeft - state.headW) <= 2, `main should dock beside rail: ${JSON.stringify(state)}`);
    assert.equal(state.setNavDisplay, 'none');
    assert.ok(state.railLinks.includes('Look') && state.railLinks.includes('Keys'));
    // Every place in #places has identical vertical spacing (including between Notes and Graph)
    const maxDiff = Math.max(...state.steps) - Math.min(...state.steps);
    assert.ok(maxDiff <= 1, `uneven place spacing: ${JSON.stringify(state.steps)}`);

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
        return !!el && getComputedStyle(el).display !== 'none';
      };
      return {
        items: [...document.querySelectorAll('#rail-here .rh-item')].map(x => x.textContent.trim()),
        hasAdd: !!document.querySelector('#rail-here .rh-foot .rh-act'),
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
        return !!el && getComputedStyle(el).display !== 'none';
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

    // 3. Resting at left edge for >250ms with no button down opens peek with 0px text shift
    await page.mouse.move(2, 420);
    await page.waitForFunction(() => document.documentElement.dataset.railPeek === 'true', null, { timeout: 2500 });
    const during = await page.evaluate(() => {
      const blk = document.querySelector('.book .blk').getBoundingClientRect();
      const text = document.getElementById('rail-here').textContent;
      return { x: Math.round(blk.x), y: Math.round(blk.y), w: Math.round(blk.width), hasNull: /\bnull\b/.test(text) };
    });
    assert.deepEqual({ x: during.x, y: during.y, w: during.w }, { x: before.x, y: before.y, w: before.w });
    assert.equal(during.hasNull, false, 'Reader rail must not render literal null');

    await page.mouse.move(960, 540);
    await page.waitForFunction(() => !document.documentElement.dataset.railPeek, null, { timeout: 4000 });

    // 4. Press on #rail-edge opens the bar by mouse, touch, and keyboard; next press beside closes it without turning the page
    await page.keyboard.press('ArrowRight');
    await page.waitForFunction(() => document.body.classList.contains('book-away') && !document.documentElement.dataset.railPeek);
    const sheetBeforeEdge = await page.evaluate(() => window.AX.state.page.flow.sheetIndex);

    // Mouse: move slowly to edge, wait for bar to slide out under resting pointer, click there over a row ->
    // keeps bar open without triggering the row, stays open when moving away, and leaves on press beside / Esc / fold / Ctrl+\
    const hashBeforeEdge = await page.evaluate(() => location.hash);
    await page.mouse.move(4, 540, { steps: 10 });
    await page.waitForFunction(() => document.documentElement.dataset.railPeek === 'true' && document.getElementById('head').getBoundingClientRect().left >= -1, null, { timeout: 2500 });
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

  await runner.check('Reader scrolled shows contents & book notes link, folding moves 0px of text', async () => {
    await page.locator('.read-foot button.foot-pages:has-text("Pages")').click();
    await page.waitForSelector('.book.scrolled .blk', { timeout: 15000 });
    await page.waitForFunction(() => !document.documentElement.dataset.railFolded);
    const hasLink = await page.locator('#rail-here .rh-link:has-text("Notes on this book")').isVisible();
    assert.equal(hasLink, true);

    const before = await page.evaluate(() => {
      const r = document.querySelector('.book .blk').getBoundingClientRect();
      return { x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width), h: Math.round(r.height) };
    });
    await page.locator('#rail-fold').click();
    await page.waitForFunction(() => document.documentElement.dataset.railFolded === 'true');
    const after = await page.evaluate(() => {
      const r = document.querySelector('.book .blk').getBoundingClientRect();
      return { x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width), h: Math.round(r.height) };
    });
    assert.deepEqual(after, before);
    await page.locator('#rail-edge').click();
    await page.waitForFunction(() => !document.documentElement.dataset.railFolded);
  });

  await runner.check('Studio dashboard keeps book navigation when the rail opens and folds', async () => {
    await page.evaluate(id => window.AX.go(`#studio/${id}/home`), ms1.id);
    await page.waitForSelector('.page.studio-table .tb-head .tb-write-btn', { timeout: 15000 });
    const homeOpen = await page.evaluate(() => {
      const vis = sel => {
        const el = document.querySelector(sel);
        return !!el && getComputedStyle(el).display !== 'none';
      };
      const title = document.querySelector('.tb-title-text')?.getBoundingClientRect();
      const stats = document.querySelector('.tb-stats')?.getBoundingClientRect();
      const cont = document.querySelector('.tb-write-btn')?.getBoundingClientRect();
      const head = document.querySelector('.tb-head')?.getBoundingClientRect();
      const railItems = [...document.querySelectorAll('#rail-here .rh-item')].map(x => x.textContent.trim());
      return {
        toolsVis: vis('.tb-ways'),
        worksVis: vis('.tb-switcher-wrap'),
        sameLine: !!title && !!stats && !!cont && Math.abs(title.top - cont.top) < 28 && Math.abs(stats.bottom - title.bottom) < 24 && head.height < 84,
        railItems,
      };
    });
    assert.equal(homeOpen.toolsVis, true, 'book navigation remains available');
    assert.equal(homeOpen.sameLine, true, 'Studio home title, words, and Continue must stay on one line');
    for (const needed of ['People', 'Days', 'Versions', 'Sources', 'Questions', 'Export']) {
      assert.ok(homeOpen.railItems.includes(needed), `Studio rail missing ${needed}: ${homeOpen.railItems.join(', ')}`);
    }

    // Folding restores .tb-ways and .tb-switcher-wrap
    await page.locator('#rail-fold').click();
    await page.waitForFunction(() => document.documentElement.dataset.railFolded === 'true');
    const homeFolded = await page.evaluate(() => ({
      toolsVis: getComputedStyle(document.querySelector('.tb-ways')).display !== 'none',
      worksVis: getComputedStyle(document.querySelector('.tb-switcher-wrap')).display !== 'none',
    }));
    assert.deepEqual(homeFolded, { toolsVis: true, worksVis: true });
    await page.locator('#rail-edge').click();
    await page.waitForFunction(() => !document.documentElement.dataset.railFolded);
  });

  await runner.check('Studio writing folds while you write, and when opened stands beside Find, Ask, Contents, Versions and the page', async () => {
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
    // keeps bar open (docked beside #main) and never opens the chapter underneath
    const studioHashBefore = await page.evaluate(() => location.hash);
    await page.mouse.move(4, 460, { steps: 10 });
    await page.waitForFunction(() => document.documentElement.dataset.railPeek === 'true' && document.getElementById('head').getBoundingClientRect().left >= -1, null, { timeout: 2500 });
    await page.mouse.click(4, 460);
    await page.waitForFunction(() => !document.documentElement.dataset.railFolded && document.documentElement.dataset.rail === 'dock');
    await page.mouse.move(960, 540, { steps: 10 });
    await page.waitForTimeout(320);
    assert.equal(await page.evaluate(() => !document.documentElement.dataset.railFolded), true, 'mouse press at edge after peek slid out in Studio must keep bar open when moving away');
    assert.equal(await page.evaluate(() => location.hash), studioHashBefore, 'Studio edge press after peek slid in must not open chapter underneath');

    const desk = await page.evaluate(() => {
      const head = document.getElementById('head').getBoundingClientRect();
      const main = document.getElementById('main').getBoundingClientRect();
      const pageEl = document.querySelector('.writing-page').getBoundingClientRect();
      const footBtns = [...document.querySelectorAll('.desk-host > .read-foot button')].filter(b => getComputedStyle(b).display !== 'none' && !b.hidden).map(b => b.textContent.trim());
      const chapters = document.querySelector('#rail-here .rh-chapters');
      const pinned = document.querySelector('#rail-here .rh-pinned');
      const chRect = chapters?.getBoundingClientRect();
      const pinRect = pinned?.getBoundingClientRect();
      const projTexts = [...document.querySelectorAll('#rail-here .rh-proj-list .rh-item')].map(x => x.textContent.trim());
      return {
        headRight: Math.round(head.right),
        mainLeft: Math.round(main.left),
        pageLeft: Math.round(pageEl.left),
        footBtns,
        chCount: document.querySelectorAll('#rail-here .rh-ch').length,
        chScrolls: !!chapters && chapters.scrollHeight > chapters.clientHeight + 200,
        pinnedInSight: !!pinRect && !!chRect && pinRect.top >= chRect.bottom - 2 && pinRect.bottom <= window.innerHeight + 1,
        projTexts,
      };
    });
    assert.ok(desk.mainLeft >= desk.headRight - 1, `open Studio bar must dock beside #main, not cover it: ${JSON.stringify(desk)}`);
    assert.ok(desk.pageLeft >= desk.headRight - 1, `writing page must stand beside open bar: ${JSON.stringify(desk)}`);
    assert.equal(desk.chCount, 60, `expected 60 chapters in rail, got ${desk.chCount}`);
    assert.equal(desk.chScrolls, true, '60 chapters must scroll inside their own pane');
    assert.equal(desk.pinnedInSight, true, 'Project and Projects must stay in sight below scrolling chapters');
    assert.ok(desk.projTexts.includes('Letters from the Northern Archipelago in Late Winter'), `long project title missing or cut: ${desk.projTexts.join(', ')}`);
    assert.equal(desk.footBtns.some(t => /^Contents\b/.test(t)), false, `Contents should hide in Studio foot while bar is open: ${desk.footBtns.join(', ')}`);
    assert.equal(desk.footBtns.some(t => /^Ask\b/.test(t)), false, `Ask should hide in Studio foot while bar is open: ${desk.footBtns.join(', ')}`);
    assert.ok(desk.footBtns.includes('Notes') && desk.footBtns.includes('Find') && desk.footBtns.includes('Insert') && desk.footBtns.includes('Type'), `expected foot buttons missing: ${desk.footBtns.join(', ')}`);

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
    await assertBesideRail('.desk-panel:not([hidden])', 'Studio Find');
    await page.keyboard.press('Escape');
    await page.waitForFunction(() => !document.querySelector('.desk-panel:not([hidden])'));

    // Contents stands beside the open bar
    await page.keyboard.press('Alt+c');
    await assertBesideRail('.desk-panel.pp-toc:not([hidden])', 'Studio Contents');
    await page.keyboard.press('Escape');
    await page.waitForFunction(() => !document.querySelector('.desk-panel:not([hidden])'));

    // Ask stands beside the open bar
    await page.keyboard.press('Alt+k');
    await assertBesideRail('.thr-asking:not([hidden])', 'Studio Ask');
    await page.keyboard.press('Escape');
    await page.waitForFunction(() => !document.querySelector('.thr-asking:not([hidden])'));

    // Clicking People, Days, Versions in the column opens them in 1 click, beside the open bar
    await page.locator('#rail-here button:has-text("People")').click();
    await assertBesideRail('.people-page:not([hidden])', 'Studio People');
    await page.keyboard.press('Escape');
    await page.locator('#rail-here button:has-text("Days")').click();
    await assertBesideRail('.desk-days:not([hidden])', 'Studio Days');
    await page.keyboard.press('Escape');
    await page.locator('#rail-here button:has-text("Versions")').click();
    await assertBesideRail('.ver-panel:not([hidden]), .desk-panel:not([hidden])', 'Studio Versions');
    await page.keyboard.press('Escape');

    // At 1280x800, opening Find with the bar open still stands beside the bar
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.keyboard.press('Control+f');
    await assertBesideRail('.desk-panel:not([hidden])', 'Studio Find at 1280x800');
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
  });

  await runner.check('Notes adopts its live .nt-col into #rail-here with no duplicate left column', async () => {
    await page.locator('#places a[href="#human-memory"]').click();
    await page.waitForSelector('#rail-here.is-notes > .nt-col', { timeout: 15000 });
    const counts = await page.evaluate(() => ({
      inRail: document.querySelectorAll('#rail-here > .nt-col').length,
      inMain: document.querySelectorAll('#main .nt-col').length,
    }));
    assert.deepEqual(counts, { inRail: 1, inMain: 0 });
  });

  await runner.check('Graph shows five drawings in the rail, keeps only Find in the foot while open, and restores on fold', async () => {
    await page.locator('#places a[href="#graph"]').click();
    await page.waitForSelector('#graph-host.on', { timeout: 15000 });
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
    assert.ok(info.items.includes('Uranographia') && info.items.includes('Pixelfield') && info.items.includes('Pictures') && info.items.includes('Days'));
    assert.equal(info.gfootVisible.length, 1, `Graph foot should keep only Find while rail is open, got: ${JSON.stringify(info.gfootVisible)}`);
    assert.match(info.gfootVisible[0], /^Find/i);

    await page.locator('#rail-fold').click();
    await page.waitForFunction(() => document.documentElement.dataset.railFolded === 'true');
    const foldedFoot = await page.evaluate(() => [...document.querySelectorAll('.gfoot > *')].filter(el => getComputedStyle(el).display !== 'none' && !el.hidden).length);
    assert.ok(foldedFoot >= 4, `Graph foot controls should return when folded, got ${foldedFoot}`);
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

    // Fold with Ctrl+\, focus into #head reveals peek, Escape dismisses it
    await page.keyboard.press('Control+\\');
    await page.waitForFunction(() => document.documentElement.dataset.railFolded === 'true');
    await page.evaluate(() => document.querySelector('#places a')?.focus());
    await page.waitForFunction(() => document.documentElement.dataset.railPeek === 'true');
    await page.keyboard.press('Escape');
    await page.waitForFunction(() => !document.documentElement.dataset.railPeek);
    await page.keyboard.press('Control+\\');
    await page.waitForFunction(() => !document.documentElement.dataset.railFolded);
  });

  await runner.check('Small windows (1280x800 and 1024x720) overlay instead of pressing #main', async () => {
    await page.locator('#places a[href="#library"]').click();
    await page.waitForSelector('.page.library .shelf', { timeout: 15000 });
    try {
      for (const vp of [{ width: 1280, height: 800 }, { width: 1024, height: 720 }]) {
        await page.setViewportSize(vp);
        await page.waitForFunction(() => document.documentElement.dataset.rail === 'over' && document.documentElement.dataset.railFolded === 'true');
        const closedLeft = await page.evaluate(() => Math.round(document.getElementById('main').getBoundingClientRect().left));
        assert.equal(closedLeft, 0);
        await page.locator('#rail-edge').click();
        await page.waitForFunction(() => document.documentElement.dataset.railPeek === 'true');
        const openState = await page.evaluate(() => ({
          left: Math.round(document.getElementById('main').getBoundingClientRect().left),
          addVis: getComputedStyle(document.querySelector('.page.library .lib-lead .lib-from')).display !== 'none',
        }));
        assert.equal(openState.left, 0, `rail must overlay at ${vp.width}x${vp.height}, not push #main`);
        assert.equal(openState.addVis, false, `Library header Add must hide while overlay is open at ${vp.width}x${vp.height}`);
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
    assert.equal(await page.evaluate(() => document.getElementById('stamp').hidden), false);
    await page.evaluate(() => window.alexandria.direct([{ agent: 'claude', verb: 'view.revert', target: {}, params: { to: 'last' }, reason: 'Step back.' }]));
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
