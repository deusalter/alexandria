#!/usr/bin/env node
// Left-bar hover mechanics tested with real multi-step pointer paths (never jumps):
// 1. Deliberate entry at left edge or unfold sign (never shoot-past); floats with 0px page shift.
// 2. Stays across over-edge-and-back within 300ms, slanted safe-triangle path to 3rd row,
//    grace window when resting 24-90px beside it, straight-out soft leave after grace.
// 3. Soft slide+fade on leave and seamless mid-hide reversal when pointer returns mid-slide.
// 4. Active-use locks: open menu hanging over bar edge, mouse-down / row drag out and back,
//    scrolling inside bar, keyboard focus / typing, non-nav press/redraw.
// 5. One press on keep sign docks the bar (#main makes room), remembered per place
//    (Reader, Studio writing, elsewhere); nothing folds a kept bar in Reader/Studio;
//    same press or Ctrl+\ lets it go.
// 6. Pressing a place in floating bar navigates, then leaves softly after grace without
//    re-opening under a resting pointer.
// 7. Escape closes floating bar; reduced motion keeps same grace without slide;
//    narrow window (1024x768) obeys the same rules with nothing unreachable.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { generateSyntheticArchive } from '../scripts/seed-generator.mjs';
import { startRealServer, launchBrowser, authenticateContext, createRunner } from './ui-harness.mjs';

const runner = createRunner();
const archive = fs.mkdtempSync(path.join(os.tmpdir(), 'alex-bar-hover-'));
await generateSyntheticArchive({ archiveDir: archive, books: 3, chapters: 5, notes: 6, manuscripts: 1, memories: 1, seed: 51, force: true });

const msId = 'ms-hover-draft';
const msDir = path.join(archive, 'manuscripts', msId);
fs.mkdirSync(msDir, { recursive: true });
fs.writeFileSync(path.join(msDir, 'manuscript.json'), JSON.stringify({
  id: msId,
  title: 'The Saltings',
  kind: 'novel',
  chapters: [
    { n: 1, title: 'Low Water', file: '01.md' },
    { n: 2, title: 'The Beacon', file: '02.md' },
    { n: 3, title: 'The Long Soundings Along the Northern Archipelago and Outer Headlands in Late Winter', file: '03.md' },
  ],
}, null, 2));
fs.writeFileSync(path.join(msDir, '01.md'), '# Low Water\n\nThe tide fell past the granite quay.\n');
fs.writeFileSync(path.join(msDir, '02.md'), '# The Beacon\n\nA steady lamp burned over the bar.\n');
fs.writeFileSync(path.join(msDir, '03.md'), '# The Long Soundings Along the Northern Archipelago and Outer Headlands in Late Winter\n\nCold sea mist lay over the sound.\n');

const srv = await startRealServer({ archiveDir: archive, keepArchive: true });
const browser = await launchBrowser();
const errors = [];

/** Moves pointer in real small steps between points with realistic pacing; optional per-step check. */
async function glide(page, [x0, y0], [x1, y1], { steps = 12, stepMs = 14, each = null } = {}) {
  for (let i = 1; i <= steps; i++) {
    const t = i / steps;
    const x = Math.round(x0 + (x1 - x0) * t);
    const y = Math.round(y0 + (y1 - y0) * t);
    await page.mouse.move(x, y);
    if (each) await each(i, x, y);
    if (stepMs > 0) await page.waitForTimeout(stepMs);
  }
}

const isPeeking = (page) => page.evaluate(() => document.documentElement.dataset.railPeek === 'true');
const isFolded = (page) => page.evaluate(() => document.documentElement.dataset.railFolded === 'true');
const headRect = (page) => page.evaluate(() => {
  const r = document.getElementById('head').getBoundingClientRect();
  return { left: Math.round(r.left), right: Math.round(r.right), width: Math.round(r.width) };
});

async function openHoverBar(page, y = 380) {
  await page.mouse.move(620, y);
  await page.waitForTimeout(40);
  await glide(page, [620, y], [3, y], { steps: 10, stepMs: 10 });
  await page.waitForFunction(() => document.documentElement.dataset.railPeek === 'true' && document.getElementById('head').getBoundingClientRect().left >= -1, null, { timeout: 3000 });
  return headRect(page);
}

