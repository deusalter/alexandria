// A folder of your notes is a country in two inks. Behind each note stands its hill, the higher the more letters the note has, beside the
// longest of the folder; and behind the hill a vermilion sun for the notes that link to it: the more of them, the larger. None, no sun.
import { api } from '../../js/archive.js';
import * as kit from '../../js/theme-kit.js';
import { drift } from '../../js/nothing.js';
import { screen } from './nothing.js';

const HOME = '#human-memory/n/', BAND = 480, clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const pathOf = (row) => row.getAttribute('href').slice(HOME.length).split('/').map(decodeURIComponent).join('/');
const seedOf = (path) => { let s = 7; for (const c of path) s = Math.imul(s ^ c.codePointAt(0), 16777619) >>> 0; return (s ^ s >>> 15) >>> 0; };

/** path → { size, from }: how many bytes each note has, and how many others lead to it. */
export function measured(rows) {
  const all = new Map(rows.map((r) => [r.path, { size: r.size, from: 0 }]));
  for (const r of rows) for (const path of new Set([...r.links, ...r.embeds])) if (path !== r.path && all.has(path)) all.get(path).from++;
  return all;
}
/** About how many letters a note has. A letter takes one byte in English, two in Arabic, three in Japanese: its first words say how many. */
export const letters = (size, first) => { const n = [...first].length; return n ? size * n / new TextEncoder().encode(first).length : size; };
/** How high a hill is and how large a sun, in parts of the largest there can be. */
export const high = (size, longest) => Math.sqrt(size / Math.max(1, longest));
export const round = (from) => from ? Math.min(1, .3 + .175 * Math.sqrt(from - 1)) : 0;

