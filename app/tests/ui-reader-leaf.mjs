// Turning leaf in the Reader: conical fold geometry, unified single sheet ground, anti-aliased fold edge,
// fast SVG polygon shadow (< 500ms turn), rapid arrow presses, outer-margin pointer drag (forward, fallback,
// backward mirror, never stealing text selection), horizontal trackpad swipe, narrow single-page turns,
// marks on the turning leaf, reduced motion instant change, and 60 fps / long-task budget in a 20,000-word chapter.
import fs from 'node:fs';
import path from 'node:path';
import { openReader, equal, ok, keepsNothing } from './helpers/reader.mjs';
import { measureMachinePace } from './helpers/machine-pace.mjs';
import { solveFold, LEAF_TIMING } from '../ui/reader/leaf.js';
import { makePageWheel } from '../ui/js/wheel.js';

const t = await openReader(['w-moby-dick']);
const { check } = t.runner;
const pace = await measureMachinePace(t.browser);
const taskLimit = Math.round(50 * pace.scale);
const taskOk = (stats) => stats.poseLongTasks === 0 && (taskLimit <= 50 ? stats.longTasks === 0 : stats.maxTaskMs <= taskLimit);
const pickBest = (list, score) => list.reduce((best, cur) => (score(cur) < score(best) ? cur : best), list[0]);

await check('solveFold keeps spine constraint, under-crease overlap, crease endpoints, and rigid det=+1 transform', () => {
  const W = 960, H = 1080;
  for (const [tx, ty] of [[480, 920], [0, 900], [-480, 960], [-1200, 1400], [900, 100]]) {
    const f = solveFold(W, H, tx, ty, H);
    ok(Math.hypot(f.tx, f.ty - H) <= W + 1e-3, `corner stays within spine circle (${f.tx}, ${f.ty})`);
    ok(f.frontPoly.length >= 3 && f.underPoly.length >= 3 && f.backPoly.length >= 3, 'valid front, under, and back polygons');
    ok(f.crease.length >= 2, 'identifies crease segment endpoints');
    const [a, b, c, d] = f.matrix;
    const det = a * d - b * c;
    ok(Math.abs(det - 1) < 1e-4, `rigid det=+1 (got ${det})`);
  }
});

await check('turning leaf shows reverse page on unified ground, anti-aliased crease, SVG shadow, and screen-reader isolation', async () => {
  for (const [theme, light] of [['mordant', 'day'], ['legenda', 'night']]) {
    const p = await t.page('#reader/t-moby-dick-42', { w: 1920, h: 1080, query: `?theme=${theme}&light=${light}`, reduced: false, init: keepsNothing });
    await p.click('.read-foot button:text-is("Pages")');
    await p.waitForSelector('.book.turned.spread');
    await p.evaluate(() => document.fonts.ready);
    await p.waitForFunction(() => AX.state.page.sheets >= 2);
    // Inspect the synchronous pose before a font or resize event can land it.
    const info = await p.evaluate(() => {
      AX.state.page.flow.poseLeaf(0.50, 1);
      const st = document.querySelector('.leaf-stage');
      const backCol = st.querySelector('.leaf-back-leaf .leaf-col');
      const backLeaf = st.querySelector('.leaf-back-leaf');
      const under = st.querySelector('.leaf-under');
      const shadowPts = st.querySelector('.leaf-shadow-poly')?.getAttribute('points') || '';
      const aaPts = st.querySelector('.leaf-aa-poly')?.getAttribute('points') || '';
      const creaseOp = Number(st.querySelector('.leaf-crease-line')?.style.opacity || 0);
      const mainZ = +getComputedStyle(document.getElementById('main')).zIndex;
      const headZ = +getComputedStyle(document.getElementById('head')).zIndex;
      return {
        active: st.classList.contains('active'),
        ariaHidden: st.getAttribute('aria-hidden'),
        inert: st.hasAttribute('inert'),
        backColBg: getComputedStyle(backCol).backgroundColor,
        backLeafBg: getComputedStyle(backLeaf).backgroundColor,
        underBg: getComputedStyle(under).backgroundColor,
        backClip: st.querySelector('.leaf-back').style.clipPath,
        backMatrix: backLeaf.style.transform,
        shadowPts, aaPts, creaseOp,
        aboveHead: mainZ > headZ,
        dupIds: st.querySelectorAll('[id], [data-block]').length,
      };
    });
    ok(info.active && info.ariaHidden === 'true' && info.inert, `${theme}/${light}: stage is active and hidden from screen readers`);
    equal(info.dupIds, 0, `${theme}/${light}: cloned mirrors strip ids and data-block`);
    equal(info.backColBg, 'rgba(0, 0, 0, 0)', `${theme}/${light}: reverse column is transparent over one unified paper ground`);
    ok(info.backLeafBg !== 'rgba(0, 0, 0, 0)' && info.underBg !== 'rgba(0, 0, 0, 0)', `${theme}/${light}: under and reverse paper have solid ground`);
    ok(info.backClip.startsWith('polygon(') && info.backMatrix.startsWith('matrix('), `${theme}/${light}: fold clip and rigid matrix applied`);
    ok(info.shadowPts.includes(',') && info.aaPts.includes(',') && info.creaseOp > 0.2, `${theme}/${light}: SVG shadow polygon and anti-aliased crease rendered`);
    ok(info.aboveHead, `${theme}/${light}: turning leaf elevates above header`);
  }
});

