// Nothing here yet: the bare line of the shelf, and one seed on it. It has just opened; its root has gone through the line.
import { sheet } from '../../js/nothing.js';
import { Grow as G } from './grow.js';
import { Wash } from './wash.js';

const INKS = { day: { earth: '#4a2412' }, night: { earth: '#cdb48e' } };

/** What was painted on a white sheet, or by night on a black one, without the sheet: it lies on the paper that is there. */
export function glaze(canvas, picture, night) {
  canvas.width = picture.width; canvas.height = picture.height;
  const pen = canvas.getContext('2d', { willReadFrequently: true }); pen.drawImage(picture, 0, 0);
  const img = pen.getImageData(0, 0, canvas.width, canvas.height), d = img.data;
  for (let i = 0; i < d.length; i += 4) {
    const a = night ? Math.max(d[i], d[i + 1], d[i + 2]) : 255 - Math.min(d[i], d[i + 1], d[i + 2]);
    if (a) for (let k = 0; k < 3; k++) d[i + k] = night ? d[i + k] * 255 / a : 255 - (255 - d[i + k]) * 255 / a;
    d[i + 3] = a;
  }
  pen.putImageData(img, 0, 0);
}

export function nothing(el, { w, h, u, night, seed, words, act }) {
  const r = G.rng(seed + 11), strokes = [], floor = act ? act.y + act.h + 1.5 * u : words.w ? words.y + words.h + 22 * u : h > 420 * u ? h * .7 : h - 52 * u, dpr = Math.min(2, devicePixelRatio || 1);
  const ink = (pts, more) => strokes.push(G.S(new Float32Array(pts), 'earth', more));
  // The shelf, from one edge of the window to the other.
  const line = []; for (let x = -30; x <= w + 30; x += 6) line.push(x, floor + (G.n1(x * .0075, seed % 91) - .5) * 5 * u + (G.n1(x * .05, 3) - .5) * 1.2 * u, (2.6 + 1.6 * G.n1(x * .015, 7)) * u);
  ink(line);

  // The seed is a bean, standing on one end with its hollow to the words: s runs along it from -1 at the top to 1, m across it, 1 at its back.
  const room = w - (words.x + words.w) - 60 * u, b = Math.max(48 * u, Math.min(172 * u, room * .34, (floor - 80 * u) * .37)), a = b * .52, bend = b * .36, tilt = 1.2;
  const cx = Math.min(w - b * 1.1, words.x + words.w + 60 * u + room * .6);
  const lie = (s, m) => { const y = -a * Math.sqrt(Math.max(0, 1 - Math.abs(s) ** 3.6)) * m * (1 - .1 * s) + bend * (s * s - .42), x = b * s; return [x * Math.cos(tilt) - y * Math.sin(tilt), x * Math.sin(tilt) + y * Math.cos(tilt)]; };
  let foot = 0; for (let s = -1; s <= 1; s += .02) foot = Math.max(foot, lie(s, -1)[1], lie(s, 1)[1]);
  const cy = floor - foot - .5 * u, at = (s, m) => { const [x, y] = lie(s, m); return [cx + x, cy + y]; };
  const stroke = (m, s0, s1, w0, w1) => { const pts = [], k = Math.max(4, Math.round(Math.abs(s1 - s0) * b / 3)), sd = r() * 90; for (let i = 0; i <= k; i++) { const t = i / k; pts.push(...at(s0 + (s1 - s0) * t, m + (G.n1(i * .12, sd) - .5) * .03), (w0 + (w1 - w0) * t) * (.7 + .6 * G.n1(i * .2, sd + 5)) * Math.min(1, 5 * Math.min(t, 1 - t) + .15)); } ink(pts); };
  const rim = []; for (let i = 0; i <= 200; i++) { const q = .5 + (Math.PI * 2 - .28) * i / 200, down = .5 - .5 * Math.sin(q); rim.push(...at(Math.cos(q), Math.sin(q) >= 0 ? 1 : -1), (1.5 + 2.6 * down) * u * (.75 + .5 * G.n1(i * .12, 4))); } ink(rim);
  // Its roundness: short cuts along its length, close together where it turns away from the light, none where the light falls.
  for (let m = -.96; m < -.3; m += .075) { const dark = Math.min(1, (-m - .22) * 1.3); for (let s = -.95 + r() * .1; s < .95;) { const to = Math.min(.97, s + .1 + r() * .42); if (r() < .25 + .75 * dark) stroke(m, s, to, (.4 + 1.7 * dark) * u, .35 * u); s = to + .03 + r() * .16 * (1.3 - dark); } }
  for (let i = 0; i < 40; i++) { const s = .985 - r() ** 1.6 * .16, m = -.8 + r() * 1.5; stroke(m, s, s - .07 - r() * .15, 1.5 * u, .3 * u); }
  for (let i = 0; i < 14; i++) { const s = -.985 + r() ** 1.6 * .1, m = -.8 + r() * 1; stroke(m, s, s + .05 + r() * .1, 1.2 * u, .3 * u); }

  // Root and shoot come out of the scar where the bean hung in its pod: one down through the line, one up.
  const [hx, hy] = at(.2, -.9), root = [[hx + 10 * u, hy - 14 * u], [hx - b * .5, hy + b * .1], [hx - b * .34, floor + (h - floor) * .5], [hx - b * .5, h + 14 * u]], thick = b * .125;
  const curve = (t) => { const q = 1 - t; return [0, 1].map((k) => q * q * q * root[0][k] + 3 * q * q * t * root[1][k] + 3 * q * t * t * root[2][k] + t * t * t * root[3][k]); };
  const body = []; for (let i = 0; i <= 80; i++) { const t = i / 80, [x, y] = curve(t), [x2, y2] = curve(t + .01), l = Math.hypot(x2 - x, y2 - y) || 1; body.push({ x, y, nx: -(y2 - y) / l, ny: (x2 - x) / l, r: thick * (1 - t) ** .75 + 1.2 * u }); }
  for (const side of [1, -1]) ink(body.flatMap((p, i) => [p.x + p.nx * p.r * side + (G.n1(i * .3, side + 8) - .5) * 1.8 * u, p.y + p.ny * p.r * side, (side > 0 ? 2.7 : 1.4) * u * (1 - i / 120)]));
  for (let i = 1; i < 76; i++) { const p = body[i], reach = .25 + r() * .8, x0 = p.x + p.nx * p.r * .96, y0 = p.y + p.ny * p.r * .96, by = (k) => [x0 - p.nx * p.r * reach * k, y0 - p.ny * p.r * reach * k + Math.sin(k * 2.4) * 2.4 * u]; if (r() < .85) strokes.push(G.bez(x0, y0, ...by(.4), ...by(.8), ...by(1.2), 1.2 * u, .3 * u, 'earth')); }
  const roots = []; for (let i = 22; i < 78; i += 2 + Math.floor(r() * 4)) { const p = body[i], side = r() < .5 ? -1 : 1, y = p.y + p.ny * p.r * side; if (y > floor + 16 * u) G.root(r, p.x + p.nx * p.r * side, y, side > 0 ? Math.PI - .3 - r() * .6 : .3 + r() * .6, (100 + r() * 260) * u * (1 - i / 130), 2.3 * u, 2, 'earth', roots); }
  // They stay under the line, and stop before a word.
  for (const s of roots) { let i = 0; while (i < s.p.length && s.p[i + 1] > floor + 7 * u && !(s.p[i] < words.x + words.w + 14 * u && s.p[i] > words.x - 14 * u && s.p[i + 1] < words.y + words.h + 12 * u)) i += 3; if (i > 9) strokes.push({ ...s, p: s.p.slice(0, i) }); }

  const [sx, sy] = at(.02, -.94), py = Math.max((words.w ? 150 : 46) * u, cy - b * 1.42), tall = sy - py, px = sx - b * .1, neck = (t, off) => { const q = 1 - t, X = [sx + 12 * u, sx - b * .62, sx - b * .52, px], Y = [sy + 10 * u, sy - tall * .16, sy - tall * .74, py]; return [q * q * q * X[0] + 3 * q * q * t * X[1] + 3 * q * t * t * X[2] + t * t * t * X[3] + off, q * q * q * Y[0] + 3 * q * q * t * Y[1] + 3 * q * t * t * Y[2] + t * t * t * Y[3]]; };
  for (const [side, wide] of [[-1, 1.4], [1, 2.7]]) { const pts = []; for (let i = 0; i <= 50; i++) { const p = neck(i / 50, side * (10 - 6.8 * i / 50) * u); pts.push(p[0], p[1] - side * (5 - 5 * i / 50) * u, wide * u * (1 - i / 110)); } ink(pts); }
  const scar = []; for (let i = 0; i <= 40; i++) { const t = i / 40; scar.push(...at(-.22 + t * .56, -.8 + .1 * Math.sin(t * Math.PI)), (.8 + 3.6 * Math.sin(t * Math.PI)) * u); } ink(scar);
  const green = [];
  for (const [ang, size, fat] of [[-2.86, 1.02, .4], [-.5, 1.16, .38]]) {
    const len = b * size, c = Math.cos(ang), s = Math.sin(ang), l = G.leaf(r, px, py, ang, len, { fat, w: 2 * u, mis: 4 * u, ink: 'earth', pig: 'a' }); strokes.push(...l.strokes);
    green.push([px + c * len * .5, py + s * len * .5, len * .24, len * fat * .2, len * fat * 1.15, ang, 1]);
    for (let i = 1; i < 9; i++) for (const side of [1, -1]) { const t = i / 10, f = len * fat * Math.sin(Math.min(1, t * 1.12) * Math.PI) * .54, x = px + c * len * t, y = py + s * len * t, to = (k) => [x + c * 20 * u * k - s * f * side * k, y + s * 20 * u * k + c * f * side * k]; strokes.push(G.bez(x, y, ...to(.36), ...to(.72), ...to(1), 1.1 * u, .25 * u, 'earth')); }
  }
  const fine = Math.min(1, .3 + b / (165 * u)); for (const s of strokes.slice(1)) for (let i = 2; i < s.p.length; i += 3) s.p[i] *= fine; // a small one is drawn with a finer pen
  G.draw(sheet(el, { w, h }), strokes, { inks: INKS[night ? 'night' : 'day'], h });

  // The colour misses the line a little, as colour put on by hand does. It is painted away from the page and comes when it is dry.
  const lay = (s, m, wide, high, fall, much = 1) => { const [x, y] = at(s, m), [x2, y2] = at(s + .02, m); return [x, y, b * wide, a * high, a * fall, Math.atan2(y2 - y, x2 - x), much]; };
  const coat = [-.78, -.42, 0, .42, .78].map((s) => lay(s, .04, .12, .5 * Math.sqrt(1 - Math.abs(s) ** 3.6), .98 * Math.sqrt(1 - Math.abs(s) ** 3.6))), blush = [-.7, -.3, .1, .5, .78].map((s) => lay(s, -.66 * Math.sqrt(1 - s * s), .12, .02, .5, .8)), flecks = [];
  for (let i = 0; i < 74; i++) { const s = -.95 + 1.9 * r(), m = (r() * 2 - 1) * .9, big = r() ** 3; if (Math.hypot(s + .3, (m - .5) * .8) > .2) flecks.push(lay(s, m, .004 + big * .05, .01 + big * .05, .07 + big * .2, .7 + r() * .5)); }
  const stem = [.1, .22, .34, .46, .58, .7, .82, .94].map((t) => { const [x, y] = neck(t, 1.5 * u), [x2, y2] = neck(t + .02, 1.5 * u); return [x, y, tall * .07, .5, 10 * u, Math.atan2(y2 - y, x2 - x), 1]; }), pale = body.filter((_, i) => i % 5 === 2 && i < 74).map((p) => [p.x + 2 * u, p.y, 1, (h - floor) * .05, Math.max(9 * u, p.r * 1.5), 0, .9]);
  const layer = (color, blobs, more) => ({ color, night: color.map((v) => v * .88 + .06), blobs, edge: .55, gran: .5, bloom: .34, wob: 6 * u, soft: .012, ...more });
  const x = Math.max(0, cx - b * 2.2), y = Math.max(0, py - b * .8), wide = Math.min(w, cx + b * 1.6) - x, high = h - y;
  const colour = document.createElement('canvas'); colour.className = 'no-colour'; Object.assign(colour.style, { left: x + 'px', top: y + 'px', width: wide + 'px', height: high + 'px' }); el.prepend(colour);
  Wash.away([{ x, y, w: wide, h: high, dpr, night, seed: seed % 17, sheet: night ? [0, 0, 0] : [1, 1, 1],
    layers: [layer([.93, .72, .52], coat, { dens: .9, seed: 2 }), layer([.8, .36, .26], blush, { dens: .62, bloom: .5, seed: 5 }), layer([.62, .08, .14], flecks, { dens: .95, wob: 6 * u, edge: .8, bloom: .5, seed: 6 }), layer([.36, .55, .28], [...green, ...stem], { dens: .85, seed: 8 }), layer([.86, .74, .46], pale, { dens: .5, seed: 3 })] }],
  ([picture]) => { glaze(colour, picture, night); colour.classList.add('is-dry'); });
}
