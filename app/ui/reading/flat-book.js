// Compact flat resting-book model & renderer for Your reading's table end (lifted from Fore-Edge).
// Draws one closed book lying flat with true page-count thickness, horizontal hour-lit read stripes,
// darker reread overlap glazes, white unread gaps, protruding mark/note slips, and swallowtail silk ribbon.
import { dice, drift } from '../js/nothing.js';
import { seedOf } from './candles-data.js';

const B8 = [
  0, 32, 8, 40, 2, 34, 10, 42, 48, 16, 56, 24, 50, 18, 58, 26,
  12, 44, 4, 36, 14, 46, 6, 38, 60, 28, 52, 20, 62, 30, 54, 22,
  3, 35, 11, 43, 1, 33, 9, 41, 51, 19, 59, 27, 49, 17, 57, 25,
  15, 47, 7, 39, 13, 45, 5, 37, 63, 31, 55, 23, 61, 29, 53, 21,
].map(v => (v + 0.5) / 64);

const LIGHTS = {
  morning: { day: [214, 166, 62], night: [236, 196, 98], deep: [158, 112, 24] },
  noon:    { day: [76, 148, 176], night: [108, 184, 214], deep: [44, 102, 132] },
  lamp:    { day: [204, 120, 56], night: [232, 154, 86], deep: [148, 76, 28] },
  night:   { day: [68, 86, 136],  night: [112, 136, 198], deep: [40, 54, 96] },
};