await check('arrow key turns within half a second, rapid presses land exact count, and reduced motion changes at once', async () => {
  ok(LEAF_TIMING.duration > 0 && LEAF_TIMING.duration < 500 && LEAF_TIMING.maxDuration < 500, `leaf turn duration is under 500ms (${JSON.stringify(LEAF_TIMING)})`);
  // Repeat the cold first turn on freshly opened pages (up to 3) so a slow first turn still fails while single-run jitter is absorbed.
  let p = null, sheets = 0;
  const attempts = [];
  for (let attempt = 0; attempt < 3; attempt++) {
    p = await t.page('#reader/t-moby-dick-42', { w: 1920, h: 1080, reduced: false, init: keepsNothing });
    await p.click('.read-foot button:text-is("Pages")');
    await p.waitForSelector('.book.turned.spread');
    await p.evaluate(() => document.fonts.ready);
    await p.waitForFunction(() => document.querySelector('.leaf-stage .leaf-col') !== null);
    sheets = await p.evaluate(() => AX.state.page.sheets);
    ok(sheets >= 6, `chapter has multiple spreads (${sheets})`);
    const res = await p.evaluate(async () => {
      const t0 = performance.now();
      await AX.state.page.flow.turn(1);
      const active = document.querySelector('.leaf-stage.active') !== null;
      const syncMs = Math.round((performance.now() - t0) * 100) / 100;
      await new Promise((r) => {
        const st = document.querySelector('.leaf-stage');
        if (!st || !st.classList.contains('active')) return r();
        const obs = new MutationObserver(() => {
          if (!st.classList.contains('active')) { obs.disconnect(); r(); }
        });
        obs.observe(st, { attributes: true, attributeFilter: ['class'] });
      });
      return { active, syncMs, sheet: AX.state.page.flow.place().sheet, stats: { ...AX.state.page.flow.leafStats } };
    });
    ok(res.active, 'single turn starts leaf animation on the same frame');
    ok(res.stats.lastDuration === LEAF_TIMING.duration && res.stats.lastWatchdog < 500, `animation duration & watchdog stay under 500ms (${JSON.stringify(res.stats)})`);
    equal(res.sheet, 2, 'landed on sheet 2');
    attempts.push(res);
    const clean = res.syncMs < 50 * pace.scale && res.stats.initMs < 50 * pace.scale && res.stats.poseCount >= 1 && res.stats.maxPoseMs < 16 * pace.scale && taskOk(res.stats);
    if (clean || attempt === 2) break;
    await p.context().close();
  }
  const oneTurn = pickBest(attempts, (x) => Math.max(x.syncMs / 50, x.stats.initMs / 50, x.stats.maxPoseMs / 16, x.stats.maxTaskMs / 50));
  ok(oneTurn.syncMs < 50 * pace.scale && oneTurn.stats.initMs < 50 * pace.scale, `turn starts immediately without waiting (pace ${pace.scale.toFixed(2)}x, best of ${attempts.length}: sync=${oneTurn.syncMs}ms, init=${oneTurn.stats.initMs}ms)`);
  ok(oneTurn.stats.poseCount >= 1 && oneTurn.stats.maxPoseMs < 16 * pace.scale && taskOk(oneTurn.stats), `leaf pose and landing work stays within budget (limit ${taskLimit}ms, pace ${pace.scale.toFixed(2)}x, best of ${attempts.length}: ${JSON.stringify(oneTurn.stats)})`);

  // Five+ rapid arrow presses land exact spread count without waiting behind 350ms turns.
  const steps = Math.min(5, sheets - 2);
  for (let i = 0; i < steps; i++) await p.keyboard.press('ArrowRight');
  await p.waitForFunction(() => !document.querySelector('.leaf-stage.active'));
  equal(await p.evaluate(() => AX.state.page.flow.place().sheet), 2 + steps, 'all rapid presses landed on exact spread count');

  // Rapid burst inside the page shortens/skips animation (lastDuration === 0) and lands on exact spread count.
  const burstSteps = Math.min(4, sheets - 1);
  const burst = await p.evaluate((n) => {
    for (let i = 0; i < n; i++) AX.state.page.flow.turn(-1);
    return { sheet: AX.state.page.flow.place().sheet, stats: AX.state.page.flow.leafStats };
  }, burstSteps);
  equal(burst.sheet, 2 + steps - burstSteps, 'rapid burst landed on exact spread count');
  equal(burst.stats.lastDuration, 0, `rapid burst skips animation instead of queueing (lastDuration=${burst.stats.lastDuration}ms)`);

  // Reduced motion switches immediately with no active turning stage.
  const r = await t.page('#reader/t-moby-dick-42', { w: 1920, h: 1080, reduced: true, init: keepsNothing });
  await r.click('.read-foot button:text-is("Pages")');
  await r.waitForSelector('.book.turned.spread');
  const sawStage = await r.evaluate(async () => {
    let seen = false;
    const obs = new MutationObserver(() => { if (document.querySelector('.leaf-stage.active')) seen = true; });
    obs.observe(document.body, { attributes: true, subtree: true, childList: true });
    await AX.state.page.flow.turn(1);
    obs.disconnect();
    return { seen, sheet: AX.state.page.flow.place().sheet };
  });
  equal(sawStage, { seen: false, sheet: 2 }, 'reduced motion changes page at once without animating');
});

