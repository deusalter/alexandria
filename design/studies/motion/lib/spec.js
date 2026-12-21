// spec.js — draws a study's motion spec as a score: one row per movement, a bar for when it happens,
// its curve drawn small, and its numbers. Used by the study view, the solo overlay and the gallery.
import { ease, sample } from './ease.js';

const NS = 'http://www.w3.org/2000/svg';
const s = (tag, attrs = {}, parent) => { const e = document.createElementNS(NS, tag); for (const k in attrs) e.setAttribute(k, attrs[k]); if (parent) parent.appendChild(e); return e; };

export const span = (it) => it.dur + (it.stagger ? it.stagger.each * (it.stagger.count - 1) : 0);

export function curvePath(e, w, h, pad = 2) {
  const pts = sample(e, 60);
  // springs overshoot: map y in [-0.15, 1.2]
  const lo = -0.12, hi = 1.18;
  return pts.map(([x, y], i) => `${i ? 'L' : 'M'}${(pad + x * (w - 2 * pad)).toFixed(1)},${(h - pad - ((y - lo) / (hi - lo)) * (h - 2 * pad)).toFixed(1)}`).join('');
}

export function curveSvg(e, w = 40, h = 26, cls = 'curve') {
  const g = s('svg', { width: w, height: h, viewBox: `0 0 ${w} ${h}`, class: cls });
  const lo = -0.12, hi = 1.18; const y0 = h - 2 - ((0 - lo) / (hi - lo)) * (h - 4), y1 = h - 2 - ((1 - lo) / (hi - lo)) * (h - 4);
  s('line', { x1: 2, x2: w - 2, y1: y0, y2: y0, class: 'base' }, g);
  s('line', { x1: 2, x2: w - 2, y1: y1, y2: y1, class: 'base' }, g);
  s('path', { d: curvePath(e, w, h), class: 'c' }, g);
  return g;
}

const ms = (v) => (v >= 1000 ? (v / 1000).toFixed(v % 100 ? 2 : 1).replace(/\.?0+$/, '') + ' s' : Math.round(v) + ' ms');
export const fmt = ms;

// Full score: returns { el, setTime(t) }
export function score(study, { width = 1000, compact = false } = {}) {
  const items = study.spec; const D = study.duration;
  const root = document.createElement('div'); root.className = 'score' + (compact ? ' compact' : '');
  const labelW = compact ? 0 : 250, curveW = compact ? 0 : 46, numW = compact ? 0 : 150;
  const barX = labelW + curveW + numW, barW = width - barX - 8;
  const rowH = compact ? 7 : 25, top = compact ? 4 : 30;
  const H = top + items.length * rowH + (compact ? 4 : 12);
  const g = s('svg', { width, height: H, viewBox: `0 0 ${width} ${H}`, class: 'score-svg' }, root);
  const X = (t) => barX + (t / D) * barW;
  // second ticks
  for (let t = 0; t <= D; t += 1000) {
    s('line', { x1: X(t), x2: X(t), y1: top - (compact ? 3 : 8), y2: H - 4, class: 'tick' }, g);
    if (!compact) { const tx = s('text', { x: X(t) + 3, y: top - 12, class: 'tick-l' }, g); tx.textContent = (t / 1000) + 's'; }
  }
  // phases
  for (const p of study.phases || []) {
    s('line', { x1: X(p.at), x2: X(p.at), y1: compact ? 0 : 2, y2: H - 2, class: 'phase' }, g);
    if (!compact) { const tx = s('text', { x: X(p.at) + 4, y: 10, class: 'phase-l' }, g); tx.textContent = p.name; }
  }
  items.forEach((it, i) => {
    const y = top + i * rowH;
    const e = ease(it.ease);
    if (!compact) {
      const tl = s('text', { x: 0, y: y + rowH * 0.62, class: 'row-l' }, g); tl.textContent = it.name;
      const cg = s('g', { transform: `translate(${labelW},${y + 1})` }, g);
      const cw = 38, ch = rowH - 3;
      s('path', { d: curvePath(e, cw, ch), class: 'row-c' }, cg);
      const nt = s('text', { x: labelW + curveW, y: y + rowH * 0.62, class: 'row-n' }, g);
      nt.textContent = `${ms(it.at)} +${ms(it.dur)}${it.stagger ? ` ·${it.stagger.each}×${it.stagger.count}` : ''}`;
    }
    const bh = compact ? 4 : 9, by = y + (rowH - bh) / 2;
    s('rect', { x: X(it.at), y: by, width: Math.max(1.5, X(it.at + it.dur) - X(it.at)), height: bh, class: 'bar ' + (it.voice || '') }, g);
    if (it.stagger) {
      s('rect', { x: X(it.at + it.dur), y: by + bh * 0.25, width: Math.max(0, X(it.at + span(it)) - X(it.at + it.dur)), height: bh * 0.5, class: 'bar-tail ' + (it.voice || '') }, g);
    }
  });
  const head = s('line', { x1: X(0), x2: X(0), y1: 0, y2: H, class: 'playhead' }, g);
  return { el: root, setTime(t) { const x = X(Math.max(0, Math.min(D, t))); head.setAttribute('x1', x); head.setAttribute('x2', x); } };
}

// The list form: each movement with its curve at legible size and the stagger rule in words.
export function curveList(study) {
  const root = document.createElement('ol'); root.className = 'curves';
  for (const it of study.spec) {
    const li = document.createElement('li');
    const e = ease(it.ease);
    li.appendChild(curveSvg(e, 54, 34));
    const t = document.createElement('div'); t.className = 'cl-t';
    t.innerHTML = `<b>${it.name}</b><span class="num">${ms(it.at)} · ${ms(it.dur)}${it.stagger ? ` · stagger ${it.stagger.each} ms × ${it.stagger.count}` : ''}</span><span class="crv">${e.label}</span>${it.note ? `<i>${it.note}</i>` : ''}`;
    li.appendChild(t); root.appendChild(li);
  }
  return root;
}
