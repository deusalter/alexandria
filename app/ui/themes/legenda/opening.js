// Where a chapter begins, Legenda sharpens the pencils: the title throws a shadow hatched in the colour its book has on the shelf, and
// the first letter is left white in a field of the same.
import { A, scale } from '../../js/theme-kit.js';
import { face, lay, rng, sheet, spare, write } from '../../js/opening.js';
import { genusOf } from './theme.js';

export function opening(el, ctx) {
  const { lines } = ctx.title; if (!lines.length) return;
  const u = scale, r = rng(ctx.seed), css = getComputedStyle(el), work = ctx.work || A.manuscripts.find((m) => m.id === ctx.seed.split('/')[0]) || { id: 'ms-', kind: 'novel' }, name = /--[\w-]+/.exec(genusOf(work).col)?.[0], colour = css.getPropertyValue(name).trim() || css.getPropertyValue('--accent').trim(), leaf = css.getPropertyValue('--leaf').trim(), I = ctx.initial;
  const L = -30 * u, R = Math.max(ctx.head.w, ...lines.map((l) => l.x + l.w)) + 50 * u, H = Math.max(ctx.head.h, I ? I.y + I.h + 14 * u : 0) + 10 * u, W = R - L, g = sheet(el, 'lg-pencil', L, 0, W, H);
  /** Strokes of a coloured pencil across a field: never quite even, never quite of one length, and the grain of the paper shows. */
  const hatch = (p, [a, b, c, d], lean, step, width, alpha, over = 0) => {
    const dx = Math.cos(lean), dy = Math.sin(lean), cx = (a + c) / 2, cy = (b + d) / 2, reach = Math.hypot(c - a, d - b) / 2, clip = (x, y) => { let t0 = -reach, t1 = reach; for (const [o, k, lo, hi] of [[x, dx, a, c], [y, dy, b, d]]) { if (Math.abs(k) < 1e-6) { if (o < lo || o > hi) return null; continue; } let s = (lo - o) / k, e = (hi - o) / k; if (s > e) [s, e] = [e, s]; t0 = Math.max(t0, s); t1 = Math.min(t1, e); } return t1 > t0 ? [t0, t1] : null; };
    p.strokeStyle = colour; p.lineCap = 'round'; for (let s = -reach; s < reach; s += step * (.8 + r() * .4)) { const x = cx - dy * s, y = cy + dx * s, t = clip(x, y); if (!t) continue; const e0 = t[0] - (r() - .25) * over, e1 = t[1] + (r() - .25) * over, bow = (r() - .5) * 2.4 * u; p.globalAlpha = alpha * (.72 + r() * .5); p.lineWidth = width * (.8 + r() * .45); p.beginPath(); p.moveTo(x + dx * e0, y + dy * e0); p.quadraticCurveTo(x + dx * (e0 + e1) / 2 - dy * bow, y + dy * (e0 + e1) / 2 + dx * bow, x + dx * e1, y + dy * e1); p.stroke(); } p.globalAlpha = 1;
  };
  const grain = (p, [a, b, c, d]) => { p.save(); p.globalCompositeOperation = 'destination-out'; const n = (c - a) * (d - b) / (u * u) * .16; for (let i = 0; i < n; i++) { p.globalAlpha = .25 + r() * .5; p.fillRect(a + r() * (c - a), b + r() * (d - b), (.5 + r()) * u, (.5 + r()) * u); } p.restore(); };

  // ---------- the shadow of the title ----------
  const top = lines[0].y - 8 * u, foot = lines.at(-1).y + lines.at(-1).h + 26 * u, deep = Math.min(13 * u, Math.max(5 * u, lines[0].used * .085)), shape = spare(L, 0, W, H), field = [L, top, R, foot]; shape.fillStyle = '#000'; for (let t = 1.6 * u; t <= deep; t += .8 * u) write(shape, ctx, 'fillText', t * 1.05, t);
  shape.globalCompositeOperation = 'destination-out'; write(shape, ctx); shape.lineWidth = 1.6 * u; write(shape, ctx, 'strokeText'); const shade = spare(L, 0, W, H); hatch(shade, field, -1.02, 2.7 * u, 1.9 * u, .8); hatch(shade, field, -1.16, 5 * u, 1.7 * u, .4); grain(shade, field); lay(shade, shape, 'destination-in'); lay(g, shade);

  // ---------- the first letter ----------
  if (!I) return; const w = I.w - 11 * u, x = I.x, y = I.y + 5 * u, hi = I.h - 7 * u, block = [x, y, x + w, y + hi], f = spare(L, 0, W, H); hatch(f, block, -.86, 2.5 * u, 2.5 * u, .78, 7 * u); hatch(f, block, -1.08, 4.2 * u, 2 * u, .5, 6 * u); hatch(f, [x, y + hi * .45, x + w, y + hi], -.62, 3.6 * u, 2 * u, .5, 4 * u); grain(f, [x - 8 * u, y - 8 * u, x + w + 8 * u, y + hi + 8 * u]);
  g.font = face(ctx, 100); g.letterSpacing = '0px'; const m = g.measureText(I.letter), gw = m.actualBoundingBoxLeft + m.actualBoundingBoxRight, gh = m.actualBoundingBoxAscent + m.actualBoundingBoxDescent, px = 100 * Math.min(w * .8 / gw, hi * .8 / gh), set = (p, how) => { p.font = face(ctx, px); const n = p.measureText(I.letter); p[how](I.letter, x + w / 2 - (n.actualBoundingBoxRight - n.actualBoundingBoxLeft) / 2, y + hi / 2 + (n.actualBoundingBoxAscent - n.actualBoundingBoxDescent) / 2); };
  f.globalCompositeOperation = 'destination-out'; f.fillStyle = '#000'; set(f, 'fillText'); lay(g, f); g.strokeStyle = colour; g.globalAlpha = .8; g.lineWidth = 1.2 * u; set(g, 'strokeText'); g.globalAlpha = 1; el.closest('.text-head')?.classList.add('own-letter');
}
