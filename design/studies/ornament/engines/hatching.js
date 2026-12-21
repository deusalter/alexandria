// hatching.js — a lit form rendered as burin work: lines that follow the surface, swell into shadow,
// cross where it deepens, and break at the light. Also: any series turned on a lathe.
// draw(target, { form, series?, turns?, folds? }, options)     exported `shade()` hatches any height field.
import { pen, opts, rng, hash, TAU, clamp, dSwell, dCurve, contours, noise } from '../lib/core.js';

const S = 300, C = 150, K = 118, BANDS = 9;

// height fields over the unit square [-1,1]²: return z ≥ 0 inside the form, −1 outside
function field(d, seed) {
  const nz = noise(hash(d.id || d.form) + seed);
  if (d.form === 'sphere') return { z: (x, y) => { const q = 0.72 * 0.72 - x * x - (y + 0.08) * (y + 0.08); return q > 0 ? Math.sqrt(q) : -1; }, shadow: [0.3, 0.7, 0.86, 0.17] };
  if (d.form === 'torus') return { z: (x, y) => { const yy = (y + 0.02) / 0.62, rho = Math.hypot(x, yy), q = 0.3 * 0.3 - (rho - 0.58) * (rho - 0.58); return q > 0 ? Math.sqrt(q) * 0.9 : -1; }, shadow: [0.22, 0.56, 0.98, 0.2] };
  if (d.form === 'shell') {
    // a planispiral shell: the seam is r = e^(bθ), θ ≤ 0; every whorl a half-round rib-crossed tube
    const turns = d.turns || 2.6, b = 0.5 / turns, rot = 2.25, cr = Math.cos(rot), sr = Math.sin(rot);
    const ox = (1 - Math.exp(-Math.PI * b)) / 2, oy = (Math.exp(-1.5 * Math.PI * b) - Math.exp(-0.5 * Math.PI * b)) / 2, sc = 0.84 / Math.hypot(1 - ox, oy);
    const z = (x, y) => {
      const lx = (x * cr + y * sr) / sc + ox, ly = (-x * sr + y * cr) / sc + oy, rr = Math.hypot(lx, ly); if (rr < 0.02) return 0.02;
      const th = Math.atan2(ly, lx), u = (Math.log(rr) / b - th) / TAU; if (u > (th > 0 ? -1 : 0)) return -1;
      const fr = u - Math.floor(u);
      return rr * 0.46 * (0.1 + 0.9 * Math.sqrt(Math.max(0, 1 - Math.pow(2 * fr - 1, 2)))) * (1 + 0.075 * Math.sin(th * 28 + TAU * 2 * fr));
    };
    const seam = []; for (let t = -TAU * (turns + 1.2); t <= 0.001; t += 0.07) { const e = Math.exp(b * t), lx = (e * Math.cos(t) - ox) * sc, ly = (e * Math.sin(t) - oy) * sc; seam.push([C + (lx * cr - ly * sr) * K, C + (lx * sr + ly * cr) * K]); }
    return { z, shadow: [0.18, 0.76, 0.9, 0.15], lines: [seam] };
  }
  if (d.form === 'drapery') {
    const n = d.folds || 5, ph = (hash(d.id || 'd') % 100) / 16;
    return { z: (x, y) => {
      if (Math.abs(x) > 0.82 || y < -0.86 || y > 0.8 + 0.07 * Math.sin(x * n * 2.2 + ph)) return -1;
      const sw = 0.26 * Math.sin(y * 1.4 + ph) * (y + 1), pinch = 1 - 0.3 * (1 - (y + 0.86) / 1.7);
      return 0.36 + 0.3 * Math.sin((x * pinch + sw * 0.4) * n * 2.2 + ph + 1.1 * Math.sin(y * 1.1 + ph)) * (0.45 + 0.55 * (y + 0.86) / 1.7) + 0.05 * nz(x * 3, y * 2);
    }, shadow: null, wrap: 0.1 };
  }
  // lathe: a series (words down a text) turned into a vessel; the section's area at each height is the count
  let v = d.series && d.series.length > 1 ? d.series : [3, 5, 8, 9, 7, 4, 3, 5, 6];
  if (v.length > BANDS) { const out = []; for (let i = 0; i < BANDS; i++) { const a = Math.floor(i * v.length / BANDS), e = Math.max(a + 1, Math.floor((i + 1) * v.length / BANDS)); let s = 0; for (let q = a; q < e; q++) s += v[q]; out.push(s / (e - a)); } v = out; }
  const mx = Math.max(...v), n = v.length, rad = v.map(q => 0.13 + 0.6 * Math.sqrt(q / mx));
  const cr = t => { const u = clamp(t) * (n - 1), i = Math.min(n - 2, Math.floor(u)), f = u - i, p0 = rad[Math.max(0, i - 1)], p1 = rad[i], p2 = rad[i + 1], p3 = rad[Math.min(n - 1, i + 2)]; return clamp(0.5 * (2 * p1 + (p2 - p0) * f + (2 * p0 - 5 * p1 + 4 * p2 - p3) * f * f + (3 * p1 - p0 - 3 * p2 + p3) * f * f * f), 0.1, 0.8); };
  const prof = t => { const body = cr((t - 0.06) / 0.86); if (t < 0.022) return body + 0.05; if (t < 0.06) return body + 0.05 * Math.pow(1 - (t - 0.022) / 0.038, 2); if (t > 0.966) return Math.max(body * 0.6, 0.27); if (t > 0.89) { const f = clamp((t - 0.89) / 0.07); return body * (1 - 0.5 * f * f * (3 - 2 * f)); } return body; };
  return { z: (x, y) => { const t = (y + 0.84) / 1.62; if (t < 0 || t > 1) return -1; const R = prof(t), q = R * R - x * x; return q > 0 ? Math.sqrt(q) : -1; }, shadow: [0.24, 0.775, 0.8, 0.12], prof };
}

