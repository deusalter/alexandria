// Distinguishes trackpad pinch, discrete mouse-wheel notches, and smooth two-finger trackpad
// gestures in Chromium/Electron, with timing and gesture continuity as the secondary sign.
// Shared by turned-page Reader, Original PDF, Words, zoomed pictures, Export preview, and the Atlas.

export function makeWheelKind() {
  let lastAt = -1e4;
  let lastTrackpadAt = -1e4;
  let lastAbsY = 0;
  let trackpad = false;

  return function wheelKind(e, now = performance.now()) {
    if (e.ctrlKey) return 'pinch';
    const gap = now - lastAt;
    if (gap >= 360) {
      trackpad = false;
      lastAbsY = 0;
    }

    if (e.deltaMode !== 0) {
      lastAt = now;
      lastAbsY = Math.abs(e.deltaY || 0);
      trackpad = false;
      return 'wheel';
    }

    const dx = e.deltaX || 0;
    const dy = e.deltaY || 0;
    const absY = Math.abs(dy);
    const wdx = typeof e.wheelDeltaX === 'number' ? e.wheelDeltaX : 0;
    const wdy = typeof e.wheelDeltaY === 'number' ? e.wheelDeltaY : 0;

    // Hardware Chromium wheelDelta always has the opposite sign of delta.
    // Blink's `new WheelEvent('wheel', { deltaY })` defaults wheelDeltaY to +deltaY (same sign).
    const hasWdy = dy !== 0 && wdy !== 0 && wdy * dy < 0;
    const hasWdx = dx !== 0 && wdx !== 0 && wdx * dx < 0;

    if (dx !== 0) {
      const horizNotch = dy === 0 && hasWdx && Math.abs(wdx) % 120 === 0 && Math.abs(wdx + 3 * dx) > 3;
      lastAt = now;
      lastAbsY = absY;
      if (horizNotch) {
        trackpad = false;
        return 'wheel';
      }
      trackpad = true;
      lastTrackpadAt = now;
      return 'trackpad';
    }

    let kind;
    if (hasWdy) {
      const notch120 = Math.abs(wdy) % 120 === 0;
      const padRatio = Math.abs(wdy + 3 * dy) <= 3;
      if (notch120 && !padRatio) {
        kind = 'wheel';
      } else if (padRatio && !notch120) {
        kind = 'trackpad';
      } else if (notch120 && padRatio) {
        // Exact overlap (deltaY = 40/80/120 with wheelDeltaY = -120/-240/-360): timing and delta stability decide.
        kind = (trackpad && gap < 220) || gap < 120 || (lastAbsY > 0 && absY !== lastAbsY) ? 'trackpad' : 'wheel';
      } else {
        kind = (trackpad && gap < 220) || gap < 120 || absY < 40 ? 'trackpad' : 'wheel';
      }
    } else {
      const recentPad = trackpad && (now - lastTrackpadAt < 260);
      kind = (recentPad || gap < 120 || absY < 40 || !Number.isInteger(dy) || (lastAbsY > 0 && absY !== lastAbsY))
        ? 'trackpad'
        : 'wheel';
    }

    lastAt = now;
    lastAbsY = absY;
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
  let turnedAt = -1e4;
  let turnedDir = 0;
  let turnedByWheel = false;
  let lastWheelAt = -1e4;
  let lastDelta = 0;
  let padLocked = false;

  return {
    reset() {
      rolled = 0;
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
        turnedAt = now;
        turnedDir = dir;
        turnedByWheel = true;
        return dir;
      }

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
