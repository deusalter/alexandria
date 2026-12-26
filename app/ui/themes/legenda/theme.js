/* Legenda — theme manifest, graph registration, and slots. Ported from design/directions/06-codex. */
import * as kit from '../../js/theme-kit.js';
import { H, skin, W } from './skins.js';

const NS = 'http://www.w3.org/2000/svg';

// Bestiary draws its field titles and Latin captions onto a 2D canvas in italic Bodoni Moda;
// size-adjust shrinks those glyphs so neighbouring labels and figures clear each other.

const svgEl = (tag, attrs) => {
  const e = document.createElementNS(NS, tag);
  if (attrs) for (const k in attrs) e.setAttribute(k, attrs[k]);
  return e;
};

const GENERA = [
  { id: 'novel', latin: 'Piscis fabularis', col: 'var(--lg-tomato)', over: '--lg-yolk', kinds: ['novel'] },
  { id: 'verse', latin: 'Vermis versificus', col: 'var(--lg-cerulean)', over: '--lg-lilac', kinds: ['poetry', 'drama', 'scripture'] },
  { id: 'essay', latin: 'Concha epistolaris', col: 'var(--lg-yolk-deep)', over: '--lg-yolk', kinds: ['essays', 'criticism', 'letters', 'journal'] },
  { id: 'phil', latin: 'Nux dubitans', col: 'var(--lg-lilac)', over: '--lg-cerulean', kinds: ['philosophy', 'theology'] },
  { id: 'nat', latin: 'Scarabaeus annotatus', col: 'var(--lg-leaf)', over: '--lg-yolk', kinds: ['natural history', 'travel'] },
  { id: 'chart', latin: 'Raia cartographica', col: 'var(--lg-sepia)', over: '--lg-yolk', kinds: ['history of science', 'cartography', 'reference', 'archive'] },
  { id: 'mem', latin: 'Nautilus memoriae', col: 'var(--lg-pink)', over: '--lg-tomato', kinds: ['memory arts', 'art'] },
];
const MS_GENUS = { id: 'ms', latin: 'Folio proprium', col: 'var(--p-you)', over: '--lg-cerulean' };
// A book of no known kind draws a beast by its name.
const genusOf = w => w.id.startsWith('ms-') ? MS_GENUS : (GENERA.find(g => g.kinds.includes(w.kind)) || GENERA[hashStr(w.id) % GENERA.length]);

function hashStr(s) {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  return h >>> 0;
}

// Pencil does not stop on a line: each stroke ends where the hand lifted.
const ragged = seed => { let top = ''; for (let i = 0; i <= 8; i++) top += `${i * 12.5}% ${((seed >> i) & 7) * .9 + (i % 2) * 5}px,`; return `polygon(${top} 100% 100%, 0 100%)`; };

