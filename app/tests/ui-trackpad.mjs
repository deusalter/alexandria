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

  // Reverse two-finger horizontal swipe (deltaX < 0) turns one spread back and never navigates Back to Library.
  await p.waitForTimeout(420);
  const stayedBack = await p.evaluate(async () => {
    const sc = document.querySelector('.page-run');
    for (const dx of [-18, -28, -24, -14, -8, -4]) {
      sc.dispatchEvent(new WheelEvent('wheel', { deltaX: dx, deltaY: 0, bubbles: true, cancelable: true }));
      await new Promise((r) => setTimeout(r, 16));
    }
    window.dispatchEvent(new CustomEvent('alexandria:nav', { detail: { dir: 'back', via: 'swipe' } }));
    await new Promise((r) => setTimeout(r, 80));
    return location.hash;
  });
  ok(stayedBack.startsWith('#reader/'), 'reverse two-finger swipe must stay in Reader, got: ' + stayedBack);
  equal(await sheet(), start, 'reverse two-finger horizontal swipe turns exactly one spread back');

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
      const vAfterOverlayPinch = await waitZoom(metric(vAfterPinch) * 1.03, 5000);
      const diag = win.MURM?.cam ? { resting: win.graph.resting?.(), logZ: win.MURM.cam.logZ, targetLogZ: win.MURM.cam.targetLogZ, fly: !!win.MURM.cam.fly } : null;

      return { overscroll, v0, vAfterHoriz, hashAfterSwipe, allPrevented, vAfterPinch, ovPrevented: ovEv.defaultPrevented, vAfterOverlayPinch, diag };
    }, gid);

    equal(res.overscroll, 'none', `${gid}: iframe disables overscroll-behavior-x`);
    ok(res.hashAfterSwipe.startsWith('#graph'), `${gid}: swipe during wheel gesture stayed on Graph, got ${res.hashAfterSwipe}`);
    const z0 = zoomMetric(gid, res.v0), zH = zoomMetric(gid, res.vAfterHoriz), zP = zoomMetric(gid, res.vAfterPinch), zO = zoomMetric(gid, res.vAfterOverlayPinch);
    ok(Math.abs(zH - z0) / Math.max(1e-6, z0) < 0.03, `${gid}: horizontal trackpad swipe must not zoom (${z0} -> ${zH})`);
    ok(res.allPrevented, `${gid}: pinch wheel events call preventDefault`);
    ok(zP > z0 * 1.15, `${gid}: trackpad pinch zooms in responsively (${z0.toFixed(4)} -> ${zP.toFixed(4)}, diag=${JSON.stringify(res.diag)})`);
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

