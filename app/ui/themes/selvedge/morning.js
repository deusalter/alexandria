// Selvedge's morning: the day is worked in cross stitch, the blackletter's own squares counted out on the cloth.
import { figure, inked } from '../../js/figure.js';
import { h, state } from '../../js/theme-kit.js';

const DAYS = ['sun', 'lapis', 'scarlet', 'leaf', 'violet', 'azur', 'rose']; // Sunday first
/** The side of one square of a face that is made of squares, in the pixels of a figure 480 high. */
function pitch(px) {
  const edges = [];
  for (let y = 4; y < px.h; y += 9) for (let x = 1; x < px.w; x++) if ((px.at(x, y) > .5) !== (px.at(x - 1, y) > .5)) edges.push(x);
  if (edges.length < 8) return 0;
  const from = Math.min(...edges); let best = 0;
  for (let p = 12; p < 90; p += .25) { let off = 0; for (const x of edges) { const q = (x - from) / p; off += Math.abs(q - Math.round(q)); } if (off / edges.length < .045) best = p; }
  return best;
}
export const day = tintRgb => function (el, { number, weekday, seed, tall, unit: u }) {
  const face = (px) => `${px}px "Jacquard 24"`, big = figure(number, face, 480), side = pitch(inked(big)), f = figure(number, face, tall, tall * 1.06), night = state.light === 'night';
  const square = side ? side * f.h / 480 : f.h / 14, each = Math.max(1, Math.round(square / (5.2 * u))), s = square / each, px = inked(f, 1), cols = Math.round(f.w / s), rows = Math.round(f.h / s), pad = Math.ceil(18 * u);
  const dpr = Math.min(2, devicePixelRatio || 1), c = h('canvas', { width: Math.round((f.w + 2 * pad) * dpr), height: Math.round((f.h + 2 * pad) * dpr), style: { left: -pad + 'px', top: -pad + 'px', width: f.w + 2 * pad + 'px', height: f.h + 2 * pad + 'px' } }), g = c.getContext('2d');
  Object.assign(el.style, { width: f.w + 'px', height: f.h + 'px' }); el.append(c); g.scale(dpr, dpr); g.translate(pad, pad); g.lineCap = 'round';
  let q = seed * 7919 + 13; const r = () => (q = (Math.imul(1664525, q) + 1013904223) >>> 0) / 4294967296, dye = DAYS[weekday];
  // The cloth: its holes, counted a little past the number.
  g.fillStyle = night ? 'rgba(255,255,255,.13)' : 'rgba(28,32,48,.16)'; const past = Math.floor(pad / s) - .5;
  for (let y = -past; y <= rows + past; y++) for (let x = -past; x <= cols + past; x++) { g.beginPath(); g.arc(x * s, y * s, .55 * u, 0, 7); g.fill(); }
  const over = (x0, y0, x1, y1, tone) => { for (const [w, t, dx] of [[.5, -.2, .5], [.42, 0, 0], [.15, .26, -.6]]) { g.strokeStyle = tintRgb(dye, Math.max(0, Math.min(.99, tone + t))); g.lineWidth = s * w; g.beginPath(); g.moveTo(x0 + dx * .4 * u, y0 + dx * .4 * u); g.lineTo(x1 + dx * .4 * u, y1 + dx * .4 * u); g.stroke(); } };
  for (let y = 0; y < rows; y++) for (let x = 0; x < cols; x++) {
    if (px.at((x + .5) * s, (y + .5) * s) < .5) continue;
    const X = x * s, Y = y * s, i = s * .14, j = () => (r() - .5) * s * .1, tone = (night ? .5 : .4) + .12 * (1 - y / rows) + (r() - .5) * .08;
    over(X + i + j(), Y + s - i + j(), X + s - i + j(), Y + i + j(), tone - .06); over(X + i + j(), Y + i + j(), X + s - i + j(), Y + s - i + j(), tone + .05);
  }
}
