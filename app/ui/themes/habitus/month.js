// The month: a nautilus cut through the middle. It has built one chamber for every day, and always lives in the outermost; today's
// wall is drawn in red, and the line of the plate that points to it is the line under your words. The chamber of a day on which you
// wrote is engraved darker. On the last day somebody looks out. Every month has another shell in the drawer: one winds tighter, one
// opens wide, one has ribs or spines on its back, and the walls of some are folded.
import { colours, dice, drift, sheet } from '../../js/nothing.js';

// How much larger it is after a turn, how many rooms a turn has, how far a wall bows back, how it is folded, and what stands on its back. January first.
const SHELLS = [[2.9, 16.5, .34, 0, ''], [2.35, 19, .1, .2, 'ribs'], [3.7, 13, .55, 0, ''], [2.5, 17, .3, 0, 'spines'], [3.1, 14, -.3, 0, 'ribs'], [2.2, 21, .22, .12, ''], [3.4, 17, .42, 0, 'spines'], [2.7, 13, .12, .26, 'ribs'], [2.25, 15.5, .4, 0, 'spines'], [3.3, 15, .2, .2, ''], [2.5, 22, .34, 0, 'ribs'], [2.9, 18, .46, 0, '']], TAU = Math.PI * 2, ROOM = 1.95;
export function month(el, { w, h, u, night, seed, day, days, month: m, left, free, rule, wrote }) {
  // BORN: what it had when it came out of the egg, before the 1st.
  const [GROW, turns, bow, folds, back2] = SHELLS[m], STEP = TAU / turns, BORN = TAU * .86, sag = (t) => bow * STEP * Math.sin(t * Math.PI) ** .9 + folds * STEP * Math.sin(t * Math.PI * 7) * Math.sin(t * Math.PI);
  const c = colours(el), r = dice(seed), n = drift(seed % 57), pen = sheet(el, { w, h }), now = sheet(el, { w, h }, 'is-today'), ink = c('--ground-ink'), leaf = c('--leaf'), red = c('--accent'), way = left ? 1 : -1;
  // b: how far along it is, from the first chamber, 0, to the lip. The mouth looks to your words, and a little up.
  const end = BORN + day * STEP + ROOM, full = 1, turn = Math.PI * .6, from = 1.25;
  const out = (b) => full * GROW ** ((b - end) / TAU) * Math.sin(Math.min(1, (b + .16) / from) * Math.PI / 2) ** .55, inner = (b) => (b > TAU ? out(b - TAU) : out(b) * Math.max(.05, .2 - .15 * b / TAU)), raw = (b, t) => { const a = turn + (b - end), q = inner(b) + (out(b) - inner(b)) * t; return [Math.cos(a) * q, Math.sin(a) * q]; };
  // As large as its place allows, the animal's reach included.
  let ax = 1e9, ay = 1e9, bx = -1e9, by = -1e9; for (let b = Math.max(0, end - TAU); b <= end; b += .04) { const [x, y] = raw(b, 1); ax = Math.min(ax, x); bx = Math.max(bx, x); ay = Math.min(ay, y); by = Math.max(by, y); } if (day === days) ax = Math.min(ax, raw(end, .5)[0] - 1.02 * (out(end) - inner(end)));
  const R = Math.min((free.w - 96 * u) / (bx - ax), (h - 116 * u) / (by - ay)), ox = left ? w - 56 * u - bx * R : 56 * u + bx * R, oy = h / 2 - (ay + by) / 2 * R, at = (b, t) => { const [x, y] = raw(b, t); return [ox + way * x * R, oy + y * R]; }, thick = (b) => (out(b) - inner(b)) * R;
  const line = (pts, wide, to = pen) => pts.forEach((p, i) => { if (!i) return; to.lineWidth = Math.max(.5, wide(i / (pts.length - 1))) * u; to.beginPath(); to.moveTo(...pts[i - 1]); to.lineTo(...p); to.stroke(); });
  for (const p of [pen, now]) { p.lineCap = p.lineJoin = 'round'; p.strokeStyle = p.fillStyle = ink; } const near = Math.min(2.2, thick(end) / (190 * u));
  // The dotted hairs of every plate in this cabinet.
  for (let i = 0; i < 120; i++) { const b = end - i / 119 * Math.min(end, TAU * .97), [x, y] = at(b, 1), a = turn + b - end, cs = Math.cos(a) * way, sn = Math.sin(a), long = (20 + 26 * r()) * u; for (let q = 13 * u; q < 13 * u + long; q += 5.4 * u) { pen.globalAlpha = .75 - .55 * q / (62 * u); pen.beginPath(); pen.arc(x + cs * q, y + sn * q, 1.15 * u, 0, TAU); pen.fill(); } } pen.globalAlpha = 1;
  const trace = (pts) => { const p = new Path2D(); pts.forEach((q, i) => (i ? p.lineTo(...q) : p.moveTo(...q))); p.closePath(); return p; }, along = (b0, b1, t, k) => Array.from({ length: k + 1 }, (_, i) => at(b0 + (b1 - b0) * i / k, t));
  const back = Math.max(0, end - TAU), lip = Array.from({ length: 25 }, (_, i) => { const t = i / 24; return at(end + .13 * Math.sin(t * Math.PI) - .05 * t, t); }); pen.fillStyle = leaf; pen.fill(trace([...along(back, end, 1, 160), ...lip.slice().reverse()])); pen.fillStyle = ink;
  // Dots: they make the walls round. d is how dark it is at a place in the shell.
  const dots = (b0, b1, count, dark, size = 1) => { for (let i = 0; i < count; i++) { const b = b0 + (b1 - b0) * r(), t = r(); if (r() > dark((b - b0) / (b1 - b0), t)) continue; pen.beginPath(); pen.arc(...at(b, t), (.6 + .7 * r()) * u * size, 0, TAU); pen.fill(); } };
  // The walls between the rooms bow back, and one thread of a tube goes through them all.
  const wall = (b) => Array.from({ length: 25 }, (_, i) => { const t = i / 24; return at(b - sag(t) * Math.min(1, b / STEP), t); });
  for (let d = 1; d <= day; d++) {
    const a = BORN + (d - 1) * STEP, b = a + STEP, big = thick(b), own = wrote.includes(d); if (big < 2 * u) continue;
    const bowed = (q, t) => a + (b - a) * q - sag(t), room = trace([...wall(a), ...along(a, b, 1, 10), ...wall(b).reverse(), ...along(b, a, 0, 10)]);
    pen.save(); pen.clip(room); const area = big * big * .34 / (u * u), many = Math.min(5200, area * (own ? .13 : .055)); for (let i = 0; i < many; i++) { const q = r(), t = r(), dark = own ? .3 + .7 * (1 - q) ** 1.2 : .95 * Math.exp(-q / .13) + .5 * Math.exp(-t / .06) + .5 * Math.exp(-(1 - t) / .06); if (r() > dark) continue; pen.beginPath(); pen.arc(...at(bowed(q, t), t), (.55 + .7 * r()) * u * Math.min(1.5, .7 + .4 * near), 0, TAU); pen.fill(); }
    if (own) { const lines = Math.max(3, Math.min(26, Math.round(big / (6.5 * u)))); for (let i = 1; i < lines; i++) { const t = i / lines; line(Array.from({ length: 9 }, (_, k) => at(bowed(.02 + .8 * k / 8 * (.75 + .25 * n(i * 3.1, d)), t), t)), (q) => (1.5 - 1.2 * q) * Math.min(1.2, .5 + near * .5)); } } pen.restore();
  }
  // The shell it was born with: no rooms to be seen, only the lines of its growth.
  pen.save(); pen.clip(trace([...along(0, BORN, 1, 80), ...wall(BORN).reverse(), ...along(BORN, 0, 0, 60)])); dots(0, BORN, Math.min(5200, 900 + thick(BORN) ** 2 * .2 / (u * u)), (q, t) => .75 * Math.exp(-(1 - t) / .16) + .6 * Math.exp(-t / .12) + .16, Math.min(1.4, .6 + .4 * near)); pen.restore();
  for (let b = BORN - .06; b > .3; b -= .085 + .03 * r()) if (thick(b) > 5 * u) line(Array.from({ length: 12 }, (_, i) => { const t = .02 + .96 * i / 11; return at(b - .2 * Math.sin(t * Math.PI), t); }), (q) => (.5 + 1.1 * Math.abs(q - .5)) * Math.min(1.3, thick(b) / (60 * u)));
  for (let d = 0; d <= day; d++) { const b = BORN + d * STEP, big = thick(b); if (big < 2 * u) continue; const to = d === day ? now : pen; to.strokeStyle = d === day ? red : ink; line(wall(b), (q) => (1 + 2.4 * Math.sin(q * Math.PI)) * Math.min(1.9, .35 + big / (110 * u)) * (d === day ? 1.5 : 1), to); if (big > 10 * u) { const t0 = .44, a = b - sag(t0); for (const t of [t0 - .045, t0 + .045]) line([at(a - .3 * STEP, t0 + (t - t0) * .6), at(a, t), at(a + .04 * STEP, t0 + (t - t0) * 1.8)], () => Math.min(1.6, .5 + big / (150 * u)), to); } }
  pen.strokeStyle = ink;
  // The room it lives in: fine lines that run to the lip, and the dark at its inner end.
  const b0 = BORN + day * STEP; pen.save(); pen.clip(trace([...wall(b0), ...along(b0, end, 1, 40), ...along(end, b0, 0, 40)])); dots(b0 - .3 * STEP, end, Math.min(9000, thick(end) ** 2 * .055 / (u * u)), (q, t) => .85 * Math.exp(-q / .16) + .7 * Math.exp(-(1 - t) / .05) * (1 - q * .5) + .55 * Math.exp(-t / .05), Math.min(1.5, .7 + .4 * near)); pen.restore();
  for (let i = 0; i < 9; i++) { const b = end - .05 - i * .085 - .02 * r(); line(Array.from({ length: 16 }, (_, k) => { const t = .985 - k / 15 * (.2 + .22 * n(i, 3)); return at(b + .05 * Math.sin((1 - t) * 4), t); }), (q) => 1.5 * (1 - q) + .3); }
  // The shell itself: a wall with two sides, thickest where it was built last; from the first chamber it is one line.
  const rim = (t, k, w0) => line(along(0, end, t, 900), (q) => (w0 * (.18 + .82 * q ** 2.2)) * k); rim(1, 1, 5.4); pen.strokeStyle = ink; line(Array.from({ length: 700 }, (_, i) => { const b = i / 699 * end, a = turn + b - end, q = out(b) * (1 + .02 * Math.min(1, b / 2)) * R; return [ox + way * Math.cos(a) * q, oy + Math.sin(a) * q]; }), (q) => .5 + 1.1 * q);
  for (let b = end; b > Math.max(.4, end - TAU * .98); b -= Math.min(.07, 6.5 * u / (out(b) * R))) { const a = turn + b - end, q = out(b) * R; pen.lineWidth = 1 * u; pen.globalAlpha = .8; pen.beginPath(); pen.moveTo(ox + way * Math.cos(a) * q, oy + Math.sin(a) * q); pen.lineTo(ox + way * Math.cos(a + .016) * q * 1.02, oy + Math.sin(a + .016) * q * 1.02); pen.stroke(); } pen.globalAlpha = 1;
  line(lip, (q) => 1.8 + 1.6 * q);
  // What stands on its back, all round the last turn.
  if (back2) for (let b = end - .1, i = 0; b > Math.max(BORN * .6, end - TAU * .97); b -= (back2 === 'ribs' ? .105 : .3) * (.9 + .2 * n(i * 2.3, 11)), i++) {
    const T = thick(b), k = Math.min(1.6, .5 + T / (150 * u)); if (T < 9 * u) continue;
    if (back2 === 'ribs') { line([at(b, 1.012), at(b - .035, .93), at(b - .045, .85 - .05 * (i % 2)), at(b - .035, .76 - .07 * (i % 2))], (q) => (3 - 2.6 * q) * k); continue; }
    const root = at(b + .045, 1.01), tip = at(b - .05, 1 + Math.min(.24, .07 + 26 * u / T)), heel = at(b - .055, 1.01), mid = at(b + .02, 1 + Math.min(.12, .03 + 12 * u / T)); pen.beginPath(); pen.moveTo(...root); pen.quadraticCurveTo(...mid, ...tip); pen.lineTo(...heel); pen.fillStyle = leaf; pen.fill(); pen.lineWidth = 1.7 * k * u; pen.stroke(); pen.fillStyle = ink; line([heel, tip], () => 2.6 * k);
  }

  if (day === days) {
    // Its hood, its eye, and as many arms as there is room for.
    const T = thick(end), P = (b, t) => at(end + b, t), hood = trace([P(-.5, .97), P(-.2, 1.0), P(.06, .93), P(.2, .74), P(.2, .5), P(.1, .32), P(-.05, .2), P(-.5, .12)]); now.fillStyle = leaf; now.fill(hood); now.fillStyle = ink; now.strokeStyle = ink; const curve = (pts, k = 18) => { const o = []; for (let i = 0; i + 1 < pts.length; i++) { const p0 = pts[Math.max(0, i - 1)], p1 = pts[i], p2 = pts[i + 1], p3 = pts[Math.min(pts.length - 1, i + 2)]; for (let q = 0; q < k; q++) { const t = q / k; o.push([0, 1].map((d) => .5 * (2 * p1[d] + (p2[d] - p0[d]) * t + (2 * p0[d] - 5 * p1[d] + 4 * p2[d] - p3[d]) * t * t + (3 * p1[d] - p0[d] - 3 * p2[d] + p3[d]) * t ** 3))); } } o.push(pts[pts.length - 1]); return o; };
    for (let i = 0; i < 19; i++) { const t0 = .2 + .5 * i / 18, base = P(.12, t0), a = turn + Math.PI / 2 + (.75 - i / 18 * 1.75), L = T * (.42 + .3 * n(i * 2.7, 6)), dx = Math.cos(a) * way, dy = Math.sin(a), nx = -dy, ny = dx, s = (n(i * 1.9, 4) - .5) * .7, arm = curve([base, [base[0] + dx * L * .35 + nx * L * s * .3, base[1] + dy * L * .35 + ny * L * s * .3], [base[0] + dx * L * .72 - nx * L * s * .24, base[1] + dy * L * .72 - ny * L * s * .24], [base[0] + dx * L + nx * L * s * .4, base[1] + dy * L + ny * L * s * .4]]); now.strokeStyle = ink; line(arm, (q) => 9 * (1 - q) + 2.8, now); now.strokeStyle = leaf; line(arm, (q) => 6.4 * (1 - q) + .7, now); now.strokeStyle = ink; for (let k = 6; k < arm.length - 4; k += 4) { const [x, y] = arm[k]; now.beginPath(); now.arc(x, y, .9 * u, 0, TAU); now.fill(); } }
    now.fillStyle = leaf; now.fill(hood); now.strokeStyle = now.fillStyle = ink; line(curve([P(-.5, .97), P(-.2, 1.0), P(.06, .93), P(.2, .74), P(.2, .5), P(.1, .32), P(-.05, .2), P(-.5, .12)]), () => 3, now); for (let i = 0; i < 900; i++) { const q = r(), t = .4 + .58 * r(), b = -.48 + .62 * q; if (r() > .25 + .75 * Math.abs(n(q * 7, t * 6) - .5) * 2) continue; now.beginPath(); now.arc(...P(b, t), (.6 + r()) * u, 0, TAU); now.fill(); }
    const [ex, ey] = P(-.02, .42), E = T * .1; now.fillStyle = leaf; now.beginPath(); now.arc(ex, ey, E, 0, TAU); now.fill(); now.lineWidth = 3 * u; now.stroke(); now.fillStyle = ink; now.beginPath(); now.arc(ex, ey, E * .56, 0, TAU); now.fill(); now.fillStyle = leaf; now.beginPath(); now.arc(ex - E * .18, ey - E * .2, E * .15, 0, TAU); now.fill();
  }
  // The line of the plate, from under your words to today's wall.
  if (rule == null) return; const [px, py] = at(b0 - sag(.5), .5), knee = left ? free.x + 10 * u : free.w - 10 * u; now.strokeStyle = now.fillStyle = red; now.lineWidth = 1.8 * u; now.beginPath(); now.moveTo(left ? 0 : w, rule); now.lineTo(knee, rule); now.lineTo(px, py); now.stroke(); now.beginPath(); now.arc(px, py, 4.6 * u, 0, TAU); now.fill();
}
