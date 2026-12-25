// Proof's morning: the day in two spot inks, each through its own screen, the second a little out of register.
import { figure, shaded } from '../../js/figure.js';
import { state } from '../../js/theme-kit.js';

export function day(el, { number, weekday, tall, unit: u }) {
  const night = state.light === 'night', f = figure(number, (px) => `700 ${px}px "Newsreader"`, tall, tall * 1.06), pad = 16 * u, warm = night ? [255, 122, 92] : [235, 78, 48], cold = night ? [120, 140, 255] : [43, 59, 217], [one, two] = weekday % 2 ? [cold, warm] : [warm, cold];
  // a dot of the screen: how far x, y lies inside it, for so much ink
  const dot = (x, y, a, pitch, ink) => { const c = Math.cos(a), s = Math.sin(a), X = (x * c + y * s) / pitch, Y = (y * c - x * s) / pitch, q = Math.hypot(X - Math.round(X), Y - Math.round(Y)); return Math.max(0, Math.min(1, (Math.sqrt(ink) * .72 - q) * pitch + .5)); };
  Object.assign(el.style, { width: f.w + 'px', height: f.h + 'px' });
  const inkOf = [], W = Math.ceil(f.w + 2 * pad) + 1;
  shaded(el, f, pad, (x, y, d) => { const key = Math.round(y + pad) * W + Math.round(x + pad); inkOf[key] = d; return [0, 0, 0, 0]; }).remove();
  const near = (x, y) => inkOf[Math.round(y + pad) * W + Math.round(x + pad)] ?? 99;
  shaded(el, f, pad, (x, y, d) => {
    const up = y / f.h, a = d < 0 ? dot(x, y, .26, 4.6 * u, .42 + .6 * up) : 0, e = near(x - 5 * u, y - 4 * u), b = e < 0 ? dot(x, y, 1.31, 4.6 * u, 1.05 - .75 * up) : 0;
    if (!a && !b) return [0, 0, 0, 0];
    const mul = night ? (p, q) => 255 - (255 - p) * (255 - q) / 255 : (p, q) => p * q / 255, base = night ? 0 : 255, tint = (c, k) => c.map((v) => (night ? v * k : 255 - (255 - v) * k)), A = tint(a ? one : [base, base, base], a), B = tint(b ? two : [base, base, base], b);
    return [mul(A[0], B[0]), mul(A[1], B[1]), mul(A[2], B[2]), Math.max(a, b)];
  });
}
