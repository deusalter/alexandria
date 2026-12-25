// Where a chapter begins, Progressive Proof shows the sheet as it comes from the press: the title in four colours, each plate a little
// out of register, with the marks they are laid by and the bar they are measured with.
import { scale } from '../../js/theme-kit.js';
import { face, lay, rng, sheet, spare, write } from '../../js/opening.js';

const BAYER = [0, 32, 8, 40, 2, 34, 10, 42, 48, 16, 56, 24, 50, 18, 58, 26, 12, 44, 4, 36, 14, 46, 6, 38, 60, 28, 52, 20, 62, 30, 54, 22, 3, 35, 11, 43, 1, 33, 9, 41, 51, 19, 59, 27, 49, 17, 57, 25, 15, 47, 7, 39, 13, 45, 5, 37, 63, 31, 55, 23, 61, 29, 53, 21];
const INKS = { day: ['#F5C400', '#E5264F', '#009BD6'], night: ['#C99B00', '#D42A55', '#0A86C2'] }, ANGLE = [0, .26, 1.31];

export function opening(el, ctx) {
  const { lines } = ctx.title; if (!lines.length) return;
  const u = scale, night = ctx.light === 'night', r = rng(ctx.seed), inks = INKS[night ? 'night' : 'day'], black = night ? '#D4D1C6' : '#22232A', how = night ? 'screen' : 'multiply', I = ctx.initial;
  const L = -Math.min(ctx.room.left - 8 * u, 90 * u), R = Math.min(ctx.room.right - 8 * u, Math.max(ctx.head.w, ...lines.map((l) => l.x + l.w)) + 90 * u), H = Math.max(ctx.head.h, I ? I.y + I.h + 16 * u : 0), g = sheet(el, 'pf-plates', L, 0, R - L, H);
  const top = lines[0].y - 14 * u, foot = lines.at(-1).y + lines.at(-1).h + 16 * u, k = Math.min(1, Math.max(.15, (lines[0].used / (108 * u)) ** 2.3)), turn = r() * 6.283, off = [0, 1, 2].map((i) => [Math.cos(turn + i * 2.1) * (9 + 3 * r()) * u * k, Math.sin(turn + i * 2.1) * (8 + 3 * r()) * u * k]);
  /** A plate: dots that grow towards the foot, kept to the shape that cut() leaves. */
  const plate = (i, a, b, step, cut) => {
    const p = spare(L, 0, R - L, H); p.fillStyle = inks[i]; p.beginPath(); const c = Math.cos(ANGLE[i]), s = Math.sin(ANGLE[i]), n = Math.ceil(Math.hypot(R - L, b - a) / step), mx = (L + R) / 2, my = (a + b) / 2;
    for (let q = -n; q <= n; q++) for (let w = -n; w <= n; w++) { const x = mx + (q * c - w * s) * step, y = my + (q * s + w * c) * step; if (x < L || x > R || y < a || y > b) continue; const t = Math.min(1, Math.max(0, (y - a) / (b - a))), size = step * (.34 + .38 * (i === 1 ? 1 - t : t)); p.moveTo(x + size, y); p.arc(x, y, size, 0, 6.283); }
    p.fill(); const m = spare(L, 0, R - L, H); cut(m, ...off[i]); lay(p, m, 'destination-in'); lay(g, p, how);
  };
  for (const i of [0, 1, 2]) plate(i, top, foot, (3.2 + 1.4 * k) * u, (p, dx, dy) => write(p, ctx, 'fillText', dx, dy));

  // The marks: a cross in a ring for every plate, one on the other as well as they could be laid.
  const mark = (x, y) => { [...inks, black].forEach((ink, i) => { const [dx, dy] = off[i] || [0, 0]; g.save(); g.globalCompositeOperation = how; g.strokeStyle = ink; g.lineWidth = .9 * u; g.beginPath(); g.arc(x + dx * .3, y + dy * .3, 6 * u, 0, 6.283); g.moveTo(x + dx * .3 - 11 * u, y + dy * .3); g.lineTo(x + dx * .3 + 11 * u, y + dy * .3); g.moveTo(x + dx * .3, y + dy * .3 - 11 * u); g.lineTo(x + dx * .3, y + dy * .3 + 11 * u); g.stroke(); g.restore(); }); };
  const my = (top + foot) / 2; if (L < -56 * u) mark(L + 34 * u, my); if (R > ctx.head.w + 56 * u) mark(R - 34 * u, my);
  // The bar: every ink from the lightest tint to the full one.
  const q = 11 * u, y0 = 26 * u; if (top > y0 + 3 * q) { let x = 0; for (const ink of [...inks, black]) for (let t = 1; t <= 6 && x + q <= ctx.head.w; t++, x += q) { const step = q / 4; g.fillStyle = ink; if (t === 6) { g.fillRect(x, y0, q, q); continue; } g.beginPath(); for (let a = 0; a < 4; a++) for (let b = 0; b < 4; b++) { const cx = x + (a + .5) * step, cy = y0 + (b + .5) * step; g.moveTo(cx + step * t * .1, cy); g.arc(cx, cy, step * t * .1, 0, 6.283); } g.fill(); } }

  // The first letter is left white in a block that the screen darkens.
  if (!I) return; const w = I.w - 11 * u, hi = I.h - 6 * u, x0 = I.x, yi = I.y + 5 * u, box = (p, dx, dy) => p.fillRect(x0 + dx * .55, yi + dy * .55, w, hi);
  for (const i of [0, 1, 2]) plate(i, yi - 9 * u, yi + hi + 9 * u, 4.6 * u, (p, dx, dy) => { box(p, dx, dy); });
  g.clearRect(x0, yi, w, hi); const d = Math.max(1, Math.round(1.6 * u)), nx = Math.floor(w / d), ny = Math.floor(hi / d); g.fillStyle = night ? '#D4D1C6' : '#22232A';
  for (let y = 0; y < ny; y++) for (let x = 0; x < nx; x++) { const tone = .5 + .62 * ((x / nx) * .35 + (y / ny) * .65); if (tone > (BAYER[(y % 8) * 8 + x % 8] + .5) / 64) g.fillRect(x0 + x * d, yi + y * d, d, d); }
  g.font = face(ctx, 100); const m = g.measureText(I.letter), gw = m.actualBoundingBoxLeft + m.actualBoundingBoxRight, gh = m.actualBoundingBoxAscent + m.actualBoundingBoxDescent, px = 100 * Math.min(w * .78 / gw, hi * .78 / gh); g.font = face(ctx, px); const n = g.measureText(I.letter);
  g.fillStyle = night ? '#0F1014' : '#E9E9E3'; g.letterSpacing = '0px'; g.fillText(I.letter, x0 + w / 2 - (n.actualBoundingBoxRight - n.actualBoundingBoxLeft) / 2, yi + hi / 2 + (n.actualBoundingBoxAscent - n.actualBoundingBoxDescent) / 2); el.closest('.text-head')?.classList.add('own-letter');
}
