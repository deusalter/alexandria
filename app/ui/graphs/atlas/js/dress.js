/* What the Atlas looks like in each theme. The lands, the ways and how you move are the same everywhere: a theme gives the
   ground, the inks, the letters and how a land is laid down. `lay`: 0 a chart with its coast and its heights, 1 a printer's
   screen, 2 sheets of paper cut and stacked, 3 engraved lines that rise with the land, 4 light, 5 cloth, 6 stone grained by hand. */
const LAY = { chart: 0, screen: 1, paper: 2, engraved: 3, light: 4, cloth: 5, stone: 6 };

/* Seven distinct, theme-native hues for lands (by day and by night) — never author inks (--p-*).
   Every palette holds >= 3:1 on ground for shores/notes, >= 4.5:1 for land names, and OKLab separation
   >= 12 between neighbours in the order and >= 8 between any pair, with colour-blind separation.
   Day and night of every theme share the exact same family order (`families`). */
export const FAMILIES = ['red', 'ochre', 'green', 'teal', 'blue', 'violet', 'rose', 'mint'];
export const FAMILY_LABELS = {
  red: 'Red',
  ochre: 'Ochre',
  green: 'Green',
  teal: 'Teal',
  blue: 'Blue',
  violet: 'Violet',
  rose: 'Rose',
  mint: 'Mint',
};

/* Verbatim 7-colour swatch lists from 0.2.11 and origin/trial/next (99edb8d244), before family names were saved.
   Old numeric choices in state.json are matched algorithmically against the theme/light's families by OKLab
   distance and OKLCh hue; where no family is close (such as browns), the exact old colour is kept verbatim. */
export const LEGACY_SWATCHES = {
  mordant:      { day: ['#8C3A1E', '#2F5673', '#4B6B3C', '#8A6A1F', '#6B3F63', '#3F7570', '#9A5A2E'], night: ['#E9A36B', '#8FB0D0', '#A8BF7E', '#DCC27A', '#C99BC0', '#86BDB6', '#D98A6A'] },
  zwischenraum: { day: ['#E4D3AE', '#9FC6D6', '#E5836B', '#C2B8D4', '#B7CFA0', '#E0CB92', '#A9B6C9'], night: ['#E4D3AE', '#9FC6D6', '#E5836B', '#C2B8D4', '#B7CFA0', '#E0CB92', '#A9B6C9'] },
  proof:        { day: ['#2B3BD9', '#C2410C', '#0B7A68', '#8A6A00', '#A3277A', '#3B7CA8', '#5C7A1E'], night: ['#8C9AFF', '#F2C94C', '#5FD0E6', '#FF9AA8', '#B7DB6B', '#E8B487', '#9BE3C3'] },
  habitus:      { day: ['#A8102F', '#1E4C8F', '#5E6B22', '#8B5A12', '#4C3C7A', '#2B6E66', '#7A3B2A'], night: ['#FF6A84', '#8FB0FF', '#C6CF7A', '#E8BE77', '#BBA8EE', '#7FCBBE', '#EBA08A'] },
  engine:       { day: ['#B9472F', '#3F6C9C', '#6E8B45', '#C79A3A', '#8A5E8E', '#4E8F8A', '#B0703F'], night: ['#E8806A', '#86ADE2', '#A9C57C', '#D8B75E', '#C09BC6', '#7DBDB6', '#D79A6C'] },
  legenda:      { day: ['#2438C8', '#B3245F', '#077052', '#A64607', '#6A3FB0', '#1F7F9C', '#8A7A12'], night: ['#93A1FF', '#FF85B4', '#56D6A9', '#FFB061', '#C79BFF', '#6CCBE6', '#E2D06A'] },
  glossa:       { day: ['#A5321B', '#1D4B8F', '#1F6B49', '#7A5A0C', '#6C3A78', '#2F7580', '#8C4A2A'], night: ['#EF8068', '#93B6F5', '#76D3AA', '#E5BF63', '#CFA0DC', '#83CBD6', '#E2A27C'] },
  fairsheet:    { day: ['#2A6C86', '#B0713A', '#5C7F4F', '#A3417A', '#7A6A2A', '#4F6FA8', '#8A5648'], night: ['#6FB8D2', '#E0A66C', '#9BC08B', '#E08BB6', '#CFC072', '#93ADE0', '#D29A8B'] },
  selvedge:     { day: ['#AD174E', '#214AC1', '#096554', '#C46F00', '#7737A7', '#23808F', '#7C6A1C'], night: ['#FF85AA', '#A1BBFF', '#69DAB8', '#F2B04A', '#DCABFF', '#7BD3E2', '#D9CB79'] },
  tacet:        { day: ['#B32A12', '#2443CF', '#00745C', '#8A5E00', '#7A2E8E', '#2C7C93', '#57614A'], night: ['#FF7E5C', '#8BA6FF', '#4FD3A5', '#F3C255', '#D69BEA', '#77CBE0', '#B9C49F'] },
  lucubration:  { day: ['#7C3D10', '#2C4360', '#1B5A44', '#6B5A12', '#5A3C78', '#28666F', '#8A3B3B'], night: ['#F0B468', '#A9C3E6', '#A6D3B4', '#E9D28C', '#CDBDF0', '#93D0D2', '#EFA48E'] },
};

