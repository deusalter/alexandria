// DISPERSION — colour. Everything is specified in OKLCH; lightness is the letters' channel,
// hue and chroma are the world's. All mixing happens in OKLab so a glide never passes through mud.

export function oklabToLinear(L, a, b) {
  const l_ = L + 0.3963377774 * a + 0.2158037573 * b;
  const m_ = L - 0.1055613458 * a - 0.0638541728 * b;
  const s_ = L - 0.0894841775 * a - 1.2914855480 * b;
  const l = l_ * l_ * l_, m = m_ * m_ * m_, s = s_ * s_ * s_;
  return [
    4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
    -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
    -0.0041960863 * l - 0.7034186147 * m + 1.7076147010 * s,
  ];
}
export function linearToOklab(r, g, b) {
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  return [
    0.2104542553 * l + 0.7936177850 * m - 0.0040720468 * s,
    1.9779984951 * l - 2.4285922050 * m + 0.4505937099 * s,
    0.0259040371 * l + 0.7827717662 * m - 0.8086757660 * s,
  ];
}
const enc = v => { v = Math.min(1, Math.max(0, v)); return v <= 0.0031308 ? 12.92 * v : 1.055 * Math.pow(v, 1 / 2.4) - 0.055; };
const dec = v => v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4);
const inGamut = c => c.every(v => v >= -0.0005 && v <= 1.0005);

// A colour object: { L, C, h, lab:[L,a,b], rgb:[0..255]x3, hex }
export function oklch(L, C, h) {
  // reduce chroma until in gamut (keeps hue and lightness: lightness is sacred)
  let lo = 0, hi = C, lab = null, lin = null;
  const tryC = c => { const a = c * Math.cos(h * Math.PI / 180), b = c * Math.sin(h * Math.PI / 180); return [[L, a, b], oklabToLinear(L, a, b)]; };
  [lab, lin] = tryC(C);
  if (!inGamut(lin)) {
    for (let i = 0; i < 22; i++) { const mid = (lo + hi) / 2; const [lb, ln] = tryC(mid); if (inGamut(ln)) { lo = mid; lab = lb; lin = ln; } else hi = mid; }
    [lab, lin] = tryC(lo); C = lo;
  }
  return make(lab, lin, { L, C, h });
}
function make(lab, lin, lch) {
  const rgb = lin.map(v => Math.round(enc(v) * 255));
  const hex = '#' + rgb.map(v => v.toString(16).padStart(2, '0')).join('');
  const lc = lch || (() => { const C = Math.hypot(lab[1], lab[2]); let h = Math.atan2(lab[2], lab[1]) * 180 / Math.PI; if (h < 0) h += 360; return { L: lab[0], C, h }; })();
  return { ...lc, lab, lin: lin.map(v => Math.min(1, Math.max(0, v))), rgb, hex };
}
export function fromHex(hex) {
  const n = parseInt(hex.slice(1), 16), r = dec(((n >> 16) & 255) / 255), g = dec(((n >> 8) & 255) / 255), b = dec((n & 255) / 255);
  return make(linearToOklab(r, g, b), [r, g, b]);
}
export function mix(c1, c2, t) {
  const lab = c1.lab.map((v, i) => v + (c2.lab[i] - v) * t);
  let lin = oklabToLinear(...lab);
  return make(lab, lin);
}
// the same hue at another lightness, as saturated as the gamut allows at that lightness (up to cmax)
export function atL(c, L, cmax = 0.4) { return oklch(L, Math.min(cmax, Math.max(c.C, cmax)), c.h); }
export const lum = c => 0.2126 * c.lin[0] + 0.7152 * c.lin[1] + 0.0722 * c.lin[2];
export const contrast = (a, b) => { const x = lum(a), y = lum(b); return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05); };
export const css = c => c.hex;
export const rgba = (c, a) => `rgba(${c.rgb[0]},${c.rgb[1]},${c.rgb[2]},${a})`;
