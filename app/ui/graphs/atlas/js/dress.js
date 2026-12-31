/* What the Atlas looks like in each theme. The lands, the ways and how you move are the same everywhere: a theme gives the
   ground, the inks, the letters and how a land is laid down. `lay`: 0 a chart with its coast and its heights, 1 a printer's
   screen, 2 sheets of paper cut and stacked, 3 engraved lines that rise with the land, 4 light, 5 cloth, 6 stone grained by hand. */
const LAY = { chart: 0, screen: 1, paper: 2, engraved: 3, light: 4, cloth: 5, stone: 6 };

/* Seven distinct, theme-native hues for lands (by day and by night) — never author inks (--p-*).
   Every palette holds >= 3:1 on ground for shores/notes, >= 4.5:1 for land names, and OKLab separation
   >= 12 between neighbours in the order and >= 8 between any pair, with colour-blind separation. */
const LOOKS = {
  mordant: {
    lay: 'engraved',
    day: ['#8C3A1E', '#245275', '#7A5B0A', '#136B6E', '#82295F', '#3F6E1E', '#56388A'],
    night: ['#E9A36B', '#8FB0D0', '#E2C96B', '#C99BC0', '#8EC77A', '#E67385', '#58C4BC'],
    land: [0.5, 0.42],
  },
  zwischenraum: {
    lay: 'light',
    day: ['#E8D5A8', '#74BCE0', '#EB785E', '#58C9BA', '#C8A2F0', '#96D479', '#F094B8'],
    night: ['#E8D5A8', '#74BCE0', '#EB785E', '#58C9BA', '#C8A2F0', '#96D479', '#F094B8'],
    land: [0.4, 0.4],
  },
  proof: {
    lay: 'screen',
    day: ['#2B3BD9', '#C2410C', '#0B7A68', '#856200', '#A8247E', '#1E74A8', '#467312'],
    night: ['#8C9AFF', '#F2C94C', '#5FD0E6', '#FF9AA8', '#B7DB6B', '#E8B487', '#9BE3C3'],
    land: [0.62, 0.6],
  },
  habitus: {
    lay: 'stone',
    day: ['#A8102F', '#184A94', '#855208', '#146B60', '#70308C', '#486814', '#266E96'],
    night: ['#FF6A84', '#7CA6FF', '#F2B857', '#5AD4C0', '#CA96F7', '#B8D665', '#6AC2EB'],
    land: [0.5, 0.42],
  },
  engine: {
    lay: 'paper',
    day: ['#B0361E', '#265894', '#855C08', '#156E68', '#82347A', '#446D20', '#5C3896'],
    night: ['#EB7B64', '#7AA6EB', '#E6BF4E', '#CE92E3', '#5CCAC0', '#F28AA8', '#9ED168'],
    land: [0.62, 0.5],
  },
  legenda: {
    lay: 'chart',
    day: ['#2438C8', '#B3245F', '#077052', '#A64607', '#6A3FB0', '#7A6808', '#1F7F9C'],
    night: ['#8A9BFF', '#FF7CAE', '#52D9A8', '#FFB059', '#CE96FF', '#62CBEB', '#E6D665'],
    land: [0.3, 0.3],
  },
  glossa: {
    lay: 'chart',
    day: ['#A5321B', '#1D4B8F', '#7A5908', '#0D6E59', '#852D7A', '#1B6E8C', '#4B6B12'],
    night: ['#F27C64', '#86AEFA', '#EBC44F', '#F292B2', '#5ECAE8', '#D994ED', '#5FD6A6'],
    land: [0.24, 0.24],
  },
  fairsheet: {
    lay: 'chart',
    day: ['#1B4D91', '#A3471A', '#3B6E24', '#6E3699', '#735A0A', '#0B6E73', '#A3295E'],
    night: ['#64BBE0', '#EB9654', '#8ED172', '#A894F2', '#E3D059', '#52D9BA', '#EB80B4'],
    land: [0.42, 0.36],
  },
  selvedge: {
    lay: 'cloth',
    day: ['#AD174E', '#214AC1', '#096554', '#9E5400', '#7737A7', '#1B7387', '#5E6B10'],
    night: ['#FF82AB', '#96B2FF', '#5EDBB4', '#F5A642', '#D99EFF', '#66D0EA', '#CFD964'],
    land: [0.5, 0.42],
  },
  tacet: {
    lay: 'chart',
    day: ['#AD2710', '#2040C7', '#006E58', '#7E5400', '#7A2A8E', '#155FA8', '#4D6B14'],
    night: ['#FF7A59', '#88A4FF', '#4AD49C', '#F5C24C', '#D996F0', '#6ACCE6', '#B8D46A'],
    land: [0.24, 0.26],
  },
  lucubration: {
    lay: 'light',
    day: ['#8C3B0C', '#1D4B82', '#705808', '#0E6B63', '#822876', '#3D6B14', '#523B94'],
    night: ['#F2AE5C', '#90B6FA', '#EBD96E', '#7CD99A', '#CF9EF7', '#60CEDE', '#F5829B'],
    land: [0.34, 0.5],
  },
};
const PLAIN = LOOKS.mordant;

