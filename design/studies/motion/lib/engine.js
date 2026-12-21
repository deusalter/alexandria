// engine.js — a deterministic clock for motion studies.
// A study is a pure function of time: mount() builds the scene once, render(t) poses it for any t.
// That is what makes ?t= freezes, ←/→ phase stepping, ?speed= slow motion and exact filmstrips possible.
import { E, ease } from './ease.js';
import { el, inv, clamp } from './kit.js';
import { score, curveList } from './spec.js';

export const W = 1600, H = 1000;

export function params() {
  const q = new URLSearchParams(location.search);
  return {
    solo: q.get('solo'), study: q.get('study'), tile: q.get('tile') === '1',
    loop: q.get('loop') === '1', speed: parseFloat(q.get('speed') || '1') || 1,
    t: q.has('t') ? parseFloat(q.get('t')) : null, spec: q.get('spec') === '1',
    reduced: q.get('reduced') === '1' ? true : q.get('reduced') === '0' ? false : null,
  };
}

function makeCtx(stage, state) {
  const ctx = {
    stage, A: window.ALEXANDRIA, E,
    get reduced() { return state.reduced; },
    // spatial progress: under reduced motion, a move becomes a cut at its midpoint (no travel)
    p(t, at, dur, e = 'settle') {
      if (state.reduced) return t >= at + dur * 0.5 ? 1 : 0;
      if (t <= at) return ease(e)(0); if (t >= at + dur) return 1;
      return ease(e)((t - at) / dur);
    },
    // opacity progress: under reduced motion, a short dissolve (180 ms) centred on the same midpoint
    o(t, at, dur, e = 'breath') {
      if (state.reduced) return inv(at + dur * 0.5 - 90, at + dur * 0.5 + 90, t);
      if (t <= at) return 0; if (t >= at + dur) return 1;
      return ease(e)((t - at) / dur);
    },
    // raw progress, never reduced (for things that are not motion: counters, typed text)
    r(t, at, dur, e = 'linear') { if (t <= at) return 0; if (t >= at + dur) return 1; return ease(e)((t - at) / dur); },
  };
  return ctx;
}

export async function runStudy(study, host, opt = {}) {
  const state = {
    t: 0, playing: false, stopAt: null, last: 0,
    speed: opt.speed || 1, loop: !!opt.loop,
    reduced: opt.reduced != null ? opt.reduced : matchMedia('(prefers-reduced-motion: reduce)').matches,
    frozen: opt.t != null,
  };
  if (study.css && !document.getElementById('css-' + study.id)) {
    const st = el(document.head, 'style'); st.id = 'css-' + study.id; st.textContent = study.css;
  }
  const stage = el(host, 'div', 'stage ' + (study.ground || 'paper'));
  stage.dataset.study = study.id;
  const fit = () => {
    const k = Math.min(host.clientWidth / W, host.clientHeight / H);
    const x = (host.clientWidth - W * k) / 2, y = (host.clientHeight - H * k) / 2;
    stage.style.transform = `translate(${x}px,${y}px) scale(${k})`;
  };
  fit(); new ResizeObserver(fit).observe(host);
  const ctx = makeCtx(stage, state);
  const inst = await study.mount(stage, ctx);
  const D = study.duration;
  const listeners = new Set();
  const draw = () => { inst.render(state.t); for (const f of listeners) f(state.t); };

  let raf = 0;
  const tick = (now) => {
    raf = 0;
    if (!state.playing) return;
    const dt = Math.min(64, now - state.last); state.last = now;
    state.t += dt * state.speed;
    if (state.stopAt != null && state.t >= state.stopAt) { state.t = state.stopAt; state.stopAt = null; state.playing = false; }
    if (state.t >= D) {
      if (state.loop) state.t = state.t % D;
      else { state.t = D; state.playing = false; if (api.onend) api.onend(); }
    }
    draw();
    if (state.playing) raf = requestAnimationFrame(tick);
  };
  const play = () => { if (state.frozen) return; state.playing = true; state.last = performance.now(); if (!raf) raf = requestAnimationFrame(tick); };

  const bounds = () => [0, ...(study.phases || []).map((p) => p.at).filter((a) => a > 0), D];
  const api = {
    study, stage, state, inst, duration: D, phases: study.phases || [],
    seek(t) { state.playing = false; state.stopAt = null; state.t = clamp(t, 0, D); draw(); return state.t; },
    replay() { state.frozen = false; state.t = 0; state.stopAt = null; draw(); play(); },
    play, pause() { state.playing = false; },
    next() {
      state.frozen = false;
      const b = bounds(); const nx = b.find((x) => x > state.t + 1);
      if (nx == null) return api.replay();
      state.stopAt = nx; play();
    },
    prev() {
      const b = bounds(); const pv = [...b].reverse().find((x) => x < state.t - (state.playing ? 300 : 1));
      api.seek(pv ?? 0);
    },
    setReduced(v) { state.reduced = v; document.documentElement.classList.toggle('reduced', v); draw(); },
    setLoop(v) { state.loop = v; },
    onTime(f) { listeners.add(f); },
    onend: null,
  };
  document.documentElement.classList.toggle('reduced', state.reduced);
  if (opt.t != null) { state.t = clamp(opt.t, 0, D); draw(); }
  else if (opt.poster != null) { state.t = opt.poster; draw(); }
  else { draw(); play(); }
  window.MOTION = api;
  document.documentElement.dataset.ready = '1';
  return api;
}

