// Where a chapter begins, Mordant's page is illuminated: one plant, rooted beside the first lines, climbs past the large letter,
// lies along the foot of the title and flowers at its end. The line is drawn at once; the colour is laid on beside the page.
import { h, scale, state } from '../../js/theme-kit.js';
import { Grow as G } from './grow.js';
import { Wash } from './wash.js';

const INK = { day: { earth: '#4a2412', vein: '#7a4a2c' }, night: { earth: '#cdb48e', vein: '#9d8460' } };
// Ochre, madder, Prussian, sap green, orange: what the crown of the vine flowers in.
const PIG = { o: [.9, .66, .16], m: [.74, .22, .3], p: [.2, .38, .62], g: [.42, .56, .34], r: [.8, .32, .14] };

/** A curve through points, as [x, y, angle] at equal steps. */
function through(pts, step = 3) {
  const out = [];
  for (let i = 0; i < pts.length - 1; i++) {
    const [a, b, c, d] = [pts[i - 1] || pts[i], pts[i], pts[i + 1], pts[i + 2] || pts[i + 1]], n = Math.max(2, Math.round(Math.hypot(c[0] - b[0], c[1] - b[1]) / step));
    for (let k = i ? 1 : 0; k <= n; k++) {
      const t = k / n, t2 = t * t, t3 = t2 * t, at = q => .5 * (2 * b[q] + (c[q] - a[q]) * t + (2 * a[q] - 5 * b[q] + 4 * c[q] - d[q]) * t2 + (3 * b[q] - a[q] - 3 * c[q] + d[q]) * t3);
      out.push([at(0), at(1), 0]);
    }
  }
  for (let i = 0; i < out.length; i++) { const p = out[Math.max(0, i - 1)], q = out[Math.min(out.length - 1, i + 1)]; out[i][2] = Math.atan2(q[1] - p[1], q[0] - p[0]); }
  return out;
}

/** Colour as it lies on the paper of the page, instead of on a white sheet: what is white, or black at night, lets it through. */
function soak(canvas, picture, night) {
  canvas.width = picture.width; canvas.height = picture.height; const g = canvas.getContext('2d', { willReadFrequently: true }); g.drawImage(picture, 0, 0); picture.close();
  const all = g.getImageData(0, 0, canvas.width, canvas.height), d = all.data;
  for (let i = 0; i < d.length; i += 4) {
    const a = night ? Math.max(d[i], d[i + 1], d[i + 2]) : 255 - Math.min(d[i], d[i + 1], d[i + 2]); if (a < 12) { d[i + 3] = 0; continue; }
    for (let k = i; k < i + 3; k++) d[k] = night ? d[k] * 255 / a : 255 - (255 - d[k]) * 255 / a;
    d[i + 3] = a;
  }
  g.putImageData(all, 0, 0);
}