await check('Atlas (default graph): two-finger trackpad pans within bounds, mouse wheel zooms, pinch stops where fingers stop, and Retina stays sharp', async () => {
  const p = await t.page('#reader/t-moby-dick-42', { w: 1440, h: 900, init: keepsNothing });
  await p.evaluate(() => AX.go('#library'));
  await p.waitForSelector('.page.library');
  await p.evaluate(() => AX.go('#graph'));
  await p.waitForSelector('#graph-host.on[data-graph="atlas"][data-state="ready"]', { timeout: 25000 });

  const res = await p.evaluate(async () => {
    const { graphHost } = await import('/ui/js/places/graph.js');
    const win = graphHost.win('atlas');
    const doc = win.document;
    const canvas = doc.getElementById('gl');
    const names = doc.getElementById('names');
    const r = canvas.getBoundingClientRect();
    const overscroll = getComputedStyle(doc.documentElement).overscrollBehaviorX;

    await new Promise((done) => win.requestAnimationFrame(() => win.requestAnimationFrame(done)));
    const v0 = win.graph.view();

    // 1. Two-finger trackpad scroll moves the map without zooming, and sideways swipe does not navigate Back.
    for (let i = 0; i < 4; i++) {
      canvas.dispatchEvent(new win.WheelEvent('wheel', {
        deltaX: 48, deltaY: 24, wheelDeltaX: -144, wheelDeltaY: -72, ctrlKey: false,
        clientX: r.width * 0.5, clientY: r.height * 0.5, bubbles: true, cancelable: true,
      }));
    }
    window.dispatchEvent(new CustomEvent('alexandria:nav', { detail: { dir: 'back', via: 'swipe' } }));
    await new Promise((done) => setTimeout(done, 80));
    const vAfterPan = win.graph.view();
    const hashAfterPan = location.hash;

    // 2. Sustained inertia pan clamps inside bounds and never throws you off the map.
    for (let i = 0; i < 160; i++) {
      canvas.dispatchEvent(new win.WheelEvent('wheel', {
        deltaX: 140, deltaY: 90, wheelDeltaX: -420, wheelDeltaY: -270, ctrlKey: false,
        clientX: r.width * 0.5, clientY: r.height * 0.5, bubbles: true, cancelable: true,
      }));
    }
    const vClamp1 = win.graph.view();
    for (let i = 0; i < 60; i++) {
      canvas.dispatchEvent(new win.WheelEvent('wheel', {
        deltaX: 140, deltaY: 90, wheelDeltaX: -420, wheelDeltaY: -270, ctrlKey: false,
        clientX: r.width * 0.5, clientY: r.height * 0.5, bubbles: true, cancelable: true,
      }));
    }
    const vClamp2 = win.graph.view();

    // Reset to whole view before testing wheel zoom and pinch.
    graphHost.post({ type: 'graph.control', op: 'restore', view: v0 }, 'atlas');
    await new Promise((done) => setTimeout(done, 40));
    await new Promise((done) => win.requestAnimationFrame(() => win.requestAnimationFrame(done)));

    // 3. Mouse wheel notch (including non-50/60 deltaY = -67 with wheelDeltaY = 120) zooms nearer at the pointer.
    const px = r.width * 0.68, py = r.height * 0.36;
    canvas.dispatchEvent(new win.WheelEvent('wheel', {
      deltaX: 0, deltaY: -67, wheelDeltaX: 0, wheelDeltaY: 120, ctrlKey: false,
      clientX: px, clientY: py, bubbles: true, cancelable: true,
    }));
    await new Promise((done) => setTimeout(done, 240));
    const vAfterWheel = win.graph.view();

    // 4. Pinch zooms at the fingers and stops immediately where the fingers stop (zero coasting).
    graphHost.post({ type: 'graph.control', op: 'restore', view: v0 }, 'atlas');
    await new Promise((done) => setTimeout(done, 40));
    await new Promise((done) => win.requestAnimationFrame(() => win.requestAnimationFrame(done)));
    let allPrevented = true;
    for (let i = 0; i < 6; i++) {
      const ev = new win.WheelEvent('wheel', {
        deltaY: -10, wheelDeltaY: 30, ctrlKey: true, clientX: px, clientY: py, bubbles: true, cancelable: true,
      });
      canvas.dispatchEvent(ev);
      if (!ev.defaultPrevented) allPrevented = false;
    }
    const vPinchImmediate = win.graph.view();
    // Pick a node currently on screen and confirm its screen position does not keep coasting after pinch stops.
    let tracked = -1, pPinchImmediate = null;
    for (let i = 0; i < 200; i++) {
      const pt = win.graph.at(i);
      if (pt) { tracked = i; pPinchImmediate = pt; break; }
    }
    await new Promise((done) => setTimeout(done, 250));
    const vPinchAfterWait = win.graph.view();
    const pPinchAfterWait = tracked >= 0 ? win.graph.at(tracked) : null;

    // 5. Pinch over a non-canvas overlay inside the Atlas iframe also zooms directly and calls preventDefault.
    const ovEv = new win.WheelEvent('wheel', {
      deltaY: -12, wheelDeltaY: 36, ctrlKey: true, clientX: px, clientY: py, bubbles: true, cancelable: true,
    });
    doc.body.dispatchEvent(ovEv);
    const vOverlayPinch = win.graph.view();

    // 6. Backing store stays sharp (full grain = 1 after pan and pinch).
    const gl = canvas.getContext('webgl2');
    const renderer = String(gl?.getParameter(gl.getExtension('WEBGL_debug_renderer_info')?.UNMASKED_RENDERER_WEBGL ?? gl.RENDERER) || '');
    const software = /swiftshader|software|basic render/i.test(renderer);
    const expectedDpr = software ? 1 : Math.min(win.devicePixelRatio || 1, 2);
    const backing = {
      w: win.innerWidth, h: win.innerHeight, expectedDpr,
      cw: canvas.width, ch: canvas.height, nw: names.width, nh: names.height,
    };

    return {
      overscroll, v0, vAfterPan, hashAfterPan, vClamp1, vClamp2, vAfterWheel,
      allPrevented, vPinchImmediate, vPinchAfterWait, pPinchImmediate, pPinchAfterWait,
      ovPrevented: ovEv.defaultPrevented, vOverlayPinch, backing,
    };
  });

  equal(res.overscroll, 'none', 'atlas: iframe disables overscroll-behavior-x');
  ok(res.hashAfterPan.startsWith('#graph'), `atlas: sideways pan stayed on Graph, got ${res.hashAfterPan}`);
  ok(Math.abs(res.vAfterPan.k - res.v0.k) < 1e-6, `atlas: two-finger trackpad scroll must not zoom (${res.v0.k} -> ${res.vAfterPan.k})`);
  ok(res.vAfterPan.x > res.v0.x + 10 && res.vAfterPan.y > res.v0.y + 5, `atlas: two-finger trackpad scroll pans the map: ${JSON.stringify({ v0: res.v0, vAfterPan: res.vAfterPan })}`);
  ok(Math.abs(res.vClamp2.x - res.vClamp1.x) < 1e-4 && Math.abs(res.vClamp2.y - res.vClamp1.y) < 1e-4, `atlas: sustained inertia stays clamped inside map bounds: ${JSON.stringify({ vClamp1: res.vClamp1, vClamp2: res.vClamp2 })}`);
  ok(res.vAfterWheel.k > res.v0.k * 1.08, `atlas: mouse wheel notch zooms nearer (${res.v0.k.toFixed(4)} -> ${res.vAfterWheel.k.toFixed(4)})`);
  ok(res.allPrevented, 'atlas: pinch calls preventDefault');
  ok(res.vPinchImmediate.k > res.v0.k * 1.25, `atlas: pinch zooms responsively (${res.v0.k.toFixed(4)} -> ${res.vPinchImmediate.k.toFixed(4)})`);
  ok(Math.hypot(res.vPinchImmediate.x - res.v0.x, res.vPinchImmediate.y - res.v0.y) > 1e-3, 'atlas: off-center pinch anchors toward fingers');
  ok(Math.abs(res.vPinchAfterWait.k - res.vPinchImmediate.k) < 1e-6 && Math.abs(res.vPinchAfterWait.x - res.vPinchImmediate.x) < 1e-6 && Math.abs(res.vPinchAfterWait.y - res.vPinchImmediate.y) < 1e-6, `atlas: pinch stops immediately where fingers stop: ${JSON.stringify({ imm: res.vPinchImmediate, later: res.vPinchAfterWait })}`);
  if (res.pPinchImmediate && res.pPinchAfterWait) {
    ok(Math.hypot(res.pPinchAfterWait[0] - res.pPinchImmediate[0], res.pPinchAfterWait[1] - res.pPinchImmediate[1]) < 4, `atlas: rendered camera does not coast after pinch stops: ${JSON.stringify({ imm: res.pPinchImmediate, later: res.pPinchAfterWait })}`);
  }
  ok(res.ovPrevented && res.vOverlayPinch.k > res.vPinchAfterWait.k * 1.05, `atlas: pinch over overlay zooms directly (${res.vPinchAfterWait.k.toFixed(4)} -> ${res.vOverlayPinch.k.toFixed(4)})`);
  equal(res.backing.cw, Math.round(res.backing.w * res.backing.expectedDpr), `atlas: WebGL canvas stays at full grain/DPR: ${JSON.stringify(res.backing)}`);
  equal(res.backing.nw, Math.round(res.backing.w * res.backing.expectedDpr), `atlas: names canvas stays at full DPR: ${JSON.stringify(res.backing)}`);
});

