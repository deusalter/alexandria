// Under your sources: they stand in a low light, and each throws a shadow as long as it is old. By day the light comes through the
// window; at night one candle stands behind them. A book of your Library wears its cloth, one you do not have is bare paper.
import { between, cited } from '../../js/cited.js';
import { dice, sheet } from '../../js/nothing.js';

const OLDEST = 3000, rgb = (hex) => { const n = parseInt((hex || '#777777').slice(1), 16); return [n >> 16 & 255, n >> 8 & 255, n & 255]; };
/** How long the shadow of a year is, from 0 to 1. */
export const length = (year, now) => Math.min(1, Math.sqrt(between(year, now) / OLDEST));

let kept = null; // the last picture: choosing another source changes only the frame round it
function draw(el, all, at) {
  const { w, h, u, night } = at, key = JSON.stringify([at, devicePixelRatio, new Date().getFullYear(), all.map((s) => [s.id, s.year, s.work && [s.work.spineColor, s.work.heightMm, s.work.pages]])]);
  if (kept?.key !== key) { kept = { key, ...picture(el, all, at) }; kept.canvas.dataset.kept = ''; } else el.append(kept.canvas); el.dataset.long = kept.books.map((b) => b.long.toFixed(1)).join(' ');
  const i = all.findIndex((s) => s.on); if (i < 0) return; const { x, y, high, wide, thick } = kept.books[i], up = thick * .34, pen = sheet(el, { w, h }, 'at'); pen.strokeStyle = night ? '#ffd796' : '#b4472f'; pen.lineWidth = 2.4 * u; pen.strokeRect(x - wide / 2 - 4 * u, y - high - up - 4 * u, wide + thick + 8 * u, high + up + 8 * u);
}
function picture(el, all, { w, h, u, night, under }) {
  const pen = sheet(el, { w, h }), now = new Date().getFullYear(), n = all.length, dpr = pen.canvas.width / w, fits = (k) => Math.min(h / Math.ceil(n / k) * .5, w / k * .82), per = under ? n : all.reduce((k, _, i) => (fits(i + 1) > fits(k) ? i + 1 : k), 1), rows = Math.ceil(n / per), deep = h / rows;
  const tall = Math.min(deep * (under ? .4 : .5), (w / per) * (under ? .72 : .82), 190 * u), left = under ? w * .24 : w * .2, right = under ? w * .85 : w * .74, step = per > 1 ? (right - left) / (per - 1) : 0, most = Math.min(deep * (under ? 1.05 : .8), under ? 1e9 : w * .5);
  const books = all.map((s, i) => { const r = dice([...s.id].reduce((a, c) => (a * 31 + c.charCodeAt(0)) % 99991, 7)), row = Math.floor(i / per), high = tall * (.8 + .2 * (s.work?.heightMm ? Math.min(1, Math.max(0, (s.work.heightMm - 160) / 90)) : r())), thick = tall * (s.work ? .07 + .16 * Math.min(1, (s.work.pages || 250) / 900) : .1); return { s, high, thick, wide: high * .66, x: left + step * (i % per), y: row * deep + deep * (under ? .56 : .56), long: length(s.year, now) / Math.max(.35, length(all[0].year, now)) * most }; });
  const lamp = under ? { x: w * .945, y: h * .56 - tall * .74 } : { x: w * 1.1, y: h * .1 };
  // Beside the list it is a pool of light, which is gone before the column ends.
  const pool = (g) => { const p = g.createRadialGradient(0, 0, 0, 0, 0, 1); for (const [t, a] of [[0, 1], [.45, .8], [.75, .3], [1, 0]]) p.addColorStop(t, night ? `rgba(226,142,72,${a * .42})` : `rgba(255,253,244,${a * .85})`); g.save(); g.translate(w * .5, h * .5); g.scale(w * .5, h * .5); g.fillStyle = p; g.fillRect(-1, -1, 2, 2); g.restore(); };
  if (!under) pool(pen); else if (night) { const R = Math.max(w, h) * .92; for (const [x, y, rad, stops] of [[lamp.x, lamp.y + h * .2, R, [[0, .6], [.14, .44], [.4, .27], [.7, .14], [1, 0]]]]) { const g = pen.createRadialGradient(x, y, 0, x, y, rad); for (const [t, a] of stops) g.addColorStop(t, `rgba(${t < .1 ? '255,196,112' : '226,142,72'},${a})`); pen.fillStyle = g; pen.fillRect(0, 0, w, h); } }
  else { const g = pen.createLinearGradient(w, 0, w * .1, h); g.addColorStop(0, 'rgba(255,253,244,.95)'); g.addColorStop(.6, 'rgba(255,252,240,.5)'); g.addColorStop(1, 'rgba(255,252,240,0)'); pen.fillStyle = g; const lay = document.createElement('canvas'); const over = 40 * u; lay.width = w + over; lay.height = h + over; const q = lay.getContext('2d'); q.fillStyle = g; q.beginPath(); q.moveTo(w * .3, h * .3); q.lineTo(w + 60 * u, -20 * u); q.lineTo(w + 60 * u, h + 60 * u); q.lineTo(-w * .06, h + 60 * u); q.fill(); q.globalCompositeOperation = 'destination-out'; q.fillStyle = '#000'; for (const t of [.36, .7]) { q.beginPath(); const a = w * (.34 + .72 * t), b = w * (-.06 + 1.16 * t); q.moveTo(a, 0); q.lineTo(a + 13 * u, 0); q.lineTo(b + 20 * u, h + over); q.lineTo(b, h + over); q.fill(); } pen.filter = `blur(${10 * u}px)`; pen.drawImage(lay, 0, 0); pen.filter = 'none'; }
  // All shadows are of one light: where two lie on each other it is not darker. They are soft where they end: every tenth of them is
  // laid for all books together and blurred once, for that is what takes long.
  const soft = document.createElement('canvas'); soft.width = Math.ceil(w * dpr); soft.height = Math.ceil(h * dpr); const dark = soft.getContext('2d'), lay = document.createElement('canvas'); lay.width = soft.width; lay.height = soft.height; const one = lay.getContext('2d');
  for (const part of [1, .9, .8, .7, .6, .5, .4, .3, .2, .1]) {
    const blur = 1 + 8 * part ** 1.6, a = 1 - .5 * part; one.setTransform(1, 0, 0, 1, 0, 0); one.clearRect(0, 0, lay.width, lay.height); one.scale(dpr, dpr); one.globalCompositeOperation = 'lighten';
    for (const b of books) {
      let dx = -.86, dy = .5; if (night) { const off = b.x - lamp.x, c = Math.max(h * .3, Math.abs(off) * .24), l = Math.hypot(off, c); dx = off / l; dy = c / l; } const reach = Math.min(1, (h - b.y - 8 * u) / Math.max(1, b.long * dy)), long = b.long * (under ? Math.max(.75, reach) : 1);
      const L = long * part, ex = b.x + dx * L, ey = b.y + dy * L, spread = 1 + .22 * part * (night ? long / most : 0), g = one.createLinearGradient(b.x, b.y, ex, ey); g.addColorStop(0, `rgba(0,0,0,${a})`); g.addColorStop(1, `rgba(0,0,0,${a * .5 * (1 - part * .55)})`);
      one.fillStyle = g; one.beginPath(); one.moveTo(b.x - b.wide / 2, b.y); one.lineTo(b.x + b.wide / 2 + b.thick, b.y - 2 * u); one.lineTo(ex + (b.wide / 2 + b.thick) * spread, ey); one.lineTo(ex - b.wide / 2 * spread, ey); one.fill();
    }
    dark.globalCompositeOperation = 'lighten'; dark.filter = `blur(${blur * u * dpr}px)`; dark.drawImage(lay, 0, 0);
  }
  pen.save(); pen.globalAlpha = night ? .92 : .5; pen.globalCompositeOperation = 'source-over'; const tint = soft.getContext('2d'); tint.setTransform(1, 0, 0, 1, 0, 0); tint.filter = 'none'; tint.globalCompositeOperation = 'source-in'; tint.fillStyle = night ? '#05061a' : '#4a3826'; tint.fillRect(0, 0, soft.width, soft.height); pen.drawImage(soft, 0, 0, w, h); pen.restore();
  if (night && under) { // The candle, on its dish.
    const cx = lamp.x, foot = h * .56, wide = 22 * u, top = lamp.y + 24 * u, body = pen.createLinearGradient(cx - wide / 2, 0, cx + wide / 2, 0); for (const [t, c] of [[0, '#8a5628'], [.45, '#f4cb92'], [1, '#6b3f1c']]) body.addColorStop(t, c);
    for (const [y, a, c] of [[foot + 3 * u, 34, '#2a1a10'], [foot, 34, '#8d6533'], [foot - u, 28, '#4c3118']]) { pen.fillStyle = c; pen.beginPath(); pen.ellipse(cx, y, a * u, a * .26 * u, 0, 0, 7); pen.fill(); }
    pen.fillStyle = body; pen.beginPath(); pen.moveTo(cx - wide / 2, top); pen.lineTo(cx - wide / 2, foot); pen.ellipse(cx, foot, wide / 2, 3.4 * u, 0, Math.PI, 0, true); pen.lineTo(cx + wide / 2, top); pen.fill(); pen.fillStyle = '#ffe2a6'; pen.beginPath(); pen.ellipse(cx, top, wide / 2, 3.4 * u, 0, 0, 7); pen.fill(); pen.fillStyle = '#3a1c0c'; pen.fillRect(cx - u, top - 9 * u, 2 * u, 9 * u);
    const flame = (s) => { const H = 46 * u * s, W = 9 * u * s, y = top - 4 * u; pen.beginPath(); pen.moveTo(cx, y); pen.bezierCurveTo(cx - W * 1.5, y - H * .1, cx - W, y - H * .5, cx + W * .1, y - H); pen.bezierCurveTo(cx + W * .9, y - H * .55, cx + W * 1.5, y - H * .1, cx, y); pen.fill(); }; for (const [s, blur, c] of [[1.5, 13, 'rgba(255,140,50,.6)'], [1, 1.5, '#ffb04a'], [.62, 2, '#fff1c8']]) { pen.filter = `blur(${blur * u}px)`; pen.fillStyle = c; flame(s); } pen.filter = 'none';
  }
  // The books themselves, seen a little from the right, where the light is.
  for (const { s, x, y, high, wide, thick } of books) {
    const paper = night ? [150, 128, 100] : [240, 232, 214], own = s.work ? rgb(s.work.spineColor) : paper, near = night ? Math.max(.42, 1.12 - Math.abs(lamp.x - x) / w) : 1, tone = (k, warm = 0) => `rgb(${own.map((v, i) => Math.round(Math.min(255, v * k * near + [16, 7, 0][i] * warm))).join(',')})`, l = x - wide / 2, t = y - high, r = l + wide, up = thick * .34;
    const face = pen.createLinearGradient(l, y, r, t); face.addColorStop(0, tone(night ? .5 : .8)); face.addColorStop(1, tone(night ? .92 : 1.06, 1)); pen.fillStyle = face; pen.fillRect(l, t, wide, high);
    pen.fillStyle = `rgb(${(night ? [226, 188, 132] : [255, 251, 238]).map((v) => Math.round(v * near)).join(',')})`; pen.beginPath(); pen.moveTo(r, t + 2 * u); pen.lineTo(r + thick, t - up + 2 * u); pen.lineTo(r + thick, y - up); pen.lineTo(r, y); pen.fill(); pen.strokeStyle = night ? 'rgba(84,48,20,.45)' : 'rgba(120,98,66,.38)'; pen.lineWidth = Math.max(.5, .7 * u); pen.beginPath(); for (let k = 2.6 * u; k < thick - u; k += 2.6 * u) { pen.moveTo(r + k, t + 2 * u - up * k / thick); pen.lineTo(r + k, y - up * k / thick); } pen.stroke();
    pen.fillStyle = tone(night ? 1.2 : 1.16, 1); pen.beginPath(); pen.moveTo(l, t); pen.lineTo(r, t); pen.lineTo(r + thick, t - up); pen.lineTo(l + thick, t - up); pen.fill(); pen.fillStyle = tone(.45); pen.fillRect(l, t, Math.max(1, wide * .055), high); pen.fillStyle = tone(.62); pen.fillRect(l + wide * .075, t, Math.max(.6, .9 * u), high);
    if (s.work && tall > 40 * u) { pen.strokeStyle = night ? 'rgba(255,214,150,.4)' : 'rgba(255,246,222,.5)'; pen.lineWidth = Math.max(.6, u); pen.strokeRect(l + wide * .17, t + wide * .1, wide * .73, high - wide * .2); }
  }
  return { canvas: pen.canvas, books };
}
export const shadows = (page) => cited(page, 'lucubration', draw);
