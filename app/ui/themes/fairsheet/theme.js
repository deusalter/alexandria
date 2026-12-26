/* Fair Sheet — theme manifest and hydrographic slots.
   Ported from design/directions/08-chart. */
import * as kit from '../../js/theme-kit.js';

const NS = 'http://www.w3.org/2000/svg';

function svgEl(tag, attrs, text) {
  const e = document.createElementNS(NS, tag);
  if (attrs) for (const k in attrs) e.setAttribute(k, attrs[k]);
  if (text != null) e.textContent = text;
  return e;
}
const f1 = n => Math.round(n * 10) / 10;
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const polar = (cx, cy, r, deg) => {
  const a = (deg - 90) * Math.PI / 180;
  return [cx + r * Math.cos(a), cy + r * Math.sin(a)];
};
const TURN = Math.PI / 30, SIXTY = Array.from({ length: 60 }, (_, i) => [Math.cos(i * TURN), Math.sin(i * TURN)]);
const hash = s => {
  let h = 2166136261;
  s = String(s || '');
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); }
  return (h >>> 0);
};
// Procedural outer-flank coastal wash SVG (uses CSS vars so day/night switch cleanly)
function coastSvg(side) {
  if (side === 'left') {
    const s = svgEl('svg', { class: 'fs-coast fs-coast-l', viewBox: '0 0 130 1200', preserveAspectRatio: 'none' });
    s.innerHTML =
      '<path class="c-sh2" d="M0 0 H102 C98 90 112 165 88 245 C72 300 106 365 120 430 C126 470 96 540 80 605 C66 660 90 735 108 800 C118 850 90 925 76 995 C66 1050 98 1120 106 1200 H0 Z"/>' +
      '<path class="c-iso dot" d="M102 0 C98 90 112 165 88 245 C72 300 106 365 120 430 C126 470 96 540 80 605 C66 660 90 735 108 800 C118 850 90 925 76 995 C66 1050 98 1120 106 1200"/>' +
      '<path class="c-sh1" d="M0 0 H84 C80 88 92 160 70 240 C56 296 86 360 98 424 C104 462 78 532 62 598 C50 652 72 728 88 794 C98 842 72 918 58 988 C48 1042 78 1114 86 1200 H0 Z"/>' +
      '<path class="c-iso" d="M84 0 C80 88 92 160 70 240 C56 296 86 360 98 424 C104 462 78 532 62 598 C50 652 72 728 88 794 C98 842 72 918 58 988 C48 1042 78 1114 86 1200"/>' +
      '<path class="c-land" d="M0 0 H60 C56 84 66 156 46 234 C34 290 60 354 72 418 C78 456 54 524 40 590 C28 644 48 720 62 786 C70 834 46 910 36 980 C28 1034 52 1108 60 1200 H0 Z"/><path class="c-line" d="M60 0 C56 84 66 156 46 234 C34 290 60 354 72 418 C78 456 54 524 40 590 C28 644 48 720 62 786 C70 834 46 910 36 980 C28 1034 52 1108 60 1200"/>' +
      '<path class="c-hach" d="M56 32 l-9 1 M58 76 l-9 -1 M54 126 l-9 2 M48 178 l-8 2 M42 232 l-8 1 M46 286 l-9 -2 M58 342 l-9 -2 M68 398 l-9 -1 M68 452 l-9 2 M58 508 l-8 2 M44 566 l-8 2 M36 626 l-8 -1 M44 686 l-9 -2 M56 746 l-9 -2 M64 806 l-9 1 M54 866 l-8 2 M42 926 l-8 2 M34 986 l-7 0 M42 1050 l-8 -2 M52 1120 l-9 -1"/>' +
      '<path class="c-stip" d="M68 48 h.01 M72 152 h.01 M62 248 h.01 M84 398 h.01 M86 462 h.01 M56 602 h.01 M74 776 h.01 M50 994 h.01 M74 1140 h.01"/>';
    return s;
  }
  const s = svgEl('svg', { class: 'fs-coast fs-coast-r', viewBox: '0 0 74 1200', preserveAspectRatio: 'none' });
  s.innerHTML =
      '<path class="c-sh2" d="M74 0 H20 C28 110 10 220 30 330 C44 415 22 530 14 635 C6 735 28 855 22 975 C16 1065 30 1135 20 1200 H74 Z"/>' +
      '<path class="c-iso dot" d="M20 0 C28 110 10 220 30 330 C44 415 22 530 14 635 C6 735 28 855 22 975 C16 1065 30 1135 20 1200"/>' +
      '<path class="c-sh1" d="M74 0 H34 C40 110 26 220 42 330 C54 415 36 530 28 635 C22 735 42 855 36 975 C30 1065 44 1135 34 1200 H74 Z"/>' +
      '<path class="c-iso" d="M34 0 C40 110 26 220 42 330 C54 415 36 530 28 635 C22 735 42 855 36 975 C30 1065 44 1135 34 1200"/>' +
      '<path class="c-land" d="M74 0 H48 C52 110 42 220 54 330 C62 415 50 530 44 635 C40 735 54 855 50 975 C46 1065 56 1135 48 1200 H74 Z"/><path class="c-line" d="M48 0 C52 110 42 220 54 330 C62 415 50 530 44 635 C40 735 54 855 50 975 C46 1065 56 1135 48 1200"/>' +
      '<path class="c-hach" d="M52 72 l7 1 M50 172 l7 0 M54 272 l7 -1 M58 372 l7 0 M52 472 l7 1 M48 572 l7 0 M48 672 l7 1 M54 772 l7 1 M54 872 l7 -1 M50 972 l7 0 M54 1072 l7 1"/>';
  return s;
}