await check('outer-margin drag turns over past middle, falls back before middle, mirrors backwards, and never blocks text selection', async () => {
  const p = await t.page('#reader/t-moby-dick-42', { w: 1920, h: 1080, reduced: false, init: keepsNothing });
  await p.click('.read-foot button:text-is("Pages")');
  await p.waitForSelector('.book.turned.spread');
  await p.evaluate(() => document.fonts.ready);
  await p.waitForFunction(() => document.querySelector('.leaf-stage .leaf-col') !== null);

  const geom = await p.evaluate(() => {
    const col = AX.state.page.col.getBoundingClientRect();
    let br = null;
    for (const el of AX.state.page.col.querySelectorAll('p.blk')) {
      const w = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
      for (let tn; (tn = w.nextNode());) {
        if (tn.data.trim().length < 30) continue;
        const range = document.createRange();
        range.selectNodeContents(tn);
        const line = [...range.getClientRects()].find((r) => r.left > innerWidth / 2 && r.right <= col.right + 2 && r.top > 180 && r.bottom < innerHeight - 180 && r.width > 180);
        if (line) { br = line; break; }
      }
      if (br) break;
    }
    return {
      colRight: Math.round(col.right),
      colLeft: Math.round(col.left),
      textX1: Math.round(br.right - 22),
      textX2: Math.round(br.right - 140),
      textY: Math.round(br.top + br.height / 2),
    };
  });

  // 1. Selecting text near the right edge of the column selects text without starting a leaf drag.
  await p.mouse.move(geom.textX1, geom.textY);
  await p.mouse.down();
  await p.mouse.move(geom.textX2, geom.textY, { steps: 8 });
  const duringSel = await p.evaluate(() => ({
    leafActive: document.querySelector('.leaf-stage.active') !== null,
    selected: getSelection().toString().trim().length,
  }));
  await p.mouse.up();
  equal(duringSel.leafActive, false, 'dragging inside text column never grabs the turning leaf');
  ok(duringSel.selected >= 3, `text selection near right edge works (${duringSel.selected} chars)`);
  await p.evaluate(() => getSelection().removeAllRanges());

  // 2. Drag from right outer margin (clear of margin notes/footnotes) and release BEFORE middle -> falls back to sheet 1 and keeps held anchor.
  const rightMarginX = 1890;
  await p.mouse.move(rightMarginX, 920);
  await p.mouse.down();
  await p.mouse.move(1320, 890, { steps: 10 });
  const dragLift = await p.evaluate(() => {
    const hit = document.elementFromPoint(1890, 920);
    return {
      active: document.querySelector('.leaf-stage.active') !== null,
      hit: hit ? `${hit.tagName}.${hit.className}` : null,
      sheet: AX.state.page.flow.place()?.sheet,
      sheets: AX.state.page.sheets,
    };
  });
  ok(dragLift.active, `outer-margin drag lifts the leaf (${JSON.stringify(dragLift)})`);
  await p.waitForTimeout(110); // zero release velocity -> pure midpoint test
  await p.mouse.up();
  await p.waitForFunction(() => !document.querySelector('.leaf-stage.active'));
  const afterCancel = await p.evaluate(() => AX.state.page.flow.place());
  equal(afterCancel.sheet, 1, 'releasing before middle falls back to sheet 1');
  equal(afterCancel.block, null, 'cancelled drag keeps opening anchor intact');

  // 3. Drag from right outer margin PAST middle -> turns over to sheet 2, updates saved passage, and survives resize.
  await p.mouse.move(rightMarginX, 920);
  await p.mouse.down();
  await p.mouse.move(640, 880, { steps: 14 });
  await p.waitForTimeout(110);
  await p.mouse.up();
  await p.waitForFunction(() => !document.querySelector('.leaf-stage.active'));
  const afterDrag = await p.evaluate(() => AX.state.page.flow.place());
  equal(afterDrag.sheet, 2, 'releasing past middle turns over to sheet 2');
  ok(afterDrag.block !== null, `completed drag clears held opening anchor and records visible block (${afterDrag.block})`);
  await p.setViewportSize({ width: 1860, height: 1060 });
  await p.waitForTimeout(120);
  const afterResize = await p.evaluate(() => AX.state.page.flow.place());
  ok(afterResize.sheet >= 2 && afterResize.block !== null, `resizing after a drag keeps dragged passage instead of snapping to opening (${JSON.stringify(afterResize)})`);
  await p.setViewportSize({ width: 1920, height: 1080 });
  await p.waitForTimeout(120);
  equal(await p.evaluate(() => AX.state.page.flow.place().sheet), 2, 'restoring viewport keeps dragged sheet 2');

  // 3b. Pressing ArrowRight while a drag-commit release animation is still running lands on sheet 4 (not 3).
  await p.mouse.move(rightMarginX, 920);
  await p.mouse.down();
  await p.mouse.move(640, 880, { steps: 10 });
  ok(await p.evaluate(() => document.querySelector('.leaf-stage.active') !== null), 'second outer-margin drag lifts the leaf from sheet 2');
  await p.waitForTimeout(110);
  await p.mouse.up();
  await p.keyboard.press('ArrowRight');
  await p.waitForFunction(() => !document.querySelector('.leaf-stage.active'));
  equal(await p.evaluate(() => AX.state.page.flow.place().sheet), 4, 'pressing Right during drag release advances from the committed spread');
  await p.keyboard.press('ArrowLeft');
  await p.keyboard.press('ArrowLeft');
  await p.waitForFunction(() => !document.querySelector('.leaf-stage.active'));
  equal(await p.evaluate(() => AX.state.page.flow.place().sheet), 2, 'returned to sheet 2');

  // 4. Drag from left outer margin PAST middle -> backward mirror returns to sheet 1.
  const leftMarginX = 28;
  await p.mouse.move(leftMarginX, 920);
  await p.mouse.down();
  await p.mouse.move(1280, 880, { steps: 14 });
  await p.waitForTimeout(110);
  await p.mouse.up();
  await p.waitForFunction(() => !document.querySelector('.leaf-stage.active'));
  equal(await p.evaluate(() => AX.state.page.flow.place().sheet), 1, 'backward drag from left outer margin returns to sheet 1');

  // 5. Horizontal two-finger trackpad swipe turns forward and back.
  await p.evaluate(() => {
    document.querySelector('.page-run').dispatchEvent(new WheelEvent('wheel', { deltaX: 120, deltaY: 0, bubbles: true, cancelable: true }));
  });
  await p.waitForFunction(() => !document.querySelector('.leaf-stage.active'));
  equal(await p.evaluate(() => AX.state.page.flow.place().sheet), 2, 'horizontal trackpad swipe turns forward');
  await p.waitForTimeout(300);
  await p.evaluate(() => {
    document.querySelector('.page-run').dispatchEvent(new WheelEvent('wheel', { deltaX: -120, deltaY: 0, bubbles: true, cancelable: true }));
  });
  await p.waitForFunction(() => !document.querySelector('.leaf-stage.active'));
  equal(await p.evaluate(() => AX.state.page.flow.place().sheet), 1, 'reverse horizontal trackpad swipe turns back');
});

