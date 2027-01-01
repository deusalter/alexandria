// Eleven-theme engraving renderer for the Candles table & month stubs on Your reading.
// Each theme draws in its own native material and engraver's hand (see app/docs/THEMES.md):
//   proof       — Bayer 8x8 risograph halftone press plate in per-book plate inks
//   mordant     — Chiaroscuro woodcut darkness around the flame, burin cross-hatching & cloisonne enamel glints
//   legenda     — Burnished gold leaf, grainy coloured-pencil hatching & unsteady wet Admiralty blue ink
//   zwischenraum— Pure gelatin-silver darkroom light, halation & lingering afterglow on black hessian
//   lucubration — Indigo mezzotint painted beeswax & blue-base flame (night) / north-light beam & smoke (day)
//   engine      — Pure copperplate line engraving, Petra Sancta heraldic hatching & red protractor (no fills/shadows)
//   fairsheet   — Admiralty hydrographic chart, shoal washes, lighthouse sector-light beam & magenta bearing course
//   glossa      — Pure Swiss-Talmudic ruled manuscript columns, Wuxing mineral tints & commentary rings
//   habitus     — Natural-history lithographic stone plate, dense stipple-dot volume & carmine specimen pins
//   selvedge    — Loom-woven dyed-silk tapers with interlaced warp/weft beads, satin-stitch rays & running stitch
//   tacet       — Engraved musical score on a five-line staff, notehead bases, legato slurs, caesura // & fermata
import { dice, drift } from '../js/nothing.js';
import { seedOf } from './candles-data.js';
import { paintRestingBook, restingBookHeight } from './flat-book.js';

const TAU = Math.PI * 2;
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
  return m ? [+m[1], +m[2], +m[3]] : fallback;
}

const rgbStr = (c, a = 1) => `rgba(${Math.round(c[0])},${Math.round(c[1])},${Math.round(c[2])},${a})`;
const mixRgb = (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
const lum = c => (0.299 * c[0] + 0.587 * c[1] + 0.114 * c[2]) / 255;
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

const LEGENDA_PENCILS = [
  [226, 69, 43],   // tomato
  [57, 163, 220],  // cerulean
  [87, 171, 72],   // leaf
  [150, 129, 196], // lilac
  [243, 205, 43],  // yolk
  [217, 134, 130], // pink
  [122, 82, 48],   // sepia
];

const SELVEDGE_SILKS_DAY = [
  [44, 72, 138],   // lapis
  [173, 23, 78],   // rose
  [218, 140, 20],  // saffron
  [54, 118, 86],   // leaf
  [114, 58, 126],  // plum
  [42, 124, 152],  // azur
];
const SELVEDGE_SILKS_NIGHT = [
  [92, 134, 214],  // luminous lapis
  [226, 98, 146],  // rose silk
  [242, 174, 62],  // saffron
  [96, 174, 132],  // leaf
  [176, 116, 198], // plum
  [94, 176, 204],  // azur
];

const GLOSSA_WUXING_DAY = [
  [184, 50, 26],   // vermilion
  [44, 82, 134],   // lapis
  [48, 112, 84],   // malachite
  [158, 108, 36],  // ochre
  [76, 70, 62],    // ink-sepia
];
const GLOSSA_WUXING_NIGHT = [
  [232, 115, 90],
  [112, 162, 226],
  [98, 184, 144],
  [224, 172, 92],
  [164, 156, 142],
];

const TACET_VOICES_DAY = [
  [78, 92, 114],   // slate-horn
  [148, 72, 54],   // warm terracotta
  [66, 108, 94],   // viridian-reed
  [124, 96, 62],   // antique sepia
  [92, 74, 112],   // muted viola
];
const TACET_VOICES_NIGHT = [
  [124, 152, 192],
  [214, 116, 92],
  [104, 168, 146],
  [184, 152, 104],
  [158, 134, 188],
];
const MORDANT_ENAMELS_DAY = [
  [176, 68, 38],   // burnt cinnabar
  [48, 86, 112],   // prussian etching blue
  [176, 126, 44],  // raw ochre beeswax
  [76, 106, 72],   // verdigris sage
  [126, 56, 72],   // madder wine
];
const MORDANT_ENAMELS_NIGHT = [
  [234, 122, 74],
  [114, 162, 196],
  [236, 186, 94],
  [136, 178, 126],
  [198, 112, 132],
];

/** Lifts or harmonizes a book's raw spine/cover colour into rich wax/pigment suited for the theme & light. */
function waxInkForBook(bookId, bookColorFn, pal, themeId) {
  const raw = parseRgb(bookColorFn(bookId), pal.wax);
  const l = lum(raw);
  const idx = seedOf(String(bookId || 'book'));
  if (themeId === 'legenda') {
    const base = LEGENDA_PENCILS[idx % LEGENDA_PENCILS.length];
    return pal.isDark ? mixRgb(base, [255, 246, 222], 0.24) : mixRgb(base, raw, 0.22);
  }
  if (themeId === 'mordant') {
    const set = pal.isDark ? MORDANT_ENAMELS_NIGHT : MORDANT_ENAMELS_DAY;
    const pigment = mixRgb(set[idx % set.length], raw, 0.25);
    return pal.isDark ? mixRgb(pal.wax, pigment, 0.56) : mixRgb(pal.wax, pigment, 0.44);
  }
  if (themeId === 'tacet') {
    const set = pal.isDark ? TACET_VOICES_NIGHT : TACET_VOICES_DAY;
    return mixRgb(set[idx % set.length], raw, 0.2);
  }
  if (themeId === 'selvedge') {
    const set = pal.isDark ? SELVEDGE_SILKS_NIGHT : SELVEDGE_SILKS_DAY;
    return mixRgb(set[idx % set.length], raw, 0.24);
  }
  if (themeId === 'glossa') {
    const set = pal.isDark ? GLOSSA_WUXING_NIGHT : GLOSSA_WUXING_DAY;
    return mixRgb(set[idx % set.length], raw, 0.2);
  }
  if (themeId === 'proof') {
    if (pal.isDark) {
      const lifted = l < 0.45 ? mixRgb(raw, [238, 232, 222], 0.52) : mixRgb(raw, [242, 238, 230], 0.25);
      const avg = (lifted[0] + lifted[1] + lifted[2]) / 3;
      return lifted.map(v => clamp(avg + (v - avg) * 1.45, 30, 250));
    }
    return l > 0.55 ? mixRgb(raw, [28, 30, 42], 0.42) : raw;
  }
  if (pal.isDark) {
    const lifted = l < 0.45 ? mixRgb(raw, [236, 220, 188], 0.52) : mixRgb(raw, [240, 226, 198], 0.28);
    return mixRgb(pal.wax, lifted, 0.56);
  }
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
  let flameCore = isDark ? [255, 246, 214] : [255, 248, 220];
  let warmLight = isDark ? [255, 178, 96] : [232, 138, 56];
  let wax = isDark ? mixRgb(ink, [238, 224, 194], 0.45) : mixRgb(leaf, [246, 236, 212], 0.55);
  let unburnt = isDark ? mixRgb(ink, ground, 0.24) : mixRgb(leaf, ink, 0.08);
  let table = isDark ? mixRgb(ground, [0, 0, 0], 0.45) : mixRgb(ink, ground, 0.22);
  let streak = flame;
  let gold = isDark ? [246, 206, 84] : [214, 162, 22];
  let shoal = parseRgb(tok('--fs-shoal', isDark ? '#174A5E' : '#A9D5E2'));
  let shoal2 = parseRgb(tok('--fs-shoal2', isDark ? '#11303E' : '#D2EAEE'));
  let isob = parseRgb(tok('--fs-isob', isDark ? '#498EA8' : '#5E9FB5'));
  let magenta = parseRgb(tok('--p-claude', isDark ? '#EC77B6' : '#A62F6E'));

  if (themeId === 'proof') {
    flame = parseRgb(tok('--s-claude', isDark ? '#FF643D' : '#E03516'));
    warmLight = isDark ? [255, 138, 86] : [224, 53, 22];
    streak = flame;
    wax = isDark ? parseRgb(tok('--ink', '#D4D1C6')) : parseRgb(tok('--p-you', '#2B3BD9'));
    unburnt = you;
    table = isDark ? mixRgb(you, ground, 0.65) : mixRgb(you, ground, 0.35);
  } else if (themeId === 'mordant') {
    flame = isDark ? [246, 166, 78] : [206, 74, 24];
    warmLight = isDark ? [248, 178, 96] : [238, 152, 58];
    streak = isDark ? [240, 166, 98] : [182, 66, 24];
    wax = isDark ? [222, 202, 166] : [242, 226, 192];
    unburnt = isDark ? [196, 182, 158] : [248, 242, 228];
    table = isDark ? [38, 24, 18] : [48, 34, 26];
  } else if (themeId === 'legenda') {
    const yolk = parseRgb(tok('--lg-yolk', '#F3CD2B'));
    const tomato = parseRgb(tok('--lg-tomato', '#E2452B'));
    gold = isDark ? [252, 214, 78] : [222, 168, 18];
    flame = isDark ? yolk : tomato;
    flameCore = isDark ? [255, 250, 220] : yolk;
    warmLight = yolk;
    streak = gold;
    wax = isDark ? [232, 218, 188] : [248, 244, 232];
    unburnt = isDark ? [204, 194, 172] : [246, 244, 236];
    table = isDark ? [28, 24, 38] : [42, 46, 82];
  } else if (themeId === 'lucubration') {
    flame = isDark ? [255, 176, 78] : [192, 108, 32];
    warmLight = isDark ? [255, 184, 92] : [214, 152, 74];
    flameCore = [255, 248, 222];
    streak = isDark ? [242, 174, 92] : [132, 74, 26];
    wax = isDark ? [236, 208, 158] : [246, 238, 218];
    table = isDark ? [14, 12, 28] : [96, 78, 58];
  } else if (themeId === 'zwischenraum') {
    flame = night ? [238, 92, 62] : [214, 68, 42];
    warmLight = night ? [236, 108, 76] : [224, 92, 64];
    flameCore = [255, 244, 230];
    streak = flame;
    wax = night ? [210, 206, 196] : [236, 230, 216];
    unburnt = [174, 170, 160];
    table = [16, 15, 14];
  } else if (themeId === 'engine') {
    flame = accent;
    warmLight = accent;
    streak = accent;
    wax = leaf;
    table = ink;
  } else if (themeId === 'fairsheet') {
    flame = parseRgb(tok('--fs-lamp', isDark ? '#F2C14E' : '#D8A21E'));
    warmLight = flame;
    streak = magenta;
    wax = isDark ? [208, 224, 228] : [246, 242, 224];
    table = isDark ? [22, 42, 54] : [30, 48, 62];
  } else if (themeId === 'selvedge') {
    flame = accent;
    warmLight = isDark ? [248, 178, 62] : [232, 136, 0];
    streak = isDark ? [248, 178, 62] : you;
    wax = isDark ? [220, 216, 208] : [244, 238, 224];
    table = isDark ? [32, 34, 52] : [44, 48, 68];
  } else if (themeId === 'tacet') {
    flame = parseRgb(tok('--p-you', isDark ? '#FF6A43' : '#D23417'));
    warmLight = flame;
    streak = flame;
    wax = isDark ? [214, 218, 220] : [246, 248, 248];
    table = ink;
  } else if (themeId === 'habitus') {
    flame = accent;
    warmLight = accent;
    streak = accent;
    wax = isDark ? [224, 220, 208] : [246, 245, 238];
    table = isDark ? [24, 26, 28] : [54, 52, 48];
  } else if (themeId === 'glossa') {
    flame = parseRgb(tok('--p-you', isDark ? '#E8735A' : '#B8321A'));
    warmLight = flame;
    streak = flame;
    wax = isDark ? [218, 212, 198] : [247, 243, 232];
    table = ink;
  }

  return {
    ground, ground2, leaf, ink, soft, rule, accent, you,
    flame, flameCore, warmLight, wax, unburnt, table, streak, gold,
    shoal, shoal2, isob, magenta, isDark, night,
  };
}

/**
 * Deterministic scene layout shared by the canvas renderer and the accessible DOM overlay.
 * Smoothly brings the scene nearer and larger as fewer days are shown (1 → 3 → 7 → 30 days)
 * with zero discrete jump, keeping candle + holder + book + ribbon together as one picture.
 */
export function computeLayout(table, W, H, u = 1, remaining = null, foreEdge = null) {
  const count = table.slots.length;
  const laid = table.mode === 'laid';
  const near = laid
    ? 1
    : clamp(table.nearness ?? (1 - Math.log(Math.max(1, count)) / Math.log(30)), 0, 1);
  const nearPow = Math.pow(near, 1.35);

  const tableLeft = 0;
  const tableRight = W;
  const tableW = tableRight - tableLeft;
  const tableY = Math.round(H * ((table.multiMonth ? 0.82 : 0.83) - 0.044 * near));
  const tableThickness = Math.max(12, Math.round((15 + 13 * near) * u));
  const hasBook = Boolean(table.currentBook);
  const holderH = Math.max(5, Math.round((5.5 + 8.5 * near) * u));
  const candleBaseY = tableY - holderH;

  const topClear = Math.max(66, Math.round(H * (0.095 + 0.04 * near)));
  const maxCandleH = Math.max(120, candleBaseY - topClear);
  const flameW = Math.round((21 + 22 * near) * u);

  // Smoothly scale the resting book & unburnt remaining-wax taper with `near`.
  let bookDims = null;
  if (hasBook) {
    const bwMonth = Math.min(Math.max(232, Math.min(375 * u, tableW * 0.255)) * 0.62, 185 * u);
    const bwNear = Math.min(tableW * 0.31, 450 * u);
    const bw = Math.round(laid
      ? Math.min(tableW * 0.29, 360 * u)
      : bwMonth + (bwNear - bwMonth) * near);
    const bh = foreEdge?.pages
      ? restingBookHeight(foreEdge.pages, u * (1 + 0.62 * near))
      : Math.round(clamp((26 + 26 * near) * u, 24, 72 * u));
    const remFrac = remaining ? (remaining.finished ? 0.05 : Math.max(0.14, remaining.remainingFrac)) : 0.55;
    const waxW = Math.round(clamp((30 + 34 * near) * u, 24, 72 * u));
    const waxCapH = Math.min(maxCandleH * (0.9 - 0.08 * near), waxW * (5.2 + 4.2 * (1 - near)));
    const waxH = remaining?.finished
      ? Math.round((14 + 6 * near) * u)
      : Math.round(Math.max((38 + 64 * near) * u, remFrac * waxCapH));
    const gap = Math.round((28 + 22 * near) * u);
    const waxHolderW = Math.round(waxW * (1.46 + 0.44 * near));
    const groupW = bw + gap + Math.max(waxW, waxHolderW);
    bookDims = { bw, bh, remFrac, waxW, waxH, waxMaxH: Math.round(waxCapH), gap, waxHolderW, groupW };
  }

  // Smoothly draw the candles and book into one composed still-life when few days are shown.
  const padL = Math.max(14, Math.round(tableW * 0.015));
  const padR = Math.max(18, Math.round(tableW * 0.02));
  const fullBookZoneW = hasBook ? Math.max(bookDims.groupW + Math.round(24 * u), Math.min(375 * u, tableW * 0.255)) : 0;
  const fullStillGap = hasBook ? Math.max(28, Math.round((34 + 34 * near) * u)) : 0;

  let candleLeft = tableLeft + padL;
  let candleRight = hasBook ? tableRight - fullBookZoneW - fullStillGap : tableRight - padR;
  let bookGroupX = hasBook ? Math.round(tableRight - fullBookZoneW + (fullBookZoneW - bookDims.groupW) * 0.5) : tableRight;

  // Natural candle widths scaled continuously with `near` (substantial pillar when near, clear taper at 30 days).
  const targetMinW = (12 + 70 * nearPow) * u;
  const targetMaxW = (30 + 82 * nearPow) * u;
  const idealStep = count > 0
    ? Math.max(targetMaxW * (1.65 + 0.45 * near), (candleRight - candleLeft) / Math.max(1, count))
    : 0;
  const compactStep = count > 0
    ? Math.min((118 + 86 * near) * u, (candleRight - candleLeft) / Math.max(1, count))
    : 0;
  const step = count > 0 ? idealStep + (compactStep - idealStep) * near : 0;
  const naturalCandlesW = count > 0
    ? (count === 1 ? Math.round(targetMaxW * 2.2) : Math.round(step * count))
    : 0;

  if (hasBook && !laid && count > 0 && near > 0.01) {
    const availW = tableW - padL - padR;
    const desiredSceneW = Math.min(availW, naturalCandlesW + fullStillGap + bookDims.groupW);
    const sceneLeftNear = Math.round(tableLeft + (tableW - desiredSceneW) * 0.5);
    const candlesW = Math.max(Math.round(targetMaxW * 1.45), desiredSceneW - fullStillGap - bookDims.groupW);
    const candleLeftNear = sceneLeftNear;
    const candleRightNear = sceneLeftNear + candlesW;
    const bookXNear = candleRightNear + fullStillGap;

    // Blend smoothly between full-month layout (near=0) and centered still-life (near=1).
    const blend = Math.pow(near, 0.85);
    candleLeft = Math.round(candleLeft + (candleLeftNear - candleLeft) * blend);
    candleRight = Math.round(candleRight + (candleRightNear - candleRight) * blend);
    bookGroupX = Math.round(bookGroupX + (bookXNear - bookGroupX) * blend);
    if (bookGroupX < candleRight + Math.round(24 * u)) {
      bookGroupX = candleRight + Math.round(24 * u);
    }
    if (bookGroupX + bookDims.groupW > tableRight - padR) {
      const shift = (bookGroupX + bookDims.groupW) - (tableRight - padR);
      bookGroupX -= shift;
      candleRight = Math.min(candleRight, bookGroupX - Math.round(24 * u));
      candleLeft = Math.max(tableLeft + padL, candleLeft - shift);
    }
  } else if (!hasBook && !laid && count > 0 && near > 0.01) {
    const blend = Math.pow(near, 0.85);
    const spanNear = Math.min(tableW - padL - padR, Math.max(naturalCandlesW, tableW * 0.36));
    const leftNear = Math.round(tableLeft + (tableW - spanNear) * 0.5);
    candleLeft = Math.round(candleLeft + (leftNear - candleLeft) * blend);
    candleRight = Math.round(candleRight + (leftNear + spanNear - candleRight) * blend);
  }

  const candleSpan = Math.max(96, candleRight - candleLeft);
  const candles = [];
  const empties = [];

  if (count > 0) {
    const slotStep = candleSpan / count;
    const minW = clamp(targetMinW, 9, Math.max(12, slotStep * 0.42));
    const maxW = clamp(targetMaxW, minW + 4, Math.max(minW + 6, slotStep * (count === 1 ? 0.6 : 0.64)));
    for (let i = 0; i < count; i++) {
      const slot = table.slots[i];
      const x = Math.round(candleLeft + (i + 0.5) * slotStep);
      if (!slot.day) {
        empties.push({ slot, x, y: tableY, step: slotStep });
        continue;
      }
      const w = Math.round(minW + slot.widthRatio * (maxW - minW));
      // Keep natural candle aspect ratio when near (never a thin tower!) while honoring real reading duration.
      const aspectCapH = w * (3.25 + 4.35 * (1 - near));
      const maxHHere = Math.min(maxCandleH * (0.94 - 0.14 * near), aspectCapH);
      const minHHere = Math.max(28 * u, Math.min(maxHHere * 0.34, (28 + 56 * nearPow) * u));
      const h = Math.round(clamp(minHHere + slot.heightRatio * (maxHHere - minHHere), minHHere, maxHHere));
      const wickH = Math.max(9, Math.round((11 + 8 * near) * u));
      const holderW = Math.round(Math.min(slotStep * 0.94, w * (1.46 + 0.56 * near)));
      const hasHandle = near > 0.28 && (slot.burning || count <= 3);
      candles.push({
        slot, x, y: candleBaseY, w, h, topY: candleBaseY - h, wickY: candleBaseY - h - wickH,
        holder: { y: tableY, baseY: candleBaseY, h: holderH, w: holderW, hasHandle },
      });
    }
  }

  let book = null;
  if (hasBook && bookDims) {
    const { bw, bh, remFrac, waxW, waxH, waxMaxH, gap, waxHolderW, groupW } = bookDims;
    const gx = laid ? Math.round((W - groupW) * 0.5) : bookGroupX;
    const bookTopY = tableY - bh;
    const waxBaseY = candleBaseY;
    book = {
      x: gx,
      cx: Math.round(gx + groupW * 0.5),
      y: bookTopY,
      w: bw,
      h: bh,
      tableY,
      waxX: Math.round(gx + bw + gap + Math.max(waxW, waxHolderW) * 0.5),
      waxW,
      waxH,
      waxMaxH,
      waxBaseY,
      waxTopY: waxBaseY - waxH,
      waxHolder: { y: tableY, baseY: waxBaseY, h: holderH, w: waxHolderW, hasHandle: false },
      remainingFrac: remFrac,
      finished: Boolean(remaining?.finished),
    };
  }

  return {
    W, H, u, near, flameW,
    tableLeft, tableRight, tableY, tableThickness,
    candleLeft, candleRight, maxCandleH, candles, empties, book,
  };
}

/** Deterministic crooked wick tip for an extinguished candle (or upright wick for today's burning candle). */
function wickTipOf(c, seed) {
  if (c.slot.burning) return { x: c.x, y: c.wickY, mx: c.x, my: (c.topY + c.wickY) / 2, crooked: false };
  const r = dice(seed + 43);
  const lean = (r() < 0.5 ? -1 : 1) * (0.28 + r() * 0.58) * Math.min(9, c.w * 0.38);
  const droop = (c.topY - c.wickY) * (0.12 + r() * 0.22);
  return { x: c.x + lean, y: c.wickY + droop, mx: c.x + lean * 0.35, my: c.wickY - 1, crooked: true };
}

// ---------- Shared organic / architectural drawing helpers ----------
function wobblyLine(ctx, x1, y1, x2, y2, seed, amp = 1.2, steps = 12) {
  const n = drift(seed % 97);
  const dx = x2 - x1, dy = y2 - y1, len = Math.hypot(dx, dy) || 1;
  const nx = -dy / len, ny = dx / len;
  ctx.beginPath();
  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    const off = (n(t * 4.5, seed * 0.17) - 0.5) * 2 * amp * Math.sin(t * Math.PI);
    const px = x1 + dx * t + nx * off, py = y1 + dy * t + ny * off;
    if (i === 0) ctx.moveTo(px, py); else ctx.lineTo(px, py);
  }
  ctx.stroke();
}

/** Legenda wet hand-pressed pen line: variable stroke width along a slightly unsteady path. */
function wetPenStroke(ctx, pts, baseW, u, seed, colour) {
  const n = drift(seed % 67);
  ctx.save();
  ctx.strokeStyle = colour;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  for (let i = 1; i < pts.length; i++) {
    const [x0, y0] = pts[i - 1], [x1, y1] = pts[i];
    ctx.lineWidth = Math.max(0.75, baseW * u * (0.58 + 0.78 * n(i * 0.23, seed * 0.11)));
    ctx.beginPath();
    ctx.moveTo(x0, y0);
    ctx.lineTo(x1, y1);
    ctx.stroke();
  }
  ctx.restore();
}

/** Safe radial glow radius guaranteed to fade to zero BEFORE reaching the heading (y=0) or sides (x=0, W). */
function safeGlowRadius(fx, fy, W, desiredR, u) {
  return Math.max(36 * u, Math.min(desiredR, fx - 12 * u, W - fx - 12 * u, fy - 12 * u));
}

/** Builds an organic burnt-down candle outline (or crisp straight elevation when crisp=true). */
function buildCandleOutline(c, seed, { crisp = false, organicScale = 1 } = {}) {
  const r = dice(seed);
  const x0 = c.x - c.w / 2, x1 = c.x + c.w / 2, yBot = c.y, yTop = c.topY;
  const notches = c.slot.notches || [];
  const burntDown = !c.slot.burning;
  const wobble = crisp ? 0 : Math.min(2.0, c.w * 0.055) * organicScale;
  const tilt = crisp ? 0 : (burntDown ? (r() - 0.5) * Math.min(7.5, c.w * 0.26) * (0.65 + 0.35 * organicScale) : (r() - 0.5) * Math.min(2.4, c.w * 0.08) * organicScale);
  const footFlare = crisp ? 0 : Math.min(4.5, c.w * 0.15) * (burntDown ? 1.15 : 0.7) * organicScale;
  const topPinch = crisp ? 0 : (burntDown ? c.w * (0.06 + r() * 0.05) : c.w * 0.04) * organicScale;

  const left = [];
  const segs = crisp ? 8 : Math.max(10, Math.round(c.h / 10));
  for (let i = 0; i <= segs; i++) {
    const t = i / segs;
    const py = yBot - t * c.h;
    const flare = t < 0.1 ? (1 - t / 0.1) ** 2 * footFlare : 0;
    const pinch = t > 0.75 ? ((t - 0.75) / 0.25) ** 1.4 * topPinch : 0;
    const px = x0 - flare + pinch + Math.sin(t * Math.PI * 2.5 + seed) * wobble * 0.65;
    left.push([px, py + (i === segs ? tilt * 0.5 : 0)]);
  }
  const rim = [];
  const dip = crisp ? Math.min(3, c.w * 0.08) : Math.min(7.5, Math.max(2.4, c.w * (burntDown ? 0.19 : 0.13)));
  const craterBias = 0.4 + r() * 0.2;
  for (let i = 1; i <= 9; i++) {
    const t = i / 10;
    const px = left.at(-1)[0] + ((x1 - topPinch) - left.at(-1)[0]) * t;
    const crater = Math.sin(t * Math.PI) * dip * (crisp ? 0.45 : (1 + 0.25 * Math.cos((t - craterBias) * TAU)));
    const slope = (0.5 - t) * tilt;
    rim.push([px, yTop + crater + slope]);
  }
  const right = [];
  for (let i = segs; i >= 0; i--) {
    const t = i / segs;
    const py = yBot - t * c.h;
    const flare = t < 0.1 ? (1 - t / 0.1) ** 2 * footFlare : 0;
    const pinch = t > 0.75 ? ((t - 0.75) / 0.25) ** 1.4 * topPinch : 0;
    const px = x1 + flare - pinch + Math.cos(t * Math.PI * 2.2 + seed * 1.3) * wobble * 0.65;
    right.push([px, py - (i === segs ? tilt * 0.5 : 0)]);
  }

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

  const dripCount = crisp ? 0 : (c.w >= 13 ? (burntDown ? 2 : 1) + (r() > 0.55 ? 1 : 0) : (r() > 0.4 ? 1 : 0));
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
    if (i === 0) p.moveTo(pts[i][0], pts[i][1]); else p.lineTo(pts[i][0], pts[i][1]);
  }
  p.closePath();
  return p;
}

function collectStreakLinks(run, candles, tableLeft, candleRight, u) {
  const pts = run.members.map(m => candles.find(c => c.slot.date === m.date)).filter(Boolean);
  if (!pts.length) return { pts: [], links: [] };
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
    links.push([tl.x, tl.y, candleRight, tl.y - 10 * u]);
  }
  return { pts, links, tipAt };
}

function drawFourPointStar(ctx, x, y, r) {
  ctx.beginPath();
  ctx.moveTo(x, y - r);
  ctx.lineTo(x + r * 0.28, y - r * 0.28);
  ctx.lineTo(x + r, y);
  ctx.lineTo(x + r * 0.28, y + r * 0.28);
  ctx.lineTo(x, y + r);
  ctx.lineTo(x - r * 0.28, y + r * 0.28);
  ctx.lineTo(x - r, y);
  ctx.lineTo(x - r * 0.28, y - r * 0.28);
  ctx.closePath();
  ctx.fill();
}

// =================================================================================================
// 1. PROOF — Bayer 8x8 halftone risograph press plate (loose arc in week, embers-only in month)
// =================================================================================================
let proofPool = null;
let proofPoolTimer = 0;