// Sample a height field once: heights, an inside mask, and the tone of every cell (Lambert, light from upper left).
export function sample(zf, N = 184, light = [-0.52, -0.6, 0.6]) {
  const z = new Float32Array(N * N), m = new Uint8Array(N * N), t = new Float32Array(N * N), h = 2 / (N - 1), ll = Math.hypot(...light), L = light.map(v => v / ll);
  for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) { const v = zf(i * h - 1, j * h - 1); if (v >= 0) { m[j * N + i] = 1; z[j * N + i] = v; } }
  for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) {
    const q = j * N + i; if (!m[q]) continue;
    const e = i < N - 1 && m[q + 1], w = i > 0 && m[q - 1], s = j < N - 1 && m[q + N], n = j > 0 && m[q - N];
    const gx = ((e ? z[q + 1] : z[q]) - (w ? z[q - 1] : z[q])) / (h * ((e ? 1 : 0) + (w ? 1 : 0) || 1)), gy = ((s ? z[q + N] : z[q]) - (n ? z[q - N] : z[q])) / (h * ((s ? 1 : 0) + (n ? 1 : 0) || 1));
    const lum = Math.max(0, (-gx * L[0] - gy * L[1] + L[2]) / Math.hypot(gx, gy, 1));
    t[q] = clamp(1 - lum * 1.12 + (gx * 0.25 + gy * 0.3 > 0 ? 0.06 : 0));
  }
  for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) {                         // carry tone one cell past the edge
    const q = j * N + i; if (m[q]) continue; let a = 0, c = 0;
    if (i < N - 1 && m[q + 1]) { a += t[q + 1]; c++; } if (i > 0 && m[q - 1]) { a += t[q - 1]; c++; } if (j < N - 1 && m[q + N]) { a += t[q + N]; c++; } if (j > 0 && m[q - N]) { a += t[q - N]; c++; }
    if (c) t[q] = -a / c - 1e-6;
  }
  for (let q = 0; q < N * N; q++) if (t[q] < 0) t[q] = -t[q];
  const bil = (a, x, y) => { const fx = clamp((x + 1) / h, 0, N - 1.001), fy = clamp((y + 1) / h, 0, N - 1.001), i = fx | 0, j = fy | 0, u = fx - i, w = fy - j, q = j * N + i; return (a[q] * (1 - u) + a[q + 1] * u) * (1 - w) + (a[q + N] * (1 - u) + a[q + N + 1] * u) * w; };
  const inside = (x, y) => Math.abs(x) <= 1 && Math.abs(y) <= 1 && m[Math.round((y + 1) / h) * N + Math.round((x + 1) / h)] === 1;
  return { N, z, m, t, h, inside, Z: (x, y) => bil(z, x, y), T: (x, y) => bil(t, x, y) };
}

