// Nothing here yet: a chart that has only just been begun. Square by square a coast has been sounded; the rest is pecked, and the course starts from you.
import { colours, dice, drift, sheet } from '../../js/nothing.js';

/** The lines where a field crosses a height, joined up. f is its values, W across, a cell apart. */
export function contours(f, W, H, cell, at) {
  const ends = new Map(), put = (k, p, q) => { if (!ends.has(k)) ends.set(k, []); ends.get(k).push([p, q]); }, v = (x, y) => f[y * W + x] - at, segs = [];
  const cross = (x, y, x2, y2) => { const a = v(x, y), t = a / (a - v(x2, y2)); return { k: (y * W + x) * 2 + (x2 === x ? 1 : 0), x: (x + (x2 - x) * t) * cell, y: (y + (y2 - y) * t) * cell }; };
  for (let y = 0; y < H - 1; y++) for (let x = 0; x < W - 1; x++) {
    const a = v(x, y) > 0, b = v(x + 1, y) > 0, c = v(x + 1, y + 1) > 0, d = v(x, y + 1) > 0; if (a === b && b === c && c === d) continue;
    const e = []; if (a !== b) e.push(cross(x, y, x + 1, y)); if (b !== c) e.push(cross(x + 1, y, x + 1, y + 1)); if (d !== c) e.push(cross(x, y + 1, x + 1, y + 1)); if (a !== d) e.push(cross(x, y, x, y + 1));
    for (let i = 0; i + 1 < e.length; i += 2) segs.push({ a: e[i], b: e[i + 1], used: false });
  }
  for (const s of segs) { put(s.a.k, s, s.b); put(s.b.k, s, s.a); }
  const lines = []; for (const s of segs) { if (s.used) continue; s.used = true; const line = [s.a, s.b]; for (const back of [false, true]) { let tip = back ? line[0] : line[line.length - 1], next; while ((next = ends.get(tip.k)?.find(([o]) => !o.used))) { next[0].used = true; tip = next[1]; back ? line.unshift(tip) : line.push(tip); } } if (line.length > 6) lines.push(line); }
  return lines;
}