function acquireProofPool(GW, GH) {
  clearTimeout(proofPoolTimer);
  proofPoolTimer = setTimeout(() => { proofPool = null; proofPoolTimer = 0; }, 60000);
  const size = GW * GH;
  if (!proofPool) {
    const off = document.createElement('canvas');
    off.width = GW; off.height = GH;
    const og = off.getContext('2d');
    const img = og.createImageData(GW, GH);
    proofPool = {
      gw: GW, gh: GH, cap: size, y0: 1, y1: 0,
      off, og, img, img32: new Uint32Array(img.data.buffer),
      blueBuf: new Float32Array(size), redBuf: new Float32Array(size), waxBuf: new Float32Array(size),
      waxR: new Uint8Array(size), waxG: new Uint8Array(size), waxB: new Uint8Array(size), coreBuf: new Uint8Array(size),
    };
    return proofPool;
  }
  const p = proofPool;
  const sameDims = p.gw === GW && p.gh === GH;
  if (size > p.cap) {
    p.cap = size;
    p.blueBuf = new Float32Array(size); p.redBuf = new Float32Array(size); p.waxBuf = new Float32Array(size);
    p.waxR = new Uint8Array(size); p.waxG = new Uint8Array(size); p.waxB = new Uint8Array(size); p.coreBuf = new Uint8Array(size);
  } else if (p.y0 <= p.y1) {
    const start = sameDims ? p.y0 * GW : 0;
    const end = sameDims ? (p.y1 + 1) * GW : Math.min(p.cap, Math.max(p.gw * p.gh, size));
    p.blueBuf.fill(0, start, end); p.redBuf.fill(0, start, end); p.waxBuf.fill(0, start, end);
    p.waxR.fill(0, start, end); p.waxG.fill(0, start, end); p.waxB.fill(0, start, end); p.coreBuf.fill(0, start, end);
    if (sameDims) p.img32.fill(0, start, end);
  }
  if (!sameDims) {
    p.gw = GW; p.gh = GH;
    p.off.width = GW; p.off.height = GH;
    p.img = p.og.createImageData(GW, GH);
    p.img32 = new Uint32Array(p.img.data.buffer);
  }
  p.y0 = GH; p.y1 = -1;
  return p;
}

