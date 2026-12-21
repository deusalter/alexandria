// The edges of a surface show the band continuing: the neighbouring positions' light, dithered
// (ordered, in OKLab steps) into the current ground. It is a map of where you are, so it never moves.
// Rule: it stops `gap` px short of any text block. It is static: no animation, no shimmer.
import { BAYER8 } from './process.js';
import { mix } from './color.js';

export function paintEdges(canvas, { ground, left, right, clear, gap = 56, cell = 4, steps = 5, reach = 0.95 }) {
  const pw = canvas.parentElement.clientWidth, ph = canvas.parentElement.clientHeight;
  const W = Math.ceil(pw / cell), H = Math.ceil(ph / cell);
  canvas.style.width = W * cell + "px"; canvas.style.height = H * cell + "px";
  if (!W || !H) return;
  canvas.width = W; canvas.height = H;
  const ctx = canvas.getContext('2d'), img = ctx.createImageData(W, H), d = img.data;
  const x0 = Math.max(0, (clear[0] - gap) / cell), x1 = (clear[1] + gap) / cell;
  // palette: ground → neighbour in `steps` OKLab steps (posterised; tones between steps by dither)
  const pal = side => Array.from({ length: steps + 1 }, (_, i) => mix(ground, side, i / steps).rgb);
  const PL = left ? pal(left) : null, PR = right ? pal(right) : null;
  const g = ground.rgb;
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    let c = g;
    let t = 0, P = null;
    if (PL && x < x0) { t = 1 - x / x0; P = PL; }
    else if (PR && x > x1) { t = (x - x1) / Math.max(1, W - x1); P = PR; }
    if (P) {
      // ease: quiet near the work, strong at the window edge
      const v = Math.pow(Math.max(0, t), 1.6) * reach * steps, b = Math.floor(v), f = v - b;
      const i = Math.min(steps, b + (f > BAYER8[y & 7][x & 7] ? 1 : 0));
      c = P[i];
    }
    const k = (y * W + x) * 4; d[k] = c[0]; d[k + 1] = c[1]; d[k + 2] = c[2]; d[k + 3] = 255;
  }
  ctx.putImageData(img, 0, 0);
}
