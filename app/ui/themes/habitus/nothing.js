// Nothing here yet: a shell on the plate, whole and drawn in every rib, with nobody in it. Its mouth is turned to you.
import { colours, dice, sheet } from '../../js/nothing.js';

const TAU = Math.PI * 2;

export function nothing(el, { w, h, u, night, seed, words, act, ways }) {
  const c = colours(el), r = dice(seed), pen = sheet(el, { w, h }), ink = c('--ground-ink'), leaf = c('--leaf'), right = words.x + words.w, level = act ? act.y + act.h / 2 : words.y + words.h;
  const whole = !words.w, R = whole ? Math.min((h - 130 * u) / 1.72, w * .3) : Math.max(130 * u, Math.min(h * .52, (w - right - 60 * u) * .56)), grow = 2.15, last = TAU * 4 + 1.62, cy = whole ? R * .68 + 66 * u : Math.max(R * .5, level - R * .735), cx = Math.min(w - R * .84, right + (w - right) * .5);
  const fine = Math.min(1, R / (215 * u)); // a small one is drawn with a finer pen
  const out = (a) => R * grow ** ((a - last) / TAU) * (1 + .0035 * Math.sin(a * 57)), seam = (a) => out(a - TAU) * .985, at = (a, t) => { const q = seam(a) + (out(a) - seam(a)) * t; return [cx + Math.cos(a) * q, cy + Math.sin(a) * q]; };
  pen.strokeStyle = pen.fillStyle = ink; pen.lineCap = pen.lineJoin = 'round';
  const line = (pts, wide) => pts.forEach((p, i) => { if (!i) return; pen.lineWidth = Math.max(.5, wide(i / (pts.length - 1)) * fine) * u; pen.beginPath(); pen.moveTo(...pts[i - 1]); pen.lineTo(...p); pen.stroke(); });
  // A ring of dotted hairs, as on every plate of this cabinet.
  for (let i = 0; i < 96; i++) { const a = last - 5.3 + i / 95 * 5.2, long = (22 + 34 * r()) * u; for (let q = 14 * u; q < 14 * u + long; q += 5.6 * u) { pen.globalAlpha = .8 - .5 * q / (70 * u); pen.beginPath(); pen.arc(cx + Math.cos(a) * (out(a) + q), cy + Math.sin(a) * (out(a) + q), 1.2 * u, 0, TAU); pen.fill(); } } pen.globalAlpha = 1;
  // The body, paper-white, and the dots that make it round: close at the seam and where it turns from the light.
  const body = new Path2D(); for (let i = 0; i <= 160; i++) { const p = at(last - TAU + TAU * i / 160, 1); i ? body.lineTo(...p) : body.moveTo(...p); } body.lineTo(...at(last, 0)); body.closePath(); pen.save(); pen.fillStyle = leaf; pen.fill(body); pen.restore();
  for (let i = 0; i < 30000; i++) { const a = last - 3.4 * TAU * r() ** 1.5, t = r(), size = (out(a) - seam(a)) / R; if (r() > size * 2.1 + .1) continue; const x = Math.cos(a), y = Math.sin(a), turned = (x * .62 + y * .74) * (t - .5) * 2, dark = .95 * Math.exp(-t / .13) + .85 * Math.exp(-(1 - t) / .1) * Math.max(.12, .5 + .6 * (x * .62 + y * .74)) + .3 * Math.max(0, turned); if (r() > dark) continue; const [X, Y] = at(a, t); pen.beginPath(); pen.arc(X, Y, (.65 + .75 * r()) * u * fine, 0, TAU); pen.fill(); }
  // Ribs: each leaves the seam alone, leans to the mouth and parts in two before the edge.
  for (let a = last - .05, k = 0; a > last - 3.6 * TAU; a -= .098 + .018 * r(), k++) { const s = (out(a) - seam(a)) / R, lean = (t) => a + .115 * Math.sin(t * 2.4) - .02, fork = .5 + .12 * r(), wide = 5.4 * Math.sqrt(s) + .5; if (s < .012) break; line(Array.from({ length: 13 }, (_, i) => { const t = .03 + (fork - .03) * i / 12; return at(lean(t), t); }), (q) => wide * (.45 + .75 * q)); for (const way of [-1, 1]) line(Array.from({ length: 11 }, (_, i) => { const q = i / 10, t = fork + (.985 - fork) * q; return at(lean(t) + way * .026 * Math.sin(q * 1.7), t); }), (q) => wide * (1.05 - .55 * q)); }
  for (const t of [.27, .74]) for (let a = last - .12; a > last - 2.2 * TAU; a -= 5.2 * u / Math.max(20 * u, seam(a) + (out(a) - seam(a)) * t)) { pen.beginPath(); pen.arc(...at(a, t), 1.15 * u, 0, TAU); pen.fill(); }
  // The coil itself, one line from the lip to the middle.
  line(Array.from({ length: 700 }, (_, i) => at(last - i / 699 * 3.9 * TAU, 1)), (q) => 5 * (1 - q) ** 1.3 + .7);
  pen.fillStyle = leaf; pen.beginPath(); pen.arc(...at(last - 3.9 * TAU, 0), out(last - 3.8 * TAU) * .95, 0, TAU); pen.fill(); pen.lineWidth = 1.6 * u; pen.stroke(); pen.fillStyle = ink; pen.beginPath(); pen.arc(...at(last - 3.9 * TAU, 0), out(last - 3.8 * TAU) * .3, 0, TAU); pen.fill();
  // The mouth, and the dark in it.
  const [mx, my] = at(last, .5), tall = (out(last) - seam(last)) * .53, deep = tall * .43, lean = last % TAU - Math.PI / 2; pen.save(); pen.translate(mx, my); pen.rotate(lean);
  const lip = (k, dx = 0) => { const p = new Path2D(); p.ellipse(dx * deep, 0, deep * k, tall * (k * .5 + .5) * (k > 1 ? 1 : k ** .5), 0, 0, TAU); return p; }; pen.fillStyle = leaf; pen.fill(lip(1.16)); pen.lineWidth = 3.4 * u; pen.stroke(lip(1.16)); pen.lineWidth = 1.2 * u; pen.stroke(lip(1.02)); pen.fillStyle = ink; pen.fill(lip(.86, .06)); pen.save(); pen.clip(lip(.86, .06)); pen.strokeStyle = leaf; for (let i = 0; i < 26; i++) { pen.globalAlpha = .85 * (1 - i / 26) ** 1.4; pen.lineWidth = (1.7 - i * .045) * u; pen.stroke(lip(.86 - i * .012, .06 + (i + 1) * .034)); } pen.restore(); pen.restore();
  // What the plate would call it: the line runs to what you can do.
  if (!act) return; const tip = ways.x + ways.w + 24 * u, far = mx - deep * .35; if (far - tip < 40 * u) return; pen.strokeStyle = pen.fillStyle = c('--accent'); pen.lineWidth = 1.8 * u; pen.beginPath(); pen.moveTo(tip, level); pen.lineTo(far, level); pen.stroke(); pen.beginPath(); pen.arc(far, level, 4.6 * u, 0, TAU); pen.fill();
}
