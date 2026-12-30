// Trackpad gestures across Reader, Library, Graph (all five drawings) and Candles:
// 1. Sideways swipes never trigger accidental Back/Forward while turning a page or interacting with a graph,
//    and overscroll-behavior blocks browser swipe navigation in both the app shell and graph iframes.
// 2. Pinch (ctrlKey + wheel) zooms each of the five graphs around the pointer and never zooms the whole window,
//    and Electron locks visual pinch-zoom limits to (1, 1).
// 3. Inertia tails (brisk vertical flicks or mid-tail stalls) never turn a second page in Reader facing pages,
//    and sideways swipes never jump the Library shelf down a row.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { openReader, equal, ok, keepsNothing } from './helpers/reader.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const t = await openReader(['w-moby-dick']);
const { check } = t.runner;

await check('sideways swipe never goes Back while turning a page, and overscroll-behavior blocks history swipe', async () => {
  const p = await t.page('#reader/t-moby-dick-42', { w: 1440, h: 900, init: keepsNothing });
  await p.evaluate(() => AX.go('#library'));
  await p.waitForSelector('.page.library');
  await p.evaluate(() => AX.go('#reader/t-moby-dick-42'));
  await p.waitForSelector('.read-foot button:text-is("Pages")');
  await p.click('.read-foot button:text-is("Pages")');
  await p.waitForSelector('.book.turned.spread');

  const overscroll = await p.evaluate(() => ({
    html: getComputedStyle(document.documentElement).overscrollBehaviorX,
    body: getComputedStyle(document.body).overscrollBehaviorX,
  }));
  equal(overscroll.html, 'none', 'html disables horizontal overscroll history swipe');
  equal(overscroll.body, 'none', 'body disables horizontal overscroll history swipe');

  const sheet = () => p.evaluate(() => AX.state.page.flow.place().sheet);
  const start = await sheet();
  await p.waitForTimeout(300);

  // Simulate a two-finger sideways page turn immediately followed by macOS Electron swipe Back.
  const stayed = await p.evaluate(async () => {
    const sc = document.querySelector('.page-run');
    for (const dx of [16, 26, 24, 14]) {
      sc.dispatchEvent(new WheelEvent('wheel', { deltaX: dx, deltaY: 0, bubbles: true, cancelable: true }));
      await new Promise((r) => setTimeout(r, 16));
    }
    window.dispatchEvent(new CustomEvent('alexandria:nav', { detail: { dir: 'back', via: 'swipe' } }));
    await new Promise((r) => setTimeout(r, 80));
    return location.hash;
  });
  ok(stayed.startsWith('#reader/'), 'sideways swipe while turning a page must stay in Reader, got: ' + stayed);
  equal(await sheet(), start + 1, 'page still turned exactly one spread');

  // After resting past the guard window, an intentional swipe Back works.
  await p.waitForTimeout(820);
  await p.evaluate(() => window.dispatchEvent(new CustomEvent('alexandria:nav', { detail: { dir: 'back', via: 'swipe' } })));
  await p.waitForSelector('.page.library');
  ok(await p.evaluate(() => location.hash.startsWith('#library')), 'intentional swipe Back at rest returns to Library');
});

