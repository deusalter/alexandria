import path from 'node:path';
import { atomicWriteJson, ensureDir, readJsonIfExists } from '../server/fs-atomic.mjs';

const STATE_FILENAME = 'window-state.json';
export const DEFAULT_WINDOW_WIDTH = 1440;
export const DEFAULT_WINDOW_HEIGHT = 920;
export const MIN_WINDOW_WIDTH = 960;
export const MIN_WINDOW_HEIGHT = 640;

const MIN_VISIBLE_WIDTH = 120;
const MIN_VISIBLE_TITLE_HEIGHT = 40;
const MIN_REACHABLE_TITLE_WIDTH = 120;
const MIN_REACHABLE_TITLE_HEIGHT = 24;
const TITLE_BAND_HEIGHT = 48;

function isFiniteNumber(v) {
  return typeof v === 'number' && Number.isFinite(v);
}

function normalizeWorkArea(display) {
  const wa = (display && (display.workArea || display.bounds)) || {};
  return {
    x: isFiniteNumber(wa.x) ? Math.round(wa.x) : 0,
    y: isFiniteNumber(wa.y) ? Math.round(wa.y) : 0,
    width: isFiniteNumber(wa.width) && wa.width > 0 ? Math.round(wa.width) : 1440,
    height: isFiniteNumber(wa.height) && wa.height > 0 ? Math.round(wa.height) : 900,
  };
}

function intersectionArea(a, b) {
  const left = Math.max(a.x, b.x);
  const right = Math.min(a.x + a.width, b.x + b.width);
  const top = Math.max(a.y, b.y);
  const bottom = Math.min(a.y + a.height, b.y + b.height);
  if (right <= left || bottom <= top) return { width: 0, height: 0, area: 0 };
  const width = right - left;
  const height = bottom - top;
  return { width, height, area: width * height };
}

function clampToWorkArea(rect, wa, minW = MIN_WINDOW_WIDTH, minH = MIN_WINDOW_HEIGHT) {
  const maxW = Math.max(320, wa.width);
  const maxH = Math.max(240, wa.height);
  const width = Math.min(Math.max(Math.min(minW, maxW), Math.round(rect.width)), maxW);
  const height = Math.min(Math.max(Math.min(minH, maxH), Math.round(rect.height)), maxH);
  const minX = wa.x;
  const maxX = wa.x + wa.width - width;
  const minY = wa.y;
  const maxY = wa.y + wa.height - height;
  const x = Math.min(Math.max(Math.round(rect.x), minX), Math.max(minX, maxX));
  const y = Math.min(Math.max(Math.round(rect.y), minY), Math.max(minY, maxY));
  return { x, y, width, height };
}

function centerInWorkArea(width, height, wa, minW = MIN_WINDOW_WIDTH, minH = MIN_WINDOW_HEIGHT) {
  const maxW = Math.max(320, wa.width);
  const maxH = Math.max(240, wa.height);
  const w = Math.min(Math.max(Math.min(minW, maxW), Math.round(width)), maxW);
  const h = Math.min(Math.max(Math.min(minH, maxH), Math.round(height)), maxH);
  return {
    x: Math.round(wa.x + (wa.width - w) / 2),
    y: Math.round(wa.y + (wa.height - h) / 2),
    width: w,
    height: h,
  };
}

/**
 * Resolve saved window state against currently connected displays.
 * Guarantees the window opens on a visible monitor with its title bar reachable.
 */
export function resolveWindowBounds(saved, displays = [], primaryDisplay = null, { minWidth = MIN_WINDOW_WIDTH, minHeight = MIN_WINDOW_HEIGHT } = {}) {
  const allDisplays = Array.isArray(displays) && displays.length ? displays : primaryDisplay ? [primaryDisplay] : [{}];
  const primary = normalizeWorkArea(primaryDisplay || allDisplays[0]);

  const rawWidth = saved && isFiniteNumber(saved.width) ? saved.width : DEFAULT_WINDOW_WIDTH;
  const rawHeight = saved && isFiniteNumber(saved.height) ? saved.height : DEFAULT_WINDOW_HEIGHT;
  const hasPos = saved && isFiniteNumber(saved.x) && isFiniteNumber(saved.y);
  const isMaximized = Boolean(saved && saved.isMaximized);
  const isFullScreen = Boolean(saved && saved.isFullScreen);

  if (!hasPos) {
    return {
      ...centerInWorkArea(rawWidth, rawHeight, primary, minWidth, minHeight),
      isMaximized,
      isFullScreen,
    };
  }

  const candidate = {
    x: Math.round(saved.x),
    y: Math.round(saved.y),
    width: Math.max(minWidth, Math.round(rawWidth)),
    height: Math.max(minHeight, Math.round(rawHeight)),
  };

  // Title bar band at top of window must intersect a live display so the user can always drag/close it.
  const titleBand = {
    x: candidate.x,
    y: candidate.y,
    width: candidate.width,
    height: Math.min(candidate.height, 48),
  };

  let bestDisplay = null;
  let bestScore = 0;

  for (const d of allDisplays) {
    const wa = normalizeWorkArea(d);
    const titleHit = intersectionArea(titleBand, wa);
    const bodyHit = intersectionArea(candidate, wa);
    if (titleHit.width >= MIN_VISIBLE_WIDTH && titleHit.height >= MIN_VISIBLE_TITLE_HEIGHT && bodyHit.area > bestScore) {
      bestScore = bodyHit.area;
      bestDisplay = wa;
    }
  }

  if (bestDisplay) {
    const clamped = clampToWorkArea(candidate, bestDisplay, minWidth, minHeight);
    return {
      ...clamped,
      isMaximized,
      isFullScreen,
    };
  }

  // Saved monitor is gone or window is off-screen: place cleanly on primary display.
  return {
    ...centerInWorkArea(candidate.width, candidate.height, primary, minWidth, minHeight),
    isMaximized,
    isFullScreen,
  };
}

