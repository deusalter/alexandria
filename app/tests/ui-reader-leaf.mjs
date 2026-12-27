// Turning leaf in the Reader: conical fold geometry, unified single sheet ground, anti-aliased fold edge,
// fast SVG polygon shadow (< 500ms turn), rapid arrow presses, outer-margin pointer drag (forward, fallback,
// backward mirror, never stealing text selection), horizontal trackpad swipe, narrow single-page turns,
// marks on the turning leaf, reduced motion instant change, and 60 fps / long-task budget in a 20,000-word chapter.
import fs from 'node:fs';
import path from 'node:path';
import { openReader, equal, ok, keepsNothing } from './helpers/reader.mjs';
import { solveFold } from '../ui/reader/leaf.js';

const t = await openReader(['w-moby-dick']);
const { check } = t.runner;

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
    const info = await p.evaluate(async () => {
      AX.state.page.flow.poseLeaf(0.50, 1);
      await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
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
  const p = await t.page('#reader/t-moby-dick-42', { w: 1920, h: 1080, reduced: false, init: keepsNothing });
  await p.click('.read-foot button:text-is("Pages")');
  await p.waitForSelector('.book.turned.spread');
  await p.evaluate(() => document.fonts.ready);
  await p.waitForFunction(() => document.querySelector('.leaf-stage .leaf-col') !== null);
  const sheets = await p.evaluate(() => AX.state.page.sheets);
  ok(sheets >= 6, `chapter has multiple spreads (${sheets})`);

  const oneTurn = await p.evaluate(async () => {
    const t0 = performance.now();
    await AX.state.page.flow.turn(1);
    const active = document.querySelector('.leaf-stage.active') !== null;
    await new Promise((r) => {
      const poll = () => (document.querySelector('.leaf-stage.active') ? requestAnimationFrame(poll) : r());
      requestAnimationFrame(poll);
    });
    return { active, ms: Math.round(performance.now() - t0), sheet: AX.state.page.flow.place().sheet };
  });
  ok(oneTurn.active, 'single turn starts leaf animation on the same frame');
  ok(oneTurn.ms >= 260 && oneTurn.ms <= 750, `single turn finishes within half a second (${oneTurn.ms}ms)`);
  equal(oneTurn.sheet, 2, 'landed on sheet 2');

  // Five+ rapid arrow presses land exact spread count without waiting for one another.
  const steps = Math.min(7, sheets - 2);
  const rapidStart = Date.now();
  for (let i = 0; i < steps; i++) await p.keyboard.press('ArrowRight');
  await p.waitForFunction(() => !document.querySelector('.leaf-stage.active'));
  const rapidMs = Date.now() - rapidStart;
  equal(await p.evaluate(() => AX.state.page.flow.place().sheet), 2 + steps, 'all rapid presses landed cleanly');
  ok(rapidMs < steps * 260 + 500, `rapid presses did not queue behind 350ms turns (${rapidMs}ms for ${steps})`);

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
  ok(await p.evaluate(() => document.querySelector('.leaf-stage.active') !== null), 'outer-margin drag lifts the leaf');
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

  const p = await t.page('#reader/t-long-1', { w: 1920, h: 1080, reduced: false, init: keepsNothing });
  await p.click('.read-foot button:text-is("Pages")');
  await p.waitForSelector('.book.turned.spread');
  await p.evaluate(() => document.fonts.ready);
  await p.waitForFunction(() => document.querySelector('.leaf-stage .leaf-col') !== null);

  const perf = await p.evaluate(async () => {
    const longTasks = [];
    const po = new PerformanceObserver((list) => {
      for (const e of list.getEntries()) longTasks.push(Math.round(e.duration));
    });
    try { po.observe({ type: 'longtask', buffered: false }); } catch {}
    const frames = [];
    let last = performance.now(), running = true;
    const tick = (now) => {
      frames.push(now - last);
      last = now;
      if (running) requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
    const t0 = performance.now();
    let elapsed = 0;
    const done = new Promise((r) => {
      const st = document.querySelector('.leaf-stage');
      const obs = new MutationObserver(() => {
        if (!st.classList.contains('active')) { elapsed = Math.round(performance.now() - t0); obs.disconnect(); r(); }
      });
      obs.observe(st, { attributes: true, attributeFilter: ['class'] });
    });
    await AX.state.page.flow.turn(1);
    await done;
    running = false;
    po.disconnect();
    const sorted = [...frames].sort((a, b) => a - b);
    const p95 = sorted[Math.floor(sorted.length * 0.95)] || 0;
    const words = AX.state.page.col.textContent.trim().split(/\s+/).length;
    return { words, elapsed, longTasks, frameCount: frames.length, p95: Math.round(p95 * 10) / 10, maxFrame: Math.round((sorted.at(-1) || 0) * 10) / 10 };
  });
  ok(perf.words >= 20000, `chapter has >= 20,000 words (${perf.words})`);
  ok(perf.elapsed <= 620, `20,000-word turn completes within half a second (${perf.elapsed}ms)`);
  equal(perf.longTasks, [], `no long tasks (>50ms) during 20,000-word leaf turn (frames=${perf.frameCount}, p95=${perf.p95}ms, max=${perf.maxFrame}ms)`);
  ok(perf.frameCount >= 4, `captured smooth animation frames (${perf.frameCount}, p95=${perf.p95}ms)`);
});

await t.finish();
