// The month: a bindweed on the shelf that has one leaf for every day. On the 1st the seed has just opened and its one leaf is
// large; as it climbs it is seen from further off, so that it fills its half of the page all month. Every fifth day it flowers,
// and on the last day all over and at its tip. A day on which you wrote has a second coat of colour. Its colours are the month's.
import { sheet } from '../../js/nothing.js';
import { Grow as G } from './grow.js';
import { glaze } from './nothing.js';
import { Wash } from './wash.js';

const INKS = { day: { earth: '#4a2412' }, night: { earth: '#cdb48e' } };
// Its leaves and its flowers, January first.
const LEAF = [[.44, .6, .58], [.5, .64, .48], [.6, .76, .36], [.52, .74, .32], [.42, .68, .32], [.36, .62, .36], [.36, .57, .3], [.54, .6, .26], [.7, .62, .22], [.87, .53, .16], [.74, .39, .25], [.3, .5, .36]];
const BLOOM = [[.34, .5, .84], [.56, .3, .7], [.97, .78, .18], [.95, .46, .62], [.88, .2, .42], [.18, .44, .88], [.94, .3, .14], [.96, .56, .1], [.48, .26, .74], [.36, .32, .72], [.93, .62, .5], [.83, .12, .14]];

export function month(el, { w, h, u, night, seed, day, days, month: m, left, free, rule, wrote }) {
  const r = G.rng(seed * 7 + 3), way = left ? -1 : 1, floor = Math.max(h * (.52 + .08 * (day - 1) / (days - 1)), Math.min(h * .74, rule ?? h * .7)), under = rule ?? floor;
  const top = 30 * u, high = floor - top;
  const size = Math.sqrt(free.w * high / days) * 1.1, chance = Array.from({ length: days + 1 }, () => [r(), r(), r(), r()]), lo = free.x + (left ? -10 : 14) * u, hi = free.x + free.w + (left ? -14 : 10) * u, rise = Math.max(.4, .88 - 1.75 * size / high), N = 400; // the flower at its tip has its room above it
  // The way the stem will have gone by the end of the month: to the words, away from them, and to them again; so many days of it.
  const grow = (wide, until) => {
    const path = []; let s = 0;
    for (let i = 0; i <= N; i++) { const t = i / N, x = way * wide * Math.sin(t * Math.PI * 2.42) * (.72 + .34 * t) + (G.n1(t * 9, seed % 53) - .5) * 26 * u * t, y = -high * (.1 + rise * t ** .96) - Math.sin(t * Math.PI * 4.84) * high * .035; if (i) s += Math.hypot(x - path[i - 1][0], y - path[i - 1][1]); path.push([x, y, s]); }
    const total = s, node = (n) => { const at = total * Math.min(1, (n - .1) / days); let i = 1; while (i < N && path[i][2] < at) i++; const a = path[i - 1], b = path[i], q = (at - a[2]) / (b[2] - a[2] || 1), l = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1; return { x: a[0] + (b[0] - a[0]) * q, y: a[1] + (b[1] - a[1]) * q, dx: (b[0] - a[0]) / l, dy: (b[1] - a[1]) / l, i }; };
    const leaves = []; for (let n = 1; n <= until; n++) {
      const p = node(n), c = chance[n], side = n % 2 ? 1 : -1, old = Math.min(1, (until - n) / 5), flower = n % 5 === 0 || n === days || (until === days && n % 5 === 2); let ang = Math.atan2(p.dy, p.dx) + side * (1.12 + .4 * c[0] + .2 * old);
      const len = size * (.74 + .26 * old) * (.88 + .3 * c[1]) * (1.12 - .34 * n / days) * (1 + .5 / n ** 1.6), stalk = size * (.16 + .16 * c[2] + .1 * old);
      for (let k = 0; k < 30 && p.y + Math.sin(ang) * (len + stalk) + len * .3 > -8 * u; k++) ang -= .07 * Math.sign(Math.cos(ang) || 1); // none lies on the shelf
      leaves.push({ n, p, ang, flower, len, stalk, bend: (c[3] - .5) * .34 });
    }
    // How near it is seen: so near that what there is of it fills its place.
    let x0 = 0, x1 = 0, y0 = 0; for (const l of leaves) { const reach = l.len + l.stalk, x = l.p.x + Math.cos(l.ang) * reach, y = l.p.y + Math.sin(l.ang) * reach, r2 = l.len * .3; x0 = Math.min(x0, x - r2, l.p.x); x1 = Math.max(x1, x + r2, l.p.x); y0 = Math.min(y0, y - r2, l.p.y - size * (l.n === days ? 1.75 : .3)); }
    const near = Math.min(4.2, high / -y0, (hi - lo) / (x1 - x0));
    return { path, leaves, near, x0, x1 };
  };
  // It winds as far to the sides as it has room on its last day.
  let wide = free.w * .2; for (let i = 0; i < 8; i++) { const all = grow(wide * 1.12, days); if ((all.x1 - all.x0) * all.near >= (hi - lo) * .995 || all.near < .8) break; wide *= 1.12; }
  const { path, leaves, near, x0, x1 } = grow(wide, day), fx = Math.max(lo - x0 * near, Math.min(hi - x1 * near, free.x + free.w * (left ? .56 : .44))), X = (x) => fx + x * near, Y = (y) => floor + y * near, fine = Math.min(1.25, .55 + .3 * near);
  const pen = sheet(el, { w, h }), ink = (list, to = pen) => G.draw(to, list, { inks: INKS[night ? 'night' : 'day'], h });
  const rib = (pts) => G.S(new Float32Array(pts), 'earth');

  // The shelf: the line under your words, which runs on to where it stands. With nothing under it, it begins beside them.
  const level = (x) => { const q = Math.max(0, Math.min(1, (left ? x - free.x + 40 * u : free.x + free.w + 40 * u - x) / (free.w * .34))); return under + (floor - under) * q * q * (3 - 2 * q); };
  const line = [], begins = (x) => rule != null ? 1 : Math.max(0, Math.min(1, (left ? x - free.x : free.w - x) / (90 * u))); for (let x = -30; x <= w + 30; x += 6) if (begins(x)) line.push(x, level(x) + (G.n1(x * .0075, seed % 91) - .5) * 5 * u + (G.n1(x * .05, 3) - .5) * 1.2 * u, (2.2 + 1.5 * G.n1(x * .015, 7)) * u * begins(x)); ink([rib(line)]);

  // The seed, open, and its roots, which go down as it goes up.
  const b = size * .42 * near, old = (day - 1) / (days - 1), roots = [], deep = h - floor, main = [];
  { let x = fx, y = floor - b * .1, a = Math.PI / 2 + way * .1; const len = deep * (.55 + .5 * old), k = Math.round(len / 3); for (let i = 0; i <= k; i++) { const t = i / k; a += (G.n1(i * .05, seed % 31) - .5) * .05 + (Math.PI / 2 - a) * .02; x += Math.cos(a) * 3; y += Math.sin(a) * 3; main.push([x, y, b * .13 * (1 - t) ** .8 + 1.1 * u, a]); } }
  for (const sd of [1, -1]) ink([rib(main.flatMap(([x, y, t, a], i) => [x - Math.sin(a) * t * sd, y + Math.cos(a) * t * sd, (sd > 0 ? 2.3 : 1.2) * u * fine * (1 - i / main.length * .6)]))]);
  for (let i = 3; i < main.length - 4; i += 2) { const [x, y, t, a] = main[i]; if (t > 3 * u) roots.push(G.line(x - Math.sin(a) * t, y + Math.cos(a) * t, x - Math.sin(a) * t * (.1 + r() * .5), y + Math.cos(a) * t * .3 + 3 * u, 1.1 * u, .3 * u, 'earth')); }
  const many = 5 + Math.round(day * .7), rr = G.rng(seed * 3 + 1); for (let k = 0; k < many; k++) { const q = .06 + .86 * ((k * .618 + .13) % 1), p = main[Math.min(main.length - 1, Math.floor(q * main.length))], sd = k % 2 ? 1 : -1; G.root(rr, p[0], p[1], sd > 0 ? .15 + rr() * .7 : Math.PI - .15 - rr() * .7, (70 + rr() * 170) * u * (.6 + .9 * old + .3 * (near > 2)) * (1.1 - q * .6), 2.1 * u * fine, 2, 'earth', roots); }
  const edge = left ? free.x - 6 * u : free.x + free.w + 6 * u; const kept = new Set(), cell = (x, y) => Math.round(x / 6) + ' ' + Math.round(y / 6), keep = (x, y) => { for (const a of [-5, 0, 5]) for (const c of [-5, 0, 5]) kept.add(cell(x + a, y + c)); }; main.forEach(([x, y]) => keep(x, y));
  // They stay under the shelf and on their side of the words; what is left of one that was cut off is not drawn.
  ink(roots.map((q) => { let i = 0; if (kept.has(cell(q.p[0], q.p[1])) || Math.abs(q.p[0] - fx) < b * .3) while (i < q.p.length && q.p[i + 1] > floor + 5 * u && (left ? q.p[i] > edge : q.p[i] < edge)) { keep(q.p[i], q.p[i + 1]); i += 3; } return i > 6 ? { ...q, p: q.p.slice(0, i) } : null; }).filter(Boolean));
  const cut = (pts) => { pen.globalCompositeOperation = 'destination-out'; pen.beginPath(); pts.forEach(([x, y], i) => pen[i ? 'lineTo' : 'moveTo'](x, y)); pen.fill(); pen.globalCompositeOperation = 'source-over'; };

  const seedAt = (q, k = 1) => { const c = Math.cos(q), sn = Math.sin(q), x = b * .62 * c * k, y = b * .44 * sn * k - (1 - c * c) * b * .1; return [fx - way * b * .2 + x * .93 - y * .3 * way, floor - b * .47 + y + x * .24 * way]; };
  const skin = Array.from({ length: 61 }, (_, i) => seedAt(i / 60 * Math.PI * 2));

  // The stem, two lines that wind a little round each other.
  const tip = leaves[leaves.length - 1].p, stem = [[way * b * .1 / near, -b * .35 / near], ...path.slice(0, tip.i).filter((_, i) => i % 3 === 0), [tip.x, tip.y]].map(([x, y]) => [X(x), Y(y)]), fatness = (t) => Math.max(1.3 * u, (size * .05 * (1 - t) + size * .022) * near * (.7 + .3 * old));
  const smooth = []; for (let i = 0; i < stem.length - 1; i++) { const a = stem[Math.max(0, i - 1)], c = stem[i], d = stem[i + 1], e = stem[Math.min(stem.length - 1, i + 2)]; for (let q = 0; q < 1; q += .25) { const q2 = q * q, q3 = q2 * q; smooth.push([0, 1].map((k) => .5 * (2 * c[k] + (d[k] - a[k]) * q + (2 * a[k] - 5 * c[k] + 4 * d[k] - e[k]) * q2 + (3 * c[k] - a[k] - 3 * d[k] + e[k]) * q3))); } } smooth.push(stem[stem.length - 1]);
  const along = smooth.map((p, i) => { const a = smooth[Math.max(0, i - 1)], c = smooth[Math.min(smooth.length - 1, i + 1)], l = Math.hypot(c[0] - a[0], c[1] - a[1]) || 1; return [p[0], p[1], -(c[1] - a[1]) / l, (c[0] - a[0]) / l, fatness(i / smooth.length)]; });
  ink([1, -1].map((sd) => rib(along.flatMap(([x, y, nx, ny, t], i) => [x + nx * t * sd, y + ny * t * sd, (sd * way > 0 ? 2.5 : 1.3) * u * fine * (1 - .45 * i / along.length)]))));
  ink(along.filter((_, i) => i % 3 === 1 && i < along.length - 4).map(([x, y, nx, ny, t]) => G.line(x + nx * t * way, y + ny * t * way, x - nx * t * way * r() * .5 - ny * 4 * u, y - ny * t * way * .4 + nx * 4 * u, 1 * u, .3 * u, 'earth')));
  cut(skin); ink([rib(skin.flatMap(([x, y], i) => [x, y, (1.3 + 1.6 * Math.max(0, Math.sin(i / 60 * Math.PI * 2))) * u * fine]))]);
  ink(Array.from({ length: 34 }, () => { const q = .1 + r() * 2.9, k = .97, len = .1 + r() * .3, p = Array.from({ length: 8 }, (_, i) => seedAt(q + len * i / 7, k - .5 * r() * .02 - .3 * (1 - Math.sin(q)) * .3)); return rib(p.flatMap(([x, y], i) => [x, y - r() * b * .004, 1.2 * u * Math.sin((i + .6) / 8.2 * Math.PI)])); }));

  const coats = { leaf: [[], []], again: [[], []], bloom: [], throat: [], stem: [], seed: [] }, shapes = [], today = sheet(el, { w, h }, 'is-today');
  for (let i = 4; i < along.length; i += 5) { const [x, y, nx, ny, t] = along[i]; coats.stem.push([x + 1.5 * u, y, Math.max(3 * u, size * .06 * near), .5, t + 4 * u, Math.atan2(-nx, ny), 1]); }
  for (const q of [-.6, 0, .6]) { const [x, y] = [fx - way * b * .2 + b * .5 * q, floor - b * .5 + q * b * .1 * way]; coats.seed.push([x, y, b * .1, b * .1, b * .52 * (1 - q * q * .45), 0, 1]); }

  const leaf = ({ n, p, ang, len, stalk, bend }, to) => {
    const L = len * near, S = stalk * near, c = Math.cos(ang), sn = Math.sin(ang), hang = way * .0, ox = X(p.x), oy = Y(p.y), bx = ox + c * S, by = oy + sn * S + S * .12, a = ang + hang + .16 * Math.cos(ang), ca = Math.cos(a), sa = Math.sin(a), F = .43 + .08 * chance[n][2], c4 = chance[n], rough = G.rng(seed * 31 + n);
    const at = (x, y) => { const yy = y + bend * Math.sin(Math.max(0, x) * Math.PI) * .55; return [bx + (ca * x - sa * yy) * L, by + (sa * x + ca * yy) * L]; };
    const cubic = (a0, b0, c0, d0, k) => Array.from({ length: k + 1 }, (_, i) => { const t = i / k, q = 1 - t; return [0, 1].map((j) => q * q * q * a0[j] + 3 * q * q * t * b0[j] + 3 * q * t * t * c0[j] + t * t * t * d0[j]); });
    const half = [...cubic([0, 0], [-.05, F * .3], [-.24, F * .92], [.12, F], 14), ...cubic([.12, F], [.44, F * 1.06], [.62, F * .3], [1, 0], 22).slice(1)], width = (x) => { const o = half.find(([hx], i) => i > 12 && hx >= x); return o ? o[1] : 0; };
    const wave = (sd) => half.map(([x, y], i) => at(x, sd * y * (1 + .06 * Math.sin(i * .62 + c4[1] * 6 + sd))));
    const up = wave(1), down = wave(-1), lines = [], shade = ca * way > 0 ? 1 : -1, bold = (1.1 + .9 * Math.min(1.6, L / (90 * u))) * u;
    const save = pen; to.globalCompositeOperation = 'destination-out'; to.beginPath(); [...up, ...down.slice().reverse()].forEach(([x, y], i) => to[i ? 'lineTo' : 'moveTo'](x, y)); to.fill(); to.globalCompositeOperation = 'source-over'; if (to !== save) { save.globalCompositeOperation = 'destination-out'; save.fill(new Path2D('M' + [...up, ...down.slice().reverse()].map((q) => q[0].toFixed(1) + ' ' + q[1].toFixed(1)).join('L') + 'Z')); save.globalCompositeOperation = 'source-over'; }
    lines.push(G.bez(ox, oy, ox + c * S * .4, oy + sn * S * .4 - S * .08, ox + c * S * .8, oy + sn * S * .8, bx, by, 1.7 * bold, 1.2 * bold, 'earth'));
    for (const [pts, sd] of [[up, 1], [down, -1]]) lines.push(rib(pts.flatMap(([x, y], i) => [x, y, bold * (sd === shade ? 1.15 : .72) * (.75 + .5 * G.n1(i * .3, n + sd)) * (i > 30 ? .7 : 1)])));
    lines.push(rib(Array.from({ length: 24 }, (_, i) => [...at(i / 24 * .97, 0), bold * .95 * (1 - i / 30)]).flat()));
    // Its veins, and between them on the side away from the light the cuts of the needle.
    const veins = 6, vein = (x0, sd, k, to2 = 1) => Array.from({ length: 10 }, (_, i) => { const t = i / 9 * to2, x = x0 + t * (.2 - x0 * .08), y = sd * width(Math.min(.99, x)) * .95 * t ** .85; return [...at(x, y), k * (1 - t * .75)]; }).flat();
    for (let i = 0; i < veins; i++) for (const sd of [1, -1]) lines.push(rib(vein(.03 + i * .13, sd, bold * .55)));
    const cuts = Math.round(Math.min(30, 9 + L / (8 * u))); for (let i = 0; i < cuts; i++) { const x0 = .02 + .8 * i / cuts + rough() * .01, from2 = rough() * .25, v = vein(x0, shade, .62 * u, .45 + .5 * rough()), k = Math.floor(from2 * 10) * 3; lines.push(rib(v.slice(k))); }
    ink(lines, to);
    const wash = coats.leaf[n % 2], more = coats.again[n % 2], own = wrote.includes(n), blob = (x, y, ww, hh, f, d) => { const [px, py] = at(x, y); return [px + (c4[0] - .3) * 4 * u, py + (c4[1] - .3) * 4 * u, L * ww, L * hh, L * f, a, d]; };
    wash.push(blob(.12, 0, .04, F * .52, F * .8, 1), blob(.4, 0, .1, F * .34, F * .78, 1), blob(.66, 0, .1, .02, F * .66, 1), blob(.86, 0, .04, .01, F * .3, 1));
    more.push(blob(.3, shade * F * .56, .2, .02, F * .56, own ? 1 : .6)); if (own) more.push(blob(.56, shade * F * .3, .16, .02, F * .44, .95), blob(.14, -shade * F * .55, .05, .02, F * .5, .9));
    shapes.push([[...up, ...down.slice().reverse()].map(([x, y]) => [x + (c4[0] - .3) * 5 * u, y + (c4[1] - .3) * 5 * u]), 1 + n % 2]);
  };

  // A flower, open to you: five folds run from its throat to its rim. The young one is still wound up.
  const flower = ({ n, p, ang, len }, to) => {
    const last = n === days, big = (last ? 1.42 : .66 + .12 * chance[n][0]) * size * near, a = last ? -Math.PI / 2 - way * .5 : ang + Math.PI * .92, S = size * near * (last ? .3 : .42), ox = X(p.x), oy = Y(p.y), cx = ox + Math.cos(a) * (S + big * .3), cy = oy + Math.sin(a) * (S + big * .3), flat = .8, turn = a + Math.PI / 2, ct = Math.cos(turn), st = Math.sin(turn), R = big * .62, lines = [], c = chance[n];
    const at = (q, k) => { const f = k * R * (1 + .1 * Math.cos(5 * q) * k * k + .02 * Math.sin(11 * q + c[2] * 9)), x = Math.cos(q) * f, y = Math.sin(q) * f * flat - (1 - k) * R * .08; return [cx + ct * x - st * y, cy + st * x + ct * y]; };
    const throat = [ox + (cx - ox) * .52, oy + (cy - oy) * .52], bold = 1.5 * u * fine, rim = Array.from({ length: 101 }, (_, i) => at(i / 100 * Math.PI * 2, 1));
    lines.push(G.bez(ox, oy, ox + Math.cos(a) * S * .4, oy + Math.sin(a) * S * .3, throat[0], throat[1], cx, cy, 2.6 * bold, 2 * bold, 'earth'));
    for (const q of [.2, Math.PI - .2]) { const e = at(q, .86); lines.push(G.bez(ox + (throat[0] - ox) * .9, oy + (throat[1] - oy) * .9, throat[0], throat[1], (e[0] + throat[0]) / 2, (e[1] + throat[1]) / 2, ...e, bold, bold * .8, 'earth')); }
    ink(lines, to); lines.length = 0;
    for (const x of new Set([to, pen])) { x.globalCompositeOperation = 'destination-out'; x.beginPath(); rim.forEach(([a1, b1], i) => x[i ? 'lineTo' : 'moveTo'](a1, b1)); x.fill(); x.globalCompositeOperation = 'source-over'; }
    lines.push(rib(rim.flatMap(([x, y], i) => [x, y, bold * (1 + .8 * G.n1(i * .16, n))])));
    for (let k = 0; k < 5; k++) { const q = k / 5 * Math.PI * 2; for (const o of [-.13, .13]) lines.push(rib(Array.from({ length: 14 }, (_, i) => { const t = i / 13; return [...at(q + o * (1 - t) ** .5 * 1.4 - o * .2 * t, .16 + t * .8), bold * (.9 - .5 * t)]; }).flat())); }
    for (let i = 0; i < 90; i++) { const q = r() * Math.PI * 2, k0 = .96 - r() * .06, l = .1 + r() * .3; lines.push(rib([...at(q, k0), .3 * u, ...at(q + .01, k0 - l * .5), .9 * u, ...at(q + .012, k0 - l), .25 * u])); }
    lines.push(rib(Array.from({ length: 25 }, (_, i) => [...at(i / 24 * Math.PI * 2, .15), bold * .8]).flat()));
    ink(lines, to);
    for (let k = 0; k < 18; k++) { const q = k / 18 * Math.PI * 2 + .1, [x, y] = at(q, .66); coats.bloom.push([x + 2 * u, y + 2 * u, R * .16, R * .1, R * .3, q + turn, .92]); }
    coats.throat.push([...at(0, .02), R * .02, R * .02, R * .2, 0, 1]);
    shapes.push([rim.map(([x, y]) => [x + 2 * u, y + 2 * u]), 0]);
  };
  for (const l of leaves) if (!(l.n === days)) leaf(l, l.n === day ? today : pen);
  for (const l of leaves) if (l.flower) flower(l, l.n === day ? today : pen);
  // Its tip feels for something to hold.
  if (day < days) { const t = along[along.length - 1]; for (const [k, l2] of [[0, .95], [1, .6]]) { const d = G.tendril(r, t[0], t[1], Math.atan2(-t[2], t[3]) + (k ? way * .7 : -way * .2), size * near * l2, { w0: 2.3 * u * fine, w1: .6 * u, curl: .11 / Math.max(.6, near), dir: k ? way : -way, step: 2.5 }); ink([d.stroke], today); } }

  const layer = (color, blobs, more) => ({ color, night: color.map((v) => v * .88 + .06), blobs, edge: .55, gran: .5, bloom: .34, wob: 5 * u, soft: .012, ...more });
  const x = Math.max(0, free.x - 30 * u), wide2 = Math.min(w, free.x + free.w + 30 * u) - x, high2 = Math.min(h, floor + 20 * u), dpr = Math.min(2, devicePixelRatio || 1);
  const colour = document.createElement('canvas'); colour.className = 'no-colour'; Object.assign(colour.style, { left: x + 'px', top: 0, width: wide2 + 'px', height: high2 + 'px' }); el.prepend(colour);
  // Three sheets, laid leaf upon leaf: one leaf is dry before the next lies over it.
  const job = (layers) => ({ x, y: 0, w: wide2, h: high2, dpr, night, seed: seed % 17, sheet: night ? [0, 0, 0] : [1, 1, 1], layers }), deep2 = LEAF[m].map((v) => .25 + v * .75), warm = LEAF[m].map((v, i) => Math.min(1, v * [1.1, 1.06, .9][i]));
  Wash.away([job([layer(LEAF[m], coats.stem, { dens: .8, seed: 8 }), layer([.8, .36, .26], coats.seed, { dens: .8, seed: 2 }), layer(BLOOM[m], coats.bloom, { dens: .95, seed: 5, bloom: .5 }), layer([.97, .78, .24], coats.throat, { dens: .9, seed: 6 })]),
    ...[0, 1].map((k) => job([layer(k ? warm : LEAF[m], coats.leaf[k], { dens: .85, seed: 8 + k }), layer(deep2, coats.again[k], { dens: .62, seed: 3 + k, bloom: .4, edge: .35 })]))],
  (pictures) => {
    const dry = pictures.map((p) => { const c = document.createElement('canvas'); glaze(c, p, night); return c; }), k = dry[0].width / wide2, to = colour.getContext('2d'); colour.width = dry[0].width; colour.height = dry[0].height; to.drawImage(dry[0], 0, 0);
    for (const [pts, from] of shapes) { to.save(); to.beginPath(); pts.forEach(([a, b2], i) => to[i ? 'lineTo' : 'moveTo']((a - x) * k, b2 * k)); to.clip(); to.clearRect(0, 0, colour.width, colour.height); to.drawImage(dry[from], 0, 0); to.restore(); }
    colour.classList.add('is-dry');
  });
}
