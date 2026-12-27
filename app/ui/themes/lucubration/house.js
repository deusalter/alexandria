// A folder: a house with a window for each of its notes, in the order of the list from the top floor down. At night a window is as bright
// and as warm as the note is new, and one nobody has touched for a year is shuttered. By day its blind is as far down as the note is
// old. In the window of the note you point at somebody sits and reads.
import { api } from '../../js/archive.js';
import { toNote } from '../../js/mind/folders.js';
import { drift, sheet } from '../../js/nothing.js';
import * as kit from '../../js/theme-kit.js';
import { beside } from './beside.js';

const MOST = 600; // of more windows than these nobody finds one
/** How brightly a window is lit after so many days: 1 today, a little less than half after a month, 0 after a year. */
export const lit = (days) => (days == null ? 0 : Math.max(0, 1 - Math.log1p(days) / Math.log1p(365)));

/** The house for n windows, as large as it goes: its walls, and each window by its middle and its sill. */
export function build(n, { w, h, u }) {
  const street = 26 * u, low = Math.min(104 * u, h * .16), room = h - street - low - 64 * u; let best = null;
  for (let c = 1; c <= n && c <= 40; c++) {
    const rows = Math.ceil(n / c), W = Math.min(60 * u, w * .88 / c * .5, room / (rows * 2.42 + 1.1)), odd = Math.abs(Math.log((rows * W * 2.42 + low) / (c * W * 2) / 1.9)); // rather tall than wide
    if (!best || W > best.W * 1.02 || (W > best.W * .98 && odd < best.odd)) best = { c, rows, W, odd };
  }
  const { c, rows, W } = best, pitch = W * 2, up = W * 2.42, wide = Math.max(c * pitch, Math.min(150 * u, w * .8)), x0 = (w - wide) / 2, foot = h - street, eaves = foot - low - (rows - 1) * up, attic = n - c * (rows - 1), roof = up + W * .55, at = [];
  for (let i = 0; i < n; i++) { const top = i < attic, row = top ? 0 : 1 + Math.floor((i - attic) / c), col = top ? i : (i - attic) % c, many = top ? attic : c; at.push({ x: w / 2 + (col - (many - 1) / 2) * pitch, sill: top ? eaves - W * .42 : eaves + (row - 1) * up + W * 2.06, W, H: W * 1.56, top }); }
  return { at, W, pitch, up, x0, wide, foot, low, eaves, roof, rows };
}

