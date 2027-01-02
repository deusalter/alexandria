// The days beside your daybook: one cloth, hung from the line under the head of the page. Every line of a day is a weft, shot in from the
// left as far as you wrote and beaten up against the day after it, in the dye of its month, one month in plain weave and the next in
// twill. Where a name stands the warp is left out, where you wrote nothing it is bare, and below your first day it is knotted into a fringe.
import * as kit from '../../js/theme-kit.js';

const END = 3, PICK = 3, DEEP = 3; // one end of warp and one pick of weft, in pixels: a line of the page and the air under it are one pick; and how many a day has where nothing stands under it
const MONTHS = 'January February March April May June July August September October November December'.split(' '), DYES = ['ink', 'violet', 'leaf', 'azur', 'rose', 'lapis', 'scarlet', 'leaf', 'violet', 'scarlet', 'ink', 'lapis']; // of each month; marigold is for the days you see

/** The month of each line, 0 to 11: from the names there are, or from the days on the page, so many to a line and none over the end of a year. */
export function monthsOf(edge, rows) {
  const lines = edge.querySelectorAll('i').length;
  if (edge.querySelector('.fe-month')) { let m = 0; return [...edge.children].flatMap((c) => { if (c.tagName === 'I') return [m]; if (c.matches('.fe-month')) m = MONTHS.indexOf(c.textContent); return []; }); }
  const said = rows.filter((r) => { const a = kit.A.get(r.dataset.id); return !a || (a.text ? a.text.join('').trim() : a.note || a.quote); }), dates = (all) => all.map((r) => r.dataset.date);
  for (const all of [dates(said), dates(said.filter((r) => r.dataset.id !== 'today'))]) for (let each = Math.max(1, Math.floor(all.length / lines)); (each - 1) * lines <= all.length; each++) {
    const firsts = []; for (let i = 0; i < all.length;) { const year = all[i].slice(0, 4), to = i + each; firsts.push(+all[i].slice(5, 7) - 1); do i++; while (i < to && all[i]?.slice(0, 4) === year); }
    if (firsts.length === lines) return firsts;
  }
  return Array(lines).fill(0);
}

/** One repeat of a weave, four ends by four picks: every thread that lies on top is a short bead with its light. */
function repeat(tint, dye, twill, night, by) {
  const c = kit.h('canvas', { width: END * 4 * by, height: PICK * 4 * by }), g = c.getContext('2d'), lift = night ? dye === 'ink' ? .3 : .08 : 0; g.scale(by, by); g.lineCap = 'round'; g.fillStyle = tint(dye, .16 + lift); g.fillRect(0, 0, END * 4, PICK * 4);
  for (let p = 0; p < 4; p++) for (let i = 0; i < 4; i++) {
    const tone = (twill ? (i + p) % 4 < 2 : (i + p) % 2 === 0) ? twill ? .52 : .46 : .28, y = (p + .5) * PICK;
    for (const [off, more, wide] of [[0, 0, 2.3], [-.5, .15, .7]]) { g.strokeStyle = tint(dye, Math.min(.95, tone + more + lift)); g.lineWidth = wide; g.beginPath(); g.moveTo(i * END + .7, y + off + .4); g.lineTo((i + 1) * END - .7, y + off - .4); g.stroke(); }
  }
  return c;
}