/** A closed curve through points. */
const round = p => p.map(([x, y], i) => { const [q, z] = p[(i + 1) % p.length], [o, n] = p.at(-1); return (i ? 'Q' : 'M' + f1((o + x) / 2) + ' ' + f1((n + y) / 2) + 'Q') + f1(x) + ' ' + f1(y) + ' ' + f1((x + q) / 2) + ' ' + f1((y + z) / 2); }).join('') + 'Z';

function island(w, W, H, u) {
  let n = hash(w.id) || 1; const r = () => ((n = Math.imul(n ^ n >>> 15, 2246822507) >>> 0) / 4294967296);
  const size = clamp(.5 + .5 * Math.sqrt((w.pages || 260) / 800), .55, 1), cx = W / 2, cy = H / 2, more = w.offered ? 0 : clamp(Math.round(Math.log2(1 + kit.chapterCount(w)) * .85) - 1, 0, 6), ry = H * .27 * size * (1 - more * .035), rx = Math.min(W * .28, ry * (1.15 + r() * .7)), tilt = (r() - .5) * .9;
  const waves = [2, 3, 4, 5, 7, 11].map((k, i) => [k, r() * 6.28, (r() * .5 + .5) * [.16, .15, .1, .08, .05, .035][i]]), out = a => waves.reduce((s, [f, ph, m]) => s + m * Math.sin(f * a + ph), 0);
  const bays = SIXTY.map(([c, t], i) => [c, t, out(i * TURN)]), ct = Math.cos(tilt), st = Math.sin(tilt); // the coast at sixty points; every other line of the island follows it
  const at = (a, k) => { const x = Math.cos(a) * rx * k, y = Math.sin(a) * ry * k; return [cx + x * ct - y * st, cy + x * st + y * ct]; };
  const edgeOf = (grow, rough = 1, dx = 0, dy = 0) => bays.map(([c, t, o]) => { const k = (1 + rough * o) * grow, x = c * rx * k, y = t * ry * k; return [cx + dx + x * ct - y * st, cy + dy + x * st + y * ct]; }), edge = (...how) => round(edgeOf(...how));
  const g = svgEl('svg', { class: 'fs-isle' + (w.offered ? ' guessed' : ''), 'data-picture': '', width: W, height: H, 'aria-hidden': 'true' }), far = clamp(w.progress || 0, 0, 1), dx = (r() - .5) * rx * .3, dy = (r() - .5) * ry * .3;

  // Small islands and soundings lie in open water: off the coast, off one another, and well inside their own square of the sheet.
  const coast = edgeOf(1), shore = round(coast), islets = [], sounds = [];
  const lay = (list, many, near, wide, gap, of) => { for (let i = many * 14, a = r() * 6.28; i > 0 && list.length < many; i--) {
    a += .55 + r() * .75; const k = near + r() * wide, s = of(), [x, y] = at(a, k), clear = (q, z, b) => (x - q) ** 2 + (y - z) ** 2 > (s + b + gap) ** 2;
    if (k > 1 + out(a) && ((x - cx) / (cx - s - gap - 3 * u)) ** 2 + ((y - cy) / (cy - s - gap - 3 * u)) ** 2 < 1 && coast.every(([q, z]) => clear(q, z, 0)) && [...islets, ...sounds].every(o => clear(o.x, o.y, o.s))) list.push({ x, y, s, b: s * (.62 + r() * .3), turn: r() * 180 });
  } };
  lay(islets, more, 1.42, .45, 4 * u, () => ry * (.13 + r() * .15));
  lay(sounds, w.offered ? 0 : Math.min(14, Math.ceil(Math.sqrt(w.annotationCount || 0) * 1.3)), 1.4, .6, 2.5 * u, () => 1.5 * u);
  const blob = (cls, grow) => islets.map(({ x, y, s, b, turn }) => svgEl('ellipse', { class: cls, cx: f1(x), cy: f1(y), rx: f1(s + grow), ry: f1(b + grow), transform: `rotate(${f1(turn)} ${f1(x)} ${f1(y)})` }));

  // The line round the chosen one goes round everything that belongs to it: how far it reaches each way, evened, and never less. Drawn when it is chosen.
  const ring = svgEl('path', { class: 'ring' }); g._chosen = () => {
    if (ring.hasAttribute('d')) return;
    const all = [...edgeOf(1.5, .55), ...islets.flatMap(({ x, y, s }) => Array.from({ length: 12 }, (_, i) => [x + SIXTY[i * 5][0] * (s + 4 * u), y + SIXTY[i * 5][1] * (s + 4 * u)])), ...sounds.map(({ x, y }) => [x, y])];
    const reach = SIXTY.map(([c, t]) => Math.max(...all.map(([x, y]) => (x - cx) * c + (y - cy) * t))), even = reach.map((_, i) => Array.from({ length: 13 }, (_, j) => reach[(i + j + 54) % 60]).reduce((t, v) => t + v) / 13), off = Math.max(...reach.map((v, i) => v - even[i])) + 4 * u;
    const line = even.map((v, i) => { const [c, t] = SIXTY[i], d = (even[(i + 1) % 60] - even[(i + 59) % 60]) / (2 * TURN); return [(v + off) * c - d * t, (v + off) * t + d * c]; }), ys = line.map(p => p[1]), up = Math.min(1, (cy - 1.5 * u) / -Math.min(...ys)), down = Math.min(1, (H - 4 * u - cy) / Math.max(...ys));
    ring.setAttribute('d', round(line.map(([x, y]) => [clamp(cx + x, 1.5 * u, W - 1.5 * u), cy + y * (y < 0 ? up : down)]))); // flatter where the title or the row above is near
  };
  const g = svgEl('svg', { class: 'fs-isle', width: W, height: H, 'aria-hidden': 'true' }), far = clamp(w.progress || 0, 0, 1), dx = (r() - .5) * rx * .3, dy = (r() - .5) * ry * .3;
  const from = r() * 6.28, islets = Array.from({ length: more }, (_, i) => { const a = from + i * (.55 + r() * .75), k = 1.42 + r() * .3, s = ry * (.1 + r() * .13); return [cx + Math.cos(a) * rx * k, cy + Math.sin(a) * ry * k, s * (1.1 + r() * .7), s, r() * 180]; });
  const blob = (cls, grow) => islets.map(([x, y, a, b, t]) => svgEl('ellipse', { class: cls, cx: f1(x), cy: f1(y), rx: f1(a + grow), ry: f1(b + grow), transform: `rotate(${f1(t)} ${f1(x)} ${f1(y)})` }));
  const high = 1 + clamp(Math.round((w.pages || 260) / 190), 1, 4), hills = Array.from({ length: high }, (_, i) => { const q = (i + 1) / (high + .4); return svgEl('path', { class: 'hill', d: edge(1 - q * .86, .8, dx * q * 1.6, dy * q * 1.6) }); });
  g.append(...blob('sh1', 7 * u), svgEl('path', { class: 'sh1', d: edge(1.5, .55) }), ...blob('sh2', 3.4 * u), svgEl('path', { class: 'sh2', d: edge(1.24, .8) }), ...blob('land islet', 0), svgEl('path', { class: 'land', d: shore }), ...(w.offered ? [] : hills), ring, svgEl('path', { class: 'coast pecked', d: shore }));
  if (far) g.append(svgEl('path', { class: 'coast', d: shore, pathLength: 100, 'stroke-dasharray': far >= .99 ? 'none' : far * 100 + ' 100' }));
  g.append(...sounds.map(({ x, y, s }) => svgEl('circle', { class: 'sound', cx: f1(x), cy: f1(y), r: f1(s) })));
  return g;
}