const LEGACY_MAX_OKLAB = 9.0;
const LEGACY_MAX_HUE_DEG = 24;

export function hueDiffDeg(aRgb, bRgb) {
  const [, aa, ab] = rgbToOklab(aRgb);
  const [, ba, bb] = rgbToOklab(bRgb);
  if (Math.hypot(aa, ab) < 1e-4 || Math.hypot(ba, bb) < 1e-4) return 0;
  const ha = (Math.atan2(ab, aa) * 180) / Math.PI;
  const hb = (Math.atan2(bb, ba) * 180) / Math.PI;
  const d = Math.abs((((ha - hb) % 360) + 360) % 360);
  return d > 180 ? 360 - d : d;
}

/** Resolves a pre-family numeric swatch index (`0..6`) for `theme`/`night` against the theme's current families.
    Returns `{ family, colour, oldHex }`: if a family in the same theme & light matches closely in OKLab and hue,
    `family` is set and `colour` is null; otherwise `family` is null and `colour` preserves the exact old hex. */
export function resolveLegacySwatch(theme, night, idx, lookOrPalette = null) {
  if (typeof idx !== 'number' || !Number.isInteger(idx) || idx < 0) return { family: null, colour: null, oldHex: null };
  const spec = LEGACY_SWATCHES[theme] || LEGACY_SWATCHES.mordant;
  const oldList = night ? spec.night : spec.day;
  const oldHex = oldList[idx % oldList.length];
  if (!oldHex) return { family: null, colour: null, oldHex: null };
  const curLook = LOOKS[theme] || PLAIN;
  const families = Array.isArray(lookOrPalette?.families) && lookOrPalette.families.length ? lookOrPalette.families : curLook.families;
  const hues = Array.isArray(lookOrPalette?.hues) && lookOrPalette.hues.length === families.length
    ? lookOrPalette.hues
    : curLook[night ? 'night' : 'day'].map(rgb);
  const oc = rgb(oldHex);
  let bestFam = null, bestD = Infinity, bestDh = Infinity;
  for (let i = 0; i < families.length; i++) {
    const fc = hues[i];
    if (!fc) continue;
    const d = oklabDistance(oc, fc);
    if (d < bestD) {
      bestD = d;
      bestFam = families[i];
      bestDh = hueDiffDeg(oc, fc);
    }
  }
  if (bestFam && bestD <= LEGACY_MAX_OKLAB && bestDh <= LEGACY_MAX_HUE_DEG) {
    return { family: bestFam, colour: null, oldHex };
  }
  return { family: null, colour: oldHex.toLowerCase(), oldHex };
}

export function legacyFamily(theme, night, idx, lookOrPalette = null) {
  return resolveLegacySwatch(theme, night, idx, lookOrPalette).family;
}

export function legacyIndexFor(theme, night, family, lookOrPalette = null) {
  if (!family) return null;
  const spec = LEGACY_SWATCHES[theme] || LEGACY_SWATCHES.mordant;
  const oldList = night ? spec.night : spec.day;
  const curLook = LOOKS[theme] || PLAIN;
  const targetRgb = lookOrPalette?.byFamily?.[family]
    || (() => {
      const i = curLook.families.indexOf(family);
      return i >= 0 ? rgb(curLook[night ? 'night' : 'day'][i]) : null;
    })();
  if (!targetRgb) return 0;
  let bestIdx = 0, bestD = Infinity;
  for (let i = 0; i < oldList.length; i++) {
    const d = oklabDistance(rgb(oldList[i]), targetRgb);
    if (d < bestD) { bestD = d; bestIdx = i; }
  }
  return bestIdx;
}

