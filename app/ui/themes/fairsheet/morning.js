// Fairsheet's morning: the day is an island, its shore surveyed, the water shoaling round it.
import { figure, shaded } from '../../js/figure.js';
import { state, wander } from '../../js/theme-kit.js';

const hex = (c) => [1, 3, 5].map((i) => parseInt(c.slice(i, i + 2), 16)), mix = (a, b, t) => a.map((v, i) => v + (b[i] - v) * t);
export function day(el, { number, seed, tall, unit: u }) {
  const night = state.light === 'night', f = figure(number, (px) => `600 ${px}px "STIX Two Text"`, tall, tall * 1.06), r = wander(seed), pad = 34 * u;
  const land = hex(night ? '#8A7B4E' : '#E4C98A'), high = hex(night ? '#A6925A' : '#D3AE63'), shore = hex(night ? '#D8CFB4' : '#2B2A26'), shoal = hex(night ? '#2E6A80' : '#8CB9C4'), deep = hex(night ? '#17384A' : '#C3D6D3');
  Object.assign(el.style, { width: f.w + 'px', height: f.h + 'px' });
  shaded(el, f, pad, (x, y, d0) => {
    const d = d0 + (r(x / (13 * u)) + r(y / (11 * u) + 40)) * 1.1 * u, line = (at, w) => Math.max(0, Math.min(1, w / 2 + .5 - Math.abs(d - at)));
    const coast = line(0, 1.5 * u); if (coast > .01 && d > -1.5 * u && d < 1.5 * u) return [...mix(d < 0 ? land : shoal, shore, coast), 1];
    if (d < 0) return [...mix(land, high, .8 * line(-5 * u, .9 * u) + .8 * line(-10 * u, .9 * u)), 1];
    const rings = Math.max(line(6 * u, .9 * u), .8 * line(14 * u, .8 * u), .55 * line(25 * u, .7 * u)), wash = d < 6 * u ? .62 : d < 14 * u ? .4 : d < 25 * u ? .2 : 0;
    return [...mix(mix(shoal, deep, Math.min(1, d / (25 * u))), shoal, rings), Math.max(wash, rings)];
  });
}
