// DISPERSION: the field. A picture made by error diffusion over a small palette, in OKLab.
// Used where a window should be seen from across a room: the reader's field (the chapter's attention),
// the studio's field, the agents' territories. Never behind letters: the letters sit on a calm leaf.
import { mix } from './color.js';

// Atkinson diffusion over a palette. target(x, y) -> [L, a, b]. Returns palette indices.
// Atkinson passes on only 6/8 of the error, so flat areas stay flat and gradients break into clean grains.
export function diffusePalette(W, H, target, pal, opts = {}) {
  const P = pal.map(c => c.lab), n = P.length, wL = opts.wL ?? 1.6;
  const E = new Float32Array((W + 3) * (H + 3) * 3); // error buffer with a margin
  const idx = new Uint8Array(W * H);
  const at = (x, y) => ((y) * (W + 3) + (x + 1)) * 3;
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const t = target(x, y), e = at(x, y);
      const L = t[0] + E[e], a = t[1] + E[e + 1], b = t[2] + E[e + 2];
      let best = 0, bd = Infinity;
      for (let k = 0; k < n; k++) { const p = P[k]; const d = wL * (L - p[0]) ** 2 + (a - p[1]) ** 2 + (b - p[2]) ** 2; if (d < bd) { bd = d; best = k; } }
      idx[y * W + x] = best;
      const p = P[best], eL = (L - p[0]) / 8, ea = (a - p[1]) / 8, eb = (b - p[2]) / 8;
      for (const [dx, dy] of KERNEL) { const j = at(x + dx, y + dy); if (x + dx >= W) continue; E[j] += eL; E[j + 1] += ea; E[j + 2] += eb; }
    }
  }
  return idx;
}
const KERNEL = [[1, 0], [2, 0], [-1, 1], [0, 1], [1, 1], [0, 2]];

export function paintIdx(canvas, W, H, idx, pal, transparent = -1) {
  canvas.width = W; canvas.height = H;
  const ctx = canvas.getContext('2d'), img = ctx.createImageData(W, H), d = img.data;
  for (let i = 0; i < W * H; i++) {
    const k = idx[i]; if (k === transparent) continue;
    const c = pal[k].rgb; d[i * 4] = c[0]; d[i * 4 + 1] = c[1]; d[i * 4 + 2] = c[2]; d[i * 4 + 3] = 255;
  }
  ctx.putImageData(img, 0, 0);
}

// a palette that spans the ramp from a to b in n steps, plus extra colours
export function ramp(a, b, n) { return Array.from({ length: n }, (_, i) => mix(a, b, i / (n - 1))); }
export const smooth = (e0, e1, x) => { const t = Math.max(0, Math.min(1, (x - e0) / (e1 - e0))); return t * t * (3 - 2 * t); };
export function lerpLab(p, q, t) { return [p[0] + (q[0] - p[0]) * t, p[1] + (q[1] - p[1]) * t, p[2] + (q[2] - p[2]) * t]; }

// gaussian smoothing of a 1-D signal (rows)
export function blur1(a, sigma) {
  const R = Math.ceil(sigma * 3), k = []; let s = 0;
  for (let i = -R; i <= R; i++) { const w = Math.exp(-i * i / (2 * sigma * sigma)); k.push(w); s += w; }
  const out = new Float32Array(a.length);
  for (let i = 0; i < a.length; i++) { let v = 0; for (let j = -R; j <= R; j++) { const q = i + j; if (q >= 0 && q < a.length) v += a[q] * k[j + R]; } out[i] = v / s; }
  return out;
}
