/* Zwischenraum — theme manifest, graph registration, and slots. Ported from design/directions/03-atlas. */
import * as kit from '../../js/theme-kit.js';

const lum = hex => { const n = parseInt((hex || '#777').slice(1), 16); return ((n >> 16 & 255) * .299 + (n >> 8 & 255) * .587 + (n & 255) * .114) / 255; };
// Gelatin-silver tonal curve: preserves light/dark variation while keeping mid-greys clear of the <4.5:1 contrast dead zone.
const grey = (hex, night) => {
  const l = lum(hex);
  if (night) { const v = Math.round(34 + l * 58); return `rgb(${v},${v - 2},${v - 6})`; } // by night every binding is dark enough for light lettering
  const v = l < .45 ? Math.round(38 + (l / .45) * 58) : Math.round(166 + ((l - .45) / .55) * 62);
  return `rgb(${v},${v - 3},${v - 8})`;
};

// Tafel A ("The wall", 03-atlas): open fitted to the shell's graph stage with no 150 px HUD void and
// crisp, wrapped board titles. Bounds of the deterministic n=5000 constellation wall: 1470 x 926.4.
kit.registerTheme({
  id: 'zwischenraum', name: 'Zwischenraum', origin: '03-atlas',
  tagline: 'Black panels and pinned photographs; what stands next to what is the thought.',
  conditions: ['day', 'night'], conditionNames: { day: 'lamp', night: 'night' },
  epithets: { library: 'Tafel B', reader: 'Tisch T¹', studio: 'Tisch T²', 'human-memory': 'Tafel C', graph: 'Tafel A' },
  outlines: true,
  swatch: { ground: '#0e0e0d', leaf: '#ebe5d6', ink: '#1e1c19', accent: '#c9432a', chips: ['#0e0e0d', '#ebe5d6', '#c9432a'] },
  graph: 'murmuration',
  reading: 'The book and your memory are lit prints on black cloth; your notes are graphite on the same leaf, and chinagraph red is yours alone. Agents speak on negative film with notch codes cut in the top edge: Claude Code with one V-notch (selenium, Spectral), Codex with two square notches (cyan, Commit Mono), Antigravity with three round notches (gold, Bricolage Grotesque). A dashed film edge is an inference. On the shelf, each print is a run in the order you chose.',
  // Beside a folder of notes hangs what is in it (wall.js).
  decorate(main) {
    const { surface, arg } = kit.state.route || {}, page = main.querySelector('.nts');
    if (page?.matches('.days')) import('./cuttings.js').then((m) => m.cuttings(page), (e) => console.error('cuttings', e));
    if (page && surface === 'human-memory' && /^f\//.test(arg || '')) import('./wall.js').then((m) => page.isConnected && m.wall(page, arg.slice(2).split('/').map(decodeURIComponent).join('/')), (e) => console.error('wall', e));
  },
  slots: {
    bar: kit.later(() => import('./bar.js').then((m) => m.bar)),
    nothing: kit.later(() => import('./nothing.js').then((m) => m.nothing)),
    month: kit.later(() => import('./month.js').then((m) => m.month)),
    day: kit.later(() => Promise.all([import('./number.js'), document.fonts.load('100px "Instrument Serif"', '0123456789')]).then(([m]) => m.day)),
    opening: kit.later(() => import('./opening.js').then((m) => m.opening)),
    strand: kit.later(() => import('./strand.js').then((m) => m.strand)),
    here: kit.later(() => import('./strand.js').then((m) => m.here)),
    // Tafel B: every run of books is a photograph pinned to the cloth, with a typed caption.
    shelf(el, ctx) {
      // Beside its details a book is no taller than the room they leave it, or its photograph would lie on them in a large window.
      const air = ctx.alone ? Math.max(64, ctx.room().row / kit.scale - 517) : 64;
      kit.stand(el, ctx, {
        spine: { font: '500 "IBM Plex Sans"', track: .02 }, cover: { font: '400 "Instrument Serif"' }, air, apart: 48,
        dress(book, w, b, { u }) {
          if (kit.unknown(w)) return;
          const night = kit.state.light === 'night', yours = w.id.startsWith('ms-');
          const cloth = yours ? null : kit.bookCloth(w, { night, theme: 'zwischenraum' });
          const fallbackHex = kit.hasPicture(w) && w.coverEdgeColor === null ? (w.arrivalSpineColor || '#777777') : (w.spineColor || '#777777');
          const ground = cloth ? cloth.bg : grey(fallbackHex, night);
          book.style.background = yours ? '' : ground;
          if (cloth) book.style.color = cloth.ink;
          book.classList.toggle('dark', !yours && (cloth ? cloth.lightInk : (night || lum(fallbackHex) < .45)));
          // A book without a picture wears a photograph of the night: a star's trail for every few of its pages (trails.js).
          if (b.face && !yours && !w.offered && !kit.hasPicture(w)) { const c = kit.h('canvas', { class: 'z-trails', 'aria-hidden': 'true' }); book.prepend(c); import('./trails.js').then((m) => requestAnimationFrame(() => { const name = book.isConnected && book.querySelector('.st-title'); if (name) m.trails(c, w, b, { u, dark: book.classList.contains('dark'), ground, clear: name.offsetTop + name.offsetHeight, low: book.querySelector('.st-author')?.offsetTop }); }), (e) => console.error('trails', e)); }
        },
        row(at, { u, floor, top, runs, small, width, paired }) {
          if (ctx.plate) return; // one book on the morning page is a print by itself: theme.css
          const rim = (small ? 7 : 10) * u, room = Math.max(small ? 6 : 26, Math.min(ctx.above || 0, small ? 36 : 99)) * u, side = 17 * u; // as far out as the shelf is set in: theme.css
          // One run is one photograph as wide as the page when its books fill the row; short trailing runs stay framed snugly around their own books.
          for (const r of runs) { const wide = !paired && !ctx.alone && runs.length === 1 && (r.end - r.x) >= width * .72 ? Math.max(r.end, width) : r.end; at.append(kit.h('div', { class: 'z-photo', style: { left: r.x - side + 'px', width: wide - r.x + 2 * side + 'px', top: top - room - rim + 'px', height: floor - top + room + 2 * rim + 'px', borderWidth: rim + 'px' } }, kit.h('i', { class: 'z-pin' }))); }
        },
      });
    },
    // The room: a lamp's falloff on the cloth and a little grain. Never under the leaf.
    ornament(el, ctx) {
      if (ctx.surface === 'graph') return;
      // Beside what you threw away is the wall it hung on (bare.js). The room is drawn after the place that stands in it.
      const trash = kit.state.route?.arg === 'trash' && ctx.surface === 'human-memory' && document.querySelector('#main .nts');
      if (trash) import('./bare.js').then((m) => trash.isConnected && m.bare(trash), (e) => console.error('bare', e));
      const d = document.createElement('div'); d.className = 'z-lamp'; el.append(d);
    },
    // The leaf: the print the book lies on, spanning the text and your margin, pinned.
    furniture(el, ctx) {
      const P = ctx.page; if (!P) return;
      const z = parseFloat(getComputedStyle(P.body).zoom) || 1;
      const pageR = P.page.getBoundingClientRect(), colR = P.col.getBoundingClientRect(), rightR = P.right.getBoundingClientRect(), bodyR = P.body.getBoundingClientRect();
      const leaf = document.createElement('div'); leaf.className = 'z-leaf';
      // the leaf lies wholly on the table and follows .reading-body's zoomed height at 1920 and 2560
      const k = kit.scale, L = Math.max(10, P.left.getBoundingClientRect().right - pageR.left + Math.round((P.page.classList.contains('narrow') ? 2 : 13) * k));
      const R = Math.min(pageR.width - (ctx.surface === 'studio' ? 20 : 10), (rightR.width ? rightR.right + 28 * k : colR.right + 48 * k) - pageR.left); // without a margin it ends as far from the text as it begins
      let T = (ctx.surface === 'studio' ? 0 : bodyR.top - pageR.top) + Math.round(22 * z);   // in the Studio the words move and the sheet stays, wherever they were when it was drawn
      let H = Math.ceil(bodyR.height + 30 * z);
      // In a book the title of a chapter is thrown on the cloth (opening.js): the sheet begins with the text.
      const text = ctx.surface === 'reader' && !P.page.classList.contains('turned') && P.col.querySelector(':scope > .text-head + *'); if (text) { const down = text.getBoundingClientRect().top - pageR.top - 46 * z - T; if (down > 0) { T += down; H -= down; } }
      Object.assign(leaf.style, { left: L + 'px', width: (R - L) + 'px', top: T + 'px', height: H + 'px' });
      el.append(leaf); P.page.style.setProperty('--z-l', L + 'px'); P.page.style.setProperty('--z-t', T + 'px'); P.page.style.setProperty('--z-b', Math.max(0, Math.floor(T + H - (bodyR.bottom - pageR.top))) + 'px'); P.page.style.setProperty('--z-w', R - L + 'px');
      for (const x of [L + 13 * k, R - 18 * k]) { const p = document.createElement('i'); p.className = 'z-tack'; p.style.left = x + 'px'; p.style.top = T + 13 * k + 'px'; el.append(p); }
    },
  },
});

// Under the chapters of a book lie their strips of film (strip.js): fetched when its contents are opened for the first time, or are open when this theme is put on.
const strips = (panel) => { if (panel && kit.state.theme === 'zwischenraum') import('./strip.js').then((m) => m.strip(panel), (e) => console.error('strip', e)); };
document.addEventListener('focusin', (e) => { if (e.target.matches?.('.pp-find')) strips(e.target.closest('.reading-host > .page-panel')); });
new MutationObserver(() => strips(document.querySelector('.reading-host > .page-panel:not([hidden])'))).observe(document.documentElement, { attributeFilter: ['data-theme'] });
