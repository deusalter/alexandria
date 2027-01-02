#!/usr/bin/env node
// Back, Forward, and exact-place restoration across the whole app:
// - Back and Forward always stand at the far left of the bar (faint when disabled, never vanishing),
//   at the same place across all eleven themes, narrow windows, and beside macOS traffic lights,
//   with theme-specific glyphs, hover titles, and screen-reader labels.
// - Reading on in a book is not a step; jumping (contents, search, page number, link, thread) is.
// - Panels and drawers close with Escape and add no steps.
// - Alt+Left/Right, Mac Cmd+[/], mouse side buttons (3/4), and desktop app-command/swipe all work.
// - Right-click and long-press show up to the last ten places by name and jump directly.
// - Forty steps through everything, back all forty, and forward all forty again, returning to exact
//   book pages, chapter lines, list scroll positions, opened folders, and the graph's place.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import * as filled from '../scripts/look-full.mjs';
import { REPO_ROOT, authenticateContext, createRunner, dressAll, launchBrowser, nav, seedStarterArchive, startRealServer } from './ui-harness.mjs';

const runner = createRunner();
const app = path.join(REPO_ROOT, 'app');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'alex-bf-'));
const themes = fs.readdirSync(path.join(app, 'ui', 'themes'));
const WALDEN = 'walden-and-on-the-duty-of-civil-disobedience';
const MS = 'ms-the-pond-in-winter';
const errors = [];
let srv = null, browser = null;

async function waitBookAt(page, spot, label) {
  await page.waitForFunction(({ textId, block }) => {
    const f = AX.state.page?.flow, p = f?.place?.();
    if (!p || p.textId !== textId) return false;
    if (p.block === block) return true;
    const el = block && f.active?.blocks.get(block)?.el;
    return Boolean(el && f.type.turned && f.active?.seen?.(el));
  }, { textId: spot.textId, block: spot.block }, { timeout: 12000 }).catch(async () => {
    const now = await page.evaluate(() => AX.state.page?.flow?.place?.());
    throw new Error(`${label}: expected ${spot.textId}/${spot.block}, got ${JSON.stringify(now)}`);
  });
}

async function trailState(page) {
  return page.evaluate(async () => {
    const r = window.__axRouter ||= await import('/ui/js/router.js');
    const { trail } = r;
    const b = document.getElementById('back'), f = document.getElementById('forward');
    return {
      at: trail.at,
      len: trail.entries.length,
      hash: location.hash,
      backDisabled: b.disabled,
      fwdDisabled: f.disabled,
      backLabel: b.getAttribute('aria-label'),
      fwdLabel: f.getAttribute('aria-label'),
      backTitle: b.getAttribute('title'),
      fwdTitle: f.getAttribute('title'),
    };
  });
}

async function stepBack(page, via = 'click') {
  const before = (await trailState(page)).at;
  if (via === 'click') await nav.clickHead(page, '#back');
  else if (via === 'key') await page.keyboard.press('Alt+ArrowLeft');
  else if (via === 'mouse') await page.evaluate(() => window.dispatchEvent(new MouseEvent('mouseup', { button: 3, bubbles: true, cancelable: true })));
  else if (via === 'swipe') await page.evaluate(() => window.dispatchEvent(new CustomEvent('alexandria:nav', { detail: { dir: 'back', via: 'swipe' } })));
  else if (via === 'app-command') await page.evaluate(() => window.dispatchEvent(new CustomEvent('alexandria:nav', { detail: { dir: 'back', via: 'app-command' } })));
  await page.waitForFunction((prev) => window.__axRouter.trail.at === prev - 1, before, { timeout: 15000 });
}

async function stepForward(page, via = 'click') {
  const before = (await trailState(page)).at;
  if (via === 'click') await nav.clickHead(page, '#forward');
  else if (via === 'key') await page.keyboard.press('Alt+ArrowRight');
  else if (via === 'mouse') await page.evaluate(() => window.dispatchEvent(new MouseEvent('mouseup', { button: 4, bubbles: true, cancelable: true })));
  else if (via === 'swipe') await page.evaluate(() => window.dispatchEvent(new CustomEvent('alexandria:nav', { detail: { dir: 'forward', via: 'swipe' } })));
  else if (via === 'app-command') await page.evaluate(() => window.dispatchEvent(new CustomEvent('alexandria:nav', { detail: { dir: 'forward', via: 'app-command' } })));
  await page.waitForFunction((prev) => window.__axRouter.trail.at === prev + 1, before, { timeout: 15000 });
}

async function pushRoute(page, hash) {
  const before = (await trailState(page)).at;
  await page.evaluate(async (h) => { (await import('/ui/js/router.js')).go(h); }, hash);
  await page.waitForFunction((prev) => window.__axRouter.trail.at === prev + 1, before, { timeout: 15000 });
}

