// How one name runs through a book: a line from where it enters to where it is last seen, thick where it is much on the page.
// This is the plain one, a spun yarn. A theme may draw its own in the slot `strand(g, ctx)`; docs/THEMES.md says what it is given.
const NS = 'http://www.w3.org/2000/svg';
export const shape = (tag, attrs = {}) => { const e = document.createElementNS(NS, tag); for (const k in attrs) e.setAttribute(k, attrs[k]); return e; };

// How much of a name there is around each point: hits are places along the line, wide is how far one of them is felt.
export function thickness(hits, wide) {
  return (x) => { let lo = 0, hi = hits.length; const from = x - 4 * wide; while (lo < hi) { const m = (lo + hi) >> 1; if (hits[m] < from) lo = m + 1; else hi = m; } let sum = 0; for (; lo < hits.length && hits[lo] < x + 4 * wide; lo++) { const q = (hits[lo] - x) / wide; sum += Math.exp(-q * q / 2); } return sum; };
}
// The places where it is thick, for going through them: the hit nearest to each swelling, and where it enters and leaves.
export function stops(hits, dens, apart) {
  if (hits.length <= 12) return hits.map((_, i) => i).filter((i, k, all) => !k || hits[i] - hits[all[k - 1]] > 1);
  const tops = []; for (let x = hits[0]; x <= hits.at(-1); x += 1.5) { const d = dens(x); if (d >= dens(x - 1.5) && d > dens(x + 1.5)) tops.push([x, d]); }
  const kept = []; for (const [x, d] of tops.sort((a, b) => b[1] - a[1])) if (d > 1.15 && kept.length < 28 && kept.every((y) => Math.abs(y - x) > apart)) kept.push(x);
  const near = (x) => { let best = 0; for (let i = 1; i < hits.length; i++) if (Math.abs(hits[i] - x) < Math.abs(hits[best] - x)) best = i; return best; };
  return [...new Set([0, ...kept.map(near), hits.length - 1])].sort((a, b) => a - b);
}
// A slow wander, the same every time for the same seed.
export const wander = (seed) => { const r = (n) => { const q = Math.sin(n * 127.1 + seed * 311.7) * 43758.5453; return q - Math.floor(q); }; return (x) => { const i = Math.floor(x), f = x - i, u = f * f * (3 - 2 * f); return (r(i) * (1 - u) + r(i + 1) * u) * 2 - 1; }; };

// g: an svg group whose zero is the middle of the line; ctx: { from, to, half(x): how thick to either side, seed, unit, kind }. Its ink is currentColor.
export function yarn(g, { from, to, half, seed, unit: u }) {
  const drift = wander(seed + 1), rough = wander(seed + 40), mid = (x) => drift(x / (90 * u)) * 1.6 * u, step = 1.5 * u, p = (x, y) => x.toFixed(1) + ' ' + y.toFixed(2);
  let core = '', up = '', down = '', ply = ''; for (let x = from; x <= to + .1; x += 3 * u) core += (core ? 'L' : 'M') + p(x, mid(x));
  for (let x = from - 4 * u; x <= to + 4 * u; x += step) { const m = half(x) * (.92 + .16 * rough(x / (4 * u))); up += (up ? 'L' : 'M') + p(x, mid(x) - m); down = 'L' + p(x, mid(x) + m) + down; }
  for (let x = from - 3 * u; x <= to + 3 * u; x += (2.6 + .5 * rough(x / (3 * u))) * u) { const m = half(x); if (m < .55 * u) continue; const c = mid(x), lean = 1.1 * u + m * .55; ply += `M${p(x - lean, c + m)}C${p(x - lean * .1, c + m * .75)} ${p(x + lean * .1, c - m * .75)} ${p(x + lean, c - m)}`; }
  g.append(shape('path', { d: up + down + 'Z', fill: 'currentColor', 'fill-opacity': .2 }), shape('path', { d: core, fill: 'none', stroke: 'currentColor', 'stroke-width': u, opacity: .8 }), shape('path', { d: ply, fill: 'none', stroke: 'currentColor', 'stroke-width': .95 * u }));
}
