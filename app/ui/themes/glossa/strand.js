// A name through a book: the printer's swelled rule.
import * as kit from '../../js/theme-kit.js';

export function strand(g, { from, to, half, unit: u }) {
  let up = '', down = ''; for (let x = from; x <= to + .1; x += 1.5 * u) { const m = Math.max(.32 * u, (half(x) - .8 * u) * .62); up += (up ? 'L' : 'M') + x.toFixed(1) + ' ' + (-m).toFixed(2); down = 'L' + x.toFixed(1) + ' ' + m.toFixed(2) + down; }
  g.append(kit.shape('path', { d: up + down + 'Z', fill: 'currentColor' }));
}

/** Where you are: a dagger, as it stands before a note. */
export function here(g, { height, unit: u }) {
  const b = height / 2, put = (d, more) => g.append(kit.shape('path', { d, fill: 'none', stroke: 'currentColor', 'stroke-width': u, 'stroke-linecap': 'round', 'stroke-linejoin': 'round', ...more }));
  put(`M0 ${b}C${-.6 * u} ${b * .3} ${-1.7 * u} ${-b * .1} ${-1.1 * u} ${-b * .42}H${1.1 * u}C${1.7 * u} ${-b * .1} ${.6 * u} ${b * .3} 0 ${b}ZM0 ${-b}C${2.3 * u} ${-b * .84} ${1.5 * u} ${-b * .64} ${.8 * u} ${-b * .5}H${-.8 * u}C${-1.5 * u} ${-b * .64} ${-2.3 * u} ${-b * .84} 0 ${-b}Z`, { fill: 'currentColor', stroke: 'none' });
  put(`M${-6 * u} ${-b * .46}C${-4 * u} ${-b * .62} ${-2 * u} ${-b * .5} 0 ${-b * .49}C${2 * u} ${-b * .5} ${4 * u} ${-b * .62} ${6 * u} ${-b * .46}C${4 * u} ${-b * .3} ${2 * u} ${-b * .42} 0 ${-b * .43}C${-2 * u} ${-b * .42} ${-4 * u} ${-b * .3} ${-6 * u} ${-b * .46}Z`, { fill: 'currentColor', stroke: 'none' });
}