try {
  seedStarterArchive(dir);
  await filled.files(dir, app);

  // Add printed page numbers to Walden so page-number jumps can be verified.
  const waldenDir = path.join(dir, 'books', 'w-' + WALDEN, 'text');
  let leaf = 0;
  for (const f of fs.readdirSync(waldenDir).filter((x) => x.endsWith('.json')).sort((a, b) => a.localeCompare(b, 'en', { numeric: true }))) {
    const fp = path.join(waldenDir, f);
    const x = JSON.parse(fs.readFileSync(fp, 'utf8'));
    x.blocks.forEach((b, i) => { if (i % 4 === 0) leaf++; b.page = leaf; b.pageLabel = String(leaf); });
    fs.writeFileSync(fp, JSON.stringify(x));
  }

  srv = await startRealServer({ archiveDir: dir, keepArchive: true });
  assert.deepEqual(await filled.sent(dir, { base: srv.baseUrl, headers: srv.headers }), []);
  browser = await launchBrowser();

  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, reducedMotion: 'reduce' });
  await authenticateContext(ctx, srv);
  await ctx.addInitScript(() => {
    window.putOn = async (t, light) => {
      const { wear } = await import('/ui/js/themes.js');
      wear(t, light || document.documentElement.dataset.light);
      document.body.getBoundingClientRect();
      await document.fonts.ready;
    };
  });
  const page = await ctx.newPage();
  page.setDefaultTimeout(20000);
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto(`${srv.baseUrl}/ui/index.html?fresh&nohint&theme=proof&light=night#library`, { waitUntil: 'load', timeout: 45000 });
  await page.waitForSelector('.page.library');
  await page.evaluate(async () => { window.__axRouter = await import('/ui/js/router.js'); });

  await runner.check('buttons are always visible, faint when disabled, large enough to hit, and in the exact same place across all 11 themes and narrow/Mac chrome', async () => {
    await dressAll(page);
    const init = await page.evaluate(() => {
      const b = document.getElementById('back'), f = document.getElementById('forward');
      const bs = getComputedStyle(b), fs = getComputedStyle(f), br = b.getBoundingClientRect(), fr = f.getBoundingClientRect();
      return {
        bVis: bs.visibility, fVis: fs.visibility, bDisp: bs.display, fDisp: fs.display,
        bDis: b.disabled, fDis: f.disabled,
        bw: br.width, bh: br.height, fw: fr.width, fh: fr.height,
        bColor: bs.color, headColor: getComputedStyle(document.getElementById('head')).color,
      };
    });
    assert.equal(init.bDis, true);
    assert.equal(init.fDis, true);
    assert.equal(init.bVis, 'visible', '#back never vanishes');
    assert.equal(init.fVis, 'visible', '#forward never vanishes');
    assert.notEqual(init.bDisp, 'none');
    assert.notEqual(init.fDisp, 'none');
    assert.ok(init.bw >= 28 && init.bh >= 28, `#back too small: ${init.bw}x${init.bh}`);
    assert.ok(init.fw >= 28 && init.fh >= 28, `#forward too small: ${init.fw}x${init.fh}`);
    assert.notEqual(init.bColor, init.headColor, 'disabled button should be faint compared to bar ink');

    // Check every theme has its own distinct glyph (and consistent vertical alignment in left bar; exact position in top bar below).
    const acrossThemes = await page.evaluate(async (list) => {
      const boxes = [], glyphs = new Set();
      for (const t of list) {
        await window.putOn(t, t === 'proof' ? 'night' : 'day');
        dispatchEvent(new Event('resize'));
        await new Promise((r) => requestAnimationFrame(r));
        const b = document.getElementById('back'), f = document.getElementById('forward');
        const br = b.getBoundingClientRect(), fr = f.getBoundingClientRect();
        boxes.push({ t, bl: Math.round(br.left), bt: Math.round(br.top), fl: Math.round(fr.left), ft: Math.round(fr.top), bw: Math.round(br.width), bh: Math.round(br.height), fw: Math.round(fr.width), fh: Math.round(fr.height) });
        glyphs.add(b.querySelector('svg g').innerHTML);
      }
      await window.putOn('proof', 'night');
      return { boxes, uniqueGlyphs: glyphs.size };
    }, themes);
    assert.equal(acrossThemes.uniqueGlyphs, themes.length, `Expected ${themes.length} distinct theme glyphs, got ${acrossThemes.uniqueGlyphs}`);
    const ref = acrossThemes.boxes[0];
    for (const box of acrossThemes.boxes) {
      assert.ok(box.bw >= 28 && box.bh >= 28 && box.fw >= 28 && box.fh >= 28, `Buttons too small in ${box.t}: ${JSON.stringify(box)}`);
      assert.ok(Math.abs(box.bt - ref.bt) <= 1 && Math.abs(box.ft - ref.ft) <= 1, `Back/Forward top moved in ${box.t}: ${JSON.stringify(box)} vs ${JSON.stringify(ref)}`);
    }

    // Top-bar placement contract: exact same position across all 11 themes, 2-line narrow bar, and macOS horizontal traffic-light offset.
    const topPage = await ctx.newPage();
    topPage.setDefaultTimeout(20000);
    topPage.on('pageerror', (e) => errors.push(e.message));
    await topPage.goto(`${srv.baseUrl}/ui/index.html?nav=top&fresh&nohint&theme=proof&light=night#library`, { waitUntil: 'load', timeout: 45000 });
    await topPage.waitForSelector('.page.library');
    await dressAll(topPage);
    const topAcross = await topPage.evaluate(async (list) => {
      const boxes = [];
      for (const t of list) {
        await window.putOn(t, t === 'proof' ? 'night' : 'day');
        dispatchEvent(new Event('resize'));
        await new Promise((r) => requestAnimationFrame(r));
        const b = document.getElementById('back'), f = document.getElementById('forward');
        const br = b.getBoundingClientRect(), fr = f.getBoundingClientRect();
        boxes.push({ t, bl: Math.round(br.left), bt: Math.round(br.top), fl: Math.round(fr.left), ft: Math.round(fr.top) });
      }
      await window.putOn('proof', 'night');
      return boxes;
    }, themes);
    const topRef = topAcross[0];
    for (const box of topAcross) {
      assert.ok(Math.abs(box.bl - topRef.bl) <= 1 && Math.abs(box.bt - topRef.bt) <= 1, `Top-bar Back moved in ${box.t}: ${JSON.stringify(box)} vs ${JSON.stringify(topRef)}`);
      assert.ok(Math.abs(box.fl - topRef.fl) <= 1 && Math.abs(box.ft - topRef.ft) <= 1, `Top-bar Forward moved in ${box.t}: ${JSON.stringify(box)} vs ${JSON.stringify(topRef)}`);
    }
    await topPage.setViewportSize({ width: 640, height: 700 });
    await topPage.waitForFunction(() => document.documentElement.hasAttribute('data-lines'));
    const narrow = await topPage.evaluate(() => {
      const b = document.getElementById('back'), f = document.getElementById('forward'), mark = document.querySelector('#head .wordmark');
      const br = b.getBoundingClientRect(), fr = f.getBoundingClientRect(), mr = mark.getBoundingClientRect();
      return { bw: br.width, bh: br.height, fw: fr.width, fh: fr.height, bRight: br.right, fLeft: fr.left, fRight: fr.right, mLeft: mr.left };
    });
    assert.ok(narrow.bw >= 28 && narrow.bh >= 28 && narrow.fw >= 28 && narrow.fh >= 28, `Narrow buttons too small: ${JSON.stringify(narrow)}`);
    assert.ok(narrow.bRight <= narrow.fLeft + 1 && narrow.fRight <= narrow.mLeft + 1, `Overlap in narrow window: ${JSON.stringify(narrow)}`);
    await topPage.setViewportSize({ width: 1280, height: 800 });
    const macBox = await topPage.evaluate(() => {
      const style = document.createElement('style');
      style.id = 'test-mac-chrome';
      style.textContent = 'html.desktop-mac #head { padding-left: max(var(--edge), 84px); }';
      document.head.append(style);
      document.documentElement.classList.add('desktop-mac');
      dispatchEvent(new Event('resize'));
      const b = document.getElementById('back').getBoundingClientRect();
      const f = document.getElementById('forward').getBoundingClientRect();
      const m = document.querySelector('#head .wordmark').getBoundingClientRect();
      document.documentElement.classList.remove('desktop-mac');
      style.remove();
      return { bLeft: b.left, fRight: f.right, mLeft: m.left };
    });
    assert.ok(macBox.bLeft >= 74, `Mac #back must clear traffic lights (>= 74), got ${macBox.bLeft}`);
    assert.ok(macBox.fRight <= macBox.mLeft + 1, `Mac #forward (${macBox.fRight}) overlaps wordmark (${macBox.mLeft})`);
    await topPage.close();

    // Left-bar macOS chrome simulation (matching desktop/main.mjs): #rail-corner stands to the right of the traffic lights (x: 20..80) and above the wordmark.
    const macLeft = await page.evaluate(() => {
      const style = document.createElement('style');
      style.id = 'test-mac-left';
      style.textContent = 'html.desktop-mac[data-nav="left"] #head { padding-top: 52px; }';
      document.head.append(style);
      document.documentElement.classList.add('desktop-mac');
      dispatchEvent(new Event('resize'));
      const fold = document.getElementById('rail-fold').getBoundingClientRect();
      const b = document.getElementById('back').getBoundingClientRect();
      const f = document.getElementById('forward').getBoundingClientRect();
      const m = document.querySelector('#head .wordmark').getBoundingClientRect();
      document.documentElement.classList.remove('desktop-mac');
      style.remove();
      return {
        foldLeft: Math.round(fold.left),
        bLeft: Math.round(b.left),
        fLeft: Math.round(f.left),
        fBottom: Math.round(f.bottom),
        mTop: Math.round(m.top),
      };
    });
    assert.ok(macLeft.foldLeft >= 84 && macLeft.bLeft >= 84 && macLeft.fLeft > macLeft.bLeft, `Left-bar Mac #rail-corner must clear traffic lights horizontally (>= 84), got ${JSON.stringify(macLeft)}`);
    assert.ok(macLeft.mTop >= macLeft.fBottom - 2, `Left-bar Mac wordmark must stand below #rail-corner, got ${JSON.stringify(macLeft)}`);
  });

  await runner.check('panels and drawers close with Escape and never create history steps', async () => {
    const before = await trailState(page);
    // Global Search
    await page.keyboard.press('Control+k');
    await page.waitForSelector('#finder:not([hidden])');
    await page.keyboard.press('Escape');
    await page.waitForSelector('#finder', { state: 'hidden' });
    // Ask
    await page.locator('#ask').click();
    await page.waitForSelector('.dl-dock');
    await page.keyboard.press('Escape');
    await page.waitForFunction(() => !document.querySelector('.dl-dock'));
    // Agents' hand
    await page.keyboard.press('h');
    await page.waitForSelector('#hand:not([hidden])');
    await page.keyboard.press('Escape');
    await page.waitForSelector('#hand', { state: 'hidden' });
    const after = await trailState(page);
    assert.equal(after.len, before.len, 'Overlays/drawers must not add history entries');
    assert.equal(after.at, before.at);
  });

  await runner.check('forty steps through everything, back all forty, and forward all forty again', async () => {
    const log = []; // { hash, check?: () => Promise<void> }
    const record = async (note = '') => {
      const s = await trailState(page);
      log.push({ index: s.at, hash: s.hash, note });
    };
    await record('start: library');

    // Step 1: Select a specific book in Library (Ctrl+click without opening), then open its Details via About
    await page.locator('#book-w-' + WALDEN).click({ modifiers: ['Control'] });
    await pushRoute(page, `#library/w-${WALDEN}/details`);
    await page.waitForSelector('.page.book-sheet .bs-title');
    await record('walden details');

    // Step 2: Open Reader on Walden chapter 2 (explicitly scrolled before Step 8 switches to facing pages)
    await pushRoute(page, `#reader/t-${WALDEN}-2`);
    await page.waitForFunction((id) => AX.state.page?.id === id && AX.state.page?.flow?.place(), `t-${WALDEN}-2`);
    if (await page.evaluate(() => AX.state.page?.flow?.type?.turned)) {
      await page.keyboard.press('p');
      await page.waitForFunction(() => AX.state.page?.flow?.type?.turned === false);
    }
    // Move inside the book by reading on (scrolling down): MUST NOT add a history step!
    const lenBeforeRead = (await trailState(page)).len;
    await page.mouse.move(640, 400);
    await page.mouse.wheel(0, 750);
    await page.waitForFunction(() => AX.state.page.flow.place().block != null);
    await page.waitForTimeout(320);
    const waldenReadSpot = await page.evaluate(() => AX.state.page.flow.place());
    assert.equal((await trailState(page)).len, lenBeforeRead, 'Reading on inside a book must NOT add a history step');
    // Preview another chapter in Contents and press Escape -> MUST NOT add a step!
    await page.keyboard.press('c');
    await page.waitForSelector('.page-panel:not([hidden])');
    await page.keyboard.press('ArrowDown');
    await page.keyboard.press('ArrowDown');
    await page.keyboard.press('Escape');
    await page.waitForSelector('.page-panel', { state: 'hidden' });
    await page.waitForFunction((b) => AX.state.page.flow.place().block === b, waldenReadSpot.block);
    assert.equal((await trailState(page)).len, lenBeforeRead, 'Cancelling Contents with Escape must NOT add a step');
    await record('walden ch2 scrolled');

    // Step 3: Jump via Contents to another chapter -> MUST be a step!
    await page.keyboard.press('c');
    await page.waitForSelector('.page-panel:not([hidden]) .pp-row.chapter');
    await page.locator('.page-panel .pp-row.chapter').nth(5).click();
    await page.waitForFunction((prev) => AX.state.page?.id !== prev, `t-${WALDEN}-2`);
    const contentsSpot = await page.evaluate(() => AX.state.page.flow.place());
    await record('walden contents jump');

    // Step 4: Jump via in-book Search -> MUST be a step!
    await page.keyboard.press('f');
    await page.fill('.pp-find', 'deliberately');
    await page.waitForSelector('.page-panel .pp-row.words');
    await page.locator('.page-panel .pp-row.words').first().click();
    await page.waitForSelector('.page-panel', { state: 'hidden' });
    const searchSpot = await page.evaluate(() => AX.state.page.flow.place());
    await record('walden search jump');

    // Step 5: Jump via G + page number + Enter -> MUST be one step that Back takes back!
    const lenBeforeGoto = (await trailState(page)).len;
    await page.keyboard.press('g');
    await page.waitForSelector('.goto-line:not([hidden]) .goto-input');
    await page.fill('.goto-line .goto-input', '25');
    await page.keyboard.press('Enter');
    await page.waitForSelector('.goto-line', { state: 'hidden' });
    await page.waitForFunction((prev) => {
      const P = AX.state.page, p = P?.flow?.place?.(), pos = P?.bookPages?.position?.(P.flow.active);
      return pos?.page === 25 && p && (p.textId !== prev.textId || p.block !== prev.block);
    }, searchSpot);
    assert.equal((await trailState(page)).len, lenBeforeGoto + 1, 'G + page number + Enter must count as exactly one history step');
    const page25Spot = await page.evaluate(() => AX.state.page.flow.place());
    // Verify Back immediately takes back the G page jump and Forward returns to page 25.
    await nav.clickHead(page, '#back');
    await waitBookAt(page, searchSpot, 'back from G page 25 jump');
    await nav.clickHead(page, '#forward');
    await waitBookAt(page, page25Spot, 'forward to G page 25 jump');
    // Same-chapter G page jump (page 25 -> page 10) also counts as one step that Back undoes.
    const lenBeforeSame = (await trailState(page)).len;
    await page.keyboard.press('g');
    await page.waitForSelector('.goto-line:not([hidden]) .goto-input');
    await page.fill('.goto-line .goto-input', '10');
    await page.keyboard.press('Enter');
    await page.waitForSelector('.goto-line', { state: 'hidden' });
    await page.waitForFunction(() => AX.state.page?.bookPages?.position?.(AX.state.page.flow.active)?.page === 10);
    assert.equal((await trailState(page)).len, lenBeforeSame + 1, 'Same-chapter G jump must count as one history step');
    await nav.clickHead(page, '#back');
    await waitBookAt(page, page25Spot, 'back from same-chapter G page 10 jump');
    await record('walden page 25 jump');

    // Step 6: Jump via progress thread click -> MUST be a step!
    const bar = await page.locator('.read-thread').boundingBox();
    await page.mouse.move(bar.x + bar.width * 0.72, bar.y + 1);
    await page.mouse.click(bar.x + bar.width * 0.72, bar.y + 1);
    await page.waitForFunction((prev) => AX.state.page.flow.place().textId !== prev, page25Spot.textId);
    const threadSpot = await page.evaluate(() => AX.state.page.flow.place());
    await record('walden thread jump');

    // Step 7: Jump via link (?at=...) -> MUST be a step!
    await pushRoute(page, `#reader/t-${WALDEN}-4?at=t-${WALDEN}-4:4`);
    await page.waitForFunction((id) => AX.state.page?.id === id, `t-${WALDEN}-4`);
    await record('walden link jump');

    // Step 8: Another book (Moby-Dick), facing pages mode (owner's setup: Proof dark, facing pages, size 20)
    await pushRoute(page, '#reader/t-moby-dick-3');
    await page.waitForFunction(() => AX.state.page?.id === 't-moby-dick-3');
    if (!(await page.evaluate(() => AX.state.page?.flow?.type?.turned))) await page.keyboard.press('p'); // turn on facing pages
    await page.waitForFunction(() => AX.state.page?.flow?.type?.turned === true);
    await page.keyboard.press('ArrowRight'); // reading on in facing pages -> NOT a step!
    await page.waitForTimeout(300);
    const mobyFacingSpot = await page.evaluate(() => AX.state.page.flow.place());
    await record('moby-dick facing page');

    // Step 9: Jump in Moby-Dick via percentage (50%)
    await page.keyboard.press('f');
    await page.fill('.pp-find', '50%');
    await page.keyboard.press('Enter');
    await page.waitForSelector('.page-panel', { state: 'hidden' });
    await page.waitForFunction(() => Math.abs(AX.state.page.flow.place().book - 0.5) < 0.03);
    await record('moby-dick 50%');

    // Step 10: Studio ch 1, place caret on a specific line
    await pushRoute(page, `#studio/${MS}/01`);
    await page.waitForSelector('.writing-page .cm-content');
    await page.waitForFunction(() => Boolean(AX.state.page?.view));
    const studioCh1Spot = await page.evaluate(() => {
      const v = AX.state.page.view;
      const doc = v.state.doc.toString();
      const idx = doc.indexOf('\n', 180) + 12;
      v.dispatch({ selection: { anchor: idx }, scrollIntoView: true });
      v.focus();
      return { line: v.state.doc.lineAt(idx).number, text: v.state.doc.lineAt(idx).text.slice(0, 30) };
    });
    // Cancel Studio Contents with Escape -> must NOT add a step!
    const lenBeforeStudioPanel = (await trailState(page)).len;
    await page.keyboard.press('Alt+c');
    await page.waitForSelector('#desk-list:focus');
    await page.keyboard.press('ArrowDown');
    await page.keyboard.press('Escape');
    await page.waitForFunction(() => !document.querySelector('#desk-list')?.checkVisibility());
    assert.equal((await trailState(page)).len, lenBeforeStudioPanel, 'Cancelling Studio Contents with Escape adds no step');
    await record('studio ch1 line');

    // Step 11: Jump in Studio via Contents to Chapter 3
    await page.keyboard.press('Alt+c');
    await page.waitForSelector('#desk-list:focus');
    await page.locator('#desk-list .pp-row', { hasText: 'Winter Animals' }).click();
    await page.keyboard.press('Enter');
    await page.waitForFunction((ms) => location.hash === `#studio/${ms}/03`, MS);
    const studioCh3Spot = await page.evaluate(() => {
      const v = AX.state.page.view;
      const head = v.state.selection.main.head;
      const target = Math.min(v.state.doc.length, head + 220);
      v.dispatch({ selection: { anchor: target }, scrollIntoView: true });
      return { line: v.state.doc.lineAt(target).number, text: v.state.doc.lineAt(target).text.slice(0, 30) };
    });
    await record('studio ch3 line');

    // Step 12: Jump in Studio via Find to Chapter 5
    await page.keyboard.press('Control+f');
    await page.locator('.desk-panel:not([hidden]) input.pp-find').first().fill('Spring');
    await page.waitForSelector('#find-list .pp-row');
    await page.keyboard.press('Enter');
    await page.waitForFunction(() => !document.querySelector('#find-list')?.checkVisibility());
    await record('studio find jump');

    // Step 13: Jump in Studio to ch 4 via hash/go
    await pushRoute(page, `#studio/${MS}/04`);
    await record('studio ch4');

    // Step 14: Sources
    await pushRoute(page, '#sources');
    await page.waitForSelector('.page.sources');
    await record('sources');

    // Step 15: Questions
    await pushRoute(page, '#questions');
    await page.waitForSelector('.page.asking');
    await record('questions');

    // Step 16: Export
    await pushRoute(page, `#export/${MS}`);
    await page.waitForSelector('#main > *');
    await record('export');

    // Step 17: Notes Daybook (scrolled down!)
    await pushRoute(page, '#human-memory/daybook');
    await page.waitForSelector('.page.days .scroller');
    await page.waitForFunction(() => document.querySelector('.page.days .scroller').scrollHeight > document.querySelector('.page.days .scroller').clientHeight + 100);
    const daybookScroll = await page.evaluate(() => { const s = document.querySelector('.page.days .scroller'); s.scrollTop = 360; return s.scrollTop; });
    assert.ok(daybookScroll >= 200, `Daybook scroll too small: ${daybookScroll}`);
    await record('notes daybook scrolled');

    // Step 18: Notes opened folder (Reading)
    await pushRoute(page, '#human-memory/f/Reading');
    await page.waitForSelector('.fp.scroller');
    await record('notes folder Reading');

    // Step 19: Note inside folder (Classical Dialogues)
    await pushRoute(page, '#human-memory/n/Reading/Classical%20Dialogues.md');
    await page.waitForSelector('.ns.scroller');
    await record('notes Classical Dialogues');

    // Step 20: Another Note (in Navigation folder)
    await pushRoute(page, '#human-memory/n/Navigation/Fog%20Signals.md');
    await page.waitForSelector('.ns.scroller');
    await record('notes Fog Signals');

    // Step 21: Notes Marks
    await pushRoute(page, '#human-memory/marks');
    await page.waitForSelector('.db.marks');
    await record('notes marks');

    // Step 22: Notes Templates
    await pushRoute(page, '#human-memory/templates');
    await page.waitForSelector('.page.nts');
    await record('notes templates');

    // Step 23: Notes Trash
    await pushRoute(page, '#human-memory/trash');
    await page.waitForSelector('.page.nts');
    await record('notes trash');

    // Step 24: Notes Words
    await pushRoute(page, '#human-memory/words');
    await page.waitForSelector('.page.nts');
    await record('notes words');

    // Step 25: Graph (zoom + pan + select a node -> exact graph place!)
    await pushRoute(page, '#graph');
    await page.waitForSelector('#graph-host.on[data-state="ready"]', { timeout: 25000 });
    await page.keyboard.press('+');
    await page.keyboard.press('+');
    await page.keyboard.press('Shift+ArrowRight');
    await page.waitForTimeout(350);
    const graphSnap = await page.evaluate(async () => {
      const { graphHost } = await import('/ui/js/places/graph.js');
      const idx = graphHost.frames[graphHost.gid]?.index || [];
      const pick = idx.find((n) => n.kind === 'work') || idx[0];
      if (pick) graphHost.post({ type: 'graph.control', op: 'go', id: pick.id });
      await new Promise((r) => setTimeout(r, 250));
      return { gid: graphHost.gid, view: graphHost.api()?.view?.(), selected: AX.state.about?.ref || null };
    });
    assert.ok(graphSnap.view != null, 'Graph should report its camera view');
    await record('graph zoomed+selected');

    // Step 26: Graph Pictures
    await pushRoute(page, '#graph/pictures');
    await page.waitForSelector('#main > *');
    await record('graph pictures');

    // Step 27: Graph Days
    await pushRoute(page, '#graph/days');
    await page.waitForSelector('.page.graph.past');
    await record('graph days');

    // Step 28: Morning page
    await pushRoute(page, '#morning');
    await page.waitForSelector('.page.morning');
    await record('morning');

    // Step 29: Errands
    await pushRoute(page, '#errands');
    await page.waitForSelector('#main > *');
    await record('errands');

    // Step 30: Proposed notes
    await pushRoute(page, '#proposed');
    await page.waitForSelector('#main > *');
    await record('proposed');

    // Step 31: Bring in a draft
    await pushRoute(page, '#bring-in');
    await page.waitForSelector('#main > *');
    await record('bring-in');

    // Step 32: Earlier days
    await pushRoute(page, '#days');
    await page.waitForSelector('#main > *');
    await record('days');

    // Step 33: Settings Look
    await pushRoute(page, '#settings/look');
    await page.waitForSelector('.page.settings');
    await record('settings look');

    // Step 34: Settings Agents
    await pushRoute(page, '#settings/agents');
    await page.waitForSelector('.page.settings');
    await record('settings agents');

    // Step 35: Settings Archive
    await pushRoute(page, '#settings/archive');
    await page.waitForSelector('.page.settings');
    await record('settings archive');

    // Step 36: Settings Keys
    await pushRoute(page, '#settings/keys');
    await page.waitForSelector('.set-shortcuts');
    await record('settings keys');

    // Step 37: Settings About
    await pushRoute(page, '#settings/about');
    await page.waitForSelector('.page.settings');
    await record('settings about');

    // Step 38: Library Classics
    await pushRoute(page, '#library/classics');
    await page.waitForSelector('.page.library');
    await record('library classics');

    // Step 39: Reader Phaedrus
    await pushRoute(page, '#reader/t-phaedrus-1');
    await page.waitForFunction(() => AX.state.page?.id === 't-phaedrus-1');
    await record('reader phaedrus');

    // Step 40: Studio ch 2
    await pushRoute(page, `#studio/${MS}/02`);
    await page.waitForSelector('.writing-page .cm-content');
    await record('studio ch2 end');

    const totalSteps = (await trailState(page)).at;
    assert.ok(totalSteps >= 40, `Expected at least 40 steps, got ${totalSteps}`);
    assert.equal((await trailState(page)).fwdDisabled, true, 'At the end of history, Forward is disabled');
    assert.equal((await trailState(page)).backDisabled, false, 'At the end of history, Back is enabled');

    // Verify cross-source hardware deduplication: mouse button 3 + app-command within 50ms moves only ONE step!
    const beforeDedup = (await trailState(page)).at;
    await page.evaluate(() => {
      window.dispatchEvent(new MouseEvent('mouseup', { button: 3, bubbles: true, cancelable: true }));
      window.dispatchEvent(new CustomEvent('alexandria:nav', { detail: { dir: 'back', via: 'app-command' } }));
    });
    await page.waitForFunction((prev) => window.__axRouter.trail.at === prev - 1, beforeDedup);
    await page.waitForTimeout(160);
    assert.equal((await trailState(page)).at, beforeDedup - 1, 'Simultaneous mouse button 3 + app-command must move exactly 1 step');
    // Step back forward to totalSteps so we walk cleanly from totalSteps -> 0
    await stepForward(page, 'click');
    await page.waitForSelector('.writing-page .cm-content');
    assert.equal((await trailState(page)).at, totalSteps);

    // ---- Walk ALL 40 steps BACK ----
    const methods = ['click', 'key', 'mouse', 'swipe', 'app-command'];
    for (let target = totalSteps - 1; target >= 0; target--) {
      const via = methods[(totalSteps - 1 - target) % methods.length];
      await stepBack(page, via);
      const st = await trailState(page);
      assert.equal(st.at, target, `Back step ${target} (via ${via})`);
      if (log[target].note === 'graph days') assert.ok(st.hash.startsWith('#graph/days'), `Back step ${target} (graph days): got ${st.hash}`);
      else assert.equal(st.hash, log[target].hash, `Back step ${target} (${log[target].note}): expected ${log[target].hash}, got ${st.hash}`);
      assert.equal(st.fwdDisabled, false, `Forward must be enabled at step ${target}`);
      assert.ok(st.fwdLabel.startsWith('Forward to '), `Forward label must name destination: ${st.fwdLabel}`);

      // Verify exact place restoration at key checkpoints!
      if (log[target].note === 'graph zoomed+selected') {
        await page.waitForSelector('#graph-host.on[data-state="ready"]', { timeout: 15000 });
        await page.waitForTimeout(300);
        const restoredGraph = await page.evaluate(async () => {
          const { graphHost } = await import('/ui/js/places/graph.js');
          return { gid: graphHost.gid, away: graphHost.api()?.away?.(), selected: AX.state.about?.ref || null };
        });
        assert.equal(restoredGraph.gid, graphSnap.gid, 'Graph id restored');
        assert.equal(restoredGraph.selected, graphSnap.selected, 'Graph selected node restored');
      } else if (log[target].note === 'notes folder Reading') {
        await page.waitForSelector('.fp.scroller');
        const heading = await page.locator('.nt-leaf').textContent();
        assert.ok(heading.includes('Reading') || heading.includes('Classical'), 'Opened folder restored');
      } else if (log[target].note === 'notes daybook scrolled') {
        await page.waitForFunction(() => (document.querySelector('.page.days .scroller')?.scrollTop || 0) > 150, null, { timeout: 8000 });
      } else if (log[target].note === 'studio ch2 end') {
        await page.waitForSelector('.writing-page .cm-content');
      } else if (log[target].note === 'studio ch3 line') {
        await page.waitForFunction((line) => AX.state.page?.view && AX.state.page.view.state.doc.lineAt(AX.state.page.view.state.selection.main.head).number === line, studioCh3Spot.line, { timeout: 10000 });
      } else if (log[target].note === 'studio ch1 line') {
        await page.waitForFunction((line) => AX.state.page?.view && AX.state.page.view.state.doc.lineAt(AX.state.page.view.state.selection.main.head).number === line, studioCh1Spot.line, { timeout: 10000 });
      } else if (log[target].note === 'moby-dick facing page') {
        await waitBookAt(page, mobyFacingSpot, 'back moby-dick facing page');
      } else if (log[target].note === 'walden page 25 jump') {
        await waitBookAt(page, page25Spot, 'back walden page 25');
      } else if (log[target].note === 'walden ch2 scrolled') {
        await waitBookAt(page, waldenReadSpot, 'back walden ch2');
      }
    }

    const atStart = await trailState(page);
    assert.equal(atStart.at, 0);
    assert.equal(atStart.backDisabled, true, 'At step 0, Back is disabled (faint, still visible)');
    assert.equal(atStart.fwdDisabled, false, 'At step 0, Forward is enabled');

    // ---- Walk ALL 40 steps FORWARD again ----
    for (let target = 1; target <= totalSteps; target++) {
      const via = methods[target % methods.length];
      await stepForward(page, via);
      const st = await trailState(page);
      assert.equal(st.at, target, `Forward step ${target} (via ${via})`);
      if (log[target].note === 'graph days') assert.ok(st.hash.startsWith('#graph/days'), `Forward step ${target} (graph days): got ${st.hash}`);
      else assert.equal(st.hash, log[target].hash, `Forward step ${target} (${log[target].note}): expected ${log[target].hash}, got ${st.hash}`);
      assert.equal(st.backDisabled, false, `Back must be enabled at step ${target}`);
      assert.ok(st.backLabel.startsWith('Back to '), `Back label must name destination: ${st.backLabel}`);

      if (log[target].note === 'walden page 25 jump') {
        await waitBookAt(page, page25Spot, 'forward walden page 25');
      } else if (log[target].note === 'moby-dick facing page') {
        await waitBookAt(page, mobyFacingSpot, 'forward moby-dick facing page');
      } else if (log[target].note === 'studio ch3 line') {
        await page.waitForFunction((line) => AX.state.page?.view && AX.state.page.view.state.doc.lineAt(AX.state.page.view.state.selection.main.head).number === line, studioCh3Spot.line, { timeout: 10000 });
      } else if (log[target].note === 'notes daybook scrolled') {
        await page.waitForFunction(() => (document.querySelector('.page.days .scroller')?.scrollTop || 0) > 150, null, { timeout: 8000 });
      } else if (log[target].note === 'studio ch2 end') {
        await page.waitForSelector('.writing-page .cm-content');
      }
    }

    const atEnd = await trailState(page);
    assert.equal(atEnd.at, totalSteps);
    assert.equal(atEnd.fwdDisabled, true, 'Back at step 40, Forward is disabled again');
  });

  await runner.check('right-click and long-press show the last ten places by name and jump directly', async () => {
    const startAt = (await trailState(page)).at;
    await nav.show(page);
    // Right-click on #back -> opens menu with exactly 10 items
    await page.locator('#back').click({ button: 'right' });
    await page.waitForSelector('.menu-list[role="menu"]');
    const backItems = await page.locator('.menu-list [role="menuitem"]').allTextContents();
    assert.equal(backItems.length, 10, `Expected 10 back history items, got ${backItems.length}: ${JSON.stringify(backItems)}`);
    assert.ok(backItems.every((s) => s.trim().length > 0), 'Every history entry has a visible name');

    // Escape closes menu without moving
    await page.keyboard.press('Escape');
    await page.waitForFunction(() => !document.querySelector('.menu-list'));
    assert.equal((await trailState(page)).at, startAt, 'Escape from history menu does not navigate');

    // Right-click again and click the 6th entry (jumps 6 steps back)
    await page.locator('#back').click({ button: 'right' });
    await page.waitForSelector('.menu-list [role="menuitem"]');
    await page.locator('.menu-list [role="menuitem"]').nth(5).click();
    await page.waitForFunction((want) => window.__axRouter.trail.at === want, startAt - 6, { timeout: 10000 });
    assert.equal((await trailState(page)).at, startAt - 6);

    // Long-press on #forward (> 450ms) -> opens forward menu with 6 items and does NOT also fire a single click
    await nav.show(page);
    const fwdBox = await page.locator('#forward').boundingBox();
    await page.mouse.move(fwdBox.x + fwdBox.width / 2, fwdBox.y + fwdBox.height / 2);
    await page.mouse.down();
    await page.waitForSelector('.menu-list[role="menu"]', { timeout: 2000 });
    await page.mouse.up();
    await page.waitForTimeout(100);
    assert.equal((await trailState(page)).at, startAt - 6, 'Releasing long-press must not trigger single-step forward click');
    const fwdItems = await page.locator('.menu-list [role="menuitem"]').allTextContents();
    assert.equal(fwdItems.length, 6, `Expected 6 forward items, got ${fwdItems.length}`);

    // Click last forward item -> jumps all the way back to startAt
    await page.locator('.menu-list [role="menuitem"]').nth(5).click();
    await page.waitForFunction((want) => window.__axRouter.trail.at === want, startAt, { timeout: 10000 });
    assert.equal((await trailState(page)).at, startAt);
  });

  await runner.check('on a Mac, Command+[ and Command+] navigate back and forward, and tooltips show ⌘ [ and ⌘ ]', async () => {
    const macCtx = await browser.newContext({ viewport: { width: 1280, height: 800 }, reducedMotion: 'reduce' });
    await authenticateContext(macCtx, srv);
    await macCtx.addInitScript(() => Object.defineProperty(navigator, 'platform', { get: () => 'MacIntel' }));
    const mp = await macCtx.newPage();
    mp.on('pageerror', (e) => errors.push(e.message));
    await mp.goto(`${srv.baseUrl}/ui/index.html?fresh&nohint&theme=proof&light=night#library`, { waitUntil: 'load', timeout: 45000 });
    await mp.waitForSelector('.page.library');
    await pushRoute(mp, '#sources');
    await mp.waitForSelector('.page.sources');

    const titles = await mp.evaluate(() => [document.getElementById('back').title, document.getElementById('forward').title]);
    assert.ok(titles[0].includes('⌘ ['), `Mac #back tooltip should mention ⌘ [, got: ${titles[0]}`);
    assert.ok(titles[1].includes('⌘ ]'), `Mac #forward tooltip should mention ⌘ ], got: ${titles[1]}`);

    await mp.keyboard.press('Meta+BracketLeft');
    await mp.waitForFunction(() => location.hash === '#library', null, { timeout: 8000 });
    await mp.keyboard.press('Meta+BracketRight');
    await mp.waitForFunction(() => location.hash === '#sources', null, { timeout: 8000 });
    await macCtx.close();
  });

  await runner.check('zero uncaught page errors', () => assert.deepEqual(errors, []));
  await ctx.close();
} finally {
  await browser?.close();
  await srv?.stop(false);
  fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5 });
}
process.exit(runner.finish() ? 1 : 0);
