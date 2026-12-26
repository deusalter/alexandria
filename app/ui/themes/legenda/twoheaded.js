// A claim is weighed by a beast with two heads that do not agree. Each holds in its beak what speaks for its side, and has as many
// coloured rings round its neck as there are. The side with more of them hangs lower.
import { sheet } from '../../js/nothing.js';
import { hand } from './hand.js';

const RINGS = [['--lg-tomato', '--lg-yolk'], ['--lg-cerulean', '--lg-leaf'], ['--lg-yolk', '--lg-tomato'], ['--lg-lilac', '--lg-cerulean'], ['--lg-leaf', '--lg-yolk'], ['--lg-pink', '--lg-lilac']];
export function balance(g, { left, right, middle: { x: cx, y: cy }, for: a, against: b, unit: u, over, free, foot, under }) {
  const room = Math.min(cx - free[0], free[1] - cx), stands = foot - cy > 260 * u && room > 42 * u, S = stands ? Math.min(1.25, (foot - cy) / (430 * u), room / (112 * u)) * u : u, top = -46 * u, W = under.clientWidth, H = stands ? foot - top : 150 * u, pen = sheet(under, { w: W, h: H }), c = pen.canvas; c.style.top = top + 'px'; pen.translate(0, -top);
  const k = Math.max(.58, Math.min(1, (Math.min(left.y, right.y) + 14 * u - over) / (50 * u))), low = 13 * u; // the heads stay under the claim, however far it leans
  c.dataset.rings = `${a} ${b}`; c.dataset.stands = stands; const { r, line, lines, curve, ring, shape, wipe, pencil, c: colour } = hand(under, pen, u, 29), paint = (pts, lead, over) => { wipe(pts); pencil(pts, lead, over); };
  // Where the body is, and where the two necks leave it.
  const y1 = stands ? foot - 8 * u : cy + 44 * u, body = (x, y) => [cx + x * S, y1 + (y - 300) * S], from = stands ? body(0, 96)[1] : cy + 40 * u;
  const neck = (end, s, n, seed) => {
    const hx = end.x - s * 30 * u * k, hy = end.y + low, bend = Math.min(34 * u, room * .5), path = !stands ? curve([[cx - s * 2 * u, cy + 12 * u], [cx + s * Math.abs(hx - cx) * .3, cy + 12 * u], [cx + s * Math.abs(hx - cx) * .5, hy - 46 * u * k], [hx, hy - 17 * u * k]], 60) : curve([[cx + s * 5 * S, from + 14 * u], [cx + s * bend, from - (from - cy) * .42], [cx - s * 9 * u, cy - 22 * u], [cx + s * 66 * u, cy - 12 * u], [cx + s * Math.abs(hx - cx) * .45, cy + 16 * u], [hx - s * Math.abs(hx - cx) * .3, hy - 40 * u * k], [hx, hy - 17 * u * k]], 60), m = path.length - 1, half = (t) => (15 - (5 + 5 * (1 - k)) * t ** .7) * u;
    const side = path.map(([x, y], i) => { const p = path[Math.max(0, i - 1)], q = path[Math.min(m, i + 1)], l = Math.hypot(q[0] - p[0], q[1] - p[1]) || 1; return [(p[1] - q[1]) / l, (q[0] - p[0]) / l, x, y, half(i / m)]; }), at = (i, k) => { const [p, q, x, y, w] = side[i]; return [x + p * w * k, y + q * w * k]; }, outline = [...side.map((_, i) => at(i, 1)), ...side.map((_, i) => at(m - i, -1))];
    wipe(outline); // One ring for each passage, from the head down; more than there is room for stand closer.
    const i0 = Math.round(m * (stands ? .34 : .06)), step = Math.min(9, (m - 6 - i0) / Math.max(1, n)); for (let k = 0; k < n; k++) { const e = Math.round(m - 5 - k * step), d = Math.max(i0, Math.round(e - step * .74)), span = Array.from({ length: Math.max(2, e - d + 1) }, (_, i) => Math.min(m, d + i)); pencil([...span.map((i) => at(i, 1)), ...span.toReversed().map((i) => at(i, -1))], ...RINGS[(k + seed) % RINGS.length]); for (const i of [d, e]) line([at(i, 1), at(i, 0), at(i, -1)], 1.7, .4); }
    const down = []; if (stands) for (let i = 5; i < i0 + Math.max(0, (m - i0) * (n ? 0 : 1)) - 3; i += 5) for (const k of [-.45, .1, .55]) { const [x, y] = at(i, k + (r() - .5) * .2), [p, q] = side[i]; down.push([[x, y], [x - q * 4.5 * u, y + p * 4.5 * u]]); } lines(down, 1.1);
    line(side.map((_, i) => at(i, 1)), 2.7, .7); line(side.map((_, i) => at(i, -1)), 2.7, .7);
    // The head looks away from the other. The cord hangs from its beak.
    const h = (x, y) => [end.x + s * x * u * k, hy + y * u * k], skull = [...curve([h(-44, -16), h(-46, -40), h(-16, -46), h(-8, -26), h(-4, -16), h(-10, -6), h(-20, -5), h(-32, -4), h(-42, -4), h(-44, -16)], 14)], beak = [...curve([h(-10, -28), h(2, -27), h(11, -17), h(2, 1)], 10), ...curve([h(2, 1), h(0, -8), h(-4, -11), h(-11, -11)], 8)];
    paint(beak, '--lg-yolk', '--lg-tomato'); line([...beak, beak[0]], 2.3, .4); paint(skull, s < 0 ? '--lg-cerulean' : '--lg-tomato', s < 0 ? '--lg-leaf' : '--lg-yolk'); line(skull, 2.7, .6); const eye = ring(...h(-21, -26), 6.4 * u * k); wipe(eye); line(eye, 2, .3); pen.globalAlpha = 1; pen.fillStyle = colour('--p-you'); pen.fill(shape(ring(...h(-19, -25), 2.7 * u * k)));
    if (hy - 63 * u * k > over + 3 * u) for (const [x, y] of [[-40, -54], [-29, -58], [-17, -55]]) { line(curve([h(-27, -40), h(-28, -45), h(x + 3, y + 7), h(x, y)], 8), 1.9, .4); line(ring(...h(x, y - 3), 2.5 * u, 10), 1.6, .2); }
  };
  if (stands) {
    for (const x of [-22, 20]) { line(curve([body(x, 214), body(x - 3, 244), body(x - 5, 268), body(x, 292)], 12), 3, .5); for (const d of [-19, 2, 21]) line(curve([body(x, 292), body(x + d * .4, 292), body(x + d * .8, 295), body(x + d, 300)], 6), 2.4, .3); }
    for (const [x, y] of [[-16, 262], [0, 270], [16, 262]]) { const t = [...curve([body(-20, 188), body(-24, 214), body(x - 13, y - 26), body(x - 8, y - 4)], 12), ...curve([body(x - 8, y - 4), body(x - 4, y + 5), body(x + 4, y + 5), body(x + 8, y - 4)], 6), ...curve([body(x + 8, y - 4), body(x + 13, y - 26), body(24, 214), body(20, 188)], 12)]; paint(t, '--lg-lilac', '--lg-cerulean'); line(t, 2, .5); }
  }
  neck(left, -1, a, 0); neck(right, 1, b, 2);
  if (stands) {
    const trunk = curve([body(0, 88), body(34, 90), body(62, 122), body(60, 162), body(57, 200), body(26, 226), body(0, 226), body(-26, 226), body(-57, 200), body(-60, 162), body(-62, 122), body(-34, 90), body(0, 88)], 22); paint(trunk, '--lg-leaf', '--lg-cerulean'); line(trunk, 3.2, .8);
    for (let y = 0; y < 5; y++) for (let x = 0; x < 4 - (y % 2); x++) { const [p, q] = body(-31 + x * 18 + (y % 2) * 9, 118 + y * 17); line(curve([[p, q], [p, q + 10 * S], [p + 14 * S, q + 10 * S], [p + 14 * S, q]], 8), 1.5, .4); }
    for (const s of [-1, 1]) { const wing = curve([body(s * 40, 116), body(s * 80, 124), body(s * 82, 184), body(s * 54, 216), body(s * 52, 190), body(s * 40, 160), body(s * 40, 116)], 16); paint(wing, '--lg-yolk', s < 0 ? '--lg-leaf' : '--lg-tomato'); line(wing, 2.5, .6); for (const k of [0, 1, 2]) line(curve([body(s * 47, 142 + k * 18), body(s * 56, 148 + k * 17), body(s * 64, 152 + k * 16), body(s * (70 - k * 3), 150 + k * 18)], 8), 1.5, .4); }
  }
}
