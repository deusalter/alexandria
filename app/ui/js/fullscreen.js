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
let exitPending = false;
let wasDesk = false;
let wasDoc = false;
let exitAttempts = 0;
let retryTimer = 0;
let deskPending = null;
let deskPendingAt = 0;
let unloadResetTimer = 0;
const listeners = new Set();

const docFull = () => document.fullscreenElement === document.documentElement;
const nativeFull = () => Boolean(docFull() || document.documentElement.classList.contains('desktop-fullscreen'));
const deskTransitioning = () => deskPending !== null && Date.now() - deskPendingAt < 4000;
const isOn = () => (busy || deskTransitioning() ? wanted : Boolean(wanted || nativeFull()));
const settle = (p) => Promise.race([Promise.resolve(p).catch(() => undefined), new Promise((r) => setTimeout(() => r(undefined), 1200))]);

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
  exitPending = false;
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
    const wasPending = deskTransitioning();
    if (wasDesk !== Boolean(target) || wasPending) {
      deskPending = Boolean(target);
      deskPendingAt = Date.now();
    }
    const res = await settle(desk.setFullScreen(target));
    wasDesk = document.documentElement.classList.contains('desktop-fullscreen');
    if (res?.settled === true || (wasDesk === Boolean(target) && !wasPending)) deskPending = null;
    if (!target && docFull()) await settle(document.exitFullscreen?.());
    wasDoc = docFull();
    return;
  }
  if (target && !document.fullscreenElement) {
    await settle(document.documentElement.requestFullscreen?.());
  } else if (!target && docFull()) {
    await settle(document.exitFullscreen?.());
  }
  wasDoc = docFull();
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
    wasDoc = docFull();
    sync();
    // If Chromium was mid-transition when exitFullscreen ran, retry once after a short frame delay (bounded).
    if (!unloading && !wanted && !window.alexandriaDesktop?.setFullScreen && docFull() && exitAttempts < 3) {
      exitAttempts++;
      clearTimeout(retryTimer);
      retryTimer = setTimeout(() => {
        retryTimer = 0;
        if (!unloading && !wanted && docFull() && !busy) { pending = false; drain(); }
      }, 60);
    }
  }
}

export function startFullscreen() {
  if (started) return;
  started = true;
  wanted = Boolean(store.get('reader.full', false));
  wasDesk = document.documentElement.classList.contains('desktop-fullscreen');
  wasDoc = docFull();

  const onUnload = () => {
    unloading = true;
    clearExitTimer();
    clearTimeout(unloadResetTimer);
    // If the user cancelled an unsaved-changes leave prompt, the page stays alive: resume listening shortly.
    unloadResetTimer = setTimeout(() => { unloading = false; unloadResetTimer = 0; }, 2000);
  };
  addEventListener('beforeunload', onUnload);
  addEventListener('pagehide', () => { unloading = true; clearExitTimer(); clearTimeout(unloadResetTimer); });
  addEventListener('pageshow', () => { unloading = false; clearTimeout(unloadResetTimer); });

  // Any real user input or return to visibility while a browser-fullscreen exit is pending confirms the page survived (not reloading).
  const onUserActivity = () => {
    if ((exitTimer || exitPending) && !busy && !nativeFull()) clearRemembered();
  };
  addEventListener('pointerdown', onUserActivity, { capture: true, passive: true });
  addEventListener('keydown', onUserActivity, { capture: true, passive: true });
  document.addEventListener('visibilitychange', () => {
    if (!unloading && document.visibilityState === 'visible' && exitPending && !busy && !nativeFull()) clearRemembered();
  });

  document.addEventListener('fullscreenchange', () => {
    if (unloading) return;
    const nowDoc = docFull();
    const prevDoc = wasDoc;
    wasDoc = nowDoc;
    if (busy) return;
    if (nowDoc) clearExitTimer();
    if (nowDoc && !wanted) {
      // A delayed requestFullscreen() on the document root settled after the user already left whole-screen mode: exit it cleanly (bounded).
      if (exitAttempts < 2) {
        exitAttempts++;
        pending = false;
        drain();
      }
      return;
    }
    if (!nowDoc) exitAttempts = 0;
    if (prevDoc && !nowDoc && !document.documentElement.classList.contains('desktop-fullscreen')) {
      // Wait for reload unload (Chromium exits fullscreen before beforeunload on reload); visibility or real interaction flushes immediately.
      clearExitTimer();
      exitPending = true;
      exitTimer = setTimeout(() => {
        exitTimer = 0;
        if (unloading || busy || nativeFull()) return;
        if (document.visibilityState === 'visible') clearRemembered();
      }, 1500);
    } else {
      sync();
    }
  });

  // Handle both explicit completion signals from desktop preload (even when main suppressed an intermediate transition) and class mutations.
  const onDeskSignal = (nowDesk, fromEvent) => {
    if (unloading) return;
    const changed = nowDesk !== wasDesk;
    wasDesk = nowDesk;
    if (busy) {
      if (deskPending !== null && nowDesk === deskPending) deskPending = null;
      return;
    }
    if (nowDesk === wanted) {
      clearExitTimer();
      deskPending = null;
      exitAttempts = 0;
      sync();
      return;
    }
    if (!changed && fromEvent) return;
    clearExitTimer();
    if (!nowDesk && wanted) {
      if (deskTransitioning()) {
        // A delayed leave-full-screen arrived after the user toggled back into whole-screen mode: re-enter cleanly.
        if (exitAttempts < 3) {
          exitAttempts++;
          pending = true;
          drain();
        }
        return;
      }
      if (!docFull()) clearRemembered(); else sync();
    } else if (nowDesk && !wanted) {
      if (deskTransitioning()) {
        // A delayed enter-full-screen arrived after the user already toggled back to windowed: exit cleanly.
        if (exitAttempts < 3) {
          exitAttempts++;
          pending = false;
          drain();
        }
        return;
      }
      wanted = true;
      store.set('reader.full', true, { immediate: true });
      sync();
    }
  };

  addEventListener('alexandria:fullscreen-settled', (e) => {
    onDeskSignal(Boolean(e?.detail?.active), true);
  });

  if (typeof MutationObserver === 'function') {
    new MutationObserver(() => {
      const nowDesk = document.documentElement.classList.contains('desktop-fullscreen');
      if (nowDesk === wasDesk) return;
      onDeskSignal(nowDesk, false);
    }).observe(document.documentElement, { attributes: true, attributeFilter: ['class'] });
  }
}

export const fullscreen = {
  get on() { return isOn(); },
  get wanted() { return wanted; },
  native: nativeFull,
  /** Flushes any pending browser-fullscreen exit before the next in-app screen mounts. */
  flushExit() {
    if ((exitTimer || exitPending) && !busy && !nativeFull()) clearRemembered();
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
