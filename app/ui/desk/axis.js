// A line in the theme's own thread, running down the page: the years of the sources stand along it.
import { shape } from '../js/dom.js';

// svg: where it is drawn, from its top left; x: where it runs; parts: [{ from, to, hits }], from the top; slot, coming: as js/themes.js gives them.
export async function drawAxis(svg, { x, parts, unit: u, slot, seed = 7, thick = 4.6 }) {
  const { yarn } = await import('../studio/strand.js'); // only where it is drawn, not with every page of the Studio
  svg.replaceChildren(...parts.filter((p) => p.to - p.from > 6 * u).map(({ from, to, hits }, i) => {
    const g = shape('g', { transform: `translate(${x} 0) rotate(90)` }), wide = 9 * u;
    const half = (at) => { let m = .75 * u; for (const y of hits) { const q = (at - y) / wide; if (Math.abs(q) < 4) m = Math.max(m, thick * u * Math.exp(-q * q / 2)); } const end = Math.min(at - from, to - at) / (14 * u); return m * Math.min(1, Math.max(.25, end)); };
    slot('strand', g, { from, to, hits, half, seed: seed + i, unit: u, kind: 'people', scale: u }, yarn); return g;
  }));
}
