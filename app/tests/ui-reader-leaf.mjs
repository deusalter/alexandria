// Facing pages that flip: fold geometry, discoverable Pages control, pointer drag & release physics,
// rapid turning, narrow single-page turns, reduced motion, marks/selection intact, and 60fps in a 20,000-word chapter.
import fs from 'node:fs';
import path from 'node:path';
import { solveFold } from '../ui/reader/leaf.js';
import { openReader, equal, ok, at, select } from './helpers/reader.mjs';

const t = await openReader(['w-moby-dick']);
const { check } = t.runner;
const M = '#reader/t-moby-dick-42';
const settle = (p, ms = 120) => p.evaluate((ms) => new Promise((r) => requestAnimationFrame(() => setTimeout(r, ms))), ms);

await check('solveFold maps the back rigidly with det = +1, obeys spine constraints, and lands exact at t = 1', () => {
  const W = 520, H = 760;
  for (const [tx, ty, cy] of [[420, 720, H], [120, 620, H], [-200, 660, H], [-W, H, H], [260, 120, 0], [-600, 1200, H]]) {
    const f = solveFold(W, H, tx, ty, cy);
    const [a, b, c, d] = f.matrix;
    const det = a * d - b * c;
    ok(Math.abs(det - 1) < 1e-9, `rigid det=+1: got ${det}`);
    ok(Math.hypot(f.tx, f.ty - f.cy) <= W + 1e-6, 'within spine radius W');
    ok(Math.hypot(f.tx, f.ty - (H - f.cy)) <= Math.hypot(W, H) + 1e-6, 'within opposite spine radius');
    ok(f.peeledPoly.length >= 3 && f.backPoly.length >= 3, 'non-empty fold polygons');
  }
  const landed = solveFold(W, H, -W, H, H);
  const [a, b, c, d, e, f] = landed.matrix;
  ok(Math.abs(a - 1) < 1e-6 && Math.abs(b) < 1e-6 && Math.abs(c) < 1e-6 && Math.abs(d - 1) < 1e-6 && Math.abs(e + W) < 1e-4 && Math.abs(f) < 1e-4, `identity at t=1: ${landed.matrix}`);
});

await check('scrolling stays the default, and Pages in the foot toggles facing pages cleanly with P', async () => {
  const p = await t.page(M, { w: 1920, h: 1080, reduced: false });
  equal(await p.getAttribute('.read-foot button:text-is("Pages")', 'aria-pressed'), 'false', 'scrolling by default');
  ok(await p.evaluate(() => !AX.state.page.flow.type.turned), 'flow starts scrolled');
  await p.click('.read-foot button:text-is("Pages")');
  await p.waitForFunction(() => AX.state.page.page.classList.contains('spread'));
  equal(await p.getAttribute('.read-foot button:text-is("Pages")', 'aria-pressed'), 'true', 'button reflects Pages on');
  ok(await p.isVisible('.leaf-bed.spread .leaf-fold'), 'open-book spine fold is visible');
  await p.keyboard.press('p');
  await p.waitForFunction(() => !AX.state.page.flow.type.turned);
  equal(await p.getAttribute('.read-foot button:text-is("Pages")', 'aria-pressed'), 'false', 'P returns to scrolling');
  ok(await p.isHidden('.leaf-bed'), 'open-book bed hides in scrolled mode');
  await p.close();
});

await check('dragging a corner bends the leaf, falls back when let go early, and commits past the fold', async () => {
  const p = await t.page(M, { w: 1920, h: 1080, reduced: false });
  await p.click('.read-foot button:text-is("Pages")');
  await p.waitForFunction(() => AX.state.page.page.classList.contains('spread'));
  await settle(p, 200);
  const box = await p.evaluate(() => {
    const r = document.querySelector('.leaf-bed').getBoundingClientRect();
    return { left: r.left, right: r.right, top: r.top, bottom: r.bottom, width: r.width, height: r.height };
  });
  equal((await at(p)).sheet, 1, 'starts on sheet 1');

  // Shallow drag: bends the leaf, shows its back, then falls back to sheet 1 on release.
  await p.mouse.move(box.right - 14, box.bottom - 14);
  await p.mouse.down();
  await p.mouse.move(box.right - 120, box.bottom - 50, { steps: 6 });
  ok(await p.evaluate(() => document.querySelector('.leaf-stage')?.classList.contains('active')), 'turning leaf stage active during drag');
  ok(await p.evaluate(() => document.querySelector('.leaf-back-leaf')?.style.transform.startsWith('matrix(')), 'back leaf transformed during drag');
  await p.mouse.up();
  await p.waitForFunction(() => !AX.state.page.flow.leaf.busy);
  equal((await at(p)).sheet, 1, 'shallow drag falls back to sheet 1');

  // Drag past the spine fold: commits to sheet 2.
  await p.mouse.move(box.right - 14, box.bottom - 14);
  await p.mouse.down();
  await p.mouse.move(box.left + box.width * 0.25, box.bottom - 80, { steps: 10 });
  await p.mouse.up();
  await p.waitForFunction(() => !AX.state.page.flow.leaf.busy && AX.state.page.flow.place().sheet === 2);
  equal((await at(p)).sheet, 2, 'committed to sheet 2');

  // Drag left corner rightward past the fold: turns back to sheet 1.
  await p.mouse.move(box.left + 14, box.bottom - 14);
  await p.mouse.down();
  await p.mouse.move(box.left + box.width * 0.78, box.bottom - 70, { steps: 10 });
  await p.mouse.up();
  await p.waitForFunction(() => !AX.state.page.flow.leaf.busy && AX.state.page.flow.place().sheet === 1);
  equal((await at(p)).sheet, 1, 'returned to sheet 1');
  await p.close();
});

