// Where a chapter begins, Tacet sets the title as music: every line of it stands on a staff that runs across the page, one phrase under
// one slur. The staff beside the large letter has five lines, and each goes on as a line of the text.
import { scale } from '../../js/theme-kit.js';
import { heights, sheet } from '../../js/opening.js';

export function opening(el, ctx) {
  const { lines } = ctx.title; if (!lines.length) return;
  const u = scale, night = ctx.light === 'night', ink = night ? '227,223,211' : '18,20,25', I = ctx.initial, L = -ctx.room.left, R = ctx.surface === 'settings' ? Math.min(ctx.room.right, ctx.head.w - 134 * u) : ctx.room.right, H = Math.max(ctx.text?.y ?? 0, ctx.head.h, I ? I.y + I.h : 0);
  if (R <= L + 40 * u) return;
  const g = sheet(el, 't-staff', L, 0, R - L, H), staves = lines.map((l) => { const x = heights(g, ctx, l).x, mid = l.base - x / 2; return { mid, gap: x / 2 * .98, l }; });
  // One gap for all of them, as in a printed part, and none reaches into the next.
  const gap = Math.min(...staves.map((s) => s.gap), ...staves.slice(1).map((s, i) => (s.mid - staves[i].mid) / 5)), at = (s, k) => s.mid + (k - 2) * gap, start = Math.max(L + 10 * u, -30 * u), end = Math.min(R - 12 * u, Math.max(...lines.map((l) => l.x + l.w)) + 40 * u);
  const rule = (y, a, w) => { const fade = g.createLinearGradient(L, 0, R, 0), q = (x) => Math.min(1, Math.max(0, (x - L) / (R - L))); fade.addColorStop(0, `rgba(${ink},0)`); fade.addColorStop(q(start - 1), `rgba(${ink},${a * .34})`); fade.addColorStop(q(start), `rgba(${ink},${a})`); fade.addColorStop(q(end), `rgba(${ink},${a})`); fade.addColorStop(q(end + 1), `rgba(${ink},${a * .34})`); fade.addColorStop(1, `rgba(${ink},${ctx.turned ? a * .34 : 0})`); g.fillStyle = fade; g.fillRect(L, y - w / 2, R - L, w); };
  for (const s of staves) for (let k = 0; k < 5; k++) rule(at(s, k), night ? .55 : .5, 1 * u);
  g.fillStyle = `rgb(${ink})`; const bar = (x, w, a, b) => g.fillRect(x, a, w, b - a), top = at(staves[0], 0) - .5 * u, foot = at(staves.at(-1), 4) + .5 * u;
  // The systems of a title of several lines are held together, and the last ends it.
  const free = start < Math.min(...lines.map((l) => l.x)) - 8 * u; if (free) bar(start, 1.4 * u, top, foot); if (free && start - 13 * u > L) { const x = start - 9 * u; bar(x, 4.6 * u, top - 3 * u, foot + 3 * u); for (const [y, d] of [[top - 3 * u, -1], [foot + 3 * u, 1]]) { g.beginPath(); g.moveTo(x, y); g.quadraticCurveTo(x + 4 * u, y + d * 1 * u, x + 15 * u, y + d * 9 * u); g.quadraticCurveTo(x + 8 * u, y - d * .5 * u, x + 4.6 * u, y - d * 5 * u); g.lineTo(x, y - d * 5 * u); g.fill(); } }
  staves.forEach((s, i) => { const a = at(s, 0) - .5 * u, b = at(s, 4) + .5 * u; if (i === staves.length - 1) { bar(end - 5 * u, 5 * u, a, b); bar(end - 10.5 * u, 1.4 * u, a, b); } else bar(end - 1.4 * u, 1.4 * u, a, b); });
  // The slur: from the first letter of a line to its last, thick in the middle.
  for (const s of staves.slice(0, 1)) { const { l } = s, b = l.x + l.w * .97, edge = ctx.label ? ctx.label.x + ctx.label.w + 12 * u : 0, over = b - edge < l.w * .55, a = Math.max(l.x + l.w * .03, over ? 0 : edge), w = b - a, y = over ? ctx.label.y - 2 * u : Math.min(at(s, 0), l.base - heights(g, ctx, l).cap) - 9 * u, up = Math.min(46 * u, w * .1 + 8 * u, y - 4 * u), t = 5.4 * u; if (up < 8 * u) continue; g.beginPath(); g.moveTo(a, y); g.bezierCurveTo(a + w * .2, y - up * 1.3, b - w * .2, y - up * 1.3, b, y); g.bezierCurveTo(b - w * .2, y - up * 1.3 + t * 1.33, a + w * .2, y - up * 1.3 + t * 1.33, a, y); g.fill(); }
  if (I) for (let k = 0; k < I.n; k++) { const y = Math.round((I.y + ctx.line * (k + .64)) * 2) / 2; g.fillStyle = `rgba(${ink},${night ? .5 : .46})`; g.fillRect(I.x, y - .5 * u, I.w - 7 * u, 1 * u); }
}