try {
  const corpus = await (await fetch(`${srv.baseUrl}/api/corpus.json`, { headers: srv.headers })).json();
  const work = corpus.works[0];
  const texts = (await (await fetch(`${srv.baseUrl}/api/works/${encodeURIComponent(work.id)}/texts`, { headers: srv.headers })).json()).texts;
  const ch1 = texts[0].id;
  const ch2 = (texts[1] || texts[0]).id;

  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  await authenticateContext(ctx, srv);
  const page = await ctx.newPage();
  page.on('pageerror', e => errors.push(String(e)));

  await runner.check('1. Comes on deliberate rest at edge or unfold sign (never shoot-past) and floats with 0px page shift', async () => {
    await fetch(`${srv.baseUrl}/api/state`, {
      method: 'PUT',
      headers: { ...srv.headers, 'Content-Type': 'application/json' },
      body: JSON.stringify({ key: 'type', value: { turned: false } }),
    });
    await page.goto(`${srv.baseUrl}/ui/index.html?theme=proof&light=night&nav=left&nohint&nopharos=1#reader/${ch1}`, { waitUntil: 'load' });
    await page.waitForSelector('.book.scrolled .blk', { timeout: 15000 });
    await page.waitForFunction(() => document.documentElement.dataset.railFolded === 'true');

    const mainBefore = await page.evaluate(() => Math.round(document.getElementById('main').getBoundingClientRect().left));
    assert.equal(mainBefore, 0);

    // Shoot past left edge and back quickly -> must NOT open
    await page.mouse.move(500, 320);
    await glide(page, [500, 320], [2, 320], { steps: 8, stepMs: 6 });
    await glide(page, [2, 320], [420, 320], { steps: 8, stepMs: 6 });
    await page.waitForTimeout(320);
    assert.equal(await isPeeking(page), false, 'shooting past left edge must not open bar');

    // Hover directly on the unfold sign (#rail-fold in #rail-corner) and rest -> floats out cleanly behind it
    const cue = await page.evaluate(() => {
      const r = document.getElementById('rail-fold').getBoundingClientRect();
      return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) };
    });
    await glide(page, [420, 320], [cue.x, cue.y], { steps: 10, stepMs: 12 });
    await page.waitForFunction(() => document.documentElement.dataset.railPeek === 'true' && document.getElementById('head').getBoundingClientRect().left >= -1, null, { timeout: 2500 });
    const during = await page.evaluate(() => ({
      mainL: Math.round(document.getElementById('main').getBoundingClientRect().left),
      action: document.getElementById('rail-fold')?.dataset.railAction,
      label: document.getElementById('rail-fold')?.getAttribute('aria-label'),
    }));
    assert.equal(during.mainL, 0, 'floating bar must not move #main');
    assert.equal(during.action, 'keep', 'floating bar must show keep sign at top');
    assert.match(during.label || '', /keep/i);
  });

  await runner.check('2. Stays on over-edge-and-back (<300ms), slanted safe-triangle path to 3rd row, and grace when resting 24-90px beside it; leaves softly straight out', async () => {
    const hr = await headRect(page);
    await glide(page, [24, 34], [140, 260], { steps: 6, stepMs: 10 });

    // (a) Over the edge (+65px) and back within ~220ms -> stays throughout
    await glide(page, [140, 260], [hr.right + 65, 260], { steps: 6, stepMs: 5 });
    assert.equal(await isPeeking(page), true, 'bar vanished on brief slip out');
    await glide(page, [hr.right + 65, 260], [160, 260], { steps: 6, stepMs: 5 });
    assert.equal(await isPeeking(page), true, 'bar vanished returning within 300ms');

    // (b) Slanted safe-triangle path from outside (right+120, top) down-left to the 3rd row over >550ms -> stays at EVERY step
    const thirdRow = await page.evaluate(() => {
      const r = document.querySelectorAll('#places .place')[2].getBoundingClientRect();
      return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) };
    });
    await glide(page, [160, 260], [hr.right + 120, Math.max(40, thirdRow.y - 110)], { steps: 5, stepMs: 12 });
    await glide(page, [hr.right + 120, Math.max(40, thirdRow.y - 110)], [thirdRow.x, thirdRow.y], {
      steps: 18, stepMs: 32,
      each: async (step) => assert.equal(await isPeeking(page), true, `safe triangle failed at slanted step ${step}`),
    });

    // (c) Resting 24-90px beside the bar (+52px): still open during grace (240ms), then goes softly (~750ms)
    await glide(page, [thirdRow.x, thirdRow.y], [hr.right + 52, thirdRow.y], { steps: 8, stepMs: 10 });
    await page.waitForTimeout(240);
    assert.equal(await isPeeking(page), true, 'resting 52px beside bar must stay through grace (>240ms)');
    await page.waitForFunction(() => !document.documentElement.dataset.railPeek, null, { timeout: 2500 });

    // (d) Straight out: stays during grace (~220ms), then glides away
    const hr2 = await openHoverBar(page, 360);
    await glide(page, [80, 360], [hr2.right + 280, 360], { steps: 10, stepMs: 12 });
    await page.waitForTimeout(200);
    assert.equal(await isPeeking(page), true, 'straight out must still hold during grace');
    await page.waitForFunction(() => !document.documentElement.dataset.railPeek, null, { timeout: 2500 });
  });

  await runner.check('3. Goes softly (slides & fades) and turns round mid-hide without jump or second start', async () => {
    const hr = await openHoverBar(page, 400);
    await glide(page, [100, 400], [hr.right + 320, 400], { steps: 10, stepMs: 10 });
    // Wait until data-rail-peek drops (slide-out begins)
    await page.waitForFunction(() => !document.documentElement.dataset.railPeek, null, { timeout: 2500 });
    await page.waitForTimeout(60); // mid-slide (out of 260ms)
    const mid = await page.evaluate(() => {
      const el = document.getElementById('head');
      const r = el.getBoundingClientRect();
      const cs = getComputedStyle(el);
      return { left: r.left, right: r.right, width: r.width, vis: cs.visibility, op: parseFloat(cs.opacity) };
    });
    assert.equal(mid.vis, 'visible', `bar must stay visible during slide-out, not snap hidden: ${JSON.stringify(mid)}`);
    assert.ok(mid.left < -1 && mid.left > -mid.width + 2, `bar should be mid-slide (between -${mid.width} and 0), got ${JSON.stringify(mid)}`);
    assert.ok(mid.op > 0.05 && mid.op < 0.99, `bar should fade softly mid-slide, got ${JSON.stringify(mid)}`);

    // Move pointer back onto/toward the sliding bar -> must turn round immediately (no 240ms rest wait, no jump to -width)
    const targetX = Math.max(8, Math.round(mid.right - 10));
    await glide(page, [hr.right + 320, 400], [targetX, 400], { steps: 4, stepMs: 5 });
    assert.equal(await isPeeking(page), true, 'returning pointer mid-hide must immediately turn bar round');
    const turnedLeft = await page.evaluate(() => document.getElementById('head').getBoundingClientRect().left);
    assert.ok(turnedLeft > -mid.width + 4, `reversal must turn from current position without jumping back to -width: ${turnedLeft}`);
    await page.waitForFunction(() => document.getElementById('head').getBoundingClientRect().left >= -1, null, { timeout: 1500 });
    await page.keyboard.press('Escape');
    await page.waitForFunction(() => !document.documentElement.dataset.railPeek, null, { timeout: 1500 });
  });

  // On Reader/Studio writing when folded (not yet peeking), the first press floats the bar and the second keeps it.
  const keepBar = async (p) => {
    await p.locator('#rail-fold').click();
    if (await p.evaluate(() => document.documentElement.dataset.railFolded === 'true')) {
      assert.equal(await isPeeking(p), true, 'a press on a closed button lets the bar float');
      await p.locator('#rail-fold').click();
    }
    await p.waitForFunction(() => !document.documentElement.dataset.railFolded && !document.documentElement.dataset.railPeek, null, { timeout: 5000 });
  };

  await runner.check('4. Stays while in use: hanging menu, dragging row out & back, scrolling, focus/typing, non-nav press', async () => {
    // (a) Dragging a row out and back (pointerdown in bar, drag out +130px, hold 650ms, drag back, release)
    const hr = await openHoverBar(page, 380);
    const chRow = await page.evaluate(() => {
      const r = document.querySelector('#rail-here .rh-ch').getBoundingClientRect();
      return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) };
    });
    await glide(page, [4, 380], [chRow.x, chRow.y], { steps: 6, stepMs: 10 });
    await page.mouse.down();
    await glide(page, [chRow.x, chRow.y], [hr.right + 130, chRow.y], { steps: 10, stepMs: 16 });
    await page.waitForTimeout(650);
    assert.equal(await isPeeking(page), true, 'bar must stay open while mouse button held from inside bar outside edge');
    await glide(page, [hr.right + 130, chRow.y], [chRow.x, chRow.y], { steps: 10, stepMs: 16 });
    await page.mouse.up();
    assert.equal(await isPeeking(page), true, 'bar must stay open after returning inside and releasing');

    // (b) HTML5 dragstart inside bar while dragging outside (real drag carries dragover / held button, never idle buttons:0 mousemove)
    await page.evaluate(({ sx, sy, ex, ey }) => {
      const el = document.querySelector('#rail-here .rh-ch');
      const dt = new DataTransfer();
      el?.dispatchEvent(new DragEvent('dragstart', { bubbles: true, cancelable: true, clientX: sx, clientY: sy, dataTransfer: dt }));
      for (let i = 1; i <= 8; i++) {
        const x = Math.round(sx + (ex - sx) * (i / 8));
        document.dispatchEvent(new DragEvent('dragover', { bubbles: true, cancelable: true, clientX: x, clientY: ey, dataTransfer: dt }));
      }
    }, { sx: chRow.x, sy: chRow.y, ex: hr.right + 140, ey: chRow.y });
    await page.waitForTimeout(650);
    assert.equal(await isPeeking(page), true, 'bar must stay open during HTML5 dragstart from inside bar');
    await page.evaluate(({ ex, ey }) => {
      const dt = new DataTransfer();
      document.dispatchEvent(new DragEvent('dragend', { bubbles: true, cancelable: true, clientX: ex, clientY: ey, dataTransfer: dt }));
    }, { ex: hr.right + 140, ey: chRow.y });
    await glide(page, [hr.right + 140, chRow.y], [100, chRow.y], { steps: 6, stepMs: 12 });

    // (c) Scrolling inside the bar keeps it open even if pointer slips slightly outside
    await page.mouse.wheel(0, 120);
    await glide(page, [100, chRow.y], [hr.right + 40, chRow.y], { steps: 5, stepMs: 10 });
    await page.waitForTimeout(450);
    assert.equal(await isPeeking(page), true, 'bar must stay open during scroll lock');
    await page.keyboard.press('Escape');
    await page.waitForFunction(() => !document.documentElement.dataset.railPeek, null, { timeout: 1500 });

    // (d) Open menu hanging over the bar's edge (folded Library -> Add from menu)
    await page.goto(`${srv.baseUrl}/ui/index.html?theme=proof&light=night&nav=left&nohint&nopharos=1#library`, { waitUntil: 'load' });
    await page.waitForSelector('.page.library .shelf', { timeout: 15000 });
    await page.locator('#rail-fold').click();
    await page.waitForFunction(() => document.documentElement.dataset.railFolded === 'true');
    const hrLib = await openHoverBar(page, 400);
    const addBtn = page.locator('#rail-here .rh-foot .lib-from, #rail-here .rh-foot button').first();
    await addBtn.click();
    await page.waitForSelector('.menu-list[role="menu"]', { timeout: 5000 });
    const menuPt = await page.evaluate(() => {
      const m = document.querySelector('.menu-list[role="menu"]').getBoundingClientRect();
      return { x: Math.round(Math.max(m.left + 20, m.right - 20)), y: Math.round(m.top + 24), right: Math.round(m.right) };
    });
    await glide(page, [80, 400], [menuPt.x, menuPt.y], { steps: 10, stepMs: 18 });
    await page.waitForTimeout(700);
    assert.equal(await isPeeking(page), true, 'bar must stay open while pointer is out in a hanging menu');
    // Close menu and unfold Library back to default
    await page.keyboard.press('Escape');
    await page.waitForSelector('.menu-list[role="menu"]', { state: 'detached', timeout: 5000 }).catch(() => {});
    await page.locator('#rail-fold').click();
    await page.waitForFunction(() => !document.documentElement.dataset.railFolded);
  });

  await runner.check('5. A press on the sign of the floating bar keeps it open (page makes room), remembered per place; nothing folds a kept bar in Reader or Studio', async () => {
    // Go to Reader -> starts folded
    await page.goto(`${srv.baseUrl}/ui/index.html?theme=proof&light=night&nav=left&nohint&nopharos=1#reader/${ch1}`, { waitUntil: 'load' });
    await page.waitForSelector('.book.scrolled .blk', { timeout: 15000 });
    await page.waitForFunction(() => document.documentElement.dataset.railFolded === 'true');

    // Hover -> click keep sign at top -> docks and makes room in one press
    await openHoverBar(page, 380);
    await page.locator('#rail-fold').click();
    await page.waitForFunction(() => !document.documentElement.dataset.railFolded && !document.documentElement.dataset.railPeek, null, { timeout: 5000 });
    const dockedReader = await page.evaluate(() => ({
      headW: Math.round(document.getElementById('head').getBoundingClientRect().width),
      mainL: Math.round(document.getElementById('main').getBoundingClientRect().left),
    }));
    assert.ok(dockedReader.mainL >= dockedReader.headW - 2, `kept Reader bar must make room: ${JSON.stringify(dockedReader)}`);

    // Switch to facing pages -> nothing folds a bar the person kept, and #main makes room beside it!
    await page.keyboard.press('p');
    await page.waitForSelector('.book.turned .blk', { timeout: 10000 });
    await page.waitForTimeout(250);
    assert.equal(await isFolded(page), false, 'facing pages must NOT fold a Reader bar the person kept');
    const facingDocked = await page.evaluate(() => ({
      headR: Math.round(document.getElementById('head').getBoundingClientRect().right),
      mainL: Math.round(document.getElementById('main').getBoundingClientRect().left),
      colL: Math.round(document.querySelector('.book.turned .column').getBoundingClientRect().left),
    }));
    assert.ok(facingDocked.mainL >= facingDocked.headR - 2 && facingDocked.colL >= facingDocked.headR - 2, `facing pages kept bar must make room so no text lies under it: ${JSON.stringify(facingDocked)}`);

    // Reload Reader -> kept preference remembered!
    await page.reload({ waitUntil: 'load' });
    await page.waitForSelector('.book .blk', { timeout: 15000 });
    assert.equal(await isFolded(page), false, 'kept Reader bar must be remembered across reload');
    // Switch back to scrolled for tidy state
    if (await page.locator('.book.turned').count()) await page.keyboard.press('p');

    // Go to Studio writing -> independent per-place preference (still folded!)
    await page.goto(`${srv.baseUrl}/ui/index.html?theme=proof&light=night&nav=left&nohint&nopharos=1#studio/${msId}/01`, { waitUntil: 'load' });
    await page.waitForSelector('.writing-page .cm-content', { timeout: 15000 });
    await page.waitForFunction(() => document.documentElement.dataset.railFolded === 'true');

    // Hover -> click keep sign -> docks in Studio in one press, remembered across reload, typing does not fold it
    await openHoverBar(page, 380);
    await page.locator('#rail-fold').click();
    await page.waitForFunction(() => !document.documentElement.dataset.railFolded && !document.documentElement.dataset.railPeek, null, { timeout: 5000 });
    await page.reload({ waitUntil: 'load' });
    await page.waitForSelector('.writing-page .cm-content', { timeout: 15000 });
    assert.equal(await isFolded(page), false, 'kept Studio bar must be remembered across reload');

    // Ctrl+\ lets Studio bar go (remembered)
    await page.keyboard.press('Control+\\');
    await page.waitForFunction(() => document.documentElement.dataset.railFolded === 'true');

    // Return to Reader -> Reader bar is STILL kept! Then same press (#rail-fold) lets it go
    await page.goto(`${srv.baseUrl}/ui/index.html?theme=proof&light=night&nav=left&nohint&nopharos=1#reader/${ch1}`, { waitUntil: 'load' });
    await page.waitForSelector('.book .blk', { timeout: 15000 });
    assert.equal(await isFolded(page), false, 'releasing Studio must not release Reader');
    await page.locator('#rail-fold').click();
    await page.waitForFunction(() => document.documentElement.dataset.railFolded === 'true');
  });

  await runner.check('6. Pressing a place in floating bar goes softly after grace (not same moment) and does not re-open under resting pointer', async () => {
    await openHoverBar(page, 380);
    const ch2Link = page.locator(`#rail-here a.rh-ch[href="#reader/${ch2}"]`);
    await ch2Link.waitFor({ state: 'visible', timeout: 5000 });
    const pt = await ch2Link.evaluate(el => {
      const r = el.getBoundingClientRect();
      return { x: Math.round(r.left + 12), y: Math.round(r.top + r.height / 2) };
    });
    await glide(page, [4, 380], [pt.x, pt.y], { steps: 6, stepMs: 10 });
    await page.mouse.click(pt.x, pt.y);
    // Immediately (60ms): still softly visible, NOT gone in the same moment
    await page.waitForTimeout(60);
    assert.equal(await isPeeking(page), true, 'bar must not vanish in the same moment after pressing a place');
    // After grace: goes softly away
    await page.waitForFunction(() => !document.documentElement.dataset.railPeek, null, { timeout: 2500 });
    assert.ok((await page.evaluate(() => location.hash)).includes(ch2), 'place press must navigate');
    // Resting pointer motionless where it was must NOT bring it back
    await page.waitForTimeout(450);
    assert.equal(await isPeeking(page), false, 'bar must not come back under a resting pointer after place press');
  });

  await runner.check('7. Escape, reduced motion (same grace without slide), and narrow window (1024x768) hold', async () => {
    // Escape closes floating bar
    await openHoverBar(page, 380);
    await page.keyboard.press('Escape');
    await page.waitForFunction(() => !document.documentElement.dataset.railPeek, null, { timeout: 1500 });

    // Reduced motion: same grace (~500ms) without slide transition
    const rmCtx = await browser.newContext({ viewport: { width: 1440, height: 900 }, reducedMotion: 'reduce' });
    await authenticateContext(rmCtx, srv);
    const rmPage = await rmCtx.newPage();
    rmPage.on('pageerror', e => errors.push(String(e)));
    await rmPage.goto(`${srv.baseUrl}/ui/index.html?theme=mordant&light=day&nav=left&nohint&nopharos=1#reader/${ch1}`, { waitUntil: 'load' });
    await rmPage.waitForSelector('.book.scrolled .blk', { timeout: 15000 });
    const rmHr = await openHoverBar(rmPage, 360);
    const dur = await rmPage.evaluate(() => getComputedStyle(document.getElementById('head')).transitionDuration);
    assert.ok(/^0s(,\s*0s)*$/.test(dur), `reduced motion must disable slide transition, got ${dur}`);
    await glide(rmPage, [80, 360], [rmHr.right + 220, 360], { steps: 8, stepMs: 10 });
    await rmPage.waitForTimeout(220);
    assert.equal(await isPeeking(rmPage), true, 'reduced motion must still keep the same leave grace');
    await rmPage.waitForFunction(() => !document.documentElement.dataset.railPeek, null, { timeout: 2500 });
    await rmCtx.close();

    // Narrow window (1024x768): starts folded (not covering Library), hover works with same grace, place press leaves softly
    const nCtx = await browser.newContext({ viewport: { width: 1024, height: 768 } });
    await authenticateContext(nCtx, srv);
    const nPage = await nCtx.newPage();
    nPage.on('pageerror', e => errors.push(String(e)));
    await nPage.goto(`${srv.baseUrl}/ui/index.html?theme=mordant&light=day&nav=left&nohint&nopharos=1#library`, { waitUntil: 'load' });
    await nPage.waitForSelector('.page.library .shelf', { timeout: 15000 });
    assert.equal(await isFolded(nPage), true, '1024x768 Library must start folded');
    assert.equal(await isPeeking(nPage), false, '1024x768 Library must not float bar unasked');
    // Book on Library shelf is directly reachable when folded
    const firstBookHit = await nPage.evaluate(() => {
      const b = document.querySelector('.page.library .shelf a, .page.library .shelf button, .page.library .book');
      if (!b) return true;
      const r = b.getBoundingClientRect();
      const at = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
      return Boolean(at && !document.getElementById('head').contains(at));
    });
    assert.equal(firstBookHit, true, 'first book on 1024x768 Library must be unobstructed');
    // Hover opens, straight out leaves softly after grace
    const nHr = await openHoverBar(nPage, 360);
    await glide(nPage, [80, 360], [nHr.right + 200, 360], { steps: 8, stepMs: 10 });
    await nPage.waitForTimeout(200);
    assert.equal(await isPeeking(nPage), true, 'narrow window keeps leave grace');
    await nPage.waitForFunction(() => !document.documentElement.dataset.railPeek, null, { timeout: 2500 });
    await nCtx.close();
  });

  await runner.check('8. Foot controls stay completely still (0px) before, during, and after a peek in facing pages and scrolling', async () => {
    const fCtx = await browser.newContext({ viewport: { width: 1920, height: 1080 } });
    await authenticateContext(fCtx, srv);
    const fp = await fCtx.newPage();
    fp.on('pageerror', e => errors.push(String(e)));

    const measureFoot = () => fp.evaluate(() =>
      [...document.querySelectorAll('.reading-host > .read-foot button, .reading-host > .read-foot .read-place > *')]
        .filter(el => !el.hidden && getComputedStyle(el).display !== 'none' && el.getBoundingClientRect().width > 0)
        .map(el => {
          const r = el.getBoundingClientRect();
          return { text: el.textContent.trim(), left: Math.round(r.left), top: Math.round(r.top), width: Math.round(r.width) };
        }),
    );

    await fp.goto(`${srv.baseUrl}/ui/index.html?theme=proof&light=night&nav=left&nohint&nopharos=1#reader/${ch1}`, { waitUntil: 'load' });
    await fp.waitForSelector('.book .blk', { timeout: 15000 });
    await fp.waitForSelector('.read-foot .read-year, .read-foot .read-time', { timeout: 5000 }).catch(() => {});

    for (const mode of ['scrolled', 'facing']) {
      const isTurned = (await fp.locator('.book.turned').count()) > 0;
      if ((mode === 'facing') !== isTurned) {
        await fp.mouse.move(960, 1060, { steps: 4 });
        await fp.waitForFunction(() => !document.body.classList.contains('book-away'), null, { timeout: 4000 }).catch(() => {});
        await fp.locator('.read-foot button.foot-pages', { hasText: 'Pages' }).click();
        await fp.waitForSelector(mode === 'facing' ? '.book.turned .blk' : '.book.scrolled .blk', { timeout: 10000 });
      }
      await fp.mouse.move(960, 1060, { steps: 4 });
      await fp.waitForFunction(() => !document.body.classList.contains('book-away'), null, { timeout: 4000 }).catch(() => {});
      // Wait for the background page count ("1 of ~10" -> "1 of 10") to settle so its own width change does not race with the peek.
      await fp.waitForFunction(() => !document.querySelector('.read-foot .read-approx') && !/~\d/.test(document.querySelector('.read-foot .read-place')?.textContent || ''), null, { timeout: 6000 }).catch(() => {});
      await fp.waitForTimeout(120);

      const before = await measureFoot();
      assert.ok(before.some(c => c.text === 'Contents'), `${mode}: Contents must be visible before peek`);
      await openHoverBar(fp, 420);
      await fp.waitForTimeout(120);
      const during = await measureFoot();
      assert.deepEqual(during, before, `${mode}: every control in .read-foot must move 0px during peek`);
      await fp.keyboard.press('Escape');
      await fp.waitForFunction(() => !document.documentElement.dataset.railPeek, null, { timeout: 2500 });
      await fp.waitForTimeout(120);
      const after = await measureFoot();
      assert.deepEqual(after, before, `${mode}: every control in .read-foot must stay identical after peek`);
    }
    // Restore scrolled mode for subsequent checks
    if ((await fp.locator('.book.turned').count()) > 0) {
      await fp.mouse.move(960, 1060, { steps: 4 });
      await fp.locator('.read-foot button.foot-pages', { hasText: 'Pages' }).click();
      await fp.waitForSelector('.book.scrolled .blk', { timeout: 10000 });
    }
    await fCtx.close();
  });

  await runner.check('9. Bar hover names stay silent when text is not cut off; cut-off names wait ~700ms and stand on one line beside the bar', async () => {
    // Open a short note first so the Notes resume row in #places has a short, uncut name
    await fetch(`${srv.baseUrl}/api/state`, {
      method: 'PUT',
      headers: { ...srv.headers, 'Content-Type': 'application/json' },
      body: JSON.stringify({ key: 'last.notes', value: 'Harbour.md', seq: Date.now() * 1000 }),
    });
    fs.mkdirSync(path.join(archive, 'memory', 'notes'), { recursive: true });
    fs.writeFileSync(path.join(archive, 'memory', 'notes', 'Harbour.md'), '# Harbour\n\nStill water.\n');

    const nCtx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    await authenticateContext(nCtx, srv);
    const np = await nCtx.newPage();
    np.on('pageerror', e => errors.push(String(e)));

    await np.goto(`${srv.baseUrl}/ui/index.html?theme=proof&light=night&nav=left&nohint&nopharos=1#studio/${msId}/01`, { waitUntil: 'load' });
    await np.waitForSelector('.writing-page .cm-content', { timeout: 15000 });
    await np.keyboard.press('Control+\\');
    await np.waitForSelector('#rail-here .pp-row', { timeout: 10000 });

    // (a) Short uncut last-note resume beside Notes -> no hover name even after 900ms
    const noteResume = np.locator('#places .rail-resume[data-resume="human-memory"]');
    if (await noteResume.isVisible()) {
      await noteResume.hover();
      await np.waitForTimeout(900);
      const shownShortResume = await np.evaluate(() => Boolean(document.querySelector('.name-said:popover-open')));
      assert.equal(shownShortResume, false, 'uncut last-note resume must not show a hover name');
    }

    // (b) Uncut Studio chapter ("Low Water") -> no hover name even after 900ms
    const shortCh = np.locator('#rail-here .pp-row', { hasText: 'Low Water' }).first();
    await shortCh.hover();
    await np.waitForTimeout(900);
    const shownShortCh = await np.evaluate(() => Boolean(document.querySelector('.name-said:popover-open')));
    assert.equal(shownShortCh, false, 'uncut Studio chapter name must not show a hover name');

    // (c) Cut-off Studio chapter -> silent before 550ms, appears after 700ms on one line to the right of the bar at row height
    const longCh = np.locator('#rail-here .pp-row', { hasText: 'The Long Soundings' }).first();
    await np.mouse.move(700, 400);
    await np.waitForTimeout(60);
    await longCh.hover();
    await np.waitForTimeout(520);
    const tooEarly = await np.evaluate(() => Boolean(document.querySelector('.name-said:popover-open')));
    assert.equal(tooEarly, false, 'cut-off rail name must wait ~700ms before appearing');
    await np.waitForFunction(() => Boolean(document.querySelector('.name-said:popover-open')), null, { timeout: 2500 });
    const tipGeo = await np.evaluate(() => {
      const tip = document.querySelector('.name-said:popover-open');
      const head = document.getElementById('head').getBoundingClientRect();
      const row = [...document.querySelectorAll('#rail-here .pp-row')].find(el => el.textContent.includes('The Long Soundings'))?.getBoundingClientRect();
      const r = tip.getBoundingClientRect();
      const cs = getComputedStyle(tip);
      return {
        text: tip.textContent,
        left: Math.round(r.left),
        top: Math.round(r.top),
        bottom: Math.round(r.bottom),
        height: Math.round(r.height),
        lineH: parseFloat(cs.lineHeight) || 20,
        headRight: Math.round(head.right),
        rowTop: row ? Math.round(row.top) : 0,
        rowBottom: row ? Math.round(row.bottom) : 0,
      };
    });
    assert.match(tipGeo.text, /The Long Soundings/);
    assert.ok(tipGeo.left >= tipGeo.headRight + 4, `bar hover name must sit to the right of the bar, never over it: ${JSON.stringify(tipGeo)}`);
    assert.ok(tipGeo.height <= tipGeo.lineH * 1.9 + 12, `bar hover name must stay on one line: ${JSON.stringify(tipGeo)}`);
    assert.ok(Math.abs(((tipGeo.top + tipGeo.bottom) / 2) - ((tipGeo.rowTop + tipGeo.rowBottom) / 2)) <= 16, `bar hover name must align with row height: ${JSON.stringify(tipGeo)}`);
    // Release pinned Studio bar
    await np.keyboard.press('Control+\\');
    await nCtx.close();
  });

  await runner.check('10. Active place box and theme face arrive together on the very first peek frame (no empty grey box)', async () => {
    for (const [theme, light, faceSel] of [
      ['proof', 'night', '#rail-face canvas.p-bar-face'],
      ['mordant', 'day', '#rail-face svg'],
      ['legenda', 'night', '#rail-face canvas.lg-bar-face'],
    ]) {
      const tCtx = await browser.newContext({ viewport: { width: 1920, height: 1080 } });
      await authenticateContext(tCtx, srv);
      const tp = await tCtx.newPage();
      tp.on('pageerror', e => errors.push(String(e)));

      await tp.goto(`${srv.baseUrl}/ui/index.html?theme=${theme}&light=${light}&nav=left&nohint&nopharos=1#reader/${ch1}`, { waitUntil: 'load' });
      await tp.waitForSelector('.book .blk', { timeout: 15000 });
      await tp.waitForFunction(() => document.documentElement.dataset.railFolded === 'true');
      // Wait briefly so passive bar module warm-up settles, then observe the exact mutation when data-rail-peek flips to "true"
      await tp.waitForTimeout(250);
      await tp.evaluate((sel) => {
        window.__firstPeekSnap = null;
        const obs = new MutationObserver(() => {
          if (document.documentElement.dataset.railPeek === 'true' && !window.__firstPeekSnap) {
            const face = document.querySelector(sel);
            const active = document.querySelector('#places .place.here');
            const fill = active?.nextElementSibling?.nextElementSibling;
            window.__firstPeekSnap = {
              hasFace: Boolean(face && face.getBoundingClientRect().width > 100 && face.getBoundingClientRect().height > 200),
              activeBg: active ? getComputedStyle(active).backgroundColor : '',
              fillBg: fill ? getComputedStyle(fill).backgroundColor : '',
            };
            obs.disconnect();
          }
        });
        obs.observe(document.documentElement, { attributes: true, attributeFilter: ['data-rail-peek'] });
      }, faceSel);

      await openHoverBar(tp, 420);
      const snap = await tp.evaluate(() => window.__firstPeekSnap);
      assert.ok(snap, `${theme}/${light}: did not capture first peek frame`);
      assert.equal(snap.hasFace, true, `${theme}/${light}: bar face must already be drawn on first peek frame: ${JSON.stringify(snap)}`);
      assert.equal(snap.activeBg, 'rgba(0, 0, 0, 0)', `${theme}/${light}: active place must not flash grey box: ${JSON.stringify(snap)}`);
      assert.equal(snap.fillBg, 'rgba(0, 0, 0, 0)', `${theme}/${light}: active place fill must not flash grey box: ${JSON.stringify(snap)}`);
      await tCtx.close();
    }
  });

  await runner.check('11. Three corner signs stay on the exact same pixels (<=1px) folded, mid-glide, floating, and kept across themes and widths (1920, 1280, 960)', async () => {
    const ALL_THEMES = ['mordant', 'proof', 'legenda', 'glossa', 'zwischenraum', 'habitus', 'engine', 'fairsheet', 'selvedge', 'tacet', 'lucubration'];
    const cCtx = await browser.newContext({ viewport: { width: 1920, height: 1080 } });
    await authenticateContext(cCtx, srv);
    const cp = await cCtx.newPage();
    cp.on('pageerror', e => errors.push(String(e)));

    const measureThree = () => cp.evaluate(() => {
      const ids = ['rail-fold', 'back', 'forward'];
      return ids.map(id => {
        const r = document.getElementById(id).getBoundingClientRect();
        return { id, l: Math.round(r.left), t: Math.round(r.top), w: Math.round(r.width), h: Math.round(r.height) };
      });
    });
    const assertSameBoxes = (a, b, msg) => {
      for (let i = 0; i < 3; i++) {
        assert.ok(
          Math.abs(a[i].l - b[i].l) <= 1 && Math.abs(a[i].t - b[i].t) <= 1
            && Math.abs(a[i].w - b[i].w) <= 1 && Math.abs(a[i].h - b[i].h) <= 1,
          `${msg} (${a[i].id}): ${JSON.stringify(a[i])} vs ${JSON.stringify(b[i])}`,
        );
      }
    };

    try {
      await cp.goto(`${srv.baseUrl}/ui/index.html?theme=proof&light=night&nav=left&nohint&nopharos=1#reader/${ch1}`, { waitUntil: 'load' });
      await cp.waitForSelector('.book .blk', { timeout: 15000 });
      await cp.waitForFunction(() => document.documentElement.dataset.railFolded === 'true', null, { timeout: 5000 });

      // Check folded -> mid-glide -> floating -> kept at 1920, 1280, and half-screen 960
      for (const [w, h] of [[1920, 1080], [1280, 800], [960, 1040]]) {
        await cp.setViewportSize({ width: w, height: h });
        const wantScale = Math.round(Math.max(1, Math.min(1 + (w - 1600) / 1920, h / 900, 1.5)) * 1000) / 1000;
        await cp.waitForFunction(s => {
          const cur = parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--ax-scale')) || 1;
          return Math.abs(cur - s) < 0.01;
        }, wantScale, { timeout: 2500 });
        await cp.evaluate(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r))));
        const foldedBoxes = await measureThree();
        assert.ok(foldedBoxes.every(b => b.w >= 24 && b.h >= 24), `${w}x${h} folded corner signs must be visible: ${JSON.stringify(foldedBoxes)}`);
        assert.ok(foldedBoxes[1].l >= foldedBoxes[0].l + foldedBoxes[0].w - 1, 'Back must stand right beside toggle sign');
        assert.ok(foldedBoxes[2].l >= foldedBoxes[1].l + foldedBoxes[1].w - 1, 'Forward must stand right beside Back');

        // Hover toggle sign -> capture mid-glide (while head is sliding in) and floating (settled)
        await cp.mouse.move(600, 400);
        await cp.mouse.move(foldedBoxes[0].l + Math.round(foldedBoxes[0].w / 2), foldedBoxes[0].t + Math.round(foldedBoxes[0].h / 2), { steps: 6 });
        await cp.waitForFunction(() => document.documentElement.dataset.railPeek === 'true', null, { timeout: 2500 });
        const midGlideBoxes = await measureThree();
        assertSameBoxes(foldedBoxes, midGlideBoxes, `${w}x${h} folded vs mid-glide`);
        await cp.waitForFunction(() => document.getElementById('head').getBoundingClientRect().left >= -1, null, { timeout: 2500 });
        const floatingBoxes = await measureThree();
        assertSameBoxes(foldedBoxes, floatingBoxes, `${w}x${h} folded vs floating`);

        // Click toggle sign while floating -> kept in one press (docked on 1920/1280/960 Reader) -> exact same boxes, wordmark uncut and clear of the 3 signs
        await cp.locator('#rail-fold').click();
        await cp.waitForFunction(() => !document.documentElement.dataset.railFolded && !document.documentElement.dataset.railPeek, null, { timeout: 5000 });
        const keptBoxes = await measureThree();
        assertSameBoxes(foldedBoxes, keptBoxes, `${w}x${h} folded vs kept`);
        const wm = await cp.evaluate(() => {
          const el = document.querySelector('#head .wordmark');
          const rg = document.createRange();
          rg.selectNodeContents(el);
          const tr = rg.getBoundingClientRect();
          const fwd = document.getElementById('forward').getBoundingClientRect();
          return { scrollW: Math.ceil(el.scrollWidth), clientW: Math.ceil(el.clientWidth), textLeft: Math.round(tr.left), textTop: Math.round(tr.top), fwdRight: Math.round(fwd.right), fwdBottom: Math.round(fwd.bottom) };
        });
        assert.ok(wm.scrollW <= wm.clientW + 1, `${w}x${h} wordmark must not be cramped/truncated: ${JSON.stringify(wm)}`);
        assert.ok(wm.textLeft >= wm.fwdRight - 1 || wm.textTop >= wm.fwdBottom - 2, `${w}x${h} wordmark text must not overlap the three signs: ${JSON.stringify(wm)}`);

        // Click toggle sign again -> back to folded
        await cp.locator('#rail-fold').click();
        await cp.waitForFunction(() => document.documentElement.dataset.railFolded === 'true', null, { timeout: 2500 });
        await cp.mouse.move(600, 400);
        await cp.waitForTimeout(80);
      }

      // Check every one of the 11 themes at 1280x800 (folded vs floating vs kept exact same boxes & wordmark uncut)
      await cp.setViewportSize({ width: 1280, height: 800 });
      for (const theme of ALL_THEMES) {
        await cp.evaluate(t => window.AX.userSetTheme(t, { quiet: true }), theme);
        await cp.waitForFunction(t => document.documentElement.dataset.theme === t, theme, { timeout: 5000 });
        await cp.evaluate(() => document.fonts.ready.then(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)))));
        const bFold = await measureThree();
        await keepBar(cp);
        const bKept = await measureThree();
        assertSameBoxes(bFold, bKept, `theme ${theme} 1280 folded vs kept`);
        const wmOk = await cp.evaluate(() => {
          const el = document.querySelector('#head .wordmark');
          return Math.ceil(el.scrollWidth) <= Math.ceil(el.clientWidth) + 1;
        });
        assert.equal(wmOk, true, `theme ${theme} 1280 wordmark must not truncate`);
        await cp.locator('#rail-fold').click();
        await cp.waitForFunction(() => document.documentElement.dataset.railFolded === 'true', null, { timeout: 2500 });
      }
    } finally {
      if (await cp.evaluate(() => !document.documentElement.dataset.railFolded).catch(() => false)) {
        await cp.locator('#rail-fold').click().catch(() => {});
      }
      await cp.evaluate(() => import('/ui/js/store.js').then(m => m.store.settled())).catch(() => {});
      await cCtx.close();
    }
  });

  await runner.check('12. Clicking the sign at 50, 200, 400, 800, 2000ms after arriving never changes the address; floats when closed, docks when strip slid out, and folds back', async () => {
    const kCtx = await browser.newContext({ viewport: { width: 1920, height: 1080 } });
    await authenticateContext(kCtx, srv);
    const kp = await kCtx.newPage();
    kp.on('pageerror', e => errors.push(String(e)));

    // Build history: visit ch1 then ch2 so #back is enabled (the exact blocking scenario from review!)
    await kp.goto(`${srv.baseUrl}/ui/index.html?theme=proof&light=night&nav=left&nohint&nopharos=1#reader/${ch1}`, { waitUntil: 'load' });
    await kp.waitForSelector('.book .blk', { timeout: 15000 });
    await kp.evaluate(id => window.AX.go(`#reader/${id}`), ch2);
    await kp.waitForFunction(id => location.hash.includes(id), ch2, { timeout: 10000 });
    await kp.waitForFunction(() => !document.getElementById('back')?.disabled, null, { timeout: 5000 });
    await kp.waitForFunction(() => document.documentElement.dataset.railFolded === 'true');

    const expectedHash = await kp.evaluate(() => location.hash);
    const signCenter = await kp.evaluate(() => {
      const r = document.getElementById('rail-fold').getBoundingClientRect();
      return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) };
    });

    for (const delay of [50, 200, 400, 800, 2000]) {
      await kp.mouse.move(700, 500);
      await kp.waitForFunction(() => document.documentElement.dataset.railFolded === 'true' && !document.documentElement.dataset.railPeek, null, { timeout: 3000 });
      await kp.waitForTimeout(350);
      await kp.mouse.move(signCenter.x, signCenter.y, { steps: 6 });
      await kp.waitForTimeout(delay);
      const alreadyPeeking = await kp.evaluate(() => document.documentElement.dataset.railPeek === 'true');
      // Click 1 without moving: when closed (< EDGE_REST_MS) it floats; once the strip came out by itself under the pointer
      // (button already says "Keep navigation open"), one press opens it for good. Address NEVER changes.
      await kp.mouse.click(signCenter.x, signCenter.y);
      assert.equal(await kp.evaluate(() => location.hash), expectedHash, `delay ${delay}ms: clicking sign must never trigger Back/change address`);
      const floats = await kp.evaluate(() => document.documentElement.dataset.railFolded === 'true');
      if (delay <= 50) assert.equal(floats, true, `delay ${delay}ms: pressing closed button lets the bar float`);
      if (delay === 200) assert.equal(floats, !alreadyPeeking, `delay ${delay}ms: press must match whether strip had already slid out (alreadyPeeking=${alreadyPeeking})`);
      if (delay >= 400) {
        assert.equal(alreadyPeeking, true, `delay ${delay}ms: strip must have slid out after resting on the button`);
        assert.equal(floats, false, `delay ${delay}ms: pressing button after strip slid out must open it for good`);
      }
      if (floats) {
        await kp.waitForFunction(() => document.documentElement.dataset.railFolded === 'true' && document.documentElement.dataset.railPeek === 'true', null, { timeout: 2500 });
        // Click 2 while floating -> docks open
        await kp.mouse.click(signCenter.x, signCenter.y);
      }
      await kp.waitForFunction(() => !document.documentElement.dataset.railFolded, null, { timeout: 2500 });
      assert.equal(await kp.evaluate(() => location.hash), expectedHash, `delay ${delay}ms: docking click must never trigger Back/change address`);
      // Next click without moving -> folds bar back and stays folded under stationary pointer
      await kp.mouse.click(signCenter.x, signCenter.y);
      await kp.waitForFunction(() => document.documentElement.dataset.railFolded === 'true' && !document.documentElement.dataset.railPeek, null, { timeout: 2500 });
      await kp.waitForTimeout(350);
      assert.equal(await kp.evaluate(() => document.documentElement.dataset.railFolded === 'true' && !document.documentElement.dataset.railPeek), true, `delay ${delay}ms: fold click without moving must end folded and stay folded`);
      assert.equal(await kp.evaluate(() => location.hash), expectedHash, `delay ${delay}ms: fold click must never change address`);
    }

    // Same by keyboard: Ctrl+\ twice and Enter on the sign
    await kp.mouse.move(700, 500);
    await kp.keyboard.press('Control+\\');
    await kp.waitForFunction(() => !document.documentElement.dataset.railFolded, null, { timeout: 2500 });
    await kp.keyboard.press('Control+\\');
    await kp.waitForFunction(() => document.documentElement.dataset.railFolded === 'true', null, { timeout: 2500 });

    await kp.evaluate(() => document.getElementById('rail-fold').focus());
    await kp.keyboard.press('Enter');
    await kp.waitForFunction(() => document.documentElement.dataset.railFolded === 'true' && document.documentElement.dataset.railPeek === 'true', null, { timeout: 2500 });
    await kp.keyboard.press('Enter');
    await kp.waitForFunction(() => !document.documentElement.dataset.railFolded, null, { timeout: 2500 });
    await kp.keyboard.press('Enter');
    await kp.waitForFunction(() => document.documentElement.dataset.railFolded === 'true', null, { timeout: 2500 });
    assert.equal(await kp.evaluate(() => location.hash), expectedHash, 'keyboard toggles must never change address');
    await kCtx.close();
  });

  await runner.check('13. Mouse focus never pins floating bar after fold/Back/Forward/place/menu/scroll; keyboard Tab holds it until Escape or Tab out', async () => {
    const fCtx = await browser.newContext({ viewport: { width: 1920, height: 1032 } });
    await authenticateContext(fCtx, srv);
    const fp = await fCtx.newPage();
    fp.on('pageerror', e => errors.push(String(e)));

    const hoverOverAndLeave = async (label) => {
      await fp.mouse.move(960, 500);
      await fp.waitForTimeout(80);
      await glide(fp, [960, 500], [2, 420], { steps: 10, stepMs: 10 });
      await fp.waitForFunction(() => document.documentElement.dataset.railPeek === 'true' && document.getElementById('head').getBoundingClientRect().left >= -1, null, { timeout: 3000 });
      await glide(fp, [2, 420], [140, 420], { steps: 6, stepMs: 12 });
      await glide(fp, [140, 420], [960, 500], { steps: 10, stepMs: 12 });
      await fp.waitForFunction(() => !document.documentElement.dataset.railPeek, null, { timeout: 2000 });
      assert.equal(await isPeeking(fp), false, `${label}: floating bar must leave after pointer moves away`);
    };

    // (a) Fold by real mouse press on #rail-fold (Proof night, 1920x1032, Library): no .blur()
    await fp.goto(`${srv.baseUrl}/ui/index.html?theme=proof&light=night&nav=left&nohint&nopharos=1#library`, { waitUntil: 'load' });
    await fp.waitForSelector('.page.library .shelf', { timeout: 15000 });
    await fp.waitForFunction(() => !document.documentElement.dataset.railFolded);
    await fp.locator('#rail-fold').click();
    await fp.waitForFunction(() => document.documentElement.dataset.railFolded === 'true', null, { timeout: 2500 });
    assert.equal(await fp.evaluate(() => document.activeElement?.id), 'rail-fold', 'real mouse click leaves focus on #rail-fold');
    await hoverOverAndLeave('after fold press');

    // (b) After real mouse press on #back and after #forward (3-step history so both stay enabled and keep focus!)
    await fp.evaluate(() => window.AX.go('#graph'));
    await fp.waitForFunction(() => location.hash.startsWith('#graph'), null, { timeout: 10000 });
    await fp.evaluate(() => window.AX.go('#settings/look'));
    await fp.waitForSelector('.page.settings', { timeout: 15000 });
    await fp.evaluate(() => window.AX.go('#library'));
    await fp.waitForSelector('.page.library .shelf', { timeout: 15000 });
    await fp.waitForFunction(() => !document.getElementById('back')?.disabled, null, { timeout: 5000 });

    // Click #back while floating (Library -> Settings, #back still enabled and focused), then move over bar and away
    await glide(fp, [960, 500], [2, 420], { steps: 10, stepMs: 10 });
    await fp.waitForFunction(() => document.documentElement.dataset.railPeek === 'true' && document.getElementById('head').getBoundingClientRect().left >= -1, null, { timeout: 3000 });
    await fp.locator('#back').click();
    await fp.waitForSelector('.page.settings', { timeout: 10000 });
    assert.equal(await fp.evaluate(() => document.activeElement?.id), 'back', 'real mouse click leaves focus on #back');
    await glide(fp, [48, 28], [140, 420], { steps: 6, stepMs: 12 });
    await glide(fp, [140, 420], [960, 500], { steps: 10, stepMs: 12 });
    await fp.waitForFunction(() => !document.documentElement.dataset.railPeek, null, { timeout: 2000 });
    await hoverOverAndLeave('after Back press');

    // Step back once more to #graph so #forward has 2 steps ahead (stays enabled and focused after Forward!)
    await fp.locator('#back').click();
    await fp.waitForFunction(() => location.hash.startsWith('#graph'), null, { timeout: 10000 });
    await fp.waitForFunction(() => !document.getElementById('forward')?.disabled, null, { timeout: 5000 });
    await glide(fp, [960, 500], [2, 420], { steps: 10, stepMs: 10 });
    await fp.waitForFunction(() => document.documentElement.dataset.railPeek === 'true' && document.getElementById('head').getBoundingClientRect().left >= -1, null, { timeout: 3000 });
    await fp.locator('#forward').click();
    await fp.waitForSelector('.page.settings', { timeout: 10000 });
    assert.equal(await fp.evaluate(() => document.activeElement?.id), 'forward', 'real mouse click leaves focus on #forward');
    await glide(fp, [80, 28], [140, 420], { steps: 6, stepMs: 12 });
    await glide(fp, [140, 420], [960, 500], { steps: 10, stepMs: 12 });
    await fp.waitForFunction(() => !document.documentElement.dataset.railPeek, null, { timeout: 2000 });
    await hoverOverAndLeave('after Forward press');

    // (c) After choosing a place with a real mouse press
    await glide(fp, [960, 500], [2, 420], { steps: 10, stepMs: 10 });
    await fp.waitForFunction(() => document.documentElement.dataset.railPeek === 'true' && document.getElementById('head').getBoundingClientRect().left >= -1, null, { timeout: 3000 });
    await fp.locator('#places a[href="#human-memory"]').click();
    await fp.waitForFunction(() => location.hash.startsWith('#human-memory'), null, { timeout: 10000 });
    await fp.waitForFunction(() => !document.documentElement.dataset.railPeek, null, { timeout: 2000 });
    await hoverOverAndLeave('after choosing a place');

    // (d) After opening and closing a menu in the bar with real presses (and when pointer leaves before closing)
    await fp.evaluate(() => window.AX.go('#library'));
    await fp.waitForSelector('.page.library .shelf', { timeout: 15000 });
    await glide(fp, [960, 500], [2, 420], { steps: 10, stepMs: 10 });
    await fp.waitForFunction(() => document.documentElement.dataset.railPeek === 'true' && document.getElementById('head').getBoundingClientRect().left >= -1, null, { timeout: 3000 });
    const addBtn = fp.locator('#rail-here .rh-foot .lib-from, #rail-here .rh-foot button').first();
    await addBtn.click();
    await fp.waitForSelector('.menu-list[role="menu"]', { timeout: 5000 });
    // Close the menu by clicking the trigger again, then move away without waiting for railBusyUntil
    await addBtn.click();
    await fp.waitForSelector('.menu-list[role="menu"]', { state: 'detached', timeout: 5000 });
    await glide(fp, [100, 700], [960, 500], { steps: 10, stepMs: 10 });
    await fp.waitForFunction(() => !document.documentElement.dataset.railPeek, null, { timeout: 2500 });

    // (e) After scrolling inside the bar and leaving within the 900ms lock (no further mouse move)
    await glide(fp, [960, 500], [2, 420], { steps: 10, stepMs: 10 });
    await fp.waitForFunction(() => document.documentElement.dataset.railPeek === 'true' && document.getElementById('head').getBoundingClientRect().left >= -1, null, { timeout: 3000 });
    await glide(fp, [2, 420], [140, 520], { steps: 6, stepMs: 10 });
    await fp.mouse.wheel(0, 180);
    await fp.waitForTimeout(120);
    await glide(fp, [140, 520], [960, 500], { steps: 8, stepMs: 10 });
    // Still open briefly during the 900ms scroll lock, then leaves on its own after the lock expires
    await fp.waitForTimeout(200);
    assert.equal(await isPeeking(fp), true, 'bar must stay briefly during the 900ms scroll lock');
    await fp.waitForFunction(() => !document.documentElement.dataset.railPeek, null, { timeout: 2500 });

    // (f) Keyboard: Tab into the bar holds it even when pointer moves away; Escape lets it go; Tab out lets it go
    await glide(fp, [960, 500], [2, 420], { steps: 10, stepMs: 10 });
    await fp.waitForFunction(() => document.documentElement.dataset.railPeek === 'true' && document.getElementById('head').getBoundingClientRect().left >= -1, null, { timeout: 3000 });
    // Tab from the document top into #head (focus-visible inside bar)
    await fp.evaluate(() => document.getElementById('skip')?.focus());
    let inHead = false;
    for (let i = 0; i < 6; i++) {
      await fp.keyboard.press('Tab');
      inHead = await fp.evaluate(() => {
        const a = document.activeElement;
        return Boolean(a && document.getElementById('head').contains(a) && a.matches(':focus-visible'));
      });
      if (inHead) break;
    }
    assert.equal(inHead, true, 'Tab must reach a :focus-visible element inside #head');
    await glide(fp, [2, 420], [960, 500], { steps: 10, stepMs: 12 });
    await fp.waitForTimeout(700);
    assert.equal(await isPeeking(fp), true, 'keyboard Tab focus inside bar must hold it open after pointer moves away');
    await fp.keyboard.press('Escape');
    await fp.waitForFunction(() => !document.documentElement.dataset.railPeek, null, { timeout: 1500 });

    // Tab into the bar again, move pointer away, verify held, then Tab all the way out of bar -> leaves on its own
    await glide(fp, [960, 500], [2, 420], { steps: 10, stepMs: 10 });
    await fp.waitForFunction(() => document.documentElement.dataset.railPeek === 'true' && document.getElementById('head').getBoundingClientRect().left >= -1, null, { timeout: 3000 });
    await fp.evaluate(() => document.getElementById('to-settings')?.focus());
    // Shift+Tab then Tab so :focus-visible is genuinely set by keyboard Tab on #to-settings
    await fp.keyboard.press('Shift+Tab');
    await fp.keyboard.press('Tab');
    const visOnSettings = await fp.evaluate(() => Boolean(document.activeElement?.id === 'to-settings' && document.activeElement.matches(':focus-visible')));
    assert.equal(visOnSettings, true, 'Tab must land :focus-visible on #to-settings');
    await glide(fp, [2, 420], [960, 500], { steps: 10, stepMs: 12 });
    await fp.waitForTimeout(700);
    assert.equal(await isPeeking(fp), true, 'keyboard focus on #to-settings must hold bar open');
    // Tab past #head, #rail-corner, and #rail-edge into #main (no .blur())
    let leftBar = false;
    for (let i = 0; i < 12; i++) {
      await fp.keyboard.press('Tab');
      leftBar = await fp.evaluate(() => {
        const a = document.activeElement;
        return Boolean(a && !document.getElementById('head').contains(a) && !document.getElementById('rail-corner')?.contains(a));
      });
      if (leftBar) break;
    }
    assert.equal(leftBar, true, 'Tab must exit #head and #rail-corner');
    await fp.waitForFunction(() => !document.documentElement.dataset.railPeek, null, { timeout: 2000 });

    // Clean up persisted fold state so later runs start unfolded
    await fp.evaluate(async () => {
      window.AX.store.set('nav.folded', false, { immediate: true });
      await window.AX.store.settled();
    });
    await fCtx.close();
  });

  await runner.check('14. Walk mends: mouse-opened bar menu + Esc leaves, drag out leaves after drop, facing bar stays opaque & fits 2560 margin, peekRail(false) never cancels edge hover, 1280 wordmark clears corner', async () => {
    const wCtx = await browser.newContext({ viewport: { width: 1920, height: 1080 } });
    await authenticateContext(wCtx, srv);
    const wp = await wCtx.newPage();
    wp.on('pageerror', e => errors.push(String(e)));

    await wp.goto(`${srv.baseUrl}/ui/index.html?theme=proof&light=night&nav=left&nohint&nopharos=1#reader/${ch1}`, { waitUntil: 'load' });
    await wp.waitForSelector('.book .blk', { timeout: 15000 });
    await wp.evaluate(() => window.AX.go('#library'));
    await wp.waitForSelector('.page.library .shelf', { timeout: 15000 });
    await wp.locator('#rail-fold').click();
    await wp.waitForFunction(() => document.documentElement.dataset.railFolded === 'true', null, { timeout: 4000 });
    await wp.mouse.move(960, 500);
    await wp.waitForTimeout(320);

    // (a) Right-click #back history menu from floating bar, move mouse over page, Esc closes menu -> bar leaves on its own
    await openHoverBar(wp, 320);
    await wp.locator('#back').click({ button: 'right' });
    await wp.waitForSelector('.menu-list, [role="menu"]', { timeout: 3000 });
    await glide(wp, [56, 30], [960, 500], { steps: 8, stepMs: 15 });
    await wp.waitForTimeout(650);
    assert.equal(await isPeeking(wp), true, 'bar must stay open while history menu is open');
    await wp.keyboard.press('Escape');
    await wp.waitForFunction(() => !document.querySelector('.menu-list, [role="menu"]'), null, { timeout: 3000 });
    await wp.waitForFunction(() => !document.documentElement.dataset.railPeek, null, { timeout: 2500 });

    // (b) Drag a link out of the floating bar into the page and release -> bar stays during drag, then leaves after drop
    await openHoverBar(wp, 360);
    const dragSrc = await wp.evaluate(() => {
      const a = document.querySelector('#rail-here a, #places a');
      const r = a.getBoundingClientRect();
      return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) };
    });
    await wp.mouse.move(dragSrc.x, dragSrc.y);
    await wp.mouse.down();
    await glide(wp, [dragSrc.x, dragSrc.y], [960, 480], { steps: 10, stepMs: 20 });
    await wp.waitForTimeout(350);
    assert.equal(await isPeeking(wp), true, 'bar must stay open while dragging out into the page');
    await wp.mouse.up();
    await wp.waitForFunction(() => !document.documentElement.dataset.railPeek, null, { timeout: 2500 });

    // (c) Facing pages at 2560x1440: floating bar is solid opaque, fits inside left margin, and peekRail(false) does not cancel pending or hovered peek
    await wp.setViewportSize({ width: 2560, height: 1440 });
    await wp.evaluate(id => window.AX.go(`#reader/${id}`), ch1);
    await wp.waitForSelector('.book .blk', { timeout: 15000 });
    if (!(await wp.locator('.book.turned').count())) {
      await wp.keyboard.press('p');
      await wp.waitForSelector('.book.turned .blk', { timeout: 10000 });
    }
    await wp.mouse.move(1280, 720);
    await wp.waitForTimeout(320);
    // Start edge hover, immediately invoke peekRail(false) while enterTimer is pending -> hover must still open the bar
    await glide(wp, [700, 720], [3, 720], { steps: 5, stepMs: 12 });
    await wp.evaluate(async () => {
      const { peekRail } = await import('/ui/js/rail.js');
      peekRail(false);
    });
    await wp.waitForFunction(() => document.documentElement.dataset.railPeek === 'true' && Math.abs(document.getElementById('head').getBoundingClientRect().left) < 2, null, { timeout: 3500 });
    // Invoke peekRail(false) again while pointer hovers the open bar -> must stay open
    await wp.evaluate(async () => {
      const { peekRail } = await import('/ui/js/rail.js');
      peekRail(false);
    });
    await wp.waitForTimeout(200);
    const facing2560 = await wp.evaluate(() => {
      const h = document.getElementById('head');
      const cs = getComputedStyle(h);
      const hr = h.getBoundingClientRect();
      const col = document.querySelector('.book.turned .column')?.getBoundingClientRect();
      return {
        peek: document.documentElement.dataset.railPeek === 'true',
        opaque: !/rgba\([^)]+,\s*0?\.\d+\)/.test(cs.backgroundColor) && !/color\([^)]+\/\s*0?\.\d+\)/.test(cs.backgroundColor) && cs.backdropFilter === 'none',
        headW: Math.round(hr.width),
        colLeft: col ? Math.round(col.left) : 0,
      };
    });
    assert.equal(facing2560.peek, true, `peekRail(false) must not close bar while hovered: ${JSON.stringify(facing2560)}`);
    assert.equal(facing2560.opaque, true, `facing-pages floating bar must be solid opaque: ${JSON.stringify(facing2560)}`);
    assert.ok(facing2560.colLeft > 0 && facing2560.headW <= facing2560.colLeft - 10, `2560x1440 facing bar must fit inside left margin: ${JSON.stringify(facing2560)}`);

    // (d) 1280x800 narrow bar: wordmark clears #rail-corner cleanly without overlapping its bottom
    await wp.setViewportSize({ width: 1280, height: 800 });
    await wp.evaluate(() => window.AX.go('#library'));
    await wp.waitForSelector('.page.library .shelf', { timeout: 15000 });
    await openHoverBar(wp, 360);
    const narrow1280 = await wp.evaluate(() => {
      const wm = document.querySelector('#head .wordmark')?.getBoundingClientRect();
      const corner = document.getElementById('rail-corner')?.getBoundingClientRect();
      return {
        wmTop: wm ? Math.round(wm.top) : 0,
        wmLeft: wm ? Math.round(wm.left) : 0,
        cornerBottom: corner ? Math.round(corner.bottom) : 0,
        cornerRight: corner ? Math.round(corner.right) : 0,
      };
    });
    assert.ok(narrow1280.wmTop >= narrow1280.cornerBottom - 1 || narrow1280.wmLeft >= narrow1280.cornerRight, `1280x800 wordmark must clear #rail-corner: ${JSON.stringify(narrow1280)}`);

    await wp.evaluate(async () => {
      window.AX.store.set('nav.folded', false, { immediate: true });
      await window.AX.store.settled();
    });
    await wCtx.close();
  });

  await runner.check('15. Dragging a place out closes when released still (2560 & 1280); Graph iframe slow approach & 150ms leave-and-return; Tab into foot drops fade', async () => {
    const gCtx = await browser.newContext({ viewport: { width: 2560, height: 1440 } });
    await authenticateContext(gCtx, srv);
    const gp = await gCtx.newPage();
    gp.on('pageerror', e => errors.push(String(e)));

    const dragPlaceOutAndReleaseStill = async (dropX, dropY, label) => {
      await gp.mouse.move(dropX, dropY);
      await gp.waitForFunction(() => !document.documentElement.dataset.railPeek, null, { timeout: 3000 });
      await glide(gp, [dropX, dropY], [3, Math.round(dropY / 2)], { steps: 8, stepMs: 12 });
      await gp.waitForFunction(() => document.documentElement.dataset.railPeek === 'true' && Math.abs(document.getElementById('head').getBoundingClientRect().left) < 2, null, { timeout: 4000 });
      const linkBox = await gp.locator('#places a[href="#library"]').boundingBox();
      const sx = Math.round(linkBox.x + linkBox.width / 2);
      const sy = Math.round(linkBox.y + linkBox.height / 2);
      await gp.mouse.move(sx, sy, { steps: 4 });
      await gp.evaluate(({ sx, sy, dropX, dropY }) => {
        const link = document.querySelector('#places a[href="#library"]');
        const dt = new DataTransfer();
        link.dispatchEvent(new DragEvent('dragstart', { bubbles: true, cancelable: true, clientX: sx, clientY: sy, dataTransfer: dt }));
        document.dispatchEvent(new DragEvent('dragover', { bubbles: true, cancelable: true, clientX: dropX, clientY: dropY, dataTransfer: dt }));
        // Cancelled native drag in Chromium reports dragend with the drag-start point (inside #head) and leaves :hover frozen on #head
        link.dispatchEvent(new DragEvent('dragend', { bubbles: true, cancelable: true, clientX: sx, clientY: sy, dataTransfer: dt }));
      }, { sx, sy, dropX, dropY });
      await gp.waitForFunction(() => !document.documentElement.dataset.railPeek, null, { timeout: 3500 });
      assert.equal(await isPeeking(gp), false, `${label}: bar must close by itself after dragging place out and keeping mouse still`);
    };

    // (a) 2560x1440 facing pages: middle and lower-right
    await gp.goto(`${srv.baseUrl}/ui/index.html?theme=proof&light=night&nav=left&nohint&nopharos=1#reader/${ch1}`, { waitUntil: 'load' });
    await gp.waitForSelector('.book .blk', { timeout: 15000 });
    await gp.evaluate(async () => {
      const s = window.AX.store;
      s.set('type', { ...(s.get('type', {}) || {}), turned: true }, { immediate: true });
      s.set('nav.keep.reader', false, { immediate: true });
      await s.settled();
    });
    await gp.reload({ waitUntil: 'load' });
    await gp.waitForSelector('.book.turned .blk', { timeout: 15000 });
    await gp.waitForFunction(() => document.documentElement.dataset.railFolded === 'true', null, { timeout: 5000 });
    await dragPlaceOutAndReleaseStill(1280, 720, '2560 facing middle');
    await dragPlaceOutAndReleaseStill(2100, 1220, '2560 facing lower-right');

    // (b) 1280x800 Reader middle
    await gp.setViewportSize({ width: 1280, height: 800 });
    await gp.waitForTimeout(150);
    await dragPlaceOutAndReleaseStill(640, 400, '1280 Reader middle');

    // (c) Reader scrolled (1280x800): resting mouse on floating bar and Tabbing into a faded foot control drops the fade immediately
    await gp.evaluate(async () => {
      const s = window.AX.store;
      s.set('type', { ...(s.get('type', {}) || {}), turned: false }, { immediate: true });
      await s.settled();
    });
    await gp.reload({ waitUntil: 'load' });
    await gp.waitForSelector('.book.scrolled .blk', { timeout: 15000 });
    await gp.waitForSelector('#main .read-foot button', { timeout: 10000 });
    await gp.mouse.move(640, 400);
    await gp.waitForFunction(() => !document.documentElement.dataset.railPeek, null, { timeout: 3000 });
    await glide(gp, [640, 400], [3, 400], { steps: 8, stepMs: 12 });
    await gp.waitForFunction(() => document.documentElement.dataset.railPeek === 'true' && Math.abs(document.getElementById('head').getBoundingClientRect().left) < 2, null, { timeout: 4000 });
    await glide(gp, [3, 400], [120, 400], { steps: 4, stepMs: 10 });
    await gp.waitForFunction(() => document.querySelectorAll('#main .read-foot .rail-foot-cut').length > 0, null, { timeout: 3000 });
    // Focus #to-settings in the bar, then Tab into the faded foot control while pointer still rests over the bar
    await gp.evaluate(() => document.getElementById('to-settings')?.focus());
    let landedInFoot = false;
    for (let i = 0; i < 16; i++) {
      await gp.keyboard.press('Tab');
      const info = await gp.evaluate(() => {
        const a = document.activeElement;
        const inFoot = Boolean(a && a.closest('#main .read-foot'));
        if (!inFoot) return null;
        return {
          tag: a.tagName,
          text: (a.textContent || '').trim(),
          cls: a.className,
          cut: Boolean(a.closest('.rail-foot-cut')),
          opacity: parseFloat(getComputedStyle(a).opacity),
          peek: document.documentElement.dataset.railPeek === 'true',
        };
      });
      if (info) {
        landedInFoot = true;
        assert.equal(info.cut, false, `focused foot control must drop .rail-foot-cut immediately: ${JSON.stringify(info)}`);
        assert.ok(info.opacity >= 0.9, `focused foot control must be visible (opacity >= 0.9): ${JSON.stringify(info)}`);
        assert.equal(info.peek, false, `floating bar must step aside when keyboard focus enters a faded foot control: ${JSON.stringify(info)}`);
        break;
      }
    }
    assert.equal(landedInFoot, true, 'Tab from floating bar must reach a control in .read-foot');

    // (d) Graph iframe: slow approach brings bar out in time; 150ms leave-and-return onto Graph keeps it; leaving closes it
    await gp.setViewportSize({ width: 1920, height: 1080 });
    await gp.evaluate(() => window.AX.go('#graph'));
    await gp.waitForSelector('iframe.graph-frame', { timeout: 15000 });
    await gp.waitForFunction(() => {
      const f = document.querySelector('iframe.graph-frame');
      return Boolean(f && f.contentDocument && f.contentDocument.URL !== 'about:blank' && f.contentDocument.readyState === 'complete');
    }, null, { timeout: 15000 });
    if (await gp.evaluate(() => document.documentElement.dataset.railFolded !== 'true')) {
      await gp.locator('#rail-fold').click();
    }
    await gp.waitForFunction(() => document.documentElement.dataset.railFolded === 'true', null, { timeout: 5000 });
    await gp.mouse.move(960, 540);
    await gp.waitForFunction(() => !document.documentElement.dataset.railPeek, null, { timeout: 3000 });

    await glide(gp, [320, 520], [3, 520], { steps: 24, stepMs: 18 });
    await gp.waitForFunction(() => document.documentElement.dataset.railPeek === 'true' && Math.abs(document.getElementById('head').getBoundingClientRect().left) < 2, null, { timeout: 3500 });

    const headRight = await gp.evaluate(() => Math.round(document.getElementById('head').getBoundingClientRect().right));
    await glide(gp, [160, 520], [headRight + 55, 520], { steps: 6, stepMs: 10 });
    await gp.waitForTimeout(150);
    await glide(gp, [headRight + 55, 520], [160, 520], { steps: 6, stepMs: 10 });
    await gp.waitForTimeout(450);
    assert.equal(await isPeeking(gp), true, 'Graph: 150ms leave-and-return onto Graph iframe must keep the bar open');

    await glide(gp, [160, 520], [headRight + 320, 520], { steps: 10, stepMs: 12 });
    await gp.waitForFunction(() => !document.documentElement.dataset.railPeek, null, { timeout: 3000 });

    await gp.locator('#rail-fold').click();
    await gp.waitForFunction(() => !document.documentElement.dataset.railFolded, null, { timeout: 5000 });
    await gCtx.close();
  });

  // 16. Peeked bar over facing pages puts #places at the exact same vertical height as the docked bar (wordmark stays on row 1, uncut)
  await runner.check('16. Peeked bar over facing pages aligns #places with the docked bar so pressing Notes keeps the pointer on Notes', async () => {
    const pCtx = await browser.newContext({ viewport: { width: 1920, height: 1080 } });
    await authenticateContext(pCtx, srv);
    const pp = await pCtx.newPage();
    pp.on('pageerror', err => errors.push(`peek-places: ${err.message}`));

    for (const [theme, light, vw, vh] of [
      ['proof', 'night', 1920, 1080],
      ['mordant', 'day', 1920, 1080],
      ['legenda', 'night', 1920, 1080],
      ['selvedge', 'day', 1920, 1080],
      ['proof', 'night', 1280, 800],
    ]) {
      await pp.setViewportSize({ width: vw, height: vh });
      await pp.goto(`${srv.baseUrl}/ui/index.html?fresh&nohint&theme=${theme}&light=${light}#reader/${ch1}`, { waitUntil: 'domcontentloaded' });
      await pp.waitForSelector('.book .blk', { timeout: 15000 });
      if (!(await pp.locator('.book.turned').count())) {
        await pp.keyboard.press('p');
        await pp.waitForSelector('.book.turned .column', { timeout: 15000 });
      }
      await pp.waitForFunction(() => document.documentElement.dataset.railFolded === 'true', null, { timeout: 5000 });
      await pp.evaluate(() => document.fonts.ready);

      // Peek the bar by gliding to the left edge
      await glide(pp, [vw * 0.5, vh * 0.5], [3, vh * 0.5], { steps: 10, stepMs: 12 });
      await pp.waitForFunction(() => document.documentElement.dataset.railPeek === 'true' && Math.abs(document.getElementById('head').getBoundingClientRect().left) < 2, null, { timeout: 3500 });
      await pp.evaluate(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r))));

      const peekGeo = await pp.evaluate(() => {
        const notes = document.querySelector('#places a[href="#human-memory"]');
        const nr = notes.getBoundingClientRect();
        const wm = document.querySelector('#head .wordmark');
        const fwd = document.getElementById('forward').getBoundingClientRect();
        const rg = document.createRange();
        rg.selectNodeContents(wm);
        const wmr = rg.getBoundingClientRect();
        return {
          notesTop: Math.round(nr.top),
          notesMidX: Math.round(nr.left + nr.width / 2),
          notesMidY: Math.round(nr.top + nr.height / 2),
          wmScrollW: Math.ceil(wm.scrollWidth),
          wmClientW: Math.ceil(wm.clientWidth),
          wmLeft: Math.round(wmr.left),
          fwdRight: Math.round(fwd.right),
        };
      });
      assert.ok(peekGeo.wmScrollW <= peekGeo.wmClientW + 1, `${theme} ${vw}x${vh} peek wordmark truncated: ${JSON.stringify(peekGeo)}`);
      assert.ok(peekGeo.wmLeft >= peekGeo.fwdRight - 1, `${theme} ${vw}x${vh} peek wordmark overlaps #forward: ${JSON.stringify(peekGeo)}`);

      // Click Notes at its center and do NOT move the mouse; once Notes docks the bar, the pointer must still stand on Notes (not Graph)
      await pp.mouse.move(peekGeo.notesMidX, peekGeo.notesMidY);
      await pp.mouse.click(peekGeo.notesMidX, peekGeo.notesMidY);
      await pp.waitForFunction(() => location.hash.startsWith('#human-memory') && !document.documentElement.dataset.railFolded, null, { timeout: 10000 });
      await pp.evaluate(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r))));

      const dockedGeo = await pp.evaluate(({ x, y }) => {
        const notes = document.querySelector('#places a[href="#human-memory"]');
        const nr = notes.getBoundingClientRect();
        const under = document.elementFromPoint(x, y)?.closest?.('#places a')?.getAttribute('href') || null;
        return { notesTop: Math.round(nr.top), under };
      }, { x: peekGeo.notesMidX, y: peekGeo.notesMidY });

      assert.ok(Math.abs(dockedGeo.notesTop - peekGeo.notesTop) <= 2,
        `${theme} ${vw}x${vh}: peeked vs docked Notes top shifted (${peekGeo.notesTop} -> ${dockedGeo.notesTop})`);
      assert.equal(dockedGeo.under, '#human-memory',
        `${theme} ${vw}x${vh}: after pressing Notes from peeked bar, stationary pointer stood on ${dockedGeo.under} instead of #human-memory`);
    }
    await pCtx.close();
  });

  await runner.check('17. Reader folded: pressing #rail-fold just as strip slides out keeps it open; closing by hand stays closed until pointer leaves edge and comes back (ordinary and slow speed)', async () => {
    const rCtx = await browser.newContext({ viewport: { width: 1920, height: 1080 } });
    await authenticateContext(rCtx, srv);
    const rp = await rCtx.newPage();
    rp.on('pageerror', e => errors.push(String(e)));

    await rp.goto(`${srv.baseUrl}/ui/index.html?theme=proof&light=night&nav=left&nohint&nopharos=1#reader/${ch1}`, { waitUntil: 'load' });
    await rp.waitForSelector('.book .blk', { timeout: 15000 });
    await rp.waitForFunction(() => document.documentElement.dataset.railFolded === 'true', null, { timeout: 5000 });

    const signCenter = await rp.evaluate(() => {
      const r = document.getElementById('rail-fold').getBoundingClientRect();
      return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) };
    });

    // (a) Press aimed at the closed button (ordinary speed, before strip slides out): floats, and leaves when pointer moves away
    await rp.mouse.move(700, 500);
    await rp.waitForTimeout(350);
    await glide(rp, [700, 500], [signCenter.x, signCenter.y], { steps: 8, stepMs: 12 });
    await rp.waitForTimeout(40);
    assert.equal(await isPeeking(rp), false, 'strip must not have slid out yet at 40ms');
    await rp.mouse.click(signCenter.x, signCenter.y);
    await rp.waitForFunction(() => document.documentElement.dataset.railFolded === 'true' && document.documentElement.dataset.railPeek === 'true', null, { timeout: 2500 });
    await glide(rp, [signCenter.x, signCenter.y], [700, 500], { steps: 8, stepMs: 12 });
    await rp.waitForFunction(() => !document.documentElement.dataset.railPeek, null, { timeout: 2500 });

    // (b) Ordinary speed to #rail-fold: strip slides out by itself, pressing just as it slides out keeps it open for good
    await rp.waitForTimeout(350);
    await glide(rp, [700, 500], [signCenter.x, signCenter.y], { steps: 8, stepMs: 12 });
    await rp.waitForFunction(() => document.documentElement.dataset.railPeek === 'true', null, { timeout: 2500 });
    assert.equal(await rp.evaluate(() => document.getElementById('rail-fold')?.dataset.railAction), 'keep', 'button must say keep as soon as strip starts sliding out');
    await rp.mouse.click(signCenter.x, signCenter.y);
    await rp.waitForFunction(() => !document.documentElement.dataset.railFolded && !document.documentElement.dataset.railPeek, null, { timeout: 2500 });
    await glide(rp, [signCenter.x, signCenter.y], [700, 500], { steps: 8, stepMs: 12 });
    await rp.waitForTimeout(700);
    assert.equal(await isFolded(rp), false, 'ordinary speed: bar kept open right as strip slid out must stay open after pointer leaves');

    // Fold back by hand
    await glide(rp, [700, 500], [signCenter.x, signCenter.y], { steps: 8, stepMs: 12 });
    await rp.mouse.click(signCenter.x, signCenter.y);
    await rp.waitForFunction(() => document.documentElement.dataset.railFolded === 'true' && !document.documentElement.dataset.railPeek, null, { timeout: 2500 });
    await glide(rp, [signCenter.x, signCenter.y], [280, 220], { steps: 8, stepMs: 12 });
    await rp.waitForTimeout(350);

    // (c) Slow speed to #rail-fold: strip slides out by itself, pressing just as it slides out keeps it open for good
    await glide(rp, [280, 220], [signCenter.x, signCenter.y], { steps: 26, stepMs: 22 });
    await rp.waitForFunction(() => document.documentElement.dataset.railPeek === 'true', null, { timeout: 2500 });
    await rp.mouse.click(signCenter.x, signCenter.y);
    await rp.waitForFunction(() => !document.documentElement.dataset.railFolded && !document.documentElement.dataset.railPeek, null, { timeout: 2500 });
    await glide(rp, [signCenter.x, signCenter.y], [700, 500], { steps: 20, stepMs: 20 });
    await rp.waitForTimeout(700);
    assert.equal(await isFolded(rp), false, 'slow speed: bar kept open right as strip slid out must stay open after pointer leaves');

    // (d) Close by hand on #rail-fold: stays closed while resting, drifting on button, or moving along left edge (slow & ordinary);
    // opens again only after pointer leaves the edge and comes back (ordinary speed)
    await glide(rp, [700, 500], [signCenter.x, signCenter.y], { steps: 8, stepMs: 12 });
    await rp.mouse.click(signCenter.x, signCenter.y);
    await rp.waitForFunction(() => document.documentElement.dataset.railFolded === 'true' && !document.documentElement.dataset.railPeek, null, { timeout: 2500 });
    await rp.waitForTimeout(450);
    assert.equal(await isPeeking(rp), false, 'must stay closed while resting on #rail-fold after closing by hand');

    // Drift on #rail-fold beyond 16px, then glide slowly down the left edge and rest
    await glide(rp, [signCenter.x, signCenter.y], [Math.max(4, signCenter.x - 10), signCenter.y], { steps: 4, stepMs: 18 });
    await glide(rp, [Math.max(4, signCenter.x - 10), signCenter.y], [signCenter.x + 10, signCenter.y + 4], { steps: 8, stepMs: 20 });
    await rp.waitForTimeout(400);
    assert.equal(await isPeeking(rp), false, 'drifting >16px across #rail-fold after closing by hand must not re-open bar');

    await glide(rp, [signCenter.x + 10, signCenter.y + 4], [3, 180], { steps: 14, stepMs: 22 });
    await glide(rp, [3, 180], [3, 380], { steps: 14, stepMs: 22 });
    await rp.waitForTimeout(450);
    assert.equal(await isPeeking(rp), false, 'slowly sliding down the left edge after closing by hand must not re-open bar');

    await glide(rp, [3, 380], [3, 520], { steps: 6, stepMs: 12 });
    await rp.waitForTimeout(450);
    assert.equal(await isPeeking(rp), false, 'ordinary-speed move along the left edge after closing by hand must not re-open bar');

    // Leave edge at ordinary speed and return at ordinary speed -> comes out again
    await glide(rp, [3, 520], [260, 520], { steps: 8, stepMs: 12 });
    await glide(rp, [260, 520], [3, 420], { steps: 8, stepMs: 12 });
    await rp.waitForFunction(() => document.documentElement.dataset.railPeek === 'true', null, { timeout: 2500 });

    // (e) Close floating bar by hand with Ctrl+\ while pointer is on the left edge: stays closed on slow edge crawl;
    // slow departure into page + slow return to edge opens it again
    await rp.keyboard.press('Control+\\');
    await rp.waitForFunction(() => !document.documentElement.dataset.railPeek, null, { timeout: 2500 });
    await glide(rp, [3, 420], [4, 260], { steps: 18, stepMs: 22 });
    await rp.waitForTimeout(450);
    assert.equal(await isPeeking(rp), false, 'after Ctrl+\\ at left edge, slow crawl along edge must not re-open bar');

    await glide(rp, [4, 260], [240, 260], { steps: 24, stepMs: 20 });
    await rp.waitForTimeout(120);
    assert.equal(await isPeeking(rp), false, 'slowly leaving edge after manual close must not re-open bar');
    await glide(rp, [240, 260], [3, 260], { steps: 24, stepMs: 20 });
    await rp.waitForFunction(() => document.documentElement.dataset.railPeek === 'true', null, { timeout: 2500 });

    // (f) Close by clicking #rail-fold, then slowly move away into page (must not pop back during slow departure) and slowly return to #rail-fold
    await rp.mouse.click(signCenter.x, signCenter.y);
    await rp.waitForFunction(() => !document.documentElement.dataset.railFolded, null, { timeout: 2500 });
    await rp.mouse.click(signCenter.x, signCenter.y);
    await rp.waitForFunction(() => document.documentElement.dataset.railFolded === 'true' && !document.documentElement.dataset.railPeek, null, { timeout: 2500 });
    await glide(rp, [signCenter.x, signCenter.y], [240, 220], { steps: 24, stepMs: 22 });
    await rp.waitForTimeout(350);
    assert.equal(await isPeeking(rp), false, 'slowly moving away from #rail-fold after closing by hand must not re-open bar');
    await glide(rp, [240, 220], [signCenter.x, signCenter.y], { steps: 24, stepMs: 22 });
    await rp.waitForFunction(() => document.documentElement.dataset.railPeek === 'true', null, { timeout: 2500 });

    await rp.keyboard.press('Escape');
    await rp.waitForFunction(() => !document.documentElement.dataset.railPeek, null, { timeout: 2000 });
    await rp.evaluate(async () => {
      window.AX.store.set('nav.keep.reader', false, { immediate: true });
      await window.AX.store.settled();
    });
    await rCtx.close();
  });

  await ctx.close();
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
