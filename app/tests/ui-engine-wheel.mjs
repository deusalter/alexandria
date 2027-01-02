#!/usr/bin/env node
// Paper Engine: the leaf lies where the page is, at any size; the hand on its wheel stands at the place you
// are at, and your note is cut into the wheel at its own place; the rule at the window's edges goes with the window.
import assert from 'node:assert/strict';
import { openReader } from './helpers/reader.mjs';

const t = await openReader(), { runner } = t;
const wear = async (p) => { await p.evaluate(() => AX.userSetTheme('engine')); await p.waitForFunction(() => document.documentElement.dataset.theme === 'engine' && document.querySelector('.pe-wheel')); await p.evaluate(() => document.fonts.ready); };
/** What the wheel shows, in degrees from the hand, and how the leaf lies. */
const look = (p) => p.evaluate(() => {
  const P = AX.state.page, box = (e) => e.getBoundingClientRect(), leaf = box(P.page.querySelector('.w-leaf')), foot = box(document.querySelector('.read-foot')), hand = P.page.querySelector('.w-hand'), cut = P.page.querySelector('.w-cut-you'), turned = Math.abs(parseFloat(P.page.querySelector('.w-rot')?.style.transform.slice(7)));
  let off = null; if (cut) { const [, x0, y0, x1, y1] = /M([\d.-]+) ([\d.-]+)L([\d.-]+) ([\d.-]+)/.exec(cut.getAttribute('d')).map(Number); off = ((Math.atan2(y0 - y1, x0 - x1) * 180 / Math.PI) + 360) % 360 - turned; }
  return { left: box(P.left).left - leaf.left, right: leaf.right - box(P.right).right, low: foot.top - leaf.bottom, over: box(P.page.querySelector('.pe-wheel')).bottom - foot.top, hand: !!hand, off, turned, inside: leaf.left >= 0 && leaf.right <= innerWidth };
});
const rest = (p) => p.evaluate(() => new Promise((go) => { setTimeout(() => requestAnimationFrame(go), 120); }));
const lies = (s, what) => { for (const side of ['left', 'right']) assert.ok(s[side] > 8 && s[side] < 60, `${what}: ${side} ${s[side]}`); assert.ok(Math.abs(s.left - s.right) < 22, `${what}: as far on either side, ${s.left} and ${s.right}`); assert.ok(Math.abs(s.low) < 2 && s.over < 2 && s.inside, `${what}: ${JSON.stringify(s)}`); };