await check('pictures (plate.js) pinch-zoom around pointer over image and footer, and two-finger pan when zoomed', async () => {
  const p = await t.page('#reader/t-moby-dick-42', { w: 1440, h: 900, init: keepsNothing });
  const res = await p.evaluate(async () => {
    const { makePlate } = await import('/ui/reader/plate.js');
    const host = document.createElement('div');
    host.style.cssText = 'position:fixed;inset:0;z-index:90;';
    document.body.append(host);
    const img = document.createElement('img');
    img.src = 'data:image/svg+xml,' + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="800" height="600"><rect width="800" height="600" fill="#888"/></svg>');
    img.width = 400; img.height = 300;
    img.dataset.drawn = '';
    document.body.append(img);
    await img.decode().catch(() => {});
    const plate = makePlate({ host, scale: () => 1, onClose: () => {} });
    plate.show(img, { said: 'Test engraving' });
    await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
    const pic = host.querySelector('.near-pic');
    const stage = host.querySelector('.near-stage');
    const foot = host.querySelector('.near-foot');
    const parseT = () => {
      const m = /translate\(([^p]+)px,\s*([^p]+)px\)\s*scale\(([^)]+)\)/.exec(pic.style.transform || '');
      return m ? { x: parseFloat(m[1]), y: parseFloat(m[2]), k: parseFloat(m[3]) } : null;
    };
    const t0 = parseT();
    const sr = stage.getBoundingClientRect();
    let prevented = true;
    for (let i = 0; i < 6; i++) {
      const ev = new WheelEvent('wheel', { deltaY: -12, ctrlKey: true, clientX: sr.left + sr.width * 0.7, clientY: sr.top + sr.height * 0.3, bubbles: true, cancelable: true });
      stage.dispatchEvent(ev);
      if (!ev.defaultPrevented) prevented = false;
    }
    const t1 = parseT();
    const footEv = new WheelEvent('wheel', { deltaY: -15, ctrlKey: true, clientX: sr.left + sr.width * 0.5, clientY: sr.bottom + 10, bubbles: true, cancelable: true });
    foot.dispatchEvent(footEv);
    const t2 = parseT();
    // Two-finger pan while zoomed moves x/y without changing scale.
    stage.dispatchEvent(new WheelEvent('wheel', { deltaX: 30, deltaY: 20, ctrlKey: false, bubbles: true, cancelable: true }));
    const t3 = parseT();
    plate.destroy();
    host.remove();
    img.remove();
    return { t0, t1, t2, t3, prevented, footPrevented: footEv.defaultPrevented };
  });
  ok(res.prevented && res.footPrevented, `picture pinch calls preventDefault on stage and footer: ${JSON.stringify(res)}`);
  ok(res.t1.k > res.t0.k * 1.6, `picture pinch zooms responsively (${res.t0?.k} -> ${res.t1?.k})`);
  ok(res.t2.k > res.t1.k * 1.08, `pinch over picture footer still zooms picture (${res.t1?.k} -> ${res.t2?.k})`);
  ok(res.t3.x !== res.t2.x || res.t3.y !== res.t2.y, `two-finger pan moves zoomed picture: ${JSON.stringify({ t2: res.t2, t3: res.t3 })}`);
});

