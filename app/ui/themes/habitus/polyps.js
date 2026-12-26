// A folder of notes as one colony on one stem, engraved as on the plates of the hydroids. A polyp for each note, in the order of
// the list: at the tip what you changed last. It is as long as the note is, and has an arm for each note it links to: one without
// links is shut. While there are few they sit on the stem itself, and then on branches of it.
import { Pen, along, clamp, dice, mix, polar, ring } from './specimens.js';

const { sin, cos, max, min, round, ceil, floor, sqrt, abs, PI, atan2, hypot } = Math;

/** Where they sit in w by h: { stem(t), from, till, branches: [{ pts(q), items }], at: [{ i, x, y, a, room }] }. a: which way it grows; room: how long it can be. */
export function grown(n, { w, h, u }) {
  const mid = w * .47, top = 26 * u, foot = h - 62 * u, stem = (t) => [mid + 19 * u * sin((1 - t) * 4.4) * (1 - t) ** .6, mix(top, foot, t)], tall = foot - top;
  if (n <= 13) {
    // They hang together, however few: a colony of three is a short one.
    const far = min(tall * .9, n * 74 * u), from = 1 - far / tall, each = far / n / tall, room = min(w * .47, far / n * 1.75, 146 * u);
    return { stem, from, branches: [], at: Array.from({ length: n }, (_, i) => { const t = from + each * (i + (i ? .5 : .02)), s = i % 2 ? 1 : -1, [x, y] = stem(t); return { i, x, y, a: -PI / 2 + s * (i ? .98 : .12), room: i ? room : min(room, 112 * u) }; }) };
  }
  const long = w * .42, k = max(2, round(sqrt(2.1 * long * n / tall))), r = dice('grown' + n), B = ceil(n / k), branches = [], at = [], step = tall * .9 / B, from = .015;
  for (let b = 0; b < B; b++) {
    const s = b % 2 ? 1 : -1, t = .05 + .93 * (b + .6 + .5 * (r() - .5)) / B, [x, y] = stem(t), m = min(k, n - b * k), full = min(step * 1.05, 66 * u), reach = min((s > 0 ? w - x : x) - full * .8 - 8 * u, long * (.5 + .5 * sin(min(1, (b + 1.6) / (B * .42 + 1.6)) * PI / 2)) * (.45 + .55 * m / k) * (.82 + .2 * r())), rise = min(reach * .7, step * 2 + 16 * u) * (.85 + .3 * r()), pts = (q) => [x + s * reach * (.72 * q + .28 * q * q), y - rise * (1.95 * q - .95 * q * q)];
    branches.push({ pts, n: m });
    const pitch = reach / m, room = min(full, pitch * 3);
    // The first of the list at the tip, and on towards the stem.
    for (let j = 0; j < m; j++) { const q = m === 1 ? 1 : 1 - j / (m - .35) * .85, [X, Y] = pts(q), [p, r] = pts(q - .04), a = atan2(Y - r, X - p), side = j ? (j % 2 ? -1 : 1) * s : 0; at.push({ i: b * k + j, x: X, y: Y, a: a + side * 1.02, room }); }
  }
  return { stem, from, branches, at };
}
/** How long the polyp of a note is, of its room: the longest note of those shown fills it. */
export const length = (words, most) => .46 + .54 * sqrt(clamp(words / max(1, most), 0, 1));

