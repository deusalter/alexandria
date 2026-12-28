// SVG drawing engine for The Fore-Edge.
// Draws closed books seen from their fore-edge: hardcover boards, stacked paper leaves,
// hour-lit slanted sitting bands, darker reread overprints, white skipped gaps,
// protruding paper slips for marks/notes, and the stitched thread of days in a row.
import { shape, wander } from '../js/dom.js';

const LIGHTS = {
  morning: { day: '#D69738', night: '#DCA248', stroke: '#9C681B' },
  noon:    { day: '#487D9C', night: '#568EAE', stroke: '#2B5570' },
  lamp:    { day: '#C35A28', night: '#CF6936', stroke: '#8A3812' },
  night:   { day: '#2E3F74', night: '#3B4F90', stroke: '#1B274D' },
};

let uid = 0;
const nextId = prefix => `${prefix}-${++uid}`;
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

function seedOf(str) {
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) h = Math.imul(h ^ str.charCodeAt(i), 16777619);
  return h >>> 0;
}

/** Lift very dark cloth colours on dark grounds so binding boards remain sculpted. */
function boardColour(hex, dark) {
  const clean = /^#[0-9a-f]{6}$/i.test(hex || '') ? hex : '#6e5e4c';
  if (!dark) return clean;
  return `color-mix(in oklab, ${clean} 68%, #d6d0c4)`;
}

function paperTokens(dark, theme) {
  if (dark) {
    if (theme === 'mordant') return { base: '#C7BA9F', hi: '#D3C7AE', lo: '#ABA087', leaf: 'rgba(18,14,10,.22)', sig: 'rgba(18,14,10,.36)', shadow: 'rgba(0,0,0,.38)', slip: '#DDD3BE', slipEdge: '#C2A875' };
    if (theme === 'legenda') return { base: '#C9C4B8', hi: '#D6D1C6', lo: '#AEA99D', leaf: 'rgba(20,18,28,.21)', sig: 'rgba(20,18,28,.35)', shadow: 'rgba(0,0,0,.38)', slip: '#DFDBD0', slipEdge: '#D8B642' };
    return { base: '#C9C4B7', hi: '#D6D1C4', lo: '#ACA89C', leaf: 'rgba(14,15,20,.22)', sig: 'rgba(14,15,20,.36)', shadow: 'rgba(0,0,0,.40)', slip: '#DFDAD0', slipEdge: '#D0B45A' };
  }
  if (theme === 'mordant') return { base: '#FAF5E8', hi: '#FFFDF6', lo: '#E9DFCA', leaf: 'rgba(46,36,24,.12)', sig: 'rgba(46,36,24,.23)', shadow: 'rgba(38,28,16,.20)', slip: '#FFFDF5', slipEdge: '#D59C2E' };
  if (theme === 'legenda') return { base: '#FAF9F4', hi: '#FFFFFF', lo: '#EAE8DF', leaf: 'rgba(34,32,42,.11)', sig: 'rgba(34,32,42,.22)', shadow: 'rgba(28,26,38,.18)', slip: '#FFFFFF', slipEdge: '#D6AC1C' };
  return { base: '#F7F5EC', hi: '#FDFCF7', lo: '#E6E3D7', leaf: 'rgba(32,33,40,.12)', sig: 'rgba(32,33,40,.23)', shadow: 'rgba(24,25,32,.18)', slip: '#FDFCF6', slipEdge: '#C9A227' };
}

function add(parent, tag, attrs) {
  const el = shape(tag, attrs);
  parent.append(el);
  return el;
}

/** Build shared SVG defs: paper gradients, theme textures, shadow filter. */
function makeDefs(svg, dark, theme) {
  const defs = add(svg, 'defs');
  const paper = paperTokens(dark, theme);
  const paperGradId = nextId('fe-paper');
  const pg = add(defs, 'linearGradient', { id: paperGradId, x1: '0', y1: '0', x2: '1', y2: '0' });
  add(pg, 'stop', { offset: '0%', 'stop-color': paper.lo });
  add(pg, 'stop', { offset: '14%', 'stop-color': paper.base });
  add(pg, 'stop', { offset: '55%', 'stop-color': paper.hi });
  add(pg, 'stop', { offset: '88%', 'stop-color': paper.base });
  add(pg, 'stop', { offset: '100%', 'stop-color': paper.lo });

  const boardShadeTopId = nextId('fe-top-shade');
  const bt = add(defs, 'linearGradient', { id: boardShadeTopId, x1: '0', y1: '0', x2: '0', y2: '1' });
  add(bt, 'stop', { offset: '0%', 'stop-color': '#000', 'stop-opacity': dark ? '.32' : '.16' });
  add(bt, 'stop', { offset: '100%', 'stop-color': '#000', 'stop-opacity': '0' });

  const boardShadeBotId = nextId('fe-bot-shade');
  const bb = add(defs, 'linearGradient', { id: boardShadeBotId, x1: '0', y1: '0', x2: '0', y2: '1' });
  add(bb, 'stop', { offset: '0%', 'stop-color': '#000', 'stop-opacity': '0' });
  add(bb, 'stop', { offset: '100%', 'stop-color': '#000', 'stop-opacity': dark ? '.28' : '.14' });

  // Theme-native band micro-texture (subtle Bayer grain in Proof, pencil hatch in Legenda).
  let grainId = null;
  if (theme === 'proof') {
    grainId = nextId('fe-proof-grain');
    const pat = add(defs, 'pattern', { id: grainId, width: '4', height: '4', patternUnits: 'userSpaceOnUse' });
    add(pat, 'rect', { x: '0', y: '0', width: '1', height: '1', fill: '#000', opacity: '.12' });
    add(pat, 'rect', { x: '2', y: '2', width: '1', height: '1', fill: '#000', opacity: '.10' });
  } else if (theme === 'legenda') {
    grainId = nextId('fe-leg-grain');
    const pat = add(defs, 'pattern', { id: grainId, width: '6', height: '6', patternUnits: 'userSpaceOnUse', patternTransform: 'rotate(-24)' });
    add(pat, 'line', { x1: '0', y1: '2', x2: '6', y2: '2', stroke: '#000', 'stroke-width': '.7', opacity: '.10' });
  }

  return { defs, paper, paperGradId, boardShadeTopId, boardShadeBotId, grainId };
}

