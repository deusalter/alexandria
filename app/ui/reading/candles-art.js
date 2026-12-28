// Eleven-theme engraving renderer for the Candles table & month stubs on Your reading.
// Draws each book in its own cover/plate wax, burnt-down silhouettes with wax pools and crooked wicks,
// raking candlelight falling from today's flame onto neighbouring candles and the table,
// the resting book + unburnt wax column, and matching miniature candle stubs for the month strip.
import { dice, drift } from '../js/nothing.js';
import { seedOf } from './candles-data.js';

const B8 = [
  0, 32, 8, 40, 2, 34, 10, 42, 48, 16, 56, 24, 50, 18, 58, 26,
  12, 44, 4, 36, 14, 46, 6, 38, 60, 28, 52, 20, 62, 30, 54, 22,
  3, 35, 11, 43, 1, 33, 9, 41, 51, 19, 59, 27, 49, 17, 57, 25,
  15, 47, 7, 39, 13, 45, 5, 37, 63, 31, 55, 23, 61, 29, 53, 21,
].map(v => (v + 0.5) / 64);

function parseRgb(str, fallback = [148, 132, 108]) {
  if (!str) return fallback;
  const s = str.trim();
  if (s.startsWith('#')) {
    const hex = s.length === 4
      ? [s[1] + s[1], s[2] + s[2], s[3] + s[3]]
      : [s.slice(1, 3), s.slice(3, 5), s.slice(5, 7)];
    const out = hex.map(x => parseInt(x, 16));
    return out.every(Number.isFinite) ? out : fallback;
  }
  const m = s.match(/rgba?\(\s*([\d.]+)[,\s]+([\d.]+)[,\s]+([\d.]+)/i);
  if (m) return [+m[1], +m[2], +m[3]];
  return fallback;
}

const rgbStr = (c, a = 1) => `rgba(${Math.round(c[0])},${Math.round(c[1])},${Math.round(c[2])},${a})`;
const mixRgb = (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
const lum = c => (0.299 * c[0] + 0.587 * c[1] + 0.114 * c[2]) / 255;

/** Lifts or harmonizes a book's raw spine/cover colour into rich wax ink suited for light or dark grounds. */
function waxInkForBook(bookId, bookColorFn, pal, themeId) {
  const raw = parseRgb(bookColorFn(bookId), pal.wax);
  const l = lum(raw);
  if (themeId === 'proof') {
    // Rich risograph spot-plate tone derived from the book's cover/cloth colour
    if (pal.isDark) {
      // Lift dark covers into luminous pastel-chalk / bright risograph plate inks on midnight stock
      const lifted = l < 0.45 ? mixRgb(raw, [238, 232, 222], 0.52) : mixRgb(raw, [242, 238, 230], 0.25);
      // Preserve strong hue differentiation by nudging saturation away from grey
      const avg = (lifted[0] + lifted[1] + lifted[2]) / 3;
      return lifted.map(v => Math.max(30, Math.min(250, avg + (v - avg) * 1.45)));
    }
    // Day proof stock: deepen pale covers so halftone dots read crisply on cream paper
    return l > 0.55 ? mixRgb(raw, [28, 30, 42], 0.42) : raw;
  }
  if (pal.isDark) {
    // Warm luminous dipped beeswax tinted expressively with the book's own colour
    const lifted = l < 0.45 ? mixRgb(raw, [236, 220, 188], 0.52) : mixRgb(raw, [240, 226, 198], 0.28);
    return mixRgb(pal.wax, lifted, 0.56);
  }
  // Light paper: warm beeswax clearly dyed in the book's pigment
  const tinted = l < 0.35 ? mixRgb(raw, [244, 234, 210], 0.44) : mixRgb(raw, [246, 238, 218], 0.28);
  return mixRgb(pal.wax, tinted, 0.48);
}

/** Reads live theme CSS tokens from an element so every colour stays faithful to the active theme & light. */
export function readPalette(el, themeId, night) {
  const cs = getComputedStyle(el);
  const tok = (name, fb) => cs.getPropertyValue(name).trim() || fb;
  const ground = parseRgb(tok('--ground', night ? '#101014' : '#F3EDDD'));
  const ground2 = parseRgb(tok('--ground-2', night ? '#181820' : '#E6DFCE'));
  const leaf = parseRgb(tok('--leaf', night ? '#141418' : '#F3EDDD'));
  const ink = parseRgb(tok('--ground-ink', tok('--ink', night ? '#D8D0C0' : '#24201C')));
  const soft = parseRgb(tok('--ground-soft', tok('--ink-soft', night ? '#969084' : '#6E5E4C')));
  const rule = parseRgb(tok('--rule', night ? '#33302A' : '#C8BFA8'));
  const accent = parseRgb(tok('--accent', '#A93E19'));
  const you = parseRgb(tok('--p-you', tok('--accent', '#2B3BD9')));
  const isDark = night || lum(ground) < 0.32;

  let flame = parseRgb(tok('--s-claude', ''), null) || accent;
  let flameCore = isDark ? [255, 242, 204] : [255, 244, 210];
  let warmLight = isDark ? [255, 178, 96] : [232, 138, 56];
  let wax = isDark ? mixRgb(ink, [238, 224, 194], 0.45) : mixRgb(leaf, [246, 236, 212], 0.55);
  let unburnt = isDark ? mixRgb(ink, ground, 0.24) : mixRgb(leaf, ink, 0.08);
  let table = isDark ? mixRgb(ground, [0, 0, 0], 0.45) : mixRgb(ink, ground, 0.22);
  let streak = flame;

  if (themeId === 'proof') {
    flame = parseRgb(tok('--s-claude', isDark ? '#FF643D' : '#E03516'));
    warmLight = isDark ? [255, 138, 86] : [224, 53, 22];
    streak = flame;
    wax = isDark ? parseRgb(tok('--ink', '#D4D1C6')) : parseRgb(tok('--p-you', '#2B3BD9'));
    unburnt = you;
    table = isDark ? mixRgb(you, ground, 0.65) : mixRgb(you, ground, 0.35);
  } else if (themeId === 'mordant') {
    flame = isDark ? [233, 152, 74] : [188, 66, 24];
    warmLight = isDark ? [238, 168, 92] : [224, 140, 54];
    streak = isDark ? [233, 163, 107] : [169, 62, 25];
    wax = isDark ? [216, 198, 164] : [236, 220, 184];
    unburnt = isDark ? [196, 182, 158] : [245, 239, 224];
    table = isDark ? [48, 34, 25] : [58, 44, 34];
  } else if (themeId === 'legenda') {
    const yolk = parseRgb(tok('--lg-yolk', '#F3CD2B'));
    const tomato = parseRgb(tok('--lg-tomato', '#E2452B'));
    flame = isDark ? yolk : tomato;
    flameCore = isDark ? [255, 248, 214] : yolk;
    warmLight = yolk;
    streak = isDark ? yolk : parseRgb(tok('--lg-yolk-deep', '#C99A0B'));
    wax = isDark ? [232, 214, 178] : [244, 236, 212];
    unburnt = isDark ? [204, 194, 172] : [240, 236, 224];
    table = isDark ? [34, 28, 42] : [54, 52, 68];
  } else if (themeId === 'lucubration') {
    flame = [238, 172, 86];
    warmLight = [242, 182, 96];
    flameCore = [255, 244, 212];
    streak = [233, 169, 91];
    wax = isDark ? [220, 206, 176] : [238, 228, 206];
    table = isDark ? [18, 15, 24] : [48, 44, 58];
  } else if (themeId === 'zwischenraum') {
    flame = [218, 72, 46];
    warmLight = [228, 96, 68];
    flameCore = [250, 226, 200];
    streak = [201, 67, 42];
    wax = [224, 219, 206];
    unburnt = [184, 179, 168];
    table = [22, 21, 19];
  } else if (themeId === 'engine') {
    flame = accent;
    warmLight = accent;
    streak = accent;
    wax = leaf;
    table = ink;
  } else if (themeId === 'fairsheet') {
    flame = parseRgb(tok('--fs-lamp', '#D8A21E'));
    warmLight = flame;
    streak = parseRgb(tok('--p-claude', '#A62F6E'));
    wax = isDark ? [210, 224, 228] : [242, 238, 220];
    table = isDark ? [26, 44, 56] : [36, 56, 70];
  } else if (themeId === 'selvedge') {
    flame = accent;
    warmLight = accent;
    streak = accent;
    wax = isDark ? [216, 212, 202] : [244, 235, 216];
    table = isDark ? [34, 38, 52] : [46, 50, 66];
  } else if (themeId === 'tacet') {
    flame = parseRgb(tok('--p-you', '#D23417'));
    warmLight = flame;
    streak = flame;
    wax = isDark ? [208, 214, 216] : [244, 246, 246];
    table = ink;
  } else if (themeId === 'habitus') {
    flame = accent;
    warmLight = accent;
    streak = accent;
    wax = isDark ? [216, 214, 206] : [244, 243, 236];
    table = isDark ? [30, 30, 28] : [54, 52, 48];
  } else if (themeId === 'glossa') {
    flame = parseRgb(tok('--p-you', '#B8321A'));
    warmLight = flame;
    streak = flame;
    wax = isDark ? [218, 212, 198] : [247, 243, 232];
    table = ink;
  }

  return { ground, ground2, leaf, ink, soft, rule, accent, you, flame, flameCore, warmLight, wax, unburnt, table, streak, isDark };
}

/**
 * Deterministic scene layout shared by the canvas renderer and the accessible DOM overlay.
 * Uses the full height of the page: table sits low (~83% of stage), candles rise tall (~1.4x taller).
 * Left/right align cleanly with the page edge (--edge, matching the top bar).
 */
export function computeLayout(table, W, H, u = 1, remaining = null) {
  const tableLeft = 0;
  const tableRight = W;
  const tableW = tableRight - tableLeft;
  // Lower table leaves ~17% below for resting book title/pace & day numbers, ~83% above for tall candles & flame light
  const tableY = Math.round(H * (table.multiMonth ? 0.82 : 0.83));
  const tableThickness = Math.max(10, Math.round(14 * u));
  const hasBook = Boolean(table.currentBook);

  const bookZoneW = hasBook ? Math.max(210, Math.min(350 * u, tableW * 0.24)) : 0;
  const bookZoneX = hasBook ? tableRight - bookZoneW : tableRight;
  const candleLeft = tableLeft + Math.max(14, Math.round(tableW * 0.015));
  const candleRight = hasBook ? bookZoneX - Math.max(30, Math.round(tableW * 0.036)) : tableRight - Math.max(18, Math.round(tableW * 0.02));
  const candleSpan = Math.max(120, candleRight - candleLeft);

  // Use the vertical height generously: candles rise up to ~1.4x taller than before
  const topClear = Math.max(62, Math.round(H * 0.09));
  const maxCandleH = Math.max(130, tableY - topClear);

  const count = table.slots.length;
  const candles = [];
  const empties = [];

  if (table.mode === 'single' && count === 1) {
    const slot = table.slots[0];
    const x = Math.round(candleLeft + candleSpan * 0.48);
    const w = Math.round(Math.max(44, Math.min(72 * u, 44 * u + slot.widthRatio * 26 * u)));
    const h = Math.round(Math.max(140 * u, Math.min(maxCandleH * 0.86, maxCandleH * (0.5 + 0.36 * slot.heightRatio))));
    const wickH = Math.max(11, Math.round(14 * u));
    candles.push({ slot, x, y: tableY, w, h, topY: tableY - h, wickY: tableY - h - wickH });
  } else {
    const isWeek = table.mode === 'week';
    // Keep a small beginning (2-4 days) warmly grouped together instead of stranded far apart across the table
    const step = isWeek && count <= 5
      ? Math.min(165 * u, candleSpan / Math.max(1, count))
      : candleSpan / Math.max(1, count);
    const groupStart = isWeek && count <= 5
      ? candleLeft + (candleSpan - step * count) * 0.48
      : candleLeft;
    const minW = isWeek ? Math.max(24, Math.min(36 * u, step * 0.28)) : Math.max(9, Math.min(14 * u, step * 0.28));
    const maxW = isWeek ? Math.max(40, Math.min(58 * u, step * 0.52)) : Math.max(19, Math.min(34 * u, step * 0.7));
    for (let i = 0; i < count; i++) {
      const slot = table.slots[i];
      const x = Math.round(groupStart + (i + 0.5) * step);
      if (!slot.day) {
        empties.push({ slot, x, y: tableY, step });
        continue;
      }
      const w = Math.round(minW + slot.widthRatio * (maxW - minW));
      const h = Math.round(Math.max(28 * u, slot.heightRatio * maxCandleH * (isWeek ? 0.9 : 0.94)));
      const wickH = Math.max(8, Math.round((isWeek ? 13 : 10) * u));
      candles.push({ slot, x, y: tableY, w, h, topY: tableY - h, wickY: tableY - h - wickH });
    }
  }

  // Book & unburnt wax geometry at the table's right end
  let book = null;
  if (hasBook) {
    const bw = Math.round(Math.min(bookZoneW * 0.62, 185 * u));
    const bh = Math.round(Math.max(24, Math.min(34 * u, bw * 0.19)));
    const remFrac = remaining ? (remaining.finished ? 0.05 : Math.max(0.14, remaining.remainingFrac)) : 0.55;
    const waxMaxH = Math.round(maxCandleH * 0.9);
    const waxH = Math.round(Math.max(36 * u, remFrac * waxMaxH));
    const waxW = Math.round(Math.max(24, Math.min(44 * u, bookZoneW * 0.17)));
    const gap = Math.round(Math.max(12, 16 * u));
    const groupW = bw + gap + waxW;
    const groupX = Math.round(bookZoneX + (bookZoneW - groupW) * 0.5);
    const bookTopY = tableY - bh;
    book = {
      x: groupX,
      cx: Math.round(groupX + groupW * 0.5),
      y: bookTopY,
      w: bw,
      h: bh,
      tableY,
      waxX: Math.round(groupX + bw + gap + waxW * 0.5),
      waxW,
      waxH,
      waxMaxH,
      waxBaseY: tableY,
      waxTopY: tableY - waxH,
      remainingFrac: remFrac,
      finished: Boolean(remaining?.finished),
    };
  }

  return { W, H, u, tableLeft, tableRight, tableY, tableThickness, candleLeft, candleRight, maxCandleH, candles, empties, book };
}

/** Deterministic crooked wick tip for an extinguished candle (or upright wick for today's burning candle). */
function wickTipOf(c, seed) {
  if (c.slot.burning) return { x: c.x, y: c.wickY, mx: c.x, my: (c.topY + c.wickY) / 2, crooked: false };
  const r = dice(seed + 43);
  const lean = (r() < 0.5 ? -1 : 1) * (0.28 + r() * 0.58) * Math.min(9, c.w * 0.38);
  const droop = (c.topY - c.wickY) * (0.12 + r() * 0.22);
  return {
    x: c.x + lean,
    y: c.wickY + droop,
    mx: c.x + lean * 0.35,
    my: c.wickY - 1,
    crooked: true,
  };
}

// ---------- Organic drawing helpers ----------
function wobblyLine(ctx, x1, y1, x2, y2, seed, amp = 1.2, steps = 10) {
  const n = drift(seed % 97);
  const dx = x2 - x1, dy = y2 - y1, len = Math.hypot(dx, dy) || 1;
  const nx = -dy / len, ny = dx / len;
  ctx.beginPath();
  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    const off = (n(t * 4.5, seed * 0.17) - 0.5) * 2 * amp * Math.sin(t * Math.PI);
    const px = x1 + dx * t + nx * off;
    const py = y1 + dy * t + ny * off;
    if (i === 0) ctx.moveTo(px, py); else ctx.lineTo(px, py);
  }
  ctx.stroke();
}

/** Builds an organic, genuinely burnt-down candle outline: gently flared wax pool foot, carved pause notches, and asymmetrical melted crater rim. */
function buildCandleOutline(c, seed) {
  const r = dice(seed);
  const x0 = c.x - c.w / 2, x1 = c.x + c.w / 2, yBot = c.y, yTop = c.topY;
  const wobble = Math.min(2.0, c.w * 0.055);
  const notches = c.slot.notches || [];
  const burntDown = !c.slot.burning;
  const tilt = burntDown ? (r() - 0.5) * Math.min(7, c.w * 0.24) : 0;
  const footFlare = Math.min(4.5, c.w * 0.15) * (burntDown ? 1.15 : 0.7);
  const topPinch = burntDown ? c.w * (0.06 + r() * 0.05) : c.w * 0.04;

  // Left edge (bottom to top)
  const left = [];
  const segs = Math.max(10, Math.round(c.h / 10));
  for (let i = 0; i <= segs; i++) {
    const t = i / segs;
    const py = yBot - t * c.h;
    const flare = t < 0.1 ? (1 - t / 0.1) ** 2 * footFlare : 0;
    const pinch = t > 0.75 ? ((t - 0.75) / 0.25) ** 1.4 * topPinch : 0;
    const px = x0 - flare + pinch + Math.sin(t * Math.PI * 2.5 + seed) * wobble * 0.65;
    left.push([px, py + (i === segs ? tilt * 0.5 : 0)]);
  }
  // Top asymmetrical melted crater rim (left to right)
  const rim = [];
  const dip = Math.min(7.5, Math.max(2.4, c.w * (burntDown ? 0.19 : 0.13)));
  const craterBias = 0.4 + r() * 0.2;
  for (let i = 1; i <= 9; i++) {
    const t = i / 10;
    const px = left.at(-1)[0] + ((x1 - topPinch) - left.at(-1)[0]) * t;
    const crater = Math.sin(t * Math.PI) * dip * (1 + 0.25 * Math.cos((t - craterBias) * Math.PI * 2));
    const slope = (0.5 - t) * tilt;
    rim.push([px, yTop + crater + slope]);
  }
  // Right edge (top to bottom)
  const right = [];
  for (let i = segs; i >= 0; i--) {
    const t = i / segs;
    const py = yBot - t * c.h;
    const flare = t < 0.1 ? (1 - t / 0.1) ** 2 * footFlare : 0;
    const pinch = t > 0.75 ? ((t - 0.75) / 0.25) ** 1.4 * topPinch : 0;
    const px = x1 + flare - pinch + Math.cos(t * Math.PI * 2.2 + seed * 1.3) * wobble * 0.65;
    right.push([px, py - (i === segs ? tilt * 0.5 : 0)]);
  }

  // Insert crisp V-notches on the right edge (walking top-to-bottom as py increases)
  const rightWithNotches = [];
  const notchDepth = Math.max(4.2, Math.min(c.w * 0.36, 13.5));
  const notchHalfH = Math.max(3.2, Math.min(6.8, c.h * 0.06));
  const sortedNotches = [...notches].sort((a, b) => b.at - a.at);
  let ni = 0;
  for (let i = 0; i < right.length; i++) {
    const [px, py] = right[i];
    const prevY = i > 0 ? right[i - 1][1] : yTop - 10;
    while (ni < sortedNotches.length) {
      const ny = yBot - sortedNotches[ni].at * c.h;
      if (ny <= py || i === right.length - 1) {
        if (ny >= prevY - 1 && ny > yTop + notchHalfH * 1.6 && ny < yBot - notchHalfH * 1.6) {
          rightWithNotches.push([x1, ny - notchHalfH]);
          rightWithNotches.push([x1 - notchDepth, ny]);
          rightWithNotches.push([x1, ny + notchHalfH]);
        }
        ni++;
      } else break;
    }
    const inNotch = sortedNotches.some(n => Math.abs(py - (yBot - n.at * c.h)) < notchHalfH * 0.95);
    if (!inNotch) rightWithNotches.push([px, py]);
  }

  // Organic wax rivulets/drips clinging down from the melted crater lip
  const dripCount = c.w >= 13 ? (burntDown ? 2 : 1) + (r() > 0.55 ? 1 : 0) : (r() > 0.4 ? 1 : 0);
  const drips = [];
  for (let d = 0; d < dripCount; d++) {
    const side = 0.16 + (d + r() * 0.6) * (0.68 / Math.max(1, dripCount));
    const dx = x0 + c.w * side;
    const dh = Math.min(c.h * 0.36, (10 + r() * 24) * Math.min(1.4, c.w / 22));
    const dw = Math.max(1.8, Math.min(4.6, c.w * 0.12));
    if (dh > 5) drips.push({ x: dx, y: yTop + dip * 0.45, h: dh, w: dw });
  }
  return { points: [...left, ...rim, ...rightWithNotches], left, rim, right: rightWithNotches, drips, notchDepth, notchHalfH, footFlare };
}

function pathFromPoints(pts) {
  const p = new Path2D();
  for (let i = 0; i < pts.length; i++) {
    if (i === 0) p.moveTo(pts[i][0], pts[i][1]);
    else p.lineTo(pts[i][0], pts[i][1]);
  }
  p.closePath();
  return p;
}

// ---------- PROOF: True per-book plate-colour Bayer 8x8 halftone press plate with live candlelight ----------
function drawProof(ctx, layout, table, pal, bookColorFn, { hoverDate, selectedDate }) {
  const { W, H, u, tableLeft, tableRight, tableY, tableThickness, candles, empties, book } = layout;
  const dot = Math.max(2, Math.round(2 * u));
  const GW = Math.ceil(W / dot), GH = Math.ceil(H / dot);
  const off = document.createElement('canvas');
  off.width = GW; off.height = GH;
  const og = off.getContext('2d');
  const img = og.createImageData(GW, GH);
  const data = img.data;

  // Per-pixel colour + halftone intensity buffers so EACH book renders in its own cover/plate wax colour
  // while today's flame casts real vermilion-amber raking light across neighbouring candles & the dark press bed!
  const blueBuf = new Float32Array(GW * GH);   // structural blue / table / shadow plate
  const redBuf = new Float32Array(GW * GH);    // vermilion flame / heat / raking candlelight
  const waxBuf = new Float32Array(GW * GH);    // per-book wax plate intensity
  const waxR = new Uint8Array(GW * GH);
  const waxG = new Uint8Array(GW * GH);
  const waxB = new Uint8Array(GW * GH);
  const coreBuf = new Uint8Array(GW * GH);     // bright flame heart

  const setPx = (gx, gy, b, r, w = 0, wCol = null, core = 0) => {
    if (gx < 0 || gx >= GW || gy < 0 || gy >= GH) return;
    const i = gy * GW + gx;
    if (b > blueBuf[i]) blueBuf[i] = b;
    if (r > redBuf[i]) redBuf[i] = r;
    if (w > waxBuf[i]) {
      waxBuf[i] = w;
      if (wCol) { waxR[i] = wCol[0]; waxG[i] = wCol[1]; waxB[i] = wCol[2]; }
    }
    if (core > coreBuf[i]) coreBuf[i] = core;
  };

  const burning = candles.find(c => c.slot.burning) || null;
  const flameGx = burning ? burning.x / dot : -9999;
  const flameGy = burning ? (burning.wickY - 8 * u) / dot : -9999;
  const lightReach = Math.max(130, Math.round(W * 0.28 / dot));

  // 0. Subtle dark page atmosphere around today's burning flame (using the darkness of the page!)
  if (burning && pal.isDark) {
    const bgR = Math.round(Math.min(W * 0.36, H * 0.56));
    const g = ctx.createRadialGradient(burning.x, burning.wickY - 12 * u, 6 * u, burning.x, burning.wickY + 60 * u, bgR);
    g.addColorStop(0, rgbStr(pal.flame, 0.14));
    g.addColorStop(0.45, rgbStr(pal.flame, 0.045));
    g.addColorStop(1, rgbStr(pal.flame, 0));
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, W, H);
  }

  // 1. Table press-bed ledge — ends cleanly above the day numbers and book title so every word sits on pure ground!
  const tx0 = Math.floor(tableLeft / dot), tx1 = Math.ceil(tableRight / dot);
  const ty0 = Math.floor(tableY / dot), th = Math.max(4, Math.floor(tableThickness / dot));
  for (let gy = ty0; gy < Math.min(GH, ty0 + th); gy++) {
    const f = (gy - ty0) / th;
    for (let gx = tx0; gx <= tx1; gx++) {
      const edgeFade = Math.min(1, (gx - tx0 + 2) / 10, (tx1 - gx + 2) / 10);
      const distF = burning ? Math.abs(gx - flameGx) / (lightReach * 0.85) : 9;
      const tableWarm = burning ? Math.max(0, 1 - distF) ** 1.7 : 0;
      if (gy === ty0) {
        setPx(gx, gy, (0.82 - tableWarm * 0.45) * edgeFade, tableWarm * 0.92 * edgeFade, 0.35 * edgeFade, pal.ink);
      } else if (gy === ty0 + 1) {
        setPx(gx, gy, (0.58 - tableWarm * 0.28) * edgeFade, tableWarm * 0.56 * edgeFade, 0.18 * edgeFade, pal.ink);
      } else {
        setPx(gx, gy, Math.max(0, (0.44 - f * 0.42)) * edgeFade, tableWarm * Math.max(0, 0.38 - f * 0.38) * edgeFade);
      }
    }
  }
  for (const e of empties) {
    const gx = Math.round(e.x / dot);
    for (let dx = -1; dx <= 1; dx++) setPx(gx + dx, ty0 - 1, e.slot.isFuture ? 0.15 : 0.34, 0, 0);
  }

  // Build candle body exclusion helper so streak threads NEVER slash across a candle's wax in Proof!
  const inCandleWax = (gx, gy) => {
    for (const c of candles) {
      const cx0 = Math.floor((c.x - c.w / 2) / dot) - 1;
      const cx1 = Math.ceil((c.x + c.w / 2) / dot) + 1;
      const cyTop = Math.floor(c.topY / dot);
      if (gx >= cx0 && gx <= cx1 && gy >= cyTop) return true;
    }
    return false;
  };

  // 2. Streak connection in Proof:
  // - In week view (wide spacing): a gentle, shallow hanging thread links wick to wick cleanly in open air.
  // - In month view (close spacing): light the wicks of consecutive days with a shared vermilion ember-glow,
  //   and drape a delicate shallow dotted thread ONLY in the open air between wicks (never crossing through wax!).
  for (const run of table.runs) {
    const pts = run.members.map(m => candles.find(c => c.slot.date === m.date)).filter(Boolean);
    if (!pts.length) continue;
    const tipAt = c => wickTipOf(c, seedOf(c.slot.date + ':' + (c.slot.mainBook || '')));
    // Light every wick belonging to this streak with a shared warm vermilion ember
    for (const c of pts) {
      if (c.slot.burning) continue;
      const tp = tipAt(c);
      const ex = Math.round(tp.x / dot), ey = Math.round(tp.y / dot);
      const rad = run.active ? 3 : 2;
      for (let dy = -rad; dy <= rad; dy++) for (let dx = -rad; dx <= rad; dx++) {
        const d = Math.hypot(dx, dy);
        if (d <= rad + 0.4 && !inCandleWax(ex + dx, ey + dy)) {
          setPx(ex + dx, ey + dy, 0, (run.active ? 0.96 : 0.68) * (1 - d / (rad + 1)));
        }
      }
    }
    const links = [];
    if (run.entersLeft) {
      const t0 = tipAt(pts[0]);
      links.push([tableLeft / dot, (t0.y + 4 * u) / dot, t0.x / dot, t0.y / dot]);
    }
    for (let i = 0; i + 1 < pts.length; i++) {
      const ta = tipAt(pts[i]), tb = tipAt(pts[i + 1]);
      links.push([ta.x / dot, ta.y / dot, tb.x / dot, tb.y / dot]);
    }
    if (run.exitsRight) {
      const tl = tipAt(pts.at(-1));
      links.push([tl.x / dot, tl.y / dot, layout.candleRight / dot, (tl.y + 4 * u) / dot]);
    }
    const isMonth = table.mode === 'month';
    for (const [x0, y0, x1, y1] of links) {
      const dx = Math.abs(x1 - x0), dy = Math.abs(y1 - y0);
      // In dense month view, skip steep vertical slashes (> 1.8x steeper than wide) so candles never look crossed out;
      // their lit ember wicks already clearly carry the shared flame across the jump!
      if (isMonth && dy > dx * 1.65) continue;
      const dist = Math.hypot(dx, dy);
      // Shallow hanging catenary (draping loosely downward between wicks instead of spiking up)
      const sag = Math.max(2, Math.min(isMonth ? 5 : 10, dist * 0.14));
      const mx = (x0 + x1) / 2;
      const my = (y0 + y1) / 2 + sag;
      const steps = Math.max(14, Math.ceil(dist * 1.6));
      for (let s = 0; s <= steps; s++) {
        if (isMonth && s % 2 === 1) continue; // airy dotted ember thread in month view
        const t = s / steps, q = 1 - t;
        const gx = Math.round(q * q * x0 + 2 * q * t * mx + t * t * x1);
        const gy = Math.round(q * q * y0 + 2 * q * t * my + t * t * y1);
        if (inCandleWax(gx, gy)) continue;
        setPx(gx, gy, 0, run.active ? 0.92 : 0.62);
      }
    }
  }

  // 3. Candles: per-book cover plate wax + burnt melted tops + wax pools + crooked wicks + raking candlelight!
  for (const c of candles) {
    const seed = seedOf(c.slot.date + ':' + (c.slot.mainBook || ''));
    const r = dice(seed);
    const gx0 = Math.floor((c.x - c.w / 2) / dot), gx1 = Math.ceil((c.x + c.w / 2) / dot);
    const gyTop = Math.floor(c.topY / dot), gyBot = Math.floor(c.y / dot);
    const gw = Math.max(2, gx1 - gx0), gh = Math.max(4, gyBot - gyTop);
    const active = c.slot.date === hoverDate || c.slot.date === selectedDate;
    const burntDown = !c.slot.burning;
    const notches = c.slot.notches || [];
    const nDepth = Math.max(2, Math.round(gw * 0.36));
    const nHalf = Math.max(1.6, Math.min(3.8, gh * 0.055));

    // Per-book wax plate colour + gloom falloff in the darkness away from today's flame
    const mainWax = waxInkForBook(c.slot.mainBook, bookColorFn, pal, 'proof');
    const distFromFlame = burning ? Math.hypot(c.x / dot - flameGx, (c.topY / dot - flameGy) * 0.5) : 0;
    const proxLight = burning ? Math.max(0, 1 - distFromFlame / lightReach) ** 1.45 : 0;
    const lightSide = burning && !c.slot.burning ? Math.sign(flameGx - c.x / dot) : -0.4; // -1 left, +1 right
    const gloom = pal.isDark && burning && !active && !c.slot.burning ? (0.58 + 0.42 * Math.max(0, 1 - distFromFlame / (lightReach * 2.2))) : 1;

    // Asymmetric melted crater profile across the top of a burnt candle
    const tiltSlope = burntDown ? (r() - 0.5) * Math.min(3.5, gw * 0.25) : 0;
    const craterDepth = burntDown ? Math.max(1.5, Math.min(4, gw * 0.22)) : 1.2;
    const dripX = Math.round(gx0 + gw * (0.25 + r() * 0.5));
    const dripLen = burntDown ? Math.min(Math.round(gh * 0.34), Math.round(4 + r() * 9)) : Math.round(3 + r() * 5);

    // Melted wax pool spreading onto the table at the candle's foot
    const poolExtra = burntDown ? Math.max(1, Math.min(4, Math.round(gw * 0.28))) : 1;
    for (let px = gx0 - poolExtra; px <= gx1 + poolExtra; px++) {
      const f = Math.abs(px - (gx0 + gx1) / 2) / (gw / 2 + poolExtra);
      if (f <= 1) {
        setPx(px, gyBot - 1, (1 - f) * 0.3, proxLight * (1 - f) * 0.45, (1 - f) * 0.8 * gloom, mainWax);
      }
    }

    for (let gy = gyTop; gy <= gyBot; gy++) {
      const vFrac = 1 - (gy - gyTop) / gh;
      const footWiden = vFrac < 0.08 ? Math.round((1 - vFrac / 0.08) * Math.min(2, poolExtra)) : 0;
      let cutRight = 0;
      for (const nt of notches) {
        const ny = gyBot - nt.at * gh;
        const dist = Math.abs(gy - ny);
        if (dist < nHalf) cutRight = Math.max(cutRight, (1 - dist / nHalf) * nDepth);
      }
      const seg = c.slot.segments.find(s => vFrac >= s.startFrac && vFrac <= s.endFrac + 0.001);
      const segWax = seg && seg.book !== c.slot.mainBook
        ? waxInkForBook(seg.book, bookColorFn, pal, 'proof')
        : mainWax;

      for (let gx = gx0 - footWiden; gx <= gx1 + footWiden - Math.round(cutRight); gx++) {
        const uFrac = Math.max(0, Math.min(1, (gx - gx0) / gw));
        // Carve asymmetrical melted crater at top rim
        const localTop = gyTop + Math.sin(uFrac * Math.PI) * craterDepth + (0.5 - uFrac) * tiltSlope;
        if (gy < localTop) continue;

        // Cylindrical lighting biased toward today's flame direction!
        const litPeak = lightSide > 0 ? 0.72 : 0.28;
        const cyl = Math.cos((uFrac - litPeak) * Math.PI * 0.92);
        const lit = Math.max(0.08, Math.min(1, 0.22 + 0.74 * Math.max(0, cyl)));
        const verticalShade = 0.84 + 0.16 * vFrac;
        const topGlow = c.slot.burning ? Math.max(0, 1 - (gy - gyTop) / Math.max(12, gh * 0.35)) : 0;
        // Raking candlelight from today's flame falling on the facing flank of neighbouring candles!
        const facingFlame = burning && !c.slot.burning
          ? (lightSide > 0 ? Math.max(0, (uFrac - 0.35) / 0.65) : Math.max(0, (0.65 - uFrac) / 0.65))
          : 0;
        const rakingWarm = proxLight * facingFlame * (0.45 + 0.55 * vFrac) * 0.85;
        const isDrip = Math.abs(gx - dripX) <= 0 && gy >= localTop && gy <= localTop + dripLen;

        if (pal.isDark) {
          const wVal = (lit * verticalShade * (active ? 1.0 : 0.88) + (isDrip ? 0.25 : 0)) * gloom;
          const bVal = (1 - lit) * 0.62 * gloom + (active ? 0.18 : 0);
          const rVal = Math.max(topGlow * 0.72 * lit, rakingWarm);
          setPx(gx, gy, bVal, rVal, wVal, segWax);
        } else {
          const wVal = (0.35 + (1 - lit * 0.7) * 0.62) * (active ? 1.0 : 0.88);
          const bVal = uFrac > 0.78 ? 0.52 : 0.08;
          const rVal = Math.max(topGlow * 0.72, rakingWarm * 0.8);
          setPx(gx, gy, bVal, rVal, wVal, segWax);
        }
      }
      if (cutRight > 1.2) setPx(gx1 - Math.round(cutRight) + 1, gy, 0, 0.92);
    }

    // Crooked charred wick (or upright wick on today's burning candle)
    const tip = wickTipOf(c, seed);
    const wx0 = c.x / dot, wy0 = (c.topY + 2) / dot;
    const wx1 = tip.x / dot, wy1 = tip.y / dot;
    const wSteps = Math.max(4, Math.ceil(Math.hypot(wx1 - wx0, wy1 - wy0) * 2));
    for (let s = 0; s <= wSteps; s++) {
      const t = s / wSteps;
      const gx = Math.round(wx0 + (wx1 - wx0) * t * t);
      const gy = Math.round(wy0 + (wy1 - wy0) * t);
      setPx(gx, gy, pal.isDark ? 0.25 : 0.9, c.slot.burning || c.slot.ember ? 0.9 : 0, 0.95, pal.ink);
    }
    if (tip.crooked) {
      // Tiny charred wick tip bead
      setPx(Math.round(wx1), Math.round(wy1), 0.9, 0, 0.95, pal.ink);
    }

    // Today's burning flame: vermilion Bayer-halftone teardrop + broad concentric dithered radiance rings
    if (c.slot.burning) {
      const fx = Math.round(c.x / dot), fy = Math.round(c.wickY / dot) - Math.max(6, Math.round(9 * u / dot));
      const fR = Math.max(14, Math.round((table.mode === 'single' ? 54 : 32) * u / dot));
      for (let gy = fy - fR; gy <= fy + fR; gy++) {
        for (let gx = fx - fR; gx <= fx + fR; gx++) {
          const dx = gx - fx, dy = gy - fy;
          const d = Math.hypot(dx, dy);
          if (d > fR) continue;
          const fyRel = (gy - (Math.round(c.wickY / dot) - 1)) / Math.max(7, fR * 0.5);
          const tearW = fyRel <= 0 && fyRel >= -1.15
            ? Math.sin(Math.max(0, -fyRel / 1.15) * Math.PI) * Math.max(2.8, fR * 0.22) * (1 + fyRel * 0.35)
            : 0;
          if (tearW > 0 && Math.abs(dx) <= tearW) {
            const inner = Math.abs(dx) < tearW * 0.38 && fyRel > -0.65 && fyRel < -0.15;
            setPx(gx, gy, 0, inner ? 0.3 : 0.98, 0, null, inner ? 1 : 0);
          } else {
            const ring = 0.5 + 0.5 * Math.cos(d / Math.max(2.2, 3.2 * u / dot) * Math.PI);
            const fade = Math.max(0, 1 - d / fR) ** 1.45;
            setPx(gx, gy, 0, ring * fade * 0.78);
          }
        }
      }
    } else if (c.slot.ember) {
      const ex = Math.round(tip.x / dot), ey = Math.round(tip.y / dot);
      for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) {
        const d = Math.hypot(dx, dy);
        if (d <= 2.4) setPx(ex + dx, ey + dy, 0, 1 - d / 2.6);
      }
    }
  }

  // 4. Book & Unburnt Wax at the table's right end (tinted in the current book's own cover colour!)
  if (book) {
    const bookWax = waxInkForBook(table.currentBook.id, bookColorFn, pal, 'proof');
    const bx0 = Math.floor(book.x / dot), bx1 = Math.ceil((book.x + book.w) / dot);
    const by0 = Math.floor(book.y / dot), by1 = Math.floor(book.tableY / dot);
    const bh = Math.max(4, by1 - by0);
    for (let gy = by0; gy <= by1; gy++) {
      const f = (gy - by0) / bh;
      const isCover = f < 0.22 || f > 0.8;
      for (let gx = bx0; gx <= bx1; gx++) {
        if (isCover) setPx(gx, gy, 0.3, 0, 0.92, bookWax);
        else setPx(gx, gy, 0.18, 0, (gy % 2 === 0) ? 0.6 : 0.2, pal.ink);
      }
    }
    const ux0 = Math.floor((book.waxX - book.waxW / 2) / dot);
    const ux1 = Math.ceil((book.waxX + book.waxW / 2) / dot);
    const uyTop = Math.floor(book.waxTopY / dot);
    const uyBot = Math.floor(book.waxBaseY / dot);
    const uw = Math.max(3, ux1 - ux0);
    for (let gy = uyTop; gy <= uyBot; gy++) {
      const topCone = gy - uyTop < 3 ? (3 - (gy - uyTop)) * 0.1 : 0;
      for (let gx = ux0; gx <= ux1; gx++) {
        const uFrac = (gx - ux0) / uw;
        if (uFrac < topCone || uFrac > 1 - topCone) continue;
        const border = gx === ux0 || gx === ux1 || gy === uyTop;
        const cyl = Math.cos((uFrac - 0.34) * Math.PI * 0.92);
        const lit = Math.max(0.08, 0.18 + 0.56 * Math.max(0, cyl));
        if (pal.isDark) {
          setPx(gx, gy, border ? 0.65 : (0.16 + (1 - lit) * 0.44), 0, border ? 0.42 : lit * 0.46, bookWax);
        } else {
          setPx(gx, gy, border ? 0.72 : (0.1 + (1 - lit) * 0.4), 0, border ? 0.4 : lit * 0.3, bookWax);
        }
      }
      if ((uyBot - gy) > 2 && (uyBot - gy) % Math.max(5, Math.round(16 * u / dot)) === 0 && gy > uyTop + 2) {
        setPx(ux1 - 1, gy, 0.85, 0, 0.6, pal.ink);
        setPx(ux1 - 2, gy, 0.68, 0, 0.45, pal.ink);
      }
    }
    const uwx = Math.round(book.waxX / dot);
    for (let gy = uyTop - Math.max(3, Math.round(6 * u / dot)); gy < uyTop; gy++) setPx(uwx, gy, 0.8, 0, 0.75, pal.ink);
  }

  // Composite Bayer 8x8 dither into RGBA pixels
  const blueCol = pal.you;
  const redCol = pal.flame;
  for (let gy = 0; gy < GH; gy++) {
    for (let gx = 0; gx < GW; gx++) {
      const idx = gy * GW + gx;
      const b = blueBuf[idx], r = redBuf[idx], w = waxBuf[idx], cr = coreBuf[idx];
      if (!b && !r && !w && !cr) continue;
      if (cr) {
        const p = idx * 4;
        data[p] = pal.flameCore[0]; data[p + 1] = pal.flameCore[1]; data[p + 2] = pal.flameCore[2]; data[p + 3] = 255;
        continue;
      }
      const tB = B8[(gy & 7) * 8 + (gx & 7)];
      const tR = B8[((gy + 3) & 7) * 8 + ((gx + 5) & 7)];
      const tW = B8[((gy + 5) & 7) * 8 + ((gx + 2) & 7)];
      const isR = r > (r >= 0.95 ? -1 : tR);
      const isW = w > tW;
      const isB = b > tB;
      if (!isR && !isW && !isB) continue;
      let col;
      if (isR && isW) col = mixRgb([waxR[idx], waxG[idx], waxB[idx]], pal.warmLight, 0.68);
      else if (isR) col = redCol;
      else if (isW) col = [waxR[idx], waxG[idx], waxB[idx]];
      else col = blueCol;
      const p = idx * 4;
      data[p] = col[0]; data[p + 1] = col[1]; data[p + 2] = col[2]; data[p + 3] = 255;
    }
  }
  og.putImageData(img, 0, 0);

  ctx.save();
  ctx.imageSmoothingEnabled = false;
  ctx.drawImage(off, 0, 0, GW * dot, GH * dot);
  ctx.restore();

  // Crisp press registration brackets under hovered/selected candle
  const focusCandle = candles.find(c => c.slot.date === (hoverDate || selectedDate));
  if (focusCandle) {
    ctx.save();
    ctx.strokeStyle = rgbStr(pal.flame, 0.92);
    ctx.lineWidth = Math.max(1.5, 1.5 * u);
    const hw = Math.max(8, focusCandle.w / 2 + 4);
    ctx.beginPath();
    ctx.moveTo(focusCandle.x - hw, tableY + 4);
    ctx.lineTo(focusCandle.x + hw, tableY + 4);
    ctx.stroke();
    ctx.restore();
  }
}

