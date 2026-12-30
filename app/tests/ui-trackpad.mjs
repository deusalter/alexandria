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

await t.finish();