const probe = typeof document !== 'undefined' ? document.createElement('canvas').getContext('2d', { willReadFrequently: true }) : null;
/** Any colour the page knows, as three numbers from 0 to 1. */
export function rgb(colour) {
  if (!probe) {
    const s = String(colour || '').replace('#', '');
    const n = s.length === 3 ? s.split('').map(c => c + c).join('') : s;
    return n.length === 6 ? [0, 2, 4].map(i => parseInt(n.slice(i, i + 2), 16) / 255) : [0, 0, 0];
  }
  probe.clearRect(0, 0, 1, 1);
  probe.fillStyle = '#000';
  probe.fillStyle = colour;
  probe.fillRect(0, 0, 1, 1);
  const [r, g, b, a] = probe.getImageData(0, 0, 1, 1).data;
  return a ? [r / 255, g / 255, b / 255] : [0, 0, 0];
}
function rgbOpaque(colour) {
  if (!colour || !probe) return null;
  probe.clearRect(0, 0, 1, 1);
  probe.fillStyle = 'rgba(0,0,0,0)';
  probe.fillStyle = colour;
  probe.fillRect(0, 0, 1, 1);
  const [r, g, b, a] = probe.getImageData(0, 0, 1, 1).data;
  return a >= 250 ? [r / 255, g / 255, b / 255] : null;
}
export const hex = c => '#' + c.map(v => Math.round(Math.max(0, Math.min(1, v)) * 255).toString(16).padStart(2, '0')).join('');
export const mix = (a, b, t) => a.map((v, k) => v + (b[k] - v) * t);

const clamp01 = v => Math.max(0, Math.min(1, v));
const srgbToLin = c => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
const linToSrgb = c => (c <= 0.0031308 ? 12.92 * c : 1.055 * (c ** (1 / 2.4)) - 0.055);
export const luminance = c => 0.2126 * srgbToLin(c[0]) + 0.7152 * srgbToLin(c[1]) + 0.0722 * srgbToLin(c[2]);
export const contrastRatio = (a, b) => {
  const la = luminance(a), lb = luminance(b);
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
};