// ---------- ENGRAVED / ILLUMINATED / ARTISANAL THEMES (Mordant, Legenda, and all 8 others) ----------
function drawArtisanal(ctx, themeId, layout, table, pal, bookColorFn, { hoverDate, selectedDate }) {
  const { W, H, u, tableLeft, tableRight, tableY, tableThickness, candles, empties, book } = layout;
  const isMordant = themeId === 'mordant';
  const isLegenda = themeId === 'legenda';
  const isLucubration = themeId === 'lucubration';
  const isEngine = themeId === 'engine';
  const isTacet = themeId === 'tacet';
  const isSelvedge = themeId === 'selvedge';
  const isFairsheet = themeId === 'fairsheet';
  const isZwischen = themeId === 'zwischenraum';
  const isGlossa = themeId === 'glossa';
  const isHabitus = themeId === 'habitus';

  const burning = candles.find(c => c.slot.burning) || null;
  const lightReach = Math.max(260 * u, W * 0.34);

  // 0. Atmospheric light from today's burning flame falling across the dark room & onto the table
  if (burning && (pal.isDark || isLucubration)) {
    ctx.save();
    const rad = Math.max(280 * u, W * 0.38);
    const g = ctx.createRadialGradient(
      burning.x, burning.wickY - 10 * u, 6 * u,
      burning.x, burning.wickY + 80 * u, rad
    );
    const glowAlpha = isLucubration ? 0.28 : (isLegenda ? 0.19 : 0.14);
    g.addColorStop(0, rgbStr(pal.warmLight, glowAlpha));
    g.addColorStop(0.45, rgbStr(pal.warmLight, glowAlpha * 0.38));
    g.addColorStop(1, rgbStr(pal.warmLight, 0));
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, W, H);
    ctx.restore();
  }

  // 1. THE TABLE — each theme draws its own surface, plus warm reflected candlelight pool under today's candle!
  ctx.save();
  if (isTacet) {
    const gap = Math.max(4, Math.round(5 * u));
    ctx.strokeStyle = rgbStr(pal.ink, 0.55);
    ctx.lineWidth = Math.max(0.9, 1 * u);
    for (let i = 0; i < 5; i++) {
      ctx.beginPath(); ctx.moveTo(tableLeft, tableY + i * gap); ctx.lineTo(tableRight, tableY + i * gap); ctx.stroke();
    }
    ctx.lineWidth = Math.max(2.2, 2.5 * u);
    ctx.strokeStyle = rgbStr(pal.ink, 0.85);
    for (const bx of [tableLeft + 1, tableRight - 1]) {
      ctx.beginPath(); ctx.moveTo(bx, tableY); ctx.lineTo(bx, tableY + 4 * gap); ctx.stroke();
    }
  } else if (isFairsheet) {
    ctx.strokeStyle = rgbStr(pal.ink, 0.78);
    ctx.lineWidth = Math.max(1.5, 1.5 * u);
    ctx.beginPath(); ctx.moveTo(tableLeft, tableY); ctx.lineTo(tableRight, tableY); ctx.stroke();
    ctx.lineWidth = Math.max(0.8, 0.9 * u);
    ctx.beginPath(); ctx.moveTo(tableLeft, tableY + 6 * u); ctx.lineTo(tableRight, tableY + 6 * u); ctx.stroke();
    const block = 28 * u;
    ctx.fillStyle = rgbStr(pal.ink, 0.22);
    for (let x = tableLeft; x + block < tableRight; x += block * 2) {
      ctx.fillRect(x, tableY + 1, Math.min(block, tableRight - x), 4.5 * u);
    }
  } else if (isSelvedge) {
    ctx.fillStyle = rgbStr(pal.table, pal.isDark ? 0.5 : 0.12);
    ctx.fillRect(tableLeft, tableY, tableRight - tableLeft, tableThickness);
    ctx.strokeStyle = rgbStr(pal.ink, 0.72);
    ctx.lineWidth = Math.max(1.2, 1.3 * u);
    ctx.beginPath(); ctx.moveTo(tableLeft, tableY); ctx.lineTo(tableRight, tableY); ctx.stroke();
    ctx.setLineDash([5 * u, 4 * u]);
    ctx.strokeStyle = rgbStr(pal.accent, 0.75);
    ctx.beginPath(); ctx.moveTo(tableLeft + 6, tableY + tableThickness * 0.55); ctx.lineTo(tableRight - 6, tableY + tableThickness * 0.55); ctx.stroke();
    ctx.setLineDash([]);
  } else if (isEngine) {
    ctx.strokeStyle = rgbStr(pal.ink, 0.85);
    ctx.lineWidth = Math.max(1.4, 1.5 * u);
    ctx.beginPath(); ctx.moveTo(tableLeft, tableY); ctx.lineTo(tableRight, tableY); ctx.stroke();
    ctx.lineWidth = Math.max(0.8, 0.9 * u);
    ctx.beginPath(); ctx.moveTo(tableLeft, tableY + 4 * u); ctx.lineTo(tableRight, tableY + 4 * u); ctx.stroke();
    ctx.strokeStyle = rgbStr(pal.ink, 0.35);
    for (let x = tableLeft + 6; x < tableRight - 6; x += 6 * u) {
      ctx.beginPath(); ctx.moveTo(x, tableY + 4 * u); ctx.lineTo(x - 8 * u, tableY + 14 * u); ctx.stroke();
    }
  } else if (isMordant) {
    const plankH = Math.max(10, 12 * u);
    const tg = ctx.createLinearGradient(0, tableY, 0, tableY + plankH + 14 * u);
    tg.addColorStop(0, rgbStr(pal.table, pal.isDark ? 0.82 : 0.28));
    tg.addColorStop(0.5, rgbStr(pal.table, pal.isDark ? 0.4 : 0.14));
    tg.addColorStop(1, rgbStr(pal.table, 0));
    ctx.fillStyle = tg;
    ctx.fillRect(tableLeft, tableY, tableRight - tableLeft, plankH + 14 * u);
    ctx.strokeStyle = rgbStr(pal.ink, pal.isDark ? 0.32 : 0.42);
    ctx.lineWidth = Math.max(0.75, 0.85 * u);
    const stepH = Math.max(5, 6.5 * u);
    for (let x = tableLeft + 8; x < tableRight - 8; x += stepH) {
      const edge = Math.min(1, (x - tableLeft) / 70, (tableRight - x) / 70);
      const len = (7 + 9 * edge) * u;
      ctx.beginPath(); ctx.moveTo(x, tableY + 1); ctx.lineTo(x - len * 0.55, tableY + len); ctx.stroke();
    }
    ctx.strokeStyle = rgbStr(pal.ink, pal.isDark ? 0.72 : 0.86);
    ctx.lineWidth = Math.max(1.8, 2.2 * u);
    wobblyLine(ctx, tableLeft, tableY, tableRight, tableY, 41, 1.2 * u, 36);
    ctx.lineWidth = Math.max(0.9, 1 * u);
    ctx.strokeStyle = rgbStr(pal.ink, pal.isDark ? 0.35 : 0.48);
    wobblyLine(ctx, tableLeft + 4, tableY + plankH * 0.7, tableRight - 4, tableY + plankH * 0.7, 89, 1.0 * u, 28);
  } else if (isLegenda) {
    // Richer dark bench under the double wet-ink rule
    if (pal.isDark) {
      const tg = ctx.createLinearGradient(0, tableY, 0, tableY + 18 * u);
      tg.addColorStop(0, rgbStr(pal.table, 0.9));
      tg.addColorStop(1, rgbStr(pal.table, 0));
      ctx.fillStyle = tg;
      ctx.fillRect(tableLeft, tableY, tableRight - tableLeft, 18 * u);
    }
    ctx.strokeStyle = rgbStr(pal.ink, 0.82);
    ctx.lineWidth = Math.max(1.6, 1.8 * u);
    wobblyLine(ctx, tableLeft, tableY, tableRight, tableY, 17, 0.9 * u, 30);
    ctx.strokeStyle = rgbStr(pal.you, 0.45);
    ctx.lineWidth = Math.max(0.9, 1 * u);
    wobblyLine(ctx, tableLeft + 4, tableY + 5 * u, tableRight - 4, tableY + 5 * u, 23, 0.7 * u, 26);
    ctx.fillStyle = rgbStr(pal.streak, 0.85);
    for (const ex of [tableLeft + 4, tableRight - 4]) {
      ctx.beginPath();
      ctx.moveTo(ex, tableY - 3.5 * u); ctx.lineTo(ex + 3.5 * u, tableY);
      ctx.lineTo(ex, tableY + 3.5 * u); ctx.lineTo(ex - 3.5 * u, tableY);
      ctx.closePath(); ctx.fill();
    }
  } else {
    const plankH = Math.max(8, 10 * u);
    const tg = ctx.createLinearGradient(0, tableY, 0, tableY + plankH + 14 * u);
    tg.addColorStop(0, rgbStr(pal.table, pal.isDark ? 0.85 : 0.22));
    tg.addColorStop(1, rgbStr(pal.table, 0));
    ctx.fillStyle = tg;
    ctx.fillRect(tableLeft, tableY, tableRight - tableLeft, plankH + 14 * u);
    ctx.strokeStyle = rgbStr(pal.ink, isGlossa ? 0.72 : 0.52);
    ctx.lineWidth = Math.max(1.2, 1.4 * u);
    ctx.beginPath(); ctx.moveTo(tableLeft, tableY); ctx.lineTo(tableRight, tableY); ctx.stroke();
    if (isZwischen) {
      ctx.fillStyle = rgbStr(pal.soft, 0.28);
      for (let x = tableLeft + 10; x < tableRight - 10; x += 24 * u) {
        ctx.fillRect(x, tableY + 4 * u, 7 * u, 3.5 * u);
      }
    }
  }

  // Warm pool of candlelight reflected across the table surface right beneath today's flame!
  if (burning && !isEngine && !isTacet) {
    const poolR = Math.max(150 * u, W * 0.16);
    const lg = ctx.createRadialGradient(burning.x, tableY + 1, 2, burning.x, tableY + 2, poolR);
    lg.addColorStop(0, rgbStr(pal.warmLight, pal.isDark ? 0.42 : 0.22));
    lg.addColorStop(0.5, rgbStr(pal.warmLight, pal.isDark ? 0.14 : 0.08));
    lg.addColorStop(1, rgbStr(pal.warmLight, 0));
    ctx.fillStyle = lg;
    ctx.fillRect(Math.max(tableLeft, burning.x - poolR), tableY - 4 * u, poolR * 2, 18 * u);
  }

  // Empty places on the table
  for (const e of empties) {
    const alpha = e.slot.isFuture ? 0.16 : 0.34;
    ctx.strokeStyle = rgbStr(pal.soft, alpha);
    ctx.lineWidth = Math.max(1, 1.1 * u);
    const rw = Math.max(3, Math.min(8, e.step * 0.18));
    ctx.beginPath(); ctx.moveTo(e.x - rw, tableY - 1.5); ctx.lineTo(e.x + rw, tableY - 1.5); ctx.stroke();
  }
  ctx.restore();

  // 2. STREAK FLAME-THREADS (linking wick tip to wick tip)
  ctx.save();
  for (const run of table.runs) {
    const pts = run.members.map(m => candles.find(c => c.slot.date === m.date)).filter(Boolean);
    if (!pts.length) continue;
    const tipAt = c => wickTipOf(c, seedOf(c.slot.date + ':' + (c.slot.mainBook || '')));
    const links = [];
    if (run.entersLeft) {
      const t0 = tipAt(pts[0]);
      links.push([tableLeft, t0.y - 10 * u, t0.x, t0.y]);
    }
    for (let i = 0; i + 1 < pts.length; i++) {
      const ta = tipAt(pts[i]), tb = tipAt(pts[i + 1]);
      links.push([ta.x, ta.y, tb.x, tb.y]);
    }
    if (run.exitsRight) {
      const tl = tipAt(pts.at(-1));
      links.push([tl.x, tl.y, layout.candleRight, tl.y - 10 * u]);
    }

    for (let li = 0; li < links.length; li++) {
      const [x0, y0, x1, y1] = links[li];
      const dist = Math.hypot(x1 - x0, y1 - y0);
      const lift = Math.max(8 * u, Math.min(22 * u, dist * 0.15));
      const bias = Math.abs(y0 - y1) > 22 * u ? (y0 < y1 ? 0.34 : 0.66) : 0.5;
      const mx = x0 + (x1 - x0) * bias;
      const my = Math.min(y0, y1) - lift;

      if (isTacet) {
        ctx.fillStyle = rgbStr(pal.streak, run.active ? 0.9 : 0.65);
        ctx.beginPath();
        ctx.moveTo(x0, y0);
        ctx.quadraticCurveTo(mx, my - 2.4 * u, x1, y1);
        ctx.quadraticCurveTo(mx, my + 1.1 * u, x0, y0);
        ctx.fill();
      } else {
        if (pal.isDark) {
          ctx.strokeStyle = rgbStr(pal.streak, run.active ? 0.24 : 0.1);
          ctx.lineWidth = 5 * u;
          ctx.beginPath(); ctx.moveTo(x0, y0); ctx.quadraticCurveTo(mx, my, x1, y1); ctx.stroke();
        }
        ctx.strokeStyle = rgbStr(pal.streak, run.active ? 0.88 : 0.56);
        ctx.lineWidth = Math.max(1.2, (run.active ? 1.7 : 1.2) * u);
        if (isSelvedge) ctx.setLineDash([5 * u, 3.5 * u]);
        else if (isFairsheet) ctx.setLineDash([8 * u, 3 * u, 2 * u, 3 * u]);
        ctx.beginPath(); ctx.moveTo(x0, y0); ctx.quadraticCurveTo(mx, my, x1, y1); ctx.stroke();
        ctx.setLineDash([]);
        if ((isLegenda || isMordant) && run.active && li % 2 === 0 && dist > 26) {
          const sx = 0.25 * x0 + 0.5 * mx + 0.25 * x1;
          const sy = 0.25 * y0 + 0.5 * my + 0.25 * y1;
          ctx.fillStyle = rgbStr(pal.streak, 0.85);
          ctx.beginPath(); ctx.arc(sx, sy, 1.5 * u, 0, Math.PI * 2); ctx.fill();
        }
      }
    }
  }
  ctx.restore();

  // 3. THE CANDLES — per-book wax, melted pools, carved notches, crooked wicks, and raking candlelight!
  for (const c of candles) {
    const seed = seedOf(c.slot.date + ':' + (c.slot.mainBook || ''));
    const outline = buildCandleOutline(c, seed);
    const clipPath = pathFromPoints(outline.points);
    const isFocus = c.slot.date === hoverDate || c.slot.date === selectedDate;
    const waxCol = isEngine ? pal.leaf : waxInkForBook(c.slot.mainBook, bookColorFn, pal, themeId);
    const bookRgb = parseRgb(bookColorFn(c.slot.mainBook), pal.wax);

    // Distance & direction to today's burning flame for raking light and dark-page chiaroscuro
    const distF = burning ? Math.hypot(c.x - burning.x, (c.topY - burning.wickY) * 0.45) : 0;
    const prox = burning ? Math.max(0, 1 - distF / lightReach) ** 1.5 : 0;
    const lightSide = burning && !c.slot.burning ? Math.sign(burning.x - c.x) : -1;
    const farGloom = pal.isDark && burning && !isFocus && !c.slot.burning
      ? (0.64 + 0.36 * Math.max(0, 1 - distF / (lightReach * 2.1)))
      : 1;

    const shadedWax = pal.isDark && farGloom < 1 ? mixRgb(pal.ground, waxCol, farGloom) : waxCol;
    const shadowCol = isEngine ? pal.ink : mixRgb(shadedWax, pal.isDark ? [10, 8, 12] : pal.ink, pal.isDark ? 0.48 : 0.36);
    const highlightCol = pal.isDark ? mixRgb(shadedWax, [255, 248, 234], 0.34) : mixRgb(shadedWax, [255, 255, 250], 0.46);

    ctx.save();

    // Cast shadow & pooled wax puddle spreading onto the table at the candle's base
    if (!isEngine && !isGlossa) {
      const shOff = burning && !c.slot.burning ? -lightSide * c.w * 0.22 : c.w * 0.14;
      ctx.fillStyle = rgbStr(pal.isDark ? [0, 0, 0] : pal.ink, pal.isDark ? 0.48 : 0.16);
      ctx.beginPath();
      ctx.ellipse(c.x + shOff, tableY + 2 * u, c.w * 0.72, Math.max(2.6, 4 * u), 0, 0, Math.PI * 2);
      ctx.fill();
      if (!c.slot.burning || c.w >= 14) {
        // Real melted wax pool around the candle foot
        const poolW = c.w * (c.slot.burning ? 0.62 : 0.74);
        ctx.fillStyle = rgbStr(shadedWax, pal.isDark ? 0.68 : 0.8);
        ctx.beginPath();
        ctx.ellipse(c.x, tableY - 0.5, poolW, Math.max(2.5, 3.8 * u), 0, Math.PI, Math.PI * 2);
        ctx.fill();
        ctx.strokeStyle = rgbStr(pal.ink, pal.isDark ? 0.36 : 0.42);
        ctx.lineWidth = Math.max(0.7, 0.8 * u);
        ctx.stroke();
      }
    }

    // Candle body fill & texture (clipped to the organically burnt, notched silhouette)
    ctx.save();
    ctx.clip(clipPath);

    if (isEngine) {
      ctx.fillStyle = rgbStr(pal.leaf, 1);
      ctx.fillRect(c.x - c.w, c.topY - 6, c.w * 2, c.h + 12);
      ctx.strokeStyle = rgbStr(pal.ink, 0.72);
      ctx.lineWidth = Math.max(0.7, 0.8 * u);
      const stepV = Math.max(2.5, 3 * u);
      for (let x = c.x + c.w * 0.04; x <= c.x + c.w / 2; x += stepV) {
        const dense = (x - c.x) / (c.w / 2);
        ctx.globalAlpha = 0.25 + 0.65 * dense;
        ctx.beginPath(); ctx.moveTo(x, c.topY); ctx.lineTo(x, c.y); ctx.stroke();
      }
      ctx.globalAlpha = 0.38;
      for (let y = c.topY + 4; y < c.y; y += 5 * u) {
        ctx.beginPath(); ctx.moveTo(c.x + c.w * 0.18, y); ctx.lineTo(c.x + c.w / 2, y); ctx.stroke();
      }
      ctx.globalAlpha = 1;
    } else if (isLegenda) {
      ctx.fillStyle = rgbStr(shadedWax, pal.isDark ? 0.9 : 0.94);
      ctx.fillRect(c.x - c.w, c.topY - 6, c.w * 2, c.h + 12);
      const r = dice(seed + 7);
      ctx.strokeStyle = rgbStr(bookRgb, pal.isDark ? 0.58 : 0.46);
      ctx.lineWidth = Math.max(1.1, 1.3 * u);
      const gap = Math.max(2.8, 3.6 * u);
      for (let d = -c.h; d < c.w + c.h; d += gap) {
        const x1 = c.x - c.w / 2 + d, y1 = c.topY;
        const x2 = x1 - c.h * 0.45, y2 = c.y;
        ctx.globalAlpha = 0.32 + 0.5 * r();
        ctx.beginPath(); ctx.moveTo(x1, y1); ctx.lineTo(x2, y2); ctx.stroke();
      }
      ctx.strokeStyle = rgbStr(pal.ink, pal.isDark ? 0.34 : 0.26);
      for (let y = c.topY + 2; y < c.y; y += gap * 1.1) {
        ctx.globalAlpha = 0.28 + 0.35 * r();
        ctx.beginPath(); ctx.moveTo(c.x + c.w * 0.08, y); ctx.lineTo(c.x + c.w / 2, y + 3 * u); ctx.stroke();
      }
      ctx.globalAlpha = 1;
    } else {
      // Directional cylindrical wax gradient biased toward today's flame!
      const cg = ctx.createLinearGradient(c.x - c.w / 2, 0, c.x + c.w / 2, 0);
      if (lightSide > 0 && burning && !c.slot.burning) {
        cg.addColorStop(0, rgbStr(shadowCol, 1));
        cg.addColorStop(0.45, rgbStr(shadedWax, 1));
        cg.addColorStop(0.76, rgbStr(highlightCol, 1));
        cg.addColorStop(1, rgbStr(mixRgb(shadedWax, pal.warmLight, prox * 0.45), 1));
      } else {
        cg.addColorStop(0, rgbStr(mixRgb(shadedWax, shadowCol, 0.22), 1));
        cg.addColorStop(0.28, rgbStr(highlightCol, 1));
        cg.addColorStop(0.62, rgbStr(shadedWax, 1));
        cg.addColorStop(1, rgbStr(shadowCol, 1));
      }
      ctx.fillStyle = cg;
      ctx.fillRect(c.x - c.w, c.topY - 6, c.w * 2, c.h + 12);

      // Multi-book banding inside the wax when more than one book was read that evening
      if (c.slot.segments.length > 1) {
        for (const seg of c.slot.segments) {
          if (seg.book === c.slot.mainBook) continue;
          const sy1 = c.y - seg.endFrac * c.h, sy2 = c.y - seg.startFrac * c.h;
          const segWax = waxInkForBook(seg.book, bookColorFn, pal, themeId);
          ctx.fillStyle = rgbStr(segWax, pal.isDark ? 0.55 : 0.45);
          ctx.fillRect(c.x - c.w / 2 - 4, sy1, c.w + 8, sy2 - sy1);
        }
      }

      // Surface engraving on the wax cylinder
      if (isMordant) {
        ctx.strokeStyle = rgbStr(pal.ink, pal.isDark ? 0.44 : 0.52);
        ctx.lineWidth = Math.max(0.75, 0.85 * u);
        const hStep = Math.max(3.2, 4 * u);
        for (let y = c.topY + 5; y < c.y - 3; y += hStep) {
          const rx = c.x + c.w / 2;
          const reach = c.w * (0.28 + 0.22 * Math.sin(y * 0.13 + seed));
          ctx.beginPath();
          ctx.moveTo(rx - reach, y + 1.2);
          ctx.quadraticCurveTo(rx - reach * 0.35, y + 2.4, rx, y);
          ctx.stroke();
        }
      } else if (isSelvedge) {
        ctx.strokeStyle = rgbStr(pal.ink, 0.24);
        ctx.lineWidth = 0.8 * u;
        for (let y = c.topY + 4; y < c.y - 2; y += 4.5 * u) {
          ctx.beginPath(); ctx.moveTo(c.x - c.w / 2, y); ctx.lineTo(c.x + c.w / 2, y); ctx.stroke();
        }
      } else if (isHabitus) {
        const r = dice(seed + 19);
        ctx.fillStyle = rgbStr(pal.ink, 0.38);
        const dots = Math.min(90, Math.round(c.w * c.h / 24));
        for (let k = 0; k < dots; k++) {
          const uq = Math.pow(r(), 0.48);
          ctx.fillRect(c.x - c.w / 2 + uq * c.w, c.topY + r() * c.h, 1.1 * u, 1.1 * u);
        }
      } else if (isGlossa || isTacet) {
        ctx.strokeStyle = rgbStr(pal.ink, 0.32);
        ctx.lineWidth = 0.8 * u;
        for (let q = 0.55; q <= 0.92; q += 0.14) {
          const lx = c.x - c.w / 2 + c.w * q;
          ctx.beginPath(); ctx.moveTo(lx, c.topY + 2); ctx.lineTo(lx, c.y); ctx.stroke();
        }
      } else if (isFairsheet) {
        ctx.strokeStyle = rgbStr(pal.ink, 0.38);
        ctx.lineWidth = 0.8 * u;
        for (let y = c.y - 10 * u; y > c.topY + 6; y -= 12 * u) {
          ctx.beginPath(); ctx.moveTo(c.x - c.w / 2, y); ctx.lineTo(c.x - c.w / 2 + Math.min(5 * u, c.w * 0.25), y); ctx.stroke();
        }
      }
    }

    // Translucent warm flame glow penetrating top of today's burning wax
    if (c.slot.burning) {
      const wg = ctx.createLinearGradient(0, c.topY, 0, c.topY + Math.min(c.h * 0.52, 58 * u));
      wg.addColorStop(0, rgbStr(pal.warmLight, 0.68));
      wg.addColorStop(0.45, rgbStr(pal.warmLight, 0.22));
      wg.addColorStop(1, rgbStr(pal.warmLight, 0));
      ctx.fillStyle = wg;
      ctx.fillRect(c.x - c.w / 2 - 4, c.topY, c.w + 8, Math.min(c.h * 0.52, 58 * u));
    } else if (prox > 0.06 && !isEngine) {
      // Raking candlelight cast from today's burning flame onto the facing flank of neighbouring candles!
      const lx0 = lightSide > 0 ? c.x + c.w / 2 : c.x - c.w / 2;
      const lx1 = lightSide > 0 ? c.x - c.w * 0.2 : c.x + c.w * 0.2;
      const rg = ctx.createLinearGradient(lx0, 0, lx1, 0);
      rg.addColorStop(0, rgbStr(pal.warmLight, prox * (pal.isDark ? 0.56 : 0.28)));
      rg.addColorStop(0.55, rgbStr(pal.warmLight, prox * (pal.isDark ? 0.16 : 0.08)));
      rg.addColorStop(1, rgbStr(pal.warmLight, 0));
      ctx.fillStyle = rg;
      ctx.fillRect(c.x - c.w / 2 - 4, c.topY, c.w + 8, c.h);
    }

    // Wax drips running down from the melted crater lip
    for (const d of outline.drips) {
      ctx.fillStyle = rgbStr(highlightCol, 0.88);
      ctx.beginPath();
      ctx.moveTo(d.x - d.w / 2, d.y);
      ctx.lineTo(d.x - d.w * 0.38, d.y + d.h - d.w * 0.5);
      ctx.arc(d.x, d.y + d.h - d.w * 0.5, d.w * 0.52, Math.PI, 0, true);
      ctx.lineTo(d.x + d.w / 2, d.y);
      ctx.closePath();
      ctx.fill();
      ctx.strokeStyle = rgbStr(pal.ink, 0.45);
      ctx.lineWidth = Math.max(0.7, 0.75 * u);
      ctx.stroke();
    }

    ctx.restore(); // end candle clip

    // Crisp outer engraved contour
    ctx.strokeStyle = rgbStr(isFocus ? pal.accent : pal.ink, isFocus ? 0.96 : (pal.isDark ? 0.65 * farGloom : 0.84));
    ctx.lineWidth = Math.max(1.0, (isFocus ? 1.85 : (isMordant || isLegenda ? 1.4 : 1.15)) * u);
    ctx.lineJoin = 'round';
    ctx.stroke(clipPath);

    // Subtle melted dish rim highlight
    ctx.strokeStyle = rgbStr(highlightCol, pal.isDark ? 0.5 * farGloom : 0.72);
    ctx.lineWidth = Math.max(0.9, 1 * u);
    ctx.beginPath();
    ctx.moveTo(c.x - c.w * 0.38, c.topY + 2);
    ctx.quadraticCurveTo(c.x, c.topY + Math.min(6, c.w * 0.16), c.x + c.w * 0.38, c.topY + 2);
    ctx.stroke();

    // Notch emphasis marks
    for (const nt of c.slot.notches) {
      const ny = c.y - nt.at * c.h;
      if (ny <= c.topY + 6 || ny >= c.y - 6) continue;
      if (isTacet) {
        ctx.strokeStyle = rgbStr(pal.accent, 0.85);
        ctx.lineWidth = 1.2 * u;
        const nx = c.x + c.w / 2 + 2;
        ctx.beginPath();
        ctx.moveTo(nx, ny + 3 * u); ctx.lineTo(nx + 3.5 * u, ny - 4 * u);
        ctx.moveTo(nx + 3 * u, ny + 3 * u); ctx.lineTo(nx + 6.5 * u, ny - 4 * u);
        ctx.stroke();
      } else if (isZwischen || isHabitus || isEngine) {
        ctx.strokeStyle = rgbStr(pal.flame, 0.85);
        ctx.lineWidth = 1.1 * u;
        ctx.beginPath();
        ctx.moveTo(c.x + c.w / 2 - outline.notchDepth, ny);
        ctx.lineTo(c.x + c.w / 2 + 3.5 * u, ny);
        ctx.stroke();
      } else {
        ctx.strokeStyle = rgbStr(pal.ink, pal.isDark ? 0.55 : 0.62);
        ctx.lineWidth = Math.max(0.9, 1 * u);
        ctx.beginPath();
        ctx.moveTo(c.x + c.w / 2 - outline.notchDepth, ny);
        ctx.lineTo(c.x + c.w / 2 - outline.notchDepth - Math.min(5, c.w * 0.14), ny + 0.5);
        ctx.stroke();
      }
    }

    // Crooked charred wick on burnt evenings; upright wick on today's burning candle
    const tip = wickTipOf(c, seed);
    ctx.strokeStyle = rgbStr(pal.ink, pal.isDark ? 0.88 * farGloom : 0.92);
    ctx.lineWidth = Math.max(1.2, 1.5 * u);
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(c.x, c.topY + 3);
    ctx.quadraticCurveTo(tip.mx, tip.my, tip.x, tip.y);
    ctx.stroke();
    if (tip.crooked) {
      ctx.fillStyle = rgbStr(pal.ink, pal.isDark ? 0.9 * farGloom : 0.95);
      ctx.beginPath(); ctx.arc(tip.x, tip.y, Math.max(1.3, 1.6 * u), 0, Math.PI * 2); ctx.fill();
    }

    // Flame / Ember / Spent smoke wisp
    if (c.slot.burning) {
      drawEngravedFlameAura(ctx, themeId, c.x, c.wickY, table.mode === 'single' ? 1.4 * u : 1.05 * u, pal);
    } else if (c.slot.ember) {
      ctx.fillStyle = rgbStr(pal.flame, 0.92);
      ctx.beginPath(); ctx.arc(tip.x, tip.y, 2.4 * u, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = rgbStr(pal.flame, 0.25);
      ctx.beginPath(); ctx.arc(tip.x, tip.y, 6 * u, 0, Math.PI * 2); ctx.fill();
    } else if (c.slot.chain && c.slot.date === c.slot.chain.end && !c.slot.chain.active) {
      ctx.strokeStyle = rgbStr(pal.soft, 0.42);
      ctx.lineWidth = Math.max(0.8, 0.9 * u);
      ctx.beginPath();
      ctx.moveTo(tip.x, tip.y - 2);
      ctx.bezierCurveTo(tip.x - 4 * u, tip.y - 11 * u, tip.x + 5 * u, tip.y - 19 * u, tip.x + 1 * u, tip.y - 28 * u);
      ctx.stroke();
    }

    if (isFocus) {
      ctx.strokeStyle = rgbStr(pal.accent, 0.92);
      ctx.lineWidth = Math.max(2, 2.2 * u);
      ctx.beginPath();
      ctx.moveTo(c.x - Math.max(8, c.w * 0.55), tableY + 3 * u);
      ctx.lineTo(c.x + Math.max(8, c.w * 0.55), tableY + 3 * u);
      ctx.stroke();
    }

    ctx.restore();
  }

  // 4. THE BOOK LYING AT THE TABLE'S END + ITS UNBURNT WAX TAPER
  if (book) {
    drawBookAndUnburntWax(ctx, themeId, book, pal, bookColorFn(table.currentBook.id), u);
  }
}