const LOOKS = {
  mordant: {
    lay: 'engraved',
    families: ['red', 'blue', 'ochre', 'teal', 'rose', 'green', 'violet'],
    day: ['#8C3A1E', '#245275', '#7A5B0A', '#136B6E', '#82295F', '#3F6E1E', '#56388A'],
    night: ['#E9A36B', '#8FB0D0', '#E2C96B', '#58C4BC', '#E67385', '#8EC77A', '#C99BC0'],
    land: [0.5, 0.42],
  },
  zwischenraum: {
    lay: 'light',
    families: ['ochre', 'blue', 'red', 'teal', 'violet', 'green', 'rose'],
    day: ['#E8D5A8', '#74BCE0', '#EB785E', '#58C9BA', '#C8A2F0', '#96D479', '#F094B8'],
    night: ['#E8D5A8', '#74BCE0', '#EB785E', '#58C9BA', '#C8A2F0', '#96D479', '#F094B8'],
    land: [0.4, 0.4],
  },
  proof: {
    lay: 'screen',
    families: ['blue', 'ochre', 'teal', 'rose', 'green', 'red', 'mint'],
    day: ['#2B3BD9', '#856200', '#1E74A8', '#A8247E', '#467312', '#C2410C', '#0B7A68'],
    night: ['#8C9AFF', '#F2C94C', '#5FD0E6', '#FF9AA8', '#B7DB6B', '#E8B487', '#9BE3C3'],
    extra: { violet: { day: '#6A38B8', night: '#C99EFF' } },
    land: [0.62, 0.6],
  },
  habitus: {
    lay: 'stone',
    families: ['red', 'blue', 'ochre', 'teal', 'rose', 'green', 'violet'],
    day: ['#A8102F', '#184A94', '#855208', '#146B60', '#9E2A6B', '#486814', '#633096'],
    night: ['#FF6A84', '#7CA6FF', '#F2B857', '#5AD4C0', '#F58AB8', '#B8D665', '#CA96F7'],
    land: [0.5, 0.42],
  },
  engine: {
    lay: 'paper',
    families: ['red', 'blue', 'ochre', 'teal', 'rose', 'green', 'violet'],
    day: ['#B0361E', '#265894', '#855C08', '#156E68', '#8F2964', '#446D20', '#5C3896'],
    night: ['#EB7B64', '#7AA6EB', '#E6BF4E', '#5CCAC0', '#F28AA8', '#9ED168', '#CE92E3'],
    land: [0.62, 0.5],
  },
  legenda: {
    lay: 'chart',
    families: ['blue', 'rose', 'green', 'red', 'violet', 'teal', 'ochre'],
    day: ['#2438C8', '#B3245F', '#2E7018', '#A64607', '#6A3FB0', '#077068', '#856A00'],
    night: ['#8A9BFF', '#FF7CAE', '#86D668', '#FFB059', '#CE96FF', '#48D4D0', '#F0D858'],
    land: [0.3, 0.3],
  },
  glossa: {
    lay: 'chart',
    families: ['red', 'blue', 'ochre', 'teal', 'rose', 'green', 'violet'],
    day: ['#A5321B', '#1D4B8F', '#7A5908', '#0A6E62', '#A62468', '#3F6B14', '#5E3496'],
    night: ['#F27C64', '#86AEFA', '#EBC44F', '#5ECAE8', '#F28CB2', '#8FD672', '#C794F0'],
    land: [0.24, 0.24],
  },
  fairsheet: {
    lay: 'chart',
    families: ['teal', 'red', 'green', 'rose', 'ochre', 'blue', 'violet'],
    day: ['#0B6E73', '#A3471A', '#3B6E24', '#A3295E', '#735A0A', '#1B4D91', '#6E3699'],
    night: ['#52D9BA', '#EB9654', '#8ED172', '#EB80B4', '#E3D059', '#64BBE0', '#A894F2'],
    land: [0.42, 0.36],
  },
  selvedge: {
    lay: 'cloth',
    families: ['rose', 'blue', 'ochre', 'teal', 'red', 'violet', 'green'],
    day: ['#AD174E', '#214AC1', '#8A5C00', '#096554', '#B5381A', '#7737A7', '#4B6E14'],
    night: ['#FF82AB', '#96B2FF', '#F0C04A', '#5EDBB4', '#F28066', '#D99EFF', '#9FD665'],
    land: [0.5, 0.42],
  },
  tacet: {
    lay: 'chart',
    families: ['red', 'blue', 'ochre', 'teal', 'rose', 'green', 'violet'],
    day: ['#AD2710', '#2040C7', '#7E5400', '#006E58', '#A82468', '#4D6B14', '#7A2A8E'],
    night: ['#FF7A59', '#88A4FF', '#F5C24C', '#4AD49C', '#FA87B4', '#B8D46A', '#D996F0'],
    land: [0.24, 0.26],
  },
  lucubration: {
    lay: 'light',
    families: ['red', 'blue', 'ochre', 'teal', 'rose', 'green', 'violet'],
    day: ['#8C3B0C', '#1D4B82', '#705808', '#0E6B63', '#8C2666', '#3D6B14', '#523B94'],
    night: ['#F2AE5C', '#90B6FA', '#EBD96E', '#60CEDE', '#F5829B', '#8DD672', '#CF9EF7'],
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

/** Builds the spatial neighbour graph over all top-level lands: every pair that touches or stands nearby
    across a strait (Gabriel edges + direct proximity). Returns Map<landIdx, Set<landIdx>>. */
export function landNeighbours(tops, lands) {
  const adj = new Map();
  for (const k of tops) adj.set(k, new Set());
  const m = tops.length;
  if (m < 2) return adj;

  const xs = tops.map(k => lands[k]?.x || 0);
  const ys = tops.map(k => lands[k]?.y || 0);
  const rs = tops.map(k => Math.max(10, lands[k]?.r || 0));

  for (let i = 0; i < m; i++) {
    for (let j = i + 1; j < m; j++) {
      const dx = xs[j] - xs[i], dy = ys[j] - ys[i];
      const d2 = dx * dx + dy * dy;
      const d = Math.sqrt(d2);
      const gap = d - rs[i] - rs[j];
      const closeLimit = Math.max(260, 1.15 * Math.min(rs[i], rs[j]));
      let isNb = gap <= closeLimit;
      if (!isNb && gap <= Math.max(520, 2.5 * Math.max(rs[i], rs[j]))) {
        // Gabriel graph test: no third land lies inside the circle whose diameter connects i and j.
        isNb = true;
        for (let t = 0; t < m; t++) {
          if (t === i || t === j) continue;
          const da2 = (xs[t] - xs[i]) ** 2 + (ys[t] - ys[i]) ** 2;
          const db2 = (xs[t] - xs[j]) ** 2 + (ys[t] - ys[j]) ** 2;
          if (da2 + db2 < d2 - 1e-6) { isNb = false; break; }
        }
      }
      if (isNb) {
        adj.get(tops[i]).add(tops[j]);
        adj.get(tops[j]).add(tops[i]);
      }
    }
  }
  return adj;
}

/** Colours the spatial neighbour graph of top-level lands:
    1. Chosen colours (`fixed`: Map<landIdx, hueIdx>) are placed first and never change.
    2. Previously assigned lands (`prev`: Map<landId, hueIdx>) keep their colour whenever conflict-free so
       adding a note or folder never shifts existing lands' colours.
    3. Remaining lands (largest first) keep their default `idx % n` colour (preserving Proof night as on
       trial/next) whenever it does not clash with any already-coloured neighbour; only the later one of a
       clashing pair moves, preferring unused colours, maximum distance from same-colour lands, and pairs
       that stay apart under red-green colour blindness (deuteranopia & protanopia). */
export function assignLandHues(tops, lands, hues, { fixed = null, prev = null } = {}) {
  const n = hues.length;
  const result = new Map();
  if (!tops.length || !n) return result;
  const adj = landNeighbours(tops, lands);
  const deut = hues.map(simDeuteranopia);
  const prot = hues.map(simProtanopia);
  const okDist = Array.from({ length: n }, (_, a) =>
    Array.from({ length: n }, (_, b) => (a === b ? 0 : oklabDistance(hues[a], hues[b]))),
  );
  const cbDist = Array.from({ length: n }, (_, a) =>
    Array.from({ length: n }, (_, b) => (a === b ? 0 : Math.min(oklabDistance(deut[a], deut[b]), oklabDistance(prot[a], prot[b])))),
  );
  const usage = new Int32Array(n);
  const byHue = Array.from({ length: n }, () => []);
  const centerDist = (a, b) => Math.hypot((lands[a]?.x || 0) - (lands[b]?.x || 0), (lands[a]?.y || 0) - (lands[b]?.y || 0));

  const place = (k, h) => {
    result.set(k, h);
    usage[h]++;
    byHue[h].push(k);
  };

  // Pass 1: fixed (user/agent chosen) colours first.
  if (fixed) {
    for (const k of tops) {
      if (!fixed.has(k)) continue;
      const h = fixed.get(k);
      if (typeof h === 'number' && Number.isInteger(h) && h >= 0 && h < n) place(k, h);
    }
  }

  // Pass 2: previously assigned lands keep their colour unless they clash with an explicit user-fixed neighbour.
  if (prev && prev.size > 0) {
    for (const k of tops) {
      if (result.has(k)) continue;
      const h = prev.get(lands[k]?.id);
      if (typeof h !== 'number' || !Number.isInteger(h) || h < 0 || h >= n) continue;
      const nbs = adj.get(k);
      let clashes = false;
      if (nbs && fixed && fixed.size > 0) {
        for (const nb of nbs) {
          if (fixed.has(nb) && result.has(nb) && result.get(nb) === h) { clashes = true; break; }
        }
      }
      if (!clashes) place(k, h);
    }
  }

  // Pass 3: remaining lands largest-first.
  for (let idx = 0; idx < tops.length; idx++) {
    const k = tops[idx];
    if (result.has(k)) continue;
    const nbs = adj.get(k) || new Set();
    const nbHues = new Set();
    for (const nb of nbs) if (result.has(nb)) nbHues.add(result.get(nb));

    const minCbOf = h => {
      let best = Infinity;
      for (const nb of nbs) {
        if (!result.has(nb)) continue;
        const d = cbDist[h][result.get(nb)];
        if (d < best) best = d;
      }
      return best === Infinity ? 100 : best;
    };
    const minOkOf = h => {
      let best = Infinity;
      for (const nb of nbs) {
        if (!result.has(nb)) continue;
        const d = okDist[h][result.get(nb)];
        if (d < best) best = d;
      }
      return best === Infinity ? 100 : best;
    };
    const minSameDistOf = h => {
      const list = byHue[h];
      if (!list.length) return Infinity;
      let best = Infinity;
      for (const q of list) {
        const d = centerDist(k, q);
        if (d < best) best = d;
      }
      return best;
    };

    const preferred = idx % n;
    const freePool = [];
    for (let h = 0; h < n; h++) if (!nbHues.has(h)) freePool.push(h);

    // Keep trial/next's default colour whenever it is unused (first n lands) and has no neighbour conflict,
    // so Proof night looks as it did and only the later one of a clashing pair moves.
    const prefFree = !nbHues.has(preferred);
    if (prefFree && (idx < n || !usage[preferred])) {
      place(k, preferred);
      continue;
    }

    const pool = freePool.length ? freePool : Array.from({ length: n }, (_, h) => h);
    let pick = pool[0], bestScore = -Infinity;
    for (const h of pool) {
      let clashCount = 0;
      for (const nb of nbs) if (result.has(nb) && result.get(nb) === h) clashCount++;
      const sameD = minSameDistOf(h);
      const cb = minCbOf(h);
      const ok = minOkOf(h);
      const score =
        -clashCount * 1e7 +
        (usage[h] === 0 ? 1e6 : Math.min(sameD, 5000) * 120) +
        cb * 22 +
        ok * 6 -
        usage[h] * 180;
      if (score > bestScore) {
        bestScore = score;
        pick = h;
      }
    }
    place(k, pick);
  }
  return result;
}

/** Build the resolved `{ hues, families, byFamily }` palette for any theme/light/ground/ink. */
export function paletteFor(theme, night, ground, ink) {
  const look = LOOKS[theme] || PLAIN;
  const mode = night ? 'night' : 'day';
  const families = look.families.slice();
  const hues = ensurePalette(look[mode], ground, ink);
  const byFamily = Object.create(null);
  families.forEach((fam, idx) => { byFamily[fam] = hues[idx]; });
  if (look.extra) {
    for (const [fam, pair] of Object.entries(look.extra)) {
      if (!byFamily[fam] && pair?.[mode]) {
        byFamily[fam] = ensurePalette([pair[mode]], ground, ink)[0];
      }
    }
  }
  if (!byFamily.mint) byFamily.mint = byFamily.teal || hues[0];
  if (!byFamily.violet) byFamily.violet = byFamily.blue || hues[0];
  return { look, hues, families, byFamily };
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
    { look, hues, families, byFamily } = paletteFor(theme, night, ground, ink);
  return {
    theme, night, ground, ink,
    soft: rgb(token('--ground-soft', token('--ink-soft', '#6e5e4c'))),
    accent: rgb(token('--accent', '#A93E19')),
    hues,
    families,
    byFamily,
    lay: LAY[look.lay],
    land: look.land[night ? 1 : 0],
    fine: ['legenda', 'habitus', 'tacet'].includes(theme), // titles in letters with hairlines
    faces: { land: token('--f-display', 'serif'), note: token('--f-you', 'serif'), book: token('--f-text', 'serif'), label: token('--f-label', 'serif') },
    sheets: page === document.documentElement ? [] : [...page.ownerDocument.querySelectorAll('link[rel=stylesheet][href*="fonts"]')].map(l => l.href),
    key: theme + (night ? ':night' : ':day'),
  };
}
