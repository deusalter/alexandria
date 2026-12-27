// A claim is weighed on a beam in the theme's own thread. What speaks for it hangs at the left, what speaks against it at
// the right: the beam leans to the heavier side. It is one thin thread, tied where it meets another, and the knot on a
// cord is as large as what still hangs below it.
import { shape } from '../js/dom.js';

let yarn = null; // the plain thread, fetched when something is first weighed

/** How far it leans, from -1 (against) to 1 (for). One passage alone moves it less than five do. */
export const leaning = (a, b) => (a - b) / (a + b + 1);
/** The yarn's plies reach a little past its ends: here they stop where they are tied. */
const tight = (g, c) => yarn(g, { ...c, from: c.from + 3 * c.unit, to: c.to - 3 * c.unit }), plain = (_name, g, c) => tight(g, c), svg = (cls) => shape('svg', { class: cls, 'aria-hidden': 'true' });
/** A thread may still be on its way: then it is drawn when it is here. */
const ready = async (o, draw) => { let slot = o.slot || plain; const theirs = Promise.all([o.coming?.('strand')?.catch(() => { slot = plain; }), o.coming?.('balance')?.catch(() => {})]); yarn ||= (await import('../studio/strand.js')).yarn; if (theirs) await theirs; draw(slot); };
/** knots: [where, how thick, how long], on a thread that is thin everywhere else. */
const cord = (slot, into, { x, y, angle, long, thin = .75, knots, seed, u, hits }) => {
  if (long < 3 * u) return; const g = shape('g', { transform: `translate(${x.toFixed(1)} ${y.toFixed(1)}) rotate(${angle.toFixed(2)})` });
  const half = (at) => { let m = thin; for (const [where, high, wide] of knots) m = Math.max(m, high * Math.exp(-Math.pow((at - where) / (wide * u), 2) / 2)); return m * u; };
  slot('strand', g, { from: 0, to: long, hits, half, seed, unit: u, kind: 'people', scale: u }, tight); into.append(g);
};
/** Where the letters of an element begin and end, whatever air its lines have: a cord keeps the same distance from each. */
let pen = null;
function ink(el) {
  const c = getComputedStyle(el), r = el.getBoundingClientRect(), z = el.currentCSSZoom || 1, px = (v) => (parseFloat(v) || 0) * z; pen ||= document.createElement('canvas').getContext('2d'); pen.font = `${c.fontStyle} ${c.fontWeight} ${c.fontSize} ${c.fontFamily}`;
  const m = pen.measureText(el.value || el.placeholder || el.textContent || 'x'), up = m.fontBoundingBoxAscent * z, down = m.fontBoundingBoxDescent * z, air = ((px(c.lineHeight) || up + down) - up - down) / 2;
  return { top: r.top + px(c.paddingTop) + px(c.borderTopWidth) + air + up - m.actualBoundingBoxAscent * z, bottom: r.bottom - px(c.paddingBottom) - px(c.borderBottomWidth) - air - down + Math.max(m.actualBoundingBoxDescent * z, px(c.fontSize) * .2) };
}
/** How far the words in an element reach to the left and to the right. */
function reach(el) {
  const b = el.getBoundingClientRect(); if (!('placeholder' in el)) { const r = document.createRange(), all = []; for (let walk = document.createTreeWalker(el, NodeFilter.SHOW_TEXT), t; (t = walk.nextNode());) if (!t.parentNode.closest('textarea')) { r.selectNodeContents(t); all.push(...[...r.getClientRects()].filter((q) => q.width)); } for (const f of el.querySelectorAll('textarea')) if (f.offsetHeight) { const [left, right] = reach(f); all.push({ left, right }); } return all.length ? [Math.min(...all.map((q) => q.left)), Math.max(...all.map((q) => q.right))] : [b.left, b.right]; }
  const c = getComputedStyle(el); pen ||= document.createElement('canvas').getContext('2d'); pen.font = `${c.fontStyle} ${c.fontWeight} ${c.fontSize} ${c.fontFamily}`; const half = Math.min(b.width / 2, pen.measureText(el.value || el.placeholder).width * (el.currentCSSZoom || 1) / 2 + 4); return [b.left + b.width / 2 - half, b.left + b.width / 2 + half];
}
const lines = (el) => { if (!el.matches('.ask-one')) return [el, el]; const all = [...el.querySelectorAll(':is(.ask-words, blockquote, .ask-body, .ask-foot > :is(a, span, b, .word):not(.ask-do, .ask-take))')].filter((x) => x.offsetHeight); return all.length ? [all[0], all.at(-1)] : [el, el]; };
/** One mark for each passage, for a theme whose thread bears marks and does not swell: n of them around the middle, or from one end on. More than there is room for stand on each other. */
const marks = (n, long, u, from = 0) => { const step = 4.2 * u, room = Math.max(1, Math.floor(long / step) - 1), first = from || Math.max(1, Math.round((long / step - Math.min(n, room) + 1) / 2)); return Array.from({ length: n }, (_, i) => (first + i % room) * step); };
const thick = (n) => (n ? Math.min(6.6, 1 + 1.2 * Math.pow(n, .82)) : 0), knot = (n, long, u) => (n ? [[long / 2, thick(n), Math.min(9, long / u / 5.5)]] : []), AIR = 8;

