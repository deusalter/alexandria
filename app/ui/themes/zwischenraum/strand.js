// A name through a book, as sound is printed beside the pictures of a film: silent where it is thin, loud where it is named.
import * as kit from '../../js/theme-kit.js';

export function strand(g, { from, to, half, seed, unit: u }) {
  const loud = kit.wander(seed + 2); let up = '', down = ''; for (let i = 0, x = from; x <= to + .1; x = from + ++i * 1.15 * u) { const m = half(x), v = Math.max(.35 * u, m < 1.3 * u ? .4 * u : m * (.4 + .72 * Math.abs(loud(i / 1.4)))); up += (up ? 'L' : 'M') + x.toFixed(1) + ' ' + (-v).toFixed(1); down = 'L' + x.toFixed(1) + ' ' + v.toFixed(1) + down; }
  g.append(kit.shape('path', { d: up + down + 'Z', fill: 'currentColor' }));
}

/** Where you are: the slit the light falls through, between its two marks. */
export function here(g, { height, unit: u }) {
  const b = height / 2, put = (d, more) => g.append(kit.shape('path', { d, fill: 'none', stroke: 'currentColor', 'stroke-width': u, 'stroke-linecap': 'round', 'stroke-linejoin': 'round', ...more }));
  put(`M0 ${-b}V${b}`, { 'stroke-width': 1.3 * u, 'stroke-linecap': 'butt' });
  put(`M${-3.6 * u} ${-b}H${3.6 * u}L0 ${-b + 5.4 * u}ZM${-3.6 * u} ${b}H${3.6 * u}L0 ${b - 5.4 * u}Z`, { fill: 'currentColor', stroke: 'none' });
}
