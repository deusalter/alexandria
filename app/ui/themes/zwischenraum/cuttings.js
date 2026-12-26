// The days beside your pages: photographs cut into strips. Every month is one picture (a year is one, where the months have no names),
// and every day on which you wrote is a strip of it, as long as what you wrote: a month you wrote much in is a picture you can see.
// The red pencil runs beside the days you see, and goes round the end of today.
import { drift, sheet } from '../../js/nothing.js';
import * as kit from '../../js/theme-kit.js';
import { view, wax } from './month.js';

const LEFT = 20, RIGHT = 22; // how far the drawing goes past the column, for the pencil

/** Whether a line is today's, also when today was written elsewhere and stands under the empty box. */
const isToday = (line) => { const list = line.closest('.nts'), now = list.querySelector('.db-day.today')?.dataset.date; return line.dataset.days.split(' ').some((id) => id === 'today' || now && list.querySelector(`.db-day[data-id="${CSS.escape(id)}"]`)?.dataset.date === now); };

/** The lines there are, in groups: each group stands under one name. */
function groups(edge) {
  const all = []; let now = null, name = '';
  for (const x of edge.children) if (x.tagName !== 'I') { name += '/' + x.textContent; now = null; } else { if (!now) all.push(now = { name, lines: [] }); now.lines.push({ y: x.offsetTop + .5, long: x.offsetWidth, today: isToday(x) && !all.some((g) => g.lines.some((l) => l.today)) }); }
  return all;
}

/** How far apart the lines may stand, so that a few days are pictures too and many still have room. */
function space(edge, u) {
  edge.style.setProperty('--z-gap', '2px'); const last = edge.querySelector('i:last-of-type'), gaps = edge.children.length - 1; if (!last || !gaps) return 3;
  const each = Math.max(3, Math.min(26 * u, 3 + (edge.clientHeight * .86 - last.offsetTop) / gaps)), pitch = each < 4 ? 3 : Math.floor(each);
  edge.style.setProperty('--z-gap', pitch - 1 + 'px'); return pitch;
}

/** Prints a dark view longer, until the part of it that is seen is as light as this. */
function lit(photo, y, high, least) {
  const pen = photo.getContext('2d'); pen.globalCompositeOperation = 'screen';
  for (let n = 0; n < 4; n++) { const px = pen.getImageData(0, Math.floor(y), photo.width, Math.max(1, Math.floor(high))).data; let sum = 0, all = 0; for (let i = 0; i < px.length; i += 148) { sum += px[i]; all++; } if (sum / all / 255 >= least) break; pen.globalAlpha = Math.min(1, (least - sum / all / 255) * 4); pen.drawImage(photo, 0, 0); }
}

const prints = new Map(), SHAPES = [.5, 1, 2]; // a picture takes longer than all the rest, and is the same while you write
/** The picture that is cut, and at what height of it the first strip begins. */
function printed(name, w, tall, u, night) {
  const high = w * SHAPES.find((s) => w * s >= tall) || tall, key = [name, w, tall, u, night].join(), had = prints.get(key); if (had) return had; if (prints.size > 40) prints.clear();
  const k = Math.min(1.25, devicePixelRatio || 1) * (tall < 12 * u ? .5 : 1), photo = document.createElement('canvas'), seed = [...name].reduce((s, c) => (s * 31 + c.charCodeAt(0)) % 9973, 7);
  photo.width = Math.round(w * k); photo.height = Math.round(high * k); view(photo, night, seed, 2 + seed % 27);
  const start = Math.max(0, Math.min(photo.height * .55 - tall * k / 2, photo.height - tall * k)); lit(photo, start, tall * k, night ? .34 : .5); // it is cut from a print of one of three shapes, so that it stays the same view as the month grows: the horizon, and more round it
  const it = { photo, start, k }; prints.set(key, it); return it;
}

