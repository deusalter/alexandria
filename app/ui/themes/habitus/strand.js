// A name through a book, as a specimen: a creeping stem that swells where it fed, with its rootlets, shaded in stipple.
import * as kit from '../../js/theme-kit.js';

export function strand(g, { from, to, half, seed, unit: u }) {
  const drift = kit.wander(seed + 3), rough = kit.wander(seed + 17), mid = (x) => drift(x / (60 * u)) * 2 * u, body = (x) => { let sum = 0; for (let k = -3; k <= 3; k++) sum += (4 - Math.abs(k)) * half(Math.min(to, Math.max(from, x + k * 2.4 * u))); return Math.max(.5 * u, (sum / 16 - .7 * u) * .9 * Math.sqrt(Math.min(1, Math.max(0, Math.min(x - from, to - x)) / (5 * u)))); }, p = (x, y) => x.toFixed(1) + ' ' + y.toFixed(1); let up = '', down = '', hair = '', dots = '';
  for (let x = from; x <= to + .1; x += 1.6 * u) { const m = body(x) * (1 + .12 * rough(x / (5 * u))); up += (up ? 'L' : 'M') + p(x, mid(x) - m); down = 'L' + p(x, mid(x) + m) + down; }
  for (let x = from, i = 0; x < to; i++) { const m = body(x), side = rough(i * 3.7) > 0 ? 1 : -1, lean = 2.4 * u * rough(i * 1.3), long = (1.6 + 2.6 * Math.abs(rough(i * 2.1))) * u; if (m > 1.05 * u && x > from + 2 * u) { hair += `M${p(x, mid(x) + side * m)}q${p(lean * .2, side * long * .6)} ${p(lean, side * long)}`; for (let k = 0; k < m / (1.1 * u); k++) dots += `M${p(x + 1.6 * u * rough(i + k * 9.1), mid(x) + m * (.1 + .75 * Math.abs(rough(i * 1.9 + k * 5.3))))}h0`; } x += (m > 1.05 * u ? 2.7 : 7) * u; }
  g.append(kit.shape('path', { d: up + down + 'Z', fill: 'currentColor', 'fill-opacity': .13, stroke: 'currentColor', 'stroke-width': .7 * u, 'stroke-linejoin': 'round' }), kit.shape('path', { d: hair, fill: 'none', stroke: 'currentColor', 'stroke-width': .55 * u }), kit.shape('path', { d: dots, fill: 'none', stroke: 'currentColor', 'stroke-width': 1.05 * u, 'stroke-linecap': 'round' }));
}

/** Where you are: the pin that holds the specimen. */
export function here(g, { height, unit: u }) {
  const b = height / 2, put = (d, more) => g.append(kit.shape('path', { d, fill: 'none', stroke: 'currentColor', 'stroke-width': u, 'stroke-linecap': 'round', 'stroke-linejoin': 'round', ...more }));
  put(`M0 ${-b + 3 * u}V${b}`, { 'stroke-width': 1.1 * u });
  put(`M0 ${-b + 2.6 * u}h.01`, { 'stroke-width': 5.6 * u });
}
