// The trash: a candle put out for everything you threw away, the oldest in front. What went today still smokes, for a week there is
// a last glow in the wick, and then it is cold; and the longer ago it was, the lower it stands. By day they stand in the light of the window.
import { api } from '../../js/archive.js';
import { stem } from '../../js/mind/folders.js';
import { drift, sheet } from '../../js/nothing.js';
import { beside } from './beside.js';

const MOST = 400; // of more than these nobody can tell one from another
/** How much of a candle is left, and how much glow in its wick, after so many days. */
export const left = (days) => 1 - .74 * Math.min(1, Math.log1p(days ?? 0) / Math.log1p(730));
export const glow = (days) => (days == null || days > 7 ? 0 : 1 - days / 9);

/** Where each stands: rows that recede, and the last one put out at the back, where the longest are. */
export function stand(n, { w, h, u }) {
  const r = drift(41), rows = n < 3 ? 1 : n < 7 ? 2 : n < 14 ? 3 : n < 26 ? 4 : n < 44 ? 5 : n < 72 ? 6 : n < 110 ? 7 : Math.ceil(Math.sqrt(n) * .68), size = (k) => (rows === 1 ? 1 : .6 + .4 * k / (rows - 1));
  const share = Array.from({ length: rows }, (_, k) => 1 / size(k)), all = share.reduce((a, b) => a + b, 0), counts = share.map((s) => Math.max(1, Math.floor(n * s / all)));
  for (let k = 0, more = n - counts.reduce((a, b) => a + b, 0); more > 0; more--, k = (k + 1) % rows) counts[k]++;
  const wide = Math.min((n < 3 ? 116 : 104) * u, ...counts.map((c, k) => w / (c + .3) / 1.3 / size(k))), back = rows === 1 ? h * .93 : h * (.8 - Math.min(.14, rows * .02)), at = []; let i = 0;
  counts.forEach((c, k) => { const foot = back + (h * .965 - back) * (rows === 1 ? 0 : (k / (rows - 1)) ** 1.2), pitch = w / (c + .3), W = wide * size(k); for (let j = 0; j < c; j++, i++) at.push({ x: pitch * (j + .5 + (k % 2 ? .3 : 0) + (c > 1 ? (r(i * 2.3, 9) - .5) * .2 : 0)), foot: foot + (r(i * 5.1, 2) - .5) * Math.min(16 * u, W * .22), w: W * (.92 + .16 * r(i * 1.7, 4)), tall: Math.min(foot - h * (n < 3 ? .5 : .36), W * (n < 3 ? 3.4 : 5.6)) }); });
  return at;
}

const meets = (a, b) => a[0] < b[2] && b[0] < a[2] && a[1] < b[3] && b[1] < a[3];
/** All that a candle covers with its shadow, its glow and its smoke: left, top, right, bottom. */
function covers(q, u) {
  const W = q.w, top = q.foot - q.h, fan = (Math.min(1, W / (100 * u)) * .62 + .2) * 120 * u, side = Math.max(W * .8, q.days === 0 ? fan : 0);
  return [q.x - Math.max(side, Math.min(W * 2.2, q.h * .7) + W * .8), q.days === 0 ? Math.max(0, top - W * 7.9) : top - W * .95, q.x + side + 4 * u, q.foot + W * .34];
}

