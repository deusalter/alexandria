// A name through a book, printed through a screen: dots that grow where there is more of it.
import * as kit from '../../js/theme-kit.js';

export function strand(g, { from, to, half, unit: u }) {
  const pitch = 3.3 * u, row = pitch / 2, sizes = [.95, 1.5, 2.1, 2.75, 3.3], dots = sizes.map(() => '');
  for (let i = 0, x = from; x <= to + .1; x = from + ++i * row) { const m = half(x) + .4 * u; for (let j = i % 2 ? -3 : -4; j <= 4; j += 2) { const y = j * row, ink = (m - Math.abs(y)) / (3.1 * u); if (j ? ink <= .05 : i % 2) continue; dots[Math.max(0, Math.min(4, Math.floor(Math.sqrt(Math.max(0, ink)) * 4.9)))] += `M${x.toFixed(1)} ${y.toFixed(1)}h0`; } }
  dots.forEach((d, k) => { if (d) g.append(kit.shape('path', { d, fill: 'none', stroke: 'currentColor', 'stroke-width': sizes[k] * u, 'stroke-linecap': 'round' })); });
}