function drawProof(ctx, layout, table, pal, bookColorFn, { hoverDate, selectedDate, foreEdge }) {
  const { W, H, u, near = 0, tableLeft, tableRight, tableY, tableThickness, candles, empties, book } = layout;
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  const dotPx = Math.max(2, Math.round(2 * u * dpr));
  const dot = dotPx / dpr;
  const GW = Math.ceil(W * dpr / dotPx), GH = Math.ceil(H * dpr / dotPx);
  const pool = acquireProofPool(GW, GH);
  const { off, og, img, blueBuf, redBuf, waxBuf, waxR, waxG, waxB, coreBuf } = pool;
  const data = img.data;

  let dirtyX0 = GW, dirtyY0 = GH, dirtyX1 = -1, dirtyY1 = -1;
  const setPx = (gx, gy, b, r, w = 0, wCol = null, core = 0) => {
    if (gx < 0 || gx >= GW || gy < 0 || gy >= GH) return;
    if (gx < dirtyX0) dirtyX0 = gx;
    if (gx > dirtyX1) dirtyX1 = gx;
    if (gy < dirtyY0) dirtyY0 = gy;
    if (gy > dirtyY1) dirtyY1 = gy;
    const i = gy * GW + gx;
    if (b > blueBuf[i]) blueBuf[i] = b;
    if (r > redBuf[i]) redBuf[i] = r;
    if (w > waxBuf[i]) {
      waxBuf[i] = w;
      if (wCol) { waxR[i] = wCol[0]; waxG[i] = wCol[1]; waxB[i] = wCol[2]; }
    }
    if (core > coreBuf[i]) coreBuf[i] = core;
  };

  /** Stamps a Bayer-halftone chamberstick saucer / candle holder resting on tableY. */
  const stampProofHolder = (cx, holder, proxLight, focusOn) => {
    if (!holder) return;
    const hcx = cx / dot;
    const hw = Math.max(4, (holder.w * 0.5) / dot);
    const hh = Math.max(2, holder.h / dot);
    const gyBot = Math.floor(holder.y / dot);
    const gyTop = Math.floor((holder.y - holder.h) / dot);
    const holderCol = pal.isDark ? mixRgb(pal.ink, pal.you, 0.28) : mixRgb(pal.you, pal.ink, 0.35);
    const rimCol = pal.isDark ? [232, 224, 208] : pal.ink;
    for (let gy = gyTop - 1; gy <= gyBot; gy++) {
      const vf = clamp((gy - gyTop) / Math.max(1, hh), 0, 1);
      // Curved bowl profile: wide flared lip at top, gently tapered foot on table
      const half = hw * (1 - vf * vf * 0.28);
      const xL = Math.round(hcx - half), xR = Math.round(hcx + half);
      for (let gx = xL; gx <= xR; gx++) {
        const uf = (gx - hcx) / Math.max(1, half);
        const isRim = gy <= gyTop || Math.abs(uf) > 0.86;
        const isFoot = gy >= gyBot - 1;
        const sheen = Math.max(0, Math.cos((uf + 0.32) * Math.PI * 0.85));
        const bVal = isFoot ? 0.86 : (0.52 + (1 - sheen) * 0.38);
        const rVal = focusOn ? 0.72 : proxLight * (isRim ? 0.72 : 0.34 * sheen);
        const wVal = isRim ? (0.48 + 0.42 * sheen) : (0.14 + 0.28 * sheen);
        setPx(gx, gy, bVal, rVal, wVal, isRim ? rimCol : holderCol);
      }
    }
    // Classic curved finger-ring handle on the left of near/featured chamberstick holders
    if (holder.hasHandle && hw >= 8) {
      const rx = Math.max(3.2, Math.min(7.5, hh * 1.15));
      const ry = Math.max(2.6, Math.min(5.5, hh * 0.82));
      const ringCx = hcx - hw - rx * 0.62;
      const ringCy = gyBot - hh * 0.52;
      const steps = 28;
      for (let s = 0; s <= steps; s++) {
        const a = (s / steps) * TAU;
        const px = Math.round(ringCx + Math.cos(a) * rx);
        const py = Math.round(ringCy + Math.sin(a) * ry);
        const topRim = Math.sin(a) < 0 ? 0.72 : 0.28;
        setPx(px, py, 0.78, proxLight * 0.55, topRim, rimCol);
        setPx(px, py + 1, 0.62, proxLight * 0.25, 0.2, holderCol);
      }
    }
  };

  const burning = candles.find(c => c.slot.burning) || null;
  const flameGx = burning ? burning.x / dot : -9999;
  const flameGy = burning ? (burning.wickY - 8 * u) / dot : -9999;
  const lightReach = Math.max(150, Math.round(W * (0.28 + 0.14 * near) / dot));

  if (burning) {
    const fx = burning.x, fy = burning.wickY - 12 * u;
    const bgR = safeGlowRadius(fx, fy, W, Math.min(W * (0.34 + 0.12 * near), H * (0.5 + 0.12 * near)), u);
    const g = ctx.createRadialGradient(fx, fy, 4 * u, fx, fy, bgR);
    g.addColorStop(0, rgbStr(pal.flame, pal.isDark ? 0.17 : 0.085));
    g.addColorStop(0.45, rgbStr(pal.flame, pal.isDark ? 0.055 : 0.025));
    g.addColorStop(0.92, rgbStr(pal.flame, 0));
    g.addColorStop(1, rgbStr(pal.flame, 0));
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, W, H);
  }

  // Table press-bed ledge — ends cleanly above day ticks & book title so words sit on clean ground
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
        setPx(gx, gy, Math.max(0, 0.44 - f * 0.42) * edgeFade, tableWarm * Math.max(0, 0.38 - f * 0.38) * edgeFade);
      }
    }
  }
  for (const e of empties) {
    const gx = Math.round(e.x / dot);
    for (let dx = -1; dx <= 1; dx++) setPx(gx + dx, ty0 - 1, e.slot.isFuture ? 0.15 : 0.34, 0, 0);
  }

  // Streak connection in Proof:
  // - Week view: the graceful loose upward arc from wick to wick!
  // - Month view: lit vermilion embers on consecutive streak wicks, with NO thread at all!
  const isMonth = table.mode === 'month';
  for (const run of table.runs) {
    const { pts, links, tipAt } = collectStreakLinks(run, candles, tableLeft, layout.candleRight, u);
    if (!pts.length) continue;
    for (const c of pts) {
      if (c.slot.burning) continue;
      const tp = tipAt(c);
      const ex = Math.round(tp.x / dot), ey = Math.round(tp.y / dot);
      const rad = run.active ? 3 : 2;
      for (let dy = -rad; dy <= rad; dy++) for (let dx = -rad; dx <= rad; dx++) {
        const d = Math.hypot(dx, dy);
        if (d <= rad + 0.4) setPx(ex + dx, ey + dy, 0, (run.active ? 0.96 : 0.72) * (1 - d / (rad + 1)));
      }
    }
    if (isMonth) continue;
    for (const [ax, ay, bx, by] of links) {
      const x0 = ax / dot, y0 = ay / dot, x1 = bx / dot, y1 = by / dot;
      const dist = Math.hypot(x1 - x0, y1 - y0);
      const lift = clamp(dist * 0.18, 7, 22);
      const bias = Math.abs(y0 - y1) > 16 ? (y0 < y1 ? 0.35 : 0.65) : 0.5;
      const mx = x0 + (x1 - x0) * bias;
      const my = Math.min(y0, y1) - lift;
      const steps = Math.max(20, Math.ceil(dist * 2.2));
      for (let s = 0; s <= steps; s++) {
        const t = s / steps, q = 1 - t;
        const gx = Math.round(q * q * x0 + 2 * q * t * mx + t * t * x1);
        const gy = Math.round(q * q * y0 + 2 * q * t * my + t * t * y1);
        setPx(gx, gy, 0, run.active ? 0.96 : 0.68);
        if (run.active) setPx(gx, gy - 1, 0, 0.32);
      }
    }
  }

  // Candles: per-book cover plate wax + melted craters + wax pools + crooked wicks + raking candlelight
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
    const nHalf = clamp(gh * 0.055, 1.6, 3.8);

    const mainWax = waxInkForBook(c.slot.mainBook, bookColorFn, pal, 'proof');
    const distFromFlame = burning ? Math.hypot(c.x / dot - flameGx, (c.topY / dot - flameGy) * 0.5) : 0;
    const proxLight = burning ? Math.max(0, 1 - distFromFlame / lightReach) ** 1.45 : 0;
    const lightSide = burning && !c.slot.burning ? Math.sign(flameGx - c.x / dot) : -0.4;
    const gloom = pal.isDark && burning && !active && !c.slot.burning
      ? (0.58 + 0.42 * Math.max(0, 1 - distFromFlame / (lightReach * 2.2))) : 1;

    const tiltSlope = burntDown ? (r() - 0.5) * Math.min(4.2, gw * 0.25) : (r() - 0.5) * Math.min(1.6, gw * 0.08);
    const craterDepth = clamp(gw * (burntDown ? 0.28 : 0.22), 2.2, 7.8);
    const topPinchDots = clamp(gw * (0.06 + 0.04 * near), 0.7, 3.6);
    // 1-3 sculpted wax teardrops running down from the melted crater lip (bulbous tips, unmistakable candle!)
    const dripList = [];
    const dripN = gw >= 14 ? 3 : (gw >= 8 ? 2 : 1);
    for (let di = 0; di < dripN; di++) {
      const frac = 0.18 + (di + 0.25 + r() * 0.5) * (0.64 / dripN);
      const dx = Math.round(gx0 + gw * frac);
      const dr = Math.max(0.95, Math.min(2.8, gw * (0.075 + r() * 0.035)));
      const dLen = Math.min(Math.round(gh * (0.3 + 0.14 * near)), Math.round((4.5 + r() * (9 + 13 * near))));
      if (dLen >= 3) dripList.push({ x: dx, r: dr, len: dLen });
    }

    // Physical chamberstick saucer / holder resting on the table beneath the wax
    stampProofHolder(c.x, c.holder, c.slot.burning ? 1 : proxLight, active);

    const poolExtra = burntDown ? clamp(Math.round(gw * 0.28), 1, 4) : 1;
    for (let px = gx0 - poolExtra; px <= gx1 + poolExtra; px++) {
      const f = Math.abs(px - (gx0 + gx1) / 2) / (gw / 2 + poolExtra);
      if (f <= 1) setPx(px, gyBot - 1, (1 - f) * 0.3, (c.slot.burning ? 0.55 : proxLight * 0.45) * (1 - f), (1 - f) * 0.85 * gloom, mainWax);
    }

    const hasMultiSeg = c.slot.segments.length > 1;
    const maxWiden = Math.min(2, poolExtra);
    const colStart = gx0 - maxWiden, colCount = (gx1 + maxWiden) - colStart + 1;
    const colTop = new Float64Array(colCount);
    const colLit = new Float64Array(colCount);
    const colFace = new Float64Array(colCount);
    const colU = new Float64Array(colCount);
    const litPeak = lightSide > 0 ? 0.72 : 0.28;
    const isBurningOther = burning && !c.slot.burning;
    for (let k = 0; k < colCount; k++) {
      const gx = colStart + k;
      const uFrac = clamp((gx - gx0) / gw, 0, 1);
      colU[k] = uFrac;
      colTop[k] = gyTop + Math.sin(uFrac * Math.PI) * craterDepth + (0.5 - uFrac) * tiltSlope;
      const cyl = Math.cos((uFrac - litPeak) * Math.PI * 0.92);
      colLit[k] = clamp(0.22 + 0.74 * Math.max(0, cyl), 0.08, 1);
      colFace[k] = isBurningOther
        ? (lightSide > 0 ? Math.max(0, (uFrac - 0.35) / 0.65) : Math.max(0, (0.65 - uFrac) / 0.65)) : 0;
    }
    const isDark = pal.isDark;
    const activeBoost = active ? 0.18 : 0;
    const activeMul = active ? 1.0 : 0.88;
    const topGlowDenom = Math.max(14, gh * 0.42);
    const gyLo = Math.max(0, gyTop), gyHi = Math.min(GH - 1, gyBot);
    for (let gy = gyLo; gy <= gyHi; gy++) {
      const vFrac = 1 - (gy - gyTop) / gh;
      const footWiden = vFrac < 0.08 ? Math.round((1 - vFrac / 0.08) * maxWiden) : 0;
      const shoulderIn = vFrac > 0.76 ? Math.round(((vFrac - 0.76) / 0.24) ** 1.35 * topPinchDots) : 0;
      let cutRight = 0;
      for (const nt of notches) {
        const ny = gyBot - nt.at * gh;
        const dist = Math.abs(gy - ny);
        if (dist < nHalf) cutRight = Math.max(cutRight, (1 - dist / nHalf) * nDepth);
      }
      const seg = hasMultiSeg ? c.slot.segments.find(s => vFrac >= s.startFrac && vFrac <= s.endFrac + 0.001) : null;
      const segWax = seg && seg.book !== c.slot.mainBook
        ? waxInkForBook(seg.book, bookColorFn, pal, 'proof') : mainWax;
      const swR = segWax[0], swG = segWax[1], swB = segWax[2];
      const verticalShade = 0.84 + 0.16 * vFrac;
      const topGlow = c.slot.burning ? Math.max(0, 1 - (gy - gyTop) / topGlowDenom) : 0;
      const rakingScale = proxLight * (0.45 + 0.55 * vFrac) * 0.85;
      const rowStart = Math.max(0, gx0 - footWiden + shoulderIn);
      const rowEnd = Math.min(GW - 1, gx1 + footWiden - shoulderIn - Math.round(cutRight));
      if (rowStart <= rowEnd) {
        if (gy < dirtyY0) dirtyY0 = gy;
        if (gy > dirtyY1) dirtyY1 = gy;
        if (rowStart < dirtyX0) dirtyX0 = rowStart;
        if (rowEnd > dirtyX1) dirtyX1 = rowEnd;
        const rowOff = gy * GW;
        for (let gx = rowStart; gx <= rowEnd; gx++) {
          const k = gx - colStart;
          const localTop = colTop[k];
          if (gy < localTop) continue;
          const lit = colLit[k];
          const rimBright = (gy - localTop) < 2.2 ? (c.slot.burning ? 0.34 : 0.18) : 0;
          const rakingWarm = rakingScale * colFace[k];
          const idx = rowOff + gx;
          let bv, rv, wv;
          if (isDark) {
            bv = (1 - lit) * 0.62 * gloom + activeBoost;
            rv = Math.max(topGlow * 0.78 * (0.35 + 0.65 * lit), rakingWarm);
            wv = (lit * verticalShade * activeMul + rimBright) * gloom;
          } else {
            bv = colU[k] > 0.78 ? 0.52 : 0.08;
            rv = Math.max(topGlow * 0.74, rakingWarm * 0.8);
            wv = (0.35 + (1 - lit * 0.7) * 0.62) * activeMul;
          }
          if (bv > blueBuf[idx]) blueBuf[idx] = bv;
          if (rv > redBuf[idx]) redBuf[idx] = rv;
          if (wv > waxBuf[idx]) {
            waxBuf[idx] = wv;
            waxR[idx] = swR; waxG[idx] = swG; waxB[idx] = swB;
          }
        }
      }
      if (cutRight > 1.2) setPx(gx1 - Math.round(cutRight) + 1, gy, 0, 0.92);
    }

    // Stamp sculpted bulbous wax teardrops running down from the melted crater lip
    const dripHi = pal.isDark ? mixRgb(mainWax, [255, 246, 224], 0.45) : mixRgb(mainWax, [255, 252, 244], 0.38);
    for (const dr of dripList) {
      const topAt = gyTop + Math.sin(clamp((dr.x - gx0) / gw, 0, 1) * Math.PI) * craterDepth;
      const yEnd = Math.min(gyBot - 2, Math.round(topAt + dr.len));
      for (let py = Math.round(topAt); py <= yEnd; py++) {
        const tf = (py - topAt) / Math.max(1, yEnd - topAt);
        const rad = dr.r * (tf > 0.72 ? 1.18 - (tf - 0.72) * 1.4 : 0.78 + 0.22 * tf);
        for (let dx = -Math.ceil(rad); dx <= Math.ceil(rad); dx++) {
          if (Math.abs(dx) > rad) continue;
          const isBulbEdge = dx >= Math.floor(rad);
          setPx(dr.x + dx, py, isBulbEdge ? 0.62 * gloom : 0.08, c.slot.burning ? Math.max(0, 0.52 - tf * 0.42) : proxLight * 0.3, (isBulbEdge ? 0.45 : 0.96) * gloom, dripHi);
        }
      }
    }

    const tip = wickTipOf(c, seed);
    const wx0 = c.x / dot, wy0 = (c.topY + craterDepth * dot * 0.55) / dot, wx1 = tip.x / dot, wy1 = tip.y / dot;
    const wSteps = Math.max(5, Math.ceil(Math.hypot(wx1 - wx0, wy1 - wy0) * 2.2));
    const thickWick = near > 0.45;
    for (let s = 0; s <= wSteps; s++) {
      const t = s / wSteps;
      const wgx = Math.round(wx0 + (wx1 - wx0) * t * t);
      const wgy = Math.round(wy0 + (wy1 - wy0) * t);
      setPx(wgx, wgy, pal.isDark ? 0.32 : 0.92, (c.slot.burning || c.slot.ember) && t > 0.6 ? 0.92 : 0, 0.96, pal.ink);
      if (thickWick) setPx(wgx + 1, wgy, pal.isDark ? 0.45 : 0.72, 0, 0.65, pal.ink);
    }
    if (tip.crooked) setPx(Math.round(wx1), Math.round(wy1), 0.92, 0, 0.95, pal.ink);

    if (c.slot.burning) {
      const fx = Math.round(c.x / dot), fy = Math.round(c.wickY / dot) - Math.max(6, Math.round((9 + 6 * near) * u / dot));
      const fR = Math.max(16, Math.round((32 + 26 * near) * u / dot));
      const fR2 = fR * fR;
      const wickRow = Math.round(c.wickY / dot) - 1;
      const fyDenom = Math.max(7, fR * 0.5);
      const ringScale = Math.PI / Math.max(2.2, 3.2 * u / dot);
      const fGy0 = Math.max(0, fy - fR), fGy1 = Math.min(GH - 1, fy + fR);
      const fGx0 = Math.max(0, fx - fR), fGx1 = Math.min(GW - 1, fx + fR);
      if (fGy0 <= fGy1 && fGx0 <= fGx1) {
        if (fGy0 < dirtyY0) dirtyY0 = fGy0;
        if (fGy1 > dirtyY1) dirtyY1 = fGy1;
        if (fGx0 < dirtyX0) dirtyX0 = fGx0;
        if (fGx1 > dirtyX1) dirtyX1 = fGx1;
      }
      for (let gy = fGy0; gy <= fGy1; gy++) {
        const dy = gy - fy, dy2 = dy * dy;
        const fyRel = (gy - wickRow) / fyDenom;
        const tearW = fyRel <= 0 && fyRel >= -1.15
          ? Math.sin(Math.max(0, -fyRel / 1.15) * Math.PI) * Math.max(2.8, fR * 0.22) * (1 + fyRel * 0.35) : 0;
        const innerY = fyRel > -0.65 && fyRel < -0.15;
        const innerW = tearW * 0.38;
        const rowOff = gy * GW;
        for (let gx = fGx0; gx <= fGx1; gx++) {
          const dx = gx - fx, d2 = dx * dx + dy2;
          if (d2 > fR2) continue;
          const idx = rowOff + gx;
          if (tearW > 0 && Math.abs(dx) <= tearW) {
            const inner = innerY && Math.abs(dx) < innerW;
            const rv = inner ? 0.3 : 0.98;
            if (rv > redBuf[idx]) redBuf[idx] = rv;
            if (inner) coreBuf[idx] = 1;
          } else {
            const d = Math.sqrt(d2);
            const ring = 0.5 + 0.5 * Math.cos(d * ringScale);
            const fade = Math.max(0, 1 - d / fR) ** 1.45;
            const rv = ring * fade * 0.78;
            if (rv > redBuf[idx]) redBuf[idx] = rv;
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

  // Unburnt wax column + quiet saucer in Bayer halftone
  if (book) {
    const bookProx = burning ? clamp(1 - Math.abs(book.waxX - burning.x) / Math.max(240 * u, W * 0.55), 0, 1) : 0;
    stampProofHolder(book.waxX, book.waxHolder, bookProx * 0.55, false);
    const bookWax = waxInkForBook(table.currentBook.id, bookColorFn, pal, 'proof');
    const ux0 = Math.floor((book.waxX - book.waxW / 2) / dot);
    const ux1 = Math.ceil((book.waxX + book.waxW / 2) / dot);
    const uyTop = Math.floor(book.waxTopY / dot), uyBot = Math.floor(book.waxBaseY / dot);
    const uw = Math.max(3, ux1 - ux0);
    for (let gy = uyTop; gy <= uyBot; gy++) {
      const topCone = gy - uyTop < 3 ? (3 - (gy - uyTop)) * 0.1 : 0;
      for (let gx = ux0; gx <= ux1; gx++) {
        const uFrac = (gx - ux0) / uw;
        if (uFrac < topCone || uFrac > 1 - topCone) continue;
        const border = gx === ux0 || gx === ux1 || gy === uyTop;
        const cyl = Math.cos((uFrac - 0.34) * Math.PI * 0.92);
        const lit = Math.max(0.08, 0.18 + 0.56 * Math.max(0, cyl));
        if (pal.isDark) setPx(gx, gy, border ? 0.65 : 0.16 + (1 - lit) * 0.44, 0, border ? 0.42 : lit * 0.46, bookWax);
        else setPx(gx, gy, border ? 0.72 : 0.1 + (1 - lit) * 0.4, 0, border ? 0.4 : lit * 0.3, bookWax);
      }
      if ((uyBot - gy) > 2 && (uyBot - gy) % Math.max(5, Math.round(16 * u / dot)) === 0 && gy > uyTop + 2) {
        setPx(ux1 - 1, gy, 0.85, 0, 0.6, pal.ink);
        setPx(ux1 - 2, gy, 0.68, 0, 0.45, pal.ink);
      }
    }
    const uwx = Math.round(book.waxX / dot);
    for (let gy = uyTop - Math.max(3, Math.round(6 * u / dot)); gy < uyTop; gy++) setPx(uwx, gy, 0.8, 0, 0.75, pal.ink);
  }

  pool.y0 = dirtyY0; pool.y1 = dirtyY1;
  const blueR = pal.you[0], blueG = pal.you[1], blueB = pal.you[2];
  const redR = pal.flame[0], redG = pal.flame[1], redB = pal.flame[2];
  const coreR = pal.flameCore[0], coreG = pal.flameCore[1], coreB = pal.flameCore[2];
  const warmR = pal.warmLight[0], warmG = pal.warmLight[1], warmB = pal.warmLight[2];
  for (let gy = dirtyY0; gy <= dirtyY1; gy++) {
    const rowOff = gy * GW;
    const rRow = ((gy + 3) & 7) * 8;
    const wRow = ((gy + 5) & 7) * 8;
    const bRow = (gy & 7) * 8;
    for (let gx = dirtyX0; gx <= dirtyX1; gx++) {
      const idx = rowOff + gx;
      const b = blueBuf[idx], r = redBuf[idx], w = waxBuf[idx], cr = coreBuf[idx];
      if (!b && !r && !w && !cr) continue;
      const p = idx * 4;
      if (cr) {
        data[p] = coreR; data[p + 1] = coreG; data[p + 2] = coreB; data[p + 3] = 255;
        continue;
      }
      const isR = r > (r >= 0.95 ? -1 : B8[rRow + ((gx + 5) & 7)]);
      const isW = w > B8[wRow + ((gx + 2) & 7)];
      const isB = b > B8[bRow + (gx & 7)];
      if (!isR && !isW && !isB) continue;
      if (isR && isW) {
        const wr = waxR[idx], wg = waxG[idx], wb = waxB[idx];
        data[p] = wr + (warmR - wr) * 0.68;
        data[p + 1] = wg + (warmG - wg) * 0.68;
        data[p + 2] = wb + (warmB - wb) * 0.68;
      } else if (isR) {
        data[p] = redR; data[p + 1] = redG; data[p + 2] = redB;
      } else if (isW) {
        data[p] = waxR[idx]; data[p + 1] = waxG[idx]; data[p + 2] = waxB[idx];
      } else {
        data[p] = blueR; data[p + 1] = blueG; data[p + 2] = blueB;
      }
      data[p + 3] = 255;
    }
  }
  og.putImageData(img, 0, 0);

  ctx.save();
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.imageSmoothingEnabled = false;
  ctx.drawImage(off, 0, 0, GW * dotPx, GH * dotPx);
  ctx.restore();

  if (book) {
    const bookDist = burning ? Math.hypot((book.x + book.w * 0.25) - burning.x, (book.y - burning.wickY) * 0.5) : Infinity;
    const flameLight = burning
      ? { x: burning.x, y: burning.wickY, strength: clamp(1 - bookDist / Math.max(360 * u, W * 0.52), 0.14 * near, 1), color: pal.warmLight }
      : null;
    paintRestingBook(ctx, foreEdge, book, { themeId: 'proof', pal, bookColorStr: bookColorFn(table.currentBook.id), u, flameLight, near });
  }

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

// =================================================================================================
// 2. ZWISCHENRAUM — ONLY light and its afterglow (gelatin-silver darkroom photogram & chinagraph red)
// =================================================================================================
function drawZwischenraum(ctx, layout, table, pal, bookColorFn, { hoverDate, selectedDate, foreEdge }) {
  const { W, H, u, near = 0, tableLeft, tableRight, tableY, candles, empties, book } = layout;
  const burning = candles.find(c => c.slot.burning) || null;
  const night = pal.night;
  const silver = night ? [216, 212, 202] : [242, 236, 222];
  const warmSilver = night ? [238, 192, 154] : [250, 228, 198];
  const red = pal.flame; // chinagraph red / darkroom safelight
  const lightReach = Math.max((320 + 180 * near) * u, W * (0.42 + 0.14 * near));

  // Rim-lit gelatin-silver photogram chamberstick saucer resting on the horizon line.
  function drawZwischenHolder(cx, holder, glow, isFocus) {
    if (!holder) return;
    const hw = holder.w * 0.5;
    const hh = Math.max(3, holder.h);
    const yRim = holder.baseY;
    const yBot = holder.y;
    const rimCol = mixRgb(silver, warmSilver, clamp(glow * 0.85, 0, 1));
    ctx.save();
    // Dark dish silhouette resting on the silver horizon line
    ctx.fillStyle = 'rgba(10,10,9,0.92)';
    ctx.beginPath();
    ctx.moveTo(cx - hw, yRim);
    ctx.quadraticCurveTo(cx - hw * 0.78, yBot + 0.5, cx - hw * 0.42, yBot);
    ctx.lineTo(cx + hw * 0.42, yBot);
    ctx.quadraticCurveTo(cx + hw * 0.78, yBot + 0.5, cx + hw, yRim);
    ctx.closePath();
    ctx.fill();
    // Concave silver-gelatin photogram rim gleam
    const dishGrad = ctx.createLinearGradient(cx - hw, 0, cx + hw, 0);
    dishGrad.addColorStop(0, rgbStr(silver, 0.22 + 0.24 * glow));
    dishGrad.addColorStop(0.28, rgbStr(rimCol, 0.55 + 0.36 * glow));
    dishGrad.addColorStop(0.5, rgbStr([255, 250, 240], 0.35 + 0.5 * glow));
    dishGrad.addColorStop(0.72, rgbStr(rimCol, 0.48 + 0.34 * glow));
    dishGrad.addColorStop(1, rgbStr(silver, 0.18 + 0.2 * glow));
    ctx.strokeStyle = isFocus ? rgbStr(red, 0.92) : dishGrad;
    ctx.lineWidth = Math.max(1.0, (1.1 + 0.55 * near) * u);
    ctx.beginPath();
    ctx.moveTo(cx - hw, yRim);
    ctx.quadraticCurveTo(cx, yRim + hh * 0.52, cx + hw, yRim);
    ctx.stroke();
    // Foot highlight arc where the saucer meets the darkroom table
    ctx.strokeStyle = rgbStr(rimCol, 0.22 + 0.34 * glow);
    ctx.lineWidth = Math.max(0.8, 0.95 * u);
    ctx.beginPath();
    ctx.moveTo(cx - hw * 0.62, yBot - 0.5);
    ctx.lineTo(cx + hw * 0.62, yBot - 0.5);
    ctx.stroke();
    // Slender rim-lit finger-ring handle when near
    if (holder.hasHandle && hh >= 5) {
      const rx = Math.max(4.5 * u, hh * 0.85);
      const ry = Math.max(3.5 * u, hh * 0.66);
      const hcx = cx + hw + rx * 0.68;
      const hcy = yRim + hh * 0.18;
      ctx.strokeStyle = rgbStr(rimCol, 0.42 + 0.44 * glow);
      ctx.lineWidth = Math.max(1.2, 1.55 * u);
      ctx.beginPath();
      ctx.ellipse(hcx, hcy, rx, ry, -0.14, -Math.PI * 0.85, Math.PI * 0.78);
      ctx.stroke();
    }
    ctx.restore();
  }

  ctx.save();

  // 0. Darkroom atmospheric exposure field — fades cleanly to 0 before heading & sides!
  if (burning) {
    const fx = burning.x, fy = burning.wickY - 12 * u;
    const rad = safeGlowRadius(fx, fy, W, Math.max((250 + 130 * near) * u, W * (0.34 + 0.1 * near)), u);
    const halo = ctx.createRadialGradient(fx, fy, 4 * u, fx, fy, rad);
    if (night) {
      halo.addColorStop(0, rgbStr(red, 0.4));
      halo.addColorStop(0.28, rgbStr(red, 0.18));
      halo.addColorStop(0.62, rgbStr(warmSilver, 0.055));
      halo.addColorStop(0.94, 'rgba(0,0,0,0)');
      halo.addColorStop(1, 'rgba(0,0,0,0)');
    } else {
      halo.addColorStop(0, rgbStr(warmSilver, 0.38));
      halo.addColorStop(0.22, rgbStr(red, 0.16));
      halo.addColorStop(0.58, rgbStr(silver, 0.07));
      halo.addColorStop(0.94, 'rgba(0,0,0,0)');
      halo.addColorStop(1, 'rgba(0,0,0,0)');
    }
    ctx.fillStyle = halo;
    ctx.fillRect(0, 0, W, tableY + 28 * u);

    // Subtle concentric photographic halation rings around today's burning flame
    const ringScale = 1 + 0.28 * near;
    for (const [rr, alpha] of [[24, 0.24], [44, 0.15], [74, 0.08], [116, 0.04]]) {
      ctx.strokeStyle = rgbStr(night ? red : warmSilver, alpha);
      ctx.lineWidth = Math.max(0.8, 1.1 * u);
      ctx.beginPath();
      ctx.arc(fx, fy, rr * ringScale * u, 0, TAU);
      ctx.stroke();
    }
  }

  // 1. Long-exposure chinagraph-red light-trail streak (pure soft luminous motion blur between wicks!)
  for (const run of table.runs) {
    const { links } = collectStreakLinks(run, candles, tableLeft, layout.candleRight, u);
    for (const [x0, y0, x1, y1] of links) {
      const dist = Math.hypot(x1 - x0, y1 - y0);
      const lift = clamp(dist * 0.16, 10 * u, 26 * u);
      const mx = (x0 + x1) / 2, my = Math.min(y0, y1) - lift;
      for (const [lw, a] of [[14, 0.06], [7, 0.14], [2.4, run.active ? 0.52 : 0.26], [1.0, run.active ? 0.92 : 0.48]]) {
        ctx.strokeStyle = rgbStr(red, a);
        ctx.lineWidth = lw * u;
        ctx.lineCap = 'round';
        ctx.beginPath();
        ctx.moveTo(x0, y0);
        ctx.quadraticCurveTo(mx, my, x1, y1);
        ctx.stroke();
      }
    }
  }

  // 2. Candles as sculpted gelatin-silver darkroom photograms (melted craters, wax teardrops, rim-lit saucers!)
  for (const c of candles) {
    const seed = seedOf(c.slot.date + ':' + (c.slot.mainBook || ''));
    const r = dice(seed);
    const outline = buildCandleOutline(c, seed, { crisp: false, organicScale: 0.94 });
    const colPath = pathFromPoints(outline.points);
    const isFocus = c.slot.date === hoverDate || c.slot.date === selectedDate;
    const distF = burning ? Math.hypot(c.x - burning.x, (c.topY - burning.wickY) * 0.4) : 0;
    const prox = burning ? Math.max(0, 1 - distF / lightReach) ** 1.35 : 0;
    const lightSide = burning && !c.slot.burning ? Math.sign(burning.x - c.x) : 0;
    const fade = c.slot.burning ? 1 : (isFocus ? 0.96 : (0.48 + 0.5 * Math.max(0, 1 - distF / (lightReach * 1.9))));
    const tint = mixRgb(silver, parseRgb(bookColorFn(c.slot.mainBook), silver), 0.16);
    const x0 = c.x - c.w / 2, x1 = c.x + c.w / 2;

    // Lingering vertical afterglow plume rising softly above every extinguished candle!
    if (!c.slot.burning) {
      const plumeH = Math.min(c.topY - 24 * u, (48 + r() * 44) * u);
      if (plumeH > 12) {
        const pg = ctx.createLinearGradient(0, c.topY, 0, c.topY - plumeH);
        const pCol = c.slot.ember || isFocus ? red : silver;
        pg.addColorStop(0, rgbStr(pCol, (c.slot.ember ? 0.36 : 0.18) * fade));
        pg.addColorStop(0.45, rgbStr(pCol, (c.slot.ember ? 0.12 : 0.06) * fade));
        pg.addColorStop(1, rgbStr(pCol, 0));
        ctx.fillStyle = pg;
        ctx.beginPath();
        ctx.moveTo(x0 + c.w * 0.18, c.topY);
        ctx.quadraticCurveTo(c.x - c.w * 0.14, c.topY - plumeH * 0.5, c.x, c.topY - plumeH);
        ctx.quadraticCurveTo(c.x + c.w * 0.14, c.topY - plumeH * 0.5, x1 - c.w * 0.18, c.topY);
        ctx.closePath();
        ctx.fill();
      }
    }

    // Soft outer luminous aura hugging the wax body
    const aura = ctx.createRadialGradient(c.x, c.topY + c.h * 0.28, 2, c.x, c.topY + c.h * 0.4, Math.max(c.w * 1.45, c.h * 0.5));
    aura.addColorStop(0, rgbStr(c.slot.burning ? warmSilver : tint, (c.slot.burning ? 0.26 : 0.12 * fade)));
    aura.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = aura;
    ctx.fillRect(x0 - c.w, c.topY - c.w * 0.6, c.w * 3, c.h + c.w * 0.6);

    // Physical rim-lit saucer dish beneath the wax (keep silver-gold gleam unless actively hovered)
    drawZwischenHolder(c.x, c.holder, c.slot.burning ? 1 : prox, c.slot.date === hoverDate);

    // Pure raking-light sculpted wax body: luminous cylindrical rim + translucent crown glow
    const hg = ctx.createLinearGradient(x0, 0, x1, 0);
    if (c.slot.burning) {
      hg.addColorStop(0, rgbStr(tint, 0.24));
      hg.addColorStop(0.22, rgbStr(warmSilver, 0.74));
      hg.addColorStop(0.48, rgbStr([255, 250, 240], 0.94));
      hg.addColorStop(0.76, rgbStr(warmSilver, 0.68));
      hg.addColorStop(1, rgbStr(tint, 0.2));
    } else if (lightSide > 0) {
      hg.addColorStop(0, rgbStr(tint, 0.08 * fade));
      hg.addColorStop(0.45, rgbStr(tint, 0.32 * fade));
      hg.addColorStop(0.82, rgbStr(mixRgb(tint, warmSilver, prox * 0.55), 0.78 * fade));
      hg.addColorStop(0.95, rgbStr(mixRgb([255, 250, 242], red, prox * 0.24), 0.94 * fade));
      hg.addColorStop(1, rgbStr(tint, 0.22 * fade));
    } else {
      hg.addColorStop(0, rgbStr(tint, 0.22 * fade));
      hg.addColorStop(0.08, rgbStr(mixRgb([255, 250, 242], red, prox * 0.24), 0.92 * fade));
      hg.addColorStop(0.22, rgbStr(mixRgb(tint, warmSilver, prox * 0.55), 0.74 * fade));
      hg.addColorStop(0.58, rgbStr(tint, 0.28 * fade));
      hg.addColorStop(1, rgbStr(tint, 0.08 * fade));
    }
    ctx.save();
    ctx.clip(colPath);

    ctx.fillStyle = hg;
    ctx.fillRect(x0 - 4, c.topY - 4, c.w + 8, c.h + 8);

    // Translucent warm crown glow inside the top of the wax (unmistakably wax, never a bar!)
    const vg = ctx.createLinearGradient(0, c.topY, 0, c.y);
    vg.addColorStop(0, rgbStr(c.slot.burning ? pal.flameCore : warmSilver, c.slot.burning ? 0.64 : 0.26 * fade));
    vg.addColorStop(0.18, rgbStr(c.slot.burning ? red : warmSilver, c.slot.burning ? 0.24 : 0.08 * fade));
    vg.addColorStop(0.42, 'rgba(0,0,0,0)');
    vg.addColorStop(1, 'rgba(0,0,0,0.48)');
    ctx.fillStyle = vg;
    ctx.fillRect(x0 - 4, c.topY - 4, c.w + 8, c.h + 8);

    // Sculpted luminous wax teardrops clinging from the melted crater rim!
    for (const d of outline.drips) {
      // Soft dark groove behind the drip so it stands out in relief
      ctx.fillStyle = 'rgba(8,8,7,0.44)';
      ctx.beginPath();
      ctx.moveTo(d.x - d.w * 0.45 + 1.2, d.y + 1);
      ctx.lineTo(d.x - d.w * 0.34 + 1.2, d.y + d.h - d.w * 0.45 + 1);
      ctx.arc(d.x + 1.2, d.y + d.h - d.w * 0.45 + 1, d.w * 0.52, Math.PI, 0, true);
      ctx.lineTo(d.x + d.w * 0.45 + 1.2, d.y + 1);
      ctx.closePath();
      ctx.fill();
      // Luminous translucent silver-wax teardrop catching raking light
      const dg = ctx.createLinearGradient(d.x - d.w * 0.5, d.y, d.x + d.w * 0.5, d.y + d.h);
      dg.addColorStop(0, rgbStr(c.slot.burning ? pal.flameCore : warmSilver, (c.slot.burning ? 0.9 : 0.62) * fade));
      dg.addColorStop(0.7, rgbStr(silver, (c.slot.burning ? 0.8 : 0.56) * fade));
      dg.addColorStop(1, rgbStr([255, 252, 244], (c.slot.burning ? 0.96 : 0.74) * fade));
      ctx.fillStyle = dg;
      ctx.beginPath();
      ctx.moveTo(d.x - d.w * 0.48, d.y);
      ctx.lineTo(d.x - d.w * 0.36, d.y + d.h - d.w * 0.5);
      ctx.arc(d.x, d.y + d.h - d.w * 0.5, d.w * 0.52, Math.PI, 0, true);
      ctx.lineTo(d.x + d.w * 0.48, d.y);
      ctx.closePath();
      ctx.fill();
    }

    // Subtle gelatin-silver film grain inside the illuminated wax
    ctx.fillStyle = rgbStr(silver, 0.12 * fade);
    const grainN = Math.min(90, Math.round(c.w * c.h / 45));
    for (let k = 0; k < grainN; k++) {
      ctx.fillRect(x0 + r() * c.w, c.topY + r() * c.h, 1.2 * u, 1.2 * u);
    }

    // Pause notches: dark horizontal exposure interruptions + crisp chinagraph red grease-pencil tick
    for (const nt of c.slot.notches) {
      const ny = c.y - nt.at * c.h;
      if (ny <= c.topY + 6 || ny >= c.y - 6) continue;
      ctx.fillStyle = 'rgba(8,8,7,0.88)';
      ctx.fillRect(x0 - 2, ny - 2 * u, c.w + 4, 4 * u);
    }
    ctx.restore();

    // Glowing molten wax crater rim (elliptical recessed cup at the top!)
    const dip = Math.min(9 * u, Math.max(3.5 * u, c.w * 0.2));
    ctx.fillStyle = rgbStr(c.slot.burning ? pal.flameCore : warmSilver, c.slot.burning ? 0.38 : 0.14 * fade);
    ctx.beginPath();
    ctx.ellipse(c.x, c.topY + dip * 0.42, c.w * 0.42, dip * 0.44, 0, 0, TAU);
    ctx.fill();
    ctx.strokeStyle = rgbStr(c.slot.burning ? pal.flameCore : warmSilver, (c.slot.burning ? 0.94 : 0.56 * fade));
    ctx.lineWidth = Math.max(1.1, (1.25 + 0.4 * near) * u);
    ctx.beginPath();
    ctx.moveTo(x0 + c.w * 0.08, c.topY + 2);
    ctx.quadraticCurveTo(c.x, c.topY + dip, x1 - c.w * 0.08, c.topY + 2);
    ctx.stroke();

    for (const nt of c.slot.notches) {
      const ny = c.y - nt.at * c.h;
      if (ny <= c.topY + 6 || ny >= c.y - 6) continue;
      ctx.strokeStyle = rgbStr(red, 0.92);
      ctx.lineWidth = Math.max(1.3, 1.5 * u);
      ctx.beginPath();
      ctx.moveTo(x1 - Math.min(9 * u, c.w * 0.28), ny);
      ctx.lineTo(x1 + 5 * u, ny);
      ctx.stroke();
    }

    // Braided dark wick with glowing ember or burning flame halo
    const tip = wickTipOf(c, seed);
    ctx.strokeStyle = rgbStr(c.slot.burning ? [24, 18, 16] : silver, c.slot.burning ? 0.9 : 0.58 * fade);
    ctx.lineWidth = Math.max(1.1, (1.2 + 0.7 * near) * u);
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(c.x, c.topY + dip * 0.55);
    ctx.quadraticCurveTo(tip.mx, tip.my, tip.x, tip.y);
    ctx.stroke();
    if (tip.crooked) {
      ctx.fillStyle = rgbStr(c.slot.ember ? red : silver, 0.85 * fade);
      ctx.beginPath(); ctx.arc(tip.x, tip.y, Math.max(1.2, (1.2 + 0.6 * near) * u), 0, TAU); ctx.fill();
    }

    if (c.slot.burning) {
      const fgR = (42 + 22 * near) * u;
      const fg = ctx.createRadialGradient(c.x, c.wickY - 12 * u, 1, c.x, c.wickY - 12 * u, fgR);
      fg.addColorStop(0, rgbStr(pal.flameCore, 0.96));
      fg.addColorStop(0.28, rgbStr(red, 0.68));
      fg.addColorStop(0.65, rgbStr(red, 0.18));
      fg.addColorStop(1, 'rgba(0,0,0,0)');
      ctx.fillStyle = fg;
      ctx.beginPath(); ctx.arc(c.x, c.wickY - 12 * u, fgR, 0, TAU); ctx.fill();
    } else if (c.slot.ember) {
      const eg = ctx.createRadialGradient(tip.x, tip.y, 0.5, tip.x, tip.y, 10 * u);
      eg.addColorStop(0, rgbStr(pal.flameCore, 0.95));
      eg.addColorStop(0.35, rgbStr(red, 0.78));
      eg.addColorStop(1, 'rgba(0,0,0,0)');
      ctx.fillStyle = eg;
      ctx.beginPath(); ctx.arc(tip.x, tip.y, 10 * u, 0, TAU); ctx.fill();
    }

    // Soft inverted mirror-afterglow reflection directly beneath the razor-thin horizon line!
    const refH = Math.min((18 + 10 * near) * u, c.h * 0.18);
    const rg = ctx.createLinearGradient(0, tableY + 1, 0, tableY + refH);
    rg.addColorStop(0, rgbStr(c.slot.burning ? red : tint, (c.slot.burning ? 0.46 : 0.22 * fade)));
    rg.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = rg;
    ctx.fillRect(x0 + 2, tableY + 1, c.w - 4, refH);

    if (isFocus) {
      ctx.strokeStyle = rgbStr(red, 0.95);
      ctx.lineWidth = Math.max(1.6, 1.8 * u);
      ctx.beginPath();
      ctx.moveTo(x0 - 4, tableY + 3 * u);
      ctx.lineTo(x1 + 4, tableY + 3 * u);
      ctx.stroke();
    }
  }

  // 3. Razor-thin silver horizon line + darkroom tabletop plane catching the pool of light
  const tablePlaneH = Math.round((12 + 12 * near) * u);
  const planeGrad = ctx.createLinearGradient(0, tableY, 0, tableY + tablePlaneH);
  planeGrad.addColorStop(0, rgbStr(warmSilver, burning ? (0.06 + 0.05 * near) : 0.04));
  planeGrad.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.fillStyle = planeGrad;
  ctx.fillRect(tableLeft, tableY, tableRight - tableLeft, tablePlaneH);

  const horizon = ctx.createLinearGradient(tableLeft, 0, tableRight, 0);
  horizon.addColorStop(0, rgbStr(silver, 0.08));
  if (burning) {
    const fFrac = clamp((burning.x - tableLeft) / Math.max(1, tableRight - tableLeft), 0.05, 0.95);
    horizon.addColorStop(Math.max(0.02, fFrac - 0.28), rgbStr(silver, 0.26));
    horizon.addColorStop(fFrac, rgbStr(warmSilver, 0.9));
    horizon.addColorStop(Math.min(0.98, fFrac + 0.28), rgbStr(silver, 0.28));
  } else {
    horizon.addColorStop(0.5, rgbStr(silver, 0.42));
  }
  horizon.addColorStop(1, rgbStr(silver, 0.08));
  ctx.strokeStyle = horizon;
  ctx.lineWidth = Math.max(1.1, (1.2 + 0.5 * near) * u);
  ctx.beginPath();
  ctx.moveTo(tableLeft, tableY);
  ctx.lineTo(tableRight, tableY);
  ctx.stroke();

  for (const e of empties) {
    ctx.fillStyle = rgbStr(silver, e.slot.isFuture ? 0.14 : 0.34);
    ctx.beginPath(); ctx.arc(e.x, tableY - 2 * u, 1.4 * u, 0, TAU); ctx.fill();
  }

  // 4. Photogram silhouette of the resting book & unburnt wax taper (tapered shoulder + saucer + warm lamplight)
  if (book) {
    const bookDist = burning ? Math.hypot((book.x + book.w * 0.25) - burning.x, (book.y - burning.wickY) * 0.5) : Infinity;
    const bookProx = burning ? clamp(1 - bookDist / Math.max(360 * u, W * 0.54), 0.16 * near, 1) : 0;
    drawZwischenHolder(book.waxX, book.waxHolder, bookProx * 0.5, false);
    const ux0 = book.waxX - book.waxW / 2, uy0 = book.waxTopY;
    if (book.waxH > 0) {
      const coneH = book.finished ? 2 * u : Math.min(10 * u, book.waxW * 0.28);
      const uPath = new Path2D();
      uPath.moveTo(ux0, book.waxBaseY);
      uPath.lineTo(ux0, uy0 + coneH);
      uPath.lineTo(ux0 + book.waxW * 0.22, uy0);
      uPath.lineTo(ux0 + book.waxW * 0.78, uy0);
      uPath.lineTo(ux0 + book.waxW, uy0 + coneH);
      uPath.lineTo(ux0 + book.waxW, book.waxBaseY);
      uPath.closePath();
      ctx.save();
      ctx.clip(uPath);
      const ug = ctx.createLinearGradient(ux0, 0, ux0 + book.waxW, 0);
      ug.addColorStop(0, rgbStr(warmSilver, 0.74));
      ug.addColorStop(0.16, rgbStr(silver, 0.44));
      ug.addColorStop(0.55, rgbStr(silver, 0.14));
      ug.addColorStop(1, rgbStr(silver, 0.04));
      ctx.fillStyle = ug;
      ctx.fillRect(ux0, uy0, book.waxW, book.waxH);
      const uv = ctx.createLinearGradient(0, uy0, 0, book.waxBaseY);
      uv.addColorStop(0, rgbStr(warmSilver, 0.36));
      uv.addColorStop(0.24, 'rgba(0,0,0,0)');
      uv.addColorStop(1, 'rgba(0,0,0,0.44)');
      ctx.fillStyle = uv;
      ctx.fillRect(ux0, uy0, book.waxW, book.waxH);
      ctx.restore();
      ctx.strokeStyle = rgbStr(silver, 0.56);
      ctx.lineWidth = Math.max(0.95, 1.1 * u);
      ctx.beginPath(); ctx.moveTo(book.waxX, uy0); ctx.lineTo(book.waxX, uy0 - Math.max(8, 10 * u)); ctx.stroke();
      ctx.strokeStyle = rgbStr(red, 0.84);
      ctx.lineWidth = Math.max(1.2, 1.3 * u);
      ctx.beginPath(); ctx.moveTo(ux0 - 3 * u, uy0); ctx.lineTo(ux0 + Math.min(7 * u, book.waxW * 0.4), uy0); ctx.stroke();
    }
    const flameLight = burning
      ? { x: burning.x, y: burning.wickY, strength: bookProx, color: warmSilver }
      : null;
    paintRestingBook(ctx, foreEdge, book, { themeId: 'zwischenraum', pal, bookColorStr: bookColorFn(table.currentBook.id), u, flameLight, near });
  }
  ctx.restore();
}

// =================================================================================================
// 3. MORDANT — Pure woodcut cut-lines on damp paper (day: ZERO airbrush/gradients, light is white paper)
//              / Inked copperplate burin rays (night)
// =================================================================================================
function drawMordantBackdrop(ctx, layout, pal, burning) {
  if (!burning || !pal.isDark) return;
  const { W, tableY, u } = layout;
  const fx = burning.x, fy = burning.wickY - 12 * u;
  ctx.save();
  ctx.beginPath();
  ctx.rect(0, 0, W, tableY);
  ctx.clip();
  // NIGHT ("the plate"): Velvety inked copperplate darkness with blazing molten copper burin rays (fading before heading/sides!)
  const rad = safeGlowRadius(fx, fy, W, Math.max(240 * u, W * 0.32), u);
  const g = ctx.createRadialGradient(fx, fy, 4 * u, fx, fy, rad);
  g.addColorStop(0, rgbStr(pal.warmLight, 0.48));
  g.addColorStop(0.24, rgbStr(pal.flame, 0.22));
  g.addColorStop(0.58, rgbStr([54, 24, 12], 0.2));
  g.addColorStop(0.92, 'rgba(0,0,0,0)');
  g.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, W, tableY);

  for (let i = 0; i < 32; i++) {
    const a = (i / 32) * TAU;
    if (Math.sin(a) > 0.72) continue;
    const r0 = 18 * u, r1 = Math.min(rad * 0.55, (i % 2 === 0 ? 84 : 52) * u);
    const rg = ctx.createLinearGradient(fx + Math.cos(a) * r0, fy + Math.sin(a) * r0, fx + Math.cos(a) * r1, fy + Math.sin(a) * r1);
    rg.addColorStop(0, rgbStr(pal.warmLight, i % 2 === 0 ? 0.68 : 0.36));
    rg.addColorStop(1, rgbStr(pal.flame, 0));
    ctx.strokeStyle = rg;
    ctx.lineWidth = (i % 2 === 0 ? 1.25 : 0.75) * u;
    ctx.beginPath();
    ctx.moveTo(fx + Math.cos(a) * r0, fy + Math.sin(a) * r0);
    ctx.lineTo(fx + Math.cos(a) * r1, fy + Math.sin(a) * r1);
    ctx.stroke();
  }
  ctx.restore();
}

// =================================================================================================
// 4. LUCUBRATION — Indigo mezzotint & sculpted painted beeswax / North-light sunbeam & rising smoke
// =================================================================================================
function drawLucubrationAtmosphere(ctx, layout, pal, burning) {
  const { W, H, tableY, u } = layout;
  ctx.save();
  if (pal.isDark) {
    if (burning) {
      const fx = burning.x, fy = burning.wickY - 12 * u;
      const rad = safeGlowRadius(fx, fy, W, Math.max(260 * u, W * 0.36), u);
      const g = ctx.createRadialGradient(fx, fy, 4 * u, fx, fy, rad);
      g.addColorStop(0, 'rgba(255,196,104,0.46)');
      g.addColorStop(0.24, 'rgba(240,148,64,0.22)');
      g.addColorStop(0.58, 'rgba(176,88,36,0.08)');
      g.addColorStop(0.92, 'rgba(16,19,46,0)');
      g.addColorStop(1, 'rgba(16,19,46,0)');
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, W, H);
    }
    const r = dice(409);
    ctx.fillStyle = 'rgba(216,204,180,0.055)';
    for (let i = 0; i < 420; i++) {
      ctx.fillRect(r() * W, r() * tableY, 1.4 * u, 1.4 * u);
    }
  } else {
    // Day ("north light"): soft feathery diagonal window radiance — fades smoothly at top so there's ZERO flat cutoff!
    const bg = ctx.createLinearGradient(W * 0.1, 0, W * 0.76, tableY);
    bg.addColorStop(0, 'rgba(255,253,246,0)');
    bg.addColorStop(0.18, 'rgba(255,253,246,0.42)');
    bg.addColorStop(0.62, 'rgba(248,244,234,0.18)');
    bg.addColorStop(1, 'rgba(120,104,84,0)');
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, W, tableY);
  }
  ctx.restore();
}

function drawLucubrationSmoke(ctx, x, y, u, seed) {
  const n = drift(seed % 71);
  // Drift gracefully rightward away from the centered callout text!
  const up = Math.max(64 * u, Math.min(130 * u, y - 48 * u));
  ctx.save();
  for (let j = 0; j < 12; j++) {
    const a = j / 11 - 0.5;
    const shade = 1 - 0.6 * Math.abs(a);
    const g = ctx.createLinearGradient(0, y, 0, y - up);
    g.addColorStop(0, `rgba(74,64,54,${0.22 * shade})`);
    g.addColorStop(0.45, `rgba(74,64,54,${0.1 * shade})`);
    g.addColorStop(1, 'rgba(74,64,54,0)');
    ctx.strokeStyle = g;
    ctx.lineWidth = 1.3 * u;
    ctx.beginPath();
    for (let i = 0; i <= 36; i++) {
      const t = i / 36;
      const py = y - 2 * u - t * up;
      const loose = Math.max(0, t - 0.12) ** 1.35;
      const driftR = 72 * u * (t ** 1.3);
      const px = x + driftR + Math.sin(t * 7 + a * 3.8 * loose) * 20 * u * loose + a * (2 + 26 * loose) * u + (n(t * 3, 7) - 0.5) * 16 * u * loose;
      if (i === 0) ctx.moveTo(px, py); else ctx.lineTo(px, py);
    }
    ctx.stroke();
  }
  ctx.restore();
}

// =================================================================================================
// 5. FAIRSHEET — Admiralty hydrographic shoal washes, compass rhumbs & lighthouse sector-light beam
// =================================================================================================
function drawFairsheetChart(ctx, layout, pal, burning) {
  const { W, tableY, u } = layout;
  ctx.save();
  ctx.beginPath();
  ctx.rect(0, 0, W, tableY);
  ctx.clip();

  // Subtle hydrographic shoal bands undulating along the horizon behind the candles
  for (const [col, baseH, amp, freq, phase, alpha] of [
    [pal.shoal2, tableY * 0.44, 24 * u, 0.0045, 0.6, pal.isDark ? 0.42 : 0.46],
    [pal.shoal, tableY * 0.24, 16 * u, 0.0062, 2.1, pal.isDark ? 0.36 : 0.36],
  ]) {
    ctx.fillStyle = rgbStr(col, alpha);
    ctx.beginPath();
    ctx.moveTo(0, tableY);
    for (let x = 0; x <= W; x += 24) {
      const y = tableY - baseH + Math.sin(x * freq + phase) * amp + Math.cos(x * freq * 1.9) * amp * 0.35;
      ctx.lineTo(x, y);
    }
    ctx.lineTo(W, tableY);
    ctx.closePath();
    ctx.fill();
    // Isobath contour line along the shoal edge
    ctx.strokeStyle = rgbStr(pal.isob, pal.isDark ? 0.52 : 0.58);
    ctx.lineWidth = 0.95 * u;
    ctx.setLineDash([2 * u, 5 * u]);
    ctx.beginPath();
    for (let x = 0; x <= W; x += 24) {
      const y = tableY - baseH + Math.sin(x * freq + phase) * amp + Math.cos(x * freq * 1.9) * amp * 0.35;
      if (x === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
    }
    ctx.stroke();
    ctx.setLineDash([]);
  }

  // Faint hydrographic latitude/longitude grid hairlines
  ctx.strokeStyle = rgbStr(pal.ink, pal.isDark ? 0.1 : 0.09);
  ctx.lineWidth = 0.75 * u;
  const step = Math.round(136 * u);
  for (let x = step; x < W; x += step) {
    ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, tableY); ctx.stroke();
  }
  for (let y = tableY - step; y > 0; y -= step) {
    ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(W, y); ctx.stroke();
  }

  // Sweeping Admiralty lighthouse sector-light beam & compass rhumb rays from today's burning beacon!
  if (burning) {
    const fx = burning.x, fy = burning.wickY - 12 * u;
    // Faint 16-point rhumb lines
    ctx.strokeStyle = rgbStr(pal.ink, pal.isDark ? 0.14 : 0.11);
    ctx.lineWidth = 0.7 * u;
    for (let i = 0; i < 16; i++) {
      const a = (i / 16) * TAU;
      ctx.setLineDash(i % 2 ? [5 * u, 5 * u] : []);
      ctx.beginPath();
      ctx.moveTo(fx + Math.cos(a) * 20 * u, fy + Math.sin(a) * 20 * u);
      ctx.lineTo(fx + Math.cos(a) * W, fy + Math.sin(a) * W);
      ctx.stroke();
    }
    ctx.setLineDash([]);

    // Translucent golden Admiralty sector-light wedge sweeping across the reading table (fading before y=0!)
    const beamR = Math.min(fy * 1.45, Math.max(290 * u, W * 0.36));
    const a0 = Math.PI * 0.86, a1 = Math.PI * 1.15;
    const sg = ctx.createRadialGradient(fx, fy, 8 * u, fx, fy, beamR);
    sg.addColorStop(0, rgbStr(pal.flame, pal.isDark ? 0.36 : 0.34));
    sg.addColorStop(0.55, rgbStr(pal.flame, pal.isDark ? 0.14 : 0.14));
    sg.addColorStop(1, rgbStr(pal.flame, 0));
    ctx.fillStyle = sg;
    ctx.beginPath();
    ctx.moveTo(fx, fy);
    ctx.arc(fx, fy, beamR, a0, a1);
    ctx.closePath();
    ctx.fill();

    // Engraved sector arc boundary + compass degree ticks
    const arcR = Math.min(180 * u, beamR * 0.45);
    ctx.strokeStyle = rgbStr(pal.flame, pal.isDark ? 0.58 : 0.65);
    ctx.lineWidth = 0.9 * u;
    ctx.beginPath(); ctx.arc(fx, fy, arcR, a0, a1); ctx.stroke();
    ctx.setLineDash([4 * u, 4 * u]);
    for (const a of [a0, a1]) {
      ctx.beginPath();
      ctx.moveTo(fx + Math.cos(a) * 18 * u, fy + Math.sin(a) * 18 * u);
      ctx.lineTo(fx + Math.cos(a) * beamR * 0.78, fy + Math.sin(a) * beamR * 0.78);
      ctx.stroke();
    }
    ctx.setLineDash([]);
  }
  ctx.restore();
}

// =================================================================================================
// 6. ALL OTHER 9 ENGRAVED / ILLUMINATED / ARTISANAL THEMES (each with its own engraver's hand)
// =================================================================================================
function drawArtisanalHolder(ctx, themeId, cx, holder, pal, u, { burning = false, focus = false, prox = 0, farGloom = 1 } = {}) {
  if (!holder) return;
  const hw = holder.w * 0.5;
  const hh = Math.max(3, holder.h);
  const yRim = holder.baseY;
  const yBot = holder.y;
  const isEngine = themeId === 'engine';
  const isGlossa = themeId === 'glossa';
  const isTacet = themeId === 'tacet';
  const isLegenda = themeId === 'legenda';
  const isMordant = themeId === 'mordant';
  const isLucubration = themeId === 'lucubration';
  const glow = burning ? 1 : prox;

  ctx.save();
  if (isEngine) {
    // Copperplate cross-section bobeche saucer resting solidly from yRim to yBot
    const dish = new Path2D();
    dish.moveTo(cx - hw, yRim);
    dish.quadraticCurveTo(cx - hw * 0.82, yBot, cx - hw * 0.54, yBot);
    dish.lineTo(cx + hw * 0.54, yBot);
    dish.quadraticCurveTo(cx + hw * 0.82, yBot, cx + hw, yRim);
    dish.lineTo(cx + hw - 2.4 * u, yRim);
    dish.quadraticCurveTo(cx + hw * 0.68, yBot - 2.2 * u, cx + hw * 0.48, yBot - 2.2 * u);
    dish.lineTo(cx - hw * 0.48, yBot - 2.2 * u);
    dish.quadraticCurveTo(cx - hw * 0.68, yBot - 2.2 * u, cx - hw + 2.4 * u, yRim);
    dish.closePath();
    ctx.fillStyle = rgbStr(pal.leaf, 1);
    ctx.fill(dish);
    ctx.save();
    ctx.clip(dish);
    ctx.strokeStyle = rgbStr(pal.ink, 0.64);
    ctx.lineWidth = 0.7 * u;
    for (let hx = cx - hw - hh; hx < cx + hw + hh; hx += 3.2 * u) {
      ctx.beginPath(); ctx.moveTo(hx, yRim); ctx.lineTo(hx + hh, yBot + 1); ctx.stroke();
    }
    ctx.restore();
    ctx.strokeStyle = rgbStr(focus ? pal.accent : pal.ink, 0.92);
    ctx.lineWidth = Math.max(1.0, 1.1 * u);
    ctx.stroke(dish);
    if (holder.hasHandle && hh >= 5) {
      const rx = Math.max(4.5 * u, hh * 0.85), ry = Math.max(3.2 * u, hh * 0.62);
      ctx.strokeStyle = rgbStr(focus ? pal.accent : pal.ink, 0.9);
      ctx.lineWidth = Math.max(1.0, 1.2 * u);
      ctx.beginPath();
      ctx.ellipse(cx + hw + rx * 0.65, yRim + hh * 0.28, rx, ry, -0.1, -Math.PI * 0.85, Math.PI * 0.78);
      ctx.stroke();
    }
    ctx.restore();
    return;
  }
  if (isGlossa) {
    // Swiss-Talmudic double-hairline pedestal saucer bridging yRim to yBot
    ctx.fillStyle = rgbStr(pal.leaf, 0.96);
    ctx.beginPath();
    ctx.moveTo(cx - hw, yRim);
    ctx.quadraticCurveTo(cx - hw * 0.72, yBot, cx - hw * 0.48, yBot);
    ctx.lineTo(cx + hw * 0.48, yBot);
    ctx.quadraticCurveTo(cx + hw * 0.72, yBot, cx + hw, yRim);
    ctx.closePath();
    ctx.fill();
    ctx.strokeStyle = rgbStr(focus ? pal.accent : pal.ink, 0.84);
    ctx.lineWidth = Math.max(0.95, 1.05 * u);
    ctx.stroke();
    ctx.strokeStyle = rgbStr(pal.accent, 0.62);
    ctx.lineWidth = 0.75 * u;
    ctx.beginPath();
    ctx.moveTo(cx - hw * 0.72, yRim + hh * 0.45);
    ctx.lineTo(cx + hw * 0.72, yRim + hh * 0.45);
    ctx.stroke();
    ctx.restore();
    return;
  }
  if (isTacet) {
    // Engraved concert-hall curved pedestal dish sitting directly atop the five-line staff
    ctx.fillStyle = rgbStr(pal.leaf, 0.96);
    ctx.beginPath();
    ctx.moveTo(cx - hw, yRim);
    ctx.quadraticCurveTo(cx, yBot + 1.5 * u, cx + hw, yRim);
    ctx.closePath();
    ctx.fill();
    ctx.strokeStyle = rgbStr(pal.ink, pal.isDark ? 0.66 : 0.74);
    ctx.lineWidth = Math.max(1.0, 1.15 * u);
    ctx.beginPath();
    ctx.moveTo(cx - hw, yRim);
    ctx.quadraticCurveTo(cx, yBot + 1.5 * u, cx + hw, yRim);
    ctx.stroke();
    ctx.restore();
    return;
  }

  // Carved / hammered chamberstick saucer (Mordant, Legenda, Lucubration, Habitus, Selvedge, Fairsheet)
  const metalBase = isLegenda
    ? pal.gold
    : isMordant
      ? (pal.isDark ? [92, 66, 46] : [118, 86, 62])
      : isLucubration
        ? (pal.isDark ? [112, 82, 46] : [132, 102, 68])
        : (pal.isDark ? mixRgb(pal.table, pal.warmLight, 0.34) : mixRgb(pal.table, pal.leaf, 0.36));
  const metalDark = mixRgb(metalBase, pal.isDark ? [10, 8, 8] : pal.ink, pal.isDark ? 0.64 : 0.44);
  const metalLit = mixRgb(metalBase, glow > 0.15 ? pal.warmLight : [255, 246, 224], clamp(0.32 + 0.52 * glow, 0.32, 0.88));

  const dish = new Path2D();
  dish.moveTo(cx - hw, yRim);
  dish.quadraticCurveTo(cx - hw * 0.84, yBot, cx - hw * 0.48, yBot);
  dish.lineTo(cx + hw * 0.48, yBot);
  dish.quadraticCurveTo(cx + hw * 0.84, yBot, cx + hw, yRim);
  dish.quadraticCurveTo(cx, yRim + Math.min(3.5 * u, hh * 0.38), cx - hw, yRim);
  dish.closePath();

  const mg = ctx.createLinearGradient(cx - hw, 0, cx + hw, 0);
  mg.addColorStop(0, rgbStr(metalDark, 0.96));
  mg.addColorStop(0.28, rgbStr(metalLit, 0.98 * farGloom));
  mg.addColorStop(0.62, rgbStr(metalBase, 0.96 * farGloom));
  mg.addColorStop(1, rgbStr(metalDark, 0.98));
  ctx.fillStyle = mg;
  ctx.fill(dish);

  // Curved burin woodcut shadow cuts on the dish underside (Mordant & dark engraving craft)
  if (isMordant || themeId === 'habitus') {
    ctx.save();
    ctx.clip(dish);
    ctx.strokeStyle = rgbStr(pal.isDark ? [18, 12, 10] : pal.ink, 0.55);
    ctx.lineWidth = Math.max(0.75, 0.85 * u);
    for (let sx = cx + hw * 0.05; sx < cx + hw; sx += Math.max(3, 3.6 * u)) {
      ctx.beginPath(); ctx.moveTo(sx, yRim); ctx.lineTo(sx - 2 * u, yBot); ctx.stroke();
    }
    ctx.restore();
  }

  // Outer contour & warm specular upper rim catching the flame
  ctx.strokeStyle = rgbStr(focus ? pal.accent : (isLegenda ? pal.you : pal.ink), pal.isDark ? 0.82 : 0.86);
  ctx.lineWidth = Math.max(1.0, (isMordant ? 1.35 : 1.1) * u);
  ctx.stroke(dish);
  ctx.strokeStyle = rgbStr(metalLit, clamp(0.56 + 0.38 * glow, 0.5, 0.96));
  ctx.lineWidth = Math.max(0.9, 1.2 * u);
  ctx.beginPath();
  ctx.moveTo(cx - hw * 0.88, yRim + 0.8);
  ctx.quadraticCurveTo(cx, yRim + Math.min(3.2 * u, hh * 0.35), cx + hw * 0.88, yRim + 0.8);
  ctx.stroke();

  // Classic curved chamberstick finger-ring handle when near
  if (holder.hasHandle && hh >= 5) {
    const rx = Math.max(5 * u, hh * 0.88);
    const ry = Math.max(3.8 * u, hh * 0.68);
    const hcx = cx + hw + rx * 0.62;
    const hcy = yRim + hh * 0.24;
    ctx.strokeStyle = rgbStr(pal.isDark ? [16, 12, 10] : pal.ink, 0.82);
    ctx.lineWidth = Math.max(2.6, 3.4 * u);
    ctx.beginPath();
    ctx.ellipse(hcx, hcy, rx, ry, -0.14, -Math.PI * 0.86, Math.PI * 0.78);
    ctx.stroke();
    ctx.strokeStyle = rgbStr(metalLit, clamp(0.7 + 0.26 * glow, 0.68, 0.96));
    ctx.lineWidth = Math.max(1.3, 1.8 * u);
    ctx.beginPath();
    ctx.ellipse(hcx, hcy, rx, ry, -0.14, -Math.PI * 0.86, Math.PI * 0.78);
    ctx.stroke();
  }
  ctx.restore();
}

function drawArtisanal(ctx, themeId, layout, table, pal, bookColorFn, { hoverDate, selectedDate, foreEdge }) {
  const { W, H, u, near = 0, tableLeft, tableRight, tableY, tableThickness, candles, empties, book } = layout;
  const isMordant = themeId === 'mordant';
  const isLegenda = themeId === 'legenda';
  const isLucubration = themeId === 'lucubration';
  const isEngine = themeId === 'engine';
  const isTacet = themeId === 'tacet';
  const isSelvedge = themeId === 'selvedge';
  const isFairsheet = themeId === 'fairsheet';
  const isGlossa = themeId === 'glossa';
  const isHabitus = themeId === 'habitus';
  const crispShape = isFairsheet;

  const burning = candles.find(c => c.slot.burning) || null;
  const lightReach = Math.max(270 * u, W * 0.36);

  // 0. Theme-specific atmosphere / background craft (every radial glow fades strictly to 0 before heading & sides!)
  if (isMordant) {
    drawMordantBackdrop(ctx, layout, pal, burning);
  } else if (isLucubration) {
    drawLucubrationAtmosphere(ctx, layout, pal, burning);
  } else if (isFairsheet) {
    drawFairsheetChart(ctx, layout, pal, burning);
  } else if (burning && pal.isDark && !isEngine && !isGlossa && !isTacet) {
    ctx.save();
    const fx = burning.x, fy = burning.wickY - 12 * u;
    const rad = safeGlowRadius(fx, fy, W, Math.max(220 * u, W * 0.32), u);
    const g = ctx.createRadialGradient(fx, fy, 6 * u, fx, fy, rad);
    const a = isLegenda ? 0.24 : 0.14;
    g.addColorStop(0, rgbStr(pal.warmLight, a));
    g.addColorStop(0.45, rgbStr(pal.warmLight, a * 0.36));
    g.addColorStop(0.92, rgbStr(pal.warmLight, 0));
    g.addColorStop(1, rgbStr(pal.warmLight, 0));
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, W, tableY);
    ctx.restore();
  }

  // 1. THE TABLE — each theme draws its own physical surface cleanly above the day ticks!
  ctx.save();
  if (isTacet) {
    // Five-line engraved musical staff with double barlines & subtle measure dividers
    const gap = Math.max(3.6, Math.round(4.2 * u));
    ctx.strokeStyle = rgbStr(pal.ink, pal.isDark ? 0.56 : 0.62);
    ctx.lineWidth = Math.max(0.85, 0.95 * u);
    for (let i = 0; i < 5; i++) {
      ctx.beginPath(); ctx.moveTo(tableLeft, tableY + i * gap); ctx.lineTo(tableRight, tableY + i * gap); ctx.stroke();
    }
    const staffH = 4 * gap;
    ctx.fillStyle = rgbStr(pal.ink, 0.88);
    ctx.fillRect(tableLeft, tableY, 3 * u, staffH);
    ctx.fillRect(tableLeft + 5.5 * u, tableY, 1.1 * u, staffH);
    ctx.fillRect(tableRight - 3 * u, tableY, 3 * u, staffH);
    ctx.fillRect(tableRight - 6.6 * u, tableY, 1.1 * u, staffH);
    // Faint vertical measure barlines every 7 slots or between weeks
    ctx.strokeStyle = rgbStr(pal.ink, 0.34);
    ctx.lineWidth = 0.9 * u;
    const step = (layout.candleRight - layout.candleLeft) / Math.max(1, table.slots.length);
    for (let i = 7; i < table.slots.length; i += 7) {
      const bx = Math.round(layout.candleLeft + i * step);
      ctx.beginPath(); ctx.moveTo(bx, tableY); ctx.lineTo(bx, tableY + staffH); ctx.stroke();
    }
  } else if (isFairsheet) {
    // Admiralty double neat-line border with alternating filled longitude scale blocks
    const barH = Math.max(6, Math.round(7 * u));
    ctx.strokeStyle = rgbStr(pal.ink, 0.84);
    ctx.lineWidth = Math.max(1.6, 1.7 * u);
    ctx.beginPath(); ctx.moveTo(tableLeft, tableY); ctx.lineTo(tableRight, tableY); ctx.stroke();
    ctx.lineWidth = Math.max(0.9, 1 * u);
    ctx.beginPath(); ctx.moveTo(tableLeft, tableY + barH); ctx.lineTo(tableRight, tableY + barH); ctx.stroke();
    const block = 32 * u;
    ctx.fillStyle = rgbStr(pal.ink, pal.isDark ? 0.42 : 0.34);
    for (let x = tableLeft; x < tableRight; x += block * 2) {
      ctx.fillRect(x, tableY + 1, Math.min(block, tableRight - x), barH - 2);
    }
  } else if (isSelvedge) {
    // Woven linen cloth selvedge band with interlaced weft beads & running crimson/saffron basting stitch
    const bandH = Math.max(9, Math.round(11 * u));
    ctx.fillStyle = rgbStr(pal.table, pal.isDark ? 0.72 : 0.16);
    ctx.fillRect(tableLeft, tableY, tableRight - tableLeft, bandH);
    ctx.strokeStyle = rgbStr(pal.ink, pal.isDark ? 0.62 : 0.74);
    ctx.lineWidth = Math.max(1.1, 1.2 * u);
    ctx.beginPath(); ctx.moveTo(tableLeft, tableY); ctx.lineTo(tableRight, tableY); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(tableLeft, tableY + bandH); ctx.lineTo(tableRight, tableY + bandH); ctx.stroke();
    // Interlaced diagonal selvedge whip-ticks
    ctx.strokeStyle = rgbStr(pal.ink, 0.24);
    ctx.lineWidth = 0.9 * u;
    for (let x = tableLeft + 4; x < tableRight - 4; x += 7 * u) {
      ctx.beginPath(); ctx.moveTo(x, tableY + 1); ctx.lineTo(x + 3.5 * u, tableY + bandH - 1); ctx.stroke();
    }
    // Running saffron/crimson basting stitch along the table center
    ctx.strokeStyle = rgbStr(pal.accent, 0.88);
    ctx.lineWidth = Math.max(1.3, 1.5 * u);
    ctx.setLineDash([7 * u, 4.5 * u]);
    ctx.beginPath(); ctx.moveTo(tableLeft + 8, tableY + bandH * 0.5); ctx.lineTo(tableRight - 8, tableY + bandH * 0.5); ctx.stroke();
    ctx.setLineDash([]);
  } else if (isEngine) {
    // Engraved copperplate mechanical datum bar with 45-degree architectural section-hatching (ZERO gradients!)
    ctx.strokeStyle = rgbStr(pal.ink, 0.92);
    ctx.lineWidth = Math.max(1.5, 1.6 * u);
    ctx.beginPath(); ctx.moveTo(tableLeft, tableY); ctx.lineTo(tableRight, tableY); ctx.stroke();
    ctx.lineWidth = Math.max(0.85, 0.95 * u);
    ctx.beginPath(); ctx.moveTo(tableLeft, tableY + 3.5 * u); ctx.lineTo(tableRight, tableY + 3.5 * u); ctx.stroke();
    ctx.strokeStyle = rgbStr(pal.ink, 0.42);
    ctx.lineWidth = 0.75 * u;
    for (let x = tableLeft + 6; x < tableRight - 2; x += 5.5 * u) {
      ctx.beginPath(); ctx.moveTo(x, tableY + 3.5 * u); ctx.lineTo(x - 7.5 * u, tableY + 12 * u); ctx.stroke();
    }
    // End registration ticks
    ctx.strokeStyle = rgbStr(pal.accent, 0.85);
    ctx.lineWidth = 1.2 * u;
    for (const ex of [tableLeft + 1, tableRight - 1]) {
      ctx.beginPath(); ctx.moveTo(ex, tableY - 5 * u); ctx.lineTo(ex, tableY + 12 * u); ctx.stroke();
    }
  } else if (isGlossa) {
    // Pure Swiss-Talmudic double hairline baseline with razor column ticks
    ctx.strokeStyle = rgbStr(pal.ink, 0.86);
    ctx.lineWidth = Math.max(1.3, 1.4 * u);
    ctx.beginPath(); ctx.moveTo(tableLeft, tableY); ctx.lineTo(tableRight, tableY); ctx.stroke();
    ctx.strokeStyle = rgbStr(pal.rule, 0.85);
    ctx.lineWidth = 0.85 * u;
    ctx.beginPath(); ctx.moveTo(tableLeft, tableY + 4 * u); ctx.lineTo(tableRight, tableY + 4 * u); ctx.stroke();
    for (const c of candles) {
      ctx.strokeStyle = rgbStr(pal.ink, 0.52);
      ctx.beginPath(); ctx.moveTo(c.x, tableY); ctx.lineTo(c.x, tableY + 7 * u); ctx.stroke();
    }
  } else if (isHabitus) {
    // Natural-history lithographic stone plate ledge with pure deterministic stipple underside (no soft blur!)
    ctx.strokeStyle = rgbStr(pal.ink, 0.88);
    ctx.lineWidth = Math.max(1.4, 1.6 * u);
    ctx.beginPath(); ctx.moveTo(tableLeft, tableY); ctx.lineTo(tableRight, tableY); ctx.stroke();
    const r = dice(733);
    ctx.fillStyle = rgbStr(pal.ink, pal.isDark ? 0.42 : 0.48);
    const dotCount = Math.min(550, Math.round((tableRight - tableLeft) * 0.35));
    for (let i = 0; i < dotCount; i++) {
      const px = tableLeft + r() * (tableRight - tableLeft);
      const py = tableY + 1.5 + (r() ** 1.8) * 10 * u;
      ctx.fillRect(px, py, 1.15 * u, 1.15 * u);
    }
    // Specimen cabinet corner registration brackets
    ctx.strokeStyle = rgbStr(pal.accent, 0.78);
    ctx.lineWidth = 1.1 * u;
    ctx.beginPath();
    ctx.moveTo(tableLeft, tableY - 6 * u); ctx.lineTo(tableLeft, tableY + 8 * u);
    ctx.moveTo(tableRight, tableY - 6 * u); ctx.lineTo(tableRight, tableY + 8 * u);
    ctx.stroke();
  } else if (isMordant) {
    // Heavy carved woodblock plank table with burin wood-grain cuts & crisp dark edge
    const plankH = Math.max(10, Math.round(12 * u));
    const tg = ctx.createLinearGradient(0, tableY, 0, tableY + plankH);
    tg.addColorStop(0, rgbStr(pal.table, pal.isDark ? 0.92 : 0.34));
    tg.addColorStop(1, rgbStr(pal.table, pal.isDark ? 0.2 : 0.06));
    ctx.fillStyle = tg;
    ctx.fillRect(tableLeft, tableY, tableRight - tableLeft, plankH);
    ctx.strokeStyle = rgbStr(pal.ink, pal.isDark ? 0.38 : 0.54);
    ctx.lineWidth = Math.max(0.8, 0.9 * u);
    for (let x = tableLeft + 8; x < tableRight - 8; x += Math.max(4.5, 5.5 * u)) {
      const edge = Math.min(1, (x - tableLeft) / 60, (tableRight - x) / 60);
      const len = (6 + 6 * edge) * u;
      ctx.beginPath(); ctx.moveTo(x, tableY + 1); ctx.lineTo(x - len * 0.55, tableY + len); ctx.stroke();
    }
    ctx.strokeStyle = rgbStr(pal.ink, pal.isDark ? 0.78 : 0.92);
    ctx.lineWidth = Math.max(2.0, 2.3 * u);
    wobblyLine(ctx, tableLeft, tableY, tableRight, tableY, 41, 1.1 * u, 36);
    ctx.lineWidth = Math.max(0.95, 1.05 * u);
    ctx.strokeStyle = rgbStr(pal.ink, pal.isDark ? 0.38 : 0.56);
    wobblyLine(ctx, tableLeft + 4, tableY + plankH * 0.85, tableRight - 4, tableY + plankH * 0.85, 89, 0.9 * u, 28);
  } else if (isLegenda) {
    // Illuminated double Admiralty-blue wet-ink ruling with burnished gold-leaf diamond finials
    const ptsTop = Array.from({ length: 28 }, (_, i) => [tableLeft + (tableRight - tableLeft) * (i / 27), tableY + Math.sin(i * 1.4) * 0.7 * u]);
    wetPenStroke(ctx, ptsTop, 2.1, u, 17, rgbStr(pal.you, pal.isDark ? 0.88 : 0.9));
    ctx.strokeStyle = rgbStr(pal.gold, 0.88);
    ctx.lineWidth = Math.max(1.1, 1.3 * u);
    wobblyLine(ctx, tableLeft + 8, tableY + 4.5 * u, tableRight - 8, tableY + 4.5 * u, 23, 0.65 * u, 26);
    ctx.fillStyle = rgbStr(pal.gold, 0.96);
    for (const ex of [tableLeft + 5 * u, tableRight - 5 * u]) {
      drawFourPointStar(ctx, ex, tableY + 2 * u, 5.5 * u);
    }
  } else {
    // Lucubration varnished study table edge
    const plankH = Math.max(10, Math.round(12 * u));
    const tg = ctx.createLinearGradient(0, tableY, 0, tableY + plankH);
    tg.addColorStop(0, rgbStr(pal.table, pal.isDark ? 0.92 : 0.28));
    tg.addColorStop(1, rgbStr(pal.table, 0));
    ctx.fillStyle = tg;
    ctx.fillRect(tableLeft, tableY, tableRight - tableLeft, plankH);
    ctx.strokeStyle = rgbStr(pal.isDark ? pal.warmLight : pal.table, pal.isDark ? 0.52 : 0.72);
    ctx.lineWidth = Math.max(1.4, 1.6 * u);
    ctx.beginPath(); ctx.moveTo(tableLeft, tableY); ctx.lineTo(tableRight, tableY); ctx.stroke();
  }

  // Warm candlelight pool reflected across the table right beneath today's flame (never airbrushed on Mordant day!)
  if (burning && !isEngine && !isTacet && !isGlossa && !isHabitus && !(isMordant && !pal.isDark)) {
    const poolR = Math.max((165 + 170 * near) * u, W * (0.18 + 0.14 * near));
    const lg = ctx.createRadialGradient(burning.x, tableY + 1, 2, burning.x, tableY + 2, poolR);
    lg.addColorStop(0, rgbStr(pal.warmLight, pal.isDark ? (0.48 + 0.14 * near) : 0.24));
    lg.addColorStop(0.5, rgbStr(pal.warmLight, pal.isDark ? (0.16 + 0.1 * near) : 0.08));
    lg.addColorStop(1, rgbStr(pal.warmLight, 0));
    ctx.fillStyle = lg;
    ctx.fillRect(Math.max(tableLeft, burning.x - poolR), tableY - 3 * u, poolR * 2, Math.min((14 + 8 * near) * u, tableThickness));
  }

  // Empty days on the table
  for (const e of empties) {
    const alpha = e.slot.isFuture ? 0.2 : 0.42;
    if (isTacet) {
      // Musical whole-rest bar hanging from the top staff line
      ctx.fillStyle = rgbStr(pal.ink, alpha);
      ctx.fillRect(e.x - 4.5 * u, tableY + 1, 9 * u, 3 * u);
    } else if (isLegenda) {
      ctx.fillStyle = rgbStr(pal.gold, alpha * 1.2);
      drawFourPointStar(ctx, e.x, tableY - 2.5 * u, 2.6 * u);
    } else {
      ctx.strokeStyle = rgbStr(pal.soft, alpha);
      ctx.lineWidth = Math.max(1, 1.1 * u);
      const rw = clamp(e.step * 0.18, 3, 8);
      ctx.beginPath(); ctx.moveTo(e.x - rw, tableY - 1.5); ctx.lineTo(e.x + rw, tableY - 1.5); ctx.stroke();
    }
  }
  ctx.restore();

  // 2. STREAK FLAME-THREADS (theme-native craft!)
  ctx.save();
  for (const run of table.runs) {
    const { pts, links, tipAt } = collectStreakLinks(run, candles, tableLeft, layout.candleRight, u);
    if (!pts.length) continue;

    for (let li = 0; li < links.length; li++) {
      const [x0, y0, x1, y1] = links[li];
      const dist = Math.hypot(x1 - x0, y1 - y0);
      const lift = clamp(dist * 0.16, 9 * u, 24 * u);
      const bias = Math.abs(y0 - y1) > 22 * u ? (y0 < y1 ? 0.34 : 0.66) : 0.5;
      const mx = x0 + (x1 - x0) * bias;
      const my = Math.min(y0, y1) - lift;

      if (isTacet) {
        // Tapered calligraphic musical legato slur (thick at apex, razor-sharp at wick tips!)
        ctx.fillStyle = rgbStr(pal.streak, run.active ? 0.92 : 0.62);
        ctx.beginPath();
        ctx.moveTo(x0, y0);
        ctx.quadraticCurveTo(mx, my - 3.2 * u, x1, y1);
        ctx.quadraticCurveTo(mx, my + 1.2 * u, x0, y0);
        ctx.closePath();
        ctx.fill();
      } else if (isHabitus) {
        // Lithographic stippled-dot specimen connecting arc
        const steps = Math.max(10, Math.round(dist / (5.5 * u)));
        ctx.fillStyle = rgbStr(pal.streak, run.active ? 0.88 : 0.56);
        for (let s = 1; s < steps; s++) {
          const t = s / steps, q = 1 - t;
          const px = q * q * x0 + 2 * q * t * mx + t * t * x1;
          const py = q * q * y0 + 2 * q * t * my + t * t * y1;
          ctx.beginPath(); ctx.arc(px, py, (s % 3 === 0 ? 1.5 : 1.0) * u, 0, TAU); ctx.fill();
        }
      } else if (isLegenda) {
        // Burnished gold-leaf & wet-blue beaded illuminated arc
        ctx.strokeStyle = rgbStr(pal.gold, run.active ? 0.95 : 0.66);
        ctx.lineWidth = Math.max(1.6, 2.0 * u);
        ctx.beginPath(); ctx.moveTo(x0, y0); ctx.quadraticCurveTo(mx, my, x1, y1); ctx.stroke();
        ctx.strokeStyle = rgbStr(pal.you, 0.42);
        ctx.lineWidth = 0.8 * u;
        ctx.beginPath(); ctx.moveTo(x0, y0 + 2 * u); ctx.quadraticCurveTo(mx, my + 2.2 * u, x1, y1 + 2 * u); ctx.stroke();
        if (dist > 28) {
          const sx = 0.25 * x0 + 0.5 * mx + 0.25 * x1, sy = 0.25 * y0 + 0.5 * my + 0.25 * y1;
          ctx.fillStyle = rgbStr(pal.gold, 0.96);
          drawFourPointStar(ctx, sx, sy, 3.6 * u);
        }
      } else {
        if (pal.isDark && !isEngine && !isGlossa) {
          ctx.strokeStyle = rgbStr(pal.streak, run.active ? 0.24 : 0.1);
          ctx.lineWidth = 5.5 * u;
          ctx.beginPath(); ctx.moveTo(x0, y0); ctx.quadraticCurveTo(mx, my, x1, y1); ctx.stroke();
        }
        ctx.strokeStyle = rgbStr(pal.streak, run.active ? 0.9 : 0.58);
        ctx.lineWidth = Math.max(1.2, (run.active ? 1.75 : 1.25) * u);
        if (isSelvedge) ctx.setLineDash([6 * u, 4 * u]);
        else if (isFairsheet) ctx.setLineDash([10 * u, 4 * u, 2.2 * u, 4 * u]);
        ctx.beginPath(); ctx.moveTo(x0, y0); ctx.quadraticCurveTo(mx, my, x1, y1); ctx.stroke();
        ctx.setLineDash([]);
        if (isMordant && run.active && dist > 26) {
          const sx = 0.25 * x0 + 0.5 * mx + 0.25 * x1, sy = 0.25 * y0 + 0.5 * my + 0.25 * y1;
          ctx.fillStyle = rgbStr(pal.warmLight, 0.92);
          ctx.beginPath(); ctx.arc(sx, sy, 1.8 * u, 0, TAU); ctx.fill();
        }
      }
    }
    // Theme-specific waypoint nodes at each streak wick tip
    if (isFairsheet || isEngine || isGlossa || isSelvedge || isHabitus) {
      for (const c of pts) {
        if (c.slot.burning) continue;
        const tp = tipAt(c);
        ctx.strokeStyle = rgbStr(pal.streak, 0.85);
        ctx.fillStyle = rgbStr(pal.streak, 0.9);
        ctx.lineWidth = 1.1 * u;
        if (isFairsheet) {
          ctx.beginPath(); ctx.arc(tp.x, tp.y, 4.5 * u, 0, TAU); ctx.stroke();
          ctx.beginPath(); ctx.arc(tp.x, tp.y, 1.6 * u, 0, TAU); ctx.fill();
        } else if (isEngine) {
          ctx.beginPath();
          ctx.moveTo(tp.x - 4 * u, tp.y); ctx.lineTo(tp.x + 4 * u, tp.y);
          ctx.moveTo(tp.x, tp.y - 4 * u); ctx.lineTo(tp.x, tp.y + 4 * u);
          ctx.stroke();
        } else {
          ctx.beginPath(); ctx.arc(tp.x, tp.y, 2.2 * u, 0, TAU); ctx.fill();
        }
      }
    }
  }
  ctx.restore();

  // 3. THE CANDLES — bespoke material & engraver's craft for each theme!
  for (const c of candles) {
    const seed = seedOf(c.slot.date + ':' + (c.slot.mainBook || ''));
    const r = dice(seed);
    const outline = buildCandleOutline(c, seed, {
      crisp: crispShape,
      organicScale: (isEngine || isGlossa || isTacet) ? 0.62 : 1,
    });
    const clipPath = pathFromPoints(outline.points);
    const isFocus = c.slot.date === hoverDate || c.slot.date === selectedDate;
    const waxCol = isEngine ? pal.leaf : waxInkForBook(c.slot.mainBook, bookColorFn, pal, themeId);
    const bookRgb = parseRgb(bookColorFn(c.slot.mainBook), pal.wax);

    const distF = burning ? Math.hypot(c.x - burning.x, (c.topY - burning.wickY) * 0.45) : 0;
    const prox = burning ? Math.max(0, 1 - distF / lightReach) ** 1.45 : 0;
    const lightSide = burning && !c.slot.burning ? Math.sign(burning.x - c.x) : -1;
    const farGloom = pal.isDark && burning && !isFocus && !c.slot.burning && !isEngine && !isGlossa && !isTacet
      ? (0.62 + 0.38 * Math.max(0, 1 - distF / (lightReach * 2.1))) : 1;

    const shadedWax = pal.isDark && farGloom < 1 ? mixRgb(pal.ground, waxCol, farGloom) : waxCol;
    const shadowCol = isEngine ? pal.ink : mixRgb(shadedWax, pal.isDark ? [8, 6, 12] : pal.ink, pal.isDark ? 0.52 : 0.36);
    const highlightCol = pal.isDark ? mixRgb(shadedWax, [255, 248, 234], 0.36) : mixRgb(shadedWax, [255, 255, 250], 0.48);

    ctx.save();

    // Cast shadow on the table & physical chamberstick holder beneath the wax
    if (isMordant && !pal.isDark) {
      // Engraved woodcut cast shadow thrown along the table AWAY from today's flame:
      // nearest to the flame = shortest and darkest; farther = slightly longer and lighter!
      if (burning && !c.slot.burning) {
        const dx = c.x - burning.x;
        const absD = Math.abs(dx);
        const maxReach = Math.max(W * 0.58, 520 * u);
        if (absD < maxReach) {
          const dir = Math.sign(dx); // away from today's flame
          const norm = clamp(absD / maxReach, 0, 1);
          const shLen = c.w * (0.78 + norm * 1.45);
          const alpha = 0.78 * (1 - norm * 0.58);
          const startX = c.x + dir * (c.w * 0.44);
          const endX = clamp(startX + dir * shLen, tableLeft + 2, tableRight - 2);
          const stepH = Math.max(2.6, (2.6 + norm * 1.4) * u);
          const total = Math.abs(endX - startX);
          ctx.strokeStyle = rgbStr([30, 22, 17], alpha);
          ctx.lineWidth = Math.max(0.85, (1.15 - norm * 0.25) * u);
          for (let s = 0; s <= total; s += stepH) {
            const f = s / Math.max(1, total);
            const sx = startX + dir * s;
            const depth = (8.5 - f * 5.2) * u;
            ctx.beginPath();
            ctx.moveTo(sx, tableY + 0.5);
            ctx.lineTo(sx + dir * depth * 0.45, tableY + depth);
            ctx.stroke();
          }
          // Tight cross-hatch right at the foot of the nearest shadows
          if (norm < 0.45) {
            ctx.strokeStyle = rgbStr([26, 18, 14], alpha * 0.72);
            ctx.lineWidth = 0.8 * u;
            for (let s = 0; s <= total * 0.55; s += stepH * 1.35) {
              const sx = startX + dir * s;
              ctx.beginPath();
              ctx.moveTo(sx, tableY + 1);
              ctx.lineTo(sx - dir * 2.5 * u, tableY + 6.5 * u);
              ctx.stroke();
            }
          }
        }
      }
      drawArtisanalHolder(ctx, themeId, c.x, c.holder, pal, u, { burning: c.slot.burning, focus: isFocus, prox, farGloom });
      if (!c.slot.burning || c.w >= 14) {
        const poolW = c.w * (c.slot.burning ? 0.58 : 0.68);
        ctx.fillStyle = rgbStr(shadedWax, 0.86);
        ctx.beginPath();
        ctx.ellipse(c.x, c.y - 0.5, poolW, Math.max(2.4, 3.6 * u), 0, Math.PI, TAU);
        ctx.fill();
        ctx.strokeStyle = rgbStr(pal.ink, 0.52);
        ctx.lineWidth = Math.max(0.85, 0.95 * u);
        ctx.stroke();
      }
    } else if (isLucubration && !pal.isDark) {
      // Day north-light: crisp long diagonal cast shadow stretching rightward across the table!
      const shLen = Math.min(c.w * 2.1, c.h * 0.35);
      ctx.fillStyle = 'rgba(66,54,40,0.22)';
      ctx.beginPath();
      ctx.moveTo(c.x - c.w * 0.35, tableY);
      ctx.lineTo(c.x + c.w * 0.5 + shLen, tableY + 4 * u);
      ctx.lineTo(c.x + c.w * 0.5 + shLen * 0.85, tableY + 9 * u);
      ctx.lineTo(c.x - c.w * 0.45, tableY + 3 * u);
      ctx.closePath();
      ctx.fill();
      drawArtisanalHolder(ctx, themeId, c.x, c.holder, pal, u, { burning: c.slot.burning, focus: isFocus, prox, farGloom });
    } else if (!isEngine && !isGlossa && !isTacet && !isFairsheet) {
      const shOff = burning && !c.slot.burning ? -lightSide * c.w * 0.24 : c.w * 0.14;
      ctx.fillStyle = rgbStr(pal.isDark ? [0, 0, 0] : pal.ink, pal.isDark ? 0.52 : 0.17);
      ctx.beginPath();
      ctx.ellipse(c.x + shOff, tableY + 2 * u, (c.holder?.w || c.w) * 0.56, Math.max(2.6, 4 * u), 0, 0, TAU);
      ctx.fill();
      drawArtisanalHolder(ctx, themeId, c.x, c.holder, pal, u, { burning: c.slot.burning, focus: isFocus, prox, farGloom });
      if (!isSelvedge && !isHabitus && (!c.slot.burning || c.w >= 14)) {
        const poolW = c.w * (c.slot.burning ? 0.58 : 0.68);
        ctx.fillStyle = rgbStr(isLegenda ? pal.gold : shadedWax, isLegenda ? 0.48 : (pal.isDark ? 0.72 : 0.84));
        ctx.beginPath();
        ctx.ellipse(c.x, c.y - 0.5, poolW, Math.max(2.4, 3.6 * u), 0, Math.PI, TAU);
        ctx.fill();
        ctx.strokeStyle = rgbStr(isLegenda ? pal.gold : pal.ink, isLegenda ? 0.86 : 0.44);
        ctx.lineWidth = Math.max(0.8, 0.95 * u);
        ctx.stroke();
      }
    } else if (isFairsheet) {
      drawArtisanalHolder(ctx, themeId, c.x, c.holder, pal, u, { burning: c.slot.burning, focus: isFocus, prox, farGloom });
    }

    // Candle body craft — clipped to silhouette
    ctx.save();
    ctx.clip(clipPath);

    if (isEngine) {
      // PAPER ENGINE: Pure Petra Sancta heraldic hatching per book (ZERO gradients, ZERO grey fills!)
      ctx.fillStyle = rgbStr(pal.leaf, 1);
      ctx.fillRect(c.x - c.w, c.topY - 6, c.w * 2, c.h + 12);
      const pattern = seedOf(c.slot.mainBook || 'book') % 5;
      const burin = pal.isDark ? mixRgb(pal.ink, [255, 228, 182], 0.38) : pal.ink;
      ctx.strokeStyle = ctx.fillStyle = rgbStr(burin, pal.isDark ? 0.98 : 0.84);
      ctx.lineWidth = Math.max(0.9, (pal.isDark ? 1.22 : 0.96) * u);
      const sp = Math.max(3.2, 4.0 * u);
      const xL = c.x - c.w / 2, xR = c.x + c.w / 2;
      if (pattern === 0) {
        // Gules: vertical engraving lines denser on right
        for (let x = xL + sp; x < xR; x += sp) {
          const dense = (x - xL) / c.w;
          ctx.globalAlpha = 0.22 + 0.68 * dense;
          ctx.beginPath(); ctx.moveTo(x, c.topY); ctx.lineTo(x, c.y); ctx.stroke();
        }
      } else if (pattern === 1) {
        // Azure: horizontal engraving lines
        for (let y = c.topY + sp; y < c.y; y += sp) {
          ctx.globalAlpha = 0.52;
          ctx.beginPath(); ctx.moveTo(xL, y); ctx.lineTo(xR, y); ctx.stroke();
        }
      } else if (pattern === 2) {
        // Vert: 45-deg diagonal hatching
        ctx.globalAlpha = 0.56;
        for (let d = -c.h; d < c.w + c.h; d += sp * 1.25) {
          ctx.beginPath(); ctx.moveTo(xL + d, c.topY); ctx.lineTo(xL + d - c.h * 0.75, c.y); ctx.stroke();
        }
      } else if (pattern === 3) {
        // Or: crisp stippled dots
        ctx.globalAlpha = 0.65;
        for (let y = c.topY + 4; y < c.y; y += sp * 1.15) {
          for (let x = xL + 3; x < xR; x += sp * 1.15) {
            ctx.fillRect(x, y, 1.1 * u, 1.1 * u);
          }
        }
      } else {
        // Sable / Purpure: cross-hatched right flank
        ctx.globalAlpha = 0.55;
        for (let d = -c.h; d < c.w + c.h; d += sp * 1.5) {
          ctx.beginPath(); ctx.moveTo(xL + d, c.topY); ctx.lineTo(xL + d + c.h * 0.7, c.y); ctx.stroke();
        }
        for (let y = c.topY + sp; y < c.y; y += sp * 1.5) {
          ctx.beginPath(); ctx.moveTo(c.x, y); ctx.lineTo(xR, y); ctx.stroke();
        }
      }
      // Always deepen the shadow flank with crisp vertical burin lines
      ctx.globalAlpha = 0.58;
      for (let x = c.x + c.w * 0.14; x < xR; x += Math.max(2.4, 2.8 * u)) {
        ctx.beginPath(); ctx.moveTo(x, c.topY); ctx.lineTo(x, c.y); ctx.stroke();
      }
      // Leave a double copper line on the lit edge of the engraved cylinder.
      const rim = lightSide > 0 ? xR : xL;
      ctx.globalAlpha = 1;
      ctx.strokeStyle = rgbStr(mixRgb(burin, pal.flame, c.slot.burning ? 0.8 : 0.24), 0.94);
      for (const inset of [1.5, 4]) {
        const x = rim + (lightSide > 0 ? -1 : 1) * inset * u;
        ctx.beginPath(); ctx.moveTo(x, c.topY); ctx.lineTo(x, c.y); ctx.stroke();
      }
      // Caliper 15-min graduation ticks along the left inner spine in red/ink
      ctx.globalAlpha = 0.85;
      ctx.strokeStyle = rgbStr(pal.accent, 0.72);
      for (let y = c.y - 14 * u; y > c.topY + 8; y -= 16 * u) {
        ctx.beginPath(); ctx.moveTo(xL, y); ctx.lineTo(xL + Math.min(6 * u, c.w * 0.24), y); ctx.stroke();
      }
      ctx.globalAlpha = 1;
    } else if (isLegenda) {
      // LEGENDA: Illuminated coloured-pencil hatching + burnished gold-leaf cloisonne collar & crater rim!
      ctx.fillStyle = rgbStr(pal.isDark ? mixRgb(pal.ground, shadedWax, 0.26) : pal.leaf, 1);
      ctx.fillRect(c.x - c.w, c.topY - 6, c.w * 2, c.h + 12);
      // Real grainy diagonal coloured-pencil strokes in Legenda's vivid genus pigment!
      const pencilCol = waxCol;
      const gap = Math.max(2.3, 3.0 * u);
      ctx.lineCap = 'round';
      for (let d = -c.h; d < c.w + c.h; d += gap * (0.78 + 0.44 * r())) {
        const x1 = c.x - c.w / 2 + d, y1 = c.topY;
        const x2 = x1 - c.h * 0.42, y2 = c.y;
        ctx.strokeStyle = rgbStr(pencilCol, pal.isDark ? (0.48 + 0.44 * r()) : (0.42 + 0.46 * r()));
        ctx.lineWidth = Math.max(1.1, (1.25 + 1.1 * r()) * u);
        ctx.beginPath(); ctx.moveTo(x1, y1); ctx.lineTo(x2, y2); ctx.stroke();
      }
      // Second warm gold-yolk pencil pass on the flank catching today's flame!
      if (c.slot.burning || prox > 0.1) {
        const litX0 = lightSide > 0 && !c.slot.burning ? c.x - c.w * 0.05 : c.x - c.w / 2;
        const litX1 = lightSide > 0 && !c.slot.burning ? c.x + c.w / 2 : c.x + c.w * 0.22;
        for (let y = c.topY + 3; y < c.y - 3; y += gap * 1.45) {
          ctx.strokeStyle = rgbStr(pal.gold, (c.slot.burning ? 0.62 : 0.48 * prox) * (0.5 + 0.5 * r()));
          ctx.lineWidth = 1.4 * u;
          ctx.beginPath(); ctx.moveTo(litX0, y); ctx.lineTo(litX1, y - 4 * u); ctx.stroke();
        }
      }
      // Cross-pencilled shadow flank in Admiralty blue/indigo
      const shX0 = lightSide > 0 && !c.slot.burning ? c.x - c.w / 2 : c.x + c.w * 0.1;
      const shX1 = lightSide > 0 && !c.slot.burning ? c.x - c.w * 0.08 : c.x + c.w / 2;
      for (let y = c.topY + 4; y < c.y - 2; y += gap * 1.35) {
        ctx.strokeStyle = rgbStr(pal.you, pal.isDark ? 0.34 : 0.24);
        ctx.lineWidth = 1.0 * u;
        ctx.beginPath(); ctx.moveTo(shX0, y); ctx.lineTo(shX1, y + 3.5 * u); ctx.stroke();
      }
      // Burnished gold-leaf cloisonne band near the foot + melted gold lip!
      const bandY = c.y - Math.min(18 * u, c.h * 0.16);
      const gg = ctx.createLinearGradient(c.x - c.w / 2, 0, c.x + c.w / 2, 0);
      gg.addColorStop(0, rgbStr(mixRgb(pal.gold, pal.table, 0.3), 0.92));
      gg.addColorStop(0.38, rgbStr([255, 244, 174], 0.96));
      gg.addColorStop(0.75, rgbStr(pal.gold, 0.94));
      gg.addColorStop(1, rgbStr(mixRgb(pal.gold, pal.table, 0.42), 0.92));
      ctx.fillStyle = gg;
      ctx.fillRect(c.x - c.w / 2 - 4, bandY, c.w + 8, Math.max(4.5, 6 * u));
      ctx.strokeStyle = rgbStr(pal.you, 0.85);
      ctx.lineWidth = 0.9 * u;
      ctx.beginPath();
      ctx.moveTo(c.x - c.w / 2 - 2, bandY); ctx.lineTo(c.x + c.w / 2 + 2, bandY);
      ctx.moveTo(c.x - c.w / 2 - 2, bandY + Math.max(4.5, 6 * u)); ctx.lineTo(c.x + c.w / 2 + 2, bandY + Math.max(4.5, 6 * u));
      ctx.stroke();
    } else if (isSelvedge) {
      // SELVEDGE: Real loom-woven dyed-silk cloth taper with interlaced warp & weft thread beads!
      const xL = c.x - c.w / 2, xR = c.x + c.w / 2;
      const silkDark = mixRgb(shadedWax, pal.isDark ? [12, 12, 22] : [20, 22, 34], 0.56);
      const silkBright = mixRgb(shadedWax, [255, 252, 244], pal.isDark ? 0.34 : 0.42);
      const weftCol = mixRgb(shadedWax, pal.gold, 0.28);
      ctx.fillStyle = rgbStr(silkDark, 0.94);
      ctx.fillRect(xL - 4, c.topY - 4, c.w + 8, c.h + 8);
      const pitch = clamp(c.w / 7, 3.2, 5.4) * u;
      const weaveKind = seedOf(c.slot.mainBook || '') % 3;
      const cols = Math.ceil(c.w / pitch) + 1;
      const rows = Math.ceil(c.h / pitch) + 1;
      for (let ry = 0; ry < rows; ry++) {
        const py = c.topY + ry * pitch;
        const vFrac = 1 - (py - c.topY) / Math.max(1, c.h);
        const isGoldPick = (ry % 9 === 4);
        for (let cx = 0; cx < cols; cx++) {
          const px = xL + cx * pitch;
          const uFrac = clamp((px - xL) / Math.max(1, c.w), 0, 1);
          const litPeak = lightSide > 0 && !c.slot.burning ? 0.72 : 0.3;
          const sheen = Math.max(0, Math.cos((uFrac - litPeak) * Math.PI * 0.95));
          const over = weaveKind === 0 ? ((cx + ry) % 4 < 2)
            : weaveKind === 1 ? (((cx % 6 < 3 ? cx : 5 - (cx % 6)) + ry) % 4 < 2)
            : ((cx + ry) % 2 === 0);
          const base = isGoldPick ? pal.warmLight : (over ? shadedWax : weftCol);
          const col = mixRgb(mixRgb(silkDark, base, 0.45 + 0.55 * sheen), silkBright, sheen * sheen * (0.4 + 0.3 * vFrac));
          ctx.fillStyle = rgbStr(col, 0.96);
          if (over) ctx.fillRect(px + 0.4, py + 0.7, pitch - 0.8, pitch * 0.66);
          else ctx.fillRect(px + 0.7, py + 0.4, pitch * 0.66, pitch - 0.8);
        }
      }
    } else if (isHabitus) {
      // HABITUS: True natural-history lithographic cabinet plate on stone — sculpted by DENSE fine stipple dots & specimen ribs!
      const xL = c.x - c.w / 2, xR = c.x + c.w / 2;
      ctx.fillStyle = rgbStr(pal.leaf, 1);
      ctx.fillRect(xL - 4, c.topY - 6, c.w + 8, c.h + 12);
      // Soft natural-history watercolour specimen tint (book pigment, harmonized for bright & dark field)
      const specCol = mixRgb(bookRgb, pal.isDark ? [196, 178, 152] : [140, 122, 98], 0.35);
      const sg = ctx.createLinearGradient(xL, 0, xR, 0);
      sg.addColorStop(0, rgbStr(specCol, pal.isDark ? 0.14 : 0.12));
      sg.addColorStop(0.5, rgbStr(specCol, pal.isDark ? 0.24 : 0.2));
      sg.addColorStop(1, rgbStr(specCol, pal.isDark ? 0.36 : 0.3));
      ctx.fillStyle = sg;
      ctx.fillRect(xL - 4, c.topY - 6, c.w + 8, c.h + 12);

      // Multi-book natural-history specimen banding (subtle tinted washes — NEVER harsh flat opaque slabs!)
      if (c.slot.segments.length > 1) {
        for (const seg of c.slot.segments) {
          if (seg.book === c.slot.mainBook) continue;
          const sy1 = c.y - seg.endFrac * c.h, sy2 = c.y - seg.startFrac * c.h;
          const segCol = mixRgb(parseRgb(bookColorFn(seg.book), pal.wax), pal.isDark ? [210, 188, 154] : [132, 114, 92], 0.35);
          ctx.fillStyle = rgbStr(segCol, pal.isDark ? 0.28 : 0.22);
          ctx.fillRect(xL - 4, sy1, c.w + 8, sy2 - sy1);
          ctx.strokeStyle = rgbStr(pal.ink, 0.45);
          ctx.lineWidth = 0.8 * u;
          ctx.setLineDash([2 * u, 2.5 * u]);
          ctx.beginPath(); ctx.moveTo(xL, sy2); ctx.lineTo(xR, sy2); ctx.stroke();
          ctx.setLineDash([]);
        }
      }

      // Fine curved botanical/shell fluted ribs running down the specimen taper
      ctx.strokeStyle = rgbStr(pal.ink, pal.isDark ? 0.28 : 0.3);
      ctx.lineWidth = 0.7 * u;
      for (const f of [0.18, 0.38, 0.62, 0.82]) {
        const rx = xL + c.w * f;
        ctx.beginPath(); ctx.moveTo(rx, c.topY + 4); ctx.lineTo(rx, c.y - 2); ctx.stroke();
      }
      // Dense lithographic stipple engraving (~1,400 crisp fine ink dots sculpting real 3D cylindrical depth!)
      ctx.fillStyle = rgbStr(pal.ink, pal.isDark ? 0.82 : 0.88);
      const litPeak = lightSide > 0 && !c.slot.burning ? 0.74 : 0.24;
      const dots = Math.min(1800, Math.max(420, Math.round((c.w * c.h) / 5.5)));
      for (let k = 0; k < dots; k++) {
        const uq = r(), vq = r();
        const distLit = Math.abs(uq - litPeak) / 0.76;
        const rimDark = vq < 0.09 ? (1 - vq / 0.09) * 0.78 : 0;
        const footDark = vq > 0.9 ? ((vq - 0.9) / 0.1) * 0.55 : 0;
        const edgeDark = (uq < 0.09 || uq > 0.91) ? 0.45 : 0;
        const prob = clamp(distLit ** 1.35 * 0.95 + rimDark + footDark + edgeDark, 0.02, 0.98);
        if (r() > prob) continue;
        const sz = (0.75 + 0.65 * r()) * u;
        ctx.fillRect(xL + uq * c.w, c.topY + vq * c.h, sz, sz);
      }
    } else if (isGlossa) {
      // GLOSSA: Swiss-Talmudic ruled manuscript column with delicate Wuxing mineral wash!
      const xL = c.x - c.w / 2, xR = c.x + c.w / 2;
      ctx.fillStyle = rgbStr(pal.leaf, 1);
      ctx.fillRect(xL - 2, c.topY - 2, c.w + 4, c.h + 4);
      ctx.fillStyle = rgbStr(waxCol, pal.isDark ? 0.46 : 0.26);
      ctx.fillRect(xL, c.topY, c.w, c.h);
      // A second pass of the pen leaves a narrow strip of bare vellum beside the rubric.
      const right = lightSide > 0 && !c.slot.burning;
      const edge = right ? xR : xL;
      const dir = right ? -1 : 1;
      ctx.fillStyle = rgbStr(pal.wax, pal.isDark ? 0.66 : 0.9);
      ctx.fillRect(edge + dir * 3 * u, c.topY, dir * 2.2 * u, c.h);
      ctx.fillStyle = rgbStr(waxCol, 0.48);
      ctx.fillRect(edge + dir * c.w * 0.72, c.topY, dir * c.w * 0.28, c.h);
      if (c.slot.segments.length > 1) {
        for (const seg of c.slot.segments) {
          if (seg.book === c.slot.mainBook) continue;
          const sy1 = c.y - seg.endFrac * c.h, sy2 = c.y - seg.startFrac * c.h;
          ctx.fillStyle = rgbStr(waxInkForBook(seg.book, bookColorFn, pal, 'glossa'), pal.isDark ? 0.28 : 0.2);
          ctx.fillRect(xL, sy1, c.w, sy2 - sy1);
        }
      }
      ctx.strokeStyle = rgbStr(pal.ink, pal.isDark ? 0.34 : 0.28);
      ctx.lineWidth = 0.7 * u;
      for (let y = c.y - 6 * u; y > c.topY + 8 * u; y -= Math.max(4.5, 5.5 * u)) {
        ctx.beginPath(); ctx.moveTo(edge + dir * 6 * u, y); ctx.lineTo(edge + dir * c.w * (0.74 + 0.17 * Math.sin(y * 0.31)), y); ctx.stroke();
      }
      const barX = lightSide > 0 && !c.slot.burning ? xR - 3 * u : xL;
      ctx.fillStyle = rgbStr(c.slot.burning ? pal.flame : waxCol, 0.86);
      ctx.fillRect(barX, c.topY, 3 * u, c.h);
    } else if (isTacet) {
      // TACET: Engraved concert-score organ-pipe / ivory-ebony acoustic taper (NO graph-paper grid!)
      const xL = c.x - c.w / 2, xR = c.x + c.w / 2;
      const baseLeaf = pal.isDark ? mixRgb(pal.leaf, shadedWax, 0.16) : mixRgb(pal.leaf, [255, 255, 252], 0.6);
      const darkFlank = pal.isDark ? mixRgb(pal.ground, shadedWax, 0.12) : mixRgb(shadedWax, pal.ink, 0.38);
      const midTone = mixRgb(baseLeaf, shadedWax, pal.isDark ? 0.42 : 0.32);
      const cg = ctx.createLinearGradient(xL, 0, xR, 0);
      cg.addColorStop(0, rgbStr(midTone, 0.96));
      cg.addColorStop(0.28, rgbStr(pal.isDark ? mixRgb(shadedWax, [255, 252, 244], 0.35) : [254, 254, 252], 0.98));
      cg.addColorStop(0.7, rgbStr(midTone, 0.94));
      cg.addColorStop(1, rgbStr(darkFlank, 0.96));
      ctx.fillStyle = cg;
      ctx.fillRect(xL - 2, c.topY - 2, c.w + 4, c.h + 4);

      // Multi-book orchestral voice change (clean harmonic tint + double musical barline divider!)
      if (c.slot.segments.length > 1) {
        for (const seg of c.slot.segments) {
          if (seg.book === c.slot.mainBook) continue;
          const sy1 = c.y - seg.endFrac * c.h, sy2 = c.y - seg.startFrac * c.h;
          const vCol = waxInkForBook(seg.book, bookColorFn, pal, 'tacet');
          ctx.fillStyle = rgbStr(vCol, pal.isDark ? 0.32 : 0.24);
          ctx.fillRect(xL - 2, sy1, c.w + 4, sy2 - sy1);
          ctx.strokeStyle = rgbStr(pal.ink, 0.72);
          ctx.lineWidth = 1.0 * u;
          ctx.beginPath();
          ctx.moveTo(xL, sy2); ctx.lineTo(xR, sy2);
          ctx.moveTo(xL, sy2 - 3 * u); ctx.lineTo(xR, sy2 - 3 * u);
          ctx.stroke();
        }
      }
      // Subtle engraved vertical organ-pipe specular & shadow-edge line (pure concert-hall poise!)
      ctx.strokeStyle = rgbStr(pal.ink, pal.isDark ? 0.32 : 0.26);
      ctx.lineWidth = 0.85 * u;
      ctx.beginPath();
      ctx.moveTo(xL + c.w * 0.74, c.topY + 4); ctx.lineTo(xL + c.w * 0.74, c.y);
      ctx.moveTo(xL + c.w * 0.86, c.topY + 4); ctx.lineTo(xL + c.w * 0.86, c.y);
      ctx.stroke();
      // Engraved acoustic mouth (organ-pipe labium) just above the base notehead!
      if (c.h > 42 * u && c.w >= 18) {
        const my = c.y - Math.min(20 * u, c.h * 0.14);
        ctx.strokeStyle = rgbStr(pal.ink, pal.isDark ? 0.55 : 0.58);
        ctx.lineWidth = 0.9 * u;
        ctx.beginPath();
        ctx.moveTo(xL + c.w * 0.2, my); ctx.lineTo(xR - c.w * 0.2, my);
        ctx.lineTo(c.x, my - c.w * 0.26); ctx.closePath();
        ctx.stroke();
      }
    } else if (isFairsheet) {
      // FAIRSHEET: Admiralty tide-gauge / lighthouse beacon pillar with watercolour wash & sounding bands!
      const xL = c.x - c.w / 2, xR = c.x + c.w / 2;
      const cg = ctx.createLinearGradient(xL, 0, xR, 0);
      cg.addColorStop(0, rgbStr(highlightCol, 0.96));
      cg.addColorStop(0.65, rgbStr(shadedWax, 0.92));
      cg.addColorStop(1, rgbStr(shadowCol, 0.92));
      ctx.fillStyle = cg;
      ctx.fillRect(xL - 2, c.topY - 2, c.w + 4, c.h + 4);
      // Alternating Admiralty lighthouse daymark bands tinted in book's pigment
      const bandH = Math.max(12, Math.round(16 * u));
      ctx.fillStyle = rgbStr(bookRgb, pal.isDark ? 0.38 : 0.32);
      for (let y = c.y - bandH; y > c.topY + 4; y -= bandH * 2) {
        ctx.fillRect(xL, y, c.w, bandH * 0.52);
      }
      // Crisp depth/time sounding graduation ticks along the left flank
      ctx.strokeStyle = rgbStr(pal.ink, pal.isDark ? 0.65 : 0.72);
      ctx.lineWidth = 0.85 * u;
      for (let y = c.y - 8 * u, k = 1; y > c.topY + 6; y -= 10 * u, k++) {
        const len = k % 3 === 0 ? Math.min(8 * u, c.w * 0.32) : Math.min(4 * u, c.w * 0.18);
        ctx.beginPath(); ctx.moveTo(xL, y); ctx.lineTo(xL + len, y); ctx.stroke();
      }
    } else if (isLucubration) {
      // LUCUBRATION: Sculpted painted beeswax (poured, twisted, dipped, or fluted per book, like lucubration/month.js!)
      const xL = c.x - c.w / 2, xR = c.x + c.w / 2;
      const cg = ctx.createLinearGradient(xL, 0, xR, 0);
      if (pal.isDark) {
        cg.addColorStop(0, rgbStr(mixRgb(shadedWax, [42, 22, 12], 0.56), 1));
        cg.addColorStop(0.28, rgbStr(shadedWax, 1));
        cg.addColorStop(0.56, rgbStr(highlightCol, 1));
        cg.addColorStop(0.82, rgbStr(mixRgb(shadedWax, [88, 48, 22], 0.35), 1));
        cg.addColorStop(1, rgbStr(mixRgb(shadedWax, [20, 12, 16], 0.72), 1));
      } else {
        cg.addColorStop(0, rgbStr(mixRgb(shadedWax, [140, 122, 92], 0.25), 1));
        cg.addColorStop(0.32, rgbStr(highlightCol, 1));
        cg.addColorStop(0.68, rgbStr(shadedWax, 1));
        cg.addColorStop(1, rgbStr(shadowCol, 1));
      }
      ctx.fillStyle = cg;
      ctx.fillRect(xL - 4, c.topY - 6, c.w + 8, c.h + 12);

      // Crafted wax texture: 0 poured, 1 spiral twisted, 2 dipped rings, 3 fluted ribs
      const made = seedOf(c.slot.mainBook || '') % 4;
      const darkStroke = pal.isDark ? 'rgba(34,14,8,0.34)' : 'rgba(72,54,34,0.24)';
      const lightStroke = pal.isDark ? 'rgba(255,228,176,0.28)' : 'rgba(255,255,250,0.52)';
      if (made === 1) {
        for (let y = c.topY - c.w * 0.3; y < c.y + c.w * 0.4; y += c.w * 0.45) {
          for (const [dy, col] of [[0, darkStroke], [1.6 * u, lightStroke]]) {
            ctx.strokeStyle = col; ctx.lineWidth = Math.max(1.2, c.w * 0.055);
            ctx.beginPath(); ctx.moveTo(xL - 2, y + c.w * 0.42 + dy);
            ctx.bezierCurveTo(xL + c.w * 0.3, y + c.w * 0.4 + dy, xL + c.w * 0.7, y + c.w * 0.06 + dy, xR + 2, y + dy);
            ctx.stroke();
          }
        }
      } else if (made === 2) {
        for (let y = c.topY + c.w * 0.45; y < c.y; y += c.w * 0.42) {
          for (const [dy, col] of [[0, darkStroke], [1.3 * u, lightStroke]]) {
            ctx.strokeStyle = col; ctx.lineWidth = Math.max(1, c.w * 0.04);
            ctx.beginPath(); ctx.ellipse(c.x, y + dy, c.w * 0.52, c.w * 0.12, 0, 0, Math.PI); ctx.stroke();
          }
        }
      } else if (made === 3) {
        for (let i = 1; i < 6; i++) {
          const fx = c.x - Math.cos((i / 6) * Math.PI) * (c.w * 0.48);
          for (const [dx, col] of [[0, darkStroke], [1.4 * u, lightStroke]]) {
            ctx.strokeStyle = col; ctx.lineWidth = Math.max(1, c.w * 0.04);
            ctx.beginPath(); ctx.moveTo(fx + dx, c.topY); ctx.lineTo(fx + dx, c.y); ctx.stroke();
          }
        }
      }
      // Deep velvet darkness settling at the base of tall night candles (lucubration chiaroscuro!)
      if (pal.isDark) {
        const bDark = ctx.createLinearGradient(0, c.topY + c.h * 0.35, 0, c.y);
        bDark.addColorStop(0, 'rgba(18,12,24,0)');
        bDark.addColorStop(1, 'rgba(14,10,22,0.52)');
        ctx.fillStyle = bDark;
        ctx.fillRect(xL - 4, c.topY + c.h * 0.35, c.w + 8, c.h * 0.65);
      }
    } else {
      // MORDANT: Deep woodcut & copperplate chiaroscuro wax with cloisonne-enamel jewel glaze!
      const xL = c.x - c.w / 2, xR = c.x + c.w / 2;
      const cg = ctx.createLinearGradient(xL, 0, xR, 0);
      if (lightSide > 0 && burning && !c.slot.burning) {
        cg.addColorStop(0, rgbStr(shadowCol, 1));
        cg.addColorStop(0.45, rgbStr(shadedWax, 1));
        cg.addColorStop(0.76, rgbStr(highlightCol, 1));
        cg.addColorStop(1, rgbStr(mixRgb(shadedWax, pal.warmLight, prox * 0.5), 1));
      } else {
        cg.addColorStop(0, rgbStr(mixRgb(shadedWax, shadowCol, 0.25), 1));
        cg.addColorStop(0.28, rgbStr(highlightCol, 1));
        cg.addColorStop(0.62, rgbStr(shadedWax, 1));
        cg.addColorStop(1, rgbStr(shadowCol, 1));
      }
      ctx.fillStyle = cg;
      ctx.fillRect(xL - 4, c.topY - 6, c.w + 8, c.h + 12);

      // Cloisonne-like jewel enamel band near the candle's foot (book's rich pigment rimmed in fine dark ink!)
      const enH = Math.max(7, Math.min(13 * u, c.h * 0.1));
      const enY = c.y - enH - 5 * u;
      if (c.h > 44 * u) {
        const eg = ctx.createLinearGradient(xL, 0, xR, 0);
        const jewel = mixRgb(bookRgb, pal.isDark ? [246, 198, 120] : [210, 92, 42], 0.28);
        eg.addColorStop(0, rgbStr(mixRgb(jewel, [18, 12, 10], 0.32), 0.92));
        eg.addColorStop(0.36, rgbStr(mixRgb(jewel, [255, 240, 206], 0.34), 0.96));
        eg.addColorStop(1, rgbStr(mixRgb(jewel, [18, 12, 10], 0.55), 0.92));
        ctx.fillStyle = eg;
        ctx.fillRect(xL - 4, enY, c.w + 8, enH);
        ctx.strokeStyle = rgbStr(pal.ink, 0.85);
        ctx.lineWidth = 1.1 * u;
        ctx.beginPath();
        ctx.moveTo(xL - 2, enY); ctx.lineTo(xR + 2, enY);
        ctx.moveTo(xL - 2, enY + enH); ctx.lineTo(xR + 2, enY + enH);
        ctx.stroke();
      }

      // Heavy carved woodcut curved burin hatching on the shadow flank + deep cross-hatching for dramatic chiaroscuro!
      const shadowRight = !(lightSide > 0 && burning && !c.slot.burning);
      const deepInk = pal.isDark ? [24, 16, 12] : [26, 20, 16];
      ctx.strokeStyle = rgbStr(deepInk, pal.isDark ? 0.72 : 0.78);
      ctx.lineWidth = Math.max(0.9, 1.05 * u);
      const hStep = Math.max(2.6, 3.1 * u);
      for (let y = c.topY + 4; y < c.y - 2; y += hStep) {
        const reach = c.w * (0.42 + 0.22 * Math.sin(y * 0.13 + seed));
        ctx.beginPath();
        if (shadowRight) {
          ctx.moveTo(xR - reach, y + 1.5);
          ctx.quadraticCurveTo(xR - reach * 0.35, y + 3.0, xR + 1, y);
        } else {
          ctx.moveTo(xL + reach, y + 1.5);
          ctx.quadraticCurveTo(xL + reach * 0.35, y + 3.0, xL - 1, y);
        }
        ctx.stroke();
      }
      // Deep cross-hatch woodblock shadow cuts along the darkest rim
      ctx.strokeStyle = rgbStr(deepInk, pal.isDark ? 0.56 : 0.62);
      ctx.lineWidth = 0.85 * u;
      for (let y = c.topY + 8; y < c.y; y += hStep * 1.75) {
        ctx.beginPath();
        if (shadowRight) { ctx.moveTo(xR - c.w * 0.3, y - 5 * u); ctx.lineTo(xR + 1, y + 4 * u); }
        else { ctx.moveTo(xL + c.w * 0.3, y - 5 * u); ctx.lineTo(xL - 1, y + 4 * u); }
        ctx.stroke();
      }
    }

    // Multi-book wax banding when more than one book was read in an evening
    if (c.slot.segments.length > 1 && !isEngine && !isSelvedge && !isHabitus && !isGlossa && !isTacet) {
      for (const seg of c.slot.segments) {
        if (seg.book === c.slot.mainBook) continue;
        const sy1 = c.y - seg.endFrac * c.h, sy2 = c.y - seg.startFrac * c.h;
        ctx.fillStyle = rgbStr(waxInkForBook(seg.book, bookColorFn, pal, themeId), pal.isDark ? 0.48 : 0.36);
        ctx.fillRect(c.x - c.w / 2 - 4, sy1, c.w + 8, sy2 - sy1);
      }
    }

    // Translucent warm flame subsurface glow at the top of today's burning wax + raking light on neighbours!
    if (c.slot.burning && !isEngine && !isGlossa && !isTacet) {
      const wg = ctx.createLinearGradient(0, c.topY, 0, c.topY + Math.min(c.h * 0.56, 68 * u));
      wg.addColorStop(0, rgbStr(pal.warmLight, isLucubration ? 0.82 : 0.68));
      wg.addColorStop(0.45, rgbStr(pal.warmLight, 0.24));
      wg.addColorStop(1, rgbStr(pal.warmLight, 0));
      ctx.fillStyle = wg;
      ctx.fillRect(c.x - c.w / 2 - 4, c.topY, c.w + 8, Math.min(c.h * 0.56, 68 * u));
    } else if (prox > 0.06 && !isEngine && !isGlossa && !isTacet) {
      const lx0 = lightSide > 0 ? c.x + c.w / 2 : c.x - c.w / 2;
      const lx1 = lightSide > 0 ? c.x - c.w * 0.2 : c.x + c.w * 0.2;
      const rg = ctx.createLinearGradient(lx0, 0, lx1, 0);
      rg.addColorStop(0, rgbStr(pal.warmLight, prox * (pal.isDark ? 0.58 : 0.28)));
      rg.addColorStop(0.55, rgbStr(pal.warmLight, prox * (pal.isDark ? 0.16 : 0.08)));
      rg.addColorStop(1, rgbStr(pal.warmLight, 0));
      ctx.fillStyle = rg;
      ctx.fillRect(c.x - c.w / 2 - 4, c.topY, c.w + 8, c.h);
    }

    // Sculpted wax drips clinging from the melted crater lip — every candle theme in its own hand!
    if (!crispShape && !isSelvedge && !isHabitus) {
      for (const d of outline.drips) {
        if (isEngine) {
          // Pure copperplate line-art wax drop (no gradients, hatched vertically like an engraving!)
          ctx.fillStyle = rgbStr(pal.leaf, 1);
          ctx.beginPath();
          ctx.moveTo(d.x - d.w * 0.55, d.y);
          ctx.lineTo(d.x - d.w * 0.42, d.y + d.h - d.w * 0.5);
          ctx.arc(d.x, d.y + d.h - d.w * 0.5, d.w * 0.55, Math.PI, 0, true);
          ctx.lineTo(d.x + d.w * 0.55, d.y);
          ctx.closePath();
          ctx.fill();
          ctx.strokeStyle = rgbStr(pal.ink, 0.86);
          ctx.lineWidth = Math.max(0.8, 0.85 * u);
          ctx.stroke();
          ctx.beginPath();
          ctx.moveTo(d.x + d.w * 0.15, d.y + 2); ctx.lineTo(d.x + d.w * 0.15, d.y + d.h - d.w * 0.3);
          ctx.stroke();
        } else if (isGlossa) {
          // Calligraphic pen-flourish wax run curving gently from the melted lip to a fine teardrop finial!
          ctx.strokeStyle = rgbStr(c.slot.burning ? pal.flame : waxCol, 0.82);
          ctx.lineWidth = Math.max(1.0, 1.25 * u);
          ctx.lineCap = 'round';
          const swing = (d.x < c.x ? -1 : 1) * Math.min(3.5 * u, c.w * 0.1);
          ctx.beginPath();
          ctx.moveTo(d.x, d.y);
          ctx.bezierCurveTo(d.x + swing, d.y + d.h * 0.36, d.x - swing * 0.6, d.y + d.h * 0.72, d.x, d.y + d.h);
          ctx.stroke();
          ctx.fillStyle = rgbStr(c.slot.burning ? pal.flame : waxCol, 0.9);
          ctx.beginPath();
          ctx.ellipse(d.x, d.y + d.h, d.w * 0.36, d.w * 0.55, 0, 0, TAU);
          ctx.fill();
        } else if (isTacet) {
          // Subtle understated engraved wax tear on the organ-pipe lip
          ctx.fillStyle = rgbStr(highlightCol, 0.78);
          ctx.beginPath();
          ctx.moveTo(d.x - d.w * 0.42, d.y);
          ctx.lineTo(d.x - d.w * 0.32, d.y + d.h * 0.72);
          ctx.arc(d.x, d.y + d.h * 0.72, d.w * 0.4, Math.PI, 0, true);
          ctx.lineTo(d.x + d.w * 0.42, d.y);
          ctx.closePath();
          ctx.fill();
          ctx.strokeStyle = rgbStr(pal.ink, 0.42);
          ctx.lineWidth = 0.7 * u;
          ctx.stroke();
        } else {
          ctx.fillStyle = rgbStr(isLegenda ? pal.gold : highlightCol, isLegenda ? 0.72 : 0.88);
          ctx.beginPath();
          ctx.moveTo(d.x - d.w / 2, d.y);
          ctx.lineTo(d.x - d.w * 0.38, d.y + d.h - d.w * 0.5);
          ctx.arc(d.x, d.y + d.h - d.w * 0.5, d.w * 0.52, Math.PI, 0, true);
          ctx.lineTo(d.x + d.w / 2, d.y);
          ctx.closePath();
          ctx.fill();
          ctx.strokeStyle = rgbStr(isLegenda ? pal.you : pal.ink, 0.45);
          ctx.lineWidth = Math.max(0.7, 0.75 * u);
          ctx.stroke();
        }
      }
    }

    ctx.restore(); // end candle clip

    // Outer contour — each theme's true pen/burin/stitch edge!
    if (isLegenda) {
      wetPenStroke(ctx, [...outline.points, outline.points[0]], isFocus ? 2.4 : 1.75, u, seed + 3,
        rgbStr(isFocus ? pal.flame : pal.you, pal.isDark ? 0.9 : 0.92));
      ctx.strokeStyle = rgbStr(pal.gold, 0.96);
      ctx.lineWidth = Math.max(1.6, 2.0 * u);
      ctx.beginPath();
      ctx.moveTo(c.x - c.w * 0.4, c.topY + 2);
      ctx.quadraticCurveTo(c.x, c.topY + Math.min(7, c.w * 0.18), c.x + c.w * 0.4, c.topY + 2);
      ctx.stroke();
    } else if (isEngine) {
      // Engraved outer silhouette + cross-section saucer dish resting cleanly from c.y to tableY!
      ctx.strokeStyle = rgbStr(isFocus ? pal.accent : pal.ink, 0.94);
      ctx.lineWidth = Math.max(1.2, (isFocus ? 1.8 : 1.3) * u);
      ctx.stroke(clipPath);
      drawArtisanalHolder(ctx, themeId, c.x, c.holder, pal, u, { burning: c.slot.burning, focus: isFocus, prox, farGloom });
    } else if (isGlossa) {
      ctx.strokeStyle = rgbStr(isFocus ? pal.accent : pal.ink, isFocus ? 0.96 : 0.88);
      ctx.lineWidth = Math.max(1.05, (isFocus ? 1.85 : 1.15) * u);
      ctx.lineJoin = 'round';
      ctx.stroke(clipPath);
      drawArtisanalHolder(ctx, themeId, c.x, c.holder, pal, u, { burning: c.slot.burning, focus: isFocus, prox, farGloom });
    } else if (isSelvedge) {
      ctx.strokeStyle = rgbStr(isFocus ? pal.accent : pal.ink, pal.isDark ? 0.74 : 0.82);
      ctx.lineWidth = Math.max(1.1, 1.3 * u);
      ctx.stroke(clipPath);
      ctx.strokeStyle = rgbStr(shadedWax, 0.85);
      ctx.lineWidth = 0.9 * u;
      for (let fx = c.x - c.w * 0.42; fx <= c.x + c.w * 0.42; fx += Math.max(3, 3.8 * u)) {
        ctx.beginPath(); ctx.moveTo(fx, c.topY + 1); ctx.lineTo(fx + (r() - 0.5) * 2 * u, c.topY - (2 + r() * 3) * u); ctx.stroke();
      }
    } else {
      ctx.strokeStyle = rgbStr(isFocus ? pal.accent : pal.ink, isFocus ? 0.96 : (pal.isDark ? 0.72 * farGloom : 0.88));
      ctx.lineWidth = Math.max(1.0, (isFocus ? 2.0 : (isMordant ? 1.75 : 1.2)) * u);
      ctx.lineJoin = 'round';
      ctx.stroke(clipPath);
    }

    // Tacet: curved wax saucer resting on the staff + bold tilted engraved musical notehead oval!
    if (isTacet) {
      drawArtisanalHolder(ctx, themeId, c.x, c.holder, pal, u, { burning: c.slot.burning, focus: isFocus, prox, farGloom });
      ctx.save();
      ctx.translate(c.x, tableY + 2 * u);
      ctx.rotate(-0.32);
      ctx.fillStyle = rgbStr(c.slot.burning || isFocus ? pal.flame : pal.ink, 0.94);
      ctx.beginPath();
      ctx.ellipse(0, 0, Math.min(c.w * 0.52, 11 * u), Math.min(c.w * 0.34, 7 * u), 0, 0, TAU);
      ctx.fill();
      ctx.restore();
    }

    // Melted top crater dish rim highlight
    if (!isLegenda && !isSelvedge) {
      ctx.strokeStyle = rgbStr(isEngine ? pal.ink : (isMordant ? pal.warmLight : highlightCol), isEngine ? 0.55 : (pal.isDark ? 0.58 * farGloom : 0.78));
      ctx.lineWidth = Math.max(0.85, 1.05 * u);
      ctx.beginPath();
      ctx.moveTo(c.x - c.w * 0.36, c.topY + 2);
      ctx.quadraticCurveTo(c.x, c.topY + Math.min(6, c.w * 0.16), c.x + c.w * 0.36, c.topY + 2);
      ctx.stroke();
    }

    // Pause notch signatures (each theme's native interruption mark!)
    for (const nt of c.slot.notches) {
      const ny = c.y - nt.at * c.h;
      if (ny <= c.topY + 6 || ny >= c.y - 6) continue;
      if (isTacet) {
        // Engraved musical caesura (//) breath mark in vermilion!
        ctx.strokeStyle = rgbStr(pal.flame, 0.95);
        ctx.lineWidth = Math.max(1.4, 1.6 * u);
        const nx = c.x + c.w / 2 + 2;
        ctx.beginPath();
        ctx.moveTo(nx, ny + 4 * u); ctx.lineTo(nx + 4 * u, ny - 5 * u);
        ctx.moveTo(nx + 3.8 * u, ny + 4 * u); ctx.lineTo(nx + 7.8 * u, ny - 5 * u);
        ctx.stroke();
      } else if (isHabitus) {
        // Carmine specimen determination pin with tiny pinhead dot!
        const px0 = c.x + c.w / 2 - outline.notchDepth;
        const px1 = c.x + c.w / 2 + 9 * u;
        ctx.strokeStyle = rgbStr(pal.accent, 0.92);
        ctx.lineWidth = 1.2 * u;
        ctx.beginPath(); ctx.moveTo(px0, ny); ctx.lineTo(px1, ny); ctx.stroke();
        ctx.fillStyle = rgbStr(pal.accent, 0.95);
        ctx.beginPath(); ctx.arc(px1, ny, 2.4 * u, 0, TAU); ctx.fill();
      } else if (isSelvedge) {
        // Crimson whip-stitch binding the selvedge notch
        ctx.strokeStyle = rgbStr(pal.you, 0.92);
        ctx.lineWidth = 1.3 * u;
        ctx.beginPath();
        ctx.moveTo(c.x + c.w / 2 - outline.notchDepth, ny - 2 * u);
        ctx.lineTo(c.x + c.w / 2 + 2 * u, ny + 2 * u);
        ctx.moveTo(c.x + c.w / 2 - outline.notchDepth, ny + 2 * u);
        ctx.lineTo(c.x + c.w / 2 + 2 * u, ny - 2 * u);
        ctx.stroke();
      } else if (isEngine || isGlossa || isFairsheet) {
        ctx.strokeStyle = rgbStr(pal.flame, 0.9);
        ctx.lineWidth = 1.2 * u;
        ctx.beginPath();
        ctx.moveTo(c.x + c.w / 2 - outline.notchDepth, ny);
        ctx.lineTo(c.x + c.w / 2 + 5 * u, ny);
        ctx.stroke();
        if (isGlossa) {
          ctx.fillStyle = rgbStr(pal.flame, 0.95);
          ctx.beginPath(); ctx.arc(c.x + c.w / 2 + 7 * u, ny, 1.5 * u, 0, TAU); ctx.fill();
        }
      } else {
        ctx.strokeStyle = rgbStr(pal.ink, pal.isDark ? 0.62 : 0.72);
        ctx.lineWidth = Math.max(0.95, 1.1 * u);
        ctx.beginPath();
        ctx.moveTo(c.x + c.w / 2 - outline.notchDepth, ny);
        ctx.lineTo(c.x + c.w / 2 - outline.notchDepth - Math.min(5, c.w * 0.14), ny + 0.5);
        ctx.stroke();
      }
    }

    // Crooked charred wick on burnt evenings; upright wick on today's burning candle
    const tip = wickTipOf(c, seed);
    ctx.strokeStyle = rgbStr(isLegenda ? pal.you : pal.ink, pal.isDark ? 0.9 * farGloom : 0.94);
    ctx.lineWidth = Math.max(1.2, 1.5 * u);
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(c.x, c.topY + 3);
    ctx.quadraticCurveTo(tip.mx, tip.my, tip.x, tip.y);
    ctx.stroke();
    if (tip.crooked) {
      ctx.fillStyle = rgbStr(pal.ink, pal.isDark ? 0.9 * farGloom : 0.95);
      ctx.beginPath(); ctx.arc(tip.x, tip.y, Math.max(1.3, 1.6 * u), 0, TAU); ctx.fill();
    }

    // Flame aura / Ember / Lucubration day smoke / Spent streak smoke
    if (c.slot.burning) {
      drawEngravedFlameAura(ctx, themeId, c.x, c.wickY, (1.05 + 0.45 * near) * u, pal);
      if (isLucubration && !pal.isDark) {
        drawLucubrationSmoke(ctx, c.x + 1 * u, c.wickY - 28 * u, u, seed);
      }
    } else if (c.slot.ember) {
      ctx.fillStyle = rgbStr(pal.flame, 0.94);
      ctx.beginPath(); ctx.arc(tip.x, tip.y, 2.5 * u, 0, TAU); ctx.fill();
      ctx.fillStyle = rgbStr(pal.flame, 0.26);
      ctx.beginPath(); ctx.arc(tip.x, tip.y, 6.5 * u, 0, TAU); ctx.fill();
    } else if (c.slot.chain && c.slot.date === c.slot.chain.end && !c.slot.chain.active) {
      ctx.strokeStyle = rgbStr(pal.soft, 0.44);
      ctx.lineWidth = Math.max(0.85, 0.95 * u);
      ctx.beginPath();
      ctx.moveTo(tip.x, tip.y - 2);
      ctx.bezierCurveTo(tip.x - 4 * u, tip.y - 11 * u, tip.x + 5 * u, tip.y - 19 * u, tip.x + 1 * u, tip.y - 28 * u);
      ctx.stroke();
    }

    if (isFocus) {
      ctx.strokeStyle = rgbStr(pal.accent, 0.95);
      ctx.lineWidth = Math.max(2, 2.2 * u);
      ctx.beginPath();
      ctx.moveTo(c.x - Math.max(8, c.w * 0.55), tableY + 3 * u);
      ctx.lineTo(c.x + Math.max(8, c.w * 0.55), tableY + 3 * u);
      ctx.stroke();
    }

    ctx.restore();
  }

  // 4. Resting book & unburnt wax column at the table's right end
  if (book) {
    const bookDist = burning ? Math.hypot((book.x + book.w * 0.25) - burning.x, (book.y - burning.wickY) * 0.5) : Infinity;
    const bookProx = burning ? clamp(1 - bookDist / Math.max(360 * u, W * 0.54), 0.16 * near, 1) : 0;
    const flameLight = burning
      ? { x: burning.x, y: burning.wickY, strength: bookProx, color: pal.warmLight }
      : null;
    drawBookAndUnburntWax(ctx, themeId, book, pal, bookColorFn(table.currentBook.id), u, foreEdge, { flameLight, near });
  }
}

