// A pen and coloured pencils in a hand, for the beasts drawn beside your words.
import { colours, dice, drift } from '../../js/nothing.js';

/** What there is to draw with on `to`, a sheet of nothing.js. u: one pixel, scaled. */
export function hand(el, to, u, seed) {
  const c = colours(el), r = dice(seed), n = drift(seed % 67); let turn = 0; to.lineCap = to.lineJoin = 'round';
  const shape = (pts) => { const p = new Path2D(); pts.forEach(([x, y], i) => (i ? p.lineTo(x, y) : p.moveTo(x, y))); p.closePath(); return p; };
  return {
    c, r, n, shape,
    /** A line that presses, lifts and never runs quite true. at, from: two pieces with the same at, where one begins as the other ends, are one line. */
    line(pts, wide = 2.2, loose = 1, { at = turn++ * 7.3, from = 0, ink = c('--p-you') } = {}) {
      to.strokeStyle = ink; to.globalAlpha = 1; let px, py;
      pts.forEach(([x, y], i) => { const k = from + i, a = x + (n(k * .11, at) - .5) * loose * 2 * u, b = y + (n(k * .11, at + 3) - .5) * loose * 2 * u; if (i) { to.lineWidth = wide * u * (.55 + .8 * n(k * .09, at + 6)); to.beginPath(); to.moveTo(px, py); to.lineTo(a, b); to.stroke(); } px = a; py = b; });
    },
    curve(p, k = 16) { const out = []; for (let s = 0; s + 3 < p.length; s += 3) for (let i = s ? 1 : 0; i <= k; i++) { const t = i / k, q = 1 - t; out.push([0, 1].map((d) => q * q * q * p[s][d] + 3 * q * q * t * p[s + 1][d] + 3 * q * t * t * p[s + 2][d] + t * t * t * p[s + 3][d])); } return out; },
    ring: (x, y, q, k = 24) => Array.from({ length: k + 1 }, (_, i) => [x + Math.cos(i / k * Math.PI * 2) * q, y + Math.sin(i / k * Math.PI * 2) * q]),
    wipe(pts) { to.save(); to.globalAlpha = 1; to.globalCompositeOperation = 'destination-out'; to.fill(shape(pts)); to.restore(); },
    /** Pencil inside an outline: strokes that all lean one way and leave the paper showing. */
    pencil(pts, colour, lean, gap = 2.9, alpha = .9) {
      const xs = pts.map((p) => p[0]), ys = pts.map((p) => p[1]), ax = Math.min(...xs), ay = Math.min(...ys), bx = Math.max(...xs), by = Math.max(...ys), long = Math.hypot(bx - ax, by - ay), mx = (ax + bx) / 2, my = (ay + by) / 2, dx = Math.cos(lean), dy = Math.sin(lean);
      to.save(); to.clip(shape(pts)); to.strokeStyle = colour;
      for (let d = -long / 2; d < long / 2; d += gap * u * (.7 + .6 * r())) { let px = null, py; for (let t = -long / 2; t < long / 2; t += 9 * u) { const x = mx - dy * d + dx * t + (r() - .5) * 1.4 * u, y = my + dx * d + dy * t + (r() - .5) * 1.4 * u; if (px !== null && Math.max(x, px) > ax && Math.min(x, px) < bx && Math.max(y, py) > ay && Math.min(y, py) < by) { to.globalAlpha = alpha * (.35 + .65 * n(x / (26 * u), y / (26 * u))); to.lineWidth = (1.4 + 1.7 * n(x / (40 * u), d)) * u; to.beginPath(); to.moveTo(px, py); to.lineTo(x, y); to.stroke(); } px = x; py = y; } }
      to.restore();
    },
  };
}
