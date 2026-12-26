// A name through a book, in coloured pencil: gone over again where there is more of it.
import * as kit from '../../js/theme-kit.js';

export function strand(g, { from, to, half, seed, unit: u }) {
  const pass = (k, gap, reach) => { const r = kit.wander(seed + k); let d = ''; for (let x = from, i = 0; x <= to; i++, x += gap * u * (1 + .35 * r(i / 1.3))) { const m = Math.max(.35 * u, (half(x) - .3 * u) * reach) * (1 + .22 * r(i * 1.7)); d += (d ? 'L' : 'M') + (x + (i % 2 ? 1 : -1) * m * .55).toFixed(1) + ' ' + ((i % 2 ? -m : m) + .5 * u * r(i / 6)).toFixed(1); } return d; };
  g.append(kit.shape('path', { d: pass(1, 1.9, 1), fill: 'none', stroke: 'currentColor', 'stroke-width': 1.25 * u, 'stroke-linejoin': 'round', 'stroke-linecap': 'round', opacity: .6 }), kit.shape('path', { d: pass(8, 2.7, .8), fill: 'none', stroke: 'currentColor', 'stroke-width': .9 * u, 'stroke-linejoin': 'round', opacity: .55 }));
}

/** Where you are: two strokes of the same pencil. */
export function here(g, { height, unit: u }) {
  const b = height / 2, put = (d, more) => g.append(kit.shape('path', { d, fill: 'none', stroke: 'currentColor', 'stroke-width': u, 'stroke-linecap': 'round', 'stroke-linejoin': 'round', ...more }));
  put(`M${-1.5 * u} ${-b}C${-.2 * u} ${-b * .4} ${.2 * u} ${b * .4} ${.7 * u} ${b * .94}C${1 * u} ${b * .3} ${.6 * u} ${-b * .4} ${1.3 * u} ${-b * .82}`, { 'stroke-width': 1.5 * u, opacity: .9 });
}
