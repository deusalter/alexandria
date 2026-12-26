// Where a chapter begins, Lucubration lights the lamp: it stands behind the title, engraved as light was engraved, in rays that no two
// lengths repeat, and what they reach grows warm.
import { scale } from '../../js/theme-kit.js';
import { fade, rng, sheet } from '../../js/opening.js';

export function opening(el, ctx) {
  const { lines } = ctx.title; if (!lines.length) return;
  const u = scale, night = ctx.light === 'night', r = rng(ctx.seed), L = -ctx.room.left, R = ctx.room.right, I = ctx.initial, H = Math.round(Math.max(ctx.text?.y ?? ctx.head.h, 80)), g = sheet(el, 'lu-lamp', L, 0, R - L, H);
  const last = lines.at(-1), cx = last.x + Math.min(last.w, ctx.head.w) * (.3 + r() * .4), cy = (lines[0].y + last.y + last.h) / 2, far = Math.max(R - cx, cx - L) * .96, ember = night ? '233,169,91' : '124,61,16', pale = night ? '255,226,176' : '92,44,10';
  const pool = g.createRadialGradient(cx, cy, 0, cx, cy, far * .8); for (const [at, a] of [[0, .3], [.16, .19], [.42, .075], [.75, .02], [1, 0]]) pool.addColorStop(at, `rgba(${ember},${a * (night ? 1 : .62)})`); g.fillStyle = pool; g.fillRect(L, 0, R - L, H);
  // The rays, cut one by one: longer and shorter in waves, each swelling and running out to nothing.
  const n = 420, waves = Array.from({ length: 5 }, (_, i) => [3 + i * 4 + Math.floor(r() * 3), r() * 6.283, 1 / (1 + i * .7)]), near = 34 * u;
  for (let i = 0; i < n; i++) {
    const a = (i + (r() - .5) * .5) * 6.283 / n; let long = 0; for (const [k, p, w] of waves) long += w * Math.sin(a * k + p); const len = far * (.5 + .075 * long) * (.72 + r() * .4), from = near * (1 + r() * .9) + (i % 3) * 16 * u, c = Math.cos(a), s = Math.sin(a), t = (i % 3 ? .62 : 1.05) * u; if (len < from + 12 * u) continue;
    const m = from + (len - from) * .24, ray = g.createLinearGradient(cx + c * from, cy + s * from, cx + c * len, cy + s * len); ray.addColorStop(0, `rgba(${pale},${night ? .5 : .5})`); ray.addColorStop(.35, `rgba(${ember},${night ? .34 : .36})`); ray.addColorStop(1, `rgba(${ember},0)`); g.fillStyle = ray; g.beginPath(); g.moveTo(cx + c * from, cy + s * from); g.lineTo(cx + c * m - s * t, cy + s * m + c * t); g.lineTo(cx + c * len, cy + s * len); g.lineTo(cx + c * m + s * t, cy + s * m - c * t); g.fill();
  }
  // What flies around a lamp.
  for (let i = 0; i < 46; i++) { const a = r() * 6.283, d = near + r() ** .7 * far * .6; g.fillStyle = `rgba(${pale},${(.2 + r() * .55) * (1 - d / far)})`; g.beginPath(); g.arc(cx + Math.cos(a) * d, cy + Math.sin(a) * d * .7, (.5 + r() * .9) * u, 0, 6.283); g.fill(); }
  g.globalCompositeOperation = 'destination-out'; const end = g.createLinearGradient(0, H - 70 * u, 0, H); end.addColorStop(0, 'rgba(0,0,0,0)'); end.addColorStop(1, '#000'); g.fillStyle = end; g.fillRect(L, H - 70 * u, R - L, 71 * u); const head = g.createLinearGradient(0, 0, 0, 40 * u); head.addColorStop(0, '#000'); head.addColorStop(1, 'rgba(0,0,0,0)'); g.fillStyle = head; g.fillRect(L, 0, R - L, 40 * u); fade(g, ctx, L, R - L, H, 70 * u);
  // The first letter has a spark of it, which has gone out before it comes to an edge.
  if (!I) return; const wide = I.w * .46 + (ctx.turned ? 0 : 30 * u), high = I.h * .5 + 20 * u, x = I.x + I.w * .46, y = I.y + I.h * .5, k = sheet(el, 'lu-spark', x - wide, y - high, wide * 2, high * 2); k.translate(x, y); k.scale(wide / high, 1);
  const glow = k.createRadialGradient(0, 0, 0, 0, 0, high); for (const [at, a] of [[0, 1], [.3, .74], [.6, .3], [.82, .08], [1, 0]]) glow.addColorStop(at, `rgba(${ember},${a * (night ? .36 : .21)})`); k.fillStyle = glow; k.fillRect(-high, -high, high * 2, high * 2);
}
