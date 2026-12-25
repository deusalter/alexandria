// Lucubration's morning: the day burns, hottest at its foot, and lights the dark round it.
import { figure, shaded } from '../../js/figure.js';
import { state, wander } from '../../js/theme-kit.js';

export function day(el, { number, seed, tall, unit: u }) {
  const night = state.light === 'night', f = figure(number, (px) => `600 ${px}px "Cormorant Garamond"`, tall, tall * 1.06), pad = 46 * u, r = wander(seed), s = wander(seed + 5), grain = (x, y) => { const q = Math.sin(x * 127.1 + y * 311.7) * 43758.5453; return q - Math.floor(q); };
  const mix = (a, b, t) => a.map((v, i) => v + (b[i] - v) * Math.max(0, Math.min(1, t))), white = night ? [255, 246, 220] : [122, 52, 10], gold = night ? [246, 184, 92] : [196, 98, 24], ember = night ? [192, 84, 44] : [226, 160, 70];
  Object.assign(el.style, { width: f.w + 'px', height: f.h + 'px' });
  shaded(el, f, pad, (x, y, d) => {
    const up = 1 - y / f.h, lick = d - Math.max(0, r(x / (9 * u)) * .6 + s(x / (4 * u) + y / (30 * u)) * .5) * 5 * u * Math.max(0, up), n = grain(Math.round(x * 2), Math.round(y * 2));
    if (d < .5) { const core = Math.min(1, -d / (4.5 * u)); return [...mix(mix(ember, gold, core * 1.6), white, core * 1.2 - .25 - up * .35), Math.min(1, .5 - d)]; }
    const glow = Math.exp(-Math.max(0, lick) / (9 * u)) * .62 + Math.exp(-Math.max(0, lick) / (24 * u)) * .2, edge = Math.min(1, Math.max(0, (Math.min(x + pad, f.w + pad - x, y + pad, f.h + pad - y)) / (26 * u))); return [...mix(ember, gold, glow), (glow + (n - .5) * .09 * (glow > .03 ? 1 : 0)) * edge * (night ? 1 : .8)];
  });
}
