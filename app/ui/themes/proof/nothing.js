// Nothing here yet: a proof in two inks, vermilion for a sun and blue for a country with nobody in it.
import { colours, dice, drift } from '../../js/nothing.js';

const B8 = [0, 32, 8, 40, 2, 34, 10, 42, 48, 16, 56, 24, 50, 18, 58, 26, 12, 44, 4, 36, 14, 46, 6, 38, 60, 28, 52, 20, 62, 30, 54, 22, 3, 35, 11, 43, 1, 33, 9, 41, 51, 19, 59, 27, 49, 17, 57, 25, 15, 47, 7, 39, 13, 45, 5, 37, 63, 31, 55, 23, 61, 29, 53, 21].map((v) => (v + .5) / 64);
const hex = (v) => [1, 3, 5].map((i) => parseInt(v.slice(i, i + 2), 16));

/** A sheet of dots, and what prints both inks on it: say(x, y) gives how much of the blue and of the red falls on a dot, or null. */
export function screen(el, { w, h, u, night }, cls = 'no-proof') {
  const dpr = window.devicePixelRatio || 1, dotPx = Math.max(2, Math.round(3 * u * dpr)), dot = dotPx / dpr, W = Math.ceil(w * dpr / dotPx), H = Math.ceil(h * dpr / dotPx), c = colours(el);
  const canvas = document.createElement('canvas'); canvas.width = W; canvas.height = H; canvas.className = cls; Object.assign(canvas.style, { width: +(W * dot).toFixed(4) + 'px', height: +(H * dot).toFixed(4) + 'px' });
  const g = canvas.getContext('2d', { willReadFrequently: true }), img = g.createImageData(W, H), d = img.data, blue = hex(c('--p-you')), red = hex(c('--s-claude')), both = night ? red : blue.map((v, i) => Math.round(v * red[i] / 255 * .7 + 14));
  return { dot, W, H, s: u / dot, print(say) {
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      const it = say(x, y); if (!it) continue;
      const b = night ? it[0] * Math.max(0, 1 - it[1] * 1.4) : it[0];
      const isB = b > B8[(y & 7) * 8 + (x & 7)], isR = it[1] > (it[1] === 1 ? -1 : B8[((y + 3) & 7) * 8 + ((x + 5) & 7)]); if (!isB && !isR) continue;
      const p = isB && isR ? both : isB ? blue : red, i = (y * W + x) * 4; d[i] = p[0]; d[i + 1] = p[1]; d[i + 2] = p[2]; d[i + 3] = 255;
    }
    g.putImageData(img, 0, 0); el.append(canvas);
  } };
}

export function nothing(el, { w, h, u, night, seed, words }) {
  const { dot, W, H, s, print } = screen(el, { w, h, u, night }), r = dice(seed), n = drift(seed % 89);
  const clear = (words.x + words.w + 36 * u) / dot, bare = !words.w, low = bare ? H * .62 : (words.y + words.h + 34 * u) / dot;
  const R = Math.min(H * (bare ? .3 : .37), (W - clear) * .47), sx = clear + (W - clear) * .58, sy = bare ? R + 44 * s : Math.max(R * .92, low - R * 1.12);
  // The country: ridge behind ridge, low under the words and rising to the right.
  const ridges = [0, 1, 2, 3].map((i) => { const a = r() * 6.28, b = r() * 6.28; return Float32Array.from({ length: W }, (_, x) => { const q = x / W, up = Math.max(0, (x - clear * .72) / (W - clear * .72)) ** 1.35; return low + (i * 58 + 8) * s - up * (150 - i * 26) * s * (1 + .3 * Math.sin(q * 7 + b)) - (15 + 5 * i) * s * Math.sin(q * (5.5 + i * 1.6) + a) * (.35 + .65 * Math.min(1, up * 3)) + 5 * s * (n(x * .07 / s, i * 9) - .5); }); });
  print((x, y) => {
    const away = Math.hypot(x - sx, y - sy); let land = -1; for (let i = 3; i >= 0; i--) if (y >= ridges[i][x]) { land = i; break; }
    let b = 0, v = away < R ? 1 : 0;
    if (land < 0) { if (away >= R) { const ring = .5 + .5 * Math.cos((away - R) / (13 * s) * Math.PI), fade = Math.max(0, 1 - (away - R) / (R * 1.15)) * Math.min(1, Math.max(0, (x - clear * .98) / (60 * s))) * (bare ? Math.min(1, y / (70 * s)) : 1); b = ring * fade * .95; } }
    else { const deep = (y - ridges[land][x]) / (90 * s); b = Math.max(.06, [.34, .5, .68, .86][land] - .34 * Math.min(1, deep) + .1 * (n(x * .03 / s, y * .12 / s) - .5)); v = land === 0 && away < R ? 1 : land < 2 ? .5 * Math.max(0, 1 - away / (R * 1.5)) * (1 - Math.min(1, deep)) : 0; }
    return [b, v];
  });
}
