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
const hash = s => {
  let h = 2166136261;
  s = String(s || '');
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); }
  return (h >>> 0);
};
// Admiralty chart binding cloths: distinct hydrographic tones with >= 6:1 ink contrast day & night
const BIND_DAY = [
  { bg: '#1B3A4B', ink: '#F3F1E2', trim: '#A9D5E2' }, // deep sounding navy
  { bg: '#255A6B', ink: '#F3F1E2', trim: '#EDCF86' }, // Admiralty teal
  { bg: '#D9CFAF', ink: '#17212B', trim: '#256278' }, // chart vellum
  { bg: '#C9D9DC', ink: '#17212B', trim: '#256278' }, // shoal linen
  { bg: '#374854', ink: '#F3F1E2', trim: '#D8A21E' }, // harbour slate
  { bg: '#4E5B48', ink: '#F3F1E2', trim: '#EDCF86' }, // drying-bank olive
];
const BIND_NIGHT = [
  { bg: '#183444', ink: '#E6E1CF', trim: '#7CC0D6' },
  { bg: '#1F4B5A', ink: '#E8E4D3', trim: '#D8B970' },
  { bg: '#3A3A32', ink: '#EAE5D4', trim: '#7CC0D6' },
  { bg: '#233A42', ink: '#E6E2D2', trim: '#7CC0D6' },
  { bg: '#2B3A45', ink: '#E6E2D2', trim: '#D8B970' },
  { bg: '#2E3D31', ink: '#E6E2D2', trim: '#D8B970' },
];
const BIND_MS = { day: { bg: '#6F244D', ink: '#F8F2F5', trim: '#EDCF86' }, night: { bg: '#5B1E3F', ink: '#F5EAF0', trim: '#E580B8' } };
const bindOf = (w, night) => (String(w.id || '').startsWith('ms-') ? BIND_MS[night ? 'night' : 'day'] : (night ? BIND_NIGHT : BIND_DAY)[hash(w.kind || w.id) % BIND_DAY.length]);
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
    graph: 'Chart',
  },
  swatch: { ground: '#E6E2D0', leaf: '#F3F1E2', ink: '#17212B', accent: '#256278', chips: ['#F3F1E2', '#A9D5E2', '#A62F6E'] },
  graph: 'planet',
  outlines: true,
  reading: 'The book is set in upright STIX Two Text on flat open water. Your notes stand on the right in firm graphite Alegreya with continuous pencil underlines. Agents speak on the left in Admiralty magenta behind broken rules and distinct beacons — pecked for Claude Code (IBM Plex Sans), dotted for Codex (Commit Mono), dash-dot for Antigravity (Bricolage Grotesque); a dotted danger ring marks an inference.',

  slots: {
    bar: kit.later(() => import('./bar.js').then((m) => m.bar)),
    nothing: kit.later(() => import('./nothing.js').then((m) => m.nothing)),
    month: kit.later(() => import('./month.js').then((m) => m.month)),
    day: kit.later(() => Promise.all([import('./number.js'), document.fonts.load('600 100px "STIX Two Text"', '0123456789')]).then(([m]) => m.day)),
    opening: kit.later(() => import('./opening.js').then((m) => m.opening)),
    strand: kit.later(() => import('./strand.js').then((m) => m.strand)),
    here: kit.later(() => import('./strand.js').then((m) => m.here)),
    // ── Library: Admiralty chart-bound volumes standing on a graduated shelf line.
    shelf(el, ctx) {
      const { h } = kit, far = w => Math.max(0, Math.min(1, w.progress || 0));
      kit.stand(el, ctx, {
        spine: { font: '500 "STIX Two Text"' }, cover: { font: 'italic 400 "STIX Two Text"' }, air: 60,
        dress(book, w, b, { night }) {
          if (kit.unknown(w)) return;
          const pal = bindOf(w, night);
          book.style.setProperty('--fs-bg', pal.bg);
          book.style.setProperty('--fs-ink', pal.ink);
          book.style.setProperty('--fs-trim', pal.trim);
          if (!w.offered) { book.style.backgroundColor = pal.bg; book.style.color = pal.ink; }
          const own = b.face && kit.hasPicture(w);
          if (!own) {
            book.prepend(h('i', { class: 'fs-band-top', 'aria-hidden': 'true' }), h('i', { class: 'fs-band-bot', 'aria-hidden': 'true' }));
            if (b.face) book.prepend(h('i', { class: 'fs-neat-cover', 'aria-hidden': 'true' }));
          }
          if (far(w) > 0) book.append(h('i', { class: 'fs-far', 'aria-hidden': 'true', style: { width: Math.round(far(w) * 100) + '%' } }));
          if (/reading/i.test(w.status || '')) book.append(h('i', { class: 'fs-now', 'aria-hidden': 'true' }));
        },
        row: (at, { floor }) => { if (!ctx.plate && !ctx.alone) at.append(h('i', { class: 'fs-shelf-rule', style: { top: floor + 'px' } })); },
      });
    },

    // ── Reader and Studio: every chapter in the list of contents has its coastal view (views.js), once there is a page to open it from.
    furniture(el) { import('./views.js').then(m => m.watch(el.closest('#main') || document), () => {}); },

    // ── Ornament: Admiralty double neat line & outer-flank coastal washes ──
    ornament(el, ctx) {
      if (ctx.surface === 'graph') return;
      const frame = document.createElement('div');
      frame.className = 'fs-neatline'; minutes(frame);
      if (ctx.surface === 'reader' || ctx.surface === 'studio') frame.append(coastSvg('left'), coastSvg('right'));
      el.append(frame);
    },
  },
  // The days you wrote on lie beside your notes as a coast (days.js).
  decorate(main, ctx) { if (ctx.surface === 'human-memory') import('./days.js').then(m => m.watch(main), () => {}); },
});