export function nothing(el, { w, h, u, night, seed, words, act, ways }) {
  const c = colours(el), n = drift(seed % 83), r = dice(seed), ink = c('--ground-ink'), cell = 6 * u, W = Math.ceil(w / cell) + 2, H = Math.ceil(h / cell) + 2, right = words.x + words.w;
  const shore = Math.min(w - 150 * u, Math.max(right + 130 * u, w * .6)), f = new Float32Array(W * H), px = 1 / (150 * u);
  // The land comes in from the right: capes and bays, and a few islands before it.
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) { const X = x * cell, Y = y * cell, rough = (n(X * px, Y * px) - .5) * 1.5 + (n(X * px * 2.3, Y * px * 2.3 + 40) - .5) * .8 + (n(X * px * 5.5, Y * px * 5.5 + 80) - .5) * .3; f[y * W + x] = Math.min(3, (X - shore - 150 * u * Math.sin(Y / (260 * u) + 1.1)) / (210 * u)) + rough - .32; }
  const pen = sheet(el, { w, h }), dpr = pen.canvas.width / w, side = 152 * u, x0 = w - Math.ceil(w / side) * side, y0 = 34 * u - side;
  const path = (lines) => { const p = new Path2D(); for (const l of lines) l.forEach((q, i) => (i ? p.lineTo(q.x, q.y) : p.moveTo(q.x, q.y))); return p; };
  // Which squares have been sounded: from the far corner towards you, and not evenly.
  const done = new Path2D(), open = []; for (let x = x0; x < w; x += side) for (let y = y0; y < h; y += side) { const far = (w - x - side / 2) / side * .92 + (y + side / 2) / side * .8; if (far < 4.35 + (n(x / side * 3, y / side * 3) - .5) * 1.6 && x > right + 6 * u) done.rect(x, y, side, side); else open.push([x, y]); }
  const place = new Path2D(); place.rect(0, 0, w, h); if (words.w) place.rect(words.x - 26 * u, words.y - 22 * u, words.w + 52 * u, words.h + 44 * u);
  // Bearings: from the rose to every edge of the sheet, and none through the words.
  const below = h - (words.y + words.h), R = Math.max(54 * u, Math.min(118 * u, below * .36)), rx = Math.min(w * .44, Math.max(words.x + R + 40 * u, right * .62 + 90 * u)), ry = h - below * .46;
  pen.save(); pen.clip(place, 'evenodd'); pen.strokeStyle = ink; pen.lineWidth = .9 * u; pen.globalAlpha = night ? .3 : .26; for (let i = 0; i < 32; i++) { const a = i / 32 * Math.PI * 2; if (i % 2) pen.setLineDash([7 * u, 6 * u]); else pen.setLineDash([]); pen.beginPath(); pen.moveTo(rx + Math.cos(a) * R, ry + Math.sin(a) * R); pen.lineTo(rx + Math.cos(a) * 2 * w, ry + Math.sin(a) * 2 * w); pen.stroke(); }
  pen.setLineDash([]); pen.globalAlpha = night ? .34 : .3; pen.beginPath(); for (let x = x0; x < w; x += side) { pen.moveTo(x, 0); pen.lineTo(x, h); } for (let y = y0; y < h; y += side) { pen.moveTo(0, y); pen.lineTo(w, y); } pen.stroke(); pen.restore();
  // The water and the land in the squares that are done.
  const img = pen.createImageData(pen.canvas.width, pen.canvas.height), rgb = (s) => { const v = s.replace('#', ''); return [0, 2, 4].map((i) => parseInt(v.slice(i, i + 2), 16)); }, deep = rgb(c('--leaf')), sh2 = rgb(c('--fs-shoal2')), sh1 = rgb(c('--fs-shoal')), land = rgb(c('--fs-land')), high = rgb(c('--fs-land2'));
  for (let y = 0, o = 0; y < img.height; y++) for (let x = 0; x < img.width; x++, o += 4) { const X = x / dpr / cell, Y = y / dpr / cell, i = Math.floor(X), j = Math.floor(Y), a = X - i, b = Y - j, k = j * W + i, v = (f[k] * (1 - a) + f[k + 1] * a) * (1 - b) + (f[k + W] * (1 - a) + f[k + W + 1] * a) * b, p = v > .62 ? high : v > 0 ? land : v > -.2 ? sh1 : v > -.46 ? sh2 : deep; img.data[o] = p[0]; img.data[o + 1] = p[1]; img.data[o + 2] = p[2]; img.data[o + 3] = 255; }
  const tint = document.createElement('canvas'); tint.width = img.width; tint.height = img.height; tint.getContext('2d', { willReadFrequently: true }).putImageData(img, 0, 0);
  pen.save(); pen.clip(done); pen.drawImage(tint, 0, 0, w, h); pen.strokeStyle = c('--fs-isob'); pen.lineWidth = 1 * u; pen.stroke(path(contours(f, W, H, cell, -.2))); pen.setLineDash([1.5 * u, 4.5 * u]); pen.lineCap = 'round'; pen.lineWidth = 1.7 * u; pen.stroke(path(contours(f, W, H, cell, -.46))); pen.stroke(path(contours(f, W, H, cell, -.72)));
  pen.setLineDash([]); pen.strokeStyle = ink; pen.lineWidth = .9 * u; pen.globalAlpha = .6; for (let q = .16; q < 2.6; q += .155) pen.stroke(path(contours(f, W, H, cell, q))); pen.globalAlpha = 1; pen.lineWidth = 2.6 * u; const coast = path(contours(f, W, H, cell, 0)); pen.stroke(coast); pen.restore();
  // Beyond them the coast is only guessed at.
  const guess = new Path2D(); for (const [x, y] of open) guess.rect(x, y, side, side); pen.save(); pen.clip(guess); pen.strokeStyle = ink; pen.lineWidth = 2 * u; pen.setLineDash([9 * u, 7 * u]); pen.globalAlpha = .75; if (right < shore) pen.stroke(coast); pen.restore();
  pen.strokeStyle = ink; pen.lineWidth = 1.5 * u; pen.save(); pen.clip(done); pen.beginPath(); for (let x = x0; x <= w; x += side) { pen.moveTo(x, 0); pen.lineTo(x, h); } for (let y = y0; y < h; y += side) { pen.moveTo(0, y); pen.lineTo(w, y); } pen.globalAlpha = .55; pen.stroke(); pen.restore(); pen.globalAlpha = 1;
  if (!words.w) { pen.fillStyle = ink; pen.fillRect(0, 0, w, 2.4 * u); } // the edge of the sheet
  // The rose.
  const point = (a, long, wide, dark) => { const x = rx + Math.cos(a) * long, y = ry + Math.sin(a) * long; for (const s of [1, -1]) { pen.beginPath(); pen.moveTo(rx, ry); pen.lineTo(rx + Math.cos(a + s * .785) * wide, ry + Math.sin(a + s * .785) * wide); pen.lineTo(x, y); pen.closePath(); pen.fillStyle = s > 0 ? dark : c('--leaf'); pen.fill(); pen.stroke(); } };
  pen.lineWidth = 1.1 * u; pen.fillStyle = c('--leaf'); pen.beginPath(); pen.arc(rx, ry, R, 0, 7); pen.fill(); for (const q of [1, .93, .56]) { pen.beginPath(); pen.arc(rx, ry, R * q, 0, 7); pen.stroke(); } pen.beginPath(); for (let i = 0; i < 180; i++) { const a = i / 180 * Math.PI * 2, d = i % 5 ? .965 : .93; pen.moveTo(rx + Math.cos(a) * R, ry + Math.sin(a) * R); pen.lineTo(rx + Math.cos(a) * R * d, ry + Math.sin(a) * R * d); } pen.stroke();
  for (let i = 0; i < 8; i++) point((i + .5) * Math.PI / 4, R * .56, R * .1, c('--fs-shoal')); for (let i = 0; i < 4; i++) point((i + .5) * Math.PI / 2, R * .74, R * .15, c('--accent')); for (let i = 0; i < 4; i++) point(i * Math.PI / 2, R * (i === 3 ? 1.2 : .92), R * .18, ink);
  // The course: from what you press to the first sheltered water.
  if (!act || right > shore) return; const sx = ways.x + ways.w + 16 * u, sy = act.y + act.h / 2; let tx = sx, row = Math.min(H - 2, Math.round((sy - 40 * u) / cell)); while (tx < w - 40 * u && f[row * W + Math.round(tx / cell)] < -.3) tx += cell; const ty = row * cell;
  if (tx - sx < 90 * u) return; pen.strokeStyle = pen.fillStyle = c('--p-claude') || c('--accent'); pen.lineWidth = 2.6 * u; pen.setLineDash([16 * u, 7 * u, 3 * u, 7 * u]); pen.beginPath(); pen.moveTo(sx, sy); pen.lineTo(tx - 13 * u, ty); pen.stroke(); pen.setLineDash([]); pen.beginPath(); pen.arc(tx, ty, 11 * u, 0, 7); pen.stroke(); pen.beginPath(); pen.arc(tx, ty, 2.6 * u, 0, 7); pen.fill();
}
