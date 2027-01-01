/* Try a theme on your own page (your last place in a book, or the free classic when you have none),
   or a graph style on your own graph — from Settings → Look, by mouse or with Space.
   A trial lives only in memory: nothing is written to state.json, localStorage, reading place,
   or reading time until you press Keep (Enter). Back (Esc) or a reload leaves everything as before. */
import { emit } from './bus.js';
import { h } from './dom.js';
import { dress } from './loader.js';
import { announce } from './pieces.js';
import { state } from './state.js';
import { lightFor, themeOrder, themes, userSetTheme, wear } from './themes.js';

let active = null; // { kind: 'theme'|'graph', items, index, origTheme, origLight, origGraph, returnFocus, bar, nameEl, progEl, prevBtn, nextBtn, keepBtn, backBtn, graphs, chooseGraph, showTrialGraph }
let stepSeq = 0;
let hostBridge = null; // { renderTrial, restoreSettings }

export function wireTrialRenderer(bridge) {
  hostBridge = bridge;
}

export const isTrying = () => Boolean(active);
export const trialKind = () => active?.kind || null;
export const trialGraph = () => (active?.kind === 'graph' ? active.items[active.index] : null);

function currentLabel() {
  if (!active) return '';
  const id = active.items[active.index];
  return active.kind === 'theme' ? (themes[id]?.name || id) : (active.graphs[id]?.name || id);
}

function syncBar() {
  if (!active) return;
  const label = currentLabel(), n = Math.max(1, active.items.length);
  active.nameEl.textContent = label;
  active.progEl.style.left = `${(active.index / n) * 100}%`;
  active.progEl.style.width = `${100 / n}%`;
}

function buildBar(kind) {
  const what = kind === 'theme' ? 'theme' : 'graph';
  const prevBtn = h('button', { type: 'button', class: 'try-step', 'aria-label': `Previous ${what}`, onclick: () => step(-1) }, '‹');
  const nameEl = h('span', { class: 'try-name', role: 'status', 'aria-live': 'polite' });
  const nextBtn = h('button', { type: 'button', class: 'try-step', 'aria-label': `Next ${what}`, onclick: () => step(1) }, '›');
  const keepBtn = h('button', { type: 'button', class: 'try-act try-keep', onclick: () => keep() }, 'Keep');
  const backBtn = h('button', { type: 'button', class: 'try-act try-back', onclick: () => cancel() }, 'Back');
  const progEl = h('i', { 'aria-hidden': 'true' });
  const bar = h(
    'div',
    { id: 'try-bar', class: 'try-bar', role: 'region', 'aria-label': kind === 'theme' ? 'Try theme' : 'Try graph', tabindex: '-1' },
    h('div', { class: 'try-bar-in' }, prevBtn, nameEl, nextBtn, h('span', { class: 'try-sep', 'aria-hidden': 'true' }), keepBtn, backBtn),
    h('div', { class: 'try-prog', 'aria-hidden': 'true' }, progEl),
  );
  return { bar, nameEl, progEl, prevBtn, nextBtn, keepBtn, backBtn };
}

async function applyThemeStep(id, seq) {
  const wait = dress(id);
  if (wait) await wait;
  if (!active || active.kind !== 'theme' || seq !== stepSeq) return;
  const nextLight = lightFor(id);
  wear(id, nextLight, { transient: true });
  emit('theme', { id, light: nextLight, chosen: false });
}

function step(by) {
  if (!active || active.items.length < 2) return;
  const n = active.items.length;
  active.index = (active.index + by + n) % n;
  const id = active.items[active.index];
  syncBar();
  const seq = ++stepSeq;
  if (active.kind === 'theme') {
    applyThemeStep(id, seq);
  } else {
    active.showTrialGraph?.(id);
  }
}

function teardown() {
  if (!active) return null;
  const prev = active;
  active = null;
  stepSeq++;
  window.removeEventListener('keydown', onTrialKey, true);
  prev.bar?.remove();
  document.body.classList.remove('in-trial', 'in-trial-theme', 'in-trial-graph');
  return prev;
}

/** Reverts any unsaved trial look silently before another route takes over. */
export function abortTrial() {
  const prev = teardown();
  if (!prev) return;
  if (prev.kind === 'theme' && (state.theme !== prev.origTheme || state.light !== prev.origLight)) {
    wear(prev.origTheme, prev.origLight, { transient: true });
    emit('theme', { id: prev.origTheme, light: prev.origLight, chosen: false });
  }
}

