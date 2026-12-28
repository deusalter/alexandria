/* Theme-native Canvas renderer for one closed book lying flat on a table at true thickness.
   Top = front cover (p. 1), bottom = back cover (last page).
   RTL books mirror physically: curved cloth spine on the right, fore-edge and protruding slips on the left.
   Mediums:
     - Proof:   Proof's own two spot inks (--p-you blue, --s-claude vermilion) & 8x8 Bayer halftone (denser = longer)
     - Mordant: copperplate etching (burin lines, cross-hatched spine, damp-paper aquatint wash)
     - Legenda: wax coloured pencil hatching & fountain-pen ink contour
     - Others:  crisp bookbinder ink & wash in each theme's palette
   Caches the static book + slips base layer offscreen so hovering across 2,000 marks stays 60fps. */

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
  morning: { day: [214, 151, 52], night: [222, 162, 68], deep: [152, 98, 24] },
  noon:    { day: [72, 126, 158], night: [88, 145, 178], deep: [40, 82, 112] },
  lamp:    { day: [196, 88, 38],  night: [212, 102, 50], deep: [138, 52, 16] },
  night:   { day: [46, 64, 118],  night: [62, 84, 148],  deep: [26, 38, 80] },
};

function seedOf(str) {
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) h = Math.imul(h ^ str.charCodeAt(i), 16777619);
  return h >>> 0;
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

function wander(seed) {
  return t => Math.sin(t * 1.9 + seed) * 0.55 + Math.sin(t * 3.7 + seed * 1.7) * 0.30 + Math.cos(t * 7.1 + seed * 0.6) * 0.15;
}