await check('every discrete mouse-wheel notch counts (2 notches = 2 pages, 3 = 3), while trackpad inertia drift still turns one', async () => {
  const p = await t.page('#reader/t-moby-dick-42', { w: 1920, h: 1080, reduced: false, init: keepsNothing });
  await p.click('.read-foot button:text-is("Pages")');
  await p.waitForSelector('.book.turned.spread');
  await p.waitForFunction(() => document.querySelector('.leaf-stage .leaf-col') !== null);
  const sheetOf = () => p.evaluate(() => AX.state.page.flow.place().sheet);
  const settled = () => p.waitForFunction(() => !document.querySelector('.leaf-stage.active'));
  equal(await sheetOf(), 1, 'starts at sheet 1');

  // Two quick mouse-wheel notches (50 ms apart) advance two sheets.
  await p.evaluate(async () => {
    const run = document.querySelector('.page-run');
    run.dispatchEvent(new WheelEvent('wheel', { deltaY: 100, deltaMode: 0, bubbles: true, cancelable: true }));
    await new Promise((r) => setTimeout(r, 50));
    run.dispatchEvent(new WheelEvent('wheel', { deltaY: 100, deltaMode: 0, bubbles: true, cancelable: true }));
  });
  await settled();
  equal(await sheetOf(), 3, 'two quick wheel notches turn two pages');

  // Three quick mouse-wheel notches (40 ms apart) advance three sheets.
  await p.waitForTimeout(260);
  await p.evaluate(async () => {
    const run = document.querySelector('.page-run');
    for (let i = 0; i < 3; i++) {
      run.dispatchEvent(new WheelEvent('wheel', { deltaY: 120, deltaMode: 0, bubbles: true, cancelable: true }));
      if (i < 2) await new Promise((r) => setTimeout(r, 40));
    }
  });
  await settled();
  equal(await sheetOf(), 6, 'three quick wheel notches turn three pages');

  // Two quick DOM_DELTA_LINE notches turn back two sheets.
  await p.waitForTimeout(260);
  await p.evaluate(async () => {
    const run = document.querySelector('.page-run');
    run.dispatchEvent(new WheelEvent('wheel', { deltaY: -3, deltaMode: 1, bubbles: true, cancelable: true }));
    await new Promise((r) => setTimeout(r, 40));
    run.dispatchEvent(new WheelEvent('wheel', { deltaY: -3, deltaMode: 1, bubbles: true, cancelable: true }));
  });
  await settled();
  equal(await sheetOf(), 4, 'two quick line-mode notches turn back two pages');

  // A smooth trackpad swipe with a long inertia drift tail turns only one sheet.
  await p.waitForTimeout(260);
  await p.evaluate(async () => {
    const run = document.querySelector('.page-run');
    const drift = [10, 24, 40, 50, 44, 38, 32, 27, 22, 18, 15, 12, 10, 8, 6, 4, 3, 2, 1];
    for (const dy of drift) {
      run.dispatchEvent(new WheelEvent('wheel', { deltaY: dy, deltaMode: 0, bubbles: true, cancelable: true }));
      await new Promise((r) => setTimeout(r, 20));
    }
  });
  await settled();
  equal(await sheetOf(), 5, 'trackpad swipe + long inertia drift turns only one page');

  // Even a fast trackpad flick whose first frame exceeds 80 px and decays turns only one sheet.
  await p.waitForTimeout(260);
  await p.evaluate(async () => {
    const run = document.querySelector('.page-run');
    const flick = [92, 84, 70, 52, 36, 22, 12, 6, 2];
    for (const dy of flick) {
      run.dispatchEvent(new WheelEvent('wheel', { deltaY: dy, deltaMode: 0, bubbles: true, cancelable: true }));
      await new Promise((r) => setTimeout(r, 16));
    }
  });
  await settled();
  equal(await sheetOf(), 6, 'fast decaying trackpad flick turns only one page');

  // Return to sheet 1 so the remaining live checks stay inside chapter 42 on every font.
  await p.evaluate(async () => {
    while (AX.state.page.flow.place().sheet > 1) await AX.state.page.flow.turn(-1);
  });
  await settled();
  equal(await sheetOf(), 1, 'returned to sheet 1');

  // Six notches in a second (150 ms apart) advance six sheets.
  await p.waitForTimeout(260);
  await p.evaluate(async () => {
    const run = document.querySelector('.page-run');
    for (let i = 0; i < 6; i++) {
      run.dispatchEvent(new WheelEvent('wheel', { deltaY: 100, wheelDeltaY: -120, deltaMode: 0, bubbles: true, cancelable: true }));
      if (i < 5) await new Promise((r) => setTimeout(r, 150));
    }
  });
  await settled();
  equal(await sheetOf(), 7, 'six wheel notches in a second turn six pages');

  // A notch arriving while the 350 ms leaf animation is mid-turn is never lost.
  // Wait past leaf.js's 420 ms rapid-burst cooldown so the first notch runs a full animated turn.
  await p.waitForTimeout(460);
  const sawActive = await p.evaluate(async () => {
    const run = document.querySelector('.page-run');
    run.dispatchEvent(new WheelEvent('wheel', { deltaY: -100, wheelDeltaY: 120, deltaMode: 0, bubbles: true, cancelable: true }));
    await new Promise((r) => setTimeout(r, 60));
    const midActive = Boolean(document.querySelector('.leaf-stage.active'));
    run.dispatchEvent(new WheelEvent('wheel', { deltaY: -100, wheelDeltaY: 120, deltaMode: 0, bubbles: true, cancelable: true }));
    return midActive;
  });
  await settled();
  ok(sawActive, 'first notch is still mid-turn when the second arrives');
  equal(await sheetOf(), 5, 'notch mid-turn turns two pages total');

  // Shift + Windows mouse wheel (horizontal deltaX with wheelDeltaX = +-120) turns one page per notch.
  await p.waitForTimeout(260);
  await p.evaluate(async () => {
    const run = document.querySelector('.page-run');
    for (const dx of [100, 100]) {
      run.dispatchEvent(new WheelEvent('wheel', { deltaX: dx, deltaY: 0, wheelDeltaX: -120, wheelDeltaY: 0, shiftKey: true, deltaMode: 0, bubbles: true, cancelable: true }));
      await new Promise((r) => setTimeout(r, 50));
    }
  });
  await settled();
  equal(await sheetOf(), 7, 'Shift + two mouse-wheel notches turn two pages');
});