const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const mix = (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
const rgb = (c, a = 1) => `rgba(${Math.round(c[0])},${Math.round(c[1])},${Math.round(c[2])},${a})`;
const lum = c => (0.299 * c[0] + 0.587 * c[1] + 0.114 * c[2]) / 255;

function parseHex(str, fb = [110, 92, 72]) {
  if (!str) return fb;
  const s = str.trim();
  if (s.startsWith('#')) {
    const h = s.length === 4 ? [s[1] + s[1], s[2] + s[2], s[3] + s[3]] : [s.slice(1, 3), s.slice(3, 5), s.slice(5, 7)];
    const n = h.map(x => parseInt(x, 16));
    if (n.every(Number.isFinite)) return n;
  }
  const m = s.match(/rgba?\(\s*([\d.]+)[,\s]+([\d.]+)[,\s]+([\d.]+)/i);
  return m ? [+m[1], +m[2], +m[3]] : fb;
}

export function lightOfHour(iso) {
  const h = new Date(iso).getHours();
  if (h >= 5 && h < 11) return 'morning';
  if (h >= 11 && h < 17) return 'noon';
  if (h >= 17 && h < 22) return 'lamp';
  return 'night';
}

/** Sweep-line over [f0, f1] bands returning highest read fraction and exact reread overlap segments. */
export function coverageOf(bands) {
  const events = [];
  for (const b of bands) {
    if (b.f1 > b.f0) events.push([b.f0, 1], [b.f1, -1]);
  }
  if (!events.length) return { highestFrac: 0, reread: [] };
  events.sort((a, b) => a[0] - b[0] || b[1] - a[1]);
  let depth = 0, prev = events[0][0], highestFrac = 0;
  const reread = [];
  for (const [pos, delta] of events) {
    if (pos > prev) {
      if (depth >= 1 && pos > highestFrac) highestFrac = pos;
      if (depth >= 2) {
        const tail = reread.at(-1);
        if (tail && Math.abs(tail.f1 - prev) < 1e-6 && tail.depth === depth) tail.f1 = pos;
        else reread.push({ f0: prev, f1: pos, depth });
      }
    }
    depth += delta;
    prev = pos;
  }
  return { highestFrac: Math.min(1, highestFrac), reread };
}

/**
 * Builds the flat resting-book model (true page thickness, honest [f0, f1] read stripes,
 * reread overlaps, and protruding mark/note slips) strictly from recorded sessions & chapters.
 */
export function buildBookForeEdge(chapters, rows, annotations = [], { id = '', spineColor = '#705c48', pages, placeFrac } = {}) {
  if (!chapters?.length) return null;
  const chMap = new Map();
  let totalWords = 0;
  for (const ch of chapters) {
    if (!ch?.id) continue;
    const w = Number.isFinite(ch.words) && ch.words > 0 ? ch.words : 0;
    chMap.set(ch.id, { start: totalWords, words: w, blockCount: ch.blockCount || 0 });
    totalWords += w;
  }
  if (!totalWords) return null;

  const sittings = [];
  for (const row of rows || []) {
    const c = chMap.get(row.chapter);
    if (!c || !(row.to > row.from)) continue;
    const f0 = clamp((c.start + clamp(row.from, 0, c.words)) / totalWords, 0, 1);
    const f1 = clamp((c.start + clamp(row.to, 0, c.words)) / totalWords, f0, 1);
    if (f1 > f0) sittings.push({ id: row.id, f0, f1, light: lightOfHour(row.start), kind: row.kind || 'read' });
  }
  const cov = coverageOf(sittings);
  const highestFrac = Number.isFinite(placeFrac) ? clamp(placeFrac, 0, 1) : (sittings.at(-1)?.f1 ?? 0);
  const reread = cov.reread;

  // Place protruding paper slips for highlights and written notes on this book
  const byCh = new Map();
  for (const a of annotations || []) {
    if (a?.waits || !chMap.has(a.textId)) continue;
    if (!byCh.has(a.textId)) byCh.set(a.textId, []);
    byCh.get(a.textId).push(a);
  }
  const slips = [];
  for (const [textId, list] of byCh) {
    const c = chMap.get(textId);
    list.forEach((a, idx) => {
      let local = list.length === 1 ? 0.5 : 0.12 + 0.76 * (idx / (list.length - 1));
      const m = typeof a.target === 'string' && /:(\d+)$/.exec(a.target);
      if (m && c.blockCount > 0) local = clamp((+m[1] - 0.5) / c.blockCount, 0.03, 0.97);
      slips.push({
        f: clamp((c.start + local * c.words) / totalWords, 0.03, 0.97),
        hasNote: Boolean(a.note && a.note.trim()),
      });
    });
  }
  slips.sort((a, b) => a.f - b.f);

  return { id, pages, spineColor, sittings, reread, slips, highestFrac, finished: highestFrac >= 0.985 };
}

/** Honest flat-book page-block height from real page count (slim novella ~15px, Moby-Dick ~48px). */
export function restingBookHeight(pages, u = 1) {
  if (!Number.isFinite(pages) || pages <= 0) return Math.round(28 * u);
  return Math.round(clamp(12 + Math.sqrt(pages) * 1.45, 16, 56) * u);
}

function clothTone(hex, dark) {
  const c = parseHex(hex, [118, 98, 76]);
  if (dark && lum(c) < 0.34) return mix(c, [224, 214, 198], 0.36);
  if (!dark && lum(c) > 0.72) return mix(c, [54, 48, 42], 0.32);
  return c;
}

function halftoneFill(ctx, x, y, w, h, col, strength, dot = 2, ox = 0, oy = 0) {
  ctx.fillStyle = rgb(col, 0.96);
  const x0 = Math.floor(x / dot) * dot, y0 = Math.floor(y / dot) * dot;
  for (let py = y0; py < y + h; py += dot) {
    const by = (((py / dot) | 0) + oy) & 7;
    for (let px = x0; px < x + w; px += dot) {
      if (strength > B8[by * 8 + ((((px / dot) | 0) + ox) & 7)]) {
        ctx.fillRect(px, py, dot, dot);
      }
    }
  }
}

function halftoneFadeX(ctx, x, y, w, h, col, strength0, fromLeft, dot = 2, ox = 0, oy = 0) {
  ctx.fillStyle = rgb(col, 0.96);
  const x0 = Math.floor(x / dot) * dot, y0 = Math.floor(y / dot) * dot;
  const span = Math.max(dot, w);
  for (let py = y0; py < y + h; py += dot) {
    const by = (((py / dot) | 0) + oy) & 7;
    for (let px = x0; px < x + w; px += dot) {
      const t = fromLeft ? clamp(1 - (px - x) / span, 0, 1) : clamp((px - x) / span, 0, 1);
      const s = strength0 * t * t;
      if (s > B8[by * 8 + ((((px / dot) | 0) + ox) & 7)]) {
        ctx.fillRect(px, py, dot, dot);
      }
    }
  }
}

/**
 * Draws the closed resting book lying flat at the table's right end in the active theme's craft,
 * showing its true thickness, horizontal hour-lit read stripes, reread darkening, mark slips, and silk ribbon.
 */
export function paintRestingBook(ctx, foreEdge, geom, { themeId, pal, bookColorStr, u = 1, flameLight = null, near = 0 }) {
  const { x, y, w, h, tableY } = geom;
  const dark = pal.isDark;
  const isProof = themeId === 'proof';
  const isMordant = themeId === 'mordant';
  const isLegenda = themeId === 'legenda';
  const isEngine = themeId === 'engine';
  const isZwischen = themeId === 'zwischenraum';

  const seed = seedOf(foreEdge?.id || bookColorStr || 'book');
  const r = dice(seed);
  const n = drift(seed % 89);

  const boardH = Math.max(3, Math.round(clamp(h * 0.14, 3.5, 5.5) * Math.min(1.1, u)));
  const blockH = Math.max(8, h - boardH * 2);
  const spineW = Math.max(8, Math.round(clamp(w * 0.075, 9, 13) * u));
  const overhang = Math.max(2.5, 3.2 * u);

  const yBot = tableY;
  const boardBotY = yBot - boardH;
  const pageBotY = boardBotY;
  const pageTopY = pageBotY - blockH;
  const boardTopY = pageTopY - boardH;
  const pageX = x + spineW;
  const pageW = Math.max(24, w - spineW - overhang);
  const boardRight = x + w;

  const cloth = isEngine ? pal.ink : clothTone(foreEdge?.spineColor || bookColorStr, dark);
  const clothDark = mix(cloth, [10, 10, 14], 0.45);
  const clothHi = mix(cloth, [246, 240, 230], dark ? 0.34 : 0.28);
  const paper = dark ? (isZwischen ? [182, 178, 168] : [214, 206, 188]) : [248, 243, 230];
  const paperLo = mix(paper, pal.ink, dark ? 0.22 : 0.14);
  const paperHi = mix(paper, [255, 255, 250], 0.45);

  // Subtly uneven deckled right fore-edge contour (signature gatherings)
  const sigCount = clamp(Math.round(blockH / 7), 2, 10);
  const sigOff = Array.from({ length: sigCount + 1 }, (_, i) => (n(i * 1.4, 3) - 0.5) * 2.2 * u);
  const rightEdgeAt = py => {
    const t = clamp((pageBotY - py) / Math.max(1, blockH), 0, 1) * sigCount;
    const idx = Math.min(sigCount - 1, Math.floor(t));
    const f = t - idx;
    return pageX + pageW + sigOff[idx] * (1 - f) + sigOff[idx + 1] * f;
  };

  ctx.save();

  // 1. Subtle contact shadow beneath bottom board + directional shadow cast away from the candle flame
  if (!isEngine && !(isMordant && !dark)) {
    const castRight = flameLight && flameLight.x < x ? clamp((18 + 26 * near) * flameLight.strength, 6, 48) * u : 0;
    if (castRight > 0 && !isZwischen) {
      const shg = ctx.createLinearGradient(x + w * 0.5, 0, x + w + castRight, 0);
      shg.addColorStop(0, rgb(dark ? [0, 0, 0] : pal.ink, dark ? 0.52 : 0.2));
      shg.addColorStop(1, 'rgba(0,0,0,0)');
      ctx.fillStyle = shg;
      ctx.fillRect(x + 2, yBot, w + castRight, (4.2 + 2 * near) * u);
    } else if (!isZwischen) {
      ctx.fillStyle = rgb(dark ? [0, 0, 0] : pal.ink, dark ? 0.46 : 0.17);
      ctx.fillRect(x + 2, yBot, w - 2, (3.5 + 1.5 * near) * u);
    } else if (castRight > 0) {
      const shg = ctx.createLinearGradient(x, 0, x + w + castRight, 0);
      shg.addColorStop(0, 'rgba(0,0,0,0.68)');
      shg.addColorStop(1, 'rgba(0,0,0,0)');
      ctx.fillStyle = shg;
      ctx.fillRect(x, yBot, w + castRight, (5 + 3 * near) * u);
    }
  }

  // 2. Page block + fine leaf striations + horizontal hour-lit read stripes + reread glazes
  const pagePath = new Path2D();
  pagePath.moveTo(pageX, pageTopY);
  const steps = sigCount * 2;
  for (let i = 0; i <= steps; i++) {
    const py = pageTopY + (blockH * i) / steps;
    pagePath.lineTo(rightEdgeAt(py), py);
  }
  pagePath.lineTo(pageX, pageBotY);
  pagePath.closePath();

  ctx.save();
  ctx.clip(pagePath);

  if (isEngine) {
    ctx.fillStyle = rgb(pal.leaf, 1);
    ctx.fillRect(pageX - 2, pageTopY, pageW + 8, blockH);
  } else {
    const pg = ctx.createLinearGradient(pageX, 0, pageX + pageW, 0);
    pg.addColorStop(0, rgb(paperLo));
    pg.addColorStop(0.1, rgb(paper));
    pg.addColorStop(0.6, rgb(paperHi));
    pg.addColorStop(1, rgb(paperLo));
    ctx.fillStyle = pg;
    ctx.fillRect(pageX - 2, pageTopY, pageW + 8, blockH);
  }

  // Fine horizontal page-leaf lines
  const leafStep = clamp(blockH / Math.min(foreEdge?.pages || 120, 26), 2.0, 3.5);
  ctx.strokeStyle = rgb(pal.ink, dark ? 0.22 : 0.16);
  ctx.lineWidth = 0.6 * u;
  for (let py = pageBotY - leafStep; py > pageTopY + 1; py -= leafStep) {
    ctx.beginPath();
    ctx.moveTo(pageX, py);
    ctx.lineTo(rightEdgeAt(py), py);
    ctx.stroke();
  }

  // Honest horizontal read stripes (hour of day -> morning gold, noon cerulean, lamp amber, night indigo)
  for (const band of foreEdge?.sittings || []) {
    const y1 = pageBotY - band.f0 * blockH;
    const y2 = pageBotY - band.f1 * blockH;
    const hBand = Math.max(2.2 * u, Math.abs(y1 - y2));
    const bTop = clamp((y1 + y2) / 2 - hBand / 2, pageTopY, pageBotY - hBand);
    const spec = LIGHTS[band.light] || LIGHTS.lamp;
    const col = isZwischen ? (band.light === 'night' || band.light === 'lamp' ? pal.flame : paperHi)
      : isEngine ? pal.accent
      : (dark ? spec.night : spec.day);

    if (isProof) {
      halftoneFill(ctx, pageX, bTop, pageW + 5, hBand, col, 0.72, Math.max(2, Math.round(2 * u)), 1, 2);
    } else if (isEngine) {
      ctx.strokeStyle = rgb(col, 0.82);
      ctx.lineWidth = 0.85 * u;
      for (let hx = pageX + 2; hx < pageX + pageW + 4; hx += 4 * u) {
        ctx.beginPath(); ctx.moveTo(hx, bTop); ctx.lineTo(hx - hBand * 0.5, bTop + hBand); ctx.stroke();
      }
    } else if (isLegenda) {
      ctx.fillStyle = rgb(col, 0.34);
      ctx.fillRect(pageX, bTop, pageW + 5, hBand);
      ctx.strokeStyle = rgb(col, 0.82);
      ctx.lineWidth = 1.0 * u;
      for (let lx = pageX; lx < pageX + pageW + 4; lx += 3.5 * u) {
        ctx.beginPath(); ctx.moveTo(lx, bTop + hBand); ctx.lineTo(lx + hBand * 0.6, bTop); ctx.stroke();
      }
    } else {
      ctx.fillStyle = rgb(col, isZwischen ? 0.55 : (dark ? 0.82 : 0.76));
      ctx.fillRect(pageX, bTop, pageW + 5, hBand);
      if (isMordant) {
        ctx.strokeStyle = rgb(spec.deep, 0.45);
        ctx.lineWidth = 0.65 * u;
        for (let hx = pageX + 3; hx < pageX + pageW + 3; hx += 4.5 * u) {
          ctx.beginPath(); ctx.moveTo(hx, bTop); ctx.lineTo(hx - 2 * u, bTop + hBand); ctx.stroke();
        }
      }
    }
  }

  // Darker reread overlap glazes
  for (const seg of foreEdge?.reread || []) {
    const ryBot = pageBotY - seg.f0 * blockH, ryTop = pageBotY - seg.f1 * blockH;
    const rh = Math.max(2 * u, ryBot - ryTop);
    if (isProof) {
      halftoneFill(ctx, pageX, ryTop, pageW + 5, rh, [18, 16, 26], 0.48, Math.max(2, Math.round(2 * u)), 3, 2);
    } else {
      ctx.fillStyle = rgb([18, 14, 22], seg.depth >= 3 ? 0.36 : 0.24);
      ctx.fillRect(pageX, ryTop, pageW + 5, rh);
    }
  }

  // Subtle crease shadow at spine & under top overhanging board
  if (!isEngine) {
    const tg = ctx.createLinearGradient(0, pageTopY, 0, pageTopY + Math.min(4 * u, blockH * 0.2));
    tg.addColorStop(0, rgb([0, 0, 0], dark ? 0.34 : 0.16));
    tg.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = tg;
    ctx.fillRect(pageX, pageTopY, pageW + 5, Math.min(4 * u, blockH * 0.2));
  }
  ctx.restore(); // end page-block clip

  // Crisp right fore-edge deckle contour
  ctx.strokeStyle = rgb(pal.ink, isEngine ? 0.82 : (dark ? 0.44 : 0.5));
  ctx.lineWidth = 0.85 * u;
  ctx.stroke(pagePath);

  // 3. Slightly rounded cloth spine at the left end
  const fullH = blockH + boardH * 2;
  const spineCurve = Math.max(3.5, spineW * 0.65);
  const spinePath = new Path2D();
  spinePath.moveTo(pageX, boardTopY);
  spinePath.lineTo(x + spineCurve * 0.45, boardTopY);
  spinePath.bezierCurveTo(x - spineCurve * 0.22, boardTopY + fullH * 0.15, x - spineCurve * 0.22, yBot - fullH * 0.15, x + spineCurve * 0.45, yBot);
  spinePath.lineTo(pageX, yBot);
  spinePath.closePath();

  ctx.save();
  ctx.clip(spinePath);
  if (isEngine) {
    ctx.fillStyle = rgb(pal.leaf, 1);
    ctx.fillRect(x - spineCurve, boardTopY, spineW + spineCurve, fullH);
    ctx.strokeStyle = rgb(pal.ink, 0.72);
    ctx.lineWidth = 0.75 * u;
    for (let sy = boardTopY + 2; sy < yBot; sy += 3 * u) {
      ctx.beginPath(); ctx.moveTo(x - 2, sy); ctx.lineTo(pageX, sy); ctx.stroke();
    }
  } else if (isProof) {
    ctx.fillStyle = rgb(cloth);
    ctx.fillRect(x - spineCurve, boardTopY, spineW + spineCurve, fullH);
    halftoneFill(ctx, x - spineCurve, boardTopY + fullH * 0.52, spineW + spineCurve, fullH * 0.48, clothDark, 0.56, Math.max(2, Math.round(2 * u)));
  } else {
    const sg = ctx.createLinearGradient(0, boardTopY, 0, yBot);
    sg.addColorStop(0, rgb(clothHi));
    sg.addColorStop(0.26, rgb(cloth));
    sg.addColorStop(0.74, rgb(cloth));
    sg.addColorStop(1, rgb(clothDark));
    ctx.fillStyle = sg;
    ctx.fillRect(x - spineCurve, boardTopY, spineW + spineCurve, fullH);
    if (isMordant) {
      ctx.strokeStyle = rgb(clothDark, 0.56);
      ctx.lineWidth = 0.7 * u;
      for (let sy = boardTopY + fullH * 0.45; sy < yBot; sy += 2.8 * u) {
        ctx.beginPath(); ctx.moveTo(x - 2, sy); ctx.lineTo(pageX, sy + 1.5); ctx.stroke();
      }
    }
  }
  ctx.restore();

  // 4. Overhanging hardcover boards (top & bottom) + ivory endpaper lining
  const drawBoard = (by, isTop) => {
    if (isEngine) {
      ctx.fillStyle = rgb(pal.leaf, 1);
      ctx.fillRect(pageX - 1, by, boardRight - pageX + 1, boardH);
      ctx.strokeStyle = rgb(pal.ink, 0.85);
      ctx.lineWidth = 0.9 * u;
      ctx.strokeRect(pageX - 1, by, boardRight - pageX + 1, boardH);
      return;
    }
    ctx.fillStyle = rgb(isTop ? mix(cloth, clothHi, 0.14) : mix(cloth, clothDark, 0.18), isZwischen ? 0.62 : 0.96);
    ctx.fillRect(pageX - 1, by, boardRight - pageX + 1, boardH);
    ctx.fillStyle = rgb(clothHi, dark ? 0.34 : 0.42);
    ctx.fillRect(pageX - 1, by, boardRight - pageX + 1, 1);
    ctx.fillStyle = rgb(paperHi, 0.84);
    ctx.fillRect(pageX, isTop ? by + boardH - 0.9 : by, pageW, 0.9);
  };
  drawBoard(boardTopY, true);
  drawBoard(boardBotY, false);

  // Outer spine & board ink strokes
  ctx.strokeStyle = rgb(isLegenda ? pal.you : pal.ink, isEngine ? 0.88 : (dark ? 0.48 : 0.66));
  ctx.lineWidth = (isLegenda ? 1.1 : 0.9) * u;
  ctx.stroke(spinePath);
  ctx.beginPath();
  ctx.moveTo(pageX - 1, boardTopY); ctx.lineTo(boardRight, boardTopY);
  ctx.moveTo(pageX - 1, yBot); ctx.lineTo(boardRight, yBot);
  ctx.stroke();

  // 4b. Warm directional candlelight spilling across the book's curved spine, top board, and page edges
  if (flameLight && flameLight.strength > 0.04 && !isEngine) {
    const flCol = flameLight.color || pal.warmLight || pal.flame;
    const str = clamp(flameLight.strength * (0.65 + 0.55 * near), 0, 1);
    const fromLeft = flameLight.x <= x + w * 0.5;
    ctx.save();
    if (isProof) {
      // Proof: feathered Bayer halftone warm candlelight kissing the spine, top board, and near page leaves (no hard box!)
      const dot = Math.max(2, Math.round(2 * u));
      ctx.save();
      ctx.clip(spinePath);
      halftoneFadeX(ctx, x - spineCurve, boardTopY, spineW + spineCurve, fullH, flCol, clamp(0.38 + 0.44 * str, 0.28, 0.82), fromLeft, dot, 0, 3);
      ctx.restore();
      const topReach = Math.round(w * (0.48 + 0.3 * str));
      const tx = fromLeft ? pageX - 1 : boardRight - topReach;
      halftoneFadeX(ctx, tx, boardTopY, topReach, boardH + 1, flCol, clamp(0.36 + 0.46 * str, 0.26, 0.82), fromLeft, dot, 2, 1);
      ctx.save();
      ctx.clip(pagePath);
      const pageReach = Math.round(pageW * (0.28 + 0.24 * str));
      const px = fromLeft ? pageX : pageX + pageW - pageReach;
      halftoneFadeX(ctx, px, pageTopY, pageReach, blockH, flCol, clamp(0.18 + 0.26 * str, 0.14, 0.44), fromLeft, dot, 4, 2);
      ctx.restore();
    } else {
      const gx0 = fromLeft ? x - 2 : boardRight + 2;
      const gx1 = fromLeft ? x + w * (0.58 + 0.25 * str) : boardRight - w * (0.58 + 0.25 * str);
      const lg = ctx.createLinearGradient(gx0, boardTopY, gx1, yBot);
      lg.addColorStop(0, rgb(flCol, (dark ? 0.52 : 0.3) * str));
      lg.addColorStop(0.35, rgb(flCol, (dark ? 0.2 : 0.12) * str));
      lg.addColorStop(1, rgb(flCol, 0));
      ctx.fillStyle = lg;
      ctx.fillRect(x - 2, boardTopY, w + 4, fullH);
      // Crisp lit highlight along the top cover edge facing the candle
      const rimG = ctx.createLinearGradient(gx0, 0, gx1, 0);
      rimG.addColorStop(0, rgb(isZwischen ? [255, 244, 224] : pal.flameCore || flCol, (dark ? 0.78 : 0.48) * str));
      rimG.addColorStop(0.55, rgb(flCol, (dark ? 0.26 : 0.14) * str));
      rimG.addColorStop(1, rgb(flCol, 0));
      ctx.strokeStyle = rimG;
      ctx.lineWidth = Math.max(1.2, (1.4 + 0.9 * near) * u);
      ctx.beginPath();
      ctx.moveTo(x + 1, boardTopY + 0.8);
      ctx.lineTo(boardRight, boardTopY + 0.8);
      ctx.stroke();
    }
    ctx.restore();
  }

  // 5. Protruding mark & written-note paper slips on the right fore-edge
  let lastSlipY = Infinity;
  for (const slip of foreEdge?.slips || []) {
    const sy = pageBotY - slip.f * blockH;
    if (Math.abs(lastSlipY - sy) < 4.5 * u && !slip.hasNote) continue;
    lastSlipY = sy;
    const sx = rightEdgeAt(sy) - 0.5;
    const len = (slip.hasNote ? 10 : 6) * u;
    const thick = (slip.hasNote ? 3.2 : 2.1) * u;
    ctx.fillStyle = rgb(paperHi, 0.95);
    ctx.fillRect(sx, sy - thick / 2, len, thick);
    if (slip.hasNote) {
      ctx.fillStyle = rgb(pal.you, 0.92);
      ctx.fillRect(sx + len - 2.6 * u, sy - thick / 2, 2.6 * u, thick);
    }
    ctx.strokeStyle = rgb(pal.ink, 0.45);
    ctx.lineWidth = 0.6 * u;
    ctx.strokeRect(sx, sy - thick / 2, len, thick);
  }

  // 6. Trailing swallowtail silk bookmark ribbon emerging from the saved place.
  const highest = foreEdge?.highestFrac ?? 0.45;
  if (highest > 0 && !foreEdge?.finished) {
    const ry = clamp(pageBotY - highest * blockH, pageTopY + 3, pageBotY - 3);
    const rx = rightEdgeAt(ry);
    const rLen = clamp((yBot - ry) + (12 + 16 * near) * u, (14 + 10 * near) * u, (42 + 24 * near) * u);
    const sway = (4.5 + 3.5 * near + (seed % 4)) * u;
    const ribW = Math.max(3.4, (4.0 + 2.4 * near) * u);
    const ribCol = isEngine ? pal.accent : (isProof && dark ? pal.flame : mix(cloth, pal.accent, 0.62));
    ctx.beginPath();
    ctx.moveTo(rx - 2, ry - ribW * 0.32);
    ctx.bezierCurveTo(rx + sway + 3, ry - 0.5, rx + sway + 2.5, ry + rLen * 0.55, rx + sway, ry + rLen);
    ctx.lineTo(rx + sway - ribW * 0.5, ry + rLen - 3.5 * u);
    ctx.lineTo(rx + sway - ribW, ry + rLen);
    ctx.bezierCurveTo(rx + sway - ribW + 2, ry + rLen * 0.55, rx + sway - ribW + 2, ry + 1.5, rx - 2, ry + ribW * 0.4);
    ctx.closePath();
    ctx.fillStyle = rgb(ribCol, 0.94);
    ctx.fill();
    ctx.strokeStyle = rgb(mix(ribCol, [12, 10, 16], 0.36), 0.6);
    ctx.lineWidth = 0.65 * u;
    ctx.stroke();
  }

  ctx.restore();
}
