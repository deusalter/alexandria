// Where a chapter begins, Fair Sheet surveys the title: its letters are the land, with a coast around them, and the lines of equal depth
// run out from there into open water.
import { scale } from '../../js/theme-kit.js';
import { lay, rng, sheet, spare, write } from '../../js/opening.js';

/** How far every cell is from the nearest one that is on (Felzenszwalb and Huttenlocher), as a distance in cells. */
function distances(on, w, h) {
  const far = 1e9, d = new Float64Array(w * h), n = Math.max(w, h), f = new Float64Array(n), v = new Int32Array(n), z = new Float64Array(n + 1); for (let i = 0; i < d.length; i++) d[i] = on[i] ? 0 : far;
  const pass = (len, at) => { for (let i = 0; i < len; i++) f[i] = d[at(i)]; let k = 0; v[0] = 0; z[0] = -Infinity; z[1] = Infinity; for (let i = 1; i < len; i++) { let s; do { const p = v[k]; s = (f[i] + i * i - f[p] - p * p) / (2 * (i - p)); } while (s <= z[k] && --k > -1); k++; v[k] = i; z[k] = s; z[k + 1] = Infinity; } k = 0; for (let i = 0; i < len; i++) { while (z[k + 1] < i) k++; d[at(i)] = (i - v[k]) ** 2 + f[v[k]]; } };
  for (let x = 0; x < w; x++) pass(h, (i) => i * w + x); for (let y = 0; y < h; y++) pass(w, (i) => y * w + i); return d.map(Math.sqrt);
}
/** The line where the field has this value, laid on g. */
function contour(g, f, w, h, level, x0, y0, c) {
  g.beginPath(); for (let y = 0; y < h - 1; y++) for (let x = 0; x < w - 1; x++) {
    const i = y * w + x, a = f[i] - level, b = f[i + 1] - level, e = f[i + w + 1] - level, d = f[i + w] - level, k = (a > 0) | (b > 0) << 1 | (e > 0) << 2 | (d > 0) << 3; if (!k || k === 15) continue;
    const X = x0 + x * c, Y = y0 + y * c, T = [X + c * a / (a - b), Y], O = [X + c, Y + c * b / (b - e)], B = [X + c * d / (d - e), Y + c], W = [X, Y + c * a / (a - d)], seg = (p, q) => { g.moveTo(...p); g.lineTo(...q); };
    if (k === 1 || k === 14) seg(W, T); else if (k === 2 || k === 13) seg(T, O); else if (k === 4 || k === 11) seg(O, B); else if (k === 8 || k === 7) seg(B, W); else if (k === 3 || k === 12) seg(W, O); else if (k === 6 || k === 9) seg(T, B); else if (k === 5) { seg(W, T); seg(O, B); } else { seg(T, O); seg(B, W); }
  } g.stroke();
}

