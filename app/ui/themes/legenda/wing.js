// The days beside your pages: a bird's wing, stretched upwards. Each day on which you wrote is a feather, as long as what you
// wrote on it, the newest at the tip; its pencil is that of its month, or of the newest of its days where it stands for several. Below them, where there is room, stands the bird.
import { sheet } from '../../js/nothing.js';
import * as kit from '../../js/theme-kit.js';
import { hand } from './hand.js';

const MONTHS = 'January February March April May June July August September October November December'.split(' '), LEFT = 26;
const PENCILS = ['lilac cerulean', 'cerulean lilac', 'leaf lilac', 'yolk leaf', 'leaf yolk', 'yolk pink', 'tomato yolk', 'pink tomato', 'yolk sepia', 'sepia tomato', 'lilac sepia', 'cerulean leaf'].map((p) => p.split(' ').map((c) => '--lg-' + c));

/** The month of each line, from the days on the page: a line is one of them, or as many as the others, and none goes over the end
    of a year. Of several days it is that of the first, the newest. A day with nothing on it, as today may be, has no line. */
function monthsOf(edge) {
  const n = edge.querySelectorAll('i').length, rows = [...edge.closest('.nts').querySelectorAll('.db [data-date]')], said = (x) => { const m = kit.A.get(x.dataset.id); return !m || (m.text ? m.text.join('').trim() : m.note || m.quote); };
  const all = rows.filter(said).map((x) => x.dataset.date), before = rows.filter((x) => x.dataset.id !== 'today' && said(x)).map((x) => x.dataset.date);
  for (const dates of [all, before]) for (let each = Math.max(1, Math.floor(dates.length / n)); (each - 1) * n <= dates.length; each++) {
    const firsts = []; for (let i = 0; i < dates.length;) { firsts.push(dates[i]); const year = dates[i].slice(0, 4), to = i + each; do i++; while (i < to && dates[i]?.slice(0, 4) === year); }
    if (firsts.length === n) return firsts.map((d) => +d.slice(5, 7) - 1);
  }
  let k = 0; return [...edge.children].flatMap((x) => { if (x.tagName === 'I') return [k]; k = Math.max(0, MONTHS.indexOf(x.textContent)); return []; }); // the names there are
}

