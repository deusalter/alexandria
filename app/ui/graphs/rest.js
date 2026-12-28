/**
 * Shared rest & frame scheduler for the five Alexandria WebGL graphs.
 *
 * How a graph uses it:
 *   import { createRest } from '../../rest.js';
 *
 *   const rest = createRest({
 *     busy: () => boolean,     // true while camera, easing, arrangements, years, ambient, pointer, or async readbacks are active
 *     hasDecor: () => boolean, // optional: true when decorative motion is enabled (default true)
 *     keepWind: () => boolean, // optional: true while ambient mode runs so decorative motion stays at full speed
 *     onResize: () => void,    // optional: called when viewport dimensions change (including after unhiding)
 *     onShow: () => void,      // optional: called right before drawing after unhiding
 *     onHide: () => void,      // optional: called when nobody can see the graph any more; no frame is drawn until onShow
 *     travels: () => boolean,  // optional: true while the camera moves so fast (FAST pixels a second) that nobody sees the grain
 *     onGrain: (k) => void,    // optional: called right before drawing when it is to be drawn with k times the pixels each way
 *                              // (0.5 to 1; pace.js). At rest k is always 1.
 *   });
 *
 *   rest.loop((now, dt, wind) => {
 *     // Advance real transitions and camera with dt.
 *     // Advance decorative motion (birds, sky turn, glints, clouds, light drift) with dt * wind.
 *     // wind eases smoothly 1 -> 0 after calm seconds (default 20 s) and 0 -> 1 on wake without jumps.
 *   });
 *
 * Call rest.wake() when input or an external message should wake decorative motion too.
 * Call rest.nudge() when an internal async event (fonts loaded, timeout expired, readback ready) needs a redraw
 * without restarting the 20 s decorative countdown.
 * Support { type: 'graph.control', op: 'sleep', on: true|false } by calling rest.setSleeping(!!m.on).
 *
 * Query parameter ?calm=<seconds> overrides the 20 s calm window (for tests).
 */

import { createPace } from './pace.js';
import { onGone } from './live.js';

export const FAST = 60;
const DEFAULT_CALM_SEC = 20;
const SETTLES_MS = 160; // after the camera stops, before the picture is drawn finely again

function parseCalmSeconds() {
  try {
    const q = new URLSearchParams(location.search).get('calm');
    if (q !== null && q !== '') {
      const v = Number(q);
      if (Number.isFinite(v) && v >= 0) return v;
    }
  } catch (_) {}
  return DEFAULT_CALM_SEC;
}

function checkFrameElementHidden() {
  try {
    const fe = window.frameElement;
    if (!fe) return false;
    if (fe.hidden) return true;
    const pWin = fe.ownerDocument && fe.ownerDocument.defaultView;
    if (pWin) {
      const cs = pWin.getComputedStyle(fe);
      if (cs.display === 'none' || cs.visibility === 'hidden' || cs.visibility === 'collapse') return true;
    }
    const r = fe.getBoundingClientRect();
    if (r.width <= 0 || r.height <= 0) return true;
  } catch (_) {
    // Cross-origin frame: rely on document.hidden, IntersectionObserver, size, and sleep message.
  }
  return false;
}

