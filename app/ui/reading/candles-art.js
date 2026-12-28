// Eleven-theme engraving renderer for the Candles table on Your reading.
// Draws the table, candles (height = time, width = pages/hour, notches = pauses),
// streak flame-threads, book at the table's end, and unburnt wax column in each theme's native medium.
import { dice, drift } from '../js/nothing.js';
import { seedOf } from './candles-data.js';

const B8 = [
  0, 32, 8, 40, 2, 34, 10, 42, 48, 16, 56, 24, 50, 18, 58, 26,
  12, 44, 4, 36, 14, 46, 6, 38, 60, 28, 52, 20, 62, 30, 54, 22,
  3, 35, 11, 43, 1, 33, 9, 41, 51, 19, 59, 27, 49, 17, 57, 25,
  15, 47, 7, 39, 13, 45, 5, 37, 63, 31, 55, 23, 61, 29, 53, 21,
].map(v => (v + 0.5) / 64);

function parseRgb(str, fallback = [36, 32, 28]) {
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

  // Theme-specific warm flame & wax inks
  let flame = parseRgb(tok('--s-claude', ''), null) || accent;
  let flameCore = isDark ? [255, 240, 200] : [255, 244, 210];
  let wax = isDark ? mixRgb(ink, [238, 224, 194], 0.45) : mixRgb(leaf, [246, 236, 212], 0.55);
  let unburnt = isDark ? mixRgb(ink, ground, 0.25) : mixRgb(leaf, ink, 0.08);
  let table = isDark ? mixRgb(ground, [0, 0, 0], 0.45) : mixRgb(ink, ground, 0.22);
  let streak = flame;

  if (themeId === 'proof') {
    flame = parseRgb(tok('--s-claude', isDark ? '#FF643D' : '#E03516'));
    streak = flame;
    wax = isDark ? parseRgb(tok('--ink', '#D4D1C6')) : parseRgb(tok('--p-you', '#2B3BD9'));
    unburnt = you;
    table = isDark ? mixRgb(you, ground, 0.65) : mixRgb(you, ground, 0.35);
  } else if (themeId === 'mordant') {
    flame = isDark ? [233, 152, 74] : [188, 66, 24];
    streak = isDark ? [233, 163, 107] : [169, 62, 25];
    wax = isDark ? [216, 198, 164] : [236, 220, 184];
    unburnt = isDark ? [196, 182, 158] : [245, 239, 224];
    table = isDark ? [48, 34, 25] : [58, 44, 34];
  } else if (themeId === 'legenda') {
    const yolk = parseRgb(tok('--lg-yolk', '#F3CD2B'));
    const tomato = parseRgb(tok('--lg-tomato', '#E2452B'));
    flame = isDark ? yolk : tomato;
    flameCore = isDark ? [255, 248, 214] : yolk;
    streak = isDark ? yolk : parseRgb(tok('--lg-yolk-deep', '#C99A0B'));
    wax = isDark ? [232, 214, 178] : [244, 236, 212];
    unburnt = isDark ? [204, 194, 172] : [240, 236, 224];
    table = isDark ? [34, 28, 42] : [54, 52, 68];
  } else if (themeId === 'lucubration') {
    flame = [238, 172, 86];
    flameCore = [255, 244, 212];
    streak = [233, 169, 91];
    wax = isDark ? [220, 206, 176] : [238, 228, 206];
    table = isDark ? [18, 15, 24] : [48, 44, 58];
  } else if (themeId === 'zwischenraum') {
    flame = [218, 72, 46];
    flameCore = [250, 226, 200];
    streak = [201, 67, 42];
    wax = [224, 219, 206];
    unburnt = [184, 179, 168];
    table = [22, 21, 19];
  } else if (themeId === 'engine') {
    flame = accent;
    streak = accent;
    wax = leaf;
    table = ink;
  } else if (themeId === 'fairsheet') {
    flame = parseRgb(tok('--fs-lamp', '#D8A21E'));
    streak = parseRgb(tok('--p-claude', '#A62F6E'));
    wax = isDark ? [210, 224, 228] : [242, 238, 220];
    table = isDark ? [26, 44, 56] : [36, 56, 70];
  } else if (themeId === 'selvedge') {
    flame = accent;
    streak = accent;
    wax = isDark ? [216, 212, 202] : [244, 235, 216];
    table = isDark ? [34, 38, 52] : [46, 50, 66];
  } else if (themeId === 'tacet') {
    flame = parseRgb(tok('--p-you', '#D23417'));
    streak = flame;
    wax = isDark ? [208, 214, 216] : [244, 246, 246];
    table = ink;
  } else if (themeId === 'habitus') {
    flame = accent;
    streak = accent;
    wax = isDark ? [216, 214, 206] : [244, 243, 236];
    table = isDark ? [30, 30, 28] : [54, 52, 48];
  } else if (themeId === 'glossa') {
    flame = parseRgb(tok('--p-you', '#B8321A'));
    streak = flame;
    wax = isDark ? [218, 212, 198] : [247, 243, 232];
    table = ink;
  }

  return { ground, ground2, leaf, ink, soft, rule, accent, you, flame, flameCore, wax, unburnt, table, streak, isDark };
}

/**
 * Deterministic scene layout shared by the canvas renderer and the accessible DOM overlay.
 * Everything scales cleanly at 1920x1080, 1280x800, and narrow windows.
 */
