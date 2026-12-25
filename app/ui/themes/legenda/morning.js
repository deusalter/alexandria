// Legenda's morning: the day in coloured pencil, gone over twice, the paper's tooth showing.
import { figure, shaded } from '../../js/figure.js';
import { state, wander } from '../../js/theme-kit.js';

const PENCILS = [['#2438C8', '#F2B705'], ['#1E7A5A', '#F2B705'], ['#C8322B', '#F08A24'], ['#2438C8', '#5FB3D9'], ['#7A3A9A', '#E0567C'], ['#1E7A5A', '#5FB3D9'], ['#C8322B', '#F2B705']], hex = (c) => [1, 3, 5].map((i) => parseInt(c.slice(i, i + 2), 16));
export function day(el, { number, weekday, seed, tall, unit: u }) {
  const night = state.light === 'night', [one, two] = PENCILS[weekday].map(hex).map((c) => (night ? c.map((v) => v + (255 - v) * .42) : c)), f = figure(number, (px) => `800 ${px}px "Bodoni Moda"`, tall, tall * 1.06, 3.4 * u), pad = 14 * u, a = wander(seed), b = wander(seed + 9), t = wander(seed + 31);
  const tooth = (x, y) => .5 + .5 * Math.sin(x * 2.1 / u + 4 * t(y / (3 * u))) * Math.sin(y * 1.9 / u + 4 * t(x / (3 * u) + 50));
  // strokes of a pencil across, at an angle: each has its own weight, and ends a little over or short of the edge
  const go = (x, y, d, ang, gap, w, sd) => { const c = Math.cos(ang), s = Math.sin(ang), across = (x * c + y * s) / gap, along = y * c - x * s, n = Math.floor(across + .3 * w(along / (40 * u))), at = across + .3 * w(along / (40 * u)) - n, end = w(n * 1.7 + sd) * 3.2 * u; return d + end < 0 ? Math.max(0, 1 - Math.abs(at - .5) * 1.75) * (.62 + .38 * w(n * 3.3 + sd + 5)) : 0; };
  Object.assign(el.style, { width: f.w + 'px', height: f.h + 'px' });
  shaded(el, f, pad, (x, y, d) => {
    const g = tooth(x, y), k = Math.min(1, go(x, y, d, .75, 3.3 * u, a, 1) * 1.5) * (.55 + .45 * g), m = Math.min(1, go(x, y, d + 1.5 * u, -.5, 4.6 * u, b, 7) * 1.3) * (.4 + .5 * g), rim = Math.max(0, 1 - Math.abs(d + 1.2 * u + a(x / (17 * u)) * 1.1 * u) / (1.1 * u)) * (.6 + .4 * g), p = Math.max(k, rim), al = 1 - (1 - p) * (1 - m * .8);
    if (al < .02) return [0, 0, 0, 0];
    return [...one.map((v, i) => { const over = night ? 255 - (255 - v) * (255 - two[i] * m) / 255 : v * (255 - (255 - two[i]) * m) / 255; return (over * p + two[i] * m * .8 * (1 - p)) / al; }), al];
  });
}