export function keys(api, extra = {}) {
  addEventListener('keydown', (e) => {
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    if (e.code === 'Space') { e.preventDefault(); api.replay(); }
    else if (e.key === 'ArrowRight') { e.preventDefault(); api.next(); }
    else if (e.key === 'ArrowLeft') { e.preventDefault(); api.prev(); }
    else if (e.key === 'm' || e.key === 'M') api.setReduced(!api.state.reduced);
    else if (e.key === 'l' || e.key === 'L') api.setLoop(!api.state.loop);
    else if (extra[e.key]) extra[e.key](e);
  });
}

// ── Modes ──────────────────────────────────────────────────────────────────────────────────────
export async function solo(study, P) {
  document.body.className = 'mode-solo';
  const host = el(document.body, 'div', 'solo-host');
  const api = await runStudy(study, host, P.tile && P.t == null ? { ...P, poster: study.poster ?? 0 } : P);
  host.addEventListener('click', () => api.replay());
  // discreet spec overlay (S)
  const ov = el(document.body, 'div', 'spec-overlay');
  const sc = score(study, { width: Math.min(1500, innerWidth - 80) });
  el(ov, 'div', 'so-h').innerHTML = `<span class="so-n">${study.n}</span> ${study.title} <span class="so-q">${study.question}</span>`;
  ov.appendChild(sc.el);
  api.onTime((t) => sc.setTime(t));
  sc.setTime(api.state.t);
  if (P.spec) ov.classList.add('on');
  keys(api, { s: () => ov.classList.toggle('on'), S: () => ov.classList.toggle('on') });
  if (P.tile) tileBridge(api, study);
  return api;
}

function tileBridge(api, study) {
  api.setLoop(false);
  addEventListener('message', (e) => {
    const m = e.data && e.data.motion; if (!m) return;
    if (m === 'play') { api.setLoop(true); api.replay(); }
    else if (m === 'once') { api.setLoop(false); api.onend = () => { api.onend = null; api.seek(study.poster ?? 0); }; api.replay(); }
    else if (m === 'rest') { api.setLoop(false); api.onend = null; api.seek(study.poster ?? 0); }
  });
  if (parent !== window) parent.postMessage({ motionReady: study.id }, '*');
  if (parent !== window) api.onTime((t) => parent.postMessage({ motionT: study.id, t }, '*'));
}

export async function studyView(study, P, all) {
  document.body.className = 'mode-study';
  document.title = `${study.n} ${study.title} — Motion studies — Alexandria`;
  const wrap = el(document.body, 'div', 'sv');
  const head = el(wrap, 'header', 'sv-head');
  const i = all.indexOf(study);
  const prev = all[(i - 1 + all.length) % all.length], next = all[(i + 1) % all.length];
  head.innerHTML = `<a class="sv-back" href="./">Motion studies</a><span class="sv-n">${study.n}</span><h1>${study.title}</h1>
    <nav><a href="?study=${prev.id}" title="${prev.title}">‹ ${prev.n}</a><a href="?study=${next.id}" title="${next.title}">${next.n} ›</a></nav>`;
  const main = el(wrap, 'div', 'sv-main');
  const host = el(main, 'div', 'sv-stage');
  const side = el(main, 'aside', 'sv-side');
  side.innerHTML = `<p class="sv-q"><span>Question</span>${study.question}</p><p class="sv-a"><span>Answer</span>${study.answer}</p>`;
  side.appendChild(curveList(study));
  const foot = el(wrap, 'div', 'sv-score');
  const api = await runStudy(study, host, { ...P, loop: P.loop });
  host.addEventListener('click', () => api.replay());
  const sc = score(study, { width: foot.clientWidth || 1000 });
  foot.appendChild(sc.el);
  api.onTime((t) => sc.setTime(t)); sc.setTime(api.state.t);
  const legend = el(wrap, 'div', 'sv-keys');
  legend.innerHTML = `<kbd>Space</kbd> replay <kbd>←</kbd><kbd>→</kbd> phases <kbd>L</kbd> loop <kbd>M</kbd> reduced motion <span class="sv-links"><a href="?solo=${study.id}&loop=1">solo</a> <a href="?study=${study.id}&speed=0.25">¼ speed</a></span>`;
  keys(api);
  return api;
}