export function opening(el, ctx) {
  const u = scale, night = ctx.light === 'night', r = G.rng('opens' + ctx.seed), { lines } = ctx.title; if (!lines.length) return;
  const strokes = [], blobs = [], j = (n) => (r() - .5) * 2 * n * u, add = (g) => { strokes.push(...(g.strokes || [g.stroke])); if (g.blobs) blobs.push(...g.blobs); };
  const left = Math.min(ctx.beside - 10 * u, 128 * u), right = Math.min(ctx.room.right - 10 * u, ctx.head.w + 60 * u), slim = left < 46 * u;
  const last = lines.at(-1), foot = Math.max(last.y + last.h, ctx.rest ? ctx.rest.y + ctx.rest.h : 0), text = Math.max(ctx.text?.y ?? ctx.head.h, foot + 34 * u), sill = foot + (text - foot) * .36, wide = Math.max(...lines.map((l) => l.x + l.w));
  const I = ctx.initial, low = I ? I.y + I.h : text + ctx.line * 2, x0 = slim ? -4 * u : -34 * u;

  // The stem: up past the letter, over the corner, and in long waves along the foot of the title.
  const root = [x0 - 26 * u + j(4), low + ctx.line * (I ? 2.7 : 2)], span = Math.min(right - 46 * u, Math.max(wide + 6 * u, ctx.head.w * .86)), waves = Math.max(2, Math.round((span - x0) / (118 * u))), high = Math.min(9 * u, (text - foot) * .12), pts = [root, [x0 + 4 * u, low + ctx.line * .5], [x0 - 12 * u + j(2), low - (low - sill) * .42], [x0 - 2 * u, sill + 44 * u], [x0 + 22 * u, sill + 8 * u]];
  for (let i = 0; i <= waves; i++) pts.push([x0 + 62 * u + (span - x0 - 62 * u) * i / waves, sill + (i % 2 ? high : -high) + j(1.5)]);
  const way = through(pts), stem = new Float32Array(way.length * 3); way.forEach(([x, y], i) => { const t = i / way.length; stem.set([x, y, (3.9 * (1 - t) ** .9 + 1.1) * u * (.9 + .2 * G.n1(i * .2, 3))], i * 3); }); strokes.push(G.S(stem, 'earth'));
  for (let i = 0; i < 4; i++) { const out = []; G.root(r, root[0], root[1] - 2 * u, Math.PI / 2 + (i - 1.5) * .55 + j(.1) / u, (24 + r() * 20) * u, 1.8 * u, 1, 'earth', out); strokes.push(...out); }

  const leaf = (x, y, a, len, pig = 'g', more) => add(G.leaf(r, x, y, a, len * u, { pig, w: 1.05 * u, mis: 2.4 * u, fat: .34, ...more }));
  /** A flower: petals around an eye, each put on with one touch. */
  const flower = (x, y, size, pig, a0 = r() * 6) => {
    const n = size > 11 ? 6 : 5; for (let i = 0; i < n; i++) leaf(x, y, a0 + i * 6.283 / n + j(.06) / u, size * (.92 + r() * .16), pig, { fat: .5, w: .85 * u, mis: 1.4 * u, rib: size > 11 });
    blobs.push([x, y, .5, .5, size * .26 * u, 0, 1, 'o']); for (let i = 0; i < 5; i++) { const q = a0 + i * 1.257; strokes.push(G.line(x + Math.cos(q) * size * .1 * u, y + Math.sin(q) * size * .1 * u, x + Math.cos(q) * size * .13 * u, y + Math.sin(q) * size * .13 * u, 1.3 * u, 1.1 * u, 'earth')); }
  };
  /** A shoot that leaves the stem along it and rolls itself up, side -1 to its left; what it rolls around, it holds. */
  const scroll = (p, side, R, held) => {
    const turn = 1.32 * 6.283, n = Math.round(R * turn / 2.4), a0 = p[2] - side * Math.PI / 2, cx = p[0] - Math.cos(a0) * R, cy = p[1] - Math.sin(a0) * R, c = new Float32Array((n + 1) * 3); let x, y, a;
    for (let i = 0; i <= n; i++) { const t = i / n, q = R * (1 - .68 * t ** .8), k = a0 + side * turn * t, sx = cx + Math.cos(a0) * R * .1 * t, sy = cy + Math.sin(a0) * R * .1 * t; x = sx + Math.cos(k) * q; y = sy + Math.sin(k) * q; a = k + side * Math.PI / 2; c.set([x, y, (1.9 * (1 - t) + .8) * u], i * 3); if (i && !(i % Math.round(n * .22)) && t < .75) leaf(x, y, k + side * .5, R / u * (.5 - t * .16), 'g'); }
    strokes.push(G.S(c, 'earth')); held?.(cx + Math.cos(a0) * R * .1, cy + Math.sin(a0) * R * .1, a);
  };
  const corner = way.findIndex((p) => p[1] < sill + 12 * u), up = (t) => way[Math.round(corner * t)], along = (t) => way[Math.min(way.length - 1, Math.round(corner + (way.length - 1 - corner) * t))];
  // Beside the letter there is room for it to roll: large, outwards. On the inside it only puts out leaves.
  if (slim) for (const t of [.2, .4, .6, .8]) leaf(...up(t), 13); else {
    const R = Math.min(27 * u, left * .24), P = ['m', 'p', 'r']; [.24, .56, .86].forEach((t, i) => scroll(up(t), -1, R * (1 - i * .1), (x, y) => flower(x, y, 13 - i * 1.5, P[i])));
    for (const t of [.12, .4, .7]) { const p = up(t); leaf(p[0], p[1], p[2] - .7, 17 + r() * 5, 'o'); leaf(p[0], p[1], p[2] + .9, 15 + r() * 5, 'g'); }
  }
  // Along the title it rolls up in the hollow of every wave, and lets a leaf go on the other side.
  for (let i = 0; i < waves; i++) {
    const p = along((i + .16) / waves), q = along((i + .62) / waves), over = i % 2 ? 1 : -1, room = Math.min(15 * u, (text - foot) * .2);
    scroll(p, over, room, (x, y) => (i % 3 === 1 ? flower(x, y, 7, 'pmr'[i % 3]) : blobs.push([x, y, 1, 1, 4 * u, 0, 1, 'mop'[i % 3]]))); leaf(q[0], q[1], q[2] - over * .6, 21 + r() * 6, i % 2 ? 'g' : 'o'); leaf(q[0], q[1], q[2] + over * .8, 15 + r() * 5, 'g');
  }
  // And it flowers where the title ends.
  const [ex, ey, ea] = way.at(-1);
  for (const [a, len, size, pig, dir] of [[-.55, 52, 15, 'm', -1], [.12, 40, 11, 'p', 1], [.5, 24, 8, 'r', -1]]) { const c = G.tendril(r, ex, ey, ea + a, len * u, { w0: 1.5 * u, w1: .8 * u, wander: .02 / u, curl: .035 / u, curlAt: .1, dir }), q = Math.round(c.stroke.p.length / 6) * 3; add(c); leaf(c.stroke.p[q], c.stroke.p[q + 1], ea + a - dir * .9, 14, 'g'); flower(c.x, c.y, size, pig); }
  // Behind the large letter lies a pool of its own.
  if (I) blobs.push([I.x + I.w * .46, I.y + I.h * .5, I.w * .24, I.h * .28, I.w * .34, .06, .62, 'o'], [I.x + I.w * .3, I.y + I.h * .74, I.w * .1, I.h * .06, I.w * .3, .4, .5, 'm']);

  // ---------- the sheet it is drawn on ----------
  const X = -left - 8 * u, Y = Math.min(0, lines[0].y - 70 * u), W = Math.ceil(right - X + 40 * u), H = Math.ceil(root[1] + 60 * u - Y), dpr = Math.min(2, devicePixelRatio || 1);
  const sheet = (name) => { const c = h('canvas', { class: name, style: { left: X + 'px', top: Y + 'px', width: W + 'px', height: H + 'px' } }); c.width = Math.round(W * dpr); c.height = Math.round(H * dpr); return c; };
  const line = sheet('m-line'), g = line.getContext('2d'); g.setTransform(dpr, 0, 0, dpr, 0, 0); G.draw(g, strokes, { inks: INK[night ? 'night' : 'day'], ox: X, oy: Y, h: H }); el.append(line);
  const colour = sheet('m-colour'), layers = Object.entries(PIG).map(([k, color], i) => ({ color, dens: night ? .8 : .72, edge: .34, gran: .3, bloom: .3, wob: 4 * u, soft: .05, seed: i, blobs: blobs.filter((b) => b[7] === k).map((b) => b.slice(0, 7)) }));
  Wash.away([{ x: X, y: Y, w: W, h: H, dpr, night, seed: G.hashStr(ctx.seed) % 40, sheet: night ? [0, 0, 0] : [1, 1, 1], calm: [{ x0: -9999, y0: -9999, x1: 9999, y1: 9999 }], layers }], ([picture]) => { soak(colour, picture, night); colour.classList.add('is-wet'); });
  el.prepend(colour);
}