/**
 * Draw one closed book's fore-edge inside `parent`.
 * Pages stack upward from bottom board (`yBase - boardH`) to top board (`yBase - boardH - blockH`).
 * Returns geometry info (band center coordinates, top/bottom bounds) for threads and popovers.
 */
export function drawBookBlock(parent, defsCtx, book, geom, opts = {}) {
  const { x, w, yBase, blockH, boardH = 4, overhang = 3 } = geom;
  const {
    dark = false,
    theme = 'proof',
    closeUp = false,
    selected = false,
    activeBandId = null,
    hoveredBandId = null,
    onSelectBook,
    onHoverBook,
    onHoverBand,
    onPressBand,
    onHoverSlip,
    onPressSlip,
    tabIndexBook = -1,
    bookLabel = '',
  } = opts;

  const { defs, paper, paperGradId, boardShadeTopId, boardShadeBotId, grainId } = defsCtx;
  const yBot = yBase - boardH;
  const yTop = yBot - blockH;
  const seed = seedOf(book.id);
  const rnd = wander(seed % 9973);
  const cloth = boardColour(book.spineColor, dark);

  const root = add(parent, 'g', {
    class: 'fe-book' + (selected ? ' is-selected' : '') + (closeUp ? ' is-closeup' : ' is-vista'),
    'data-book': book.id,
    style: 'isolation: isolate',
  });

  // Ground contact shadow on the tabletop beneath the bottom cover board.
  add(root, 'ellipse', {
    cx: x + w / 2,
    cy: yBase + 1.5,
    rx: w / 2 + overhang + 2,
    ry: closeUp ? 4.5 : 2.2,
    fill: paper.shadow,
    class: 'fe-shadow',
  });

  // Interactive hit area for selecting the whole book in panoramic / week views.
  if (!closeUp && onSelectBook) {
    const hit = add(root, 'rect', {
      x: x - overhang - 2,
      y: yTop - boardH - 4,
      width: w + overhang * 2 + 4,
      height: blockH + boardH * 2 + 8,
      fill: 'transparent',
      class: 'fe-book-hit',
      role: 'button',
      tabindex: String(tabIndexBook),
      'aria-label': bookLabel || book.title,
      'aria-pressed': String(selected),
    });
    hit.addEventListener('click', () => onSelectBook(book));
    hit.addEventListener('pointerenter', () => onHoverBook?.(book, geom));
    hit.addEventListener('pointerleave', () => onHoverBook?.(null, null));
    hit.addEventListener('focus', () => onHoverBook?.(book, geom));
    hit.addEventListener('blur', () => onHoverBook?.(null, null));
    hit.addEventListener('keydown', e => {
      if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onSelectBook(book, true); }
    });
  }

  // Clipped paper block container.
  const clipId = nextId('fe-clip');
  const cp = add(defs, 'clipPath', { id: clipId });
  add(cp, 'rect', { x, y: yTop, width: w, height: blockH, rx: closeUp ? 1 : 0.4 });

  const block = add(root, 'g', { 'clip-path': `url(#${clipId})`, class: 'fe-block' });

  // 1. Base raw pale paper edge.
  add(block, 'rect', { x, y: yTop, width: w, height: blockH, fill: `url(#${paperGradId})` });

  // 2. Page-by-page horizontal leaf lines & signature folds.
  const maxLines = closeUp ? Math.min(book.pages, Math.round(blockH / 2.2)) : Math.min(Math.round(book.pages / 6), Math.round(blockH / 3.4));
  const lineCount = Math.max(4, maxLines);
  const sigEvery = Math.max(6, Math.round(lineCount / Math.max(2, Math.round(book.pages / 32))));
  let leafPath = '', sigPath = '';
  for (let i = 1; i < lineCount; i++) {
    const y = +(yBot - (i / lineCount) * blockH).toFixed(2);
    const jitter = closeUp ? +(rnd(i * 0.7) * 0.45).toFixed(2) : 0;
    const seg = `M${x} ${y + jitter}H${x + w}`;
    if (i % sigEvery === 0) sigPath += seg;
    else leafPath += seg;
  }
  if (leafPath) add(block, 'path', { d: leafPath, stroke: paper.leaf, 'stroke-width': closeUp ? '.85' : '.65', fill: 'none' });
  if (sigPath) add(block, 'path', { d: sigPath, stroke: paper.sig, 'stroke-width': closeUp ? '1.1' : '.85', fill: 'none' });

  // 3. Sitting bands inked into the edge (each in the light of its hour, slanted by its speed).
  const bandCoords = new Map();
  const bandsLayer = add(block, 'g', { class: 'fe-bands' });

  book.sittings.forEach((band, idx) => {
    const y1 = yBot - band.f0 * blockH;
    const y2 = yBot - band.f1 * blockH;
    const rawH = Math.abs(y1 - y2);
    const minH = closeUp ? 6 : 2.6;
    const h = Math.max(minH, rawH);
    const yMid = (y1 + y2) / 2;
    const top = clamp(yMid - h / 2, yTop, yBot - h);
    const bot = top + h;

    // Slant rises from left to right according to reading pace angle.
    const rad = (band.angle * Math.PI) / 180;
    const maxShift = closeUp ? Math.min(h * 0.5 + 10, w * 0.16) : Math.min(h * 0.65 + 4, w * 0.34);
    const dy = band.angle > 0 ? clamp(Math.tan(rad) * w * (closeUp ? 0.18 : 0.32), 0, maxShift) : 0;
    const halfDy = dy / 2;

    const xL = x - 1, xR = x + w + 1;
    const pBL = `${xL},${(bot + halfDy).toFixed(2)}`;
    const pBR = `${xR},${(bot - halfDy).toFixed(2)}`;
    const pTR = `${xR},${(top - halfDy).toFixed(2)}`;
    const pTL = `${xL},${(top + halfDy).toFixed(2)}`;
    const pts = `${pBL} ${pBR} ${pTR} ${pTL}`;

    const palette = LIGHTS[band.light] || LIGHTS.lamp;
    const fill = dark ? palette.night : palette.day;
    const isActive = activeBandId === band.id;
    const isHovered = hoveredBandId === band.id;

    const g = add(bandsLayer, 'g', {
      class: 'fe-band fe-light-' + band.light + (isActive ? ' is-active' : '') + (isHovered ? ' is-hovered' : '') + (band.kind === 'aside' ? ' is-aside' : ''),
      'data-band': band.id,
      style: `--band-i:${Math.min(idx, 24)}`,
    });

    if (band.kind === 'aside' && rawH < 2) {
      // Notes-only sitting without page movement: honest fine ruled ink mark.
      add(g, 'line', {
        x1: xL, y1: yMid, x2: xR, y2: yMid,
        stroke: fill, 'stroke-width': closeUp ? 2.5 : 1.5, 'stroke-dasharray': closeUp ? '5 3' : '2 2',
        opacity: '.88',
      });
    } else {
      add(g, 'polygon', {
        points: pts,
        fill,
        opacity: dark ? '.84' : '.76',
        style: 'mix-blend-mode: multiply',
      });

      // Subtle theme grain & speed-angled internal strokes on close-up bands.
      if (grainId && closeUp && h >= 5) {
        add(g, 'polygon', { points: pts, fill: `url(#${grainId})`, 'pointer-events': 'none' });
      }
      if (closeUp && band.angle >= 5 && h >= 7) {
        const bClipId = nextId('fe-bclip');
        const bcp = add(defs, 'clipPath', { id: bClipId });
        add(bcp, 'polygon', { points: pts });
        const step = clamp(24 - band.angle * 0.35, 10, 22);
        let strokes = '';
        for (let sx = x - h; sx < x + w + h; sx += step) {
          const dx = h / Math.max(0.22, Math.tan(rad));
          strokes += `M${sx.toFixed(1)} ${(bot + halfDy + 2).toFixed(1)}L${(sx + dx).toFixed(1)} ${(top - halfDy - 2).toFixed(1)}`;
        }
        add(g, 'path', {
          d: strokes,
          stroke: palette.stroke,
          'stroke-width': '.7',
          opacity: dark ? '.24' : '.20',
          fill: 'none',
          'clip-path': `url(#${bClipId})`,
          'pointer-events': 'none',
        });
      }

      // Crisp upper meniscus hairline so stacked sittings of the same hour stay readable as distinct bands.
      add(g, 'line', {
        x1: xL, y1: (top + halfDy).toFixed(2), x2: xR, y2: (top - halfDy).toFixed(2),
        stroke: palette.stroke,
        'stroke-width': closeUp ? (isActive || isHovered ? '1.6' : '.75') : '.5',
        opacity: isActive || isHovered ? '.95' : '.42',
        'pointer-events': 'none',
      });
    }

    // In close-up / week mode where bands are directly pressable, give comfortable hit & keyboard access.
    if (onPressBand) {
      const hitH = Math.max(closeUp ? 16 : 12, h);
      const hitY = clamp(yMid - hitH / 2, yTop, Math.max(yTop, yBot - hitH));
      const hit = add(g, 'rect', {
        x, y: hitY, width: w, height: hitH,
        fill: 'transparent',
        class: 'fe-band-hit',
        role: 'button',
        tabindex: isActive ? '0' : (idx === book.sittings.length - 1 && !activeBandId ? '0' : '-1'),
        'aria-label': opts.describeBand ? opts.describeBand(band, book) : `${book.short}, ${band.date}`,
        'aria-pressed': String(isActive),
      });
      const anchorPt = { x: x + w, xMid: x + w / 2, y: yMid, bookTop: yTop - boardH, bookX: x, bookW: w };
      hit.addEventListener('click', e => { e.stopPropagation(); onPressBand(band, book, anchorPt); });
      hit.addEventListener('pointerenter', () => onHoverBand?.(band, book, anchorPt));
      hit.addEventListener('pointerleave', () => onHoverBand?.(null, null, null));
      hit.addEventListener('focus', () => onHoverBand?.(band, book, anchorPt));
      hit.addEventListener('keydown', e => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault(); e.stopPropagation();
          onPressBand(band, book, anchorPt);
        } else if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
          e.preventDefault(); e.stopPropagation();
          const allHits = [...bandsLayer.querySelectorAll('.fe-band-hit')];
          const cur = allHits.indexOf(hit);
          // ArrowUp climbs higher in the book (later/higher band); ArrowDown descends.
          const next = allHits[clamp(cur + (e.key === 'ArrowUp' ? 1 : -1), 0, allHits.length - 1)];
          if (next && next !== hit) { hit.tabIndex = -1; next.tabIndex = 0; next.focus(); }
        }
      });
    }

    bandCoords.set(band.id, { xCenter: x + w / 2, xLeft: x, xRight: x + w, yMid, top, bot });
  });

  // 4. Reread overlap darkening ("pages you came back to are a little darker").
  if (book.reread?.length) {
    const rereadGroup = add(block, 'g', { class: 'fe-reread', 'pointer-events': 'none' });
    for (const seg of book.reread) {
      const y1 = yBot - seg.f1 * blockH;
      const y2 = yBot - seg.f0 * blockH;
      const h = Math.max(1.5, y2 - y1);
      add(rereadGroup, 'rect', {
        x, y: y1, width: w, height: h,
        fill: dark ? '#12101A' : '#1E1814',
        opacity: seg.depth >= 3 ? (dark ? '.36' : '.28') : (dark ? '.24' : '.18'),
      });
    }
  }

  // 5. Soft shadow cast onto the paper block by the overhanging top & bottom boards.
  const shadeH = Math.min(closeUp ? 7 : 4, blockH * 0.14);
  add(block, 'rect', { x, y: yTop, width: w, height: shadeH, fill: `url(#${boardShadeTopId})`, 'pointer-events': 'none' });
  add(block, 'rect', { x, y: yBot - shadeH, width: w, height: shadeH, fill: `url(#${boardShadeBotId})`, 'pointer-events': 'none' });

  // Active band crisp selection indicator along the fore-edge margin.
  if (activeBandId && bandCoords.has(activeBandId)) {
    const bc = bandCoords.get(activeBandId);
    add(root, 'rect', {
      x: x - 1, y: bc.top, width: w + 2, height: Math.max(4, bc.bot - bc.top),
      fill: 'none', stroke: 'var(--accent)', 'stroke-width': closeUp ? 2 : 1.5,
      class: 'fe-band-focus', 'pointer-events': 'none',
    });
  }

  // 6. Hardcover boards (top & bottom) with authentic bookbinder overhang ("squares") and thin endpaper lining.
  const bX = x - overhang, bW = w + overhang * 2;
  // Endpaper hairline (1px cream/ivory between board and page block)
  add(root, 'line', { x1: x, y1: yTop, x2: x + w, y2: yTop, stroke: paper.hi, 'stroke-width': closeUp ? '1.2' : '.7', opacity: '.8' });
  add(root, 'line', { x1: x, y1: yBot, x2: x + w, y2: yBot, stroke: paper.hi, 'stroke-width': closeUp ? '1.2' : '.7', opacity: '.8' });
  // Top board
  add(root, 'rect', { x: bX, y: yTop - boardH, width: bW, height: boardH, rx: 0.8, fill: cloth, class: 'fe-board' });
  add(root, 'line', { x1: bX + 0.5, y1: yTop - boardH + 0.6, x2: bX + bW - 0.5, y2: yTop - boardH + 0.6, stroke: '#fff', 'stroke-width': '.7', opacity: dark ? '.24' : '.34', 'pointer-events': 'none' });
  // Bottom board
  add(root, 'rect', { x: bX, y: yBot, width: bW, height: boardH, rx: 0.8, fill: cloth, class: 'fe-board' });
  add(root, 'line', { x1: bX + 0.5, y1: yBot + 0.6, x2: bX + bW - 0.5, y2: yBot + 0.6, stroke: '#fff', 'stroke-width': '.6', opacity: dark ? '.16' : '.22', 'pointer-events': 'none' });

  // Selected indicator tick on the board in vista mode.
  if (selected && !closeUp) {
    add(root, 'line', {
      x1: bX, y1: yBase + 4.5, x2: bX + bW, y2: yBase + 4.5,
      stroke: 'var(--accent)', 'stroke-width': '2.2', 'stroke-linecap': 'round',
    });
  }

  // 7. Protruding paper slips for marks and notes ("Marks and notes stick out as slips of paper").
  if (book.slips?.length) {
    const slipsLayer = add(root, 'g', { class: 'fe-slips' });
    // Prevent slip crowding on narrow panorama books while staying faithful to true heights.
    const minGap = closeUp ? 7 : 5;
    let lastY = Infinity;
    for (const slip of book.slips) {
      const sy = yBot - slip.f * blockH;
      if (Math.abs(lastY - sy) < minGap && !slip.hasNote) continue;
      lastY = sy;
      const len = closeUp ? (slip.hasNote ? 22 : 12) : (slip.hasNote ? 7.5 : 4.2);
      const thick = closeUp ? (slip.hasNote ? 5.2 : 3.2) : (slip.hasNote ? 2.6 : 1.8);
      const sx = x + w - 0.5;
      const sg = add(slipsLayer, 'g', {
        class: 'fe-slip' + (slip.hasNote ? ' is-note' : ' is-mark'),
        'data-slip': slip.id,
      });
      // Slight contact shadow under slip
      add(sg, 'rect', { x: sx, y: sy - thick / 2 + 1, width: len, height: thick, fill: paper.shadow, opacity: '.55', 'pointer-events': 'none' });
      // Tapered paper slip body
      const pts = `${sx},${(sy - thick / 2).toFixed(1)} ${(sx + len).toFixed(1)},${(sy - thick / 2 + 0.4).toFixed(1)} ${(sx + len - (closeUp ? 1.5 : 0.4)).toFixed(1)},${(sy + thick / 2).toFixed(1)} ${sx},${(sy + thick / 2).toFixed(1)}`;
      add(sg, 'polygon', {
        points: pts,
        fill: paper.slip,
        stroke: slip.hasNote ? 'var(--p-you)' : paper.slipEdge,
        'stroke-width': closeUp ? '.9' : '.65',
      });
      // Note slips carry a crisp ink tip in your own colour (--p-you)
      if (slip.hasNote) {
        add(sg, 'line', {
          x1: (sx + len - (closeUp ? 3.5 : 1.5)).toFixed(1), y1: (sy - thick / 2 + 0.8).toFixed(1),
          x2: (sx + len - (closeUp ? 4.2 : 1.7)).toFixed(1), y2: (sy + thick / 2 - 0.6).toFixed(1),
          stroke: 'var(--p-you)', 'stroke-width': closeUp ? '1.8' : '1.1',
        });
      }
      if (closeUp && onPressSlip) {
        const hit = add(sg, 'rect', {
          x: sx - 2, y: sy - 8, width: len + 8, height: 16,
          fill: 'transparent', class: 'fe-slip-hit',
          role: 'button', tabindex: '0',
          'aria-label': (slip.hasNote ? 'Note: ' + slip.note : 'Mark: ' + slip.quote).slice(0, 120),
        });
        hit.addEventListener('click', e => { e.stopPropagation(); onPressSlip(slip, book); });
        hit.addEventListener('pointerenter', () => onHoverSlip?.(slip, book, { x: sx + len, y: sy }));
        hit.addEventListener('pointerleave', () => onHoverSlip?.(null, null, null));
        hit.addEventListener('focus', () => onHoverSlip?.(slip, book, { x: sx + len, y: sy }));
        hit.addEventListener('blur', () => onHoverSlip?.(null, null, null));
        hit.addEventListener('keydown', e => {
          if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); e.stopPropagation(); onPressSlip(slip, book); }
        });
      }
    }
  }

  return { root, x, w, yTop, yBot, yBase, blockH, boardH, bandCoords };
}