/** The candles of set, or as much of them as lies in one box. The table and how many smoke stay as they were when one of them is taken away. */
function* paint(pen, set, { w, h, u, night, table, many }) {
  const n = drift(23), wood = pen.createLinearGradient(0, table, 0, h), col = night ? '58,40,44' : '122,92,58';
  // The table they stand on comes out of the dark.
  wood.addColorStop(0, `rgba(${col},0)`); wood.addColorStop(.3, `rgba(${col},${night ? .34 : .17})`); wood.addColorStop(1, `rgba(${col},${night ? .52 : .34})`); pen.fillStyle = wood; pen.fillRect(0, table, w, h - table);
  // What they throw on it, away from the light at the upper right: soft, so half as fine is enough.
  const low = document.createElement('canvas'); low.width = Math.ceil(w / 2); low.height = Math.ceil(h / 2); const under = low.getContext('2d', { willReadFrequently: true }); under.scale(.5, .5); under.fillStyle = night ? '#04040e' : '#3a2a1c';
  for (const { x, w: W, h: H, foot } of set) { const go = Math.min(W * 2.2, H * .7), rim = W * .13; under.beginPath(); under.moveTo(x + W * .3, foot + rim); under.lineTo(x + W * .3, foot - rim); under.lineTo(x - go, foot - go * .16); under.lineTo(x - W * .5 - go, foot - go * .02); under.lineTo(x - W * .4, foot + rim); under.fill(); }
  const soft = document.createElement('canvas'); soft.width = low.width; soft.height = low.height; const sp = soft.getContext('2d', { willReadFrequently: true }); sp.filter = `blur(${Math.max(1, Math.max(0, ...set.map((q) => q.w)) * .035)}px)`; sp.drawImage(low, 0, 0); pen.globalAlpha = night ? .5 : .24; pen.drawImage(soft, 0, 0, low.width * 2, low.height * 2); pen.globalAlpha = 1; yield;
  for (const q of [...set].sort((a, b) => a.foot - b.foot)) {
    const { x, w: W, foot, i } = q, top = foot - q.h, l = x - W / 2, R = x + W / 2, rim = W * .13, body = pen.createLinearGradient(l, 0, R, 0);
    for (const [t, c] of night ? [[0, '#17162a'], [.3, '#38303f'], [.62, '#7d6455'], [.86, '#c39a70'], [.95, '#8c684c'], [1, '#33262c']] : [[0, '#a89877'], [.2, '#d8cbab'], [.52, '#fbf6e6'], [.8, '#efe6cf'], [1, '#b7a888']]) body.addColorStop(t, c);
    const p = new Path2D(); p.moveTo(l, top); for (let k = 0; k <= 12; k++) p.lineTo(l + W * k / 12, top + (n(k * .5, i + 1) - .5) * W * .05); p.lineTo(R, foot); p.ellipse(x, foot, W / 2, rim, 0, 0, Math.PI); p.lineTo(l, top); pen.fillStyle = body; pen.fill(p);
    pen.save(); pen.clip(p); const dark = pen.createLinearGradient(0, top, 0, foot + rim); dark.addColorStop(.2, 'rgba(10,9,24,0)'); dark.addColorStop(1, night ? 'rgba(10,9,24,.62)' : 'rgba(96,74,46,.2)'); pen.fillStyle = dark; pen.fillRect(l, top - rim, W, q.h + rim * 3); pen.restore();
    // Where it ran down while it burnt.
    if (W > 9 * u) for (let k = 0; k < 3; k++) {
      const X = l + W * (.14 + .72 * n(i * 3.1 + k * 9.7, 12)), t = W * (.05 + .035 * n(k, i)), y2 = Math.min(foot - t * 2, top + W * (.3 + 1.2 * n(i + k * 4.3, 21))), lit = night ? .16 + .5 * ((X - l) / W) ** 2 : .95; if (y2 < top + t * 2) continue;
      pen.fillStyle = night ? `rgba(226,184,140,${lit})` : `rgba(255,252,240,${lit})`; pen.beginPath(); pen.moveTo(X - t, top); pen.bezierCurveTo(X - t * .7, top + t * 3, X - t * .6, y2 - t * 3, X - t, y2); pen.arc(X, y2, t, Math.PI, 0, true); pen.bezierCurveTo(X + t * .5, y2 - t * 3, X + t * .8, top + t * 3, X + t * 1.4, top); pen.fill();
      pen.strokeStyle = night ? 'rgba(14,10,22,.55)' : 'rgba(120,98,66,.4)'; pen.lineWidth = Math.max(.7, W * .011); pen.beginPath(); pen.arc(X, y2, t, .1, 2.6); pen.stroke();
    }
    const cup = pen.createLinearGradient(l, 0, R, 0); for (const [t, c] of night ? [[0, '#3a3142'], [.55, '#8d7260'], [1, '#d6ab7e']] : [[0, '#efe6cf'], [1, '#fbf6e6']]) cup.addColorStop(t, c);
    pen.fillStyle = cup; pen.beginPath(); pen.ellipse(x, top, W / 2, rim, 0, 0, 7); pen.fill(); pen.strokeStyle = night ? 'rgba(240,200,152,.34)' : 'rgba(130,108,74,.55)'; pen.lineWidth = Math.max(.7, W * .011); pen.stroke();
    pen.fillStyle = night ? 'rgba(26,18,28,.5)' : 'rgba(150,116,64,.32)'; pen.beginPath(); pen.ellipse(x, top + W * .016, W * .3, rim * .56, 0, 0, 7); pen.fill();
    const k = W * .24, fy = top - k, tip = x + W * .06, hot = glow(q.days);
    pen.strokeStyle = night ? '#0b0914' : '#2b2420'; pen.lineWidth = Math.max(1.1 * u, W * .042); pen.lineCap = 'round'; pen.beginPath(); pen.moveTo(x, top + W * .01); pen.bezierCurveTo(x, top - k * .4, x - W * .025, top - k * .7, tip, fy); pen.stroke();
    if (hot) { // the last of the fire, in the end of the wick
      const r = W * (night ? .62 : .26) * (.6 + .4 * hot), g = pen.createRadialGradient(tip, fy, 0, tip, fy, r); for (const [t, a] of [[0, .85], [.12, .5], [.4, .16], [1, 0]]) g.addColorStop(t, `rgba(255,${Math.round(96 + 50 * hot)},44,${a * hot * (night ? 1 : .7)})`); pen.fillStyle = g; pen.fillRect(tip - r, fy - r, r * 2, r * 2);
      pen.strokeStyle = hot > .8 ? (night ? '#ffc27a' : '#d8501c') : (night ? '#d9612c' : '#b4472f'); pen.lineWidth = Math.max(1.3 * u, W * .05); pen.beginPath(); pen.moveTo(tip - W * .012, fy + k * .16); pen.lineTo(tip, fy); pen.stroke();
    }
    yield;
  }
  // Put out today: the smoke goes straight up, and then does as it likes.
  pen.lineCap = 'round'; const threads = Math.max(5, Math.round(26 / many ** .4));
  for (const q of set) if (q.days === 0) {
    const W = q.w, fy = q.foot - q.h - W * .24, x0 = q.x + W * .06, up = Math.min(fy - 16 * u, W * 7.5), fan = Math.min(1, W / (100 * u)) * .62 + .2, own = n(q.i * 7.3, 3) * 6;
    for (let j = 0; j < threads; j++) {
      const a = j / (threads - 1) - .5, shade = (1 - .6 * Math.abs(a)) * 26 / threads / (1 + many * .012), gone = pen.createLinearGradient(0, fy, 0, fy - up); for (const [t, alpha] of [[0, .26], [.3, .16], [.62, .1], [.97, 0]]) gone.addColorStop(t, `rgba(${night ? '176,182,212' : '74,62,52'},${Math.min(.5, alpha * shade * (night ? .8 : 1))})`);
      pen.beginPath(); for (let s = 0; s <= 70; s++) { const t = s / 70, y = fy - 2 * u - t * up, loose = Math.max(0, t - .16) ** 1.4 * fan, X = x0 + Math.sin(t * 9 + own * loose + a * 2.3 * loose * 3) * 60 * u * loose + a * (2 + 84 * loose * Math.cos(t * 7.4 + 1 + own)) * u + (n(t * 3, 7 + q.i) - .5) * 60 * u * loose; s ? pen.lineTo(X, y) : pen.moveTo(X, y); }
      pen.strokeStyle = gone; pen.lineWidth = Math.max(.8, Math.min(1.7, W / 40)) * u; pen.stroke();
    }
    yield;
  }
}

