// Where a chapter begins, Glossa lays out the page it is named for: the title stands in the middle, and round it, in rings that lock
// into one another, stand words in small type. They are the chapter's own, from its first on, so nothing is said that is not there.
import { scale } from '../../js/theme-kit.js';
import { rng, sheet } from '../../js/opening.js';

export function opening(el, ctx) {
  const { lines } = ctx.title, all = (ctx.words?.() || '').slice(0, 14000).split(/\s+/).filter(Boolean); if (!lines.length || all.length < 140) return;   // too few words to go round it
  const u = scale, night = ctx.light === 'night', r = rng(ctx.seed), ink = night ? '207,200,184' : '27,26,23', red = night ? '#E8735A' : '#9E2813', L = -ctx.room.left + 18 * u, R = ctx.room.right - 18 * u, H = Math.max(ctx.head.h, (ctx.text?.y ?? 0) - 10 * u), g = sheet(el, 'gl-rings', L - 18 * u, 0, R - L + 36 * u, H), family = ctx.title.face.fontFamily;
  const x0 = Math.min(...lines.map((l) => l.x)) - 38 * u, x1 = Math.max(...lines.map((l) => l.x + l.w)) + 38 * u, y0 = (ctx.label?.y ?? lines[0].y) - 22 * u, y1 = lines.at(-1).y + lines.at(-1).h + 6 * u, mid = (x0 + x1) / 2;
  let next = 0; // the word that comes next: what one column has not room for goes on in the other
  /** A column, wide above and narrow beside the title. It begins with its first words in red, set heavier. */
  const column = ([a, b, top, foot], [c, d], turn, size, gap, alpha, share) => {
    const last = Math.min(all.length, next + Math.ceil(all.length * share)), plain = `400 ${size}px ${family}`, heavy = `700 ${size}px ${family}`, space = size * .26; let y = top + size, n = 0; g.letterSpacing = '0px';
    for (; y <= foot && next < last; y += gap, n++) {
      const [p, q] = y - size * .2 < turn ? [a, b] : [c, d]; if (q - p < 40 * u) continue; const row = []; let w = 0;
      while (next < last) { const red = !n && row.length < 3; g.font = red ? heavy : plain; const word = all[next], wide = g.measureText(word).width; if (row.length && w + space + wide > q - p) break; w += (row.length ? space : 0) + wide; row.push([word, wide, red]); next++; }
      const full = next < last && row.length > 1, loose = (q - p - w) / (row.length - 1), more = full && loose < size * .55 ? loose : 0; let x = p; for (const [word, wide, first] of row) { g.font = first ? heavy : plain; g.fillStyle = first ? red : `rgba(${ink},${alpha})`; g.fillText(word, x, y); x += wide + space + more; }
    }
  };
  const gut = 18 * u, wide = Math.min(126 * u, (Math.min(x0 - L, R - x1) - gut) * .56), above = Math.min(66 * u, y0 - 12 * u), ring = Math.max(0, y0 - gut * .6 - above);
  if (wide > 64 * u) {
    // The first ring: one voice from the left and over the title, the other from the right and round it.
    const cut = mid + (r() - .5) * (x1 - x0) * .24; column([x0 - wide, cut - gut / 2, ring, y1], [x0 - wide, x0], y0 - gut * .6, 8 * u, 9.8 * u, .74, .32); column([cut + gut / 2, x1 + wide, ring, y1], [x1, x1 + wide], y0 - gut * .6, 8 * u, 9.8 * u, .74, .32);
    // The second, smaller and farther out, on both sides of the page.
    const far = 96 * u, left = all.length - next > 160 ? 1 : 0, l1 = x0 - gut - wide, r0 = x1 + gut + wide; if (left && l1 - L > 60 * u) column([Math.max(L, l1 - far), l1, ring + 92 * u, y1 + 6 * u], [Math.max(L, l1 - far), l1], H, 6.2 * u, 7.4 * u, .52, .18); if (left && R - r0 > 60 * u) column([r0, Math.min(R, r0 + far), ring + 34 * u, y1 - 30 * u], [r0, Math.min(R, r0 + far)], H, 6.2 * u, 7.4 * u, .52, .18);
  } else if (above > 24 * u) { const w = ctx.head.w; column([0, w / 2 - gut / 2, ring, y0 - gut * .6], [0, 0], H, 8 * u, 9.8 * u, .74, .5); column([w / 2 + gut / 2, w, ring, y0 - gut * .6], [0, 0], H, 8 * u, 9.8 * u, .74, .5); }
}
