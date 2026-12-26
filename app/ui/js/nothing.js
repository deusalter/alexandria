/* The large drawing of the theme's own in which a page with nothing on it yet stands (pieces.js: nothing, below). It is
   fetched, and with it the theme's slot `nothing`, when such a page is opened, and never with the app. */
import { on } from './bus.js';
import { h } from './dom.js';
import { scale } from './scale.js';
import { state } from './state.js';
import { coming, currentTheme, slot } from './themes.js';

const seedOf = text => [...text].reduce((s, c) => (Math.imul(s, 31) + c.charCodeAt(0)) >>> 0, 7);

// Which drawing is drawn afresh by what: asked of those on the page, so that one you have left is not kept.
const again = new WeakMap();
on('theme', () => requestAnimationFrame(() => { for (const art of document.querySelectorAll('.no-art')) again.get(art)?.(); }));

/** Draws the theme's own into el around the words in it, and again when its size, the theme or the light is another. */
export function picture(el, title, acts, name = title.textContent) {
  const seed = seedOf(name), art = h('div', { class: 'no-art', 'aria-hidden': 'true' }); let drawn = '';
  const draw = () => {
    const w = el.clientWidth, height = el.clientHeight;
    if (!w || !height || !currentTheme().slots?.nothing) return;
    const late = coming('nothing');
    if (late) { late.then(draw, e => console.error('nothing', e)); return; }
    // A long name comes down rather than be cut off at the head of the page.
    const hold = title?.parentElement; if (hold) { hold.style.bottom = ''; const a = hold.getBoundingClientRect(), b = el.getBoundingClientRect(), cut = b.top + 20 * scale - a.top; if (cut > 0) hold.style.bottom = Math.max(12 * scale, b.bottom - a.bottom - cut) + 'px'; }
    const from = el.getBoundingClientRect(), box = it => { const r = it?.getBoundingClientRect(); return r && r.width ? { x: r.left - from.left, y: r.top - from.top, w: r.width, h: r.height } : null; };
    // What stands in one row with the first thing to do; and how far the letters go, which is less than their box.
    const act = box(acts?.firstElementChild), row = act && [...acts.children].map(box).filter(b => b && b.y < act.y + act.h), none = { x: 0, y: height * .5, w: 0, h: 0 };
    const ways = act && { ...act, w: Math.max(...row.map(b => b.x + b.w)) - act.x }, letters = document.createRange(); if (title) letters.selectNodeContents(title);
    const across = (whole, all) => { const a = all.filter(Boolean), x = Math.min(...a.map(b => b.x)); return whole && a.length ? { ...whole, x, w: Math.max(...a.map(b => b.x + b.w)) - x } : none; };
    const line = title && box(letters), words = across(box(title?.parentElement), [line, ...[...(acts?.querySelectorAll('a, button, span') || [])].map(box)]);
    const ctx = { w, h: height, u: scale, night: state.light === 'night', seed, words, title: across(box(title), [line]), act, ways }, key = state.theme + JSON.stringify(ctx);
    if (key === drawn) return;
    drawn = key; art.replaceChildren(); slot('nothing', art, ctx);
    art.classList.add('is-drawn');
  };
  // The words may take another place when their letters have come.
  const watch = new ResizeObserver(draw), lettered = () => document.fonts?.ready.then(draw); watch.observe(el); if (title) watch.observe(title.parentElement); lettered();
  again.set(art, () => { draw(); lettered(); });
  el.prepend(art);
}

/** The drawing alone, in the room below a few lines. */
export function under(lines, name, wide) {
  const page = lines.closest('.page'), el = h('div', { class: 'nothing bare', hidden: true, 'aria-hidden': 'true' });
  const place = () => {
    const a = lines.getBoundingClientRect(), p = page.getBoundingClientRect(), top = Math.round(a.bottom - p.top + 40 * scale);
    el.hidden = p.height - top < 250 * scale; el.style.top = top + 'px'; el.style.left = (wide ? 0 : Math.round(a.left - p.left)) + 'px';
  };
  const watch = new ResizeObserver(place); watch.observe(lines); watch.observe(page);
  page.append(el); picture(el, null, null, name);
}

/** The same chances every time for the same page. */
export const dice = seed => { let s = (seed * 2654435761 + 11) >>> 0; return () => { s = (s + 0x6D2B79F5) >>> 0; let t = Math.imul(s ^ s >>> 15, 1 | s); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; }; };
/** A theme's colours by the names it gives them. */
export const colours = el => { const c = getComputedStyle(el); return name => c.getPropertyValue(name).trim(); };
/** Smooth chance over a plane, from 0 to 1. */
export const drift = seed => {
  const at = (x, y) => { const n = Math.sin(x * 127.1 + y * 311.7 + seed) * 43758.5453; return n - Math.floor(n); };
  return (x, y = 0) => { const i = Math.floor(x), j = Math.floor(y), f = x - i, g = y - j, a = f * f * (3 - 2 * f), b = g * g * (3 - 2 * g); return (at(i, j) * (1 - a) + at(i + 1, j) * a) * (1 - b) + (at(i, j + 1) * (1 - a) + at(i + 1, j + 1) * a) * b; };
};

/** A canvas over the whole of the drawing, ready to be drawn on in its units. What is laid into it is drawn like it, without the graphics card: fetching it back takes longer than drawing it. */
export function sheet(el, { w, h: height }, cls = '') {
  const dpr = Math.min(2, devicePixelRatio || 1), c = h('canvas', { class: cls, width: Math.round(w * dpr), height: Math.round(height * dpr), style: { width: w + 'px', height: height + 'px' } });
  const pen = c.getContext('2d', { willReadFrequently: true }); pen.scale(dpr, dpr); el.append(c);
  return pen;
}
