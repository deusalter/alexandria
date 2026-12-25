// A name through a book, sewn: running stitch, and satin stitch where there is much of it.
import * as kit from '../../js/theme-kit.js';

export function strand(g, { from, to, half, seed, unit: u }) {
  const rough = kit.wander(seed), light = ['', '']; let run = ''; const p = (x, y) => x.toFixed(1) + ' ' + y.toFixed(1);
  for (let x = from, i = 0; x <= to; i++) { const m = half(x); if (m < 1.7 * u) { const end = Math.min(to, x + 6 * u); run += `M${p(x, .5 * u * (i % 2 ? 1 : -1))}L${p(end, .5 * u * (i % 2 ? -1 : 1))}`; x += 9.5 * u; continue; } const h = m * (1 + .1 * rough(i / 1.7)); light[i % 2] += `M${p(x - .7 * u, h)}L${p(x + .7 * u, -h)}`; x += 1.75 * u; }
  g.append(kit.shape('path', { d: light[0], fill: 'none', stroke: 'currentColor', 'stroke-width': 1.5 * u, 'stroke-linecap': 'round' }), kit.shape('path', { d: light[1], fill: 'none', stroke: 'currentColor', 'stroke-width': 1.5 * u, 'stroke-linecap': 'round', opacity: .62 }), kit.shape('path', { d: run, fill: 'none', stroke: 'currentColor', 'stroke-width': 1.5 * u, 'stroke-linecap': 'round' }));
}

/** Where you are: the needle, with the end of its thread. */
export function here(g, { height, unit: u }) {
  const b = height / 2, put = (d, more) => g.append(kit.shape('path', { d, fill: 'none', stroke: 'currentColor', 'stroke-width': u, 'stroke-linecap': 'round', 'stroke-linejoin': 'round', ...more }));
  const it = kit.shape('g', { transform: 'rotate(11)' }), eye = -b + 6.5 * u; g.append(it);
  put(`M${.8 * u} ${eye}C${7 * u} ${eye - 3 * u} ${9 * u} ${-b * .3} ${4.5 * u} ${-b * .12}`, { opacity: .65, 'stroke-width': 1.3 * u });
  it.append(kit.shape('path', { d: `M0 ${-b}C${2.3 * u} ${-b} ${2.1 * u} ${-b * .4} ${1.3 * u} ${b * .2}L0 ${b}L${-1.3 * u} ${b * .2}C${-2.1 * u} ${-b * .4} ${-2.3 * u} ${-b} 0 ${-b}ZM0 ${eye - 3 * u}C${-.9 * u} ${eye - 2 * u} ${-.9 * u} ${eye + 2 * u} 0 ${eye + 3 * u}C${.9 * u} ${eye + 2 * u} ${.9 * u} ${eye - 2 * u} 0 ${eye - 3 * u}Z`, fill: 'currentColor', 'fill-rule': 'evenodd' }));
}
