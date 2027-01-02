// The vine beside a page. In a book it grows down from the flower at the head of the chapter: every book has a flower of its
// own colour, with a blossom for each passage you marked in that chapter, up to seven, and only a bud while there is none.
// Where a note stands, it puts out a pair of leaves, coloured if the note is yours. grow.js is the pen, wash.js the colour.
import * as kit from '../../js/theme-kit.js';
import { Grow as G } from './grow.js';
import { glaze, Wash } from './wash.js';

export const dyeOf = (book) => FLOWERS[G.hashStr(book) % FLOWERS.length]; // every book has its own
const PIG = ['#E0A92E', '#B8324A', '#2D5FA8', '#2F7F62', '#C2491F'], GREEN = 3, FLOWERS = [1, 0, 4, 2];
const rgb = (c) => [1, 3, 5].map((i) => parseInt(c.slice(i, i + 2), 16) / 255), n = (v) => +v.toFixed(1);
const PETALS = [0, 1, 2, 3, 4].map((k) => -Math.PI / 2 + k * Math.PI * .4);

// ---------- the colour: every blossom, bud and leaf is painted once for a scale and a light, away from the page ----------
const CELL = 44, ACROSS = 5, CELLS = [...PIG.map((_, i) => 'leaf' + i), ...FLOWERS.map((i) => 'open' + i), ...FLOWERS.map((i) => 'bud' + i)];
let coat = null;
export function painted(z, night) {
  const key = [n(z), night].join(); if (coat?.key === key) return coat.cells; coat?.stop();
  const pots = PIG.map(() => []), hearts = [], mine = coat = { key, cells: null, stop() {} };
  CELLS.forEach((name, c) => {
    const x = (c % ACROSS + .5) * CELL, y = (Math.floor(c / ACROSS) + .5) * CELL, pig = +name.at(-1);
    if (name.startsWith('leaf')) pots[pig].push([x + 1, y + 1.5, 6.5, .6, 7, 0, 1]);
    else if (name.startsWith('open')) { pots[pig].push(...PETALS.map((a) => [x + .8 + Math.cos(a) * 7, y + .8 + Math.sin(a) * 7, 2.6, .8, 5.4, a, 1])); hearts.push([x, y, .4, .4, 3.4, 0, 1]); }
    else { pots[pig].push([x + .6, y - 3, .8, 4, 6, 0, 1]); pots[GREEN].push([x, y + 6.5, 1, .8, 4.2, 0, 1]); }
  });
  const layer = (color, blobs, more) => ({ color, night: color.map((v) => v * .88 + .06), blobs: blobs.map((b) => b.map((v, i) => (i < 5 ? v * z : v))), dens: .92, edge: .55, gran: .5, bloom: .3, wob: 2.6 * z, soft: .035, ...more });
  mine.stop = Wash.away([{ x: 0, y: 0, w: ACROSS * CELL * z, h: Math.ceil(CELLS.length / ACROSS) * CELL * z, dpr: Math.min(2, devicePixelRatio || 1), night, seed: 5, sheet: night ? [0, 0, 0] : [1, 1, 1],
    layers: [...pots.map((blobs, i) => layer(rgb(PIG[i]), blobs, { seed: i })), layer([.42, .2, .08], hearts, { dens: .8, wob: z })] }], ([picture]) => {
    const all = document.createElement('canvas'); glaze(all, picture, night);
    const wide = all.width / ACROSS; mine.cells = {};
    CELLS.forEach((name, c) => { const one = document.createElement('canvas'); one.width = one.height = Math.ceil(wide); one.getContext('2d', { willReadFrequently: true }).drawImage(all, -(c % ACROSS) * wide, -Math.floor(c / ACROSS) * wide); mine.cells[name] = one.toDataURL(); });
    if (coat === mine) document.querySelectorAll('.m-tint:not([href])').forEach((e) => colour(e, mine.cells));
  });
  return null;
}
/** Until it is painted, and where nothing can be painted, a shape is filled flat. */
function colour(e, cells) { e.setAttribute('href', cells[e.dataset.cell]); e.previousElementSibling?.remove(); }

