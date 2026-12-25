// The daybook: beside each of your days the moon as it stood that evening, worked out from the date; and today's, large, in the empty
// sky under the edge of days. As it is seen from the north. By day it is the pale one of the daytime.
import { dice, drift } from '../../js/nothing.js';
import * as kit from '../../js/theme-kit.js';

const sin = (d) => Math.sin(d * Math.PI / 180);
/** How far the moon has gone from the sun, in degrees: 0 new, 90 half and growing, 180 full, 270 half and waning. The terms are Meeus's; it is right to about a quarter of a degree, half an hour. */
export function phase(when) {
  const d = when.getTime() / 864e5 - 10957.5, L = 218.3165 + 13.17639648 * d, M = 134.9634 + 13.06499295 * d, F = 93.2721 + 13.22935024 * d, S = 280.4665 + .98564736 * d, g = 357.5291 + .98560028 * d, D = L - S;
  const moon = L + 6.289 * sin(M) + 1.274 * sin(2 * D - M) + .658 * sin(2 * D) + .214 * sin(2 * M) - .186 * sin(g) - .114 * sin(2 * F) + .059 * sin(2 * D - 2 * M) + .057 * sin(2 * D - M - g) + .053 * sin(2 * D + M) + .046 * sin(2 * D - g) - .041 * sin(g - M) - .035 * sin(D) - .031 * sin(g + M);
  return ((moon - S - 1.915 * sin(g) - .02 * sin(2 * g)) % 360 + 360) % 360;
}
/** Of a day of yours, '2026-12-25', also with a time after it: at ten in the evening, where you are. null when it names no day. */
export function phaseOf(day) {
  const [, y, m, d] = /^(\d{4})-(\d\d)-(\d\d)(?!\d)/.exec(day || '') || [], at = new Date(y, m - 1, d, 22); return at.getMonth() === m - 1 && at.getDate() === +d ? phase(at) : null;
}
/** How large the large one is under an edge of so many lines, and how far down: smaller as your days grow more, then gone, and never back. It asks for the room each line
    and each name would have on its own, whatever the edge makes of them. */
export function large({ lines, months, years }, { w, h, u }) {
  const under = lines < 2 ? 0 : lines * 3.4 + (months * 29 + years * 27) * u, room = h - under - 68 * u, D = Math.round(Math.min(236 * u, w * .62, room));
  return D < 96 * u ? null : { D, top: under + 34 * u + Math.min(room * .5 - D / 2, 116 * u) };
}

