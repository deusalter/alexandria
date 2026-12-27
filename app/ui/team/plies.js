// Several agents at one piece of work: the thread of what you pointed at comes apart into its plies. Each runs in the ink of
// who has that share. Where another one questions it, the two are wound about each other; what broke off ends there.
import { h, shape } from '../js/dom.js';

const STEP = 7, DROP = 13, first = (n) => 4 + n * STEP;
const line = (cls, agent, d) => shape('path', { class: cls, 'data-agent': agent, d });
/** Wound about the ply: up and down over it, and flat at both ends. */
const wave = (from, to) => { const n = Math.max(2, Math.round((to - from) / 26)), w = (to - from) / n; let d = `M${from} ${DROP}`; for (let i = 0; i < n; i++) d += `q${w / 2} ${i % 2 ? 11 : -11} ${w} 0`; return d; };

function drawn(p, i, of, wide) {
  const x = first(i), x0 = first(of) + 4, end = p.state === 'failed' ? x0 + (wide - x0) * .34 : wide - 8, g = shape('svg', { class: 'ply-line', width: wide, height: DROP + 9, 'aria-hidden': 'true' });
  g.append(line('ply-own', p.by, `M${x} 0V${DROP - 7}Q${x} ${DROP} ${x + 7} ${DROP}H${end}`)); if (p.state === 'worked') g.append(line('ply-other', p.asks, wave(x0 + (end - x0) * .3, end)));
  if (p.state === 'questioned') for (let k = 0; k < Math.min(6, p.doubted || 1); k++) { const at = end - 14 - k * 16; g.append(line('ply-doubt', p.asks, `M${at - 4} ${DROP - 5}l8 10m0 -10l-8 10`)); }
  if (p.state === 'failed') g.append(line('ply-own', p.by, `M${end} ${DROP}l7 -4M${end} ${DROP}l8 1M${end} ${DROP}l6 5`)); if (p.state === 'done') g.append(shape('circle', { class: 'ply-knot', 'data-agent': p.by, cx: end, cy: DROP, r: 4.2 }));
  return g;
}
/** Two hands that do not agree: their threads cross once and part. */
export function crossing(by, other) { const g = shape('svg', { class: 'ply-cross', width: 26, height: 44, 'aria-hidden': 'true' }); g.append(line('ply-own', by, 'M6 0C6 17 20 21 20 44'), line('ply-gap', other, 'M20 0C20 21 6 17 6 44'), line('ply-over', other, 'M20 0C20 21 6 17 6 44')); return g; }
/** asked: your words, past which the plies run down. agentName(id), wide: how wide it may be, now(agent): what it reads or where it writes. */
export function plies(r, asked, agentName, wide, now) {
  const { parts } = r, of = parts.length, pass = (from) => parts.slice(from).map((p, k) => h('i', { class: 'ply-past', 'data-agent': p.by, style: { left: first(from + k) + 'px' } })), named = (a) => h('b', { class: 'mk-name', 'data-agent': a }, agentName(a));
  const how = (p) => (p.state === 'worked' ? [named(p.asks), ' questions it'] : p.state === 'questioned' ? ['answers ', named(p.asks)] : p.state === 'failed' ? [p.problem || 'Stopped.'] : p.state === 'todo' && now(p.by).length ? now(p.by) : null);
  return h('div', { class: 'thr-plies', style: { '--past': first(of) + 6 + 'px' } }, h('div', { class: 'ply is-asked' }, pass(0), asked),
    parts.map((p, i) => { const says = how(p); return h('div', { class: 'ply is-' + p.state, title: p.what }, pass(i + 1), drawn(p, i, of, wide), ['todo', 'questioned'].includes(p.state) ? h('span', { class: 'thr-shuttle', 'data-agent': p.by, style: { '--from': first(of) + 4 + 'px', '--to': wide - 8 + 'px' } }) : '', h('p', { class: 'ply-what' }, named(p.by), ' ', p.what), says ? h('p', { class: 'ply-how' }, says) : ''); }));
}