function drawEngravedFlameAura(ctx, themeId, x, wickY, scale, pal) {
  const cy = wickY - 13 * scale;
  ctx.save();
  if (themeId === 'mordant') {
    if (pal.isDark) {
      const rg = ctx.createRadialGradient(x, cy, 2 * scale, x, cy, 38 * scale);
      rg.addColorStop(0, rgbStr(pal.flameCore, 0.82));
      rg.addColorStop(0.35, rgbStr(pal.flame, 0.56));
      rg.addColorStop(1, rgbStr(pal.flame, 0));
      ctx.fillStyle = rg;
      ctx.beginPath(); ctx.arc(x, cy, 38 * scale, 0, TAU); ctx.fill();
    }
    // Pure crisp engraved woodcut sun-rays (ZERO airbrush gradient on Mordant day!)
    for (let i = 0; i < 16; i++) {
      const a = -Math.PI + (i / 15) * Math.PI * 1.28 - Math.PI * 0.14;
      const r0 = 14 * scale, r1 = (i % 2 === 0 ? 31 : 21) * scale;
      ctx.strokeStyle = rgbStr(i % 2 === 0 ? pal.flame : (pal.isDark ? pal.warmLight : pal.ink), pal.isDark ? 0.86 : 0.78);
      ctx.lineWidth = Math.max(0.9, (i % 2 === 0 ? 1.2 : 0.85) * scale);
      ctx.beginPath();
      ctx.moveTo(x + Math.cos(a) * r0, cy + Math.sin(a) * r0);
      ctx.lineTo(x + Math.cos(a) * r1, cy + Math.sin(a) * r1);
      ctx.stroke();
    }
  } else if (themeId === 'legenda') {
    const rg = ctx.createRadialGradient(x, cy, 2 * scale, x, cy, 32 * scale);
    rg.addColorStop(0, rgbStr(pal.gold, pal.isDark ? 0.44 : 0.3));
    rg.addColorStop(0.6, rgbStr(pal.gold, 0.1));
    rg.addColorStop(1, rgbStr(pal.gold, 0));
    ctx.fillStyle = rg;
    ctx.beginPath(); ctx.arc(x, cy, 32 * scale, 0, TAU); ctx.fill();
    ctx.strokeStyle = rgbStr(pal.gold, 0.94);
    ctx.lineWidth = Math.max(1.2, 1.4 * scale);
    ctx.beginPath(); ctx.arc(x, cy, 17 * scale, 0, TAU); ctx.stroke();
    ctx.setLineDash([2.2 * scale, 3.2 * scale]);
    ctx.beginPath(); ctx.arc(x, cy, 24 * scale, 0, TAU); ctx.stroke();
    ctx.setLineDash([]);
    ctx.fillStyle = rgbStr(pal.gold, 0.96);
    for (const [ox, oy, sr] of [[-25, -7, 4.2], [25, -10, 3.6], [0, -30, 4.6], [-15, -24, 2.5], [16, -23, 2.5]]) {
      drawFourPointStar(ctx, x + ox * scale, cy + oy * scale, sr * scale);
    }
  } else if (themeId === 'lucubration') {
    if (pal.isDark) {
      // Painterly warm glowing flame aura + real blue-violet flame core base (like lucubration/month.js!)
      const rg = ctx.createRadialGradient(x, cy, 2 * scale, x, cy, 52 * scale);
      rg.addColorStop(0, 'rgba(255,244,204,0.85)');
      rg.addColorStop(0.24, 'rgba(255,168,68,0.52)');
      rg.addColorStop(0.6, 'rgba(220,108,38,0.16)');
      rg.addColorStop(1, 'rgba(220,108,38,0)');
      ctx.fillStyle = rg;
      ctx.beginPath(); ctx.arc(x, cy, 52 * scale, 0, TAU); ctx.fill();
      ctx.fillStyle = 'rgba(70,96,210,0.68)';
      ctx.beginPath(); ctx.ellipse(x, wickY - 3 * scale, 5.5 * scale, 2.8 * scale, 0, 0, TAU); ctx.fill();
    } else {
      const rg = ctx.createRadialGradient(x, cy, 1 * scale, x, cy, 24 * scale);
      rg.addColorStop(0, 'rgba(255,220,124,0.45)');
      rg.addColorStop(1, 'rgba(255,220,124,0)');
      ctx.fillStyle = rg;
      ctx.beginPath(); ctx.arc(x, cy, 24 * scale, 0, TAU); ctx.fill();
    }
  } else if (themeId === 'engine') {
    // Compass-drawn vermilion solar/lantern protractor arc with degree ticks (pure line art!)
    ctx.strokeStyle = rgbStr(pal.flame, 0.88);
    ctx.lineWidth = Math.max(0.9, 1 * scale);
    ctx.beginPath(); ctx.arc(x, cy, 18 * scale, Math.PI * 0.9, Math.PI * 2.1); ctx.stroke();
    ctx.setLineDash([2 * scale, 3 * scale]);
    ctx.beginPath(); ctx.arc(x, cy, 28 * scale, Math.PI * 0.85, Math.PI * 2.15); ctx.stroke();
    ctx.setLineDash([]);
    for (let i = 0; i <= 14; i++) {
      const a = Math.PI * 0.9 + (i / 14) * Math.PI * 1.2;
      const r0 = 15 * scale, r1 = (i % 2 === 0 ? 28 : 22) * scale;
      ctx.beginPath();
      ctx.moveTo(x + Math.cos(a) * r0, cy + Math.sin(a) * r0);
      ctx.lineTo(x + Math.cos(a) * r1, cy + Math.sin(a) * r1);
      ctx.stroke();
    }
  } else if (themeId === 'fairsheet') {
    // Admiralty lighthouse lantern ring & crisp star-point rays
    const rg = ctx.createRadialGradient(x, cy, 2 * scale, x, cy, 32 * scale);
    rg.addColorStop(0, rgbStr(pal.flame, 0.56));
    rg.addColorStop(1, rgbStr(pal.flame, 0));
    ctx.fillStyle = rg;
    ctx.beginPath(); ctx.arc(x, cy, 32 * scale, 0, TAU); ctx.fill();
    ctx.strokeStyle = rgbStr(pal.flame, 0.9);
    ctx.lineWidth = 1.0 * scale;
    ctx.beginPath(); ctx.arc(x, cy, 16 * scale, 0, TAU); ctx.stroke();
    for (let i = 0; i < 8; i++) {
      const a = (i / 8) * TAU;
      ctx.beginPath();
      ctx.moveTo(x + Math.cos(a) * 16 * scale, cy + Math.sin(a) * 16 * scale);
      ctx.lineTo(x + Math.cos(a) * (i % 2 === 0 ? 29 : 22) * scale, cy + Math.sin(a) * (i % 2 === 0 ? 29 : 22) * scale);
      ctx.stroke();
    }
  } else if (themeId === 'glossa') {
    // Concentric Wuxing commentary rings (solid record ring + dotted inference ring + cardinal hair-ticks)
    ctx.strokeStyle = rgbStr(pal.flame, 0.88);
    ctx.lineWidth = 1.0 * scale;
    ctx.beginPath(); ctx.arc(x, cy, 17 * scale, 0, TAU); ctx.stroke();
    ctx.setLineDash([1.6 * scale, 3.4 * scale]);
    ctx.beginPath(); ctx.arc(x, cy, 25 * scale, 0, TAU); ctx.stroke();
    ctx.setLineDash([]);
    for (const a of [0, Math.PI / 2, Math.PI, Math.PI * 1.5]) {
      ctx.beginPath();
      ctx.moveTo(x + Math.cos(a) * 25 * scale, cy + Math.sin(a) * 25 * scale);
      ctx.lineTo(x + Math.cos(a) * 31 * scale, cy + Math.sin(a) * 31 * scale);
      ctx.stroke();
    }
  } else if (themeId === 'habitus') {
    // Radial ring of lithographic dotted stipple hairs (exact signature of habitus/nothing.js!)
    ctx.fillStyle = rgbStr(pal.flame, 0.9);
    const r = dice(577);
    for (let i = 0; i < 24; i++) {
      const a = Math.PI * 0.82 + (i / 23) * Math.PI * 1.36;
      const len = (14 + 16 * r()) * scale;
      for (let q = 13 * scale; q < 13 * scale + len; q += 3.8 * scale) {
        ctx.globalAlpha = 0.85 - 0.55 * (q / (42 * scale));
        ctx.beginPath();
        ctx.arc(x + Math.cos(a) * q, cy + Math.sin(a) * q, 1.05 * scale, 0, TAU);
        ctx.fill();
      }
    }
    ctx.globalAlpha = 1;
  } else if (themeId === 'selvedge') {
    // Saffron-gold hand-embroidered radial satin-stitch rays!
    ctx.strokeStyle = rgbStr(pal.warmLight, 0.92);
    ctx.lineCap = 'round';
    for (let i = 0; i < 15; i++) {
      const a = Math.PI * 0.85 + (i / 14) * Math.PI * 1.3;
      const r0 = 14 * scale, r1 = (i % 2 === 0 ? 28 : 21) * scale;
      ctx.lineWidth = (i % 2 === 0 ? 2.2 : 1.4) * scale;
      ctx.beginPath();
      ctx.moveTo(x + Math.cos(a) * r0, cy + Math.sin(a) * r0);
      ctx.lineTo(x + Math.cos(a) * r1, cy + Math.sin(a) * r1);
      ctx.stroke();
    }
  } else if (themeId === 'tacet') {
    // Bold unmistakable tapered calligraphic musical fermata arc + flanking acoustic hairpins (< >)
    ctx.fillStyle = rgbStr(pal.flame, 0.96);
    ctx.beginPath();
    ctx.moveTo(x - 27 * scale, cy + 4 * scale);
    ctx.quadraticCurveTo(x, cy - 33 * scale, x + 27 * scale, cy + 4 * scale);
    ctx.quadraticCurveTo(x, cy - 23 * scale, x - 27 * scale, cy + 4 * scale);
    ctx.closePath();
    ctx.fill();
    ctx.strokeStyle = rgbStr(pal.ink, 0.62);
    ctx.lineWidth = 1.15 * scale;
    ctx.beginPath();
    ctx.moveTo(x - 46 * scale, cy); ctx.lineTo(x - 31 * scale, cy - 4.5 * scale);
    ctx.moveTo(x - 46 * scale, cy); ctx.lineTo(x - 31 * scale, cy + 4.5 * scale);
    ctx.moveTo(x + 46 * scale, cy); ctx.lineTo(x + 31 * scale, cy - 4.5 * scale);
    ctx.moveTo(x + 46 * scale, cy); ctx.lineTo(x + 31 * scale, cy + 4.5 * scale);
    ctx.stroke();
  }
  ctx.restore();
}

