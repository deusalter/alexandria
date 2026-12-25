/* A figure to be drawn in a material: how a word or a number stands at a given height, and where its ink is. */
const pen = document.createElement('canvas').getContext('2d', { willReadFrequently: true });
/** face(px) names the font at a size. tall: the height of the ink; wide: how wide it may be. { w, h, font, x, y }: with textBaseline alphabetic, fillText(text, x, y) puts the ink's corner at 0, 0.
    fat: a line of this width is drawn round it, for a face whose thin strokes would be lost. */
export function figure(text, face, tall, wide = Infinity, fat = 0) {
  pen.font = face(200); const m = pen.measureText(text), up = m.actualBoundingBoxAscent, down = m.actualBoundingBoxDescent, left = m.actualBoundingBoxLeft, right = m.actualBoundingBoxRight;
  const k = Math.min((tall - fat) / (up + down), (wide - fat) / (left + right));
  return { text, fat, font: face(200 * k), w: (left + right) * k + fat, h: (up + down) * k + fat, x: left * k + fat / 2, y: up * k + fat / 2 };
}
/** Writes a figure on a canvas, in the ink that is on its pen. */
export function written(g, f) {
  g.font = f.font; g.fillText(f.text, f.x, f.y);
  if (f.fat) { g.strokeStyle = g.fillStyle; g.lineWidth = f.fat; g.lineJoin = 'round'; g.strokeText(f.text, f.x, f.y); }
}
/** The ink of a figure as rows of 0 to 1, step apart: at(x, y). */
export function inked(f, step = 1) {
  const w = Math.max(1, Math.ceil(f.w / step)), h = Math.max(1, Math.ceil(f.h / step)); pen.canvas.width = w; pen.canvas.height = h;
  pen.setTransform(1 / step, 0, 0, 1 / step, 0, 0); written(pen, f);
  const px = pen.getImageData(0, 0, w, h).data; pen.setTransform(1, 0, 0, 1, 0, 0);
  return { w, h, at: (x, y) => (x < 0 || y < 0 || x >= w || y >= h ? 0 : px[(Math.floor(y) * w + Math.floor(x)) * 4 + 3] / 255) };
}
/** How far every point is from the edge of a set of points, squared (Felzenszwalb and Huttenlocher): in one line, then across. */
function reach(from, w, h) {
  const INF = 1e12, out = Float64Array.from(from), n = Math.max(w, h), f = new Float64Array(n), v = new Int32Array(n), z = new Float64Array(n + 1);
  const run = (at, step, len) => {
    for (let i = 0; i < len; i++) f[i] = out[at + i * step];
    let k = 0; v[0] = 0; z[0] = -INF; z[1] = INF;
    for (let q = 1; q < len; q++) { let s; do { const p = v[k]; s = (f[q] + q * q - f[p] - p * p) / (2 * q - 2 * p); } while (s <= z[k] && --k >= 0); k++; v[k] = q; z[k] = s; z[k + 1] = INF; }
    for (let q = 0, i = 0; q < len; q++) { while (z[i + 1] < q) i++; out[at + q * step] = (q - v[i]) ** 2 + f[v[i]]; }
  };
  for (let x = 0; x < w; x++) run(x, w, h);
  for (let y = 0; y < h; y++) run(y * w, 1, w);
  return out;
}
/** Draws a figure point by point: shade(x, y, d) says the colour [r, g, b, a] at x, y of it, where d is how far that is from its edge, below 0 inside.
    All in pixels of the page. pad: how far the drawing goes past the ink. The canvas stands in el with the ink's corner at its own. */
export function shaded(el, f, pad, shade) {
  const dpr = Math.min(2, devicePixelRatio || 1), w = Math.ceil((f.w + 2 * pad) * dpr), h = Math.ceil((f.h + 2 * pad) * dpr), c = document.createElement('canvas'), g = c.getContext('2d', { willReadFrequently: true });
  Object.assign(c, { width: w, height: h }); Object.assign(c.style, { left: -pad + 'px', top: -pad + 'px', width: w / dpr + 'px', height: h / dpr + 'px' });
  g.setTransform(dpr, 0, 0, dpr, pad * dpr, pad * dpr); written(g, f);
  const px = g.getImageData(0, 0, w, h), a = px.data, inside = new Float64Array(w * h), outside = new Float64Array(w * h);
  for (let i = 0; i < w * h; i++) { const q = a[i * 4 + 3] / 255; outside[i] = q >= .5 ? 0 : 1e12; inside[i] = q < .5 ? 0 : 1e12; }
  const o = reach(outside, w, h), n = reach(inside, w, h);
  for (let y = 0, i = 0; y < h; y++) for (let x = 0; x < w; x++, i++) {
    const q = a[i * 4 + 3] / 255, d = q > 0 && q < 1 ? .5 - q : q >= .5 ? .5 - Math.sqrt(n[i]) : Math.sqrt(o[i]) - .5, s = shade(x / dpr - pad, y / dpr - pad, d / dpr);
    a[i * 4] = s[0]; a[i * 4 + 1] = s[1]; a[i * 4 + 2] = s[2]; a[i * 4 + 3] = s[3] * 255;
  }
  g.putImageData(px, 0, 0); el.append(c); return c;
}