// Hatch a sampled field G. Each family is the set of level lines of  t + wrap·z²  (t the distance across the family),
// so strokes bow over the form like the lines of latitude of a turned thing, and can never leave its outline.
export function shade(P, G, o = {}) {
  const { cx = C, cy = C, k = K, gap = 2.3, wmax = 1.25, style = 'burin', wrap = 0.3, rnd = rng(1) } = o;
  if (style === 'stipple') {
    const dots = [[], [], []], g = gap * 0.62;
    for (let py = cy - k; py <= cy + k; py += g) for (let px = cx - k; px <= cx + k; px += g) {
      const x = (px + (rnd() - 0.5) * g - cx) / k, y = (py + (rnd() - 0.5) * g - cy) / k; if (!G.inside(x, y)) continue;
      const t = G.T(x, y); if (rnd() < t * t * 1.05) dots[t > 0.75 ? 2 : t > 0.45 ? 1 : 0].push([cx + x * k, cy + y * k]);
    }
    P.dots(dots[0], gap * 0.26); P.dots(dots[1], gap * 0.36); P.dots(dots[2], gap * 0.46);
    return;
  }
  const fams = [[0.42, 0.1, 1, 1], [-0.95, 0.5, 0.85, 0.7], [1.5, 0.74, 0.7, 0.45]], out = [];
  for (const [ang, th, wk, wr] of fams) {
    const dx = Math.cos(ang), dy = Math.sin(ang), px = -dy, py = dx, nL = Math.ceil(3.3 * k / gap), step = 2.6 / k, w1 = wrap * wr;
    for (let j = -nL / 2; j <= nL / 2; j++) {
      const c = j * gap / k; let run = [], wd = [];
      const end = () => { if (run.length > 2) out.push(dSwell(run, wd, false)); run = []; wd = []; };
      for (let s = -1.45; s <= 1.45; s += step) {
        const bx = s * dx, by = s * dy; let lo = c - w1 * 1.05, hi = c;
        for (let q = 0; q < 7; q++) { const mid = (lo + hi) / 2, x = bx + mid * px, y = by + mid * py, zz = G.inside(x, y) ? G.Z(x, y) : 0; if (mid + w1 * zz * zz - c < 0) lo = mid; else hi = mid; }
        const t0 = (lo + hi) / 2, x = bx + t0 * px, y = by + t0 * py;
        if (!G.inside(x, y)) { end(); continue; }
        const zz = G.Z(x, y); if (Math.abs(t0 + w1 * zz * zz - c) > 0.02) { end(); continue; }
        const t = G.T(x, y), w = style === 'line' ? (t > th + 0.08 ? wmax * 0.34 : 0) : wmax * wk * clamp((t - th) / (1 - th)) * (0.8 + 0.4 * t);
        if (w < 0.07) { end(); continue; }
        run.push([cx + x * k, cy + y * k]); wd.push(w);
      }
      end();
    }
  }
  P.fill(out.join(''));
}

export function draw(target, d, options) {
  const o = opts(options, { style: 'burin', gap: 2.3 });
  const P = pen(target, { ...o, width: S, height: S });
  const F = field(d, o.seed | 0), lod = P.lod, r = rng(hash(d.id || d.form) + (o.seed | 0));
  const gap = Math.max(o.gap, P.px * 1.5), G = sample(F.z, lod < 1 ? 64 : 184), N = G.N;
  // on a black ground the cut line is the light, not the shadow: the tone is turned over so the lit side carries the line
  if (P.dark && lod > 0) for (let q = 0; q < N * N; q++) if (G.m[q] || G.t[q] > 0) G.t[q] = clamp(0.98 - G.t[q] * 0.92);
  // the outline, read off the same sampling and eased
  const g = new Float32Array(N * N); for (let q = 0; q < N * N; q++) g[q] = G.m[q];
  const sil = contours(g, N, N, 0.5).filter(l => l.length > 8).map(l => {
    let p = l.map(q => [C + (q[0] * G.h - 1) * K, C + (q[1] * G.h - 1) * K]); const closed = Math.hypot(p[0][0] - p[p.length - 1][0], p[0][1] - p[p.length - 1][1]) < 3;
    for (let it = 0; it < 3; it++) p = p.map((q, i) => { const a = p[closed ? (i - 1 + p.length) % p.length : Math.max(0, i - 1)], b = p[closed ? (i + 1) % p.length : Math.min(p.length - 1, i + 1)]; return [(a[0] + 2 * q[0] + b[0]) / 4, (a[1] + 2 * q[1] + b[1]) / 4]; });
    return p.filter((q, i) => i % 2 === 0 || i === p.length - 1);
  });
  if (lod < 1) { for (const l of sil) P.fill(dCurve(l, true)); return P.end(); }
  if (F.shadow) {                                                                   // the cast shadow: level strokes thinning outward
    const [sx, sy, rx, ry] = F.shadow, out = [];
    if (o.style === 'stipple') { const dd = []; for (let q = 0; q < 2600; q++) { const a = r() * TAU, e = Math.sqrt(r()), x = sx + Math.cos(a) * e * rx, y = sy + Math.sin(a) * e * ry; if (!G.inside(x, y) && r() > e * e) dd.push([C + x * K, C + y * K]); } P.dots(dd, gap * 0.3); }
    else {
      for (let y = -ry; y <= ry; y += gap / K * 1.05) {
        const half = rx * Math.sqrt(Math.max(0, 1 - (y / ry) * (y / ry))); let pts = [], wd = [];
        const end = () => { if (pts.length > 2) out.push(dSwell(pts, wd, false)); pts = []; wd = []; };
        for (let x = -half; x <= half; x += 0.03) { const ux = sx + x, uy = sy + y; if (G.inside(ux, uy)) { end(); continue; } pts.push([C + ux * K, C + uy * K]); wd.push(1.05 * Math.pow(Math.max(0, 1 - Math.pow((x + rx * 0.25) / (rx * 1.2), 2) - Math.pow(y / ry, 2) * 0.8), 1.2) * (o.style === 'line' ? 0.5 : 1)); }
        end();
      }
      P.fill(out.join(''));
    }
  }
  shade(P, G, { gap, style: o.style, wrap: F.wrap || 0.3, rnd: r, wmax: 1.2 * Math.max(1, gap / 2.3) });
  for (const l of sil) P.stroke(dCurve(l, true), 0.6);
  for (const l of F.lines || []) P.stroke(dCurve(l), 0.5);
  return P.end();
}

