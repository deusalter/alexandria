/* What a theme draws on the morning page beside the books: the line from one book to another, the ground the page stands on, and the day.
   Two optional slots, tie(el, ctx) and day(el, ctx). Without a tie the theme's strand (or the plain yarn) is laid along the way. docs/THEMES.md says what they are given. */
import { yarn } from '../../studio/strand.js';
import { h, shape, wander } from '../dom.js';
import { state } from '../state.js';
import { currentTheme, slot } from '../themes.js';

/** The points along a path, evenly apart. */
function walk(d, apart) {
  const p = shape('path', { d }), long = p.getTotalLength(), n = Math.max(2, Math.ceil(long / apart));
  return { long, at: Array.from({ length: n + 1 }, (_, i) => { const q = p.getPointAtLength(long * i / n); return [q.x, q.y]; }) };
}
/** From a straight line onto the way: x is how far along it, y how far beside it. */
function onto({ long, at }) {
  const n = at.length - 1;
  return (x, y) => {
    const q = Math.max(0, Math.min(1, x / long)) * n, i = Math.min(n - 1, Math.floor(q)), f = q - i, past = x < 0 ? x : Math.max(0, x - long);
    const a = at[Math.max(0, i - 1)], b = at[i], c = at[i + 1], e = at[Math.min(n, i + 2)];
    const dir = (p, r) => { const l = Math.hypot(r[0] - p[0], r[1] - p[1]) || 1; return [(r[0] - p[0]) / l, (r[1] - p[1]) / l]; }, u = dir(a, c), v = dir(b, e), tx = u[0] + (v[0] - u[0]) * f, ty = u[1] + (v[1] - u[1]) * f;
    return [b[0] + (c[0] - b[0]) * f + tx * past - ty * y, b[1] + (c[1] - b[1]) * f + ty * past + tx * y];
  };
}
const TAKES = { M: 2, L: 2, H: 1, V: 1, C: 6, Q: 4, Z: 0 };
/** A path drawn along a straight line, laid along the way instead. */
function bent(d, to, apart) {
  const all = d.match(/[a-z]|-?(?:\d+\.?\d*|\.\d+)(?:e-?\d+)?/gi) || [], say = (...p) => p.map(v => v.toFixed(2)).join(' ');
  let out = '', op = '', x = 0, y = 0, x0 = 0, y0 = 0;
  for (let i = 0; i < all.length;) {
    if (/[a-z]/i.test(all[i])) op = all[i++];
    const O = op.toUpperCase(), by = op !== O, v = all.slice(i, i += TAKES[O]).map(Number);
    if (O === 'Z') { out += 'Z'; x = x0; y = y0; continue; }
    const p = O === 'H' ? [v[0] + (by ? x : 0), y] : O === 'V' ? [x, v[0] + (by ? y : 0)] : v.map((n, k) => n + (by ? (k % 2 ? y : x) : 0)), [ex, ey] = p.slice(-2);
    if (O === 'M') { out += 'M' + say(...to(ex, ey)); x0 = ex; y0 = ey; op = by ? 'l' : 'L'; }
    else if (O === 'C' || O === 'Q') out += O + Array.from({ length: p.length / 2 }, (_, k) => say(...to(p[k * 2], p[k * 2 + 1]))).join(' ');
    else if (ex === x && ey === y) out += 'h0';
    else { const n = Math.max(1, Math.ceil(Math.abs(ex - x) / apart)); for (let k = 1; k <= n; k++) out += 'L' + say(...to(x + (ex - x) * k / n, y + (ey - y) * k / n)); }
    x = ex; y = ey;
  }
  return out;
}

/** Where a line swells: a few places along it, the ends among them. */
function swells(long, seed, u, kind, small) {
  const r = wander(seed + 11), many = Math.max(3, Math.round(long / (kind === 'found' ? 130 : 230) / u)), at = [], hits = [];
  for (let i = 0; i <= many; i++) at.push(long * (kind === 'found' ? .12 + .76 * i / many : i / many) + r(i * 3.1) * long / many * .3); // where a find begins and ends the line is thin
  at.forEach((x, i) => { const n = 2 + Math.round((1 + r(i * 5.7 + 2)) * (kind === 'found' ? 4 : 1.6)); for (let k = 0; k < n; k++) hits.push(Math.max(0, Math.min(long, x + r(i * 9.3 + k * 2.9) * 22 * u))); });
  hits.sort((a, b) => a - b);
  const wide = 9 * u, dens = x => hits.reduce((s, q) => s + (Math.abs(q - x) < 4 * wide ? Math.exp(-(((q - x) / wide) ** 2) / 2) : 0), 0);
  return { hits, half: x => Math.min(6.4 * u, (kind === 'found' ? (small ? 1.3 : 2.1) : 1.05) * u * Math.pow(dens(x), .62)) };
}
/** The theme's strand along the way. */
function strung(el, { way, long, seed, unit, kind, hits, half }) {
  const g = shape('g'), svg = shape('svg', { class: 'mn-strung' }), to = onto({ long, at: way }); svg.append(g); el.append(svg);
  slot('strand', g, { from: 0, to: long, hits, half, seed, unit, kind: 'threads' }, yarn);
  g.querySelectorAll('path').forEach(p => p.setAttribute('d', bent(p.getAttribute('d'), to, 5 * unit)));
}
/** Draws a line of the theme's along a path, in the ink of el. kind: 'found', what an agent found between two things, or 'ground', what the page stands on. small: it stands among small words. */
export function line(el, d, { kind, seed, u, small = false }) {
  const key = [state.theme, state.light, d, u].join(' ');
  if (el._key === key) return;
  el._key = key; el.replaceChildren(); delete el.dataset.slot;
  const { long, at } = walk(d, 3 * u), unit = u * (kind === 'found' ? 1.7 : 1.2), ctx = { way: at, long, seed, unit, u, kind, small, ...swells(long, seed, u * (kind === 'found' ? 1.7 : 1.2), kind, small) };
  if (long < 4) return;
  slot('tie', el, ctx, strung);
}

const part = (d, how) => new Intl.DateTimeFormat('en-GB', how).format(d);
/** The day, as a heading: its number is drawn by the theme, and its words are what they were. */
export function dayOn(now) {
  const num = h('span', { class: 'mn-num' }, h('b', null, part(now, { day: 'numeric' }))), el = h('h1', { class: 'mn-day' }, h('span', { class: 'mn-weekday' }, part(now, { weekday: 'long' })), ' ', num, ' ', h('span', { class: 'mn-month' }, part(now, { month: 'long' })));
  el._draw = u => {
    const tall = parseFloat(getComputedStyle(num).getPropertyValue('--tall')) * u, key = [state.theme, state.light, tall].join(' ');
    if (num._key === key || !tall) return;
    num._key = key; num.querySelectorAll(':scope > :not(b)').forEach(x => x.remove()); num.style.width = num.style.height = '';
    num.classList.toggle('is-drawn', !!currentTheme().slots?.day && slot('day', num, { number: num.textContent, weekday: now.getDay(), month: now.getMonth(), seed: now.getDate() * 7 + now.getMonth(), tall, unit: u }, el => el.querySelectorAll(':scope > :not(b)').forEach(x => x.remove())));
  };
  return el;
}