// ---------- what it is made of, in units, each around its own middle ----------
const petal = (a) => { const at = (r, w) => `${n(Math.cos(a) * r - Math.sin(a) * w)} ${n(Math.sin(a) * r + Math.cos(a) * w)}`; return `M${at(2, 0)}C${at(5, 4.6)} ${at(12, 5.2)} ${at(12.6, .4)}C${at(12, -5)} ${at(5, -4.4)} ${at(2, 0)}`; };
const SHAPES = {
  leaf: ['M-13 0C-6 -7.4 5 -7 13 0C5 6.4 -6 6.8 -13 0', 'M-13 0Q-2 -1.4 9 -.2M-5 -.8L-1 -4M0 -.9L4 -3.6M-3 -.6L1 3.2M2 -.6L6 2.4'],
  open: [PETALS.map(petal).join(''), PETALS.map((a) => `M${n(Math.cos(a) * 3.4)} ${n(Math.sin(a) * 3.4)}L${n(Math.cos(a + .1) * 8)} ${n(Math.sin(a + .1) * 8)}`).join('')],
  bud: ['M0 8C-6.4 5 -6 -5 0 -11.5C6 -5 6.4 5 0 8', 'M0 8C-1.6 3 -1.4 -4 0 -11.5M0 8C-5.4 7 -6 3 -5 .4C-3 2 -1 5 0 8C1 5 3 2 5 .4C6 3 5.4 7 0 8'],
};
export function piece(kind, pig, x, y, turn, size, { z, ink, cells }) {
  const g = kit.shape('g', { class: 'm-' + kind, transform: `translate(${n(x)} ${n(y)}) rotate(${n(turn)}) scale(${+(size * z).toFixed(3)})` }), [edge, veins] = SHAPES[kind];
  const tint = kit.shape('image', { class: 'm-tint', x: -CELL / 2, y: -CELL / 2, width: CELL, height: CELL }); tint.dataset.cell = kind + pig;
  if (pig != null) { g.append(kit.shape('path', { d: edge, fill: PIG[pig], opacity: .55 }), tint); if (cells) colour(tint, cells); }
  g.append(kit.shape('path', { d: edge, fill: 'none', stroke: ink, 'stroke-width': 1, 'stroke-linejoin': 'round' }), kit.shape('path', { d: veins, fill: 'none', stroke: ink, 'stroke-width': .6, 'stroke-linecap': 'round', opacity: .75 }));
  if (kind === 'open') g.append(kit.shape('circle', { r: 1.7, fill: ink }));
  return g;
}

// Where the blossoms stand, from the first marked passage to the seventh: to the left of the vine and above its top, and how large.
const TALL = 132, SPRAY = [[-20, 48, 1.5], [-62, 62, 1.3], [-46, 22, 1.05], [-88, 32, 1], [-3, 86, .72], [-94, 76, .9], [-120, 52, .74]];

