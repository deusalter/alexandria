// Single owner of whole-screen mode across the app: writes the remembered preference before any
// native transition begins, serializes fullscreen changes, queues keys pressed mid-transition,
// and clears the preference whenever fullscreen is left from any screen (Library, View menu, etc.).
import { store } from './store.js';

let started = false;
let inReader = false;
let wanted = false;
let busy = false;
let pending = null;
let unloading = false;
let exitTimer = 0;
let wasDesk = false;
let wasDoc = false;
let exitAttempts = 0;
let retryTimer = 0;
const listeners = new Set();

const nativeFull = () => Boolean(document.fullscreenElement || document.documentElement.classList.contains('desktop-fullscreen'));
const isOn = () => (busy ? wanted : Boolean(wanted || nativeFull()));
const settle = (p) => Promise.race([Promise.resolve(p).catch(() => {}), new Promise((r) => setTimeout(r, 1200))]);

function sync() {
  const on = isOn();
  document.documentElement.classList.toggle('reader-full', inReader && on);
  for (const fn of listeners) {
    try { fn(on); } catch {}
  }
}

function clearExitTimer() {
  if (exitTimer) { clearTimeout(exitTimer); exitTimer = 0; }
  if (retryTimer) { clearTimeout(retryTimer); retryTimer = 0; }
}

function clearRemembered() {
  clearExitTimer();
  wanted = false;
  if (store.get('reader.full', false)) store.set('reader.full', false, { immediate: true });
  sync();
}

async function applyOnce(target) {
  const desk = window.alexandriaDesktop;
  if (desk?.setFullScreen) {
    await settle(desk.setFullScreen(target));
    wasDesk = document.documentElement.classList.contains('desktop-fullscreen');
    return;
  }
  if (target && !document.fullscreenElement) {
    await settle(document.documentElement.requestFullscreen?.());
  } else if (!target && document.fullscreenElement) {
    await settle(document.exitFullscreen?.());
  }
  wasDoc = Boolean(document.fullscreenElement);
}

async function drain() {
  if (busy) return;
  busy = true;
  try {
    let steps = 0;
    while (pending !== null && ++steps <= 8) {
      const target = pending;
      pending = null;
      await applyOnce(target);
      if (pending === null && Boolean(target) !== nativeFull()) break;
    }
  } finally {
    busy = false;
    wasDesk = document.documentElement.classList.contains('desktop-fullscreen');
    wasDoc = Boolean(document.fullscreenElement);
    sync();
    // If Chromium was mid-transition when exitFullscreen ran, retry once after a short frame delay (bounded).
    if (!unloading && !wanted && nativeFull() && exitAttempts < 3) {
      exitAttempts++;
      clearTimeout(retryTimer);
      retryTimer = setTimeout(() => {
        retryTimer = 0;
        if (!unloading && !wanted && nativeFull() && !busy) { pending = false; drain(); }
      }, 60);
    }
  }
}

export function startFullscreen() {
  if (started) return;
  started = true;
  wanted = Boolean(store.get('reader.full', false));
  wasDesk = document.documentElement.classList.contains('desktop-fullscreen');
  wasDoc = Boolean(document.fullscreenElement);

  const onUnload = () => { unloading = true; clearExitTimer(); };
  addEventListener('beforeunload', onUnload);
  addEventListener('pagehide', onUnload);

  // Any real user input while an external browser-fullscreen exit is pending confirms the page is not reloading.
  const onUserActivity = () => {
    if (exitTimer && !busy && !nativeFull()) clearRemembered();
  };
  addEventListener('pointerdown', onUserActivity, { capture: true, passive: true });
  addEventListener('keydown', onUserActivity, { capture: true, passive: true });

  document.addEventListener('fullscreenchange', () => {
    if (unloading) return;
    const nowDoc = Boolean(document.fullscreenElement);
    const prevDoc = wasDoc;
    wasDoc = nowDoc;
    if (busy) return;
    clearExitTimer();
    if (nowDoc && !wanted) {
      // A delayed requestFullscreen() settled after the user already left whole-screen mode: exit it cleanly (bounded).
      if (exitAttempts < 2) {
        exitAttempts++;
        pending = false;
        drain();
      }
      return;
    }
    if (!nowDoc) exitAttempts = 0;
    if (prevDoc && !nowDoc && !document.documentElement.classList.contains('desktop-fullscreen')) {
      // Wait for reload unload (Chromium exits fullscreen before beforeunload on reload); real interaction flushes immediately.
      exitTimer = setTimeout(() => {
        exitTimer = 0;
        if (unloading || busy || document.visibilityState !== 'visible' || nativeFull()) return;
        clearRemembered();
      }, 1500);
    } else {
      sync();
    }
  });

  if (typeof MutationObserver === 'function') {
    new MutationObserver(() => {
      if (unloading) return;
      const nowDesk = document.documentElement.classList.contains('desktop-fullscreen');
      if (nowDesk === wasDesk) return;
      wasDesk = nowDesk;
      if (busy) return;
      clearExitTimer();
      if (!nowDesk && !document.fullscreenElement) {
        clearRemembered();
      } else if (nowDesk && !wanted) {
        wanted = true;
        store.set('reader.full', true, { immediate: true });
        sync();
      } else {
        sync();
      }
    }).observe(document.documentElement, { attributes: true, attributeFilter: ['class'] });
  }
}

export const fullscreen = {
  get on() { return isOn(); },
  get wanted() { return wanted; },
  native: nativeFull,
  /** Flushes any pending browser-fullscreen exit before the next in-app screen mounts. */
  flushExit() {
    if (exitTimer && !busy && !nativeFull()) clearRemembered();
  },
  /** Called when the Reader mounts (returns cleanup function). */
  enterReader(onChange) {
    startFullscreen();
    this.flushExit();
    inReader = true;
    wanted = Boolean(store.get('reader.full', false));
    if (onChange) listeners.add(onChange);
    sync();
    if (wanted && !nativeFull()) {
      pending = true;
      drain();
    }
    return () => {
      inReader = false;
      if (onChange) listeners.delete(onChange);
      document.documentElement.classList.remove('reader-full');
    };
  },
  /** Writes the new state before any native change begins and queues rapid toggles in order. */
  set(want, { remember = true } = {}) {
    startFullscreen();
    clearExitTimer();
    wanted = Boolean(want);
    if (wanted) exitAttempts = 0;
    if (remember) store.set('reader.full', wanted, { immediate: true });
    sync();
    pending = wanted;
    drain();
  },
  toggle() {
    const next = !isOn();
    this.set(next);
    return next;
  },
  /** On a real user gesture after a reload, re-enters browser fullscreen if still wanted. */
  arm() {
    if (!inReader || !wanted || busy || window.alexandriaDesktop?.setFullScreen || document.fullscreenElement) return;
    pending = true;
    drain();
  },
};
