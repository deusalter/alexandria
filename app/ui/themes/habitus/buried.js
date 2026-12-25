// Beside the trash: a cut through the ground. What you threw away last lies on top, what has lain longest is deepest, a layer for
// each day (or month, or year, when there are many), and the bare rock between two layers is as thick as the time between them.
// What came from one folder is of one kind (fossils.js). A folder is a nest with an egg for each note in it, up to eight, and covered over when none is known.
import { api } from '../../js/archive.js';
import { drift, colours, sheet } from '../../js/nothing.js';
import * as kit from '../../js/theme-kit.js';
import { fossil, kinds, lay } from './fossils.js';
import { dice } from './specimens.js';

const { max, min, sin, round, floor, log } = Math;

/** The rock itself. */
function rock(el, { w, h, u, beds }) {
  const c = colours(el), ink = c('--ground-ink'), leaf = c('--leaf'), pen = sheet(el, { w, h }), r = dice('ground' + beds.length), n = drift(11), fold = (x) => sin(x / w * 3.1 + .6) * 7 * u + (n(x / (46 * u), 3) - .5) * 5 * u, left = (y) => 3 * u + 5 * u * n(9, y / (15 * u)) + 2 * u * n(4, y / (4 * u));
  const top = beds[0].top - 16 * u, line = (y, k = 0) => { const at = new Path2D(); for (let x = 0; x <= w + 4; x += 3 * u) at.lineTo(x, y + fold(x) + (n(x / (13 * u), k + 5) - .5) * 3.4 * u); return at; };
  pen.fillStyle = pen.strokeStyle = ink; pen.lineCap = pen.lineJoin = 'round';
  // The block that was cut out: its left side is broken, at the right it goes on.
  const block = new Path2D(); block.moveTo(w + 4, h + 4); block.lineTo(left(h), h + 4); for (let y = h; y > top + fold(0); y -= 3 * u) block.lineTo(left(y), y); for (let x = left(top); x <= w + 4; x += 3 * u) block.lineTo(x, top + fold(x) + (n(x / (13 * u), 6) - .5) * 3.4 * u); block.closePath();
  pen.save(); pen.clip(block);
  const edges = beds.flatMap((b) => [b.top, b.foot]), kept = new Map(), stroke = (x, y, X, Y, s, a = 1) => { const key = round(s * 6) + ' ' + round(a * 8); let of = kept.get(key); if (!of) kept.set(key, of = new Path2D()); of.moveTo(x, y); of.lineTo(X, Y); }, dot = (x, y, s, a) => stroke(x, y, x + .01, y, s * 2, a);
  // Thousands of dots and strokes: those of one width go down in one.
  const press = () => { for (const [key, of] of kept) { const [s, a] = key.split(' '); pen.lineWidth = max(1, s) / 6 * u; pen.globalAlpha = a / 8; pen.stroke(of); } kept.clear(); };
  // Where something lies the rock is pale, and darker only where it settles.
  for (const b of beds) { pen.save(); const band = new Path2D(); for (let x = 0; x <= w + 4; x += 3 * u) band.lineTo(x, b.top + fold(x)); for (let x = w + 4; x >= 0; x -= 3 * u) band.lineTo(x, b.foot + fold(x)); pen.fillStyle = leaf; pen.globalAlpha = .72; pen.fill(band); pen.restore(); const tall = b.foot - b.top; for (let i = 0; i < w * tall / (26 * u * u); i++) { const x = r() * w, q = r(); if (r() < .1 + q ** 5) dot(x, b.top + tall * q + fold(x), .35 + .5 * r(), .85); } }
  // The bare rock between: each layer its own, by the signs geologists have for them.
  const bare = [[top, beds[0].top], ...beds.map((b, i) => [b.foot, beds[i + 1]?.top ?? h + 20 * u])];
  bare.forEach(([a, z], i) => {
    const tall = z - a, kind = i ? (i - 1) % 4 : 4, y = (x, d) => a + d + fold(x);
    if (i === bare.length - 1) for (let d = 5 * u, k = 0; d < tall; d += (4 + ++k * .55) * u) { const deep = d / max(tall, 300 * u); for (let x = -20 * u * r(); x < w; ) { const l = (8 + 26 * r()) * u; stroke(x, y(x, d), x + l, y(x + l, d), 1.2 - .5 * deep, .95 - .5 * deep); x += l + (4 + (6 + 60 * deep ** 2) * r()) * u; } } // under everything it thins out
    else if (kind === 0) for (let d = 4 * u, k = 0; d < tall; d += 5 * u, k++) for (let x = (k % 2) * 9 * u; x < w; ) { const l = (9 + 20 * r()) * u; stroke(x, y(x, d), x + l, y(x + l, d), .7 + .7 * d / tall, .9); x += l + (4 + 7 * r()) * u; } // shale
    else if (kind === 1) for (let k = 0; k < w * tall / (15 * u * u); k++) { const x = r() * w, q = r() ** .7; dot(x, y(x, tall * q), .45 + .75 * q * r(), .9); } // sand
    else if (kind === 2) for (let d = 0, k = 0; d < tall; d += 12 * u, k++) { let px = null; for (let x = 0; x <= w + 6; x += 6 * u) { if (px !== null) stroke(px, y(px, d), x, y(x, d), 1.1); px = x; } for (let x = (k % 2 ? 6 : 20) * u; x < w; x += (25 + 5 * r()) * u) { stroke(x, y(x, d), x + (r() - .5) * 2 * u, y(x, min(tall, d + 12 * u)), 1); if (d + 12 * u <= tall) for (let j = 1; j < 4; j++) stroke(x - j * 2.6 * u, y(x, d + 9.6 * u), x - j * 2.6 * u + 1 * u, y(x, min(tall, d + 11.6 * u)), .55, .8); } } // lime
    else if (kind === 3) { for (let x = -tall; x < w; x += 4.6 * u) { const p = r() * .35, q = .7 + .3 * r(); stroke(x + tall * p * .9, y(x, tall * (1 - p)), x + tall * q * .9, y(x, tall * (1 - q)), .8 + .4 * r(), .9); } } // slate
    else for (let x = 0; x < w; x += 2.1 * u) { const l = (3 + 8 * r()) * u; stroke(x, y(x, 0), x + (r() - .5) * 2.5 * u, y(x, l), .8, .9); } // the turf
    if (i < bare.length - 1) for (let k = 0; k < w * 1.1 / u; k++) { const x = r() * w, d = r() ** 2 * 12 * u; if (d < tall) dot(x, y(x, tall - d), .4 + .5 * r(), .9); } // it darkens where it lies on what is under it
  });
  press(); pen.globalAlpha = 1; edges.forEach((y, i) => { pen.lineWidth = (i % 2 ? .9 : 1.7) * u; pen.stroke(line(y, i)); }); pen.restore();
  pen.globalAlpha = 1; pen.lineWidth = 2 * u; pen.stroke(block); return fold;
}

