// Selvedge's silk: nine dyes, each from its shadow to its light.
// Authentic 5-stop natural-dyed silk ramps (ported from 09-wildcard/silk.js)
export const DYES = {
  lapis:   ['#10174d', '#1023a9', '#2d4fe6', '#7d93fd', '#d4e2ff'],
  violet:  ['#2b0c43', '#5f1893', '#9a4dea', '#c395fc', '#efd6ff'],
  ink:     ['#0a0a21', '#1a1940', '#282865', '#7473a7', '#bdcaff'],
  sun:     ['#984114', '#e88800', '#ffbe0a', '#ffdf5a', '#fff5c1'],
  leaf:    ['#002728', '#00664e', '#00a46c', '#70d6a7', '#d6ffce'],
  azur:    ['#00254b', '#0066c2', '#249df3', '#69e2f5', '#e5ffff'],
  scarlet: ['#6c100b', '#d92116', '#fc4d23', '#ff9153', '#ffd59b'],
  rose:    ['#530d34', '#ae064b', '#ea1c62', '#ff6290', '#ffbed0'],
  lime:    ['#474508', '#969e06', '#d1da0a', '#edfa6a', '#f5ffbe'],
};

// Pre-parsed RGB tuples for fast tint interpolation along silk filaments
const DYE_RGB = {};
for (const k in DYES) {
  DYE_RGB[k] = DYES[k].map(hex => {
    const n = parseInt(hex.slice(1), 16);
    return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
  });
}

export function tintRgb(col, l) {
  const stops = DYE_RGB[col] || DYE_RGB.lapis;
  const v = Math.max(0, Math.min(l * 4, 3.999));
  const i = v | 0;
  const f = v - i;
  const a = stops[i], b = stops[i + 1];
  return `rgb(${(a[0] + (b[0] - a[0]) * f) | 0},${(a[1] + (b[1] - a[1]) * f) | 0},${(a[2] + (b[2] - a[2]) * f) | 0})`;
}