const box = (pen, x, y, w, h, col) => { pen.fillStyle = col; pen.fillRect(x, y, w, h); };
/** One window. who: somebody is there. */
function glass(pen, { x, sill, W, H }, { night, on, who, u }) {
  const l = x - W / 2, t = sill - H, shut = !on && !who, bar = Math.max(1, W * .055), day = who ? 1 : on;
  pen.save(); pen.beginPath(); pen.rect(l, t, W, H); pen.clip();
  if (night) {
    box(pen, l, t, W, H, '#0b0c1e');
    const cold = pen.createLinearGradient(l, t, x + W / 2, sill); cold.addColorStop(0, 'rgba(96,112,176,.05)'); cold.addColorStop(.5, 'rgba(96,112,176,.26)'); cold.addColorStop(.56, 'rgba(96,112,176,.06)'); pen.fillStyle = cold; pen.fillRect(l, t, W, H);
    const v = day ? .3 + .7 * day : 0, g = pen.createRadialGradient(x + W * .12, sill - H * .36, 0, x, sill - H * .4, H * .85), warm = (a, b) => Math.round(a + (b - a) * day);
    g.addColorStop(0, `rgba(${warm(226, 255)},${warm(98, 236)},${warm(34, 178)},${v})`); g.addColorStop(.42, `rgba(${warm(196, 252)},${warm(74, 184)},${warm(26, 96)},${v * .94})`); g.addColorStop(1, `rgba(${warm(120, 214)},${warm(38, 112)},${warm(20, 44)},${v * .84})`); pen.fillStyle = g; pen.fillRect(l, t, W, H);
  } else {
    const g = pen.createLinearGradient(l, t, x + W / 2, sill); g.addColorStop(0, '#7f8788'); g.addColorStop(.48, '#59605f'); g.addColorStop(.52, '#8c9493'); g.addColorStop(1, '#5d6361'); pen.fillStyle = g; pen.fillRect(l, t, W, H); if (who) box(pen, l, t, W, H, 'rgba(226,230,222,.62)'); // the room is lit through to the back
  }
  if (W > 9 * u && !shut) { // curtains, drawn to the sides
    for (const way of [-1, 1]) { const e = x + way * W / 2, fold = pen.createLinearGradient(e, 0, e - way * W * .24, 0); for (const [s, a] of [[0, .9], [.4, .5], [.7, .78], [1, .3]]) fold.addColorStop(s, night ? `rgba(${92 + 90 * day},${38 + 62 * day},${22 + 22 * day},${a * (.35 + .45 * day)})` : `rgba(240,234,220,${a * .85})`); pen.fillStyle = fold; pen.beginPath(); pen.moveTo(e, t); pen.lineTo(e - way * W * .3, t); pen.quadraticCurveTo(e - way * W * .24, t + H * .5, e - way * W * .1, sill); pen.lineTo(e, sill); pen.fill(); }
  }
  if (who) { // head and shoulders over a book, from the side
    pen.fillStyle = night ? 'rgba(44,18,12,.92)' : 'rgba(38,36,34,.9)'; const s = W / 60; pen.save(); pen.translate(x - W * .06, sill); pen.scale(s, s);
    pen.beginPath(); pen.moveTo(-24, 2); pen.bezierCurveTo(-24, -20, -17, -31, -6, -33); pen.lineTo(-5, -38); pen.bezierCurveTo(-15, -42, -15, -60, -1, -61); pen.bezierCurveTo(9, -61, 12, -53, 10, -47); pen.lineTo(13, -42.5); pen.lineTo(10, -41); pen.bezierCurveTo(10, -36, 7, -35, 3, -35.5); pen.lineTo(4, -32); pen.bezierCurveTo(11, -29, 13, -18, 24, -14); pen.lineTo(24, -9); pen.lineTo(10, -8); pen.lineTo(11, 2); pen.fill();
    pen.fillStyle = night ? 'rgba(255,240,204,.95)' : '#fffdf4'; pen.beginPath(); pen.moveTo(16, -13); pen.lineTo(31, -24); pen.lineTo(33, -21); pen.lineTo(20, -10); pen.fill(); pen.restore();
  }
  if (!night && !shut) { const down = H * (1 - day) * .94; if (down > 1) { box(pen, l, t, W, down, '#efe8d8'); box(pen, l, t + down - bar, W, bar, '#c9bfa8'); } }
  if (shut) { // two shutters with their slats
    box(pen, l, t, W, H, night ? '#191a33' : '#8d9384'); pen.strokeStyle = night ? 'rgba(120,132,190,.2)' : 'rgba(48,52,44,.4)'; pen.lineWidth = Math.max(.6, W * .02); const step = Math.max(2.4 * u, H / 15);
    pen.beginPath(); for (let y = t + step; y < sill - 1; y += step) for (const a of [l + W * .08, x + W * .06]) { pen.moveTo(a, y); pen.lineTo(a + W * .36, y); } pen.stroke(); box(pen, x - Math.max(.5, W * .012), t, Math.max(1, W * .024), H, night ? '#07081a' : '#4b5046');
  }
  pen.restore();
  const wood = night ? (shut ? '#23233f' : '#1b1522') : '#fbf8ef';
  if (!shut) { box(pen, x - bar / 2, t, bar, H, wood); for (const y of W > 16 * u ? [.34, .67] : [.42]) box(pen, l, t + H * y - bar / 2, W, bar, wood); }
  pen.strokeStyle = night ? '#2c2b4b' : '#faf6ec'; pen.lineWidth = Math.max(1, W * .09); pen.strokeRect(l, t, W, H);
  box(pen, l - W * .13, sill + W * .03, W * 1.26, Math.max(1.2, W * .11), night ? '#34335a' : '#f7f2e6'); box(pen, l - W * .13, sill + W * .03 + Math.max(1.2, W * .11), W * 1.26, Math.max(.7, W * .035), night ? '#0a0a1c' : 'rgba(80,66,46,.4)');
}
const shine = (pen, { x, sill, W, H }, on) => { const R = W * 2.3, y = sill - H * .45, g = pen.createRadialGradient(x, y, W * .3, x, y, R); g.addColorStop(0, `rgba(244,158,76,${.34 * on})`); g.addColorStop(.4, `rgba(214,110,50,${.12 * on})`); g.addColorStop(1, 'rgba(150,70,34,0)'); pen.fillStyle = g; pen.fillRect(x - R, y - R, R * 2, R * 2); };

