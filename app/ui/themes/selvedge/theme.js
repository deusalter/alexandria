/* Selvedge — theme manifest, slots (hanging silk hanks, warp ornament, shuttle furniture)
   and presentation decorator. Ported from design/directions/09-wildcard. */
import * as kit from '../../js/theme-kit.js';

const NS = 'http://www.w3.org/2000/svg';

const svgEl = (tag, attrs) => {
  const e = document.createElementNS(NS, tag);
  if (attrs) for (const k in attrs) e.setAttribute(k, attrs[k]);
  return e;
};

// Deterministic PRNG for silk strand organic twist and flyaways
const mkRnd = s => () => {
  s = (Math.imul(1664525, s) + 1013904223) >>> 0;
  return s / 4294967296;
};

// Authentic 5-stop natural-dyed silk ramps (ported from 09-wildcard/silk.js)
export const DYES = {
  lapis:   ['#10174d', '#1023a9', '#2d4fe6', '#7d93fd', '#d4e2ff'],
  violet:  ['#2b0c43', '#5f1893', '#9a4dea', '#c395fc', '#efd6ff'],
  ink:     ['#0a0a21', '#1a1940', '#282865', '#7473a7', '#bdcaff'],
  sun:     ['#984114', '#e88800', '#ffbe0a', '#ffdf5a', '#fff5c1'],
  leaf:    ['#002728', '#00664e', '#00a46c', '#70d6a7', '#d6ffce'],
  azur:    ['#00254b', '#0066c2', '#249df3', '#69e2f5', '#e5ffff'],
  scarlet: ['#6c100b', '#d92116', '#fc4d23', '#ff9153', '#ffd59b'],
  rose:    ['#530d34', '#ae064b', '#ea1c62', '#ff6290', '#ffbed0'],
  lime:    ['#474508', '#969e06', '#d1da0a', '#edfa6a', '#f5ffbe'],
};

// Pre-parsed RGB tuples for fast tint interpolation along silk filaments
const DYE_RGB = {};
for (const k in DYES) {
  DYE_RGB[k] = DYES[k].map(hex => {
    const n = parseInt(hex.slice(1), 16);
    return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
  });
}

function tintRgb(col, l) {
  const stops = DYE_RGB[col] || DYE_RGB.lapis;
  const v = Math.max(0, Math.min(l * 4, 3.999));
  const i = v | 0;
  const f = v - i;
  const a = stops[i], b = stops[i + 1];
  return `rgb(${(a[0] + (b[0] - a[0]) * f) | 0},${(a[1] + (b[1] - a[1]) * f) | 0},${(a[2] + (b[2] - a[2]) * f) | 0})`;
}

// Eight dye families: what kind of work each skein is (consistent with 09-wildcard)
const KIND_DYE = {
  novel: 'lapis', drama: 'lapis',
  poetry: 'violet', scripture: 'violet',
  philosophy: 'ink', theology: 'ink',
  essays: 'sun', letters: 'sun', journal: 'sun', criticism: 'sun',
  'natural history': 'leaf', 'history of science': 'leaf',
  travel: 'azur', cartography: 'azur',
  'memory arts': 'scarlet', archive: 'scarlet', reference: 'scarlet', art: 'scarlet',
};
const kindDye = w => w.mine ? 'rose' : (KIND_DYE[w.kind] || 'lime');
export const dyeOf = w => (w ? kindDye(w) : 'rose');   // a manuscript is yours