try {
  await runner.check('the leaf lies under the text and its margins, above the words at the foot, at every size, also after the window changed', async () => {
    const p = await t.page('#reader/t-moby-dick-42'); await wear(p);
    for (const [width, height] of [[1280, 800], [1920, 1080], [700, 900], [1280, 800]]) {
      await p.setViewportSize({ width, height }); await rest(p); await rest(p); const s = await look(p);
      lies(s, `${width}`); assert.equal(s.hand, width > 1000, 'a wheel where there is room for one');
    }
    await p.close();
  });
  await runner.check('the wheel turns with the chapter, and your note is under the hand when you are at it, scrolled or turned', async () => {
    const p = await t.page('#reader/t-moby-dick-42'); await wear(p);
    await p.evaluate(() => { const P = AX.state.page, all = [...P.col.querySelectorAll('p[data-block]')]; all[Math.floor(all.length * .6)].scrollIntoView({ block: 'center' }); }); await rest(p);
    const id = await p.evaluate(() => { const all = [...AX.state.page.col.querySelectorAll('p[data-block]')]; return all[Math.floor(all.length * .6)].dataset.block; });
    await p.evaluate((id) => { const el = document.querySelector(`[data-block="${id}"]`), w = document.createTreeWalker(el, NodeFilter.SHOW_TEXT), n = w.nextNode(), r = document.createRange(); r.setStart(n, 0); r.setEnd(n, Math.min(12, n.length)); const s = getSelection(); s.removeAllRanges(); s.addRange(r); }, id);
    await p.waitForTimeout(200); await p.keyboard.press('n'); await p.waitForFunction(() => document.activeElement.classList.contains('nt')); await p.keyboard.type('Here.'); await p.keyboard.press('Escape'); await p.waitForSelector('.w-cut-you', { state: 'attached' }); await rest(p);
    const at = await look(p); assert.ok(at.turned > 60 && Math.abs(at.off) < 25, `scrolled: ${JSON.stringify(at)}`);
    await p.evaluate(() => AX.state.page.flow.setType({ turned: true })); await rest(p);
    // At 1280x800 the full-window open book fills edge-to-edge without a desk wheel; on ultrawide (> 2.2:1) the desk and wheel stand beside the two pages.
    assert.equal(await p.evaluate(() => getComputedStyle(document.querySelector('.pe-wheel-wrap')).display), 'none', 'no desk wheel on edge-to-edge book');
    await p.setViewportSize({ width: 2200, height: 800 }); await rest(p); await rest(p);
    await p.evaluate((id) => { const f = AX.state.page.flow; f.reveal?.(AX.state.page, document.querySelector(`[data-block="${id}"]`)); }, id); await rest(p);
    const turned = await look(p); assert.ok(turned.off != null && Math.abs(turned.off) < 45, `turned: ${JSON.stringify(turned)}`); lies(turned, 'turned');
    await p.close();
  });
  await runner.check('under the blank sheet of the Studio the wheel lies whole, at both sides of it and with no second leaf', async () => {
    for (const [w, h] of [[1280, 800], [1920, 1080]]) {
      const p = await t.page('#studio', { w, h, ready: '.blank-sheet' }); await wear(p); await rest(p);
      const s = await p.evaluate(() => { const box = (q) => document.querySelector(q)?.getBoundingClientRect(), d = box('.blank-sheet .w-disc'), b = box('.blank-sheet'); return { left: b.left - d.left, right: d.right - b.right, low: d.left, second: !!document.querySelector('.blank-sheet :is(.w-leaf, .w-edge, .w-hand)') }; });
      assert.ok(s.left > 100 && s.right > 100 && s.low >= 0 && !s.second, `${w}: ${JSON.stringify(s)}`); await p.close();
    }
  });
  await runner.check('the rule at the edges stands whole beside every place, and fits the window when it changes', async () => {
    const p = await t.page('#library', { ready: '.st-book' }); await p.evaluate(() => AX.userSetTheme('engine')); await p.waitForSelector('.pe-stave');
    for (const hash of ['#library', '#human-memory', '#sources', '#settings']) for (const [width, height] of [[1280, 800], [1500, 950]]) {
      await p.evaluate((h) => AX.go(h), hash); await p.setViewportSize({ width, height }); await rest(p);
      const s = await p.evaluate(() => { const top = document.getElementById('main').getBoundingClientRect().top; return [...document.querySelectorAll('.pe-stave')].map((e) => e.getBoundingClientRect()).map((r) => [r.top - top, innerHeight - r.bottom, Math.min(r.left, innerWidth - r.right)].map(Math.round)); });
      assert.deepEqual(s.map((x) => x.slice(0, 2)), [[0, 0], [0, 0]], hash); assert.equal(s[0][2], s[1][2], hash);
    }
    await p.close();
  });
  await runner.check('Book page uses folded paper margin that hugs content and pointed die-cut pull-tab action', async () => {
    const p = await t.page('#library/w-moby-dick/details', { ready: '.page.book-sheet .bs-actions .primary' });
    await p.evaluate(() => AX.userSetTheme('engine'));
    await p.waitForFunction(() => document.documentElement.dataset.theme === 'engine');
    const m = await p.evaluate(() => {
      const act = getComputedStyle(document.querySelector('.page.book-sheet .bs-actions .primary'));
      const margin = getComputedStyle(document.querySelector('.page.book-sheet .bs-margin'));
      return { clip: act.clipPath, alignSelf: margin.alignSelf, shadow: margin.boxShadow };
    });
    assert.ok(/polygon/.test(m.clip), 'die-cut pull-tab clip-path: ' + m.clip);
    assert.equal(m.alignSelf, 'start', 'Book margin hugs content height');
    assert.ok(m.shadow && m.shadow !== 'none', 'Book margin casts true layered shadow');
    await p.close();
  });
} finally { await t.finish(); }
