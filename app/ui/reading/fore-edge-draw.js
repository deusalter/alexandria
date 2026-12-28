// Theme-native Canvas + SVG hybrid renderer for The Fore-Edge.
// Draws real flat closed books lying on a table: wide and low, slightly rounded cloth spine on the left,
// overhanging boards top & bottom, subtly uneven deckled pages, straight horizontal hour-lit sitting bands,
// darker reread overprints, white skipped gaps, protruding paper slips, and a trailing silk ribbon.
// Mediums:
//   - Proof:   press-plate printing with real 8x8 Bayer ordered halftone dithering
//   - Mordant: copperplate etching (organic burin lines, cross-hatched spine, damp-paper aquatint wash)
//   - Legenda: wax coloured pencil hatching & fountain-pen ink sketch
//   - Others:  crisp bookbinder ink & mineral wash elevation
import { h, shape, wander } from '../js/dom.js';

const B8 = [
  0, 32, 8, 40, 2, 34, 10, 42,
  48, 16, 56, 24, 50, 18, 58, 26,
  12, 44, 4, 36, 14, 46, 6, 38,
  60, 28, 52, 20, 62, 30, 54, 22,
  3, 35, 11, 43, 1, 33, 9, 41,
  51, 19, 59, 27, 49, 17, 57, 25,
  15, 47, 7, 39, 13, 45, 5, 37,
  63, 31, 55, 23, 61, 29, 53, 21,
].map(v => (v + 0.5) / 64);

const bayer = (x, y) => B8[((y & 7) << 3) | (x & 7)];
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

const LIGHTS = {
  morning: { day: [214, 151, 52],  night: [222, 162, 68],  deep: [152, 98, 24] },
  noon:    { day: [72, 126, 158],  night: [88, 145, 178],  deep: [40, 82, 112] },
  lamp:    { day: [196, 88, 38],   night: [212, 102, 50],  deep: [138, 52, 16] },
  night:   { day: [46, 64, 118],   night: [62, 84, 148],   deep: [26, 38, 80]  },
};

function seedOf(str) {
  let hash = 2166136261;
  for (let i = 0; i < str.length; i++) hash = Math.imul(hash ^ str.charCodeAt(i), 16777619);
  return hash >>> 0;
}

