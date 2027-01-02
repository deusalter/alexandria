// What each beast wears: its skin in pen, and the coloured pencil that goes over it. Both are tiles that meet themselves on
// every side, drawn once for a kind and a light, so that a shelf of five hundred books costs no more than one of ten.
import * as kit from '../../js/theme-kit.js';

export const W = 60, H = 66;
const TAU = Math.PI * 2;
const dice = (n) => () => { n = (n + 0x6D2B79F5) | 0; let t = Math.imul(n ^ (n >>> 15), 1 | n); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
const along = (n, f) => Array.from({ length: n + 1 }, (_, i) => f(i / n));

// Each gives its lines to `pen(points, width)`, in a tile of W by H.
const SKINS = {
  novel(pen) { for (let y = 0; y < 6; y++) for (let x = 0; x < 4; x++) { const cx = x * 15 + (y % 2) * 7.5, cy = y * 11; pen(along(12, (t) => [cx - 7.5 + 15 * t, cy + 12.5 * Math.sin(t * Math.PI) ** .62]), 1); if ((x + y) % 3 === 0) pen([[cx, cy + 3], [cx, cy + 7.5]], .6); } }, // scales
  verse(pen) { for (let y = 0; y < 6; y++) { const at = (x) => y * 11 + 2 + 3.2 * Math.sin(x / W * TAU); pen(along(24, (t) => [t * W, at(t * W)]), 1.1); for (let i = 0; i < 6; i++) { const x = i * 10 + (y % 2) * 5; pen([[x, at(x) + 2.6], [x + 1.6, at(x) + 6]], .7); } } }, // rings and bristles
  essay(pen) { for (let y = 0; y < 3; y++) for (let x = 0; x < 2; x++) { const cx = x * 30 + (y % 2) * 15, cy = y * 22; for (const r of [15, 11.5]) pen(along(16, (t) => [cx - r * Math.cos(t * Math.PI), cy + r * 1.3 * Math.sin(t * Math.PI)]), r > 12 ? 1.1 : .6); for (let i = 1; i < 7; i++) { const a = i / 7 * Math.PI; pen([[cx - 2 * Math.cos(a), cy + 2.6 * Math.sin(a)], [cx - 14.6 * Math.cos(a), cy + 19 * Math.sin(a)]], .7); } } }, // shells
  phil(pen) { for (let i = 0; i < 8; i++) pen(along(26, (t) => [i * 7.5 + 2.6 * Math.sin(t * TAU + i * 1.9) + 1.5 * Math.sin(t * TAU * 2 + i * 2.6), t * H]), i % 2 ? .7 : 1.1); for (const [x, y] of [[19, 14], [49, 40], [4, 52]]) pen(along(14, (t) => [x + 1.7 * Math.cos(t * TAU), y + 4 * Math.sin(t * TAU)]), .8); }, // the grain of a nut
  nat(pen) { for (let i = 0; i < 5; i++) { const x = i * 12; pen([[x, 0], [x, H / 2], [x, H]], 1.1); for (let k = 0; k < 6; k++) { const y = k * 11 + (i % 2) * 5.5; pen(along(8, (t) => [x + 6 + 1.5 * Math.cos(t * TAU), y + 1.5 * Math.sin(t * TAU)]), .8); } } }, // wing-cases
  chart(pen) { for (let i = 0; i < 3; i++) { pen(along(8, (t) => [i * 20 + t * W, t * H]), .9); pen(along(8, (t) => [i * 20 - t * W, t * H]), .9); } for (let y = 0; y < 3; y++) for (let x = 0; x < 3; x++) { const cx = x * 20 + 10, cy = y * 22 + 11; pen([[cx - 2, cy], [cx + 2, cy]], .7); pen([[cx, cy - 2], [cx, cy + 2]], .7); } }, // a net of rhumbs
  mem(pen) { for (let y = 0; y < 3; y++) for (let x = 0; x < 3; x++) { const cx = x * 20 + (y % 2) * 10, cy = y * 22 + 6; pen(along(26, (t) => { const a = t * TAU * 2 + x * 2 + y, r = .8 + 8.6 * t; return [cx + r * Math.cos(a), cy + r * Math.sin(a)]; }), 1); } }, // chambers
  ms(pen, r) { for (let y = 0; y < 6; y++) { const at = y * 11 + 8; for (let x = 1; x < W - 6;) { const long = 6 + r() * 11, n = Math.round(long * 1.6), tall = 1.6 + r() * 1.2, from = x; if (from + long > W - 1) break; pen(along(n, (t) => [from + long * t, at - tall * Math.abs(Math.sin(t * n * .9)) * (r() < .12 ? 2.4 : 1)]), .85); x += long + 4.5; } } }, // your own lines
};

// What leaves the tile on one side comes in on the other.
function round(g, pts) {
  const xs = pts.map((p) => p[0]), ys = pts.map((p) => p[1]), way = new Path2D(); pts.forEach(([x, y], i) => (i ? way.lineTo(x, y) : way.moveTo(x, y)));
  for (const dx of [-W, 0, W]) for (const dy of [-H, 0, H]) {
    if (Math.max(...xs) + dx < -2 || Math.min(...xs) + dx > W + 2 || Math.max(...ys) + dy < -2 || Math.min(...ys) + dy > H + 2) continue;
    g.save(); g.translate(dx, dy); g.stroke(way); g.restore();
  }
}
// Tiny 60 by 66 tiles. Finish each visible genus once, before its first paint.
const tile = (k, draw) => {
  const c = document.createElement('canvas'), g = c.getContext('2d'); c.width = Math.round(W * k); c.height = Math.round(H * k); g.scale(c.width / W, c.height / H); g.lineCap = g.lineJoin = 'round'; draw(g);
  try {
    const image = c.toDataURL();
    return image.startsWith('data:image/') ? 'url(' + image + ')' : null;
  } catch { return null; }
};

const MAX_SKINS = 64;
const SKIN_EVICT_MS = 60_000;
const here = new Map();
let evictTimer = 0;

kit.onRoute(r => {
  clearTimeout(evictTimer);
  evictTimer = 0;
  if (r?.surface && r.surface !== 'library' && here.size) {
    evictTimer = setTimeout(() => { evictTimer = 0; here.clear(); }, SKIN_EVICT_MS);
  }
});

export function skin(kind, colours, night, give) {
  const u = kit.scale, k = Math.max(1, Math.min(2, devicePixelRatio || 1)) * u, key = [kind, night, k].join();
  if (here.has(key)) {
    const hit = here.get(key);
    here.delete(key);
    here.set(key, hit);
    give(hit);
    return;
  }
  const css = getComputedStyle(document.documentElement), ink = (name) => css.getPropertyValue(name).trim(), r = dice(kind.charCodeAt(0) * 97 + kind.length), line = ink(kind === 'ms' ? '--p-you' : '--ink-soft'), wax = colours.map(ink);
  const pen = tile(k, (g) => { g.strokeStyle = line; SKINS[kind]((pts, wide) => { g.lineWidth = wide * (.8 + .4 * r()); g.globalAlpha = .5 + .35 * r(); round(g, pts); }, r); });
  // Pencil: strokes that all lean one way and leave the paper showing; a second colour goes over the first.
  const pencil = tile(k, (g) => wax.forEach((colour, over) => { g.strokeStyle = colour; for (let i = 0, n = over ? 60 : 210; i < n; i++) { const x = r() * W, y = r() * H, long = 9 + r() * 13, lean = (over ? -.5 : -.92) + (r() - .5) * .12; g.globalAlpha = .28 + .5 * r(); g.lineWidth = .8 + r() * 1.1; round(g, [[x, y], [x + Math.cos(lean) * long, y + Math.sin(lean) * long]]); } }));
  if (!pen || !pencil) return; // leave this pair uncached for the next shelf to retry
  const pair = { pen, pencil };
  here.set(key, pair);
  while (here.size > MAX_SKINS) here.delete(here.keys().next().value);
  give(pair);
}