let hand = ''; // where it pointed last
const FORMS = 4, made = new Map(); // each kind in a few forms; what was drawn once is used again, here and after Put back
/** The name of a drawing, which is put into parts. As fine as its size asks for, in steps. */
function drawing(it, high, form, parts) {
  const step = round(log(high) / log(1.3)), name = `hb-f-${it.kind}-${it.folder ?? 0}-${it.holds || 0}-${form}-${step}`;
  if (!made.has(name)) { if (made.size > 400) made.clear(); made.set(name, fossil({ ...it, id: 'form ' + form }, 1.3 ** step)); }
  parts.set(name, made.get(name)); return name;
}

/** Draws it into the empty side of the trash, and again when that has another size. */
export async function buried(side) {
  const page = side.closest('.page'), [notes, templates] = await Promise.all(['notes', 'templates'].map((x) => api('GET', `/api/${x}/trash`).then((t) => t.items, () => [])));
  if (!page.isConnected) return;
  const under = (p) => p.split('/').slice(0, -1).join('/'), items = [
    ...notes.map((t) => ({ id: t.id, at: Date.parse(t.trashedAt) || +t.trashedAt || 0, from: under(t.originalPath), kind: t.isDir ? 'folder' : /\.(md|markdown|txt)$/i.test(t.originalPath) ? 'note' : 'file', holds: t.holds?.length || 0 })),
    ...templates.map((t) => ({ id: t.id, at: t.trashedAt, kind: 'template' })),
  ].sort((a, b) => b.at - a.at).map((t, row) => ({ ...t, row })), kind = kinds(items.filter((t) => t.kind === 'note').map((t) => t.from).reverse()), dated = items.filter((t) => t.at); // the rows of the list are in this order
  if (!dated.length) return;
  const el = kit.h('div', { class: 'hb-ground', 'aria-hidden': 'true' }); let drawn = '', marks = new Map(), pointed = null;
  const draw = () => {
    const w = el.clientWidth, h = el.clientHeight, u = kit.scale, key = w + 'x' + h; if (w < 120 || h < 200 || key === drawn) return;
    drawn = key; const { size, beds } = lay(dated, { w, h, u, now: Date.now() }); el.replaceChildren(); const fold = rock(el, { w, h, u, beds }); marks = new Map();
    const parts = new Map(), all = beds.flatMap((b) => b.items.map(({ it, x, y }) => {
      const r = dice('lies ' + it.id), turn = it.kind === 'template' ? 0 : (r() - .5) * 70, k = size * .84 / 104, name = drawing({ ...it, folder: kind.get(it.from) }, size * .84, floor(r() * FORMS), parts);
      return `<use data-at="${it.row}" href="#${name}" transform="translate(${x.toFixed(1)} ${(y + fold(x)).toFixed(1)}) rotate(${turn.toFixed()}) scale(${k.toFixed(3)})"/>`;
    })).join('');
    el.insertAdjacentHTML('beforeend', `<svg class="hb-sp" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}" style="--px:${(104 / size / .84).toFixed(2)}px"><defs>${[...parts].map(([id, d]) => `<g id="${id}">${d}</g>`).join('')}</defs>${all}</svg>`);
    for (const g of el.querySelectorAll('use')) marks.set(+g.dataset.at, g); point(pointed);
  };
  const point = (i) => { marks.get(pointed)?.classList.remove('is-at'); pointed = i; marks.get(i)?.classList.add('is-at'); };
  const leaf = page.querySelector('.nt-leaf'), which = (e) => { const row = e.target.closest?.('.tr-row'), i = row ? [...leaf.querySelectorAll('.tr-row')].indexOf(row) : null; if (i !== pointed) point(i); };
  // The browser says so too when rows move under a hand that is still: then it is not you who points.
  leaf.addEventListener('pointerover', (e) => { const at = e.screenX + ' ' + e.screenY; if (at !== hand) { hand = at; which(e); } }, { passive: true }); leaf.addEventListener('focusin', which); leaf.addEventListener('pointerleave', () => point(null));
  // While the window is being pulled the ground waits until it rests.
  let soon = 0; side.append(el); draw(); new ResizeObserver(() => { clearTimeout(soon); soon = setTimeout(draw, 120); }).observe(el);
  // You may be on a row already: after Put back the next one has the focus before this is here.
  const now = leaf.contains(document.activeElement) ? document.activeElement : leaf.querySelector('.tr-row:hover'); if (now) which({ target: now });
}