await check('wheel table: mouse notches (1/3/10 lines, non-50/60, Shift, free-spinning) vs trackpad inertia', () => {
  const runTable = (events) => {
    const pw = makePageWheel({ threshold: 50, cooldown: 180 });
    let turns = 0;
    for (const ev of events) {
      const e = {
        deltaX: ev.dx || 0,
        deltaY: ev.dy || 0,
        deltaMode: ev.mode || 0,
        wheelDeltaX: ev.wdx ?? (ev.dx || 0),
        wheelDeltaY: ev.wdy ?? (ev.dy || 0),
        ctrlKey: Boolean(ev.ctrl),
        shiftKey: Boolean(ev.shift),
      };
      const unit = pw.unit(e, 32, 600);
      const dx = e.deltaX * unit, dy = e.deltaY * unit;
      const raw = Math.abs(dx) > Math.abs(dy) ? e.deltaX : e.deltaY;
      const d = pw.step(e, raw * unit, ev.t);
      if (d) turns += d;
    }
    return turns;
  };
  const mk = (count, gapMs, opts) => Array.from({ length: count }, (_, i) => ({ t: 1000 + i * gapMs, ...opts }));
  const table = [
    ['one notch (Win 3-line)', mk(1, 0, { dy: 100, wdy: -120 }), 1],
    ['two quick notches 40ms (synthetic dy=120)', mk(2, 40, { dy: 120 }), 2],
    ['two quick notches 40ms (Win 3-line)', mk(2, 40, { dy: 100, wdy: -120 }), 2],
    ['two quick notches 40ms (overlap dy=40, wdy=-120)', mk(2, 40, { dy: 40, wdy: -120 }), 2],
    ['two quick notches 40ms (overlap dy=120, wdy=-360)', mk(2, 40, { dy: 120, wdy: -360 }), 2],
    ['six notches in 1s (160ms apart)', mk(6, 160, { dy: 100, wdy: -120 }), 6],
    ['six rapid notches (60ms apart, synthetic dy=120)', mk(6, 60, { dy: 120 }), 6],
    ['non-50/60 notches (100,80,125,133,67,53 w/ wdy=-120)', [100, 80, 125, 133, 67, 53].map((dy, i) => ({ t: 1000 + i * 80, dy, wdy: -120 })), 6],
    ['Windows 1 line/notch (pixel 33.33, wdy=-120)', mk(3, 80, { dy: 100 / 3, wdy: -120 }), 3],
    ['Windows 1 line/notch @ 120% zoom (dy=40, wdy=-120)', mk(3, 80, { dy: 40, wdy: -120 }), 3],
    ['Windows 1 line/notch (DOM_DELTA_LINE)', mk(3, 80, { dy: 1, mode: 1 }), 3],
    ['Windows 3 lines/notch (pixel 100, wdy=-120)', mk(3, 80, { dy: 100, wdy: -120 }), 3],
    ['Windows 3 lines/notch (DOM_DELTA_LINE)', mk(3, 80, { dy: 3, mode: 1 }), 3],
    ['Windows 10 lines/notch (pixel 333.33, wdy=-120)', mk(3, 80, { dy: 1000 / 3, wdy: -120 }), 3],
    ['Windows 10 lines/notch (DOM_DELTA_LINE)', mk(3, 80, { dy: 10, mode: 1 }), 3],
    ['free-spinning discrete wheel (8 notches @ 25ms)', mk(8, 25, { dy: 100, wdy: -120 }), 8],
    ['free-spinning overlap wheel (8 notches @ 25ms, dy=40/80)', [1, 1, 2, 1, 1, 2, 1, 1].map((m, i) => ({ t: 1000 + i * 25, dy: 40 * m, wdy: -120 * m })), 8],
    ['free-spinning Hi-Res wheel (12x wdy=-30, dy=25 = 3 notches)', mk(12, 25, { dy: 25, wdy: -30 }), 3],
    ['free-spinning Hi-Res coalesced (-120,-150,-180,-120 @ 25ms)', [120, 150, 180, 120].map((w, i) => ({ t: 1000 + i * 25, dy: (w * 100) / 120, wdy: -w })), 4],
    ['free-spinning Hi-Res small flick (-60,-45,-30,-15 = -150)', [60, 45, 30, 15].map((w, i) => ({ t: 1000 + i * 25, dy: (w * 100) / 120, wdy: -w })), 1],
    ['Shift + Win 1-line wheel (dx=33.33, wdx=-120)', mk(3, 80, { dx: 100 / 3, wdx: -120, shift: true }), 3],
    ['Shift + Win 1-line @ 120% (dx=40, wdx=-120)', mk(3, 80, { dx: 40, wdx: -120, shift: true }), 3],
    ['Shift + Win 3-line wheel (dx=100, wdx=-120)', mk(3, 80, { dx: 100, wdx: -120, shift: true }), 3],
    ['Shift + Win 10-line wheel (dx=333.33, wdx=-120)', mk(3, 80, { dx: 1000 / 3, wdx: -120, shift: true }), 3],
    ['Shift + synthetic wheel (2x @ 40ms, dx=100)', mk(2, 40, { dx: 100, shift: true }), 2],
    ['Shift + vertical wheel (2x @ 40ms, dy=100, wdy=-120)', mk(2, 40, { dy: 100, wdy: -120, shift: true }), 2],
    ['trackpad ramp + inertia tail (wdy=-3*dy)', [10, 24, 40, 50, 44, 38, 32, 27, 22, 18, 15, 12, 10, 8, 6, 4, 3, 2, 1].map((dy, i) => ({ t: 1000 + i * 16, dy, wdy: -3 * dy })), 1],
    ['trackpad brisk flick + tail (wdy=-3*dy)', [92, 84, 70, 52, 36, 22, 12, 6, 2].map((dy, i) => ({ t: 1000 + i * 16, dy, wdy: -3 * dy })), 1],
    ['trackpad brisk flick + tail (synthetic)', [92, 84, 70, 52, 36, 22, 12, 6, 2].map((dy, i) => ({ t: 1000 + i * 16, dy })), 1],
    ['trackpad flick starting at 120 (wdy=-360) then decaying', [120, 96, 72, 48, 30, 16, 8, 3].map((dy, i) => ({ t: 1000 + i * 16, dy, wdy: -3 * dy })), 1],
    ['trackpad flat-peak flick [40,40,36,24,12,4] @ 16ms', [40, 40, 36, 24, 12, 4].map((dy, i) => ({ t: 1000 + i * 16, dy, wdy: -3 * dy })), 1],
    ['trackpad horizontal swipe + inertia', [18, 34, 48, 32, 18, 8, 3].map((dx, i) => ({ t: 1000 + i * 16, dx, wdx: -3 * dx })), 1],
    ['Shift + trackpad horizontal swipe + inertia', [10, 24, 40, 32, 18, 8].map((dx, i) => ({ t: 1000 + i * 16, dx, wdx: -3 * dx, shift: true })), 1],
  ];
  for (const [label, events, want] of table) {
    equal(runTable(events), want, label);
  }
});

