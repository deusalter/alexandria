// A name through a book: the printer's swelled rule.
import * as kit from '../../js/theme-kit.js';

export function strand(g, { from, to, half, unit: u }) {
  let up = '', down = ''; for (let x = from; x <= to + .1; x += 1.5 * u) { const m = Math.max(.32 * u, (half(x) - .8 * u) * .62); up += (up ? 'L' : 'M') + x.toFixed(1) + ' ' + (-m).toFixed(2); down = 'L' + x.toFixed(1) + ' ' + m.toFixed(2) + down; }
  g.append(kit.shape('path', { d: up + down + 'Z', fill: 'currentColor' }));
}
