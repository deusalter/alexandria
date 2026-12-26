// An arm of a feather star and its barbs, engraved: what feather.js grows beside the daybook.
import { Pen, along, clamp, dice, mix, ring } from './specimens.js';

const { max, min, round, sin, cos, abs, exp, PI } = Math;
const inside = (pen) => pen.items.map(([k, d]) => `<path class="hb-${k}" d="${d}"/>`).join('');

/** One barb, from the arm at -reach to long, both in pixels. up, down: whether there is room for hairs above and below it; name: how wide a name may stand there. */
export function barb(long, { up, down, name = 0 }, { u, reach, seed }) {
  // Where days lie close it runs along its own line, so that the barb you press is the day you get; one alone in its month may rise.
  const r = dice(seed), pen = new Pen(1, false, r), rise = up && down ? 6 * u : 0, way = (x) => .5 + 9 * u * exp(-(x + reach) / (9 * u)) - rise * (max(0, x) / (230 * u)) ** 1.7, at = (q) => { const x = mix(-reach, long, q); return [x, way(x)]; };
  pen.line(along(30, at), (q) => u * (up && down ? 2 * (1 - q) + .8 : .75 * (1 - q) + .65));
  for (const [s, on] of [[-1, up], [1, down]]) if (on) for (let x = 0; x < long - 1; x += 2.9 * u) { const q = x / long, l = u * mix(2.6, 9.5, clamp((x - name - 4 * u) / (26 * u), 0, 1)) * sin(PI * (.12 + .86 * q)) ** .7 * (.88 + .24 * r()); pen.line(along(5, (t) => [x + l * .95 * t + l * .25 * t * t, way(x) + s * l * (t - .22 * t * t)]), (t) => u * (.95 * (1 - t) + .35)); }
  return pen.items.map(([, d]) => d).join('');
}

/** The arm: rings from the tip at the top to the root. joints: the heights at which months begin; foot: where the last barb leaves it; room: how far down it may go. */
export function arm({ foot, joints, u, x, room = 1e4 }) {
  const pen = new Pen(1, false, dice('arm')), top = 6 * u, k = clamp((room - foot) / (64 * u), .3, 1), end = foot + 20 * u * k, thick = (y) => u * (1.5 + 2.6 * clamp((y - top) / (420 * u), 0, 1) ** .7), each = 5.2 * u, n = max(3, round((end - top) / each));
  // The tip is rolled in, as on every living one.
  const turn = (t) => PI - t * 2 * PI * 1.35, coil = (t) => { const a = turn(t), R = 8.2 * u * (1 - t * .68); return [x - 8.2 * u - R * cos(a), top - R * sin(a)]; }, curl = along(40, coil); pen.line(curl, (t) => u * (3 - 1.7 * t), true);
  for (let i = 2; i < 34; i += 2) { const [a, b] = curl[i], g = turn(i / 40); pen.line(along(3, (t) => [a - cos(g) * 4 * u * t, b - sin(g) * 4 * u * t]), (t) => u * (.9 - .5 * t)); }
  for (let i = 0; i < n; i++) { const y = mix(top, end, (i + .5) / n), w = thick(y); pen.body(ring(x, y, w, each * .56, 0, 14), .9 * u); }
  for (const y of joints) { const w = thick(y) + 1.9 * u; pen.body(ring(x, y, w, 4.4 * u, 0, 22), 1.4 * u); pen.ink(ring(x, y, w * .42, 1.5 * u, 0, 12)); }
  // The root: a cup, and the feet it holds on with; smaller where little room is left.
  const v = u * k;
  for (let i = 0; i < 9; i++) {
    const f = i / 4 - 1, claw = [[x + f * 5 * v, end + 5 * v]]; for (let k = 0; k < 22; k++) { const t = k / 22, a = PI / 2 - f * (.75 + .5 * t) - Math.sign(f || .01) * max(0, t - .55) * 5.2, [p, q] = claw.at(-1); claw.push([p + cos(a) * 1.75 * v * (1.15 - .3 * abs(f)), q + sin(a) * 1.75 * v * (1.15 - .3 * abs(f))]); }
    pen.line(claw, (t) => v * (2.7 - 1.6 * t), true); for (let k = 3; k < 17; k += 2) pen.paper(ring(...claw[k], .5 * v, .5 * v, 0, 6));
  }
  pen.body(along(30, (t) => { const a = t * 2 * PI; return [x + 9 * v * cos(a) * (sin(a) > 0 ? .8 : 1), end + 3 * v + 7.5 * v * sin(a)]; }).slice(0, -1), 1.6 * v); pen.stipple(60, (t) => { const a = t * 977 % (2 * PI), q = (t * 131 % 1) ** .5; return [x + 7.6 * v * q * cos(a), end + 3 * v + 6 * v * q * sin(a), max(0, cos(a - .8)) * q]; });
  return inside(pen);
}