await check('narrow single-page turns forward and backward, and marks appear on the turning leaf', async () => {
  // Narrow single-page window (760x800).
  const n = await t.page('#reader/t-moby-dick-42', { w: 760, h: 800, reduced: false, init: keepsNothing });
  await n.click('.read-foot button:text-is("Pages")');
  await n.waitForSelector('.book.turned:not(.spread)');
  await n.waitForFunction(() => document.querySelector('.leaf-stage .leaf-col') !== null);
  await n.keyboard.press('ArrowRight');
  await n.waitForFunction(() => !document.querySelector('.leaf-stage.active'));
  equal(await n.evaluate(() => AX.state.page.flow.place().sheet), 2, 'narrow single-page turns forward');
  await n.keyboard.press('ArrowLeft');
  await n.waitForFunction(() => !document.querySelector('.leaf-stage.active'));
  equal(await n.evaluate(() => AX.state.page.flow.place().sheet), 1, 'narrow single-page turns backward');

  // Marks on the words appear on the turning leaf too.
  const m = await t.page('#reader/t-moby-dick-42', { w: 1920, h: 1080, reduced: false, init: keepsNothing });
  await m.click('.read-foot button:text-is("Pages")');
  await m.waitForSelector('.book.turned.spread');
  const markOnLeaf = await m.evaluate(async () => {
    const P = AX.state.page.flow.active;
    const blk = [...P.blocks.values()].find((x) => x.el._text?.length > 40);
    P.chapter.marks = [{ id: 'a-leaf-test', target: blk.b.id, block: blk.b.id, start: 0, end: 24, quote: blk.el._text.slice(0, 24) }];
    AX.state.page.flow.replaceBlock(P, blk.b.id);
    AX.state.page.flow.poseLeaf(0.5, 1);
    await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
    const st = document.querySelector('.leaf-stage');
    return {
      underMarks: st.querySelectorAll('.leaf-under mark.hl').length,
      backMarks: st.querySelectorAll('.leaf-back-leaf mark.hl').length,
    };
  });
  ok(markOnLeaf.underMarks >= 1 && markOnLeaf.backMarks >= 1, `marks appear on turning leaf (${JSON.stringify(markOnLeaf)})`);
});

