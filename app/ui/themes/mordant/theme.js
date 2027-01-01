/* Mordant — theme manifest and slots. Ported from design/directions/04-illuminated. */
import * as kit from '../../js/theme-kit.js';

let washPromise = null;
const loadWash = () => (washPromise ??= import('./wash.js').then(({ Wash }) => {
  // The router also moves by pushState, without a browser hashchange.
  kit.onRoute(Wash.arrive);
  return Wash;
}, e => { washPromise = null; throw e; }));

// Pools of colour that ran to the edges of the sheet: [pigment, side, y as a part of the sheet, size, seed, reach], in units.
// Each is painted around its own middle on a strip laid along the line where words begin, so it has one shape in every window and
// only moves when the window changes. Its reach is how far that line stands from its middle: a little further than its colour goes.
const POOLS = { ochre: [.95, .72, .3], rose: [.93, .55, .45], sage: [.62, .75, .68], slate: [.65, .72, .8] };
const EDGES = [['sage', 'right', .2, 84, 9, 71], ['ochre', 'left', .42, 92, 0, 82], ['rose', 'right', .74, 96, 10, 101], ['slate', 'left', .8, 84, 10, 95]];
const WIDE = 126, HIGH = 400, PAST = 36, ABOVE = 170; // of a strip; what of it lies past the line, and above the middle
let pools = null; // painted once for a scale and a light, away from the page, then carried from place to place
function washes(Wash, host) {
  const u = kit.scale, night = kit.state.light === 'night', key = [u, night].join();
  if (pools?.key === key) { host.prepend(pools.el); return; }
  pools?.stop();
  const strips = EDGES.map(([, side, y]) => kit.h('canvas', { class: side, style: `top: calc(${y * 100}% - ${ABOVE} * var(--u))` })), el = kit.h('div', { class: 'm-washes', 'aria-hidden': 'true' }, ...strips);
  const edges = EDGES.map(([k, side, , r, seed, reach], i) => ({ x: side === 'left' ? reach + PAST - WIDE : -reach - PAST, y: -ABOVE, w: WIDE, h: HIGH, dpr: u, night, seed: 4, sheet: night ? [0, 0, 0] : [1, 1, 1], calm: [{ x0: -999, y0: -999, x1: 999, y1: 999 }],
    layers: [{ color: POOLS[k], dens: night ? .5 : .36, edge: .22, gran: .5, bloom: .3, wob: 30, soft: .03, seed, blobs: [[0, 0, r * .35, r * .7, r * .6, .2 * i, 1], [0, r * .8, r * .2, r * .4, r * .4, 1, .9]] }] }));
  // Between edges the queue can yield to Search. Reveal the four together.
  let left = edges.length;
  const stops = edges.map((edge, i) => Wash.away([edge], ([picture]) => {
    const strip = strips[i];
    strip.width = picture.width; strip.height = picture.height;
    strip.getContext('bitmaprenderer').transferFromImageBitmap(picture);
    if (!--left) el.classList.add('is-wet');
  }));
  pools = { key, el, stop: () => stops.forEach(stop => stop()) }; host.prepend(el);
}

kit.registerTheme({
  id: 'mordant', name: 'Mordant', origin: '04-illuminated',
  tagline: 'Damp paper and a living plant; whose words they are is told by how they were printed.',
  conditions: ['day', 'night'], conditionNames: { day: 'the impression', night: 'the plate' },
  epithets: { library: 'the bed', 'human-memory': 'the roots', graph: 'the plant' },
  swatch: { ground: '#F3EDDD', leaf: '#F3EDDD', ink: '#24201C', accent: '#A93E19', chips: ['#F3EDDD', '#274764', '#A93E19'] },
  graph: 'cloisonne', outlines: true,
  reading: 'The book is set in type. Your words stand in relief, in earth ink, on the right. An agent’s words are white letters bitten out of its own ground: Prussian and stippled for Claude Code, green-black and ruled for Codex, madder and blotted for Antigravity. A dotted edge is an inference. On the shelf, what grows from a spine is how much you have marked it. In a chapter, every passage you mark opens a blossom, and a note puts out leaves.',
  slots: {
    bar: kit.later(() => import('./bar.js').then((m) => m.bar)),
    strand: kit.later(() => import('./strand.js').then((m) => m.strand)),
    nothing: kit.later(() => import('./nothing.js').then((m) => m.nothing)),
    month: kit.later(() => import('./month.js').then((m) => m.month)),
    day: kit.later(() => Promise.all([import('./number.js'), document.fonts.load('100px "IM Fell Double Pica"', '0123456789')]).then(([m]) => m.day)),
    here: kit.later(() => import('./strand.js').then((m) => m.here)),
    opening: kit.later(() => import('./opening.js').then((m) => m.opening)),
    shelf: kit.later(() => Promise.all([import('./shelf.js'), loadWash()]).then(([{ shelf }, Wash]) => (el, ctx) => { shelf(el, ctx); if (!ctx.plate) washes(Wash, el.closest('.page')); })), // on the Library's own sheet, where the books are painted
    ornament: kit.later(() => loadWash().then((Wash) => (el, ctx) => { if (!['graph', 'library'].includes(ctx.surface)) washes(Wash, el); })),
    furniture: kit.later(() => import('./vine.js').then((m) => m.vine)),
  },
  decorate(main, { surface, light }) {
    if (surface !== 'human-memory') return; const night = light === 'night'; import('./margin.js').then((m) => m.margin(main, night), () => {});
    if (main.querySelector('.nts.days > .nt-side')) import('./roots.js').then((m) => m.roots(main, night), () => {});
  },
});