function drawEngravedFlameAura(ctx, themeId, x, wickY, scale, pal) {
  const cy = wickY - 13 * scale;
  ctx.save();
  if (themeId === 'mordant') {
    const rg = ctx.createRadialGradient(x, cy, 2 * scale, x, cy, 38 * scale);
    rg.addColorStop(0, rgbStr(pal.flame, pal.isDark ? 0.48 : 0.34));
    rg.addColorStop(0.55, rgbStr(pal.flame, pal.isDark ? 0.16 : 0.1));
    rg.addColorStop(1, rgbStr(pal.flame, 0));
    ctx.fillStyle = rg;
    ctx.beginPath(); ctx.arc(x, cy, 38 * scale, 0, Math.PI * 2); ctx.fill();
    ctx.strokeStyle = rgbStr(pal.flame, 0.74);
    ctx.lineWidth = Math.max(0.8, 0.9 * scale);
    for (let i = 0; i < 12; i++) {
      const a = -Math.PI + (i / 11) * Math.PI * 1.25 - Math.PI * 0.125;
      const r0 = 13 * scale, r1 = (i % 2 === 0 ? 26 : 19) * scale;
      ctx.beginPath();
      ctx.moveTo(x + Math.cos(a) * r0, cy + Math.sin(a) * r0);
      ctx.lineTo(x + Math.cos(a) * r1, cy + Math.sin(a) * r1);
      ctx.stroke();
    }
  } else if (themeId === 'legenda') {
    ctx.strokeStyle = rgbStr(pal.flame, 0.8);
    ctx.lineWidth = Math.max(0.85, 0.95 * scale);
    ctx.beginPath(); ctx.arc(x, cy, 17 * scale, 0, Math.PI * 2); ctx.stroke();
    ctx.setLineDash([2 * scale, 3 * scale]);
    ctx.beginPath(); ctx.arc(x, cy, 24 * scale, 0, Math.PI * 2); ctx.stroke();
    ctx.setLineDash([]);
    ctx.fillStyle = rgbStr(pal.flame, 0.9);
    for (const [ox, oy, sr] of [[-22, -6, 3.2], [23, -10, 2.8], [0, -29, 3.6]]) {
      const sx = x + ox * scale, sy = cy + oy * scale, s = sr * scale;
      ctx.beginPath();
      ctx.moveTo(sx, sy - s); ctx.lineTo(sx + s * 0.28, sy - s * 0.28);
      ctx.lineTo(sx + s, sy); ctx.lineTo(sx + s * 0.28, sy + s * 0.28);
      ctx.lineTo(sx, sy + s); ctx.lineTo(sx - s * 0.28, sy + s * 0.28);
      ctx.lineTo(sx - s, sy); ctx.lineTo(sx - s * 0.28, sy - s * 0.28);
      ctx.closePath(); ctx.fill();
    }
  } else if (themeId === 'engine' || themeId === 'fairsheet') {
    ctx.strokeStyle = rgbStr(pal.flame, 0.78);
    ctx.lineWidth = Math.max(0.85, 0.9 * scale);
    for (let i = 0; i < 16; i++) {
      const a = (i / 16) * Math.PI * 2;
      if (Math.sin(a) > 0.45) continue;
      const r0 = 12 * scale, r1 = (i % 2 === 0 ? 26 : 18) * scale;
      ctx.beginPath();
      ctx.moveTo(x + Math.cos(a) * r0, cy + Math.sin(a) * r0);
      ctx.lineTo(x + Math.cos(a) * r1, cy + Math.sin(a) * r1);
      ctx.stroke();
    }
  } else if (themeId === 'tacet') {
    ctx.strokeStyle = rgbStr(pal.flame, 0.85);
    ctx.lineWidth = Math.max(1.6, 1.8 * scale);
    ctx.beginPath();
    ctx.arc(x, cy + 2 * scale, 16 * scale, Math.PI * 1.12, Math.PI * 1.88);
    ctx.stroke();
  } else {
    const rg = ctx.createRadialGradient(x, cy, 1 * scale, x, cy, 30 * scale);
    rg.addColorStop(0, rgbStr(pal.flame, pal.isDark ? 0.5 : 0.28));
    rg.addColorStop(1, rgbStr(pal.flame, 0));
    ctx.fillStyle = rg;
    ctx.beginPath(); ctx.arc(x, cy, 30 * scale, 0, Math.PI * 2); ctx.fill();
  }
  ctx.restore();
}