await check('20,000-word chapter turns smoothly within half a second without long tasks', async () => {
  const para = 'The whiteness of the whale above all things appalled me, yet how to explain it in any clear and measured way remains the deepest riddle of our voyage across the long grey swells of the Pacific. ';
  const blocks = Array.from({ length: 120 }, (_, i) => ({
    id: `t-long-1:${i + 1}`,
    n: i + 1,
    kind: 'p',
    text: para.repeat(5).trim(),
  }));
  const bookDir = path.join(t.dir, 'books', 'w-long');
  fs.mkdirSync(path.join(bookDir, 'text'), { recursive: true });
  fs.writeFileSync(path.join(bookDir, 'meta.json'), JSON.stringify({ id: 'w-long', title: 'Twenty Thousand Words', author: 'Test' }));
  fs.writeFileSync(path.join(bookDir, 'text', '001.json'), JSON.stringify({ id: 't-long-1', workId: 'w-long', n: 1, title: 'A Long Chapter', blocks }));
  await t.restart();

  const runTurnOn = (page, dir) => page.evaluate(async (d) => {
    const startSheet = AX.state.page.flow.place().sheet;
    const t0 = performance.now();
    await AX.state.page.flow.turn(d);
    const st = document.querySelector('.leaf-stage');
    const active = Boolean(st && st.classList.contains('active'));
    const syncMs = Math.round((performance.now() - t0) * 100) / 100;
    if (active) {
      await new Promise((r) => {
        if (!st.classList.contains('active')) return r();
        const obs = new MutationObserver(() => {
          if (!st.classList.contains('active')) { obs.disconnect(); r(); }
        });
        obs.observe(st, { attributes: true, attributeFilter: ['class'] });
      });
    }
    const words = AX.state.page.col.textContent.trim().split(/\s+/).length;
    return { words, active, syncMs, startSheet, endSheet: AX.state.page.flow.place().sheet, stats: { ...AX.state.page.flow.leafStats } };
  }, dir);

  const layoutCountOf = async (cdpSession) => (await cdpSession.send('Performance.getMetrics')).metrics.find((m) => m.name === 'LayoutCount')?.value || 0;
  const waitQuietOn = async (page, cdpSession) => {
    let prev = await layoutCountOf(cdpSession);
    for (let i = 0; i < 15; i++) {
      await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
      const now = await layoutCountOf(cdpSession);
      if (now === prev) return now;
      prev = now;
    }
    return prev;
  };

  // 1. Real cold first animated turn on a freshly opened 20,000-word chapter (repeated on fresh pages up to 3 times to absorb single-run jitter while holding the first turn to every limit).
  let p = null, cdp = null;
  const firstAttempts = [];
  for (let attempt = 0; attempt < 3; attempt++) {
    p = await t.page('#reader/t-long-1', { w: 1920, h: 1080, reduced: false, init: keepsNothing });
    await p.click('.read-foot button:text-is("Pages")');
    await p.waitForSelector('.book.turned.spread');
    await p.evaluate(() => document.fonts.ready);
    await p.waitForFunction(() => document.querySelector('.leaf-stage.warm .leaf-col') !== null);
    cdp = await p.context().newCDPSession(p);
    await cdp.send('Performance.enable');
    const layoutsBeforeTurn = await waitQuietOn(p, cdp);
    const res = await runTurnOn(p, 1);
    const turnLayouts = (await layoutCountOf(cdp)) - layoutsBeforeTurn;
    ok(res.words >= 20000, `chapter has >= 20,000 words (${res.words})`);
    ok(res.active, '20,000-word first turn starts leaf animation');
    ok(res.stats.lastDuration === LEAF_TIMING.duration && res.stats.lastWatchdog < 500, `20,000-word turn duration is set under 500ms (${JSON.stringify(res.stats)})`);
    ok(turnLayouts <= 60, `20,000-word turn does not layout-thrash per frame (layouts=${turnLayouts}, poses=${res.stats.poseCount})`);
    equal(res.endSheet, 2, '20,000-word turn landed on sheet 2');
    ok(res.stats.warmSlices >= 1, `idle leaf warm-up ran (${JSON.stringify(res.stats)})`);
    firstAttempts.push({ ...res, turnLayouts });
    const clean = res.syncMs < 50 * pace.scale && res.stats.initMs < 50 * pace.scale && res.stats.poseCount >= 1 && res.stats.maxPoseMs < 16 * pace.scale && taskOk(res.stats) && res.stats.maxWarmSliceMs < 30 * pace.scale;
    if (clean || attempt === 2) break;
    await p.context().close();
  }
  const perf = pickBest(firstAttempts, (x) => Math.max(x.syncMs / 50, x.stats.initMs / 50, x.stats.maxPoseMs / 16, x.stats.maxTaskMs / 50, x.stats.maxWarmSliceMs / 30));
  ok(perf.syncMs < 50 * pace.scale && perf.stats.initMs < 50 * pace.scale, `20,000-word turn starts synchronously without waiting (pace ${pace.scale.toFixed(2)}x, best of ${firstAttempts.length}: ${JSON.stringify(perf)})`);
  ok(perf.stats.poseCount >= 1 && perf.stats.maxPoseMs < 16 * pace.scale && taskOk(perf.stats), `no leaf-caused long tasks or over-budget frames (limit ${taskLimit}ms, pace ${pace.scale.toFixed(2)}x, best of ${firstAttempts.length}: ${JSON.stringify(perf.stats)})`);
  ok(perf.stats.maxWarmSliceMs < 30 * pace.scale, `idle leaf warm-up stays in short slices (pace ${pace.scale.toFixed(2)}x: ${JSON.stringify({ warmSlices: perf.stats.warmSlices, maxWarmSliceMs: perf.stats.maxWarmSliceMs })})`);

  // 2. Stepping the leaf across 12 poses in a 20,000-word chapter forces no per-pose layouts and stays well under one frame of JS work.
  await p.evaluate(() => { AX.state.page.flow.poseLeaf(0.1, 1); });
  const layoutsBeforePoses = await waitQuietOn(p, cdp);
  const poseWork = await p.evaluate(() => {
    const times = [];
    for (let i = 1; i <= 12; i++) {
      const u = 0.1 + (i / 13) * 0.8;
      const t0 = performance.now();
      AX.state.page.flow.poseLeaf(u, 1);
      times.push(performance.now() - t0);
    }
    const maxMs = Math.round(Math.max(...times) * 100) / 100;
    const longPoses = times.filter((x) => x > 50).length;
    return { maxMs, longPoses, count: times.length };
  });
  const poseLayouts = (await layoutCountOf(cdp)) - layoutsBeforePoses;
  await p.evaluate(() => AX.state.page.flow.poseLeaf(0, 1));
  ok(poseLayouts <= 2, `stepping 12 leaf poses in a 20,000-word chapter causes no per-pose forced layouts (got ${poseLayouts})`);
  ok(poseWork.maxMs < 16 * pace.scale && poseWork.longPoses === 0, `each leaf pose computes well under ${(16 * pace.scale).toFixed(1)}ms (pace ${pace.scale.toFixed(2)}x: ${JSON.stringify(poseWork)})`);

  // 3. Pressing immediately after resize (before idle re-warm completes) switches cleanly without blocking the press, then re-warms for the first turn at the new width.
  const beforeResize = await p.evaluate(() => AX.state.page.flow.place());
  await p.setViewportSize({ width: 1440, height: 900 });
  await p.waitForFunction(() => AX.state.page?.flow?.geo?.W === 1440);
  const afterResize = await p.evaluate(() => AX.state.page.flow.place());
  ok(afterResize.textId === beforeResize.textId && afterResize.sheet >= 1, `resize preserves chapter and place (${JSON.stringify(afterResize)})`);
  const earlyTurn = await runTurnOn(p, 1);
  ok(earlyTurn.syncMs < 35 * pace.scale && earlyTurn.stats.initMs < 35 * pace.scale, `turn right after resize never clones synchronously on press (pace ${pace.scale.toFixed(2)}x: ${JSON.stringify(earlyTurn)})`);
  equal(earlyTurn.endSheet, earlyTurn.startSheet + 1, 'turn right after resize advances one spread');

  // Repeat the first re-warmed turn at fresh viewport widths (up to 3) so a slow first turn after resize still fails.
  const resizeWidths = [[1440, 900], [1360, 860], [1520, 920]];
  const warmedAttempts = [];
  for (let i = 0; i < resizeWidths.length; i++) {
    const [w, h] = resizeWidths[i];
    if (i > 0) {
      await p.setViewportSize({ width: w, height: h });
      await p.waitForFunction((ww) => AX.state.page?.flow?.geo?.W === ww, w);
    }
    await p.waitForFunction(() => document.querySelector('.leaf-stage.warm .leaf-col') !== null);
    await p.waitForTimeout(460);
    await waitQuietOn(p, cdp);
    const res = await runTurnOn(p, 1);
    ok(res.active, `first turn after resize re-warm (${w}x${h}) animates`);
    equal(res.endSheet, res.startSheet + 1, `first turn after resize re-warm (${w}x${h}) advances one spread`);
    warmedAttempts.push(res);
    if (res.stats.initMs < 30 * pace.scale && taskOk(res.stats)) break;
  }
  const warmedTurn = pickBest(warmedAttempts, (x) => Math.max(x.stats.initMs / 30, x.stats.maxTaskMs / 50));
  ok(warmedTurn.stats.initMs < 30 * pace.scale && taskOk(warmedTurn.stats), `turn after resize re-warm animates cleanly (limit ${taskLimit}ms, pace ${pace.scale.toFixed(2)}x, best of ${warmedAttempts.length}: ${JSON.stringify(warmedTurn)})`);
});

