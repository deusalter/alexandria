// The Pharos (#pharos): the first ten seconds (black sea, Pharos of Alexandria, fire, beam,
// "Alexandria" in silence) -> three hand-driven stations (reading, sky, writing) -> sunrise ->
// one setup page ("Make it yours") -> the real Library.
// Accessible from Settings any time without altering theme, archive, or first-run flags.
import { h } from '../dom.js';
import { createPharosScene } from '../pharos/scene.js';
import { mountPharosSetup } from '../pharos/setup.js';
import { createPharosStations } from '../pharos/stations.js';
import { createPharosSunrise } from '../pharos/sunrise.js';
import { behind, leftOff } from '../router.js';
import { state } from '../state.js';
import { store } from '../store.js';
import { lightFor, wear } from '../themes.js';

const STILL_TIMES = [0.9, 4.2, 9.5]; // 0: dark + spark, 1: fire + light on sea, 2: light + Alexandria

export function mount(main, route, ctx) {
  const fromSettings = route.query?.get('from') === 'settings';
  const trackFirstRun = !fromSettings && !route.query?.has('t') && !route.query?.has('step') && !route.query?.has('station');
  document.body.classList.add('in-pharos');

  const canvas = h('canvas', { class: 'ph-canvas', 'aria-hidden': 'true' });
  const title = h('h1', { class: 'ph-title', style: { opacity: '0' } }, 'Alexandria');
  const backBtn = h('button', { type: 'button', class: 'ph-back', 'aria-label': 'Back', hidden: true, onclick: () => stepBack() }, '←');
  const skip = h('button', { type: 'button', class: 'ph-skip', title: 'Skip this step', onclick: () => skipStation() }, 'Next');
  const leaveBtn = h('button', { type: 'button', class: 'ph-leave', title: 'Enter Alexandria now (reopen Welcome anytime in Settings)', onclick: () => leave({ skipped: true }) }, 'Skip welcome');
  const nav = h('div', { class: 'ph-nav' }, skip, leaveBtn);
  const root = h('section', { class: 'page pharos', 'aria-label': 'The Pharos' }, canvas, title, backBtn, nav);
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
  const softArrival = () => {
    if (reduced) return;
    clearTimeout(arrivalTimer);
    document.body.classList.remove('pharos-arriving');
    void document.body.offsetWidth;
    document.body.classList.add('pharos-arriving');
    arrivalTimer = setTimeout(() => { document.body.classList.remove('pharos-arriving'); }, 520);
  };

  const leave = ({ skipped = false, toLibrary = false } = {}) => {
    if (stations?.saving) return;
    if (skipped && !fromSettings && !store.get('pharos.done', false)) {
      store.set('pharos.skipped', true);
      store.set('pharos.at', null);
      store.set('pharos.draft', null);
      store.set('pharos.quoted', null);
      try { sessionStorage.removeItem('pharos.draft'); sessionStorage.removeItem('pharos.quoted'); } catch {}
    }
    softArrival();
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
      if (!reduced && pinnedTime == null && pinnedStation == null && !autoEntered && inArrival && t >= 11.4) {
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
    else if (stations.active === 3) enterSunrise();
  };

  const stepBack = () => {
    if (stations?.saving) return;
    if (phase === 'setup') {
      setup?.destroy(); setup = null;
      document.body.classList.remove('in-pharos-setup');
      document.body.classList.add('in-pharos');
      root.classList.remove('is-setup');
      canvas.hidden = false;
      title.hidden = false;
      window.dispatchEvent(new Event('resize'));
      enterSunrise();
      return;
    }
    if (phase === 'sunrise') {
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

  const enterSetup = () => {
    phase = 'setup';
    clearTimeout(stepTimer);
    scene.pause();
    sunrise?.destroy(); sunrise = null;
    sunriseWrap?.remove(); sunriseWrap = null;
    stations.enter(0);
    canvas.hidden = true;
    title.hidden = true;
    syncChrome();
    // On a fresh first run with no chosen light, open Setup in the light of the computer without remounting Pharos.
    const urlHasLight = new URLSearchParams(location.search).has('light');
    if (!fromSettings && !urlHasLight && store.get('light', null) === null && store.get('light.computer', null) === null) {
      if (window.matchMedia?.('(prefers-color-scheme: dark)')?.matches) {
        store.set('light.computer', true);
        wear(state.theme, lightFor(state.theme));
      }
    }
    const wasNight = document.body.classList.contains('in-pharos');
    document.body.classList.remove('in-pharos');
    document.body.classList.add('in-pharos-setup');
    root.classList.add('is-setup');
    if (wasNight && pinnedStation !== 5) softArrival();
    // Top bar or left bar was hidden while in-pharos, so re-measure it now that it is visible again.
    window.dispatchEvent(new Event('resize'));
    requestAnimationFrame(() => window.dispatchEvent(new Event('resize')));
    root.dataset.station = '5';
    noteProgress(5);
    if (pinnedStation !== 5) ctx.replace(fromSettings ? '#pharos?from=settings&station=5' : '#pharos?station=5');
    setup = mountPharosSetup(root, {
      onBack: () => stepBack(),
      onBringIn: () => markDone(),
      onOpenLibrary: () => { markDone(); leave({ toLibrary: true }); },
    });
    requestAnimationFrame(() => setup?.focus()?.focus({ preventScroll: true }));
  };

  const enterSunrise = () => {
    phase = 'sunrise';
    clearTimeout(stepTimer);
    scene.pause();
    stations.enter(0);
    title.style.opacity = '0';
    title.setAttribute('aria-hidden', 'true');
    root.dataset.station = '4';
    noteProgress(4);
    syncChrome();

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
    if (phase === 'setup') {
      if (e.key === 'Escape') { leave({ skipped: true }); return true; }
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
        }
      }
      setup?.destroy();
      sunrise?.destroy();
      stations.destroy();
      scene.destroy();
      const wasHidden = document.body.classList.contains('in-pharos');
      document.body.classList.remove('in-pharos', 'in-pharos-setup');
      if (wasHidden) window.dispatchEvent(new Event('resize'));
    },
  };
}
