/* Mordant — theme manifest and slots. Ported from design/directions/04-illuminated. */
import * as kit from '../../js/theme-kit.js';
import { shelf } from './shelf.js';
import { Wash } from './wash.js';

const PIG = ['#E0A92E', '#B8324A', '#2D5FA8', '#2F7F62', '#C2491F'];
const rnd = s => () => { s = (s * 16807) % 2147483647; return (s - 1) / 2147483646; };
const NS = 'http://www.w3.org/2000/svg';
const svg = (tag, attrs) => { const e = document.createElementNS(NS, tag); for (const k in attrs) e.setAttribute(k, attrs[k]); return e; };

// Pools of colour that ran to the edges of the sheet: [pigment, side, y as a part of the sheet, size, seed, reach], in units.
// Each is painted around its own middle on a strip laid along the line where words begin, so it has one shape in every window and
// only moves when the window changes. Its reach is how far that line stands from its middle: a little further than its colour goes.
const POOLS = { ochre: [.95, .72, .3], rose: [.93, .55, .45], sage: [.62, .75, .68], slate: [.65, .72, .8] };
const EDGES = [['sage', 'right', .2, 84, 9, 71], ['ochre', 'left', .42, 92, 0, 82], ['rose', 'right', .74, 96, 10, 101], ['slate', 'left', .8, 84, 10, 95]];
const WIDE = 126, HIGH = 400, PAST = 36, ABOVE = 170; // of a strip; what of it lies past the line, and above the middle
let pools = null; // painted once for a scale and a light, away from the page, then carried from place to place
function washes(host) {
  const u = kit.scale, night = kit.state.light === 'night', key = [u, night].join();
  if (pools?.key === key) { host.prepend(pools.el); return; }
  pools?.stop();
  const strips = EDGES.map(([, side, y]) => kit.h('canvas', { class: side, style: `top: calc(${y * 100}% - ${ABOVE} * var(--u))` })), el = kit.h('div', { class: 'm-washes', 'aria-hidden': 'true' }, ...strips);
  const stop = Wash.away(EDGES.map(([k, side, , r, seed, reach], i) => ({ x: side === 'left' ? reach + PAST - WIDE : -reach - PAST, y: -ABOVE, w: WIDE, h: HIGH, dpr: u, night, seed: 4, sheet: night ? [0, 0, 0] : [1, 1, 1], calm: [{ x0: -999, y0: -999, x1: 999, y1: 999 }],
    layers: [{ color: POOLS[k], dens: night ? .5 : .36, edge: .22, gran: .5, bloom: .3, wob: 30, soft: .03, seed, blobs: [[0, 0, r * .35, r * .7, r * .6, .2 * i, 1], [0, r * .8, r * .2, r * .4, r * .4, 1, .9]] }] })),
  (pictures) => { pictures.forEach((picture, i) => { strips[i].width = picture.width; strips[i].height = picture.height; strips[i].getContext('bitmaprenderer').transferFromImageBitmap(picture); }); el.classList.add('is-wet'); });
  pools = { key, el, stop }; host.prepend(el);
}