/** One polyp, 100 long, growing up from 0 0. A note without words is a bud. */
export function polyp({ id, words, links }, high) {
  const r = dice(id), pen = new Pen(high / 100, false, r), small = pen.px < .3, bend = (r() - .5) * 13, mid = (q) => [bend * sin(q * PI), -100 * q], at = (q, k) => { const [x, y] = mid(q); return [x + k, y]; }, W = small ? 21 : 17;
  if (!words) { pen.line(along(8, (q) => at(q * .5, 0)), () => small ? 7 : 4, true); const [x, y] = mid(.6); pen.body(ring(x, y, 9, 15, 0, 26), small ? 5 : 2.6); return out(pen); }
  // The stalk, ringed where it bends.
  const neck = .36, stalk = (q) => 3.1 + 1.1 * abs(sin(q * 24)); pen.body([...along(26, (t) => at(t * neck, -stalk(t * neck * 2.2))), ...along(26, (t) => at((1 - t) * neck, stalk((1 - t) * neck * 2.2)))], small ? 4 : 1.9);
  // Its arms, from the lip outwards: an arm for each link.
  const arms = min(links, 26), [lx, ly] = mid(1), spread = min(1.25, .3 + arms * .13);
  for (let i = 0; i < arms; i++) { const f = arms === 1 ? .12 : (i / (arms - 1) * 2 - 1), a = -PI / 2 + f * spread, l = (46 - 13 * abs(f)) * (.9 + .2 * r()), curl = f * .55 + (r() - .5) * .5; const line = (q) => polar(a + curl * q * q, l * q, lx + f * W * .72, ly + 2); pen.line(along(14, line), (q) => (small ? 6 : 3.1) * (1 - q * .72), true); if (!small) for (let j = 2; j < 9; j++) { const [x, y] = line(j / 9); pen.body(ring(x, y, 1.75 - j * .1, 1.75 - j * .1, 0, 8), .7); } }
  // The cup it can draw back into.
  const cup = (q) => { const t = (q - neck) / (1 - neck); return 3.4 + (W - 3.4) * sin(min(1, t * 1.35) * PI / 2) ** 1.25 * (1 - .13 * sin(clamp((t - .55) / .45, 0, 1) * PI)); }, sides = (s) => along(24, (t) => { const q = mix(neck, 1, t); return at(q, s * cup(q)); });
  pen.body([...sides(-1), ...sides(1).reverse()], small ? 5 : 2.7);
  if (!small) {
    for (const k of [-.62, -.28, .1, .46, .74]) pen.line(along(10, (t) => { const q = mix(neck + .1, .95, t); return at(q, k * cup(q)); }), (q) => .3 + 1.5 * sin(q * PI) * (.55 + .45 * k));
    pen.stipple(130, (t) => { const q = mix(neck, .98, t * 613 % 1), s = (t * 89 % 1) ** .4; return [...at(q, s * cup(q) * .95), s ** 3 * .9]; });
    // What it is made of shows through: the body in the cup.
    const q0 = neck + .02; pen.ink([...along(12, (t) => { const q = mix(q0, .74, t); return at(q, -cup(q) * .34 * sin(t * PI * .8 + .4)); }), ...along(12, (t) => { const q = mix(.74, q0, t); return at(q, cup(q) * .34 * sin((1 - t) * PI * .8 + .4)); })]);
  }
  const lip = cup(1); if (arms) { pen.body(ring(lx, ly, lip * 1.13, lip * .34, 0, 28), small ? 4.5 : 2.2); pen.ink(ring(lx, ly, lip * .84, lip * .2, 0, 24)); }
  else { const lid = (f) => [lx + f * lip * 1.04, ly - 15 * (1 - abs(f) ** 1.6)]; pen.body([...along(16, (t) => lid(t * 2 - 1)), ...along(8, (t) => { const f = 1 - 2 * t; return [lx + f * lip, ly + 3 * sqrt(1 - f * f)]; })], small ? 5 : 2.4); if (!small) for (const f of [-.5, 0, .5]) pen.line([[lx + f * lip * 1.5, ly + 1], [lx + f * 3, ly - 14]], () => 1.4); }
  return out(pen);
}
const out = (pen) => pen.items.map(([k, d]) => `<path class="hb-${k}" d="${d}"/>`).join('');

/** What carries them, in pixels: the stem with its rings, the branches, and the stone it holds on to. */
export function stock({ stem, from, branches }, { w, h, u }) {
  const pen = new Pen(1, false, dice('stock' + round(w))), tall = h;
  for (const b of branches) { const wide = (q) => u * (2.7 - 1.7 * q); pen.line(along(18, (q) => b.pts(q)), wide, true); }
  const thick = (t) => u * (branches.length ? .5 : 1.7) + u * (branches.length ? 4.6 : 3.2) * ((t - from) / (1 - from)) ** .7, n = round((1 - from) * tall / (4.6 * u)), edge = (s) => along(n * 4, (q) => { const t = mix(from, 1, q), [x, y] = stem(t); return [x + s * thick(t) * (.86 + .24 * abs(sin(q * n * PI))), y]; }); pen.body([...edge(-1), ...edge(1).reverse()], 1.5 * u);
  for (let i = 1; i < n; i++) { const t = mix(from, 1, i / n), [x, y] = stem(t), k = thick(t) * .8; pen.line([[x - k * .2, y + 1.2 * u], [x + k * .55, y + .9 * u], [x + k, y - .2 * u]], () => .9 * u); }
  // The stone: rounded, dark where it turns away, and the roots over it.
  const [x, y] = stem(1), r = dice('stone'), X = x + 8 * u, Y = y + 58 * u, a = min(w * .4, 124 * u), b = 62 * u, rim = (t) => { const s = t * 2 * PI, k = 1 + .045 * sin(s * 2 + 2.2) + .035 * sin(s * 5) + .012 * sin(s * 13); return [X + a * k * cos(s), Y + b * k * sin(s) * (sin(s) > 0 ? .72 : .95)]; };
  pen.body(along(90, rim).slice(0, -1), 2.2 * u);
  for (let i = 0; i < 3400 * u; i++) { const s = r() * 2 * PI, q = sqrt(r()), dark = clamp(.06 + q * (sin(s) * .35 + cos(s) * .8) * 1.1, .03, 1) * q ** 1.3; if (r() < dark) { const [p, o] = rim(s / 2 / PI); pen.put('s', `M${(X + (p - X) * q * .97).toFixed(1)} ${(Y + (o - Y) * q * .97).toFixed(1)}h0`); } }
  for (let i = 0; i < 7; i++) { const f = (i / 6 * 2 - 1), l = a * (.42 + .4 * abs(f)), at = (q) => { const px = x + f * l * q, inside = clamp((px - X) / a, -1, 1); return [px, mix(y - 5 * u, Y - b * sqrt(1 - inside * inside) + (5 + 9 * (1 - abs(f))) * u, min(1, q * 1.7) ** .8) + 2 * u * sin(q * 9 + i) * q]; }; pen.line(along(20, at), (q) => u * (4 * (1 - q) + .8), true); }
  return out(pen);
}