// Consistent hank facts derived directly from corpus fields
function hankFacts(w, refTime) {
  const pages = w.mine ? (w.words || 18000) / 300 : (w.pages || 240);
  const notes = w.mine ? (w.chapters ? w.chapters.length * 7 : 36) : (w.annotationCount || 0);
  const lastIso = w.mine ? (w.repo && w.repo.lastCommit) : w.lastOpened;
  const months = lastIso ? Math.max(0, (refTime - Date.parse(lastIso)) / 2.63e9) : 6;
  const wraps = w.mine ? 0 : Math.min(6, w.timesRead || 0);
  const tie = w.mine
    ? (w.targetWords ? Math.max(0.08, Math.min(0.95, (w.words || 0) / w.targetWords)) : null)   // without a length of yours there is nothing to be on the way to
    : (w.status === 'reading' ? Math.max(0.06, Math.min(0.94, w.progress || 0.35)) : null);
  return {
    col: kindDye(w),
    pages,
    notes,
    months,
    wraps,
    tie,
    cut: !w.mine && w.status === 'abandoned',
    twist: !w.mine && w.status === 'reference',
  };
}

// Among your sources a thread tells how old each one is (ages.js).
let ages = null;
async function aged(list) { const { hang } = await (ages ||= import('./ages.js').catch(() => (ages = null, {}))); if (list.isConnected) hang?.(list, tintRgb); }

/** How wide a ticket has to be for a title on one line or two. */
function ticket(name, px, room, measure) {
  const words = name.split(/\s+/), wide = list => measure(list.join(' '), px) * 1.04;
  if (wide(words) <= room) return wide(words);
  return Math.min(room, ...words.slice(1).map((_, i) => Math.max(wide(words.slice(0, i + 1)), wide(words.slice(i + 1)))));
}

/** How a hank hangs, on a canvas 150 wide; hem is where it ends, 0 to 1 down the canvas. */
function hangs(f, cssW, cssH, rodPx) {
  const CH = 150 * cssH / cssW, rod = rodPx * CH / cssH, drop = f.months < 1.8 ? 0 : Math.min(20, 4 + f.months * .34), top = rod + drop, y0 = top + 12;
  const half = 24 + 17 * Math.sqrt(Math.min(1, f.notes / 212)), L = (CH - 8 - y0) * (.46 + .54 * Math.sqrt(Math.max(0, Math.min(1, (f.pages - 48) / 900))));
  return { rod, drop, top, half, y0, L, hem: Math.min(.98, (y0 + L * (f.cut ? .98 : 1) + 1) / CH) };
}

/** A hank is some four thousand threads. What takes no longer than a blink is painted at once, the rest a few in every frame. */
const waiting = []; let spent = 0, turn = 0;
function inTurn() {
  turn = 0; spent = 0;
  for (const from = performance.now(); waiting.length && performance.now() - from < 14;) { const { canvas, paint } = waiting.shift(); if (canvas.isConnected) paint(); }
  if (waiting.length) turn = requestAnimationFrame(inTurn);
}
function paintSoon(canvas, paint) {
  if (waiting.length || spent > 90) waiting.push({ canvas, paint }); else { const from = performance.now(); paint(); spent += performance.now() - from; }
  turn ||= requestAnimationFrame(inTurn);
}

/** One hank of dyed silk, twisted as it is sold: longer for a longer book, fuller for more notes, with an ink tie at its
    neck for each time you read it and a marigold one where you are. */