/**
 * Draw the binding threads ("Days in a row are the thread that binds the bands").
 * Connects consecutive reading days across the same book (kettle-stitch) or across books (silk catenary).
 */
function drawThreads(parent, threads, bookGeoms, yBase, { compact = false, highlightBookId = null } = {}) {
  if (!threads?.length) return;
  const layer = add(parent, 'g', { class: 'fe-threads', 'pointer-events': 'none' });

  for (const thread of threads) {
    const pts = [];
    for (const a of thread.anchors) {
      const bg = bookGeoms.get(a.bookId);
      if (!bg) continue;
      const bc = bg.bandCoords.get(a.sittingId);
      const y = bc ? bc.yMid : (bg.yBot - a.f * bg.blockH);
      pts.push({
        x: bg.x + bg.w * 0.14,
        xRight: bg.x + bg.w * 0.86,
        xMid: bg.x + bg.w * 0.5,
        y,
        bookIndex: a.bookIndex,
        bookId: a.bookId,
      });
    }
    if (pts.length < 2) continue;

    const touchesSelected = highlightBookId && pts.some(p => p.bookId === highlightBookId);
    const stroke = thread.active ? 'var(--accent)' : 'var(--ground-ink)';
    const opacity = thread.active
      ? (touchesSelected || !highlightBookId ? '.92' : '.52')
      : (touchesSelected ? '.68' : '.30');
    const width = thread.active ? (compact ? 1.55 : 2.1) : (compact ? 1.05 : 1.35);

    const g = add(layer, 'g', { class: 'fe-thread' + (thread.active ? ' is-active' : ' is-past') });
    let d = '', innerD = '';
    const knots = [];

    for (let i = 0; i < pts.length - 1; i++) {
      const p = pts[i], q = pts[i + 1];
      if (p.bookIndex === q.bookIndex) {
        // Same book: bookbinder's kettle-stitch climbing along the left edge.
        const bow = compact ? 4.5 : 9;
        const midY = (p.y + q.y) / 2;
        d += `M${p.x.toFixed(1)} ${p.y.toFixed(1)} Q${(p.x - bow).toFixed(1)} ${midY.toFixed(1)} ${q.x.toFixed(1)} ${q.y.toFixed(1)} `;
        knots.push({ x: p.x, y: p.y, end: i === 0 }, { x: q.x, y: q.y, end: i + 1 === pts.length - 1 });
      } else if (Math.abs(q.bookIndex - p.bookIndex) <= 3) {
        // Nearby books: inner stitch across book p if it entered from left, then graceful silk catenary arc to book q.
        const forward = q.bookIndex > p.bookIndex;
        const sx = forward ? p.xRight : p.x;
        const ex = forward ? q.x : q.xRight;
        if (forward && !compact) innerD += `M${p.x.toFixed(1)} ${p.y.toFixed(1)}L${p.xRight.toFixed(1)} ${p.y.toFixed(1)} `;
        const span = Math.abs(ex - sx);
        const sag = Math.min(24, 6 + span * 0.14);
        const cx = (sx + ex) / 2;
        const cy = Math.max(p.y, q.y) + sag;
        d += `M${sx.toFixed(1)} ${p.y.toFixed(1)} Q${cx.toFixed(1)} ${Math.min(yBase - 3, cy).toFixed(1)} ${ex.toFixed(1)} ${q.y.toFixed(1)} `;
        knots.push({ x: sx, y: p.y, end: i === 0 }, { x: ex, y: q.y, end: i + 1 === pts.length - 1 });
      } else {
        // Distant jump: drops cleanly along tabletop groove so it never scribbles across other books.
        const sx = p.xMid, ex = q.xMid;
        const grooveY = yBase + (thread.active ? 7.5 : 10.5);
        d += `M${sx.toFixed(1)} ${p.y.toFixed(1)} C${sx.toFixed(1)} ${grooveY.toFixed(1)}, ${ex.toFixed(1)} ${grooveY.toFixed(1)}, ${ex.toFixed(1)} ${q.y.toFixed(1)} `;
        knots.push({ x: sx, y: p.y, end: i === 0 }, { x: ex, y: q.y, end: i + 1 === pts.length - 1 });
      }
    }

    if (innerD) {
      add(g, 'path', {
        d: innerD.trim(),
        fill: 'none',
        stroke,
        'stroke-width': width * 0.72,
        'stroke-dasharray': '2.5 3.5',
        opacity: String(Number(opacity) * 0.55),
      });
    }

    add(g, 'path', {
      d: d.trim(),
      fill: 'none',
      stroke,
      'stroke-width': width,
      'stroke-linecap': 'round',
      'stroke-linejoin': 'round',
      opacity,
      class: 'fe-thread-path',
    });

    // Stitched eyelet knots sitting strictly on the thread vertices.
    const seen = new Set();
    const r = thread.active ? (compact ? 2.0 : 2.8) : (compact ? 1.3 : 2.0);
    for (let i = 0; i < knots.length; i++) {
      const k = knots[i];
      const key = `${Math.round(k.x)},${Math.round(k.y)}`;
      if (seen.has(key)) continue;
      seen.add(key);
      if (compact && !k.end && i % 2 === 1 && knots.length > 14) continue;
      add(g, 'circle', {
        cx: k.x.toFixed(1), cy: k.y.toFixed(1),
        r: k.end ? r * 1.2 : r,
        fill: k.end ? stroke : 'var(--ground)',
        stroke,
        'stroke-width': compact ? 1.1 : 1.5,
        opacity,
      });
    }
  }
}

