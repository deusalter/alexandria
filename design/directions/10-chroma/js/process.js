// DISPERSION — the three machines' ways of quantising light, plus the human's (which is not to).
//   claude      → error diffusion (Atkinson): every decision passes its remainder to the neighbours
//   codex       → ordered dither (Bayer 8×8): a fixed rule, a grid, countable
//   antigravity → reaction–diffusion (Gray–Scott) used as a threshold map: pattern grown by association
//   human       → continuous: no quantisation at all
//   correspondent → halftone dots: a received print
// All functions work in "cells": a cell is one quantised square, drawn at an integer number of CSS px.

export const BAYER8 = (() => {
  let m = [[0]];
  for (let i = 0; i < 3; i++) {
    const s = m.length, r = Array.from({ length: s * 2 }, () => new Array(s * 2));
    for (let y = 0; y < s; y++) for (let x = 0; x < s; x++) {
      const v = 4 * m[y][x]; r[y][x] = v; r[y][x + s] = v + 2; r[y + s][x] = v + 3; r[y + s][x + s] = v + 1;
    }
    m = r;
  }
  return m.map(row => row.map(v => (v + 0.5) / 64));
})();

// blue noise (simplified void-and-cluster), used for atmosphere in the graph and the field
export function blueNoise(n = 64, sigma = 1.9, seed = 7) {
  const N = n * n, rank = new Float32Array(N).fill(-1), energy = new Float32Array(N);
  let s = seed >>> 0; const rnd = () => (s = (s * 1664525 + 1013904223) >>> 0) / 2 ** 32;
  for (let i = 0; i < N; i++) energy[i] = rnd() * 1e-6;
  const R = Math.ceil(sigma * 3), kern = [];
  for (let dy = -R; dy <= R; dy++) for (let dx = -R; dx <= R; dx++) kern.push([dx, dy, Math.exp(-(dx * dx + dy * dy) / (2 * sigma * sigma))]);
  let next = Math.floor(rnd() * N);
  for (let r = 0; r < N; r++) {
    rank[next] = (r + 0.5) / N;
    const px = next % n, py = (next / n) | 0;
    for (const [dx, dy, k] of kern) energy[((py + dy + n) % n) * n + ((px + dx + n) % n)] += k;
    let best = Infinity;
    for (let i = 0; i < N; i++) if (rank[i] < 0 && energy[i] < best) { best = energy[i]; next = i; }
  }
  return rank;
}

// Gray–Scott reaction–diffusion, run once, rank-normalised into a tiling threshold map
let RD = null;
export function reactionMap(n = 96, iters = 2600, F = 0.037, k = 0.06, seed = 3) {
  if (RD) return RD;
  let s = seed >>> 0; const rnd = () => (s = (s * 1664525 + 1013904223) >>> 0) / 2 ** 32;
  const N = n * n; let A = new Float32Array(N).fill(1), B = new Float32Array(N), A2 = new Float32Array(N), B2 = new Float32Array(N);
  for (let i = 0; i < 26; i++) { const cx = (rnd() * n) | 0, cy = (rnd() * n) | 0; for (let y = -3; y <= 3; y++) for (let x = -3; x <= 3; x++) { const j = ((cy + y + n) % n) * n + ((cx + x + n) % n); B[j] = 1; A[j] = 0.5; } }
  const dA = 1.0, dB = 0.5;
  for (let t = 0; t < iters; t++) {
    for (let y = 0; y < n; y++) {
      const ym = ((y - 1 + n) % n) * n, y0 = y * n, yp = ((y + 1) % n) * n;
      for (let x = 0; x < n; x++) {
        const xm = (x - 1 + n) % n, xp = (x + 1) % n, i = y0 + x;
        const la = -A[i] + 0.2 * (A[y0 + xm] + A[y0 + xp] + A[ym + x] + A[yp + x]) + 0.05 * (A[ym + xm] + A[ym + xp] + A[yp + xm] + A[yp + xp]);
        const lb = -B[i] + 0.2 * (B[y0 + xm] + B[y0 + xp] + B[ym + x] + B[yp + x]) + 0.05 * (B[ym + xm] + B[ym + xp] + B[yp + xm] + B[yp + xp]);
        const abb = A[i] * B[i] * B[i];
        A2[i] = A[i] + dA * la - abb + F * (1 - A[i]);
        B2[i] = B[i] + dB * lb + abb - (k + F) * B[i];
      }
    }
    [A, A2] = [A2, A]; [B, B2] = [B2, B];
  }
  // rank-normalise B (with a whisper of blue noise to break ties) so that density maps linearly
  const idx = Array.from({ length: N }, (_, i) => i).sort((a, b) => (B[b] - B[a]) || (a - b));
  const out = new Float32Array(N); idx.forEach((i, r) => out[i] = (r + 0.5) / N);
  RD = { n, map: out };
  return RD;
}

