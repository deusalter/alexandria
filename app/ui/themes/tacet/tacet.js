// Under your sources: a part with long rests. Every source is a note, higher the later it was written, and what lies between two of
// them is counted as an orchestra counts it, in bars of rest: one for each year in which nothing you cite was written. The last
// rest goes on until today. A note is filled when the book is in your Library.
import { between, cited } from '../../js/cited.js';
import { colours, sheet } from '../../js/nothing.js';

/** What stands on the staves, in order: { note } or { rest: years }, each with how much room it wants, in gaps between two lines. */
export function part(all, now) {
  const out = []; let was = null;
  const rest = (years) => { if (years > 0) out.push({ rest: years, wide: 6.4 + 2.1 * Math.log10(years) + .5 * String(years).length }); };
  for (const s of all) { if (was !== null) rest(between(was, s.year) - 1); out.push({ note: s, wide: was === s.year ? 2.6 : 4.4 }); was = s.year; }
  rest(now - was); return out;
}
/** The most of them that stand on each line, for the largest staff there is room for: { gap, lines }. */
export function engraved(items, w, h) {
  const HEAD = 4.6, END = 1.4, HIGH = 11.4; let best = { gap: 0, lines: [items] };
  for (let n = 1; n <= Math.min(60, items.length); n++) {
    let gap = h / (n * HIGH + 1), lines = [];
    for (let tries = 0; tries < 40; tries++) { lines = [[]]; let room = w / gap - HEAD - END; for (const it of items) { if (it.wide > room && lines.at(-1).length) { lines.push([]); room = w / gap - HEAD - END; } lines.at(-1).push(it); room -= it.wide; } if (lines.length <= n && lines.every((l) => l.reduce((a, b) => a + b.wide, HEAD + END) * gap <= w + .5)) break; gap *= .95; }
    if (gap > best.gap) best = { gap, lines };
  }
  return best;
}

async function draw(el, all, { w, h, u, under }) {
  const pen = sheet(el, { w, h }), c = colours(el), ink = c('--ground-ink'), red = c('--accent'), face = (px) => `800 ${px}px "Bodoni Moda"`; await document.fonts.load(face(40), '0123456789'); if (!el.isConnected) return;
  const x0 = (under ? 40 : 26) * u, x1 = w - (under ? 40 : 10) * u, items = part(all, new Date().getFullYear()), { gap: most, lines } = engraved(items, x1 - x0, h - 18 * u), g = Math.min(most, 27 * u), row = (h - 12 * u) / lines.length, cut = Math.max(.8 * u, g * .05), low = all[0].year, places = new Map([...new Set(all.map((s) => s.year))].map((y, i, l) => [y, l.length > 1 ? Math.round(-4 + 9 * i / (l.length - 1)) : 0]));
  el.dataset.rests = items.filter((x) => x.rest).map((x) => x.rest).join(' '); el.dataset.notes = all.map((s) => s.year).join(' '); el.dataset.gap = g.toFixed(1); if (g < 2.4 * u) return;
  const box = (x, y, a, b) => pen.fillRect(x, y, a, b);
  lines.forEach((line, l) => {
    const mid = row * (l + .5) + g * .6, end = l === lines.length - 1, top = mid - 2 * g; pen.fillStyle = ink; for (let i = 0; i < 5; i++) box(under ? 0 : x0, top + i * g - cut / 2, (end || !under ? x1 : w) - (under ? 0 : x0), cut);
    // The clef of a low voice.
    pen.save(); pen.translate(x0 + .3 * g, top + g); pen.scale(g, g); pen.beginPath(); pen.moveTo(0, .1); pen.bezierCurveTo(.05, -1.2, 2.45, -1.55, 2.45, .35); pen.bezierCurveTo(2.45, 1.8, 1.2, 2.6, -.05, 3.05); pen.bezierCurveTo(1.05, 2.25, 1.68, 1.5, 1.68, .3); pen.bezierCurveTo(1.68, -.8, .95, -1.02, .5, -.66); pen.bezierCurveTo(1.05, -.56, 1.06, .5, .44, .5); pen.bezierCurveTo(.12, .5, 0, .34, 0, .1); for (const d of [-.5, .5]) { pen.moveTo(3.14, d); pen.arc(2.92, d, .22, 0, 7); } pen.fill(); pen.restore();
    const free = (x1 - x0 - (4.6 + 1.4 + line.reduce((a, b) => a + b.wide, 0)) * g), rests = line.filter((x) => x.rest).length, more = free > 0 && (end ? under : true) ? free / (rests || line.length) : 0; let x = x0 + 4.6 * g;
    line.forEach((it, i) => {
      const wide = it.wide * g + (it.rest || !rests ? more : 0);
      if (it.rest) {
        const a = x + .9 * g, b = x + wide - .9 * g, size = g * 2.5; pen.fillStyle = ink; box(a, mid - g * .5, b - a, g); for (const e of [a, b - g * .16]) box(e, mid - g, g * .16, 2 * g); pen.font = face(size); pen.textAlign = 'center'; pen.fillText(it.rest.toLocaleString('en'), (a + b) / 2, top - g * .75);
        box(x - cut, top, cut * 2, 4 * g); if (!(end && i === line.length - 1)) box(x + wide - cut, top, cut * 2, 4 * g);
      } else {
        const s = it.note, at = places.get(s.year), X = x + wide / 2, y = mid - at * g / 2, up = at < 0, dir = up ? -1 : 1; pen.fillStyle = s.on ? red : ink; for (let k = 6; k <= Math.abs(at); k += 2) box(X - g * 1.1, mid - Math.sign(at) * k * g / 2 - cut * .7, g * 2.2, cut * 1.4);
        pen.save(); pen.translate(X, y); pen.rotate(-.36); pen.beginPath(); pen.ellipse(0, 0, g * .7, g * .48, 0, 0, 7); if (!s.work) pen.ellipse(0, 0, g * .57, g * .2, -.16, 0, 7); pen.fill('evenodd'); pen.restore(); box(X - dir * g * .62 - g * .06, Math.min(y, y + dir * 3.4 * g), g * .12, 3.4 * g);
        if (s.on) { const R = g * 1.35, yy = Math.min(top, up ? y - 3.4 * g : y - .5 * g) - g * .7; pen.beginPath(); pen.moveTo(X - R, yy); pen.bezierCurveTo(X - R, yy - R * 1.36, X + R, yy - R * 1.36, X + R, yy); pen.lineTo(X + R * .96, yy); pen.bezierCurveTo(X + R * .84, yy - R * .98, X - R * .84, yy - R * .98, X - R * .96, yy); pen.fill(); pen.beginPath(); pen.arc(X, yy - R * .16, R * .16, 0, 7); pen.fill(); }
      }
      x += wide;
    });
    pen.fillStyle = ink; if (end) { box(x1 - g * 1, top, g * .16, 4 * g); box(x1 - g * .5, top, g * .5, 4 * g); }
  });
}
export const tacet = (page) => cited(page, 'tacet', draw);
