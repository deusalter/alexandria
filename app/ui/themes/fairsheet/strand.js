// A name through a book, as a chart has it: a pecked track, and shoals with their depth lines where it is much on the page.
import * as kit from '../../js/theme-kit.js';

export function strand(g, { from, to, half, hits, kind, seed, unit: u }) {
  const coast = kit.wander(seed + 5), ring = (part) => { let out = '', up = '', down = ''; const close = () => { if (up) out += up + down + 'Z'; up = down = ''; }; for (let x = from - 6 * u; x <= to + 6 * u; x += 1.8 * u) { const m = half(x) * 1.12 * (1 + .14 * coast(x / (9 * u))) - part * u; if (m < .3 * u) { close(); continue; } up += (up ? 'L' : 'M') + x.toFixed(1) + ' ' + (-m).toFixed(1); down = 'L' + x.toFixed(1) + ' ' + m.toFixed(1) + down; } close(); return out; };
  g.append(kit.shape('path', { d: ring(1.2), fill: 'currentColor', 'fill-opacity': .12, stroke: 'currentColor', 'stroke-width': .8 * u })); for (const part of [2.9, 4.6]) g.append(kit.shape('path', { d: ring(part), fill: 'currentColor', 'fill-opacity': .14, stroke: 'currentColor', 'stroke-width': .55 * u, opacity: .85 }));
  g.append(kit.shape('path', { d: `M${from.toFixed(1)} 0H${to.toFixed(1)}`, fill: 'none', stroke: 'currentColor', 'stroke-width': .9 * u, 'stroke-dasharray': `${7 * u} ${3 * u}` }));
  if (kind === 'people' && hits) queueMicrotask(() => { const page = g.closest('.page.sources'); if (page) import('./years.js').then((m) => m.begin(page), () => {}); });   // beside the years of what you cite stands their coast
}

/** Where you are: a fix, as it is laid down on a chart. */
export function here(g, { height, unit: u }) {
  const b = height / 2, put = (d, more) => g.append(kit.shape('path', { d, fill: 'none', stroke: 'currentColor', 'stroke-width': u, 'stroke-linecap': 'round', 'stroke-linejoin': 'round', ...more }));
  put(`M0 ${-b}V${-5.6 * u}M0 ${5.6 * u}V${b}M${-9 * u} 0H${-5.6 * u}M${5.6 * u} 0H${9 * u}`, { 'stroke-width': 1.2 * u, 'stroke-linecap': 'butt' });
  put(`M${5.6 * u} 0A${5.6 * u} ${5.6 * u} 0 1 1 ${-5.6 * u} 0A${5.6 * u} ${5.6 * u} 0 1 1 ${5.6 * u} 0Z`, { 'stroke-width': 1.4 * u });
  put('M0 0h.01', { 'stroke-width': 3 * u });
}
