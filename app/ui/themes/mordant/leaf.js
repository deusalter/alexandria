// One leaf, as large as the margin of a list: its two edges and its veins from the pen, its colour from wash.js.
// It lies along x, from 0, where it is held, to 84, its tip.
import * as kit from '../../js/theme-kit.js';
import { glaze, Wash } from './wash.js';

const LONG = 84, HIGH = 44, DYES = { green: '#4F8052', slate: '#2D5FA8', rose: '#B8324A', ochre: '#E0A92E', russet: '#C2491F' };
const n = (v) => +v.toFixed(1), rgb = (c) => [1, 3, 5].map((i) => parseInt(c.slice(i, i + 2), 16) / 255);
/** Half of its width at t, 0 to 1 along it. */
const wide = (t) => 13.5 * Math.sin(Math.PI * t ** .72) ** .82 * (1 - .22 * t);

// ---------- the colour: a leaf in every dye, painted once for a scale and a light, away from the page ----------
let coat = null;
function painted(night) {
  const z = kit.scale, key = [z, night].join(); if (coat?.key === key) return coat.cells; coat?.stop();
  const mine = coat = { key, cells: null, stop() {} }, names = Object.keys(DYES);
  const layers = names.map((name, i) => { const color = rgb(DYES[name]); return { color, night: color.map((v) => v * .88 + .06), dens: .9, edge: .6, gran: .5, bloom: .4, wob: 3 * z, soft: .03, seed: i,
    blobs: [.14, .28, .42, .56, .7, .84].map((t) => [LONG * t + 1.5, HIGH * (i + .5) + 1, 5, wide(t) * .3, wide(t) * .86 + 1.5, 0, 1].map((v, k) => (k < 5 ? v * z : v))) }; });
  mine.stop = Wash.away([{ x: 0, y: 0, w: (LONG + 6) * z, h: HIGH * names.length * z, dpr: Math.min(2, devicePixelRatio || 1), night, seed: 9, sheet: night ? [0, 0, 0] : [1, 1, 1], layers }], ([picture]) => {
    const all = document.createElement('canvas'), high = picture.height / names.length; glaze(all, picture, night); mine.cells = {};
    names.forEach((name, i) => { const one = document.createElement('canvas'); one.width = all.width; one.height = Math.round(high); one.getContext('2d').drawImage(all, 0, -Math.round(i * high)); mine.cells[name] = one.toDataURL(); });
    if (coat === mine) document.querySelectorAll('.m-dye:not([href])').forEach((e) => lay(e, mine.cells));
  });
  return null;
}
/** Until it is painted, and where nothing can be painted, a leaf is filled flat. */
function lay(e, cells) { e.setAttribute('href', cells[e.dataset.dye]); e.previousElementSibling?.remove(); }

/** A leaf by its number, always the same one. dye: a name of DYES or none; much: how much of its colour it has, 0 to 1. */
export function leaf(seed, { dye, much = 1, night }) {
  const hand = kit.wander(seed + 3), bend = 5 * hand(9.3), mid = (t) => bend * Math.sin(Math.PI * t), g = kit.shape('g', { class: 'm-one' });
  const edge = (side, off) => { let d = 'M0 0'; for (let i = 1; i <= 14; i++) { const t = i / 14; d += `L${n(LONG * t)} ${n(mid(t) + side * (wide(t) + (i < 14 ? off + .8 * hand(i * .9 + side * 20 + off * 7) : 0)))}`; } return d; };
  let rib = 'M0 0', veins = ''; for (let i = 1; i <= 10; i++) rib += `L${n(LONG * i / 10.4)} ${n(mid(i / 10.4))}`;
  for (let i = 0; i < 6; i++) for (const side of [-1, 1]) { const t = .1 + i * .13 + (side > 0 ? .03 : 0), to = Math.min(.97, t + .15), y = mid(t), y2 = mid(to) + side * wide(to) * .86; veins += `M${n(LONG * t)} ${n(y)}Q${n(LONG * (t + .1))} ${n(y + (y2 - y) * .45)} ${n(LONG * to)} ${n(y2)}`; }
  if (dye && much > 0) {
    const tint = kit.shape('image', { class: 'm-dye', y: n(bend * .6 - HIGH / 2), width: LONG + 6, height: HIGH }), colour = kit.shape('g', { opacity: n(much * 100) / 100 }); tint.dataset.dye = dye;
    colour.append(kit.shape('path', { d: edge(-1, 0) + edge(1, 0), fill: DYES[dye], opacity: .5 }), tint); const cells = painted(night); if (cells) lay(tint, cells); g.append(colour);
  }
  const line = (d, w, opacity) => kit.shape('path', { d, fill: 'none', stroke: 'currentColor', 'stroke-width': w, 'stroke-linecap': 'round', 'stroke-linejoin': 'round', opacity });
  g.append(line(edge(-1, 0) + edge(1, 0), .95, 1), line(edge(1, .7), .5, .7), line(rib, .8, 1), line(veins, .5, .7)); return g;
}
/** What is left of a leaf when it is dry: its ribs and a net between them. */
export function net(seed) {
  const hand = kit.wander(seed + 3), bend = 5 * hand(9.3), pick = kit.wander(seed + 17); let d = '';
  for (let i = 1; i < 13; i++) for (const side of [-1, 1]) { const t = i / 13.5, w = wide(t); for (const k of [.3, .55, .8]) { const x = LONG * t + 3 * pick(i * 3 + k * 9 + side), y = bend * Math.sin(Math.PI * t) + side * w * k; d += `M${n(x)} ${n(y)}l${n(2.6 + pick(i + k))} ${n(side * (2.2 + pick(i * 2 + k)))}l${n(2.4)} ${n(-side * 1.6)}`; } }
  return kit.shape('path', { class: 'm-net', d, fill: 'none', stroke: 'currentColor', 'stroke-width': .4, 'stroke-linejoin': 'round', opacity: .75 });
}
/** How many days ago a row was written or trashed: prefers an ISO calendar date (`YYYY-MM-DD`), falling back to words. */
export function daysAgo(said, now = new Date()) {
  const raw = String(said || '').trim();
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 12);
  const iso = /^(\d{4})-(\d{2})-(\d{2})$/.exec(raw);
  if (iso) return Math.max(0, Math.round((today - new Date(+iso[1], +iso[2] - 1, +iso[3], 12)) / 864e5));
  const [, day, month, year] = /^(?:(\d+) )?(\p{L}+)(?: (\d+))?$/u.exec(raw) || [], m = month ? new Date(`${month} 1, 2000`).getMonth() : NaN; if (Number.isNaN(m)) return null;
  const y = year ? +year : now.getFullYear(), d = day ? +day : 15;
  let then = new Date(y, m, d, 12);
  if (!year && then - today > 864e5) then = new Date(y - 1, m, d, 12);
  return Math.max(0, Math.round((today - then) / 864e5));
}
/** The same number for the same words. */
export const numberOf = (s) => { let x = 7; for (const c of s) x = (x * 31 + c.codePointAt(0)) % 9973; return x; };