await check('brisk vertical flick and mid-tail repaint stall turn exactly one spread in facing pages', async () => {
  const p = await t.page('#reader/t-moby-dick-42', { w: 1440, h: 900, init: keepsNothing });
  await p.click('.read-foot button:text-is("Pages")');
  await p.waitForSelector('.book.turned.spread');
  const sheet = () => p.evaluate(() => AX.state.page.flow.place().sheet);
  const start = await sheet();

  // 1. Brisk vertical MacBook flick hitting integer >=80 deltas (including a 100 frame) must not double-turn as mouse notches.
  await p.waitForTimeout(300);
  await p.evaluate(async () => {
    const sc = document.querySelector('.page-run');
    for (const dy of [92, 100, 84, 64, 48, 34, 24, 16, 10, 6, 4, 2, 1]) {
      sc.dispatchEvent(new WheelEvent('wheel', { deltaX: 0, deltaY: dy, deltaMode: 0, bubbles: true, cancelable: true }));
      await new Promise((r) => setTimeout(r, 16));
    }
  });
  equal(await sheet(), start + 1, 'brisk vertical trackpad flick with integer >=80 deltas turns exactly one spread');

  // 2. Horizontal swipe with a 180ms layout/repaint stall inside its decaying inertia tail still turns only one spread.
  await p.waitForTimeout(300);
  await p.evaluate(async () => {
    const sc = document.querySelector('.page-run');
    for (const dx of [22, 46, 52, 38, 24]) {
      sc.dispatchEvent(new WheelEvent('wheel', { deltaX: dx, deltaY: 0, bubbles: true, cancelable: true }));
      await new Promise((r) => setTimeout(r, 16));
    }
    await new Promise((r) => setTimeout(r, 180));
    for (const dx of [18, 16, 14, 12, 10, 8, 6, 4, 2, 1]) {
      sc.dispatchEvent(new WheelEvent('wheel', { deltaX: dx, deltaY: 0, bubbles: true, cancelable: true }));
      await new Promise((r) => setTimeout(r, 18));
    }
  });
  equal(await sheet(), start + 2, 'inertia tail resuming after a 180ms stall turns exactly one spread');

  // 3. Real Chromium trackpad decaying flick (wheelDeltaY === -3 * deltaY) also turns exactly one spread.
  await p.waitForTimeout(400);
  await p.evaluate(async () => {
    const sc = document.querySelector('.page-run');
    for (const dy of [92, 100, 84, 64, 48, 34, 24, 16, 10, 6, 4, 2, 1]) {
      sc.dispatchEvent(new WheelEvent('wheel', { deltaX: 0, deltaY: dy, wheelDeltaY: -3 * dy, deltaMode: 0, bubbles: true, cancelable: true }));
      await new Promise((r) => setTimeout(r, 16));
    }
  });
  equal(await sheet(), start + 3, 'real Chromium trackpad decaying flick (wheelDeltaY = -3 * deltaY) turns exactly one spread');
});

