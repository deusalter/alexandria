// A claim is weighed on a beam in the theme's own thread. What speaks for it hangs at the left, what speaks against it at
// the right: the beam leans to the heavier side, and a cord is as thick as what still hangs below it.
import { shape } from '../js/dom.js';
import { yarn } from '../studio/strand.js';

/** How far it leans, from -1 (against) to 1 (for). One passage alone moves it less than five do. */
export const leaning = (a, b) => (a - b) / (a + b + 1);
const plain = (_name, g, c) => yarn(g, c), svg = (cls) => shape('svg', { class: cls, 'aria-hidden': 'true' });
/** Another theme's thread may still be on its way: then it is drawn when it is here. */
const ready = (o, draw) => { const c = o.coming?.('strand'); if (c) c.then(() => draw(o.slot), () => draw(plain)); else draw(o.slot || plain); };
const cord = (slot, into, { x, y, angle, long, half, seed, u, hits }) => { if (long < 3 * u) return; const g = shape('g', { transform: `translate(${x.toFixed(1)} ${y.toFixed(1)}) rotate(${angle.toFixed(2)})` }); slot('strand', g, { from: 0, to: long, hits, half, seed, unit: u, kind: 'people', scale: u }, yarn); into.append(g); };
/** One mark for each passage, for a theme whose thread bears marks and does not swell: n of them around the middle, or from one end on. More than there is room for stand on each other. */
const marks = (n, long, u, from = 0) => { const step = 4.2 * u, room = Math.max(1, Math.floor(long / step) - 1), first = from || Math.max(1, Math.round((long / step - Math.min(n, room) + 1) / 2)); return Array.from({ length: n }, (_, i) => (first + i % room) * step); };
const thick = (n) => Math.min(6.4, .7 + Math.pow(n, .85));

/** root holds the two sides, each a heading, a list and a line to write in. was: how it leaned before. Gives back { draw, stop }. */
export function hang(root, { slot, coming, for: a, against: b, was = null }) {
  const lean = leaning(a, b), el = svg('ask-beam'), sides = [...root.children]; root.style.setProperty('--lean', lean.toFixed(3)); root.prepend(el); let frame = 0, swung = null, moved = was == null || was === lean || matchMedia('(prefers-reduced-motion: reduce)').matches;
  const paint = (slot) => {
    if (!el.isConnected || !root.clientWidth) return; const box = root.getBoundingClientRect(), u = el.getBoundingClientRect().width / 24, swing = shape('g'), ends = [], hung = [];
    const y0 = 34 * u, dy = lean * 42 * u, over = root.previousElementSibling, above = (over?.matches('.ask-claim') ? over.querySelector('.big') : over)?.getBoundingClientRect().bottom, up0 = above == null ? 0 : Math.min(0, above - box.top + 6 * u); // it hangs from what stands right over it
    sides.forEach((side, i) => {
      const r = side.getBoundingClientRect(), x = r.left + r.width / 2 - box.left, from = y0 + (i ? -dy : dy), g = shape('g'), on = [side.querySelector('h2'), ...side.querySelectorAll('.ask-one'), side.querySelector(':scope > .ask-words')].filter(Boolean); ends.push({ x, y: from }); hung.push([side, g]);
      // Measured from its own side, which begins where the box does: while it swings it is not yet where it will hang.
      let y = from, left = i ? b : a;
      on.forEach((it, n) => { const q = it.getBoundingClientRect(), top = q.top - r.top - 5 * u, m = thick(left) * u; cord(slot, g, { x, y, angle: 90, long: top - y, half: () => m, seed: 11 + n + i * 40, u, hits: marks(left, top - y, u) }); y = q.bottom - r.top + 5 * u; if (it.matches('.ask-one:not(.waits)')) left--; });
    });
    if (ends.length < 2) return; const [l, r] = ends, long = Math.hypot(r.x - l.x, r.y - l.y), mid = (l.x + r.x) / 2, m = (thick(a + b) + .6) * u;
    cord(slot, swing, { x: l.x, y: l.y, angle: Math.atan2(r.y - l.y, r.x - l.x) * 180 / Math.PI, long, half: (x) => Math.max(.9 * u, m * (1 - Math.abs(2 * x / long - 1) * .72)), seed: 5, u, hits: [...marks(a, long / 2, u, 2), ...marks(b, long / 2, u, 2).map((at) => long - at)].sort((p, q) => p - q) });
    const up = shape('g'); cord(slot, up, { x: mid, y: up0, angle: 90, long: y0 - up0, half: () => thick(a + b) * u, seed: 3, u, hits: marks(a + b, y0 - up0, u) }); el.replaceChildren(up, swing, ...hung.map(([, g]) => g));
    // Drawn anew on the way, by what you write meanwhile, it swings on from where it was.
    const since = swung == null ? 0 : performance.now() - swung; if (moved && (swung == null || since > 900)) return; const first = !moved; moved = true; swung ??= performance.now(); const by = (was - lean) * 42 * u, turn = Math.atan2(2 * by, r.x - l.x) * -180 / Math.PI, how = { duration: 900, easing: 'cubic-bezier(.3, 1.5, .5, 1)' };
    swing.style.transformOrigin = `${mid}px ${y0}px`; swing.animate([{ transform: `rotate(${turn}deg)` }, { transform: 'none' }], how).currentTime = since;
    hung.forEach(([side, g], i) => { for (const x of first ? [side, g] : [g]) x.animate([{ transform: `translateY(${i ? -by : by}px)` }, { transform: 'none' }], how).currentTime = since; });
  };
  const draw = () => { if (!frame) frame = requestAnimationFrame(() => { frame = 0; ready({ slot, coming }, paint); }); };
  const sizes = new ResizeObserver(draw); sizes.observe(root); for (const x of root.querySelectorAll('h2, .ask-one, .ask-words')) sizes.observe(x); draw();
  return { draw, stop: () => sizes.disconnect(), lean };
}

/** The same, small, beside a claim under its question: a knot on the cord for each passage. */
export function small(a, b, most, { slot, coming }) {
  const el = svg('ask-small');
  const paint = (slot) => {
    const u = el.getBoundingClientRect().width / 150; if (!u) return; const lean = leaning(a, b) * 14 * u, g = shape('g'), l = 22 * u, r = 128 * u, y = 16 * u, step = Math.min(12, 50 / most) * u;
    cord(slot, g, { x: l, y: y + lean, angle: Math.atan2(-2 * lean, r - l) * 180 / Math.PI, long: Math.hypot(r - l, 2 * lean), half: (x) => (.9 + 1.5 * (1 - Math.abs(x / (r - l) * 2 - 1))) * u, seed: 5, u, hits: [] });
    for (const [x, from, n] of [[l, y + lean, a], [r, y - lean, b]]) { if (!n) continue; const long = (n + .6) * step; cord(slot, g, { x, y: from, angle: 90, long, half: (at) => { let m = .6; for (let i = 1; i <= n; i++) m = Math.max(m, 5 * Math.exp(-Math.pow((at - i * step) / (3 * u), 4))); return m * u; }, seed: x, u, hits: Array.from({ length: n }, (_, i) => (i + 1) * step) }); }
    el.replaceChildren(g);
  };
  el._draw = () => ready({ slot, coming }, paint); return el;
}