const morning = () => Promise.all([import('./morning.js'), document.fonts.load('100px "IM Fell Double Pica"', '0123456789')]).then(([m]) => m);
kit.registerTheme({
  id: 'mordant', name: 'Mordant', origin: '04-illuminated',
  tagline: 'Damp paper and a living plant; whose words they are is told by how they were printed.',
  conditions: ['day', 'night'], conditionNames: { day: 'the impression', night: 'the plate' },
  epithets: { library: 'the bed', 'human-memory': 'the roots', discovery: 'the grafts', graph: 'the plant' },
  swatch: { ground: '#F3EDDD', leaf: '#F3EDDD', ink: '#24201C', accent: '#A93E19', chips: ['#F3EDDD', '#274764', '#A93E19'] },
  graph: 'cloisonne', outlines: true,
  reading: 'The book is set in type. Your words stand in relief, in earth ink, on the right. An agent’s words are white letters bitten out of its own ground: Prussian and stippled for Claude Code, green-black and ruled for Codex, madder and blotted for Antigravity. A dotted edge is an inference. On the shelf, what grows from a spine is how much you have marked it.',
  slots: {
    strand: kit.later(() => import('./strand.js').then((m) => m.strand)),
    nothing: kit.later(() => import('./nothing.js').then((m) => m.nothing)),
    day: kit.later(() => morning().then((m) => m.day)), tie: kit.later(() => morning().then((m) => m.tie)),
    here: kit.later(() => import('./strand.js').then((m) => m.here)),
    shelf(el, ctx) { shelf(el, ctx); if (!ctx.plate) washes(el.closest('.page')); }, // on the Library's own sheet, where the books are painted
    ornament(el, ctx) { if (!['graph', 'library'].includes(ctx.surface)) washes(el); },
    // Page furniture: one vine down the outside of your margin, a leaf at every note that stands in it.
    furniture(el, ctx) {
      const P = ctx.page; if (!P || !P.items || !P.right.offsetWidth) return; // no margin, no vine
      const pageR = P.page.getBoundingClientRect(), bodyR = P.body.getBoundingClientRect(), rightR = P.right.getBoundingClientRect();
      // the page may be drawn zoomed on a large monitor (--ax-scale): rects come back zoomed, offsets do not
      const z = parseFloat(getComputedStyle(P.body).zoom) || 1;
      const marginRight = rightR.right - pageR.left;
      const room = pageR.width - marginRight;
      // On a very narrow viewport (e.g. 1024 Reader) there is no outside gutter for the vine without touching text.
      if (room < 22 * z) return;
      const padIn = 20 * z, padOut = 20 * z;   // clear of the words on one side and of the window’s scroll bar on the other
      const x0 = Math.min(marginRight + padIn, pageR.width - padOut);
      const sway = Math.min(8 * z, Math.max(2, Math.min(x0 - marginRight - 10 * z, pageR.width - x0 - 8 * z)));
      const top = bodyR.top - pageR.top, H = P.body.offsetHeight * z;
      // It ends with its chapter: the next one has a flower of its own at its head.
      const end = top + H + (P.page.classList.contains('scrolled') ? 0 : 40), g = svg('svg', { class: 'm-vine', width: pageR.width, height: end });
      const R = rnd(42);
      // in a book it grows down from its flower, which stands at the head of each chapter
      const head = top + (ctx.surface === 'reader' ? 66 * z : 0), bends = Math.max(1, Math.round((end - head) / (140 * z))), step = (end - head) / bends; let d = `M${x0},${head}`;
      for (let i = 0, y = head; i < bends; i++, y += step) d += ` S${x0 + (R() - .5) * 2 * sway},${y + step * .5} ${x0 + (R() - .5) * sway},${y + step}`;
      const night = ctx.light === 'night';
      g.append(svg('path', { d, stroke: night ? '#cdb48e' : '#3B2416', 'stroke-width': 1.6 * z, fill: 'none', opacity: .8 }));
      const vine = x0, foot = P.right.classList.contains('brim') ? rightR.bottom - pageR.top - 24 * z : Infinity, leaves = (into, notes, x0, top) => notes.forEach((it, i) => {
        if (it._top == null) return; const y = top + (it._top + 10) * z; if (y > foot) return;   // the margin scrolls: that one is not in sight
        const reach = Math.min(14 * z, Math.max(6 * z, vine - marginRight - 6 * z));
        into.append(svg('path', { d: `M${x0},${y + 18 * z} Q${x0 - reach * .3},${y + 4 * z} ${x0 - reach},${y}`, stroke: night ? '#cdb48e' : '#3B2416', 'stroke-width': 1 * z, fill: 'none' }));
        if (pageR.width - vine >= 12 * z) {
          into.append(svg('ellipse', { cx: x0 + 7 * z, cy: y + 6 * z, rx: 7 * z, ry: 3.4 * z, fill: PIG[(it.leaf ?? i) % 5], opacity: .8, transform: `rotate(-28 ${x0 + 7 * z} ${y + 6 * z})` }));
        }
      });
      if (P.layer) { // the text runs under the vine: the leaves go with it, and each keeps its colour
        const s = svg('svg', { class: 'm-leaves' }); P.layer.append(s); let n = 0;
        P.onNotes = () => { const l = P.notes(); for (const it of l) it.leaf ??= n++; s.replaceChildren(); leaves(s, l, vine - (bodyR.left - pageR.left), 0); };
      } else leaves(g, (P.items.right || []).filter((it) => it.el.parentNode === P.right), vine, top);
      // the crown at the head of the reading: one flower per reading of this book, kept clear of the window edge
      const n = 5;
      const cMax = pageR.width - 24 * z;
      const cSpan = Math.min(72 * z, Math.max(36 * z, room * .95));
      const cStart = Math.min(x0 - cSpan * .55, cMax - cSpan);
      for (let k = 0; k < n; k++) {
        const cx = cStart + k * (cSpan / (n - 1)), cy = top + (40 - (k % 2) * 16) * z;
        g.append(svg('path', { d: `M${x0},${top + 70 * z} Q${x0 - 6 * z},${top + 50 * z} ${cx},${cy}`, stroke: night ? '#cdb48e' : '#3B2416', 'stroke-width': 1 * z, fill: 'none' }));
        g.append(svg('circle', { cx, cy, r: (6 + (k % 3) * 2) * z, fill: PIG[k], opacity: .75 }));
      }
      el.append(g);
    },
  },
});