function drawBookAndUnburntWax(ctx, themeId, book, pal, bookColorStr, u) {
  const isEngine = themeId === 'engine';
  const isMordant = themeId === 'mordant';
  const isLegenda = themeId === 'legenda';
  const cloth = parseRgb(bookColorStr, pal.accent);

  ctx.save();
  const ux0 = book.waxX - book.waxW / 2, uy0 = book.waxTopY;
  if (!book.finished) {
    const coneH = Math.min(10 * u, book.waxW * 0.28);
    const shoulder = new Path2D();
    shoulder.moveTo(ux0, book.waxBaseY);
    shoulder.lineTo(ux0, uy0 + coneH);
    shoulder.lineTo(ux0 + book.waxW * 0.22, uy0);
    shoulder.lineTo(ux0 + book.waxW * 0.78, uy0);
    shoulder.lineTo(ux0 + book.waxW, uy0 + coneH);
    shoulder.lineTo(ux0 + book.waxW, book.waxBaseY);
    shoulder.closePath();

    if (!isEngine) {
      ctx.fillStyle = rgbStr(pal.isDark ? [0, 0, 0] : pal.ink, pal.isDark ? 0.36 : 0.13);
      ctx.beginPath();
      ctx.ellipse(book.waxX + book.waxW * 0.12, book.waxBaseY + 2 * u, book.waxW * 0.62, Math.max(2.5, 3.2 * u), 0, 0, Math.PI * 2);
      ctx.fill();
    }

    ctx.save();
    ctx.clip(shoulder);
    if (isEngine) {
      ctx.fillStyle = rgbStr(pal.leaf, 1);
      ctx.fillRect(ux0, uy0, book.waxW, book.waxH);
      ctx.strokeStyle = rgbStr(pal.ink, 0.28);
      ctx.lineWidth = 0.7 * u;
      for (let y = uy0 + 6; y < book.waxBaseY - 3; y += 6 * u) {
        ctx.beginPath(); ctx.moveTo(book.waxX + 2, y); ctx.lineTo(ux0 + book.waxW, y); ctx.stroke();
      }
    } else {
      const ug = ctx.createLinearGradient(ux0, 0, ux0 + book.waxW, 0);
      const rawA = pal.isDark ? mixRgb(pal.unburnt, [255, 252, 246], 0.16) : mixRgb(pal.unburnt, [255, 255, 252], 0.58);
      const rawB = pal.isDark ? mixRgb(pal.unburnt, pal.ground, 0.34) : mixRgb(pal.unburnt, pal.ink, 0.15);
      ug.addColorStop(0, rgbStr(pal.unburnt, 0.94));
      ug.addColorStop(0.32, rgbStr(rawA, 0.98));
      ug.addColorStop(1, rgbStr(rawB, 0.94));
      ctx.fillStyle = ug;
      ctx.fillRect(ux0, uy0, book.waxW, book.waxH);
      if (isMordant || isLegenda) {
        ctx.strokeStyle = rgbStr(pal.ink, 0.22);
        ctx.lineWidth = 0.75 * u;
        for (let y = book.waxBaseY - 14 * u; y > uy0 + coneH + 6 * u; y -= 16 * u) {
          ctx.beginPath(); ctx.moveTo(ux0 + book.waxW * 0.68, y); ctx.lineTo(ux0 + book.waxW, y); ctx.stroke();
        }
      }
    }
    ctx.restore();

    ctx.strokeStyle = rgbStr(pal.ink, pal.isDark ? 0.52 : 0.72);
    ctx.lineWidth = Math.max(1.0, 1.2 * u);
    ctx.stroke(shoulder);

    ctx.strokeStyle = rgbStr(pal.soft, 0.85);
    ctx.lineWidth = Math.max(1.1, 1.3 * u);
    ctx.beginPath();
    ctx.moveTo(book.waxX, uy0);
    ctx.lineTo(book.waxX, uy0 - Math.max(8, 10 * u));
    ctx.stroke();
  }

  // The resting book lying horizontally on the table's right end
  const { x, y, w, h } = book;
  if (!isEngine) {
    ctx.fillStyle = rgbStr(pal.isDark ? [0, 0, 0] : pal.ink, pal.isDark ? 0.45 : 0.16);
    ctx.fillRect(x + 4, y + h - 1, w - 4, 4 * u);
  }
  const boardH = Math.max(4, Math.round(h * 0.2));
  ctx.fillStyle = rgbStr(pal.isDark ? mixRgb(pal.ink, pal.ground, 0.25) : pal.leaf, 1);
  ctx.fillRect(x + 4, y + boardH, w - 8, h - boardH * 2);
  ctx.strokeStyle = rgbStr(pal.soft, 0.45);
  ctx.lineWidth = 0.7 * u;
  for (let py = y + boardH + 3; py < y + h - boardH - 1; py += 3 * u) {
    ctx.beginPath(); ctx.moveTo(x + 6, py); ctx.lineTo(x + w - 6, py); ctx.stroke();
  }
  const coverCol = isEngine ? pal.ink : mixRgb(cloth, pal.isDark ? pal.ink : pal.table, pal.isDark ? 0.18 : 0.25);
  ctx.fillStyle = rgbStr(coverCol, isEngine ? 0.12 : 0.92);
  ctx.fillRect(x, y, w, boardH);
  ctx.fillRect(x, y + h - boardH, w, boardH);
  ctx.fillRect(x, y, Math.max(7, 9 * u), h);
  ctx.strokeStyle = rgbStr(pal.ink, pal.isDark ? 0.72 : 0.85);
  ctx.lineWidth = Math.max(1.1, 1.3 * u);
  ctx.strokeRect(x, y, w, h);
  ctx.strokeStyle = rgbStr(pal.accent, 0.9);
  ctx.lineWidth = Math.max(1.8, 2 * u);
  ctx.beginPath();
  ctx.moveTo(x + w * 0.76, y + h * 0.5);
  ctx.quadraticCurveTo(x + w * 0.82, y + h + 7 * u, x + w * 0.78, y + h + 13 * u);
  ctx.stroke();
  ctx.restore();
}