function makeRng(seed) {
  let s = (seed * 2654435761 + 17) >>> 0;
  return () => {
    s = (s + 0x6D2B79F5) >>> 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function parseHex(hex, fb = [110, 94, 76]) {
  const m = /^#([0-9a-f]{6})$/i.exec(String(hex || '').trim());
  if (!m) return fb;
  const n = parseInt(m[1], 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

function rgb(c, a = 1) {
  return a >= 1 ? `rgb(${c[0]},${c[1]},${c[2]})` : `rgba(${c[0]},${c[1]},${c[2]},${a.toFixed(3)})`;
}

function mix(a, b, t) {
  return [
    Math.round(a[0] + (b[0] - a[0]) * t),
    Math.round(a[1] + (b[1] - a[1]) * t),
    Math.round(a[2] + (b[2] - a[2]) * t),
  ];
}

function lum(c) {
  return (c[0] * 0.299 + c[1] * 0.587 + c[2] * 0.114) / 255;
}

function readCssColor(el, prop, fb) {
  const raw = getComputedStyle(el).getPropertyValue(prop).trim();
  if (/^#[0-9a-f]{6}$/i.test(raw)) return parseHex(raw, fb);
  const m = /rgba?\(\s*(\d+)[,\s]+(\d+)[,\s]+(\d+)/.exec(raw);
  return m ? [+m[1], +m[2], +m[3]] : fb;
}

function paletteFor(theme, dark, el) {
  const accent = readCssColor(el, '--accent', dark ? [140, 154, 255] : [169, 62, 25]);
  const you = readCssColor(el, '--p-you', accent);
  const ink = readCssColor(el, '--ground-ink', dark ? [212, 209, 198] : [36, 32, 28]);
  const ground = readCssColor(el, '--ground', dark ? [15, 16, 20] : [243, 237, 221]);

  if (dark) {
    if (theme === 'legenda') {
      return {
        paper: [204, 199, 187], paperHi: [218, 213, 201], paperLo: [168, 163, 152],
        leaf: [24, 21, 32], outline: [214, 208, 196], shadow: [6, 5, 10],
        slip: [228, 223, 212], slipMark: [224, 186, 58], accent, you, ink, ground,
      };
    }
    if (theme === 'mordant') {
      return {
        paper: [202, 189, 164], paperHi: [216, 204, 179], paperLo: [166, 152, 128],
        leaf: [24, 18, 14], outline: [218, 202, 174], shadow: [4, 3, 2],
        slip: [226, 215, 194], slipMark: [212, 162, 64], accent, you, ink, ground,
      };
    }
    return {
      paper: [203, 198, 186], paperHi: [218, 214, 202], paperLo: [165, 161, 150],
      leaf: [16, 17, 22], outline: [214, 211, 200], shadow: [4, 5, 8],
      slip: [228, 224, 214], slipMark: [216, 182, 74], accent, you, ink, ground,
    };
  }
  if (theme === 'mordant') {
    return {
      paper: [249, 244, 230], paperHi: [255, 252, 243], paperLo: [226, 215, 193],
      leaf: [46, 36, 24], outline: [44, 35, 26], shadow: [36, 26, 16],
      slip: [255, 252, 242], slipMark: [208, 148, 36], accent, you, ink, ground,
    };
  }
  if (theme === 'legenda') {
    return {
      paper: [250, 249, 243], paperHi: [255, 255, 251], paperLo: [226, 224, 214],
      leaf: [36, 34, 44], outline: [40, 38, 48], shadow: [28, 26, 38],
      slip: [255, 254, 248], slipMark: [216, 172, 26], accent, you, ink, ground,
    };
  }
  return {
    paper: [246, 244, 235], paperHi: [253, 252, 247], paperLo: [223, 220, 208],
    leaf: [32, 33, 40], outline: [36, 37, 44], shadow: [22, 23, 30],
    slip: [253, 251, 244], slipMark: [204, 158, 36], accent, you, ink, ground,
  };
}

function clothTone(hex, dark) {
  const base = parseHex(hex, [110, 94, 76]);
  if (dark && lum(base) < 0.28) return mix(base, [175, 170, 160], 0.34);
  if (dark) return mix(base, [215, 210, 200], 0.14);
  return base;
}

/** Paint a rectangular region with authentic Bayer ordered halftone dots (Proof press plate). */
function fillHalftone(ctx, x, y, w, h, color, density, cell = 2, phaseX = 0, phaseY = 0) {
  if (w <= 0 || h <= 0 || density <= 0.01) return;
  ctx.fillStyle = rgb(color);
  const x0 = Math.floor(x / cell) * cell;
  const y0 = Math.floor(y / cell) * cell;
  const x1 = x + w, y1 = y + h;
  for (let py = y0; py < y1; py += cell) {
    const cy = Math.floor(py / cell) + phaseY;
    const rh = Math.min(cell, y1 - py);
    for (let px = x0; px < x1; px += cell) {
      const cx = Math.floor(px / cell) + phaseX;
      if (bayer(cx, cy) < density) {
        const rw = Math.min(cell, x1 - px);
        ctx.fillRect(Math.max(x, px), Math.max(y, py), rw, rh);
      }
    }
  }
}

/** Etched hand-trembling burin line (Mordant copperplate). */
function etchedLine(ctx, x1, y1, x2, y2, rnd, wobble = 0.65, steps = 16) {
  ctx.beginPath();
  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    const x = x1 + (x2 - x1) * t;
    const y = y1 + (y2 - y1) * t + (i === 0 || i === steps ? 0 : rnd(i * 0.8 + y1 * 0.07) * wobble);
    if (i === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  }
  ctx.stroke();
}

/** Coloured-pencil wax hatched band (Legenda). */
function fillPencilBand(ctx, x, y, w, h, color, deepColor, rng, dense = false) {
  if (w <= 0 || h <= 0) return;
  ctx.save();
  ctx.beginPath();
  ctx.rect(x, y, w, h);
  ctx.clip();

  // Soft wax base wash leaving paper tooth breathing through
  ctx.fillStyle = rgb(color, dense ? 0.56 : 0.44);
  ctx.fillRect(x, y, w, h);

  // Rhythmic diagonal coloured-pencil strokes
  const step = dense ? 2.4 : 3.2;
  ctx.lineCap = 'round';
  for (let sx = x - h - 6; sx < x + w + 6; sx += step) {
    const jx = (rng() - 0.5) * 1.4;
    const lean = h * 0.45 + (rng() - 0.5) * 2.5;
    ctx.strokeStyle = rgb(rng() < 0.25 ? deepColor : color, (dense ? 0.52 : 0.42) + rng() * 0.24);
    ctx.lineWidth = (dense ? 1.25 : 1.05) + rng() * 0.65;
    ctx.beginPath();
    ctx.moveTo(sx + jx, y + h + 1);
    ctx.lineTo(sx + jx + lean, y - 1);
    ctx.stroke();
  }

  // Fine horizontal grain strokes across the paper tooth
  const rows = Math.max(1, Math.round(h / 2.6));
  for (let r = 0; r < rows; r++) {
    const ry = y + (r + 0.5) * (h / rows);
    ctx.strokeStyle = rgb(deepColor, 0.22 + rng() * 0.14);
    ctx.lineWidth = 0.75;
    ctx.beginPath();
    let cx = x;
    while (cx < x + w) {
      const seg = 10 + rng() * 24;
      const gap = 1.5 + rng() * 3.5;
      ctx.moveTo(cx, ry + (rng() - 0.5) * 0.5);
      ctx.lineTo(Math.min(x + w, cx + seg), ry + (rng() - 0.5) * 0.5);
      cx += seg + gap;
    }
    ctx.stroke();
  }
  ctx.restore();
}

/** Aquatint / damp-paper watercolour band (Mordant). */
function fillAquatintBand(ctx, x, y, w, h, color, deepColor, rnd, rng) {
  if (w <= 0 || h <= 0) return;
  ctx.save();
  ctx.beginPath();
  ctx.rect(x, y, w, h);
  ctx.clip();

  // Soft warm mineral wash
  const grad = ctx.createLinearGradient(x, y, x, y + h);
  grad.addColorStop(0, rgb(deepColor, 0.68));
  grad.addColorStop(0.18, rgb(color, 0.72));
  grad.addColorStop(0.82, rgb(color, 0.68));
  grad.addColorStop(1, rgb(deepColor, 0.72));
  ctx.fillStyle = grad;
  ctx.fillRect(x, y, w, h);

  // Subtle pigment granulation blotches along damp paper fibers
  const specks = Math.min(220, Math.max(16, Math.round((w * h) / 48)));
  for (let i = 0; i < specks; i++) {
    const px = x + rng() * w;
    const py = y + rng() * h;
    const pr = 1 + rng() * 3.2;
    ctx.fillStyle = rgb(rng() < 0.5 ? deepColor : color, 0.08 + rng() * 0.10);
    ctx.beginPath();
    ctx.ellipse(px, py, pr * 2.4, pr * 0.7, 0, 0, Math.PI * 2);
    ctx.fill();
  }

  // Fine bitten top & bottom pigment tide-lines
  ctx.strokeStyle = rgb(deepColor, 0.48);
  ctx.lineWidth = 0.85;
  etchedLine(ctx, x, y + 0.5, x + w, y + 0.5, rnd, 0.45, Math.max(8, Math.round(w / 24)));
  etchedLine(ctx, x, y + h - 0.5, x + w, y + h - 0.5, rnd, 0.45, Math.max(8, Math.round(w / 24)));
  ctx.restore();
}

/**
 * Paint ONE closed flat book onto `ctx` at `geom`:
 *   geom: { x, yBot, w, blockH, boardH, spineW, overhang }
 *   where `x` is the left edge of the curved cloth spine, `yBot` is the resting bottom of the bottom board.
 * Returns exact hit coordinates for the book, every straight horizontal band, and every paper slip.
 */
function paintFlatBook(ctx, book, geom, opts) {
  const { x, yBot, w, blockH, boardH, spineW, overhang } = geom;
  const { theme, dark, pal, detailed = true, selected = false, activeBandId = null, hoveredBandId = null, showRibbon = true } = opts;

  const isProof = theme === 'proof';
  const isMordant = theme === 'mordant';
  const isLegenda = theme === 'legenda';

  const seed = seedOf(book.id);
  const rnd = wander(seed % 9973);
  const rng = makeRng(seed);

  const cloth = clothTone(book.spineColor, dark);
  const clothDark = mix(cloth, [10, 10, 14], 0.44);
  const clothHi = mix(cloth, [245, 240, 230], dark ? 0.36 : 0.28);

  const boardBotY = yBot - boardH;
  const pageBotY = boardBotY;
  const pageTopY = pageBotY - blockH;
  const boardTopY = pageTopY - boardH;

  const pageX = x + spineW;
  const pageW = Math.max(24, w - spineW - overhang);
  const boardRight = x + w;

  // 1. Contact shadow beneath the bottom board onto the table or book below.
  ctx.save();
  const shGrad = ctx.createLinearGradient(x, yBot - 1, x, yBot + (detailed ? 7 : 4));
  shGrad.addColorStop(0, rgb(pal.shadow, dark ? 0.55 : 0.22));
  shGrad.addColorStop(1, rgb(pal.shadow, 0));
  ctx.fillStyle = shGrad;
  ctx.fillRect(x + 2, yBot, w - 2, detailed ? 7 : 4);
  ctx.restore();

  // Compute subtly uneven right fore-edge contour (signature gatherings slightly offset like a real read book).
  const sigCount = clamp(Math.round(blockH / (detailed ? 11 : 7)), 2, 18);
  const sigOffsets = Array.from({ length: sigCount + 1 }, (_, i) => {
    const jitter = detailed ? 2.4 : 1.1;
    return rnd(i * 1.37 + 3) * jitter;
  });
  const rightEdgeAt = y => {
    const t = clamp((pageBotY - y) / Math.max(1, blockH), 0, 1) * sigCount;
    const idx = Math.min(sigCount - 1, Math.floor(t));
    const f = t - idx;
    return pageX + pageW + sigOffsets[idx] * (1 - f) + sigOffsets[idx + 1] * f;
  };

  // Build uneven page-block clipping path.
  const tracePageBlock = () => {
    ctx.beginPath();
    ctx.moveTo(pageX, pageTopY);
    const steps = Math.max(4, sigCount * 2);
    for (let i = 0; i <= steps; i++) {
      const py = pageTopY + (blockH * i) / steps;
      ctx.lineTo(rightEdgeAt(py), py);
    }
    ctx.lineTo(pageX, pageBotY);
    ctx.closePath();
  };

  // 2. Page block base + page-by-page leaves + straight horizontal bands + reread darkening.
  const bandRects = new Map();
  ctx.save();
  tracePageBlock();
  ctx.clip();

  // Base pale paper stock with subtle cylindrical light across the fore-edge.
  const pGrad = ctx.createLinearGradient(pageX, pageTopY, pageX + pageW, pageTopY);
  pGrad.addColorStop(0, rgb(pal.paperLo));
  pGrad.addColorStop(0.08, rgb(pal.paper));
  pGrad.addColorStop(0.55, rgb(pal.paperHi));
  pGrad.addColorStop(0.92, rgb(pal.paper));
  pGrad.addColorStop(1, rgb(pal.paperLo));
  ctx.fillStyle = pGrad;
  ctx.fillRect(pageX - 2, pageTopY, pageW + 10, blockH);

  // Page-by-page horizontal leaf striations (drawn in each theme's hand).
  const leafStep = detailed ? clamp(blockH / Math.min(book.pages, 90), 2.1, 3.8) : clamp(blockH / Math.min(book.pages, 24), 2.2, 4.0);
  const leafCount = Math.max(2, Math.floor(blockH / leafStep));
  const sigEvery = Math.max(4, Math.round(leafCount / Math.max(2, sigCount)));

  for (let i = 1; i < leafCount; i++) {
    const ly = pageBotY - (i / leafCount) * blockH;
    const isSig = i % sigEvery === 0;
    const re = rightEdgeAt(ly);
    if (isProof) {
      ctx.strokeStyle = rgb(pal.leaf, isSig ? 0.34 : 0.16);
      ctx.lineWidth = isSig ? 1.0 : 0.6;
      ctx.beginPath();
      ctx.moveTo(pageX, Math.round(ly) + 0.5);
      ctx.lineTo(re, Math.round(ly) + 0.5);
      ctx.stroke();
    } else if (isMordant) {
      ctx.strokeStyle = rgb(pal.leaf, isSig ? 0.30 : 0.14);
      ctx.lineWidth = isSig ? 0.95 : 0.55;
      etchedLine(ctx, pageX, ly, re, ly, rnd, detailed ? 0.55 : 0.25, detailed ? 14 : 5);
    } else if (isLegenda) {
      ctx.strokeStyle = rgb(pal.leaf, isSig ? 0.28 : 0.13);
      ctx.lineWidth = isSig ? 0.9 : 0.55;
      ctx.beginPath();
      ctx.moveTo(pageX + 1, ly + rnd(i * 1.1) * 0.4);
      ctx.lineTo(re - (isSig ? 0 : rng() * 3), ly + rnd(i * 1.9) * 0.4);
      ctx.stroke();
    } else {
      ctx.strokeStyle = rgb(pal.leaf, isSig ? 0.28 : 0.14);
      ctx.lineWidth = isSig ? 0.9 : 0.55;
      ctx.beginPath();
      ctx.moveTo(pageX, ly);
      ctx.lineTo(re, ly);
      ctx.stroke();
    }
  }

  // Straight horizontal sitting bands (strictly honest [f0, f1], colour = hour of day).
  book.sittings.forEach(band => {
    const y1 = pageBotY - band.f0 * blockH;
    const y2 = pageBotY - band.f1 * blockH;
    const rawH = Math.abs(y1 - y2);
    const minH = detailed ? 5 : 2.4;
    const hBand = Math.max(minH, rawH);
    const yMid = (y1 + y2) / 2;
    const bTop = clamp(yMid - hBand / 2, pageTopY, pageBotY - hBand);
    const bBot = bTop + hBand;

    const lSpec = LIGHTS[band.light] || LIGHTS.lamp;
    const col = dark ? lSpec.night : lSpec.day;
    const deep = lSpec.deep;
    const bx = pageX;
    const bw = pageW + 5;

    if (band.kind === 'aside' && rawH < 2) {
      ctx.save();
      ctx.strokeStyle = rgb(col, 0.9);
      ctx.lineWidth = detailed ? 2.2 : 1.4;
      ctx.setLineDash(detailed ? [5, 3] : [2, 2]);
      ctx.beginPath();
      ctx.moveTo(bx, yMid);
      ctx.lineTo(bx + bw, yMid);
      ctx.stroke();
      ctx.restore();
    } else if (isProof) {
      // Press-plate risograph: light tint + crisp Bayer ordered halftone screen!
      ctx.fillStyle = rgb(col, dark ? 0.30 : 0.24);
      ctx.fillRect(bx, bTop, bw, hBand);
      const cell = detailed ? 2 : 1.5;
      fillHalftone(ctx, bx, bTop, bw, hBand, col, dark ? 0.62 : 0.56, cell, 0, 0);
      // Crisp plate boundary line
      ctx.fillStyle = rgb(deep, 0.45);
      ctx.fillRect(bx, bTop, bw, 0.8);
    } else if (isMordant) {
      fillAquatintBand(ctx, bx, bTop, bw, hBand, col, deep, rnd, rng);
    } else if (isLegenda) {
      fillPencilBand(ctx, bx, bTop, bw, hBand, col, deep, rng, false);
    } else {
      ctx.fillStyle = rgb(col, dark ? 0.78 : 0.72);
      ctx.fillRect(bx, bTop, bw, hBand);
      ctx.fillStyle = rgb(deep, 0.35);
      ctx.fillRect(bx, bTop, bw, 0.75);
    }

    bandRects.set(band.id, { x: pageX, y: bTop, w: pageW, h: hBand, yMid });
  });

  // Reread overlap darkening ("pages you came back to are a little darker").
  for (const seg of book.reread || []) {
    const ryTop = pageBotY - seg.f1 * blockH;
    const ryBot = pageBotY - seg.f0 * blockH;
    const rh = Math.max(1.5, ryBot - ryTop);
    if (isProof) {
      fillHalftone(ctx, pageX, ryTop, pageW + 5, rh, [14, 14, 22], seg.depth >= 3 ? 0.46 : 0.32, detailed ? 2 : 1.5, 3, 2);
    } else if (isLegenda) {
      fillPencilBand(ctx, pageX, ryTop, pageW + 5, rh, [34, 28, 42], [18, 16, 26], rng, true);
    } else {
      ctx.fillStyle = rgb([18, 14, 22], seg.depth >= 3 ? 0.34 : 0.22);
      ctx.fillRect(pageX, ryTop, pageW + 5, rh);
    }
  }

  // Shadow cast beneath the overhanging top cover board & subtle bottom crease.
  const topShH = Math.min(detailed ? 5 : 2.4, blockH * 0.18);
  if (isProof) {
    fillHalftone(ctx, pageX, pageTopY, pageW + 5, topShH, [12, 13, 18], dark ? 0.22 : 0.15, detailed ? 2 : 1.5, 1, 1);
  } else if (isMordant) {
    ctx.strokeStyle = rgb(pal.leaf, 0.26);
    ctx.lineWidth = 0.65;
    for (let hx = pageX + 2; hx < pageX + pageW; hx += detailed ? 5 : 4) {
      ctx.beginPath();
      ctx.moveTo(hx, pageTopY);
      ctx.lineTo(hx - topShH * 0.65, pageTopY + topShH);
      ctx.stroke();
    }
  } else {
    const tg = ctx.createLinearGradient(0, pageTopY, 0, pageTopY + topShH);
    tg.addColorStop(0, rgb(pal.shadow, dark ? 0.34 : 0.18));
    tg.addColorStop(1, rgb(pal.shadow, 0));
    ctx.fillStyle = tg;
    ctx.fillRect(pageX, pageTopY, pageW + 5, topShH);
  }

  // Spine-side inner crease shadow on the pages.
  const creaseW = Math.min(detailed ? 14 : 6, pageW * 0.08);
  const cg = ctx.createLinearGradient(pageX, 0, pageX + creaseW, 0);
  cg.addColorStop(0, rgb(pal.shadow, dark ? 0.42 : 0.22));
  cg.addColorStop(1, rgb(pal.shadow, 0));
  ctx.fillStyle = cg;
  ctx.fillRect(pageX, pageTopY, creaseW, blockH);

  ctx.restore(); // end page-block clip

  // Crisp right fore-edge deckle contour stroke (Mordant etching / Legenda ink / Proof hairline).
  ctx.save();
  ctx.beginPath();
  const rSteps = Math.max(4, sigCount * 2);
  for (let i = 0; i <= rSteps; i++) {
    const py = pageTopY + (blockH * i) / rSteps;
    const rx = rightEdgeAt(py);
    if (i === 0) ctx.moveTo(rx, py);
    else ctx.lineTo(rx, py);
  }
  ctx.strokeStyle = rgb(pal.leaf, isLegenda ? 0.55 : isMordant ? 0.50 : 0.36);
  ctx.lineWidth = isLegenda ? 1.05 : 0.85;
  ctx.stroke();
  ctx.restore();

  // 3. Slightly rounded cloth spine at the LEFT end (curved C-profile wrapping top board to bottom board).
  const fullH = blockH + boardH * 2;
  const spineCurve = Math.max(4, spineW * 0.68);
  const traceSpine = () => {
    ctx.beginPath();
    ctx.moveTo(pageX, boardTopY);
    ctx.lineTo(x + spineCurve * 0.5, boardTopY);
    ctx.bezierCurveTo(
      x - spineCurve * 0.25, boardTopY + fullH * 0.14,
      x - spineCurve * 0.25, yBot - fullH * 0.14,
      x + spineCurve * 0.5, yBot,
    );
    ctx.lineTo(pageX, yBot);
    ctx.closePath();
  };

  ctx.save();
  traceSpine();
  ctx.clip();

  if (isProof) {
    // Base cloth + Bayer halftone cylindrical curve shadow
    ctx.fillStyle = rgb(cloth);
    ctx.fillRect(x - spineCurve, boardTopY, spineW + spineCurve, fullH);
    fillHalftone(ctx, x - spineCurve, boardTopY + fullH * 0.56, spineW + spineCurve, fullH * 0.44, clothDark, 0.56, detailed ? 2 : 1.5, 0, 0);
    fillHalftone(ctx, x - spineCurve, boardTopY + fullH * 0.08, spineW + spineCurve, fullH * 0.24, clothHi, 0.34, detailed ? 2 : 1.5, 2, 1);
  } else {
    const sg = ctx.createLinearGradient(0, boardTopY, 0, yBot);
    sg.addColorStop(0, rgb(clothHi));
    sg.addColorStop(0.24, rgb(cloth));
    sg.addColorStop(0.76, rgb(cloth));
    sg.addColorStop(1, rgb(clothDark));
    ctx.fillStyle = sg;
    ctx.fillRect(x - spineCurve, boardTopY, spineW + spineCurve, fullH);

    if (isMordant) {
      // Copperplate cross-hatched cylindrical shading on the lower curved spine
      ctx.strokeStyle = rgb(clothDark, 0.55);
      ctx.lineWidth = 0.7;
      for (let sy = boardTopY + fullH * 0.45; sy < yBot; sy += detailed ? 3.2 : 2.5) {
        etchedLine(ctx, x - 2, sy, pageX, sy + 2, rnd, 0.35, 5);
      }
      for (let sx = x; sx < pageX; sx += detailed ? 4 : 3) {
        ctx.beginPath();
        ctx.moveTo(sx, boardTopY + fullH * 0.55);
        ctx.lineTo(sx - 3, yBot);
        ctx.stroke();
      }
    } else if (isLegenda) {
      // Coloured pencil texture strokes across the rounded spine
      fillPencilBand(ctx, x - spineCurve, boardTopY, spineW + spineCurve, fullH, cloth, clothDark, rng, false);
    }
  }

  // Spine French-joint groove where cloth meets the page block + subtle raised band ticks
  ctx.strokeStyle = rgb(clothDark, 0.72);
  ctx.lineWidth = detailed ? 1.3 : 0.9;
  ctx.beginPath();
  ctx.moveTo(pageX - 1.5, boardTopY);
  ctx.lineTo(pageX - 1.5, yBot);
  ctx.stroke();
  ctx.strokeStyle = rgb(clothHi, 0.45);
  ctx.lineWidth = 0.8;
  ctx.beginPath();
  ctx.moveTo(pageX - 2.6, boardTopY + 1);
  ctx.lineTo(pageX - 2.6, yBot - 1);
  ctx.stroke();
  ctx.restore();

  // Subtle woven headband peeking at spine inner corners
  if (detailed) {
    ctx.fillStyle = rgb(pal.slip, 0.85);
    ctx.fillRect(pageX - 1, pageTopY, 2.5, 3);
    ctx.fillRect(pageX - 1, pageBotY - 3, 2.5, 3);
  }

  // 4. Overhanging hardcover boards (top & bottom) + cream endpaper lining.
  const drawBoard = (by, isTop) => {
    ctx.fillStyle = rgb(isTop ? mix(cloth, clothHi, 0.14) : mix(cloth, clothDark, 0.18));
    ctx.fillRect(pageX - 1, by, boardRight - pageX + 1, boardH);
    // Crisp top bevel light
    ctx.fillStyle = rgb(clothHi, dark ? 0.32 : 0.40);
    ctx.fillRect(pageX - 1, by, boardRight - pageX + 1, 1);
    // Bottom board edge shadow
    ctx.fillStyle = rgb(clothDark, 0.55);
    ctx.fillRect(pageX - 1, by + boardH - 1, boardRight - pageX + 1, 1);
    // Thin ivory endpaper lining facing the page block
    ctx.fillStyle = rgb(pal.paperHi, 0.85);
    ctx.fillRect(pageX, isTop ? by + boardH - 0.8 : by, pageW, 0.9);
  };
  drawBoard(boardTopY, true);
  drawBoard(boardBotY, false);

  // Outer book contour stroke in Mordant (etched burin) & Legenda (fountain-pen ink).
  if (isMordant || isLegenda) {
    ctx.save();
    ctx.strokeStyle = rgb(pal.outline, isLegenda ? (dark ? 0.42 : 0.65) : (dark ? 0.34 : 0.55));
    ctx.lineWidth = isLegenda ? 1.1 : 0.9;
    traceSpine();
    ctx.stroke();
    etchedLine(ctx, pageX - 1, boardTopY, boardRight, boardTopY, rnd, isLegenda ? 0.45 : 0.35, detailed ? 18 : 6);
    etchedLine(ctx, pageX - 1, yBot, boardRight, yBot, rnd, isLegenda ? 0.45 : 0.35, detailed ? 18 : 6);
    if (isLegenda && detailed) {
      // Subtle lifted-pen second pass on top board edge
      ctx.strokeStyle = rgb(pal.outline, dark ? 0.20 : 0.32);
      ctx.lineWidth = 0.7;
      etchedLine(ctx, pageX + 6, boardTopY - 0.8, boardRight - 8, boardTopY - 0.4, rnd, 0.55, 14);
    }
    ctx.restore();
  }

  // 5. Silk bookmark ribbon hanging out from the highest read page!
  if (showRibbon && book.highestFrac > 0.01 && !book.finished && detailed) {
    const ry = clamp(pageBotY - book.highestFrac * blockH, pageTopY + 5, pageBotY - 5);
    const rx = rightEdgeAt(ry);
    const rLen = clamp((yBot - ry) + 18, 22, 74);
    const sway = 8 + (seed % 7);
    const ribW = detailed ? 5.5 : 3.5;
    const ribCol = selected ? pal.accent : mix(cloth, pal.accent, 0.55);
    const ribDark = mix(ribCol, [12, 10, 16], 0.36);

    ctx.save();
    // Soft ribbon shadow
    ctx.strokeStyle = rgb(pal.shadow, dark ? 0.45 : 0.20);
    ctx.lineWidth = ribW;
    ctx.lineCap = 'butt';
    ctx.beginPath();
    ctx.moveTo(rx - 2, ry + 1.5);
    ctx.bezierCurveTo(rx + sway + 5, ry + 3, rx + sway + 3, ry + rLen * 0.58, rx + sway - 1, ry + rLen);
    ctx.stroke();

    // Ribbon body
    ctx.beginPath();
    ctx.moveTo(rx - 3, ry - ribW * 0.35);
    ctx.bezierCurveTo(rx + sway + 4, ry - 1, rx + sway + 4, ry + rLen * 0.55, rx + sway, ry + rLen);
    // Classic swallowtail / V-notch tip
    ctx.lineTo(rx + sway - ribW * 0.5, ry + rLen - 4.5);
    ctx.lineTo(rx + sway - ribW, ry + rLen);
    ctx.bezierCurveTo(rx + sway - ribW + 3, ry + rLen * 0.55, rx + sway - ribW + 3, ry + 2, rx - 3, ry + ribW * 0.45);
    ctx.closePath();
    ctx.fillStyle = rgb(ribCol, 0.94);
    ctx.fill();
    ctx.strokeStyle = rgb(ribDark, 0.6);
    ctx.lineWidth = 0.7;
    ctx.stroke();
    ctx.restore();
  }

  // 6. Protruding paper slips for marks and written notes ("pages you marked or wrote a note on visible as slips").
  const slipRects = [];
  if (book.slips?.length) {
    const minGap = detailed ? 8 : 5;
    let lastY = Infinity;
    for (const slip of book.slips) {
      const sy = pageBotY - slip.f * blockH;
      if (Math.abs(lastY - sy) < minGap && !slip.hasNote) continue;
      lastY = sy;
      const sx = rightEdgeAt(sy) - 1;
      const len = detailed ? (slip.hasNote ? 28 : 16) : (slip.hasNote ? 10 : 6);
      const thick = detailed ? (slip.hasNote ? 6.2 : 3.8) : (slip.hasNote ? 3.0 : 2.0);
      const tilt = rnd(sy * 0.31) * (detailed ? 1.6 : 0.6);

      ctx.save();
      // Slip shadow
      ctx.fillStyle = rgb(pal.shadow, dark ? 0.46 : 0.20);
      ctx.beginPath();
      ctx.moveTo(sx, sy - thick / 2 + 1.5);
      ctx.lineTo(sx + len, sy - thick / 2 + tilt + 1.5);
      ctx.lineTo(sx + len - (detailed ? 1.8 : 0.6), sy + thick / 2 + tilt + 1.5);
      ctx.lineTo(sx, sy + thick / 2 + 1.5);
      ctx.closePath();
      ctx.fill();

      // Slip paper tab
      ctx.beginPath();
      ctx.moveTo(sx, sy - thick / 2);
      ctx.lineTo(sx + len, sy - thick / 2 + tilt);
      ctx.lineTo(sx + len - (detailed ? 2.0 : 0.6), sy + thick / 2 + tilt);
      ctx.lineTo(sx, sy + thick / 2);
      ctx.closePath();
      ctx.fillStyle = rgb(pal.slip);
      ctx.fill();
      ctx.strokeStyle = rgb(slip.hasNote ? pal.you : pal.slipMark, detailed ? 0.9 : 0.8);
      ctx.lineWidth = detailed ? 1.0 : 0.7;
      ctx.stroke();

      // Written note slips carry a distinct ink tip in your own colour (--p-you)
      if (slip.hasNote) {
        ctx.strokeStyle = rgb(pal.you, 0.95);
        ctx.lineWidth = detailed ? 2.2 : 1.3;
        ctx.beginPath();
        ctx.moveTo(sx + len - (detailed ? 4.5 : 2), sy - thick / 2 + tilt + 0.8);
        ctx.lineTo(sx + len - (detailed ? 5.2 : 2.2), sy + thick / 2 + tilt - 0.8);
        ctx.stroke();
      }
      ctx.restore();

      slipRects.push({ slip, x: sx, y: sy - thick / 2, w: len, h: thick, yMid: sy });
    }
  }

  // Active/hovered band crisp frame
  if (activeBandId && bandRects.has(activeBandId)) {
    const br = bandRects.get(activeBandId);
    ctx.save();
    ctx.strokeStyle = rgb(pal.accent, 0.98);
    ctx.lineWidth = 2;
    ctx.strokeRect(br.x - 1, br.y - 0.5, br.w + 3, br.h + 1);
    ctx.restore();
  } else if (hoveredBandId && bandRects.has(hoveredBandId)) {
    const br = bandRects.get(hoveredBandId);
    ctx.save();
    ctx.strokeStyle = rgb(pal.accent, 0.65);
    ctx.lineWidth = 1.3;
    ctx.strokeRect(br.x - 0.5, br.y, br.w + 2, br.h);
    ctx.restore();
  }

  // Selected book indicator along the left spine edge when stacked among others
  if (selected && !detailed) {
    ctx.save();
    ctx.strokeStyle = rgb(pal.accent, 0.96);
    ctx.lineWidth = 2.2;
    ctx.strokeRect(x - 1.5, boardTopY - 1, w + 3, fullH + 2);
    ctx.restore();
  }

  return {
    book,
    x, yTop: boardTopY, yBot, w, fullH, pageX, pageW, pageTopY, pageBotY,
    bandRects,
    slipRects,
  };
}

function setupStage(host, width, height) {
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  const canvas = h('canvas', {
    class: 'fe-canvas',
    width: Math.round(width * dpr),
    height: Math.round(height * dpr),
    style: { width: width + 'px', height: height + 'px' },
    'aria-hidden': 'true',
  });
  const ctx = canvas.getContext('2d');
  ctx.scale(dpr, dpr);

  const svg = shape('svg', {
    class: 'fe-svg-overlay',
    viewBox: `0 0 ${width} ${height}`,
    width: String(width),
    height: String(height),
  });
  host.replaceChildren(canvas, svg);
  return { canvas, ctx, svg };
}

function addInteractiveBandAndSlips(svg, drawn, opts) {
  const { book, bandRects, slipRects, yTop, pageX, pageW } = drawn;
  const { activeBandId, onHoverBand, onPressBand, onHoverSlip, onPressSlip, describeBand } = opts;

  if (onPressBand) {
    const entries = book.sittings.map(b => [b, bandRects.get(b.id)]).filter(([, r]) => r);
    const group = shape('g', { class: 'fe-book', 'data-book': book.id });
    svg.append(group);

    entries.forEach(([band, r], idx) => {
      const hitH = Math.max(14, r.h);
      const hitY = clamp(r.yMid - hitH / 2, drawn.pageTopY, Math.max(drawn.pageTopY, drawn.pageBotY - hitH));
      const isActive = activeBandId === band.id;
      const g = shape('g', { class: 'fe-band', 'data-band': band.id });
      const hit = shape('rect', {
        x: r.x, y: hitY, width: r.w, height: hitH,
        fill: 'transparent',
        class: 'fe-band-hit',
        role: 'button',
        tabindex: isActive ? '0' : (idx === entries.length - 1 && !activeBandId ? '0' : '-1'),
        'aria-label': describeBand ? describeBand(band, book) : `${book.short}, ${band.date}`,
        'aria-pressed': String(isActive),
      });
      const anchor = {
        x: r.x + r.w,
        xMid: r.x + r.w / 2,
        y: r.yMid,
        bookTop: opts.stackTop != null ? opts.stackTop : yTop,
        bookX: pageX,
        bookW: pageW,
      };
      hit.addEventListener('click', e => { e.stopPropagation(); onPressBand(band, book, anchor); });
      hit.addEventListener('pointerenter', () => onHoverBand?.(band, book, anchor));
      hit.addEventListener('pointerleave', () => onHoverBand?.(null, null, null));
      hit.addEventListener('focus', () => onHoverBand?.(band, book, anchor));
      hit.addEventListener('keydown', e => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault(); e.stopPropagation();
          onPressBand(band, book, anchor);
        } else if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
          e.preventDefault(); e.stopPropagation();
          const allHits = [...group.querySelectorAll('.fe-band-hit')];
          const cur = allHits.indexOf(hit);
          const next = allHits[clamp(cur + (e.key === 'ArrowUp' ? 1 : -1), 0, allHits.length - 1)];
          if (next && next !== hit) { hit.tabIndex = -1; next.tabIndex = 0; next.focus(); }
        }
      });
      g.append(hit);
      group.append(g);
    });

    for (const sr of slipRects) {
      if (!onPressSlip) continue;
      const hit = shape('rect', {
        x: sr.x - 2, y: sr.yMid - 8, width: sr.w + 10, height: 16,
        fill: 'transparent',
        class: 'fe-slip-hit',
        role: 'button',
        tabindex: '0',
        'aria-label': (sr.slip.hasNote ? 'Note: ' + sr.slip.note : 'Mark: ' + sr.slip.quote).slice(0, 120),
      });
      hit.addEventListener('click', e => { e.stopPropagation(); onPressSlip(sr.slip, book); });
      hit.addEventListener('pointerenter', () => onHoverSlip?.(sr.slip, book));
      hit.addEventListener('pointerleave', () => onHoverSlip?.(null, null));
      hit.addEventListener('focus', () => onHoverSlip?.(sr.slip, book));
      hit.addEventListener('blur', () => onHoverSlip?.(null, null));
      hit.addEventListener('keydown', e => {
        if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); e.stopPropagation(); onPressSlip(sr.slip, book); }
      });
      group.append(hit);
    }
  }
}

/**
 * Draw ONE wide, low closed book lying flat on the table (Evening view, or Close-Up bench below the Year piles).
 */
export function drawFlatCloseUp(host, book, opts = {}) {
  const {
    width = 620,
    height = 300,
    maxPages = 769,
    dark = false,
    theme = 'proof',
    compact = false,
    activeBandId = null,
    hoveredBandId = null,
  } = opts;

  const pal = paletteFor(theme, dark, host);
  const { ctx, svg } = setupStage(host, width, height);
  svg.setAttribute('role', 'group');
  svg.setAttribute('aria-label', opts.describeBook ? opts.describeBook(book) : book.title);

  const padL = 14;
  const padR = 52; // space for protruding paper slips & silk ribbon
  const padBot = 34;
  const yBase = height - padBot;

  const bookW = clamp(width - padL - padR, 300, compact ? 640 : 760);
  const refPages = Math.max(compact ? 620 : 720, maxPages, book.pages);
  const maxThick = Math.min(height - padBot - 24, Math.round(bookW * (compact ? 0.28 : 0.34)));
  const blockH = clamp(Math.round((book.pages / refPages) * maxThick), compact ? 56 : 74, maxThick);
  const boardH = compact ? 6 : 8;
  const spineW = clamp(Math.round(blockH * 0.16), 14, 28);
  const overhang = compact ? 5 : 6.5;
  const x = padL;

  // Tabletop hairline resting firmly beneath the book
  ctx.strokeStyle = rgb(pal.ink, dark ? 0.18 : 0.22);
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(0, yBase + 0.5);
  ctx.lineTo(Math.min(width, x + bookW + 42), yBase + 0.5);
  ctx.stroke();

  const drawn = paintFlatBook(ctx, book, { x, yBot: yBase, w: bookW, blockH, boardH, spineW, overhang }, {
    theme, dark, pal, detailed: true, selected: true, activeBandId, hoveredBandId, showRibbon: true,
  });

  addInteractiveBandAndSlips(svg, drawn, opts);
  return drawn;
}

/**
 * Draw a WEEK of books stacked flat on the reading table (each ~380-420px wide, true-to-scale thickness,
 * thickest lower so the stack stands naturally, slightly offset by hand, titles neatly beside each spine).
 */
export function drawWeekStack(host, books, opts = {}) {
  const {
    width = 760,
    height = 500,
    dark = false,
    theme = 'proof',
    selectedBookId = null,
    activeBandId = null,
    hoveredBandId = null,
    onSelectBook,
  } = opts;

  const pal = paletteFor(theme, dark, host);
  const { ctx, svg } = setupStage(host, width, height);
  svg.setAttribute('role', 'group');
  svg.setAttribute('aria-label', 'Books read this week');

  // Sort heaviest/thickest to the bottom of the stack so the pile is physically stable.
  const ordered = [...books].sort((a, b) => b.pages - a.pages || a.lastDate.localeCompare(b.lastDate));
  const totalPages = ordered.reduce((s, b) => s + b.pages, 0);

  const labelCol = clamp(Math.round(width * 0.17), 116, 160);
  const padR = 54;
  const padTop = 96;
  const padBot = 34;
  const availH = Math.max(220, height - padTop - padBot);
  const boardH = 6.5;
  const boardsTotal = ordered.length * boardH * 2;
  const maxStackPagesH = Math.max(120, availH - boardsTotal - 12);
  // True linear scale shared across every book in the stack!
  const pxPerPage = Math.min(0.32, maxStackPagesH / Math.max(300, totalPages));
  const baseW = clamp(width - labelCol - padR - 30, 300, 560);
  const yBase = height - padBot;

  // Tabletop line across the full stack width
  ctx.strokeStyle = rgb(pal.ink, dark ? 0.18 : 0.22);
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(0, yBase + 0.5);
  ctx.lineTo(Math.min(width, labelCol + baseW + 48), yBase + 0.5);
  ctx.stroke();

  // Precompute top of the entire stack so an inline correction slip floats cleanly above all stacked books.
  let stackTop = yBase;
  ordered.forEach(book => { stackTop -= Math.max(24, Math.round(book.pages * pxPerPage)) + boardH * 2; });

  let cursorY = yBase;
  const drawnBooks = [];
  const offsets = [0, 14, -10, 16, -8, 10];

  ordered.forEach((book, idx) => {
    const blockH = Math.max(24, Math.round(book.pages * pxPerPage));
    const widthScale = clamp(book.heightMm / 215, 0.90, 1.05);
    const w = Math.round(baseW * widthScale);
    const x = labelCol + 14 + offsets[idx % offsets.length];
    const spineW = clamp(Math.round(blockH * 0.18), 11, 22);
    const overhang = 5;
    const isSel = book.id === selectedBookId;

    const drawn = paintFlatBook(ctx, book, { x, yBot: cursorY, w, blockH, boardH, spineW, overhang }, {
      theme, dark, pal, detailed: true, selected: isSel,
      activeBandId: activeBandId,
      hoveredBandId: hoveredBandId,
      showRibbon: true,
    });
    drawnBooks.push(drawn);

    // Book title neatly right-aligned beside its curved spine on the left.
    const midY = (drawn.yTop + drawn.yBot) / 2;
    const cap = shape('text', {
      x: String(labelCol),
      y: String(Math.round(midY + 4)),
      'text-anchor': 'end',
      class: 'fe-stack-label' + (isSel ? ' is-selected' : ''),
      role: 'button',
      tabindex: isSel ? '0' : '-1',
      'aria-label': opts.describeBook ? opts.describeBook(book) : book.title,
      'aria-pressed': String(isSel),
    });
    cap.textContent = book.short.length > 20 ? book.short.slice(0, 19).trimEnd() + '…' : book.short;
    cap.addEventListener('click', () => onSelectBook?.(book));
    cap.addEventListener('keydown', e => {
      if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onSelectBook?.(book, true); }
    });
    svg.append(cap);

    // Spine hit button to select the book cleanly
    const spineHit = shape('rect', {
      x: x - 2, y: drawn.yTop, width: spineW + 6, height: drawn.fullH,
      fill: 'transparent', class: 'fe-book-hit',
      role: 'button', tabindex: '-1',
      'aria-label': opts.describeBook ? opts.describeBook(book) : book.title,
    });
    spineHit.addEventListener('click', () => onSelectBook?.(book));
    svg.append(spineHit);

    // All straight horizontal bands and mark slips in every stacked book are directly interactive!
    addInteractiveBandAndSlips(svg, drawn, { ...opts, stackTop });

    cursorY = drawn.yTop;
  });

  return { drawnBooks, yBase };
}