// Without a graphics card, threads this fine take the browser seconds: willReadFrequently has the processor paint them.
function paintHank(canvas, w, seed, cssW, cssH, rodPx, refTime, night) {
  const dpr = Math.min(2.5, Math.max(2, window.devicePixelRatio || 1)), c = canvas.getContext('2d', { willReadFrequently: true }), CW = 150, CH = CW * cssH / cssW, cx = CW / 2;
  canvas.width = Math.max(1, Math.round(cssW * dpr)); canvas.height = Math.max(1, Math.round(cssH * dpr));
  c.setTransform(canvas.width / CW, 0, 0, canvas.height / CH, 0, 0); c.lineCap = c.lineJoin = 'round';
  const f = hankFacts(w, refTime), r = mkRnd(seed * 97 + 613), clamp = v => Math.max(0, Math.min(.99, v)), soft = x => { x = Math.max(0, Math.min(1, x)); return x * x * (3 - 2 * x); };
  const lift = night ? (f.col === 'ink' ? .24 : f.col === 'lapis' || f.col === 'violet' ? .1 : .03) : 0;
  const strand = (pts, tone, width, col = f.col) => { c.strokeStyle = tintRgb(col, clamp(tone + (col === 'ink' && col !== f.col ? (night ? .5 : 0) : lift))); c.lineWidth = width; c.beginPath(); pts.forEach(([x, y], i) => (i ? c.lineTo(x, y) : c.moveTo(x, y))); c.stroke(); };

  const { rod, drop, top, half, y0, L } = hangs(f, cssW, cssH, rodPx);
  const turns = Math.max(2, Math.round(L / (half * 1.6))) + (f.twist ? 2 : 0), stop = f.cut ? .58 : 1;
  const wide = s => half * (.4 + .6 * soft(s / .2)) * (s > .84 && !f.cut ? Math.sqrt(1 - ((s - .84) / .185) ** 2) : 1);

  // The cord it slips down when it has not been opened for a while, and its eye round the cord or the rod.
  if (drop) for (const x of [-1.6, 1.6]) strand([[cx + x, rod - 3], [cx + x * .6, top + 2]], .12, 1.9, 'ink');
  const crown = drop ? top - 3 : rod - 6.5, n0 = 26;
  for (let j = 0; j < n0; j++) { const q = .45 + .55 * j / n0, pts = []; for (let i = 0; i <= 14; i++) { const a = Math.PI * i / 14; pts.push([cx - Math.cos(a) * half * .4 * q, y0 + 5 - Math.sin(a) ** .8 * (y0 + 5 - crown) * (.72 + .28 * q)]); } strand(pts, .3 + .3 * Math.sin(Math.PI * j / n0) + (r() - .5) * .1, 1.3); }

  // Two plies wound round each other: first what lies behind, then what lies in front.
  const parts = [];
  for (const ply of [0, 1]) for (let k = 0; k <= turns + 1; k++) { const s0 = Math.max(0, (k - .5 - ply) / turns), s1 = Math.min(stop, (k + .5 - ply) / turns); if (s1 > s0) parts.push({ ply, k, s0, s1, back: k % 2 === 1 }); }
  const n = Math.round(half * 2.9);
  for (const { ply, k, s0, s1, back } of parts.sort((a, b) => b.back - a.back || a.s0 - b.s0)) for (let j = 0; j < n; j++) {
    const o = -1 + 2 * (j + .2 + .6 * r()) / n, tone = .31 + .2 * Math.cos(o * 1.5) + .05 * Math.exp(-(((o + .3) / .34) ** 2)) + (r() - .5) * .2 - (back ? .15 : 0), pts = [];
    for (let i = 0; i <= 9; i++) { const s = s0 + (s1 - s0) * i / 9, a = Math.PI * (turns * s + ply), W = wide(s), t = turns * s + ply - k, v = Math.max(-1, Math.min(1, o + .34 * t)); pts.push([cx + W * (.4 * Math.sin(a) + .54 * v * (.72 + .28 * Math.abs(Math.cos(a)))), y0 + L * s]); }
    for (const [a, b, dark] of [[0, 3, .07], [2, 8, 0], [7, 10, .07]]) strand(pts.slice(a, b), tone - dark, 1.05);
  }
  // Abandoned: cut through, and the ends hang loose.
  if (f.cut) for (let j = 0, m = n * 2; j < m; j++) { const o = -1 + 2 * j / m, W = wide(stop), y = y0 + L * stop - 3, far = L * (.2 + .2 * r()); strand([[cx + o * W * .9, y], [cx + o * W * 1.02, y + far * .5], [cx + o * W * (1.1 + .3 * r()), y + far]], .28 + .34 * Math.cos(o * 1.4) + (r() - .5) * .2, 1); }

  const tie = (s, col, thick, tone) => { const W = wide(s) * .82 + 1, at = y0 + L * s, line = y => { const pts = []; for (let i = 0; i <= 10; i++) { const x = -1 + i / 5; pts.push([cx + x * W, y + 3 * (1 - x * x)]); } return pts; };
    c.globalAlpha = .3; strand(line(at + thick * .62), 0, thick * .7, 'ink'); c.globalAlpha = 1;
    for (let y = -thick / 2; y <= thick / 2; y += 1.1) strand(line(at + y), tone + .2 * Math.cos(y / thick * 3), 1.3, col); };
  for (let i = 0; i < f.wraps; i++) tie(.03 + i * 6.5 / L, 'ink', 3.4, .02);
  if (f.tie != null && !f.cut) tie(.26 + .6 * f.tie, 'sun', 7, .42);
}