/**
 * Draws the month strip's miniature candle stubs directly in the active theme's own drawing style
 * (halftone stubs in Proof, woodcut hatched stubs in Mordant, coloured-pencil stubs in Legenda, etc.).
 */
export function renderMonthStubs(canvas, host, { months, themeId, night, u = 1 }) {
  const buttons = [...host.querySelectorAll('.cd-m-btn')];
  if (!buttons.length) return;
  const W = host.clientWidth, H = host.clientHeight;
  if (!W || !H) return;
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  if (canvas.width !== Math.round(W * dpr) || canvas.height !== Math.round(H * dpr)) {
    canvas.width = Math.round(W * dpr);
    canvas.height = Math.round(H * dpr);
    canvas.style.width = W + 'px';
    canvas.style.height = H + 'px';
  }
  const ctx = canvas.getContext('2d');
  ctx.save();
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, W, H);

  const pal = readPalette(host, themeId, night);
  const hostRect = host.getBoundingClientRect();
  const baseY = Math.round(H - 34 * Math.min(1.15, u));
  const maxStubH = Math.max(22, Math.round(baseY - 10));

  // Fine shelf line under the month stubs
  const firstRect = buttons[0].getBoundingClientRect();
  const lastRect = buttons.at(-1).getBoundingClientRect();
  const xStart = Math.max(0, firstRect.left - hostRect.left);
  const xEnd = Math.min(W, lastRect.right - hostRect.left);
  ctx.strokeStyle = rgbStr(pal.rule, pal.isDark ? 0.55 : 0.75);
  ctx.lineWidth = 1;
  ctx.beginPath(); ctx.moveTo(xStart, baseY); ctx.lineTo(xEnd, baseY); ctx.stroke();

  const visibleMonths = months.filter(m => !m.future);
  visibleMonths.forEach((m, i) => {
    const btn = buttons[i];
    if (!btn) return;
    const br = btn.getBoundingClientRect();
    const cx = Math.round(br.left - hostRect.left + br.width / 2);

    if (m.seconds <= 0) {
      // Quiet empty place on the month shelf
      ctx.strokeStyle = rgbStr(pal.soft, 0.36);
      ctx.lineWidth = 1;
      ctx.beginPath(); ctx.moveTo(cx - 5, baseY - 1.5); ctx.lineTo(cx + 5, baseY - 1.5); ctx.stroke();
      return;
    }

    const sw = Math.round(Math.max(11, Math.min(16, 13 * u)));
    const sh = Math.round(Math.max(8, 8 + m.ratio * (maxStubH - 8)));
    const sx0 = Math.round(cx - sw / 2), sy0 = baseY - sh;
    const seed = seedOf(m.key);
    const r = dice(seed);
    const col = m.active ? pal.flame : (themeId === 'proof' ? (pal.isDark ? pal.ink : pal.you) : pal.wax);

    if (themeId === 'proof') {
      // Crisp 2px Bayer halftone miniature candle stub!
      const d = 2;
      for (let py = sy0; py < baseY; py += d) {
        for (let px = sx0; px < sx0 + sw; px += d) {
          const uFrac = (px - sx0) / sw;
          const cyl = Math.cos((uFrac - 0.32) * Math.PI * 0.9);
          const tone = m.active ? (0.45 + 0.52 * Math.max(0, cyl)) : (0.28 + 0.45 * Math.max(0, cyl));
          const thresh = B8[(((py / d) | 0) & 7) * 8 + (((px / d) | 0) & 7)];
          if (tone > thresh) {
            ctx.fillStyle = rgbStr(col, m.active ? 0.96 : 0.78);
            ctx.fillRect(px, py, d, d);
          }
        }
      }
      // Tiny crooked pixel wick
      ctx.fillStyle = rgbStr(m.active ? pal.flame : pal.ink, 0.9);
      ctx.fillRect(cx - 1, sy0 - 4, 2, 4);
      if (m.active) {
        ctx.fillStyle = rgbStr(pal.flameCore, 0.95);
        ctx.fillRect(cx - 1, sy0 - 7, 2, 3);
      }
    } else {
      // Engraved / woodcut / illuminated miniature candle stub with slight melted crown & crooked wick
      const tilt = (r() - 0.5) * 3;
      const stub = new Path2D();
      stub.moveTo(sx0 - 1.5, baseY);
      stub.lineTo(sx0, sy0 + tilt * 0.5);
      stub.quadraticCurveTo(cx, sy0 + 2.4, sx0 + sw, sy0 - tilt * 0.5);
      stub.lineTo(sx0 + sw + 1.5, baseY);
      stub.closePath();

      if (themeId !== 'engine') {
        ctx.fillStyle = rgbStr(m.active ? mixRgb(pal.wax, pal.flame, 0.35) : pal.wax, m.active ? 0.95 : 0.72);
        ctx.fill(stub);
      } else {
        ctx.fillStyle = rgbStr(pal.leaf, 1);
        ctx.fill(stub);
      }
      // Miniature theme hatching inside stub
      ctx.save();
      ctx.clip(stub);
      ctx.strokeStyle = rgbStr(m.active ? pal.flame : pal.ink, themeId === 'legenda' ? 0.42 : 0.36);
      ctx.lineWidth = 0.75;
      if (themeId === 'legenda') {
        for (let k = -sh; k < sw + sh; k += 3.5) {
          ctx.beginPath(); ctx.moveTo(sx0 + k, sy0); ctx.lineTo(sx0 + k - sh * 0.4, baseY); ctx.stroke();
        }
      } else {
        for (let y = sy0 + 3; y < baseY - 1; y += 3.5) {
          ctx.beginPath(); ctx.moveTo(cx + 1, y); ctx.lineTo(sx0 + sw, y); ctx.stroke();
        }
      }
      ctx.restore();

      ctx.strokeStyle = rgbStr(m.active ? pal.accent : pal.ink, m.active ? 0.95 : 0.65);
      ctx.lineWidth = m.active ? 1.3 : 1;
      ctx.stroke(stub);

      // Crooked wick (or tiny flame point on active month)
      const lean = (r() - 0.5) * 4;
      ctx.strokeStyle = rgbStr(pal.ink, 0.85);
      ctx.lineWidth = 1.1;
      ctx.beginPath();
      ctx.moveTo(cx, sy0 + 1);
      ctx.quadraticCurveTo(cx + lean * 0.5, sy0 - 3, cx + lean, sy0 - 5);
      ctx.stroke();
      if (m.active) {
        ctx.fillStyle = rgbStr(pal.flame, 0.95);
        ctx.beginPath();
        ctx.moveTo(cx, sy0 - 11);
        ctx.quadraticCurveTo(cx + 3, sy0 - 6, cx, sy0 - 4);
        ctx.quadraticCurveTo(cx - 3, sy0 - 6, cx, sy0 - 11);
        ctx.fill();
      }
    }
  });
  ctx.restore();
}

