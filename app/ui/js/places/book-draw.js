/* Theme-native Canvas renderer for one book on the table:
   - Standing cover behind the lying book, leaning subtly against nothing you can see, large,
     in the theme's own hand (cover picture if present, else dyed cloth with title & author).
   - Closed flat book lying in front on the exact same table line at true thickness.
   - Top = front cover (p. 1), bottom = back cover (last page). RTL mirrors spine to right, fore-edge to left.
   - Mediums:
       * Proof:   Proof's two spot inks (--p-you blue, --s-claude vermilion) & 8x8 Bayer halftone (denser = longer)
       * Mordant: copperplate etching (burin lines, cross-hatched spine, damp-paper aquatint wash)
       * Legenda: wax coloured pencil hatching & fountain-pen ink contour
       * Others:  crisp bookbinder ink & wash in each theme's palette
   Caches the static cover + book + slips base layer offscreen so hovering across 2,000 marks stays 60fps. */

import { picture } from '../dom.js';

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

/** Place the top ("p. 1") and bottom ("~p. N") ticks beside the spine without overlapping on thin books. */
export function layoutPageTicks(pageTopY, pageBotY, fontPx, total) {
  const gap = Math.ceil(fontPx * 0.35);
  if (total <= 1) {
    return {
      single: true,
      endY: pageBotY,
      endBaseline: 'bottom',
      endBox: { top: pageBotY - fontPx, bottom: pageBotY },
    };
  }
  const endTop = pageBotY - fontPx;
  const maxStartBottom = endTop - gap;
  const startBottom = Math.max(fontPx, Math.min(pageTopY + fontPx, maxStartBottom));
  return {
    single: false,
    startY: startBottom,
    startBaseline: 'bottom',
    startBox: { top: startBottom - fontPx, bottom: startBottom },
    endY: pageBotY,
    endBaseline: 'bottom',
    endBox: { top: endTop, bottom: pageBotY },
  };
}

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
  const agents = {
    claude: readCssColor(el, '--v-claude', readCssColor(el, '--p-claude', secondInk)),
    codex: readCssColor(el, '--v-codex', readCssColor(el, '--p-codex', accent)),
    antigravity: readCssColor(el, '--v-antigravity', readCssColor(el, '--p-antigravity', accent)),
  };
  const ink = readCssColor(el, '--ground-ink', dark ? [212, 209, 198] : [36, 32, 28]);
  const soft = readCssColor(el, '--ground-soft', dark ? [148, 146, 138] : [108, 100, 88]);
  const rule = readCssColor(el, '--rule', dark ? [52, 54, 62] : [206, 196, 178]);
  const ground = readCssColor(el, '--ground', dark ? [15, 16, 20] : [243, 237, 221]);
  const leafBg = readCssColor(el, '--leaf', ground);

  if (dark) {
    const paper = theme === 'mordant' ? [202, 189, 164] : theme === 'legenda' ? [204, 199, 187] : [206, 201, 189];
    return {
      paper, paperHi: mix(paper, [255, 252, 244], 0.28), paperLo: mix(paper, [20, 18, 16], 0.22),
      leaf: mix(ground, [10, 10, 14], 0.45), outline: mix(ink, [240, 236, 226], 0.15), shadow: [4, 5, 8],
      slip: [232, 228, 218], slipWarm: [214, 208, 192], slipMark: [222, 184, 66],
      accent, you, secondInk, agents, ink, soft, rule, ground, leafBg,
    };
  }
  const paper = theme === 'mordant' ? [249, 244, 230] : theme === 'proof' ? [245, 244, 237] : [248, 246, 238];
  return {
    paper, paperHi: mix(paper, [255, 255, 252], 0.55), paperLo: mix(paper, [160, 146, 124], 0.22),
    leaf: mix(ink, [46, 36, 24], 0.35), outline: mix(ink, [40, 34, 26], 0.25), shadow: [30, 24, 16],
    slip: [255, 253, 245], slipWarm: [241, 234, 216], slipMark: [208, 150, 36],
    accent, you, secondInk, agents, ink, soft, rule, ground, leafBg,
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

/** Word-wrap title onto a cloth cover, returning lines that fit cleanly within `maxW` and `maxLines`. */
function wrapCoverText(ctx, text, maxW, maxLines) {
  const words = String(text || '').trim().split(/\s+/).filter(Boolean);
  if (!words.length) return [];
  const lines = [];
  let cur = '';
  for (const w of words) {
    const next = cur ? cur + ' ' + w : w;
    if (cur && ctx.measureText(next).width > maxW) {
      lines.push(cur);
      cur = w;
      if (lines.length >= maxLines - 1) break;
    } else {
      cur = next;
    }
  }
  if (cur && lines.length < maxLines) lines.push(cur);
  // Ellipsize last line if still overflowing or truncated
  const usedWords = lines.join(' ').split(/\s+/).length;
  let last = lines[lines.length - 1] || '';
  if (usedWords < words.length || ctx.measureText(last).width > maxW) {
    while (last.length > 3 && ctx.measureText(last + '…').width > maxW) last = last.slice(0, -1).trimEnd();
    lines[lines.length - 1] = last + '…';
  }
  return lines;
}

/** Print a cover image through Proof's exact two-ink Bayer 8x8 halftone separation (blue + vermilion). */
function makeProofCoverCanvas(img, W, H, pal, dark, dpr = 1) {
  const scale = Math.min(2, dpr || 1);
  const dot = W > 180 ? 2 : 1;
  const cw = Math.max(40, Math.round((W * scale) / dot));
  const ch = Math.max(60, Math.round((H * scale) / dot));
  const src = document.createElement('canvas');
  src.width = cw;
  src.height = ch;
  const sg = src.getContext('2d', { willReadFrequently: true });
  const k = Math.max(cw / img.naturalWidth, ch / img.naturalHeight);
  const dw = img.naturalWidth * k, dh = img.naturalHeight * k;
  sg.imageSmoothingQuality = 'high';
  sg.drawImage(img, (cw - dw) / 2, (ch - dh) / 2, dw, dh);
  const d = sg.getImageData(0, 0, cw, ch).data;

  const l = new Float32Array(cw * ch);
  for (let i = 0; i < l.length; i++) l[i] = (d[i * 4] * 0.3 + d[i * 4 + 1] * 0.59 + d[i * 4 + 2] * 0.11) / 255;
  const sorted = [...l].sort((a, b) => a - b);
  const lo = sorted[Math.floor(sorted.length * 0.03)];
  const hi = Math.max(lo + 0.15, sorted[Math.floor(sorted.length * 0.97)]);

  const out = document.createElement('canvas');
  out.width = cw;
  out.height = ch;
  const og = out.getContext('2d');
  const imgData = og.createImageData(cw, ch);
  const paper = pal.leafBg, blue = pal.you, red = pal.secondInk;
  const both = dark
    ? blue.map((v, i) => Math.max(v, red[i]))
    : blue.map((v, i) => Math.round(v * red[i] / 255 * 0.7 + 14));

  for (let y = 0; y < ch; y++) {
    for (let x = 0; x < cw; x++) {
      const idx = y * cw + x;
      const v = clamp((l[idx] - lo) / (hi - lo), 0, 1);
      const warm = Math.max(0, (d[idx * 4] - (d[idx * 4 + 1] + d[idx * 4 + 2]) / 2) / 255 * 1.5);
      const darkTone = dark ? v : 1 - v;
      const warmTone = dark ? warm * (0.4 + 0.6 * v) : warm;
      const a = (dark ? darkTone * Math.max(0, 1 - warmTone * 1.4) : darkTone) > bayer(x, y);
      const b = warmTone > bayer(x + 3, y + 5);
      const c = a && b ? both : a ? blue : b ? red : paper;
      const o = idx * 4;
      imgData.data[o] = c[0];
      imgData.data[o + 1] = c[1];
      imgData.data[o + 2] = c[2];
      imgData.data[o + 3] = 255;
    }
  }
  og.putImageData(imgData, 0, 0);
  return out;
}

/** Paint the large standing cover behind the lying book, resting on the exact same table line. */
function drawStandingCover(ctx, g, { work, coverImg, theme, dark, pal, hostEl, rng, dpr = 1 }) {
  const { coverX, coverY, coverW, coverH, isRtl, u, rnd } = g;
  const isProof = theme === 'proof';
  const isMordant = theme === 'mordant';
  const isLegenda = theme === 'legenda';
  const hasPic = !!(coverImg && coverImg.complete && coverImg.naturalWidth > 0 && work.binding !== 'cloth');

  const cloth = clothTone(work.spineColor, dark);
  const clothDark = mix(cloth, [10, 10, 14], 0.42);
  const clothHi = mix(cloth, [248, 244, 234], dark ? 0.34 : 0.26);

  // Subtle poised lean ("leaning against nothing you can see"), pivoted from its resting corner on the table line
  const leanRad = isRtl ? 0.032 : -0.032;
  const pivotX = isRtl ? (coverX + coverW) : coverX;
  const pivotY = coverY + coverH;

  ctx.save();
  // Grounded contact shadow on the table line beneath the standing cover
  const csh = ctx.createLinearGradient(coverX, pivotY - 2, coverX, pivotY + 8);
  csh.addColorStop(0, rgb(pal.shadow, dark ? 0.56 : 0.24));
  csh.addColorStop(1, rgb(pal.shadow, 0));
  ctx.fillStyle = csh;
  ctx.fillRect(coverX - 8, pivotY - 1, coverW + 16, 9);

  ctx.translate(pivotX, pivotY);
  ctx.rotate(leanRad);
  ctx.translate(-pivotX, -pivotY);

  // Soft ambient drop shadow cast sideways behind the standing cover
  ctx.save();
  ctx.fillStyle = rgb(pal.shadow, dark ? 0.48 : 0.16);
  ctx.fillRect(coverX + (isRtl ? -7 : 7), coverY + 5, coverW, coverH - 5);
  ctx.restore();

  // Subtle physical board side thickness edge (left side for LTR, right for RTL)
  const edgeW = Math.max(4, Math.round(5 * u));
  const edgeX = isRtl ? (coverX + coverW) : (coverX - edgeW);
  ctx.fillStyle = rgb(clothDark, 0.92);
  ctx.fillRect(edgeX, coverY + 1, edgeW, coverH - 1);
  ctx.fillStyle = rgb(clothHi, 0.28);
  ctx.fillRect(edgeX + (isRtl ? edgeW - 1 : 0), coverY + 1, 1, coverH - 1);

  // Cover board face
  ctx.save();
  ctx.beginPath();
  ctx.rect(coverX, coverY, coverW, coverH);
  ctx.clip();

  if (hasPic) {
    if (isProof) {
      const printed = makeProofCoverCanvas(coverImg, coverW, coverH, pal, dark, dpr);
      ctx.imageSmoothingEnabled = false;
      ctx.drawImage(printed, coverX, coverY, coverW, coverH);
      ctx.imageSmoothingEnabled = true;
    } else {
      const k = Math.max(coverW / coverImg.naturalWidth, coverH / coverImg.naturalHeight);
      const dw = coverImg.naturalWidth * k, dh = coverImg.naturalHeight * k;
      ctx.drawImage(coverImg, coverX + (coverW - dw) / 2, coverY + (coverH - dh) / 2, dw, dh);
      if (isMordant) {
        // Subtle warm paper wash vignette along cover edges
        const vig = ctx.createLinearGradient(coverX, coverY, coverX + coverW, coverY);
        vig.addColorStop(0, rgb(pal.shadow, 0.18));
        vig.addColorStop(0.08, rgb(pal.shadow, 0));
        vig.addColorStop(0.92, rgb(pal.shadow, 0));
        vig.addColorStop(1, rgb(pal.shadow, 0.14));
        ctx.fillStyle = vig;
        ctx.fillRect(coverX, coverY, coverW, coverH);
      }
    }
  } else {
    // Cloth board in the book's colour with the title & author set cleanly in the upper half (visible above even thick books!)
    if (isProof) {
      // Proof: press-plate cloth in Proof's Bayer halftone
      ctx.fillStyle = rgb(pal.leafBg);
      ctx.fillRect(coverX, coverY, coverW, coverH);
      const clothSpot = lum(cloth) < 0.35 ? pal.you : cloth;
      ctx.fillStyle = rgb(clothSpot, dark ? 0.24 : 0.20);
      ctx.fillRect(coverX, coverY, coverW, coverH);
      fillHalftone(ctx, coverX, coverY, coverW, coverH, clothSpot, dark ? 0.42 : 0.36, 2, 0, 0);
      // Crisp top/bottom accent press bars
      fillHalftone(ctx, coverX + 12, coverY + 12, coverW - 24, 5, pal.secondInk, 0.78, 2, 3, 5);
    } else if (isMordant) {
      // Mordant: damp-paper cloth wash + binder's etched frame
      const bg = ctx.createLinearGradient(coverX, coverY, coverX + coverW, coverY + coverH);
      bg.addColorStop(0, rgb(mix(cloth, clothHi, 0.16)));
      bg.addColorStop(0.65, rgb(cloth));
      bg.addColorStop(1, rgb(mix(cloth, clothDark, 0.22)));
      ctx.fillStyle = bg;
      ctx.fillRect(coverX, coverY, coverW, coverH);
      for (let i = 0; i < 90; i++) {
        const px = coverX + rng() * coverW, py = coverY + rng() * coverH;
        ctx.fillStyle = rgb(rng() < 0.5 ? clothDark : clothHi, 0.05 + rng() * 0.06);
        ctx.beginPath();
        ctx.ellipse(px, py, 3 + rng() * 8, 1.5 + rng() * 4, rng() * Math.PI, 0, Math.PI * 2);
        ctx.fill();
      }
    } else if (isLegenda) {
      // Legenda: wax coloured-pencil hatched cloth
      ctx.fillStyle = rgb(mix(cloth, pal.leafBg, dark ? 0.35 : 0.25));
      ctx.fillRect(coverX, coverY, coverW, coverH);
      fillPencilBand(ctx, coverX, coverY, coverW, coverH, cloth, clothDark, rng, false);
    } else {
      // Other 8 themes: crisp dyed cloth with subtle linen sheen
      const bg = ctx.createLinearGradient(coverX, coverY, coverX + coverW, coverY);
      bg.addColorStop(0, rgb(mix(cloth, clothDark, 0.16)));
      bg.addColorStop(0.10, rgb(mix(cloth, clothHi, 0.10)));
      bg.addColorStop(0.88, rgb(cloth));
      bg.addColorStop(1, rgb(mix(cloth, clothDark, 0.14)));
      ctx.fillStyle = bg;
      ctx.fillRect(coverX, coverY, coverW, coverH);
    }

    // Subtle spine hinge groove along the binding side
    const hingeX = isRtl ? (coverX + coverW - 12 * u) : (coverX + 12 * u);
    ctx.strokeStyle = rgb(clothDark, 0.45);
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(hingeX, coverY);
    ctx.lineTo(hingeX, coverY + coverH);
    ctx.stroke();

    // Lettering colour with guaranteed legibility on the cloth
    const bgLum = isProof ? lum(pal.leafBg) : lum(cloth);
    const onCloth = isProof
      ? pal.ink
      : (bgLum > 0.50 ? [28, 24, 20] : [244, 238, 224]);
    const onClothSoft = mix(onCloth, isProof ? pal.leafBg : cloth, 0.34);

    // Classic binder's stamped inner frame
    const pad = Math.round(18 * u);
    const fx = coverX + (isRtl ? pad : pad + 5 * u);
    const fw = coverW - pad * 2 - 5 * u;
    const fy = coverY + pad;
    const fh = coverH - pad * 2;
    ctx.strokeStyle = rgb(onCloth, isMordant ? 0.48 : isLegenda ? 0.56 : 0.36);
    ctx.lineWidth = isLegenda ? 1.1 : 0.9;
    if (isMordant) {
      etchedLine(ctx, fx, fy, fx + fw, fy, rnd, 0.4, 14);
      etchedLine(ctx, fx, fy + 4, fx + fw, fy + 4, rnd, 0.35, 14);
      etchedLine(ctx, fx, fy + fh, fx + fw, fy + fh, rnd, 0.4, 14);
    } else if (!isProof) {
      ctx.strokeRect(fx + 0.5, fy + 0.5, fw - 1, fh - 1);
      if (isLegenda) ctx.strokeRect(fx + 4.5, fy + 4.5, fw - 9, fh - 9);
    }

    // Display title & author set cleanly in the upper clear area above the lying book!
    const css = getComputedStyle(hostEl);
    const displayFace = css.getPropertyValue('--f-display').trim() || 'serif';
    const labelFace = css.getPropertyValue('--f-label').trim() || 'sans-serif';
    const titleStyle = css.getPropertyValue('--title-style').trim() || 'normal';
    const titleWeight = css.getPropertyValue('--title-weight').trim() || '400';

    const titleText = work.short || work.title || '';
    const textW = fw - 14 * u;
    const textX = fx + fw / 2;
    let titlePx = clamp(Math.round(coverW * 0.135), 18, 32);
    ctx.font = `${titleStyle} ${titleWeight} ${titlePx}px ${displayFace}`;
    let lines = wrapCoverText(ctx, titleText, textW, 3);
    if (lines.length >= 3 && titleText.length > 26) {
      titlePx = Math.max(16, Math.round(titlePx * 0.80));
      ctx.font = `${titleStyle} ${titleWeight} ${titlePx}px ${displayFace}`;
      lines = wrapCoverText(ctx, titleText, textW, 3);
    }

    // Back plate behind Proof title so text stays razor-sharp over halftone
    const topStart = fy + Math.round(24 * u);
    const lineH = Math.round(titlePx * 1.16);
    if (isProof) {
      const boxH = lines.length * lineH + (work.author ? 28 * u : 12 * u);
      ctx.fillStyle = rgb(pal.leafBg, 0.86);
      ctx.fillRect(fx + 2, topStart - 10 * u, fw - 4, boxH + 10 * u);
    }

    ctx.fillStyle = rgb(onCloth, 0.96);
    ctx.textAlign = 'center';
    ctx.textBaseline = 'top';
    lines.forEach((line, i) => {
      ctx.fillText(line, textX, topStart + i * lineH);
    });

    if (work.author) {
      const auPx = Math.max(12, Math.round(12.5 * u));
      ctx.font = `400 ${auPx}px ${labelFace}`;
      ctx.fillStyle = rgb(onClothSoft, 0.92);
      const auY = topStart + lines.length * lineH + Math.round(10 * u);
      const auLines = wrapCoverText(ctx, work.author, textW, 1);
      if (auLines[0]) ctx.fillText(auLines[0], textX, auY);
    }
  }

  // Subtle shadow cast upward by the lying book resting right in front of the cover
  const frontTop = g.boardTopY;
  if (frontTop < coverY + coverH && frontTop > coverY) {
    const fgSh = ctx.createLinearGradient(0, frontTop - 16, 0, frontTop + 2);
    fgSh.addColorStop(0, rgb(pal.shadow, 0));
    fgSh.addColorStop(1, rgb(pal.shadow, dark ? 0.55 : 0.24));
    ctx.fillStyle = fgSh;
    ctx.fillRect(coverX, frontTop - 16, coverW, 20);
  }
  ctx.restore(); // end cover clip

  // Outer cover contour in each theme's hand
  ctx.save();
  if (isProof) {
    ctx.strokeStyle = rgb(pal.secondInk, 0.92);
    ctx.lineWidth = 1.6;
    ctx.strokeRect(coverX + 0.5, coverY + 0.5, coverW - 1, coverH - 1);
  } else if (isMordant) {
    ctx.strokeStyle = rgb(pal.outline, dark ? 0.45 : 0.62);
    ctx.lineWidth = 1.05;
    etchedLine(ctx, coverX, coverY, coverX + coverW, coverY, rnd, 0.45, 16);
    etchedLine(ctx, coverX + coverW, coverY, coverX + coverW, coverY + coverH, rnd, 0.45, 22);
    etchedLine(ctx, coverX, coverY, coverX, coverY + coverH, rnd, 0.45, 22);
  } else if (isLegenda) {
    ctx.strokeStyle = rgb(pal.you, dark ? 0.85 : 0.72);
    ctx.lineWidth = 1.4;
    ctx.strokeRect(coverX + 0.5, coverY + 0.5, coverW - 1, coverH - 1);
  } else {
    ctx.strokeStyle = rgb(pal.outline, dark ? 0.34 : 0.28);
    ctx.lineWidth = 1;
    ctx.strokeRect(coverX + 0.5, coverY + 0.5, coverW - 1, coverH - 1);
  }
  ctx.restore();

  ctx.restore(); // end lean transform
}

/** Draw one paper slip sticking out of the fore-edge (right for LTR, left for RTL). */
function drawSlip(ctx, { edgeX, sy, len, thick, tilt, isRtl, isAct, hasNote, isQuestion, agent, stackCount, sRng, pal }) {
  const dir = isRtl ? -1 : 1;
  const sx = edgeX - dir * 2;
  const ex = sx + dir * len;
  const notch = dir * 2.0;

  ctx.save();
  ctx.fillStyle = rgb(pal.shadow, pal.ground[0] < 100 ? (isAct ? 0.72 : 0.48) : (isAct ? 0.30 : 0.18));
  ctx.beginPath();
  ctx.moveTo(sx, sy - thick / 2 + 1.8);
  ctx.lineTo(ex, sy - thick / 2 + tilt + 1.8);
  ctx.lineTo(ex - notch, sy + thick / 2 + tilt + 1.8);
  ctx.lineTo(sx, sy + thick / 2 + 1.8);
  ctx.closePath();
  ctx.fill();

  ctx.beginPath();
  ctx.moveTo(sx, sy - thick / 2);
  ctx.lineTo(ex, sy - thick / 2 + tilt);
  ctx.lineTo(ex - notch, sy + thick / 2 + tilt);
  ctx.lineTo(sx, sy + thick / 2);
  ctx.closePath();
  const body = isAct ? pal.paperHi : mix(pal.slip, pal.slipWarm, sRng() * 0.65);
  ctx.fillStyle = rgb(body, isAct ? 1 : 0.96);
  ctx.fill();

  const tipW = isAct ? 12 : isQuestion ? 9 : hasNote ? 7.5 : 4.5;
  const tipCol = isAct ? pal.accent : isQuestion ? (pal.agents?.[agent] || pal.secondInk) : hasNote ? pal.you : pal.slipMark;
  ctx.save();
  ctx.clip();
  ctx.fillStyle = rgb(tipCol, isAct ? 0.98 : 0.92);
  const tipLeft = isRtl ? ex - 2 : ex - tipW - 2;
  ctx.fillRect(tipLeft, sy - thick - 4, tipW + 4, thick * 2 + 8);
  ctx.restore();

  ctx.strokeStyle = rgb(isAct ? pal.accent : pal.leaf, isAct ? 0.95 : 0.36);
  ctx.lineWidth = isAct ? 1.25 : 0.7;
  ctx.stroke();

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
 * Create a cached renderer for one book (standing cover behind + flat closed book on the same table line).
 * Call `renderer.render({ activeSlipIndex, hoverPage, hoverBandId, theme, dark, u })` on interaction.
 */
export function createFlatBookRenderer(canvas, hostEl, model, onCoverLoaded = null) {
  const offscreen = document.createElement('canvas');
  let baseKey = '';
  let geom = null;
  let slipBoxes = [];
  let bandBoxes = [];

  // Async cover image loader (invalidates cache cleanly when image arrives or changes)
  let coverUrl = '';
  let coverImg = null;
  let coverState = 0; // increments when image finishes loading or errors
  function syncCoverImage() {
    const url = model.coverUrl || '';
    if (url === coverUrl) return;
    coverUrl = url;
    coverImg = null;
    if (!url) { coverState++; return; }
    const img = picture(url, {
      onload: () => {
        if (coverUrl !== url) return;
        coverImg = img;
        coverState++;
        baseKey = '';
        onCoverLoaded?.();
      },
      onerror: () => {
        if (coverUrl !== url) return;
        coverImg = null;
        coverState++;
        baseKey = '';
        onCoverLoaded?.();
      },
    });
    if (img.complete && img.naturalWidth > 0) {
      coverImg = img;
      coverState++;
      baseKey = '';
    }
  }

  function computeGeom(W, H, u) {
    const { work, pageModel } = model;
    const isRtl = work.dir === 'rtl';
    const spineMm = work.spineMm || (pageModel.hasPages ? Math.max(8, Math.round(pageModel.total * 0.06)) : 14);
    const bottomPad = Math.min(Math.round(H * 0.16), Math.max(52, Math.round(58 * u)));
    const tableY = Math.round(H - bottomPad);

    const tickPad = pageModel.hasPages
      ? Math.min(Math.round(W * 0.16), Math.max(78, Math.round(74 * u)))
      : Math.round(16 * u);
    const slipRoom = Math.min(Math.round(W * 0.24), Math.max(108, Math.round(136 * u)));
    const bookW = clamp(W - tickPad - slipRoom, 120, Math.round(700 * Math.min(u, 1.35)));
    const bookX = isRtl ? (W - tickPad - bookW) : tickPad;

    const spineW = clamp(Math.round((22 + spineMm * 0.22) * Math.min(u, 1.35)), 20, 36);
    const overhang = Math.round(12 * Math.min(u, 1.35));
    const pageW = Math.max(80, bookW - spineW - overhang);
    const pageX = isRtl ? (bookX + overhang) : (bookX + spineW);
    const spineX = isRtl ? (bookX + bookW - spineW) : bookX;
    const boardLeft = isRtl ? bookX : pageX - 1;
    const boardRight = isRtl ? (pageX + pageW + 1) : (bookX + bookW);

    // Standing cover behind the lying book: shares the exact same tableY baseline,
    // sized tall enough so ~two-thirds rises clearly above even thick tomes (e.g. 1280x800).
    const coverH = clamp(Math.round(tableY - Math.round(10 * Math.min(u, 1.3))), Math.min(Math.round(tableY - 8), 180), Math.round(480 * Math.min(u, 1.35)));
    const coverW = Math.min(Math.round(pageW * 0.62), Math.round(coverH * 0.67));
    const coverX = Math.round(pageX + (pageW - coverW) * (isRtl ? 0.56 : 0.44));
    const coverY = tableY - coverH;

    // Lying book: true-to-scale thickness capped to ~1/3 of coverH so upper cover title is never cut in half!
    const boardH = clamp(Math.round((5.5 + spineMm * 0.055) * Math.min(u, 1.3)), 5, 9);
    const maxBlock = Math.max(48, Math.min(Math.round(180 * Math.min(u, 1.35)), Math.round(coverH * 0.35) - boardH * 2));
    const minBlock = Math.max(24, Math.min(Math.round(30 * Math.min(u, 1.25)), Math.round(maxBlock * 0.45)));
    const scaleMm = maxBlock / 48;
    const blockH = clamp(Math.round(spineMm * scaleMm), minBlock, maxBlock);

    const yBot = tableY;
    const boardBotY = yBot - boardH;
    const pageBotY = boardBotY;
    const pageTopY = pageBotY - blockH;
    const boardTopY = pageTopY - boardH;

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
      W, H, u, isRtl, spineMm, blockH, boardH, spineW, overhang, bottomPad,
      bookW, bookX, tableY, yBot, boardBotY, pageBotY, pageTopY, boardTopY,
      pageX, pageW, spineX, boardLeft, boardRight,
      coverX, coverY, coverW, coverH,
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

    // Table surface line (shared by standing cover and lying book)
    ctx.save();
    ctx.strokeStyle = rgb(pal.rule, 0.85);
    ctx.lineWidth = 1;
    const lineL = g.isRtl ? 20 : 0;
    const lineR = g.isRtl ? W : W - 20;
    if (isMordant) etchedLine(ctx, lineL, g.tableY + 0.5, lineR, g.tableY + 0.5, g.rnd, 0.35, 34);
    else { ctx.beginPath(); ctx.moveTo(lineL, g.tableY + 0.5); ctx.lineTo(lineR, g.tableY + 0.5); ctx.stroke(); }
    ctx.restore();

    // 0. Standing cover behind the lying book (both resting on tableY!)
    drawStandingCover(ctx, g, { work, coverImg, theme, dark, pal, hostEl, rng, dpr });

    // 1. Contact shadow beneath back cover of the lying book
    ctx.save();
    const shGrad = ctx.createLinearGradient(g.bookX, g.yBot, g.bookX, g.yBot + 11);
    shGrad.addColorStop(0, rgb(pal.shadow, dark ? 0.62 : 0.24));
    shGrad.addColorStop(1, rgb(pal.shadow, 0));
    ctx.fillStyle = shGrad;
    ctx.fillRect(g.bookX, g.yBot, g.bookW + 2, 11);
    ctx.restore();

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

    const leafStep = clamp(g.blockH / Math.min(pageModel.total || 48, 96), 2.1, 3.6);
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

    const maxSec = Math.max(2400, ...sittings.map(s => s.seconds || 0));
    // Lay out bands with a >= 4.5px minimum height and separate adjacent/clustered sittings so each owns its own pointer target
    const MIN_BAND_H = 4.5;
    const laidBands = sittings.map(band => {
      const y1 = g.pageTopY + band.f0 * g.blockH;
      const y2 = g.pageTopY + band.f1 * g.blockH;
      const h = Math.max(MIN_BAND_H, Math.abs(y2 - y1));
      const y0 = clamp(Math.min(y1, y2), g.pageTopY, Math.max(g.pageTopY, g.pageBotY - h));
      return { band, y0, h, y1: y0 + h };
    });
    for (let i = 1; i < laidBands.length; i++) {
      if (laidBands[i].y0 < laidBands[i - 1].y1) {
        laidBands[i].y0 = laidBands[i - 1].y1;
        laidBands[i].y1 = laidBands[i].y0 + laidBands[i].h;
      }
    }
    if (laidBands.length && laidBands[laidBands.length - 1].y1 > g.pageBotY) {
      laidBands[laidBands.length - 1].y1 = g.pageBotY;
      laidBands[laidBands.length - 1].y0 = Math.max(g.pageTopY, laidBands[laidBands.length - 1].y1 - laidBands[laidBands.length - 1].h);
      for (let i = laidBands.length - 2; i >= 0; i--) {
        if (laidBands[i].y1 > laidBands[i + 1].y0) {
          laidBands[i].y1 = laidBands[i + 1].y0;
          laidBands[i].y0 = Math.max(g.pageTopY, laidBands[i].y1 - laidBands[i].h);
        }
      }
    }

    laidBands.forEach(({ band, y0: bTop, y1: bBot }, idx) => {
      const hBand = Math.max(1, bBot - bTop);
      const bx = g.pageX - 5, bw = g.pageW + 10;

      if (isProof) {
        const isWarm = band.light === 'morning' || band.light === 'lamp' ? true : band.light === 'noon' || band.light === 'night' ? false : idx % 2 === 0;
        const spot = isWarm ? pal.secondInk : pal.you;
        const durRatio = clamp((band.seconds || 900) / maxSec, 0, 1);
        const density = 0.20 + durRatio * 0.62;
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
        const useAccent = idx % 2 === 0;
        const base = useAccent ? pal.accent : pal.you;
        const durRatio = clamp((band.seconds || 900) / maxSec, 0, 1);
        ctx.fillStyle = rgb(base, (dark ? 0.30 : 0.24) + durRatio * 0.26);
        ctx.fillRect(bx, bTop, bw, hBand);
        ctx.fillStyle = rgb(base, 0.45);
        ctx.fillRect(bx, bTop, bw, 0.8);
      }

      bandBoxes.push({ band, y0: bTop, y1: bBot });
    });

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
      const rEndY = g.yBot + Math.min(Math.round((g.bottomPad || 58) * 0.68), Math.round(38 * u));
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

      if (pageModel.hasPages) {
        ctx.font = `${pageFontPx}px ${labelFont}`;
        ctx.fillStyle = rgb(pal.soft, 0.95);
        ctx.textBaseline = 'middle';
        ctx.textAlign = g.isRtl ? 'right' : 'left';
        ctx.fillText(`p.\u00a0${pageModel.formatPage(currentPage)}`, rx + swayDir * 24, rEndY - 7);
      }
      ctx.restore();
    }

    // 6. Protruding paper slips
    slipBoxes = [];
    if (slips.length > 0) {
      const bins = new Map();
      const binSize = slips.length > 120 ? 2 : 0;
      slips.forEach((a, idx) => {
        const sy = g.pageTopY + a.f * g.blockH;
        const key = binSize ? Math.round(sy / binSize) : idx;
        const prev = bins.get(key);
        if (!prev) bins.set(key, { a, idx, sy, count: 1, indices: [idx] });
        else {
          prev.count++;
          prev.indices.push(idx);
          const rank = (x) => (x.hasNote ? 2 : x.isQuestion ? 1 : 0);
          if (rank(a) > rank(prev.a)) { prev.a = a; prev.idx = idx; }
        }
      });

      const list = [...bins.values()].sort((x, y) => ((x.a.hasNote ? 2 : x.a.isQuestion ? 1 : 0) - (y.a.hasNote ? 2 : y.a.isQuestion ? 1 : 0)) || x.sy - y.sy);
      for (const item of list) {
        const sRng = makeRng(seedOf(item.a.id));
        const baseLen = item.a.hasNote ? (34 + sRng() * 16) : item.a.isQuestion ? (28 + sRng() * 14) : (18 + sRng() * 11);
        const thick = item.a.hasNote ? 4.2 : item.a.isQuestion ? 3.8 : 2.5;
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
          isQuestion: item.a.isQuestion,
          agent: item.a.agent,
          stackCount: item.count,
          sRng,
          pal,
        });
        slipBoxes.push({ ...box, index: item.idx, sy: item.sy, a: item.a });
      }
    }

    // 7. Page-edge ticks beside the spine (>= 13px; omitted when a book has no pages yet)
    if (pageModel.hasPages) {
      ctx.save();
      ctx.font = `${pageFontPx}px ${labelFont}`;
      ctx.fillStyle = rgb(pal.soft, 0.90);
      ctx.textAlign = g.isRtl ? 'left' : 'right';
      const tickX = g.isRtl ? (g.bookX + g.bookW + 12) : (g.bookX - 12);
      const endLabel = (pageModel.complete ? '' : '~') + 'p.\u00a0' + pageModel.formatPage(pageModel.total);
      const ticks = layoutPageTicks(g.pageTopY, g.pageBotY, pageFontPx, pageModel.total);
      if (!ticks.single) {
        ctx.textBaseline = ticks.startBaseline;
        ctx.fillText('p.\u00a01', tickX, ticks.startY);
      }
      ctx.textBaseline = ticks.endBaseline;
      ctx.fillText(endLabel, tickX, ticks.endY);
      ctx.restore();
    }
  }

  function render({ activeSlipIndex = -1, hoverPage = null, hoverBand = null, theme = 'proof', dark = false, u = 1 } = {}) {
    syncCoverImage();
    const rect = canvas.getBoundingClientRect();
    const W = Math.max(260, Math.round(rect.width));
    const H = Math.max(240, Math.round(rect.height));
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const key = [W, H, dpr, theme, dark, u.toFixed(2), model.revision, coverState].join('|');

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

    // Overlay 1: Sitting band under the pointer ("17 Dec, 48 min, p. 205 to 262")
    if (hoverBand && hoverBand.id) {
      const box = bandBoxes.find(b => b.band.id === hoverBand.id);
      if (box) {
        const yMid = (box.y0 + box.y1) / 2;
        const feTop = geom.foreEdgeAt(box.y0), feBot = geom.foreEdgeAt(box.y1);
        const sx0 = geom.isRtl ? Math.min(feTop, feBot) : geom.pageX;
        const sx1 = geom.isRtl ? (geom.pageX + geom.pageW) : Math.max(feTop, feBot);

        ctx.save();
        ctx.fillStyle = rgb(pal.accent, dark ? 0.16 : 0.12);
        ctx.fillRect(sx0, box.y0, sx1 - sx0, box.y1 - box.y0);
        ctx.strokeStyle = rgb(pal.accent, 0.95);
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.moveTo(sx0, Math.round(box.y0) + 0.5);
        ctx.lineTo(sx1, Math.round(box.y0) + 0.5);
        ctx.moveTo(sx0, Math.round(box.y1) - 0.5);
        ctx.lineTo(sx1, Math.round(box.y1) - 0.5);
        ctx.stroke();

        // Crisp evening readout placed cleanly above the lying book's top edge (never colliding with slips!)
        if (hoverBand.label) {
          const text = hoverBand.label;
          ctx.font = `${pageFontPx}px ${labelFont}`;
          const tw = ctx.measureText(text).width;
          const padX = 8, padY = 4;
          const chipH = pageFontPx + padY * 2;
          const chipW = tw + padX * 2;
          const dir = geom.isRtl ? -1 : 1;
          // Anchor right beside the fore-edge if room, else cleanly at the top-right shoulder of the lying book
          const feMid = geom.foreEdgeAt(yMid);
          const roomRight = geom.isRtl ? (feMid - 14) : (W - feMid - 14);
          let cx, cy;
          if (roomRight >= chipW + 16 && !model.slips.length) {
            cx = geom.isRtl ? (feMid - 16 - chipW) : (feMid + 16);
            cy = clamp(yMid - chipH / 2, geom.pageTopY - 4, geom.pageBotY - chipH + 4);
            ctx.lineWidth = 1;
            ctx.beginPath();
            ctx.moveTo(feMid + dir * 2, Math.round(yMid) + 0.5);
            ctx.lineTo(feMid + dir * 16, Math.round(yMid) + 0.5);
            ctx.stroke();
          } else {
            // Sit cleanly right above the fore-edge end of the top cover, clear of slips & standing cover
            const wantX = geom.isRtl ? geom.bookX : Math.max(geom.coverX + geom.coverW + 12, geom.boardRight - chipW);
            cx = clamp(wantX, 6, Math.max(6, W - chipW - 6));
            cy = Math.max(8, geom.boardTopY - chipH - 10);
            ctx.lineWidth = 1;
            ctx.setLineDash([2, 3]);
            ctx.beginPath();
            const stemX = clamp(cx + chipW * 0.5, geom.pageX + 20, geom.pageX + geom.pageW - 8);
            ctx.moveTo(stemX, cy + chipH);
            ctx.lineTo(stemX, box.y0);
            ctx.stroke();
            ctx.setLineDash([]);
          }
          ctx.fillStyle = rgb(pal.ground, 0.94);
          ctx.fillRect(cx, cy, chipW, chipH);
          ctx.strokeStyle = rgb(pal.accent, 0.72);
          ctx.lineWidth = 1;
          ctx.strokeRect(cx + 0.5, cy + 0.5, chipW - 1, chipH - 1);
          ctx.fillStyle = rgb(pal.ink, 0.98);
          ctx.textBaseline = 'middle';
          ctx.textAlign = 'left';
          ctx.fillText(text, cx + padX, cy + chipH / 2 + 0.5);
        }
        ctx.restore();
      }
    } else if (hoverPage && typeof hoverPage.frac === 'number') {
      // Overlay 1b: Hovered unread/plain page slice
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
        ctx.textBaseline = 'middle';
        ctx.textAlign = geom.isRtl ? 'right' : 'left';
        const tx = tagEnd + dir * 6;
        const tw = ctx.measureText(hoverPage.label).width;
        const bx = geom.isRtl ? tx - tw - 6 : tx - 4;
        ctx.fillStyle = rgb(pal.ground, 0.90);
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
      const baseLen = a.hasNote ? (34 + sRng() * 16) : a.isQuestion ? (28 + sRng() * 14) : (18 + sRng() * 11);
      const box = drawSlip(ctx, {
        edgeX: geom.foreEdgeAt(sy),
        sy,
        len: baseLen + 26,
        thick: 6.8,
        tilt: 0,
        isRtl: geom.isRtl,
        isAct: true,
        hasNote: a.hasNote,
        isQuestion: a.isQuestion,
        agent: a.agent,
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
    // 1. Check protruding slips first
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

    // 2. Check lying book page block (bands + pages)
    if (py >= geom.pageTopY && py <= geom.pageBotY) {
      const fe = geom.foreEdgeAt(py);
      const minX = geom.isRtl ? fe : geom.pageX;
      const maxX = geom.isRtl ? (geom.pageX + geom.pageW) : fe;
      if (px >= minX && px <= maxX) {
        const frac = clamp((py - geom.pageTopY) / Math.max(1, geom.blockH), 0, 1);
        // First check direct containment inside each separated band (>= 4.5px each); only if between bands, allow 2px slack
        let hitBand = null, bestDist = Infinity;
        for (const b of bandBoxes) {
          if (py >= b.y0 && py <= b.y1) {
            const d = Math.abs(py - (b.y0 + b.y1) * 0.5);
            if (d < bestDist) { bestDist = d; hitBand = b.band; }
          }
        }
        if (!hitBand) {
          for (const b of bandBoxes) {
            if (py >= b.y0 - 2 && py <= b.y1 + 2) {
              const d = Math.abs(py - (b.y0 + b.y1) * 0.5);
              if (d < bestDist) { bestDist = d; hitBand = b.band; }
            }
          }
        }
        return { kind: 'page', frac, band: hitBand };
      }
    }

    // 3. Check standing cover behind the lying book (clicking it opens the book!)
    if (py >= geom.coverY && py <= geom.boardTopY && px >= geom.coverX && px <= geom.coverX + geom.coverW) {
      return { kind: 'cover' };
    }

    return null;
  }

  function invalidate() { baseKey = ''; }

  return { render, hitTest, invalidate, get geom() { return geom; }, get bandBoxes() { return bandBoxes; } };
}
