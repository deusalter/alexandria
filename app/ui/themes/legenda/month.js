// The month: a sea serpent, drawn whole with a pen on the 1st, that has one ring for every day. Each day one more is given its
// colour and its pattern, from the tail to the head; on the last day the head has its crown. Its tail is the line under your words.
// A ring of a day on which you wrote is coloured twice over.
import { colours, dice, drift, sheet } from '../../js/nothing.js';

const TAU = Math.PI * 2;
export function month(el, { w, h, u, night, seed, day, days, left, free, rule, wrote }) {
  const c = colours(el), r = dice(seed), n = drift(seed % 67), crayon = sheet(el, { w, h }), now = sheet(el, { w, h }, 'is-today'), pen = sheet(el, { w, h }), ink = c('--p-you'), way = left ? 1 : -1, X = (x) => (left ? free.x + x * free.w : free.w - x * free.w), Y = (y) => y * h, y0 = rule ?? h * .62;
  for (const p of [crayon, now, pen]) p.lineCap = p.lineJoin = 'round'; pen.strokeStyle = pen.fillStyle = ink;
  let turnOf = 0; const line = (pts, wide = 2.4, loose = 2, to = pen) => { const at = turnOf++ * 7.3; let px, py; pts.forEach(([x, y], i) => { const a = x + (n(i * .11, at) - .5) * loose * 2 * u, b = y + (n(i * .11, at + 3) - .5) * loose * 2 * u; if (i) { to.lineWidth = wide * u * (.55 + .8 * n(i * .09, at + 6)); to.beginPath(); to.moveTo(px, py); to.lineTo(a, b); to.stroke(); } px = a; py = b; }); };
  const shape = (pts) => { const p = new Path2D(); pts.forEach(([x, y], i) => (i ? p.lineTo(x, y) : p.moveTo(x, y))); p.closePath(); return p; };
  const hatch = (to, inside, colour, lean, gap, box, alpha = .85) => { to.save(); to.clip(inside); to.strokeStyle = colour; const [ax, ay, bx, by] = box, long = Math.hypot(bx - ax, by - ay), mx = (ax + bx) / 2, my = (ay + by) / 2; for (let d = -long / 2; d < long / 2; d += gap * u * (.7 + .6 * r())) { const nx = -Math.sin(lean), ny = Math.cos(lean), a = mx + nx * d, b = my + ny * d; let px = null, py; for (let t = -long / 2; t < long / 2; t += 9 * u) { const x = a + Math.cos(lean) * t + (r() - .5) * 1.4 * u, y = b + Math.sin(lean) * t + (r() - .5) * 1.4 * u; if (px !== null) { to.globalAlpha = alpha * (.35 + .65 * n(x / (26 * u), y / (26 * u))); to.lineWidth = (1.4 + 1.7 * n(x / (40 * u), d)) * u; to.beginPath(); to.moveTo(px, py); to.lineTo(x, y); to.stroke(); } px = x; py = y; } } to.restore(); };

  // The way it lies: out of the line, down, round a coil and up to the head, which looks back at your words. Without a line it stays beside them.
  const P = [[rule == null ? .04 : -.06, 0], [rule == null ? .13 : .1, 0], [.18, .02], [.26, .2], [.36, .385], [.72, .39], [.86, .25], [1.0, .1], [.86, -.03], [.6, -.02], [.34, -.01], [.2, -.17], [.34, -.33], [.46, -.46], [.74, -.42], [.84, -.36]].map(([x, y]) => [X(x), y0 + y * h * (y > 0 ? Math.min(1, (h - y0 - 74 * u) / (h * .39)) : Math.min(1, (y0 - 118 * u) / (h * .43)))]), way0 = [];
  for (let s = 0; s + 3 < P.length; s += 3) for (let i = s ? 1 : 0; i <= 70; i++) { const t = i / 70, q = 1 - t; way0.push([0, 1].map((d) => q * q * q * P[s][d] + 3 * q * q * t * P[s + 1][d] + 3 * q * t * t * P[s + 2][d] + t * t * t * P[s + 3][d])); }
  const spine = []; let len = 0; way0.forEach(([x, y], i) => { if (i) len += Math.hypot(x - way0[i - 1][0], y - way0[i - 1][1]); spine.push([x, y, len]); });
  const deep = Math.min(free.w * .098, h * .078), thick = (t) => deep * Math.min(1, .05 + 1.02 * Math.min(1, t * 1.75) ** .8) * (t > .9 ? 1 - (t - .9) * 2.6 : 1);
  const on = (t) => { const s = Math.max(0, Math.min(1, t)) * len; let a = 0, b = spine.length - 1; while (b - a > 1) { const m = (a + b) >> 1; if (spine[m][2] < s) a = m; else b = m; } const p = spine[a], q = spine[b], f = (s - p[2]) / (q[2] - p[2] || 1), l = Math.hypot(q[0] - p[0], q[1] - p[1]) || 1; return [p[0] + (q[0] - p[0]) * f, p[1] + (q[1] - p[1]) * f, (q[0] - p[0]) / l, (q[1] - p[1]) / l]; };
  const at = (t, m) => { const [x, y, dx, dy] = on(t), k = thick(t) * m; return [x + dy * k * way, y - dx * k * way]; }, first = .06, last = .93, ring = (d) => first + (last - first) * ((d - 1) / (days - 1)) ** .8, hoop = (t, bow = .5) => Array.from({ length: 13 }, (_, i) => { const m = 1 - i / 6; return at(t + bow * (1 - m * m) * thick(t) / len, m); });
  const wipe = (inside) => { for (const p of [crayon, now, pen]) { p.save(); p.globalCompositeOperation = 'destination-out'; p.fill(inside); p.restore(); } };
  const cols = ['--lg-tomato', '--lg-yolk', '--lg-cerulean', '--lg-leaf', '--lg-pink'].map(c); let had = -1;
  // Ring by ring from the tail, so that where it crosses itself what is nearer the head lies on top.
  for (let d = 1; d < days; d++) {
    const a = ring(d), b = ring(d + 1), big = thick((a + b) / 2), sideA = Array.from({ length: 9 }, (_, i) => at(a + (b - a) * i / 8, 1)), sideB = Array.from({ length: 9 }, (_, i) => at(a + (b - a) * i / 8, -1)), body = [...sideA, ...hoop(b), ...sideB.reverse(), ...hoop(a).reverse()], inside = shape(body), xs = body.map((p) => p[0]), ys = body.map((p) => p[1]), box = [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)], coloured = d <= day, to = d === day ? now : crayon;
    let k; do k = Math.floor(r() * 5); while (k === had); had = k; const k2 = (k + 1 + Math.floor(r() * 4)) % 5, kind = Math.floor(r() * 5), lean = Math.atan2(on(a)[3], on(a)[2]) + 1.1 + r() * .5;
    wipe(inside);
    // The comb on its back.
    if (d > 3) { const teeth = 2; for (let i = 0; i < teeth; i++) { const t0 = a + (b - a) * i / teeth, t1 = a + (b - a) * (i + 1) / teeth, p = at(t0, 1), q = at(t1, 1), up = at((t0 + t1) / 2 - .3 * (b - a), 1 + .62 + .16 * r()), tooth = [p, [(p[0] * .5 + up[0] * .5) + 1 * u, p[1] * .5 + up[1] * .5], up, q]; if (coloured) hatch(to, shape(tooth), cols[k2], lean, 2.8, [Math.min(p[0], up[0], q[0]), Math.min(p[1], up[1], q[1]), Math.max(p[0], up[0], q[0]), Math.max(p[1], up[1], q[1])], .95); line(tooth, 2.1, .8); } }
    if (coloured) {
      hatch(to, inside, cols[k], lean, 2.9, box, .92); if (wrote.includes(d)) hatch(to, inside, cols[k], lean + 1.2, 4.2, box, .8); if (d === day) hatch(to, inside, cols[k], lean + .25, 3.4, box, .7);
      // Its pattern, with the pen.
      const spot = (t, m) => at(a + (b - a) * t, m), dot = (t, m, q) => { const [x, y] = spot(t, m); line(Array.from({ length: 13 }, (_, i) => [x + Math.cos(i / 12 * TAU) * q, y + Math.sin(i / 12 * TAU) * q]), 1.9, .5); };
      if (kind === 0) for (const m of [-.6, -.1, .4, .8]) dot(.5, m, big * .13); else if (kind === 1) for (let i = 0; i < 3; i++) line(hoop(a + (b - a) * (.28 + .22 * i)), 1.7, .8); else if (kind === 2) line(Array.from({ length: 11 }, (_, i) => spot(i % 2 ? .8 : .28, .95 - i * .19)), 2.1, .8);
      else if (kind === 3) for (let i = 0; i < 5; i++) { const m = .8 - i * .4; line(Array.from({ length: 9 }, (_, q) => spot(.25 + .5 * Math.sin(q / 8 * Math.PI), m + .2 - q * .05)), 1.9, .5); } else for (const m of [-.55, .05, .65]) { line([spot(.3, m), spot(.5, m + .24), spot(.7, m), spot(.5, m - .24), spot(.3, m)], 1.9, .5); }
    }
    line(sideA, 3.4, 1); line(Array.from({ length: 9 }, (_, i) => at(a + (b - a) * i / 8, -1)), 3.4, 1); if (d > 1) line(hoop(a), 2, .9);
  }
  // The tail runs out into the line.
  const tail = Array.from({ length: 30 }, (_, i) => at(first * i / 29, 0)); line(Array.from({ length: 20 }, (_, i) => at(first * i / 19, 1)), 2.6, 1); line(Array.from({ length: 20 }, (_, i) => at(first * i / 19, -1)), 2.6, 1);
  if (rule != null) { const [x] = tail[0], end = left ? -10 : w + 10, k = Math.ceil(Math.abs(x - end) / (9 * u)); line(Array.from({ length: k + 1 }, (_, i) => [end + (x - end) * i / k, rule + (n(i * .05, 77) - .5) * 5 * u]), 2.5, .8); }

  // The head, which turns to you. It has its colour last.
  const [hx, hy, dx, dy] = on(last), H = deep * 1.5, full = day === days, face = -way, hp = (x, y) => [hx + dx * deep * .9 + face * x * H, hy + dy * deep * .4 + y * H], cur = (p, k = 12) => { const out = []; for (let s = 0; s + 3 < p.length; s += 3) for (let i = s ? 1 : 0; i <= k; i++) { const t = i / k, q = 1 - t; out.push([0, 1].map((d) => q * q * q * p[s][d] + 3 * q * q * t * p[s + 1][d] + 3 * q * t * t * p[s + 2][d] + t * t * t * p[s + 3][d])); } return out; };
  const skull = cur([hp(-.7, .5), hp(-1.2, -.3), hp(-.7, -.95), hp(-.05, -.86), hp(.4, -.8), hp(.5, -.42), hp(.95, -.36), hp(1.5, -.3), hp(1.62, -.02), hp(1.5, .14), hp(1.1, .3), hp(.7, .22), hp(.42, .26), hp(.7, .46), hp(1.05, .52), hp(1.28, .44), hp(1.2, .72), hp(.6, .86), hp(.1, .74), hp(-.2, .7), hp(-.5, .66), hp(-.7, .5)]), inside = shape(skull), hb = [hx - 2.4 * H, hy - 2 * H, hx + 2.4 * H, hy + 2 * H];
  wipe(inside); for (const [bx, by] of [[-.5, -.78], [-.1, -.86]]) line(cur([hp(bx, by), hp(bx - .1, by - .4), hp(bx - .35, by - .55), hp(bx - .5, by - .5), hp(bx - .3, by - .3), hp(bx + .1, by - .3), hp(bx + .22, by)]), 2.6, 1);
  if (full) { hatch(now, inside, c('--lg-tomato'), -.8, 3, hb); hatch(now, inside, c('--lg-yolk'), .4, 5, hb, .8); }
  line(skull, 3.8, 1.2); const eye = hp(.12, -.36), q0 = H * .2; for (const p of [crayon, now, pen]) { p.save(); p.globalCompositeOperation = 'destination-out'; p.beginPath(); p.arc(...eye, q0, 0, TAU); p.fill(); p.restore(); } const round = (q, wide) => line(Array.from({ length: 31 }, (_, i) => [eye[0] + Math.cos(i / 30 * TAU) * q, eye[1] + Math.sin(i / 30 * TAU) * q]), wide, .7); round(q0, 2.6); pen.beginPath(); pen.arc(eye[0] + face * q0 * .28, eye[1] + q0 * .12, q0 * .48, 0, TAU); pen.fill();
  line(cur([hp(1.22, -.12), hp(1.3, -.2), hp(1.38, -.16), hp(1.36, -.06)]), 2.4, .5); line(cur([hp(.62, .24), hp(1.2, .5), hp(1.6, .2), hp(2.05, .5)]), 2.4, .8); line([hp(2.05, .5), hp(2.28, .44)], 2.2, .6); line([hp(2.05, .5), hp(2.2, .68)], 2.2, .6); // its tongue
  if (full) { const crown = [hp(-.72, -.92), hp(-.86, -1.62), hp(-.5, -1.24), hp(-.28, -1.8), hp(-.02, -1.24), hp(.34, -1.6), hp(.24, -.86)], cr = shape(crown); wipe(cr); hatch(now, cr, c('--lg-yolk'), -.6, 2.3, hb, 1); line([...crown, crown[0]], 3, .8); for (const [x, y] of [[-.86, -1.62], [-.28, -1.8], [.34, -1.6]]) { const [a, b] = hp(x, y); line(Array.from({ length: 13 }, (_, i) => [a + Math.cos(i / 12 * TAU) * 5 * u, b - 5 * u + Math.sin(i / 12 * TAU) * 5 * u]), 2.2, .4); } }
}