await check('laptop facing pages reclaim vertical room while keeping folios clear and 1080p unchanged', async () => {
  const p = await t.page('#reader/t-moby-dick-42', { w: 1440, h: 900, init: keepsNothing });
  await p.click('.read-foot button:text-is("Pages")');
  await p.waitForSelector('.book.turned.spread .blk');
  const measure = async (w, h) => {
    await p.setViewportSize({ width: w, height: h });
    await p.waitForFunction((ww) => AX.state.page?.flow?.geo?.W === ww, w);
    await p.waitForTimeout(100);
    return p.evaluate(() => {
      const g = AX.state.page.flow.geo;
      const cr = document.querySelector('.book.turned .column').getBoundingClientRect();
      const fr = document.querySelector('.leaf-folio.left:not([hidden])')?.getBoundingClientRect();
      const foot = document.querySelector('.read-foot')?.getBoundingClientRect();
      return {
        lines: Math.round(g.pageH / g.line),
        padTop: g.padTop,
        padBot: g.padBot,
        folioClearAbove: fr ? Math.round(fr.top - cr.bottom) : null,
        folioClearBelow: fr && foot ? Math.round(foot.top - fr.bottom) : null,
      };
    });
  };
  const m1440 = await measure(1440, 900);
  ok(m1440.lines >= 24 && m1440.folioClearAbove >= 18 && m1440.folioClearBelow >= 6, `1440x900: ${JSON.stringify(m1440)}`);
  const m1512 = await measure(1512, 945);
  ok(m1512.lines >= 25 && m1512.folioClearAbove >= 18 && m1512.folioClearBelow >= 6, `1512x945: ${JSON.stringify(m1512)}`);
  const m1920 = await measure(1920, 1080);
  ok(m1920.padTop >= 88 && m1920.padBot >= 125, `1920x1080 desktop margins unchanged: ${JSON.stringify(m1920)}`);
});

await t.finish();
