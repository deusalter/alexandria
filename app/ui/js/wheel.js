// Distinguishes trackpad pinch, discrete mouse-wheel notches, and smooth two-finger trackpad
// gestures in Chromium/Electron, with timing and gesture continuity as the secondary sign.
// Shared by turned-page Reader, Original PDF, Words, zoomed pictures, Export preview, and the Atlas.

export function makeWheelKind() {
  let lastAt = -1e4;
  let lastTrackpadAt = -1e4;
  let lastAbs = 0;
  let trackpad = false;

  const sameOrMultiple = (a, b) => {
    if (!b) return true;
    if (Math.abs(a - b) <= 0.5) return true;
    const hi = Math.max(a, b), lo = Math.min(a, b);
    if (lo < 20) return false;
    const q = hi / lo;
    return q <= 4 && Math.abs(q - Math.round(q)) <= 0.05;
  };

  return function wheelKind(e, now = performance.now()) {
    if (e.ctrlKey) return 'pinch';
    const gap = now - lastAt;
    if (gap >= 360) {
      trackpad = false;
      lastAbs = 0;
    }

    if (e.deltaMode !== 0) {
      lastAt = now;
      lastAbs = Math.abs(e.deltaY || e.deltaX || 0);
      trackpad = false;
      return 'wheel';
    }

    const dx = e.deltaX || 0;
    const dy = e.deltaY || 0;
    const wdx = typeof e.wheelDeltaX === 'number' ? e.wheelDeltaX : 0;
    const wdy = typeof e.wheelDeltaY === 'number' ? e.wheelDeltaY : 0;

    // Hardware Chromium wheelDelta always has the opposite sign of delta.
    // Blink's `new WheelEvent('wheel', { deltaY })` defaults wheelDeltaY to +deltaY (same sign).
    const hasWdy = dy !== 0 && wdy !== 0 && wdy * dy < 0;
    const hasWdx = dx !== 0 && wdx !== 0 && wdx * dx < 0;

    // Simultaneous X and Y motion is always a two-finger trackpad gesture.
    if (dx !== 0 && dy !== 0) {
      lastAt = now;
      lastAbs = Math.max(Math.abs(dx), Math.abs(dy));
      trackpad = true;
      lastTrackpadAt = now;
      return 'trackpad';
    }

    // Horizontal-only wheel: Shift+wheel on Windows/Linux converts vertical mouse notches to deltaX,
    // and tilt-wheels emit 120-unit wheelDeltaX notches. Plain two-finger horizontal swipes stay trackpad.
    const horiz = dx !== 0 && dy === 0;
    const delta = horiz ? dx : dy;
    const wd = horiz ? wdx : wdy;
    const hasWd = horiz ? hasWdx : hasWdy;
    const abs = Math.abs(delta);

    if (horiz && !e.shiftKey && !(hasWd && Math.abs(wd) % 120 === 0)) {
      lastAt = now;
      lastAbs = abs;
      trackpad = true;
      lastTrackpadAt = now;
      return 'trackpad';
    }

    let kind;
    if (hasWd) {
      const awd = Math.abs(wd);
      const notch120 = awd % 120 === 0;
      const padRatio = Math.abs(wd + 3 * delta) <= 3;
      const hiresNotch = !notch120 && !padRatio && awd >= 15 && awd % 15 === 0 && !trackpad;
      if (notch120 && !padRatio) {
        kind = 'wheel';
      } else if (padRatio && !notch120) {
        kind = 'trackpad';
      } else if (notch120 && padRatio) {
        // Exact overlap (delta = 40/80/120 with wheelDelta = -120/-240/-360):
        // trackpad gestures stay in a trackpad stream, arrive at display frame rate (<= 20 ms),
        // or vary by non-multiple deltas. Mouse notches repeat one step (or 2x/3x coalesced).
        kind = (trackpad && gap < 220) || gap <= 20 || !sameOrMultiple(abs, lastAbs) ? 'trackpad' : 'wheel';
      } else if (hiresNotch) {
        kind = 'wheel';
      } else {
        kind = (trackpad && gap < 220) || gap <= 20 || abs < 40 || !sameOrMultiple(abs, lastAbs) ? 'trackpad' : 'wheel';
      }
    } else {
      const recentPad = trackpad && (now - lastTrackpadAt < 260);
      kind = (recentPad || gap <= 20 || abs < 40 || !Number.isInteger(delta) || !sameOrMultiple(abs, lastAbs))
        ? 'trackpad'
        : 'wheel';
    }

    lastAt = now;
    lastAbs = abs;
    if (kind === 'trackpad') {
      trackpad = true;
      lastTrackpadAt = now;
    } else {
      trackpad = false;
    }
    return kind;
  };
}

/**
 * Turns one page per discrete mouse-wheel notch (whatever its pixel deltaY) and one page per
 * smooth trackpad gesture while keeping inertia tails locked until rest, reversal, or fresh push.
 */