function draw(el, edge, u) {
  el.replaceChildren(); if (!edge.querySelector('i')) return;
  const w = edge.clientWidth + LEFT * u, h = edge.clientHeight, to = sheet(el, { w, h }), { c, r, line, lines, curve, ring, shape, wipe, pencil } = hand(el, to, u, 41); to.translate(LEFT * u, 0);
  const months = monthsOf(edge), days = [...edge.querySelectorAll('i')].map((x, i) => ({ y: x.offsetTop, long: x.offsetWidth, month: months[i] }));
  const feather = ({ y, long, month }, i) => {
    const a = y - 2.5 * u, b = y + 8.5 * u, round = Math.min(15 * u, long * .4), x0 = -9 * u;
    const top = curve([[x0, y - 1.5 * u], [long * .3, a], [long * .6, a], [long - round, a + .4 * u], [long - round * .4, a + .8 * u], [long, y + .4 * u], [long, y + 2 * u]], 12), low = curve([[long, y + 2 * u], [long - round * .1, y + 5.5 * u], [long - round * .5, b], [long - round, b], [long * .6, b + .6 * u], [long * .3, b], [x0, y + 3 * u]], 12), whole = [...top, ...low];
    wipe(whole); pencil(whole, ...PENCILS[month]);
    if (i && y - days[i - 1].y <= 7 * u) { line(whole, .85, .25); return; } // the newer one lies on it: its edge is seen below, and all round where it is longer
    const barbs = []; for (let x = long - 5 * u; x > 0; x -= (7 + 3 * r()) * u) barbs.push([[x, y + 1.2 * u], [x - 5 * u, y + 7 * u]]); lines(barbs, .8);
    line(whole, 1.25, .3); line([[x0, y + .5 * u], [long * .5, y + .6 * u], [long - 3 * u, y + 1.6 * u]], 1.1, .2);
  };
  const end = days.at(-1), room = h - end.y - 30 * u, S = Math.min(1, room / (210 * u), edge.clientWidth / (236 * u)), stands = S > .55, q = S * u, foot = end.y + 26 * u;
  const p = (x, y) => [(x - 14) * q, foot + y * q];

  const paint = (pts) => { wipe(pts); pencil(pts, ...PENCILS[days[0].month]); };
  // The bird, in the pencil of the feather at the tip.
  if (stands) {
    for (const [x, y] of [[-6, 172], [2, 186], [14, 197], [29, 203]]) { const t = [...curve([p(56, 132), p(40, 142), p(x + 8, y - 26), p(x, y - 5)], 14), ...curve([p(x, y - 5), p(x - 1, y + 4), p(x + 10, y + 3), p(x + 14, y - 2)], 6), ...curve([p(x + 14, y - 2), p(x + 24, y - 18), p(62, 162), p(76, 148)], 14)]; paint(t); line([...t, t[0]], 2, .5); }
    for (const x of [100, 122]) { line(curve([p(x, 150), p(x - 3, 164), p(x - 5, 176), p(x - 1, 194)], 10), 2.8, .5); for (const d of [-13, 3, 16]) line(curve([p(x - 1, 194), p(x - 1 + d * .4, 195), p(x - 1 + d * .8, 197), p(x - 1 + d, 203)], 6), 2.2, .3); }
    for (const [x, y] of [[124, -10], [138, -14], [153, -10]]) { line(curve([p(146, 18), p(144, 8), p(x + 5, y + 8), p(x, y)], 8), 2, .4); line(ring(...p(x, y - 3), 2.6 * q, 10), 1.8, .2); }
    const beak = [...curve([p(172, 27), p(184, 24), p(200, 26), p(212, 36)], 10), ...curve([p(212, 36), p(200, 40), p(190, 44), p(176, 50)], 10)]; line(beak, 2.6, .5); line(curve([p(210, 36), p(198, 36), p(188, 37), p(175, 40)], 10), 1.8, .4);
    const body = curve([p(108, 48), p(116, 8), p(168, 6), p(176, 38), p(180, 58), p(172, 72), p(174, 92), p(176, 134), p(134, 162), p(98, 160), p(76, 160), p(58, 160), p(40, 152), p(30, 128), p(40, 100), p(62, 80), p(78, 66), p(98, 64), p(108, 48)], 20); paint(body); line(body, 3.2, .8);
    for (let y = 0; y < 5; y++) for (let x = 0; x < 4; x++) { const [a, b] = p(92 + x * 17 + (y % 2) * 8 - y * 3, 80 + y * 14); line(curve([[a, b], [a, b + 10 * q], [a + 14 * q, b + 10 * q], [a + 14 * q, b]], 8), 1.4, .4); }
    const eye = p(150, 36), out = ring(...eye, 11 * q); wipe(out); line(out, 2.5, .4); to.globalAlpha = 1; to.fillStyle = c('--p-you'); to.fill(shape(ring(eye[0] - 3 * q, eye[1] - 3 * q, 4.8 * q)));
  }
  for (let i = days.length; i--;) feather(days[i], i);
  // Its arm, from the newest day to the shoulder.
  const y0 = days[0].y - 11 * u, y1 = stands ? foot + 62 * q : end.y + 26 * u, y = (t) => y0 + (y1 - y0) * t, x = (v) => v * u;
  const outer = curve([[x(-8), y0], [x(-14), y0 + 4 * u], [x(-15), y0 + 12 * u], [x(-15), y(.12)], [x(-17), y(.4)], [x(-21), y(.6)], [x(-22), y(.9)], ...(stands ? [[x(-22), foot + 96 * q], p(22, 122), p(58, 122)] : [[x(-21), y1], [x(-16), y1 + 4 * u], [x(-12), y1]])], 34), inner = curve([...(stands ? [p(58, 122), p(84, 118), p(84, 84), p(56, 66), p(34, 50), p(14, 30)] : [[x(-12), y1], [x(-8), y1 - 4 * u], [x(-7), y1 - 14 * u], [x(-6), end.y + 12 * u], [x(-6), end.y + 10 * u], [x(-6), end.y + 9 * u]]), [x(-5), end.y + 9 * u], [x(-5), y(.6)], [x(-6), y(.3)], [x(-8), y0]], 34), arm = [...outer, ...inner];
  paint(arm); line(arm, 2.6, .7);
}