/**
 * Draw the panoramic / week reading table with all books of the year standing beside one another.
 */
export function drawTable(svg, model, opts = {}) {
  const {
    width = 1600,
    height = 360,
    dark = false,
    theme = 'proof',
    selectedBookId = null,
    activeBandId = null,
    hoveredBandId = null,
    onSelectBook,
    onHoverBook,
    onHoverBand,
    onPressBand,
    onHoverSlip,
    onPressSlip,
    describeBand,
    describeBook,
  } = opts;

  svg.replaceChildren();
  const defsCtx = makeDefs(svg, dark, theme);
  const { books, gaps, threads, monthMarks, maxPages, mode } = model;
  const isWeek = mode === 'week';

  const padL = isWeek ? 34 : 24;
  const padR = isWeek ? 34 : 24;
  const padTop = isWeek ? 24 : 30;
  const padBot = isWeek ? 54 : 38;
  const yBase = height - padBot;
  const maxBlockH = Math.max(90, yBase - padTop - 16);

  // Compute honest widths & gap openings across the table.
  const n = books.length;
  const gapMap = new Map(gaps.map(g => [g.afterBookIndex, g]));
  const gapWidth = g => clamp(38 + (g.gapDays / 90) * 58, 48, 118);
  const totalGapExtra = gaps.reduce((s, g) => s + gapWidth(g), 0);

  let bookW, interGap, totalContentW;
  if (isWeek) {
    const avail = Math.max(240, width - padL - padR - totalGapExtra);
    interGap = n <= 3 ? 44 : 30;
    bookW = clamp((avail - interGap * (n - 1)) / n, 82, 178);
    totalContentW = n * bookW + (n - 1) * interGap + totalGapExtra;
  } else {
    const avail = Math.max(300, width - padL - padR - totalGapExtra);
    const minSlot = 17;
    const rawSlot = avail / Math.max(1, n);
    const slot = Math.max(minSlot, Math.min(72, rawSlot));
    interGap = clamp(slot * 0.22, 3.5, 16);
    bookW = Math.max(12.5, slot - interGap);
    totalContentW = n * bookW + Math.max(0, n - 1) * interGap + totalGapExtra;
  }

  const svgW = Math.max(width, Math.ceil(totalContentW + padL + padR));
  svg.setAttribute('viewBox', `0 0 ${svgW} ${height}`);
  svg.setAttribute('width', String(svgW));
  svg.setAttribute('height', String(height));

  // Center gracefully when books don't fill the full width (e.g. a week or 12 books).
  let cursorX = totalContentW < width - padL - padR
    ? Math.round((svgW - totalContentW) / 2)
    : padL;

  // Tabletop hairline resting beneath all books.
  add(svg, 'line', {
    x1: Math.max(8, cursorX - 18),
    y1: yBase + 1,
    x2: Math.min(svgW - 8, cursorX + totalContentW + 18),
    y2: yBase + 1,
    stroke: 'var(--rule)',
    'stroke-width': '1',
    class: 'fe-table-line',
  });

  const pxPerPage = maxBlockH / Math.max(320, maxPages);
  const boardH = isWeek ? 5 : (bookW >= 32 ? 4 : 3);
  const overhang = isWeek ? 3.5 : (bookW >= 32 ? 2.2 : 1.2);
  const bookGeoms = new Map();
  const xByIndex = [];

  for (let i = 0; i < n; i++) {
    const book = books[i];
    const blockH = clamp(Math.round(book.pages * pxPerPage), isWeek ? 56 : 32, maxBlockH);
    const geom = { x: cursorX, w: bookW, yBase, blockH, boardH, overhang };
    xByIndex.push(geom);

    const drawn = drawBookBlock(svg, defsCtx, book, geom, {
      dark,
      theme,
      closeUp: isWeek,
      selected: book.id === selectedBookId,
      activeBandId: isWeek ? activeBandId : null,
      hoveredBandId: isWeek ? hoveredBandId : null,
      onSelectBook,
      onHoverBook,
      onHoverBand: isWeek ? onHoverBand : null,
      onPressBand: isWeek ? onPressBand : null,
      onHoverSlip: isWeek ? onHoverSlip : null,
      onPressSlip: isWeek ? onPressSlip : null,
      describeBand,
      tabIndexBook: book.id === selectedBookId ? 0 : -1,
      bookLabel: describeBook ? describeBook(book) : book.title,
    });
    bookGeoms.set(book.id, drawn);

    // In week mode, set each book's title cleanly underneath its bottom board on the table.
    if (isWeek) {
      const label = book.short.length > 22 ? book.short.slice(0, 21).trimEnd() + '…' : book.short;
      const t = add(svg, 'text', {
        x: (cursorX + bookW / 2).toFixed(1),
        y: (yBase + 22).toFixed(1),
        'text-anchor': 'middle',
        class: 'fe-book-cap' + (book.id === selectedBookId ? ' is-selected' : ''),
      });
      t.textContent = label;
      const pCap = add(svg, 'text', {
        x: (cursorX + bookW / 2).toFixed(1),
        y: (yBase + 39).toFixed(1),
        'text-anchor': 'middle',
        class: 'fe-book-pages',
      });
      pCap.textContent = book.finished ? `${book.pages} pages · finished` : `${book.uniquePagesRead} of ${book.pages} pages`;
    }

    cursorX += bookW + interGap;

    // Honest silence gap on the tabletop (e.g., 3-month gap).
    if (gapMap.has(i)) {
      const g = gapMap.get(i);
      const gw = gapWidth(g);
      const midX = cursorX - interGap / 2 + gw / 2;
      // Subtle break ticks on the table line
      add(svg, 'line', {
        x1: (cursorX - interGap / 2 + 8).toFixed(1), y1: yBase + 1,
        x2: (cursorX - interGap / 2 + gw - 8).toFixed(1), y2: yBase + 1,
        stroke: 'var(--ground)', 'stroke-width': '3',
      });
      const gl = add(svg, 'text', {
        x: midX.toFixed(1),
        y: (yBase - 14).toFixed(1),
        'text-anchor': 'middle',
        class: 'fe-gap-label',
      });
      gl.textContent = g.label;
      const gs = add(svg, 'text', {
        x: midX.toFixed(1),
        y: (yBase + 22).toFixed(1),
        'text-anchor': 'middle',
        class: 'fe-month-mark',
      });
      gs.textContent = g.spanLabel;
      cursorX += gw;
    }
  }

  // Month whispers softly beneath the table edge in multi-month landscapes (no colliding labels).
  if (!isWeek && monthMarks.length) {
    let lastLabelX = -999;
    for (const m of monthMarks) {
      const g = xByIndex[m.bookIndex];
      if (!g) continue;
      if (g.x - lastLabelX < 30) continue;
      lastLabelX = g.x;
      const el = add(svg, 'text', {
        x: g.x.toFixed(1),
        y: (yBase + 22).toFixed(1),
        class: 'fe-month-mark',
      });
      el.textContent = m.month;
    }
  }

  // Binding threads for days in a row (drawn cleanly over the table).
  drawThreads(svg, threads, bookGeoms, yBase, { compact: !isWeek, highlightBookId: selectedBookId });

  return { bookGeoms, svgW, height, yBase };
}

