// A name through a book, as an engraver would cut it: one line that opens into several and closes again.
import * as kit from '../../js/theme-kit.js';

export function strand(g, { from, to, half, unit: u, kind }) {
  const cuts = kind === 'people' ? [-1, -.6, -.2, .2, .6, 1] : [-1, -.34, .34, 1];
  for (const t of cuts) { let d = ''; for (let x = from; x <= to + .1; x += 2 * u) { const m = half(x), swell = Math.max(0, m - .9 * u); d += (d ? 'L' : 'M') + x.toFixed(1) + ' ' + (t * (swell + .22 * u)).toFixed(2); } g.append(kit.shape('path', { d, fill: 'none', stroke: 'currentColor', 'stroke-width': .72 * u, 'stroke-linejoin': 'round' })); }
}

/** Where you are: the same cuts, upright: one that opens into several and closes again. */
export function here(g, { height, unit: u }) {
  const b = height / 2, put = (d, more) => g.append(kit.shape('path', { d, fill: 'none', stroke: 'currentColor', 'stroke-width': u, 'stroke-linecap': 'round', 'stroke-linejoin': 'round', ...more }));
  for (const k of [-1, -.5, 0, .5, 1]) put(`M0 ${-b}Q${k * 8 * u} 0 0 ${b}`, { 'stroke-width': .85 * u });
}