/** The ring on its wing, bent round it by hand: from the first day you see to the last, and never so narrow that it is lost. */
function ring(at, [from, to], tall, u) {
  const n = kit.wander(Math.round(from)), w = (k) => .7 * u * n(k), high = Math.max(8.5 * u, to - from + 6 * u), a = Math.max(2 * u, (from + to) / 2 + u - high / 2), b = a + high, t = tall ? (from + to) / 2 / tall : 0;
  const l = (30 - 18 - 6 * t) * u, r = (30 - 3) * u, k = 2.6 * u, bow = 2.4 * u, mid = (l + r) / 2, s = (...at) => at.map((v) => v.toFixed(1)).join(' '), line = (y, i) => `M${s(l + u, y + w(i))}Q${s(mid + w(i + 1), y + bow * 1.6)} ${s(r - u, y + w(i + 2))}`;
  at.children[0].setAttribute('d', `M${s(l + k, a + w(1))}Q${s(mid + w(2), a + bow * 1.4)} ${s(r - k, a + w(3))}Q${s(r + w(4), a)} ${s(r + w(5), a + k)}Q${s(r + 1.2 * u, (a + b) / 2)} ${s(r + w(6), b - k)}Q${s(r, b)} ${s(r - k, b + w(7))}Q${s(mid + w(8), b + bow * 1.4)} ${s(l + k, b + w(9))}Q${s(l, b)} ${s(l + w(10), b - k)}Q${s(l - 1.2 * u, (a + b) / 2)} ${s(l + w(11), a + k)}Q${s(l, a)} ${s(l + k, a + w(12))}Z`);
  at.children[1].setAttribute('d', high > 14 * u ? line(a + 3.2 * u, 20) + line(b - 3.4 * u, 30) : '');
  at.children[0].setAttribute('stroke-width', 2 * u); at.children[1].setAttribute('stroke-width', 1.1 * u);
}

/** Beside these days, whenever their lines are drawn: at once, and while you write not before you rest. */
export function wing(page) {
  const edge = page.querySelector('.nt-side > .fe'); if (!edge || edge.dataset.wing) return;
  const el = kit.h('div', { class: 'lg-wing', 'aria-hidden': 'true' }); edge.before(el); let was = '', size = '', soon = 0, lines = [], seen = '';
  const band = kit.shape('svg', { class: 'lg-ring' }); band.append(kit.shape('path', { fill: 'var(--lg-yolk)', stroke: 'var(--accent)', 'stroke-linejoin': 'round' }), kit.shape('path', { fill: 'none', stroke: 'var(--accent)', 'stroke-linecap': 'round' }));
  // Which days you see changes as you move; where their lines stand is measured when these are made.
  const measure = () => { lines = [...edge.querySelectorAll('i')].map((i) => [i, i.offsetTop]); };
  const round = () => { if (lines.length && !lines[0][0].isConnected) measure(); const on = lines.filter(([i]) => i.classList.contains('on')), key = on.length ? [on[0][1], on.at(-1)[1]] : null, is = String(key) + size; if (is === seen) return; seen = is; band.style.display = key ? '' : 'none'; if (key) ring(band, key, lines.at(-1)[1], kit.scale); };
  const now = () => {
    if (!edge.isConnected) { watch.disconnect(); sized.disconnect(); moved.disconnect(); return; }
    size = [kit.scale, edge.clientWidth, edge.clientHeight].join(); const key = size + [...edge.children].map((x) => (x.tagName === 'I' ? x.offsetTop + ':' + x.offsetWidth : x.textContent)).join(); measure(); if (key === was) { seen = ''; round(); return; }
    was = key; draw(el, edge, kit.scale); if (lines.length) el.append(band); seen = ''; round(); edge.dataset.wing = '';
  };
  const again = () => { clearTimeout(soon); if (was && size === [kit.scale, edge.clientWidth, edge.clientHeight].join()) soon = setTimeout(now, 900); else soon = setTimeout(now); };
  const watch = new MutationObserver(again), sized = new ResizeObserver(again), moved = new MutationObserver(round); watch.observe(edge, { childList: true }); moved.observe(edge, { subtree: true, attributeFilter: ['class'] }); sized.observe(edge);
}