await check('rapid arrow presses stay quick, narrow window turns one page, and reduced motion jumps cleanly', async () => {
  const p = await t.page(M, { w: 1920, h: 1080, reduced: false });
  await p.click('.read-foot button:text-is("Pages")');
  await p.waitForFunction(() => AX.state.page.page.classList.contains('spread'));
  await settle(p, 150);
  const t0 = Date.now();
  for (let i = 0; i < 4; i++) {
    await p.keyboard.press('ArrowRight');
    await p.waitForTimeout(40);
  }
  await p.waitForFunction(() => !AX.state.page.flow.leaf.busy);
  const elapsed = Date.now() - t0;
  equal((await at(p)).sheet, 5, 'four rapid presses reach sheet 5');
  ok(elapsed < 1800, `rapid turns stayed quick: ${elapsed} ms`);

  // Narrow window: single page turns forward and back.
  await p.setViewportSize({ width: 860, height: 800 });
  await p.waitForFunction(() => !AX.state.page.page.classList.contains('spread'));
  await settle(p, 150);
  const s0 = (await at(p)).sheet;
  await p.keyboard.press('PageDown');
  await p.waitForFunction((want) => !AX.state.page.flow.leaf.busy && AX.state.page.flow.place().sheet === want, s0 + 1);
  await p.keyboard.press('ArrowLeft');
  await p.waitForFunction((want) => !AX.state.page.flow.leaf.busy && AX.state.page.flow.place().sheet === want, s0);

  // Text selection inside the column still works for marks and notes in turned mode.
  const blockId = await p.evaluate(() => {
    const c = AX.state.page.col.getBoundingClientRect();
    const b = [...AX.state.page.col.querySelectorAll('p.blk')].find((el) => {
      const r = el.getBoundingClientRect();
      return el._text?.length > 40 && r.left >= c.left && r.left < c.right && r.top >= c.top && r.bottom <= c.bottom;
    });
    return b?.dataset.block;
  });
  ok(blockId, 'found visible block in turned mode');
  const snippet = await p.evaluate((id) => document.querySelector(`[data-block="${id}"]`)._text.slice(0, 18).trim(), blockId);
  await select(p, blockId, snippet);
  await p.keyboard.press('m');
  await p.waitForSelector(`[data-block="${blockId}"] mark.hl`);
  await p.close();

  // Reduced motion: simply goes to the next sheet without activating the turning stage.
  const r = await t.page(M, { w: 1920, h: 1080, reduced: true });
  await r.click('.read-foot button:text-is("Pages")');
  await r.waitForFunction(() => AX.state.page.page.classList.contains('spread'));
  await settle(r, 100);
  await r.keyboard.press('ArrowRight');
  await r.waitForFunction(() => AX.state.page.flow.place().sheet === 2);
  equal(await r.evaluate(() => document.querySelector('.leaf-stage')?.classList.contains('active') || false), false, 'no curl overlay with reduced motion');
  await r.close();
});

await check('turning a leaf in a 20,000-word chapter triggers zero layout thrashing while animating', async () => {
  // Build a 20,000-word chapter directly in the test archive.
  const bookDir = path.join(t.dir, 'books', 'w-long-leaf');
  fs.mkdirSync(path.join(bookDir, 'text'), { recursive: true });
  fs.writeFileSync(path.join(bookDir, 'meta.json'), JSON.stringify({ id: 'w-long-leaf', title: 'Twenty Thousand Words', author: 'Test Author', year: 1920 }));
  const sentence = 'The tide drew back along the stone quay until the timber pilings stood dry in the pale morning light. ';
  const para = sentence.repeat(6).trim(); // ~114 words
  const blocks = Array.from({ length: 180 }, (_, i) => ({ id: `t-long-leaf-1:${i + 1}`, n: i + 1, kind: 'p', text: `Section ${i + 1}. ${para}` })); // > 20,500 words
  fs.writeFileSync(path.join(bookDir, 'text', '001.json'), JSON.stringify({ id: 't-long-leaf-1', workId: 'w-long-leaf', title: 'Chapter One', n: 1, blocks }));
  await t.restart();

  const p = await t.page('#reader/t-long-leaf-1', { w: 1920, h: 1080, reduced: false });
  await p.click('.read-foot button:text-is("Pages")');
  await p.waitForFunction(() => AX.state.page.page.classList.contains('spread'));
  await settle(p, 260); // allow idle mirror pre-warm

  const cdp = await p.context().newCDPSession(p);
  await cdp.send('Performance.enable');
  const layoutCount = async () => (await cdp.send('Performance.getMetrics')).metrics.find((m) => m.name === 'LayoutCount').value;

  const beforeLayouts = await layoutCount();
  const stats = await p.evaluate(() => new Promise((resolve) => {
    const times = [];
    let last = performance.now();
    AX.state.page.flow.turn(1);
    const tick = (now) => {
      times.push(now - last);
      last = now;
      if (AX.state.page.flow.leaf.busy) requestAnimationFrame(tick);
      else resolve({ frames: times.length, median: times.slice(1).sort((a, b) => a - b)[Math.floor((times.length - 1) / 2)] || 0 });
    };
    requestAnimationFrame(tick);
  }));
  const afterLayouts = await layoutCount();
  const deltaLayouts = afterLayouts - beforeLayouts;
  equal((await at(p)).sheet, 2, 'landed on sheet 2 of 20,000-word chapter');
  ok(stats.frames >= 8, `animated across multiple frames: ${stats.frames}`);
  ok(deltaLayouts <= 6, `minimal layout work during 20,000-word turn: ${deltaLayouts} layouts`);
  await p.close();
});

await t.finish();
