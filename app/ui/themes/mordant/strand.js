// A name through a book, grown: a stem from the first page to the last that puts out leaves where it is, and flowers where there is much of it.
import * as kit from '../../js/theme-kit.js';

const LEAF = ['#2F7F62', '#5E8A3C', '#2D5FA8', '#B98A1F'], FLOWER = ['#B8324A', '#C2491F', '#E0A92E'];

export function strand(g, { from, to, half, seed, unit: u }) {
  const drift = kit.wander(seed + 5), rough = kit.wander(seed + 23), mid = (x) => drift(x / (34 * u)) * 1.7 * u, n = (v) => v.toFixed(1), p = (x, y) => n(x) + ' ' + n(y);
  let stem = '', leaves = '', ribs = '', twigs = ''; const colour = LEAF.map(() => ''), flowers = [];
  for (let x = from; x <= to + .1; x += 3 * u) stem += (stem ? 'L' : 'M') + p(x, mid(x));
  for (let x = from, i = 0; x <= to; i++) {
    const m = half(x); if (m < 1.1 * u) { x += 2 * u; continue; }
    const top = m >= half(x - 2.5 * u) && m > half(x + 2.5 * u), side = i % 2 ? 1 : -1;
    if (top && m > 4.4 * u && x - (flowers.at(-1)?.x ?? -1e9) > 7 * u) flowers.push({ x: x + .8 * u, y: mid(x) - side * Math.min(5.2 * u, m), r: Math.min(2.5 * u, m * .42), side: -side, i });
    // two edges from one hand, and the colour laid beside them a little out of true, as it is put on by hand
    const long = m * (1.3 + .25 * rough(i * 1.7)), lean = (.62 + .24 * rough(i * 2.3)) * side, cx = Math.cos(lean), sy = Math.sin(lean), fat = long * .3, x0 = x, y0 = mid(x), at = (l, w) => p(x0 + cx * l - sy * w, y0 + sy * l + cx * w), edge = (w) => `C${at(long * .3, w)} ${at(long * .72, w * .8)} ${at(long, 0)}`;
    leaves += `M${p(x0, y0)}${edge(fat)}M${p(x0, y0)}${edge(-fat)}`; ribs += `M${p(x0, y0)}L${at(long * .8, 0)}`;
    const off = .45 * u; colour[(i * 5 + Math.floor(Math.abs(rough(i)) * 3)) % LEAF.length] += `M${p(x0 + off, y0 + off)}C${p(x0 + off + cx * long * .3 - sy * fat, y0 + off + sy * long * .3 + cx * fat)} ${p(x0 + off + cx * long * .72 - sy * fat * .8, y0 + off + sy * long * .72 + cx * fat * .8)} ${p(x0 + off + cx * long, y0 + off + sy * long)}C${p(x0 + off + cx * long * .72 + sy * fat * .8, y0 + off + sy * long * .72 - cx * fat * .8)} ${p(x0 + off + cx * long * .3 + sy * fat, y0 + off + sy * long * .3 - cx * fat)} ${p(x0 + off, y0 + off)}Z`;
    x += Math.max(1.9 * u, m * .5);
  }
  const line = (d, w, more) => d && g.append(kit.shape('path', { d, fill: 'none', stroke: 'currentColor', 'stroke-width': n(w * u), 'stroke-linecap': 'round', 'stroke-linejoin': 'round', ...more }));
  colour.forEach((d, i) => d && g.append(kit.shape('path', { d, fill: LEAF[i], 'fill-opacity': .5 })));
  line(stem, .62); line(leaves, .34); line(ribs, .22, { opacity: .7 });
  for (const f of flowers) {
    twigs += `M${p(f.x - 1.4 * u, mid(f.x))}Q${p(f.x - .4 * u, (mid(f.x) + f.y) / 2)} ${p(f.x, f.y)}`; const petals = 5 + (f.i % 2), ink = FLOWER[f.i % FLOWER.length]; let d = '';
    for (let k = 0; k < petals; k++) { const a = k / petals * 6.283 + f.i, w = .55, far = f.r * (1 + .12 * rough(k + f.i)); d += `M${p(f.x, f.y)}Q${p(f.x + Math.cos(a - w) * far, f.y + Math.sin(a - w) * far)} ${p(f.x + Math.cos(a) * far * 1.08, f.y + Math.sin(a) * far * 1.08)}Q${p(f.x + Math.cos(a + w) * far, f.y + Math.sin(a + w) * far)} ${p(f.x, f.y)}Z`; }
    g.append(kit.shape('path', { d, fill: ink, 'fill-opacity': .78, stroke: 'currentColor', 'stroke-width': n(.24 * u), 'stroke-linejoin': 'round' }), kit.shape('circle', { cx: n(f.x), cy: n(f.y), r: n(.42 * u), fill: 'currentColor' }));
  }
  if (twigs) { const t = kit.shape('path', { d: twigs, fill: 'none', stroke: 'currentColor', 'stroke-width': n(.4 * u) }); g.insertBefore(t, g.firstChild); }
}

/** Where you are: a shoot with a bud that is about to open. */
export function here(g, { height, unit: u }) {
  const b = height / 2, put = (d, more) => g.append(kit.shape('path', { d, fill: 'none', stroke: 'currentColor', 'stroke-width': u, 'stroke-linecap': 'round', 'stroke-linejoin': 'round', ...more }));
  put(`M0 ${b}C${1.6 * u} ${b * .55} ${-1.8 * u} ${-b * .1} 0 ${-b * .42}`, { 'stroke-width': 1.5 * u });
  put(`M0 ${-b}C${4.6 * u} ${-b * .8} ${3.8 * u} ${-b * .5} 0 ${-b * .38}C${-3.8 * u} ${-b * .5} ${-4.6 * u} ${-b * .8} 0 ${-b}Z`, { fill: 'currentColor', 'stroke-width': .8 * u });
  put([1, -1].map((s) => `M0 ${-b * .36}C${s * 2.4 * u} ${-b * .36} ${s * 5 * u} ${-b * .44} ${s * 5.6 * u} ${-b * .66}C${s * 3.6 * u} ${-b * .6} ${s * 1.6 * u} ${-b * .5} 0 ${-b * .36}Z`).join(''), { fill: '#5E8A3C', 'stroke-width': .7 * u });
}