export function rgbToOklab(c) {
  const r = srgbToLin(c[0]), g = srgbToLin(c[1]), b = srgbToLin(c[2]);
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  return [
    0.2104542553 * l + 0.7936177850 * m - 0.0040720468 * s,
    1.9779984951 * l - 2.4285922050 * m + 0.4505937099 * s,
    0.0259040371 * l + 0.7827717662 * m - 0.8086757660 * s,
  ];
}
export function oklabToRgb([L, a, b]) {
  const l = (L + 0.3963377774 * a + 0.2158037573 * b) ** 3;
  const m = (L - 0.1055613458 * a - 0.0638541728 * b) ** 3;
  const s = (L - 0.0894841775 * a - 1.2914855480 * b) ** 3;
  return [
    linToSrgb(clamp01(+4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s)),
    linToSrgb(clamp01(-1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s)),
    linToSrgb(clamp01(-0.0041960863 * l - 0.7034186147 * m + 1.7076147010 * s)),
  ];
}
/** Perceptual OKLab distance on a 0–100 scale. */
export const oklabDistance = (a, b) => {
  const A = rgbToOklab(a), B = rgbToOklab(b);
  return 100 * Math.hypot(A[0] - B[0], A[1] - B[1], A[2] - B[2]);
};
// Viénot 1999 deuteranopia and protanopia simulation in linear sRGB.
export function simDeuteranopia(c) {
  const r = srgbToLin(c[0]), g = srgbToLin(c[1]), b = srgbToLin(c[2]);
  return [linToSrgb(clamp01(0.625 * r + 0.375 * g)), linToSrgb(clamp01(0.700 * r + 0.300 * g)), linToSrgb(clamp01(0.300 * g + 0.700 * b))];
}
export function simProtanopia(c) {
  const r = srgbToLin(c[0]), g = srgbToLin(c[1]), b = srgbToLin(c[2]);
  return [linToSrgb(clamp01(0.56667 * r + 0.43333 * g)), linToSrgb(clamp01(0.55833 * r + 0.44167 * g)), linToSrgb(clamp01(0.24167 * g + 0.75833 * b))];
}

/** Steps a colour lighter (on dark ground) or darker (on light ground) in OKLab L until it meets minRatio. */
export function stepContrast(color, ground, ink, minRatio) {
  if (contrastRatio(color, ground) >= minRatio) return color;
  const dark = luminance(ground) < 0.2;
  const [L0, a0, b0] = rgbToOklab(color);
  let cur = color;
  for (let step = 1; step <= 24; step++) {
    const t = step / 24;
    const L = dark ? L0 + (0.94 - L0) * t : L0 * (1 - t * 0.78);
    const scale = Math.max(0.45, 1 - t * 0.35);
    cur = oklabToRgb([L, a0 * scale, b0 * scale]);
    if (contrastRatio(cur, ground) >= minRatio) return cur;
  }
  for (let step = 1; step <= 16; step++) {
    cur = mix(color, ink, step / 16);
    if (contrastRatio(cur, ground) >= minRatio) return cur;
  }
  return cur;
}

/** Guarantees all seven hues satisfy shore/note >= 3:1 and land-name >= 4.5:1 against the actual ground. */
function ensurePalette(rawHues, ground, ink) {
  return rawHues.map(raw => {
    let col = rgb(raw);
    if (contrastRatio(col, ground) < 3.0) col = stepContrast(col, ground, ink, 3.05);
    if (contrastRatio(mix(col, ink, 0.22), ground) < 4.5) {
      const dark = luminance(ground) < 0.2;
      const [L0, a0, b0] = rgbToOklab(col);
      for (let s = 1; s <= 24; s++) {
        const t = s / 24;
        const L = dark ? L0 + (0.92 - L0) * t : L0 * (1 - t * 0.72);
        const cand = oklabToRgb([L, a0 * Math.max(0.55, 1 - t * 0.25), b0 * Math.max(0.55, 1 - t * 0.25)]);
        if (contrastRatio(cand, ground) >= 3.0 && contrastRatio(mix(cand, ink, 0.22), ground) >= 4.55) {
          col = cand;
          break;
        }
      }
    }
    return col;
  });
}