// Deterministic inline SVG specimen for Corpus Libri, coloured left-to-right strictly to progress.
function specimenSVG(w, g, dyed) {
  const prog = Math.max(0, Math.min(1, w.progress || 0));
  const seed = hashStr(w.id || 'w');
  const cid = 'lg-clip-' + (seed % 999999);
  const pid = 'lg-hatch-' + (seed % 999999);
  const s = svgEl('svg', { viewBox: '0 0 220 132', 'aria-hidden': 'true' });
  const defs = svgEl('defs');

  // The pencil of its kind, laid finer
  const pat = svgEl('pattern', { id: pid, width: W / 2, height: H / 2, patternUnits: 'userSpaceOnUse' }), wax = svgEl('image', { width: W / 2, height: H / 2 });
  pat.append(wax); dyed(s => wax.setAttribute('href', s.pencil.slice(4, -1)));
  defs.append(pat);

  // Clip path up to progress along horizontal specimen axis (x = 18..202)
  const cp = svgEl('clipPath', { id: cid });
  cp.append(svgEl('rect', { x: '0', y: '0', width: String(Math.round(18 + 184 * Math.max(0, Math.min(1, prog)))), height: '132' }));
  defs.append(cp);
  s.append(defs);

  const fillGrp = svgEl('g', { 'clip-path': `url(#${cid})` });
  const lineGrp = svgEl('g', { fill: 'none', stroke: 'var(--ink-soft)', 'stroke-width': '1.25', 'stroke-linecap': 'round', 'stroke-linejoin': 'round' });
  const blueGrp = svgEl('g', { fill: 'none', stroke: 'var(--p-you)', 'stroke-width': '1.2', 'stroke-linecap': 'round' });

  const addShape = (tag, attrs) => {
    fillGrp.append(svgEl(tag, Object.assign({}, attrs, { fill: `url(#${pid})`, stroke: 'none' })));
    lineGrp.append(svgEl(tag, Object.assign({}, attrs, { fill: 'none' })));
  };

  const figs = Math.min(6, (w.motifs && w.motifs.length) || 3);
  const folds = Math.max(3, Math.min(8, Math.round((w.pages || 240) / 110)));

  if (g.id === 'novel') {
    // Piscis fabularis: folded-chart fish
    addShape('path', { d: 'M24,66 C48,30 124,26 168,62 L198,38 L192,66 L198,94 L168,70 C124,104 48,100 24,66 Z' });
    // Fold lines (pages)
    for (let i = 1; i <= folds; i++) {
      const x = 44 + (i / (folds + 1)) * 114;
      lineGrp.append(svgEl('line', { x1: x, y1: 42, x2: x, y2: 90, 'stroke-dasharray': i % 2 ? '3 2.5' : 'none', 'stroke-width': '0.8' }));
    }
    // Flank leaf window
    lineGrp.append(svgEl('ellipse', { cx: '112', cy: '66', rx: '16', ry: '12', fill: 'var(--leaf)', 'stroke-width': '1.1' }));
    for (let k = -8; k <= 8; k += 4) lineGrp.append(svgEl('line', { x1: 100, y1: 66 + k, x2: 124, y2: 66 + k, 'stroke-width': '0.65' }));
    // Dorsal / ventral motif fins
    for (let i = 0; i < figs; i++) {
      const fx = 62 + i * 16, top = i % 2 === 0;
      const y0 = top ? 38 : 94, y1 = top ? 20 : 112;
      addShape('polygon', { points: `${fx},${y0} ${fx + 10},${y0} ${fx + 14},${y1}` });
    }
    // Eye
    lineGrp.append(svgEl('circle', { cx: '42', cy: '64', r: '4.5', fill: 'var(--leaf)' }));
    lineGrp.append(svgEl('circle', { cx: '43', cy: '64', r: '1.8', fill: 'var(--ink)' }));
    // Blue conservator stitches for carried notes
    const ns = Math.min(7, Math.ceil((w.annotationCount || 0) / 35));
    for (let i = 0; i < ns; i++) {
      const sx = 58 + i * 14, sy = 44 + (i % 2) * 3;
      blueGrp.append(svgEl('path', { d: `M${sx - 2.5},${sy - 2.5} L${sx + 2.5},${sy + 2.5} M${sx - 2.5},${sy + 2.5} L${sx + 2.5},${sy - 2.5}` }));
    }
  } else if (g.id === 'verse') {
    // Vermis versificus: segmented stanza worm
    const segs = Math.max(6, Math.min(10, folds + 3));
    for (let i = 0; i < segs; i++) {
      const cx = 34 + i * (152 / (segs - 1));
      const cy = 66 + Math.sin(i * 0.9 + (seed % 5)) * 11;
      const rx = i === 0 ? 13 : 11, ry = i === 0 ? 15 : 13 - (i * 0.4);
      addShape('ellipse', { cx: cx.toFixed(1), cy: cy.toFixed(1), rx: rx.toFixed(1), ry: ry.toFixed(1) });
    }
    lineGrp.append(svgEl('circle', { cx: '31', cy: '63', r: '2.2', fill: 'var(--ink)' }));
    for (let i = 0; i < Math.min(5, figs); i++) {
      const bx = 56 + i * 26;
      blueGrp.append(svgEl('line', { x1: bx, y1: 42, x2: bx + 4, y2: 30 }));
    }
  } else if (g.id === 'essay') {
    // Concha epistolaris: ribbed fan shell
    addShape('path', { d: 'M110,104 L34,54 C52,22 168,22 186,54 Z' });
    for (let i = -3; i <= 3; i++) {
      const ang = -Math.PI / 2 + i * 0.24;
      lineGrp.append(svgEl('line', { x1: '110', y1: '104', x2: (110 + Math.cos(ang) * 76).toFixed(1), y2: (104 + Math.sin(ang) * 72).toFixed(1), 'stroke-width': '0.85' }));
    }
    blueGrp.append(svgEl('path', { d: 'M86,104 Q110,94 134,104' }));
  } else if (g.id === 'phil') {
    // Nux dubitans: sectioned nut with sprout
    addShape('ellipse', { cx: '104', cy: '72', rx: '62', ry: '36' });
    lineGrp.append(svgEl('ellipse', { cx: '104', cy: '72', rx: '40', ry: '21', fill: 'var(--leaf)', 'stroke-width': '1' }));
    lineGrp.append(svgEl('line', { x1: '64', y1: '72', x2: '144', y2: '72', 'stroke-dasharray': '2.5 2.5' }));
    blueGrp.append(svgEl('path', { d: 'M104,51 C106,32 122,22 138,24 C126,34 114,42 104,51' }));
  } else if (g.id === 'nat') {
    // Scarabaeus annotatus: botanical beetle
    addShape('ellipse', { cx: '110', cy: '66', rx: '54', ry: '32' });
    lineGrp.append(svgEl('line', { x1: '78', y1: '36', x2: '78', y2: '96' }));
    lineGrp.append(svgEl('line', { x1: '78', y1: '66', x2: '164', y2: '66' }));
    for (let i = 0; i < 3; i++) {
      const lx = 86 + i * 24;
      lineGrp.append(svgEl('path', { d: `M${lx},36 L${lx - 8},20 M${lx},96 L${lx - 8},112` }));
    }
    blueGrp.append(svgEl('circle', { cx: '66', cy: '58', r: '2.5' }), svgEl('circle', { cx: '66', cy: '74', r: '2.5' }));
  } else if (g.id === 'chart') {
    // Raia cartographica: folded diamond ray + graduated scale tail
    addShape('polygon', { points: '34,66 96,24 146,66 96,108' });
    lineGrp.append(svgEl('line', { x1: '34', y1: '66', x2: '202', y2: '66' }));
    lineGrp.append(svgEl('line', { x1: '96', y1: '24', x2: '96', y2: '108', 'stroke-dasharray': '3 2.5' }));
    for (let x = 154; x <= 198; x += 11) blueGrp.append(svgEl('line', { x1: x, y1: 61, x2: x, y2: 71 }));
  } else if (g.id === 'mem') {
    // Nautilus memoriae: chambered spiral shell
    addShape('circle', { cx: '108', cy: '66', r: '42' });
    lineGrp.append(svgEl('path', { d: 'M108,66 m0,-6 a6,6 0 1,1 -6,6 a13,13 0 1,1 13,13 a24,24 0 1,1 -24,-24 a36,36 0 1,1 36,36' }));
    for (let i = 0; i < 6; i++) {
      const a = i * 1.04;
      blueGrp.append(svgEl('line', { x1: (108 + Math.cos(a) * 18).toFixed(1), y1: (66 + Math.sin(a) * 18).toFixed(1), x2: (108 + Math.cos(a) * 38).toFixed(1), y2: (66 + Math.sin(a) * 38).toFixed(1) }));
    }
  } else {
    // Folio proprium: your manuscript sheet with a blue bar for each chapter
    addShape('rect', { x: '46', y: '18', width: '128', height: '96' });
    const chs = (w.chapters && w.chapters.length) || 8;
    for (let i = 0; i < Math.min(9, chs); i++) {
      const y = 30 + i * 9;
      const len = 36 + (((seed >>> i) % 5) * 14);
      blueGrp.append(svgEl('line', { x1: '62', y1: y, x2: String(62 + len), y2: y, 'stroke-width': i % 3 === 0 ? '2.6' : '1.3' }));
    }
  }

  s.append(fillGrp, lineGrp, blueGrp);
  return s;
}

