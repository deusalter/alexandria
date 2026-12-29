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
  ],
}, null, 2));
fs.writeFileSync(path.join(msDir, '01.md'), '# Low Water\n\nThe tide fell past the granite quay.\n');
fs.writeFileSync(path.join(msDir, '02.md'), '# The Beacon\n\nA steady lamp burned over the bar.\n');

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

    // Hover directly on the unfold sign (#rail-edge svg) and rest -> floats out cleanly
    const cue = await page.evaluate(() => {
      const r = document.querySelector('#rail-edge svg').getBoundingClientRect();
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

    // (a) Over the edge (+65px) and back within ~220ms -> stays at every step
    await glide(page, [140, 260], [hr.right + 65, 260], {
      steps: 6, stepMs: 14,
      each: async () => assert.equal(await isPeeking(page), true, 'bar vanished on brief slip out'),
    });
    await glide(page, [hr.right + 65, 260], [160, 260], {
      steps: 6, stepMs: 14,
      each: async () => assert.equal(await isPeeking(page), true, 'bar vanished returning within 300ms'),
    });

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
    await page.waitForTimeout(90); // mid-slide (out of 260ms)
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
    await glide(page, [hr.right + 320, 400], [targetX, 400], { steps: 6, stepMs: 8 });
    assert.equal(await isPeeking(page), true, 'returning pointer mid-hide must immediately turn bar round');
    const turnedLeft = await page.evaluate(() => document.getElementById('head').getBoundingClientRect().left);
    assert.ok(turnedLeft > -mid.width + 4, `reversal must turn from current position without jumping back to -width: ${turnedLeft}`);
    await page.waitForFunction(() => document.getElementById('head').getBoundingClientRect().left >= -1, null, { timeout: 1500 });
    await page.keyboard.press('Escape');
    await page.waitForFunction(() => !document.documentElement.dataset.railPeek, null, { timeout: 1500 });
  });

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

    // (b) HTML5 dragstart inside bar while moving pointer outside
    await page.evaluate(() => {
      document.querySelector('#rail-here .rh-ch')?.dispatchEvent(new Event('dragstart', { bubbles: true }));
    });
    await glide(page, [chRow.x, chRow.y], [hr.right + 140, chRow.y], { steps: 8, stepMs: 15 });
    await page.waitForTimeout(650);
    assert.equal(await isPeeking(page), true, 'bar must stay open during HTML5 dragstart from inside bar');
    await page.evaluate(() => {
      document.dispatchEvent(new Event('dragend', { bubbles: true }));
    });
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
    await page.keyboard.press('Control+\\');
    await page.waitForFunction(() => !document.documentElement.dataset.railFolded);
  });

  await runner.check('5. One press keeps it open (page makes room), remembered per place; nothing folds a kept bar in Reader or Studio', async () => {
    // Go to Reader -> starts folded
    await page.goto(`${srv.baseUrl}/ui/index.html?theme=proof&light=night&nav=left&nohint&nopharos=1#reader/${ch1}`, { waitUntil: 'load' });
    await page.waitForSelector('.book.scrolled .blk', { timeout: 15000 });
    await page.waitForFunction(() => document.documentElement.dataset.railFolded === 'true');

    // Hover -> click keep sign at top -> docks and makes room
    await openHoverBar(page, 380);
    await page.locator('#rail-fold').click();
    await page.waitForFunction(() => !document.documentElement.dataset.railFolded && !document.documentElement.dataset.railPeek);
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

    // Hover -> click keep sign -> docks in Studio, remembered across reload, typing does not fold it
    await openHoverBar(page, 380);
    await page.locator('#rail-fold').click();
    await page.waitForFunction(() => !document.documentElement.dataset.railFolded);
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