export function opening(el, ctx) {
  const { lines } = ctx.title; if (!lines.length) return;
  const u = scale, night = ctx.light === 'night', r = rng(ctx.seed), L = -ctx.room.left, R = ctx.room.right, H = Math.round((ctx.text?.y ?? ctx.head.h) - 6 * u); if (H < 40) return;
  // The survey: coarse, for the lines are smooth.
  const c = 2 * u, w = Math.ceil((R - L) / c) + 1, h = Math.ceil((H + 60 * u) / c) + 1, m = document.createElement('canvas'); m.width = w; m.height = h; const q = m.getContext('2d', { willReadFrequently: true }); q.setTransform(1 / c, 0, 0, 1 / c, -L / c, 0); q.lineWidth = 2 * u; write(q, ctx); write(q, ctx, 'strokeText');
  const px = q.getImageData(0, 0, w, h).data, on = new Uint8Array(w * h); for (let i = 0; i < on.length; i++) on[i] = px[i * 4 + 3] > 110; const f = distances(on, w, h);
  // No sea floor is even: the farther out, the more it wanders. And it is smoothed, as a hand draws it.
  const waves = Array.from({ length: 7 }, (_, i) => { const a = r() * 6.283, l = (150 - i * 14) * u / 6.283; return [Math.cos(a) / l, Math.sin(a) / l, r() * 6.283, (1 - i * .09)]; });
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const i = y * w + x, d = f[i] * c; let n = 0; for (const [a, b, p, k] of waves) n += k * Math.sin(x * c * a + y * c * b + p); f[i] = d + n * Math.min(1, d / (90 * u)) * 9 * u; }
  for (let t = 0; t < 2; t++) for (let y = 1; y < h - 1; y++) for (let x = 1; x < w - 1; x++) { const i = y * w + x; if (f[i] > 7 * u) f[i] = (f[i] * 2 + f[i - 1] + f[i + 1] + f[i - w] + f[i + w]) / 6; }
  const g = sheet(el, 'fs-depths', L, 0, R - L, H), p = spare(L, 0, R - L, H), tone = night ? [[62, 74, 58, .95], [20, 62, 82, .8], [18, 48, 64, .75], [16, 38, 52, .6]] : [[232, 219, 172, 1], [170, 207, 219, .85], [200, 222, 226, .8], [222, 232, 230, .8]], line = night ? '94,166,191' : '37,98,120';
  // Land, and the shallows: only near the shore is the water coloured.
  const wash = document.createElement('canvas'); wash.width = w; wash.height = h; const s = wash.getContext('2d'), out = s.createImageData(w, h); for (let i = 0; i < f.length; i++) { const d = f[i] / u, k = d < 5.5 ? 0 : d < 15 ? 1 : d < 30 ? 2 : d < 52 ? 3 : -1; if (k < 0) continue; const [a, b, e, o] = tone[k]; out.data.set([a, b, e, o * 255], i * 4); } s.putImageData(out, 0, 0); g.imageSmoothingEnabled = true; g.imageSmoothingQuality = 'high'; g.drawImage(wash, L - c / 2, -c / 2, w * c, h * c);
  p.strokeStyle = night ? 'rgba(212,206,188,.8)' : 'rgba(23,33,43,.85)'; p.lineWidth = 1.1 * u; contour(p, f, w, h, 5.5 * u, L, 0, c);
  [15, 30, 52, 82, 120, 166, 222, 290].forEach((d, i) => { p.strokeStyle = `rgba(${line},${[.7, .62, .56, .46, .38, .32, .26, .2][i]})`; p.lineWidth = (i % 3 === 2 ? 1.25 : .8) * u; if (i > 4) p.setLineDash([7 * u, 3 * u]); contour(p, f, w, h, d * u, L, 0, c); });
  // Where a name is written no line runs.
  for (const name of [ctx.label, ctx.rest]) if (name) { const { x, y, w: wide, h: high } = name; p.save(); p.globalCompositeOperation = 'destination-out'; p.fillStyle = '#000'; p.shadowColor = '#000'; p.shadowBlur = 8 * u; p.fillRect(x - 5 * u, y + 1 * u, wide + 10 * u, high - 2 * u); p.restore(); }
  lay(g, p);
  // Towards the text and the edges the survey ends.
  g.globalCompositeOperation = 'destination-out'; const end = g.createLinearGradient(0, H - 46 * u, 0, H); end.addColorStop(0, 'rgba(0,0,0,0)'); end.addColorStop(1, '#000'); g.fillStyle = end; g.fillRect(L, H - 46 * u, R - L, 47 * u); const head = g.createLinearGradient(0, 0, 0, 34 * u); head.addColorStop(0, '#000'); head.addColorStop(1, 'rgba(0,0,0,0)'); g.fillStyle = head; g.fillRect(L, 0, R - L, 34 * u);
  // On a turned page the edges are those of the words.
  if (ctx.turned) for (const [x, to] of [[L, L + 30 * u], [R, R - 30 * u]]) { const side = g.createLinearGradient(x, 0, to, 0); side.addColorStop(0, '#000'); side.addColorStop(1, 'rgba(0,0,0,0)'); g.fillStyle = side; g.fillRect(Math.min(x, to), 0, 30 * u, H); }
}
