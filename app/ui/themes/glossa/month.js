// The month: the letters by which old calendars count the week, A to g, one for each day, set as large as they will go in a page
// ruled for its text; today's is in red. A day on which you wrote is set in the heavier letter.
import { colours, sheet } from '../../js/nothing.js';

export function month(el, { w, h, u, night, day, days, month: m, left, free, rule, wrote }) {
  const c = colours(el), red = c('--p-you'), ink = c('--ground-ink'), pitch = 13 * u, rules = sheet(el, { w, h }), pen = sheet(el, { w, h }), today = sheet(el, { w, h }, 'is-today');
  const from = Math.round((Date.UTC(2023, m, 1) - Date.UTC(2023, 0, 1)) / 864e5), letters = Array.from({ length: day }, (_, i) => ({ n: i + 1, is: 'Abcdefg'[(from + i) % 7] })), face = c('--f-display'), font = (size, n) => `italic ${wrote.includes(n) ? 640 : 340} ${size}px ${face}`;
  const a = left ? free.x + 34 * u : 0, b = left ? w : free.w - 34 * u, x0 = a + (left ? 40 : 52) * u, wide = b - x0 - (left ? 30 : 40) * u, high = h - 40 * u;
  for (const l of letters) { pen.font = font(1000, l.n); const q = pen.measureText(l.is); l.w = q.width / 1000; l.l = q.actualBoundingBoxLeft / 1000; l.r = q.actualBoundingBoxRight / 1000; l.up = q.actualBoundingBoxAscent / 1000; l.down = q.actualBoundingBoxDescent / 1000; }
  // The largest size at which they stand in the place: lines are broken where they are full.
  const broken = (size) => { const lines = [[]]; let x = 0; for (const l of letters) { if (x + l.w * size > wide && x) { lines.push([]); x = 0; } lines[lines.length - 1].push(l); x += l.w * size; } return lines; };
  const lead = .86, tall = (lines, size) => size * (Math.max(...lines[0].map((l) => l.up)) + Math.max(...lines[lines.length - 1].map((l) => l.down)) + lead * (lines.length - 1));
  let size = 40 * u; for (let s = 40 * u; s < 1500 * u; s *= 1.015) { const lines = broken(s); if (tall(lines, s) > high || lines.some((line) => line.reduce((t, l) => t + l.w, 0) * s > wide * 1.12)) break; size = s; }
  const lines = broken(size), y0 = (h - tall(lines, size)) / 2 + size * Math.max(...lines[0].map((l) => l.up)), put = [];
  lines.forEach((line, i) => { const own = line.reduce((t, l) => t + l.w, 0) * size, gap = i < lines.length - 1 && line.length > 1 ? (wide - own) / (line.length - 1) : 0; let x = x0 + (lines.length === 1 ? Math.max(0, wide - own) / 2 : 0); for (const l of line) { put.push({ ...l, x, y: y0 + i * lead * size }); x += l.w * size + gap; } });
  // Ruled from edge to edge of the drawing. The lines keep their distance from every letter, and one of them runs on under your words.
  rules.strokeStyle = ink; rules.globalAlpha = night ? .34 : .3; rules.lineWidth = u; rules.beginPath(); const base = (rule ?? 0) % pitch; for (let y = base; y < h; y += pitch) { rules.moveTo(a, y); rules.lineTo(b, y); } rules.stroke();
  rules.globalAlpha = 1; rules.globalCompositeOperation = 'destination-out'; rules.lineJoin = 'round'; rules.lineWidth = Math.max(9 * u, Math.min(58 * u, size * .13)); for (const l of put) { rules.font = font(size, l.n); rules.strokeText(l.is, l.x, l.y); rules.fillText(l.is, l.x, l.y); } rules.globalCompositeOperation = 'source-over';
  rules.strokeStyle = red; rules.lineWidth = 1.2 * u; for (const x of left ? [a, a + 6 * u] : [b, b - 6 * u]) { rules.beginPath(); rules.moveTo(x, 0); rules.lineTo(x, h); rules.stroke(); }
  if (rule != null) { rules.strokeStyle = ink; rules.beginPath(); rules.moveTo(left ? 0 : b, rule); rules.lineTo(left ? a : w, rule); rules.stroke(); }
  for (const l of put) { const to = l.n === day ? today : pen; to.font = font(size, l.n); to.fillStyle = l.n === day ? red : ink; to.fillText(l.is, l.x, l.y); }
  // The end of the month: a leaf, as printers close a text.
  if (day === days) { const s = Math.min(size * .8, 150 * u), l = put[put.length - 1], x = l.x + l.w * size + size * .16; if (x + s < b - 8 * u) { today.font = `400 ${s}px ${face}`; today.fillText('❧', x, l.y); } }
}