function drawBookAndUnburntWax(ctx, themeId, book, pal, bookColorStr, u, foreEdge = null, { flameLight = null, near = 0 } = {}) {
  const isEngine = themeId === 'engine';
  const isMordant = themeId === 'mordant';
  const isLegenda = themeId === 'legenda';
  const isLucubration = themeId === 'lucubration';
  const isHabitus = themeId === 'habitus';
  const isSelvedge = themeId === 'selvedge';
  const cloth = parseRgb(bookColorStr, pal.accent);

  ctx.save();
  const ux0 = book.waxX - book.waxW / 2, uy0 = book.waxTopY;
  if (book.waxH > 0) {
    const coneH = book.finished ? 2 * u : Math.min(10 * u, book.waxW * 0.28);
    const shoulder = new Path2D();
    shoulder.moveTo(ux0, book.waxBaseY);
    shoulder.lineTo(ux0, uy0 + coneH);
    shoulder.lineTo(ux0 + book.waxW * 0.22, uy0);
    shoulder.lineTo(ux0 + book.waxW * 0.78, uy0);
    shoulder.lineTo(ux0 + book.waxW, uy0 + coneH);
    shoulder.lineTo(ux0 + book.waxW, book.waxBaseY);
    shoulder.closePath();

    if (!isEngine && themeId !== 'glossa' && themeId !== 'tacet') {
      ctx.fillStyle = rgbStr(pal.isDark ? [0, 0, 0] : pal.ink, pal.isDark ? 0.36 : 0.13);
      ctx.beginPath();
      ctx.ellipse(book.waxX + book.waxW * 0.12, book.tableY + 2 * u, (book.waxHolder?.w || book.waxW) * 0.56, Math.max(2.5, 3.2 * u), 0, 0, TAU);
      ctx.fill();
    }
    drawArtisanalHolder(ctx, themeId, book.waxX, book.waxHolder, pal, u, { burning: false, focus: false, prox: (flameLight?.strength || 0) * 0.45 });

    ctx.save();
    ctx.clip(shoulder);
    if (isEngine) {
      // PAPER ENGINE: Copperplate line-engraved folded-paper unburnt taper with degree graduations & gules collar.
      ctx.fillStyle = rgbStr(pal.leaf, 1);
      ctx.fillRect(ux0, uy0, book.waxW, book.waxH);
      // Center vertical paper-fold crease line
      ctx.strokeStyle = rgbStr(pal.ink, pal.isDark ? 0.36 : 0.30);
      ctx.lineWidth = 0.85 * u;
      ctx.beginPath();
      ctx.moveTo(book.waxX, uy0);
      ctx.lineTo(book.waxX, book.waxBaseY);
      ctx.stroke();
      // Right-flank copperplate horizontal hatching
      ctx.strokeStyle = rgbStr(pal.ink, pal.isDark ? 0.68 : 0.48);
      ctx.lineWidth = 1.0 * u;
      for (let y = uy0 + coneH + 4; y < book.waxBaseY - 3; y += 5 * u) {
        ctx.beginPath(); ctx.moveTo(book.waxX + 1.5, y); ctx.lineTo(ux0 + book.waxW, y); ctx.stroke();
      }
      // Left-flank vernier degree graduation ticks
      ctx.strokeStyle = rgbStr(pal.ink, pal.isDark ? 0.54 : 0.50);
      let gi = 0;
      for (let y = book.waxBaseY - 6 * u; y > uy0 + coneH + 4 * u; y -= 6 * u, gi++) {
        const len = (gi % 5 === 0 ? 0.34 : 0.18) * book.waxW;
        ctx.beginPath(); ctx.moveTo(ux0, y); ctx.lineTo(ux0 + len, y); ctx.stroke();
      }
      // Gules index band near the foot
      if (book.waxH > 38 * u) {
        const by = book.waxBaseY - Math.min(18 * u, book.waxH * 0.16);
        const bh = Math.max(5, 6.5 * u);
        ctx.fillStyle = rgbStr(pal.accent, pal.isDark ? 0.84 : 0.88);
        ctx.fillRect(ux0, by, book.waxW, bh);
      }
    } else if (isHabitus) {
      // HABITUS: Lithographic stone stipple-shaded unburnt taper with stage-micrometer scale ticks & pinned carmine collector's slip.
      ctx.fillStyle = rgbStr(pal.leaf, 1);
      ctx.fillRect(ux0, uy0, book.waxW, book.waxH);
      const r = dice(881);
      const dots = Math.min(480, Math.max(180, Math.round((book.waxW * book.waxH) / 14)));
      ctx.fillStyle = rgbStr(pal.ink, pal.isDark ? 0.68 : 0.64);
      for (let k = 0; k < dots; k++) {
        const uq = r();
        if (r() > uq * 0.92) continue;
        ctx.fillRect(ux0 + uq * book.waxW, uy0 + coneH + r() * (book.waxH - coneH), 1.05 * u, 1.05 * u);
      }
      // Fine stage-micrometer graduation ticks along the left edge
      ctx.strokeStyle = rgbStr(pal.ink, pal.isDark ? 0.56 : 0.52);
      ctx.lineWidth = 0.8 * u;
      let ti = 0;
      for (let y = book.waxBaseY - 6 * u; y > uy0 + coneH + 4 * u; y -= 6 * u, ti++) {
        const len = (ti % 5 === 0 ? 0.28 : 0.14) * book.waxW;
        ctx.beginPath(); ctx.moveTo(ux0, y); ctx.lineTo(ux0 + len, y); ctx.stroke();
      }
      // Small pinned specimen label band with a round carmine pinhead near the foot
      if (book.waxH > 42 * u) {
        const ly = book.waxBaseY - Math.min(24 * u, book.waxH * 0.2);
        const lh = Math.max(10, 12 * u);
        ctx.fillStyle = rgbStr(pal.isDark ? [34, 38, 42] : [250, 249, 242], 0.96);
        ctx.fillRect(ux0 + 2 * u, ly, book.waxW - 4 * u, lh);
        ctx.strokeStyle = rgbStr(pal.ink, 0.55);
        ctx.lineWidth = 0.75 * u;
        ctx.strokeRect(ux0 + 2 * u, ly, book.waxW - 4 * u, lh);
        ctx.fillStyle = rgbStr(pal.accent, 0.95);
        ctx.beginPath();
        ctx.arc(book.waxX, ly + lh * 0.5, Math.max(2, 2.3 * u), 0, TAU);
        ctx.fill();
      }
    } else if (isLegenda) {
      // LEGENDA: Carta-nera / salt-pan body hatched in diagonal warm-ochre & Admiralty-blue coloured pencil with gold-leaf foot band.
      ctx.fillStyle = rgbStr(pal.leaf, 1);
      ctx.fillRect(ux0, uy0, book.waxW, book.waxH);
      const r = dice(419);
      const gap = Math.max(3.2, 3.8 * u);
      const rise = book.waxW * 0.95;
      const basePencil = pal.isDark ? mixRgb(pal.ink, pal.gold, 0.34) : mixRgb(pal.unburnt, pal.gold, 0.24);
      ctx.lineCap = 'round';
      for (let y = uy0; y < book.waxBaseY + rise; y += gap) {
        ctx.strokeStyle = rgbStr(basePencil, (pal.isDark ? 0.30 : 0.42) + 0.24 * r());
        ctx.lineWidth = Math.max(1.0, (1.05 + 0.65 * r()) * u);
        ctx.beginPath();
        ctx.moveTo(ux0 - 2, y + (r() - 0.5) * 2.2);
        ctx.lineTo(ux0 + book.waxW + 2, y - rise + (r() - 0.5) * 2.2);
        ctx.stroke();
      }
      // Admiralty-blue cross-pencilled shadow flank on the right
      const crossDrop = book.waxW * 0.58;
      for (let y = uy0 - crossDrop * 0.5; y < book.waxBaseY + 4; y += gap * 1.45) {
        ctx.strokeStyle = rgbStr(pal.you, pal.isDark ? 0.38 : 0.28);
        ctx.lineWidth = Math.max(0.9, 1.0 * u);
        ctx.beginPath();
        ctx.moveTo(book.waxX - book.waxW * 0.06, y);
        ctx.lineTo(ux0 + book.waxW + 2, y + crossDrop);
        ctx.stroke();
      }
      // Warm gold-yolk pencil rim along the left edge + reading ticks
      ctx.strokeStyle = rgbStr(pal.gold, pal.isDark ? 0.58 : 0.65);
      ctx.lineWidth = Math.max(0.85, 0.95 * u);
      for (let y = book.waxBaseY - 14 * u; y > uy0 + coneH + 6 * u; y -= 16 * u) {
        ctx.beginPath(); ctx.moveTo(ux0 + book.waxW * 0.64, y); ctx.lineTo(ux0 + book.waxW, y); ctx.stroke();
      }
      if (book.waxH > 32 * u) {
        const bandH = Math.max(4.5, 5.5 * u), bandY = book.waxBaseY - Math.min(18 * u, book.waxH * 0.16);
        const gg = ctx.createLinearGradient(ux0, 0, ux0 + book.waxW, 0);
        gg.addColorStop(0, rgbStr(mixRgb(pal.gold, pal.table, 0.32), 0.9));
        gg.addColorStop(0.4, rgbStr([255, 244, 174], 0.94));
        gg.addColorStop(1, rgbStr(mixRgb(pal.gold, pal.table, 0.44), 0.9));
        ctx.fillStyle = gg;
        ctx.fillRect(ux0 - 2, bandY, book.waxW + 4, bandH);
        ctx.strokeStyle = rgbStr(pal.you, 0.8);
        ctx.lineWidth = 0.85 * u;
        ctx.beginPath();
        ctx.moveTo(ux0, bandY); ctx.lineTo(ux0 + book.waxW, bandY);
        ctx.moveTo(ux0, bandY + bandH); ctx.lineTo(ux0 + book.waxW, bandY + bandH);
        ctx.stroke();
      }
    } else if (isLucubration) {
      // LUCUBRATION: Sculpted beeswax raked by upper-right lamplight over velvet mezzotint shadow and dipped rings.
      const waxMid = pal.isDark ? mixRgb(pal.unburnt, [186, 134, 78], 0.55) : mixRgb(pal.unburnt, [214, 186, 138], 0.4);
      const waxLit = pal.isDark ? mixRgb(pal.accent, [252, 232, 192], 0.45) : mixRgb(waxMid, [255, 250, 238], 0.55);
      const waxDark = pal.isDark ? [24, 19, 17] : mixRgb(waxMid, [96, 74, 52], 0.35);
      const ug = ctx.createLinearGradient(ux0, 0, ux0 + book.waxW, 0);
      if (pal.isDark) {
        ug.addColorStop(0, rgbStr(waxDark, 1));
        ug.addColorStop(0.26, rgbStr(mixRgb(waxDark, waxMid, 0.45), 1));
        ug.addColorStop(0.64, rgbStr(waxMid, 1));
        ug.addColorStop(0.86, rgbStr(waxLit, 1));
        ug.addColorStop(1, rgbStr(mixRgb(waxMid, [46, 26, 16], 0.52), 1));
      } else {
        ug.addColorStop(0, rgbStr(waxDark, 0.95));
        ug.addColorStop(0.32, rgbStr(waxLit, 1));
        ug.addColorStop(0.72, rgbStr(waxMid, 1));
        ug.addColorStop(1, rgbStr(waxDark, 0.95));
      }
      ctx.fillStyle = ug;
      ctx.fillRect(ux0, uy0, book.waxW, book.waxH);
      // Hand-dipped beeswax rings (matching Lucubration's crafted candles)
      const darkRing = pal.isDark ? 'rgba(18, 12, 14, 0.36)' : 'rgba(72, 54, 34, 0.2)';
      const litRing = pal.isDark ? 'rgba(255, 224, 168, 0.24)' : 'rgba(255, 252, 242, 0.46)';
      for (let y = uy0 + coneH + book.waxW * 0.42; y < book.waxBaseY - 4; y += Math.max(10 * u, book.waxW * 0.44)) {
        for (const [dy, col] of [[0, darkRing], [1.2 * u, litRing]]) {
          ctx.strokeStyle = col;
          ctx.lineWidth = Math.max(0.9, book.waxW * 0.036);
          ctx.beginPath();
          ctx.ellipse(book.waxX, y + dy, book.waxW * 0.52, book.waxW * 0.11, 0, 0, Math.PI);
          ctx.stroke();
        }
      }
      // Subtle mezzotint burr grain + chiaroscuro settling at the base by night
      const r = dice(733);
      const specks = Math.min(340, Math.max(90, Math.round((book.waxW * book.waxH) / 14)));
      for (let k = 0; k < specks; k++) {
        const uq = r(), vq = r();
        ctx.fillStyle = uq > 0.62
          ? rgbStr(pal.accent, pal.isDark ? 0.16 : 0.1)
          : (pal.isDark ? 'rgba(10, 8, 12, 0.28)' : 'rgba(48, 36, 24, 0.12)');
        ctx.fillRect(ux0 + uq * book.waxW, uy0 + vq * book.waxH, 1.1 * u, 1.1 * u);
      }
      if (pal.isDark) {
        const bDark = ctx.createLinearGradient(0, uy0 + book.waxH * 0.38, 0, book.waxBaseY);
        bDark.addColorStop(0, 'rgba(16, 12, 18, 0)');
        bDark.addColorStop(1, 'rgba(12, 9, 14, 0.58)');
        ctx.fillStyle = bDark;
        ctx.fillRect(ux0, uy0 + book.waxH * 0.38, book.waxW, book.waxH * 0.62);
      }
    } else if (isMordant) {
      // MORDANT: Carved woodcut & copperplate unburnt beeswax taper with curved burin hatching and quiet madder cloisonne foot band.
      const waxLit = pal.isDark ? mixRgb(pal.unburnt, [238, 206, 158], 0.44) : mixRgb(pal.unburnt, [252, 246, 230], 0.52);
      const waxMid = pal.isDark ? mixRgb(pal.unburnt, [156, 118, 84], 0.48) : mixRgb(pal.unburnt, [218, 198, 166], 0.44);
      const waxShad = pal.isDark ? [34, 24, 19] : mixRgb(pal.unburnt, [132, 102, 74], 0.46);
      const ug = ctx.createLinearGradient(ux0, 0, ux0 + book.waxW, 0);
      ug.addColorStop(0, rgbStr(mixRgb(waxMid, waxShad, 0.22), 1));
      ug.addColorStop(0.28, rgbStr(waxLit, 1));
      ug.addColorStop(0.64, rgbStr(waxMid, 1));
      ug.addColorStop(1, rgbStr(waxShad, 1));
      ctx.fillStyle = ug;
      ctx.fillRect(ux0, uy0, book.waxW, book.waxH);

      // Quiet madder/copper cloisonne enamel band near the foot (matching Mordant's evening candles)
      const enH = Math.max(6, Math.min(11 * u, book.waxH * 0.1));
      const enY = book.waxBaseY - enH - 5 * u;
      if (book.waxH > 40 * u) {
        const jewel = pal.isDark ? [158, 72, 42] : [168, 76, 44];
        const eg = ctx.createLinearGradient(ux0, 0, ux0 + book.waxW, 0);
        eg.addColorStop(0, rgbStr(mixRgb(jewel, [20, 14, 11], 0.32), 0.92));
        eg.addColorStop(0.36, rgbStr(mixRgb(jewel, [252, 232, 198], 0.28), 0.94));
        eg.addColorStop(1, rgbStr(mixRgb(jewel, [20, 14, 11], 0.54), 0.92));
        ctx.fillStyle = eg;
        ctx.fillRect(ux0 - 2, enY, book.waxW + 4, enH);
        ctx.strokeStyle = rgbStr(pal.ink, 0.8);
        ctx.lineWidth = 1.0 * u;
        ctx.beginPath();
        ctx.moveTo(ux0, enY); ctx.lineTo(ux0 + book.waxW, enY);
        ctx.moveTo(ux0, enY + enH); ctx.lineTo(ux0 + book.waxW, enY + enH);
        ctx.stroke();
      }

      // Carved woodcut curved burin hatching along the right shadow flank
      const deepInk = pal.isDark ? [24, 16, 12] : [36, 26, 20];
      const hStep = Math.max(2.8, 3.3 * u);
      ctx.strokeStyle = rgbStr(deepInk, pal.isDark ? 0.68 : 0.62);
      ctx.lineWidth = Math.max(0.85, 0.98 * u);
      for (let y = uy0 + coneH + 3; y < book.waxBaseY - 2; y += hStep) {
        const reach = book.waxW * (0.4 + 0.18 * Math.sin(y * 0.12 + 1.7));
        ctx.beginPath();
        ctx.moveTo(ux0 + book.waxW - reach, y + 1.4);
        ctx.quadraticCurveTo(ux0 + book.waxW - reach * 0.35, y + 2.8, ux0 + book.waxW + 1, y);
        ctx.stroke();
      }
      // Subtle cross-hatch along the darkest right edge
      ctx.strokeStyle = rgbStr(deepInk, pal.isDark ? 0.5 : 0.45);
      ctx.lineWidth = 0.8 * u;
      for (let y = uy0 + coneH + 7; y < book.waxBaseY; y += hStep * 1.85) {
        ctx.beginPath();
        ctx.moveTo(ux0 + book.waxW * 0.72, y - 4.5 * u);
        ctx.lineTo(ux0 + book.waxW + 1, y + 3.5 * u);
        ctx.stroke();
      }
      // Engraved reading ticks along the shadow flank
      ctx.strokeStyle = rgbStr(pal.isDark ? pal.accent : deepInk, pal.isDark ? 0.48 : 0.34);
      ctx.lineWidth = 0.85 * u;
      for (let y = book.waxBaseY - 14 * u; y > uy0 + coneH + 6 * u; y -= 16 * u) {
        ctx.beginPath(); ctx.moveTo(ux0 + book.waxW * 0.64, y); ctx.lineTo(ux0 + book.waxW, y); ctx.stroke();
      }
    } else if (themeId === 'fairsheet') {
      // FAIR SHEET: Admiralty bathymetric sounding-pole taper with graduated shoal bands, minute ticks & brass collar.
      const vellum = pal.isDark ? [30, 52, 68] : [244, 241, 224];
      const shoalBand = pal.isDark ? mixRgb(pal.shoal, [42, 92, 114], 0.52) : mixRgb(pal.shoal2, pal.shoal, 0.45);
      const landTint = pal.isDark ? [154, 128, 72] : [224, 194, 124];
      const ug = ctx.createLinearGradient(ux0, 0, ux0 + book.waxW, 0);
      ug.addColorStop(0, rgbStr(mixRgb(vellum, pal.ink, 0.08), 1));
      ug.addColorStop(0.32, rgbStr(mixRgb(vellum, [255, 255, 250], pal.isDark ? 0.14 : 0.45), 1));
      ug.addColorStop(1, rgbStr(mixRgb(vellum, pal.ink, pal.isDark ? 0.32 : 0.18), 1));
      ctx.fillStyle = ug;
      ctx.fillRect(ux0, uy0, book.waxW, book.waxH);

      // Alternating Admiralty shoal fathom bands
      const bandH = Math.max(10, 14 * u);
      for (let idx = 0, y = book.waxBaseY - bandH; y > uy0 + coneH + 2; y -= bandH, idx++) {
        if (idx % 2 === 1) {
          ctx.fillStyle = rgbStr(shoalBand, pal.isDark ? 0.52 : 0.62);
          ctx.fillRect(ux0, y, book.waxW, bandH);
        }
        ctx.strokeStyle = rgbStr(pal.isob, pal.isDark ? 0.55 : 0.65);
        ctx.lineWidth = 0.8 * u;
        ctx.beginPath(); ctx.moveTo(ux0, y); ctx.lineTo(ux0 + book.waxW, y); ctx.stroke();
      }
      // Brass sounding collar near the foot
      const colH = Math.max(6, Math.min(10 * u, book.waxH * 0.1));
      const colY = book.waxBaseY - colH - 4 * u;
      if (book.waxH > 36 * u) {
        ctx.fillStyle = rgbStr(landTint, pal.isDark ? 0.72 : 0.82);
        ctx.fillRect(ux0, colY, book.waxW, colH);
        ctx.strokeStyle = rgbStr(pal.ink, 0.72);
        ctx.lineWidth = 0.9 * u;
        ctx.beginPath();
        ctx.moveTo(ux0, colY); ctx.lineTo(ux0 + book.waxW, colY);
        ctx.moveTo(ux0, colY + colH); ctx.lineTo(ux0 + book.waxW, colY + colH);
        ctx.stroke();
      }
      // Graduated minute-scale sounding ticks along both margins
      ctx.strokeStyle = rgbStr(pal.ink, pal.isDark ? 0.62 : 0.56);
      ctx.lineWidth = 0.85 * u;
      let tIdx = 0;
      for (let y = book.waxBaseY - 8 * u; y > uy0 + coneH + 4 * u; y -= 7 * u, tIdx++) {
        const len = (tIdx % 4 === 0 ? 0.3 : 0.16) * book.waxW;
        ctx.beginPath();
        ctx.moveTo(ux0, y); ctx.lineTo(ux0 + len, y);
        ctx.moveTo(ux0 + book.waxW - len, y); ctx.lineTo(ux0 + book.waxW, y);
        ctx.stroke();
      }
    } else if (themeId === 'glossa') {
      // GLOSSA: Swiss-Talmudic ruled manuscript taper with nested double column hairlines & Wuxing vermilion rubric band.
      const vellum = pal.isDark ? [44, 41, 36] : [245, 241, 230];
      const ug = ctx.createLinearGradient(ux0, 0, ux0 + book.waxW, 0);
      ug.addColorStop(0, rgbStr(mixRgb(vellum, pal.ink, 0.08), 1));
      ug.addColorStop(0.32, rgbStr(mixRgb(vellum, [255, 253, 246], pal.isDark ? 0.1 : 0.45), 1));
      ug.addColorStop(1, rgbStr(mixRgb(vellum, pal.ink, pal.isDark ? 0.3 : 0.16), 1));
      ctx.fillStyle = ug;
      ctx.fillRect(ux0, uy0, book.waxW, book.waxH);

      // Horizontal manuscript line rulings
      ctx.strokeStyle = rgbStr(pal.rule, pal.isDark ? 0.45 : 0.55);
      ctx.lineWidth = 0.75 * u;
      for (let y = book.waxBaseY - 10 * u; y > uy0 + coneH + 4 * u; y -= 9 * u) {
        ctx.beginPath(); ctx.moveTo(ux0 + 3 * u, y); ctx.lineTo(ux0 + book.waxW - 3 * u, y); ctx.stroke();
      }
      // Nested double vertical Talmudic commentary column hairlines
      ctx.strokeStyle = rgbStr(pal.ink, pal.isDark ? 0.48 : 0.44);
      ctx.lineWidth = 0.85 * u;
      for (const xOff of [4 * u, 6.5 * u, book.waxW - 6.5 * u, book.waxW - 4 * u]) {
        ctx.beginPath(); ctx.moveTo(ux0 + xOff, uy0 + coneH); ctx.lineTo(ux0 + xOff, book.waxBaseY); ctx.stroke();
      }
      // Quiet Wuxing vermilion rubric band near the foot
      const bandH = Math.max(5, Math.min(9 * u, book.waxH * 0.09));
      const bandY = book.waxBaseY - bandH - 6 * u;
      if (book.waxH > 36 * u) {
        ctx.fillStyle = rgbStr(pal.accent, pal.isDark ? 0.78 : 0.82);
        ctx.fillRect(ux0, bandY, book.waxW, bandH);
        ctx.strokeStyle = rgbStr(pal.ink, 0.55);
        ctx.lineWidth = 0.8 * u;
        ctx.beginPath();
        ctx.moveTo(ux0, bandY); ctx.lineTo(ux0 + book.waxW, bandY);
        ctx.moveTo(ux0, bandY + bandH); ctx.lineTo(ux0 + book.waxW, bandY + bandH);
        ctx.stroke();
      }
    } else if (themeId === 'tacet') {
      // TACET: Engraved ungrained score-paper taper — five vertical staff lines, horizontal measure barlines & whole rests.
      ctx.fillStyle = rgbStr(pal.leaf, 1);
      ctx.fillRect(ux0, uy0, book.waxW, book.waxH);
      const padX = Math.max(3, book.waxW * 0.16);
      const spanX = book.waxW - 2 * padX;
      ctx.strokeStyle = rgbStr(pal.ink, pal.isDark ? 0.42 : 0.46);
      ctx.lineWidth = Math.max(0.75, 0.85 * u);
      for (let s = 0; s < 5; s++) {
        const sx = ux0 + padX + (spanX * s) / 4;
        ctx.beginPath();
        ctx.moveTo(sx, uy0 + coneH);
        ctx.lineTo(sx, book.waxBaseY);
        ctx.stroke();
      }
      // Horizontal measure barlines & whole-bar silence rests
      const barStep = Math.max(16 * u, book.waxW * 0.65);
      for (let y = book.waxBaseY - barStep; y > uy0 + coneH + 10 * u; y -= barStep) {
        ctx.strokeStyle = rgbStr(pal.ink, pal.isDark ? 0.58 : 0.64);
        ctx.lineWidth = Math.max(0.9, 1.0 * u);
        ctx.beginPath();
        ctx.moveTo(ux0 + padX, y);
        ctx.lineTo(ux0 + book.waxW - padX, y);
        ctx.stroke();
        // Whole-bar rest block sitting on the middle vertical line
        ctx.fillStyle = rgbStr(pal.ink, pal.isDark ? 0.72 : 0.76);
        ctx.fillRect(book.waxX - 2.2 * u, y + barStep * 0.36, 4.4 * u, Math.max(3.5, 5.5 * u));
      }
      // Vermilion fermata collar near the shoulder
      if (book.waxH > 40 * u) {
        const fy = uy0 + coneH + Math.max(10, 12 * u);
        ctx.fillStyle = rgbStr(pal.flame, 0.92);
        ctx.beginPath();
        ctx.moveTo(ux0 + padX, fy + 2 * u);
        ctx.quadraticCurveTo(book.waxX, fy - 7 * u, ux0 + book.waxW - padX, fy + 2 * u);
        ctx.quadraticCurveTo(book.waxX, fy - 3.5 * u, ux0 + padX, fy + 2 * u);
        ctx.closePath();
        ctx.fill();
        ctx.beginPath();
        ctx.arc(book.waxX, fy + 1.5 * u, Math.max(1.3, 1.5 * u), 0, TAU);
        ctx.fill();
      }
    } else if (themeId === 'selvedge') {
      // SELVEDGE: Loom-woven raw-silk unburnt taper with basket-weave warp/weft, woven selvedge border & stitched hour ticks.
      const rawSilk = pal.isDark ? [44, 41, 62] : [245, 236, 218];
      const weft = pal.isDark ? [74, 70, 102] : [214, 198, 174];
      const warp = pal.isDark ? [96, 92, 128] : [188, 174, 150];
      ctx.fillStyle = rgbStr(rawSilk, 1);
      ctx.fillRect(ux0, uy0, book.waxW, book.waxH);

      // Interlaced basket-weave warp & weft threads
      const cell = Math.max(3.5, 4.2 * u);
      for (let row = 0, y = uy0 + coneH; y < book.waxBaseY; y += cell, row++) {
        for (let col = 0, x = ux0; x < ux0 + book.waxW; x += cell, col++) {
          const over = (row + col) % 2 === 0;
          ctx.fillStyle = rgbStr(over ? weft : warp, pal.isDark ? 0.42 : 0.36);
          if (over) ctx.fillRect(x, y + cell * 0.25, cell * 0.92, cell * 0.5);
          else ctx.fillRect(x + cell * 0.25, y, cell * 0.5, cell * 0.92);
        }
      }
      // Woven vertical selvedge strip along the left edge (marigold + raspberry warp threads)
      const svW = Math.max(4, Math.min(7 * u, book.waxW * 0.22));
      ctx.fillStyle = rgbStr(pal.warmLight, pal.isDark ? 0.82 : 0.86);
      ctx.fillRect(ux0, uy0 + coneH, svW * 0.5, book.waxH);
      ctx.fillStyle = rgbStr(pal.you, pal.isDark ? 0.78 : 0.82);
      ctx.fillRect(ux0 + svW * 0.5, uy0 + coneH, svW * 0.5, book.waxH);
      // Weft cross-ticks over the selvedge edge
      ctx.strokeStyle = rgbStr(pal.ink, pal.isDark ? 0.5 : 0.42);
      ctx.lineWidth = 0.75 * u;
      for (let y = uy0 + coneH + 3; y < book.waxBaseY; y += Math.max(3.5, 4 * u)) {
        ctx.beginPath(); ctx.moveTo(ux0, y); ctx.lineTo(ux0 + svW, y); ctx.stroke();
      }
      // Raspberry running-stitch ticks along the right edge
      ctx.strokeStyle = rgbStr(pal.you, pal.isDark ? 0.78 : 0.72);
      ctx.lineWidth = 1.0 * u;
      for (let y = book.waxBaseY - 12 * u; y > uy0 + coneH + 6 * u; y -= 14 * u) {
        ctx.beginPath(); ctx.moveTo(ux0 + book.waxW * 0.66, y); ctx.lineTo(ux0 + book.waxW - 2 * u, y); ctx.stroke();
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
      if (isSelvedge) {
        ctx.strokeStyle = rgbStr(pal.ink, 0.24);
        ctx.lineWidth = 0.85 * u;
        for (let y = book.waxBaseY - 14 * u; y > uy0 + coneH + 6 * u; y -= 16 * u) {
          ctx.beginPath(); ctx.moveTo(ux0 + book.waxW * 0.64, y); ctx.lineTo(ux0 + book.waxW, y); ctx.stroke();
        }
      }
    }
    ctx.restore();

    if (isLegenda) {
      const pts = [
        [ux0, book.waxBaseY], [ux0, uy0 + coneH], [ux0 + book.waxW * 0.22, uy0],
        [ux0 + book.waxW * 0.78, uy0], [ux0 + book.waxW, uy0 + coneH], [ux0 + book.waxW, book.waxBaseY],
        [ux0, book.waxBaseY],
      ];
      wetPenStroke(ctx, pts, 1.45, u, 421, rgbStr(pal.you, pal.isDark ? 0.82 : 0.86));
    } else {
      ctx.strokeStyle = rgbStr(isLucubration && pal.isDark ? pal.accent : pal.ink, isLucubration && pal.isDark ? 0.32 : (pal.isDark ? 0.58 : 0.78));
      ctx.lineWidth = Math.max(1.0, 1.2 * u);
      ctx.stroke(shoulder);
    }

    ctx.strokeStyle = rgbStr(pal.soft, 0.85);
    ctx.lineWidth = Math.max(1.1, 1.3 * u);
    ctx.beginPath();
    ctx.moveTo(book.waxX, uy0);
    ctx.lineTo(book.waxX, uy0 - (book.finished ? 4 * u : Math.max(8, 10 * u)));
    ctx.stroke();
  }

  // Resting book lying horizontally at the table's right end with true thickness, ribbon & candlelight
  paintRestingBook(ctx, foreEdge, book, { themeId, pal, bookColorStr, u, flameLight, near });
  ctx.restore();
}

/**
 * Draws the month strip's miniature candle stubs in the active theme's own drawing style.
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
      ctx.strokeStyle = rgbStr(pal.soft, 0.36);
      ctx.lineWidth = 1;
      ctx.beginPath(); ctx.moveTo(cx - 5, baseY - 1.5); ctx.lineTo(cx + 5, baseY - 1.5); ctx.stroke();
      return;
    }

    const sw = Math.round(clamp(13 * u, 11, 16));
    const sh = Math.round(Math.max(8, 8 + m.ratio * (maxStubH - 8)));
    const sx0 = Math.round(cx - sw / 2), sy0 = baseY - sh;
    const r = dice(seedOf(m.key));
    const col = m.active ? pal.flame : (themeId === 'proof' ? (pal.isDark ? pal.ink : pal.you) : pal.wax);

    if (themeId === 'proof') {
      const d = 2;
      for (let py = sy0; py < baseY; py += d) {
        for (let px = sx0; px < sx0 + sw; px += d) {
          const uFrac = (px - sx0) / sw;
          const cyl = Math.cos((uFrac - 0.32) * Math.PI * 0.9);
          const tone = m.active ? (0.45 + 0.52 * Math.max(0, cyl)) : (0.28 + 0.45 * Math.max(0, cyl));
          if (tone > B8[(((py / d) | 0) & 7) * 8 + (((px / d) | 0) & 7)]) {
            ctx.fillStyle = rgbStr(col, m.active ? 0.96 : 0.78);
            ctx.fillRect(px, py, d, d);
          }
        }
      }
      ctx.fillStyle = rgbStr(m.active ? pal.flame : pal.ink, 0.9);
      ctx.fillRect(cx - 1, sy0 - 4, 2, 4);
      if (m.active) { ctx.fillStyle = rgbStr(pal.flameCore, 0.95); ctx.fillRect(cx - 1, sy0 - 7, 2, 3); }
    } else if (themeId === 'zwischenraum') {
      // Soft silver-gelatin luminous light stub with chinagraph spark
      const lg = ctx.createLinearGradient(sx0, 0, sx0 + sw, 0);
      lg.addColorStop(0, rgbStr(col, 0.14));
      lg.addColorStop(0.5, rgbStr(col, m.active ? 0.92 : 0.62));
      lg.addColorStop(1, rgbStr(col, 0.14));
      ctx.fillStyle = lg;
      ctx.fillRect(sx0, sy0, sw, sh);
      if (m.active) {
        const eg = ctx.createRadialGradient(cx, sy0 - 4, 0.5, cx, sy0 - 4, 8);
        eg.addColorStop(0, rgbStr(pal.flameCore, 0.95));
        eg.addColorStop(0.45, rgbStr(pal.flame, 0.72));
        eg.addColorStop(1, 'rgba(0,0,0,0)');
        ctx.fillStyle = eg;
        ctx.beginPath(); ctx.arc(cx, sy0 - 4, 8, 0, TAU); ctx.fill();
      }
    } else {
      const tilt = (r() - 0.5) * 3;
      const stub = new Path2D();
      stub.moveTo(sx0 - 1.5, baseY);
      stub.lineTo(sx0, sy0 + tilt * 0.5);
      stub.quadraticCurveTo(cx, sy0 + 2.4, sx0 + sw, sy0 - tilt * 0.5);
      stub.lineTo(sx0 + sw + 1.5, baseY);
      stub.closePath();

      ctx.fillStyle = themeId === 'engine'
        ? rgbStr(pal.leaf, 1)
        : rgbStr(m.active ? mixRgb(pal.wax, pal.flame, 0.35) : pal.wax, m.active ? 0.95 : 0.72);
      ctx.fill(stub);
      ctx.save();
      ctx.clip(stub);
      ctx.strokeStyle = rgbStr(m.active ? pal.flame : pal.ink, themeId === 'legenda' ? 0.48 : 0.38);
      ctx.lineWidth = 0.75;
      if (themeId === 'legenda') {
        for (let k = -sh; k < sw + sh; k += 3.2) {
          ctx.beginPath(); ctx.moveTo(sx0 + k, sy0); ctx.lineTo(sx0 + k - sh * 0.4, baseY); ctx.stroke();
        }
      } else {
        for (let y = sy0 + 3; y < baseY - 1; y += 3.5) {
          ctx.beginPath(); ctx.moveTo(cx + 1, y); ctx.lineTo(sx0 + sw, y); ctx.stroke();
        }
      }
      ctx.restore();
      ctx.strokeStyle = rgbStr(m.active ? pal.accent : (themeId === 'legenda' ? pal.you : pal.ink), m.active ? 0.95 : 0.68);
      ctx.lineWidth = m.active ? 1.3 : 1;
      ctx.stroke(stub);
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

export function renderCandlesCanvas(canvas, el, { table, themeId, night, u = 1, remaining = null, foreEdge = null, bookColorFn, hoverDate = null, selectedDate = null }) {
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
  const layout = computeLayout(table, W, H, u, remaining, foreEdge);

  if (themeId === 'proof') {
    drawProof(ctx, layout, table, pal, bookColorFn, { hoverDate, selectedDate, foreEdge });
  } else if (themeId === 'zwischenraum') {
    drawZwischenraum(ctx, layout, table, pal, bookColorFn, { hoverDate, selectedDate, foreEdge });
  } else {
    drawArtisanal(ctx, themeId, layout, table, pal, bookColorFn, { hoverDate, selectedDate, foreEdge });
  }
  ctx.restore();
  return { layout, pal };
}

export function flameSvg(themeId) {
  if (themeId === 'proof') {
    return `<svg viewBox="0 0 24 34" aria-hidden="true">
      <path class="cd-fl-outer" d="M12 1 C15 8 19.2 15.5 18.2 24 C17.4 29 14.8 32 12 32 C9.2 32 6.6 29 5.8 24 C4.8 15.5 9 8 12 1 Z"/>
      <path class="cd-fl-inner" d="M12 11.5 C14 16.5 14.8 22 12 28 C9.2 22 10 16.5 12 11.5 Z"/>
    </svg>`;
  }
  if (themeId === 'zwischenraum') {
    return `<svg viewBox="0 0 24 34" aria-hidden="true">
      <defs><radialGradient id="zr-fl" cx="50%" cy="62%" r="54%">
        <stop offset="0%" stop-color="#fff8ea" stop-opacity="0.96"/>
        <stop offset="46%" stop-color="#ef764e" stop-opacity="0.62"/>
        <stop offset="100%" stop-color="#c9432a" stop-opacity="0"/>
      </radialGradient></defs>
      <ellipse cx="12" cy="19" rx="10.5" ry="14.5" fill="url(#zr-fl)"/>
      <path class="cd-fl-outer" d="M12 2 C14.8 9 18.8 16 17.6 24.4 C16.8 29 14.4 31.8 12 31.8 C9.6 31.8 7.2 29 6.4 24.4 C5.2 16 9.2 9 12 2 Z"/>
      <path class="cd-fl-inner" d="M12 11.5 C13.8 16.8 14.4 22.2 12 28.2 C9.6 22.2 10.2 16.8 12 11.5 Z"/>
    </svg>`;
  }
  if (themeId === 'engine' || themeId === 'glossa') {
    return `<svg viewBox="0 0 24 34" aria-hidden="true">
      <path class="cd-fl-outer" d="M12 2 C16 10 19 18 17 26 C15.5 30 13.5 32 12 32 C10.5 32 8.5 30 7 26 C5 18 8 10 12 2 Z"/>
      <path class="cd-fl-line" d="M12 7 L12 29"/>
      <path class="cd-fl-inner" d="M12 13 C14 18 14.5 23 12 28 C9.5 23 10 18 12 13 Z"/>
    </svg>`;
  }
  if (themeId === 'fairsheet') {
    return `<svg viewBox="0 0 24 34" aria-hidden="true">
      <path class="cd-fl-outer" d="M12 2 L18 17 L12 31 L6 17 Z"/>
      <path class="cd-fl-inner" d="M12 9 L15 17 L12 25 L9 17 Z"/>
    </svg>`;
  }
  return `<svg viewBox="0 0 24 34" aria-hidden="true">
    <path class="cd-fl-outer" d="M12 2 C14.5 9 19 16 17.6 25 C16.7 29.6 14.4 32 12 32 C9.6 32 7.3 29.6 6.4 25 C5 16 9.5 9 12 2 Z"/>
    <path class="cd-fl-inner" d="M12 12 C13.8 17.5 14.4 22.8 12 28.5 C9.6 22.8 10.2 17.5 12 12 Z"/>
  </svg>`;
}