export function createRest(opts = {}) {
  const calmSec = opts.calm != null ? Math.max(0, Number(opts.calm) || 0) : parseCalmSeconds();
  // 2 s wind-down and 1 s wind-up at the default 20 s calm window; scaled proportionally when shortened via ?calm=
  const windDownSec = calmSec >= 4 ? 2.0 : Math.min(2.0, calmSec * 0.25);
  const windUpSec = calmSec >= 4 ? 1.0 : Math.min(1.0, Math.max(0.15, calmSec * 0.2));

  const busyFn = typeof opts.busy === 'function' ? opts.busy : () => false;
  const hasDecorFn = typeof opts.hasDecor === 'function' ? opts.hasDecor : () => true;
  const keepWindFn = typeof opts.keepWind === 'function' ? opts.keepWind : () => false;
  const onResizeFn = typeof opts.onResize === 'function' ? opts.onResize : null;
  const onShowFn = typeof opts.onShow === 'function' ? opts.onShow : null;
  const onHideFn = typeof opts.onHide === 'function' ? opts.onHide : null;
  const travelsFn = typeof opts.travels === 'function' ? opts.travels : () => false;
  const onGrainFn = typeof opts.onGrain === 'function' ? opts.onGrain : null;
  const pace = onGrainFn && createPace();
  let grain = 1, travelledAt = -Infinity, pressed = null;   // pressed: where the pointer went down, until it moves: a click is no journey

  const reducedMQ = typeof window.matchMedia === 'function'
    ? window.matchMedia('(prefers-reduced-motion: reduce)')
    : null;
  let reduced = !!(reducedMQ && reducedMQ.matches);

  let frameFn = null;
  let rafId = 0;
  let inTick = false;
  let stopped = false;
  let lastNow = 0;
  let needDraw = false;
  let seen = []; // waiting for the next picture to be drawn
  let lastWakeAt = performance.now();
  let windRaw = (!reduced && calmSec > 0) ? 1 : 0;
  let windEased = windRaw;

  let docHidden = !!document.hidden;
  let sleepHidden = false;
  let ioHidden = false;
  let frameHidden = checkFrameElementHidden();
  let sizeHidden = window.innerWidth <= 0 || window.innerHeight <= 0;
  let wasHidden = docHidden || sleepHidden || ioHidden || frameHidden || sizeHidden;

  let lastW = window.innerWidth;
  let lastH = window.innerHeight;
  let lastDpr = window.devicePixelRatio || 1;
  let resizedWhileHidden = false;

  const isHidden = () => docHidden || sleepHidden || ioHidden || frameHidden || sizeHidden;

  function schedule() {
    if (stopped || !frameFn || rafId || inTick || isHidden()) return;
    rafId = requestAnimationFrame(tick);
  }

  function stopNow() {
    if (rafId) {
      cancelAnimationFrame(rafId);
      rafId = 0;
    }
    lastNow = 0;
  }

  function checkSizeAndResize() {
    const w = window.innerWidth;
    const h = window.innerHeight;
    const d = window.devicePixelRatio || 1;
    if (w <= 0 || h <= 0) return false;
    if (resizedWhileHidden || w !== lastW || h !== lastH || d !== lastDpr) {
      lastW = w;
      lastH = h;
      lastDpr = d;
      resizedWhileHidden = false;
      if (onResizeFn) onResizeFn();
      return true;
    }
    return false;
  }

  function syncHidden() {
    if (stopped) { stopNow(); return; }
    docHidden = !!document.hidden;
    frameHidden = checkFrameElementHidden();
    sizeHidden = window.innerWidth <= 0 || window.innerHeight <= 0;
    const nowHidden = isHidden();
    if (nowHidden) {
      const left = !wasHidden;
      wasHidden = true;
      stopNow();
      if (left && onHideFn) onHideFn();
      return;
    }
    if (wasHidden) {
      wasHidden = false;
      lastNow = 0;
      checkSizeAndResize();
      if (onShowFn) onShowFn();
      needDraw = true;
      if (!reduced && calmSec > 0) lastWakeAt = performance.now();
      schedule();
    }
  }

  function wake() {
    if (stopped) return;
    lastWakeAt = performance.now();
    needDraw = true;
    schedule();
  }

  function nudge() {
    if (stopped) return;
    needDraw = true;
    schedule();
  }

  function tick(now) {
    rafId = 0;
    if (stopped || isHidden()) {
      syncHidden();
      return;
    }
    const dt = lastNow > 0 ? Math.min(0.05, Math.max(0.0005, (now - lastNow) / 1000)) : 1 / 60;
    // Decorative motion winds down by the clock, however long a frame takes, so a slow machine rests on time.
    const real = lastNow > 0 ? Math.min(1, Math.max(0.0005, (now - lastNow) / 1000)) : 1 / 60;
    lastNow = now;

    const decorOn = !reduced && !!hasDecorFn();
    const stayAwake = !!keepWindFn();
    const inCalmWindow = calmSec > 0 && (now - lastWakeAt) < calmSec * 1000;

    if (!decorOn) {
      windRaw = 0;
    } else if (stayAwake || inCalmWindow) {
      windRaw = windUpSec > 0 ? Math.min(1, windRaw + real / windUpSec) : 1;
    } else {
      windRaw = windDownSec > 0 ? Math.max(0, windRaw - real / windDownSec) : 0;
    }
    windEased = windRaw * windRaw * (3 - 2 * windRaw);

    needDraw = false;
    if (pace) {
      if (!pressed && travelsFn()) travelledAt = now;
      const how = now - travelledAt < SETTLES_MS ? 'travels' : windRaw > 0 ? 'drifts' : 'still';
      pace.took(real * 1000, how, now);
      if (pace.grain(how) !== grain) onGrainFn((grain = pace.grain(how)));
    }
    inTick = true;
    try {
      if (frameFn) frameFn(now, dt, windEased, real);
      if (grain === 1) for (const fn of seen.splice(0)) fn();
    } finally {
      inTick = false;
    }

    if (isHidden()) {
      syncHidden();
      return;
    }

    const wantBusy = !!busyFn();
    const wantDecor = decorOn && (stayAwake || inCalmWindow || windRaw > 0);
    if (wantBusy || wantDecor || needDraw || grain !== 1 || seen.length) {
      schedule();
    } else {
      lastNow = 0;
    }
  }

  // Wake on user input over the graph
  const wakeEvents = ['pointermove', 'pointerdown', 'pointerup', 'wheel', 'keydown', 'keyup', 'touchstart', 'touchmove', 'focus'];
  for (const ev of wakeEvents) {
    window.addEventListener(ev, wake, { passive: true, capture: true });
  }

  const passive = { passive: true, capture: true };
  window.addEventListener('pointerdown', (e) => { pressed = [e.clientX, e.clientY]; }, passive);
  window.addEventListener('pointermove', (e) => { if (pressed && Math.hypot(e.clientX - pressed[0], e.clientY - pressed[1]) > 3) pressed = null; }, passive);
  for (const ev of ['pointerup', 'pointercancel', 'blur']) window.addEventListener(ev, () => { pressed = null; }, passive);

  // Wake on parent/window messages (except sleep: true)
  window.addEventListener('message', (ev) => {
    const m = ev.data;
    if (m && typeof m === 'object' && m.type === 'graph.control' && m.op === 'sleep' && m.on) return;
    wake();
  }, { capture: true });

  // Visibility & hidden detection
  document.addEventListener('visibilitychange', syncHidden);

  window.addEventListener('resize', () => {
    sizeHidden = window.innerWidth <= 0 || window.innerHeight <= 0;
    if (isHidden()) {
      resizedWhileHidden = true;
      syncHidden();
      return;
    }
    checkSizeAndResize();
    nudge();
  });

  const cleanups = [];

  if (typeof ResizeObserver === 'function') {
    try {
      const ro = new ResizeObserver(() => {
        sizeHidden = window.innerWidth <= 0 || window.innerHeight <= 0;
        if (isHidden()) {
          resizedWhileHidden = true;
          syncHidden();
        } else if (wasHidden) {
          syncHidden();
        } else if (checkSizeAndResize()) {
          nudge();
        }
      });
      ro.observe(document.documentElement);
      cleanups.push(() => ro.disconnect());
    } catch (_) {}
  }

  if (typeof IntersectionObserver === 'function') {
    try {
      const io = new IntersectionObserver((entries) => {
        const e = entries[entries.length - 1];
        if (!e) return;
        ioHidden = !e.isIntersecting || e.intersectionRect.width <= 0 || e.intersectionRect.height <= 0;
        syncHidden();
      }, { threshold: 0 });
      io.observe(document.documentElement);
      cleanups.push(() => io.disconnect());
    } catch (_) {}
  }

  // Observe same-origin iframe and its ancestors for hidden/class/style changes (e.g. #graph-host toggling .on or frame.hidden)
  try {
    const fe = window.frameElement;
    if (fe && typeof MutationObserver === 'function') {
      const mo = new MutationObserver(syncHidden);
      let cur = fe;
      while (cur && cur.nodeType === 1) {
        mo.observe(cur, { attributes: true, attributeFilter: ['hidden', 'class', 'style'] });
        cur = cur.parentElement;
      }
      cleanups.push(() => mo.disconnect());
      const pWin = fe.ownerDocument && fe.ownerDocument.defaultView;
      if (pWin) {
        const onParentResize = () => {
          if (isHidden()) resizedWhileHidden = true;
          syncHidden();
        };
        pWin.addEventListener('resize', onParentResize, { passive: true });
        cleanups.push(() => {
          try { pWin.removeEventListener('resize', onParentResize); } catch (_) {}
        });
      }
    }
  } catch (_) {}

  function stopForever() {
    if (stopped) return;
    stopped = true;
    stopNow();
    for (const fn of cleanups) { try { fn(); } catch (_) {} }
    cleanups.length = 0;
  }
  onGone(stopForever);
  window.addEventListener('pagehide', stopForever);

  if (reducedMQ && reducedMQ.addEventListener) {
    reducedMQ.addEventListener('change', (e) => {
      reduced = !!e.matches;
      if (reduced) {
        windRaw = 0;
        windEased = 0;
      }
      nudge();
    });
  }

  // Redraw when fonts finish loading
  if (document.fonts) {
    if (document.fonts.ready) document.fonts.ready.then(nudge);
    if (document.fonts.addEventListener) document.fonts.addEventListener('loadingdone', nudge);
  }

  return {
    calmSeconds: calmSec,
    loop(fn) {
      if (stopped) return;
      frameFn = fn;
      lastWakeAt = performance.now();
      windRaw = (!reduced && calmSec > 0) ? 1 : 0;
      windEased = windRaw;
      needDraw = true;
      syncHidden();
      schedule();
    },
    wake,
    nudge,
    /** Calls fn when the next picture has been drawn in full, while its pixels can still be read. */
    after(fn) {
      seen.push(fn);
      nudge();
    },
    setSleeping(on) {
      sleepHidden = !!on;
      syncHidden();
    },
    isHidden,
    isResting: () => !rafId && !isHidden(),
    wind: () => windEased,
    reduced: () => reduced,
  };
}