export function formOf(A, id) {
  const x = A.get(id);
  if (x && x.blocks) return { id, form: 'lathe', series: x.blocks.map(b => A.wordCount(A.textOf(b.id))) };
  if (x && x.chapters) return { id, form: 'lathe', series: x.chapters.map(c => Math.max(c.words, 150)) };
  const [form, arg] = String(id).split(':');
  return { id, form, turns: +arg || undefined, folds: +arg || undefined };
}

export const meta = {
  id: 'hatching', n: 'X', title: 'Burin work', kicker: 'Shading by line alone',
  blurb: 'No blur, no gradient, no shadow property: tone here is the width of a cut line. A height field is lit from the upper left; one family of strokes bows over the surface and swells as it turns from the light, a second crosses it past half-tone, a third in the deepest shade, and all of them stop at the highlight. The vessels are texts: the lengths of their paragraphs, turned on a lathe.',
  legend: [
    ['a vessel', 'an anchor text or manuscript, read from lip to foot'],
    ['area of its section at each height', 'words in that stretch of the text: paragraphs (or chapters) taken in order, averaged into at most nine bands; a lip and a foot are added'],
    ['width of a stroke', 'darkness at that point of the surface (Lambert, light from the upper left)'],
    ['on black', 'the tone is turned over: a cut line carries light, so the lit side is cut and the shadow left black'],
    ['second and third families', 'cross-hatching, entering at tone 0.50 and 0.74'],
    ['breaks', 'the highlight: strokes thinner than a hair are not cut'],
    ['level strokes beneath', 'the cast shadow, thinning away from the form'],
    ['sphere, shell, torus, drapery', 'the same routine on plain forms: shade(pen, sample(heightFn)) will hatch any diagram'],
  ],
  box: [S, S],
  styles: ['burin', 'stipple', 'line'],
  controls: [{ key: 'gap', label: 'pitch', type: 'range', min: 1.4, max: 6, step: 0.1, value: 2.3 }],
  items: A => A.texts.map(t => ({ id: t.id, label: 'lathe — ' + t.short })).concat(A.manuscripts.map(m => ({ id: m.id, label: 'lathe — ' + m.title })), [{ id: 'sphere', label: 'sphere' }, { id: 'shell:2.6', label: 'shell' }, { id: 'shell:3.6', label: 'shell, close-coiled' }, { id: 'torus', label: 'torus' }, { id: 'drapery:5', label: 'drapery' }, { id: 'drapery:8', label: 'drapery, close folds' }]),
  data: (A, id) => formOf(A, id),
  plate: A => ({ cols: 6, rows: 3, capH: 20, gap: 4, cells: [
    ...A.texts.map(t => ({ item: t.id, caption: t.short })),
    ...A.manuscripts.map(m => ({ item: m.id, caption: m.title })), { item: 'sphere', caption: 'sphere' }, { item: 'shell:2.6', caption: 'shell' }, { item: 'drapery:5', caption: 'drapery' },
    { item: 'torus', caption: 'torus' }, { item: 't-urn-burial-5', options: { style: 'stipple' }, caption: 'Urn-Burial, stippled' }, { item: 'sphere', options: { style: 'stipple' }, caption: 'sphere, stippled' }, { item: 'shell:3.6', options: { style: 'line' }, caption: 'shell, even line' }, { item: 'drapery:8', options: { style: 'stipple' }, caption: 'drapery, stippled' }, { item: 'ms-datum', options: { style: 'line', gap: 3 }, caption: 'Datum, even line' }] }),
  icon: A => ({ item: 't-urn-burial-5' }),
};