const morning = () => Promise.all([import('./morning.js'), document.fonts.load('600 100px "STIX Two Text"', '0123456789')]).then(([m]) => m);

/** Where the last row of islands leaves a square free stands the rose, and its bearings run out over the sheet. */
function rose(el, books, { u, width }) {
  const stage = el.querySelector('.st-stage'), row = [...stage.querySelectorAll('.st-row')].at(-1); if (stage.querySelector('.fs-rose')) return;
  const last = books.filter(s => !row || s.el.parentNode === row).sort((a, b) => a.b.x - b.b.x); if (!last.length) return;
  const { b, el: end } = last.at(-1), step = last.length > 1 ? b.x - last.at(-2).b.x : b.w + 20 * u, free = Math.floor((width - b.x - b.w + 1) / step); if (free < 1) return;
  const side = parseFloat(getComputedStyle(el).paddingLeft), W = width + 2 * side, cx = side + b.x + b.w / 2 + step * Math.ceil(free / 2), y = (row ? row.offsetTop : 0) + new DOMMatrix(end.style.transform).m42 + b.w * .31, top = Math.max(0, y - 900 * u), cy = y - top, H = Math.min(stage.offsetHeight - top, cy + 900 * u), R = Math.min(b.w * .27, 110 * u);
  const s = svgEl('svg', { class: 'fs-rose st-behind', 'aria-hidden': 'true', width: W, height: H, style: `left:${-side}px;top:${top}px` }), to = (deg, d) => polar(cx, cy, d, deg).map(f1).join(' ');
  const rays = odd => Array.from({ length: 16 }, (_, i) => { const deg = (i * 2 + odd) * 11.25; return `M${to(deg, R * 1.12)}L${to(deg, W)}`; }).join('');
  const point = (deg, long, wide) => [1, -1].map(k => svgEl('path', { class: k > 0 ? 'dark' : 'light', d: `M${f1(cx)} ${f1(cy)}L${to(deg + k * 45, wide)}L${to(deg, long)}Z` }));
  s.innerHTML = `<radialGradient id="fs-far" gradientUnits="userSpaceOnUse" cx="${f1(cx)}" cy="${f1(cy)}" r="${f1(W * .85)}"><stop stop-color="currentColor" stop-opacity=".34"/><stop offset="1" stop-color="currentColor" stop-opacity="0"/></radialGradient>`;
  s.append(svgEl('path', { class: 'ray', d: rays(0) }), svgEl('path', { class: 'ray half', d: rays(1) }), ...[1, .9, .54].map((k, i) => svgEl('circle', { class: i ? 'turn' : 'turn face', cx: f1(cx), cy: f1(cy), r: f1(R * k) })),
    svgEl('path', { class: 'turn', d: Array.from({ length: 72 }, (_, i) => `M${to(i * 5, R)}L${to(i * 5, R * (i % 9 ? .95 : .9))}`).join('') }), ...[45, 135, 225, 315].flatMap(d => point(d, R * .7, R * .13)), ...[90, 180, 270, 0].flatMap(d => point(d, R * (d ? .88 : 1.18), R * .16)));
  stage.prepend(s);
}