export function renderCandlesCanvas(canvas, el, { table, themeId, night, u = 1, remaining = null, bookColorFn, hoverDate = null, selectedDate = null }) {
  const W = el.clientWidth, H = el.clientHeight;
  if (!W || !H) return null;
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  if (canvas.width !== Math.round(W * dpr) || canvas.height !== Math.round(H * dpr)) {
    canvas.width = Math.round(W * dpr);
    canvas.height = Math.round(H * dpr);
    canvas.style.width = W + 'px';
    canvas.style.height = H + 'px';
  }
  const ctx = canvas.getContext('2d');
  ctx.save();
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, W, H);

  const pal = readPalette(el, themeId, night);
  const layout = computeLayout(table, W, H, u, remaining);

  if (themeId === 'proof') {
    drawProof(ctx, layout, table, pal, bookColorFn, { hoverDate, selectedDate });
  } else {
    drawArtisanal(ctx, themeId, layout, table, pal, bookColorFn, { hoverDate, selectedDate });
  }
  ctx.restore();
  return { layout, pal };
}

export function flameSvg(themeId) {
  if (themeId === 'proof') {
    return `<svg viewBox="0 0 24 34" aria-hidden="true">
      <path class="cd-fl-outer" d="M12 2 L16 10 L19 18 L18 27 L12 32 L6 27 L5 18 L8 10 Z"/>
      <path class="cd-fl-inner" d="M12 11 L14.5 18 L14 25 L12 28 L10 25 L9.5 18 Z"/>
    </svg>`;
  }
  if (themeId === 'engine' || themeId === 'glossa') {
    return `<svg viewBox="0 0 24 34" aria-hidden="true">
      <path class="cd-fl-outer" d="M12 2 C16 10 19 18 17 26 C15.5 30 13.5 32 12 32 C10.5 32 8.5 30 7 26 C5 18 8 10 12 2 Z"/>
      <path class="cd-fl-line" d="M12 7 L12 29"/>
      <path class="cd-fl-inner" d="M12 13 C14 18 14.5 23 12 28 C9.5 23 10 18 12 13 Z"/>
    </svg>`;
  }
  if (themeId === 'legenda') {
    return `<svg viewBox="0 0 24 34" aria-hidden="true">
      <path class="cd-fl-outer" d="M12 1 C15 9 19.5 16 18 25 C17 29.5 14.5 32 12 32 C9.5 32 7 29.5 6 25 C4.5 16 9 9 12 1 Z"/>
      <path class="cd-fl-inner" d="M12 11 C14.2 17 15 22 12 28.5 C9 22 9.8 17 12 11 Z"/>
    </svg>`;
  }
  return `<svg viewBox="0 0 24 34" aria-hidden="true">
    <path class="cd-fl-outer" d="M12 2 C14.5 9 19 16 17.6 25 C16.7 29.6 14.4 32 12 32 C9.6 32 7.3 29.6 6.4 25 C5 16 9.5 9 12 2 Z"/>
    <path class="cd-fl-inner" d="M12 12 C13.8 17.5 14.4 22.8 12 28.5 C9.6 22.8 10.2 17.5 12 12 Z"/>
  </svg>`;
}
