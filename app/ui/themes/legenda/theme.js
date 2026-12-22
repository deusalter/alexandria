/* Legenda — theme manifest, graph registration, and slots. Ported from design/directions/06-codex. */
import * as kit from '../../js/theme-kit.js';

const NS = 'http://www.w3.org/2000/svg';

// Bestiary draws its field titles and Latin captions onto a 2D canvas in italic Bodoni Moda;
// size-adjust shrinks those glyphs so neighbouring labels and figures clear each other.

const svgEl = (tag, attrs) => {
  const e = document.createElementNS(NS, tag);
  if (attrs) for (const k in attrs) e.setAttribute(k, attrs[k]);
  return e;
};

const GENERA = [
  { id: 'novel', latin: 'Piscis fabularis', col: 'var(--lg-tomato)', kinds: ['novel'] },
  { id: 'verse', latin: 'Vermis versificus', col: 'var(--lg-cerulean)', kinds: ['poetry', 'drama', 'scripture'] },
  { id: 'essay', latin: 'Concha epistolaris', col: 'var(--lg-yolk-deep)', kinds: ['essays', 'criticism', 'letters', 'journal'] },
  { id: 'phil', latin: 'Nux dubitans', col: 'var(--lg-lilac)', kinds: ['philosophy', 'theology'] },
  { id: 'nat', latin: 'Scarabaeus annotatus', col: 'var(--lg-leaf)', kinds: ['natural history', 'travel'] },
  { id: 'chart', latin: 'Raia cartographica', col: 'var(--lg-sepia)', kinds: ['history of science', 'cartography', 'reference', 'archive'] },
  { id: 'mem', latin: 'Nautilus memoriae', col: 'var(--lg-pink)', kinds: ['memory arts', 'art'] },
];
const MS_GENUS = { id: 'ms', latin: 'Folio proprium', col: 'var(--p-you)' };
// A book of no known kind draws a beast by its name.
const genusOf = w => w.id.startsWith('ms-') ? MS_GENUS : (GENERA.find(g => g.kinds.includes(w.kind)) || GENERA[hashStr(w.id) % GENERA.length]);

function hashStr(s) {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  return h >>> 0;
}

// Deterministic inline SVG specimen for Corpus Libri, coloured left-to-right strictly to progress.
function specimenSVG(w, g) {
  const prog = Math.max(0, Math.min(1, w.progress || 0));
  const seed = hashStr(w.id || 'w');
  const cid = 'lg-clip-' + (seed % 999999);
  const pid = 'lg-hatch-' + (seed % 999999);
  const s = svgEl('svg', { viewBox: '0 0 220 132', 'aria-hidden': 'true' });
  const defs = svgEl('defs');

  // Coloured-pencil hatch pattern
  const pat = svgEl('pattern', { id: pid, width: '6', height: '6', patternUnits: 'userSpaceOnUse', patternTransform: 'rotate(-48)' });
  pat.append(
    svgEl('line', { x1: '0', y1: '0', x2: '0', y2: '6', stroke: g.col, 'stroke-width': '2.1', 'stroke-opacity': '0.78' }),
    svgEl('line', { x1: '3.2', y1: '0', x2: '3.2', y2: '6', stroke: g.col, 'stroke-width': '1', 'stroke-opacity': '0.32' })
  );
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
    // Folio proprium: your manuscript sheet with blue chapter bars
    addShape('rect', { x: '46', y: '18', width: '128', height: '96' });
    const chs = (w.chapters && w.chapters.length) || 8;
    for (let i = 0; i < Math.min(9, chs); i++) {
      const y = 30 + i * 9;
      const len = 36 + (((seed >> i) % 5) * 14);
      blueGrp.append(svgEl('line', { x1: '62', y1: y, x2: String(62 + len), y2: y, 'stroke-width': i % 3 === 0 ? '2.6' : '1.3' }));
    }
  }

  s.append(fillGrp, lineGrp, blueGrp);
  return s;
}