await check('Original PDF horizontal two-finger swipe turns one page without inertia double-turn and pinch zooms', async () => {
  const p = await t.page('#reader/t-moby-dick-42', { w: 1440, h: 900, init: keepsNothing });
  const res = await p.evaluate(async () => {
    const { makeOriginal } = await import('/ui/reader/original.js');
    const host = document.createElement('div');
    host.style.cssText = 'position:fixed;inset:0;width:900px;height:700px;';
    document.body.append(host);
    const pages = [];
    const fakePdf = {
      numPages: 5,
      async getPage() {
        return {
          getViewport: ({ scale }) => ({ width: 400 * scale, height: 550 * scale }),
          render: () => ({ promise: Promise.resolve(), cancel() {} }),
          cleanup() {},
        };
      },
    };
    const orig = makeOriginal({
      host,
      file: { scan: false, count: 5, bring: () => Promise.resolve({ promise: Promise.resolve(fakePdf) }), save() {} },
      page: 1,
      scale: () => 1,
      label: (n) => String(n),
      onPage: (n) => pages.push(n),
      onOpen() {},
      onClose() {},
    });
    orig.show(1);
    await new Promise((r) => setTimeout(r, 80));
    const stage = host.querySelector('.orig-stage');
    const foot = host.querySelector('.orig-foot');
    // Horizontal two-finger swipe with inertia tail turns exactly one page (1 -> 2).
    for (const dx of [22, 36, 30, 18, 12, 8, 5, 3, 2, 1]) {
      stage.dispatchEvent(new WheelEvent('wheel', { deltaX: dx, deltaY: 0, bubbles: true, cancelable: true }));
      await new Promise((r) => setTimeout(r, 16));
    }
    const afterSwipe = pages.slice();
    // Pinch over footer zooms the PDF page too.
    const fitBefore = host.querySelector('.orig-fit').hidden;
    let pinchPrev = true;
    for (let i = 0; i < 4; i++) {
      const ev = new WheelEvent('wheel', { deltaY: -10, ctrlKey: true, bubbles: true, cancelable: true });
      foot.dispatchEvent(ev);
      if (!ev.defaultPrevented) pinchPrev = false;
    }
    await new Promise((r) => setTimeout(r, 40));
    const fitAfter = host.querySelector('.orig-fit').hidden;
    orig.destroy();
    host.remove();
    return { afterSwipe, fitBefore, fitAfter, pinchPrev };
  });
  equal(res.afterSwipe, [2], `Original PDF horizontal two-finger swipe turns one page without inertia double-turn: ${JSON.stringify(res)}`);
  ok(res.pinchPrev && res.fitBefore === true && res.fitAfter === false, `Original PDF pinch over footer zooms page: ${JSON.stringify(res)}`);
});

await t.finish();
