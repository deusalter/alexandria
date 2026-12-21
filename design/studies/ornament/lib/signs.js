// signs.js — Grosseteste's tabula: a small drawn sign for any id (a motif, a topic), learnt by shape.
// sign(id, x, y, u) → { d, dots }   stroke `d`, and dot centres to print at about u*0.28.
import { rng, hash, f2, TAU } from './core.js';

const cache = new Map();
function recipe(id) {
  if (cache.has(id)) return cache.get(id);
  const r = rng(hash('sign|' + id));
  let frame = r.pick(['ring', 'ring', 'cup', 'cap', 'left', 'right', 'square', 'tri', 'vee', 'none', 'none']);
  let stem = r.pick(['v', 'h', 'x', 'plus', 'slash', 'none', 'v', 'h']);
  if (frame === 'none' && stem === 'none') stem = 'plus';
  const accent = r.pick(['none', 'c', 'n', 's', 'e', 'w', 'ns', 'ew', 'tick', 'none']);
  const out = { frame, stem, accent, long: r.bool(0.4) };
  cache.set(id, out); return out;
}
export function sign(id, x, y, u) {
  const q = recipe(id), k = 0.72 * u, P = (dx, dy) => f2(x + dx * u) + ' ' + f2(y + dy * u);
  let d = ''; const dots = [];
  const arc = (a0, a1) => `M${f2(x + k * Math.cos(a0))} ${f2(y + k * Math.sin(a0))}A${f2(k)} ${f2(k)} 0 ${Math.abs(a1 - a0) > Math.PI ? 1 : 0} 1 ${f2(x + k * Math.cos(a1))} ${f2(y + k * Math.sin(a1))}`;
  if (q.frame === 'ring') d += arc(0, Math.PI) + arc(Math.PI, TAU);
  else if (q.frame === 'cup') d += arc(0, Math.PI);
  else if (q.frame === 'cap') d += arc(Math.PI, TAU);
  else if (q.frame === 'left') d += arc(Math.PI / 2, Math.PI * 1.5);
  else if (q.frame === 'right') d += arc(-Math.PI / 2, Math.PI / 2);
  else if (q.frame === 'square') d += `M${P(-0.62, -0.62)}L${P(0.62, -0.62)}L${P(0.62, 0.62)}L${P(-0.62, 0.62)}Z`;
  else if (q.frame === 'tri') d += `M${P(0, -0.78)}L${P(0.72, 0.56)}L${P(-0.72, 0.56)}Z`;
  else if (q.frame === 'vee') d += `M${P(-0.7, -0.6)}L${P(0, 0.66)}L${P(0.7, -0.6)}`;
  const L = q.long ? 1.05 : 0.72;
  if (q.stem === 'v' || q.stem === 'plus') d += `M${P(0, -L)}L${P(0, L)}`;
  if (q.stem === 'h' || q.stem === 'plus') d += `M${P(-L, 0)}L${P(L, 0)}`;
  if (q.stem === 'x') d += `M${P(-0.6, -0.6)}L${P(0.6, 0.6)}M${P(0.6, -0.6)}L${P(-0.6, 0.6)}`;
  if (q.stem === 'slash') d += `M${P(-0.66, 0.66)}L${P(0.66, -0.66)}`;
  const at = { c: [0, 0], n: [0, -1.05], s: [0, 1.05], e: [1.05, 0], w: [-1.05, 0] };
  const free = q.stem === 'none' || q.frame === 'ring' || q.frame === 'square';
  if (q.accent === 'tick') d += `M${P(0.5, -1.08)}L${P(0.92, -0.72)}`;
  else for (const c of q.accent === 'none' ? [] : q.accent) { const p = at[c]; if (c === 'c' && !free) { dots.push([x + 0.36 * u, y - 0.36 * u]); continue; } dots.push([x + p[0] * u * (q.long ? 1.28 : 1), y + p[1] * u * (q.long ? 1.28 : 1)]); }
  return { d, dots };
}