/** A hank you do not have yet: where its silk would hang, in running stitch. */
function outline(w, cssW, cssH, rodPx) {
  const { y0, L, half } = hangs({ ...hankFacts({ pages: w.pages || 300 }, 0), months: 0 }, cssW, cssH, rodPx), CH = 150 * cssH / cssW, rod = rodPx * CH / cssH, turns = Math.max(2, Math.round(L / (half * 1.6))), n = turns * 12;
  const wide = s => half * (.4 + .6 * Math.min(1, s / .2)) * (s > .84 ? Math.sqrt(1 - ((s - .84) / .185) ** 2) : 1), out = s => wide(s) * (.4 * Math.abs(Math.sin(Math.PI * turns * s)) + .54 * (.72 + .28 * Math.abs(Math.cos(Math.PI * turns * s))));
  const at = (x, s) => (75 + x).toFixed(1) + ' ' + (y0 + L * s).toFixed(1), edge = way => 'M' + Array.from({ length: n + 1 }, (_, i) => at(way * out(i / n), i / n)).join('L');
  // Where one ply passes over the other, from the right edge to the left.
  let over = ''; for (let k = 0; k < turns; k++) { const a = (k + .12) / turns, b = (k + .88) / turns, m = (a + b) / 2; over += `M${at(out(a) * .86, a)}C${at(out(a) * .7, m)} ${at(-out(b) * .7, m)} ${at(-out(b) * .86, b)}`; }
  const svg = svgEl('svg', { class: 'sv-outline', viewBox: `0 0 150 ${CH}`, width: cssW, height: cssH, 'aria-hidden': 'true' });
  svg.append(svgEl('path', { d: `${edge(1)}${edge(-1)}M${at(-half * .3, 0)}C${75 - half * .34} ${rod - 9} ${75 + half * .34} ${rod - 9} ${at(half * .3, 0)}M${at(out(1), 1)}Q${at(0, 1.04)} ${at(-out(1), 1)}${over}` })); return svg;
}