function parseColor(raw, fb = [110, 94, 76]) {
  const s = String(raw || '').trim();
  const hex = /^#([0-9a-f]{6})$/i.exec(s);
  if (hex) {
    const n = parseInt(hex[1], 16);
    return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
  }
  const short = /^#([0-9a-f]{3})$/i.exec(s);
  if (short) {
    const v = short[1];
    return [parseInt(v[0] + v[0], 16), parseInt(v[1] + v[1], 16), parseInt(v[2] + v[2], 16)];
  }
  const m = /rgba?\(\s*([\d.]+)[,\s]+([\d.]+)[,\s]+([\d.]+)/.exec(s);
  return m ? [Math.round(+m[1]), Math.round(+m[2]), Math.round(+m[3])] : fb;
}

const rgb = (c, a = 1) => (a >= 1 ? `rgb(${c[0]},${c[1]},${c[2]})` : `rgba(${c[0]},${c[1]},${c[2]},${a.toFixed(3)})`);
const mix = (a, b, t) => [
  Math.round(a[0] + (b[0] - a[0]) * t),
  Math.round(a[1] + (b[1] - a[1]) * t),
  Math.round(a[2] + (b[2] - a[2]) * t),
];
const lum = c => (c[0] * 0.299 + c[1] * 0.587 + c[2] * 0.114) / 255;

function readCssColor(el, prop, fb) {
  return parseColor(getComputedStyle(el).getPropertyValue(prop), fb);
}

function paletteFor(el, theme, dark) {
  const accent = readCssColor(el, '--accent', dark ? [140, 154, 255] : [169, 62, 25]);
  const you = readCssColor(el, '--p-you', accent);
  const secondInk = readCssColor(el, '--s-claude', dark ? [255, 100, 61] : [224, 53, 22]);
  const ink = readCssColor(el, '--ground-ink', dark ? [212, 209, 198] : [36, 32, 28]);
  const soft = readCssColor(el, '--ground-soft', dark ? [148, 146, 138] : [108, 100, 88]);
  const rule = readCssColor(el, '--rule', dark ? [52, 54, 62] : [206, 196, 178]);
  const ground = readCssColor(el, '--ground', dark ? [15, 16, 20] : [243, 237, 221]);

  if (dark) {
    const paper = theme === 'mordant' ? [202, 189, 164] : theme === 'legenda' ? [204, 199, 187] : [206, 201, 189];
    return {
      paper, paperHi: mix(paper, [255, 252, 244], 0.28), paperLo: mix(paper, [20, 18, 16], 0.22),
      leaf: mix(ground, [10, 10, 14], 0.45), outline: mix(ink, [240, 236, 226], 0.15), shadow: [4, 5, 8],
      slip: [232, 228, 218], slipWarm: [214, 208, 192], slipMark: [222, 184, 66],
      accent, you, secondInk, ink, soft, rule, ground,
    };
  }
  const paper = theme === 'mordant' ? [249, 244, 230] : theme === 'proof' ? [245, 244, 237] : [248, 246, 238];
  return {
    paper, paperHi: mix(paper, [255, 255, 252], 0.55), paperLo: mix(paper, [160, 146, 124], 0.22),
    leaf: mix(ink, [46, 36, 24], 0.35), outline: mix(ink, [40, 34, 26], 0.25), shadow: [30, 24, 16],
    slip: [255, 253, 245], slipWarm: [241, 234, 216], slipMark: [208, 150, 36],
    accent, you, secondInk, ink, soft, rule, ground,
  };
}

function clothTone(hex, dark) {
  const base = parseColor(hex, [110, 94, 76]);
  if (dark && lum(base) < 0.28) return mix(base, [175, 170, 160], 0.36);
  if (dark) return mix(base, [215, 210, 200], 0.14);
  return base;
}

function fillHalftone(ctx, x, y, w, h, color, density, cell = 2, px0 = 0, py0 = 0) {
  if (w <= 0 || h <= 0 || density <= 0.01) return;
  ctx.fillStyle = rgb(color);
  const x0 = Math.floor(x / cell) * cell;
  const y0 = Math.floor(y / cell) * cell;
  const x1 = x + w, y1 = y + h;
  for (let py = y0; py < y1; py += cell) {
    const cy = Math.floor(py / cell) + py0;
    const rh = Math.min(cell, y1 - py);
    for (let px = x0; px < x1; px += cell) {
      const cx = Math.floor(px / cell) + px0;
      if (bayer(cx, cy) < density) {
        ctx.fillRect(Math.max(x, px), Math.max(y, py), Math.min(cell, x1 - px), rh);
      }
    }
  }
}

function etchedLine(ctx, x1, y1, x2, y2, rnd, wobble = 0.6, steps = 18) {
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

function fillAquatintBand(ctx, x, y, w, h, color, deepColor, rnd, rng) {
  ctx.save();
  ctx.beginPath();
  ctx.rect(x, y, w, h);
  ctx.clip();
  const g = ctx.createLinearGradient(x, y, x, y + h);
  g.addColorStop(0, rgb(deepColor, 0.66));
  g.addColorStop(0.2, rgb(color, 0.72));
  g.addColorStop(0.8, rgb(color, 0.68));
  g.addColorStop(1, rgb(deepColor, 0.70));
  ctx.fillStyle = g;
  ctx.fillRect(x, y, w, h);
  const specks = Math.min(240, Math.max(18, Math.round((w * h) / 44)));
  for (let i = 0; i < specks; i++) {
    const px = x + rng() * w, py = y + rng() * h, pr = 1 + rng() * 3.2;
    ctx.fillStyle = rgb(rng() < 0.5 ? deepColor : color, 0.08 + rng() * 0.10);
    ctx.beginPath();
    ctx.ellipse(px, py, pr * 2.4, pr * 0.7, 0, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.strokeStyle = rgb(deepColor, 0.48);
  ctx.lineWidth = 0.85;
  etchedLine(ctx, x, y + 0.5, x + w, y + 0.5, rnd, 0.45, 20);
  etchedLine(ctx, x, y + h - 0.5, x + w, y + h - 0.5, rnd, 0.45, 20);
  ctx.restore();
}

function fillPencilBand(ctx, x, y, w, h, color, deepColor, rng, dense = false) {
  ctx.save();
  ctx.beginPath();
  ctx.rect(x, y, w, h);
  ctx.clip();
  ctx.fillStyle = rgb(color, dense ? 0.54 : 0.42);
  ctx.fillRect(x, y, w, h);
  const step = dense ? 2.4 : 3.1;
  ctx.lineCap = 'round';
  for (let sx = x - h - 6; sx < x + w + 6; sx += step) {
    const jx = (rng() - 0.5) * 1.4;
    const lean = h * 0.45 + (rng() - 0.5) * 2.5;
    ctx.strokeStyle = rgb(rng() < 0.28 ? deepColor : color, (dense ? 0.54 : 0.44) + rng() * 0.24);
    ctx.lineWidth = (dense ? 1.25 : 1.05) + rng() * 0.65;
    ctx.beginPath();
    ctx.moveTo(sx + jx, y + h + 1);
    ctx.lineTo(sx + jx + lean, y - 1);
    ctx.stroke();
  }
  const rows = Math.max(1, Math.round(h / 2.6));
  for (let r = 0; r < rows; r++) {
    const ry = y + (r + 0.5) * (h / rows);
    ctx.strokeStyle = rgb(deepColor, 0.22 + rng() * 0.14);
    ctx.lineWidth = 0.75;
    ctx.beginPath();
    let cx = x;
    while (cx < x + w) {
      const seg = 12 + rng() * 26, gap = 1.5 + rng() * 3.5;
      ctx.moveTo(cx, ry + (rng() - 0.5) * 0.5);
      ctx.lineTo(Math.min(x + w, cx + seg), ry + (rng() - 0.5) * 0.5);
      cx += seg + gap;
    }
    ctx.stroke();
  }
  ctx.restore();
}

/** Draw one paper slip sticking out of the fore-edge (right for LTR, left for RTL). */
function drawSlip(ctx, { edgeX, sy, len, thick, tilt, isRtl, isAct, hasNote, stackCount, sRng, pal }) {
  const dir = isRtl ? -1 : 1;
  const sx = edgeX - dir * 2;
  const ex = sx + dir * len;
  const notch = dir * 2.0;

  ctx.save();
  // Contact shadow (slightly deeper when representing a dense cluster in a 2,000-mark book)
  ctx.fillStyle = rgb(pal.shadow, pal.ground[0] < 100 ? (isAct ? 0.72 : 0.48) : (isAct ? 0.30 : 0.18));
  ctx.beginPath();
  ctx.moveTo(sx, sy - thick / 2 + 1.8);
  ctx.lineTo(ex, sy - thick / 2 + tilt + 1.8);
  ctx.lineTo(ex - notch, sy + thick / 2 + tilt + 1.8);
  ctx.lineTo(sx, sy + thick / 2 + 1.8);
  ctx.closePath();
  ctx.fill();

  // Paper slip body
  ctx.beginPath();
  ctx.moveTo(sx, sy - thick / 2);
  ctx.lineTo(ex, sy - thick / 2 + tilt);
  ctx.lineTo(ex - notch, sy + thick / 2 + tilt);
  ctx.lineTo(sx, sy + thick / 2);
  ctx.closePath();
  const body = isAct ? pal.paperHi : mix(pal.slip, pal.slipWarm, sRng() * 0.65);
  ctx.fillStyle = rgb(body, isAct ? 1 : 0.96);
  ctx.fill();

  // Tip accent: written note = --p-you; highlight = warm brass/gold; active = --accent
  const tipW = isAct ? 12 : hasNote ? 7.5 : 4.5;
  const tipCol = isAct ? pal.accent : hasNote ? pal.you : pal.slipMark;
  ctx.save();
  ctx.clip();
  ctx.fillStyle = rgb(tipCol, isAct ? 0.98 : 0.92);
  const tipLeft = isRtl ? ex - 2 : ex - tipW - 2;
  ctx.fillRect(tipLeft, sy - thick - 4, tipW + 4, thick * 2 + 8);
  ctx.restore();

  ctx.strokeStyle = rgb(isAct ? pal.accent : pal.leaf, isAct ? 0.95 : 0.36);
  ctx.lineWidth = isAct ? 1.25 : 0.7;
  ctx.stroke();

  // Subtle double-sheet edge when multiple slips share the exact pixel bin
  if (!isAct && stackCount > 1) {
    ctx.strokeStyle = rgb(pal.leaf, 0.28);
    ctx.lineWidth = 0.6;
    ctx.beginPath();
    ctx.moveTo(sx + dir * 4, sy + 0.4);
    ctx.lineTo(ex - dir * 4, sy + tilt * 0.8 + 0.4);
    ctx.stroke();
  }
  ctx.restore();

  return { tipX: ex + dir * 4, tipY: sy, minX: Math.min(sx, ex), maxX: Math.max(sx, ex), minY: sy - Math.max(5, thick), maxY: sy + Math.max(5, thick) };
}

/**
 * Create a cached renderer for one flat closed book.
 * Call `renderer.render({ activeSlipIndex, hoverPage, hoverBandId })` on interaction (O(1) overlay!).
 */
export function createFlatBookRenderer(canvas, hostEl, model) {
  const offscreen = document.createElement('canvas');
  let baseKey = '';
  let geom = null;
  let slipBoxes = [];
  let bandBoxes = [];

  function computeGeom(W, H, u) {
    const { work, pageModel } = model;
    const isRtl = work.dir === 'rtl';
    const spineMm = work.spineMm || Math.max(8, Math.round((pageModel.total || 200) * 0.06));
    const maxBlock = Math.max(64, Math.min(Math.round(280 * u), H - Math.round(130 * u)));
    const scaleMm = clamp(5.2 * u, 3.6, 6.0);
    const blockH = clamp(Math.round(spineMm * scaleMm), Math.round(44 * u), maxBlock);
    const boardH = clamp(Math.round((6 + spineMm * 0.07) * u), 6, 10);
    const spineW = clamp(Math.round((22 + spineMm * 0.25) * u), 20, 38);
    const overhang = Math.round(12 * u);

    const tickPad = Math.min(Math.round(W * 0.22), Math.max(66, Math.round(68 * u))); // room for >=13px "p. 1" / "p. 769"
    const slipRoom = Math.min(Math.round(W * 0.28), Math.max(64, Math.round(138 * u)));
    const bookW = clamp(W - tickPad - slipRoom, 120, Math.round(700 * u));
    const bookX = isRtl ? (W - tickPad - bookW) : tickPad;

    const tableY = Math.round(H - Math.max(64, Math.round(74 * u)));
    const yBot = tableY;
    const boardBotY = yBot - boardH;
    const pageBotY = boardBotY;
    const pageTopY = pageBotY - blockH;
    const boardTopY = pageTopY - boardH;

    const pageW = Math.max(80, bookW - spineW - overhang);
    const pageX = isRtl ? (bookX + overhang) : (bookX + spineW);
    const spineX = isRtl ? (bookX + bookW - spineW) : bookX;
    const boardLeft = isRtl ? bookX : pageX - 1;
    const boardRight = isRtl ? (pageX + pageW + 1) : (bookX + bookW);

    const seed = seedOf(work.id);
    const rnd = wander(seed % 9973);
    const sigCount = clamp(Math.round(blockH / 12), 4, 22);
    const sigOffsets = Array.from({ length: sigCount + 1 }, (_, i) => rnd(i * 1.37 + 3) * 2.5);
    const foreEdgeAt = y => {
      const t = clamp((y - pageTopY) / Math.max(1, blockH), 0, 1) * sigCount;
      const idx = Math.min(sigCount - 1, Math.floor(t));
      const f = t - idx;
      const jitter = sigOffsets[idx] * (1 - f) + sigOffsets[idx + 1] * f;
      return isRtl ? (pageX - jitter) : (pageX + pageW + jitter);
    };

    return {
      W, H, u, isRtl, spineMm, blockH, boardH, spineW, overhang,
      bookW, bookX, tableY, yBot, boardBotY, pageBotY, pageTopY, boardTopY,
      pageX, pageW, spineX, boardLeft, boardRight,
      seed, rnd, sigCount, foreEdgeAt,
    };
  }

  function paintBase(W, H, dpr, theme, dark, u) {
    offscreen.width = W * dpr;
    offscreen.height = H * dpr;
    const ctx = offscreen.getContext('2d');
    ctx.scale(dpr, dpr);

    const g = computeGeom(W, H, u);
    geom = g;
    const pal = paletteFor(hostEl, theme, dark);
    const { work, sittings, slips, progress, currentPage, pageModel } = model;
    const isProof = theme === 'proof';
    const isMordant = theme === 'mordant';
    const isLegenda = theme === 'legenda';
    const rng = makeRng(g.seed);

    const cloth = clothTone(work.spineColor, dark);
    const clothDark = mix(cloth, [10, 10, 14], 0.44);
    const clothHi = mix(cloth, [245, 240, 230], dark ? 0.36 : 0.28);
    const labelFont = getComputedStyle(hostEl).getPropertyValue('--f-label').trim() || 'sans-serif';
    const pageFontPx = Math.max(13, Math.round(13 * u));

    // Table surface line
    ctx.save();
    ctx.strokeStyle = rgb(pal.rule, 0.85);
    ctx.lineWidth = 1;
    const lineL = g.isRtl ? 20 : 0;
    const lineR = g.isRtl ? W : W - 20;
    if (isMordant) etchedLine(ctx, lineL, g.tableY + 0.5, lineR, g.tableY + 0.5, g.rnd, 0.35, 34);
    else { ctx.beginPath(); ctx.moveTo(lineL, g.tableY + 0.5); ctx.lineTo(lineR, g.tableY + 0.5); ctx.stroke(); }
    ctx.restore();

    // 1. Contact shadow beneath back cover
    ctx.save();
    const shGrad = ctx.createLinearGradient(g.bookX, g.yBot, g.bookX, g.yBot + 11);
    shGrad.addColorStop(0, rgb(pal.shadow, dark ? 0.62 : 0.24));
    shGrad.addColorStop(1, rgb(pal.shadow, 0));
    ctx.fillStyle = shGrad;
    ctx.fillRect(g.bookX, g.yBot, g.bookW + 2, 11);
    ctx.restore();

    // Page-block clipping path (deckled uneven fore-edge on right for LTR, left for RTL)
    const tracePageBlock = () => {
      const steps = g.sigCount * 2;
      ctx.beginPath();
      if (!g.isRtl) {
        ctx.moveTo(g.pageX, g.pageTopY);
        for (let i = 0; i <= steps; i++) {
          const py = g.pageTopY + (g.blockH * i) / steps;
          ctx.lineTo(g.foreEdgeAt(py), py);
        }
        ctx.lineTo(g.pageX, g.pageBotY);
      } else {
        ctx.moveTo(g.pageX + g.pageW, g.pageTopY);
        for (let i = 0; i <= steps; i++) {
          const py = g.pageTopY + (g.blockH * i) / steps;
          ctx.lineTo(g.foreEdgeAt(py), py);
        }
        ctx.lineTo(g.pageX + g.pageW, g.pageBotY);
      }
      ctx.closePath();
    };

    // 2. Page block + leaf striations + sitting bands
    bandBoxes = [];
    ctx.save();
    tracePageBlock();
    ctx.clip();

    const pGrad = ctx.createLinearGradient(g.pageX, g.pageTopY, g.pageX + g.pageW, g.pageTopY);
    pGrad.addColorStop(0, rgb(pal.paperLo));
    pGrad.addColorStop(0.08, rgb(pal.paper));
    pGrad.addColorStop(0.55, rgb(pal.paperHi));
    pGrad.addColorStop(0.92, rgb(pal.paper));
    pGrad.addColorStop(1, rgb(pal.paperLo));
    ctx.fillStyle = pGrad;
    ctx.fillRect(g.pageX - 8, g.pageTopY, g.pageW + 16, g.blockH);

    // Leaf striations
    const leafStep = clamp(g.blockH / Math.min(pageModel.total || 200, 96), 2.1, 3.6);
    const leafCount = Math.max(4, Math.floor(g.blockH / leafStep));
    const sigEvery = Math.max(4, Math.round(leafCount / g.sigCount));
    for (let i = 1; i < leafCount; i++) {
      const ly = g.pageTopY + (i / leafCount) * g.blockH;
      const isSig = i % sigEvery === 0;
      const fe = g.foreEdgeAt(ly);
      const sx = g.isRtl ? fe : g.pageX;
      const ex = g.isRtl ? (g.pageX + g.pageW) : fe;
      ctx.strokeStyle = rgb(pal.leaf, isSig ? 0.30 : 0.14);
      ctx.lineWidth = isSig ? 0.95 : 0.55;
      if (isProof) {
        ctx.beginPath(); ctx.moveTo(sx, Math.round(ly) + 0.5); ctx.lineTo(ex, Math.round(ly) + 0.5); ctx.stroke();
      } else if (isMordant) {
        etchedLine(ctx, sx, ly, ex, ly, g.rnd, 0.48, 16);
      } else {
        ctx.beginPath(); ctx.moveTo(sx, ly + g.rnd(i * 1.1) * 0.4); ctx.lineTo(ex, ly + g.rnd(i * 1.9) * 0.4); ctx.stroke();
      }
    }

    // Sitting bands (TOP = p. 1 downward)
    const maxSec = Math.max(2400, ...sittings.map(s => s.seconds || 0));
    sittings.forEach((band, idx) => {
      const y1 = g.pageTopY + band.f0 * g.blockH;
      const y2 = g.pageTopY + band.f1 * g.blockH;
      const hBand = Math.max(5, Math.abs(y2 - y1));
      const bTop = clamp(Math.min(y1, y2), g.pageTopY, g.pageBotY - hBand);
      const bx = g.pageX - 5, bw = g.pageW + 10;

      if (isProof) {
        // Proof's own TWO spot inks (--p-you blue & --s-claude vermilion) + Bayer 8x8 halftone: denser = longer!
        const isWarm = band.light === 'morning' || band.light === 'lamp' ? true : band.light === 'noon' || band.light === 'night' ? false : idx % 2 === 0;
        const spot = isWarm ? pal.secondInk : pal.you;
        const durRatio = clamp((band.seconds || 900) / maxSec, 0, 1);
        const density = 0.20 + durRatio * 0.62; // denser screen = longer sitting!
        ctx.fillStyle = rgb(spot, dark ? 0.10 + durRatio * 0.10 : 0.08 + durRatio * 0.10);
        ctx.fillRect(bx, bTop, bw, hBand);
        fillHalftone(ctx, bx, bTop, bw, hBand, spot, density, 2, isWarm ? 3 : 0, isWarm ? 5 : 0);
        ctx.fillStyle = rgb(spot, dark ? 0.55 : 0.45);
        ctx.fillRect(bx, bTop, bw, 0.8);
      } else if (isMordant) {
        const lSpec = LIGHTS[band.light] || LIGHTS.lamp;
        fillAquatintBand(ctx, bx, bTop, bw, hBand, dark ? lSpec.night : lSpec.day, lSpec.deep, g.rnd, rng);
      } else if (isLegenda) {
        const lSpec = LIGHTS[band.light] || LIGHTS.lamp;
        fillPencilBand(ctx, bx, bTop, bw, hBand, dark ? lSpec.night : lSpec.day, lSpec.deep, rng, false);
      } else {
        // All other 8 themes: subtle theme-native mineral wash using accent & you inks
        const useAccent = idx % 2 === 0;
        const base = useAccent ? pal.accent : pal.you;
        const durRatio = clamp((band.seconds || 900) / maxSec, 0, 1);
        ctx.fillStyle = rgb(base, (dark ? 0.30 : 0.24) + durRatio * 0.26);
        ctx.fillRect(bx, bTop, bw, hBand);
        ctx.fillStyle = rgb(base, 0.45);
        ctx.fillRect(bx, bTop, bw, 0.8);
      }

      bandBoxes.push({ band, y0: bTop, y1: bTop + hBand });
    });

    // Under-board shadow + spine crease shadow
    const topShH = Math.min(6, g.blockH * 0.16);
    if (isProof) {
      fillHalftone(ctx, g.pageX - 4, g.pageTopY, g.pageW + 8, topShH, [12, 13, 18], dark ? 0.24 : 0.15, 2, 1, 1);
    } else if (isMordant) {
      ctx.strokeStyle = rgb(pal.leaf, 0.24);
      ctx.lineWidth = 0.65;
      for (let hx = g.pageX + 3; hx < g.pageX + g.pageW; hx += 5) {
        ctx.beginPath(); ctx.moveTo(hx, g.pageTopY); ctx.lineTo(hx - topShH * 0.65, g.pageTopY + topShH); ctx.stroke();
      }
    } else {
      const tg = ctx.createLinearGradient(0, g.pageTopY, 0, g.pageTopY + topShH);
      tg.addColorStop(0, rgb(pal.shadow, dark ? 0.34 : 0.18));
      tg.addColorStop(1, rgb(pal.shadow, 0));
      ctx.fillStyle = tg;
      ctx.fillRect(g.pageX - 4, g.pageTopY, g.pageW + 8, topShH);
    }
    const creaseW = Math.min(18, g.pageW * 0.05);
    const cx0 = g.isRtl ? (g.pageX + g.pageW) : g.pageX;
    const cx1 = g.isRtl ? (cx0 - creaseW) : (cx0 + creaseW);
    const cg = ctx.createLinearGradient(cx0, 0, cx1, 0);
    cg.addColorStop(0, rgb(pal.shadow, dark ? 0.44 : 0.22));
    cg.addColorStop(1, rgb(pal.shadow, 0));
    ctx.fillStyle = cg;
    ctx.fillRect(Math.min(cx0, cx1), g.pageTopY, creaseW, g.blockH);

    ctx.restore();

    // Fore-edge deckle contour stroke
    ctx.save();
    ctx.beginPath();
    const rSteps = g.sigCount * 2;
    for (let i = 0; i <= rSteps; i++) {
      const py = g.pageTopY + (g.blockH * i) / rSteps;
      const rx = g.foreEdgeAt(py);
      if (i === 0) ctx.moveTo(rx, py); else ctx.lineTo(rx, py);
    }
    ctx.strokeStyle = rgb(pal.leaf, isLegenda ? 0.56 : isMordant ? 0.52 : 0.38);
    ctx.lineWidth = isLegenda ? 1.1 : 0.9;
    ctx.stroke();
    ctx.restore();

    // 3. Curved cloth spine (LEFT for LTR, RIGHT for RTL)
    const fullH = g.blockH + g.boardH * 2;
    const spineCurve = Math.max(6, g.spineW * 0.68);
    const traceSpine = () => {
      ctx.beginPath();
      if (!g.isRtl) {
        ctx.moveTo(g.pageX, g.boardTopY);
        ctx.lineTo(g.bookX + spineCurve * 0.5, g.boardTopY);
        ctx.bezierCurveTo(
          g.bookX - spineCurve * 0.25, g.boardTopY + fullH * 0.14,
          g.bookX - spineCurve * 0.25, g.yBot - fullH * 0.14,
          g.bookX + spineCurve * 0.5, g.yBot
        );
        ctx.lineTo(g.pageX, g.yBot);
      } else {
        const innerX = g.pageX + g.pageW;
        const outerX = g.bookX + g.bookW;
        ctx.moveTo(innerX, g.boardTopY);
        ctx.lineTo(outerX - spineCurve * 0.5, g.boardTopY);
        ctx.bezierCurveTo(
          outerX + spineCurve * 0.25, g.boardTopY + fullH * 0.14,
          outerX + spineCurve * 0.25, g.yBot - fullH * 0.14,
          outerX - spineCurve * 0.5, g.yBot
        );
        ctx.lineTo(innerX, g.yBot);
      }
      ctx.closePath();
    };
    ctx.save();
    traceSpine();
    ctx.clip();
    const spLeft = g.isRtl ? (g.pageX + g.pageW) : (g.bookX - spineCurve);
    const spWide = g.spineW + spineCurve;
    if (isProof) {
      ctx.fillStyle = rgb(cloth);
      ctx.fillRect(spLeft, g.boardTopY, spWide, fullH);
      fillHalftone(ctx, spLeft, g.boardTopY + fullH * 0.55, spWide, fullH * 0.45, clothDark, 0.56, 2, 0, 0);
      fillHalftone(ctx, spLeft, g.boardTopY + fullH * 0.08, spWide, fullH * 0.24, clothHi, 0.34, 2, 2, 1);
    } else {
      const sg = ctx.createLinearGradient(0, g.boardTopY, 0, g.yBot);
      sg.addColorStop(0, rgb(clothHi));
      sg.addColorStop(0.22, rgb(cloth));
      sg.addColorStop(0.78, rgb(cloth));
      sg.addColorStop(1, rgb(clothDark));
      ctx.fillStyle = sg;
      ctx.fillRect(spLeft, g.boardTopY, spWide, fullH);
      if (isMordant) {
        ctx.strokeStyle = rgb(clothDark, 0.55); ctx.lineWidth = 0.7;
        for (let sy = g.boardTopY + fullH * 0.42; sy < g.yBot; sy += 3.2) etchedLine(ctx, spLeft, sy, spLeft + spWide, sy + 2.2, g.rnd, 0.35, 6);
        for (let sx = spLeft + 2; sx < spLeft + spWide; sx += 4) { ctx.beginPath(); ctx.moveTo(sx, g.boardTopY + fullH * 0.54); ctx.lineTo(sx - 3, g.yBot); ctx.stroke(); }
      } else if (isLegenda) {
        fillPencilBand(ctx, spLeft, g.boardTopY, spWide, fullH, cloth, clothDark, rng, false);
      }
    }
    const jointX = g.isRtl ? (g.pageX + g.pageW + 1.5) : (g.pageX - 1.5);
    const hiJointX = g.isRtl ? (jointX + 1.3) : (jointX - 1.3);
    ctx.strokeStyle = rgb(clothDark, 0.75); ctx.lineWidth = 1.4;
    ctx.beginPath(); ctx.moveTo(jointX, g.boardTopY); ctx.lineTo(jointX, g.yBot); ctx.stroke();
    ctx.strokeStyle = rgb(clothHi, 0.45); ctx.lineWidth = 0.85;
    ctx.beginPath(); ctx.moveTo(hiJointX, g.boardTopY + 1); ctx.lineTo(hiJointX, g.yBot - 1); ctx.stroke();
    ctx.restore();

    // Woven headband ticks
    const hbX = g.isRtl ? (g.pageX + g.pageW - 2) : (g.pageX - 1);
    ctx.fillStyle = rgb(pal.slip, 0.85);
    ctx.fillRect(hbX, g.pageTopY, 3, 3.5);
    ctx.fillRect(hbX, g.pageBotY - 3.5, 3, 3.5);

    // 4. Overhanging front & back boards
    const drawBoard = (by, isTop) => {
      const bw = g.boardRight - g.boardLeft;
      ctx.fillStyle = rgb(isTop ? mix(cloth, clothHi, 0.14) : mix(cloth, clothDark, 0.18));
      ctx.fillRect(g.boardLeft, by, bw, g.boardH);
      ctx.fillStyle = rgb(clothHi, dark ? 0.34 : 0.42);
      ctx.fillRect(g.boardLeft, by, bw, 1.1);
      ctx.fillStyle = rgb(clothDark, 0.55);
      ctx.fillRect(g.boardLeft, by + g.boardH - 1, bw, 1.1);
      ctx.fillStyle = rgb(pal.paperHi, 0.85);
      ctx.fillRect(g.pageX, isTop ? by + g.boardH - 0.9 : by, g.pageW, 1.0);
    };
    drawBoard(g.boardTopY, true);
    drawBoard(g.boardBotY, false);

    if (isMordant || isLegenda) {
      ctx.save();
      ctx.strokeStyle = rgb(pal.outline, isLegenda ? (dark ? 0.44 : 0.65) : (dark ? 0.36 : 0.55));
      ctx.lineWidth = isLegenda ? 1.15 : 0.95;
      traceSpine(); ctx.stroke();
      etchedLine(ctx, g.boardLeft, g.boardTopY, g.boardRight, g.boardTopY, g.rnd, isLegenda ? 0.45 : 0.35, 22);
      etchedLine(ctx, g.boardLeft, g.yBot, g.boardRight, g.yBot, g.rnd, isLegenda ? 0.45 : 0.35, 22);
      ctx.restore();
    }

    // 5. Silk bookmark ribbon at your current reading page
    if (progress > 0.01 && progress < 0.99) {
      const ry = g.pageTopY + progress * g.blockH;
      const rx = g.isRtl ? (g.pageX + g.pageW * 0.26) : (g.pageX + g.pageW * 0.74);
      const swayDir = g.isRtl ? -1 : 1;
      const ribW = 8.5;
      const rEndY = g.yBot + Math.round(42 * u);
      const ribCol = isProof ? pal.you : isMordant ? [156, 46, 36] : pal.accent;
      const ribDark = mix(ribCol, [10, 8, 14], 0.38);

      ctx.save();
      ctx.fillStyle = rgb(pal.shadow, dark ? 0.45 : 0.22);
      ctx.beginPath();
      ctx.moveTo(rx + 2, ry + 1);
      ctx.bezierCurveTo(rx + swayDir * 6 + 2, ry + (rEndY - ry) * 0.38, rx + swayDir * 10 + 2, g.yBot + 6, rx + swayDir * 16 + 2, rEndY + 2);
      ctx.lineTo(rx + swayDir * 16 + 2 - ribW, rEndY + 2);
      ctx.bezierCurveTo(rx + swayDir * 10 + 2 - ribW, g.yBot + 6, rx + swayDir * 6 + 2 - ribW, ry + (rEndY - ry) * 0.38, rx + 2 - ribW, ry + 1);
      ctx.closePath();
      ctx.fill();

      ctx.beginPath();
      ctx.moveTo(rx, ry);
      ctx.bezierCurveTo(rx + swayDir * 5, ry + (rEndY - ry) * 0.36, rx + swayDir * 9, g.yBot + 4, rx + swayDir * 15, rEndY);
      ctx.lineTo(rx + swayDir * 15 - ribW * 0.5, rEndY - 6);
      ctx.lineTo(rx + swayDir * 15 - ribW, rEndY);
      ctx.bezierCurveTo(rx + swayDir * 9 - ribW, g.yBot + 4, rx + swayDir * 5 - ribW, ry + (rEndY - ry) * 0.36, rx - ribW, ry);
      ctx.closePath();
      ctx.fillStyle = rgb(ribCol, 0.94);
      ctx.fill();
      if (isProof) {
        ctx.save(); ctx.clip();
        fillHalftone(ctx, Math.min(rx, rx + swayDir * 15) - ribW, ry, 42, rEndY - ry, ribDark, 0.26, 2, 0, 0);
        ctx.restore();
      }
      ctx.strokeStyle = rgb(ribDark, 0.65);
      ctx.lineWidth = 0.8;
      ctx.stroke();

      // Ribbon page number (>= 13px!)
      ctx.font = `${pageFontPx}px ${labelFont}`;
      ctx.fillStyle = rgb(pal.soft, 0.95);
      ctx.textBaseline = 'middle';
      ctx.textAlign = g.isRtl ? 'right' : 'left';
      ctx.fillText(`p. ${pageModel.formatPage(currentPage)}`, rx + swayDir * 24, rEndY - 7);
      ctx.restore();
    }

    // 6. Protruding paper slips (bucketed cleanly at 2px when dense so 2,000 marks stays crisp & 60fps!)
    slipBoxes = [];
    if (slips.length > 0) {
      const bins = new Map();
      const binSize = slips.length > 120 ? 2 : 0; // exact for <=120 marks, 2px bucketed for 2,000 marks
      slips.forEach((a, idx) => {
        const sy = g.pageTopY + a.f * g.blockH;
        const key = binSize ? Math.round(sy / binSize) : idx;
        const prev = bins.get(key);
        if (!prev) {
          bins.set(key, { a, idx, sy, count: 1, indices: [idx] });
        } else {
          prev.count++;
          prev.indices.push(idx);
          if (a.hasNote && !prev.a.hasNote) { prev.a = a; prev.idx = idx; }
        }
      });

      const list = [...bins.values()].sort((x, y) => (x.a.hasNote ? 1 : 0) - (y.a.hasNote ? 1 : 0) || x.sy - y.sy);
      for (const item of list) {
        const sRng = makeRng(seedOf(item.a.id));
        const baseLen = item.a.hasNote ? (34 + sRng() * 16) : (18 + sRng() * 11);
        const thick = item.a.hasNote ? 4.2 : 2.5;
        const tilt = (sRng() - 0.5) * 3.0;
        const box = drawSlip(ctx, {
          edgeX: g.foreEdgeAt(item.sy),
          sy: item.sy,
          len: baseLen,
          thick,
          tilt,
          isRtl: g.isRtl,
          isAct: false,
          hasNote: item.a.hasNote,
          stackCount: item.count,
          sRng,
          pal,
        });
        slipBoxes.push({ ...box, index: item.idx, sy: item.sy, a: item.a });
      }
    }

    // 7. Page-edge ticks beside the spine (>= 13px!)
    ctx.save();
    ctx.font = `${pageFontPx}px ${labelFont}`;
    ctx.fillStyle = rgb(pal.soft, 0.90);
    ctx.textAlign = g.isRtl ? 'left' : 'right';
    const tickX = g.isRtl ? (g.bookX + g.bookW + 12) : (g.bookX - 12);
    ctx.textBaseline = 'top';
    ctx.fillText('p. 1', tickX, g.pageTopY);
    ctx.textBaseline = 'bottom';
    const endLabel = (pageModel.complete ? '' : '~') + 'p. ' + pageModel.formatPage(pageModel.total);
    ctx.fillText(endLabel, tickX, g.pageBotY);
    ctx.restore();
  }

  function render({ activeSlipIndex = -1, hoverPage = null, theme = 'proof', dark = false, u = 1 } = {}) {
    const rect = canvas.getBoundingClientRect();
    const W = Math.max(260, Math.round(rect.width));
    const H = Math.max(180, Math.round(rect.height));
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const key = [W, H, dpr, theme, dark, u.toFixed(2), model.revision].join('|');

    if (key !== baseKey) {
      baseKey = key;
      paintBase(W, H, dpr, theme, dark, u);
    }
    if (canvas.width !== W * dpr || canvas.height !== H * dpr) {
      canvas.width = W * dpr;
      canvas.height = H * dpr;
    }

    const ctx = canvas.getContext('2d');
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(offscreen, 0, 0);
    ctx.scale(dpr, dpr);

    if (!geom) return null;
    const pal = paletteFor(hostEl, theme, dark);
    const labelFont = getComputedStyle(hostEl).getPropertyValue('--f-label').trim() || 'sans-serif';
    const pageFontPx = Math.max(13, Math.round(13 * u));

    // Overlay 1: Hovered page slice ("a press on the pages opens at that place")
    if (hoverPage && typeof hoverPage.frac === 'number') {
      const hy = geom.pageTopY + clamp(hoverPage.frac, 0, 1) * geom.blockH;
      const fe = geom.foreEdgeAt(hy);
      const sx = geom.isRtl ? fe : geom.pageX;
      const ex = geom.isRtl ? (geom.pageX + geom.pageW) : fe;
      ctx.save();
      ctx.strokeStyle = rgb(pal.accent, 0.95);
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      ctx.moveTo(sx, Math.round(hy) + 0.5);
      ctx.lineTo(ex, Math.round(hy) + 0.5);
      ctx.stroke();

      const dir = geom.isRtl ? -1 : 1;
      const tagStart = fe + dir * 4;
      const tagEnd = fe + dir * 20;
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(tagStart, Math.round(hy) + 0.5);
      ctx.lineTo(tagEnd, Math.round(hy) + 0.5);
      ctx.stroke();

      if (hoverPage.label) {
        ctx.font = `${pageFontPx}px ${labelFont}`;
        ctx.fillStyle = rgb(pal.ink, 0.96);
        ctx.textBaseline = 'middle';
        ctx.textAlign = geom.isRtl ? 'right' : 'left';
        const tx = tagEnd + dir * 6;
        // Subtle background halo so hover text never fights slips
        const tw = ctx.measureText(hoverPage.label).width;
        const bx = geom.isRtl ? tx - tw - 6 : tx - 4;
        ctx.fillStyle = rgb(pal.ground, 0.88);
        ctx.fillRect(bx, hy - pageFontPx * 0.72, tw + 10, pageFontPx * 1.44);
        ctx.fillStyle = rgb(pal.ink, 0.96);
        ctx.fillText(hoverPage.label, tx, hy + 0.5);
      }
      ctx.restore();
    }

    // Overlay 2: Active pulled-out slip + whisper-thin leader line across to the margin
    if (activeSlipIndex >= 0 && activeSlipIndex < model.slips.length) {
      const a = model.slips[activeSlipIndex];
      const sy = geom.pageTopY + a.f * geom.blockH;
      const sRng = makeRng(seedOf(a.id));
      const baseLen = a.hasNote ? (34 + sRng() * 16) : (18 + sRng() * 11);
      const box = drawSlip(ctx, {
        edgeX: geom.foreEdgeAt(sy),
        sy,
        len: baseLen + 26,
        thick: 6.8,
        tilt: 0,
        isRtl: geom.isRtl,
        isAct: true,
        hasNote: a.hasNote,
        stackCount: 1,
        sRng,
        pal,
      });

      ctx.save();
      ctx.strokeStyle = rgb(pal.accent, dark ? 0.80 : 0.65);
      ctx.lineWidth = 1;
      ctx.setLineDash([3, 4]);
      ctx.beginPath();
      const endX = geom.isRtl ? 0 : W;
      ctx.moveTo(box.tipX + (geom.isRtl ? -2 : 2), Math.round(sy) + 0.5);
      ctx.lineTo(endX, Math.round(sy) + 0.5);
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.fillStyle = rgb(pal.accent, 0.95);
      ctx.beginPath();
      ctx.arc(box.tipX + (geom.isRtl ? -2 : 2), sy, 2.4, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }

    return geom;
  }

  function hitTest(px, py) {
    if (!geom) return null;
    // 1. Check protruding slips first (closest vertical match within slip region)
    if (slipBoxes.length) {
      let best = null, bestDist = Infinity;
      for (const sb of slipBoxes) {
        if (px >= sb.minX - 4 && px <= sb.maxX + 26 && py >= sb.minY - 3 && py <= sb.maxY + 3) {
          const d = Math.abs(py - sb.sy);
          if (d < bestDist) { bestDist = d; best = sb; }
        }
      }
      if (best) return { kind: 'slip', index: best.index };
    }

    // 2. Check page block (clicking/hovering pages opens at that exact place)
    if (py >= geom.pageTopY && py <= geom.pageBotY) {
      const fe = geom.foreEdgeAt(py);
      const minX = geom.isRtl ? fe : geom.pageX;
      const maxX = geom.isRtl ? (geom.pageX + geom.pageW) : fe;
      if (px >= minX && px <= maxX) {
        const frac = clamp((py - geom.pageTopY) / Math.max(1, geom.blockH), 0, 1);
        const hitBand = bandBoxes.find(b => py >= b.y0 && py <= b.y1)?.band || null;
        return { kind: 'page', frac, band: hitBand };
      }
    }
    return null;
  }

  function invalidate() { baseKey = ''; }

  return { render, hitTest, invalidate, get geom() { return geom; } };
}