function draw(el, red, edge, u) {
  const pitch = space(edge, u), w = edge.clientWidth, h = edge.clientHeight, night = kit.state.light === 'night', size = { w: w + (LEFT + RIGHT) * u, h };
  const pen = sheet(el, size), pencil = sheet(red, size), ring = sheet(el, size); for (const p of [pen, pencil, ring]) p.translate(LEFT * u, 0);
  const cut = pitch - (pitch < 5 ? .8 : pitch < 9 ? 1 : 1.6), wander = drift(7), colour = night ? '#b8452a' : '#d24d30'; let far = 0;
  for (const { name, lines } of groups(edge)) {
    const high = lines.length > 1 ? cut : Math.max(cut, 7 * u); // one day alone has room under its name
    const top = lines[0].y - high / 2, tall = lines.at(-1).y + high / 2 - top, { photo, start, k } = printed(name, w, tall, u, night);
    for (const { y, long, today } of lines) {
      const a = y - high / 2, off = (wander(y * 3.1, 2) - .5) * Math.min(3 * u, pitch * .3), rim = Math.min(2 * u, .6 + pitch * .1);
      pen.fillStyle = night ? '#a39c8c' : '#ebe5d6'; pen.fillRect(off, a, long - off, high); // the paper it is printed on: its white edge at both ends
      pen.drawImage(photo, rim * k, start + (a - top) * k, (long - off - 2 * rim) * k, high * k, off + rim, a, long - off - 2 * rim, high);
      if (today) { const r = Math.min(13 * u, Math.max(8 * u, high * .95)), x = long - r * .9, pts = Array.from({ length: 40 }, (_, i) => { const q = -2.2 + i / 39 * 6.7; return [x + Math.cos(q) * r * (1.75 + i * .004), y + Math.sin(q) * r * (.92 + i * .004)]; }); wax(ring, wander, pts, 2.6 * u, colour, u * .6); }
      far = y;
    }
  }
  const way = []; for (let y = -20 * u; y < far + 30 * u; y += 6 * u) way.push([-9.5 * u + (wander(y / (40 * u), 5) - .5) * 3 * u, y]); wax(pencil, wander, way, 4.2 * u, colour, u * .7);
}

/** Beside these days, whenever their lines are drawn: at once, and while you write not before you rest. */
export function cuttings(page) {
  const edge = page.querySelector('.nt-side > .fe'); if (!edge || edge.dataset.cut != null) return; edge.dataset.cut = '';
  const el = kit.h('div', { class: 'z-cut', 'aria-hidden': 'true' }), red = kit.h('div', { class: 'z-seen' }); edge.before(el); let was = '', soon = 0, lines = [];
  // Which days you see changes as you move: the pencil is drawn once, all along, and only what is beside them is shown.
  const seen = () => { const on = lines.filter(([i]) => i.classList.contains('on')).map(([, y]) => y); red.hidden = !on.length; if (on.length) { const least = 8 * kit.scale, a = Math.max(0, on[0] - least), z = Math.max(on.at(-1) + least, a + 2 * least); red.style.clipPath = `inset(${a}px -99px ${edge.clientHeight - z}px -99px)`; } };
  const key = () => [kit.scale, edge.clientWidth, edge.clientHeight, ...[...edge.children].map((x) => x.dataset.days ? x.dataset.days + x.style.width : x.textContent)].join();
  const now = () => {
    if (!edge.isConnected || document.documentElement.dataset.theme !== 'zwischenraum') { watch.disconnect(); sized.disconnect(); moved.disconnect(); el.remove(); delete edge.dataset.cut; return; }
    const is = key(); if (is !== was && edge.clientWidth) { was = is; el.replaceChildren(red); red.replaceChildren(); if (edge.querySelector('i')) draw(el, red, edge, kit.scale); el.dataset.today = [...edge.querySelectorAll('i')].flatMap((i, n) => isToday(i) ? n : []).slice(0, 1).join(); }
    lines = [...edge.querySelectorAll('i')].map((i) => [i, i.offsetTop]); seen();
  };
  const later = (ms) => { clearTimeout(soon); soon = setTimeout(now, ms); };
  const watch = new MutationObserver(() => later(was ? 700 : 0)), moved = new MutationObserver(() => { if (lines[0]?.[0].isConnected) seen(); }), sized = new ResizeObserver(() => later(0));
  watch.observe(edge, { childList: true }); moved.observe(edge, { subtree: true, attributeFilter: ['class'] }); sized.observe(edge);
}