await check('mouse wheel notches of 100, 80, 125, 133, 67, and 53 each turn 6 pages for 6 notches, and zoom plate.js', async () => {
  const p = await t.page('#reader/t-moby-dick-42', { w: 1440, h: 900, init: keepsNothing });
  await p.click('.read-foot button:text-is("Pages")');
  await p.waitForSelector('.book.turned.spread');
  const sheet = () => p.evaluate(() => AX.state.page.flow.place().sheet);
  const box = await p.locator('.page-run').boundingBox();
  await p.mouse.move(box.x + box.width / 2, box.y + box.height / 2);

  // Real Chromium mouse wheel (page.mouse.wheel -> wheelDeltaY === -120): 6 notches at 240 ms turn 6 spreads for every notch size.
  for (const dy of [100, 80, 125, 133, 67, 53]) {
    await p.evaluate(() => AX.state.page.flow.edge(false));
    await p.waitForTimeout(400);
    const s0 = await sheet();
    for (let i = 0; i < 6; i++) {
      await p.mouse.wheel(0, dy);
      await p.waitForTimeout(240);
    }
    const s1 = await sheet();
    equal(s1 - s0, 6, `real mouse wheel notch deltaY=${dy}: 6 notches at 240ms turned ${s1 - s0} spreads`);
  }

  // Shared wheel helper: synthetic timing fallback + hardware wheelDeltaY distinguish wheel notches from decaying flicks,
  // and plate.js zooms on mouse wheel while panning on two-finger trackpad scroll.
  const plateRes = await p.evaluate(async () => {
    const { makePageWheel, makeWheelKind } = await import('/ui/js/wheel.js');
    const { makePlate } = await import('/ui/reader/plate.js');

    // Unit-level timing check for all six notch sizes without wheelDeltaY and with wheelDeltaY = -120, plus decaying flick.
    const counts = {};
    for (const dy of [100, 80, 125, 133, 67, 53]) {
      const w = makePageWheel({ threshold: 50, cooldown: 180 });
      let t = 1000, turns = 0;
      for (let i = 0; i < 6; i++) {
        turns += w.step({ deltaX: 0, deltaY: dy, deltaMode: 0, wheelDeltaX: 0, wheelDeltaY: dy }, dy, t);
        t += 240;
      }
      counts[dy] = turns;
    }
    const wFlick = makePageWheel({ threshold: 50, cooldown: 180 });
    let tf = 1000, flickTurns = 0;
    for (const dy of [80, 64, 48, 32, 20, 12, 6, 3, 1]) {
      flickTurns += wFlick.step({ deltaX: 0, deltaY: dy, deltaMode: 0, wheelDeltaX: 0, wheelDeltaY: -3 * dy }, dy, tf);
      tf += 16;
    }
    const kind = makeWheelKind();
    const kinds = {
      notch67: kind({ ctrlKey: false, deltaMode: 0, deltaX: 0, deltaY: 67, wheelDeltaX: 0, wheelDeltaY: -120 }, 1000),
      notch53: kind({ ctrlKey: false, deltaMode: 0, deltaX: 0, deltaY: 53, wheelDeltaX: 0, wheelDeltaY: -120 }, 1240),
      pad80: kind({ ctrlKey: false, deltaMode: 0, deltaX: 0, deltaY: 92, wheelDeltaX: 0, wheelDeltaY: -276 }, 2000),
      padOverlap80: kind({ ctrlKey: false, deltaMode: 0, deltaX: 0, deltaY: 80, wheelDeltaX: 0, wheelDeltaY: -240 }, 2016),
      pinch: kind({ ctrlKey: true, deltaMode: 0, deltaX: 0, deltaY: -10, wheelDeltaX: 0, wheelDeltaY: 30 }, 2032),
    };

    const host = document.createElement('div');
    host.style.cssText = 'position:fixed;inset:0;z-index:90;';
    document.body.append(host);
    const img = document.createElement('img');
    img.src = 'data:image/svg+xml,' + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="800" height="600"><rect width="800" height="600" fill="#888"/></svg>');
    img.width = 400; img.height = 300; img.dataset.drawn = '';
    document.body.append(img);
    await img.decode().catch(() => {});
    const plate = makePlate({ host, scale: () => 1, onClose: () => {} });
    plate.show(img, { said: 'Test' });
    await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
    const pic = host.querySelector('.near-pic');
    const stage = host.querySelector('.near-stage');
    const parseT = () => {
      const m = /translate\(([^p]+)px,\s*([^p]+)px\)\s*scale\(([^)]+)\)/.exec(pic.style.transform || '');
      return m ? { x: parseFloat(m[1]), y: parseFloat(m[2]), k: parseFloat(m[3]) } : null;
    };
    const t0 = parseT();
    const sr = stage.getBoundingClientRect();
    // Mouse wheel zooms the picture in around the pointer.
    stage.dispatchEvent(new WheelEvent('wheel', { deltaY: -80, wheelDeltaY: 120, clientX: sr.left + sr.width * 0.6, clientY: sr.top + sr.height * 0.4, bubbles: true, cancelable: true }));
    const t1 = parseT();
    // Trackpad two-finger scroll pans without changing scale.
    stage.dispatchEvent(new WheelEvent('wheel', { deltaX: 24, deltaY: 18, wheelDeltaX: -72, wheelDeltaY: -54, bubbles: true, cancelable: true }));
    const t2 = parseT();
    plate.destroy();
    host.remove();
    img.remove();
    return { counts, flickTurns, kinds, t0, t1, t2 };
  });

  for (const dy of [100, 80, 125, 133, 67, 53]) {
    equal(plateRes.counts[dy], 6, `synthetic notch deltaY=${dy}: 6 notches at 240ms turn 6 pages`);
  }
  equal(plateRes.flickTurns, 1, 'decaying trackpad flick starting on overlap frame (80/-240) turns 1 page');
  equal(plateRes.kinds.notch67, 'wheel', '67/-120 is classified as wheel');
  equal(plateRes.kinds.notch53, 'wheel', '53/-120 is classified as wheel');
  equal(plateRes.kinds.pad80, 'trackpad', '92/-276 is classified as trackpad');
  equal(plateRes.kinds.padOverlap80, 'trackpad', '80/-240 mid-flick is classified as trackpad');
  equal(plateRes.kinds.pinch, 'pinch', 'ctrlKey wheel is classified as pinch');
  ok(plateRes.t1.k > plateRes.t0.k * 1.15, `plate.js mouse wheel zooms picture (${plateRes.t0?.k} -> ${plateRes.t1?.k})`);
  ok(Math.abs(plateRes.t2.k - plateRes.t1.k) < 1e-4 && (plateRes.t2.x !== plateRes.t1.x || plateRes.t2.y !== plateRes.t1.y), `plate.js two-finger trackpad pans zoomed picture without zooming: ${JSON.stringify({ t1: plateRes.t1, t2: plateRes.t2 })}`);
});