export function keep() {
  const prev = teardown();
  if (!prev) return;
  const id = prev.items[prev.index];
  if (prev.kind === 'theme') {
    userSetTheme(id, { quiet: true });
    announce('Kept ' + (themes[id]?.name || id));
    hostBridge?.restoreSettings?.(`.looks .look[data-id="${CSS.escape(id)}"]`);
  } else {
    prev.chooseGraph?.(id);
    announce('Kept ' + (prev.graphs[id]?.name || id));
    hostBridge?.restoreSettings?.(`.set-graphs .set-graph[data-id="${CSS.escape(id)}"]`);
  }
}

export function cancel() {
  const prev = teardown();
  if (!prev) return;
  if (prev.kind === 'theme' && (state.theme !== prev.origTheme || state.light !== prev.origLight)) {
    wear(prev.origTheme, prev.origLight, { transient: true });
    emit('theme', { id: prev.origTheme, light: prev.origLight, chosen: false });
  }
  const sel = prev.returnFocus || (prev.kind === 'theme'
    ? `.looks .look[data-id="${CSS.escape(prev.origTheme)}"]`
    : `.set-graphs .set-graph[data-id="${CSS.escape(prev.origGraph)}"]`);
  hostBridge?.restoreSettings?.(sel);
}

const isField = t => t && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName));
const isInteractive = t => Boolean(
  t?.closest?.('button, a[href], summary, [role="button"], [role="link"], [role="tab"], [role="menuitem"], [role="option"], [role="checkbox"], [role="radio"], [role="switch"]'),
);

export function handleTrialKey(e) {
  if (!active || e.defaultPrevented || e.isComposing) return false;
  if (e.ctrlKey || e.metaKey || e.altKey) return false;
  if (isField(e.target)) return false;
  if (e.key === 'Escape') {
    e.preventDefault();
    e.stopImmediatePropagation();
    cancel();
    return true;
  }
  if (e.key === 'ArrowLeft') {
    e.preventDefault();
    e.stopImmediatePropagation();
    step(-1);
    return true;
  }
  if (e.key === 'ArrowRight') {
    e.preventDefault();
    e.stopImmediatePropagation();
    step(1);
    return true;
  }
  if (e.key === 'Enter') {
    const t = e.target;
    if (t === active.prevBtn || t === active.nextBtn || t === active.backBtn) return false;
    if (t !== active.keepBtn && isInteractive(t)) return false;
    e.preventDefault();
    e.stopImmediatePropagation();
    keep();
    return true;
  }
  return false;
}

function onTrialKey(e) {
  handleTrialKey(e);
}

function begin({ kind, items, startId, origGraph = null, returnFocus = null, graphs = null, chooseGraph = null, showTrialGraph = null }) {
  if (!hostBridge || !items.length) return;
  if (active) abortTrial();
  const idx = Math.max(0, items.indexOf(startId));
  const ui = buildBar(kind);
  active = {
    kind,
    items,
    index: idx,
    origTheme: state.theme,
    origLight: state.light,
    origGraph,
    returnFocus,
    graphs,
    chooseGraph,
    showTrialGraph,
    ...ui,
  };
  document.body.classList.add('in-trial', kind === 'theme' ? 'in-trial-theme' : 'in-trial-graph');
  document.body.append(ui.bar);
  syncBar();
  window.addEventListener('keydown', onTrialKey, true);

  if (kind === 'theme') {
    const startTheme = items[idx];
    const seq = ++stepSeq;
    const mountReader = () => {
      if (!active || active.kind !== 'theme' || seq !== stepSeq) return;
      hostBridge.renderTrial({ surface: 'reader', arg: null, query: new URLSearchParams(), hash: '#reader', state: null, trial: true });
      requestAnimationFrame(() => active?.bar?.focus({ preventScroll: true }));
    };
    if (startTheme !== state.theme) {
      Promise.resolve(dress(startTheme)).then(() => {
        if (!active || active.kind !== 'theme' || seq !== stepSeq) return;
        wear(startTheme, lightFor(startTheme), { transient: true });
        mountReader();
      });
    } else {
      mountReader();
    }
  } else {
    hostBridge.renderTrial({ surface: 'graph', arg: null, query: new URLSearchParams(), hash: '#graph', state: null, trial: true });
    requestAnimationFrame(() => active?.bar?.focus({ preventScroll: true }));
  }
}

export function startThemeTrial(startId = state.theme, { returnFocus = null } = {}) {
  begin({ kind: 'theme', items: [...themeOrder], startId, returnFocus });
}

export function startGraphTrial(startGid, { graphs, chooseGraph, showTrialGraph, returnFocus = null } = {}) {
  const items = Object.keys(graphs || {});
  begin({ kind: 'graph', items, startId: startGid, origGraph: startGid, returnFocus, graphs, chooseGraph, showTrialGraph });
}
