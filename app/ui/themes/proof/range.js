// A folder of your notes is a country in two inks. Behind each note stands its hill, as high as the note is long, beside the longest
// of the folder; and behind the hill a vermilion sun for the notes that link to it: the more of them, the larger. None, no sun.
import { api } from '../../js/archive.js';
import * as kit from '../../js/theme-kit.js';
import { drift } from '../../js/nothing.js';
import { screen } from './nothing.js';

const HOME = '#human-memory/n/', BAND = 480, clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const pathOf = (row) => row.getAttribute('href').slice(HOME.length).split('/').map(decodeURIComponent).join('/');
const seedOf = (path) => { let s = 7; for (const c of path) s = Math.imul(s ^ c.codePointAt(0), 16777619) >>> 0; return (s ^ s >>> 15) >>> 0; };

/** path → { size, from }: how long each note is, and how many others lead to it. */
export function measured(rows) {
  const all = new Map(rows.map((r) => [r.path, { size: r.size, from: 0 }]));
  for (const r of rows) for (const path of new Set([...r.links, ...r.embeds])) if (path !== r.path && all.has(path)) all.get(path).from++;
  return all;
}
/** How high a hill is and how large a sun, in parts of the largest there can be. */
export const high = (size, longest) => Math.sqrt(size / Math.max(1, longest));
export const round = (from) => from ? Math.min(1, .3 + .175 * Math.sqrt(from - 1)) : 0;

const has = new WeakSet(); // a place that is drawn twice before this file is here asks twice for the same leaf
export function range(main) {
  const leaf = main.querySelector('.nts > .nt-leaf'); if (!leaf || has.has(leaf)) return; has.add(leaf);
  const root = document.documentElement, here = () => leaf.isConnected && root.dataset.theme === 'proof';
  let list = null, count = 0, all = null, sheet = null, seen = null, soon = 0;

  function clear() { seen?.disconnect(); sheet?.remove(); sheet = seen = null; }
  function draw() {
    if (!here()) return stop();
    clear(); if (!list?.isConnected || !all) return;
    const rows = [...list.querySelectorAll(`:scope > a.fp-row[href^="${HOME}"]`)], left = parseFloat(getComputedStyle(list, '::before').left);
    const w = list.clientWidth - left; if (!rows.length || !(w > 120)) return; // a small window has the list alone
    const u = kit.scale, night = root.dataset.light === 'night', top = list.getBoundingClientRect().top - list.scrollTop;
    const longest = Math.max(1, ...rows.map((r) => all.get(pathOf(r))?.size || 0));
    const hills = rows.map((row) => {
      const path = pathOf(row), { size = 0, from = 0 } = all.get(path) || {}, box = row.getBoundingClientRect(), seed = seedOf(path);
      return { foot: box.bottom - top, up: (16 + 124 * high(size, longest)) * u, at: w * (.34 + .52 * (seed % 997) / 997), wide: w * (.25 + .11 * (seed % 89) / 89), sun: round(from) * Math.min(w * .21, 84 * u), seed, size, from, path };
    });
    const h = Math.max(list.clientHeight, list.scrollHeight);
    sheet = kit.h('div', { class: 'p-range', 'aria-hidden': 'true', style: { left: left + 'px', width: w + 'px', height: h + 'px' } });
    sheet.hills = hills;
    seen = new IntersectionObserver((bands) => { for (const { target, isIntersecting } of bands) if (isIntersecting && here()) { seen?.unobserve(target); print(target, hills, { w, u, night }); } }, { root: list, rootMargin: '500px 0px' });
    for (let y = 0; y < h; y += BAND) { const band = kit.h('div', { style: { top: y + 'px', height: Math.min(BAND, h - y) + 'px' } }); band.from = y; sheet.append(band); }
    list.append(sheet); for (const band of sheet.children) seen.observe(band);
  }
  async function look() {
    if (!here()) return stop();
    const now = leaf.querySelector(':scope > .fp:not(.cs)'), n = now?.querySelectorAll(':scope > a.fp-row').length || 0;
    if (now === list && n === count) return;
    const other = now !== list; list = now; count = n;
    if (other) { all = null; size.disconnect(); if (list) size.observe(list); }
    if (!n) return clear();
    try { const got = all || measured((await api('GET', '/api/notes/rows')).rows); if (list !== now) return; all = got; draw(); } catch { /* the list is whole without it */ }
  }
  const later = () => { clearTimeout(soon); soon = setTimeout(draw, 60); };
  const watch = new MutationObserver(look), light = new MutationObserver(() => here() ? draw() : stop()), size = new ResizeObserver(later);
  function stop() { has.delete(leaf); watch.disconnect(); light.disconnect(); size.disconnect(); clearTimeout(soon); clear(); }
  watch.observe(leaf, { childList: true, subtree: true }); watch.observe(main, { childList: true }); light.observe(root, { attributeFilter: ['data-light', 'data-theme'] });
  document.fonts.addEventListener('loadingdone', resized); look();
}

/** One band of the sheet, in dots that run on from the band above. */
function print(band, hills, { w, u, night }) {
  const h = parseFloat(band.style.height), { dot, W, H, s, print: ink } = screen(band, { w, h, u, night }, 'p-range-band'), Y = band.from / dot;
  const mine = hills.filter((it) => it.foot - it.up - 1.3 * it.sun < band.from + h + 60 * u);
  const crests = mine.map((it) => {
    const n = drift(it.seed % 89), base = it.foot / dot;
    return Float32Array.from({ length: W }, (_, x) => { const far = (x * dot - it.at) / it.wide, rough = n(x * .055 / s, 3) - .5; return base - it.up / dot * Math.exp(-far * far * (far < 0 ? 1.15 : .8)) * (1 + .22 * rough) - 7 * s * rough; });
  });
  const mist = Float32Array.from({ length: W }, (_, x) => clamp(x * dot / (w * .34), 0, 1) ** 1.4), sea = drift(5);
  ink((x, y0) => {
    const y = y0 + Y; let front = -1;
    for (let i = mine.length - 1; i >= 0; i--) if (y >= crests[i][x]) { front = i; break; }
    let red = 0;
    for (let i = front + 1; i < mine.length && !red; i++) { // a sun stands behind its own hill and before the one behind that
      const it = mine[i]; if (it.sun && Math.hypot(x - it.at / dot, y - (it.foot - it.up - .3 * it.sun) / dot) < it.sun / dot) red = 1;
    }
    if (front < 0) return red ? [0, red] : null;
    const deep = (y - crests[front][x]) / (64 * s), blue = (.92 - .74 * Math.min(1, deep) + .12 * (sea(x * .03 / s, y * .1 / s) - .5)) * mist[x];
    return [Math.max(0, blue) * (red ? night ? 0 : .55 : 1), red];
  });
}
