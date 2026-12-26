// A name through a book, as a part in a score: a stem wherever it is named, beamed together where it is named often, and a held line between.
import * as kit from '../../js/theme-kit.js';

export function strand(g, { from, to, hits, half, unit: u, kind }) {
  const line = (d, w, more) => d && g.append(kit.shape('path', { d, fill: 'none', stroke: 'currentColor', 'stroke-width': w * u, ...more }));
  // Down the page the line is a stem, and what stands on it are the heads of a chord, level as heads are.
  const turn = Number(/rotate\(([-\d.]+)\)/.exec(g.getAttribute('transform') || '')?.[1] || 0);
  if (Math.abs(Math.sin(turn * Math.PI / 180)) > .7) { line(`M${from.toFixed(1)} 0H${to.toFixed(1)}`, .75, { opacity: .7 }); for (const x of new Set(hits)) g.append(kit.shape('ellipse', { cx: x.toFixed(1), cy: 0, rx: 2.5 * u, ry: 1.75 * u, fill: 'currentColor', transform: `rotate(${(-turn - 22).toFixed(1)} ${x.toFixed(1)} 0)` })); return; }
  const step = 4.2 * u, n = (x) => Math.round((x - from) / step), full = new Map(); for (const x of hits) full.set(n(x), (full.get(n(x)) || 0) + 1);
  const at = (i) => from + i * step, short = kind === 'words' && to - from < 72 * u, foot = 3.4 * u, top = (i) => (short ? foot - 1.6 * u : -Math.max(2.6 * u, half(at(i)) * 1.15)); let stems = '', heads = '', beams = '', second = '';
  for (const [i, many] of full) { const x = at(i); stems += `M${(x + 1.5 * u).toFixed(1)} ${foot - .6 * u}V${(top(i) - 1.4 * u).toFixed(1)}`; heads += `M${(x - .7 * u).toFixed(1)} ${foot + .4 * u}l${1.9 * u} ${-.9 * u}`; for (const k of [i + 1, i + 2]) if (full.has(k)) { beams += `M${(x + 1.1 * u).toFixed(1)} ${(top(i) - 1.4 * u).toFixed(1)}L${(at(k) + 1.9 * u).toFixed(1)} ${(top(k) - 1.4 * u).toFixed(1)}`; if (many > 1 || full.get(k) > 1) second += `M${(x + 1.1 * u).toFixed(1)} ${(top(i) + 1.3 * u).toFixed(1)}L${(at(k) + 1.9 * u).toFixed(1)} ${(top(k) + 1.3 * u).toFixed(1)}`; break; } }
  line(`M${from.toFixed(1)} ${foot}H${to.toFixed(1)}`, .6, { opacity: .55 }); if (!short) line(stems, .75); line(heads, 2.5, { 'stroke-linecap': 'round' }); if (!short) { line(beams, 1.7); line(second, 1.1); } // under one short word there is no room for stems
}

/** Where you are: a double bar. */
export function here(g, { height, unit: u }) {
  const b = height / 2, put = (d, more) => g.append(kit.shape('path', { d, fill: 'none', stroke: 'currentColor', 'stroke-width': u, 'stroke-linecap': 'round', 'stroke-linejoin': 'round', ...more }));
  put(`M${-1.7 * u} ${-b * .72}V${b * .72}`, { 'stroke-width': .9 * u, 'stroke-linecap': 'butt' });
  put(`M${1.3 * u} ${-b * .72}V${b * .72}`, { 'stroke-width': 2.6 * u, 'stroke-linecap': 'butt' });
}