// Build SVG catenary confidence curve (slack dashed + kink when low, taut continuous when high)
function buildCatenarySVG(c, agent, isNight) {
  const W = 136;
  const H = 28;
  const svg = svgEl('svg', { viewBox: `0 0 ${W} ${H}`, 'aria-hidden': 'true' });
  const palette = isNight ? {
    claude: ['#194D40', '#38A889', '#69DAB8', '#B8F6E2'],
    codex: ['#22387A', '#6288F0', '#A1BBFF', '#DCE6FF'],
    antigravity: ['#49226B', '#A86BE0', '#DCABFF', '#F2DEFF'],
  } : {
    claude: ['#002728', '#00664E', '#00A46C', '#70D6A7'],
    codex: ['#10174D', '#1023A9', '#2D4FE6', '#7D93FD'],
    antigravity: ['#2B0C43', '#5F1893', '#9A4DEA', '#C395FC'],
  };
  const cols = palette[agent] || palette.claude;
  const pinCol = isNight ? '#D8D6D2' : '#1C2030';
  const kinkCol = isNight ? '#FF85AA' : '#AD174E';
  const goldCol = isNight ? '#F2A429' : '#E88800';

  const clamped = Math.max(0, Math.min(1, Number.isFinite(c) ? c : 0.5));
  const slack = clamped < 0.6;
  const yPin = 9;
  const maxSag = 30;
  const sag = 1.5 + (1 - clamped) * maxSag;
  const dash = slack ? '6 4' : null;
  const x1 = 6, x2 = W - 6, xm = W / 2;

  const layers = [
    [cols[0], 4.5, 0.24, sag + 2],
    [cols[1], 2.4, 0.72, sag],
    [cols[2], 1.4, 0.96, sag - 0.8],
    [goldCol, 0.9, 0.85, sag + 0.4],
  ];

  layers.forEach(([stroke, sw, op, s]) => {
    const attrs = {
      d: `M${x1},${yPin} Q${xm},${yPin + s} ${x2},${yPin}`,
      fill: 'none',
      stroke,
      'stroke-width': String(sw),
      opacity: String(op),
      'stroke-linecap': 'round',
    };
    if (dash) attrs['stroke-dasharray'] = dash;
    svg.append(svgEl('path', attrs));
  });

  // Midpoint settlement mark: raspberry kink on slack inference, subtle marigold tie on taut
  const midY = yPin + sag * 0.5;
  if (slack) {
    const kw = 9, kh = 5;
    svg.append(svgEl('path', {
      d: `M${xm - kw},${midY} L${xm - kw / 2},${midY - kh} L${xm},${midY + kh} L${xm + kw / 2},${midY - kh} L${xm + kw},${midY}`,
      fill: 'none', stroke: kinkCol, 'stroke-width': '1.8',
      'stroke-linecap': 'round', 'stroke-linejoin': 'round',
    }));
  } else if (clamped >= 0.82) {
    const r = 3;
    svg.append(svgEl('path', {
      d: `M${xm - r * 2.2},${midY} C${xm - r},${midY - r * 2} ${xm + r},${midY - r * 2} ${xm + r * 0.4},${midY} S${xm - r},${midY + r * 1.6} ${xm + r * 2.2},${midY}`,
      fill: 'none', stroke: kinkCol, 'stroke-width': '1.6', 'stroke-linecap': 'round',
    }));
  }

  svg.append(
    svgEl('circle', { cx: x1, cy: yPin, r: '2.6', fill: pinCol }),
    svgEl('circle', { cx: x2, cy: yPin, r: '2.6', fill: pinCol })
  );
  return svg;
}

// Build knot status glyph for Discoveries (kept = tight knot, contested = kink, dismissed = slack, new = dashed loop)
function buildKnotGlyph(status, hero) {
  const svg = svgEl('svg', {
    class: hero ? 'sv-knot-hero' : 'sv-knot-ico',
    viewBox: '0 0 36 28',
    'aria-hidden': 'true',
  });
  const st = status || 'new';
  const g = svgEl('g', { fill: 'none', 'stroke-width': hero ? '2.2' : '1.8', 'stroke-linecap': 'round', 'stroke-linejoin': 'round' });
  if (st === 'dismissed') {
    g.append(svgEl('path', { d: 'M2,8 Q18,26 34,8', stroke: 'var(--ink-soft)' }));
  } else if (st === 'contested') {
    g.append(
      svgEl('path', { d: 'M2,14 H10 L13,7 L18,21 L23,7 L26,14 H34', stroke: 'var(--p-you)' }),
      svgEl('circle', { cx: '18', cy: '14', r: '5', stroke: 'var(--accent)' })
    );
  } else if (st === 'kept') {
    g.append(
      svgEl('path', { d: 'M2,14 H13 M23,14 H34', stroke: 'var(--ink)' }),
      svgEl('circle', { cx: '18', cy: '14', r: '5', stroke: 'var(--p-you)' }),
      svgEl('path', { d: 'M15,14 Q18,10 21,14 Q18,18 15,14', stroke: 'var(--accent)', 'stroke-width': '1.8' })
    );
  } else {
    g.append(
      svgEl('path', { d: 'M2,14 H11 M25,14 H34', stroke: 'var(--p-you)' }),
      svgEl('circle', { cx: '18', cy: '14', r: '7', stroke: 'var(--p-you)', 'stroke-dasharray': '3.5 3' })
    );
  }
  svg.append(g);
  return svg;
}