export function makePageWheel({ threshold = 50, cooldown = 180, line = 32, page = 600 } = {}) {
  const kindOf = makeWheelKind();
  let rolled = 0;
  let hiresAcc = 0;
  let turnedAt = -1e4;
  let turnedDir = 0;
  let turnedByWheel = false;
  let lastWheelAt = -1e4;
  let lastDelta = 0;
  let padLocked = false;

  return {
    reset() {
      rolled = 0;
      hiresAcc = 0;
      padLocked = false;
      turnedByWheel = false;
      lastDelta = 0;
    },
    unit(e, linePx = line, pagePx = page) {
      return [1, linePx, pagePx][e.deltaMode] || 1;
    },
    step(e, delta, now = performance.now()) {
      if (!delta) return 0;
      const gap = now - lastWheelAt;
      const abs = Math.abs(delta);
      const dir = delta > 0 ? 1 : -1;
      const prevDir = lastDelta > 0 ? 1 : lastDelta < 0 ? -1 : 0;
      const reversed = prevDir !== 0 && dir !== prevDir;
      const kind = kindOf(e, now);

      if (kind === 'wheel') {
        lastWheelAt = now;
        lastDelta = delta;
        rolled = 0;
        padLocked = false;
        // Sub-120 high-resolution Windows free-spinning wheel ticks accumulate to one full 120-unit notch per page.
        if (e.deltaMode === 0) {
          const rawDx = e.deltaX || 0, rawDy = e.deltaY || 0;
          const horiz = Math.abs(rawDx) > Math.abs(rawDy);
          const rawD = horiz ? rawDx : rawDy;
          const rawW = horiz
            ? (typeof e.wheelDeltaX === 'number' ? e.wheelDeltaX : 0)
            : (typeof e.wheelDeltaY === 'number' ? e.wheelDeltaY : 0);
          const awd = rawD !== 0 && rawW !== 0 && rawW * rawD < 0 ? Math.abs(rawW) : 0;
          if (awd > 0 && awd < 120) {
            if (reversed || gap >= 260) hiresAcc = 0;
            hiresAcc += dir * awd;
            if (Math.abs(hiresAcc) >= 120) {
              const out = hiresAcc > 0 ? 1 : -1;
              hiresAcc -= out * 120;
              turnedAt = now;
              turnedDir = out;
              turnedByWheel = true;
              return out;
            }
            return 0;
          }
        }
        hiresAcc = 0;
        turnedAt = now;
        turnedDir = dir;
        turnedByWheel = true;
        return dir;
      }

      hiresAcc = 0;
      // If a fast flick's first frame looked like a single wheel step within the same gesture, lock its tail first.
      if (turnedByWheel && !padLocked && !reversed && dir === turnedDir && now - turnedAt < 360) {
        padLocked = true;
      }
      turnedByWheel = false;
      // Smooth trackpad gesture: a repaint stall inside a decaying tail stays locked; rest or fresh push unlocks.
      if (gap >= 360 || (gap >= 160 && (!padLocked || (Math.abs(lastDelta) <= 24 && abs >= Math.abs(lastDelta) * 1.4)))) {
        rolled = 0;
        padLocked = false;
        lastDelta = 0;
      }
      if (reversed) {
        rolled = 0;
        padLocked = false;
      }
      const freshPush = padLocked && !reversed && gap > 90 && abs > Math.abs(lastDelta) * 1.6 && abs >= 24;
      if (freshPush) {
        padLocked = false;
        rolled = 0;
      }
      lastWheelAt = now;
      lastDelta = delta;
      if (padLocked) return 0;
      rolled += delta;
      if (Math.abs(rolled) >= threshold && (dir !== turnedDir || now - turnedAt > cooldown)) {
        const out = rolled > 0 ? 1 : -1;
        rolled = 0;
        turnedAt = now;
        turnedDir = out;
        padLocked = true;
        return out;
      }
      return 0;
    },
  };
}

/**
 * Recognises a deliberate macOS two-finger sideways trackpad swipe for Back / Forward
 * without firing on vertical scroll wobble, discrete mouse-wheel clicks, or inertia tails.
 * Returns 'back' (deltaX < 0), 'forward' (deltaX > 0), or null.
 */
export function makeSwipeNav({ threshold = 90, cooldown = 320 } = {}) {
  const kindOf = makeWheelKind();
  let acc = 0;
  let lastAt = -1e4;
  let lastVertAt = -1e4;
  let lockedAt = -1e4;
  let lockedDir = 0;
  let lastDelta = 0;
  let locked = false;

  const reset = () => {
    acc = 0;
    locked = false;
    lockedDir = 0;
    lastDelta = 0;
  };

  return {
    reset,
    feed(e, now = performance.now()) {
      if (!e || e.defaultPrevented || e.ctrlKey || e.metaKey || e.altKey || e.shiftKey) {
        reset();
        return null;
      }
      const dx = e.deltaX || 0;
      const dy = e.deltaY || 0;
      const ax = Math.abs(dx);
      const ay = Math.abs(dy);
      const kind = kindOf(e, now);
      if (ay > ax * 1.1 && ay >= 1) {
        lastVertAt = now;
        acc = 0;
        lastAt = now;
        return null;
      }
      if (kind !== 'trackpad' || ax < 1 || ax <= ay * 2) return null;
      if (now - lastVertAt < 260) return null;

      const gap = now - lastAt;
      const dir = dx > 0 ? 1 : -1;
      const reversed = lockedDir !== 0 && dir !== lockedDir;

      if (gap >= 320 || (gap >= 160 && (!locked || (Math.abs(lastDelta) <= 20 && ax >= Math.abs(lastDelta) * 1.4)))) {
        acc = 0;
        locked = false;
        lockedDir = 0;
        lastDelta = 0;
      }
      if (reversed) {
        acc = 0;
        locked = false;
        lockedDir = 0;
      }
      const freshPush = locked && !reversed && gap > 90 && ax > Math.abs(lastDelta) * 1.6 && ax >= 20;
      if (freshPush) {
        locked = false;
        lockedDir = 0;
        acc = 0;
      }

      lastAt = now;
      lastDelta = dx;
      if (locked) return null;

      acc += dx;
      if (Math.abs(acc) >= threshold && (dir !== lockedDir || now - lockedAt > cooldown)) {
        const out = acc < 0 ? 'back' : 'forward';
        acc = 0;
        lockedAt = now;
        lockedDir = dir;
        locked = true;
        return out;
      }
      return null;
    },
  };
}