const has = new WeakSet(); // a place that is drawn twice before this file is here asks twice for the same leaf
export function range(main) {
  const leaf = main.querySelector('.nts > .nt-leaf'); if (!leaf || has.has(leaf)) return; has.add(leaf);
  const root = document.documentElement, here = () => leaf.isConnected && root.dataset.theme === 'proof';
  let list = null, count = 0, all = null, sheet = null, soon = 0, known = new WeakMap(), spot = null;

  function clear() { sheet?.remove(); sheet = null; }
  /** Does something that gives notes other heights, and leaves the first one in sight where it stands. */
  function held(change) {
    const at = () => list.getBoundingClientRect().top, first = list?.scrollTop > 0 && [...list.querySelectorAll('a.fp-row')].find((r) => r.getBoundingClientRect().bottom > at()), was = first && first.getBoundingClientRect().top - at();
    if (!first) return change();
    list.style.overflowAnchor = 'none'; change();
    const off = first.getBoundingClientRect().top - at() - was; if (Math.abs(off) > .5) list.scrollTop += off; list.style.overflowAnchor = '';
  }
  /** Gives the empty side back to the list, or takes it. Beside the country every note is laid out, in sight or not (theme.css): what is
      read of a note is then always so, and nothing about where it stands is kept. */
  function aside(yes) { const page = leaf.parentElement; if (page && page.classList.contains('has-range') === yes) held(() => page.classList.toggle('has-range', !yes)); }
  const rowsOf = () => [...list.querySelectorAll(`:scope > a.fp-row[href^="${HOME}"]`)];
  /** Where each note ends, from the top of the list. */
  const feetOf = (rows) => { const boxes = rows.map((r) => r.getBoundingClientRect().bottom), top = list.getBoundingClientRect().top - list.scrollTop; return boxes.map((y) => y - top); };
  function draw(anew) {
    if (!here()) return stop();
    if (!list?.isConnected) return clear(); if (!all) return void look();
    if (anew !== false) clear(); // else there are only more notes than before, under the others, or it is another light
    const u = kit.scale, title = list.querySelector('.ns-title'), rows = rowsOf(); if (!rows.length) return clear();
    aside(false); const left = parseFloat(getComputedStyle(list, '::before').left), w = list.clientWidth - left;
    if (!(w > 120)) { aside(true); return clear(); } // a small window has the list alone
    if (title.clientWidth < 4.2 * parseFloat(getComputedStyle(title).fontSize)) { aside(true); return clear(); } // and so has one with very large letters
    const night = root.dataset.light === 'night', feet = feetOf(rows);
    const about = rows.map((row) => { let it = known.get(row); if (!it) { const path = pathOf(row), { size = 0, from = 0 } = all.get(path) || {}; known.set(row, it = { path, from, size: letters(size, row.querySelector('.fp-opening')?.textContent || row.querySelector('b').textContent) }); } return it; });
    const longest = about.reduce((most, r) => Math.max(most, r.size), 1);
    const hills = about.map(({ path, from, size }, i) => {
      const seed = seedOf(path);
      return { foot: feet[i], up: (16 + 124 * high(size, longest)) * u, at: w * (.34 + .52 * (seed % 997) / 997), wide: w * (.25 + .11 * (seed % 89) / 89), sun: round(from) * Math.min(w * .21, 84 * u), seed, size, from, path };
    });
    // After another size the note that was the first in sight is so again, by as much of it.
    if (anew !== false && spot && feet[spot.i] && list.scrollTop > 0) list.scrollTop = feet[spot.i] - spot.part * (feet[spot.i] - feet[spot.i - 1]);
    const old = sheet; clear();
    const h = Math.max(list.clientHeight, list.scrollHeight);
    sheet = kit.h('div', { class: 'p-range', 'aria-hidden': 'true', style: { left: left + 'px', width: w + 'px', height: h + 'px' } });
    sheet.hills = hills; sheet.longest = longest;
    // Of the sheet that was there the bands stay that look as they did: those well above the first of the new notes.
    const same = old && old.ink.night === night && old.longest === longest && old.style.width === sheet.style.width && old.hills.every((it, i) => it.foot === feet[i]) ? hills[old.hills.length - 1].foot - 420 * u : 0;
    for (const band of [...old?.children || []]) if (band.from + BAND < same) sheet.append(band);
    sheet.has = new Set([...sheet.children].map((band) => band.from)); sheet.ink = { w, u, night }; sheet.high = h;
    list.append(sheet); near(); mark();
  }
  /** The bands near what you see are printed, one at a time while you go along. */
  let turn = 0;
  function near(go = 2) {
    turn = 0; if (!sheet) return; const top = list.scrollTop, end = Math.min(sheet.high, top + list.clientHeight + 600);
    for (const band of [...sheet.children]) if (band.from < top - 5 * BAND || band.from > end + 5 * BAND) { sheet.has.delete(band.from); band.remove(); } // far away
    for (let y = Math.max(0, Math.floor((top - 500) / BAND)) * BAND; y < end; y += BAND) {
      if (sheet.has.has(y)) continue; if (!go--) return next();
      const band = kit.h('div', { style: { top: y + 'px', height: Math.min(BAND, sheet.high - y) + 'px' } }); band.from = y; sheet.has.add(y); sheet.append(band); print(band, sheet.hills, sheet.ink);
    }
  }
  /** Which note is the first in sight, and how much of it: read only while the notes stand where the sheet has them. */
  function mark() {
    const feet = sheet.hills, y = list.scrollTop; let i = 0, z = feet.length - 1; while (i < z) { const m = (i + z) >> 1; if (feet[m].foot > y + 1) z = m; else i = m + 1; }
    const [foot] = feetOf([rowsOf()[i]]); if (Math.abs(foot - feet[i].foot) < .5) spot = i && y ? { i, part: Math.min(1, (foot - y) / (foot - feet[i - 1].foot)) } : null;
  }
  const next = () => { turn ||= requestAnimationFrame(() => { near(1); if (sheet) mark(); }); };
  async function look() {
    if (!here()) return stop();
    const now = leaf.querySelector(':scope > .fp:not(.cs)'), n = now?.querySelectorAll(':scope > a.fp-row').length || 0;
    if (now === list && n === count) return;
    const other = now !== list; list?.removeEventListener('scroll', next); list = now; count = n; list?.addEventListener('scroll', next, { passive: true });
    if (other) { clear(); all = spot = null; size.disconnect(); }
    // A note, the name of the folder or the list itself of another size: then all of them may stand somewhere else.
    if (list) for (const el of [list, list.querySelector('.ns-title'), rowsOf()[0], rowsOf().at(-1)]) if (el) size.observe(el);
    if (!n) { aside(true); return clear(); }
    if (other) aside(false);
    try { const got = all || measured((await api('GET', '/api/notes/rows')).rows); if (list !== now) return; all = got; draw(other); } catch { count = -1; aside(true); } // the list has the side until it is drawn again, and then they are asked for again
  }
  const later = () => { clearTimeout(soon); soon = setTimeout(draw, 60); },
    /** Whether the sheet is still of the size of the list, and each hill at its note. */
    right = () => sheet && sheet.ink.u === kit.scale && sheet.ink.w === list.clientWidth - parseFloat(sheet.style.left) && sheet.high >= list.clientHeight && feetOf(rowsOf()).every((y, i) => Math.abs(y - sheet.hills[i]?.foot) < .5),
    resized = () => { if (list?.isConnected && !right()) later(); };
  const watch = new MutationObserver(look), light = new MutationObserver(() => here() ? draw(false) : stop()), size = new ResizeObserver(resized);
  function stop() { has.delete(leaf); watch.disconnect(); light.disconnect(); size.disconnect(); clearTimeout(soon); cancelAnimationFrame(turn); list?.removeEventListener('scroll', next); clear(); aside(true); document.fonts.removeEventListener('loadingdone', resized); }
  watch.observe(leaf, { childList: true, subtree: true }); watch.observe(main, { childList: true }); light.observe(root, { attributeFilter: ['data-light', 'data-theme'] });
  document.fonts.addEventListener('loadingdone', resized); look();
}

/** One band of the sheet, in dots that run on from the band above. */
function print(band, hills, { w, u, night }) {
  const h = parseFloat(band.style.height), { dot, W, H, s, print: ink } = screen(band, { w, h, u, night }, 'p-range-band'), Y = band.from / dot;
  // Those that reach into this band, and the last of the others above it, whose land lies before them all.
  let from = 0; while (from + 1 < hills.length && hills[from + 1].foot + 12 * u < band.from) from++;
  const mine = []; for (let i = from; i < hills.length && hills[i].foot < band.from + h + 420 * u; i++) mine.push(hills[i]);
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