// The seas, as they lie on the side we see: across, up, how wide and high, how dark.
const SEAS = [[-.3, .54, .3, .27, .9], [.27, .46, .2, .18, .95], [.47, .16, .25, .2, 1], [.81, .29, .09, .12, .95], [.74, -.06, .13, .2, .75], [.52, -.26, .11, .11, .75], [-.23, -.33, .2, .17, .72], [-.6, -.4, .12, .12, .85], [-.66, .2, .24, .44, .82], [-.38, -.12, .24, .14, .65], [.0, .83, .42, .05, .6], [.08, .22, .12, .1, .6]];
const RAYS = [[-.13, -.68, .055, .62], [-.33, .17, .04, .24], [-.6, .14, .026, .14], [-.67, .41, .022, .1]]; // Tycho, Copernicus, Kepler, Aristarchus
const faces = new Map(); // what it looks like in full light and how it lies, by its size: a small one and a large one are kept
/** Works out a face, and rests after every row, so that a large one need not hold up what you type. */
function* made(px) {
  const n = drift(5), r = dice(11), R = px / 2, tone = new Float32Array(px * px), nx = new Float32Array(px * px), ny = new Float32Array(px * px), fine = px > 90;
  for (let j = 0, i = 0; j < px; j++, yield) for (let k = 0; k < px; k++, i++) {
    const x = (k + .5 - R) / R, y = (R - j - .5) / R, rr = x * x + y * y; if (rr > 1.03) continue;
    let sea = 0; const a = n(x * 5 + 9, y * 5) - .5, b = n(x * 16, y * 16 + 3) - .5, d = n(x * 40 + 5, y * 40) - .5, wx = fine ? a * .17 + b * .09 + d * .045 : 0, wy = fine ? (n(x * 5, y * 5 + 30) - .5) * .17 - b * .07 + d * .03 : 0;
    for (const [a, b, w, h, deep] of SEAS) { const q = Math.hypot((x + wx - a) / w, (y + wy - b) / h); if (q < 1.3) { const e = Math.min(1, (1.3 - q) / .62); sea = Math.max(sea, deep * e * e * (3 - 2 * e)); } }
    let t = 1 - .4 * sea; if (fine) t += (n(x * 9, y * 9) - .5) * .1 + (n(x * 34, y * 34) - .5) * .09 * (1 - sea * .5);
    for (const [a, b, s, far] of RAYS) { const dx = x - a, dy = y - b, q = Math.hypot(dx, dy); if (q < far) t += (q < s ? .16 : .15 * (1 - q / far) ** 1.5 * (fine ? Math.max(0, n(Math.atan2(dy, dx) * 5 + 20, s * 100) - .3) * 1.9 : .5)); }
    tone[i] = t;
  }
  // Pits of every size, which show where the light comes in low.
  if (fine) for (let c = 0; c < 900; c++) {
    const a = r() * 6.283, q = Math.sqrt(r()) * .98, x = Math.cos(a) * q, y = Math.sin(a) * q, s = .009 + .05 * r() ** 6, flat = Math.sqrt(1 - q * q), sea = SEAS.some(([a, b, w, h]) => Math.hypot((x - a) / w, (y - b) / h) < 1); if (sea && r() < .75) continue;
    const X = R + x * R, Y = R - y * R, S = s * R * 1.35;
    for (let j = Math.max(0, Y - S | 0); j < Math.min(px, Y + S + 1); j++) for (let k = Math.max(0, X - S | 0); k < Math.min(px, X + S + 1); k++) {
      const dx = (k + .5 - X) / R, dy = (Y - j - .5) / R, along = (dx * Math.cos(a) + dy * Math.sin(a)) / Math.max(.3, flat), across = -dx * Math.sin(a) + dy * Math.cos(a), e = Math.hypot(along, across) / s; if (e > 1.35) continue;
      const lean = (e < 1 ? -.44 * e * e * (1.15 - e) * 2.4 : .15 * (1.35 - e) / .35), i = j * px + k; nx[i] += lean * dx / s; ny[i] += lean * dy / s;
    }
  }
  if (faces.size > 2) faces.clear(); faces.set(px, { tone, nx, ny });
}
const face = (px) => { if (!faces.has(px)) for (const row of made(px)); return faces.get(px); };
/** The same in turns of a few milliseconds; then done() is called, unless go() says that nobody wants it any more. */
function inTurns(px, go, done) {
  if (faces.has(px)) return done(); const work = made(px);
  const turn = () => { if (!go()) return; const from = performance.now(); let end = false; while (!end && performance.now() - from < 6) end = work.next().done; if (end) done(); else setTimeout(turn, 4); }; turn();
}
/** The moon at a phase, px across, into pen at x. ink: light and dark of it, [r, g, b] each, and how much of the dark side is there. */
export function paint(pen, x0, px, at, { light, dark, back, sea = 1 }) {
  const { tone, nx, ny } = face(px), it = pen.createImageData(px, px), R = px / 2, sx = sin(at), sz = -Math.cos(at * Math.PI / 180);
  for (let j = 0, i = 0; j < px; j++) for (let k = 0; k < px; k++, i++) {
    const x = (k + .5 - R) / R, y = (R - j - .5) / R, rr = Math.hypot(x, y), edge = Math.min(1, (1 - rr) * R + .5); if (edge <= 0) continue;
    const z = Math.sqrt(Math.max(0, 1 - rr * rr)), plain = x * sx + z * sz, low = plain + (nx[i] * sx) * (1 - Math.max(0, sz) * .55) + ny[i] * .12, day = Math.min(1, Math.max(0, low * 2.6 + .06)) ** .72 * (plain > -.06 ? 1 : 0), t = 1 + (tone[i] - 1) * sea;
    for (let c = 0; c < 3; c++) it.data[i * 4 + c] = Math.min(255, dark[c] * (.75 + .25 * t) * (1 - day) + light[c] * t ** (1 + c * .12) * day);
    it.data[i * 4 + 3] = 255 * edge * (back + (1 - back) * day);
  }
  pen.putImageData(it, x0, 0);
}
export const NIGHT = { light: [246, 232, 202], dark: [47, 45, 58], back: .92 }, DAY = { light: [255, 252, 243], dark: [92, 82, 68], back: 1, sea: .5 }, PALE = { light: [255, 253, 246], dark: [203, 197, 184], back: .55, sea: .8 };
const STEPS = 60; // so many moons from one new moon to the next: half a day each