function* draw(el, { w, h, u, night, rows, say }) {
  const some = rows.slice(0, MOST), B = build(some.length, { w, h, u }), { at, W, pitch, x0, wide, foot, low, eaves, roof } = B, pen = sheet(el, { w, h }), n = drift(17), on = some.map((r) => lit(r.days)), x1 = x0 + wide;
  // The town behind it.
  for (const [k, high, col] of night ? [[0, 210, 'rgba(25,25,54,.85)'], [1, 130, '#0e0f22']] : [[0, 210, 'rgba(214,207,192,.75)'], [1, 130, 'rgba(198,190,173,.9)']]) {
    pen.fillStyle = col; pen.beginPath(); pen.moveTo(0, h); for (let x = -40 * u, i = 0; x < w; i++) { const s = (64 + 60 * n(i * 3.7, k + 1)) * u, y = foot - high * u * (.62 + .6 * n(i * 5.3, k + 7)), p = s * .34; pen.lineTo(x, y); if (n(i, k + 11) > .3) { pen.lineTo(x + s * .24, y - p * .5); pen.lineTo(x + s * .24, y - p); pen.lineTo(x + s * .34, y - p); pen.lineTo(x + s * .34, y - p * .7); pen.lineTo(x + s / 2, y - p); } pen.lineTo(x + s, y); x += s; } pen.lineTo(w, h); pen.fill();
  }
  // The street.
  const way = pen.createLinearGradient(0, foot, 0, h); way.addColorStop(0, night ? '#14132a' : '#bdb39e'); way.addColorStop(1, night ? '#0a0a19' : '#a99e87'); pen.fillStyle = way; pen.fillRect(0, foot, w, h - foot);
  // The wall, lit from the upper right as the page is.
  const wall = pen.createLinearGradient(x0, foot, x1, eaves); for (const [t, c] of night ? [[0, '#15152d'], [.55, '#1f1e3c'], [1, '#3a3147']] : [[0, '#d3cab6'], [.6, '#e6dfcf'], [1, '#f3eee1']]) wall.addColorStop(t, c);
  pen.save(); pen.shadowColor = night ? 'rgba(3,3,12,.7)' : 'rgba(70,56,36,.35)'; pen.shadowBlur = 26 * u; pen.shadowOffsetX = -8 * u; box(pen, x0, eaves, wide, foot - eaves, wall); pen.restore();
  const seam = night ? 'rgba(8,8,24,.42)' : 'rgba(120,102,74,.2)', brick = Math.max(6 * u, W * .2); pen.strokeStyle = seam; pen.lineWidth = Math.max(.6, .8 * u); pen.beginPath();
  for (let y = foot - low + brick, k = 0; y < foot; y += brick, k++) { pen.moveTo(x0, y); pen.lineTo(x1, y); for (let x = x0 + (k % 2 ? brick * 1.2 : 0); x < x1; x += brick * 2.4) { pen.moveTo(x, y - brick); pen.lineTo(x, y); } } pen.stroke(); // dressed stone below, plaster above
  const stone = night ? '#2f2e52' : '#f6f1e5', shade = night ? 'rgba(6,6,20,.6)' : 'rgba(92,76,50,.32)', quoin = Math.max(7 * u, W * .22);
  for (let y = eaves, k = 0; y < foot - low - quoin * .5; y += quoin, k++) for (const side of [0, 1]) { const q = quoin * (k % 2 ? .8 : 1.25); box(pen, side ? x1 - q : x0, y + 1, q, quoin - 1.4 * u, night ? 'rgba(58,56,98,.42)' : 'rgba(250,246,236,.8)'); }
  for (const [y, t] of [[foot - low, 5], [eaves - 3 * u, 8]]) { box(pen, x0 - t * .8 * u, y, wide + t * 1.6 * u, t * u, stone); box(pen, x0, y + t * u, wide, 3 * u, shade); }
  // The roof, with its chimneys.
  const slope = Math.min(W * .62, pitch * .34), top = eaves - roof, lid = pen.createLinearGradient(x0, eaves, x1, top); for (const [t, c] of night ? [[0, '#0c0d20'], [1, '#262543']] : [[0, '#77796f'], [1, '#a0a195']]) lid.addColorStop(t, c);
  for (const [a, tall] of [[.16, .5], [.8, .72]]) { const cx = x0 + slope + (wide - slope * 2) * a, cw = Math.max(13 * u, W * .34), y = top - Math.min(40 * u, W * tall + 8 * u); box(pen, cx - cw / 2, y, cw, top - y + 6 * u, night ? '#1c1b36' : '#b9a68c'); box(pen, cx - cw * .62, y, cw * 1.24, 4 * u, night ? '#302e50' : '#cdbda4'); for (const q of [-.22, .22]) box(pen, cx + cw * q - 2.4 * u, y - 7 * u, 4.8 * u, 7 * u, night ? '#241f38' : '#a9785c'); }
  pen.fillStyle = lid; pen.beginPath(); pen.moveTo(x0 - 6 * u, eaves - 3 * u); pen.quadraticCurveTo(x0 + slope * .7, eaves - roof * .4, x0 + slope, top); pen.lineTo(x1 - slope, top); pen.quadraticCurveTo(x1 - slope * .7, eaves - roof * .4, x1 + 6 * u, eaves - 3 * u); pen.fill();
  pen.save(); pen.clip(); pen.strokeStyle = night ? 'rgba(110,116,180,.13)' : 'rgba(44,46,40,.2)'; pen.lineWidth = Math.max(.6, .8 * u); pen.beginPath(); const tile = Math.max(5 * u, W * .15); for (let y = eaves - 3 * u, k = 0; y > top; y -= tile, k++) { pen.moveTo(x0, y); pen.lineTo(x1, y); for (let x = x0 + (k % 2 ? tile * .7 : 0); x < x1; x += tile * 1.4) { pen.moveTo(x, y); pen.lineTo(x, y - tile); } } pen.stroke(); pen.restore();
  box(pen, x0 + slope - 4 * u, top - 3 * u, wide - slope * 2 + 8 * u, 5 * u, night ? '#33325a' : '#8b8d82');
  // Its door.
  const dw = Math.min(40 * u, low * .42), dh = low * .74, dx = x0 + wide / 2, arch = new Path2D(); arch.moveTo(dx - dw / 2, foot); arch.lineTo(dx - dw / 2, foot - dh + dw / 2); arch.arc(dx, foot - dh + dw / 2, dw / 2, Math.PI, 0); arch.lineTo(dx + dw / 2, foot);
  pen.strokeStyle = stone; pen.lineWidth = 8 * u; pen.stroke(arch); pen.fillStyle = night ? '#0d0d20' : '#5d4c3a'; pen.fill(arch); pen.strokeStyle = night ? 'rgba(120,126,190,.2)' : 'rgba(30,22,14,.45)'; pen.lineWidth = u; pen.strokeRect(dx - dw * .32, foot - dh * .36, dw * .64, dh * .26); pen.strokeRect(dx - dw * .32, foot - dh * .7, dw * .64, dh * .28); pen.fillStyle = night ? '#a98350' : '#d8b873'; pen.beginPath(); pen.arc(dx + dw * .34, foot - dh * .4, 1.9 * u, 0, 7); pen.fill();
  for (const k of [0, 1]) box(pen, dx - dw * (.72 + .14 * k), foot + k * 4 * u, dw * (1.44 + .28 * k), 4 * u, night ? ['#2a2948', '#211f3b'][k] : ['#efe8d8', '#d5cbb6'][k]);
  // The attic windows stand out of the roof.
  for (const q of at) if (q.top) { const t = q.sill - q.H, d = q.W * .17; box(pen, q.x - q.W / 2 - d, t - d, q.W + d * 2, q.H + d * 2.2, night ? '#262546' : '#ebe4d4'); pen.fillStyle = stone; pen.beginPath(); pen.moveTo(q.x - q.W * .82, t - d); pen.quadraticCurveTo(q.x, t - d - q.W * .78, q.x + q.W * .82, t - d); pen.fill(); pen.strokeStyle = shade; pen.lineWidth = u; pen.stroke(); }
  if (night) { pen.save(); pen.globalCompositeOperation = 'lighter'; for (const [i, q] of at.entries()) if (on[i]) { shine(pen, q, on[i]); yield; } pen.restore(); }
  for (const [i, q] of at.entries()) { glass(pen, q, { night, on: on[i], u }); yield; }
  if (night) { pen.save(); pen.globalCompositeOperation = 'lighter'; for (const [i, q] of at.entries()) if (on[i]) { shine(pen, q, on[i] * .3); yield; } pen.restore(); }
  // The window of the note you point at.
  const hand = sheet(el, { w, h }, 'luc-at'); hand.canvas.style.position = 'absolute'; hand.canvas.style.inset = 0;
  say.stand = on.map((v) => Math.round(v * 100)).join(',');
  return (i) => {
    hand.clearRect(0, 0, w, h); const q = at[i]; if (i == null || !q) return;
    if (night) { shine(hand, q, 1); shine(hand, q, .8); } glass(hand, q, { night, on: 1, who: true, u });
    if (W < 16 * u) { hand.strokeStyle = night ? '#ffd796' : '#b4472f'; hand.lineWidth = Math.max(1.6 * u, W * .05); hand.strokeRect(q.x - W * .57, q.sill - q.H - W * .07, W * 1.14, q.H + W * .1); }
  };
}

/** When each was last written on, from the list the page itself is made of. */
async function times(rows) {
  const at = new Map(), folder = decodeURIComponent(kit.state.route.arg.slice(2)), need = rows.map((r) => r.getAttribute('href'));
  for (let offset = 0, total = 1; offset < total && need.some((x) => !at.has(x)); offset += 200) { const got = await api('GET', '/api/notes/list?' + new URLSearchParams({ folder, recursive: false, sort: 'updated', limit: 200, offset })); total = got.total; for (const n of got.notes) at.set(toNote(n.path), n.mtimeMs); }
  return need.every((x) => at.get(x)) ? need.map((x) => at.get(x)) : null;
}
export const house = (main) => beside(main, 'a.fp-row', times, draw);