/**
 * Return replacement bounds only when a live window can no longer be reached
 * (fewer than 120x24 px of its title area lies on any connected display).
 * Maximized, full-screen, minimized, snapped, and reachable multi-monitor
 * windows return null so they are never disturbed. When moved, the window
 * keeps its current size if it fits the target work area.
 */
export function rescueWindowBounds(bounds, displays = [], primaryDisplay = null) {
  if (!bounds || bounds.isMaximized || bounds.isFullScreen || bounds.isMinimized) return null;
  if (!isFiniteNumber(bounds.x) || !isFiniteNumber(bounds.y) || !isFiniteNumber(bounds.width) || !isFiniteNumber(bounds.height)) return null;
  if (bounds.width <= 0 || bounds.height <= 0) return null;

  const allDisplays = Array.isArray(displays) && displays.length ? displays : primaryDisplay ? [primaryDisplay] : [{}];
  const primary = normalizeWorkArea(primaryDisplay || allDisplays[0]);

  const candidate = {
    x: Math.round(bounds.x),
    y: Math.round(bounds.y),
    width: Math.round(bounds.width),
    height: Math.round(bounds.height),
  };

  const titleBand = {
    x: candidate.x,
    y: candidate.y,
    width: candidate.width,
    height: Math.min(candidate.height, TITLE_BAND_HEIGHT),
  };
  const minW = Math.min(MIN_REACHABLE_TITLE_WIDTH, candidate.width);
  const minH = Math.min(MIN_REACHABLE_TITLE_HEIGHT, titleBand.height);

  for (const d of allDisplays) {
    const wa = normalizeWorkArea(d);
    const hit = intersectionArea(titleBand, wa);
    if (hit.width >= minW && hit.height >= minH) return null;
  }

  const width = Math.min(candidate.width, Math.max(1, primary.width));
  const height = Math.min(candidate.height, Math.max(1, primary.height));
  return {
    x: Math.round(primary.x + (primary.width - width) / 2),
    y: Math.round(primary.y + (primary.height - height) / 2),
    width,
    height,
  };
}

function validRect(rect) {
  return Boolean(
    rect
      && isFiniteNumber(rect.x)
      && isFiniteNumber(rect.y)
      && isFiniteNumber(rect.width)
      && isFiniteNumber(rect.height)
      && rect.width > 0
      && rect.height > 0
  );
}

function roundRect(rect) {
  return {
    x: Math.round(rect.x),
    y: Math.round(rect.y),
    width: Math.round(rect.width),
    height: Math.round(rect.height),
  };
}

/**
 * Compute bounds to apply after leaving native full screen so the window returns
 * to its pre-fullscreen size and position, clamped to fit the screen it is on
 * (never wider or taller than that display's work area, including when displays
 * were unplugged, scaled, or resized while in full screen).
 * Returns null if currentBounds already match the target.
 */
