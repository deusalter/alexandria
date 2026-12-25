// Beside the trash: a cut through the ground. What you threw away last lies on top, what has lain longest is deepest, a layer for
// each day (or month, or year, when there are many), and the bare rock between two layers is as thick as the time between them.
// What came from one folder is of one kind (fossils.js). A folder is a nest with an egg for each note in it, as far as they are known.
import { api } from '../../js/archive.js';
import { drift, colours, sheet } from '../../js/nothing.js';
import * as kit from '../../js/theme-kit.js';
import { fossil, kinds, lay } from './fossils.js';
import { dice } from './specimens.js';

const { max, min, sin } = Math;

/** The rock itself. */
function rock(el, { w, h, u, beds }) {
  const c = colours(el), ink = c('--ground-ink'), leaf = c('--leaf'), pen = sheet(el, { w, h }), r = dice('ground' + beds.length), n = drift(11), fold = (x) => sin(x / w * 3.1 + .6) * 7 * u + (n(x / (46 * u), 3) - .5) * 5 * u, left = (y) => 3 * u + 5 * u * n(9, y / (15 * u)) + 2 * u * n(4, y / (4 * u));
  const top = beds[0].top - 16 * u, line = (y, k = 0) => { const at = new Path2D(); for (let x = 0; x <= w + 4; x += 3 * u) at.lineTo(x, y + fold(x) + (n(x / (13 * u), k + 5) - .5) * 3.4 * u); return at; };
  pen.fillStyle = pen.strokeStyle = ink; pen.lineCap = pen.lineJoin = 'round';
  // The block that was cut out: its left side is broken, at the right it goes on.
  const block = new Path2D(); block.moveTo(w + 4, h + 4); block.lineTo(left(h), h + 4); for (let y = h; y > top + fold(0); y -= 3 * u) block.lineTo(left(y), y); for (let x = left(top); x <= w + 4; x += 3 * u) block.lineTo(x, top + fold(x) + (n(x / (13 * u), 6) - .5) * 3.4 * u); block.closePath();
  pen.save(); pen.clip(block);
  const edges = beds.flatMap((b) => [b.top, b.foot]), dot = (x, y, s, a = 1) => { pen.globalAlpha = a; pen.beginPath(); pen.arc(x, y, s * u, 0, 7); pen.fill(); }, stroke = (x, y, X, Y, s, a = 1) => { pen.globalAlpha = a; pen.lineWidth = s * u; pen.beginPath(); pen.moveTo(x, y); pen.lineTo(X, Y); pen.stroke(); };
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
  pen.globalAlpha = 1; edges.forEach((y, i) => { pen.lineWidth = (i % 2 ? .9 : 1.7) * u; pen.stroke(line(y, i)); }); pen.restore();
  pen.globalAlpha = 1; pen.lineWidth = 2 * u; pen.stroke(block); return fold;
}

/** Draws it into the empty side of the trash, and again when that has another size. */
export async function buried(side) {
  const page = side.closest('.page'), [notes, templates] = await Promise.all(['notes', 'templates'].map((x) => api('GET', `/api/${x}/trash`).then((t) => t.items, () => [])));
  if (!page.isConnected) return;
  const under = (p) => p.split('/').slice(0, -1).join('/'), items = [
    ...notes.map((t) => ({ id: t.id, at: Date.parse(t.trashedAt) || +t.trashedAt || 0, from: under(t.originalPath), kind: t.isDir ? 'folder' : /\.(md|markdown|txt)$/i.test(t.originalPath) ? 'note' : 'file', holds: t.holds?.length || 0 })),
    ...templates.map((t) => ({ id: t.id, at: t.trashedAt, kind: 'template' })),
  ].sort((a, b) => b.at - a.at), kind = kinds(items.filter((t) => t.kind === 'note').map((t) => t.from)), dated = items.filter((t) => t.at); // the rows of the list are in this order
  if (!dated.length) return;
  const el = kit.h('div', { class: 'hb-ground', 'aria-hidden': 'true' }); let drawn = '', marks = new Map(), pointed = null;
  const draw = () => {
    const w = el.clientWidth, h = el.clientHeight, u = kit.scale, key = w + 'x' + h; if (w < 120 || h < 200 || key === drawn) return;
    drawn = key; const { size, beds } = lay(dated, { w, h, u, now: Date.now() }); el.replaceChildren(); const fold = rock(el, { w, h, u, beds }); marks = new Map();
    const all = beds.flatMap((b) => b.items.map(({ it, x, y }) => { const turn = it.kind === 'template' ? 0 : (dice('lies ' + it.id)() - .5) * 70; return `<g data-at="${items.indexOf(it)}" transform="translate(${x.toFixed(1)} ${(y + fold(x)).toFixed(1)}) rotate(${turn.toFixed()}) scale(${(size * .84 / 104).toFixed(3)})">${fossil({ ...it, folder: kind.get(it.from) }, size * .84)}</g>`; })).join('');
    el.insertAdjacentHTML('beforeend', `<svg class="hb-sp" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}" style="--px:${(104 / size / .84).toFixed(2)}px">${all}</svg>`);
    for (const g of el.querySelectorAll('g')) marks.set(+g.dataset.at, g); point(pointed);
  };
  const point = (i) => { marks.get(pointed)?.classList.remove('is-at'); pointed = i; marks.get(i)?.classList.add('is-at'); };
  const leaf = page.querySelector('.nt-leaf'), which = (e) => { const row = e.target.closest?.('.tr-row'), i = row ? [...leaf.querySelectorAll('.tr-row')].indexOf(row) : null; if (i !== pointed) point(i); };
  leaf.addEventListener('pointerover', which, { passive: true }); leaf.addEventListener('focusin', which); leaf.addEventListener('pointerleave', () => point(null));
  side.append(el); new ResizeObserver(draw).observe(el);
}