// Botanical seed-capsule specimen diagram for Book V (Agents' memory), matching 06-codex:
// Claude = ovoid berry with paired seeds; Codex = square ruled pod; Antigravity = ribbed bladder with floats.
function agentCapsuleSVG(agent, conf, forN, againstN) {
  const col = agent === 'codex' ? 'var(--p-codex)' : agent === 'antigravity' ? 'var(--p-antigravity)' : 'var(--p-claude)';
  const pid = 'lg-cap-h-' + agent;
  const cid = 'lg-cap-c-' + agent;
  const fillFrac = Math.max(0.18, Math.min(1, conf == null ? 0.68 : conf));
  const s = svgEl('svg', { viewBox: '0 0 76 112', 'aria-hidden': 'true' });
  const defs = svgEl('defs');
  const pat = svgEl('pattern', { id: pid, width: '5', height: '5', patternUnits: 'userSpaceOnUse', patternTransform: 'rotate(-48)' });
  pat.append(
    svgEl('line', { x1: '0', y1: '0', x2: '0', y2: '5', stroke: col, 'stroke-width': '1.5', 'stroke-opacity': '0.68' }),
    svgEl('line', { x1: '2.6', y1: '0', x2: '2.6', y2: '5', stroke: col, 'stroke-width': '0.8', 'stroke-opacity': '0.26' })
  );
  defs.append(pat);

  // Clip head bottom-up strictly to confidence / fill fraction (y = 14..52)
  const clipH = Math.round(38 * fillFrac);
  const cp = svgEl('clipPath', { id: cid });
  cp.append(svgEl('rect', { x: '0', y: String(52 - clipH), width: '76', height: String(clipH + 4) }));
  defs.append(cp);
  s.append(defs);

  const fillGrp = svgEl('g', { 'clip-path': `url(#${cid})` });
  const lineGrp = svgEl('g', { fill: 'none', stroke: 'var(--am-plate-soft)', 'stroke-width': '1.15', 'stroke-linecap': 'round', 'stroke-linejoin': 'round' });
  const accGrp = svgEl('g', { fill: 'none', stroke: col, 'stroke-width': '1.05', 'stroke-linecap': 'round' });

  // Stem + graduated vertical 0..1 scale at left
  lineGrp.append(svgEl('path', { d: 'M42,52 C41,70 43,88 41,106' }));
  lineGrp.append(svgEl('line', { x1: '12', y1: '14', x2: '12', y2: '52', 'stroke-width': '0.8' }));
  for (let t = 0; t <= 4; t++) {
    const y = 14 + t * 9.5;
    lineGrp.append(svgEl('line', { x1: '12', y1: y.toFixed(1), x2: t % 2 === 0 ? '16.5' : '15', y2: y.toFixed(1), 'stroke-width': '0.8' }));
  }
  const ptrY = (52 - 38 * fillFrac).toFixed(1);
  accGrp.append(svgEl('path', { d: `M7,${ptrY} L11.5,${ptrY}` }));

  // Leaves (evidence for) on right of stem; thorns (evidence against) on left
  const leaves = Math.max(1, Math.min(4, forN || 2));
  for (let i = 0; i < leaves; i++) {
    const ly = 64 + i * 11;
    lineGrp.append(svgEl('path', { d: `M42,${ly} C50,${ly - 4} 58,${ly - 2} 62,${ly + 3} C55,${ly + 6} 47,${ly + 4} 42,${ly}` }));
    accGrp.append(svgEl('line', { x1: '43', y1: String(ly), x2: '59', y2: String(ly + 2), 'stroke-width': '0.75' }));
  }
  const thorns = Math.min(3, againstN || 0);
  for (let i = 0; i < thorns; i++) {
    const ty = 69 + i * 12;
    lineGrp.append(svgEl('path', { d: `M42,${ty} L32,${ty - 3} L42,${ty + 2}` }));
  }

  const addHead = (tag, attrs) => {
    fillGrp.append(svgEl(tag, Object.assign({}, attrs, { fill: col, 'fill-opacity': '0.15', stroke: 'none' })));
    fillGrp.append(svgEl(tag, Object.assign({}, attrs, { fill: `url(#${pid})`, stroke: 'none' })));
    lineGrp.append(svgEl(tag, Object.assign({}, attrs, { fill: 'none' })));
  };

  if (agent === 'codex') {
    // Square ruled pod
    addHead('rect', { x: '27', y: '15', width: '30', height: '36' });
    lineGrp.append(
      svgEl('line', { x1: '27', y1: '27', x2: '57', y2: '27', 'stroke-width': '0.8' }),
      svgEl('line', { x1: '27', y1: '39', x2: '57', y2: '39', 'stroke-width': '0.8' }),
      svgEl('line', { x1: '42', y1: '15', x2: '42', y2: '51', 'stroke-width': '0.8' })
    );
  } else if (agent === 'antigravity') {
    // Ribbed bladder with two tethered floats
    addHead('ellipse', { cx: '42', cy: '35', rx: '14', ry: '17' });
    lineGrp.append(
      svgEl('path', { d: 'M42,18 V52 M34,21 C32,35 32,39 34,49 M50,21 C52,35 52,39 50,49', 'stroke-width': '0.75' }),
      svgEl('line', { x1: '34', y1: '20', x2: '28', y2: '10', 'stroke-width': '0.85' }),
      svgEl('line', { x1: '50', y1: '20', x2: '57', y2: '11', 'stroke-width': '0.85' })
    );
    accGrp.append(
      svgEl('circle', { cx: '27', cy: '8', r: '3.2' }),
      svgEl('circle', { cx: '58', cy: '9', r: '2.8' })
    );
  } else {
    // Claude: ovoid berry cut lengthways with seeds in two files
    addHead('ellipse', { cx: '42', cy: '33', rx: '13.5', ry: '19' });
    lineGrp.append(svgEl('line', { x1: '42', y1: '14', x2: '42', y2: '52', 'stroke-width': '0.8' }));
    for (let i = 0; i < 4; i++) {
      const sy = 21 + i * 7.5;
      lineGrp.append(
        svgEl('ellipse', { cx: '36.5', cy: sy.toFixed(1), rx: '2.4', ry: '1.6', 'stroke-width': '0.85' }),
        svgEl('ellipse', { cx: '47.5', cy: sy.toFixed(1), rx: '2.4', ry: '1.6', 'stroke-width': '0.85' })
      );
    }
  }

  s.append(fillGrp, lineGrp, accGrp);
  return s;
}