/** root holds the two sides, each a heading, a list and a line to write in. was: how it leaned before. Gives back { draw, stop }. */
export function hang(root, { slot, coming, for: a, against: b, was = null }) {
  const lean = leaning(a, b), el = svg('ask-beam'), under = document.createElement('div'), sides = [...root.children]; under.className = 'ask-stand'; under.ariaHidden = 'true'; root.style.setProperty('--lean', lean.toFixed(3)); root.prepend(under, el); let frame = 0, swung = null, moved = was == null || was === lean || matchMedia('(prefers-reduced-motion: reduce)').matches;
  const paint = (slot) => {
    if (!el.isConnected || !root.clientWidth) return; const box = root.getBoundingClientRect(), u = el.getBoundingClientRect().width / 24, swing = shape('g'), ends = [], hung = [];
    const y0 = 34 * u, dy = lean * 42 * u, over = root.previousElementSibling, last = over && (over.matches('.ask-claim') ? over.querySelector('.big') : over.matches('.ask-claims') ? over.lastElementChild : [...over.querySelectorAll('.ask-one')].at(-1)); // it hangs from what stands right over it
    const up0 = last ? Math.min(y0 - 12 * u, ink(lines(last)[1]).bottom - box.top + AIR * u) : 0;
    sides.forEach((side, i) => {
      const r = side.getBoundingClientRect(), x = r.left + r.width / 2 - box.left, from = y0 + (i ? -dy : dy), g = shape('g'), on = [side.querySelector('h2'), ...side.querySelectorAll('.ask-one'), side.querySelector(':scope > .ask-words')].filter(Boolean); ends.push({ x, y: from }); hung.push([side, g]);
      // Measured from its own side, which begins where the box does: while it swings it is not yet where it will hang.
      let y = from, left = i ? b : a;
      if (!on.length) cord(slot, g, { x, y, angle: 90, long: 30 * u, knots: [], seed: 11 + i * 40, u, hits: [] }); // nothing is asked yet: a bare cord
      on.forEach((it, n) => { const [first, end] = lines(it), long = ink(first).top - r.top - AIR * u - y; cord(slot, g, { x, y, angle: 90, long, knots: knot(left, long, u), seed: 11 + n + i * 40, u, hits: marks(left, long, u) }); y = ink(end).bottom - r.top + AIR * u; if (it.matches('.ask-one:not(.waits)')) left--; });
    });
    // The beam reaches a little past the cords, and is lashed to them.
    if (ends.length < 2) return; const [l, r] = ends, long = Math.hypot(r.x - l.x, r.y - l.y), mid = (l.x + r.x) / 2, turned = Math.atan2(r.y - l.y, r.x - l.x), past = 11 * u, tie = 3.1;
    const beam = () => cord(slot, swing, { x: l.x - past * Math.cos(turned), y: l.y - past * Math.sin(turned), angle: turned * 180 / Math.PI, long: long + 2 * past, thin: .95, knots: [[past, tie, 3.4], [past + long / 2, tie + thick(a + b) * .4, 5], [past + long, tie, 3.4]], seed: 5, u, hits: [past, past + long / 2, past + long] });
    // A theme may weigh with something of its own: then it draws the beam, and what the beam rests on where the middle of the page is free.
    const words = sides.map((side) => [side.querySelector('h2'), ...side.querySelectorAll('.ask-one'), side.querySelector(':scope > .ask-words')].filter((x) => x?.offsetHeight).map(reach)), page = root.closest('.ask-main') || root, free = [Math.max(0, ...words[0].map((w) => w[1] - box.left)), Math.min(root.clientWidth, ...words[1].map((w) => w[0] - box.left))];
    const below = []; for (let x = root.nextElementSibling; x; x = x.nextElementSibling) if (x.offsetHeight) below.push(x.getBoundingClientRect().top - box.top); // what stands under both sides keeps its place too
    under.replaceChildren(); slot('balance', swing, { left: l, right: r, middle: { x: mid, y: y0 }, turned, for: a, against: b, unit: u, over: up0 - AIR * u, free, foot: Math.min(page.getBoundingClientRect().top + page.clientHeight - box.top - page.scrollTop, ...below) - 14 * u, under }, beam);
    const up = shape('g'), high = y0 + 2 * u - up0; cord(slot, up, { x: mid, y: up0, angle: 90, long: high, knots: knot(a + b, high, u), seed: 3, u, hits: marks(a + b, high, u) }); el.replaceChildren(up, swing, ...hung.map(([, g]) => g));
    // Drawn anew on the way, by what you write meanwhile, it swings on from where it was.
    const since = swung == null ? 0 : performance.now() - swung; if (moved && (swung == null || since > 900)) return; const first = !moved; moved = true; swung ??= performance.now(); const by = (was - lean) * 42 * u, turn = Math.atan2(2 * by, r.x - l.x) * -180 / Math.PI, how = { duration: 900, easing: 'cubic-bezier(.3, 1.5, .5, 1)' };
    swing.style.transformOrigin = `${mid}px ${y0}px`; swing.animate([{ transform: `rotate(${turn}deg)` }, { transform: 'none' }], how).currentTime = since;
    hung.forEach(([side, g], i) => { for (const x of first ? [side, g] : [g]) x.animate([{ transform: `translateY(${i ? -by : by}px)` }, { transform: 'none' }], how).currentTime = since; });
  };
  const draw = () => { if (!frame) frame = requestAnimationFrame(() => { frame = 0; ready({ slot, coming }, paint); }); };
  const sizes = new ResizeObserver(draw); sizes.observe(root); if (root.closest('.ask-main')) sizes.observe(root.closest('.ask-main')); for (const x of root.querySelectorAll('h2, .ask-one, .ask-words')) sizes.observe(x); draw();
  return { draw, stop: () => sizes.disconnect(), lean };
}