/**
 * Draw a YEAR (or multi-month gap) as monthly piles of flat books resting along a full-width reading table.
 * Empty months (e.g. a 3-month gap) stay open bare tabletop with the quiet month name beneath.
 */
export function drawYearPiles(host, model, opts = {}) {
  const {
    width = 1760,
    height = 420,
    dark = false,
    theme = 'proof',
    selectedBookId = null,
    onSelectBook,
    onHoverBook,
    describeBook,
  } = opts;

  const pal = paletteFor(theme, dark, host);
  const { piles } = model;
  const nPiles = Math.max(1, piles.length);

  const padL = 8;
  const padR = 16;
  const padTop = 34;
  const padBot = 34;
  const yBase = height - padBot;
  const availH = Math.max(140, yBase - padTop - 8);

  // Fit all 12 monthly piles cleanly across the full tabletop width!
  const availW = Math.max(600, width - padL - padR);
  const gap = clamp(Math.round(availW * 0.015), 14, 28);
  const pileW = clamp(Math.floor((availW - gap * (nPiles - 1)) / nPiles), 84, 156);
  const totalW = nPiles * pileW + (nPiles - 1) * gap;
  const svgW = Math.max(width, totalW + padL + padR);
  const startX = totalW < width - padL - padR ? Math.round((svgW - totalW) / 2) : padL;

  const { ctx, svg } = setupStage(host, svgW, height);
  svg.setAttribute('role', 'group');
  svg.setAttribute('aria-label', `Books read in ${model.year}, stacked by month`);

  // Shared honest thickness scale across every book in every month!
  const boardH = 3.5;
  const tallestPileMetric = Math.max(
    420,
    ...piles.map(p => p.totalPages + p.books.length * 75),
  );
  const pxPerPage = Math.min(0.14, (availH - 10) / tallestPileMetric);

  // Tabletop hairline running end-to-end beneath all monthly piles
  ctx.strokeStyle = rgb(pal.ink, dark ? 0.20 : 0.24);
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(Math.max(0, startX - 6), yBase + 0.5);
  ctx.lineTo(Math.min(svgW, startX + totalW + 10), yBase + 0.5);
  ctx.stroke();

  const bookGeoms = new Map();
  const hitOrder = [];

  piles.forEach((pile, pi) => {
    const colX = startX + pi * (pileW + gap);
    let cursorY = yBase;

    // Month name sitting cleanly under the pile (or under the open bare tabletop for an empty month!).
    const mLabel = shape('text', {
      x: String(Math.round(colX + pileW / 2)),
      y: String(yBase + 22),
      'text-anchor': 'middle',
      class: 'fe-month-mark' + (pile.books.length ? '' : ' is-empty'),
    });
    mLabel.textContent = pile.label;
    svg.append(mLabel);

    const offsets = [0, 4, -3, 5, -4, 3, -2, 4];
    pile.books.forEach((book, bi) => {
      const blockH = clamp(Math.round(book.pages * pxPerPage), 9, 64);
      const widthScale = clamp(book.heightMm / 216, 0.88, 1.0);
      const w = Math.round(pileW * widthScale);
      const jitterX = offsets[(pi + bi) % offsets.length];
      const bx = colX + Math.round((pileW - w) / 2) + jitterX;
      const spineW = clamp(Math.round(blockH * 0.24), 7, 13);
      const overhang = 2.5;
      const isSel = book.id === selectedBookId;

      const drawn = paintFlatBook(ctx, book, { x: bx, yBot: cursorY, w, blockH, boardH, spineW, overhang }, {
        theme, dark, pal, detailed: false, selected: isSel, showRibbon: false,
      });
      bookGeoms.set(book.id, drawn);

      const g = shape('g', { class: 'fe-book is-pile-book' + (isSel ? ' is-selected' : ''), 'data-book': book.id });
      const hit = shape('rect', {
        x: bx - 1, y: drawn.yTop, width: w + 8, height: drawn.fullH,
        fill: 'transparent',
        class: 'fe-book-hit',
        role: 'button',
        tabindex: isSel ? '0' : '-1',
        'aria-label': describeBook ? describeBook(book) : book.title,
        'aria-pressed': String(isSel),
      });
      hit.addEventListener('click', () => onSelectBook?.(book));
      hit.addEventListener('pointerenter', () => onHoverBook?.(book, drawn));
      hit.addEventListener('pointerleave', () => onHoverBook?.(null, null));
      hit.addEventListener('focus', () => onHoverBook?.(book, drawn));
      hit.addEventListener('blur', () => onHoverBook?.(null, null));
      hit.addEventListener('keydown', e => {
        if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onSelectBook?.(book, true); }
      });
      g.append(hit);
      svg.append(g);
      hitOrder.push({ book, hit });

      cursorY = drawn.yTop;
    });
  });

  // Keyboard navigation across all books in the monthly piles
  svg.addEventListener('keydown', e => {
    const hit = e.target.closest?.('.fe-book-hit');
    if (!hit) return;
    const i = hitOrder.findIndex(x => x.hit === hit);
    const to = { ArrowLeft: i - 1, ArrowRight: i + 1, ArrowUp: i + 1, ArrowDown: i - 1, Home: 0, End: hitOrder.length - 1 }[e.key];
    if (to == null) return;
    e.preventDefault(); e.stopPropagation();
    const target = hitOrder[clamp(to, 0, hitOrder.length - 1)];
    if (target) onSelectBook?.(target.book, true);
  });

  return { bookGeoms, svgW, height, yBase };
}