// Presentational Zeyada lead on the first 2-3 words of your notes (matches 06-codex LG.Margin.lead).
function applyZeyadaLead(el) {
  if (!el || el.classList.contains('lg-led')) return;
  el.classList.add('lg-led');
  const tw = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
  const tn = tw.nextNode();
  if (!tn || !tn.nodeValue.trim()) return;
  const m = /^(\s*\S+(?:\s+\S+){0,2})/.exec(tn.nodeValue);
  if (!m) return;
  let head = m[1];
  const cut = head.search(/[.;:!?—]/);
  if (cut > 0) head = head.slice(0, cut + 1);
  const sp = document.createElement('span');
  sp.className = 'lg-lead';
  sp.textContent = head;
  tn.nodeValue = tn.nodeValue.slice(head.length);
  tn.parentNode.insertBefore(sp, tn);
}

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
    'agent-memory': 'Book V',
    discovery: 'Plates',
    graph: 'Bestiary',
  },
  swatch: { ground: '#F3F3EE', leaf: '#F3F3EE', ink: '#24232B', accent: '#2438C8', chips: ['#F3F3EE', '#2438C8', '#CF2F72'] },
  outlines: true,
  graph: 'cloisonne',
  reading: 'The book is set in Junicode on salt-pan paper. Your notes stand on the right in wet Admiralty blue ink, opening in Zeyada and continuing in Alegreya italic; yellow pencil marks your highlights. Agents speak on the left as unboxed coloured-pencil slips with distinct ductus rules and asemic sigla (rose madder for Claude Code, viridian for Codex, cadmium orange for Antigravity); a dotted edge marks an inference. On the shelf, spines are scaled to each book’s height and thickness and coloured upward only as far as you have read (or drafted, for your manuscripts in ruled blue; reference works use lighter single-pass hatching). Hatching colour names the genus: tomato for novels, cerulean for verse, drama and scripture, yellow for essays, letters and journals, lilac for philosophy and theology, green for natural history and travel, sepia for charts, science and archive, and pink for memory arts and art. Each blue tick atop a spine stands for about forty of your notes; a yellow ribbon beneath the shelf marks a book with a full chapter openable to read. The specimen plate at right draws the selected book’s genus, hatched left to right to the same progress.',

  slots: {
    // Corpus Libri: books in pen, hatched in the pencil of their kind as far up as you have read. One that faces you shows its beast.
    shelf(el, ctx) {
      const { h } = kit, far = w => Math.max(0, Math.min(1, w.progress || 0));
      kit.stand(el, ctx, {
        spine: { font: '500 "Junicode"' }, cover: { font: 'italic 400 "Bodoni Moda"' }, air: 60,
        dress(book, w, b, { u }) {
          const g = genusOf(w); book.style.setProperty('--genus', g.col);
          if (w.offered) return;
          book.prepend(h('i', { class: 'lg-hatch', style: { height: Math.round(far(w) * 100) + '%' } }));
          if (b.face && !kit.hasPicture(w) && b.h > 260 * u) book.append(h('div', { class: 'lg-beast' }, specimenSVG(w, g)));
          const n = Math.min(5, Math.ceil((w.annotationCount || 0) / 40));
          if (n) book.append(h('span', { class: 'lg-tabs' }, ...Array.from({ length: n }, () => h('i'))));
          if (/reading/i.test(w.status || '')) book.append(h('i', { class: 'lg-ribbon' }));
        },
        row: (at, { floor }) => at.append(h('i', { class: 'lg-line', style: { top: floor + 'px' } })),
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
      const z = parseFloat(getComputedStyle(P.body).zoom) || 1;
      const pageR = P.page.getBoundingClientRect();
      const bodyR = P.body.getBoundingClientRect();
      const colR = P.col.getBoundingClientRect();
      const leftR = P.left.getBoundingClientRect();
      const rightR = P.right.getBoundingClientRect();

      const top = Math.max(24, bodyR.top - pageR.top + 8);
      const hgt = Math.max(320, Math.round(bodyR.height - 20));
      const leftMarginL = leftR.left - pageR.left;
      const leftMarginR = leftR.right - pageR.left;
      const colL = colR.left - pageR.left;
      const colRi = colR.right - pageR.left;
      const rightMarginL = rightR.left - pageR.left;
      const rightMarginR = rightR.right - pageR.left;

      // Place the left hairline clear of paragraph numbers (.pn sits ~6..24px left of colL, scaled by zoom).
      const pn = P.col.querySelector('.pn');
      const pnLeft = pn ? (pn.getBoundingClientRect().left - pageR.left - 5) : colL;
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

      // Fathom corner glyph (`┌`) in the left gutter beside the chapter heading (above paragraph numbers)
      if (colL - Math.round(28 * z) > leftMarginR + 4) {
        const art = svgEl('svg', { class: 'lg-art-mark', width: String(Math.round(16 * z)), height: String(Math.round(38 * z)), viewBox: '0 0 16 38', fill: 'none', stroke: 'currentColor', 'stroke-width': '1.8', 'stroke-linecap': 'round' });
        art.append(svgEl('path', { d: ctx.surface === 'studio' ? 'M5 35V4M5 9L13 5.5M5 15L13 11.5M5 21L13 17.5' : 'M5 35V4M5 10L14 6' }));
        Object.assign(art.style, { left: Math.round(colL - 26 * z) + 'px', top: Math.round(top + 28 * z) + 'px' });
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
    main.querySelectorAll('.note .nt, .ld-note p.mk-you, .am-you p, .your-verdict p, .hn p.mk-you').forEach(applyZeyadaLead);
    const amEntry = main.querySelector('.page.agents .am-entry');
    if (amEntry && !amEntry.querySelector('.lg-am-specimen')) {
      const aid = amEntry.dataset.agent || 'claude';
      const barI = amEntry.querySelector(':scope > .conf .bar i');
      const cVal = barI ? parseFloat(barI.style.getPropertyValue('--c')) : NaN;
      let forN = 0, againstN = 0;
      amEntry.querySelectorAll('.am-sec').forEach(sec => {
        const sh = (sec.querySelector('.am-sh')?.textContent || '').trim().toLowerCase();
        const n = sec.querySelectorAll('li').length;
        if (sh === 'for' || sh === 'what it found') forN = n;
        else if (sh === 'against') againstN = n;
      });
      const box = document.createElement('div');
      box.className = 'lg-am-specimen';
      box.setAttribute('aria-hidden', 'true');
      box.append(agentCapsuleSVG(aid, Number.isFinite(cVal) ? cVal : null, forN, againstN));
      amEntry.prepend(box);
    }
  },
});