/** The same, small, beside a claim under its question: only which side is heavier, by a knot on each cord. A cord with nothing on it is bare. */
export function small(a, b, { slot, coming }) {
  const el = svg('ask-small');
  const paint = (slot) => {
    const u = el.getBoundingClientRect().width / 150; if (!u) return; const lean = leaning(a, b) * 20 * u, g = shape('g'), l = 26 * u, r = 124 * u, y = 22 * u, past = 8 * u, long = Math.hypot(r - l, 2 * lean), turned = Math.atan2(-2 * lean, r - l);
    cord(slot, g, { x: l - past * Math.cos(turned), y: y + lean - past * Math.sin(turned), angle: turned * 180 / Math.PI, long: long + 2 * past, knots: [], seed: 5, u, hits: [] });
    for (const [x, from, n] of [[l, y + lean, a], [r, y - lean, b]]) { const down = (n ? 36 : 14) * u, at = 19 * u; cord(slot, g, { x, y: from, angle: 90, long: down, knots: n ? [[at, Math.min(6.4, .8 + 1.35 * Math.pow(n, .8)), 4.6 + Math.min(n, 6) * .25]] : [], seed: x, u, hits: Array.from({ length: Math.min(n, 5) }, (_, i, k = Math.min(n, 5)) => at + (i - (k - 1) / 2) * 4.2 * u) }); }
    el.replaceChildren(g);
  };
  el._draw = () => ready({ slot, coming }, paint); new ResizeObserver(el._draw).observe(el); return el;
}
