// The Pharos (#pharos): the first ten seconds (black sea, Pharos of Alexandria, fire, beam,
// "Alexandria" in silence) flowing into the three hand-driven stations (reading, sky, writing).
// Accessible from Settings any time without changing theme, archive, or lastPlace.
import { h } from '../dom.js';
import { createPharosScene } from '../pharos/scene.js';
import { createPharosStations } from '../pharos/stations.js';
import { behind, leftOff } from '../router.js';

const STILL_TIMES = [0.9, 4.2, 9.5]; // 0: dark + spark, 1: fire + light on sea, 2: light + Alexandria

export function mount(main, route, ctx) {
  document.body.classList.add('in-pharos');

  const canvas = h('canvas', { class: 'ph-canvas', 'aria-hidden': 'true' });
  const title = h('h1', { class: 'ph-title', style: { opacity: '0' } }, 'Alexandria');
  const skip = h('button', { type: 'button', class: 'ph-skip', onclick: () => leave() }, 'Skip');
  const root = h('section', { class: 'page pharos', 'aria-label': 'The Pharos' }, canvas, title, skip);
  main.append(root);

  const leave = () => {
    if (stations?.saving) return;
    if (behind()) ctx.back();
    else ctx.go(leftOff() || '#library', { replace: true });
  };

  const mq = window.matchMedia?.('(prefers-reduced-motion: reduce)');
  const reduced = Boolean(mq?.matches);

  // Query parameters (?t=<sec>, ?step=0|1|2, ?station=1|2|3&opened=1) let tests and screenshots inspect exact moments deterministically.
  const qTime = route.query?.get('t');
  const qStep = route.query?.get('step');
  const qStation = route.query?.get('station');
  const qOpened = route.query?.get('opened') === '1';
  const pinnedStation = qStation != null && [1, 2, 3].includes(Number(qStation)) ? Number(qStation) : null;
  const pinnedTime = qTime != null && Number.isFinite(Number(qTime))
    ? Number(qTime)
    : qStep != null && STILL_TIMES[Number(qStep)] != null
    ? STILL_TIMES[Number(qStep)]
    : null;

  let stepIdx = qStep != null && STILL_TIMES[Number(qStep)] != null ? Number(qStep) : 0;
  let stepTimer = 0;
  let autoEntered = false;

  const scene = createPharosScene(canvas, {
    reducedMotion: reduced || pinnedTime != null || pinnedStation != null,
    onTick(t, info) {
      const inArrival = stations.active === 0;
      title.style.opacity = inArrival ? String(info.nameAlpha.toFixed(3)) : '0';
      title.toggleAttribute('aria-hidden', !inArrival || info.nameAlpha < 0.05);
      // In live playback, after "Alexandria" rests in the beam (~10.5s), glide smoothly into Station 1.
      if (!reduced && pinnedTime == null && pinnedStation == null && !autoEntered && inArrival && t >= 10.6) {
        autoEntered = true;
        stations.enter(1);
      }
    },
  });

  const stations = createPharosStations(root, {
    reduced,
    onStation(idx) {
      root.dataset.station = String(idx);
      scene.setStation(idx);
      if (idx > 0) {
        clearTimeout(stepTimer);
        title.style.opacity = '0';
        title.setAttribute('aria-hidden', 'true');
      }
    },
    onDone() { leave(); },
  });
  stations.preload();

  const showStill = (idx) => {
    stepIdx = Math.max(0, Math.min(STILL_TIMES.length - 1, idx));
    scene.renderAt(STILL_TIMES[stepIdx]);
  };

  const scheduleReducedAdvance = () => {
    clearTimeout(stepTimer);
    if (!reduced || pinnedTime != null || pinnedStation != null || stations.active > 0 || document.hidden || stepIdx >= STILL_TIMES.length - 1) return;
    stepTimer = setTimeout(() => {
      showStill(stepIdx + 1);
      scheduleReducedAdvance();
    }, 3000);
  };
  const onVis = () => {
    if (document.hidden) clearTimeout(stepTimer);
    else scheduleReducedAdvance();
  };
  document.addEventListener('visibilitychange', onVis);

  if (pinnedStation != null) {
    scene.renderAt(9.5);
    stations.enter(pinnedStation, { autoOpen: qOpened });
  } else if (pinnedTime != null) {
    scene.renderAt(pinnedTime);
  } else if (reduced) {
    showStill(0);
    scheduleReducedAdvance();
  } else {
    scene.start(0);
  }

  const advance = () => {
    if (stations.active > 0) return;
    if (reduced && pinnedTime == null && stepIdx < STILL_TIMES.length - 1) {
      showStill(stepIdx + 1);
      scheduleReducedAdvance();
      return;
    }
    autoEntered = true;
    stations.enter(1);
  };

  root.addEventListener('click', (e) => {
    if (e.target === skip || skip.contains(e.target) || stations.active > 0) return;
    if (pinnedTime == null) advance();
  });

  const key = (e) => {
    if (e.key === 'Escape') { leave(); return true; }
    if (stations.active > 0) return stations.handleKey(e);
    if ((e.key === 'Enter' || e.key === ' ') && (e.target === skip || skip.contains(e.target))) return false;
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
    focus: () => skip,
    destroy() {
      clearTimeout(stepTimer);
      document.removeEventListener('visibilitychange', onVis);
      stations.destroy();
      scene.destroy();
      document.body.classList.remove('in-pharos');
    },
  };
}