const drawn = new WeakMap(); // the page laid out again with nothing moved in it keeps its vine: a long chapter has a long one
export function vine(el, ctx) {
  const P = ctx.page; if (!P || !P.items || (!P.right.offsetWidth && !P.page.classList.contains('full-book'))) return; // no margin, no vine
  const pageR = P.page.getBoundingClientRect(), bodyR = P.body.getBoundingClientRect(), rightR = P.right.getBoundingClientRect();
  // the page may be drawn zoomed on a large monitor (--ax-scale): rects come back zoomed, offsets do not
  const z = parseFloat(getComputedStyle(P.body).zoom) || 1, marginRight = rightR.right - pageR.left;
  if (pageR.width - marginRight < 22 * z) return; // no gutter outside the margin: it would touch the words
  const night = ctx.light === 'night', ink = night ? '#cdb48e' : '#3B2416', reader = ctx.surface === 'reader', scrolled = P.page.classList.contains('scrolled');
  const x0 = Math.min(marginRight + 20 * z, pageR.width - 20 * z); // clear of the words on one side and of the window’s scroll bar on the other
  // In the Studio the leaves run with the text past a vine that stands still, so there it is all but straight.
  const sway = P.layer ? 2.6 * z : Math.min(8 * z, Math.max(2, Math.min(x0 - marginRight - 10 * z, pageR.width - x0 - 8 * z)));
  // Studio draws its leaves separately as notes enter the margin. A bare
  // stem needs no painted flowers or leaves.
  const top = bodyR.top - pageR.top, H = Math.max(P.body.offsetHeight * z, P.layer ? (P.view?.contentDOM?.offsetHeight || 0) * z : 0), look = { z, ink, cells: P.layer && !reader ? null : painted(z, night) };
  const book = (reader && kit.A.get(P.id)?.workId) || P.id || '', seed = G.hashStr(P.id || 'vine') % 997, r = G.rng(seed);
  // The flower stands where the chapter begins, not at the head of its other pages, and never where a note is.
  const narrowFull = P.page.classList.contains('full-book') && P.page.classList.contains('narrow');
  const title = P.col.querySelector('.text-head'), notes = (P.items.right || []).filter((it) => (it.el.parentNode === P.right || (narrowFull && it.kind === 'yours')) && it._top != null);
  const flowers = reader && (scrolled || !title || !P.seen || !!P.seen(title)) && !notes.some((it) => it._top < TALL + 8);
  const foot = P.right.classList.contains('brim') ? rightR.bottom - pageR.top - 24 * z : Infinity; // a margin that scrolls: what is below is not in sight
  // It ends with its chapter: the next one has a flower of its own at its head.
  const end = top + H + (reader && scrolled ? -18 * z : scrolled ? 0 : 40), head = top + (flowers ? TALL * z : 0);
  const svgW = Math.max(0, pageR.width), svgH = end + 20 * z;
  if (svgW <= 0 || svgH <= 0) return;
  const g = kit.shape('svg', { class: 'm-vine', 'aria-hidden': 'true', width: svgW, height: svgH });
  const marks = Math.min(SPRAY.length, P.chapter?.marks?.length || 0), shape = [P.id, x0, z, head, end, sway, night].join(), key = [shape, svgW, marginRight, flowers, marks, foot, P.right.offsetWidth, notes.map((it) => it._top + it.kind)].join(), was = drawn.get(P);
  if (!P.layer && was?.key === key) { if (look.cells) was.g.querySelectorAll('.m-tint:not([href])').forEach((e) => colour(e, look.cells)); el.append(was.g); return; }
  const slow = kit.wander(seed), quick = kit.wander(seed + 7), xAt = (y) => x0 + sway * (.72 * slow((y - head) / (150 * z)) + .28 * quick((y - head) / (52 * z))) * Math.min(1, Math.max(0, y - head) / (70 * z));
  const line = (d, w, more) => kit.shape('path', { d, fill: 'none', stroke: ink, 'stroke-width': n(w * z), 'stroke-linecap': 'round', ...more });
  const stem = (off) => { const step = 24 * z, start = P.layer ? Math.max(head, -48 * z) : head; let x = xAt(start) + off(start), d = `M${n(x)} ${n(start)}`; for (let y = start; y < end;) { const y2 = Math.min(end, y + step), x2 = xAt(y2) + off(y2); d += `Q${n(x)} ${n(y)} ${n((x + x2) / 2)} ${n((y + y2) / 2)}`; x = x2; y = y2; if (y >= end) d += `L${n(x)} ${n(y)}`; } return d; };
  const swell = kit.wander(seed + 13), stems = was?.shape === shape ? was.stems : [line(stem(() => 0), 1.5), line(stem((y) => (.4 + .7 * swell(y / (90 * z))) * z), 1.1, { opacity: .85 })];
  g.append(...stems); drawn.set(P, { shape, key, stems, g });

  // A coil hangs from the stem and winds itself up.
  const coil = (x, y, side, wide, long) => {
    let d = `M${n(x)} ${n(y)}C${n(x + side * wide * .3)} ${n(y + long * .4)} ${n(x)} ${n(y + long * .7)} ${n(x)} ${n(y + long)}`, at = 0, w = wide;
    for (let i = 0; i < 4; i++, w *= .74) { at += (i % 2 ? -2 : 2) * w; d += `A${n(w)} ${n(w)} 0 0 ${side > 0 ? 0 : 1} ${n(x + side * at)} ${n(y + long)}`; } return d;
  };
  if (reader && scrolled) g.append(line(coil(xAt(end), end, -1, 6 * z, 10 * z), 1.4)); // where the chapter is over

  // Here and there it feels for something to hold on to, but not where a leaf is.
  let coils = '';
  if (!P.layer) for (let y = head + (120 + r() * 80) * z, side = 1; y < end - 60 * z; y += (190 + r() * 150) * z, side = -side) {
    if (notes.some((it) => Math.abs(top + it._top * z - y) < 46 * z)) continue;
    const x = xAt(y), wide = Math.min(13 * z, side > 0 ? pageR.width - x - 7 * z : x - marginRight - 5 * z) / 2; if (wide > 3 * z) coils += coil(x, y, side, wide, (15 + r() * 8) * z);
  }
  if (coils) g.append(line(coils, .85));

  // A pair of leaves for a note: one to its words, one away from them. Yours keep each its colour; at a footnote of the book they are bare.
  const colourOf = (it, i) => { const m = P.chapter?.marks?.find((x) => x.id === it.id); return (m ? G.hashStr(m.block + ':' + m.start) : it.leaf ?? i) % 5; }; // by where the note stands in the book, so that it is the same tomorrow
  const leaves = (into, all, from, x) => all.forEach((it, i) => {
    if (it._top == null) return; const y = from + (it._top + 10) * z; if (y > foot) return;
    const at = x ?? xAt(y + 8 * z), pig = it.kind === 'book' ? null : colourOf(it, i), pair = [[-1, Math.min(17 * z, at + (x == null ? 0 : bodyR.left - pageR.left) - marginRight - 4 * z)], [1, Math.min(18 * z, pageR.width - at - (x == null ? 0 : bodyR.left - pageR.left) - 6 * z)]];
    for (const [side, long] of pair) if (long > 6 * z) { const turn = side < 0 ? 212 : -30, a = turn * Math.PI / 180, y0 = y + (side < 0 ? 9 : 5) * z; into.append(piece('leaf', pig, at + Math.cos(a) * long / 2, y0 + Math.sin(a) * long / 2, turn, long / 26 / z, look)); }
  });
  if (P.layer) { // the text runs under the vine: the leaves go with it
    const s = kit.shape('svg', { class: 'm-leaves' }); P.layer.append(s); let count = 0;
    P.onNotes = () => {
      const l = P.notes();
      for (const it of l) it.leaf ??= count++;
      if (l.length) look.cells = painted(z, night);
      s.replaceChildren();
      leaves(s, l, 0, x0 - (bodyR.left - pageR.left));
    };
  } else leaves(g, notes, top);

  if (flowers) {
    const pig = dyeOf(book), wide = Math.min(1, ((P.right.offsetWidth || 150) - 16) / 134), at = (x, y) => [x0 + x * wide * z, top + y * z], twigs = [], heads = [];
    const twig = (x, y, x1, y1) => twigs.push(`M${n(x0)} ${n(head)}C${n(x0)} ${n(head - 34 * z)} ${n(x1)} ${n(y1)} ${n(x)} ${n(y)}`);
    for (let i = 0; i < marks; i++) { const [dx, dy, size] = SPRAY[i], [x, y] = at(dx, dy); twig(x, y, x + 5 * z, y + (TALL - dy) * .55 * z); heads.push(piece('open', pig, x, y, (r() - .5) * 50, size, look)); }
    if (!marks) { const [x, y] = at(-30, 66); twigs.push(`M${n(x0)} ${n(head)}C${n(x0 + 2 * z)} ${n(top + 46 * z)} ${n(x + 8 * z)} ${n(top + 14 * z)} ${n(x + 1 * z)} ${n(y - 10 * z)}`); heads.push(piece('bud', pig, x, y, 188, 1.35, look)); }
    g.append(line(twigs.join(''), 1.1), piece('leaf', GREEN, x0 - 9 * z, head + 1 * z, 212, .9, look), ...heads);
  }
  el.append(g);
}
