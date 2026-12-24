// A name through a book, as sound is printed beside the pictures of a film: silent where it is thin, loud where it is named.
import * as kit from '../../js/theme-kit.js';

export function strand(g, { from, to, half, seed, unit: u }) {
  const loud = kit.wander(seed + 2); let up = '', down = ''; for (let i = 0, x = from; x <= to + .1; x = from + ++i * 1.15 * u) { const m = half(x), v = Math.max(.35 * u, m < 1.3 * u ? .4 * u : m * (.4 + .72 * Math.abs(loud(i / 1.4)))); up += (up ? 'L' : 'M') + x.toFixed(1) + ' ' + (-v).toFixed(1); down = 'L' + x.toFixed(1) + ' ' + v.toFixed(1) + down; }
  g.append(kit.shape('path', { d: up + down + 'Z', fill: 'currentColor' }));
}
