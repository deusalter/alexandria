// Where a chapter begins, Paper Engine opens the instrument: a graduated half circle stands over the title, ruled as far up as this
// chapter lies in the book, with a red ray at it. The first letter is constructed with ruler and compasses.
import { scale } from '../../js/theme-kit.js';
import { face, sheet } from '../../js/opening.js';

export function opening(el, ctx) {
  const { lines } = ctx.title; if (!lines.length) return;
  const u = scale, night = ctx.light === 'night', ink = night ? '216,209,192' : '26,25,22', red = night ? '#E36A52' : '#B32A1C', blue = night ? '134,173,226' : '39,82,143', I = ctx.initial;
  const L = -ctx.room.left, R = ctx.room.right, floor = Math.round((ctx.text?.y ?? ctx.head.h) - 22 * u), H = Math.max(floor + 14 * u, I ? I.y + I.h + 18 * u : 0), g = sheet(el, 'en-arc', L, 0, R - L, H), arc = (x, y, r, a, b) => { g.beginPath(); g.arc(x, y, r, a, b); g.stroke(); };
  const cx = ctx.head.w / 2, q = Math.min(floor - 12 * u, cx - L - 26 * u, R - cx - 26 * u), P = Math.PI, on = (r, a) => [cx + Math.cos(a) * r, floor + Math.sin(a) * r], line = (a, r1, r2) => { g.moveTo(...on(r1, a)); g.lineTo(...on(r2, a)); };
  // Where a page is too narrow for the arc to go round the title, the scale lies straight above it.
  const high = (ctx.label ?? lines[0]).y, around = Math.hypot(Math.max(...lines.map((l) => Math.max(cx - l.x, l.x + l.w - cx))), floor - high) + 10 * u;
  if (q < around && high > 40 * u) {
    const w = ctx.head.w, y = high - 22 * u, at = w * (ctx.part?.of > 1 ? ctx.part.n / (ctx.part.of - 1) : 1), k = w / 180; g.save(); g.beginPath(); g.rect(0, y - 16 * u, at, 16 * u); g.clip(); g.strokeStyle = `rgba(${blue},.72)`; g.lineWidth = .9 * u; g.beginPath(); for (let b = 2; b < 16; b += 3) { g.moveTo(0, y - b * u); g.lineTo(w, y - b * u); } g.stroke(); g.restore();
    g.strokeStyle = `rgba(${ink},.82)`; for (const [step, len, wide] of [[1, 6, .6], [5, 10, .8], [10, 16, 1.1]]) { g.lineWidth = wide * u; g.beginPath(); for (let d = 0; d <= 180; d += step) { if (step === 1 && d % 5 === 0 || step === 5 && d % 10 === 0) continue; g.moveTo(d * k, y); g.lineTo(d * k, y - len * u); } g.stroke(); } g.lineWidth = 1.4 * u; g.beginPath(); g.moveTo(0, y); g.lineTo(w, y); g.stroke();
    const x = Math.min(w - 1 * u, Math.max(1 * u, at)); g.strokeStyle = g.fillStyle = red; g.beginPath(); g.moveTo(x, y + 5 * u); g.lineTo(x, y - 20 * u); g.stroke(); g.beginPath(); g.moveTo(x, y - 16 * u); g.lineTo(x - 4.4 * u, y - 25 * u); g.lineTo(x + 4.4 * u, y - 25 * u); g.fill();
  } else if (q > 90 * u) {
    const part = ctx.part?.of > 1 ? Math.max(.004, ctx.part.n / (ctx.part.of - 1)) : 1, there = P + P * part, inner = q - 30 * u, soft = q - 74 * u;
    // Ruled as far as the book has come: azure, in the old way of printing a colour with lines.
    g.save(); g.beginPath(); g.moveTo(...on(inner, P)); g.arc(cx, floor, q - 14 * u, P, there); g.arc(cx, floor, inner, there, P, true); g.closePath(); g.clip(); g.strokeStyle = `rgba(${blue},.72)`; g.lineWidth = .9 * u; g.beginPath(); for (let y = floor - 2 * u; y > floor - q; y -= 3 * u) { g.moveTo(cx - q, y); g.lineTo(cx + q, y); } g.stroke(); g.restore();
    g.strokeStyle = `rgba(${ink},.82)`; g.lineWidth = 1.5 * u; arc(cx, floor, q, P, 2 * P); g.lineWidth = .8 * u; arc(cx, floor, q - 14 * u, P, 2 * P); arc(cx, floor, inner, P, 2 * P);
    for (const [step, len, w] of [[1, 6, .6], [5, 10, .8], [10, 14, 1.1]]) { g.lineWidth = w * u; g.beginPath(); for (let d = 0; d <= 180; d += step) { if (step === 1 && d % 5 === 0 || step === 5 && d % 10 === 0) continue; line(P + d * P / 180, q, q - len * u); } g.stroke(); }
    // The plate's own lines, fine enough to read over.
    g.strokeStyle = `rgba(${ink},${night ? .3 : .26})`; g.lineWidth = .7 * u; g.beginPath(); for (let d = 0; d <= 180; d += 15) line(P + d * P / 180, 26 * u, inner); g.stroke(); if (soft > 40 * u) { arc(cx, floor, soft, P, 2 * P); g.setLineDash([5 * u, 4 * u]); arc(cx, floor, soft * .62, P, 2 * P); g.setLineDash([]); }
    g.strokeStyle = `rgba(${ink},.82)`; g.lineWidth = 1.2 * u; g.beginPath(); g.moveTo(cx - q - 16 * u, floor); g.lineTo(cx + q + 16 * u, floor); g.stroke();
    // The rule that points to the place.
    const [px, py] = on(q + 9 * u, there), ax = Math.cos(there), ay = Math.sin(there); g.strokeStyle = g.fillStyle = red; g.lineWidth = 1.4 * u; g.beginPath(); g.moveTo(...on(inner - 4 * u, there)); g.lineTo(px, py); g.stroke(); g.beginPath(); g.moveTo(px + ax * 9 * u, py + ay * 9 * u); g.lineTo(px - ay * 4.4 * u, py + ax * 4.4 * u); g.lineTo(px + ay * 4.4 * u, py - ax * 4.4 * u); g.fill();
  }
  if (!I) return;
  const w = I.w - 9 * u, s = Math.min(w, I.h - 8 * u), x = I.x + w / 2, y = I.y + I.h / 2 + 1 * u, a = w / 2, b = I.h / 2 - 3 * u; g.save(); g.beginPath(); g.rect(I.x - 40 * u, I.y - 8 * u, I.w + 36 * u, I.h + 16 * u); g.clip(); g.strokeStyle = `rgba(${ink},${night ? .42 : .38})`; g.lineWidth = .7 * u;
  g.strokeRect(x - a, y - b, 2 * a, 2 * b); g.beginPath(); g.moveTo(x - a, y - b); g.lineTo(x + a, y + b); g.moveTo(x + a, y - b); g.lineTo(x - a, y + b); for (const [dx, dy] of [[1, 0], [0, 1]]) { g.moveTo(x - dx * (a + 9 * u), y - dy * (b + 7 * u)); g.lineTo(x + dx * (a + 9 * u), y + dy * (b + 7 * u)); } g.stroke(); arc(x, y, s / 2, 0, 7); arc(x, y, Math.hypot(a, b), 0, 7); for (const [i, j] of [[-1, -1], [1, 1], [1, -1], [-1, 1]]) arc(x + i * a, y + j * b, s * .36, 0, 7); g.restore();
}
