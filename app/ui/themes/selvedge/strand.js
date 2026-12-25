// A name through a book, sewn: running stitch, and satin stitch where there is much of it.
import * as kit from '../../js/theme-kit.js';

export function strand(g, { from, to, half, seed, unit: u }) {
  const rough = kit.wander(seed), light = ['', '']; let run = ''; const p = (x, y) => x.toFixed(1) + ' ' + y.toFixed(1);
  for (let x = from, i = 0; x <= to; i++) { const m = half(x); if (m < 1.7 * u) { let next = x + 9.5 * u; for (let q = x + u; q < next; q += u) if (half(q) >= 1.7 * u) next = q; const end = Math.min(to, x + 6 * u, Math.max(x + 1.5 * u, next - 1.5 * u)); run += `M${p(x, .5 * u * (i % 2 ? 1 : -1))}L${p(end, .5 * u * (i % 2 ? -1 : 1))}`; x = next; continue; } const h = m * (1 + .1 * rough(i / 1.7)); light[i % 2] += `M${p(x - .7 * u, h)}L${p(x + .7 * u, -h)}`; x += 1.75 * u; }
  g.append(kit.shape('path', { d: light[0], fill: 'none', stroke: 'currentColor', 'stroke-width': 1.5 * u, 'stroke-linecap': 'round' }), kit.shape('path', { d: light[1], fill: 'none', stroke: 'currentColor', 'stroke-width': 1.5 * u, 'stroke-linecap': 'round', opacity: .62 }), kit.shape('path', { d: run, fill: 'none', stroke: 'currentColor', 'stroke-width': 1.5 * u, 'stroke-linecap': 'round' }));
}
