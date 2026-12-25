// The month: a candle for every day, the oldest in front and burnt the lowest. At night they are all alight, and the room is a
// little brighter each day; by day they are out, in the light of the window, and only today's still smokes. The candle of a day
// on which you wrote is of beeswax. The edge of their table is the line under your words. Every month has wax of another colour, and
// its candles are poured, dipped, twisted or fluted.
import { dice, drift, sheet } from '../../js/nothing.js';
import { daylight } from './nothing.js';

// How much of the light each wax gives back, January first; and how it was made: 0 poured, 1 twisted, 2 dipped, 3 fluted.
const WAX = [[1, 1, 1], [.98, .8, .8], [.8, .93, .74], [.8, .92, 1.02], [.92, .84, .98], [1, .95, .9], [1, .72, .58], [.72, .9, .86], [.9, .6, .42], [.74, .46, .36], [.62, .68, .76], [.84, .28, .24]], MADE = [0, 2, 1, 3, 0, 1, 2, 0, 3, 2, 0, 1];
const dyed = (col, by) => 'rgb(' + [1, 3, 5].map((i, k) => Math.min(255, Math.round(parseInt(col.slice(i, i + 2), 16) * by[k]))) + ')';

export function month(el, { w, h, u, night, seed, day, days, month: m, left, free, rule, wrote }) {
  const r = dice(seed), n = drift(seed % 71), pen = sheet(el, { w, h }), way = left ? 1 : -1, table = Math.max(h * .5, Math.min(h * .76, rule ?? h * .62)), x0 = free.x + (left ? 22 * u : 0), wide = free.w - (left ? 22 : 34) * u, line = rule ?? table;
  // In how many rows, and how large: as large as they go.
  const rows = day < 3 ? 1 : day < 8 ? 2 : day < 17 ? 3 : day < 26 ? 4 : 5, share = [[1], [.42, .58], [.27, .33, .4], [.2, .235, .265, .3], [.14, .17, .2, .23, .26]][rows - 1], counts = share.map((q) => Math.max(1, Math.round(q * day))); while (counts.reduce((a, b) => a + b, 0) > day) counts[rows - 1]--; while (counts.reduce((a, b) => a + b, 0) < day) counts[Math.max(0, rows - 2)]++;
  const most = Math.max(...counts), cw = Math.min(132 * u, wide * .26, wide / (most * 1.62 + .5)), tallest = Math.min(table + (h - table) * (rows === 1 ? .43 : .2) - cw * (night ? 2.7 : 1) - (night ? 26 : 90) * u, cw * (day < 3 ? 3.6 : 5.4 + 3 * Math.max(0, day - 20) / 11)), set = []; let id = 1;
  counts.forEach((count, row) => { const back = rows === 1 ? .35 : (rows - 1 - row) / (rows - 1), foot = table + (h - table) * (.2 + .86 * back), pitch = wide / (count + .12 * most / count), order = Array.from({ length: count }, (_, i) => id + i).sort((a, b) => n(a * 3.7, 5) - n(b * 3.7, 5)); id += count;
    order.forEach((d, i) => { const age = (day - d) / (days - 1), jump = (n(d * 2.3, 9) - .5) * .22; set.push({ d, row, x: x0 + pitch * (i + .56) + (row % 2 ? .3 : -.12) * pitch * (count > 1 ? .5 : 0) + jump * pitch, foot: foot + (n(d * 5.1, 2) - .5) * 14 * u, w: cw * (.9 + .2 * n(d * 1.7, 4)), h: tallest * (.2 + .8 * (1 - age) ** 1.5) * (.9 + .16 * n(d * 4.3, 6)) }); }); });
  if (day === 1) set[0].x = x0 + wide * .52; for (const q of set) q.top = q.foot - q.h;
  set.sort((a, b) => a.foot - b.foot);
  const flameOf = (q) => q.w * (q.d === day ? 2.25 : 1.7) * (.85 + .3 * n(q.d * 6.1, 3)), wick = (q) => q.w * .24;

  // The table, and the light in the room.
  const fade = pen.createLinearGradient(left ? x0 : x0 + wide, 0, left ? x0 + wide * .4 : x0 + wide * .6, 0);
  if (night) {
    const all = document.createElement('canvas'); all.width = Math.ceil(w / 4); all.height = Math.ceil(h / 4); const g = all.getContext('2d', { willReadFrequently: true }); g.scale(.25, .25); g.globalCompositeOperation = 'lighter';
    const strong = .5 / day ** .62; for (const q of set) { const y = q.top - wick(q) - flameOf(q) * .4, R = Math.max(h * .5, h * .95 * (1 - day / 60)); const c = g.createRadialGradient(q.x, y, 0, q.x, y, R); for (const [t, col] of [[0, `rgba(255,190,104,${strong})`], [.2, `rgba(240,146,64,${strong * .46})`], [.5, `rgba(186,92,38,${strong * .18})`], [1, 'rgba(120,60,30,0)']]) c.addColorStop(t, col); g.fillStyle = c; g.fillRect(0, 0, w, h); }
    pen.drawImage(all, 0, 0, w, h);
    fade.addColorStop(0, 'rgba(92,48,22,0)'); fade.addColorStop(1, 'rgba(92,48,22,.62)'); pen.fillStyle = fade; pen.fillRect(0, table, w, h);
  } else {
    // The light of the window ends before the words.
    const room = document.createElement('canvas'), q = .4; room.width = Math.ceil(w * q); room.height = Math.ceil(h * q); const light = room.getContext('2d', { willReadFrequently: true }); daylight(light, { w: w * q, h: h * q, u: u * q, r, left: (left ? x0 - 40 * u : -160 * u) * q, high: -120 }); light.scale(q, q); // it is soft: small is enough
    const ends = left ? light.createLinearGradient(x0 - 30 * u, 0, x0 + 90 * u, 0) : light.createLinearGradient(x0 + wide + 20 * u, 0, x0 + wide - 130 * u, 0); ends.addColorStop(0, 'rgba(0,0,0,0)'); ends.addColorStop(1, '#000'); light.globalCompositeOperation = 'destination-in'; light.fillStyle = ends; light.fillRect(0, 0, w, h); pen.drawImage(room, 0, 0, room.width / q, room.height / q);
    fade.addColorStop(0, 'rgba(122,92,58,0)'); fade.addColorStop(1, 'rgba(122,92,58,.3)'); pen.fillStyle = fade; pen.fillRect(0, table, w, h);
  }
  // Its edge, which is the line under your words; with nothing under it, it comes out of the light beside them.
  const edge = Array.from({ length: 81 }, (_, i) => { const x = w * i / 80, q = Math.max(0, Math.min(1, (left ? x - x0 + 70 * u : x0 + wide + 70 * u - x) / (120 * u))); return [x, line + (table - line) * q * q * (3 - 2 * q)]; });
  const brim = night ? '233,169,91' : '96,66,36', full = `rgba(${brim},${night ? .75 : .7})`, out = pen.createLinearGradient(left ? x0 : x0 + wide, 0, left ? x0 + 130 * u : x0 + wide - 130 * u, 0); out.addColorStop(0, `rgba(${brim},0)`); out.addColorStop(1, full); pen.strokeStyle = rule == null ? out : full; pen.lineWidth = 1.5 * u; pen.beginPath(); edge.forEach(([x, y], i) => pen[i ? 'lineTo' : 'moveTo'](x, y)); pen.stroke();

  // One flame, painted once.
  const F = 220, fire = document.createElement('canvas'); fire.width = 200; fire.height = 300; const fp = fire.getContext('2d', { willReadFrequently: true }); if (night) { const flame = (sx, sy, dy) => { const W2 = 46 * sx, H2 = F * sy, y = 262 + dy, c = 100, p = new Path2D(); p.moveTo(c, y); p.bezierCurveTo(c - W2 * 1.1, y - H2 * .05, c - W2 * 1.15, y - H2 * .4, c - W2 * .36, y - H2 * .7); p.bezierCurveTo(c - W2 * .06, y - H2 * .84, c + W2 * .05, y - H2 * .92, c + W2 * .16, y - H2); p.bezierCurveTo(c + W2 * .3, y - H2 * .82, c + W2 * 1.16, y - H2 * .52, c + W2 * 1.02, y - H2 * .24); p.bezierCurveTo(c + W2 * .94, y - H2 * .06, c + W2 * .4, y, c, y); return p; };
    for (const [sx, sy, dy, blur, col] of [[1.3, 1.02, 6, 18, 'rgba(255,132,40,.55)'], [1, 1, 0, 3, '#ff9d3c'], [.8, .86, -3, 6, '#ffc864'], [.52, .66, -8, 7, '#fff0c2'], [.3, .36, -14, 6, '#fffdf2']]) { fp.filter = `blur(${blur}px)`; fp.fillStyle = col; fp.fill(flame(sx, sy, dy)); } fp.filter = 'blur(4px)'; fp.fillStyle = 'rgba(70,92,190,.6)'; fp.beginPath(); fp.ellipse(100, 257, 22, 10, 0, 0, 7); fp.fill(); }
  // What they throw on the table, all at once.
  const low = document.createElement('canvas'), third = .34; low.width = Math.ceil(w * third); low.height = Math.ceil(h * third); const under = low.getContext('2d', { willReadFrequently: true }); under.scale(third, third); under.fillStyle = night ? 'rgb(6,5,16)' : 'rgb(58,42,28)';
  for (const { x, w: W, h: H, foot } of set) { const rim = W * .13; under.beginPath(); if (night) under.ellipse(x, foot + rim * .4, W * .72, rim * 1.5, 0, 0, 7); else { const go = Math.min(W * 2.4, H * .5); under.moveTo(x - way * W * .1, foot - rim); under.lineTo(x + way * (W * .5 + go), foot - go * .2); under.lineTo(x + way * go, foot + rim - go * .12); under.lineTo(x - way * W * .3, foot + rim); } under.fill(); }
  const soft = document.createElement('canvas'); soft.width = low.width; soft.height = low.height; const sp = soft.getContext('2d', { willReadFrequently: true }); sp.filter = `blur(${Math.max(2, cw * .07) * third}px)`; sp.drawImage(low, 0, 0); pen.globalAlpha = night ? .55 : .26; pen.drawImage(soft, 0, 0, low.width / third, low.height / third); pen.globalAlpha = 1;
  for (const q of set) {
    const bee = wrote.includes(q.d), W = q.w, l = q.x - W / 2, R = q.x + W / 2, rim = W * .13, { top, foot } = q, near = .82 + .18 * (q.row + 1) / rows, body = pen.createLinearGradient(l, 0, R, 0);
    const dye = bee ? [1, 1, 1] : WAX[m], wax = night ? (bee ? ['#5a3410', '#cf8a34', '#f3b95c', '#a8641f', '#341d0c'] : ['#5d4326', '#cda374', '#f3d3a2', '#b08250', '#3a2616']) : (bee ? ['#a3793a', '#e9c275', '#f3d592', '#cfa04e', '#94692e'] : ['#b7a888', '#efe6cf', '#fbf6e6', '#d8cbab', '#a89877']);
    wax.forEach((col, i) => body.addColorStop([0, .28, .55, .82, 1][i], dyed(col, dye))); const p = new Path2D(); p.moveTo(l, top); for (let i = 0; i <= 12; i++) p.lineTo(l + W * i / 12, top + (n(i * .5, q.d) - .5) * W * .05); p.lineTo(R, foot); p.ellipse(q.x, foot, W / 2, rim, 0, 0, Math.PI); p.lineTo(l, top); pen.globalAlpha = 1; pen.fillStyle = body; pen.fill(p);
    // How it was made.
    if (MADE[m] && !bee) {
      pen.save(); pen.clip(p); const cut = (path, wide) => { for (const [dx, col] of [[0, night ? 'rgba(40,16,8,.34)' : 'rgba(70,50,30,.3)'], [wide * .9, night ? 'rgba(255,226,170,.3)' : 'rgba(255,255,250,.5)']]) { pen.strokeStyle = col; pen.lineWidth = wide; pen.beginPath(); path(dx); pen.stroke(); } };
      if (MADE[m] === 1) for (let y = top - W * .4; y < foot + W; y += W * .46) cut((d) => { pen.moveTo(l - 2, y + W * .52 + d); pen.bezierCurveTo(l + W * .3, y + W * .5 + d, l + W * .7, y + W * .06 + d, R + 2, y + d); }, W * .055);
      if (MADE[m] === 2) for (let y = top + W * .42, i = 0; y < foot; y += W * (.4 + .2 * n(q.d * 3 + i++, 31))) cut((d) => pen.ellipse(q.x, y + d, W / 2 + 1, rim, 0, 0, Math.PI), W * .045);
      if (MADE[m] === 3) for (let i = 1; i < 7; i++) { const x = q.x - Math.cos(i / 7 * Math.PI) * W / 2; cut((d) => { pen.moveTo(x + d, top); pen.lineTo(x + d, foot + rim); }, W * .04); }
      pen.restore();
    }
    if (night) { pen.save(); pen.clip(p); const lit = pen.createLinearGradient(0, top - W * .1, 0, top + W * 2); lit.addColorStop(0, 'rgba(255,226,160,.8)'); lit.addColorStop(1, 'rgba(255,170,80,0)'); pen.fillStyle = lit; pen.fillRect(l, top - W * .1, W, W * 2.2); const dark = pen.createLinearGradient(0, top + W * 1.4, 0, foot + rim); dark.addColorStop(0, 'rgba(30,14,10,0)'); dark.addColorStop(1, `rgba(24,12,12,${.62 - .2 * near})`); pen.fillStyle = dark; pen.fillRect(l, top, W, foot + rim - top); pen.restore(); }
    // Where it has run down: more, the longer it has burnt.
    const runs = 2 + Math.round(2 * n(q.d * 7.7, 1)); for (let i = 0; i < runs; i++) { const x = l + W * (.1 + .8 * n(q.d * 3.1 + i * 9.7, 12)), t = W * (.05 + .04 * n(i, q.d)), y2 = Math.min(foot - t, top + W * (.4 + 1.5 * n(q.d + i * 4.3, 21))); pen.fillStyle = night ? (bee ? 'rgba(255,200,110,.5)' : dyed('#ffe0aa', dye).replace(')', ',.45)').replace('rgb', 'rgba')) : bee ? 'rgba(250,226,166,.95)' : dyed('#fffcf0', dye); pen.beginPath(); pen.moveTo(x - t, top); pen.bezierCurveTo(x - t * .7, top + t * 3, x - t * .6, y2 - t * 3, x - t, y2); pen.arc(x, y2, t, Math.PI, 0, true); pen.bezierCurveTo(x + t * .5, y2 - t * 3, x + t * .8, top + t * 3, x + t * 1.4, top); pen.fill(); pen.strokeStyle = night ? 'rgba(70,34,12,.45)' : 'rgba(120,98,66,.4)'; pen.lineWidth = Math.max(.7, W * .011); pen.beginPath(); pen.arc(x, y2, t, .1, 2.6); pen.stroke(); }
    pen.fillStyle = night ? (bee ? '#ffd07a' : dyed('#ffe2a6', dye.map((v) => .35 + .65 * v))) : bee ? '#f0cf88' : dyed('#f7f0da', dye); pen.beginPath(); pen.ellipse(q.x, top, W / 2, rim, 0, 0, 7); pen.fill(); pen.strokeStyle = night ? 'rgba(150,84,30,.6)' : 'rgba(130,108,74,.55)'; pen.lineWidth = Math.max(.7, W * .011); pen.stroke(); pen.fillStyle = night ? 'rgba(214,122,40,.5)' : 'rgba(150,116,64,.32)'; pen.beginPath(); pen.ellipse(q.x, top + W * .016, W * .3, rim * .56, 0, 0, 7); pen.fill();
    const k = wick(q), fy = top - k; pen.strokeStyle = night ? '#3a1c0c' : '#2b2420'; pen.lineWidth = Math.max(1.2 * u, W * .042); pen.lineCap = 'round'; pen.beginPath(); pen.moveTo(q.x, top + 1 * u); pen.bezierCurveTo(q.x, top - k * .4, q.x - W * .025, top - k * .7, q.x + W * .06, fy); pen.stroke();
    if (night) { const high = flameOf(q), z = high / F, turn = q.d % 2 ? 1 : -1; pen.save(); pen.translate(q.x, top - k * .32); pen.scale(z * turn * .95, z); pen.drawImage(fire, -100, -262); pen.restore(); }
    else if (q.d === day) { const up = fy - 24 * u, fan = Math.min(1, W / (100 * u)) * .5 + .5; for (let j = 0; j < 26; j++) { const a = j / 25 - .5, shade = 1 - .6 * Math.abs(a), gone = pen.createLinearGradient(0, fy, 0, 14 * u); for (const [t, alpha] of [[0, .3], [.3, .19], [.62, .13], [.96, 0]]) gone.addColorStop(t, `rgba(74,62,52,${alpha * shade})`); pen.beginPath(); for (let i = 0; i <= 90; i++) { const t = i / 90, y = fy - 4 * u - t * up, loose = Math.max(0, t - .16) ** 1.4 * fan, x = q.x + W * .06 + Math.sin(t * 9 + a * 2.3 * loose * 3) * 74 * u * loose + a * (3 + 96 * loose * Math.cos(t * 7.4 + 1)) * u + (n(t * 3, 7) - .5) * 60 * u * loose; i ? pen.lineTo(x, y) : pen.moveTo(x, y); } pen.strokeStyle = gone; pen.lineWidth = 1.7 * u; pen.stroke(); } }
  }
}