export function computeLayout(table, W, H, u = 1, remaining = null) {
  const padL = Math.max(20, Math.round(W * 0.028));
  const padR = Math.max(20, Math.round(W * 0.028));
  const tableY = Math.round(H * 0.74);
  const tableThickness = Math.max(10, Math.round(14 * u));
  const hasBook = Boolean(table.currentBook);
  const tableLeft = padL;
  const tableRight = W - padR;
  const tableW = tableRight - tableLeft;

  // Book occupies the right ~24% of the table; candles occupy the left ~72%
  const bookZoneW = hasBook ? Math.max(195, Math.min(340 * u, tableW * 0.25)) : 0;
  const bookZoneX = hasBook ? tableRight - bookZoneW : tableRight;
  const candleLeft = tableLeft + Math.max(18, tableW * 0.025);
  const candleRight = hasBook ? bookZoneX - Math.max(28, tableW * 0.038) : tableRight - Math.max(24, tableW * 0.03);
  const candleSpan = Math.max(120, candleRight - candleLeft);

  const topClear = Math.max(66, Math.round(H * 0.14));
  const maxCandleH = Math.max(90, tableY - topClear);

  const count = table.slots.length;
  const candles = [];
  const empties = [];

  if (table.mode === 'single' && count === 1) {
    // Intimate still life: one grand candle placed with calm poise left-of-center
    const slot = table.slots[0];
    const x = Math.round(candleLeft + candleSpan * 0.5);
    const w = Math.round(Math.max(38, Math.min(64 * u, 38 * u + slot.widthRatio * 24 * u)));
    const h = Math.round(Math.max(84 * u, Math.min(maxCandleH * 0.78, maxCandleH * (0.34 + 0.44 * slot.heightRatio))));
    candles.push({ slot, x, y: tableY, w, h, topY: tableY - h, wickY: tableY - h - Math.max(10, Math.round(13 * u)) });
  } else {
    const step = candleSpan / Math.max(1, count);
    const isWeek = table.mode === 'week';
    const minW = isWeek ? Math.max(20, Math.min(30 * u, step * 0.26)) : Math.max(8, Math.min(13 * u, step * 0.26));
    const maxW = isWeek ? Math.max(36, Math.min(54 * u, step * 0.56)) : Math.max(17, Math.min(30 * u, step * 0.68));
    for (let i = 0; i < count; i++) {
      const slot = table.slots[i];
      const x = Math.round(candleLeft + (i + 0.5) * step);
      if (!slot.day) {
        empties.push({ slot, x, y: tableY, step });
        continue;
      }
      const w = Math.round(minW + slot.widthRatio * (maxW - minW));
      const h = Math.round(Math.max(22 * u, slot.heightRatio * maxCandleH * (isWeek ? 0.84 : 0.88)));
      const wickH = Math.max(7, Math.round((isWeek ? 12 : 9) * u));
      candles.push({ slot, x, y: tableY, w, h, topY: tableY - h, wickY: tableY - h - wickH });
    }
  }

  // Book & unburnt wax geometry at the table's right end:
  // The closed book lies flat on the table, and its tall pale unburnt wax taper stands right beside it on the table.
  let book = null;
  if (hasBook) {
    const bw = Math.round(Math.min(bookZoneW * 0.62, 175 * u));
    const bh = Math.round(Math.max(22, Math.min(32 * u, bw * 0.2)));
    const remFrac = remaining ? (remaining.finished ? 0.05 : Math.max(0.12, remaining.remainingFrac)) : 0.55;
    const waxMaxH = Math.round(maxCandleH * 0.88);
    const waxH = Math.round(Math.max(28 * u, remFrac * waxMaxH));
    const waxW = Math.round(Math.max(22, Math.min(40 * u, bookZoneW * 0.17)));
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

// ---------- Organic drawing helpers for pen/woodcut/pencil themes ----------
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

/** Builds the candle body outline path including top wax rim and carved side notches. */
function buildCandleOutline(c, seed) {
  const r = dice(seed);
  const x0 = c.x - c.w / 2, x1 = c.x + c.w / 2, yBot = c.y, yTop = c.topY;
  const wobble = Math.min(1.6, c.w * 0.045);
  const notches = c.slot.notches || [];
  // Left edge (bottom to top)
  const left = [];
  const segs = Math.max(8, Math.round(c.h / 10));
  for (let i = 0; i <= segs; i++) {
    const t = i / segs;
    const py = yBot - t * c.h;
    let px = x0 + Math.sin(t * Math.PI * 2.3 + seed) * wobble * 0.6;
    // Slight inward taper near the top rim where wax melts
    if (t > 0.85) px += ((t - 0.85) / 0.15) * c.w * 0.05;
    left.push([px, py]);
  }
  // Top scooped rim (left to right)
  const rim = [];
  const dip = Math.min(5, Math.max(1.8, c.w * 0.11));
  for (let i = 1; i <= 7; i++) {
    const t = i / 8;
    const px = x0 + c.w * 0.05 + (c.w * 0.9) * t;
    const scoop = Math.sin(t * Math.PI) * dip;
    rim.push([px, yTop + scoop]);
  }
  // Right edge (top to bottom), carving real V-notches where the reader got up
  const right = [];
  for (let i = segs; i >= 0; i--) {
    const t = i / segs;
    const py = yBot - t * c.h;
    let px = x1 + Math.cos(t * Math.PI * 2.1 + seed * 1.3) * wobble * 0.6;
    if (t > 0.85) px -= ((t - 0.85) / 0.15) * c.w * 0.05;
    right.push([px, py]);
  }
  // Insert crisp V-notch geometry on the right edge (walking top-to-bottom as py increases)
  const rightWithNotches = [];
  const notchDepth = Math.max(4, Math.min(c.w * 0.36, 13));
  const notchHalfH = Math.max(3, Math.min(6.5, c.h * 0.065));
  const sortedNotches = [...notches].sort((a, b) => b.at - a.at); // highest on candle first (smallest ny)
  let ni = 0;
  for (let i = 0; i < right.length; i++) {
    const [px, py] = right[i];
    const prevY = i > 0 ? right[i - 1][1] : yTop - 10;
    while (ni < sortedNotches.length) {
      const ny = yBot - sortedNotches[ni].at * c.h;
      if (ny <= py || i === right.length - 1) {
        if (ny >= prevY - 1 && ny > yTop + notchHalfH * 1.4 && ny < yBot - notchHalfH * 1.4) {
          rightWithNotches.push([x1, ny - notchHalfH]);
          rightWithNotches.push([x1 - notchDepth, ny]);
          rightWithNotches.push([x1, ny + notchHalfH]);
        }
        ni++;
      } else break;
    }
    const inNotch = sortedNotches.some(n => {
      const ny = yBot - n.at * c.h;
      return Math.abs(py - ny) < notchHalfH * 0.95;
    });
    if (!inNotch) rightWithNotches.push([px, py]);
  }
  // Wax drips hanging off the top rim (deterministic per candle)
  const dripCount = c.w >= 14 ? (1 + Math.floor(r() * 2)) : 0;
  const drips = [];
  for (let d = 0; d < dripCount; d++) {
    const side = d === 0 ? 0.22 + r() * 0.22 : 0.62 + r() * 0.2;
    const dx = x0 + c.w * side;
    const dh = Math.min(c.h * 0.32, (8 + r() * 18) * (c.w / 24));
    const dw = Math.max(1.8, Math.min(4.2, c.w * 0.11));
    if (dh > 5) drips.push({ x: dx, y: yTop + dip * 0.5, h: dh, w: dw });
  }
  return { points: [...left, ...rim, ...rightWithNotches], left, rim, right: rightWithNotches, drips, notchDepth, notchHalfH };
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

// ---------- PROOF: True two-ink Bayer 8x8 halftone press plate ----------
function drawProof(ctx, layout, table, pal, bookColorFn, { hoverDate, selectedDate }) {
  const { W, H, u, tableLeft, tableRight, tableY, tableThickness, candles, empties, book } = layout;
  const dot = Math.max(2, Math.round(2 * u));
  const GW = Math.ceil(W / dot), GH = Math.ceil(H / dot);
  const off = document.createElement('canvas');
  off.width = GW; off.height = GH;
  const og = off.getContext('2d');
  const img = og.createImageData(GW, GH);
  const data = img.data;

  // Tone buffers: blue (pen blue / structural plate), red (vermilion / flame & streak), cream (warm bone carbon for wax body in dark mode)
  const blueBuf = new Float32Array(GW * GH);
  const redBuf = new Float32Array(GW * GH);
  const inkBuf = new Float32Array(GW * GH);

  const setPx = (gx, gy, b, r, k = 0) => {
    if (gx < 0 || gx >= GW || gy < 0 || gy >= GH) return;
    const i = gy * GW + gx;
    if (b > blueBuf[i]) blueBuf[i] = b;
    if (r > redBuf[i]) redBuf[i] = r;
    if (k > inkBuf[i]) inkBuf[i] = k;
  };

  // 1. Table press-bed ledge (dithered gradient below tableY)
  const tx0 = Math.floor(tableLeft / dot), tx1 = Math.ceil(tableRight / dot);
  const ty0 = Math.floor(tableY / dot), th = Math.max(4, Math.ceil((tableThickness + 10 * u) / dot));
  for (let gy = ty0; gy < Math.min(GH, ty0 + th); gy++) {
    const f = (gy - ty0) / th;
    for (let gx = tx0; gx <= tx1; gx++) {
      const edgeFade = Math.min(1, (gx - tx0) / 14, (tx1 - gx) / 14);
      if (gy === ty0) setPx(gx, gy, 0.92 * edgeFade, 0, 0.45 * edgeFade);
      else if (gy === ty0 + 1) setPx(gx, gy, 0.65 * edgeFade, 0, 0.2 * edgeFade);
      else setPx(gx, gy, Math.max(0, (0.48 - f * 0.44)) * edgeFade, 0, 0);
    }
  }
  // Empty day saucer ticks on the press bed
  for (const e of empties) {
    const gx = Math.round(e.x / dot);
    for (let dx = -1; dx <= 1; dx++) setPx(gx + dx, ty0 - 1, e.slot.isFuture ? 0.16 : 0.36, 0, 0);
  }

  // 2. Streak arcs in vermilion Bayer halftone
  for (const run of table.runs) {
    const pts = run.members.map(m => candles.find(c => c.slot.date === m.date)).filter(Boolean);
    if (!pts.length) continue;
    const links = [];
    if (run.entersLeft) links.push([tableLeft / dot, (pts[0].wickY - 8 * u) / dot, pts[0].x / dot, pts[0].wickY / dot]);
    for (let i = 0; i + 1 < pts.length; i++) {
      links.push([pts[i].x / dot, pts[i].wickY / dot, pts[i + 1].x / dot, pts[i + 1].wickY / dot]);
    }
    if (run.exitsRight) {
      const last = pts.at(-1);
      links.push([last.x / dot, last.wickY / dot, layout.candleRight / dot, (last.wickY - 8 * u) / dot]);
    }
    for (const [x0, y0, x1, y1] of links) {
      const dist = Math.hypot(x1 - x0, y1 - y0);
      const lift = Math.max(4, Math.min(11, dist * 0.15));
      const bias = Math.abs(y0 - y1) > 10 ? (y0 < y1 ? 0.34 : 0.66) : 0.5;
      const mx = x0 + (x1 - x0) * bias;
      const my = Math.min(y0, y1) - lift;
      const steps = Math.max(16, Math.ceil(dist * 2));
      for (let s = 0; s <= steps; s++) {
        const t = s / steps, q = 1 - t;
        const px = q * q * x0 + 2 * q * t * mx + t * t * x1;
        const py = q * q * y0 + 2 * q * t * my + t * t * y1;
        const gx = Math.round(px), gy = Math.round(py);
        setPx(gx, gy, 0, 0.96, 0);
        setPx(gx, gy + 1, 0, 0.35, 0);
      }
    }
  }

  // 3. Candles rendered with real cylindrical Bayer halftone shading + carved notches + flame rings
  for (const c of candles) {
    const gx0 = Math.floor((c.x - c.w / 2) / dot), gx1 = Math.ceil((c.x + c.w / 2) / dot);
    const gyTop = Math.floor(c.topY / dot), gyBot = Math.floor(c.y / dot);
    const gw = Math.max(2, gx1 - gx0), gh = Math.max(4, gyBot - gyTop);
    const active = c.slot.date === hoverDate || c.slot.date === selectedDate;
    const notches = c.slot.notches || [];
    const nDepth = Math.max(2, Math.round(gw * 0.34));
    const nHalf = Math.max(1.5, Math.min(3.5, gh * 0.06));
    const sHash = (seedOf(c.slot.mainBook || c.slot.date) % 7) / 7;

    for (let gy = gyTop; gy <= gyBot; gy++) {
      const vFrac = 1 - (gy - gyTop) / gh; // 0 bottom, 1 top
      const scoop = gy - gyTop < 2 ? 1 : 0;
      // Check if right edge has a carved notch at this height
      let cutRight = 0;
      for (const nt of notches) {
        const ny = gyBot - nt.at * gh;
        const dist = Math.abs(gy - ny);
        if (dist < nHalf) cutRight = Math.max(cutRight, (1 - dist / nHalf) * nDepth);
      }
      // Subtle horizontal band change when evening had multiple books
      const seg = c.slot.segments.find(s => vFrac >= s.startFrac && vFrac <= s.endFrac + 0.001);
      const isSecondBook = seg && seg.book !== c.slot.mainBook;

      for (let gx = gx0; gx <= gx1 - Math.round(cutRight); gx++) {
        const uFrac = (gx - gx0) / gw; // 0 left, 1 right
        if (scoop && (uFrac < 0.1 || uFrac > 0.9)) continue;
        // Cylindrical illumination: bright highlight along left-center, deep halftone shadow on right
        const cyl = Math.cos((uFrac - 0.32) * Math.PI * 0.92);
        const lit = Math.max(0.08, Math.min(1, 0.24 + 0.72 * Math.max(0, cyl)));
        const verticalShade = 0.85 + 0.15 * vFrac;
        const glowFromTop = c.slot.burning ? Math.max(0, 1 - (gy - gyTop) / Math.max(12, gh * 0.35)) : 0;

        if (pal.isDark) {
          // Dark proof press: bone-cream ink for lit wax, periwinkle blue for shadow edge, vermilion warmth near burning rim
          const kVal = lit * verticalShade * (active ? 0.98 : 0.84) * (isSecondBook ? 0.65 : 1);
          const bVal = (1 - lit) * 0.78 + (isSecondBook ? 0.45 : 0.12 + sHash * 0.12) + (active ? 0.2 : 0);
          const rVal = glowFromTop * 0.62 * lit;
          setPx(gx, gy, bVal, rVal, kVal);
        } else {
          // Day proof press: carbon ink & pen blue halftone on proof stock
          const shade = (1 - lit * 0.78) * (active ? 1.0 : 0.86);
          const bVal = isSecondBook ? 0.72 : (0.28 + shade * 0.62);
          const kVal = uFrac > 0.74 ? 0.72 : (uFrac < 0.08 ? 0.55 : 0.12);
          const rVal = glowFromTop * 0.68;
          setPx(gx, gy, bVal, rVal, kVal);
        }
      }
      // Crisp vermilion tick inside every notch
      if (cutRight > 1.2) setPx(gx1 - Math.round(cutRight) + 1, gy, 0, 0.9, 0);
    }

    // Wick
    const wx = Math.round(c.x / dot), wy0 = Math.round(c.wickY / dot);
    for (let gy = wy0; gy <= gyTop; gy++) setPx(wx, gy, pal.isDark ? 0.3 : 0.85, c.slot.burning || c.slot.ember ? 0.9 : 0, 0.9);

    // Burning candle: vermilion halftone flame + concentric dithered heat rings (signature Proof!)
    if (c.slot.burning) {
      const fx = wx, fy = wy0 - Math.max(5, Math.round(8 * u / dot));
      const fR = Math.max(10, Math.round((table.mode === 'single' ? 42 : 24) * u / dot));
      for (let gy = fy - fR; gy <= fy + fR; gy++) {
        for (let gx = fx - fR; gx <= fx + fR; gx++) {
          const dx = gx - fx, dy = gy - fy;
          const d = Math.hypot(dx, dy);
          if (d > fR) continue;
          // Teardrop flame core
          const fyRel = (gy - (wy0 - 1)) / Math.max(6, fR * 0.55); // -1 at tip, 0 at base
          const tearW = fyRel <= 0 && fyRel >= -1.15 ? Math.sin(Math.max(0, -fyRel / 1.15) * Math.PI) * Math.max(2.6, fR * 0.24) * (1 + fyRel * 0.35) : 0;
          if (tearW > 0 && Math.abs(dx) <= tearW) {
            const inner = Math.abs(dx) < tearW * 0.38 && fyRel > -0.65 && fyRel < -0.15;
            setPx(gx, gy, 0, inner ? 0.25 : 0.98, inner ? 0.98 : 0);
          } else {
            // Concentric Proof halftone radiance rings
            const ring = 0.5 + 0.5 * Math.cos(d / Math.max(2.2, 3.2 * u / dot) * Math.PI);
            const fade = Math.max(0, 1 - d / fR) ** 1.5;
            setPx(gx, gy, 0, ring * fade * 0.72, 0);
          }
        }
      }
    } else if (c.slot.ember) {
      for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) {
        const d = Math.hypot(dx, dy);
        if (d <= 2.4) setPx(wx + dx, wy0 + dy, 0, 1 - d / 2.6, 0);
      }
    }
  }

  // 4. Book & Unburnt Wax at the table's right end
  if (book) {
    // Resting book body (horizontal press-galley folio)
    const bx0 = Math.floor(book.x / dot), bx1 = Math.ceil((book.x + book.w) / dot);
    const by0 = Math.floor(book.y / dot), by1 = Math.floor(book.tableY / dot);
    const bh = Math.max(4, by1 - by0);
    for (let gy = by0; gy <= by1; gy++) {
      const f = (gy - by0) / bh;
      const isCover = f < 0.2 || f > 0.82;
      for (let gx = bx0; gx <= bx1; gx++) {
        if (isCover) setPx(gx, gy, 0.88, 0, pal.isDark ? 0.25 : 0.75);
        else {
          // Page block lines
          const pageLine = (gy % 2 === 0) ? 0.55 : 0.18;
          setPx(gx, gy, 0.22, 0, pal.isDark ? pageLine : pageLine * 0.65);
        }
      }
    }
    // Unburnt wax column standing on the table beside the book (cool raw wax in soft blue/bone halftone)
    const ux0 = Math.floor((book.waxX - book.waxW / 2) / dot);
    const ux1 = Math.ceil((book.waxX + book.waxW / 2) / dot);
    const uyTop = Math.floor(book.waxTopY / dot);
    const uyBot = Math.floor(book.waxBaseY / dot);
    const uw = Math.max(3, ux1 - ux0);
    const uh = Math.max(4, uyBot - uyTop);
    for (let gy = uyTop; gy <= uyBot; gy++) {
      const topCone = gy - uyTop < 3 ? (3 - (gy - uyTop)) * 0.1 : 0;
      for (let gx = ux0; gx <= ux1; gx++) {
        const uFrac = (gx - ux0) / uw;
        if (uFrac < topCone || uFrac > 1 - topCone) continue;
        const border = gx === ux0 || gx === ux1 || gy === uyTop;
        const cyl = Math.cos((uFrac - 0.34) * Math.PI * 0.92);
        const lit = Math.max(0.08, 0.2 + 0.58 * Math.max(0, cyl));
        if (pal.isDark) {
          // Soft translucent cool-blue raw wax distinct from lit warm evening candles
          setPx(gx, gy, border ? 0.72 : (0.18 + (1 - lit) * 0.54), 0, border ? 0.3 : lit * 0.44);
        } else {
          setPx(gx, gy, border ? 0.75 : (0.1 + (1 - lit) * 0.44), 0, 0);
        }
      }
      // Fine measuring tick every ~18px on the unburnt wax
      if ((uyBot - gy) > 2 && (uyBot - gy) % Math.max(5, Math.round(16 * u / dot)) === 0 && gy > uyTop + 2) {
        setPx(ux1 - 1, gy, 0.9, 0, 0.5);
        setPx(ux1 - 2, gy, 0.75, 0, 0.4);
      }
    }
    // Clean uncut unlit wick on unburnt wax
    const uwx = Math.round(book.waxX / dot);
    for (let gy = uyTop - Math.max(3, Math.round(6 * u / dot)); gy < uyTop; gy++) setPx(uwx, gy, 0.85, 0, 0.75);
  }

  // Composite Bayer 8x8 dither into pixels
  const blueCol = pal.you;
  const redCol = pal.flame;
  const inkCol = pal.ink;
  const bothCol = pal.isDark
    ? blueCol.map((v, i) => Math.min(255, Math.max(v, redCol[i]) + 18))
    : blueCol.map((v, i) => Math.round(v * redCol[i] / 255 * 0.7 + 14));

  for (let gy = 0; gy < GH; gy++) {
    for (let gx = 0; gx < GW; gx++) {
      const idx = gy * GW + gx;
      const b = blueBuf[idx], r = redBuf[idx], k = inkBuf[idx];
      if (!b && !r && !k) continue;
      const tB = B8[(gy & 7) * 8 + (gx & 7)];
      const tR = B8[((gy + 3) & 7) * 8 + ((gx + 5) & 7)];
      const tK = B8[((gy + 5) & 7) * 8 + ((gx + 2) & 7)];
      const isR = r > (r >= 0.95 ? -1 : tR);
      const isK = k > tK;
      const isB = b > tB;
      if (!isR && !isK && !isB) continue;
      let col;
      if (isR && isK) col = pal.isDark ? pal.flameCore : redCol;
      else if (isR && isB) col = bothCol;
      else if (isR) col = redCol;
      else if (isK) col = inkCol;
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

  // Registration crop-marks at both ends of the press bed
  ctx.save();
  ctx.strokeStyle = rgbStr(pal.soft, 0.7);
  ctx.lineWidth = 1;
  for (const rx of [tableLeft - 8, tableRight + 8]) {
    ctx.beginPath();
    ctx.moveTo(rx - 5, tableY); ctx.lineTo(rx + 5, tableY);
    ctx.moveTo(rx, tableY - 5); ctx.lineTo(rx, tableY + 5);
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(rx, tableY, 3, 0, Math.PI * 2);
    ctx.stroke();
  }
  // Subtle selection registration brackets under selected/hovered candle
  const focusCandle = candles.find(c => c.slot.date === (hoverDate || selectedDate));
  if (focusCandle) {
    ctx.strokeStyle = rgbStr(pal.flame, 0.9);
    ctx.lineWidth = Math.max(1.5, 1.5 * u);
    const hw = Math.max(8, focusCandle.w / 2 + 4);
    ctx.beginPath();
    ctx.moveTo(focusCandle.x - hw, tableY + 4);
    ctx.lineTo(focusCandle.x + hw, tableY + 4);
    ctx.stroke();
  }
  ctx.restore();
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

  // 0. Lucubration / dark themes: warm ambient lamplight pool cast across table from today's burning flame
  const burningCandle = candles.find(c => c.slot.burning);
  if (burningCandle && (isLucubration || (pal.isDark && !isEngine && !isTacet && !isGlossa))) {
    ctx.save();
    const rad = Math.max(180 * u, W * 0.28);
    const g = ctx.createRadialGradient(
      burningCandle.x, burningCandle.wickY - 10 * u, 4 * u,
      burningCandle.x, burningCandle.wickY + 40 * u, rad
    );
    const glowAlpha = isLucubration ? 0.24 : (isLegenda ? 0.14 : 0.11);
    g.addColorStop(0, rgbStr(pal.flame, glowAlpha));
    g.addColorStop(0.45, rgbStr(pal.flame, glowAlpha * 0.38));
    g.addColorStop(1, rgbStr(pal.flame, 0));
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, W, H);
    ctx.restore();
  }

  // 1. THE TABLE — each theme draws its own surface
  ctx.save();
  if (isTacet) {
    // Five-line engraved musical staff as the table
    const gap = Math.max(4, Math.round(5 * u));
    ctx.strokeStyle = rgbStr(pal.ink, 0.55);
    ctx.lineWidth = Math.max(0.9, 1 * u);
    for (let i = 0; i < 5; i++) {
      ctx.beginPath();
      ctx.moveTo(tableLeft, tableY + i * gap);
      ctx.lineTo(tableRight, tableY + i * gap);
      ctx.stroke();
    }
    // Opening & closing system barlines
    ctx.lineWidth = Math.max(2.2, 2.5 * u);
    ctx.strokeStyle = rgbStr(pal.ink, 0.85);
    for (const bx of [tableLeft, tableRight]) {
      ctx.beginPath(); ctx.moveTo(bx, tableY); ctx.lineTo(bx, tableY + 4 * gap); ctx.stroke();
    }
  } else if (isFairsheet) {
    // Admiralty graduated double neat line
    ctx.strokeStyle = rgbStr(pal.ink, 0.78);
    ctx.lineWidth = Math.max(1.5, 1.5 * u);
    ctx.beginPath(); ctx.moveTo(tableLeft, tableY); ctx.lineTo(tableRight, tableY); ctx.stroke();
    ctx.lineWidth = Math.max(0.8, 0.9 * u);
    ctx.beginPath(); ctx.moveTo(tableLeft, tableY + 6 * u); ctx.lineTo(tableRight, tableY + 6 * u); ctx.stroke();
    // Alternating neat-line blocks
    const block = 28 * u;
    ctx.fillStyle = rgbStr(pal.ink, 0.22);
    for (let x = tableLeft; x + block < tableRight; x += block * 2) {
      ctx.fillRect(x, tableY + 1, Math.min(block, tableRight - x), 4.5 * u);
    }
  } else if (isSelvedge) {
    // Woven selvedge band with running stitch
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
    // Pure copperplate double rule + diagonal Petra Sancta shadow hatching (zero grey fills!)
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
    // Heavy hand-inked woodcut table plank with warm shadow wash & diagonal burin cross-hatching
    const plankH = Math.max(10, 12 * u);
    const tg = ctx.createLinearGradient(0, tableY, 0, tableY + plankH + 14 * u);
    tg.addColorStop(0, rgbStr(pal.table, pal.isDark ? 0.82 : 0.28));
    tg.addColorStop(0.5, rgbStr(pal.table, pal.isDark ? 0.4 : 0.14));
    tg.addColorStop(1, rgbStr(pal.table, 0));
    ctx.fillStyle = tg;
    ctx.fillRect(tableLeft, tableY, tableRight - tableLeft, plankH + 14 * u);
    // Cross-hatched shadow underneath the tabletop
    ctx.strokeStyle = rgbStr(pal.ink, pal.isDark ? 0.32 : 0.42);
    ctx.lineWidth = Math.max(0.75, 0.85 * u);
    const stepH = Math.max(5, 6.5 * u);
    for (let x = tableLeft + 10; x < tableRight - 10; x += stepH) {
      const edge = Math.min(1, (x - tableLeft) / 80, (tableRight - x) / 80);
      const len = (7 + 9 * edge) * u;
      ctx.beginPath(); ctx.moveTo(x, tableY + 1); ctx.lineTo(x - len * 0.55, tableY + len); ctx.stroke();
    }
    // Hand-wavered top woodcut ink rule
    ctx.strokeStyle = rgbStr(pal.ink, pal.isDark ? 0.72 : 0.86);
    ctx.lineWidth = Math.max(1.8, 2.2 * u);
    wobblyLine(ctx, tableLeft, tableY, tableRight, tableY, 41, 1.3 * u, 36);
    ctx.lineWidth = Math.max(0.9, 1 * u);
    ctx.strokeStyle = rgbStr(pal.ink, pal.isDark ? 0.35 : 0.48);
    wobblyLine(ctx, tableLeft + 6, tableY + plankH * 0.7, tableRight - 6, tableY + plankH * 0.7, 89, 1.1 * u, 28);
  } else if (isLegenda) {
    // Illuminated double ink bench with delicate coloured-pencil under-shadow & pen finials
    ctx.strokeStyle = rgbStr(pal.ink, 0.82);
    ctx.lineWidth = Math.max(1.6, 1.8 * u);
    wobblyLine(ctx, tableLeft, tableY, tableRight, tableY, 17, 1.0 * u, 30);
    ctx.strokeStyle = rgbStr(pal.you, 0.45);
    ctx.lineWidth = Math.max(0.9, 1 * u);
    wobblyLine(ctx, tableLeft + 4, tableY + 5 * u, tableRight - 4, tableY + 5 * u, 23, 0.8 * u, 26);
    // Decorative manuscript terminal diamonds
    ctx.fillStyle = rgbStr(pal.streak, 0.85);
    for (const ex of [tableLeft - 4, tableRight + 4]) {
      ctx.beginPath();
      ctx.moveTo(ex, tableY - 3.5 * u); ctx.lineTo(ex + 3.5 * u, tableY);
      ctx.lineTo(ex, tableY + 3.5 * u); ctx.lineTo(ex - 3.5 * u, tableY);
      ctx.closePath(); ctx.fill();
    }
  } else {
    // Lucubration, Zwischenraum, Glossa, Habitus: crisp architectural / dark-wood table ledge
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
      // Photographic film rebate notches along bottom edge
      ctx.fillStyle = rgbStr(pal.soft, 0.28);
      for (let x = tableLeft + 10; x < tableRight - 10; x += 24 * u) {
        ctx.fillRect(x, tableY + 4 * u, 7 * u, 3.5 * u);
      }
    }
  }

  // Empty places on the table: subtle engraved rest-marks / quiet saucers
  for (const e of empties) {
    const alpha = e.slot.isFuture ? 0.16 : 0.34;
    ctx.strokeStyle = rgbStr(pal.soft, alpha);
    ctx.lineWidth = Math.max(1, 1.1 * u);
    const rw = Math.max(3, Math.min(8, e.step * 0.18));
    ctx.beginPath();
    ctx.moveTo(e.x - rw, tableY - 1.5);
    ctx.lineTo(e.x + rw, tableY - 1.5);
    ctx.stroke();
  }
  ctx.restore();

  // 2. STREAK FLAME-THREADS ("days in a row are lit from one to the next by the same flame")
  ctx.save();
  for (const run of table.runs) {
    const pts = run.members.map(m => candles.find(c => c.slot.date === m.date)).filter(Boolean);
    if (!pts.length) continue;
    const links = [];
    if (run.entersLeft) links.push([tableLeft, pts[0].wickY - 10 * u, pts[0].x, pts[0].wickY]);
    for (let i = 0; i + 1 < pts.length; i++) {
      links.push([pts[i].x, pts[i].wickY, pts[i + 1].x, pts[i + 1].wickY]);
    }
    if (run.exitsRight) {
      const last = pts.at(-1);
      links.push([last.x, last.wickY, layout.candleRight, last.wickY - 10 * u]);
    }

    for (let li = 0; li < links.length; li++) {
      const [x0, y0, x1, y1] = links[li];
      const dist = Math.hypot(x1 - x0, y1 - y0);
      const lift = Math.max(8 * u, Math.min(22 * u, dist * 0.16));
      const bias = Math.abs(y0 - y1) > 22 * u ? (y0 < y1 ? 0.34 : 0.66) : 0.5;
      const mx = x0 + (x1 - x0) * bias;
      const my = Math.min(y0, y1) - lift;

      if (isTacet) {
        // Tapered engraved musical legato slur!
        ctx.fillStyle = rgbStr(pal.streak, run.active ? 0.9 : 0.65);
        ctx.beginPath();
        ctx.moveTo(x0, y0);
        ctx.quadraticCurveTo(mx, my - 2.4 * u, x1, y1);
        ctx.quadraticCurveTo(mx, my + 1.1 * u, x0, y0);
        ctx.fill();
      } else {
        // Subtle glow halo underneath on dark grounds
        if (pal.isDark) {
          ctx.strokeStyle = rgbStr(pal.streak, run.active ? 0.22 : 0.1);
          ctx.lineWidth = 5 * u;
          ctx.beginPath(); ctx.moveTo(x0, y0); ctx.quadraticCurveTo(mx, my, x1, y1); ctx.stroke();
        }
        ctx.strokeStyle = rgbStr(pal.streak, run.active ? 0.88 : 0.58);
        ctx.lineWidth = Math.max(1.2, (run.active ? 1.7 : 1.25) * u);
        if (isSelvedge) ctx.setLineDash([5 * u, 3.5 * u]);
        else if (isFairsheet) ctx.setLineDash([8 * u, 3 * u, 2 * u, 3 * u]);
        ctx.beginPath(); ctx.moveTo(x0, y0); ctx.quadraticCurveTo(mx, my, x1, y1); ctx.stroke();
        ctx.setLineDash([]);

        // Legenda / Mordant tiny engraved ember spark at the crest of active links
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

  // 3. THE CANDLES — each drawn in its theme's authentic engraving medium
  for (const c of candles) {
    const seed = seedOf(c.slot.date + ':' + (c.slot.mainBook || ''));
    const outline = buildCandleOutline(c, seed);
    const clipPath = pathFromPoints(outline.points);
    const isFocus = c.slot.date === hoverDate || c.slot.date === selectedDate;
    const bookRgb = parseRgb(bookColorFn(c.slot.mainBook), pal.wax);
    const waxCol = isEngine ? pal.leaf : mixRgb(pal.wax, bookRgb, pal.isDark ? 0.24 : 0.2);
    const shadowCol = isEngine ? pal.ink : mixRgb(waxCol, pal.isDark ? [12, 10, 14] : pal.ink, pal.isDark ? 0.45 : 0.34);
    const highlightCol = pal.isDark ? mixRgb(waxCol, [255, 250, 238], 0.35) : mixRgb(waxCol, [255, 255, 250], 0.48);

    ctx.save();

    // Cast shadow & subtle melted wax base pool where candle meets the table
    if (!isEngine && !isGlossa) {
      ctx.fillStyle = rgbStr(pal.isDark ? [0, 0, 0] : pal.ink, pal.isDark ? 0.42 : 0.15);
      ctx.beginPath();
      ctx.ellipse(c.x + c.w * 0.14, tableY + 2 * u, c.w * 0.68, Math.max(2.5, 3.8 * u), 0, 0, Math.PI * 2);
      ctx.fill();
      if (c.w >= 14) {
        // Small pooled wax collar at base
        ctx.fillStyle = rgbStr(waxCol, pal.isDark ? 0.55 : 0.72);
        ctx.beginPath();
        ctx.ellipse(c.x, tableY - 0.5, c.w * 0.58, Math.max(2, 3 * u), 0, Math.PI, Math.PI * 2);
        ctx.fill();
      }
    }

    // Candle body fill & texture (clipped to the notched silhouette)
    ctx.save();
    ctx.clip(clipPath);

    if (isEngine) {
      // Paper Engine: pure rag-paper cutout + Petra Sancta ruled hatching (zero grey fills!)
      ctx.fillStyle = rgbStr(pal.leaf, 1);
      ctx.fillRect(c.x - c.w, c.topY - 4, c.w * 2, c.h + 8);
      ctx.strokeStyle = rgbStr(pal.ink, 0.72);
      ctx.lineWidth = Math.max(0.7, 0.8 * u);
      // Right-half vertical + cross hatching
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
      // Legenda: parchment base + diagonal coloured-pencil wax hatching (signature Legenda!)
      ctx.fillStyle = rgbStr(waxCol, pal.isDark ? 0.86 : 0.92);
      ctx.fillRect(c.x - c.w, c.topY - 4, c.w * 2, c.h + 8);
      const r = dice(seed + 7);
      ctx.strokeStyle = rgbStr(bookRgb, pal.isDark ? 0.55 : 0.42);
      ctx.lineWidth = Math.max(1.1, 1.3 * u);
      const gap = Math.max(2.8, 3.6 * u);
      for (let d = -c.h; d < c.w + c.h; d += gap) {
        const x1 = c.x - c.w / 2 + d, y1 = c.topY;
        const x2 = x1 - c.h * 0.45, y2 = c.y;
        ctx.globalAlpha = 0.32 + 0.5 * r();
        ctx.beginPath(); ctx.moveTo(x1, y1); ctx.lineTo(x2, y2); ctx.stroke();
      }
      // Deeper pencil shading on right side
      ctx.strokeStyle = rgbStr(pal.ink, pal.isDark ? 0.34 : 0.26);
      for (let y = c.topY + 2; y < c.y; y += gap * 1.1) {
        ctx.globalAlpha = 0.28 + 0.35 * r();
        ctx.beginPath(); ctx.moveTo(c.x + c.w * 0.08, y); ctx.lineTo(c.x + c.w / 2, y + 3 * u); ctx.stroke();
      }
      ctx.globalAlpha = 1;
    } else {
      // Cylindrical wax body gradient
      const cg = ctx.createLinearGradient(c.x - c.w / 2, 0, c.x + c.w / 2, 0);
      cg.addColorStop(0, rgbStr(mixRgb(waxCol, shadowCol, 0.22), 1));
      cg.addColorStop(0.28, rgbStr(highlightCol, 1));
      cg.addColorStop(0.62, rgbStr(waxCol, 1));
      cg.addColorStop(1, rgbStr(shadowCol, 1));
      ctx.fillStyle = cg;
      ctx.fillRect(c.x - c.w, c.topY - 4, c.w * 2, c.h + 8);

      // Subtle multi-book banding inside the wax when more than one book was read that evening
      if (c.slot.segments.length > 1) {
        for (const seg of c.slot.segments) {
          if (seg.book === c.slot.mainBook) continue;
          const sy1 = c.y - seg.endFrac * c.h, sy2 = c.y - seg.startFrac * c.h;
          const segRgb = parseRgb(bookColorFn(seg.book), pal.accent);
          ctx.fillStyle = rgbStr(segRgb, pal.isDark ? 0.32 : 0.24);
          ctx.fillRect(c.x - c.w / 2, sy1, c.w, sy2 - sy1);
        }
      }

      // Warm translucent flame glow penetrating top of wax on burning candle!
      if (c.slot.burning) {
        const wg = ctx.createLinearGradient(0, c.topY, 0, c.topY + Math.min(c.h * 0.55, 48 * u));
        wg.addColorStop(0, rgbStr(pal.flame, 0.62));
        wg.addColorStop(0.45, rgbStr(pal.flame, 0.2));
        wg.addColorStop(1, rgbStr(pal.flame, 0));
        ctx.fillStyle = wg;
        ctx.fillRect(c.x - c.w / 2, c.topY, c.w, Math.min(c.h * 0.55, 48 * u));
      }

      // Theme-specific surface engraving on the wax cylinder
      if (isMordant) {
        // Curved horizontal copperplate burin hatching wrapping the shaded right side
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
        // Woven cross-stitch weft lines
        ctx.strokeStyle = rgbStr(pal.ink, 0.24);
        ctx.lineWidth = 0.8 * u;
        for (let y = c.topY + 4; y < c.y - 2; y += 4.5 * u) {
          ctx.beginPath(); ctx.moveTo(c.x - c.w / 2, y); ctx.lineTo(c.x + c.w / 2, y); ctx.stroke();
        }
      } else if (isHabitus) {
        // Lithographic fine stipple dots along the shaded side
        const r = dice(seed + 19);
        ctx.fillStyle = rgbStr(pal.ink, 0.38);
        const dots = Math.min(90, Math.round(c.w * c.h / 24));
        for (let k = 0; k < dots; k++) {
          const uq = Math.pow(r(), 0.48); // clustered right
          const px = c.x - c.w / 2 + uq * c.w;
          const py = c.topY + r() * c.h;
          ctx.fillRect(px, py, 1.1 * u, 1.1 * u);
        }
      } else if (isGlossa || isTacet) {
        // Crisp parallel hairline rules along the right edge
        ctx.strokeStyle = rgbStr(pal.ink, 0.32);
        ctx.lineWidth = 0.8 * u;
        for (let q = 0.55; q <= 0.92; q += 0.14) {
          const lx = c.x - c.w / 2 + c.w * q;
          ctx.beginPath(); ctx.moveTo(lx, c.topY + 2); ctx.lineTo(lx, c.y); ctx.stroke();
        }
      } else if (isFairsheet) {
        // Sounding graduation ticks along the left side of the taper
        ctx.strokeStyle = rgbStr(pal.ink, 0.38);
        ctx.lineWidth = 0.8 * u;
        for (let y = c.y - 10 * u; y > c.topY + 6; y -= 12 * u) {
          ctx.beginPath(); ctx.moveTo(c.x - c.w / 2, y); ctx.lineTo(c.x - c.w / 2 + Math.min(5 * u, c.w * 0.25), y); ctx.stroke();
        }
      }
    }

    // Wax drips running down from the rim
    for (const d of outline.drips) {
      ctx.fillStyle = rgbStr(highlightCol, 0.85);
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
    ctx.strokeStyle = rgbStr(isFocus ? pal.accent : pal.ink, isFocus ? 0.95 : (pal.isDark ? 0.68 : 0.84));
    ctx.lineWidth = Math.max(1.0, (isFocus ? 1.85 : (isMordant || isLegenda ? 1.45 : 1.15)) * u);
    ctx.lineJoin = 'round';
    ctx.stroke(clipPath);

    // Subtle top rim dish highlight
    ctx.strokeStyle = rgbStr(highlightCol, pal.isDark ? 0.55 : 0.75);
    ctx.lineWidth = Math.max(0.9, 1 * u);
    ctx.beginPath();
    ctx.moveTo(c.x - c.w * 0.42, c.topY + 1.5);
    ctx.quadraticCurveTo(c.x, c.topY + Math.min(5, c.w * 0.12), c.x + c.w * 0.42, c.topY + 1.5);
    ctx.stroke();

    // Notch emphasis marks (engraved shadow inside each carved notch, caesura in Tacet, chinagraph in Zwischenraum)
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
        // Subtle carved notch crease line running slightly into the wax
        ctx.strokeStyle = rgbStr(pal.ink, pal.isDark ? 0.55 : 0.62);
        ctx.lineWidth = Math.max(0.9, 1 * u);
        ctx.beginPath();
        ctx.moveTo(c.x + c.w / 2 - outline.notchDepth, ny);
        ctx.lineTo(c.x + c.w / 2 - outline.notchDepth - Math.min(5, c.w * 0.14), ny + 0.5);
        ctx.stroke();
      }
    }

    // Wick (curved hand-drawn braided wick)
    ctx.strokeStyle = rgbStr(pal.ink, 0.9);
    ctx.lineWidth = Math.max(1.2, 1.5 * u);
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(c.x, c.topY + 2);
    ctx.quadraticCurveTo(c.x + (seed % 2 ? 1.5 : -1.5), (c.topY + c.wickY) / 2, c.x, c.wickY);
    ctx.stroke();

    // Flame / Ember / Spent smoke wisp
    if (c.slot.burning) {
      drawEngravedFlameAura(ctx, themeId, c.x, c.wickY, table.mode === 'single' ? 1.35 * u : 1.0 * u, pal);
    } else if (c.slot.ember) {
      // Quiet warm glowing ember waiting for tonight
      ctx.fillStyle = rgbStr(pal.flame, 0.92);
      ctx.beginPath(); ctx.arc(c.x, c.wickY, 2.4 * u, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = rgbStr(pal.flame, 0.25);
      ctx.beginPath(); ctx.arc(c.x, c.wickY, 6 * u, 0, Math.PI * 2); ctx.fill();
    } else if (c.slot.chain && c.slot.date === c.slot.chain.end && !c.slot.chain.active) {
      // Delicate engraved curl of spent smoke rising off the end of a past streak
      ctx.strokeStyle = rgbStr(pal.soft, 0.42);
      ctx.lineWidth = Math.max(0.8, 0.9 * u);
      ctx.beginPath();
      ctx.moveTo(c.x, c.wickY - 2);
      ctx.bezierCurveTo(c.x - 4 * u, c.wickY - 10 * u, c.x + 5 * u, c.wickY - 18 * u, c.x + 1 * u, c.wickY - 26 * u);
      ctx.stroke();
    }

    // Selection underline on the table edge directly below hovered/selected candle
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

  // 4. THE BOOK LYING AT THE TABLE'S END + ITS UNBURNT WAX COLUMN
  if (book) {
    drawBookAndUnburntWax(ctx, themeId, book, pal, bookColorFn(table.currentBook.id), u);
  }
}

/** Draws the engraved radiance / nimbus / rays around today's burning wick (the living SVG flame core sits right inside it). */
function drawEngravedFlameAura(ctx, themeId, x, wickY, scale, pal) {
  const cy = wickY - 13 * scale;
  ctx.save();

  if (themeId === 'mordant') {
    // Woodcut radiating engraved rays + warm damp-paper pigment halo
    const rg = ctx.createRadialGradient(x, cy, 2 * scale, x, cy, 34 * scale);
    rg.addColorStop(0, rgbStr(pal.flame, pal.isDark ? 0.45 : 0.32));
    rg.addColorStop(0.55, rgbStr(pal.flame, pal.isDark ? 0.14 : 0.1));
    rg.addColorStop(1, rgbStr(pal.flame, 0));
    ctx.fillStyle = rg;
    ctx.beginPath(); ctx.arc(x, cy, 34 * scale, 0, Math.PI * 2); ctx.fill();

    ctx.strokeStyle = rgbStr(pal.flame, 0.72);
    ctx.lineWidth = Math.max(0.8, 0.9 * scale);
    for (let i = 0; i < 12; i++) {
      const a = -Math.PI + (i / 11) * Math.PI * 1.25 - Math.PI * 0.125;
      const r0 = 13 * scale, r1 = (i % 2 === 0 ? 25 : 19) * scale;
      ctx.beginPath();
      ctx.moveTo(x + Math.cos(a) * r0, cy + Math.sin(a) * r0);
      ctx.lineTo(x + Math.cos(a) * r1, cy + Math.sin(a) * r1);
      ctx.stroke();
    }
  } else if (themeId === 'legenda') {
    // Illuminated gold-leaf nimbus + manuscript four-pointed sparks
    ctx.strokeStyle = rgbStr(pal.flame, 0.78);
    ctx.lineWidth = Math.max(0.85, 0.95 * scale);
    ctx.beginPath(); ctx.arc(x, cy, 17 * scale, 0, Math.PI * 2); ctx.stroke();
    ctx.setLineDash([2 * scale, 3 * scale]);
    ctx.beginPath(); ctx.arc(x, cy, 24 * scale, 0, Math.PI * 2); ctx.stroke();
    ctx.setLineDash([]);
    // Tiny illuminated 4-pointed stars flanking the aureole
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
    // Ruled copperplate / lighthouse beacon rays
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
    // Engraved vermilion fermata arc above the flame
    ctx.strokeStyle = rgbStr(pal.flame, 0.85);
    ctx.lineWidth = Math.max(1.6, 1.8 * scale);
    ctx.beginPath();
    ctx.arc(x, cy + 2 * scale, 16 * scale, Math.PI * 1.12, Math.PI * 1.88);
    ctx.stroke();
  } else {
    // Soft luminous halo (Lucubration, Zwischenraum, Glossa, Habitus, Selvedge)
    const rg = ctx.createRadialGradient(x, cy, 1 * scale, x, cy, 28 * scale);
    rg.addColorStop(0, rgbStr(pal.flame, pal.isDark ? 0.48 : 0.28));
    rg.addColorStop(1, rgbStr(pal.flame, 0));
    ctx.fillStyle = rg;
    ctx.beginPath(); ctx.arc(x, cy, 28 * scale, 0, Math.PI * 2); ctx.fill();
  }
  ctx.restore();
}

/** Draws the current book resting at the table's right end and its tall column of unburnt wax. */
function drawBookAndUnburntWax(ctx, themeId, book, pal, bookColorStr, u) {
  const isEngine = themeId === 'engine';
  const isMordant = themeId === 'mordant';
  const isLegenda = themeId === 'legenda';
  const cloth = parseRgb(bookColorStr, pal.accent);

  ctx.save();

  // 1. Unburnt wax taper standing on the table right beside the book (clean tapered shoulder, raw pale wax, uncut wick)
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

    // Soft cast shadow under unburnt taper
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
        // Fine engraved graduation ticks along the unburnt wax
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

    // Clean pale uncut braided wick (unlit!)
    ctx.strokeStyle = rgbStr(pal.soft, 0.85);
    ctx.lineWidth = Math.max(1.1, 1.3 * u);
    ctx.beginPath();
    ctx.moveTo(book.waxX, uy0);
    ctx.lineTo(book.waxX, uy0 - Math.max(8, 10 * u));
    ctx.stroke();
  }

  // 3. The resting book lying horizontally on the table's right end
  const { x, y, w, h } = book;
  // Soft shadow beneath book
  if (!isEngine) {
    ctx.fillStyle = rgbStr(pal.isDark ? [0, 0, 0] : pal.ink, pal.isDark ? 0.45 : 0.16);
    ctx.fillRect(x + 4, y + h - 1, w - 4, 4 * u);
  }
  const boardH = Math.max(4, Math.round(h * 0.2));
  // Page block (leaves)
  ctx.fillStyle = rgbStr(pal.isDark ? mixRgb(pal.ink, pal.ground, 0.25) : pal.leaf, 1);
  ctx.fillRect(x + 4, y + boardH, w - 8, h - boardH * 2);
  // Horizontal page-edge lines
  ctx.strokeStyle = rgbStr(pal.soft, 0.45);
  ctx.lineWidth = 0.7 * u;
  for (let py = y + boardH + 3; py < y + h - boardH - 1; py += 3 * u) {
    ctx.beginPath(); ctx.moveTo(x + 6, py); ctx.lineTo(x + w - 6, py); ctx.stroke();
  }
  // Upper & lower boards + rounded spine at left
  const coverCol = isEngine ? pal.ink : mixRgb(cloth, pal.isDark ? pal.ink : pal.table, pal.isDark ? 0.18 : 0.25);
  ctx.fillStyle = rgbStr(coverCol, isEngine ? 0.12 : 0.92);
  ctx.fillRect(x, y, w, boardH);
  ctx.fillRect(x, y + h - boardH, w, boardH);
  // Spine cap on left edge
  ctx.fillRect(x, y, Math.max(7, 9 * u), h);
  ctx.strokeStyle = rgbStr(pal.ink, pal.isDark ? 0.72 : 0.85);
  ctx.lineWidth = Math.max(1.1, 1.3 * u);
  ctx.strokeRect(x, y, w, h);
  // Raised binding bands / ribbon bookmark peeking out
  ctx.strokeStyle = rgbStr(pal.accent, 0.9);
  ctx.lineWidth = Math.max(1.8, 2 * u);
  ctx.beginPath();
  ctx.moveTo(x + w * 0.76, y + h * 0.5);
  ctx.quadraticCurveTo(x + w * 0.82, y + h + 7 * u, x + w * 0.78, y + h + 13 * u);
  ctx.stroke();

  ctx.restore();
}

/**
 * Main render entry point: paints the complete engraved table scene into `canvas`
 * and returns the computed `layout` for the interactive overlay.
 */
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

/** Returns an SVG flame markup tailored to the theme's engraving style (never an emoji!). */
export function flameSvg(themeId) {
  if (themeId === 'proof') {
    // Crisp stepped pixel-press flame
    return `<svg viewBox="0 0 24 34" aria-hidden="true">
      <path class="cd-fl-outer" d="M12 2 L16 10 L19 18 L18 27 L12 32 L6 27 L5 18 L8 10 Z"/>
      <path class="cd-fl-inner" d="M12 11 L14.5 18 L14 25 L12 28 L10 25 L9.5 18 Z"/>
    </svg>`;
  }
  if (themeId === 'engine' || themeId === 'glossa') {
    // Crisp geometric engraved flame with center needle
    return `<svg viewBox="0 0 24 34" aria-hidden="true">
      <path class="cd-fl-outer" d="M12 2 C16 10 19 18 17 26 C15.5 30 13.5 32 12 32 C10.5 32 8.5 30 7 26 C5 18 8 10 12 2 Z"/>
      <path class="cd-fl-line" d="M12 7 L12 29"/>
      <path class="cd-fl-inner" d="M12 13 C14 18 14.5 23 12 28 C9.5 23 10 18 12 13 Z"/>
    </svg>`;
  }
  if (themeId === 'legenda') {
    // Illuminated manuscript pointed taper flame with crisp ink contour
    return `<svg viewBox="0 0 24 34" aria-hidden="true">
      <path class="cd-fl-outer" d="M12 1 C15 9 19.5 16 18 25 C17 29.5 14.5 32 12 32 C9.5 32 7 29.5 6 25 C4.5 16 9 9 12 1 Z"/>
      <path class="cd-fl-inner" d="M12 11 C14.2 17 15 22 12 28.5 C9 22 9.8 17 12 11 Z"/>
    </svg>`;
  }
  // Mordant & classic woodcut flame: organic tapering ink almond with bright wick heart
  return `<svg viewBox="0 0 24 34" aria-hidden="true">
    <path class="cd-fl-outer" d="M12 2 C14.5 9 19 16 17.6 25 C16.7 29.6 14.4 32 12 32 C9.6 32 7.3 29.6 6.4 25 C5 16 9.5 9 12 2 Z"/>
    <path class="cd-fl-inner" d="M12 12 C13.8 17.5 14.4 22.8 12 28.5 C9.6 22.8 10.2 17.5 12 12 Z"/>
  </svg>`;
}