// A short note is in the hand throughout, a long one in italic throughout: one note, one hand.
// Zeyada has the letters of western Europe and no others, so a note in any other script is in italic too.
const HAND = 160;
// Says whether that changed.
function inHand(el) {
  const t = el.textContent.trim(), was = el.classList.contains('lg-hand');
  return was !== el.classList.toggle('lg-hand', t.length > 0 && t.length <= HAND && /^[\s\x20-\x7E\u00A1-\u00FF\u2013\u2014\u2018\u2019\u201C\u201D\u2026]*$/.test(t));
}
// While you write it too: it begins in the hand, and goes over to italic with the letter that makes it long.
document.addEventListener('input', e => { if (e.target.matches?.('.note .nt') && kit.state.theme === 'legenda') inHand(e.target); }, true);

const morning = () => Promise.all([import('./morning.js'), document.fonts.load('800 100px "Bodoni Moda"', '0123456789')]).then(([m]) => m);
kit.registerTheme({
  id: 'legenda',
  name: 'Legenda',
  short: 'Legenda',
  origin: '06-codex',
  tagline: 'Coloured-pencil plates, wet blue ink and asemic sigla.',
  conditions: ['day', 'night'],
  conditionNames: { day: 'salt pan', night: 'night lamp' },
  epithets: {
    library: 'Corpus Libri',
    reader: 'Reading',
    studio: 'Book III',
    'human-memory': 'Book IV',
    discovery: 'Plates',
    graph: 'Bestiary',
  },
  swatch: { ground: '#F3F3EE', leaf: '#F3F3EE', ink: '#24232B', accent: '#2438C8', chips: ['#F3F3EE', '#2438C8', '#CF2F72'] },
  outlines: true,
  graph: 'cloisonne',
  reading: 'The book is set in Junicode on salt-pan paper. Your notes stand on the right in wet Admiralty blue ink, a short one in Zeyada and a long one in Alegreya italic; yellow pencil marks your highlights. Agents speak on the left as unboxed coloured-pencil slips with distinct ductus rules and asemic sigla (rose madder for Claude Code, viridian for Codex, cadmium orange for Antigravity); a dotted edge marks an inference. On the shelf, spines are scaled to each book’s height and thickness; each wears the skin of its beast in pen, and coloured pencil only as far up as you have read. The colour names the genus: tomato for novels, cerulean for verse, drama and scripture, yellow for essays, letters and journals, lilac for philosophy and theology, green for natural history and travel, sepia for charts, science and archive, and pink for memory arts and art. Each blue tick atop a spine stands for about forty of your notes; a yellow ribbon beneath the shelf marks a book with a full chapter openable to read.',

  slots: {
    nothing: kit.later(() => import('./nothing.js').then((m) => m.nothing)),
    day: kit.later(() => morning().then((m) => m.day)),
    strand: kit.later(() => import('./strand.js').then((m) => m.strand)),
    // Corpus Libri: every book wears the skin of its beast in pen, and coloured pencil as far up as you have read. The head of
    // each is coloured in any case: it says the kind. One that faces you shows the whole beast.
    shelf(el, ctx) {
      const { h } = kit, far = w => Math.max(0, Math.min(1, w.progress || 0));
      const worn = new Map(), dyed = (g, night, give) => skin(g.id, [g.col.slice(4, -1), g.over], night, give);
      const wear = (g, night) => {
        const now = night + ',' + kit.scale; if (worn.get(g.id) === now) return; worn.set(g.id, now); el.style.setProperty('--lg-tile', `${W * kit.scale}px ${H * kit.scale}px`);
        dyed(g, night, s => { if (worn.get(g.id) === now) for (const k of ['pen', 'pencil']) el.style.setProperty(`--lg-${k}-${g.id}`, s[k]); });
      };
      kit.stand(el, ctx, {
        spine: { font: '500 "Junicode"' }, cover: { font: 'italic 400 "Bodoni Moda"' }, air: 60,
        dress(book, w, b, { u, night }) {
          const g = genusOf(w), seed = hashStr(w.id), bare = kit.unknown(w); // of a book nobody knows yet, the pen says all there is
          wear(g, night);
          const own = b.face && kit.hasPicture(w), part = (name, side) => h('i', { class: name, style: { [side]: Math.round(far(w) * 100) + '%' } });
          for (const [k, v] of [['--genus', g.col], ['--pen', `var(--lg-pen-${g.id}, none)`], ['--pencil', `var(--lg-pencil-${g.id}, none)`], ['--at', `${seed % 60}px ${(seed >> 8) % 66}px`]]) book.style.setProperty(k, v);
          if (own) { if (far(w)) book.append(part('lg-far', 'width')); }
          else {
            const hatch = part('lg-hatch', 'height'); if (far(w) < 1) hatch.style.clipPath = ragged(seed);
            book.prepend(...(bare ? [] : [hatch, h('i', { class: 'lg-head' })]), ...(b.face ? [h('i', { class: 'lg-leaf' })] : []));
            if (!b.face && far(w)) book.append(part('lg-wash', 'height'));
            if (b.face && b.h > 260 * u) book.append(h('div', { class: 'lg-beast' }, specimenSVG(w, g, give => dyed(g, night, give))));
          }
          if (bare) return;
          const n = Math.min(5, Math.ceil((w.annotationCount || 0) / 40));
          if (n && !ctx.plate) book.append(h('span', { class: 'lg-tabs' }, ...Array.from({ length: n }, () => h('i'))));
          if (/reading/i.test(w.status || '')) book.append(h('i', { class: 'lg-ribbon' }));
        },
        // One book beside its details, or on the morning page, stands on nothing.
        row: (at, { floor }) => { if (!ctx.plate && !ctx.alone) at.append(h('i', { class: 'lg-line', style: { top: floor + 'px' } })); },
      });
    },

    // Silent open-leaf inner-gutter shadow and night-lamp vignette.
    ornament(el, ctx) {
      if (ctx.surface === 'graph') return;
      const shade = document.createElement('div');
      shade.className = 'lg-gutter-shade';
      el.append(shade);

      if (ctx.light === 'night') {
        const lamp = document.createElement('div');
        lamp.className = 'lg-night-lamp';
        el.append(lamp);
      }
    },

    // Reader & Studio furniture: open-leaf hairline rules, folio corner brackets, fathom glyph, and left blue-ink stem.
    furniture(el, ctx) {
      const P = ctx.page;
      if (!P || !P.col || !P.body) return;
      // The notes beside this page take their hand, whenever they came; one that grew or shrank by it is given its place again.
      const hands = () => { if ([...P.page.querySelectorAll('.note .nt')].filter(inHand).length) requestAnimationFrame(() => { const flow = P.flow || kit.state.page?.flow; if (flow) flow.settle(P); else P.lay?.(); }); };
      hands(); if (P.notes && !(P.notes instanceof Map)) P.onNotes = hands;
      const z = parseFloat(getComputedStyle(P.body).zoom) || 1;
      const pageR = P.page.getBoundingClientRect();
      const bodyR = P.body.getBoundingClientRect();
      const colR = P.col.getBoundingClientRect();
      const leftR = P.left.getBoundingClientRect();
      const rightR = P.right.getBoundingClientRect();

      const top = Math.max(24, bodyR.top - pageR.top + 8);
      // Turned, the text begins lower than its page and ends lower too: the rules go as far as it does.
      const hgt = Math.max(320, Math.round(P.page.classList.contains('turned') ? colR.bottom + 8 - pageR.top - top : bodyR.height - 20));
      const leftMarginL = leftR.left - pageR.left;
      const leftMarginR = leftR.right - pageR.left;
      const colL = colR.left - pageR.left;
      const colRi = colR.right - pageR.left;
      const rightMarginL = rightR.left - pageR.left;
      const rightMarginR = rightR.right - pageR.left;

      // Place the left hairline clear of paragraph numbers (.pn sits ~6..24px left of its paragraph, scaled by zoom). How far
      // out they stand is asked of the first one, which may be on a page that has been turned.
      const pn = P.col.querySelector('.pn'), beside = pn?.parentElement.getClientRects()[0];
      const pnLeft = beside ? colL + pn.getBoundingClientRect().left - beside.left - 5 : colL;
      const leftClearRight = Math.min(colL, pnLeft);
      const leftGap = leftClearRight - leftMarginR;
      const leftGutterX = leftGap >= 10 ? Math.round(leftMarginR + leftGap / 2) : null;
      const rightGutterX = (rightMarginL - colRi) >= 12 ? Math.round((colRi + rightMarginL) / 2) : null;

      // Open-leaf vertical hairline margin rules outside the text column and clear of paragraph numbers
      [leftGutterX, rightGutterX].forEach(x => {
        if (x == null) return;
        const r = document.createElement('div');
        r.className = 'lg-rule-v';
        Object.assign(r.style, { left: x + 'px', top: top + 'px', height: hgt + 'px' });
        el.append(r);
      });

      // Flat double-rule folio corner registration brackets outside the reading leaf (only when clear of margins)
      const frameL = leftMarginL - Math.round(18 * z);
      const frameR = rightMarginR + Math.round(18 * z);
      if (frameL >= 28 && frameR <= pageR.width - 14) {
        const corners = [
          ['tl', frameL, top - 12],
          ['tr', frameR - 16, top - 12],
          ['bl', frameL, top + hgt - 4],
          ['br', frameR - 16, top + hgt - 4],
        ];
        corners.forEach(([cls, x, y]) => {
          const b = document.createElement('div');
          b.className = 'lg-bracket ' + cls;
          Object.assign(b.style, { left: Math.round(x) + 'px', top: Math.round(y) + 'px' });
          el.append(b);
        });
      }

      // Fathom corner glyph (`┌`) in the left gutter beside the chapter's number (above paragraph numbers). A chapter without
      // one has none: beside a large name it looks like a letter gone astray. Nor has a page that comes after the number.
      // clear of the rule: beside the text where there is room, outside the rule where there is not
      const number = P.col.querySelector('.chap'), chap = number && (P.seen ? P.seen(number) : number.getBoundingClientRect());
      const near = colL - Math.round(26 * z), artX = leftGutterX == null || near > leftGutterX + 6 * z ? near : leftGutterX - Math.round(24 * z);
      if (chap && ctx.surface !== 'studio' && colL - Math.round(28 * z) > leftMarginR + 4) {
        const art = svgEl('svg', { class: 'lg-art-mark', width: String(Math.round(16 * z)), height: String(Math.round(38 * z)), viewBox: '0 0 16 38', fill: 'none', stroke: 'currentColor', 'stroke-width': '1.8', 'stroke-linecap': 'round' });
        art.append(svgEl('path', { d: 'M5 35V4M5 10L14 6' }));
        Object.assign(art.style, { left: artX + 'px', top: Math.round(chap.top - pageR.top - 6 * z) + 'px' });
        el.append(art);
      }

      // Left Admiralty-blue ink progress stem tracking ctx.page.onProgress (hidden when margins reach the left edge)
      if (leftMarginL >= 36) {
        const rail = document.createElement('div');
        rail.className = 'lg-progress-rail';
        [0, 25, 50, 75, 100].forEach(pct => {
          const tk = document.createElement('i');
          tk.className = 'lg-progress-tick';
          tk.style.top = pct + '%';
          rail.append(tk);
        });
        const fill = document.createElement('i');
        fill.className = 'lg-progress-fill';
        const nib = document.createElement('i');
        nib.className = 'lg-progress-nib';
        rail.append(fill, nib);
        el.append(rail);

        const setProg = p => {
          const pct = Math.max(0, Math.min(100, (p || 0) * 100));
          fill.style.height = pct + '%';
          nib.style.top = pct + '%';
        };
        setProg(P.progress || 0);
        P.onProgress = p => setProg(p);
      } else {
        P.onProgress = null;
      }
    },
  },

  decorate(main) {
    main.querySelectorAll('.note .nt, .ld-note p.mk-you, .your-verdict p, .hn p.mk-you').forEach(inHand);
  },
});
