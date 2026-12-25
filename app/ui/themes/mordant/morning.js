// Mordant's morning: the day is an inhabited initial, a vine cut out of its number and growing on beside it; and what was found
// between two books is a vine that grows from the one to the other. grow.js is the pen, wash.js the colour.
import { figure, inked } from '../../js/figure.js';
import { h, state } from '../../js/theme-kit.js';
import { Grow as G } from './grow.js';
import { Wash } from './wash.js';

const EARTH = { day: '#4a2412', night: '#cdb48e' };
const PIGMENT = { a: [.93, .66, .12], b: [.86, .24, .12], c: [.62, .28, .1], d: [.95, .5, .08], e: [.5, .42, .12], g: [.42, .55, .3], k: [.36, .5, .68] };
const DAYS = ['a', 'k', 'b', 'g', 'd', 'c', 'e']; // Sunday first
const dprOf = () => Math.min(2, devicePixelRatio || 1);
const rgb = (c) => (c.match(/[\d.]+/g) || [0, 0, 0]).slice(0, 3).map((v) => v / 255);

/** A canvas over x, y, w, h of the drawing, w and h in pixels of the page. */
function sheet(el, { x, y, w, h: tall }, cls) {
  const dpr = dprOf(), c = h('canvas', { class: cls, width: Math.max(1, Math.round(w * dpr)), height: Math.max(1, Math.round(tall * dpr)), style: { left: x + 'px', top: y + 'px', width: w + 'px', height: tall + 'px' } });
  el.append(c); return c;
}
function layers(blobs, u, night) {
  const by = new Map(); for (const b of blobs) { const k = String(b[7]); if (!by.has(k)) by.set(k, []); by.get(k).push(b); }
  return [...by.values()].map((list, i) => { const c = typeof list[0][7] === 'string' ? PIGMENT[list[0][7]] : list[0][7]; return { color: c, night: c.map((v) => v * .8 + .05), blobs: list, dens: .74, edge: .55, gran: .55, bloom: .3, wob: 7 * u, soft: .035, seed: 5 + i * 7, ...list[0][8] }; });
}
function wash(el, box, blobs, u, seed) {
  const night = state.light === 'night', c = sheet(el, box, 'm-wash'), g = c.getContext('2d', { willReadFrequently: true });
  if (!Wash.paint(g, { ...box, dpr: dprOf(), night, seed, sheet: night ? [0, 0, 0] : [1, 1, 1], layers: layers(blobs, u, night) })) { c.remove(); return; }
  // It comes painted on white, or on black: the paper is taken away again, and the colour lies on the page itself.
  const px = g.getImageData(0, 0, c.width, c.height), p = px.data;
  for (let i = 0; i < p.length; i += 4) { const a = night ? Math.max(p[i], p[i + 1], p[i + 2]) / 255 : 1 - Math.min(p[i], p[i + 1], p[i + 2]) / 255; for (let k = 0; k < 3; k++) p[i + k] = a ? (p[i + k] - (night ? 0 : 255 * (1 - a))) / a : 0; p[i + 3] = a * 255; }
  g.putImageData(px, 0, 0);
}

/** A vine along points: its stem, a leaf now and then on either side, a curl here and there. up: only on the upper side. */
function vine(r, pts, { u, ink, w0, w1, leafy, size, pigs, up = false, bare = () => false, curls = .2, from = .04, to = .97 }) {
  const strokes = [], blobs = [], n = pts.length, sd = r() * 100, stem = new Float32Array(n * 3);
  const way = pts.map(([x, y], i) => { const a = pts[Math.max(0, i - 1)], b = pts[Math.min(n - 1, i + 1)], l = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1, k = (G.n1(i * .09, sd) - .5) * 9 * u * Math.min(1, i / 8, (n - 1 - i) / 8); return [x - (b[1] - a[1]) / l * k, y + (b[0] - a[0]) / l * k]; });
  way.forEach(([x, y], i) => stem.set([x, y, (w0 + (w1 - w0) * i / n) * (.85 + .3 * G.n1(i * .3, sd + 3))], i * 3)); strokes.push(G.S(stem, ink));
  let side = r() < .5 ? 1 : -1;
  for (let i = Math.round(n * from); i < n * to; i += Math.max(2, Math.round(leafy(i / n) * (.7 + r() * .6)))) {
    if (bare(...way[i])) continue;
    const [x, y] = way[i], [qx, qy] = way[Math.min(n - 1, i + 2)], a = Math.atan2(qy - y, qx - x), s = up ? -1 : side; side = -side;
    if (r() < curls) { const t = G.tendril(r, x, y, a + s * (.5 + r() * .4), (22 + r() * 26) * u, { w0: 1.3 * u, w1: .5 * u, wander: .03 / u, curl: .3 / u, curlAt: .35, dir: s, ink }); strokes.push(t.stroke); continue; }
    const g = G.leaf(r, x, y, a + s * (.62 + r() * .5), size * (.7 + r() * .6) * u, { ink, pig: pigs[Math.floor(r() * pigs.length)], w: 1.15 * u, mis: 3 * u, fat: .36 }); strokes.push(...g.strokes); blobs.push(...g.blobs);
  }
  return { strokes, blobs, way };
}
function bounds(strokes, pad) {
  let l = 1e9, t = 1e9, r = -1e9, b = -1e9; for (const { p } of strokes) for (let i = 0; i < p.length; i += 3) { l = Math.min(l, p[i]); r = Math.max(r, p[i]); t = Math.min(t, p[i + 1]); b = Math.max(b, p[i + 1]); }
  return { x: l - pad, y: t - pad, w: r - l + 2 * pad, h: b - t + 2 * pad };
}
function pen(el, box, strokes, inks) { const c = sheet(el, box, 'm-pen'), g = c.getContext('2d'); g.scale(dprOf(), dprOf()); G.draw(g, strokes, { ox: box.x, oy: box.y, h: box.h, inks }); return c; }