// The two books of a discovery are sewn together in the list of them (seam.js).
let seams = null;
async function pairs(list) { const { sew } = await (seams ||= import('./seam.js').catch(() => (seams = null, {}))); if (list.isConnected) sew?.(list, tintRgb, kindDye); }

let edges = null;
async function edge(main) {
  const leaf = main.querySelector('.nt-leaf'), arg = kit.state.route?.arg; if (!leaf) return;
  const { band, weave } = await (edges ||= import('./band.js').catch(() => (edges = null, {}))); if (band && leaf.isConnected) for (const light of ['day', 'night']) leaf.style.setProperty('--sv-' + light, band(tintRgb, weave(arg), light === 'night')); // both: the light can change while the sheet stays
}

// The contents of a book or a draft hang beside their cloth (cloth.js), fetched when they are first opened.
let cloths = null, looked = null;
const LISTED = '.page-panel[aria-label=Contents]:not([hidden])';
function contents(main) {
  const open = async () => { const panel = kit.state.theme === 'selvedge' && main.querySelector(LISTED); if (!panel) return; const { hang } = await (cloths ||= import('./cloth.js').catch(() => (cloths = null, {}))); if (panel.isConnected && !panel.hidden) hang?.(panel, tintRgb, kindDye); };
  if (looked !== main) { looked = main; new MutationObserver(open).observe(main, { subtree: true, attributes: true, attributeFilter: ['hidden'] }); }
  open();
}