/** The minutes of the frame, eight to a degree of about 112px: a whole number of degrees between two corners, every line on a pixel of its own. */
function minutes(frame) {
  const svg = svgEl('svg', { class: 'fs-minutes', 'aria-hidden': 'true' }), path = svgEl('path'); svg.append(path); frame.prepend(svg);
  new ResizeObserver(() => {
    const W = frame.clientWidth, H = frame.clientHeight; let d = '';
    for (const [long, box] of [[W, (x, w, y, h) => `M${x} ${y}h${w}v${h}h${-w}Z` + `M${x} ${H - y - h}h${w}v${h}h${-w}Z`], [H, (y, h, x, w) => `M${x} ${y}h${w}v${h}h${-w}Z` + `M${W - x - w} ${y}h${w}v${h}h${-w}Z`]]) {
      const n = Math.max(1, Math.round((long - 19) / 112)) * 8, at = i => 9 + Math.round((long - 19) * i / n);
      for (let i = 1; i < n; i++) d += box(at(i), 1, 0, 9) + (i % 8 === 2 ? box(at(i), at(i + 4) - at(i), 3, 3) : '');
    }
    path.setAttribute('d', d);
  }).observe(frame);
}

kit.registerTheme({
  id: 'fairsheet',
  name: 'Fair Sheet',
  short: 'Fair Sheet',
  origin: '08-chart',
  tagline: 'Admiralty neat line, shoal washes and magenta reports.',
  conditions: ['day', 'night'],
  conditionNames: { day: 'day chart', night: 'night chart' },
  epithets: {
    library: 'Index',
    reader: 'Plan',
    studio: 'Fair sheet',
    'human-memory': 'Leadline',
    discovery: 'Notices',
    graph: 'Chart',
  },
  swatch: { ground: '#E6E2D0', leaf: '#F3F1E2', ink: '#17212B', accent: '#256278', chips: ['#F3F1E2', '#A9D5E2', '#A62F6E'] },
  graph: 'planet',
  outlines: true,
  reading: 'The book is set in upright STIX Two Text on flat open water. Your notes stand on the right in firm graphite Alegreya with continuous pencil underlines. Agents speak on the left in Admiralty magenta behind broken rules and distinct beacons — pecked for Claude Code (IBM Plex Sans), dotted for Codex (Commit Mono), dash-dot for Antigravity (Bricolage Grotesque); a dotted danger ring marks an inference.',

  slots: {
    nothing: kit.later(() => import('./nothing.js').then((m) => m.nothing)),
    month: kit.later(() => import('./month.js').then((m) => m.month)),
    strand: kit.later(() => import('./strand.js').then((m) => m.strand)),
    // ── Library: an archipelago. A book is an island, larger for a longer one; its coast is drawn as far as you have read
    //    and pecked where you have not been, and the soundings off it are your notes. One nobody knows is only guessed at.
    shelf(el, ctx) {
      kit.grid(el, ctx, {
        spine: { font: 'italic 400 "STIX Two Text"' },
        least: 136, most: 720, across: 12, down: 8, tall: w => w * .62 + 66,
        title: w => ({ wide: w - 8, high: 46, leading: 1.16, lines: 2 }),
        draw(w, b, { u, size, name: nameOf }) {
          const name = nameOf(w), H = b.w * .62, mine = w.id.startsWith('ms-');
          return [island(kit.asYours(w), b.w, H, u),
            kit.h('span', { class: 'fs-title', style: { fontSize: size(w) + 'px' } }, name), kit.h('span', { class: 'fs-author' }, mine ? '' : (w.authorSort || w.author || '').split(',')[0])];
        },
        lit: (books, look, chosen) => { books.find(s => s.w.id === chosen)?.el.querySelector('.fs-isle')?._chosen(); if (!ctx.plate && !ctx.alone) rose(el, books, look); },
      });
    },

    // ── Ornament: Admiralty double neat line & outer-flank coastal washes ──
    ornament(el, ctx) {
      if (ctx.surface === 'graph') return;
      const frame = document.createElement('div');
      frame.className = 'fs-neatline'; minutes(frame);
      if (ctx.surface === 'reader' || ctx.surface === 'studio') frame.append(coastSvg('left'), coastSvg('right'));
      el.append(frame);
    },
  },
});