export function day(el, { number, weekday, seed, tall, unit: u }) {
  const night = state.light === 'night', earth = EARTH[state.light] || EARTH.day, f = figure(number, (px) => `${px}px "IM Fell Double Pica"`, tall, tall * 1.06), r = G.rng('day' + seed);
  Object.assign(el.style, { width: f.w + 'px', height: f.h + 'px' });
  // Along the foot of the number, up through the middle of it, and out over its head. No leaf lies on the ink.
  const px = inked(f), pts = [], P = [[.02, 1.03], [.1, 1.12], [.27, 1.13], [.45, 1.01], [.53, .7], [.44, .32], [.52, -.02], [.69, -.13], [.86, -.13], [.97, -.05]].map(([x, y]) => [x * f.w, y * f.h]);
  const spline = (t) => { const k = Math.min(P.length - 2, Math.floor(t)), q = t - k, [a, b, c, d] = [P[Math.max(0, k - 1)], P[k], P[k + 1], P[Math.min(P.length - 1, k + 2)]]; return [0, 1].map((i) => .5 * (2 * b[i] + (c[i] - a[i]) * q + (2 * a[i] - 5 * b[i] + 4 * c[i] - d[i]) * q * q + (3 * b[i] - a[i] - 3 * c[i] + d[i]) * q ** 3)); };
  for (let i = 0; i <= 110; i++) pts.push(spline(i / 110 * (P.length - 1)));
  const v = vine(r, pts, { u, ink: 'earth', w0: 2.7 * u, w1: 1.1 * u, leafy: (t) => (t > .42 && t < .7 ? 13 : 6), size: 19, pigs: ['a', 'e', 'g', DAYS[weekday]], curls: .14, bare: (x, y) => px.at(x, y) > .4 });
  const box = { x: -40 * u, y: -34 * u, w: f.w + 92 * u, h: f.h + 78 * u }, main = DAYS[weekday];
  wash(el, box, [[f.w * .5, f.h * .52, f.w * .34, f.h * .24, 40 * u, -.12, 1, PIGMENT[main], { dens: .4, edge: .3, gran: .32, wob: 16 * u }], ...v.blobs], u, seed);
  // The number is one piece of ink, and where the vine goes before it there is a little air on both sides of the stem.
  const c = sheet(el, box, 'm-pen'), g = c.getContext('2d'), dpr = dprOf(); g.setTransform(dpr, 0, 0, dpr, -box.x * dpr, -box.y * dpr);
  g.font = f.font; g.fillStyle = earth; g.fillText(f.text, f.x, f.y);
  g.setTransform(dpr, 0, 0, dpr, 0, 0); g.globalCompositeOperation = 'destination-out';
  G.draw(g, v.strokes.map((s) => ({ ...s, p: s.p.map((n, i) => (i % 3 === 2 ? n + 4.4 * u : n)) })), { ox: box.x, oy: box.y, h: box.h, inks: { earth } });
  g.globalCompositeOperation = 'source-over'; G.draw(g, v.strokes, { ox: box.x, oy: box.y, h: box.h, inks: { earth } });
  if (night) c.style.opacity = .94;
}

export function tie(el, { way, seed, u, kind, small }) {
  const night = state.light === 'night', r = G.rng('tie' + seed), ink = kind === 'found' ? getComputedStyle(el).color : EARTH[state.light] || EARTH.day, n = way.length;
  if (kind !== 'found') {
    // The ground: a stem that lies along the page and puts out a few leaves, more of them at its ends.
    const v = vine(r, way, { u, ink: 'earth', w0: 1.5 * u, w1: 1.3 * u, leafy: (t) => (t < .04 || t > .93 ? 6 : 46), size: 15, pigs: ['a', 'e', 'g', 'b'], up: true, curls: .1, from: .012, to: .985 }), box = bounds(v.strokes, 14 * u);
    wash(el, box, v.blobs, u, seed); pen(el, box, v.strokes, { earth: ink }); return;
  }
  const own = rgb(ink).map((c) => Math.min(.95, c + (1 - c) * .42)), v = vine(r, way, { u, ink: 'earth', w0: 3.4 * u, w1: 1.5 * u, leafy: () => (small ? 17 : 9), size: small ? 17 : 21, pigs: [own, own, 'a', 'g'], curls: small ? 0 : .15 });
  // It ends in blossom where it reaches the other book.
  const [x, y] = v.way[n - 1], [px, py] = v.way[Math.max(0, n - 6)], a = Math.atan2(y - py, x - px);
  for (const s of small ? [] : [-1, 0, 1]) { const t = G.tendril(r, x, y, a + s * .8, (17 + r() * 8) * u, { w0: 1.4 * u, w1: .5 * u, wander: .03, curl: .3 / u, curlAt: .4, dir: s || 1, ink: 'earth' }); v.strokes.push(t.stroke); v.blobs.push([t.x, t.y, 2 * u, 2 * u, 9 * u, 0, 1, s ? 'b' : 'a']); }
  const box = bounds(v.strokes, 22 * u); wash(el, box, v.blobs, u, seed); pen(el, box, v.strokes, { earth: ink });
}