/**
 * Draw a single closed book in intimate close-up (for One evening, or the inspection bench below the Year landscape).
 */
export function drawCloseUp(svg, book, threads, opts = {}) {
  const {
    width = 360,
    height = 380,
    maxPages = 769,
    dark = false,
    theme = 'proof',
    activeBandId = null,
    hoveredBandId = null,
    onHoverBand,
    onPressBand,
    onHoverSlip,
    onPressSlip,
    describeBand,
    tall = false,
  } = opts;

  svg.replaceChildren();
  const defsCtx = makeDefs(svg, dark, theme);

  const padL = 26;
  const padR = 40; // room for protruding paper slips on the right
  const padTop = 18;
  const padBot = 24;
  const yBase = height - padBot;
  const maxBlockH = Math.max(96, yBase - padTop - 16);

  // Honest physical thickness: scales proportionally to page count against the benchmark (or year's thickest book).
  // In single-evening close-up (`tall`), give the closed book generous physical width so the fore-edge reads like a real book lying flat on the table and speed slant sweeps clearly across it.
  const refPages = tall ? Math.max(600, book.pages) : Math.max(460, maxPages);
  const cappedMaxH = tall ? Math.min(maxBlockH, 360) : Math.min(maxBlockH, 240);
  const blockH = clamp(Math.round((book.pages / refPages) * cappedMaxH), tall ? 84 : 76, cappedMaxH);
  const bookW = tall ? clamp(width - padL - padR, 220, 420) : clamp(width - padL - padR, 170, 300);
  const x = Math.round((width - padR - bookW + padL) / 2);
  const boardH = tall ? 7 : 5;
  const overhang = tall ? 5 : 3.5;

  svg.setAttribute('viewBox', `0 0 ${width} ${height}`);
  svg.setAttribute('width', String(width));
  svg.setAttribute('height', String(height));

  // Quiet tabletop hairline under this book.
  add(svg, 'line', {
    x1: Math.max(6, x - 24),
    y1: yBase + 1,
    x2: Math.min(width - 6, x + bookW + 30),
    y2: yBase + 1,
    stroke: 'var(--rule)',
    'stroke-width': '1',
  });

  const drawn = drawBookBlock(svg, defsCtx, book, { x, w: bookW, yBase, blockH, boardH, overhang }, {
    dark,
    theme,
    closeUp: true,
    selected: true,
    activeBandId,
    hoveredBandId,
    onHoverBand,
    onPressBand,
    onHoverSlip,
    onPressSlip,
    describeBand,
  });

  // Draw any binding thread segments that stitch consecutive days within this book.
  const ownThreads = (threads || [])
    .map(t => ({ ...t, anchors: t.anchors.filter(a => a.bookId === book.id) }))
    .filter(t => t.anchors.length >= 2);
  if (ownThreads.length) {
    const map = new Map([[book.id, drawn]]);
    drawThreads(svg, ownThreads, map, yBase, { compact: false, highlightBookId: book.id });
  }

  return drawn;
}