await check('pinch never zooms the whole window on Reader, Library, or Candles, and desktop locks visual zoom limits', async () => {
  const desktopMain = fs.readFileSync(path.join(HERE, '../desktop/main.mjs'), 'utf8');
  ok(desktopMain.includes('setVisualZoomLevelLimits(1, 1)'), 'desktop/main.mjs locks Electron visual pinch-zoom limits to (1, 1)');

  const p = await t.page('#reader/t-moby-dick-42', { w: 1440, h: 900, init: keepsNothing });
  for (const [hash, sel] of [
    ['#library', '.page.library'],
    ['#reader/t-moby-dick-42', '.book.scrolled'],
    ['#your-reading', '.cd-page'],
  ]) {
    await p.evaluate((h) => AX.go(h), hash);
    await p.waitForSelector(sel);
    const prevented = await p.evaluate((s) => {
      const target = document.querySelector(s) || document.body;
      const ev = new WheelEvent('wheel', { deltaY: -12, ctrlKey: true, bubbles: true, cancelable: true });
      target.dispatchEvent(ev);
      return ev.defaultPrevented;
    }, sel);
    ok(prevented, `ctrlKey pinch wheel is defaultPrevented on ${hash}`);
  }
});

await check('pinch zooms all five Graphs around the pointer without zooming the window, and sideways swipes do not zoom or go Back', async () => {
  const p = await t.page('#reader/t-moby-dick-42', { w: 1440, h: 900, init: keepsNothing });
  await p.evaluate(() => AX.go('#library'));
  await p.waitForSelector('.page.library');
  await p.evaluate(() => AX.go('#graph'));
  await p.waitForSelector('#graph-host.on[data-state="ready"]', { timeout: 25000 });

  const zoomMetric = (gid, v) => {
    if (gid === 'celestial') return v.s;
    if (gid === 'cloisonne' || gid === 'murmuration') return v.zoom;
    if (gid === 'pixelfield') return Math.exp(v.logZ);
    if (gid === 'planet') return 1 / v.D;
    return 0;
  };
  const posMoved = (gid, a, b) => {
    if (gid === 'celestial') return Math.hypot(a.F[0] - b.F[0], a.F[1] - b.F[1], a.F[2] - b.F[2]);
    if (gid === 'cloisonne') return Math.hypot(a.cx - b.cx, a.cy - b.cy);
    if (gid === 'murmuration' || gid === 'pixelfield') return Math.hypot(a.x - b.x, a.y - b.y);
    if (gid === 'planet') return Math.hypot(a.T[0] - b.T[0], a.T[1] - b.T[1], a.T[2] - b.T[2]);
    return 0;
  };

  for (const gid of ['celestial', 'cloisonne', 'murmuration', 'pixelfield', 'planet']) {
    await p.evaluate(async (id) => {
      const { chooseGraph } = await import('/ui/js/places/graph.js');
      chooseGraph(id);
      AX.render({ keepScroll: false });
    }, gid);
    await p.waitForFunction((id) => {
      const h = document.getElementById('graph-host');
      return h?.classList.contains('on') && h.dataset.graph === id && h.dataset.state === 'ready';
    }, gid, { timeout: 25000 });

    const res = await p.evaluate(async (id) => {
      const { graphHost } = await import('/ui/js/places/graph.js');
      const win = graphHost.win(id);
      const doc = win.document;
      const canvas = doc.querySelector('canvas#gl') || doc.querySelector('canvas');
      const r = canvas.getBoundingClientRect();
      const overscroll = getComputedStyle(doc.documentElement).overscrollBehaviorX;

      // Let the graph draw at least two frames so initial camera & scheduler settle on software WebGL.
      await new Promise((done) => win.requestAnimationFrame(() => win.requestAnimationFrame(done)));
      const v0 = win.graph.view();

      // 1. Horizontal-dominant two-finger swipe must not zoom or trigger Back.
      for (let i = 0; i < 4; i++) {
        canvas.dispatchEvent(new win.WheelEvent('wheel', {
          deltaX: 55, deltaY: 6, ctrlKey: false, clientX: r.width * 0.5, clientY: r.height * 0.5, bubbles: true, cancelable: true,
        }));
      }
      window.dispatchEvent(new CustomEvent('alexandria:nav', { detail: { dir: 'back', via: 'swipe' } }));
      await new Promise((done) => setTimeout(done, 160));
      const vAfterHoriz = win.graph.view();
      const hashAfterSwipe = location.hash;

      // 2. Pinch (ctrlKey + small macOS trackpad deltas) at off-center pointer zooms around the pointer and prevents default.
      const metric = (v) => (id === 'celestial' ? v.s : id === 'pixelfield' ? Math.exp(v.logZ) : id === 'planet' ? 1 / v.D : v.zoom);
      const waitZoom = async (target, limitMs = 12000) => {
        const deadline = performance.now() + limitMs;
        let cur = win.graph.view();
        let frames = 0;
        while ((frames < 4 || performance.now() < deadline) && metric(cur) < target) {
          await new Promise((done) => win.requestAnimationFrame(done));
          frames++;
          cur = win.graph.view();
        }
        return cur;
      };
      const px = r.width * 0.72, py = r.height * 0.34;
      let allPrevented = true;
      for (let i = 0; i < 6; i++) {
        const ev = new win.WheelEvent('wheel', {
          deltaY: -10, ctrlKey: true, clientX: px, clientY: py, bubbles: true, cancelable: true,
        });
        canvas.dispatchEvent(ev);
        if (!ev.defaultPrevented) allPrevented = false;
        await new Promise((done) => setTimeout(done, 16));
      }
      const vAfterPinch = await waitZoom(metric(v0) * 1.18);

      // 3. Pinch over a non-canvas overlay inside the graph iframe is also prevented and zooms the graph.
      const ovEv = new win.WheelEvent('wheel', {
        deltaY: -12, ctrlKey: true, clientX: px, clientY: py, bubbles: true, cancelable: true,
      });
      doc.body.dispatchEvent(ovEv);
      const vAfterOverlayPinch = await waitZoom(metric(vAfterPinch) * 1.03, 3000);

      return { overscroll, v0, vAfterHoriz, hashAfterSwipe, allPrevented, vAfterPinch, ovPrevented: ovEv.defaultPrevented, vAfterOverlayPinch };
    }, gid);

    equal(res.overscroll, 'none', `${gid}: iframe disables overscroll-behavior-x`);
    ok(res.hashAfterSwipe.startsWith('#graph'), `${gid}: swipe during wheel gesture stayed on Graph, got ${res.hashAfterSwipe}`);
    const z0 = zoomMetric(gid, res.v0), zH = zoomMetric(gid, res.vAfterHoriz), zP = zoomMetric(gid, res.vAfterPinch), zO = zoomMetric(gid, res.vAfterOverlayPinch);
    ok(Math.abs(zH - z0) / Math.max(1e-6, z0) < 0.03, `${gid}: horizontal trackpad swipe must not zoom (${z0} -> ${zH})`);
    ok(res.allPrevented, `${gid}: pinch wheel events call preventDefault`);
    ok(zP > z0 * 1.15, `${gid}: trackpad pinch zooms in responsively (${z0.toFixed(4)} -> ${zP.toFixed(4)})`);
    ok(posMoved(gid, res.v0, res.vAfterPinch) > 1e-4, `${gid}: off-center pinch shifts camera toward pointer`);
    ok(res.ovPrevented && zO >= zP, `${gid}: pinch over iframe overlay prevents window zoom and zooms graph (${zP.toFixed(4)} -> ${zO.toFixed(4)})`);
  }
});

await check('Library shelf restOnRows ignores horizontal-dominant trackpad swipes with small vertical drift', async () => {
  const p = await t.page('#reader/t-moby-dick-42', { w: 1440, h: 900, init: keepsNothing });
  const topAfter = await p.evaluate(async () => {
    const { restOnRows } = await import('/ui/js/shelf-plan.js');
    const el = document.createElement('div');
    el.style.cssText = 'position:fixed;left:0;top:0;width:400px;height:200px;overflow-y:auto;';
    el.innerHTML = '<div style="height:1200px"></div>';
    document.body.append(el);
    restOnRows(el, () => ({ scrolls: true, over: 0, rowH: 200 }));
    for (let i = 0; i < 6; i++) {
      el.dispatchEvent(new WheelEvent('wheel', { deltaX: 50, deltaY: 5, bubbles: true, cancelable: true }));
    }
    await new Promise((r) => setTimeout(r, 260));
    const top = el.scrollTop;
    el._rest?.abort();
    el.remove();
    return top;
  });
  equal(topAfter, 0, 'horizontal-dominant trackpad swipe must not snap the Library shelf down a row');
});

await t.finish();