export function moons(main) {
  const page = main.querySelector('.nts.days'), leaf = page?.querySelector('.nt-leaf'), side = page?.querySelector('.nt-side'), dates = leaf?.querySelectorAll('.db:not(.marks) .db-date'); if (!dates?.length || page.querySelector('.luc-tonight')) return;
  const night = kit.state.light === 'night', dpr = Math.min(2, devicePixelRatio || 1), small = Math.round(24 * kit.scale * dpr);
  // The small ones, all from one sheet.
  const strip = kit.h('canvas', { width: small * STEPS, height: small }), pen = strip.getContext('2d', { willReadFrequently: true }), need = new Set();
  const own = [...dates].map((el) => [el, phaseOf(el.parentElement.dataset.date)]).filter(([, at]) => at != null).map(([el, at]) => { const step = Math.round(at / 360 * STEPS) % STEPS; need.add(step); return [el, at, step]; });
  for (const step of need) paint(pen, step * small, small, step / STEPS * 360, night ? NIGHT : DAY);
  page.style.setProperty('--luc-moons', `url(${strip.toDataURL()})`);
  for (const [el, at, step] of own) el.append(kit.h('i', { class: 'luc-moon', 'aria-hidden': 'true', 'data-at': at.toFixed(1), style: { backgroundPosition: `${step / (STEPS - 1) * 100}% 0` } }));
  // Today's, where there is room for it.
  const art = kit.h('div', { class: 'luc-tonight', 'aria-hidden': 'true' }), rows = [...leaf.querySelectorAll('.db-day')].map((d) => d.dataset.date), many = (n) => new Set(rows.map((d) => d.slice(0, n))).size, all = { lines: rows.length, months: many(7), years: many(4) };
  const day = leaf.querySelector('.db-day.today')?.dataset.date || new Date().toLocaleDateString('sv'); let drawn = '';
  const place = () => {
    if (!page.isConnected) return;
    const u = kit.scale, a = leaf.getBoundingClientRect(), s = side.getBoundingClientRect(), p = page.getBoundingClientRect(), wide = p.right - a.right, is = s.width ? large(all, { w: wide, h: p.bottom - a.top, u }) : null;
    art.hidden = !is; const D = is?.D, x = Math.round(a.right + wide * .5 - D / 2 - s.left), y = Math.round(a.top + is?.top - s.top), key = [D, x, y].join(); if (key === drawn) return; drawn = key; if (art.hidden) return art.replaceChildren();
    Object.assign(art.style, { left: x + 'px', top: y + 'px', width: D + 'px', height: D + 'px' }); if (art.firstChild?.width === Math.round(D * dpr)) return;
    const px = Math.round(D * dpr), at = phaseOf(day);
    inTurns(px, () => page.isConnected && drawn === key, () => { const c = kit.h('canvas', { width: px, height: px }); paint(c.getContext('2d', { willReadFrequently: true }), 0, px, at, night ? NIGHT : PALE); art.dataset.at = at.toFixed(1); art.style.setProperty('--full', (.5 - Math.cos(at * Math.PI / 180) / 2).toFixed(2)); art.replaceChildren(c); });
  };
  // They end with the page, which is all they hold.
  let soon = 0; const again = () => { if (!soon) soon = requestAnimationFrame(() => { soon = 0; place(); }); }, size = new ResizeObserver(again); size.observe(page); size.observe(leaf);
  side.append(art); place();
}
