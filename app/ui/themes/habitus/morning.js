// Habitus's morning: the day drawn as a specimen, in stipple, dark where it turns from the light.
import { figure, inked, shaded } from '../../js/figure.js';
import { h, state } from '../../js/theme-kit.js';

export function day(el, { number, seed, tall, unit: u }) {
  const night = state.light === 'night', f = figure(number, (px) => `700 ${px}px "Bodoni Moda"`, tall, tall * 1.06, 2.8 * u), pad = 12 * u, W = Math.ceil(f.w + 2 * pad) + 2, far = [], ink = getComputedStyle(el).color.match(/[\d.]+/g).slice(0, 3).map(Number); Object.assign(el.style, { width: f.w + 'px', height: f.h + 'px' });
  shaded(el, f, pad, (x, y, d) => { far[Math.round(y + pad) * W + Math.round(x + pad)] = d; return [...ink, Math.max(0, Math.min(1, .55 * u + .5 - Math.abs(d)))]; });
  const at = (x, y) => far[Math.round(y + pad) * W + Math.round(x + pad)] ?? 99, dpr = Math.min(2, devicePixelRatio || 1), c = h('canvas', { width: Math.round((f.w + 2 * pad) * dpr), height: Math.round((f.h + 2 * pad) * dpr), style: { left: -pad + 'px', top: -pad + 'px', width: f.w + 2 * pad + 'px', height: f.h + 2 * pad + 'px' } }), g = c.getContext('2d');
  el.append(c); g.scale(dpr, dpr); g.translate(pad, pad); g.fillStyle = getComputedStyle(el).color;
  let q = seed * 7919 + 13; const r = () => (q = (Math.imul(1664525, q) + 1013904223) >>> 0) / 4294967296, step = 1.75 * u;
  for (let y = -2 * u; y < f.h; y += step) for (let x = -2 * u; x < f.w + 6 * u; x += step) {
    const X = x + (r() - .5) * step * 1.3, Y = y + (r() - .5) * step * 1.3, d = at(X, Y); if (d >= 0) continue;
    // lit from the upper left: the far side of every stroke is dark, and there is a little light thrown back at its very edge
    const lit = at(X + 5 * u, Y + 5 * u) - d, k = Math.min(1, Math.max(.09, .1 + lit / (7 * u) * .95)) * (d > -1.6 * u ? .7 : 1); if (r() > k) continue;
    g.beginPath(); g.arc(X, Y, (.55 + .5 * k) * u, 0, 7); g.fill();
  }
  if (night) c.style.opacity = .95;
}
