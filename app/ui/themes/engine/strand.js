// A name through a book, as an engraver would cut it: one line that opens into several and closes again.
import * as kit from '../../js/theme-kit.js';

export function strand(g, { from, to, half, unit: u, kind }) {
  const cuts = kind === 'people' ? [-1, -.6, -.2, .2, .6, 1] : [-1, -.34, .34, 1];
  for (const t of cuts) { let d = ''; for (let x = from; x <= to + .1; x += 2 * u) { const m = half(x), swell = Math.max(0, m - .9 * u); d += (d ? 'L' : 'M') + x.toFixed(1) + ' ' + (t * (swell + .22 * u)).toFixed(2); } g.append(kit.shape('path', { d, fill: 'none', stroke: 'currentColor', 'stroke-width': .72 * u, 'stroke-linejoin': 'round' })); }
}