kit.registerTheme({
  id: 'selvedge',
  name: 'Selvedge',
  short: 'Selvedge',
  origin: '09-wildcard',
  tagline: 'Dyed-silk hanks, stitched threads and tension lines.',
  conditions: ['day', 'night'],
  conditionNames: { day: 'daylight', night: 'loom dusk' },
  epithets: {
    library: 'Hanks',
    reader: 'Cloth',
    studio: 'Drafting cloth',
    'human-memory': 'Selvedge',
    discovery: 'Knots',
    graph: 'Silk room',
  },
  swatch: { ground: '#F3F4F1', leaf: '#F3F4F1', ink: '#1C2030', accent: '#E88800', chips: ['#F3F4F1', '#AD174E', '#E88800'] },
  outlines: true,
  graph: 'cloisonne',
  reading: 'The book is set in Crimson Pro on calm cloth. Your words stand on the right in Vollkorn with a raspberry crossing stitch. Agents speak on the left, each with its own typeface and stitched edge: IBM Plex Sans with a green loop for Claude Code, IBM Plex Mono with a blue step for Codex, and Archivo with a lilac zig-zag for Antigravity. A slack dashed catenary marks weak inference; a taut continuous thread marks strong confidence. On the shelf, dye colour names the kind of work: lapis blue for novels and plays, violet for poetry and scripture, indigo ink for philosophy and theology, saffron gold for essays, letters, journals and criticism, leaf green for natural history and science, azure for travel and charts, scarlet for memory arts, archives and reference, and rose crimson for your manuscripts. Length is pages; fullness is how many notes you have made in it. Each dark ink tie at the head is one complete reading; a gold marigold tie sits where you stopped in a book you are reading or a manuscript you are drafting. A hank slips lower on its cord the longer it has gone unopened; a tightly twisted hank is kept for reference; a cut, frayed bottom was abandoned.',
  slots: {
    nothing: kit.later(() => import('./nothing.js').then((m) => m.nothing(tintRgb))),
    month: kit.later(() => import('./month.js').then((m) => m.month(tintRgb))),
    day: kit.later(() => Promise.all([import('./number.js'), document.fonts.load('100px "Jacquard 24"', '0123456789')]).then(([m]) => m.day(tintRgb))),
    opening: kit.later(() => import('./opening.js').then(m => m.opening)),
    strand: kit.later(() => import('./strand.js').then((m) => m.strand)),
    here: kit.later(() => import('./strand.js').then((m) => m.here)),
    // Every book is a hank of dyed silk on a rod, thicker for a longer book, with a ticket for its title.
    shelf(el, ctx) {
      const { h } = kit, now = Date.now(), rod = 12; if (ctx.plate) el.dataset.svDye = kindDye(ctx.all[0]);
      kit.grid(el, ctx, {
        spine: { font: '500 "Crimson Pro"' },
        least: 110, most: 380, across: 6, down: 8, head: 6, tall: w => w * 1.12 + 68,
        title: w => ({ wide: w - 16, high: 44, leading: 1.14, lines: 2 }),
        draw(w, b, { u, night, measure, size: sizeOf, name: nameOf }) {
          const mine = kit.A.manuscripts.find(m => m.id === w.id), W = Math.round(b.w * .84), H = Math.round(b.h - 64 * u), name = nameOf(w), size = sizeOf(w), seed = [...w.id].reduce((a, c) => (a * 31 + c.charCodeAt(0)) % 997, 7);
          const silk = h('canvas', { class: 'sv-silk', style: { width: W + 'px', height: H + 'px' } }), out = [];
          if (!kit.unknown(w)) { const of = mine ? { ...mine, mine: true } : w, hem = hangs(hankFacts(of, now), W, H, rod * u).hem * H; paintSoon(silk, () => paintHank(silk, of, seed, W, H, rod * u, now, night)); out.push(silk, h('i', { class: 'sv-plumb', style: { top: hem + 'px', height: Math.max(0, H - hem) + 'px' } })); }
          else out.push(outline(w, W, H, rod * u));
          return [...out, h('span', { class: 'sv-title', 'data-name': true, style: { top: H + 4 * u + 'px', fontSize: size + 'px' } }, h('span', { style: { '--wide': ticket(name, size, b.w - 22 * u, measure) + 'px' } }, name))];
        },
        row: (at, { u, top }) => at.append(h('i', { class: 'sv-iron-rod', style: { top: top + (rod - 5) * u + 'px' } })),
      });
    },

    ornament(el, ctx) {
      if (ctx.surface === 'graph' || ctx.surface === 'library') return; // in the Library the rods run from edge to edge
      const selvedge = document.createElement('div');
      selvedge.className = 'sv-orn-selvedge';
      el.append(selvedge);

      if (ctx.surface === 'reader' || ctx.surface === 'studio') {
        const warp = document.createElement('div');
        warp.className = 'sv-orn-warp ' + (ctx.surface === 'studio' ? 'warp-studio' : 'warp-reader');
        el.append(warp);
      }
    },

    // ── Furniture: weft picks opposite each note + sliding marigold shuttle tracking scroll progress
    furniture(el, ctx) {
      const P = ctx.page;
      if (!P || !P.body) return;
      const rail = document.createElement('div');
      rail.className = 'sv-loom-rail';
      const bodyH = Math.max(1, P.body.offsetHeight);

      // Your picks stand on the right selvedge, agents' on the left warp: your words right, agents left.
      const railYou = document.createElement('div');
      railYou.className = 'sv-loom-rail sv-rail-you';
      const addPick = (y, cls) => {
        const pct = Math.max(2, Math.min(96, (y / bodyH) * 100));
        const pick = document.createElement('i');
        pick.className = 'sv-weft-pick ' + cls;
        pick.style.top = pct.toFixed(2) + '%';
        (cls === 'pick-you' ? railYou : rail).append(pick);
      };

      // Weft picks for your notes (right margin or inline)
      if (P.items && P.items.right && P.items.right.length) {
        P.items.right.forEach(it => {
          if (it._shown) addPick(it._y, 'pick-you');
        });
      } else if (P.col) {
        const z = parseFloat(getComputedStyle(P.body).zoom) || 1;
        const bodyTop = P.body.getBoundingClientRect().top / z;
        P.col.querySelectorAll('.inline-notes').forEach(n => {
          addPick(n.getBoundingClientRect().top / z - bodyTop, 'pick-you');
        });
      }

      // Weft picks for agent glosses (left margin)
      if (P.items && P.items.left) {
        P.items.left.forEach(it => {
          if (it._shown) addPick(it._y, 'pick-' + (it.agent || 'claude'));
        });
      }

      // Sliding marigold shuttle wrap tracking reading progress
      const shuttle = svgEl('svg', {
        class: 'sv-shuttle',
        viewBox: '0 0 60 22',
        preserveAspectRatio: 'none',
        'aria-hidden': 'true',
      });
      shuttle.append(
        svgEl('rect', { x: '0', y: '1', width: '60', height: '2', fill: '#1C2030' }),
        svgEl('rect', { x: '0', y: '3', width: '60', height: '3', fill: '#984114' }),
        svgEl('rect', { x: '0', y: '6', width: '60', height: '5', fill: '#E88800' }),
        svgEl('rect', { x: '0', y: '11', width: '60', height: '4', fill: '#FFDF5A' }),
        svgEl('rect', { x: '0', y: '15', width: '60', height: '3', fill: '#984114' }),
        svgEl('rect', { x: '0', y: '18', width: '60', height: '2', fill: '#1C2030' })
      );
      rail.append(shuttle);
      el.append(rail, railYou);

      const placeShuttle = p => {
        const clamped = Math.max(0, Math.min(1, p || 0));
        const travel = Math.max(40, (rail.clientHeight || (window.innerHeight - 52)) - 42);
        shuttle.style.transform = `translateY(${Math.round(clamped * travel)}px)`;
      };
      placeShuttle(P.progress || 0);
      P.onProgress = p => placeShuttle(p);
    },
  },

  // Presentation-only pass over drawn surfaces
  decorate(main, ctx) {
    const isNight = ctx.light === 'night';

    // In Notes the sheet is a cloth, and has the edge of its folder (band.js).
    if (ctx.surface === 'human-memory') edge(main);
    if (ctx.surface === 'human-memory' && main.querySelector('.nts.days > .nt-side')) import('./hanging.js').then((m) => m.hangDays(main, tintRgb, isNight), () => {}); // and the days beside it are another
    if (ctx.surface === 'reader' || ctx.surface === 'studio') contents(main);

    const cited = ctx.surface === 'sources' && main.querySelector('.page.sources > .pp-list'); if (cited) aged(cited);

    // 1. Replace flat confidence bars with multi-filament SVG catenary curves (number stays intact)
    main.querySelectorAll('.conf').forEach(conf => {
      const bar = conf.querySelector('.bar');
      if (!bar || bar.dataset.svCat) return;
      bar.dataset.svCat = '1';
      let c = parseFloat(conf.style.getPropertyValue('--c'));
      if (!Number.isFinite(c)) {
        const m = (conf.textContent || '').match(/(\d+(?:\.\d+)?)/);
        c = m ? parseFloat(m[1]) : 0.5;
      }
      const agentHost = conf.closest('[data-agent]');
      const agent = (agentHost && agentHost.dataset.agent) || 'claude';
      bar.innerHTML = '';
      bar.append(buildCatenarySVG(c, agent, isNight));
    });

    const sewn = ctx.surface === 'discovery' && main.querySelector('.ix'); if (sewn) pairs(sewn);

    // 3. Discoveries: greyscale-safe knot status glyphs on list rows & title
    if (ctx.surface === 'discovery') {
      main.querySelectorAll('.disc-list .dl').forEach(dl => {
        if (dl.querySelector('.sv-knot-ico')) return;
        const st = (dl.className.match(/st-(\w+)/) || [])[1] || 'new';
        dl.prepend(buildKnotGlyph(st, false));
      });
      const art = main.querySelector('.disc');
      const title = main.querySelector('.disc-title');
      if (art && title && !title.querySelector('.sv-knot-hero')) {
        const st = (art.className.match(/st-(\w+)/) || [])[1] || 'new';
        title.prepend(buildKnotGlyph(st, true));
      }
    }
  },
});
