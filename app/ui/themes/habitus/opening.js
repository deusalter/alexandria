// Where a chapter begins, Habitus lays the specimen of the book beside its title, the one it has in the Library, as large as the plate
// allows. The first letter stands on a stippled ground.
import { A, chapterCount, scale } from '../../js/theme-kit.js';
import { rng, sheet } from '../../js/opening.js';
import { manuscript, specimen } from './specimens.js';

export function opening(el, ctx) {
  const { lines } = ctx.title; if (!lines.length) return;
  const u = scale, night = ctx.light === 'night', r = rng(ctx.seed), mine = ctx.work ? null : A.manuscripts.find((m) => m.id === ctx.seed.split('/')[0]), I = ctx.initial;
  const foot = (ctx.text?.y ?? ctx.head.h) - 24 * u, end = Math.max(...lines.map((l) => l.x + l.w)), free = ctx.room.right - 88 * u - end, size = Math.min(foot - 14 * u, 330 * u), beside = free > 150 * u;
  if (ctx.work || mine) {
    // Beside the title where there is room for it; otherwise behind its end, pale.
    const wide = beside ? Math.min(size, free) : Math.min(size, ctx.head.w * .6), x = beside ? end + Math.min((free - wide) / 2, 40 * u) + 26 * u : ctx.head.w - wide * .8, hold = document.createElement('div'); hold.className = 'hb-plate' + (beside ? '' : ' pale'); Object.assign(hold.style, { left: x + 'px', top: foot - (size + wide) / 2 + 'px', width: wide + 'px', height: wide + 'px' });
    hold.innerHTML = ctx.work ? specimen(ctx.work, { high: Math.round(wide), chapters: chapterCount(ctx.work) }) : manuscript(mine, Math.round(wide)); el.append(hold);
  }
  if (!I) return; const w = I.w - 10 * u, x = I.x, y = I.y + 5 * u, hi = I.h - 6 * u, g = sheet(el, 'hb-stipple', x - 8 * u, y - 8 * u, w + 16 * u, hi + 16 * u); g.fillStyle = night ? 'rgba(210,206,192,.8)' : 'rgba(29,28,25,.78)';
  // Denser towards one corner, as on a stone; no dot falls on another.
  const cell = 2.5 * u, seen = new Set(); for (let i = 0, n = w * hi / (u * u) * .42; i < n; i++) { const a = r(), b = r(), t = (1 - a) * .45 + b * .55, k = Math.floor(a * w / cell) + ',' + Math.floor(b * hi / cell); if (r() > t ** 1.9 * 1.25 || seen.has(k)) continue; seen.add(k); g.beginPath(); g.arc(x + a * w, y + b * hi, (.45 + t * .55) * u, 0, 6.283); g.fill(); }
}