function draw(edge, cloth, rows, tint, night) {
  const u = kit.scale, W = edge.clientWidth, top = edge.offsetTop, H = top + edge.clientHeight, by = Math.max(2, Math.ceil(devicePixelRatio || 1)), all = [...edge.children].map((c) => ({ line: c.tagName === 'I', y: top + c.offsetTop, h: c.offsetHeight, w: c.offsetWidth })), lines = W ? all.filter((o) => o.line) : []; // in a narrow window there is no room beside the page
  edge.classList.toggle('sv-woven-days', !!lines.length); cloth.hidden = !lines.length; if (!lines.length) return;
  Object.assign(cloth, { width: W * by, height: H * by }); Object.assign(cloth.style, { width: W + 'px', height: H + 'px' }); const g = cloth.getContext('2d'); g.scale(by, by); g.lineCap = 'round';
  const months = monthsOf(edge, rows), last = lines.at(-1).y + DEEP * PICK, foot = Math.min(H - 2, last + 46 * u), knot = Math.min(foot, last + 13 * u), sway = kit.wander(7);
  // The warp, from that line down to the knots: silk as it is before the dye.
  const raw = night ? ['#6B604E', '#A7977A'] : ['#CDBE9F', '#A08E6C'], ends = Math.floor(W / END), x = (i) => (i + .5) * END, thread = (d, colour, wide) => { g.strokeStyle = colour; g.lineWidth = wide; g.stroke(new Path2D(d)); };
  let warp = ''; for (let i = 0; i < ends; i += 2) warp += `M${x(i)} 0V${last}`; thread(warp, raw[0], 1);
  all.forEach((o, i) => { const next = all[i + 1]; if (!o.line) g.clearRect(0, o.y - 1, Math.max(o.w, next && !next.line ? next.w : 0) + 6 * u, (next?.y ?? H) - o.y); });
  // Its fringe: some eight ends to a knot, and below it they hang loose.
  const bunch = 2 * Math.ceil(ends / 2 / Math.max(1, Math.round(ends / 16))); let fringe = '', knots = ''; for (let i = 0; i < ends; i += bunch) { const some = Math.min(bunch, ends - i), mid = x(i + (some - 2) / 2); for (let k = 0; k < some; k += 2) { const a = x(i + k), way = (k - (some - 2) / 2) / 16, out = mid + way * 11 * u + 2.5 * u * sway(i * 3 + k); fringe += `M${a} ${last}Q${a} ${knot - 4 * u} ${mid} ${knot}Q${out} ${knot + 5 * u} ${out} ${foot - 5 * u * Math.abs(sway(i + k * 1.7))}`; } knots += `M${mid - 1.4 * u} ${knot - .8 * u}l${2.8 * u} ${1.4 * u}`; }
  thread(fringe, raw[0], 1); thread(knots, raw[1], 3.4 * u);
  // The days, the oldest first. Each has the pick at its line for itself, so that a short one is seen under a long one, and more below it only where there is room.
  const cells = new Map(), pattern = (m) => { if (!cells.has(m)) cells.set(m, g.createPattern(repeat(tint, DYES[m], m % 2 === 1, night, by), 'repeat')); return cells.get(m); };
  for (let i = lines.length; i--;) {
    const { y, w } = lines[i], under = all[all.indexOf(lines[i]) + 1], deep = under?.line ? Math.max(1, Math.min(DEEP, Math.floor((under.y - y) / PICK))) : DEEP, dye = DYES[months[i]], loose = Math.min(8 * u, w * .3), shift = (Math.round(y / PICK) % 4) * PICK, p = pattern(months[i]); p.setTransform(new DOMMatrix([1 / by, 0, 0, 1 / by, 0, -shift]));
    g.save(); g.translate(0, y - 1); g.fillStyle = p; g.fillRect(0, 0, w - loose, deep * PICK); g.fillStyle = tint(dye, night ? .1 : .14); g.fillRect(w - loose - .8, 0, .8, deep * PICK); if (!under?.line) g.fillRect(0, deep * PICK - .5, w - loose, .7);
    let tail = ''; for (let k = 0; k < deep; k++) tail += `M${w - loose - 1} ${(k + .5) * PICK}q${loose * .5} ${(k - 1) * .5} ${loose + 1 - (k ? loose * (.25 + .2 * Math.abs(sway(i * 2.7 + k))) : .4)} ${(k - .4) * 1.1}`; thread(tail, tint(dye, night ? .62 : .42), 1); g.restore();
  }
}

/** Beside these days, whenever the page has drawn their lines: they come after it, and again when a day has more words. */
export function hangDays(page, tint, night) {
  const side = page.querySelector('.nts.days > .nt-side'); if (!side || 'hung' in side.dataset) return; side.dataset.hung = '';
  const cloth = kit.h('canvas', { class: 'sv-days', 'aria-hidden': 'true' }); let edge = null, lastW = -1, lastH = -1, ro = null; side.style.setProperty('--sv-seen', `url(${repeat(tint, 'sun', false, night, 3).toDataURL()})`);
  const now = () => { if (!edge?.isConnected) return; lastW = edge.clientWidth; lastH = edge.clientHeight; draw(edge, cloth, [...page.querySelectorAll('.db-day')], tint, night); };
  const find = () => {
    const it = side.querySelector(':scope > .fe'); if (!it || it === edge) return; edge = it; lastW = lastH = -1; ro?.disconnect();
    if (it.previousElementSibling?.matches('.sv-days')) return; // a page drawn afresh brings its own
    edge.before(cloth); new MutationObserver(now).observe(edge, { childList: true });
    ro = new ResizeObserver(() => { if (!edge?.isConnected) { ro.disconnect(); return; } if (edge.clientWidth !== lastW || edge.clientHeight !== lastH) now(); });
    ro.observe(edge); now();
  };
  new MutationObserver(find).observe(side, { childList: true }); find();
}
