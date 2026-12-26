// Nothing here yet: one print hangs on the black cloth, a sea with nothing on it, and beside it chinagraph red marks the place that is free.
import { drift, sheet } from '../../js/nothing.js';

/** A sea and the air above it, with the grain of the film. */
function sea(canvas, night, seed) {
  const { width: W, height: H } = canvas, pen = canvas.getContext('2d', { willReadFrequently: true }), img = pen.createImageData(W, H), d = img.data, n = drift(seed % 97), line = H * .56;
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    let v;
    if (y < line) { const q = y / line; v = .3 + .5 * q ** 1.7 + .05 * (n(x / W * 3, y / H * 5) - .5) * (1 - q) * 2; v += .1 * Math.exp(-(((x / W - .3) / .34) ** 2)) * q * q; }
    else { const q = (y - line) / (H - line), far = 1 + q * 46; v = .4 * (1 - q) ** 2.1 + .085; const wave = n(x / (5 + far * 1.5), (y - line) / (.8 + far * .16)) * .6 + n(x / (2 + far * .5), (y - line) / (.5 + far * .07)) * .4; v *= .62 + .9 * wave; v += .3 * Math.exp(-(((x / W - .3) / (.1 + .16 * q)) ** 2)) * (1 - q) ** 1.6 * wave; }
    v += (Math.random() - .5) * .07; v = Math.max(0, Math.min(1, v)) * (night ? .56 : 1);
    const i = (y * W + x) * 4; d[i] = 14 + v * 226; d[i + 1] = 13 + v * 220; d[i + 2] = 12 + v * 204; d[i + 3] = 255;
  }
  pen.putImageData(img, 0, 0);
}

/** A line of grease pencil: it skips where the cloth is low. */
function wax(pen, n, x0, y0, x1, y1, wide, colour, u) {
  const len = Math.hypot(x1 - x0, y1 - y0), nx = -(y1 - y0) / len, ny = (x1 - x0) / len, strands = Math.round(wide / (.8 * u)); pen.strokeStyle = colour; pen.lineCap = 'round';
  for (let k = 0; k < strands; k++) {
    const off = (k / (strands - 1) - .5) * wide, edge = Math.abs(off / wide) * 2; let on = false; pen.lineWidth = 1.15 * u; pen.globalAlpha = .9; pen.beginPath();
    for (let t = 0; t <= len; t += 1.6 * u) {
      const sway = (n(t / (230 * u), 4) - .5) * 9 * u, x = x0 + (x1 - x0) * t / len + nx * (off + sway), y = y0 + (y1 - y0) * t / len + ny * (off + sway);
      const press = .16 + .3 * edge ** 3 + .3 * Math.max(0, 1 - Math.min(t, len - t) / (40 * u)) + .3 * (n(t / (70 * u), 9) - .5);
      if (n(t / (5 * u), k * .55 + 20) * .7 + n(t / (1.7 * u), k * 1.3 + 50) * .3 > press) { if (on) pen.lineTo(x, y); else pen.moveTo(x, y); on = true; } else on = false;
    }
    pen.stroke();
  }
}

export function nothing(el, { w, h, u, night, seed, words }) {
  const n = drift(seed % 31), left = words.x + words.w + 92 * u, rim = 22 * u, pw = Math.max(260 * u, Math.min(w * .62, w - left + 70 * u)), ph = Math.min(h * 1.02, pw * .86), turn = 2.6;
  const x = Math.max(left, w - pw + 70 * u), y = h * .11;
  const print = document.createElement('div'); print.className = 'no-print'; Object.assign(print.style, { left: x + 'px', top: y + 'px', width: pw + 'px', height: ph + 'px', borderWidth: rim + 'px', transform: `rotate(${turn}deg)` });
  const photo = document.createElement('canvas'); photo.width = Math.round((pw - 2 * rim) * .75); photo.height = Math.round((ph - 2 * rim) * .75); sea(photo, night, seed); const pin = document.createElement('i'); pin.className = 'no-pin'; print.append(photo, pin); el.append(print);
  if (!words.w) return;
  // The free place: four strokes that run past each other, as a picture is marked for cropping.
  const pen = sheet(el, { w, h }), red = night ? '#a8391f' : '#cf4a2f', a = words.x - 44 * u, b = words.x + words.w + 46 * u, c = words.y - 40 * u, d = words.y + words.h + 48 * u, over = (k) => (26 + 70 * n(k * 3.3, 1)) * u;
  wax(pen, n, a - over(1), c + 5 * u, b + over(2) + 70 * u, c - 6 * u, 10 * u, red, u); wax(pen, n, b + 5 * u, c - over(3) - 30 * u, b - 5 * u, d + over(4), 9 * u, red, u);
  wax(pen, n, b + over(5), d - 4 * u, a - over(6), d + 7 * u, 10 * u, red, u); wax(pen, n, a - 3 * u, d + over(7) + 40 * u, a + 5 * u, c - over(8), 9 * u, red, u);
}