// The table as it was drawn last. Put something back and its candle is taken from it, and the others stay where they stand.
let kept = null;
const same = (a, b) => a.what === b.what && a.days === b.days;
function* draw(el, { w, h, u, night, rows, say }) {
  const dpr = Math.min(2, devicePixelRatio || 1), room = [w, h, u, night, dpr].join(), some = rows.slice(0, MOST); let set = null, on = null;
  if (kept?.room === room && some.length > kept.most / 2 && rows.length <= MOST) {
    const stay = []; let i = 0; for (const q of kept.set) if (i < some.length && same(q, some[i])) { stay.push(q); i++; }
    if (i === some.length) { set = stay; on = kept; kept = null; }
  }
  if (on) {
    const pen = on.pen, end = (v, up) => (up ? Math.ceil : Math.floor)(v * dpr) / dpr;
    for (const q of on.set) if (!set.includes(q)) {
      const [a, b, c, d] = covers(q, u).map((v, i) => end(v, i > 1)), at = [a, b, c, d]; pen.save(); pen.beginPath(); pen.rect(a, b, c - a, d - b); pen.clip(); pen.clearRect(a, b, c - a, d - b); for (const step of paint(pen, set.filter((o) => meets(covers(o, u), at)), on)); pen.restore();
    }
    el.append(pen.canvas); on.set = set; kept = on;
  } else {
    kept = null; const at = stand(some.length, { w, h, u }); set = some.map((r, i) => ({ ...r, ...at[i], i, h: at[i].tall * left(r.days) }));
    const pen = sheet(el, { w, h }), next = { room, pen, set, most: set.length, w, h, u, night, table: Math.min(...set.map((q) => q.foot - q.w * .5)) - 26 * u, many: set.filter((q) => q.days === 0).length };
    pen.canvas.dataset.kept = ''; yield* paint(pen, set, next); kept = next;
  }
  say.stand = set.map((q) => [Math.round(q.h / q.tall * 100), Math.round(glow(q.days) * 100), q.days === 0 ? 1 : 0].join(' ')).join(',');
}

/** When each was thrown away. The page asks the archive the same, and names them the same; one of another name came in between. */
async function times(rows) {
  const [notes, templates] = await Promise.all(['notes', 'templates'].map((x) => api('GET', `/api/${x}/trash`)));
  const all = [...notes.items.map((t) => ({ name: t.title || stem(t.originalPath), at: Date.parse(t.trashedAt) || +t.trashedAt || 0 })), ...templates.items.map((t) => ({ name: t.title || t.name, at: t.trashedAt }))].sort((a, b) => b.at - a.at); let i = 0;
  const got = rows.map((row) => { const name = row.querySelector('b').textContent; while (i < all.length && all[i].name !== name) i++; return all[i++]?.at; });
  return got.every((at) => at) ? got : null;
}
export const putOut = (main) => beside(main, '.tr-row', times, draw);