export function restoreBoundsAfterFullScreen(beforeBounds, currentBounds, displays = [], primaryDisplay = null) {
  const allDisplays = Array.isArray(displays) && displays.length ? displays : primaryDisplay ? [primaryDisplay] : [{}];
  const workAreas = allDisplays.map(normalizeWorkArea);
  const primary = normalizeWorkArea(primaryDisplay || allDisplays[0]);

  const cur = validRect(currentBounds) ? roundRect(currentBounds) : null;
  const want = validRect(beforeBounds) ? roundRect(beforeBounds) : cur;
  if (!want) return null;

  const titleBand = {
    x: want.x,
    y: want.y,
    width: want.width,
    height: Math.min(want.height, TITLE_BAND_HEIGHT),
  };
  const minW = Math.min(MIN_REACHABLE_TITLE_WIDTH, want.width);
  const minH = Math.min(MIN_REACHABLE_TITLE_HEIGHT, titleBand.height);

  let bestDisplay = null;
  let bestArea = -1;
  for (const wa of workAreas) {
    const titleHit = intersectionArea(titleBand, wa);
    const bodyHit = intersectionArea(want, wa);
    if (titleHit.width >= minW && titleHit.height >= minH && bodyHit.area > bestArea) {
      bestArea = bodyHit.area;
      bestDisplay = wa;
    }
  }

  let target;
  if (bestDisplay) {
    target = clampToWorkArea(want, bestDisplay, 1, 1);
  } else {
    let fallback = primary;
    if (cur) {
      let curBest = 0;
      for (const wa of workAreas) {
        const hit = intersectionArea(cur, wa);
        if (hit.area > curBest) {
          curBest = hit.area;
          fallback = wa;
        }
      }
    }
    target = centerInWorkArea(want.width, want.height, fallback, 1, 1);
  }

  if (cur && cur.x === target.x && cur.y === target.y && cur.width === target.width && cur.height === target.height) {
    return null;
  }
  return target;
}

export function windowStatePath(userDataDir) {
  return path.join(path.resolve(userDataDir), STATE_FILENAME);
}

export async function loadWindowState(userDataDir) {
  try {
    const data = await readJsonIfExists(windowStatePath(userDataDir), null);
    if (!data || typeof data !== 'object' || Array.isArray(data)) return null;
    return data;
  } catch {
    return null;
  }
}

export async function saveWindowState(userDataDir, state) {
  if (!state || typeof state !== 'object') return;
  await ensureDir(userDataDir);
  await atomicWriteJson(windowStatePath(userDataDir), {
    x: Math.round(state.x),
    y: Math.round(state.y),
    width: Math.round(state.width),
    height: Math.round(state.height),
    isMaximized: Boolean(state.isMaximized),
    isFullScreen: Boolean(state.isFullScreen),
  });
}

/**
 * Attach move/resize/state listeners to a BrowserWindow and persist atomically.
 */
export function trackWindowState(win, userDataDir, initialBounds) {
  let lastNormalBounds = {
    x: initialBounds.x,
    y: initialBounds.y,
    width: initialBounds.width,
    height: initialBounds.height,
  };
  let isMaximized = Boolean(initialBounds.isMaximized);
  let isFullScreen = Boolean(initialBounds.isFullScreen);
  let timer = null;

  const capture = () => {
    if (!win || win.isDestroyed()) return;
    isMaximized = win.isMaximized();
    isFullScreen = win.isFullScreen();
    if (!isMaximized && !isFullScreen && !win.isMinimized()) {
      const b = typeof win.getNormalBounds === 'function' ? win.getNormalBounds() : win.getBounds();
      if (b && isFiniteNumber(b.width) && b.width >= 320 && isFiniteNumber(b.height) && b.height >= 240) {
        lastNormalBounds = { x: b.x, y: b.y, width: b.width, height: b.height };
      }
    }
  };

  const snapshot = () => ({
    ...lastNormalBounds,
    isMaximized,
    isFullScreen,
  });

  const scheduleSave = () => {
    capture();
    clearTimeout(timer);
    timer = setTimeout(() => {
      timer = null;
      void saveWindowState(userDataDir, snapshot()).catch(() => {});
    }, 300);
  };

  const flush = async () => {
    clearTimeout(timer);
    timer = null;
    capture();
    try {
      await saveWindowState(userDataDir, snapshot());
    } catch {
      // Ignore disk errors on shutdown.
    }
  };

  for (const evt of ['resize', 'move', 'maximize', 'unmaximize', 'enter-full-screen', 'leave-full-screen']) {
    win.on(evt, scheduleSave);
  }

  return { flush, snapshot };
}

// The look the window wore last, so that the next one is made in it. Without it the window's first moment has the ground
// and the three buttons of Windows' own light or dark, whatever the theme.
export const lookPath = (userDataDir) => path.join(userDataDir, 'window-look.json');
const HEX = /^#[0-9a-f]{6}$/i;

/** { night, ground, ink, height }, or null. */
export async function loadLook(userDataDir) {
  try {
    const d = await readJsonIfExists(lookPath(userDataDir), null);
    if (!d || !HEX.test(d.ground)) return null;
    return { night: d.night === true, ground: d.ground, ink: HEX.test(d.ink) ? d.ink : '', height: Number(d.height) || 0 };
  } catch {
    return null;
  }
}

let writing = Promise.resolve();
/** One at a time, in the order asked: two changes of the light close together are never written the wrong way round. */
export function saveLook(userDataDir, look) {
  const next = writing.then(async () => {
    await ensureDir(userDataDir);
    await atomicWriteJson(lookPath(userDataDir), look);
  });
  writing = next.catch(() => {});
  return next;
}
/** Settles once everything asked so far is written, or has failed. */
export const lookSaved = () => writing;
