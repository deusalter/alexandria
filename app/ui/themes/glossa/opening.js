// Where a chapter begins, Glossa lays out the page it is named for: the title stands in the middle, and round it, in two rings that lock
// into one another, the place where commentary stands. Only its lines are there; nobody has said anything yet.
import { scale } from '../../js/theme-kit.js';
import { rng, sheet } from '../../js/opening.js';

export function opening(el, ctx) {
  const { lines } = ctx.title; if (!lines.length) return;
  const u = scale, night = ctx.light === 'night', r = rng(ctx.seed), ink = night ? '207,200,184' : '27,26,23', red = night ? '#E8735A' : '#9E2813', L = -ctx.room.left + 18 * u, R = ctx.room.right - 18 * u, H = Math.max(ctx.head.h, (ctx.text?.y ?? 0) - 10 * u), g = sheet(el, 'gl-rings', L - 18 * u, 0, R - L + 36 * u, H);
  const x0 = Math.min(...lines.map((l) => l.x)) - 34 * u, x1 = Math.max(...lines.map((l) => l.x + l.w)) + 34 * u, y0 = lines[0].y - (ctx.title.above || 34 * u), y1 = lines.at(-1).y + lines.at(-1).h + 12 * u, mid = (x0 + x1) / 2;
  /** Lines of a commentary in a column that is wide above and narrow beside the title: they begin with a word set heavier. */
  const column = ([a, b, top, foot], [c, d], turn, gap, w, alpha, begin) => {
    let first = true, y = top + gap, n = 0; const all = Math.floor((foot - top) / gap); if (b - a < 16 * u && d - c < 16 * u) return;
    for (; y <= foot; y += gap, n++) { const [p, q] = y < turn ? [a, b] : [c, d]; if (q - p < 14 * u) continue; let e = q; if (n === all - 1) e = p + (q - p) * (.3 + r() * .4); else if (r() < .055) e = p + (q - p) * (.5 + r() * .4);
      g.fillStyle = `rgba(${ink},${alpha})`; let x = p; if (first) { first = false; const word = Math.min((q - p) * .34, begin); g.fillStyle = red; g.fillRect(x, y - w * 1.6, word, w * 3.2); x += word + 5 * u; g.fillStyle = `rgba(${ink},${alpha})`; }
      // Words, not rules: each line is parted as writing is.
      while (x < e) { const word = Math.min(e - x, (9 + r() * r() * 46) * u); g.fillRect(x, y - w / 2, word, w); x += word + 3.4 * u; } }
  };
  const inner = 62 * u, gut = 15 * u, wide = Math.min(118 * u, (Math.min(x0 - L, R - x1) - gut) * .5), above = Math.min(inner, y0 - 12 * u), ring = Math.max(0, y0 - gut - above), foot = y1 - 4 * u;
  if (wide > 26 * u) {
    // The first ring: one voice from the left and over the title, the other from the right and round it.
    const cut = mid + (r() - .5) * (x1 - x0) * .3; column([x0 - gut - wide, cut - gut / 2, ring, foot], [x0 - gut - wide, x0 - gut], y0 - gut, 7.2 * u, 1.5 * u, .56, 44 * u); column([cut + gut / 2, x1 + gut + wide, ring, foot], [x1 + gut, x1 + gut + wide], y0 - gut, 7.2 * u, 1.5 * u, .56, 44 * u);
    // The second, smaller and farther out, on both sides of the page.
    const far = 86 * u, l1 = x0 - 2 * gut - wide, r0 = x1 + 2 * gut + wide; if (l1 - L > 30 * u) column([Math.max(L, l1 - far), l1, ring + 22 * u, foot - 18 * u], [Math.max(L, l1 - far), l1], H, 5 * u, .95 * u, .4, 24 * u); if (R - r0 > 30 * u) column([r0, Math.min(R, r0 + far), ring + 44 * u, foot], [r0, Math.min(R, r0 + far)], H, 5 * u, .95 * u, .4, 24 * u);
  } else if (above > 24 * u) { column([0, ctx.head.w * .48, ring, y0 - gut], [0, ctx.head.w * .48], H, 7.2 * u, 1.5 * u, .56, 40 * u); column([ctx.head.w * .52, ctx.head.w, ring, y0 - gut], [ctx.head.w * .52, ctx.head.w], H, 7.2 * u, 1.5 * u, .56, 40 * u); }
}
