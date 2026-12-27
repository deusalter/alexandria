// The Pharos (#pharos): the first ten seconds — black sea, monumental Pharos of Alexandria,
// fire catching, one soft body of light running over the water towards you, and "Alexandria"
// appearing in silence. Accessible from Settings any time without changing theme or archive.
import { h } from '../dom.js';
import { createPharosScene } from '../pharos/scene.js';
import { behind } from '../router.js';

const STILL_TIMES = [0.9, 4.2, 9.5]; // 0: dark + spark, 1: fire + light on sea, 2: light + Alexandria

export function mount(main, route, ctx) {
  document.body.classList.add('in-pharos');

  const canvas = h('canvas', { class: 'ph-canvas', 'aria-hidden': 'true' });
  const title = h('h1', { class: 'ph-title', style: { opacity: '0' } }, 'Alexandria');
  const skip = h('button', { type: 'button', class: 'ph-skip', onclick: () => leave() }, 'Skip');
  const root = h('section', { class: 'page pharos', 'aria-label': 'The Pharos' }, canvas, title, skip);
  main.append(root);

  const leave = () => {
    if (behind()) ctx.back();
    else ctx.go('#library', { replace: true });
  };

  const mq = window.matchMedia?.('(prefers-reduced-motion: reduce)');
  const reduced = Boolean(mq?.matches);

  // Query parameters (?t=<sec> or ?step=0|1|2) let tests and screenshots inspect exact moments deterministically.
  const qTime = route.query?.get('t');
  const qStep = route.query?.get('step');
  const pinnedTime = qTime != null && Number.isFinite(Number(qTime))
    ? Number(qTime)
    : qStep != null && STILL_TIMES[Number(qStep)] != null
    ? STILL_TIMES[Number(qStep)]
    : null;

  let stepIdx = qStep != null && STILL_TIMES[Number(qStep)] != null ? Number(qStep) : 0;
  let stepTimer = 0;

  const scene = createPharosScene(canvas, {
    reducedMotion: reduced || pinnedTime != null,
    onTick(_t, info) {
      title.style.opacity = String(info.nameAlpha.toFixed(3));
      title.toggleAttribute('aria-hidden', info.nameAlpha < 0.05);
    },
  });

  const showStill = (idx) => {
    stepIdx = Math.max(0, Math.min(STILL_TIMES.length - 1, idx));
    scene.renderAt(STILL_TIMES[stepIdx]);
  };

  const scheduleReducedAdvance = () => {
    clearTimeout(stepTimer);
    if (!reduced || pinnedTime != null || document.hidden || stepIdx >= STILL_TIMES.length - 1) return;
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

  // Start after fonts settle slightly so IM Fell Double Pica renders crisply on arrival.
  if (pinnedTime != null) {
    scene.renderAt(pinnedTime);
  } else if (reduced) {
    showStill(0);
    scheduleReducedAdvance();
  } else {
    scene.start(0);
  }

  const advance = () => {
    if (reduced && pinnedTime == null && stepIdx < STILL_TIMES.length - 1) {
      showStill(stepIdx + 1);
      scheduleReducedAdvance();
      return;
    }
    leave();
  };

  root.addEventListener('click', (e) => {
    if (e.target === skip || skip.contains(e.target)) return;
    if (reduced && pinnedTime == null && stepIdx < STILL_TIMES.length - 1) advance();
  });

  ctx.onKey(['Escape'], () => leave());
  ctx.onKey(['Enter', ' ', 'ArrowRight'], () => advance());
  ctx.onKey(['ArrowLeft'], () => {
    if (reduced && pinnedTime == null && stepIdx > 0) {
      showStill(stepIdx - 1);
      scheduleReducedAdvance();
    }
  });

  return {
    focus: () => skip,
    destroy() {
      clearTimeout(stepTimer);
      document.removeEventListener('visibilitychange', onVis);
      scene.destroy();
      document.body.classList.remove('in-pharos');
    },
  };
}