let BN = null;
export const blue = () => BN || (BN = { n: 64, map: blueNoise(64) });

// Quantise a value field v(x,y) ∈ [0,1] into `levels` tone steps with the given process.
// Returns Uint8Array of level indices (0 = ground, levels-1 = full voice).
export function quantise(process, w, h, v, levels = 2, opts = {}) {
  const out = new Uint8Array(w * h), q = levels - 1;
  const ox = opts.ox | 0, oy = opts.oy | 0;
  if (process === 'diffusion') {
    const buf = new Float32Array(w * h);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) buf[y * w + x] = v(x, y) * q;
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const i = y * w + x, val = buf[i], o = Math.max(0, Math.min(q, Math.round(val))), e = (val - o) / 8;
      out[i] = o;
      if (x + 1 < w) buf[i + 1] += e; if (x + 2 < w) buf[i + 2] += e;
      if (y + 1 < h) { if (x > 0) buf[i + w - 1] += e; buf[i + w] += e; if (x + 1 < w) buf[i + w + 1] += e; }
      if (y + 2 < h) buf[i + 2 * w] += e;
    }
    return out;
  }
  if (process === 'continuous' || process === 'type') {
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) out[y * w + x] = Math.round(Math.max(0, Math.min(1, v(x, y))) * q);
    return out;
  }
  let T;
  if (process === 'ordered') T = (x, y) => BAYER8[(y + oy) & 7][(x + ox) & 7];
  else if (process === 'reaction') { const r = reactionMap(); T = (x, y) => r.map[((y + oy) % r.n + r.n) % r.n * r.n + (((x + ox) % r.n) + r.n) % r.n]; }
  else if (process === 'blue') { const b = blue(); T = (x, y) => b.map[(((y + oy) & 63) * 64) + ((x + ox) & 63)]; }
  else if (process === 'halftone') {
    const cs = opts.dot || 5;
    T = (x, y) => { const fx = ((x % cs) + 0.5) / cs - 0.5, fy = ((y % cs) + 0.5) / cs - 0.5; return Math.min(0.999, Math.hypot(fx, fy) * 1.414 * 0.98 + 0.01); };
  }
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const val = Math.max(0, Math.min(1, v(x, y))) * q, base = Math.floor(val), f = val - base;
    out[y * w + x] = Math.min(q, base + (f > T(x, y) ? 1 : 0));
  }
  return out;
}

// Paint level indices into a canvas with a palette of colour objects ({rgb}).
export function paint(canvas, w, h, levelsArr, palette, alphaFor0 = 255) {
  canvas.width = w; canvas.height = h;
  const ctx = canvas.getContext('2d'); const img = ctx.createImageData(w, h), d = img.data;
  for (let i = 0; i < w * h; i++) {
    const p = palette[levelsArr[i]]; if (!p) { d[i * 4 + 3] = 0; continue; }
    const c = p.rgb; d[i * 4] = c[0]; d[i * 4 + 1] = c[1]; d[i * 4 + 2] = c[2];
    d[i * 4 + 3] = levelsArr[i] === 0 ? alphaFor0 : 255;
  }
  ctx.putImageData(img, 0, 0);
  return canvas;
}

export const AGENT_PROCESS = { claude: 'diffusion', codex: 'ordered', antigravity: 'reaction', human: 'continuous', correspondent: 'halftone', book: 'type' };

// A sigil: the voice's own process at 50 % in an n×n square of cells. The mark IS the algorithm.
export function sigil(voice, colour, ground, cells = 11, density = 0.5) {
  const c = document.createElement('canvas'); c.className = 'sigil';
  const p = AGENT_PROCESS[voice];
  let lv;
  if (p === 'continuous') lv = new Uint8Array(cells * cells).fill(1);
  else if (p === 'halftone') lv = quantise('halftone', cells, cells, () => density, 2, { dot: 4 });
  else lv = quantise(p, cells, cells, () => density, 2, { ox: voice === 'antigravity' ? 17 : 0, oy: voice === 'antigravity' ? 29 : 0 });
  paint(c, cells, cells, lv, [ground, colour], ground ? 255 : 0);
  return c;
}
