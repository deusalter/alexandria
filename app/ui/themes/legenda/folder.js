// A folder of notes: one long beast climbs down the edge of its sheet, and holds on beside every note with a foot. Each note
// is one of its segments, as thick as the note is long, in the pencil of the month in which it was last written on. Its head
// is at the newest note. Its tail is at the oldest, and where there are more notes to come it has none yet.
import { api } from '../../js/archive.js';
import { sheet } from '../../js/nothing.js';
import * as kit from '../../js/theme-kit.js';
import { hand } from './hand.js';

const WIDE = 296, OVER = 16, UP = 132, DOWN = 92; // how much of the page it has beside the sheet, on its edge, over its first note and under each
const PENCILS = ['lilac cerulean', 'cerulean lilac', 'leaf lilac', 'yolk leaf', 'leaf yolk', 'yolk pink', 'tomato yolk', 'pink tomato', 'yolk sepia', 'sepia tomato', 'lilac sepia', 'cerulean leaf'].map((p) => p.split(' ').map((c) => '--lg-' + c));
const nameOf = (row) => decodeURIComponent(row.getAttribute('href').replace(/^#human-memory\/n\//, ''));

/** One segment, from the top of its row to the next. it: { i, half, above, below (how thick it is there), month, last, more }. */
function segment(row, it, q, seed) {
  const H = row.offsetHeight, up = it.i ? 2 * q : UP * q, w = WIDE * q, el = kit.h('div', { class: 'lg-seg', 'aria-hidden': 'true', style: { top: -up + 'px', height: H + up + DOWN * q + 'px' } });
  row.append(el);
  const to = sheet(el, { w: w + OVER * q, h: H + up + DOWN * q }), { c, r, line, curve, ring, shape, wipe, pencil } = hand(el, to, q, seed + it.i * 131); to.canvas.style.left = -OVER * q + 'px'; to.translate(OVER * q, up);
  const S = 20, X = (t) => (152 + 13 * Math.sin((it.i + t) * 1.9 + seed % 7)) * q, thick = (t) => { const s = Math.sin(Math.PI * t) ** .75; return (it.above * (1 - t) + it.below * t) * (1 - s) + it.half * s; };
  const side = (m, a = 0, b = 1) => Array.from({ length: S + 1 }, (_, k) => { const t = a + (b - a) * k / S; return [X(t) + m * thick(t), t * H]; });
  const hoop = (t) => Array.from({ length: 17 }, (_, k) => { const m = k / 8 - 1; return [X(t) + m * thick(t), t * H + (1 - m * m) * thick(t) * .34]; });
  const lead = c(PENCILS[it.month][0]), over = c(PENCILS[it.month][1]);

  // The foot: it holds the edge of the sheet beside the name of the note.
  const fy = 26 * kit.scale, ft = Math.min(.6, (fy + 20 * q) / H), bx = X(ft) - thick(ft) * .8, by = ft * H, knee = [bx * (.44 + .16 * r()), fy - (13 + 9 * r()) * q];
  const leg = [...curve([[bx, by - 9 * q], [bx * .8, by - 16 * q], [knee[0] + 8 * q, knee[1] - 4 * q], knee, [knee[0] - 10 * q, knee[1] + 3 * q], [14 * q, fy - 9 * q], [5 * q, fy - 4 * q]])], under = curve([[5 * q, fy + 3 * q], [14 * q, fy], [knee[0] - 6 * q, knee[1] + 12 * q], [knee[0] + 2 * q, knee[1] + 11 * q], [knee[0] + 12 * q, knee[1] + 10 * q], [bx * .8, by - 2 * q], [bx, by + 7 * q]]);
  line(leg, 2.2, .7); line(under, 2.2, .7);
  for (const [dx, dy] of [[-7, -11], [-10, 0], [-7, 11]]) line(curve([[5 * q, fy + dy * .3 * q], [0, fy + dy * .7 * q], [(dx + 3) * q, fy + (dy - 3) * q], [dx * q, fy + (dy + 3) * q]], 8), 2.3, .3);

  // Its comb.
  const teeth = Math.max(2, Math.round(H / (24 * q)));
  for (let k = 0; k < teeth; k++) { const a = k / teeth, b = (k + 1) / teeth, m = a + (b - a) * .25, high = 9 * q + thick(m) * .2 + 5 * r() * q; line([[X(a) + thick(a), a * H], [X(m) + thick(m) + high * .6, (a + (b - a) * .1) * H], [X(m) + thick(m) + high, (a - (b - a) * .12) * H], [X(b) + thick(b), b * H]], 2, .6); }

  // Its body, in pencil, and scales over it: all of one size, so that a longer note has more of them.
  const right = side(1), left = side(-1), body = [...left, ...hoop(1), ...right.slice().reverse(), ...hoop(0).reverse()];
  wipe(body); pencil(body, lead, -.85, 2.9, .92); pencil(body, over, .45, 6.4, .8);
  to.save(); to.clip(shape(body));
  const sx = 17 * q, sy = 12.5 * q, most = Math.max(it.half, it.above, it.below);
  for (let y = -sy, k = it.i * 2; y < H + most * .4; y += sy, k++) for (let x = X(.5) - Math.ceil((most + 14 * q) / sx) * sx + (k % 2) * sx / 2; x < X(.5) + most + 14 * q; x += sx) line(curve([[x, y], [x, y + sy * 1.05], [x + sx, y + sy * 1.05], [x + sx, y]], 7), 1.15, .5);
  to.restore();
  line(left, 3.3, .9, { at: 11, from: it.i * S }); line(right, 3.3, .9, { at: 29, from: it.i * S });
  if (it.i) line(hoop(0), 2.5, .8);

  if (it.last && it.more) for (const m of [-1, 1]) line(Array.from({ length: 6 }, (_, k) => [X(1) + m * thick(1) * (1 + k * .02), H + k * 5 * q]), 3, .9, { at: m < 0 ? 11 : 29, from: (it.i + 1) * S }); // it goes on
  else if (it.last) {
    const j = thick(1), x = X(1), end = [x - 58 * q, H + 58 * q], A = curve([[x + j, H], [x + j * .8, H + 44 * q], [x - 4 * q, H + 80 * q], [x - 40 * q, H + 74 * q], [x - 58 * q, H + 72 * q], [x - 66 * q, H + 62 * q], end]), B = curve([[x - j, H], [x - j * .8, H + 26 * q], [x - 10 * q, H + 62 * q], [x - 38 * q, H + 62 * q], [x - 46 * q, H + 62 * q], [x - 52 * q, H + 58 * q], end]), tail = [...A, ...B.slice().reverse(), ...hoop(1)];
    wipe(tail); pencil(tail, lead, -.85, 2.9, .92); pencil(tail, over, .45, 6.4, .8); line(hoop(1), 2.5, .8); line(A, 3, .8); line(B, 3, .8);
    for (const a of [-2.5, -2, -1.5, -1]) line(curve([end, [end[0] + Math.cos(a) * 9 * q, end[1] + Math.sin(a) * 8 * q], [end[0] + Math.cos(a) * 18 * q, end[1] + Math.sin(a) * 18 * q], [end[0] + Math.cos(a - .5) * 27 * q, end[1] + Math.sin(a - .5) * 27 * q]], 8), 2, .5);
  }

  // The head looks at the name of the folder.
  if (!it.i) {
    const j = thick(0), x0 = X(0), hp = (x, y) => [x0 - 4 * q + x * q, -46 * q + y * q];
    for (let k = 0; k < 9; k++) { const a = -1.75 + k * .27, tip = hp(26 + Math.cos(a) * 62, 2 + Math.sin(a) * 62), foot = hp(22 + Math.cos(a) * 26, 4 + Math.sin(a) * 26); line(curve([foot, [foot[0] + 9 * q, foot[1] - 4 * q], [tip[0] - 4 * q, tip[1] + 8 * q], tip], 8), 2, .5); if (k) { const b = a - .135, dip = hp(26 + Math.cos(b) * 51, 2 + Math.sin(b) * 51), was = hp(26 + Math.cos(a - .27) * 62, 2 + Math.sin(a - .27) * 62); line([was, dip, tip], 1.6, .4); } }
    const skull = [...curve([[x0 + j, 6 * q], hp(48, 40), hp(50, -6), hp(34, -24), hp(18, -42), hp(-18, -42), hp(-36, -22), hp(-44, -13), hp(-66, -14), hp(-82, -6), hp(-94, 0), hp(-94, 12), hp(-84, 15)]), ...curve([hp(-84, 15), hp(-66, 20), hp(-52, 17), hp(-40, 14)], 8), ...curve([hp(-40, 16), hp(-52, 24), hp(-66, 26), hp(-76, 24), hp(-72, 36), hp(-52, 40), hp(-34, 36), hp(-24, 38), [x0 - j, -12 * q], [x0 - j, 4 * q]])];
    const neck = [...skull, ...hoop(0)]; wipe(neck); pencil(neck, lead, -.85, 2.9, .92); pencil(neck, over, .45, 6.4, .8);
    line(skull, 3.4, .8); line(hoop(0), 2.5, .8); line(curve([hp(20, -28), hp(32, -10), hp(32, 10), hp(18, 27)]), 2.6, .7); line(curve([hp(12, -22), hp(22, -8), hp(22, 8), hp(11, 21)]), 1.5, .6);
    const eye = hp(-14, -12), out = ring(...eye, 12.5 * q); wipe(out); line(out, 2.6, .4); to.fillStyle = c('--p-you'); to.fill(shape(ring(eye[0] - 3.5 * q, eye[1] + 1.5 * q, 5.4 * q))); line(curve([hp(-34, -26), hp(-28, -36), hp(-12, -36), hp(-2, -28)], 10), 2.2, .5);
    line(ring(...hp(-80, 1), 1.6 * q, 8), 1.8, .2); for (const [a, b, d] of [[-30, -40, 0], [-12, -50, 7]]) line(curve([hp(-24 + d, -32), hp(-28 + d, -46), hp(a - 14, b - 12), hp(a - 26, b - 8)], 14), 2.2, .7);
  }
}

const PART = 200;
/** Beside the rows of this folder, now and whenever others come. */
export function folder(page) {
  const leaf = page.querySelector('.nt-leaf'), side = page.querySelector('.nt-side'); if (!leaf?.isConnected || leaf._lgBeast) return; leaf._lgBeast = true;
  const drawn = new Map(), where = kit.state.route.arg.split('/').slice(1).map(decodeURIComponent).join('/'), seed = [...where].reduce((s, x) => (Math.imul(s, 31) + x.charCodeAt(0)) >>> 0, 7);
  let fp = null, known = new Map(), asked = 0, whole = false, asking = false, wide = 0;
  const near = new IntersectionObserver((seen) => { for (const e of seen) { const it = drawn.get(e.target); if (it) { it.near = e.isIntersecting; show(e.target, it); } } }, { root: leaf, rootMargin: '60% 0px' });
  const sized = new ResizeObserver((all) => {
    if (!leaf.isConnected) { near.disconnect(); sized.disconnect(); grown.disconnect(); return; }
    for (const { target } of all) if (target === leaf) look(); else { const it = drawn.get(target); if (it) show(target, it); }
  });
  const grown = new MutationObserver(look);
  /** Drawn when it is near what you see, and again only when it would be another drawing. */
  function show(row, it) {
    if (!it.near) return; const key = JSON.stringify(it.seg) + row.offsetHeight + ',' + wide; if (it.key === key) return; it.key = key;
    row.querySelector('.lg-seg')?.remove(); if (wide) segment(row, it.seg, wide / WIDE, seed);
  }
  const rowsOf = () => [...fp.querySelectorAll('a.fp-row')];
  function plan() {
    const css = getComputedStyle(fp), rows = rowsOf().filter((x) => known.has(nameOf(x))); wide = side.offsetWidth ? parseFloat(css.paddingRight) - parseFloat(css.paddingTop) : 0;
    const notes = rows.map((x) => known.get(nameOf(x))), longest = Math.max(150, ...notes.map((n) => n.words || 0)), q = wide / WIDE, half = notes.map((n) => (13 + 69 * Math.sqrt((n.words || 0) / longest)) * q), joint = (a, b) => Math.min(a, b) * .74, more = !!fp.querySelector(':scope > .mbt:not(.main)');
    for (const x of drawn.keys()) if (!rows.includes(x)) { near.unobserve(x); sized.unobserve(x); drawn.delete(x); }
    rows.forEach((x, i) => {
      const last = i === rows.length - 1, seg = { i, half: half[i], above: i ? joint(half[i - 1], half[i]) : Math.min(half[i], 30 * q), below: last ? half[i] * .6 : joint(half[i], half[i + 1]), month: new Date(notes[i].mtimeMs).getMonth(), last, more: last && more };
      const it = drawn.get(x); if (it) { it.seg = seg; show(x, it); } else { drawn.set(x, { seg, near: false }); near.observe(x); sized.observe(x); }
    });
  }
  /** The page has the names; how long the notes are is asked for once for each part that comes, and only where there is room for a beast. */
  async function look() {
    const now = leaf.querySelector(':scope > .fp:not(.cs, .tr)'); if (now !== fp) { fp = now; known = new Map(); asked = 0; whole = false; if (fp) grown.observe(fp, { childList: true }); }
    if (!fp || asking) return; const here = fp;
    if (side.offsetWidth && !whole && rowsOf().some((x) => !known.has(nameOf(x)))) {
      asking = true; let got = null;
      try { got = await api('GET', '/api/notes/list?' + new URLSearchParams({ folder: where, sort: 'updated', limit: PART, offset: asked })); } catch { whole = true; } // then there is no beast
      asking = false; if (!leaf.isConnected) return; if (fp !== here || leaf.querySelector(':scope > .fp') !== here) return look();
      if (got) { for (const n of got.notes) if (n.mtimeMs) known.set(n.path, n); asked += PART; whole = got.notes.length < PART; } return look();
    }
    plan();
  }
  grown.observe(leaf, { childList: true }); sized.observe(leaf);
}
