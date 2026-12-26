// Nothing here yet: one candle. By day it is out, and stands in the light of the window; at night it burns.
import { dice, drift, sheet } from '../../js/nothing.js';

/** The window on the wall: six panes, slanting, with a branch before them. */
export function daylight(pen, { w, h, u, r, left, high }) {
  const light = document.createElement('canvas'); light.width = w; light.height = h; const g = light.getContext('2d', { willReadFrequently: true }); g.setTransform(1, .17, -.36, 1, 0, 0);
  const ox = left + 170 * u, oy = high * u, pw = Math.max(150 * u, (w - left) * .27), ph = 262 * u; g.fillStyle = '#fffdf6'; for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) g.fillRect(ox + i * (pw + 20 * u), oy + j * (ph + 22 * u), pw, ph);
  g.globalCompositeOperation = 'destination-out'; g.lineCap = 'round'; const twig = (x, y, a, len, thick, depth) => { const x2 = x + Math.cos(a) * len, y2 = y + Math.sin(a) * len; g.lineWidth = thick; g.beginPath(); g.moveTo(x, y); g.quadraticCurveTo((x + x2) / 2 + (r() - .5) * len * .3, (y + y2) / 2 + (r() - .5) * len * .3, x2, y2); g.stroke(); if (depth) for (let i = 0; i < 3; i++) twig(x + (x2 - x) * (.45 + i * .27), y + (y2 - y) * (.45 + i * .27), a + (i % 2 ? 1 : -1) * (.35 + r() * .5), len * (.5 + r() * .16), thick * .55, depth - 1); else for (let i = 0; i < 4; i++) { const t = .3 + i * .22, b = a + (i % 2 ? 1 : -1) * .8, L = 34 * u * (.7 + r() * .6); g.save(); g.translate(x + (x2 - x) * t + Math.cos(b) * L * .5, y + (y2 - y) * t + Math.sin(b) * L * .5); g.rotate(b); g.beginPath(); g.ellipse(0, 0, L * .55, L * .22, 0, 0, 7); g.fill(); g.restore(); } };
  twig(w + 330 * u, 120 * u, Math.PI + .22, 430 * u, 11 * u, 3);
  pen.filter = `blur(${5 * u}px)`; pen.globalAlpha = .82; pen.drawImage(light, 0, 0, w, h); pen.globalAlpha = 1; pen.filter = 'none';
}

