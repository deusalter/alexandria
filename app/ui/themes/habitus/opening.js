// Where a chapter begins, Habitus lays the specimen of the book beside its title, the one it has in the Library, as large as the plate
// allows. The first letter stands on a stippled ground.
import { A, chapterCount, scale } from '../../js/theme-kit.js';
import { rng, sheet } from '../../js/opening.js';
import { manuscript, specimen } from './specimens.js';

export function opening(el, ctx) {
  const { lines } = ctx.title; if (!lines.length) return;
  const u = scale, night = ctx.light === 'night', r = rng(ctx.seed), mine = ctx.work ? null : A.manuscripts.find((m) => m.id === ctx.seed.split('/')[0]), I = ctx.initial;
  const titleLeft = Math.min(...lines.map((l) => l.x)), titleRight = Math.max(...lines.map((l) => l.x + l.w));
  const titleTop = Math.min(lines[0].y, ctx.label ? ctx.label.y : Infinity);
  const titleBot = Math.max(lines.at(-1).y + lines.at(-1).h, ctx.rest ? ctx.rest.y + ctx.rest.h : 0);
  const inSettings = ctx.surface === 'settings';
  const headR = inSettings && el.parentElement ? el.parentElement.getBoundingClientRect() : null;
  const tryBtn = inSettings ? el.closest('.look-lectern')?.querySelector('.look-try') : null;
  const tryR = tryBtn ? tryBtn.getBoundingClientRect() : null;
  const foot = (ctx.text?.y ?? ctx.head.h) - (inSettings ? 4 * u : 16 * u);
  const fullRight = inSettings ? Math.min(ctx.room.right - 6 * u, ctx.head.w) : (ctx.turned ? ctx.room.right - 6 * u : ctx.room.right - 44 * u);
  const gap = inSettings ? 12 * u : 20 * u;
  let topBound = Math.round(inSettings ? 6 * u : 8 * u);
  let rightEdge = fullRight;
  if (inSettings && headR && tryR && tryR.width > 0) {
    const besideRight = Math.min(fullRight, Math.floor(tryR.left - headR.left - 12 * u));
    const besideW = Math.min(foot - topBound, besideRight - (titleRight + gap));
    const belowTop = Math.max(topBound, Math.ceil(tryR.bottom - headR.top + 2 * u));
    const belowW = Math.min(foot - belowTop, fullRight - (titleRight + gap));
    if (belowW > besideW && belowW >= 38 * u) {
      topBound = belowTop;
      rightEdge = fullRight;
    } else {
      rightEdge = besideRight;
    }
  } else if (inSettings) {
    rightEdge = Math.min(ctx.room.right - 8 * u, ctx.head.w - 120 * u);
  }
  const sampleWork = ctx.work || (inSettings && !mine ? { id: ctx.seed || 'look-divine-comedy-1', kind: 'poetry', pages: 420, year: 1320, progress: 0.35 } : null);
  if (sampleWork || mine) {
    // Beside the title where there is clean room; otherwise above it, scaled to fit; never over the letters.
    const availRight = rightEdge - (titleRight + gap), availH = Math.min(foot - topBound, 310 * u);
    const availAbove = titleTop - 14 * u - 6 * u;
    const minSide = inSettings ? 38 * u : 88 * u;
    const minWide = inSettings ? 38 * u : 64 * u;
    let x = 0, y = 0, wide = 0;
    if (availRight >= minSide && availH >= minSide) {
      wide = Math.min(availH, availRight, 310 * u);
      x = titleRight + gap + Math.min((availRight - wide) / 2, 34 * u);
      y = inSettings
        ? Math.max(topBound, Math.min(foot - wide, Math.round(topBound + (foot - topBound - wide) / 2)))
        : Math.max(8 * u, Math.min(foot - wide, (titleTop + titleBot - wide) / 2));
    } else if (availAbove >= 64 * u) {
      const maxW = Math.max(0, rightEdge - Math.max(0, titleLeft));
      const fit = Math.min(availAbove, maxW, 200 * u);
      if (fit >= 64 * u) {
        wide = fit;
        const spanRight = Math.min(rightEdge, Math.max(titleRight, titleLeft + wide));
        x = Math.max(0, Math.min(rightEdge - wide, titleLeft + (spanRight - titleLeft - wide) / 2));
        y = Math.max(6 * u, titleTop - 14 * u - wide);
      }
    }
    if (wide >= minWide) {
      const hold = document.createElement('div');
      hold.className = 'hb-plate';
      Object.assign(hold.style, { left: Math.round(x) + 'px', top: Math.round(y) + 'px', width: Math.round(wide) + 'px', height: Math.round(wide) + 'px' });
      hold.innerHTML = sampleWork ? specimen(sampleWork, { high: Math.round(wide), chapters: chapterCount(sampleWork) }) : manuscript(mine, Math.round(wide));
      el.append(hold);
    }
  }
  if (!I) return; const w = I.w - 10 * u, x = I.x, y = I.y + 5 * u, hi = I.h - 6 * u, g = sheet(el, 'hb-stipple', x - 8 * u, y - 8 * u, w + 16 * u, hi + 16 * u); g.fillStyle = night ? 'rgba(210,206,192,.8)' : 'rgba(29,28,25,.78)';
  // Denser towards one corner, as on a stone; no dot falls on another.
  const cell = 2.5 * u, seen = new Set(); for (let i = 0, n = w * hi / (u * u) * .42; i < n; i++) { const a = r(), b = r(), t = (1 - a) * .45 + b * .55, k = Math.floor(a * w / cell) + ',' + Math.floor(b * hi / cell); if (r() > t ** 1.9 * 1.25 || seen.has(k)) continue; seen.add(k); g.beginPath(); g.arc(x + a * w, y + b * hi, (.45 + t * .55) * u, 0, 6.283); g.fill(); }
}
