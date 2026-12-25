// Nothing here yet: a volvelle, cut and mounted, with no planet on any of its wheels. The red hand points at what you can do.
import { colours, dice, sheet } from '../../js/nothing.js';

const TAU = Math.PI * 2;

export function nothing(el, { w, h, u, night, seed, words, act, ways }) {
  const c = colours(el), r = dice(seed), pen = sheet(el, { w, h }), ink = c('--ground-ink'), red = c('--accent'), leaf = c('--leaf'), right = words.x + words.w, whole = !words.w;
  const R = Math.max(150 * u, Math.min(h * .66, (w - right - 34 * u) * .72)), cx = Math.max(right + 40 * u + R, w - R * .56), cy = whole ? R * 1.04 + 26 * u : (act ? act.y + act.h / 2 : words.y + words.h) - R * .1, level = whole ? cy - R * .42 : cy + R * .1;
  const ring = (q, wide = 1) => { pen.lineWidth = wide * u; pen.beginPath(); pen.arc(cx, cy, R * q, 0, TAU); pen.stroke(); };
  const ticks = (q0, q1, count, wide, turn = 0, every = 0) => { pen.lineWidth = wide * u; pen.beginPath(); for (let i = 0; i < count; i++) { if (every && i % every === 0) continue; const a = turn + i / count * TAU; pen.moveTo(cx + Math.cos(a) * R * q0, cy + Math.sin(a) * R * q0); pen.lineTo(cx + Math.cos(a) * R * q1, cy + Math.sin(a) * R * q1); } pen.stroke(); };
  // A sheet of paper lies on the one below it, and throws a thin shadow, ruled as an engraver rules it.
  const disc = (q, x = cx, y = cy, teeth = 0, turn = 0) => {
    const p = new Path2D(); if (!teeth) p.arc(x, y, R * q, 0, TAU); else { const step = TAU / teeth; for (let i = 0; i < teeth; i++) { const a = turn + i * step, k = (t, d) => p[i || t ? 'lineTo' : 'moveTo'](x + Math.cos(a + t * step) * R * (q + d), y + Math.sin(a + t * step) * R * (q + d)); k(0, 0); k(.18, .026); k(.44, .026); k(.62, 0); } p.closePath(); }
    pen.save(); pen.translate(9 * u, 11 * u); pen.clip(p); pen.translate(-9 * u, -11 * u); pen.strokeStyle = ink; pen.globalAlpha = night ? .55 : .7; pen.lineWidth = 1.1 * u; pen.beginPath(); for (let d = -2.2 * R; d < 2.2 * R; d += 3.4 * u) { pen.moveTo(x + d - R * 1.2, y - R * 1.2); pen.lineTo(x + d + R * 1.2, y + R * 1.2); } pen.stroke(); pen.restore();
    pen.fillStyle = leaf; pen.fill(p); pen.strokeStyle = ink; pen.lineWidth = 2 * u; pen.stroke(p); return p;
  };
  pen.lineJoin = 'round'; pen.strokeStyle = ink;
  // The outer wheel has teeth; a small one runs in them.
  const small = .2, sa = -2.42, sx = cx + Math.cos(sa) * R * (1.012 + small), sy = cy + Math.sin(sa) * R * (1.012 + small); disc(small, sx, sy, 24, .05); pen.lineWidth = 1 * u; for (const q of [.165, .15, .05]) { pen.beginPath(); pen.arc(sx, sy, R * q, 0, TAU); pen.stroke(); } for (let i = 0; i < 6; i++) { const a = i / 6 * TAU + .3; pen.beginPath(); pen.arc(sx + Math.cos(a) * R * .1, sy + Math.sin(a) * R * .1, R * .034, 0, TAU); pen.stroke(); } pen.fillStyle = ink; pen.beginPath(); pen.arc(sx, sy, R * .02, 0, TAU); pen.fill();
  disc(1, cx, cy, 120); ring(.975, 1); ring(.945, 1); ticks(.945, .975, 360, .9); ticks(.93, .975, 72, 1.5); ring(.885, 1.6); ticks(.885, .945, 36, 1.5); ring(.865, 1);
  // Twelve houses, hatched by the old rule for tinctures and empty.
  const turn = r() * TAU; for (let i = 0; i < 12; i++) { const a0 = turn + i / 12 * TAU, a1 = a0 + TAU / 12, p = new Path2D(); p.arc(cx, cy, R * .865, a0, a1); p.arc(cx, cy, R * .72, a1, a0, true); p.closePath(); pen.save(); pen.clip(p); pen.globalAlpha = .8; pen.lineWidth = 1 * u; pen.beginPath(); const kind = i % 4, gap = 5.6 * u; if (kind === 1) for (let q = .72; q < .87; q += gap / R) { pen.moveTo(cx + Math.cos(a0) * R * q, cy + Math.sin(a0) * R * q); pen.arc(cx, cy, R * q, a0, a1); } if (kind === 3) for (let a = a0; a < a1; a += gap / (R * .8)) { pen.moveTo(cx + Math.cos(a) * R * .72, cy + Math.sin(a) * R * .72); pen.lineTo(cx + Math.cos(a) * R * .87, cy + Math.sin(a) * R * .87); } pen.stroke(); pen.restore(); pen.lineWidth = 1.6 * u; pen.stroke(p); }
  // The middle wheel, off its centre as the old ones were, with its circles.
  const ox = cx + R * .045, oy = cy - R * .035; disc(.66); ring(.64, 1); ring(.605, 1); ticks(.605, .64, 144, .9, turn); ticks(.585, .64, 24, 1.6, turn); ring(.585, 1);
  pen.lineWidth = 1 * u; for (const q of [.53, .475, .42]) { pen.beginPath(); pen.arc(ox, oy, R * q, 0, TAU); pen.stroke(); } pen.setLineDash([3 * u, 5 * u]); for (let i = 0; i < 6; i++) { const a = turn + i / 6 * TAU; pen.beginPath(); pen.arc(ox + Math.cos(a) * R * .265, oy + Math.sin(a) * R * .265, R * .265, 0, TAU); pen.stroke(); } pen.setLineDash([]);
  // The inner wheel is a sun, cut out with its rays and without a face.
  const sun = new Path2D(); for (let i = 0; i < 48; i++) { const a = turn + i / 48 * TAU, q = i % 2 ? .185 : i % 4 ? .335 : .295; sun[i ? 'lineTo' : 'moveTo'](cx + Math.cos(a) * R * q, cy + Math.sin(a) * R * q); } sun.closePath(); pen.save(); pen.translate(6 * u, 8 * u); pen.globalAlpha = .5; pen.fillStyle = ink; pen.fill(sun); pen.restore(); pen.fillStyle = leaf; pen.fill(sun); pen.lineWidth = 1.8 * u; pen.stroke(sun); pen.lineWidth = .9 * u; pen.beginPath(); for (let i = 0; i < 48; i += 2) { const a = turn + i / 48 * TAU; for (const d of [0, .035, .07]) { pen.moveTo(cx + Math.cos(a + d) * R * .19, cy + Math.sin(a + d) * R * .19); pen.lineTo(cx + Math.cos(a) * R * (i % 4 ? .325 : .285), cy + Math.sin(a) * R * (i % 4 ? .325 : .285)); } } pen.stroke();
  pen.beginPath(); pen.arc(cx, cy, R * .175, 0, TAU); pen.fillStyle = leaf; pen.fill(); pen.lineWidth = 1.8 * u; pen.stroke(); ring(.155, .9); ticks(.155, .175, 60, .9);
  // The hand.
  const tip = act ? Math.max(ways.x + ways.w, 0) + 24 * u : whole ? cx - R * 1.2 : right + 30 * u, back = R * .4, a = Math.atan2(level - cy, tip - cx), long = Math.hypot(tip - cx, level - cy); pen.save(); pen.translate(cx, cy); pen.rotate(a);
  const hand = new Path2D(), t = 8.5 * u; hand.moveTo(-back, -t * 2.1); hand.quadraticCurveTo(-back * .74, -t * .8, -t * 3, -t); hand.lineTo(long - 74 * u, -t * .42); hand.lineTo(long - 66 * u, -t * 1.7); hand.quadraticCurveTo(long - 30 * u, -t * .5, long, 0); hand.quadraticCurveTo(long - 30 * u, t * .5, long - 66 * u, t * 1.7); hand.lineTo(long - 74 * u, t * .42); hand.lineTo(-t * 3, t); hand.quadraticCurveTo(-back * .74, t * .8, -back, t * 2.1); hand.quadraticCurveTo(-back * .9, 0, -back, -t * 2.1); hand.closePath();
  pen.save(); pen.translate(5 * u, 8 * u); pen.globalAlpha = night ? .5 : .28; pen.fillStyle = night ? '#000' : ink; pen.fill(hand); pen.restore(); pen.fillStyle = red; pen.fill(hand); pen.restore();
  pen.fillStyle = red; pen.beginPath(); pen.arc(cx, cy, R * .072, 0, TAU); pen.fill(); pen.fillStyle = leaf; pen.beginPath(); pen.arc(cx, cy, R * .036, 0, TAU); pen.fill(); pen.fillStyle = ink; pen.beginPath(); pen.arc(cx, cy, R * .014, 0, TAU); pen.fill();
}