export function nothing(el, { w, h, u, night, seed, words, act }) {
  const r = dice(seed), n = drift(seed % 71), left = words.x + words.w + 60 * u, cx = Math.min(w - 170 * u, left + (w - left) * .56), wide = Math.min(118 * u, (w - left) * .22), top = h * .6;
  const pen = sheet(el, { w, h });
  const glow = (x, y, R, stops) => { const g = pen.createRadialGradient(x, y, 0, x, y, R); for (const [at, col] of stops) g.addColorStop(at, col); pen.fillStyle = g; pen.fillRect(0, 0, w, h); };
  const high = Math.min(330 * u, top - 90 * u), wick = 30 * u, fy = top - wick;
  if (night) { glow(cx, fy - high * .42, words.w ? h * .95 : fy - high * .42, [[0, 'rgba(255,190,104,.42)'], [.18, 'rgba(244,150,66,.2)'], [.45, 'rgba(190,96,40,.085)'], [1, 'rgba(120,60,30,0)']]); }
  else {
    daylight(pen, { w, h, u, r, left, high: words.w ? -190 : -10 });
    // Its shadow lies on the wall beside it.
    pen.save(); pen.filter = `blur(${12 * u}px)`; pen.fillStyle = 'rgba(58,42,28,.3)'; pen.beginPath(); pen.moveTo(cx + wide * .2, h + 20); pen.lineTo(cx - wide * 1.5, top + 44 * u); pen.lineTo(cx - wide * .62, top + 34 * u); pen.lineTo(cx + wide * .6, h + 20); pen.fill(); pen.restore();
  }
  // The candle.
  const l = cx - wide / 2, R = cx + wide / 2, rim = wide * .13, body = pen.createLinearGradient(l, 0, R, 0);
  for (const [at, col] of night ? [[0, '#5d3a1c'], [.3, '#c98b4b'], [.52, '#efc081'], [.78, '#a9682f'], [1, '#3a2212']] : [[0, '#b7a888'], [.22, '#efe6cf'], [.6, '#fbf6e6'], [.86, '#d8cbab'], [1, '#a89877']]) body.addColorStop(at, col);
  pen.fillStyle = body; pen.beginPath(); pen.moveTo(l, top); for (let x = 0; x <= 1.0001; x += .05) pen.lineTo(l + wide * x, top - rim * Math.sin(Math.acos(1 - 2 * x)) * .001 + (n(x * 6, 3) - .5) * 5 * u); pen.lineTo(R, h + 10); pen.lineTo(l, h + 10); pen.fill();
  // Where it has run down.
  for (const [at, len, t] of [[.12, .19, 9], [.27, .11, 7], [.71, .3, 10], [.9, .14, 7]]) { const x = l + wide * at, y2 = top + (h - top) * (len + .5 * len); pen.fillStyle = night ? 'rgba(255,214,150,.42)' : 'rgba(255,252,240,.95)'; pen.beginPath(); pen.moveTo(x - t * u, top); pen.bezierCurveTo(x - t * .7 * u, top + 30 * u, x - t * .6 * u, y2 - 30 * u, x - t * u, y2); pen.arc(x, y2, t * u, Math.PI, 0, true); pen.bezierCurveTo(x + t * .5 * u, y2 - 30 * u, x + t * .8 * u, top + 30 * u, x + t * 1.4 * u, top); pen.fill(); pen.strokeStyle = night ? 'rgba(70,34,12,.45)' : 'rgba(120,98,66,.4)'; pen.lineWidth = 1.4 * u; pen.beginPath(); pen.arc(x, y2, t * u, .1, 2.6); pen.stroke(); }
  if (night) { const lit = pen.createLinearGradient(0, top - 10 * u, 0, top + 210 * u); lit.addColorStop(0, 'rgba(255,226,160,.85)'); lit.addColorStop(1, 'rgba(255,170,80,0)'); pen.fillStyle = lit; pen.fillRect(l + 1, top - 3 * u, wide - 2, 220 * u); }
  pen.fillStyle = night ? '#ffe2a6' : '#f7f0da'; pen.beginPath(); pen.ellipse(cx, top, wide / 2, rim, 0, 0, 7); pen.fill(); pen.strokeStyle = night ? 'rgba(150,84,30,.6)' : 'rgba(130,108,74,.55)'; pen.lineWidth = 1.3 * u; pen.stroke();
  pen.fillStyle = night ? 'rgba(214,122,40,.5)' : 'rgba(170,146,104,.3)'; pen.beginPath(); pen.ellipse(cx, top + 2 * u, wide * .3, rim * .56, 0, 0, 7); pen.fill();
  pen.strokeStyle = night ? '#3a1c0c' : '#2b2420'; pen.lineWidth = 5 * u; pen.lineCap = 'round'; pen.beginPath(); pen.moveTo(cx, top + 1 * u); pen.bezierCurveTo(cx + 1 * u, top - 12 * u, cx - 3 * u, top - 20 * u, cx + 7 * u, fy - 2 * u); pen.stroke();
  if (night) {
    const flame = (sx, sy, dy) => { const W2 = 48 * u * sx, H2 = high * sy, y0 = fy + 20 * u + dy, p = new Path2D(); p.moveTo(cx, y0); p.bezierCurveTo(cx - W2 * 1.1, y0 - H2 * .05, cx - W2 * 1.15, y0 - H2 * .4, cx - W2 * .36, y0 - H2 * .7); p.bezierCurveTo(cx - W2 * .06, y0 - H2 * .84, cx + W2 * .05, y0 - H2 * .92, cx + W2 * .16, y0 - H2); p.bezierCurveTo(cx + W2 * .3, y0 - H2 * .82, cx + W2 * 1.16, y0 - H2 * .52, cx + W2 * 1.02, y0 - H2 * .24); p.bezierCurveTo(cx + W2 * .94, y0 - H2 * .06, cx + W2 * .4, y0, cx, y0); return p; };
    for (const [sx, sy, dy, blur, col] of [[1.32, 1.05, 8 * u, 26, 'rgba(255,132,40,.55)'], [1, 1, 0, 5, '#ff9d3c'], [.8, .86, -3 * u, 8, '#ffc864'], [.52, .66, -8 * u, 9, '#fff0c2'], [.3, .36, -14 * u, 8, '#fffdf2']]) { pen.filter = `blur(${blur * u}px)`; pen.fillStyle = col; pen.fill(flame(sx, sy, dy)); }
    pen.filter = `blur(${5 * u}px)`; pen.fillStyle = 'rgba(70,92,190,.6)'; pen.beginPath(); pen.ellipse(cx, fy + 14 * u, 25 * u, 12 * u, 0, 0, 7); pen.fill(); pen.filter = 'none'; pen.strokeStyle = 'rgba(66,26,10,.85)'; pen.lineWidth = 4.4 * u; pen.beginPath(); pen.moveTo(cx, top - 4 * u); pen.quadraticCurveTo(cx - 2 * u, fy + 8 * u, cx + 7 * u, fy - 3 * u); pen.stroke();
  } else {
    // Put out a moment ago: the smoke goes straight up, and then does as it likes.
    pen.lineCap = 'round'; for (let k = 0; k < 26; k++) { const q = k / 25 - .5, shade = 1 - .6 * Math.abs(q); const gone = pen.createLinearGradient(0, fy, 0, 30 * u); for (const [t, a] of [[0, .26], [.3, .17], [.62, .12], [.96, 0]]) gone.addColorStop(t, `rgba(74,62,52,${a * shade})`); pen.beginPath(); for (let i = 0; i <= 90; i++) { const t = i / 90, y = fy - 6 * u - t * (fy - 40 * u), loose = Math.max(0, t - .16) ** 1.4; const x = cx + 7 * u + Math.sin(t * 9 + q * 2.3 * loose * 3) * 74 * u * loose + q * (3 + 96 * loose * Math.cos(t * 7.4 + 1)) * u + (n(t * 3, 7) - .5) * 60 * u * loose; i ? pen.lineTo(x, y) : pen.moveTo(x, y); } pen.strokeStyle = gone; pen.lineWidth = 1.7 * u; pen.stroke(); }
  }
}
