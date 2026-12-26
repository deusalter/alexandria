// The month: a part with a note for every day, today's in red. One of its lines runs on under your words. The engraver sets it
// anew each morning, as large as it will go. A day on which you wrote is a full note, and days in a row share a beam; a day
// without is an open one, held longer. Weeks end in a bar, and the month in the last bar, with a hold on its last note.
import { lined } from '../../js/month.js';
import { colours, dice, sheet } from '../../js/nothing.js';

export function month(el, { w, h, u, seed, day, days, month: m, year, left, free, rule, wrote }) {
  const pen = sheet(el, { w, h }), c = colours(el), r = dice(seed), ink = c('--ground-ink'), red = c('--p-you'), x0 = left ? free.x + 40 * u : 26 * u, x1 = left ? w - 34 * u : free.w - 40 * u, wide = x1 - x0;
  const { lines, per, size: g } = lined(day, (n, k) => Math.min(h / (n * 7.5 + .6), wide / (4.2 + k * 2.55))), row = Math.max(g * 7.5, (h - g * 2) / lines);
  // One of its lines is the line under your words.
  let top = (h - row * lines) / 2 + (row - 4 * g) / 2; if (rule != null) { let least = 1e9; for (let l = 0; l < lines; l++) for (let i = 0; i < 5; i++) { const d = rule - (top + l * row + i * g); if (Math.abs(d) < Math.abs(least)) least = d; } top += least; }
  const cut = Math.max(1.1 * u, g * .045), wave = (y, a, b) => { const p = r() * 9, q = r() * 9; pen.beginPath(); pen.moveTo(a, y - cut * .5); for (let x = a; x <= b; x += 20 * u) pen.lineTo(x, y - cut * (.5 + .22 * Math.sin(x / (170 * u) + p))); for (let x = b; x >= a; x -= 20 * u) pen.lineTo(x, y + cut * (.5 + .22 * Math.sin(x / (210 * u) + q))); pen.fill(); };
  pen.fillStyle = ink; let ruled = false;
  for (let l = 0; l < lines; l++) for (let i = 0; i < 5; i++) { const y = top + l * row + i * g, own = !ruled && rule != null && Math.abs(y - rule) < 1; if (own) ruled = true; wave(y, own ? 0 : left ? x0 : 0, own ? w : left ? w : x1); }
  if (rule != null && !ruled) wave(rule, 0, w);

  // The clef: of a low voice, or of a middle one, month about.
  const clef = (x, y) => {
    pen.save(); pen.translate(x, y); pen.scale(g, g); pen.beginPath();
    if (m % 2) { pen.translate(.25, 1); pen.moveTo(0, .1); pen.bezierCurveTo(.05, -1.2, 2.45, -1.55, 2.45, .35); pen.bezierCurveTo(2.45, 1.8, 1.2, 2.6, -.05, 3.05); pen.bezierCurveTo(1.05, 2.25, 1.68, 1.5, 1.68, .3); pen.bezierCurveTo(1.68, -.8, .95, -1.02, .5, -.66); pen.bezierCurveTo(1.05, -.56, 1.06, .5, .44, .5); pen.bezierCurveTo(.12, .5, 0, .34, 0, .1); for (const d of [-.5, .5]) { pen.moveTo(3.14, d); pen.arc(2.92, d, .22, 0, 7); } }
    else { pen.rect(.2, 0, .5, 4); pen.rect(.88, 0, .13, 4); for (const s of [1, -1]) { const Y = (v) => 2 + s * v; pen.moveTo(1.1, Y(0)); pen.bezierCurveTo(1.35, Y(.3), 1.45, Y(.55), 1.5, Y(.85)); pen.bezierCurveTo(1.62, Y(.45), 1.8, Y(.38), 2.05, Y(.38)); pen.bezierCurveTo(2.95, Y(.38), 3.05, Y(2.08), 1.95, Y(2.08)); pen.bezierCurveTo(1.5, Y(2.08), 1.2, Y(1.85), 1.2, Y(1.55)); pen.bezierCurveTo(1.2, Y(1.2), 1.7, Y(1.2), 1.7, Y(1.55)); pen.bezierCurveTo(1.7, Y(1.7), 1.62, Y(1.78), 1.75, Y(1.9)); pen.bezierCurveTo(2.45, Y(1.95), 2.3, Y(.56), 1.98, Y(.56)); pen.bezierCurveTo(1.7, Y(.56), 1.62, Y(.8), 1.5, Y(1.1)); pen.bezierCurveTo(1.42, Y(.6), 1.3, Y(.3), 1.1, Y(0)); } }
    pen.fill('nonzero'); pen.restore();
  };
  const full = (n) => wrote.includes(n), tune = []; let at = 0; for (let n = 1; n <= days; n++) { at += Math.round((r() - .5) * 5.4 - at * .28); at = Math.max(-6, Math.min(6, at)); tune.push(at); } tune[days - 1] = 0;
  const start = 4.1 * g, step = (wide - start - (day === days ? 1.6 * g : 0)) / Math.max(per, 1), put = (n) => { const l = Math.floor((n - 1) / per), i = (n - 1) % per; return { l, x: x0 + start + step * (i + .5), y: top + l * row + 2 * g - tune[n - 1] * g / 2, mid: top + l * row + 2 * g }; };
  const notes = Array.from({ length: day }, (_, i) => ({ n: i + 1, ...put(i + 1), up: tune[i] < 0 || (!tune[i] && i % 2 === 0) })), head = (n, open) => { pen.save(); pen.translate(n.x, n.y); pen.rotate(open === 'whole' ? 0 : -.36); pen.beginPath(); pen.ellipse(0, 0, g * (open === 'whole' ? .86 : .68), g * .47, 0, 0, 7); if (open) pen.ellipse(0, 0, g * (open === 'whole' ? .4 : .56), g * (open === 'whole' ? .33 : .2), open === 'whole' ? .9 : -.16, 0, 7); pen.fill('evenodd'); pen.restore(); };
  // Days in a row that you wrote on, up to four in one line, share a beam.
  const beams = []; for (const n of notes) { const g0 = beams[beams.length - 1], b = g0?.[g0.length - 1]; if (full(n.n) && b && b.n === n.n - 1 && b.l === n.l && g0.length < 4) g0.push(n); else beams.push([n]); }
  for (let l = 0; l < lines; l++) { pen.fillStyle = ink; clef(x0, top + l * row); }
  for (const group of beams) {
    const up = group.reduce((s, n) => s + tune[n.n - 1], 0) < 0 || (group.length === 1 && group[0].up), dir = up ? -1 : 1, side = up ? 1 : -1, stem = g * .12, X = (n) => n.x + side * g * .6, a = group[0], b = group[group.length - 1];
    const lean = group.length > 1 ? Math.max(-.9, Math.min(.9, (b.y - a.y) / g * .4)) * g : 0, over = (n) => (group.length > 1 ? lean * (X(n) - X(a)) / (X(b) - X(a)) : 0), reach = group.length > 1 ? (up ? Math.min(...group.map((n) => n.y - over(n))) : Math.max(...group.map((n) => n.y - over(n)))) + dir * 3 * g : a.y + dir * 3.4 * g;
    for (const n of group) {
      const whole = !full(n.n) && (n.n * 7 + seed) % 5 === 0; pen.fillStyle = n.n === day ? red : ink;
      const lo = tune[n.n - 1]; pen.save(); pen.fillStyle = ink; for (let k = 6; k <= Math.abs(lo); k += 2) pen.fillRect(n.x - g * 1.05, n.mid - Math.sign(lo) * k * g / 2 - cut * .6, g * 2.1, cut * 1.2); pen.restore();
      head(n, full(n.n) ? null : whole ? 'whole' : 'half'); if (!whole) { const end = reach + over(n); pen.fillRect(X(n) - stem / 2, Math.min(n.y, end), stem, Math.abs(end - n.y)); }
    }
    if (group.length > 1) { pen.fillStyle = b.n === day ? red : ink; const y0 = reach, y1 = reach + lean, t = dir * -.5 * g; pen.beginPath(); pen.moveTo(X(a) - stem / 2, y0); pen.lineTo(X(b) + stem / 2, y1); pen.lineTo(X(b) + stem / 2, y1 + t); pen.lineTo(X(a) - stem / 2, y0 + t); pen.fill(); }
  }
  // Open notes that follow one another are sung in one breath.
  pen.fillStyle = ink; let from = null; const slur = (a, b) => { if (!a || !b || b.x - a.x < step * .9) return; const high = Math.min(...notes.filter((n) => n.l === a.l && n.x >= a.x && n.x <= b.x).map((n) => Math.min(n.y, n.up ? n.y - 3.4 * g : n.y))) - 1 * g, y0 = Math.max(top + a.l * row - 1.9 * g, high), len = b.x - a.x; pen.beginPath(); pen.moveTo(a.x, y0 + g * .5); pen.bezierCurveTo(a.x + len * .25, y0 - g * .7, b.x - len * .25, y0 - g * .7, b.x, y0 + g * .5); pen.bezierCurveTo(b.x - len * .25, y0 - g * .42, a.x + len * .25, y0 - g * .42, a.x, y0 + g * .5); pen.fill(); };
  for (const n of notes) { const last = notes[n.n - 2]; if (full(n.n) || (from && (from.l !== n.l || n.n - from.n > 3))) { slur(from, last); from = full(n.n) ? null : n; } else from ||= n; } if (from && from.n < day - 1) slur(from, notes[day - 2]);
  for (const n of notes) if (new Date(year, m, n.n).getDay() === 0 && n.n !== day && (n.n % per)) pen.fillRect(n.x + step / 2 - g * .08, n.mid - 2 * g, g * .14, 4 * g);
  if (day === days) { const n = notes[day - 1], y = n.mid - 2 * g; for (let l = 0; l < lines; l++) if (l === n.l) { pen.fillRect(x1 - g * 1, y, g * .16, 4 * g); pen.fillRect(x1 - g * .55, y, g * .55, 4 * g); }
    pen.fillStyle = red; const R = g * 1.5, yy = Math.min(y - .6 * g, n.y - 4.2 * g); pen.beginPath(); pen.moveTo(n.x - R, yy); pen.bezierCurveTo(n.x - R, yy - R * 1.36, n.x + R, yy - R * 1.36, n.x + R, yy); pen.lineTo(n.x + R * .96, yy); pen.bezierCurveTo(n.x + R * .84, yy - R * .98, n.x - R * .84, yy - R * .98, n.x - R * .96, yy); pen.fill(); pen.beginPath(); pen.arc(n.x, yy - R * .16, R * .16, 0, 7); pen.fill(); }
}