/** Assigns the seven hues to top-level lands so spatial neighbours receive the most perceptually distinct hues first. */
export function assignLandHues(tops, lands, hues) {
  const n = hues.length;
  const result = new Map();
  if (!tops.length || !n) return result;
  const deut = hues.map(simDeuteranopia);
  const prot = hues.map(simProtanopia);
  const dist = Array.from({ length: n }, (_, a) =>
    Array.from({ length: n }, (_, b) => {
      if (a === b) return 0;
      const normal = oklabDistance(hues[a], hues[b]);
      const cb = Math.min(oklabDistance(deut[a], deut[b]), oklabDistance(prot[a], prot[b]));
      return normal + 0.35 * cb;
    }),
  );
  const usage = new Int32Array(n);
  const placed = [];
  const gapBetween = (a, b) => {
    const la = lands[a], lb = lands[b];
    return Math.max(1, Math.hypot((la.x || 0) - (lb.x || 0), (la.y || 0) - (lb.y || 0)) - (la.r || 0) - (lb.r || 0));
  };

  for (let idx = 0; idx < tops.length; idx++) {
    const k = tops[idx];
    let pick = 0;
    if (idx === 0) {
      pick = 0;
    } else {
      const neighbours = placed
        .map(p => ({ k: p, hue: result.get(p), gap: gapBetween(k, p) }))
        .sort((a, b) => a.gap - b.gap);
      const nearest = neighbours[0];
      const close = neighbours.slice(0, Math.min(4, neighbours.length));
      const minUse = Math.min(...usage);
      let pool = [];
      for (let h = 0; h < n; h++) {
        if (usage[h] === minUse && h !== nearest.hue) pool.push(h);
      }
      if (!pool.length) {
        for (let h = 0; h < n; h++) if (h !== nearest.hue) pool.push(h);
      }
      if (!pool.length) pool = [0];
      let bestScore = -Infinity;
      for (const h of pool) {
        let minClose = Infinity;
        let weighted = 0;
        for (let j = 0; j < close.length; j++) {
          const d = dist[h][close[j].hue];
          if (d < minClose) minClose = d;
          weighted += d / (1 + close[j].gap / 180);
        }
        const nearD = dist[h][nearest.hue];
        const score = (idx === 1 ? nearD * 10 : minClose * 1.4 + nearD * 0.9 + weighted * 0.25) - usage[h] * 2;
        if (score > bestScore) {
          bestScore = score;
          pick = h;
        }
      }
    }
    result.set(k, pick);
    usage[pick]++;
    placed.push(k);
  }
  return result;
}

/** The theme the app wears now, read from the page this one stands in. */
export function readDress() {
  let page = document.documentElement;
  let body = document.body;
  try {
    if (window.parent !== window && window.parent.document.documentElement.dataset.theme) {
      page = window.parent.document.documentElement;
      body = window.parent.document.body;
    }
  } catch { /* it stands alone */ }
  const q = new URLSearchParams(location.search),
    theme = page.dataset.theme || q.get('theme') || 'mordant',
    view = page.ownerDocument.defaultView,
    said = view.getComputedStyle(page),
    token = (name, or) => said.getPropertyValue(name).trim() || or;
  const bodyBg = body ? rgbOpaque(view.getComputedStyle(body).backgroundColor) : null;
  const ground = bodyBg || rgb(token('--ground', '#F3EDDD')),
    ink = rgb(token('--ground-ink', token('--ink', '#24201C'))),
    night = luminance(ground) < 0.2,
    look = LOOKS[theme] || PLAIN,
    hues = ensurePalette(look[night ? 'night' : 'day'], ground, ink);
  return {
    theme, night, ground, ink,
    soft: rgb(token('--ground-soft', token('--ink-soft', '#6e5e4c'))),
    accent: rgb(token('--accent', '#A93E19')),
    hues,
    lay: LAY[look.lay],
    land: look.land[night ? 1 : 0],
    fine: ['legenda', 'habitus', 'tacet'].includes(theme), // titles in letters with hairlines
    faces: { land: token('--f-display', 'serif'), note: token('--f-you', 'serif'), book: token('--f-text', 'serif'), label: token('--f-label', 'serif') },
    sheets: page === document.documentElement ? [] : [...page.ownerDocument.querySelectorAll('link[rel=stylesheet][href*="fonts"]')].map(l => l.href),
    key: theme + (night ? ':night' : ':day'),
  };
}
