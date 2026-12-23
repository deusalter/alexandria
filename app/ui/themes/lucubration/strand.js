// A name through a book, as light: a wick that burns up where there is more of it.
import * as kit from '../../js/theme-kit.js';

export function strand(g, { from, to, hits, half, unit: u }) {
  const glow = (far, least) => { let up = '', down = ''; for (let x = from - 3 * u; x <= to + 3 * u; x += 2 * u) { const m = Math.max(least * u, half(x) * far); up += (up ? 'L' : 'M') + x.toFixed(1) + ' ' + (-m).toFixed(1); down = 'L' + x.toFixed(1) + ' ' + m.toFixed(1) + down; } return up + down + 'Z'; };
  for (const [far, least, dim] of [[1.7, .9, .1], [1.25, .7, .16], [.85, .5, .28], [.45, .4, .75]]) g.append(kit.shape('path', { d: glow(far, least), fill: 'currentColor', 'fill-opacity': dim }));
  let last = -99, sparks = ''; for (const x of hits) if (x - last > 2.6 * u) { last = x; sparks += `M${x.toFixed(1)} 0h0`; } g.append(kit.shape('path', { d: sparks, class: 'lu-spark', fill: 'none', stroke: 'currentColor', 'stroke-width': 1.7 * u, 'stroke-linecap': 'round' }));
}
