// The Pharos (#pharos): the first ten seconds (black sea, Pharos of Alexandria, fire, beam,
// "Alexandria" in silence) -> three hand-driven stations (reading, sky, writing) -> sunrise ->
// one setup page ("Make it yours") -> the real Library.
// Accessible from Settings any time without altering theme, archive, or first-run flags.
import { isMac } from '../commands.js';
import { h } from '../dom.js';
import { createPharosScene } from '../pharos/scene.js';
import { mountPharosSetup } from '../pharos/setup.js';
import { clearPharosNoteSession, createPharosStations } from '../pharos/stations.js';
import { createPharosSunrise } from '../pharos/sunrise.js';
import { toast } from '../pieces.js';
import { behind, leftOff } from '../router.js';
import { state } from '../state.js';
import { store } from '../store.js';
import { cancelTurn, lightFor, wear } from '../themes.js';

const STILL_TIMES = [0.9, 4.2, 9.5]; // 0: dark + spark, 1: fire + light on sea, 2: light + Alexandria

export function mount(main, route, ctx) {
  const fromSettings = route.query?.get('from') === 'settings';
  const trackFirstRun = !fromSettings && !route.query?.has('t') && !route.query?.has('step') && !route.query?.has('station');
  if (fromSettings) clearPharosNoteSession();
  document.body.classList.add('in-pharos');

  const canvas = h('canvas', { class: 'ph-canvas', 'aria-hidden': 'true' });
  const title = h('h1', { class: 'ph-title', style: { opacity: '0' } }, 'Alexandria');
  const backBtn = h('button', { type: 'button', class: 'ph-back', 'aria-label': 'Back', hidden: true, onclick: () => stepBack() }, '←');
  const skip = h('button', { type: 'button', class: 'ph-skip', title: 'Skip this step', onclick: () => skipStation() }, 'Next');
  const leaveBtn = h('button', { type: 'button', class: 'ph-leave', title: 'Enter Alexandria now (reopen Welcome anytime in Settings)', onclick: () => leave({ skipped: true }) }, 'Skip welcome');
  const nav = h('div', { class: 'ph-nav' }, skip, leaveBtn);
  const root = h('section', { class: 'page pharos', 'aria-label': 'The Pharos', 'data-station': '0' }, canvas, title, backBtn, nav);
  main.append(root);

  const noteProgress = (step) => {
    if (!fromSettings && !store.get('pharos.done', false) && !store.get('pharos.skipped', false)) {
      store.set('pharos.at', String(step));
    }
  };
  const markDone = () => {
    if (!fromSettings) { store.set('pharos.done', true); store.set('pharos.at', null); }
  };

  let arrivalTimer = 0;
  let handoffTimer = 0;
  let sunriseFadeTimer = 0;
  const softArrival = () => {
    if (reduced) return;
    clearTimeout(arrivalTimer);
    document.body.classList.remove('pharos-arriving');
    void document.body.offsetWidth;
    document.body.classList.add('pharos-arriving');
    arrivalTimer = setTimeout(() => { document.body.classList.remove('pharos-arriving'); }, 520);
  };
  const softRailIn = () => {
    if (reduced) return;
    clearTimeout(arrivalTimer);
    document.body.classList.remove('pharos-rail-in');
    void document.body.offsetWidth;
    document.body.classList.add('pharos-rail-in');
    arrivalTimer = setTimeout(() => { document.body.classList.remove('pharos-rail-in'); }, 520);
  };
  const handoffToLibrary = () => {
    if (reduced) return;
    clearTimeout(handoffTimer);
    document.querySelectorAll('.ph-handoff').forEach((el) => el.remove());
    const mr = main.getBoundingClientRect();
    const veil = h('div', {
      class: 'ph-handoff', 'aria-hidden': 'true',
      style: { left: `${Math.round(mr.left)}px`, top: `${Math.round(mr.top)}px`, width: `${Math.round(mr.width)}px`, height: `${Math.round(mr.height)}px` },
    });
    document.body.append(veil);
    document.body.classList.remove('pharos-into-library');
    void document.body.offsetWidth;
    document.body.classList.add('pharos-into-library');
    requestAnimationFrame(() => requestAnimationFrame(() => { veil.classList.add('is-lifting'); }));
    handoffTimer = setTimeout(() => {
      veil.remove();
      document.body.classList.remove('pharos-into-library');
    }, 600);
  };

  let leaving = false;
  let keepDraftOnLeave = false;
  const leave = async ({ skipped = false, toLibrary = false } = {}) => {
    if (stations?.saving || leaving) return;
    leaving = true;
    cancelTurn();
    let keepDraft = false;
    if (stations?.hasUnsaved?.()) {
      try {
        await stations.flush();
      } catch {
        keepDraft = true;
        toast('Could not save your note. Reopen The Pharos to try again.', 6000);
      }
    }
    keepDraftOnLeave = keepDraft;
    if (!keepDraft) clearPharosNoteSession();
    if (skipped && !fromSettings && !store.get('pharos.done', false)) {
      store.set('pharos.skipped', true);
      store.set('pharos.at', null);
    }
    const fromSetup = phase === 'setup' || root.classList.contains('is-setup');
    if (fromSetup && toLibrary) handoffToLibrary();
    else if (!fromSetup) softArrival();
    if (toLibrary) { ctx.go('#library', { replace: true }); return; }
    if (behind()) ctx.back();
    else ctx.go(leftOff() || '#library', { replace: true });
  };

  const mq = window.matchMedia?.('(prefers-reduced-motion: reduce)');
  const reduced = Boolean(mq?.matches);

  const qTime = route.query?.get('t');
  const qStep = route.query?.get('step');
  const qStation = route.query?.get('station');
  const qOpened = route.query?.get('opened') === '1';
  const pinnedStation = qStation != null && [1, 2, 3, 4, 5].includes(Number(qStation)) ? Number(qStation) : null;
  let initialPinned = pinnedStation;
  const pinnedTime = qTime != null && Number.isFinite(Number(qTime))
    ? Number(qTime)
    : qStep != null && STILL_TIMES[Number(qStep)] != null
    ? STILL_TIMES[Number(qStep)]
    : null;

  let stepIdx = qStep != null && STILL_TIMES[Number(qStep)] != null ? Number(qStep) : 0;
  let stepTimer = 0;
  let autoEntered = false;
  let phase = 'night'; // 'night' | 'sunrise' | 'setup'
  let sunrise = null;
  let sunriseWrap = null;
  let fadingSunrise = null;
  let setup = null;
  let lastKey = false;
  const onAnyKey = () => { lastKey = true; };
  const onAnyPtr = () => { lastKey = false; };
  document.addEventListener('keydown', onAnyKey, true);
  document.addEventListener('pointerdown', onAnyPtr, true);

  const scene = createPharosScene(canvas, {
    reducedMotion: reduced || pinnedTime != null || pinnedStation != null,
    onTick(t, info) {
      const inArrival = phase === 'night' && stations.active === 0;
      title.style.opacity = inArrival ? String(info.nameAlpha.toFixed(3)) : '0';
      title.toggleAttribute('aria-hidden', !inArrival || info.nameAlpha < 0.05);
      if (!reduced && pinnedTime == null && pinnedStation == null && !autoEntered && inArrival && t >= 6.4) {
        autoEntered = true;
        stations.enter(1);
      }
    },
  });

  const syncChrome = () => {
    const inSetup = phase === 'setup';
    const inSunrise = phase === 'sunrise';
    backBtn.hidden = inSetup || (phase === 'night' && stations.active < 2);
    nav.hidden = inSetup;
    skip.hidden = inSetup || inSunrise;
    leaveBtn.hidden = inSetup;
  };

  const skipStation = () => {
    if (stations?.saving) return;
    if (phase === 'sunrise') { enterSetup(); return; }
    if (phase !== 'night') return;
    autoEntered = true;
    if (stations.active === 0) stations.enter(1);
    else if (stations.active === 1) stations.enter(2);
    else if (stations.active === 2) stations.enter(3);
    else if (stations.active === 3) stations.commit();
  };

  const stepBack = () => {
    if (stations?.saving) return;
    if (phase === 'setup') {
      initialPinned = null;
      setup?.destroy(); setup = null;
      document.body.classList.remove('in-pharos-setup');
      document.body.classList.add('in-pharos');
      root.classList.remove('is-setup');
      canvas.hidden = false;
      title.hidden = false;
      window.dispatchEvent(new Event('resize'));
      ctx.replace(fromSettings ? '#pharos?from=settings' : '#pharos');
      enterSunrise();
      return;
    }
    if (phase === 'sunrise') {
      clearTimeout(sunriseFadeTimer);
      setup?.destroy(); setup = null;
      sunrise?.destroy(); sunrise = null;
      sunriseWrap?.remove(); sunriseWrap = null;
      phase = 'night';
      canvas.hidden = false;
      title.hidden = false;
      if (reduced) scene.renderAt(9.5);
      else scene.start(9.5);
      stations.enter(3);
      syncChrome();
      return;
    }
    if (phase === 'night' && stations.active === 3) stations.enter(2);
    else if (phase === 'night' && stations.active === 2) stations.enter(1);
  };

  const applyComputerLightOnce = () => {
    const urlHasLight = new URLSearchParams(location.search).has('light');
    if (!fromSettings && !urlHasLight && store.get('light', null) === null && store.get('light.computer', null) === null) {
      if (window.matchMedia?.('(prefers-color-scheme: dark)')?.matches) {
        store.set('light.computer', true);
        wear(state.theme, lightFor(state.theme));
      }
    }
  };

  const enterSetup = () => {
    phase = 'setup';
    clearTimeout(stepTimer);
    clearTimeout(sunriseFadeTimer);
    scene.pause();
    const prevSunrise = sunrise;
    const prevWrap = sunriseWrap;
    sunrise = null;
    sunriseWrap = null;
    fadingSunrise?.(); fadingSunrise = null;
    const directSetup = initialPinned === 5;
    initialPinned = null;
    if (prevWrap && !reduced && !directSetup) {
      prevSunrise?.pause();
      prevWrap.classList.add('is-fading');
      const finishFade = () => { clearTimeout(sunriseFadeTimer); prevSunrise?.destroy(); prevWrap.remove(); if (fadingSunrise === finishFade) fadingSunrise = null; };
      fadingSunrise = finishFade;
      sunriseFadeTimer = setTimeout(finishFade, 500);
    } else {
      prevSunrise?.destroy();
      prevWrap?.remove();
    }
    stations.enter(0);
    canvas.hidden = true;
    title.hidden = true;
    syncChrome();
    applyComputerLightOnce();
    const wasNight = document.body.classList.contains('in-pharos');
    document.body.classList.remove('in-pharos');
    document.body.classList.add('in-pharos-setup');
    root.classList.add('is-setup');
    if (wasNight && !directSetup) softRailIn();
    // Top bar or left bar was hidden while in-pharos, so re-measure it now that it is visible again.
    window.dispatchEvent(new Event('resize'));
    requestAnimationFrame(() => window.dispatchEvent(new Event('resize')));
    root.dataset.station = '5';
    noteProgress(5);
    if (!directSetup) ctx.replace(fromSettings ? '#pharos?from=settings&station=5' : '#pharos?station=5');
    if (setup) {
      setup.activate();
    } else {
      setup = mountPharosSetup(root, {
        onBack: () => stepBack(),
        onBringIn: () => markDone(),
        onOpenLibrary: () => { markDone(); leave({ toLibrary: true }); },
      });
    }
    requestAnimationFrame(() => setup?.focus()?.focus({ preventScroll: true }));
  };

  const enterSunrise = () => {
    phase = 'sunrise';
    clearTimeout(stepTimer);
    clearTimeout(sunriseFadeTimer);
    scene.pause();
    stations.enter(0);
    title.style.opacity = '0';
    title.setAttribute('aria-hidden', 'true');
    root.dataset.station = '4';
    noteProgress(4);
    syncChrome();

    // Pre-warm Setup's six live miniature libraries behind the sunrise so Make it yours opens painted.
    applyComputerLightOnce();
    if (!setup) {
      setup = mountPharosSetup(root, {
        warm: true,
        onBack: () => stepBack(),
        onBringIn: () => markDone(),
        onOpenLibrary: () => { markDone(); leave({ toLibrary: true }); },
      });
    }

    const sCanvas = h('canvas', { class: 'ph-sunrise-canvas', 'aria-hidden': 'true' });
    const goSetup = h('button', { type: 'button', class: 'ph-sunrise-next', onclick: () => enterSetup() }, 'Continue');
    sunriseWrap = h('div', { class: 'ph-sunrise' }, sCanvas, goSetup);
    root.append(sunriseWrap);
    sunrise = createPharosSunrise(sCanvas, { reducedMotion: reduced });
    sunrise.start(0);
    sunriseWrap.addEventListener('click', (e) => {
      if (e.target === goSetup || goSetup.contains(e.target)) return;
      enterSetup();
    });
    requestAnimationFrame(() => goSetup.focus({ preventScroll: true }));
  };

  const stations = createPharosStations(root, {
    reduced,
    isKeyboard: () => lastKey,
    onStation(idx) {
      root.dataset.station = String(idx);
      scene.setStation(idx);
      syncChrome();
      if (idx > 0) {
        clearTimeout(stepTimer);
        title.style.opacity = '0';
        title.setAttribute('aria-hidden', 'true');
        noteProgress(idx);
      }
    },
    onDone() { enterSunrise(); },
  });
  stations.preload();
  syncChrome();

  const showStill = (idx) => {
    stepIdx = Math.max(0, Math.min(STILL_TIMES.length - 1, idx));
    scene.renderAt(STILL_TIMES[stepIdx]);
  };

  const scheduleReducedAdvance = () => {
    clearTimeout(stepTimer);
    if (!reduced || pinnedTime != null || pinnedStation != null || phase !== 'night' || stations.active > 0 || document.hidden || stepIdx >= STILL_TIMES.length - 1) return;
    stepTimer = setTimeout(() => { showStill(stepIdx + 1); scheduleReducedAdvance(); }, 3000);
  };
  const onVis = () => { if (document.hidden) clearTimeout(stepTimer); else scheduleReducedAdvance(); };
  document.addEventListener('visibilitychange', onVis);

  if (pinnedStation === 4) {
    enterSunrise();
  } else if (pinnedStation === 5) {
    enterSetup();
  } else if (pinnedStation != null) {
    scene.renderAt(9.5);
    stations.enter(pinnedStation, { autoOpen: qOpened });
  } else if (pinnedTime != null) {
    scene.renderAt(pinnedTime);
  } else {
    if (trackFirstRun) noteProgress(1);
    if (reduced) {
      showStill(0);
      scheduleReducedAdvance();
      requestAnimationFrame(() => {
        if (phase === 'night' && stations.active === 0 && root.isConnected && (document.activeElement === document.body || !document.activeElement)) {
          skip.focus({ preventScroll: true });
        }
      });
    } else scene.start(0);
  }

  const advance = () => {
    if (phase === 'sunrise') { enterSetup(); return; }
    if (phase !== 'night' || stations.active > 0) return;
    if (reduced && pinnedTime == null && stepIdx < STILL_TIMES.length - 1) {
      showStill(stepIdx + 1);
      scheduleReducedAdvance();
      return;
    }
    autoEntered = true;
    stations.enter(1);
  };

  root.addEventListener('click', (e) => {
    if (phase !== 'night' || e.target.closest('.ph-nav, .ph-back') || stations.active > 0) return;
    if (pinnedTime == null) advance();
  });

  const key = (e) => {
    const backCombo = (e.altKey && !e.ctrlKey && !e.metaKey && e.key === 'ArrowLeft')
      || (isMac && e.metaKey && !e.ctrlKey && !e.altKey && e.key === '[');
    if (backCombo && (phase === 'setup' || phase === 'sunrise' || (phase === 'night' && stations.active >= 2))) {
      stepBack();
      return true;
    }
    if (phase === 'setup') {
      if (e.key === 'Escape') {
        if (document.querySelector('.dlg, #hand:not([hidden]), .menu:not([hidden]), [role="dialog"]:not([hidden])')) return false;
        leave({ skipped: true });
        return true;
      }
      return false;
    }
    if (e.key === 'Escape') { leave({ skipped: true }); return true; }
    if (phase === 'sunrise') {
      if ((e.key === 'Enter' || e.key === ' ') && e.target?.closest?.('button')) return false;
      if (['Enter', ' ', 'ArrowRight'].includes(e.key)) { enterSetup(); return true; }
      if (e.key === 'ArrowLeft') { stepBack(); return true; }
      return false;
    }
    if (stations.active > 0) return stations.handleKey(e);
    if ((e.key === 'Enter' || e.key === ' ') && e.target?.closest?.('.ph-nav, .ph-back')) return false;
    if (['Enter', ' ', 'ArrowRight'].includes(e.key)) { advance(); return true; }
    if (e.key === 'ArrowLeft' && reduced && pinnedTime == null && stepIdx > 0) {
      showStill(stepIdx - 1);
      scheduleReducedAdvance();
      return true;
    }
    return false;
  };

  return {
    key,
    focus: () => (setup ? setup.focus() : skip),
    destroy() {
      clearTimeout(stepTimer);
      clearTimeout(sunriseFadeTimer);
      document.removeEventListener('visibilitychange', onVis);
      document.removeEventListener('keydown', onAnyKey, true);
      document.removeEventListener('pointerdown', onAnyPtr, true);
      if (phase === 'setup' && setup && !setup.leavingForImport) {
        const nextSurf = state.route?.surface || '';
        const nextArg = state.route?.arg || '';
        const goingToApp = ['library', 'reader', 'studio', 'graph', 'morning'].includes(nextSurf)
          || (nextSurf === 'human-memory' && nextArg !== 'movein');
        if (goingToApp) {
          setup.commitDefaults();
          markDone();
          clearPharosNoteSession();
        }
      }
      const inFlight = Boolean(stations?.saving);
      if (!leaving && !inFlight && stations?.hasUnsaved?.()) {
        stations.flush({ keepalive: true });
      }
      if (!keepDraftOnLeave && !inFlight) clearPharosNoteSession();
      setup?.destroy();
      fadingSunrise?.(); fadingSunrise = null;
      sunrise?.destroy();
      stations.destroy();
      scene.destroy();
      const wasHidden = document.body.classList.contains('in-pharos');
      document.body.classList.remove('in-pharos', 'in-pharos-setup');
      if (wasHidden) window.dispatchEvent(new Event('resize'));
    },
  };
}
