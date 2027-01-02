// Where a chapter begins, Selvedge shows what it is made of: a band woven from edge to edge in the colour of the book, the title in
// cross-stitch, one stitch for every square of its letters, and the first letter on a stitched ground of its own.
import { h, scale } from '../../js/theme-kit.js';
import { DYES, dyeOf } from './theme.js';

const EM = 43;   // squares to the em of Jacquard 24
const rng = (seed) => { let a = 7; for (const c of seed) a = Math.imul(a ^ c.charCodeAt(0), 16777619) >>> 0; return () => { a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; };
const mix = (a, b, t) => { const p = (c) => [1, 3, 5].map((i) => parseInt(c.slice(i, i + 2), 16)), x = p(a), y = p(b); return '#' + x.map((v, i) => Math.round(v + (y[i] - v) * t).toString(16).padStart(2, '0')).join(''); };

/** The squares a line of lettering is made of, and where its baseline is among them. */
function squares(text) {
  const c = document.createElement('canvas'), at = `${EM}px "Jacquard 24"`; let g = c.getContext('2d'); g.font = at; g.fontKerning = 'none'; const w = Math.ceil(g.measureText(text).width) + 6;
  c.width = w; c.height = 64; g = c.getContext('2d', { willReadFrequently: true }); g.font = at; g.fontKerning = 'none'; g.fillText(text, 2, 44); const d = g.getImageData(0, 0, w, 64).data, on = [];
  for (let y = 0; y < 64; y++) for (let x = 0; x < w; x++) if (d[(y * w + x) * 4 + 3] > 127) on.push([x - 2, y - 44]);
  return on;
}
/** Unmistakable Roman cross-stitch squares for a single drop capital, sized to fit cleanly inside the stitched frame. */
function initialSquares(ch, maxW, maxH) {
  const c = document.createElement('canvas');
  c.width = Math.max(24, maxW + 16);
  c.height = Math.max(24, maxH + 16);
  const g = c.getContext('2d', { willReadFrequently: true });
  const fontOf = (px) => `700 ${px}px "Vollkorn", "EB Garamond", Georgia, serif`;
  g.font = fontOf(100);
  const m = g.measureText(ch);
  const gw = Math.max(1, (m.actualBoundingBoxLeft || 0) + (m.actualBoundingBoxRight || m.width));
  const gh = Math.max(1, (m.actualBoundingBoxAscent || 70) + (m.actualBoundingBoxDescent || 0));
  const px = Math.max(8, Math.floor(100 * Math.min(maxW / gw, maxH / gh) * 10) / 10);
  g.font = fontOf(px);
  g.textBaseline = 'alphabetic';
  g.fillStyle = '#000';
  g.fillText(ch, 8 + Math.max(0, m.actualBoundingBoxLeft * px / 100), 8 + (m.actualBoundingBoxAscent || 70) * px / 100);
  const d = g.getImageData(0, 0, c.width, c.height).data, on = [];
  for (let y = 0; y < c.height; y++) {
    for (let x = 0; x < c.width; x++) {
      if (d[(y * c.width + x) * 4 + 3] > 110) on.push([x, y]);
    }
  }
  return on.length ? on : squares(ch);
}

/** One stitch: a thread one way, and over it a lighter one the other way. */
function stitch(g, x, y, s, [under, over], r) {
  const p = s * .2, w = s * .46; g.lineWidth = w; g.strokeStyle = under; g.beginPath(); g.moveTo(x + s - p, y + p); g.lineTo(x + p, y + s - p); g.stroke();
  g.strokeStyle = r() < .22 ? mix(over, '#ffffff', .16) : over; g.beginPath(); g.moveTo(x + p, y + p); g.lineTo(x + s - p, y + s - p); g.stroke();
}

export function opening(el, ctx) {
  const { lines } = ctx.title, written = ctx.surface === 'studio'; if (!lines.length) return;   // in the Studio the name is stitched by theme.css, as it is written
  const u = scale, night = ctx.light === 'night', r = rng(ctx.seed), dye = DYES[dyeOf(ctx.work)], sun = DYES.sun, cloth = night ? '#191C26' : '#F3F4F1';
  const tone = (d, a, b) => [d[a], d[b]], deep = night ? tone(dye, 1, 3) : tone(dye, 0, 1), mid = tone(dye, 1, 2), pale = night ? tone(dye, 2, 4) : tone(dye, 2, 3), gold = tone(sun, 2, 3), I = ctx.initial;
  const L = -ctx.room.left, R = ctx.room.right, bottom = Math.max(lines.at(-1).y + lines.at(-1).h + 40 * u, I ? I.y + I.h + 24 * u : 0), W = Math.ceil(R - L), dpr = Math.min(2, devicePixelRatio || 1);
  const c = h('canvas', { class: 'sv-stitched', style: { left: L + 'px', top: '0px', width: W + 'px', height: bottom + 'px' } }); c.width = Math.round(W * dpr); c.height = Math.round(bottom * dpr);
  const g = c.getContext('2d', { willReadFrequently: true }); g.setTransform(dpr, 0, 0, dpr, -L * dpr, 0); g.lineCap = 'round';

  // ---------- the band ----------
  // Lozenges within lozenges, no two books the same: which thread is lifted depends only on how far a square lies from the middle of one.
  const top = lines[0].y, limit = ctx.label ? Math.min(top, ctx.label.y) : top, baseQ = Math.max(2, Math.round((ctx.turned ? 3 : 4) * u)), avail = limit - 16 * u;
  let q = baseQ, rows = 17;
  if (avail < rows * q) {
    q = Math.max(2, Math.floor(avail / rows));
    if (avail < rows * q) rows = Math.max(7, Math.floor(avail / q) | 1);
  }
  const half = 9 + Math.floor(r() * 4) * 2, bandH = rows * q, y0 = Math.round(Math.max(4 * u, Math.min(limit - 10 * u - bandH, Math.max(18 * u, (limit - 34 * u - bandH) * .42)))), threads = [deep, pale, gold, mid, deep, pale], rings = Array.from({ length: 7 }, () => Math.floor(r() * threads.length)).flatMap((t) => [t, t]), cross = r() < .5;
  const bandRight = ctx.surface === 'settings' ? Math.min(R, ctx.head.w - 134 * u) : R;
  if (avail >= 14 * u && y0 + bandH <= limit - 6 * u && bandRight > L + 24 * u) {
    g.fillStyle = dye[night ? 0 : 1]; g.fillRect(L, y0, bandRight - L, bandH);
    const mid0 = Math.floor(rows / 2), from = Math.floor(L / q), to = Math.ceil(bandRight / q);
    for (let i = from; i < to; i++) for (let k = 0; k < rows; k++) {
      const x = ((i % (2 * half)) + 2 * half) % (2 * half) - half, y = k - mid0, d = Math.abs(x) + Math.abs(y), e = (half - Math.abs(x)) + Math.abs(y); let t;
      if (k === 0 || k === rows - 1) t = gold; else if (k === 1 || k === rows - 2) t = deep; else if (e < 4) t = e === 0 ? gold : e === 2 || (cross && e === 1) ? pale : deep; else t = threads[rings[d % rings.length]];
      // Tablet-woven: the threads of one row lean one way, those of the next the other.
      const X = i * q, Y = y0 + k * q, lean = i % 2 ? 1 : -1; g.strokeStyle = t[r() < .1 ? 0 : 1]; g.lineWidth = q * .62; g.beginPath(); g.moveTo(X + q / 2 - lean * q * .2, Y + q * .12); g.lineTo(X + q / 2 + lean * q * .2, Y + q * .88); g.stroke();
    }
    // Its light: rounded a little, as cloth over a cord.
    const shade = g.createLinearGradient(0, y0, 0, y0 + bandH); for (const [at, a] of [[0, .3], [.2, 0], [.42, 0], [.8, .06], [1, .34]]) shade.addColorStop(at, `rgba(10,12,30,${a})`); g.fillStyle = shade; g.fillRect(L, y0, bandRight - L, bandH);
  }

  // ---------- the title ----------
  const probe = document.createElement('canvas').getContext('2d'); probe.font = `${EM}px "Jacquard 24"`; probe.fontKerning = 'none'; const face = probe.measureText('x');
  if (!written) for (const l of lines) { const s = l.w / probe.measureText(l.text).width, base = l.y + l.h * face.fontBoundingBoxAscent / (face.fontBoundingBoxAscent + face.fontBoundingBoxDescent); for (const [x, y] of squares(l.text)) stitch(g, l.x + x * s, base + y * s, s, night ? pale : deep, r); }

  // ---------- the first letter ----------
  if (I) {
    const n = Math.round(I.h / (4.7 * u)), z = (I.h - 2 * u) / n, across = Math.max(20, Math.round((I.w - 9 * u) / z));
    const letter = initialSquares(I.letter, Math.max(10, across - 6), Math.max(10, n - 6));
    const xs = letter.map((p) => p[0]), ys = letter.map((p) => p[1]), lw = Math.max(...xs) - Math.min(...xs) + 1, lh = Math.max(...ys) - Math.min(...ys) + 1;
    const ox = Math.round((across - lw) / 2) - Math.min(...xs), oy = Math.round((n - lh) / 2) - Math.min(...ys), has = new Set(letter.map(([x, y]) => (x + ox) + ',' + (y + oy))), Y = I.y + 3 * u;
    g.fillStyle = dye[0]; g.fillRect(I.x, Y, across * z, n * z);
    for (let y = 0; y < n; y++) for (let x = 0; x < across; x++) {
      const edge = Math.min(x, y, across - 1 - x, n - 1 - y), t = has.has(x + ',' + y) ? ['#C46F00', '#F7B23B'] : edge === 0 ? deep : edge === 1 ? ((x + y) % 2 ? gold : deep) : (x * 7 + y * 13) % 11 === 0 && edge > 2 ? mid : [dye[0], dye[1]];
      stitch(g, I.x + x * z, Y + y * z, z, t, r);
    }
  }
  el.append(c); el.closest('.text-head')?.classList.add('stitched'); if (I) ctx.letter('own-letter');
}
